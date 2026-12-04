import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { normalizeCategoryName, parseCategoryName, type Category, type CategoryId, type CategoryName, type CategoryNameError, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";

/** `name` is the stored name of the other category when it is known; the concurrent fallback cannot read it. */
export type CategoryNameTaken = Readonly<{ code: "CATEGORY_NAME_TAKEN"; message: string; name?: CategoryName }>;
export type CategoryNotFound = Readonly<{ code: "CATEGORY_NOT_FOUND"; message: string }>;
export type RenameCategoryError = CategoryNameError | CategoryNameTaken | CategoryNotFound | ProductReadError;

export type RenameCategoryDependencies = Readonly<{
  transaction: <T>(companyId: ProductAccess["companyId"], work: () => Promise<Result<T, RenameCategoryError>>) => Promise<Result<T, RenameCategoryError>>;
  /** The category, other than `exceptId`, that holds the normalized name. */
  findOtherByNormalizedName: (normalizedName: NormalizedCategoryName, exceptId: CategoryId) => Promise<Result<Category | null, ProductReadError>>;
  /** `null` when no row has the id; a unique violation (another tab took the name meanwhile) is `CATEGORY_NAME_TAKEN` without a name. */
  updateCategoryName: (change: Readonly<{ id: CategoryId; name: CategoryName; normalizedName: NormalizedCategoryName; now: Date }>) => Promise<Result<Category | null, ProductReadError | CategoryNameTaken>>;
  clock: () => Date;
  observe?: Readonly<{ rejected?: (error: RenameCategoryError) => void }>;
}>;

/** Two statements: the pre-read names the other category (a unique violation aborts the PostgreSQL transaction, so it could not be read after it), then the update. */
export async function renameCategory(input: Readonly<{ categoryId: string; name: string }>, access: ProductAccess, deps: RenameCategoryDependencies): Promise<Result<Category, RenameCategoryError>> {
  const result = await run(input, access, deps);
  if (!result.success) deps.observe?.rejected?.(result.error);
  return result;
}

async function run(input: Readonly<{ categoryId: string; name: string }>, access: ProductAccess, deps: RenameCategoryDependencies): Promise<Result<Category, RenameCategoryError>> {
  const name = parseCategoryName(input.name);
  if (!name.success) return name;
  const id = input.categoryId as CategoryId;
  const normalizedName = normalizeCategoryName(name.data);
  return deps.transaction<Category>(access.companyId, async () => {
    const other = await deps.findOtherByNormalizedName(normalizedName, id);
    if (!other.success) return other;
    if (other.data) return err<CategoryNameTaken>({ code: "CATEGORY_NAME_TAKEN", message: "Category name is already used", name: other.data.name });
    const updated = await deps.updateCategoryName({ id, name: name.data, normalizedName, now: deps.clock() });
    if (!updated.success) return updated;
    return updated.data ? ok(updated.data) : err<CategoryNotFound>({ code: "CATEGORY_NOT_FOUND", message: "Category not found" });
  });
}
