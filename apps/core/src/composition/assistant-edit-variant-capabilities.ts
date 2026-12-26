import { randomUUID } from "node:crypto";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { catalogStorefront, storeUrl, type StorefrontState } from "@core/src/features/catalog";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import type { RecordWrite, WriteTransaction } from "@core/src/features/assistants/application/product-write-ports";
import {
  editVariantByAssistant, editVariantTool, type EditVariantError, type EditVariantFailure, type EditVariantRequest, type VariantEdited, type VariantStorefront,
} from "@core/src/features/assistants/application/edit-variant-by-assistant";
import { diffVariantWrite, type AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { EditVariantToolDependencies } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import type { Display } from "@core/src/features/assistants/domain/order-projection";
import { productNotFoundMessage, variantNotFoundMessage, writeAnswerFailureMessage, writeFailureMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { nothingChanged, variantAmbiguousMessage, variantWithoutOptionsMessage } from "@core/src/features/assistants/presentation/tools/edit-variant-texts";
import { writeIssueLines } from "@core/src/features/assistants/presentation/tools/write-issue-texts";
import { assistantWriteTransaction, recordWrite } from "@core/src/composition/assistant-write-transaction";
import { productAssistantVariant } from "@core/src/features/products/product-assistant-variant";
import { readStorePlaces, storeStockScope, type ReadStorePlaces } from "@core/src/composition/assistant-places";
import { placesReadFailure } from "@core/src/composition/assistant-branch-filter";
import { writtenWarehouse } from "@core/src/features/assistants/domain/places";
import { warehouseRefusalMessage } from "@core/src/features/assistants/presentation/tools/place-texts";
import type { AssistantStock } from "@core/src/features/products/product-assistant-edit";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { products } from "@core/src/features/products/composition";
import type { AssistantVariantEdit, AssistantVariantEdited, EditVariantForAssistantError } from "@core/src/features/products/application/edit-variant-for-assistant";
import { toWriteIssues } from "@core/src/composition/assistant-write-issues";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import { parsePriceAmount } from "@core/src/features/products/domain/price-amount";
import type { Product, ProductId, ProductVariant } from "@core/src/features/products/domain/product";
import { authIssuer } from "@core/src/shared/infrastructure/auth";
import { log } from "@core/src/shared/infrastructure/logger";

type ReadError = Readonly<{ code: string; message: string }>;

/** What the capability needs of products, catalog and the write framework; the real bindings are below, tests bind fakes. */
export type EditVariantCapabilityPorts = Readonly<{
  /** The products feature's variant edit; runs inside the caller's transaction. */
  edit: (input: AssistantVariantEdit, userId: AssistantAccess["userId"], stock: AssistantStock) => Promise<Result<AssistantVariantEdited, EditVariantForAssistantError>>;
  /** The store's branches and warehouses, read once per call and before the write transaction. */
  readPlaces: ReadStorePlaces;
  /** A product's units per warehouse; runs inside the write transaction. */
  stockByWarehouse: (productId: ProductId, scope: StockScope) => ReturnType<typeof products.readStockByWarehouse>;
  describe: (companyId: AssistantAccess["companyId"]) => Promise<Result<StorefrontState, ReadError>>;
  transaction: WriteTransaction;
  recordWrite: RecordWrite;
  storeUrl: (subdomain: string, path?: string) => string;
  appLink: (productId: string) => string;
  display: Display;
  clock: () => Date;
  newId: () => string;
}>;

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "The change could not be saved" } as const;
const noOptionsLabel = "(sin opciones)";
const fieldNames: Readonly<Record<string, string>> = { salePrice: "precio", purchasePrice: "precio_compra", sku: "nuevo_sku", stock: "stock" };

const toCents = (amount: number) => Math.round(amount * 100);

/** The combination as the owner reads it, unclipped. */
function labelOf(product: Product, variant: ProductVariant): string {
  const values = product.options.map((option) => option.values.find((value) => value.id === variant.combination[option.id])?.name ?? "").filter((name) => name !== "");
  return values.length === 0 ? noOptionsLabel : values.join(" / ");
}

function auditableOf(product: Product, variant: ProductVariant): AuditableVariant {
  return {
    id: variant.id, label: labelOf(product, variant), sku: variant.sku ?? null, currency: variant.salePrice.currency, salePriceCents: toCents(variant.salePrice.amount),
    purchasePriceCents: variant.purchasePrice === undefined ? null : toCents(variant.purchasePrice.amount), stock: variant.stock.quantity, active: variant.status === "active",
  };
}

function editedOf(edited: AssistantVariantEdited): VariantEdited {
  const { product } = edited;
  return {
    product: { id: product.id, name: product.name, currency: product.currency, hidden: product.hidden, hasOptions: product.options.length > 0, activeVariantCount: product.variants.filter((variant) => variant.status === "active").length },
    before: auditableOf(product, edited.before), after: auditableOf(product, edited.after),
  };
}

type Sent = Readonly<{ price?: number; purchasePrice?: number | null }>;

/** Parses the prices the agent sent; each one that is not a valid amount is an issue worded with the store currency, nothing is written. */
function parsePrices(request: EditVariantRequest): Readonly<{ sent: Sent; issues: readonly Readonly<{ field: "salePrice" | "purchasePrice"; reason: "INVALID_PRICE" | "INVALID_PRECISION" }>[] }> {
  const { price, purchasePrice } = request.changes;
  const issues: { field: "salePrice" | "purchasePrice"; reason: "INVALID_PRICE" | "INVALID_PRECISION" }[] = [];
  const parsed: { price?: number; purchasePrice?: number | null } = {};
  if (price !== undefined) {
    const cents = parsePriceAmount(price);
    if (cents.success) parsed.price = cents.data; else issues.push({ field: "salePrice", reason: cents.error.reason });
  }
  if (purchasePrice !== undefined) {
    if (purchasePrice === null) parsed.purchasePrice = null;
    else {
      const cents = parsePriceAmount(purchasePrice);
      if (cents.success) parsed.purchasePrice = cents.data; else issues.push({ field: "purchasePrice", reason: cents.error.reason });
    }
  }
  return { sent: parsed, issues };
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A refused call; the reasons are codes, never names, SKUs or prices. Persistence failures are not rejections: `assistant_product_write_failed` covers them. */
function logRejected(access: AssistantAccess, errorCode: string, reasons: readonly string[]): void {
  log.info({
    event: "assistant_product_write_rejected", companyId: access.companyId, connectionId: access.connectionId, tool: editVariantTool, errorCode, reasons,
    issueCount: reasons.length, refusedLinks: 0, orphanedImages: 0,
  }, "assistant_product_write_rejected");
}

function logWritten(access: AssistantAccess, edited: Readonly<{ product: Readonly<{ id: string }>; before: AuditableVariant; after: AuditableVariant }>, auditId: string | null, startedAt: number): void {
  log.info({
    event: "assistant_product_written", companyId: access.companyId, connectionId: access.connectionId, tool: editVariantTool, productId: edited.product.id, variantId: edited.before.id,
    auditId, changedFields: diffVariantWrite(edited.before, edited.after).map((change) => change.field), photosAdded: 0, photosRemoved: 0, replayed: false, durationMs: Date.now() - startedAt,
  }, "assistant_product_written");
}

export function createEditVariantToolDependencies(ports: EditVariantCapabilityPorts): EditVariantToolDependencies {

  async function storeCurrency(access: AssistantAccess): Promise<string | null> {
    try {
      const described = await ports.describe(access.companyId);
      return described.success ? described.data.currency : null;
    } catch {
      return null;
    }
  }

  const sentText = (request: EditVariantRequest, field: string): string => {
    const raw = field === "purchasePrice" ? request.changes.purchasePrice : request.changes.price;
    return raw === undefined || raw === null ? "" : String(raw);
  };
  const variantName = (request: EditVariantRequest): string | null => (request.ref.kind === "sku" ? `SKU ${request.ref.sku}` : request.ref.combination);

  /** The products feature's issues, or the unparsed prices, as the plain issues the texts word; `null` when the store currency cannot be read. */
  async function issuesOf(
    found: readonly AssistantWriteIssue[], request: EditVariantRequest, access: AssistantAccess,
  ): Promise<readonly WriteIssue[] | null> {
    const currency = await storeCurrency(access);
    if (currency === null) return null;
    const variant = variantName(request);
    return toWriteIssues(found, {
      currency, display: ports.display, fieldNames,
      variantLabelOf: () => variant,
      rawAmountOf: (issue) => (issue.field === "salePrice" || issue.field === "purchasePrice" ? sentText(request, issue.field) : undefined),
      skuOf: () => (typeof request.changes.newSku === "string" ? request.changes.newSku.trim() : ""),
    });
  }

  /**
   * The failure a refused or failed edit answers with, inside the transaction so it rolls back. It reads nothing: a refused write can leave the transaction aborted,
   * so the issues of a refusal are kept in `refusal` and worded after the transaction ended, with the store currency.
   */
  function failureOf(error: EditVariantForAssistantError, refusal: { issues: readonly AssistantWriteIssue[] | null }): EditVariantFailure {
    switch (error.code) {
      case "PRODUCT_NOT_FOUND": return { code: "PRODUCT_NOT_FOUND", message: error.message };
      case "VARIANT_NOT_FOUND": case "VARIANT_AMBIGUOUS": case "PRODUCT_WITHOUT_OPTIONS": return { code: error.code, message: error.message };
      case "ASSISTANT_INVALID":
        refusal.issues = error.issues;
        return { code: "INVALID_INPUT", message: error.message, issues: [] };
      default: return unavailable;
    }
  }

  const readStorefront = (access: AssistantAccess) => async (): Promise<Result<VariantStorefront, ReadError>> => {
    const described = await ports.describe(access.companyId);
    if (!described.success) return described;
    const { catalog, currency } = described.data;
    return ok({
      published: catalog.kind === "published",
      customerLink: (productId, productCurrency) => catalog.kind === "published" && productCurrency === currency ? ports.storeUrl(catalog.subdomain, `/productos/${productId}`) : null,
    });
  };

  function toolError(error: EditVariantError): ToolRunError {
    switch (error.code) {
      case "PRODUCT_NOT_FOUND": return { code: "NOT_FOUND", message: productNotFoundMessage };
      case "VARIANT_NOT_FOUND": return { code: "NOT_FOUND", message: variantNotFoundMessage };
      case "VARIANT_AMBIGUOUS": return { code: "INVALID_INPUT", message: variantAmbiguousMessage };
      case "PRODUCT_WITHOUT_OPTIONS": return { code: "INVALID_INPUT", message: variantWithoutOptionsMessage };
      case "INVALID_INPUT": return { code: "INVALID_INPUT", message: writeIssueLines(error.issues).join(" ") };
      case "APPLIED_WITHOUT_ANSWER": return { code: "APPLIED_WITHOUT_ANSWER", message: writeAnswerFailureMessage };
      default: return { code: "FAILURE", message: writeFailureMessage };
    }
  }

  /**
   * The warehouse the call writes, and what its figures add up: a new count is of one warehouse, so before and after show that warehouse; without a count
   * they show the whole stock. `name` is set when the answer names it.
   */
  async function stockOf(request: EditVariantRequest, access: AssistantAccess): Promise<Result<Readonly<{ stock: AssistantStock; name?: string; everywhere?: StockScope }>, ToolRunError>> {
    const places = await ports.readPlaces(access.companyId);
    if (!places.success) return err(placesReadFailure(editVariantTool, access, places.error.code, writeFailureMessage));
    if (request.changes.stock === undefined) {
      return ok({ stock: { warehouseId: places.data.mainWarehouse.id as WarehouseId, scope: storeStockScope(places.data) } });
    }
    const found = writtenWarehouse(request.warehouse, places.data);
    if (!found.ok) {
      logRejected(access, "INVALID_INPUT", [`warehouse_${found.refusal.kind}`]);
      return err({ code: "INVALID_INPUT", message: warehouseRefusalMessage(found.refusal, nothingChanged) });
    }
    const warehouseId = found.place.id as WarehouseId;
    const counted = places.data.enabled ? { name: found.place.name, everywhere: storeStockScope(places.data) } : {};
    return ok({ stock: { warehouseId, scope: [warehouseId] }, ...counted });
  }

  return {
    appLink: ports.appLink,
    async edit(request, access) {
      const startedAt = Date.now();
      const rejected = (errorCode: string, reasons: readonly string[] = []) => logRejected(access, errorCode, reasons);
      if (request.ref.kind === "combination" && !uuid.test(request.ref.productId)) {
        rejected("PRODUCT_NOT_FOUND");
        return err({ code: "NOT_FOUND", message: productNotFoundMessage });
      }
      const prices = parsePrices(request);
      if (prices.issues.length > 0) {
        rejected("INVALID_INPUT", prices.issues.map((issue) => issue.reason));
        const issues = await issuesOf(prices.issues, request, access);
        return err(issues === null ? { code: "FAILURE", message: writeFailureMessage } : toolError({ code: "INVALID_INPUT", message: "Invalid price", issues }));
      }
      const sent = prices.sent;
      const warehouse = await stockOf(request, access);
      if (!warehouse.success) return warehouse;
      let auditId: string | null = null;
      let edited: VariantEdited | null = null;
      const refusal: { issues: readonly AssistantWriteIssue[] | null } = { issues: null };
      const result = await editVariantByAssistant(request, access, {
        transaction: ports.transaction, recordWrite: ports.recordWrite, clock: ports.clock,
        newId: () => { auditId = ports.newId(); return auditId; },
        readStorefront: readStorefront(access),
        editVariant: async (): Promise<Result<VariantEdited, EditVariantFailure>> => {
          const { ref, changes } = request;
          const written = await ports.edit({
            ref: ref.kind === "sku" ? { sku: ref.sku } : { productId: ref.productId as ProductId, combination: ref.combination },
            changes: {
              ...sent.price === undefined ? {} : { priceCents: sent.price }, ...sent.purchasePrice === undefined ? {} : { purchasePriceCents: sent.purchasePrice },
              ...changes.newSku === undefined ? {} : { sku: changes.newSku }, ...changes.stock === undefined ? {} : { stock: changes.stock }, ...changes.active === undefined ? {} : { active: changes.active },
            },
          }, access.userId, warehouse.data.stock);
          if (!written.success) return err(failureOf(written.error, refusal));
          const { name, everywhere, stock } = warehouse.data;
          let result: VariantEdited = { ...editedOf(written.data), ...name === undefined ? {} : { warehouse: { id: stock.warehouseId, name } } };
          // The count is one warehouse's: the notice of a deactivation speaks of the units in all of them.
          if (everywhere !== undefined && changes.active === false) {
            const read = await ports.stockByWarehouse(written.data.product.id, everywhere);
            if (!read.success) return err(unavailable);
            const units = read.data.find((variant) => variant.variantId === written.data.after.id)?.units ?? [];
            result = { ...result, unitsInAllWarehouses: units.reduce((sum, place) => sum + place.quantity, 0) };
          }
          edited = result;
          return ok(result);
        },
      });
      if (!result.success && result.error.code === "INVALID_INPUT" && refusal.issues !== null) {
        rejected("INVALID_INPUT", [...new Set(refusal.issues.map((issue) => issue.reason))]);
        const issues = await issuesOf(refusal.issues, request, access);
        return err(issues === null || issues.length === 0 ? { code: "FAILURE", message: writeFailureMessage } : toolError({ code: "INVALID_INPUT", message: result.error.message, issues }));
      }
      if (!result.success) {
        const { code } = result.error;
        if (code === "PRODUCT_NOT_FOUND" || code === "VARIANT_NOT_FOUND" || code === "VARIANT_AMBIGUOUS" || code === "PRODUCT_WITHOUT_OPTIONS") rejected(code);
        // The write committed with its audit row but the answer could not be built: it is still a written event.
        if (code === "APPLIED_WITHOUT_ANSWER" && edited !== null) logWritten(access, edited, auditId, startedAt);
        return err(toolError(result.error));
      }
      const { data } = result;
      if (data.changed) logWritten(access, data, auditId, startedAt);
      else log.info({ event: "assistant_product_write_unchanged", companyId: access.companyId, connectionId: access.connectionId, tool: editVariantTool, productId: data.product.id, variantId: data.before.id }, "assistant_product_write_unchanged");
      return warehouse.data.name === undefined ? result : ok({ ...data, warehouse: warehouse.data.name });
    },
  };
}

export const editVariantToolDependencies: EditVariantToolDependencies = createEditVariantToolDependencies({
  edit: (input, userId, stock) => productAssistantVariant.edit(input, userId, stock),
  readPlaces: readStorePlaces,
  stockByWarehouse: (productId, scope) => products.readStockByWarehouse(productId, scope),
  describe: (companyId) => catalogStorefront.describe(companyId),
  transaction: assistantWriteTransaction, recordWrite,
  storeUrl: (subdomain, path) => storeUrl(subdomain as CatalogSubdomain, path).toString(),
  appLink: (productId) => `${authIssuer}/products/${productId}`,
  display: defaultDisplay, clock: () => new Date(), newId: randomUUID,
});
