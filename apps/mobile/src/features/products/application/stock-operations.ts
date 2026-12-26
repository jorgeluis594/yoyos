import type { Result } from "@shared/result";
import type { StockMovementPage, SearchedProduct, MovementKindFilter } from "../domain/stock-movement";

/** One adjustment as it is sent; the same value, id included, on every retry of one form. */
export type StockAdjustmentRequest = Readonly<{ id: string; lines: readonly Readonly<{ variantId: string; quantity: number }>[]; note: string | null; warehouseId?: string | undefined }>;
/** The units of each variant of one product in each warehouse the person sees. */
export type ProductWarehouseStock = Readonly<{
  warehouses: readonly Readonly<{ id: string; name: string }>[];
  variants: readonly Readonly<{ variantId: string; units: readonly Readonly<{ warehouseId: string; quantity: number }>[] }>[];
}>;
export type StockLoadError = Readonly<{ code: string; message: string }>;
export type MovementListQuery = Readonly<{ variantId?: string; kind?: MovementKindFilter; warehouseId?: string; page: number }>;

export type AdjustmentRejection = "insufficient_stock" | "variant_not_found" | "invalid_total" | "invalid_input"
  /** The warehouse stopped being theirs, or one has to be named. */
  | "warehouse_lost" | "warehouse_required";
export type RejectedLine = Readonly<{ variantId: string; available?: number }>;

/**
 * What the adjustment attempt came to. `not_sent`, `rejected` and `refused` are definite answers (nothing was saved); `in_doubt` is a request that left
 * the phone and got no usable answer, so it may or may not have been saved and only a retry with the same id settles it.
 */
export type AdjustmentOutcome =
  | Readonly<{ status: "saved"; variants: number }>
  | Readonly<{ status: "already_saved" }>
  | Readonly<{ status: "rejected"; reason: AdjustmentRejection; lines: readonly RejectedLine[] }>
  | Readonly<{ status: "not_sent" }>
  /** Core refused it for who is asking: nothing was saved, and the access notice already says why. */
  | Readonly<{ status: "refused" }>
  | Readonly<{ status: "in_doubt" }>;

export type StockApi = Readonly<{
  listMovements: (query: MovementListQuery) => Promise<Result<StockMovementPage, StockLoadError>>;
  searchVariants: (search: string, signal?: AbortSignal, warehouseId?: string) => Promise<Result<readonly SearchedProduct[], StockLoadError>>;
  readProductStock: (productId: string) => Promise<Result<ProductWarehouseStock, StockLoadError>>;
  recordAdjustment: (request: StockAdjustmentRequest) => Promise<AdjustmentOutcome>;
}>;

export function createStockOperations(api: StockApi) {
  return {
    listStockMovements: (query: MovementListQuery) => api.listMovements(query),
    searchStockVariants: (search: string, signal?: AbortSignal, warehouseId?: string) => api.searchVariants(search.trim(), signal, warehouseId),
    readProductStock: (productId: string) => api.readProductStock(productId),
    recordStockAdjustment: (request: StockAdjustmentRequest) => api.recordAdjustment(request),
  };
}
export type StockOperations = ReturnType<typeof createStockOperations>;
