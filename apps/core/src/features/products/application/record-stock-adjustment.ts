import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { ServeOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import type { ProductStockIncreased } from "@core/src/features/products/application/events";
import type { ProductAccess } from "@core/src/features/products/application/repository";
import type { VariantId } from "@core/src/features/products/domain/product";
import { planAdjustmentMovements, type AdjustedStock, type AdjustmentLine, type AdjustmentNote, type StockAdjustment, type StockAdjustmentId } from "@core/src/features/products/domain/stock-adjustment";
import type { StockMove, StockMovement, StockMovesOutcome } from "@core/src/features/products/domain/stock-movement";

export type RecordStockAdjustmentInput = Readonly<{
  id: StockAdjustmentId;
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
  /** Locks the main-warehouse rows in variantId order (wait mode) and returns each variant's stock and its product's total. An absent variant is an absent key. */
  lockAdjustedStock: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, AdjustedStock>, RecordStockAdjustmentError>>;
  applyStockMovements: (moves: readonly StockMove[]) => Promise<Result<StockMovesOutcome, RecordStockAdjustmentError>>;
  /** In-transaction publish; only a transaction-ending failure comes back as an error. */
  publishStockIncreased: (event: ProductStockIncreased) => Promise<Result<ServeOutcome | null, RecordStockAdjustmentError>>;
  clock: () => Date;
}>;

const staged = <E extends RecordStockAdjustmentError>(error: E, stage: RecordStage): E =>
  error.code === "PERSISTENCE_UNAVAILABLE" || error.code === "INVALID_STORED_DATA" ? { ...error, stage: error.stage ?? stage } : error;

/** Records one seller's adjustment, all or nothing: the adjustment row decides idempotency, the stock is planned under its lock, and the waiting orders it covers are served in the same transaction. */
export async function recordStockAdjustment(input: RecordStockAdjustmentInput, access: ProductAccess, deps: RecordStockAdjustmentDependencies): Promise<Result<RecordedAdjustment, RecordStockAdjustmentError>> {
  return deps.transaction(access.companyId, async () => {
    const adjustment: StockAdjustment = { id: input.id, note: input.note, userId: access.userId, createdAt: deps.clock() };
    const inserted = await deps.insertAdjustment(adjustment);
    if (!inserted.success) return err(staged(inserted.error, "insert_adjustment"));
    if (!inserted.data) return err({ code: "ADJUSTMENT_ALREADY_RECORDED", message: "This adjustment was already recorded" });
    const variantIds = input.lines.map((line) => line.variantId).sort();
    const locked = await deps.lockAdjustedStock(variantIds);
    if (!locked.success) return err(staged(locked.error, "lock_stock"));
    const plan = planAdjustmentMovements(input.lines, locked.data, adjustment);
    if (!plan.success) return plan;
    const applied = await deps.applyStockMovements(plan.data);
    if (!applied.success) return err(staged(applied.error, "apply_movements"));
    if (applied.data.kind === "short") return err({ code: "INVALID_STORED_DATA", message: "Stock changed under its lock", stage: "apply_movements" });
    const [first, ...rest] = input.lines.filter((line) => line.quantity > 0).map((line) => line.variantId);
    let serving: ServeOutcome | null = null;
    if (first) {
      const published = await deps.publishStockIncreased({ companyId: access.companyId, variantIds: [first, ...rest] });
      if (!published.success) return err(staged(published.error, "serve_waiting"));
      serving = published.data;
    }
    return ok({ adjustment, movements: applied.data.movements, serving });
  });
}
