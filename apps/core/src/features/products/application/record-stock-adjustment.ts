import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { ServeOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { ProductStockIncreased } from "@core/src/features/products/application/events";
import type { ProductAccess } from "@core/src/features/products/application/repository";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { adjustmentMoves, adjustmentRefusal, type AdjustmentLine, type AdjustmentNote, type StockAdjustment, type StockAdjustmentId } from "@core/src/features/products/domain/stock-adjustment";
import type { StockMove, StockMovement, StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";

export type RecordStockAdjustmentInput = Readonly<{
  id: StockAdjustmentId;
  /** Where every line adds or takes its units. */
  warehouseId: WarehouseId;
  /** Distinct variants, at most the shared line limit. */
  lines: readonly [AdjustmentLine, ...AdjustmentLine[]];
  note: AdjustmentNote | null;
}>;
export type RecordStockAdjustmentError =
  | Readonly<{ code: "ADJUSTMENT_ALREADY_RECORDED"; message: string }>
  | Readonly<{ code: "VARIANT_NOT_FOUND"; variantIds: readonly VariantId[]; message: string }>
  | Readonly<{ code: "INSUFFICIENT_STOCK"; shortLines: readonly Readonly<{ variantId: VariantId; available: number }>[]; message: string }>
  | Readonly<{ code: "INVALID_TOTAL_STOCK"; variantIds: readonly VariantId[]; message: string }>
  | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string; stage?: RecordStage }>;
/** Where a technical failure happened, for the failure log. */
export type RecordStage = "insert_adjustment" | "lock_stock" | "apply_movements" | "serve_waiting";
export type RecordedAdjustment = Readonly<{ adjustment: StockAdjustment; movements: readonly StockMovement[]; serving: ServeOutcome | null }>;

export type RecordStockAdjustmentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RecordStockAdjustmentError>>) => Promise<Result<T, RecordStockAdjustmentError>>;
  /** ON CONFLICT DO NOTHING; ok(false) when the id already exists. */
  insertAdjustment: (adjustment: StockAdjustment) => Promise<Result<boolean, RecordStockAdjustmentError>>;
  /** The stock engine in one warehouse, keeping each product's total over every warehouse in the safe range; a lock failure comes back with stage `lock_stock`. */
  applyStockMovements: (warehouseId: WarehouseId, moves: readonly StockMove[]) => Promise<Result<StockMovesOutcome, RecordStockAdjustmentError>>;
  /** In-transaction publish; only a transaction-ending failure comes back as an error. */
  publishStockIncreased: (event: ProductStockIncreased) => Promise<Result<ServeOutcome | null, RecordStockAdjustmentError>>;
  clock: () => Date;
}>;

const staged = <E extends RecordStockAdjustmentError>(error: E, stage: RecordStage): E =>
  error.code === "PERSISTENCE_UNAVAILABLE" || error.code === "INVALID_STORED_DATA" ? { ...error, stage: error.stage ?? stage } : error;

/** Records one seller's adjustment, all or nothing: the adjustment row decides idempotency, the stock engine applies every line or none under its lock, and the waiting orders it covers are served in the same transaction. */
export async function recordStockAdjustment(input: RecordStockAdjustmentInput, access: ProductAccess, deps: RecordStockAdjustmentDependencies): Promise<Result<RecordedAdjustment, RecordStockAdjustmentError>> {
  return deps.transaction(access.companyId, async () => {
    const adjustment: StockAdjustment = { id: input.id, note: input.note, userId: access.userId, createdAt: deps.clock() };
    const inserted = await deps.insertAdjustment(adjustment);
    if (!inserted.success) return err(staged(inserted.error, "insert_adjustment"));
    if (!inserted.data) return err({ code: "ADJUSTMENT_ALREADY_RECORDED", message: "This adjustment was already recorded" });
    const applied = await deps.applyStockMovements(input.warehouseId, adjustmentMoves(input.lines, adjustment));
    if (!applied.success) return err(staged(applied.error, "apply_movements"));
    if (applied.data.kind !== "applied") return err(adjustmentRefusal(input.lines, applied.data));
    const [first, ...rest] = input.lines.filter((line) => line.quantity > 0).map((line) => line.variantId);
    let serving: ServeOutcome | null = null;
    if (first) {
      const published = await deps.publishStockIncreased({ companyId: access.companyId, warehouseId: input.warehouseId, variantIds: [first, ...rest] });
      if (!published.success) return err(staged(published.error, "serve_waiting"));
      serving = published.data;
    }
    return ok({ adjustment, movements: applied.data.movements, serving });
  });
}
