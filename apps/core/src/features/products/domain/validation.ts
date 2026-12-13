import { z } from "zod";
import { currencies } from "@shared/money";
import { checkVolumePrices, maxVolumeUnitPrice, salePriceConflict, type VolumePriceIssue, type VolumePriceRow } from "@shared/volume-prices";
import type { ProductField, ProductValidationReason, ValidationIssue, VariantField } from "@core/src/features/products/domain/errors";
import type { VariantId } from "@core/src/features/products/domain/product";
import { parseStockCount } from "@core/src/features/products/domain/stock-level";

const MAX_NAME = 200;
const MAX_DESCRIPTION = 5000;
const MAX_SKU = 100;

type DomainIssue = ProductValidationReason & { readonly message: string };
export type VariantRef = Readonly<{ scope: "newVariant"; index: number }> | Readonly<{ scope: "variant"; variantId: string }>;
type TranslationOptions = Readonly<{ variantFallback: VariantField; missingVariantsReason: "REQUIRED" | "INVALID_TYPE"; variantRef: (index: number) => VariantRef }>;

const productFields: readonly ProductField[] = ["name", "description", "photoIds", "currency", "options", "variants"];
const variantFields: readonly VariantField[] = ["id", "values", "sku", "salePrice", "purchasePrice", "initialStock"];

const codePoints = (value: string) => [...value].length;
const normalize = (value: string) => value.trim().toLowerCase();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addIssue<T>(ctx: z.core.$RefinementCtx<T>, issue: DomainIssue, path?: PropertyKey[]): void {
  ctx.addIssue({ code: "custom", message: issue.message, params: issue, ...(path ? { path } : {}) });
}

const name = z.string().trim().superRefine((value, ctx) => {
  if (!value) addIssue(ctx, { reason: "REQUIRED", message: "Name is required" });
  else if (codePoints(value) > MAX_NAME) addIssue(ctx, { reason: "TOO_LONG", maxLength: MAX_NAME, message: "Name exceeds maximum length" });
});

const description = z.string().superRefine((value, ctx) => {
  if (codePoints(value) > MAX_DESCRIPTION) addIssue(ctx, { reason: "TOO_LONG", maxLength: MAX_DESCRIPTION, message: "Description exceeds maximum length" });
});

const currency = z.enum(currencies);

const sku = z.string().trim().superRefine((value, ctx) => {
  if (value && codePoints(value) > MAX_SKU) addIssue(ctx, { reason: "TOO_LONG", maxLength: MAX_SKU, message: "SKU exceeds maximum length" });
});

const createSku = sku.nullable().transform((value) => (value === "" || value === null ? undefined : value)).optional();
const updateSku = sku.transform((value) => (value === "" ? null : value)).nullable().optional();

const price = (minimum: number) =>
  z
    .unknown()
    .superRefine((value, ctx) => {
      if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maxVolumeUnitPrice) {
        addIssue(ctx, { reason: "INVALID_PRICE", minimum, maximum: maxVolumeUnitPrice, message: "Invalid price" });
        return;
      }
      if (!/^\d+(?:\.\d{1,2})?$/.test(value.toString())) addIssue(ctx, { reason: "INVALID_PRECISION", maxDecimals: 2, message: "Price has too many decimals" });
    })
    .pipe(z.number());

const salePrice = price(0.01);
const purchasePrice = price(0);

const initialStock = z.preprocess(
  (value) => value ?? 0,
  z
    .unknown()
    .superRefine((value, ctx) => {
      if (!parseStockCount(value).success) addIssue(ctx, { reason: "INVALID_STOCK", message: "Invalid stock" });
    })
    .pipe(z.number()),
);

const createVariant = z.object({
  sku: createSku,
  salePrice,
  purchasePrice: z.preprocess((value) => (value === null ? undefined : value), purchasePrice.optional()),
  initialStock,
});

/** Every row that shares a SKU with another row of the request is reported, not only the later ones. */
function checkUniqueSkus(items: readonly unknown[], ctx: z.core.$RefinementCtx): void {
  const groups = new Map<string, number[]>();
  items.forEach((item, index) => {
    const value = isRecord(item) && typeof item.sku === "string" ? item.sku.trim() : "";
    if (value) groups.set(normalize(value), [...groups.get(normalize(value)) ?? [], index]);
  });
  for (const group of groups.values()) if (group.length > 1) for (const index of group) addIssue(ctx, { reason: "DUPLICATE_SKU", message: "Repeated SKU" }, [index, "sku"]);
}

export const createProductSchema = z.object({
  name: z.preprocess((value) => (typeof value === "string" ? value : ""), name),
  description: description.nullable().optional(),
  currency,
  variants: z
    .array(createVariant)
    .superRefine((items, ctx) => {
      if (Array.isArray(items)) checkUniqueSkus(items, ctx);
    }, { when: () => true })
    .superRefine((items, ctx) => {
      let total = 0;
      for (const item of items) {
        if (item.initialStock > Number.MAX_SAFE_INTEGER - total) {
          addIssue(ctx, { reason: "INVALID_TOTAL_STOCK", message: "Total stock exceeds the supported range" });
          break;
        }
        total += item.initialStock;
      }
    }),
});

const updateVariant = z.preprocess(
  (value) => (isRecord(value) && (typeof value.id !== "string" || !value.id) ? { id: value.id } : value),
  z.object({
    id: z
      .preprocess((value) => (typeof value === "string" ? value : ""), z.string().superRefine((value, ctx) => {
        if (!value) addIssue(ctx, { reason: "REQUIRED", message: "Variant ID is required" });
      }))
      .transform((value) => value as VariantId),
    sku: updateSku,
    salePrice: salePrice.optional(),
    purchasePrice: purchasePrice.nullable().optional(),
  }),
);

function checkUniqueVariants(items: readonly unknown[], supplied: ReadonlySet<string>, ctx: z.core.$RefinementCtx): void {
  const ids = new Set<string>();
  const skus = new Set<string>();
  items.forEach((item, index) => {
    if (!isRecord(item)) return;
    if (typeof item.id === "string" && item.id) {
      if (ids.has(item.id)) addIssue(ctx, { reason: "DUPLICATE_VARIANT", message: "Repeated variant" }, [index, "id"]);
      else if (!supplied.has(item.id)) addIssue(ctx, { reason: "VARIANT_NOT_FOUND", message: "Variant does not belong to the product" }, [index, "id"]);
      ids.add(item.id);
    }
    const value = typeof item.sku === "string" ? item.sku.trim() : undefined;
    if (value) {
      const normalized = normalize(value);
      if (skus.has(normalized)) addIssue(ctx, { reason: "DUPLICATE_SKU", message: "Repeated SKU" }, [index, "sku"]);
      skus.add(normalized);
    }
  });
}

/** The variant patch of `updateVariant`: the only place a price or SKU is edited outside the editor's save. */
export function variantPatchSchema(suppliedVariantIds: ReadonlySet<string>) {
  return z.object({
    variants: z
      .array(updateVariant)
      .default([])
      .superRefine((items, ctx) => {
        if (Array.isArray(items)) checkUniqueVariants(items, suppliedVariantIds, ctx);
      }, { when: () => true }),
  });
}

function invalidType(field: ProductField | VariantField, variantLevel: boolean): DomainIssue {
  if (variantLevel) return { reason: "INVALID_TYPE", message: "Invalid variant" };
  switch (field) {
    case "name": return { reason: "INVALID_TYPE", message: "Name must be text" };
    case "description": return { reason: "INVALID_TYPE", message: "Description must be text" };
    case "photoIds": return { reason: "INVALID_TYPE", message: "Photos must be a list of identifiers" };
    case "options": return { reason: "INVALID_TYPE", message: "Options must be a list" };
    case "variants": return { reason: "INVALID_TYPE", message: "Variants must be a list" };
    case "sku": return { reason: "INVALID_TYPE", message: "SKU must be text" };
    default: return { reason: "INVALID_TYPE", message: "Invalid value" };
  }
}

function reasonFor(issue: z.core.$ZodIssue, field: ProductField | VariantField, variantLevel: boolean, options: TranslationOptions): DomainIssue {
  if (issue.code === "custom" && issue.params) return issue.params as DomainIssue;
  if (field === "currency") return { reason: "INVALID_CURRENCY", message: "Unsupported currency" };
  if (field === "variants" && options.missingVariantsReason === "REQUIRED" && (issue.code === "invalid_type" || issue.code === "too_small")) {
    return { reason: "REQUIRED", message: "At least one variant is required" };
  }
  if (issue.code === "too_small") return { reason: "REQUIRED", message: "This field is required" };
  return invalidType(field, variantLevel);
}

function isProductField(value: unknown): value is ProductField {
  return typeof value === "string" && productFields.some((field) => field === value);
}

function isVariantField(value: unknown): value is VariantField {
  return typeof value === "string" && variantFields.some((field) => field === value);
}

export function toValidationIssues(error: z.ZodError, options: TranslationOptions): readonly ValidationIssue[] {
  return error.issues.map((issue): ValidationIssue => {
    const path = issue.path;
    if (path[0] === "variants" && typeof path[1] === "number") {
      const variantLevel = !isVariantField(path[2]);
      const field = variantLevel ? options.variantFallback : (path[2] as VariantField);
      return { ...options.variantRef(path[1]), field, ...reasonFor(issue, field, variantLevel, options) };
    }
    const field: ProductField = isProductField(path[0]) ? path[0] : "variants";
    return { scope: "product", field, ...reasonFor(issue, field, false, options) };
  });
}

type TierRow = Readonly<{ minQuantity: number; unitPrice: number }>;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** A sale price the price rules accept, so the tier checks compare against a real price and never repeat its own issue. */
export function usableSalePrice(value: unknown): number | null {
  return isNumber(value) && value >= 0.01 && value <= maxVolumeUnitPrice ? value : null;
}

function tierIssue(issue: VolumePriceIssue, ref: VariantRef): ValidationIssue {
  const base = { ...ref, field: "volumePrices" as const, ...(issue.tierIndex === null ? {} : { tierIndex: issue.tierIndex }) };
  switch (issue.reason) {
    case "INVALID_PRICE": return { ...base, reason: issue.reason, minimum: 0.01, maximum: maxVolumeUnitPrice, message: "Invalid volume price" };
    case "INVALID_PRECISION": return { ...base, reason: issue.reason, maxDecimals: 2, message: "Volume price has too many decimals" };
    case "REQUIRED": return { ...base, reason: issue.reason, message: "Volume price needs a quantity and a price" };
    case "INVALID_MIN_QUANTITY": return { ...base, reason: issue.reason, message: "Invalid minimum quantity" };
    case "DUPLICATE_MIN_QUANTITY": return { ...base, reason: issue.reason, message: "Repeated minimum quantity" };
    case "NOT_BELOW_SALE_PRICE": return { ...base, reason: issue.reason, message: "Volume price must be below the sale price" };
    case "NOT_DECREASING": return { ...base, reason: issue.reason, message: "Volume prices must go down as the minimum goes up" };
    case "TOO_MANY_VOLUME_PRICES": return { ...base, reason: issue.reason, message: "Too many volume prices" };
  }
}

/**
 * Every issue of a sent tier list, with the variant it belongs to, the tier's position in the sent list and `field: "volumePrices"`.
 * `salePrice` null skips the comparison with the sale price (the price itself is invalid and reported on its own).
 */
export function volumePriceIssues(rows: unknown, salePrice: number | null, ref: VariantRef): readonly ValidationIssue[] {
  if (!Array.isArray(rows)) return [{ ...ref, field: "volumePrices", reason: "INVALID_TYPE", message: "Volume prices must be a list" }];
  const checked = rows.map((row): VolumePriceRow => {
    const item = typeof row === "object" && row !== null ? row as Record<string, unknown> : {};
    return { minQuantity: isNumber(item.minQuantity) ? item.minQuantity : null, unitPrice: isNumber(item.unitPrice) ? item.unitPrice : null };
  });
  return checkVolumePrices(checked, salePrice).map((issue) => tierIssue(issue, ref));
}

/** The stored tiers the sale price after the request is not above: one issue on `salePrice` that names the conflicting tier itself. */
export function salePriceConflictIssues(salePrice: number, stored: readonly TierRow[], ref: VariantRef): readonly ValidationIssue[] {
  const tier = salePriceConflict(salePrice, stored);
  return tier === null ? [] : [{ ...ref, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: tier.unitPrice, minQuantity: tier.minQuantity,
    message: "Sale price must be above the volume prices" }];
}
