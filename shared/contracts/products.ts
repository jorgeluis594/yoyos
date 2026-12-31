import { z } from "zod";
import { currencies } from "@shared/money";
import { categoryLimits } from "@shared/product-categories";

const productIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const uuidSchema = z.uuid();
const moneySchema = z.object({ amount: z.number(), currency: z.enum(currencies) }).readonly();

export const productOptionLimits = { options: 3, valuesPerOption: 30, variants: 100, nameLength: 30 } as const;
export const productPhotoLimits = { maxPhotos: 12 } as const;
export const normalizeOptionText = (value: string) => value.trim().toLowerCase();

// Requests are strict: an unknown field is a client bug.
const optionRequestSchema = z.strictObject({
  id: uuidSchema,
  name: z.string(),
  values: z.array(z.strictObject({ id: uuidSchema, name: z.string() })),
  valueForExistingVariants: uuidSchema.optional(),
});
// Core checks every rule of the tiers (shared/volume-prices.ts) and answers typed issues with the tier index.
const volumePriceRequestSchema = z.strictObject({ minQuantity: z.number(), unitPrice: z.number() });
// Omitted = untouched (on create: none); present = the whole new list, [] removes all.
const volumePricesRequestSchema = z.array(volumePriceRequestSchema).optional();
const newVariantSchema = z.strictObject({
  values: z.array(uuidSchema),
  sku: z.string().nullable(),
  salePrice: z.number(),
  purchasePrice: z.number().nullable(),
  initialStock: z.number(),
  volumePrices: volumePricesRequestSchema,
  // One of the request's (create) or the product's final (save) photos; core checks it. Omitted = none.
  photoId: uuidSchema.optional(),
});

// Both apps send it. Omitted on create = none; omitted on save = untouched; present = the whole ordered list.
// The bounds only cap the work of a forged body: 50 entries (above 10, so repeats still reach the typed TOO_MANY_CATEGORIES issue)
// and 200 characters per raw name (above 40, so a long name still reaches the typed TOO_LONG issue with its index).
const categoryEntrySchema = z.union([z.strictObject({ id: uuidSchema }), z.strictObject({ name: z.string().max(200) })]);
const categoriesRequestSchema = z.array(categoryEntrySchema).max(50).optional();
const productCategoryResponseSchema = z.object({
  id: uuidSchema,
  // Code points, as the domain and the database count them (a UTF-16 `.max` would reject a valid emoji name).
  name: z.string().min(1).refine((name) => [...name].length <= categoryLimits.nameLength),
});

export const createProductRequestSchema = z.strictObject({
  id: productIdSchema,
  name: z.string(),
  description: z.string().nullable(),
  // Ordered, position 0 is the primary. The limit and repeats are checked by core's domain so the client gets typed issues with the index.
  photoIds: z.array(uuidSchema),
  // The seller hides the product from buyers: the public catalog and message reading. The seller still sells it.
  hidden: z.boolean(),
  currency: z.enum(currencies),
  categories: categoriesRequestSchema,
  options: z.array(optionRequestSchema),
  variants: z.array(newVariantSchema).min(1),
  // Where the initial stock enters; absent = the person's only warehouse.
  warehouseId: uuidSchema.optional(),
}).readonly();

export const saveProductRequestSchema = z.strictObject({
  structureVersion: z.number().int().nonnegative(),
  name: z.string(),
  description: z.string().nullable(),
  // Omitted = photos untouched; present = the whole new ordered list.
  photoIds: z.array(uuidSchema).optional(),
  // Omitted = visibility untouched, so a stale form never shows a product another device hid.
  hidden: z.boolean().optional(),
  // Omitted = categories untouched; present = the whole new ordered list (an existing id or a name to create or reuse).
  categories: categoriesRequestSchema,
  options: z.array(optionRequestSchema),
  // `stock` only when the seller changed it: it replaces the count, so an omitted one never overwrites a sale made meanwhile.
  variants: z.array(z.strictObject({ id: uuidSchema, sku: z.string().nullable(), salePrice: z.number(), purchasePrice: z.number().nullable(), stock: z.number().optional(), volumePrices: volumePricesRequestSchema,
    // Omitted = untouched; null = none; an id = one of the product's photos after the save (core checks it).
    photoId: uuidSchema.nullable().optional() })),
  newVariants: z.array(newVariantSchema),
  deletedVariantIds: z.array(uuidSchema),
  // Whose units a sent count replaces and a new variant's initial stock enters; absent = the person's only warehouse.
  warehouseId: uuidSchema.optional(),
}).readonly();

export const updateVariantRequestSchema = z.strictObject({
  sku: z.string().nullable().optional(),
  salePrice: z.number().optional(),
  purchasePrice: z.number().nullable().optional(),
  stock: z.number().optional(), // replaces the count; whole number ≥ 0, validated by core
  volumePrices: volumePricesRequestSchema,
  warehouseId: uuidSchema.optional(), // whose count `stock` replaces
}).readonly();

export const changeVariantStatusRequestSchema = z.strictObject({ status: z.enum(["active", "inactive"]) }).readonly();

export const productListQuerySchema = z.object({
  search: z.string().optional(),
  stock: z.enum(["in_stock", "sold_out"]).optional(),
  sort: z.enum(["recent", "name"]).optional(),
  page: z.string().regex(/^-?\d+$/).transform(Number).optional(),
  pageSize: z.string().regex(/^-?\d+$/).transform(Number).optional(),
}).strict();

const productImageSchema = z.object({ id: uuidSchema, url: z.url().refine((value) => /^https?:\/\//i.test(value)) });

export const productListResponseSchema = z.object({
  items: z.array(z.object({
    id: uuidSchema,
    name: z.string(),
    hidden: z.boolean(),
    variantCount: z.number().int().positive(),
    activeVariantCount: z.number().int().nonnegative(),
    sku: z.string().optional(),
    minSalePrice: moneySchema.nullable(),
    hasDifferentPrices: z.boolean(),
    totalStock: z.number().int().nonnegative(),
    image: productImageSchema.optional(),
  })),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

/** `warehouseId`: whose units `stock` shows and a count replaces; absent = every warehouse the person sees. */
export const productWarehouseQuerySchema = z.object({ warehouseId: uuidSchema.optional() });

// Responses are tolerant: their own non-strict objects, so a later optional field does not break a shipped build.
const optionValueResponseSchema = z.object({ id: uuidSchema, name: z.string() });
const optionResponseSchema = z.object({ id: uuidSchema, name: z.string(), values: z.array(optionValueResponseSchema) });
const variantResponseSchema = z.object({
  id: uuidSchema,
  combination: z.array(z.object({ optionId: uuidSchema, valueId: uuidSchema })),
  sku: z.string().nullable(),
  salePrice: moneySchema,
  purchasePrice: moneySchema.nullable(),
  // Sorted by minimum quantity; every variant carries the list, empty when it has no tiers.
  volumePrices: z.array(z.object({ minQuantity: z.number().int(), unitPrice: moneySchema })),
  // Installed apps reject a detail or save response without this and the product `qrCode` below; keep sending both until none is in use. Newer clients never read them.
  qrCode: uuidSchema.optional(),
  // Clients treat every value other than "active" as not on sale.
  status: z.string(),
  stock: z.number().int().nonnegative(),
  hasOrders: z.boolean(),
  // One of `product.photos`, or none.
  photoId: uuidSchema.nullable(),
});

const productDetailBaseSchema = z.object({
  product: z.object({
    id: uuidSchema,
    name: z.string(),
    description: z.string().nullable(),
    hidden: z.boolean(),
    photos: z.array(productImageSchema).max(productPhotoLimits.maxPhotos),
    currency: z.enum(currencies),
    qrCode: uuidSchema.optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    structureVersion: z.number().int().nonnegative(),
    // In the product's position order.
    categories: z.array(productCategoryResponseSchema).max(categoryLimits.perProduct),
    options: z.array(optionResponseSchema),
    variants: z.array(variantResponseSchema).min(1),
  }),
});

function checkProductDetail(response: z.infer<typeof productDetailBaseSchema>, context: z.RefinementCtx) {
  const { product } = response;
  const photoIds = new Set<string>();
  product.photos.forEach((photo, photoIndex) => {
    if (photoIds.has(photo.id)) context.addIssue({ code: "custom", path: ["product", "photos", photoIndex, "id"], message: "Photo must be unique" });
    photoIds.add(photo.id);
  });
  const optionIds = new Set<string>();
  const valueIds = new Set<string>();
  const valueOwner = new Map<string, string>();
  product.options.forEach((option, optionIndex) => {
    if (optionIds.has(option.id)) context.addIssue({ code: "custom", path: ["product", "options", optionIndex, "id"], message: "Option must be unique" });
    optionIds.add(option.id);
    option.values.forEach((value, valueIndex) => {
      if (valueIds.has(value.id)) context.addIssue({ code: "custom", path: ["product", "options", optionIndex, "values", valueIndex, "id"], message: "Value must be unique" });
      valueIds.add(value.id);
      valueOwner.set(value.id, option.id);
    });
  });
  product.variants.forEach((variant, index) => {
    const path = ["product", "variants", index];
    if (variant.salePrice.currency !== product.currency || variant.purchasePrice !== null && variant.purchasePrice.currency !== product.currency) {
      context.addIssue({ code: "custom", path, message: "Variant currency must match product currency" });
    }
    if (variant.photoId !== null && !product.photos.some((photo) => photo.id === variant.photoId)) {
      context.addIssue({ code: "custom", path: [...path, "photoId"], message: "Variant photo must be a product photo" });
    }
    const tiers = variant.volumePrices;
    tiers.forEach((tier, tierIndex) => {
      if (tier.unitPrice.currency !== product.currency) context.addIssue({ code: "custom", path: [...path, "volumePrices", tierIndex], message: "Volume price currency must match product currency" });
      if (tierIndex > 0 && tier.minQuantity <= tiers[tierIndex - 1].minQuantity) context.addIssue({ code: "custom", path: [...path, "volumePrices", tierIndex, "minQuantity"], message: "Volume prices must have unique minimums in ascending order" });
    });
    const matches = variant.combination.length === product.options.length
      && product.options.every((option, position) => variant.combination[position]?.optionId === option.id && valueOwner.get(variant.combination[position].valueId) === option.id);
    if (!matches) context.addIssue({ code: "custom", path: [...path, "combination"], message: "Combination must hold one value per option, in option order" });
  });
}

export const productDetailResponseSchema = productDetailBaseSchema.superRefine(checkProductDetail);
// The PUT response: the saved product and whether this save hid the published catalog's last offered product.
export const saveProductResponseSchema = productDetailBaseSchema.extend({ catalogEmptied: z.boolean() }).superRefine(checkProductDetail);

export const productStockByWarehouseResponseSchema = z.object({
  warehouses: z.array(z.object({ id: uuidSchema, name: z.string() })),
  variants: z.array(z.object({ variantId: uuidSchema, units: z.array(z.object({ warehouseId: uuidSchema, quantity: z.number().int().nonnegative() })) })),
});
export type ProductStockByWarehouseResponse = z.infer<typeof productStockByWarehouseResponseSchema>;

/** Why a variant cannot be deleted: where its units are, or that they are in a warehouse the business does not show (feature off). */
export const variantStockWhereSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("named"), warehouses: z.array(z.object({ name: z.string(), quantity: z.number().int().positive() })) }),
  z.object({ kind: z.literal("hidden") }),
]);
export type VariantStockWhere = z.infer<typeof variantStockWhereSchema>;

// The company's categories A–Z, for the category picker of the mobile form.
export const productCategoryListResponseSchema = z.object({ categories: z.array(productCategoryResponseSchema).max(categoryLimits.perCompany) });
export type ProductCategoryListResponse = z.infer<typeof productCategoryListResponseSchema>;

export const productIdResponseSchema = z.object({ id: uuidSchema });
export const productApiErrorCodeSchema = z.enum([
  "INVALID_INPUT", "VALIDATION_ERROR", "PRODUCT_NOT_FOUND", "VARIANT_NOT_FOUND", "IMAGE_NOT_FOUND",
  "PRODUCT_ID_CONFLICT", "PRODUCT_CHANGED", "ID_CONFLICT", "DUPLICATE_SKU", "DUPLICATE_COMBINATION", "VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK",
  "LAST_VARIANT", "PRODUCT_WITHOUT_OPTIONS", "WAREHOUSE_NOT_ALLOWED", "WAREHOUSE_REQUIRED", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR", "UNSUPPORTED_MEDIA_TYPE",
]);
export const productIssueReasonSchema = z.enum([
  "REQUIRED", "INVALID_TYPE", "TOO_LONG", "INVALID_CURRENCY", "INVALID_PRICE", "INVALID_PRECISION", "INVALID_STOCK", "INVALID_TOTAL_STOCK",
  "DUPLICATE_SKU", "DUPLICATE_VARIANT", "VARIANT_NOT_FOUND",
  "TOO_MANY_OPTIONS", "TOO_MANY_VALUES", "TOO_MANY_VARIANTS", "DUPLICATE_OPTION", "DUPLICATE_VALUE", "OPTION_WITHOUT_VALUES",
  "INVALID_COMBINATION", "DUPLICATE_COMBINATION", "VALUE_NOT_FOUND", "VALUE_IN_USE", "MISSING_VALUE_FOR_EXISTING_VARIANTS",
  "VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK", "LAST_VARIANT", "ID_CONFLICT", "OPTION_HAS_SEVERAL_VALUES", "LAST_OPTION_VARIANT_INACTIVE",
  "TOO_MANY_PHOTOS", "DUPLICATE_PHOTO", "PHOTO_NOT_FOUND", "TOO_MANY_CATEGORIES", "CATEGORY_LIMIT_REACHED",
  "INVALID_MIN_QUANTITY", "DUPLICATE_MIN_QUANTITY", "NOT_BELOW_SALE_PRICE", "NOT_DECREASING", "TOO_MANY_VOLUME_PRICES", "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE",
  "UNKNOWN_FIELD", "INVALID_FORMAT", "DUPLICATE_FIELD", "INVALID_RANGE", "UNSAFE_PAGINATION",
]);
export const productApiIssueSchema = z.object({
  scope: z.enum(["product", "option", "value", "variant", "newVariant", "photo", "criteria", "input"]).optional(),
  field: z.string(),
  index: z.number().int().nonnegative().optional(),
  optionIndex: z.number().int().nonnegative().optional(),
  optionId: z.string().optional(),
  // A tier issue: the tier's position in the sent list. The sale price conflict carries the conflicting tier's minQuantity and minimum instead.
  tierIndex: z.number().int().nonnegative().optional(),
  minQuantity: z.number().int().optional(),
  valueIndex: z.number().int().nonnegative().optional(),
  valueId: z.string().optional(),
  variantId: z.string().optional(),
  message: z.string().optional(),
  reason: z.string(),
  maximum: z.number().optional(),
  maxLength: z.number().optional(),
  minimum: z.number().optional(),
  maxDecimals: z.number().optional(),
}).loose();
// Clients narrow `code` with productApiErrorCodeSchema.safeParse; an unknown code maps to a generic error.
export const productApiErrorSchema = z.object({
  code: z.string().min(1),
  error: z.string(),
  issues: z.array(productApiIssueSchema).optional(),
  // Only for a client that sends the branches header, on a refusal for stock.
  where: variantStockWhereSchema.optional(),
}).loose();

export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;
export type SaveProductRequest = z.infer<typeof saveProductRequestSchema>;
export type UpdateVariantRequest = z.infer<typeof updateVariantRequestSchema>;
export type ChangeVariantStatusRequest = z.infer<typeof changeVariantStatusRequestSchema>;
export type ProductApiErrorCode = z.infer<typeof productApiErrorCodeSchema>;
export type ProductIssueReason = z.infer<typeof productIssueReasonSchema>;
export type ProductListQuery = z.infer<typeof productListQuerySchema>;
export type ProductListResponse = z.infer<typeof productListResponseSchema>;
export type ProductDetailResponse = z.infer<typeof productDetailResponseSchema>;
export type SaveProductResponse = z.infer<typeof saveProductResponseSchema>;
export type ProductIdResponse = z.infer<typeof productIdResponseSchema>;
export type ProductApiError = z.infer<typeof productApiErrorSchema>;
