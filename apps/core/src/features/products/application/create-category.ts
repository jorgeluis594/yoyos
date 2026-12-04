import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { categoryLimits, normalizeCategoryName, parseCategoryName, type Category, type CategoryId, type CategoryName, type CategoryNameError, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";

export type NewCategory = Readonly<{ id: CategoryId; name: CategoryName; normalizedName: NormalizedCategoryName; now: Date }>;
export type CategoryLimitReached = Readonly<{ code: "CATEGORY_LIMIT_REACHED"; message: string; maximum: number }>;
export type CreateCategoryError = CategoryNameError | CategoryLimitReached | ProductReadError;
export type CreateCategoryOutput = Readonly<{ kind: "created" | "existing"; category: Category }>;

export type CreateCategoryDependencies = Readonly<{
  transaction: <T>(companyId: ProductAccess["companyId"], work: () => Promise<Result<T, CreateCategoryError>>) => Promise<Result<T, CreateCategoryError>>;
  findByNormalizedName: (normalizedName: NormalizedCategoryName) => Promise<Result<Category | null, ProductReadError>>;
  countCategories: () => Promise<Result<number, ProductReadError>>;
  /** `INSERT … ON CONFLICT DO NOTHING`: `null` when another category already holds the normalized name. */
  insertCategory: (category: NewCategory) => Promise<Result<Category | null, ProductReadError>>;
  newId: () => string;
  clock: () => Date;
  observe?: Readonly<{ rejected?: (error: CreateCategoryError) => void }>;
}>;

/** Creates a category, or answers the one the seller already has under the same normalized name. */
export async function createCategory(input: Readonly<{ name: string }>, access: ProductAccess, deps: CreateCategoryDependencies): Promise<Result<CreateCategoryOutput, CreateCategoryError>> {
  const result = await run(input, access, deps);
  if (!result.success) deps.observe?.rejected?.(result.error);
  return result;
}

async function run(input: Readonly<{ name: string }>, access: ProductAccess, deps: CreateCategoryDependencies): Promise<Result<CreateCategoryOutput, CreateCategoryError>> {
  const name = parseCategoryName(input.name);
  if (!name.success) return name;
  const normalizedName = normalizeCategoryName(name.data);
  return deps.transaction<CreateCategoryOutput>(access.companyId, async () => {
    const current = await deps.findByNormalizedName(normalizedName);
    if (!current.success) return current;
    if (current.data) return ok({ kind: "existing" as const, category: current.data });
    const count = await deps.countCategories();
    if (!count.success) return count;
    if (count.data >= categoryLimits.perCompany) return err<CategoryLimitReached>({ code: "CATEGORY_LIMIT_REACHED", message: "Category limit reached", maximum: categoryLimits.perCompany });
    const inserted = await deps.insertCategory({ id: deps.newId() as CategoryId, name: name.data, normalizedName, now: deps.clock() });
    if (!inserted.success) return inserted;
    if (inserted.data) return ok({ kind: "created" as const, category: inserted.data });
    // Another tab created the name between both statements: the committed row is the answer.
    const winner = await deps.findByNormalizedName(normalizedName);
    if (!winner.success) return winner;
    return winner.data ? ok({ kind: "existing" as const, category: winner.data }) : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to create category" });
  });
}
