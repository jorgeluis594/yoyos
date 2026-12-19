import OpenAI from "openai";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { getCompanyId, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import type { ImageId } from "@core/src/features/products/domain/product";
import { tagProduct, type TagProductDependencies, type TagProductError } from "@core/src/features/products/application/tag-product";
import { readStoredImage } from "@core/src/features/products/composition";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { createOpenAIProductTagger } from "@core/src/features/products/infrastructure/product-tagging/openai-product-tagger";
import { listProductsToTag, readTaggingSource, saveTagging } from "@core/src/features/products/infrastructure/product-tagging/tagging-repository";

type Env = Readonly<Record<string, string | undefined>>;

// Unknown provider names or invalid tuning values fail at startup; empty values count as unset.
const taggerEnvSchema = z.object({
  PRODUCT_TAGGER_PROVIDER: z.enum(["openai"]).default("openai"),
  PRODUCT_TAGGER_MODEL: z.string().default("gpt-6-luna"),
  // Photos the tagger sees per product, and the most options one call offers (a node whose descendants fit is offered flattened).
  PRODUCT_TAGGER_PHOTOS: z.coerce.number().int().min(0).max(6).default(3),
  PRODUCT_TAGGER_MAX_OPTIONS: z.coerce.number().int().min(10).max(2_000).default(300),
  PRODUCT_TAGGER_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  OPENAI_API_KEY: z.string().optional(),
});

export type ProductTagger = Pick<TagProductDependencies, "chooseTaxonomyNode" | "chooseAttributeValues" | "maxOptions" | "photosPerProduct">;

/** The tagger from env, or null without the provider key (tagging disabled, as visual search is). An unpriced model fails startup: its cost could not be reported. */
export function createProductTagger(env: Env): ProductTagger | null {
  const config = taggerEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  if (!config.OPENAI_API_KEY) {
    log.info({ event: "product_tagging_disabled", reason: "missing_api_key" }, "product_tagging_disabled");
    return null;
  }
  if (!priceOf(config.PRODUCT_TAGGER_MODEL)) throw new Error(`The product tagger model ${config.PRODUCT_TAGGER_MODEL} has no price in model-prices`);
  const client = new OpenAI({ apiKey: config.OPENAI_API_KEY, timeout: config.PRODUCT_TAGGER_TIMEOUT_MS, maxRetries: 0 });
  const adapter = config.PRODUCT_TAGGER_PROVIDER === "openai"
    ? createOpenAIProductTagger({ client, model: config.PRODUCT_TAGGER_MODEL, timeoutMs: config.PRODUCT_TAGGER_TIMEOUT_MS, companyId: getCompanyId })
    : null;
  return adapter && { ...adapter, maxOptions: config.PRODUCT_TAGGER_MAX_OPTIONS, photosPerProduct: config.PRODUCT_TAGGER_PHOTOS };
}

export const productTagger = createProductTagger(process.env);
export const taggingEnabled = productTagger !== null;

const retryableCodes: readonly TagProductError["code"][] = ["PERSISTENCE_UNAVAILABLE", "IMAGE_STORAGE_UNAVAILABLE", "TAGGER_UNAVAILABLE"];
const sumCost = (calls: readonly Readonly<{ costUsd: number | null }>[]) => calls.reduce((total, { costUsd }) => total + (costUsd ?? 0), 0);

/** Handler of `product_appearance_changed`: tags the product; a retryable failure is retried by the queue and a permanent one is logged once as an error. */
export const tagProductHandler: EventHandler<AppEvents, "product_appearance_changed"> = async (payload, metadata, context) => {
  const base = { companyId: payload.companyId, productId: payload.productId };
  if (!productTagger) {
    log.debug({ event: "product_tagging_skipped", ...base, reason: "tagger_disabled" }, "product_tagging_skipped");
    return ok(undefined);
  }
  const started = performance.now();
  const taxonomy = loadTaxonomy();
  const result = await withTenantIsolation(payload.companyId, () => tagProduct({ productId: payload.productId }, {
    taxonomy, ...productTagger, readTaggingSource, saveTagging, readImage: (id: ImageId) => readStoredImage(id),
  }, context.signal));
  if (!result.success) {
    const { code, message, calls } = result.error;
    const retryable = retryableCodes.includes(code);
    const lastAttempt = context.attempt > 5;
    log[retryable && !lastAttempt ? "warn" : "error"]({ event: "product_tagging_failed", ...base, eventId: metadata.eventId, errorCode: code, attempt: context.attempt,
      calls: calls.length, costUsd: sumCost(calls), err: { code, message } }, "product_tagging_failed");
    return err({ code, message, retryable });
  }
  const { kind, calls } = result.data;
  if (kind === "tagged" || kind === "other") {
    log.info({ event: "product_tagged", ...base, outcome: kind, levels: calls.filter(({ step }) => step === "tag_level").length, calls: calls.length, costUsd: sumCost(calls),
      durationMs: Math.round(performance.now() - started), queueLatencyMs: Math.max(0, Date.now() - Date.parse(metadata.occurredAt)), taxonomyVersion: taxonomy.version }, "product_tagged");
  } else log.debug({ event: "product_tagging_skipped", ...base, reason: kind }, "product_tagging_skipped");
  return ok(undefined);
};

/** Products of every company the batch must publish for: tagging missing, another source hash or another taxonomy version. */
export async function listStaleProducts(companyId: CompanyId) {
  return withTenantIsolation(companyId, () => listProductsToTag(loadTaxonomy().version));
}
