import { err } from "@shared/functional";
import { stockMovementPageSize, stockVariantSearchLimits } from "@shared/contracts/stock";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, withinTransaction, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { findOrderReferences, publishStockEvent } from "@core/src/features/orders/composition";
import { findUserNames } from "@core/src/features/users/composition";
import type { OrderId } from "@core/src/features/orders";
import { applyStockMovements } from "@core/src/features/products/stock-writer";
import { insertAdjustment } from "@core/src/features/products/infrastructure/stock-adjustment-repository";
import { readMovementPage } from "@core/src/features/products/infrastructure/stock-movement-read";
import { searchVariantsWithStock } from "@core/src/features/products/infrastructure/stock-variant-search";
import { recordStockAdjustment, type RecordStage, type RecordStockAdjustmentError, type RecordStockAdjustmentInput } from "@core/src/features/products/application/record-stock-adjustment";
import { listStockMovements, type ListStockMovementsInput, type ListStockMovementsError } from "@core/src/features/products/application/list-stock-movements";
import { searchStockVariants } from "@core/src/features/products/application/search-stock-variants";
import type { ProductAccess } from "@core/src/features/products/application/repository";
import type { UserId } from "@shared/identity";
import type { StockScope } from "@core/src/features/products/domain/warehouse";

/** An adjustment is one short transaction that may also serve waiting orders (initial values, adjustable). */
const adjustmentTransaction: TransactionOptions = { timeout: 5000, lockTimeoutMs: 2000, statementTimeoutMs: 3000 };

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
const unavailable = (stage: RecordStage): RecordStockAdjustmentError => ({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the adjustment", stage });

/** Maps what the stock writer and the listeners answer to the use case's vocabulary; every one of them rolls the transaction back. */
const asRecordError = (failure: Readonly<{ code: string; errorCode?: string; message: string }>, stage: RecordStage): RecordStockAdjustmentError =>
  failure.errorCode === "INVALID_STORED_DATA" || failure.code === "INVALID_STORED_DATA" ? { code: "INVALID_STORED_DATA", message: failure.message, stage } : unavailable(stage);

/** A failure of the engine's lock keeps the `lock_stock` stage it had before the engine took the lock over. */
const engineStage = (failure: object): RecordStage => "stage" in failure && failure.stage === "lock_stock" ? "lock_stock" : "apply_movements";

function logFailure(input: RecordStockAdjustmentInput, userId: UserId, stage: string, errorCode: string, started: number, cause?: unknown) {
  log.error({ event: "stock_adjustment_failed", companyId: getCompanyId(), userId, adjustmentId: input.id, stage, errorCode,
    durationMs: Math.round(performance.now() - started), ...cause === undefined ? {} : { err: cause } }, "stock_adjustment_failed");
}

/** Records the seller's adjustment in one transaction and logs its outcome after the commit. Counts only, never the note, names or quantities per variant. */
export async function recordConfiguredStockAdjustment(input: RecordStockAdjustmentInput, access: ProductAccess) {
  const started = performance.now();
  let result: Awaited<ReturnType<typeof recordStockAdjustment>>;
  try {
    result = await recordStockAdjustment(input, access, {
      transaction: (_companyId, work) => withinTransaction(work, adjustmentTransaction),
      insertAdjustment,
      // One engine call locks, plans and writes; it also reads each product's total so an addition keeps it in the safe range.
      applyStockMovements: async (warehouseId, moves) => {
        const applied = await applyStockMovements(warehouseId, moves, { productTotals: true });
        return applied.success ? applied : err(asRecordError(applied.error, engineStage(applied.error)));
      },
      publishStockIncreased: async (event) => {
        const published = await publishStockEvent("product_stock_increased", event);
        return published.success ? published : err(asRecordError(published.error as Failure, "serve_waiting"));
      },
      clock: () => new Date(),
    });
  } catch (cause) {
    // A Prisma timeout or a lost connection rolled the whole transaction back: nothing was saved.
    if (!isPersistenceFailure(cause)) throw cause;
    logFailure(input, access.userId, "commit", "PERSISTENCE_UNAVAILABLE", started, cause);
    return err<RecordStockAdjustmentError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the adjustment", stage: "serve_waiting" });
  }
  if (result.success) {
    const { movements, serving } = result.data;
    const durationMs = Math.round(performance.now() - started);
    log.info({ event: "stock_adjustment_recorded", companyId: access.companyId, userId: access.userId, adjustmentId: input.id, warehouseId: input.warehouseId, lineCount: movements.length,
      increasedLines: movements.filter((move) => move.quantity > 0).length, decreasedLines: movements.filter((move) => move.quantity < 0).length,
      servedOrders: serving?.deducted ?? 0, serveCandidates: serving?.candidates ?? 0, serveBudgetExhausted: serving?.budgetExhausted ?? false, durationMs }, "stock_adjustment_recorded");
    if (serving && (serving.failed || serving.budgetExhausted)) log.warn({ event: "stock_adjustment_serving_incomplete", companyId: access.companyId, adjustmentId: input.id,
      stage: serving.failed?.stage, errorCode: serving.failed?.errorCode, candidates: serving.candidates, budgetExhausted: serving.budgetExhausted }, "stock_adjustment_serving_incomplete");
  } else if (result.error.code === "PERSISTENCE_UNAVAILABLE" || result.error.code === "INVALID_STORED_DATA") {
    // The adjustment repository already logged its insert; the stages the use case reports without a log of their own are logged here.
    if (result.error.stage === "lock_stock" || result.error.stage === "apply_movements" || result.error.stage === "serve_waiting")
      logFailure(input, access.userId, result.error.stage, result.error.code, started);
  }
  return result;
}

const readFailure = (stage: "orders" | "users", failure: Readonly<{ code: string }>): ListStockMovementsError => {
  log.error({ event: "stock_movements_read_failed", companyId: getCompanyId(), stage, errorCode: failure.code }, "stock_movements_read_failed");
  return { code: failure.code === "INVALID_STORED_DATA" ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE", message: "Unable to read stock movements" };
};

export function listConfiguredStockMovements(input: ListStockMovementsInput, access: ProductAccess, scope: StockScope) {
  return listStockMovements(input, access, {
    pageSize: stockMovementPageSize,
    readMovementPage: (criteria, companyId) => readMovementPage(scope, criteria, companyId),
    findOrderReferences: async (orderIds: readonly OrderId[]) => {
      const found = await findOrderReferences(orderIds);
      return found.success ? found : err(readFailure("orders", found.error));
    },
    findUserNames: async (userIds) => {
      const found = await findUserNames(userIds);
      return found.success ? found as never : err(readFailure("users", found.error));
    },
  });
}

export const searchConfiguredStockVariants = (input: Readonly<{ search: string }>, access: ProductAccess, scope: StockScope) =>
  searchStockVariants(input, access, { searchVariantsWithStock: (search, limit) => searchVariantsWithStock(scope, search, limit), productLimit: stockVariantSearchLimits.products });
