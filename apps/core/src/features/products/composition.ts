import OpenAI from "openai";
import { err, map, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { applicationEventBus } from "@core/src/composition/event-bus";
import type { EventHandler } from "@core/src/shared/events/application/contracts";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { getCompanyId, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import { getImages, readImageBytes, type ImageUrl } from "@core/src/shared/images/application/images";
import { imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { r2ImageStorageFromEnvironment } from "@core/src/shared/images/infrastructure/r2-image-storage";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import { indexProductPhotos, indexProductPhotosPolicy, type EmbedImage, type PhotoIndexFailure } from "@core/src/features/products/application/index-product-photos";
import type { EmbeddingModel } from "@core/src/features/products/domain/image-identification";
import { findPhotoIndexState, saveEmbedding } from "@core/src/features/products/infrastructure/image-embeddings";
import { createOpenAiImageEmbedder } from "@core/src/features/products/infrastructure/product-matching/openai-image-embedder";
import { createLocalImageEmbedder, DEFAULT_LOCAL_IMAGE_MODEL } from "@core/src/features/products/infrastructure/product-matching/local-image-embedder";
import type { ListImageDependencies, ListImageFailure } from "@core/src/features/products/application/list";
import { z } from "zod";
import { identifyProductsInImage, type IdentifyInput, type VisualSearch } from "@core/src/features/products/application/identify-products-in-image";
import type { MatchConfidence, VariantQrCode } from "@core/src/features/products/domain/image-identification";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { readStockByWarehouse, readVariantHoldings } from "@core/src/features/products/infrastructure/stock-by-warehouse-read";
import { readSaleCatalog, readSaleCategories } from "@core/src/features/products/infrastructure/sale-catalog";
import { findOfferedVariants, findSellableVariantsByQrCodes, findVariantByCode, findVariantByScannedCode, findVariantPricing, searchPickerCatalog, type PickerCatalogQuery } from "@core/src/features/products/infrastructure/order-stock";
import { findFirstPhotos, findNearestProductImages, hasIndexedProducts } from "@core/src/features/products/infrastructure/image-embeddings";
import { readQrCodes } from "@core/src/shared/images/infrastructure/qr-code-reader";
import { brightenDimPhoto } from "@core/src/features/products/infrastructure/product-matching/dim-photo";
import { cropPostPhoto } from "@core/src/features/products/infrastructure/product-matching/post-photo";
import { cropImage } from "@core/src/features/products/infrastructure/product-matching/crop-image";
import { createOpenAIProductLocator } from "@core/src/features/products/infrastructure/product-matching/openai-product-locator";
import { createOpenAIProductChooser } from "@core/src/features/products/infrastructure/product-matching/openai-product-chooser";
import { MAX_CANDIDATES } from "@core/src/features/products/infrastructure/product-matching/product-chooser";
import { findCatalogProduct, listCatalogCategories, listCatalogProducts, listNewestPerCategory, resolveImages } from "@core/src/features/products/application/catalog-products";
import { catalogProductRepositoryIn } from "@core/src/features/products/infrastructure/catalog-products-repository";
import { findVariantPhotos } from "@core/src/features/products/application/variant-photos";
import { findVariantImages } from "@core/src/features/products/infrastructure/variant-photo-repository";
import type { VariantId } from "@core/src/features/products/domain/product";
import { catalogSearchReadiness } from "@core/src/features/products/application/catalog-search-readiness";
import { productPresence } from "@core/src/features/products/infrastructure/catalog-search-readiness";
import { findProductsForReading } from "@core/src/features/products/application/find-products-for-reading";
import { findMessageCandidates } from "@core/src/features/products/application/find-message-candidates";
import { findMentionCandidates, type MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import { findTagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import { readOfferedTagCounts } from "@core/src/features/products/infrastructure/tag-vocabulary";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { emptyTagVocabulary, tagLabel, type TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { readProductRowsForReading } from "@core/src/features/products/infrastructure/reading-products";
import { searchMentionsByCoverage, searchProductsByCoverage } from "@core/src/features/products/infrastructure/text-candidates";
import { defaultMentionPairBudget, defaultTextMatchLimits } from "@core/src/features/products/domain/message-words";
import type { AppError, Result } from "@shared/result";
import { searchForAssistant, type AssistantProductSearch } from "@core/src/features/products/application/search-for-assistant";
import { findForAssistant, type AssistantProductReference } from "@core/src/features/products/application/find-for-assistant";
import { listCategoriesForAssistant } from "@core/src/features/products/application/list-categories-for-assistant";
import { readAssistantCategories, readAssistantCategoryCounts, readAssistantProductCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import { assistantSnapshot, type AssistantReadError, type AssistantReadOperation } from "@core/src/features/products/infrastructure/assistant-read";

export type { AssistantReadOperation };
import { findSkuOwner, readVocabulary, searchPage } from "@core/src/features/products/infrastructure/product-search-repository";
import { readProductInSnapshot } from "@core/src/features/products/infrastructure/repository";
import { describeVariantsForAssistant, type DescribeVariantsInput } from "@core/src/features/products/application/describe-variants-for-assistant";
import { listStockedForAssistant, type ListStockedInput } from "@core/src/features/products/application/list-stocked-for-assistant";
import { readDescribedVariants, readStockedProducts } from "@core/src/features/products/infrastructure/product-sales-repository";

const imageStorage = r2ImageStorageFromEnvironment();

async function resolvePhotos<Photo>(imageIds: readonly ImageId[], toPhoto: (image: ImageUrl) => Photo) {
  return map(await getImages(imageIds, imageStorage, imageRepository), ({ images, failures }) => ({
    images: images.map(toPhoto),
    failures: failures.map(({ id, code, message }) => ({ imageId: id as ImageId, code, message })),
  }));
}

/** Thumbnails of lists, orders, cart, checkout, picker, in-store sale and product detail: the small address. */
const resolveListImages = (imageIds: readonly ImageId[]) => resolvePhotos(imageIds, (image) => ({ id: image.id as ImageId, url: image.smallUrl }));
/** The public product page draws each photo in two sizes. */
const resolveCatalogPhotos = (imageIds: readonly ImageId[]) => resolvePhotos(imageIds, (image) => ({ id: image.id as ImageId, url: image.smallUrl, largeUrl: image.largeUrl }));

function countByCode(failures: readonly ListImageFailure[]) {
  return failures.reduce<Record<string, number>>((counts, { code }) => ({ ...counts, [code]: (counts[code] ?? 0) + 1 }), {});
}

/** One log entry per listing request, with failure kinds preserved; thumbnails are best effort. */
function reportListImageFailures(failures: readonly ListImageFailure[]) {
  log.error({ event: "product_list_images_unavailable", count: failures.length, codes: countByCode(failures), imageIds: failures.slice(0, 20).map(({ imageId }) => imageId) }, "product_list_images_unavailable");
}

export const listImages: ListImageDependencies = { resolve: resolveListImages, report: reportListImageFailures };

/** The ids of these images that exist for the company (RLS), in one query. */
export async function findImages(imageIds: readonly ImageId[]) {
  return map(await imageRepository.findMany(imageIds), (images) => new Set(images.map((image) => image.id as ImageId)) as ReadonlySet<ImageId>);
}

/** A photo is decorative: an image that does not resolve leaves the product without one and is reported with the others. */
async function readPickerCatalog(scope: StockScope, query: PickerCatalogQuery) {
  const found = await searchPickerCatalog(scope, query);
  if (!found.success) return found;
  const resolved = await resolveImages(found.data.flatMap(({ imageId }) => imageId ? [imageId as ImageId] : []), listImages);
  return ok(found.data.map(({ product, imageId }) => ({ ...product, photoUrl: (imageId && resolved.get(imageId as ImageId)) || null })));
}

export async function publishProductPhotosAdded(productId: ProductId) {
  const companyId = getCompanyId() as CompanyId;
  const published = await applicationEventBus().publishEvent("product_photos_added", { companyId, productId });
  if (!published.success) log.error({ event: "product_photos_added_publish_failed", companyId, productId, errorCode: published.error.code, err: published.error }, "product_photos_added_publish_failed");
  return published;
}

/** After the commit of a create or of a save that changed the name or the ordered photos; a failed publication is logged and recovered by `products:tag`. */
export async function publishProductAppearanceChanged(productId: ProductId) {
  const companyId = getCompanyId() as CompanyId;
  const published = await applicationEventBus().publishEvent("product_appearance_changed", { companyId, productId });
  if (!published.success) log.error({ event: "product_appearance_changed_publish_failed", companyId, productId, errorCode: published.error.code, err: published.error }, "product_appearance_changed_publish_failed");
  return published;
}

type Env = Readonly<Record<string, string | undefined>>;
export type ImageEmbedder = Readonly<{ model: EmbeddingModel; embedImage: EmbedImage }>;
export type VisualSearchSetup = Readonly<{ embedder: ImageEmbedder | null; visual: VisualSearch | null }>;

/** A model with no price in model-prices.ts would report its cost as unknown, so it fails at startup. */
const pricedModel = z.string().refine((model) => priceOf(model) !== null, "The model has no price in model-prices.ts");

// Unknown provider names or invalid tuning values fail at startup; empty values count as unset.
const visualEnvSchema = z.object({
  PRODUCT_MATCHER_PROVIDER: z.enum(["openai"]).default("openai"),
  PRODUCT_MATCHER_MODEL: pricedModel.default("gpt-6-luna"),
  PRODUCT_LOCATOR_PROVIDER: z.enum(["openai"]).default("openai"),
  PRODUCT_LOCATOR_MODEL: pricedModel.default("gpt-6-luna"),
  IMAGE_EMBEDDER_PROVIDER: z.enum(["local", "openai"]).default("local"),
  // The model that produces the embedding; unset means the provider's default (local: onnx-community/siglip2-base-patch16-224-ONNX, openai: text-embedding-3-small).
  IMAGE_EMBEDDER_MODEL: z.string().optional(),
  // Vision model the openai embedder uses to describe the image before embedding the description.
  IMAGE_DESCRIBE_MODEL: z.string().default("gpt-6-luna"),
  OPENAI_API_KEY: z.string().optional(),
  // The nearest products to the located crop, and the cap of the candidates the final choice sees (recent photos, image, tags and name together).
  PRODUCT_MATCH_CANDIDATES: z.coerce.number().int().min(1).max(MAX_CANDIDATES).default(5),
  PRODUCT_MATCH_FINAL_CANDIDATES: z.coerce.number().int().min(1).max(MAX_CANDIDATES).default(6),
  PRODUCT_MATCH_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.8),
  PRODUCT_MATCH_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  // The recent chat the locator reads with a photo: its last messages, each cut.
  PRODUCT_LOCATOR_CONTEXT_MESSAGES: z.coerce.number().int().min(0).max(12).default(6),
  PRODUCT_LOCATOR_CONTEXT_CHARS: z.coerce.number().int().min(1).max(1_000).default(300),
});

/** The candidates of every mention of a message, searched in one statement; the screenshot cascade searches its caption and located tags with it. */
const findMentions = (mentions: readonly MentionQuery[]) => findMentionCandidates(mentions, { searchMentions: (queries) => searchMentionsByCoverage(queries, mentionSearchLimits) });

/** Indexing embedder and visual step of the cascade from one env selection; both null (visual_search_disabled) without the provider key. */
export function createVisualSearch(env: Env): VisualSearchSetup {
  const config = visualEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  if (!config.OPENAI_API_KEY) {
    log.info({ event: "product_visual_search_disabled", reason: "missing_api_key" }, "product_visual_search_disabled");
    return { embedder: null, visual: null };
  }
  const client = new OpenAI({ apiKey: config.OPENAI_API_KEY, timeout: config.PRODUCT_MATCH_TIMEOUT_MS, maxRetries: 0 });
  let embedder: ImageEmbedder;
  switch (config.IMAGE_EMBEDDER_PROVIDER) {
    case "local": embedder = createLocalImageEmbedder({ modelId: config.IMAGE_EMBEDDER_MODEL ?? DEFAULT_LOCAL_IMAGE_MODEL, currentCompanyId: getCompanyId }); break;
    case "openai": embedder = createOpenAiImageEmbedder({ client, describeModel: config.IMAGE_DESCRIBE_MODEL,
      embedModel: config.IMAGE_EMBEDDER_MODEL ?? "text-embedding-3-small", currentCompanyId: getCompanyId });
  }
  let chooseProduct: VisualSearch["chooseProduct"];
  switch (config.PRODUCT_MATCHER_PROVIDER) {
    case "openai": chooseProduct = createOpenAIProductChooser({ client, model: config.PRODUCT_MATCHER_MODEL, timeoutMs: config.PRODUCT_MATCH_TIMEOUT_MS, companyId: getCompanyId });
  }
  let locateProduct: VisualSearch["locateProduct"];
  switch (config.PRODUCT_LOCATOR_PROVIDER) {
    case "openai": locateProduct = createOpenAIProductLocator({ client, model: config.PRODUCT_LOCATOR_MODEL, timeoutMs: config.PRODUCT_MATCH_TIMEOUT_MS, companyId: getCompanyId });
  }
  return { embedder, visual: { model: embedder.model, embedImage: embedder.embedImage, brightenDimPhoto, cropPostPhoto, cropImage, imageCandidates: config.PRODUCT_MATCH_CANDIDATES,
    finalCandidates: config.PRODUCT_MATCH_FINAL_CANDIDATES, companyId: getCompanyId, minConfidence: config.PRODUCT_MATCH_MIN_CONFIDENCE as MatchConfidence, locateProduct, chooseProduct,
    contextMessages: config.PRODUCT_LOCATOR_CONTEXT_MESSAGES, contextChars: config.PRODUCT_LOCATOR_CONTEXT_CHARS,
    hasIndexedProducts, findNearestProductImages, findFirstPhotos, findMentionCandidates: findMentions, readImage: (imageId) => readImageBytes(imageId, imageStorage, imageRepository) } };
}

const candidateEnvSchema = z.object({
  TEXT_MATCH_CANDIDATES: z.coerce.number().int().min(1).max(MAX_CANDIDATES).default(defaultTextMatchLimits.candidates),
  TEXT_MATCH_UNAVAILABLE_CANDIDATES: z.coerce.number().int().min(0).max(4).default(defaultTextMatchLimits.unavailableCandidates),
  // The staged reader's search of a message's mentions: candidates per mention and the pair budget of the one statement shared by all of them.
  READER_CANDIDATES_PER_MENTION: z.coerce.number().int().min(1).max(MAX_CANDIDATES).default(5),
  READER_MENTION_PAIR_BUDGET: z.coerce.number().int().positive().default(defaultMentionPairBudget),
  TEXT_MATCH_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(defaultTextMatchLimits.minSimilarity),
  TEXT_MATCH_PAIR_BUDGET: z.coerce.number().int().positive().default(defaultTextMatchLimits.pairBudget),
  TEXT_MATCH_MIN_WORDS: z.coerce.number().int().min(1).default(defaultTextMatchLimits.minWords),
  TEXT_MATCH_MAX_WORDS: z.coerce.number().int().min(1).default(defaultTextMatchLimits.maxWords),
  // Each tag a mention has counts this many name-similarity points in a product's rank; a product with tag matches and no name match is a candidate.
  TEXT_TAG_MATCH_WEIGHT: z.coerce.number().min(0).max(5).default(0.5),
  // The store vocabulary the reader's extraction and locator see: at most this many tags (by product count), read within this budget; a timeout gives an empty vocabulary.
  READER_TAG_VOCABULARY_MAX: z.coerce.number().int().min(1).max(2_000).default(300),
  READER_TAG_VOCABULARY_TIMEOUT_MS: z.coerce.number().int().min(50).max(5_000).default(300),
});

/** Message candidate search limits from env; invalid values fail at startup, empty values count as unset. */
export function createMessageCandidateLimits(env: Env) {
  const config = candidateEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  return { candidates: config.TEXT_MATCH_CANDIDATES, unavailableCandidates: config.TEXT_MATCH_UNAVAILABLE_CANDIDATES, minSimilarity: config.TEXT_MATCH_MIN_SIMILARITY, pairBudget: config.TEXT_MATCH_PAIR_BUDGET,
    minWords: config.TEXT_MATCH_MIN_WORDS, maxWords: config.TEXT_MATCH_MAX_WORDS, timeoutMs: 1_000 };
}

const messageCandidateLimits = createMessageCandidateLimits(process.env);

/** The limits of the mention search: the text search's, with the reader's candidates per mention and its own pair budget. */
export function createMentionSearchLimits(env: Env) {
  const config = candidateEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  return { ...createMessageCandidateLimits(env), candidates: config.READER_CANDIDATES_PER_MENTION, pairBudget: config.READER_MENTION_PAIR_BUDGET, tagWeight: config.TEXT_TAG_MATCH_WEIGHT };
}

/** The vocabulary read's limits from env: how many tags and how long the read may take. */
export function createTagVocabularyLimits(env: Env) {
  const config = candidateEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  return { limit: config.READER_TAG_VOCABULARY_MAX, timeoutMs: config.READER_TAG_VOCABULARY_TIMEOUT_MS };
}

const mentionSearchLimits = createMentionSearchLimits(process.env);
const tagVocabularyLimits = createTagVocabularyLimits(process.env);


const visualSearchSetup = createVisualSearch(process.env);
export const imageEmbedder = visualSearchSetup.embedder;
const readinessDependencies = { visualModel: visualSearchSetup.visual?.model ?? null, productPresence, hasIndexedProducts };

const identificationDependencies = {
  readQrCodes,
  findVariantsByCodes: async (codes: readonly VariantQrCode[]) => {
    const found = await findSellableVariantsByQrCodes(codes);
    return found.success ? ok(found.data.map((item) => ({ ...item, qrCode: item.qrCode as VariantQrCode, productId: item.productId as ProductId }))) : found;
  },
  visual: visualSearchSetup.visual,
};

const retryableIndexCodes: readonly PhotoIndexFailure["code"][] = ["PERSISTENCE_UNAVAILABLE", "IMAGE_STORAGE_UNAVAILABLE", "EMBEDDER_UNAVAILABLE"];

/** Handler of `product_photos_added`: logs each photo outcome and retries the job only when some photo failed with a retryable code. */
export const indexProductPhotosHandler: EventHandler<AppEvents, "product_photos_added"> = async (payload, metadata, context) => {
  const started = performance.now();
  const base = { companyId: payload.companyId, productId: payload.productId };
  if (!imageEmbedder) {
    log.debug({ event: "product_photos_index_skipped", ...base, reason: "visual_search_disabled" }, "product_photos_index_skipped");
    return ok(undefined);
  }
  const result = await withTenantIsolation(payload.companyId, () => indexProductPhotos({ productId: payload.productId }, {
    findPhotoIndexState, saveEmbedding, embedImage: imageEmbedder.embedImage, model: imageEmbedder.model,
    readImage: (imageId) => readImageBytes(imageId, imageStorage, imageRepository),
  }));
  if (!result.success) {
    log.error({ event: "product_photos_index_failed", ...base, eventId: metadata.eventId, errorCode: result.error.code, attempt: context.attempt, err: result.error }, "product_photos_index_failed");
    return err({ code: result.error.code, message: result.error.message, retryable: true });
  }
  const outcome = result.data;
  if (outcome.kind === "skipped") {
    log.debug({ event: "product_photos_index_skipped", ...base, reason: outcome.reason }, "product_photos_index_skipped");
    return ok(undefined);
  }
  if (outcome.indexed.length) log.info({ event: "product_photos_indexed", ...base, imageIds: outcome.indexed, indexedCount: outcome.indexed.length,
    failedCount: outcome.failed.length, model: imageEmbedder.model, durationMs: Math.round(performance.now() - started),
    queueLatencyMs: Math.max(0, Date.now() - Date.parse(metadata.occurredAt)) }, "product_photos_indexed");
  for (const failure of outcome.failed) logPhotoFailure(failure, base, metadata.eventId, context.attempt);
  const retryable = outcome.failed.find(({ code }) => retryableIndexCodes.includes(code));
  return retryable ? err({ code: retryable.code, message: retryable.message, retryable: true }) : ok(undefined);
};

/** A retryable failure is a warning until the last attempt. A permanent one is an error on the job's first attempt and debug on later retries, so one bad photo yields one error line per job. */
function logPhotoFailure(failure: PhotoIndexFailure, base: Readonly<{ companyId: string; productId: string }>, eventId: string, attempt: number) {
  const retryable = retryableIndexCodes.includes(failure.code);
  const level = retryable ? (attempt <= indexProductPhotosPolicy.retries ? "warn" : "error") : (attempt === 1 ? "error" : "debug");
  log[level]({ event: "product_photo_index_failed", ...base, imageId: failure.imageId, eventId, errorCode: failure.code, retryable, attempt,
    err: { code: failure.code, message: failure.message } }, "product_photo_index_failed");
}

export const products = {
  /** The main warehouse of the company of the tenant context; joins the transaction that creates its main branch. */
  /** The vocabulary of a store with no tags, for callers that have none to read. */
  emptyTagVocabulary,
  /** Runs `work` in one budgeted read snapshot that the assistant reads below join; `operation` names it in `product_search_failed`. */
  readForAssistant: <T, E extends AppError>(work: () => Promise<Result<T, E>>, operation: AssistantReadOperation): Promise<Result<T, E | AssistantReadError>> =>
    assistantSnapshot(operation)(work),
  /** Products by text, variant values, price, stock and catalog membership, 20 per page; joins the open snapshot or opens its own. */
  searchForAssistant: (input: AssistantProductSearch, scope: StockScope) =>
    searchForAssistant(input, { snapshot: assistantSnapshot("search"), readCategories: readAssistantCategories, readVocabulary, searchPage: (query) => searchPage(query, scope) }),
  /** One product by identifier or SKU with its variants in saved order; `null` when it does not exist. */
  findForAssistant: (reference: AssistantProductReference, scope: StockScope) =>
    findForAssistant(reference, { snapshot: assistantSnapshot("detail"), findSkuOwner, readProduct: (id) => readProductInSnapshot(id, scope), readCategories: readAssistantProductCategories }),
  /** Current names, combinations and the text match of the given variants, or of one product; joins the snapshot of the sales read that is open. */
  listCategoriesForAssistant: (input: Parameters<typeof listCategoriesForAssistant>[0]) =>
    listCategoriesForAssistant(input, { readCategories: readAssistantCategoryCounts }),

  describeVariantsForAssistant: (input: DescribeVariantsInput) => describeVariantsForAssistant(input, { readVariants: readDescribedVariants }),
  /** Products matching a text with stock today and created before a date, with their variants, and the counts that tell the empty answers apart; joins the open snapshot. */
  listStockedForAssistant: (input: ListStockedInput, scope: StockScope) => listStockedForAssistant(input, { readStocked: (criteria) => readStockedProducts(criteria, scope) }),
  identifyProductsInImage: (input: IdentifyInput, signal?: AbortSignal) => identifyProductsInImage(input, identificationDependencies, signal),
  /** Active variants and attribute values of these products, for the chat reader. Absent products are deleted ones. */
  findProductsForReading: (productIds: readonly ProductId[]) => findProductsForReading(productIds, { readRows: readProductRowsForReading, labelOf: (id: TaxonomyId) => tagLabel(loadTaxonomy(), id) }),
  /** The products whose name matches the most words of a message; a timeout returns no ids with `timedOut`. */
  findMessageCandidates: (text: string) => findMessageCandidates(text, { searchByCoverage: (words) => searchProductsByCoverage(words, messageCandidateLimits) }),
  /** The candidates of every mention of a message, searched in one statement; a timeout returns every mention empty with `timedOut`. */
  findMentionCandidates: findMentions,
  /** The tags at least one offered product of the company has, capped by product count and a short budget; a timeout gives an empty vocabulary with `timedOut`. */
  findTagVocabulary: () => findTagVocabulary({ companyId: getCompanyId() as CompanyId }, { taxonomy: loadTaxonomy(), limit: tagVocabularyLimits.limit,
    readOfferedTagCounts: (limit) => readOfferedTagCounts(limit, tagVocabularyLimits.timeoutMs) }),
  /** The version of the committed taxonomy, for what orders keeps next to a screenshot read. */
  taxonomyVersion: () => loadTaxonomy().version,
  catalogSearchReadiness: () => catalogSearchReadiness(readinessDependencies),
  /** Active variants of offered products (active and not hidden) with their stock: the buyer's cart and **Continuar**. */
  findOfferedVariants,
  /** The picker view of the sale catalog (offered products only), by search or by product ids, each with the URL of its first photo. */
  readPickerCatalog: (scope: StockScope, query: PickerCatalogQuery) => readPickerCatalog(scope, query),
  /** Sale price and tiers of any variant of the company, active or not, in one statement; absent variants are simply missing. */
  findVariantPricing,
  /** The in-store sale's catalog by parts, and the categories that have something in it, A–Z. */
  readSaleCatalog,
  listSaleCategories: async () => map(await readSaleCategories(), (categories) => [...categories].sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" }))),
  /** The variant of a scanned code; `null` when no variant has it. */
  findVariantByCode,
  findVariantByScannedCode,
  readStockByWarehouse,
  readVariantHoldings,
  listForCatalog: (criteria: Parameters<typeof listCatalogProducts>[0], scope: StockScope) =>
    listCatalogProducts(criteria, { repository: catalogProductRepositoryIn(scope), images: listImages }),
  /** The public URL of each image in one lookup; unresolved ids and a failed lookup are reported once and left out of the map. */
  resolveListImages: (imageIds: readonly ImageId[]) => resolveImages(imageIds, listImages),
  findVariantPhotos: (variantIds: readonly VariantId[]) => findVariantPhotos(variantIds, { findVariantImages, images: listImages }),
  listCatalogCategories: (input: Parameters<typeof listCatalogCategories>[0], scope: StockScope) =>
    listCatalogCategories(input, { repository: catalogProductRepositoryIn(scope), images: listImages }),
  listNewestPerCategory: (criteria: Parameters<typeof listNewestPerCategory>[0], scope: StockScope) =>
    listNewestPerCategory(criteria, { repository: catalogProductRepositoryIn(scope), images: listImages }),
  findForCatalog: (id: Parameters<typeof findCatalogProduct>[0], currency: Parameters<typeof findCatalogProduct>[1], scope: StockScope) =>
    findCatalogProduct(id, currency, { repository: catalogProductRepositoryIn(scope), images: { resolve: resolveCatalogPhotos, report: reportListImageFailures } }),
};
