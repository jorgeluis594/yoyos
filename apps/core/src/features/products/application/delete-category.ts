import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductAccess, ProductReadError } from "@core/src/features/products/application/repository";

export type DeleteCategoryOutput = Readonly<{ existed: boolean; removedAssignments: number }>;

export type DeleteCategoryDependencies = Readonly<{
  transaction: <T>(companyId: ProductAccess["companyId"], work: () => Promise<Result<T, ProductReadError>>) => Promise<Result<T, ProductReadError>>;
  /** Removes the category and its assignments: the number of assignments removed, or `null` when the category did not exist. */
  deleteCategory: (id: CategoryId) => Promise<Result<number | null, ProductReadError>>;
}>;

/** A missing category is success: repeating an in-doubt delete succeeds. No product row is touched. */
export async function deleteCategory(input: Readonly<{ categoryId: string }>, access: ProductAccess, deps: DeleteCategoryDependencies): Promise<Result<DeleteCategoryOutput, ProductReadError>> {
  return deps.transaction(access.companyId, async () => {
    const removed = await deps.deleteCategory(input.categoryId as CategoryId);
    if (!removed.success) return removed;
    return ok({ existed: removed.data !== null, removedAssignments: removed.data ?? 0 });
  });
}
