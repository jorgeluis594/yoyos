import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { isEmptyChange, photoListsOf, planProductSave, type ProductStructureChange, type SaveRequest } from "@core/src/features/products/domain/product-structure";
import { parseProductPhotos, unavailablePhotoIssues, type PhotoList } from "@core/src/features/products/domain/photos";
import type { ProductBusinessError, ValidationError, ValidationIssue } from "@core/src/features/products/domain/errors";
import type { ImageId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { isOffered } from "@core/src/features/products/domain/product-visibility";
import type { Currency } from "@shared/money";
import type { Detail, DetailError } from "@core/src/features/products/application/get";
import type { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";
import type { ImageLookupError } from "@core/src/shared/images/application/images";
import { applyCategoryPlan, planCategoryDraft, type AssignCategoriesDependencies } from "@core/src/features/products/application/assign-categories";
import type { CategoryDraft, CategoryId } from "@core/src/features/products/domain/category";
import type { EventBusError } from "@core/src/shared/events/application/contracts";

/** `categories` omitted = untouched; present = the whole ordered list, which replaces the stored one. */
export type SaveProductInput = SaveRequest & Readonly<{ productId: ProductId; categories?: CategoryDraft }>;
export type SaveProductError = Extract<ProductBusinessError, { code: "VALIDATION_ERROR" | "PRODUCT_NOT_FOUND" | "PRODUCT_CHANGED" | "DUPLICATE_SKU" | "DUPLICATE_COMBINATION" | "ID_CONFLICT" | "VARIANT_HAS_ORDERS" }>
  | DetailError
  | ProductReadError
  | ImageLookupError;
/** What the composition logs after the commit or on a rejection. Never names, SKUs or prices. */
export type SaveObserver = Readonly<{
  saved?: (summary: Readonly<{ productId: ProductId; structureVersion: number; optionCount: number; variantCount: number; createdVariants: number; updatedVariants: number; stockChanges: number;
    deletedVariants: number; rekeyedVariants: number; removedValues: number; photoCount: number; photosChanged: boolean; valuePhotoCount: number; valuePhotoValuesChanged: number;
    hiddenChanged: boolean; hidden: boolean; hidLastOffered: boolean; volumePriceVariants: number;
    categoriesChanged: boolean; categoryCount: number; createdCategories: number }>) => void;
  rejected?: (summary: Readonly<{ productId: ProductId; error: SaveProductError }>) => void;
}>;
export type SaveProductDependencies = AssignCategoriesDependencies & Readonly<{
  /** Deletes the product's assignments and inserts the list with positions 0…n−1; runs under the product row lock. */
  replaceProductCategories: (productId: ProductId, categoryIds: readonly CategoryId[]) => Promise<Result<void, ProductReadError>>;
  transaction: <T>(companyId: ProductAccess["companyId"], work: () => Promise<Result<T, SaveProductError>>) => Promise<Result<T, SaveProductError>>;
  /** `FOR UPDATE` on the Product row, then the aggregate. */
  lockProduct: (id: ProductId) => Promise<Result<Product | null, ProductReadError>>;
  findOrderedVariantIds: (ids: readonly VariantId[]) => Promise<Result<ReadonlySet<VariantId>, ProductReadError>>;
  /** Normalized (trimmed, lowercase) SKUs mapped to the variant that already uses them. */
  findSkuOwners: (normalizedSkus: readonly string[]) => Promise<Result<ReadonlyMap<string, VariantId>, ProductReadError>>;
  /** Option and value ids that already exist in the database. */
  findForeignOptionIds: (ids: readonly string[]) => Promise<Result<ReadonlySet<string>, ProductReadError>>;
  /** The ids that exist for the company (RLS). */
  findImages: (ids: readonly ImageId[]) => Promise<Result<ReadonlySet<ImageId>, ImageLookupError>>;
  /** Whether another product of the company (RLS) is offered in this currency: active, not hidden, with an active variant. */
  hasOtherOfferedProduct: (productId: ProductId, currency: Currency) => Promise<Result<boolean, ProductReadError>>;
  /** Bulk writes in the fixed order of the design; translates constraint violations into typed errors. */
  applyStructureChange: (change: ProductStructureChange) => Promise<Result<null, SaveProductError>>;
  /** The one stock write, bound to the company; runs after `applyStructureChange` in the same transaction. */
  setVariantStock: (input: Parameters<typeof setVariantStock>[0]) => Promise<Result<void, ProductReadError>>;
  /** The editing read, inside the same transaction. */
  reload: (id: ProductId) => Promise<Result<Detail | null, DetailError>>;
  newId: () => string;
  clock: () => Date;
  observe?: SaveObserver;
  /** Failures are logged by the adapter and recovered by products:index-images; the product stays saved. */
  publishProductPhotosAdded: (productId: ProductId) => Promise<Result<void, EventBusError>>;
}>;

const normalizeSku = (sku: string) => sku.trim().toLowerCase();
const skuOf = (sku: string | null | undefined) => typeof sku === "string" && sku.trim() ? normalizeSku(sku) : undefined;

/** SKUs the save sets: new rows and saved rows whose SKU differs from the stored one. A row that keeps its SKU cannot collide. */
async function takenSkus(current: Product, input: SaveProductInput, deps: SaveProductDependencies): Promise<Result<readonly ValidationIssue[], ProductReadError>> {
  const stored = new Map(current.variants.map((variant) => [variant.id as string, skuOf(variant.sku)] as const));
  const deleted = new Set<string>(input.deletedVariantIds);
  const listed = input.variants.filter((variant) => stored.has(variant.id) && !deleted.has(variant.id) && skuOf(variant.sku) !== stored.get(variant.id));
  const rows = [
    ...listed.map((variant) => ({ sku: skuOf(variant.sku), ref: { scope: "variant" as const, variantId: variant.id as string } })),
    ...input.newVariants.map((variant, index) => ({ sku: skuOf(variant.sku), ref: { scope: "newVariant" as const, index } })),
  ];
  const normalized = [...new Set(rows.flatMap((row) => row.sku ?? []))];
  if (!normalized.length) return ok([]);
  const owners = await deps.findSkuOwners(normalized);
  if (!owners.success) return owners;
  // A holder that the request itself edits or deletes lets go of the SKU; the plan already checks the final SKUs against each other.
  const releases = new Set<string>([...input.variants.map((variant) => variant.id as string), ...deleted]);
  return ok(rows.flatMap((row): ValidationIssue[] => {
    const holder = row.sku === undefined ? undefined : owners.data.get(row.sku);
    return holder !== undefined && !releases.has(holder) ? [{ ...row.ref, field: "sku", reason: "DUPLICATE_SKU", message: "SKU is already used" }] : [];
  }));
}

/** Option and value ids the product does not own but that already exist elsewhere, so a new one cannot reuse them. */
async function foreignIds(current: Product, input: SaveProductInput, deps: SaveProductDependencies): Promise<Result<readonly ValidationIssue[], ProductReadError>> {
  const known = new Set<string>(current.options.flatMap((option) => [option.id, ...option.values.map((value) => value.id)]));
  const fresh = [...new Set(input.options.flatMap((option) => [option.id, ...option.values.map((value) => value.id)]).filter((id) => !known.has(id)))];
  if (!fresh.length) return ok([]);
  const existing = await deps.findForeignOptionIds(fresh);
  if (!existing.success) return existing;
  return ok(input.options.flatMap((option, optionIndex): ValidationIssue[] => [
    ...!known.has(option.id) && existing.data.has(option.id) ? [{ scope: "option" as const, optionIndex, optionId: option.id, field: "id" as const, reason: "ID_CONFLICT" as const, message: "Identifier is already used" }] : [],
    ...option.values.flatMap((value, valueIndex): ValidationIssue[] => !known.has(value.id) && existing.data.has(value.id)
      ? [{ scope: "value", optionIndex, valueIndex, valueId: value.id, field: "id", reason: "ID_CONFLICT", message: "Identifier is already used" }] : []),
  ]));
}

/** The saved product and whether this save hid the company's last offered product of its currency. */
export type SavedProduct = Readonly<{ detail: Detail; hidLastOffered: boolean }>;
type Saved = SavedProduct & Readonly<{ addedPhotos: boolean }>;

const storedImages = (current: Product): ReadonlySet<ImageId> => new Set<ImageId>([...current.photoIds, ...current.options.flatMap((option) => option.values.flatMap((value) => value.photoIds))]);

/** The lists the save leaves behind, with the general one parsed as in the plan; a list that does not parse is left out (the plan reports it). */
function photoListsAfterSave(current: Product, input: SaveProductInput): readonly PhotoList[] {
  const parsed = input.photoIds === undefined ? undefined : parseProductPhotos(input.photoIds);
  const general: PhotoList | null = parsed === undefined ? { ref: { kind: "product" }, ids: current.photoIds, sent: false }
    : parsed.success ? { ref: { kind: "product" }, ids: parsed.data, sent: true } : null;
  return photoListsOf(general, input.options, new Map(current.options.flatMap((option) => option.values.map((value) => [value.id as string, value.photoIds] as const))), undefined).lists;
}

/** Sent ids the product does not already have must exist for the company; the ones it has are guaranteed by the foreign key. One lookup for every list. */
async function missingPhotos(current: Product, lists: readonly PhotoList[], deps: SaveProductDependencies): Promise<Result<readonly ValidationIssue[], ImageLookupError>> {
  const stored = storedImages(current);
  const added = [...new Set(lists.filter((list) => list.sent).flatMap((list) => list.ids.filter((id) => !stored.has(id))))];
  if (!added.length) return ok([]);
  const found = await deps.findImages(added);
  if (!found.success) return found;
  return ok(unavailablePhotoIssues(lists, new Set<ImageId>([...stored, ...found.data])));
}

/** Photos in the values that remain after the save. */
function valuePhotoCount(current: Product, change: ProductStructureChange): number {
  const deleted = new Set<string>(change.deleteValueIds);
  const stored = new Map(current.options.flatMap((option) => option.values.map((value) => [value.id as string, value.photoIds.length] as const)));
  let total = [...stored].reduce((sum, [id, count]) => deleted.has(id) ? sum : sum + count, 0);
  for (const [id, list] of change.valuePhotos) total += list.length - (stored.get(id) ?? 0);
  return total;
}

async function saveInTransaction(input: SaveProductInput, deps: SaveProductDependencies): Promise<Result<Saved, SaveProductError>> {
  const locked = await deps.lockProduct(input.productId);
  if (!locked.success) return locked;
  const current = locked.data;
  if (!current) return err({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" });
  if (current.structureVersion !== input.structureVersion) return err({ code: "PRODUCT_CHANGED", message: "Product changed since it was loaded" });
  const ordered = await deps.findOrderedVariantIds(input.deletedVariantIds);
  if (!ordered.success) return ordered;
  const plan = planProductSave(current, input, ordered.data, { newId: deps.newId, now: deps.clock() });
  const skus = await takenSkus(current, input, deps);
  if (!skus.success) return skus;
  const foreign = await foreignIds(current, input, deps);
  if (!foreign.success) return foreign;
  // The lists are parsed here too, so a photo of another company is reported together with the plan issues.
  const photoLookup = await missingPhotos(current, photoListsAfterSave(current, input), deps);
  if (!photoLookup.success) return photoLookup;
  const categoryPlan = input.categories === undefined ? null : await planCategoryDraft(input.categories, deps);
  if (categoryPlan && !categoryPlan.success) return categoryPlan;
  const issues = [...plan.success ? [] : plan.error.issues, ...photoLookup.data, ...skus.data, ...foreign.data, ...categoryPlan?.data.issues ?? []];
  if (issues.length || !plan.success) return err({ code: "VALIDATION_ERROR", message: "Invalid product", issues: issues as unknown as ValidationError["issues"] });
  const change = plan.data;
  const changed = !isEmptyChange(change);
  if (changed) {
    const applied = await deps.applyStructureChange(change);
    if (!applied.success) return applied;
    const stock = await deps.setVariantStock({ counts: change.stockCounts });
    if (!stock.success) return stock;
  }
  let createdCategories = 0;
  if (categoryPlan?.data.plan) {
    const resolved = await applyCategoryPlan(categoryPlan.data.plan, deps);
    if (!resolved.success) return resolved;
    createdCategories = resolved.data.created;
    const replaced = await deps.replaceProductCategories(input.productId, resolved.data.categoryIds);
    if (!replaced.success) return replaced;
  }
  // Only a save that hides a product that was offered can withdraw the last one; any other save asks nothing.
  let hidLastOffered = false;
  if (change.product.hidden === true && isOffered(current)) {
    const other = await deps.hasOtherOfferedProduct(input.productId, current.currency);
    if (!other.success) return other;
    hidLastOffered = !other.data;
  }
  const detail = await deps.reload(input.productId);
  if (!detail.success) return detail;
  if (!detail.data) return err({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" });
  if (changed || categoryPlan?.data.plan) deps.observe?.saved?.({
    productId: input.productId, structureVersion: change.product.structureVersion ?? current.structureVersion,
    optionCount: current.options.length + change.insertOptions.length - change.deleteOptionIds.length,
    variantCount: current.variants.length + change.insertVariants.length - change.deleteVariantIds.length,
    createdVariants: change.insertVariants.length, updatedVariants: change.variantFieldChanges.length, stockChanges: change.stockCounts.length, deletedVariants: change.deleteVariantIds.length,
    rekeyedVariants: change.rekeyVariants.length, removedValues: change.deleteValueIds.length,
    photoCount: (change.photos ?? current.photoIds).length, photosChanged: change.photos !== undefined,
    valuePhotoCount: valuePhotoCount(current, change), valuePhotoValuesChanged: change.valuePhotos.size,
    hiddenChanged: change.product.hidden !== undefined, hidden: change.product.hidden ?? current.hidden, hidLastOffered,
    volumePriceVariants: change.volumePrices.replace.size,
    categoriesChanged: categoryPlan?.data.plan != null, categoryCount: detail.data.categories.length, createdCategories,
  });
  const stored = storedImages(current);
  const added = [change.photos ?? [], ...change.valuePhotos.values()].some((list) => list.some((id) => !stored.has(id)));
  return ok({ detail: detail.data, hidLastOffered, addedPhotos: added });
}

export async function saveProduct(input: SaveProductInput, access: ProductAccess, deps: SaveProductDependencies): Promise<Result<SavedProduct, SaveProductError>> {
  const saved = await deps.transaction(access.companyId, () => saveInTransaction(input, deps));
  if (!saved.success) {
    deps.observe?.rejected?.({ productId: input.productId, error: saved.error });
    return saved;
  }
  // Removing photos publishes nothing: searches join the current photos only.
  if (saved.data.addedPhotos) await deps.publishProductPhotosAdded(input.productId);
  return ok({ detail: saved.data.detail, hidLastOffered: saved.data.hidLastOffered });
}
