import { err, ok } from "@shared/functional";
import { randomUUID } from "node:crypto";
import { catalogStorefront, storeUrl } from "@core/src/features/catalog";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import type { Product, ProductId } from "@core/src/features/products/domain/product";
import { parsePriceAmount } from "@core/src/features/products/domain/price-amount";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import { productAssistantEdit } from "@core/src/features/products/product-assistant-edit";
import { productRepository } from "@core/src/features/products/infrastructure/repository";
import { publicImageUrl } from "@core/src/shared/images";
import { authIssuer } from "@core/src/shared/infrastructure/auth";
import { log } from "@core/src/shared/infrastructure/logger";
import { photoLinkConfig, photoLinkPorts } from "@core/src/composition/assistant-photo-links";
import { assistantWriteTransaction, recordWrite } from "@core/src/composition/assistant-write-transaction";
import type { Display } from "@core/src/features/assistants/domain/order-projection";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { WriteFailure } from "@core/src/features/assistants/application/product-write-ports";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import { noOptionsLabel, type AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";
import {
  editProductByAssistant, type EditProductDependencies, type EditProductRequest, type EditedProduct, type StorefrontForWrite, type WriteLog,
} from "@core/src/features/assistants/application/edit-product-by-assistant";
import { createEditProductTool } from "@core/src/features/assistants/presentation/tools/edit-product-tool";

const unavailable: WriteFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "The change could not be saved" };
const maxPriceCents = 99_999_999_999;

// TEMPORARY. The shared mapper is `src/composition/assistant-write-issues.ts` (T9, `toWriteIssues` with this same signature). This local adapter handles only
// the reasons an edit can reach and is replaced by that import once T9 is merged into the integration branch.
type IssueContext = Readonly<{
  currency: string;
  display: Display;
  variantLabelOf: (variantIndex: number | undefined) => string | null;
  rawAmountOf: (issue: AssistantWriteIssue) => string | undefined;
}>;
const spanishFieldNames: Readonly<Record<string, string>> = { name: "nombre", description: "descripcion", photoIds: "fotos", categories: "categorias", salePrice: "precio" };
const symbolOf = (context: IssueContext) => context.display.money({ amount: 0, currency: context.currency }).replace(/[\d.,\s]+$/, "").trim();

function toWriteIssues(issues: readonly AssistantWriteIssue[], context: IssueContext): WriteIssue[] {
  const symbol = symbolOf(context);
  const money = (units: number) => context.display.money({ amount: units, currency: context.currency });
  return issues.map((issue): WriteIssue => {
    const variant = context.variantLabelOf(issue.variantIndex);
    const field = spanishFieldNames[issue.field] ?? issue.field;
    const other = (): WriteIssue => ({ reason: "OTHER", field, variant });
    const raw = context.rawAmountOf(issue);
    const amount = raw === undefined ? undefined : `${symbol} ${raw}`.trim();
    switch (issue.reason) {
      case "REQUIRED": return { reason: "REQUIRED", field };
      case "TOO_LONG": return issue.limit === undefined ? other() : { reason: "TOO_LONG", field, limit: issue.limit };
      case "INVALID_PRICE": {
        const minimum = issue.amountCents === undefined ? 0.01 : issue.amountCents / 100;
        return { reason: "INVALID_PRICE", variant, amount: amount ?? money(minimum), minimum: money(minimum), maximum: money(issue.limit ?? maxPriceCents / 100) };
      }
      case "INVALID_PRECISION": return { reason: "INVALID_PRECISION", variant, amount: amount ?? "", maxDecimals: issue.limit ?? 2 };
      case "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE":
        return issue.amountCents === undefined ? other() : { reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", variant, salePrice: amount ?? "", volumePrice: money(issue.amountCents / 100) };
      case "TOO_MANY_PHOTOS": return issue.limit === undefined ? other() : { reason: "TOO_MANY_PHOTOS", limit: issue.limit, value: null };
      case "DUPLICATE_PHOTO": return { reason: "DUPLICATE_PHOTO" };
      case "TOO_MANY_CATEGORIES": return issue.limit === undefined ? other() : { reason: "TOO_MANY_CATEGORIES", limit: issue.limit };
      case "UNKNOWN_CATEGORY": return issue.categoryName === undefined ? other() : { reason: "UNKNOWN_CATEGORY", category: issue.categoryName, storeCategories: issue.storeCategories ?? [] };
      default: return other();
    }
  });
}

/** The price text the agent sent as the lines quote it, with the dot as the decimal separator. */
const rawText = (raw: string | number) => String(raw).trim().replace(",", ".");

/** The agent's `precio` parsed to cents by the products feature's own parser; a refusal is the issue the agent receives. */
type ParsedPrice = Readonly<{ valid: true; cents: number | undefined }> | Readonly<{ valid: false; issues: readonly WriteIssue[] }>;
function parsePrice(request: Readonly<{ price?: string | number; currency: string }>, display: Display): ParsedPrice {
  if (request.price === undefined) return { valid: true, cents: undefined };
  const parsed = parsePriceAmount(request.price);
  if (parsed.success) return { valid: true, cents: parsed.data };
  const text = rawText(request.price);
  const money = (cents: number) => display.money({ amount: cents / 100, currency: request.currency });
  return { valid: false, issues: [parsed.error.reason === "INVALID_PRECISION"
    ? { reason: "INVALID_PRECISION", variant: null, amount: text, maxDecimals: 2 }
    : { reason: "INVALID_PRICE", variant: null, amount: text, minimum: money(1), maximum: money(maxPriceCents) }] };
}

/** The labels of the stored variants, as the answers name them: option values in option order, «(sin opciones)» for the only variant of a product without options. */
function variantLabel(product: Product, variant: Product["variants"][number]): string {
  if (product.options.length === 0) return noOptionsLabel;
  return product.options.map((option) => option.values.find((value) => value.id === variant.combination[option.id])?.name ?? "").join(" / ");
}

function auditable(product: Product, categories: readonly string[]): AuditableProduct {
  const description = product.description?.trim() ?? "";
  return {
    name: product.name, description: description === "" ? null : product.description ?? null, hidden: product.hidden, currency: product.currency, categories,
    photoIds: product.photoIds.map(String),
    variants: product.variants.map((variant) => ({ id: variant.id, label: variantLabel(product, variant), active: variant.status === "active", priceCents: Math.round(variant.salePrice.amount * 100) })),
  };
}

type Issues = Readonly<{ code: "INVALID_INPUT"; message: string; issues: readonly WriteIssue[] }>;
const invalid = (issues: readonly WriteIssue[]): Issues => ({ code: "INVALID_INPUT", message: "The product could not be edited", issues });

/** The issues of the products rules as the agent reads them: variants are named by their stored combination, a photo issue by the product's name. */
function issuesOf(issues: readonly AssistantWriteIssue[], request: Readonly<{ productName: string; currency: string; price?: string | number }>, display: Display): WriteIssue[] {
  const priced = request.price === undefined ? undefined : parsePriceAmount(request.price);
  const raw = priced?.success ? display.money({ amount: priced.data / 100, currency: request.currency }).replace(/^\D+/, "").trim() : undefined;
  const mapped = toWriteIssues(issues, {
    currency: request.currency, display,
    variantLabelOf: () => null,
    rawAmountOf: () => raw,
  });
  return mapped.map((issue, index) => {
    const source = issues[index];
    if (source?.reason === "PHOTO_NOT_FOUND") return { reason: "PHOTO_NOT_FOUND", product: request.productName };
    if (issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" || issue.reason === "INVALID_PRICE" || issue.reason === "INVALID_PRECISION") {
      const values = source?.variantValues ?? [];
      return { ...issue, variant: values.length === 0 ? null : values.join(" / ") };
    }
    return issue;
  });
}

type EditPorts = Readonly<{
  readForWrite: typeof productAssistantEdit.readForWrite;
  precheck: typeof productAssistantEdit.precheck;
  edit: typeof productAssistantEdit.edit;
  getProduct: (id: ProductId) => ReturnType<typeof productRepository.get>;
  photoUrl: (storageKey: string) => Promise<string | null>;
  describe: typeof catalogStorefront.describe;
}>;
const realPorts: EditPorts = {
  readForWrite: productAssistantEdit.readForWrite, precheck: productAssistantEdit.precheck, edit: productAssistantEdit.edit,
  getProduct: (id) => productRepository.get(id), photoUrl: publicImageUrl, describe: (companyId) => catalogStorefront.describe(companyId),
};

const logOf: WriteLog = {
  info: (event, fields) => log.info({ event, ...fields }, event),
  error: (event, fields) => log.error({ event, ...fields }, event),
};

/** Binds the edit use case to the products operations, the guarded link import, the write transaction and the audit. Ports are replaceable only by tests. */
export function editProductDependencies(companyId: () => string, overrides: Partial<EditProductDependencies> = {}, ports: EditPorts = realPorts, display: Display = defaultDisplay): EditProductDependencies {
  async function addressOf(storageKey: string): Promise<string | null> {
    try {
      return await ports.photoUrl(storageKey);
    } catch {
      return null;
    }
  }
  return {
    ...photoLinkPorts,
    transaction: assistantWriteTransaction,
    recordWrite,
    importDeadlineMs: photoLinkConfig.importDeadlineMs,
    clock: () => new Date(),
    newId: randomUUID,
    log: logOf,
    ...overrides,
    async readForEdit(productId) {
      const read = await ports.readForWrite(productId as ProductId);
      if (!read.success) return err(unavailable);
      if (read.data === null) return ok(null);
      const product = await ports.getProduct(productId as ProductId);
      if (!product.success || product.data === null) return product.success ? ok(null) : err(unavailable);
      const photos = await Promise.all(read.data.photos.map(async (photo) => ({ imageId: photo.imageId, url: await addressOf(photo.storageKey), sourceUrl: photo.sourceUrl })));
      return ok({ name: product.data.name, currency: product.data.currency, photos });
    },
    async precheckEdit(request) {
      const price = parsePrice(request, display);
      const checked = await ports.precheck({
        productId: request.productId as ProductId,
        patch: {
          ...request.name === undefined ? {} : { name: request.name },
          ...request.description === undefined ? {} : { description: request.description },
          ...price.valid && price.cents !== undefined ? { priceCents: price.cents } : {},
          ...request.categoryNames === undefined ? {} : { categoryNames: request.categoryNames },
          ...request.hidden === undefined ? {} : { hidden: request.hidden },
        },
      });
      if (!checked.success) return err(checked.error.code === "PRODUCT_NOT_FOUND" ? checked.error : unavailable);
      return ok([...price.valid ? [] : price.issues, ...issuesOf(checked.data, request, display)]);
    },
    async editProduct(request: EditProductRequest) {
      const price = parsePrice(request, display);
      if (!price.valid) return err(invalid(price.issues));
      const edited = await ports.edit({
        productId: request.productId as ProductId,
        patch: {
          ...request.name === undefined ? {} : { name: request.name },
          ...request.description === undefined ? {} : { description: request.description },
          ...price.cents === undefined ? {} : { priceCents: price.cents },
          ...request.categoryNames === undefined ? {} : { categoryNames: request.categoryNames },
          ...request.hidden === undefined ? {} : { hidden: request.hidden },
          ...request.photos === undefined ? {} : { photos: { mode: request.photos.mode, entries: request.photos.entries.map((entry) => ({ kind: entry.kind, imageId: entry.imageId as never })) } },
        },
      });
      if (edited.success) {
        const value = edited.data;
        const result: EditedProduct = {
          before: auditable(value.before, value.beforeCategories), after: auditable(value.after, value.afterCategories), hidLastOffered: value.hidLastOffered,
        };
        return ok(result);
      }
      const { error } = edited;
      if (error.code === "PRODUCT_NOT_FOUND") return err({ code: "PRODUCT_NOT_FOUND" as const, message: error.message });
      if (error.code === "ASSISTANT_INVALID") return err(invalid(issuesOf(error.issues, request, display)));
      log.error({ event: "assistant_product_write_failed", companyId: companyId(), tool: "editar_producto", stage: "transaction", errorCode: error.code }, "assistant_product_write_failed");
      return err(unavailable);
    },
    async readStorefront() {
      const described = await ports.describe(companyId() as never);
      if (!described.success) return err(unavailable);
      const { catalog } = described.data;
      if (catalog.kind !== "published") return ok<StorefrontForWrite>({ kind: "not_published" });
      return ok<StorefrontForWrite>({ kind: "published", customerBase: storeUrl(catalog.subdomain as CatalogSubdomain, "/productos/").toString() });
    },
  };
}

export const editProductTool = createEditProductTool({
  appLink: (productId) => `${authIssuer}/products/${productId}`,
  edit: (input, access) => editProductByAssistant(input, access, editProductDependencies(() => access.companyId)),
  log: logOf,
});

