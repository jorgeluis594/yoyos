import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { persistenceFailureResult, transactionFailureStage } from "@core/src/shared/infrastructure/persistence-error";
import type { ContainedFailure, TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { NonNegativeInteger } from "@core/src/features/orders/domain/stock-deduction";
import type { ProductReadError } from "@core/src/features/products/application/repository";
import type { LockedStock, StockLockOptions, StockWriterDependencies } from "@core/src/features/products/application/apply-stock-movements";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { causeColumns, type PlannedMovement, type StockChange, type StockMovement, type StockMovementId } from "@core/src/features/products/domain/stock-movement";

/**
 * The stock engine's infrastructure, and the only code that writes `WarehouseStock` or `StockMovement` (a static test enforces it, and that only the
 * engine's wiring in `products/stock-writer.ts` imports this module). It decides nothing: it looks up the main warehouse, locks and reads the rows,
 * and stores the rows, counts and movements the engine planned under that lock (`application/apply-stock-movements.ts`).
 * Callers run it inside their transaction, so a count and its movements commit together.
 */

type WriteStage = "lock_rows" | "write_rows" | "delete_rows";
type WarehouseStage = "lock_stock" | "write_stock" | "apply_stock_moves" | "delete_stock";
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

/** The main warehouse id of the current company, or null (logged as `main_warehouse_missing` with the operation that needed it). Plain indexed read, no lock. */
export async function findMainWarehouseId(stage: WarehouseStage): Promise<WarehouseId | null> {
  const companyId = getCompanyId();
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM "Warehouse" WHERE "companyId" = ${companyId}::uuid AND "isMain"`);
  if (rows.length === 0) {
    log.error({ event: "main_warehouse_missing", companyId, stage }, "main_warehouse_missing");
    return null;
  }
  return rows[0]!.id as WarehouseId;
}

const lockedRowSchema = z.strictObject({ warehouseId: z.uuid(), variantId: z.uuid().nullable(), quantity: z.bigint().nullable(), productId: z.uuid().nullable(), productTotal: z.bigint().nullable() });
const writtenRowSchema = z.strictObject({ id: z.uuid(), createdAt: z.date() });
const storable = (value: bigint) => value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER);

type LockedRow = Readonly<{ variantId: VariantId; quantity: bigint; productId: string | null; productTotal: bigint | null }>;
type LockRead = Readonly<{ kind: "locked"; warehouseId: WarehouseId; rows: readonly LockedRow[] }> | Readonly<{ kind: "no_main_warehouse" }>;

/** With product totals, each locked row also reads its product and that product's main-warehouse total (read, not locked). */
const productTotalColumns = (companyId: string) => Prisma.sql`pv."productId", (SELECT COALESCE(sum(t.quantity), 0)::bigint FROM "WarehouseStock" t
    JOIN "ProductVariant" tv ON tv."companyId" = t."companyId" AND tv.id = t."variantId" WHERE t."warehouseId" = main.id AND tv."productId" = pv."productId") AS "productTotal"
  FROM main LEFT JOIN locked ON true LEFT JOIN "ProductVariant" pv ON pv."companyId" = ${companyId}::uuid AND pv.id = locked."variantId"`;

/**
 * The one stock lock: main-warehouse stock of these variants, `FOR UPDATE` in variantId order, in one statement with the main warehouse lookup;
 * a variant without a row (or, with `skip_locked`, one another transaction holds) is absent. Raw quantities: the caller validates them.
 * A missing main warehouse is logged as `main_warehouse_missing` with the operation that needed it. Database errors are thrown.
 */
async function lockRows(variantIds: readonly VariantId[], options: StockLockOptions, stage: WarehouseStage): Promise<LockRead> {
  const companyId = getCompanyId();
  const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`WITH main AS (SELECT id FROM "Warehouse" WHERE "companyId" = ${companyId}::uuid AND "isMain"),
    locked AS MATERIALIZED (SELECT s."variantId", s.quantity FROM "WarehouseStock" s JOIN main ON main.id = s."warehouseId"
      WHERE s."variantId" = ANY(${[...variantIds]}::uuid[]) ORDER BY s."variantId" FOR UPDATE OF s${Prisma.raw(options.mode === "skip_locked" ? " SKIP LOCKED" : "")})
    SELECT main.id AS "warehouseId", locked."variantId", locked.quantity, ${options.productTotals ? productTotalColumns(companyId)
      : Prisma.sql`NULL::uuid AS "productId", NULL::bigint AS "productTotal" FROM main LEFT JOIN locked ON true`}`);
  const rows = z.array(lockedRowSchema).parse(raw);
  if (rows.length === 0) {
    log.error({ event: "main_warehouse_missing", companyId, stage }, "main_warehouse_missing");
    return { kind: "no_main_warehouse" };
  }
  const locked = rows.flatMap((row): LockedRow[] => row.variantId !== null && row.quantity !== null
    ? [{ variantId: row.variantId as VariantId, quantity: row.quantity, productId: row.productId, productTotal: row.productTotal }] : []);
  return { kind: "locked", warehouseId: rows[0]!.warehouseId as WarehouseId, rows: locked };
}

/** The engine's view of the locked rows, or null when a stored quantity or product total is out of the safe integer range. */
function lockedStock(read: Extract<LockRead, { kind: "locked" }>, options: StockLockOptions): LockedStock | null {
  if (read.rows.some((row) => !storable(row.quantity) || (options.productTotals && (row.productTotal === null || !storable(row.productTotal))))) return null;
  const quantities = new Map(read.rows.map((row) => [row.variantId, Number(row.quantity) as NonNegativeInteger]));
  if (!options.productTotals) return { warehouseId: read.warehouseId, quantities };
  const productTotals = new Map(read.rows.map((row) => [row.variantId, { productId: row.productId!, total: Number(row.productTotal) as NonNegativeInteger }]));
  return { warehouseId: read.warehouseId, quantities, productTotals };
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

/**
 * One UPDATE for the new counts, then one INSERT for the new rows and the movements (the rows in a `WITH` of the movement insert when both are there).
 * Null when a row to update is gone (it cannot be under the lock).
 */
async function writeRows(warehouseId: WarehouseId, change: StockChange): Promise<StockMovement[] | null> {
  if (change.counts.length > 0) {
    const counts = Prisma.join(change.counts.map((count) => Prisma.sql`(${count.variantId}::uuid, ${BigInt(count.quantity)}::bigint)`));
    const updated = await prisma.$executeRaw(Prisma.sql`UPDATE "WarehouseStock" s SET quantity = c.q FROM (VALUES ${counts}) AS c(v, q)
      WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = c.v`);
    if (updated !== change.counts.length) return null;
  }
  const newRows = change.newRows.length === 0 ? undefined : Prisma.sql`INSERT INTO "WarehouseStock" ("warehouseId", "variantId", quantity)
    VALUES ${Prisma.join(change.newRows.map((row) => Prisma.sql`(${warehouseId}::uuid, ${row.variantId}::uuid, ${BigInt(row.quantity)}::bigint)`))}`;
  if (change.movements.length > 0) return insertMovements(warehouseId, change.movements, newRows);
  if (newRows) await prisma.$executeRaw(newRows);
  return [];
}

const changeKind = (change: StockChange) => change.movements[0]?.move.cause.kind ?? (change.newRows.length > 0 ? "initial_stock" : "none");
const changeSize = (change: StockChange) => Math.max(change.movements.length, change.counts.length + change.newRows.length);

/**
 * The stock writer for movement callers (orders, adjustments, seeds): contained failures and transaction-ending errors come back as results.
 * Requires the caller's active transaction; a missing main warehouse is a contained `INVALID_STORED_DATA`.
 */
export const movementStockWriter: StockWriterDependencies<TransactionEndingError | ContainedFailure> = {
  lockStock: async (variantIds, options) => {
    requireActiveTransaction(getCompanyId());
    const started = performance.now();
    try {
      const read = await lockRows(variantIds, options, "apply_stock_moves");
      if (read.kind === "no_main_warehouse") return err(mainWarehouseMissing);
      const stock = lockedStock(read, options);
      if (stock) return ok(stock);
      logFailure("lock", "lock_rows", "INVALID_STORED_DATA", variantIds.length, started);
      return err({ code: "CONTAINED_FAILURE", errorCode: "INVALID_STORED_DATA", stage: "lock_stock", message: "A stored stock quantity is invalid" });
    } catch (cause) {
      const failure = persistenceFailureResult(cause, "Unable to lock stock");
      logFailure("lock", "lock_rows", failure.code === "CONTAINED_FAILURE" ? failure.errorCode : "TRANSACTION_ENDING", variantIds.length, started, cause);
      return err(failure.code === "CONTAINED_FAILURE" ? { ...failure, stage: "lock_stock" } : failure);
    }
  },
  writeStock: async (warehouseId, change) => {
    const started = performance.now();
    const kind = changeKind(change);
    try {
      const written = await writeRows(warehouseId, change);
      if (written) return ok(written);
      logFailure(kind, "write_rows", "UNEXPECTED_ROW_COUNT", changeSize(change), started);
      return err({ code: "CONTAINED_FAILURE", errorCode: "UNEXPECTED_ROW_COUNT", stage: "write_stock", message: "A stock row changed under its lock" });
    } catch (cause) {
      const failure = persistenceFailureResult(cause, "Unable to move stock");
      logFailure(kind, "write_rows", failure.code === "CONTAINED_FAILURE" ? failure.errorCode : "TRANSACTION_ENDING", changeSize(change), started, cause);
      return err(failure);
    }
  },
};

/**
 * The stock writer for product writes (count edits, new variants' rows, seeds); requires the caller's active transaction.
 * Timeouts and lock conflicts are rethrown, anything else is `PERSISTENCE_UNAVAILABLE`; a missing main warehouse or an invalid stored quantity is `INVALID_STORED_DATA`.
 */
export const productStockWriter: StockWriterDependencies<ProductReadError> = {
  lockStock: async (variantIds, options) => {
    requireActiveTransaction(getCompanyId());
    const started = performance.now();
    try {
      const read = await lockRows(variantIds, options, "write_stock");
      if (read.kind === "no_main_warehouse") return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
      const stock = lockedStock(read, options);
      if (stock) return ok(stock);
      logFailure("product_stock", "lock_rows", "INVALID_STORED_DATA", variantIds.length, started);
      return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    } catch (cause) { return productFailure(cause, "product_stock", "lock_rows", variantIds.length, started); }
  },
  writeStock: async (warehouseId, change) => {
    const started = performance.now();
    const kind = changeKind(change);
    try {
      const written = await writeRows(warehouseId, change);
      if (written) return ok(written);
      logFailure(kind, "write_rows", "UNEXPECTED_ROW_COUNT", changeSize(change), started);
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to write stock" });
    } catch (cause) { return productFailure(cause, kind, "write_rows", changeSize(change), started); }
  },
};

/**
 * The engine's lock for the order flows that read the stock before deciding (fulfilment, due deductions, the recovery job with `skip_locked`):
 * the same statement as the engine's, with the raw quantities for the caller to validate. Requires the caller's active transaction.
 */
export async function lockStockQuantities(variantIds: readonly VariantId[], mode: StockLockOptions["mode"]): Promise<Result<ReadonlyMap<VariantId, unknown>, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(getCompanyId());
  try {
    const read = await lockRows(variantIds, { mode }, "lock_stock");
    if (read.kind === "no_main_warehouse") return err(mainWarehouseMissing);
    return ok(new Map(read.rows.map((row) => [row.variantId, row.quantity])));
  } catch (cause) { return err(persistenceFailureResult(cause, "Unable to lock stock")); }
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
