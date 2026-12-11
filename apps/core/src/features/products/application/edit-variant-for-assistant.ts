import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProductBusinessError } from "@core/src/features/products/domain/errors";
import type { Product, ProductId, ProductVariant, VariantId } from "@core/src/features/products/domain/product";
import { matchVariantCombination } from "@core/src/features/products/domain/variant-match";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { toAssistantWriteIssues, type AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import { normalizeSku } from "@core/src/features/products/application/find-for-assistant";
import type { UpdateVariantInput } from "@core/src/features/products/application/update-variant";
import type { ChangeVariantStatusInput } from "@core/src/features/products/application/change-variant-status";

export type AssistantVariantRef = Readonly<{ productId: ProductId; combination: string | null }> | Readonly<{ sku: string }>;
/** Prices are integer cents; `null` clears the purchase price or the SKU. */
export type AssistantVariantChanges = Readonly<{ priceCents?: number; purchasePriceCents?: number | null; sku?: string | null; stock?: number; active?: boolean }>;
export type AssistantVariantEdit = Readonly<{ ref: AssistantVariantRef; changes: AssistantVariantChanges }>;
export type AssistantVariantEdited = Readonly<{ product: Product; before: ProductVariant; after: ProductVariant }>;
export type AssistantVariantInvalid = Readonly<{ code: "ASSISTANT_INVALID"; message: string; issues: readonly [AssistantWriteIssue, ...AssistantWriteIssue[]] }>;
export type EditVariantForAssistantError = AssistantVariantInvalid | ProductReadError
  | Extract<ProductBusinessError, { code: "PRODUCT_NOT_FOUND" | "VARIANT_NOT_FOUND" | "PRODUCT_WITHOUT_OPTIONS" }> | Readonly<{ code: "VARIANT_AMBIGUOUS"; message: string }>;

type Failure = Readonly<{ code: string; message: string }>;

export type EditVariantForAssistantDependencies = Readonly<{
  /** `SELECT … FOR UPDATE` on the product row; `false` when it does not exist for this company. */
  lockProduct: (id: ProductId) => Promise<Result<boolean, ProductReadError>>;
  loadProduct: (id: ProductId) => Promise<Result<Product | null, ProductReadError>>;
  /** The product that owns a normalized SKU, `null` when none does. */
  findSkuProduct: (normalizedSku: string) => Promise<Result<ProductId | null, ProductReadError>>;
  /** The form's variant actions bound to the caller's transaction; each locks and loads again. */
  updateVariant: (input: UpdateVariantInput) => Promise<Result<ProductId, Failure>>;
  changeVariantStatus: (input: ChangeVariantStatusInput) => Promise<Result<ProductId, Failure>>;
}>;

const cents = (value: number) => value / 100;

function updateInput(productId: ProductId, variantId: VariantId, changes: AssistantVariantChanges): UpdateVariantInput | null {
  const { priceCents, purchasePriceCents, sku, stock } = changes;
  if (priceCents === undefined && purchasePriceCents === undefined && sku === undefined && stock === undefined) return null;
  return { productId, variantId, ...sku === undefined ? {} : { sku }, ...priceCents === undefined ? {} : { salePrice: cents(priceCents) },
    ...purchasePriceCents === undefined ? {} : { purchasePrice: purchasePriceCents === null ? null : cents(purchasePriceCents) }, ...stock === undefined ? {} : { stock } };
}

/** The form's validation of a variant, as the issues the assistant's texts need. Anything else passes through. */
function translate(error: Failure): EditVariantForAssistantError {
  const issues = "issues" in error && Array.isArray(error.issues) ? toAssistantWriteIssues(error.issues) : [];
  // The unique index can refuse a SKU another write took after the precheck: the form's issue, on sku.
  if (error.code === "DUPLICATE_SKU") return { code: "ASSISTANT_INVALID", message: error.message, issues: [{ reason: "DUPLICATE_SKU", field: "sku" }] };
  if (error.code === "VALIDATION_ERROR" && issues.length > 0) return { code: "ASSISTANT_INVALID", message: error.message, issues: issues as AssistantVariantInvalid["issues"] };
  return error as EditVariantForAssistantError;
}

async function resolveProductId(ref: AssistantVariantRef, deps: EditVariantForAssistantDependencies): Promise<Result<ProductId, EditVariantForAssistantError>> {
  if ("productId" in ref) return ok(ref.productId);
  const owner = await deps.findSkuProduct(normalizeSku(ref.sku));
  if (!owner.success) return owner;
  return owner.data ? ok(owner.data) : err({ code: "VARIANT_NOT_FOUND", message: "Variant does not exist" });
}

function findVariant(product: Product, ref: AssistantVariantRef): Result<ProductVariant, EditVariantForAssistantError> {
  if ("sku" in ref) {
    const sku = normalizeSku(ref.sku);
    const found = product.variants.find((variant) => variant.sku !== undefined && normalizeSku(variant.sku) === sku);
    return found ? ok(found) : err({ code: "VARIANT_NOT_FOUND", message: "Variant does not exist" });
  }
  const matched = matchVariantCombination(product, ref.combination);
  return matched;
}

/**
 * Edits one variant for an assistant, inside the caller's transaction (it opens none). Locks and loads the product to find the variant, then runs one form action
 * per kind of change sent: `updateVariant` for price, purchase price, SKU and stock (stock through its `setVariantStock`), `changeVariantStatus` for `active`.
 * Answers the variant as it was under the lock and as it ended, with the product read again. A failed `Result` leaves the caller to roll back.
 */
export async function editVariantForAssistant(input: AssistantVariantEdit, deps: EditVariantForAssistantDependencies): Promise<Result<AssistantVariantEdited, EditVariantForAssistantError>> {
  const productId = await resolveProductId(input.ref, deps);
  if (!productId.success) return productId;
  const locked = await deps.lockProduct(productId.data);
  if (!locked.success) return locked;
  if (!locked.data) return err({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" });
  const loaded = await deps.loadProduct(productId.data);
  if (!loaded.success) return loaded;
  if (!loaded.data) return err({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" });
  const found = findVariant(loaded.data, input.ref);
  if (!found.success) return found;
  const before = found.data;
  if (input.changes.active !== undefined && loaded.data.options.length === 0) return err({ code: "PRODUCT_WITHOUT_OPTIONS", message: "Product has no options" });

  const update = updateInput(productId.data, before.id, input.changes);
  if (update) {
    const written = await deps.updateVariant(update);
    if (!written.success) return err(translate(written.error));
  }
  if (input.changes.active !== undefined) {
    const written = await deps.changeVariantStatus({ productId: productId.data, variantId: before.id, status: input.changes.active ? "active" : "inactive" });
    if (!written.success) return err(translate(written.error));
  }
  if (!update && input.changes.active === undefined) return ok({ product: loaded.data, before, after: before });
  const reloaded = await deps.loadProduct(productId.data);
  if (!reloaded.success) return reloaded;
  const after = reloaded.data?.variants.find((variant) => variant.id === before.id);
  return reloaded.data && after ? ok({ product: reloaded.data, before, after }) : err({ code: "VARIANT_NOT_FOUND", message: "Variant does not exist" });
}
