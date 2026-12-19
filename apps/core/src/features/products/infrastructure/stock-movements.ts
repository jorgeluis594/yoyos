import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { persistenceFailureResult, transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { ContainedFailure, TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { LockedStock, StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { causeColumns, initialStockMovements, type PlannedMovement, type StockChange, type StockMovement, type StockMovementId } from "@core/src/features/products/domain/stock-movement";
import { findMainWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/**
 * The only code that writes `WarehouseStock` or `StockMovement` (a static test enforces it). It decides nothing: it locks and reads the rows, and stores
 * the counts and movements the application planned under that lock (`application/apply-stock-movements.ts`, `application/set-variant-stock.ts`).
 * Callers run it inside their transaction, so a count and its movements commit together.
 */

type WriteStage = "lock_rows" | "write_rows" | "insert_rows" | "delete_rows";
type WarehouseStage = Parameters<typeof findMainWarehouseId>[0];
const mainWarehouseMissing: ContainedFailure = { code: "CONTAINED_FAILURE", errorCode: "INVALID_STORED_DATA", stage: "main_warehouse", message: "The company has no main warehouse" };

function logFailure(kind: string, stage: WriteStage, errorCode: string, lineCount: number, started: number, cause?: unknown) {
  log.error({ event: "stock_movement_write_failed", companyId: getCompanyId(), kind, stage, errorCode, lineCount, durationMs: Math.round(performance.now() - started), ...cause === undefined ? {} : { err: cause } }, "stock_movement_write_failed");
}

/** Product writes rethrow what ends the transaction (timeouts, lock conflicts) for its boundary to log, and answer anything else as unavailable. */
function productFailure(cause: unknown, kind: string, stage: WriteStage, lineCount: number, started: number): Result<never, ProductReadError> {
  if (transactionFailureStage(cause)) throw cause;
  logFailure(kind, stage, "PERSISTENCE_UNAVAILABLE", lineCount, started, cause);
  return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
}

const lockedRowSchema = z.strictObject({ warehouseId: z.uuid(), variantId: z.uuid().nullable(), quantity: z.bigint().nullable() });
const writtenRowSchema = z.strictObject({ id: z.uuid(), createdAt: z.date() });
const storable = (value: bigint) => value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER);

type LockRead = Readonly<{ kind: "locked"; stock: LockedStock }> | Readonly<{ kind: "no_main_warehouse" }> | Readonly<{ kind: "invalid_quantity" }>;

/**
 * Main-warehouse stock of these variants, `FOR UPDATE` in variantId order, in one statement with the main warehouse lookup; a variant without a row is absent.
 * A missing main warehouse is logged as `main_warehouse_missing` with the operation that needed it. Database errors are thrown.
 */
async function lockRows(variantIds: readonly VariantId[], stage: WarehouseStage): Promise<LockRead> {
  const companyId = getCompanyId();
  const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`WITH main AS (SELECT id FROM "Warehouse" WHERE "companyId" = ${companyId}::uuid AND "isMain"),
    locked AS MATERIALIZED (SELECT s."variantId", s.quantity FROM "WarehouseStock" s JOIN main ON main.id = s."warehouseId"
      WHERE s."variantId" = ANY(${[...variantIds]}::uuid[]) ORDER BY s."variantId" FOR UPDATE OF s)
    SELECT main.id AS "warehouseId", locked."variantId", locked.quantity FROM main LEFT JOIN locked ON true`);
  const rows = z.array(lockedRowSchema).parse(raw);
  if (rows.length === 0) {
    log.error({ event: "main_warehouse_missing", companyId, stage }, "main_warehouse_missing");
    return { kind: "no_main_warehouse" };
  }
  const stocked = rows.filter((row): row is typeof row & { variantId: string; quantity: bigint } => row.variantId !== null && row.quantity !== null);
  if (stocked.some((row) => !storable(row.quantity))) return { kind: "invalid_quantity" };
  return { kind: "locked", stock: { warehouseId: rows[0]!.warehouseId as WarehouseId, quantities: new Map(stocked.map((row) => [row.variantId as VariantId, Number(row.quantity) as NonNegativeInteger])) } };
}

const movementColumns = Prisma.sql`"StockMovement" (id, "warehouseId", "variantId", kind, quantity, "resultingStock", "orderId", "adjustmentId", "userId")`;

/**
 * One multi-row INSERT of the planned movements, ids generated here, optionally after a statement in a `WITH` (the stock rows they belong to);
 * answers the movements in the order given.
 */
async function insertMovements(warehouseId: WarehouseId, movements: readonly PlannedMovement[], before?: Prisma.Sql): Promise<StockMovement[]> {
  const ids = movements.map(() => randomUUID() as StockMovementId);
  const values = Prisma.join(movements.map(({ move, resultingStock }, index) => {
    const cause = causeColumns(move.cause);
    return Prisma.sql`(${ids[index]}::uuid, ${warehouseId}::uuid, ${move.variantId}::uuid, ${cause.kind}, ${BigInt(move.quantity)}::bigint, ${BigInt(resultingStock)}::bigint,
      ${cause.orderId}::uuid, ${cause.adjustmentId}::uuid, ${cause.userId}::text)`;
  }));
  const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`${before ? Prisma.sql`WITH stock_rows AS (${before}) ` : Prisma.empty}INSERT INTO ${movementColumns} VALUES ${values} RETURNING id, "createdAt"`);
  const createdAt = new Map(z.array(writtenRowSchema).parse(raw).map((row) => [row.id, row.createdAt]));
  if (createdAt.size !== movements.length) throw new Error("The stock movement insert answered a different number of rows");
  return movements.map(({ move, resultingStock }, index) => ({ ...move, resultingStock, id: ids[index]!, createdAt: createdAt.get(ids[index]!)! }));
}

/** One UPDATE for the new counts, then one INSERT for the movements. Null when a row to update is gone (it cannot be under the lock). */
async function writeRows(warehouseId: WarehouseId, change: StockChange): Promise<StockMovement[] | null> {
  if (change.counts.length > 0) {
    const counts = Prisma.join(change.counts.map((count) => Prisma.sql`(${count.variantId}::uuid, ${BigInt(count.quantity)}::bigint)`));
    const updated = await prisma.$executeRaw(Prisma.sql`UPDATE "WarehouseStock" s SET quantity = c.q FROM (VALUES ${counts}) AS c(v, q)
      WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = c.v`);
    if (updated !== change.counts.length) return null;
  }
  return change.movements.length === 0 ? [] : insertMovements(warehouseId, change.movements);
}

/**
 * The stock writer for movement callers (orders, adjustments, seeds): contained failures and transaction-ending errors come back as results.
 * Requires the caller's active transaction; a missing main warehouse is a contained `INVALID_STORED_DATA`.
 */
export const movementStockWriter: StockWriterDependencies<TransactionEndingError | ContainedFailure> = {
  lockStock: async (variantIds) => {
    requireActiveTransaction(getCompanyId());
    const started = performance.now();
    try {
      const read = await lockRows(variantIds, "apply_stock_moves");
      if (read.kind === "no_main_warehouse") return err(mainWarehouseMissing);
      if (read.kind === "invalid_quantity") {
        logFailure("lock", "lock_rows", "INVALID_STORED_DATA", variantIds.length, started);
        return err({ code: "CONTAINED_FAILURE", errorCode: "INVALID_STORED_DATA", stage: "lock_stock", message: "A stored stock quantity is invalid" });
      }
      return ok(read.stock);
    } catch (cause) {
      const failure = persistenceFailureResult(cause, "Unable to lock stock");
      logFailure("lock", "lock_rows", failure.code === "CONTAINED_FAILURE" ? failure.errorCode : "TRANSACTION_ENDING", variantIds.length, started, cause);
      return err(failure);
    }
  },
  writeStock: async (warehouseId, change) => {
    const started = performance.now();
    const kind = change.movements[0]?.move.cause.kind ?? "none";
    try {
      const written = await writeRows(warehouseId, change);
      if (written) return ok(written);
      logFailure(kind, "write_rows", "UNEXPECTED_ROW_COUNT", change.movements.length, started);
      return err({ code: "CONTAINED_FAILURE", errorCode: "UNEXPECTED_ROW_COUNT", stage: "write_stock", message: "A stock row changed under its lock" });
    } catch (cause) {
      const failure = persistenceFailureResult(cause, "Unable to move stock");
      logFailure(kind, "write_rows", failure.code === "CONTAINED_FAILURE" ? failure.errorCode : "TRANSACTION_ENDING", change.movements.length, started, cause);
      return err(failure);
    }
  },
};

/** The stock writer for the seller's count edits inside product writes; requires the caller's active transaction. Timeouts and lock conflicts are rethrown, anything else is `PERSISTENCE_UNAVAILABLE`. */
export const countEditStockWriter: StockWriterDependencies<ProductReadError> = {
  lockStock: async (variantIds) => {
    requireActiveTransaction(getCompanyId());
    const started = performance.now();
    try {
      const read = await lockRows(variantIds, "write_stock");
      if (read.kind === "locked") return ok(read.stock);
      if (read.kind === "invalid_quantity") logFailure("count_edit", "lock_rows", "INVALID_STORED_DATA", variantIds.length, started);
      return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    } catch (cause) { return productFailure(cause, "count_edit", "lock_rows", variantIds.length, started); }
  },
  writeStock: async (warehouseId, change) => {
    const started = performance.now();
    try {
      const written = await writeRows(warehouseId, change);
      if (written) return ok(written);
      logFailure("count_edit", "write_rows", "UNEXPECTED_ROW_COUNT", change.counts.length, started);
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
    } catch (cause) { return productFailure(cause, "count_edit", "write_rows", change.counts.length, started); }
  },
};

/** Creates the main-warehouse rows of new variants and records `initial_stock` for each one above zero, in one statement. */
export async function insertStockRows(rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null): Promise<Result<void, ProductReadError>> {
  if (rows.length === 0) return ok(undefined);
  const started = performance.now();
  try {
    const warehouseId = await findMainWarehouseId("write_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    const values = Prisma.join(rows.map((row) => Prisma.sql`(${warehouseId}::uuid, ${row.variantId}::uuid, ${BigInt(row.quantity)}::bigint)`));
    const insertRows = Prisma.sql`INSERT INTO "WarehouseStock" ("warehouseId", "variantId", quantity) VALUES ${values}`;
    const movements = initialStockMovements(rows, actor);
    if (movements.length === 0) await prisma.$executeRaw(insertRows);
    else await insertMovements(warehouseId, movements, insertRows);
    return ok(undefined);
  } catch (cause) { return productFailure(cause, "initial_stock", "insert_rows", rows.length, started); }
}

/** Deletes the stock rows of these variants that hold no units, under the row lock; returns how many went. The caller answers `VARIANT_HAS_STOCK` when it is fewer than asked. */
export async function deleteEmptyStockRows(variantIds: readonly VariantId[]): Promise<Result<number, ProductReadError>> {
  if (variantIds.length === 0) return ok(0);
  const started = performance.now();
  try {
    const warehouseId = await findMainWarehouseId("delete_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    const deleted = await prisma.$executeRaw(Prisma.sql`WITH locked AS (SELECT "variantId" FROM "WarehouseStock"
        WHERE "warehouseId" = ${warehouseId}::uuid AND "variantId" = ANY(${[...variantIds]}::uuid[]) ORDER BY "variantId" FOR UPDATE)
      DELETE FROM "WarehouseStock" s USING locked WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = locked."variantId" AND s.quantity = 0`);
    return ok(deleted);
  } catch (cause) { return productFailure(cause, "delete_stock", "delete_rows", variantIds.length, started); }
}
