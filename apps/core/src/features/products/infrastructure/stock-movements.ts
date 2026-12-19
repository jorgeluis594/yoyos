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
import type { VariantId } from "@core/src/features/products/domain/product";
import { causeColumns, type NonZeroInteger, type StockMovement, type StockMovementId, type StockMove, type StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";
import { findMainWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";

/**
 * The only code that writes `WarehouseStock` or `StockMovement` (a static test enforces it). Every stock change and its movements are one SQL statement,
 * so a change without its movement cannot commit. Each function resolves the main warehouse first; callers run it inside their transaction.
 */

type WriteStage = "main_warehouse" | "apply_moves" | "set_counts" | "insert_rows" | "delete_rows";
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

const movementRowSchema = z.strictObject({
  outcome: z.enum(["applied", "short"]), id: z.uuid().nullable(), variantId: z.uuid(),
  position: z.bigint().nullable(), resultingStock: z.bigint().nullable(), createdAt: z.date().nullable(),
});
const safe = (value: bigint) => value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Applies every move or none, in one statement: locks the stock rows in variantId order, refuses when any row is missing or would go below zero
 * (`short`, nothing written), then updates the rows and inserts one movement per move with the stock it left. The moves of one variant are applied in request order.
 */
export async function applyStockMovements(moves: readonly StockMove[]): Promise<Result<StockMovesOutcome, TransactionEndingError | ContainedFailure>> {
  requireActiveTransaction(getCompanyId());
  if (moves.length === 0) return ok({ kind: "applied", movements: [] });
  const started = performance.now();
  try {
    const warehouseId = await findMainWarehouseId("apply_stock_moves");
    if (!warehouseId) return err(mainWarehouseMissing);
    const lines = Prisma.join(moves.map((move, ord) => {
      const cause = causeColumns(move.cause);
      return Prisma.sql`(${ord}::int, ${move.variantId}::uuid, ${BigInt(move.quantity)}::bigint, ${cause.kind}::text, ${cause.orderId}::uuid, ${cause.adjustmentId}::uuid, ${cause.userId}::text)`;
    }));
    const raw = await prisma.$queryRaw<unknown[]>(Prisma.sql`WITH lines(ord, v, q, kind, order_id, adjustment_id, user_id) AS (VALUES ${lines}),
      sums AS (SELECT v, sum(q)::bigint AS q FROM lines GROUP BY v),
      locked AS (SELECT s."variantId" AS v, s.quantity FROM "WarehouseStock" s JOIN sums ON sums.v = s."variantId" WHERE s."warehouseId" = ${warehouseId}::uuid ORDER BY s."variantId" FOR UPDATE OF s),
      short AS (SELECT sums.v FROM sums LEFT JOIN locked ON locked.v = sums.v WHERE locked.quantity IS NULL OR locked.quantity + sums.q < 0),
      updated AS (UPDATE "WarehouseStock" s SET quantity = s.quantity + sums.q FROM sums JOIN locked ON locked.v = sums.v
        WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = sums.v AND NOT EXISTS (SELECT 1 FROM short) RETURNING s."variantId" AS v, s.quantity AS new_quantity),
      moved AS (INSERT INTO "StockMovement" (id, "warehouseId", "variantId", kind, quantity, "resultingStock", "orderId", "adjustmentId", "userId")
        SELECT gen_random_uuid(), ${warehouseId}::uuid, l.v, l.kind, l.q,
          u.new_quantity - COALESCE(sum(l.q) OVER (PARTITION BY l.v ORDER BY l.ord ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING), 0),
          l.order_id, l.adjustment_id, l.user_id
        FROM lines l JOIN updated u ON u.v = l.v ORDER BY l.ord
        RETURNING id, "variantId", "position", "resultingStock", "createdAt")
      SELECT 'short'::text AS outcome, NULL::uuid AS id, short.v AS "variantId", NULL::bigint AS "position", NULL::bigint AS "resultingStock", NULL::timestamp AS "createdAt" FROM short
      UNION ALL
      SELECT 'applied', moved.id, moved."variantId", moved."position", moved."resultingStock", moved."createdAt" FROM moved`);
    const rows = z.array(movementRowSchema).parse(raw);
    const short = rows.filter((row) => row.outcome === "short");
    if (short.length > 0) return ok({ kind: "short", variantIds: short.map((row) => row.variantId as VariantId) });
    if (rows.length !== moves.length) throw new Error("The stock statement answered a different number of movements");
    // Movements come back unordered: pair each with its move by variant and by `position`, which follows the request order within the statement.
    const byVariant = new Map<string, typeof rows>();
    for (const row of [...rows].sort((a, b) => a.position! < b.position! ? -1 : 1)) byVariant.set(row.variantId, [...byVariant.get(row.variantId) ?? [], row]);
    const taken = new Map<string, number>();
    const movements = moves.map((move): StockMovement => {
      const index = taken.get(move.variantId) ?? 0;
      taken.set(move.variantId, index + 1);
      const row = byVariant.get(move.variantId)![index]!;
      if (!safe(row.resultingStock!) || row.resultingStock! < 0n) throw new Error("The stock statement answered an invalid resulting stock");
      return { ...move, quantity: move.quantity as NonZeroInteger, id: row.id as StockMovementId, resultingStock: Number(row.resultingStock) as NonNegativeInteger, createdAt: row.createdAt! };
    });
    return ok({ kind: "applied", movements });
  } catch (cause) {
    const failure = persistenceFailureResult(cause, "Unable to move stock");
    logFailure(moves[0]!.cause.kind, "apply_moves", failure.code === "CONTAINED_FAILURE" ? failure.errorCode : "TRANSACTION_ENDING", moves.length, started, cause);
    return err(failure);
  }
}

/**
 * Replaces the seller's counts and records a `count_edit` for each count that changed, with `new − current` read under the row lock; equal counts record nothing.
 * Returns the number of stock rows found, which is the number of counts unless a variant has no row. Timeouts and lock conflicts are rethrown.
 */
export async function setStockCounts(counts: readonly Readonly<{ variantId: VariantId; stock: number }>[], actor: UserId): Promise<Result<number, ProductReadError>> {
  if (counts.length === 0) return ok(0);
  const started = performance.now();
  try {
    const warehouseId = await findMainWarehouseId("write_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    const rows = Prisma.join(counts.map((count) => Prisma.sql`(${count.variantId}::uuid, ${BigInt(count.stock)}::bigint)`));
    const found = await prisma.$queryRaw<{ found: bigint }[]>(Prisma.sql`WITH new(v, q) AS (VALUES ${rows}),
      old AS (SELECT s."variantId" AS v, s.quantity FROM "WarehouseStock" s JOIN new ON new.v = s."variantId" WHERE s."warehouseId" = ${warehouseId}::uuid ORDER BY s."variantId" FOR UPDATE OF s),
      updated AS (UPDATE "WarehouseStock" s SET quantity = new.q FROM new JOIN old ON old.v = new.v
        WHERE s."warehouseId" = ${warehouseId}::uuid AND s."variantId" = new.v RETURNING s."variantId" AS v, old.quantity AS old_quantity, s.quantity AS new_quantity),
      moved AS (INSERT INTO "StockMovement" (id, "warehouseId", "variantId", kind, quantity, "resultingStock", "userId")
        SELECT gen_random_uuid(), ${warehouseId}::uuid, v, 'count_edit', new_quantity - old_quantity, new_quantity, ${actor}::text FROM updated WHERE new_quantity <> old_quantity)
      SELECT count(*) AS found FROM updated`);
    return ok(Number(found[0]!.found));
  } catch (cause) { return productFailure(cause, "count_edit", "set_counts", counts.length, started); }
}

/** Creates the main-warehouse rows of new variants and records `initial_stock` for each one above zero, in one statement for all of them. */
export async function insertStockRows(rows: readonly Readonly<{ variantId: VariantId; quantity: number }>[], actor: UserId | null): Promise<Result<void, ProductReadError>> {
  if (rows.length === 0) return ok(undefined);
  const started = performance.now();
  try {
    const warehouseId = await findMainWarehouseId("write_stock");
    if (!warehouseId) return err({ code: "INVALID_STORED_DATA" as const, message: "Unable to write stock" });
    const values = Prisma.join(rows.map((row) => Prisma.sql`(${row.variantId}::uuid, ${BigInt(row.quantity)}::bigint)`));
    await prisma.$executeRaw(Prisma.sql`WITH new(v, q) AS (VALUES ${values}),
      inserted AS (INSERT INTO "WarehouseStock" ("warehouseId", "variantId", quantity) SELECT ${warehouseId}::uuid, v, q FROM new RETURNING "variantId" AS v, quantity)
      INSERT INTO "StockMovement" (id, "warehouseId", "variantId", kind, quantity, "resultingStock", "userId")
      SELECT gen_random_uuid(), ${warehouseId}::uuid, v, 'initial_stock', quantity, quantity, ${actor}::text FROM inserted WHERE quantity > 0`);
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
