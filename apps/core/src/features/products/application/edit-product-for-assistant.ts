import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { categoryLimits, normalizeCategoryName, type CategoryDraft, type CategoryId } from "@core/src/features/products/domain/category";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";
import type { Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { planProductPatch, type ProductPatch } from "@core/src/features/products/domain/product-patch";
import { planProductSave } from "@core/src/features/products/domain/product-structure";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { SavedProduct, SaveProductError, SaveProductInput } from "@core/src/features/products/application/save-product";
import { toAssistantWriteIssues, type AssistantIssueContext, type AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";

/** What an assistant sends to edit a product, as plain data. Prices are integer cents; category names are the store's own, matched ignoring case and accents. */
export type AssistantEditPatch = ProductPatch & Readonly<{ categoryNames?: readonly string[] }>;
export type AssistantEditRequest = Readonly<{ productId: ProductId; patch: AssistantEditPatch }>;
export type StoreCategory = Readonly<{ id: string; name: string; normalizedName: string }>;
export type AssistantEdited = Readonly<{
  before: Product;
  after: Product;
  beforeCategories: readonly string[];
  afterCategories: readonly string[];
  /** This edit hid the last product the store offered in its currency. */
  hidLastOffered: boolean;
}>;
export type AssistantInvalid = Readonly<{ code: "ASSISTANT_INVALID"; message: string; issues: readonly [AssistantWriteIssue, ...AssistantWriteIssue[]] }>;
export type AssistantEditError = AssistantInvalid | Readonly<{ code: "PRODUCT_NOT_FOUND"; message: string }> | ProductReadError
  | Extract<SaveProductError, { code: "PRODUCT_CHANGED" | "DUPLICATE_SKU" | "DUPLICATE_COMBINATION" | "ID_CONFLICT" | "VARIANT_HAS_ORDERS" | "IMAGE_NOT_FOUND" }>;

export type AssistantEditDependencies = Readonly<{
  /** `FOR UPDATE` on the product row, then the aggregate. */
  lockProduct: (id: ProductId) => Promise<Result<Product | null, ProductReadError>>;
  /** Every category of the store (at most the company limit). */
  listCategories: () => Promise<Result<readonly StoreCategory[], ProductReadError>>;
  /** The product's category names, main first. */
  readProductCategories: (id: ProductId) => Promise<Result<readonly string[], ProductReadError>>;
  /** The form's save, bound by the entry to the caller's transaction. */
  saveProduct: (input: SaveProductInput) => Promise<Result<SavedProduct, SaveProductError>>;
}>;
export type AssistantEditPrecheckDependencies = Pick<AssistantEditDependencies, "listCategories"> & Readonly<{
  /** A plain read of the product, outside the write transaction. */
  loadProduct: (id: ProductId) => Promise<Result<Product | null, ProductReadError>>;
}>;

const notFound = (): Result<never, AssistantEditError> => err({ code: "PRODUCT_NOT_FOUND", message: "Product does not exist" });
const invalid = (issues: readonly AssistantWriteIssue[]): Result<never, AssistantInvalid> =>
  err({ code: "ASSISTANT_INVALID", message: "Invalid product", issues: issues as AssistantInvalid["issues"] });

/** The store's categories each name resolves to, in the order sent without repeats, and the names that match none. */
function resolveCategories(names: readonly string[], store: readonly StoreCategory[]): Readonly<{ found: readonly StoreCategory[]; issues: readonly AssistantWriteIssue[] }> {
  const found: StoreCategory[] = [];
  const issues: AssistantWriteIssue[] = [];
  for (const name of names) {
    const match = store.find((category) => category.normalizedName === normalizeCategoryName(name));
    if (!match) issues.push({ reason: "UNKNOWN_CATEGORY", field: "categories", categoryName: name, storeCategories: store.map((category) => category.name) });
    else if (!found.includes(match)) found.push(match);
  }
  if (found.length > categoryLimits.perProduct) issues.push({ reason: "TOO_MANY_CATEGORIES", field: "categories", limit: categoryLimits.perProduct });
  return { found, issues };
}

/** The stored variants as the assistant reads them (option values in option order), so an issue can name the variant. */
function contextOf(current: Product, patch: AssistantEditPatch): AssistantIssueContext {
  const valuesOf = (variant: Product["variants"][number]) => current.options.map((option) => option.values.find((value) => value.id === variant.combination[option.id])?.name ?? "");
  return {
    variants: current.variants.map((variant) => ({ values: valuesOf(variant) })),
    variantIndexById: new Map(current.variants.map((variant, index) => [variant.id as string, index] as const)),
    categories: patch.categoryNames,
  };
}

const toIssues = (issues: readonly ValidationIssue[], current: Product, patch: AssistantEditPatch) => toAssistantWriteIssues(issues, contextOf(current, patch));

/** Every problem that needs no write and no photo, together: field limits, price rules against the stored variants' volume prices, unknown categories. */
export async function precheckEditForAssistant(request: AssistantEditRequest, deps: AssistantEditPrecheckDependencies): Promise<Result<readonly AssistantWriteIssue[], AssistantEditError>> {
  const loaded = await deps.loadProduct(request.productId);
  if (!loaded.success) return loaded;
  if (!loaded.data) return notFound();
  const current = loaded.data;
  const planned = planProductSave(current, planProductPatch(current, { ...request.patch, photos: undefined }), new Set<VariantId>(), { newId: () => "unused", now: new Date(0) });
  const ruleIssues = planned.success ? [] : toIssues(planned.error.issues, current, request.patch);
  if (request.patch.categoryNames === undefined) return ok(ruleIssues);
  const store = await deps.listCategories();
  if (!store.success) return store;
  return ok([...ruleIssues, ...resolveCategories(request.patch.categoryNames, store.data).issues]);
}

/** An existing photo entry must be one the product has; the save only checks that the image exists in the store. */
function foreignPhotoIssues(current: Product, patch: AssistantEditPatch): readonly AssistantWriteIssue[] {
  const have = new Set<string>(current.photoIds);
  return (patch.photos?.entries ?? []).flatMap((entry, index): AssistantWriteIssue[] => entry.kind === "existing" && !have.has(entry.imageId)
    ? [{ reason: "PHOTO_NOT_FOUND", field: "photoIds", photoIndex: index }] : []);
}

/**
 * Edits the product inside the caller's transaction with the form's own save: locks the product, builds the save request from the locked state and the patch,
 * and returns the product as it was under the lock and as it is after. Stock and volume prices are never sent, so a stock sold meanwhile stays.
 */
export async function editProductForAssistant(request: AssistantEditRequest, deps: AssistantEditDependencies): Promise<Result<AssistantEdited, AssistantEditError>> {
  const locked = await deps.lockProduct(request.productId);
  if (!locked.success) return locked;
  const current = locked.data;
  if (!current) return notFound();
  const { patch } = request;
  let categories: CategoryDraft | undefined;
  let beforeCategories: readonly string[] | undefined;
  const issues: AssistantWriteIssue[] = [...foreignPhotoIssues(current, patch)];
  if (patch.categoryNames !== undefined) {
    const store = await deps.listCategories();
    if (!store.success) return store;
    const resolved = resolveCategories(patch.categoryNames, store.data);
    issues.push(...resolved.issues);
    categories = resolved.found.map((category) => ({ kind: "existing", id: category.id as CategoryId }));
    const stored = await deps.readProductCategories(request.productId);
    if (!stored.success) return stored;
    beforeCategories = stored.data;
  }
  if (issues.length) return invalid(issues);
  const saved = await deps.saveProduct({ ...planProductPatch(current, patch), productId: request.productId, ...categories ? { categories } : {} });
  if (!saved.success) {
    const { error } = saved;
    if (error.code === "VALIDATION_ERROR") return invalid(toIssues(error.issues, current, patch));
    if (error.code === "PRODUCT_NOT_FOUND") return notFound();
    return err(error as AssistantEditError);
  }
  const afterCategories = saved.data.detail.categories.map((category) => category.name as string);
  return ok({ before: current, after: saved.data.detail.product, beforeCategories: beforeCategories ?? afterCategories, afterCategories, hidLastOffered: saved.data.hidLastOffered });
}

/** Where a photo sits in the product, as the assistant reads it; the position is 0-based and the first general photo is the principal one. */
export type WritePhotoPlacement = Readonly<{ kind: "general"; position: number }>;
export type WritePhoto = Readonly<{ imageId: string; storageKey: string; sourceUrl: string | null; placement: WritePhotoPlacement }>;
/** What an edit resolves photo links and category names against. */
export type ProductForWrite = Readonly<{ photos: readonly WritePhoto[]; categories: readonly string[] }>;
export type ReadProductForWriteDependencies = Readonly<{
  productExists: (id: ProductId) => Promise<Result<boolean, ProductReadError>>;
  readPhotos: (id: ProductId) => Promise<Result<readonly WritePhoto[], ProductReadError>>;
  readProductCategories: AssistantEditDependencies["readProductCategories"];
  /** One database snapshot for the three reads. */
  snapshot: <T>(read: () => Promise<T>) => Promise<T>;
}>;

/** The product's photos (storage key, link it was imported from, place) and category names, or `null` when it is not the store's. A snapshot read, outside the write lock. */
export async function readProductForWrite(id: ProductId, deps: ReadProductForWriteDependencies): Promise<Result<ProductForWrite | null, ProductReadError>> {
  return deps.snapshot(async () => {
    const exists = await deps.productExists(id);
    if (!exists.success) return exists;
    if (!exists.data) return ok(null);
    const photos = await deps.readPhotos(id);
    if (!photos.success) return photos;
    const categories = await deps.readProductCategories(id);
    if (!categories.success) return categories;
    return ok({ photos: photos.data, categories: categories.data });
  });
}
