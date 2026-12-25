import { randomUUID } from "node:crypto";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AppError, Result } from "@shared/result";
import { afterTransactionCommit, getCompanyId, withinReadSnapshot, withinTransaction, withTenantIsolation, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { findOrderedVariantIds } from "@core/src/features/products/infrastructure/ordered-variants";
import { createProduct, type CreateDependencies, type CreateError, type CreateInput } from "@core/src/features/products/application/create";
import { getProduct, type GetDependencies } from "@core/src/features/products/application/get";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import { setVariantStockDependencies } from "@core/src/features/products/stock-writer";
import { saveProduct, type SaveProductDependencies, type SaveProductError, type SaveProductInput } from "@core/src/features/products/application/save-product";
import { listProducts, type ListInput } from "@core/src/features/products/application/list";
import { countVariantsByStockLevel, listVariantsByStockLevel, type ListVariantsByStockLevelInput } from "@core/src/features/products/application/list-variants-by-stock-level";
import { variantStockRepositoryIn } from "@core/src/features/products/infrastructure/variant-stock-levels";
import { findImages, listImages, publishProductAppearanceChanged, publishProductPhotosAdded } from "@core/src/features/products/composition";
import { readAssistantCategories } from "@core/src/features/products/infrastructure/assistant-categories";
import type { StoreCategory } from "@core/src/features/products/application/store-categories";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import { applyStructureChange, findForeignOptionIds, findSkuOwners, insertProduct, hasOtherOfferedProduct, lockProduct, productExists, productRepositoryIn } from "@core/src/features/products/infrastructure/repository";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import { insertCategories } from "@core/src/features/products/infrastructure/category-repository";
import { findCategoriesForAssignment, insertProductCategories, readProductCategories, replaceProductCategories } from "@core/src/features/products/infrastructure/product-category-assignments";
import type { ProductId } from "@core/src/features/products/domain/product";

type Env = Readonly<Record<string, string | undefined>>;

const envSchema = z.object({ PRODUCT_WRITE_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000) });
const MAX_WAIT_MS = 2_000;

/** Parsed at startup: an invalid value fails the process; an empty one counts as unset. */
export function productWriteTransactionOptions(env: Env): TransactionOptions {
  const { PRODUCT_WRITE_TRANSACTION_TIMEOUT_MS: timeout } = envSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  // Both PostgreSQL limits stay below the Prisma timer, which cannot stop a statement already running on the server.
  return { timeout, maxWait: MAX_WAIT_MS, lockTimeoutMs: Math.min(3_000, Math.floor(timeout * 0.3)), statementTimeoutMs: Math.min(8_000, Math.floor(timeout * 0.8)) };
}

const writeOptions = productWriteTransactionOptions(process.env);

type PersistenceFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/**
 * Runs the work in the editing transaction. A Prisma timeout or a lock conflict is the only thing it turns into a result:
 * `PERSISTENCE_UNAVAILABLE`, logged once as `product_save_failed`. Anything else is not ours to hide.
 * The editing adapters rethrow those two failures instead of answering with a result, so they reach this boundary with their own stage.
 */
export async function productTransaction<T, E extends AppError>(companyId: string, work: () => Promise<Result<T, E>>, context: Readonly<{ productId?: string }> = {}): Promise<Result<T, E | PersistenceFailure>> {
  const started = performance.now();
  try {
    return await withTenantIsolation(companyId, () => withinTransaction(work, writeOptions));
  } catch (error) {
    const stage = transactionFailureStage(error);
    if (!stage) throw error;
    log.error({ event: "product_save_failed", companyId, productId: context.productId, stage, errorCode: "PERSISTENCE_UNAVAILABLE",
      durationMs: Math.round(performance.now() - started), err: error }, "product_save_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save product" });
  }
}

const rejections: readonly CreateError["code"][] = ["VALIDATION_ERROR", "PRODUCT_ID_CONFLICT", "DUPLICATE_SKU", "DUPLICATE_COMBINATION", "ID_CONFLICT"];

/** The create wiring, exported so integration tests can replace single dependencies (images, ids, clock). */
export function productCreateDependencies(companyId: string, started = performance.now()): CreateDependencies {
  return {
    transaction: (id, work) => productTransaction(id, work),
    productExists, findImages, findSkuOwners, findForeignOptionIds, insertProduct, publishProductPhotosAdded, publishProductAppearanceChanged, findCategoriesForAssignment, insertCategories, insertProductCategories,
    newId: randomUUID, clock: () => new Date(),
    observe: {
      created: ({ productId, optionCount, variantCount, photoCount, hidden, volumePriceVariants, variantPhotoCount, categoryCount, createdCategories }) => afterTransactionCommit(() => log.info({ event: "product_created", companyId, productId, optionCount, variantCount, photoCount, variantPhotoCount, hidden, volumePriceVariants, categoryCount, createdCategories,
        durationMs: Math.round(performance.now() - started) }, "product_created")),
      rejected: ({ productId, error }) => {
        if (!rejections.includes(error.code)) return;
        const issues = error.code === "VALIDATION_ERROR" ? error.issues : [];
        log.info({ event: "product_save_rejected", companyId, productId, errorCode: error.code, reasons: [...new Set(issues.map((issue) => issue.reason))], issueCount: issues.length }, "product_save_rejected");
      },
    },
  };
}

/** The detail read wiring, exported for the same reason; the stock figures add up the warehouses of `scope`. */
export const productGetDependencies = (scope: StockScope): GetDependencies =>
  ({ repository: productRepositoryIn(scope), findOrderedVariantIds, snapshot: withinReadSnapshot, resolveImages: listImages.resolve, readProductCategories });

const saveRejections: readonly SaveProductError["code"][] = ["VALIDATION_ERROR", "PRODUCT_CHANGED", "DUPLICATE_SKU", "DUPLICATE_COMBINATION", "ID_CONFLICT", "VARIANT_HAS_ORDERS"];

/**
 * The save wiring, exported so integration tests can replace single dependencies (images, ids, clock). `scope` is what the answer's stock adds up;
 * the locked product reads `countScope`, the warehouse whose counts the request replaces.
 */
export function productSaveDependencies(companyId: string, productId: string, scope: StockScope, countScope: StockScope = scope, started = performance.now()): SaveProductDependencies {
  return {
    transaction: (id, work) => productTransaction(id, work, { productId }),
    lockProduct: (id) => lockProduct(id, countScope), hasOtherOfferedProduct, findOrderedVariantIds, findSkuOwners, findForeignOptionIds, findImages, applyStructureChange, findCategoriesForAssignment, insertCategories, replaceProductCategories,
    setVariantStock: (input, access) => setVariantStock(input, access, setVariantStockDependencies),
    reload: (id) => getProduct(id, productGetDependencies(scope)),
    newId: randomUUID, clock: () => new Date(), publishProductPhotosAdded, publishProductAppearanceChanged,
    observe: {
      saved: (summary) => afterTransactionCommit(() => log.info({ event: "product_saved", companyId, ...summary, durationMs: Math.round(performance.now() - started) }, "product_saved")),
      rejected: ({ productId: id, error }) => {
        if (!saveRejections.includes(error.code)) return;
        const issues = error.code === "VALIDATION_ERROR" ? error.issues : [];
        log.info({ event: "product_save_rejected", companyId, productId: id, errorCode: error.code, reasons: [...new Set(issues.map((issue) => issue.reason))], issueCount: issues.length }, "product_save_rejected");
      },
    },
  };
}

/** Product reads and writes of the current tenant. The orders capability reaches products from here, so the features never import each other. */
export const productEditing = {
  create: (input: CreateInput, userId: UserId) => {
    const companyId = getCompanyId();
    return createProduct(input, { companyId: companyId as CompanyId, userId }, productCreateDependencies(companyId));
  },
  get: (id: ProductId, scope: StockScope) => getProduct(id, productGetDependencies(scope)),
  save: (input: SaveProductInput, userId: UserId, scope: StockScope) => {
    const companyId = getCompanyId();
    const countScope = input.warehouseId ? [input.warehouseId] : scope;
    return saveProduct(input, { companyId: companyId as CompanyId, userId }, productSaveDependencies(companyId, input.productId, scope, countScope));
  },
  list: (input: ListInput, scope: StockScope, options: Readonly<{ includeImages?: boolean }> = {}) =>
    listProducts(input, { repository: productRepositoryIn(scope), ...(options.includeImages ? { images: listImages } : {}) }),
};

/** The variants sold out or low on stock of the current tenant: the list of Productos and its counters. */
export const productStockLevels = {
  list: (input: ListVariantsByStockLevelInput, scope: StockScope) => listVariantsByStockLevel(input, { repository: variantStockRepositoryIn(scope) }),
  count: (scope: StockScope) => countVariantsByStockLevel({ repository: variantStockRepositoryIn(scope) }),
};

/** Every category of the store, for the assistant writes that resolve category names. */
export async function listStoreCategories(): Promise<Result<readonly StoreCategory[], ProductReadError>> {
  const read = await readAssistantCategories();
  if (read.success) return ok(read.data.map((category) => ({ id: category.id as string, name: category.name as string, normalizedName: category.normalizedName as string })));
  const { code, message } = read.error;
  return err<ProductReadError>({ code: code === "INVALID_STORED_DATA" ? code : "PERSISTENCE_UNAVAILABLE", message });
}

/** The photo event of an assistant write goes out when the outer transaction commits, never inside it. */
export function publishPhotosAfterCommit(id: ProductId) {
  afterTransactionCommit(() => void publishProductPhotosAdded(id));
  return Promise.resolve(ok(undefined));
}

/** Same for the appearance event that tagging reacts to. */
export function publishAppearanceAfterCommit(id: ProductId) {
  afterTransactionCommit(() => void publishProductAppearanceChanged(id));
  return Promise.resolve(ok(undefined));
}
