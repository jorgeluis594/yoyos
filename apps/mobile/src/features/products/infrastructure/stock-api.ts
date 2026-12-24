import * as Network from "expo-network";
import { productStockByWarehouseResponseSchema } from "@shared/contracts/products";
import {
  stockAdjustmentRequestSchema, stockAdjustmentResponseSchema, stockApiErrorSchema, stockMovementListResponseSchema, stockVariantSearchResponseSchema,
} from "@shared/contracts/stock";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { accessRefusalCodes, type TransportError } from "@mobile/shared/application/transport-error";
import type { AdjustmentOutcome, StockAdjustmentRequest, AdjustmentRejection, MovementListQuery, StockApi, StockLoadError } from "../application/stock-operations";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const loadFailure = (message: string, code = "INVALID_RESPONSE"): Result<never, StockLoadError> => err({ code, message });
const readFailure = (error: Readonly<{ code: string; message: string }>): Result<never, StockLoadError> => err({ code: error.code, message: error.message });

/** The 422 codes core answers for a refused adjustment, and the rejection each one is. */
const rejections: Readonly<Record<string, AdjustmentRejection>> = {
  INSUFFICIENT_STOCK: "insufficient_stock", VARIANT_NOT_FOUND: "variant_not_found", INVALID_TOTAL_STOCK: "invalid_total", INVALID_INPUT: "invalid_input",
};
/** Failures raised on the phone before anything left it: no request was made, so nothing can have been saved. */
const neverLeftThePhone = new Set<string>(["UNAUTHENTICATED", "COMPANY_REQUIRED", "SECURE_STORAGE_ERROR", "OPERATION_CANCELLED", "INVALID_COMPANY"]);

/** The transport calls a code it does not know `API_ERROR`: a lost warehouse is read from the body. */
function warehouseRefusal(error: TransportError): Readonly<{ code: string; message: string }> {
  const body = stockApiErrorSchema.safeParse(error.http?.body);
  return body.success && body.data.code === "WAREHOUSE_NOT_ALLOWED" ? { code: body.data.code, message: error.message } : error;
}

async function offline(): Promise<boolean> {
  try { return (await Network.getNetworkStateAsync()).isConnected === false; }
  catch { return false; }
}

function adjustmentFailure(error: TransportError): AdjustmentOutcome {
  if (accessRefusalCodes.some((code) => code === error.code)) return { status: "refused" };
  const status = error.http?.status;
  if (status === undefined) return neverLeftThePhone.has(error.code) ? { status: "not_sent" } : { status: "in_doubt" };
  // The server answered that it did not process the request at all.
  if (status === 401 || status === 429) return { status: "not_sent" };
  const body = stockApiErrorSchema.safeParse(error.http?.body);
  if (!body.success) return { status: "in_doubt" };
  const { code } = body.data;
  // Refusals of the warehouse come before anything is written.
  if (code === "WAREHOUSE_NOT_ALLOWED" && status === 409) return { status: "rejected", reason: "warehouse_lost", lines: [] };
  if (code === "WAREHOUSE_REQUIRED" && status === 400) return { status: "rejected", reason: "warehouse_required", lines: [] };
  if (code === "ADJUSTMENT_ALREADY_RECORDED" && status === 409) return { status: "already_saved" };
  if (code === "SERVICE_UNAVAILABLE" && status === 503) return { status: "not_sent" };
  const rejection = rejections[code];
  if (rejection === undefined || (status !== 400 && status !== 422)) return { status: "in_doubt" };
  return { status: "rejected", reason: rejection, lines: (body.data.lines ?? []).map((line) => ({ variantId: line.variantId, ...(line.available === undefined ? {} : { available: line.available }) })) };
}

export function createStockApi(request: Request): StockApi {
  return {
    async listMovements(query: MovementListQuery) {
      const params = new URLSearchParams({ page: String(query.page) });
      if (query.variantId) params.set("variantId", query.variantId);
      if (query.kind) params.set("kind", query.kind);
      if (query.warehouseId) params.set("warehouseId", query.warehouseId);
      const result = await request(`/api/stock/movements?${params}`);
      if (!result.success) return readFailure(warehouseRefusal(result.error));
      const parsed = stockMovementListResponseSchema.safeParse(result.data);
      return parsed.success ? ok(parsed.data) : loadFailure("Server returned invalid stock movements");
    },
    async searchVariants(search: string, signal?: AbortSignal, warehouseId?: string) {
      const result = await request(`/api/stock/variants?${new URLSearchParams(warehouseId ? { search, warehouseId } : { search })}`, signal ? { signal } : undefined);
      if (!result.success) return readFailure(result.error);
      const parsed = stockVariantSearchResponseSchema.safeParse(result.data);
      return parsed.success ? ok(parsed.data.products) : loadFailure("Server returned invalid stock variants");
    },
    async readProductStock(productId: string) {
      const result = await request(`/api/products/${encodeURIComponent(productId)}/stock`);
      if (!result.success) return readFailure(result.error);
      const parsed = productStockByWarehouseResponseSchema.safeParse(result.data);
      return parsed.success ? ok(parsed.data) : loadFailure("Server returned invalid stock by warehouse");
    },
    async recordAdjustment(adjustment: StockAdjustmentRequest) {
      // A body core would refuse is a client bug: it never leaves the phone.
      if (!stockAdjustmentRequestSchema.safeParse(adjustment).success || await offline()) return { status: "not_sent" };
      // The same body and id on every retry of one form: core answers 409 when the first attempt had been saved.
      const result = await request("/api/stock/adjustments", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(adjustment) });
      if (!result.success) return adjustmentFailure(result.error);
      const parsed = stockAdjustmentResponseSchema.safeParse(result.data);
      return parsed.success ? { status: "saved", variants: parsed.data.movements.length } : { status: "in_doubt" };
    },
  };
}
