import { randomUUID } from "node:crypto";
import { err } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AppError, Result } from "@shared/result";
import { getCompanyId, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { productWriteTransactionOptions } from "@core/src/features/products/product-editing";
import { createCategory, type CreateCategoryDependencies } from "@core/src/features/products/application/create-category";
import { deleteCategory } from "@core/src/features/products/application/delete-category";
import { listCategories } from "@core/src/features/products/application/list-categories";
import { renameCategory, type RenameCategoryDependencies } from "@core/src/features/products/application/rename-category";
import { countCategories, deleteCategoryWithAssignments, findCategoryByNormalizedName, findOtherCategoryByNormalizedName, insertCategory, readCategories, updateCategoryName } from "@core/src/features/products/infrastructure/category-repository";

const writeOptions = productWriteTransactionOptions(process.env);
type Operation = "create" | "rename" | "delete";
type PersistenceFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** Short tenant transaction with the product write timeouts. A timeout or lock conflict becomes `PERSISTENCE_UNAVAILABLE`, logged once as `product_category_failed`. */
async function categoryTransaction<T, E extends AppError>(operation: Operation, companyId: string, work: () => Promise<Result<T, E>>): Promise<Result<T, E | PersistenceFailure>> {
  const started = performance.now();
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, writeOptions));
  } catch (error) {
    const stage = transactionFailureStage(error);
    if (!stage) throw error;
    log.error({ event: "product_category_failed", companyId, operation, stage, errorCode: "PERSISTENCE_UNAVAILABLE", durationMs: Math.round(performance.now() - started), err: error }, "product_category_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save category" });
  }
}

const rejected = (companyId: string, operation: Operation, errorCode: string, categoryId?: string) =>
  log.info({ event: "product_category_rejected", companyId, operation, errorCode, ...(categoryId ? { categoryId } : {}) }, "product_category_rejected");

/** The create wiring, exported so integration tests can replace single dependencies (ids, clock). */
export function createCategoryDependencies(companyId: string): CreateCategoryDependencies {
  return {
    transaction: (id, work) => categoryTransaction("create", id, work),
    findByNormalizedName: findCategoryByNormalizedName, countCategories, insertCategory,
    newId: randomUUID, clock: () => new Date(),
    observe: { rejected: (error) => rejected(companyId, "create", error.code) },
  };
}

function renameCategoryDependencies(companyId: string, categoryId: string): RenameCategoryDependencies {
  return {
    transaction: (id, work) => categoryTransaction("rename", id, work),
    findOtherByNormalizedName: findOtherCategoryByNormalizedName, updateCategoryName, clock: () => new Date(),
    observe: { rejected: (error) => rejected(companyId, "rename", error.code, categoryId) },
  };
}

/** Product category management of the current tenant, for the web routes. */
export const productCategories = {
  list: () => listCategories({ readCategories }),
  create: async (input: Readonly<{ name: string }>, userId: UserId) => {
    const companyId = getCompanyId();
    const started = performance.now();
    const result = await createCategory(input, { companyId: companyId as CompanyId, userId }, createCategoryDependencies(companyId));
    if (result.success) log.info({ event: "product_category_created", companyId, categoryId: result.data.category.id, outcome: result.data.kind, durationMs: Math.round(performance.now() - started) }, "product_category_created");
    return result;
  },
  rename: async (input: Readonly<{ categoryId: string; name: string }>, userId: UserId) => {
    const companyId = getCompanyId();
    const started = performance.now();
    const result = await renameCategory(input, { companyId: companyId as CompanyId, userId }, renameCategoryDependencies(companyId, input.categoryId));
    if (result.success) log.info({ event: "product_category_renamed", companyId, categoryId: input.categoryId, durationMs: Math.round(performance.now() - started) }, "product_category_renamed");
    return result;
  },
  delete: async (input: Readonly<{ categoryId: string }>, userId: UserId) => {
    const companyId = getCompanyId();
    const started = performance.now();
    const result = await deleteCategory(input, { companyId: companyId as CompanyId, userId }, {
      transaction: (id, work) => categoryTransaction("delete", id, work),
      deleteCategory: deleteCategoryWithAssignments,
    });
    if (result.success) log.info({ event: "product_category_deleted", companyId, categoryId: input.categoryId, existed: result.data.existed, removedAssignments: result.data.removedAssignments, durationMs: Math.round(performance.now() - started) }, "product_category_deleted");
    return result;
  },
};
