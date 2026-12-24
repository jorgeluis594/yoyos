import express from "express";
import type { Request, Response } from "express";
import type { CompanyId, UserId } from "@shared/identity";
import { stockAdjustmentRequestSchema, stockAdjustmentResponseSchema, stockApiErrorSchema, stockMovementListQuerySchema, stockMovementListResponseSchema,
  stockVariantSearchQuerySchema, stockVariantSearchResponseSchema, type StockApiError } from "@shared/contracts/stock";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { recordConfiguredStockAdjustment, listConfiguredStockMovements, searchConfiguredStockVariants } from "@core/src/composition/stock-movements";
import { withMainStock } from "@core/src/features/branches/composition";
import { zodIssues } from "@core/src/features/products/presentation/api-errors";
import { parseAdjustmentNote, parseStockAdjustmentId, type AdjustmentLine } from "@core/src/features/products/domain/stock-adjustment";
import type { NonZeroInteger } from "@core/src/features/products/domain/stock-movement";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { OrderId } from "@core/src/features/orders";
import type { RecordStockAdjustmentInput } from "@core/src/features/products/application/record-stock-adjustment";
import type { StockMovementKind } from "@core/src/features/products/domain/stock-movement";
import type { PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";

/** Mounted at `/api/stock`. */
export const stockRoutes = express.Router();

type Lines = StockApiError["lines"];
function send(response: Response, status: number, code: string, error: string, extra: { lines?: Lines; issues?: readonly { field: string; reason: string }[] } = {}) {
  return response.status(status).json(stockApiErrorSchema.parse({ code, error, ...extra }));
}
const unavailable = (response: Response) => send(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
const internal = (response: Response, error: unknown, event: string) => {
  log.error({ event, err: error }, event);
  return send(response, 500, "INTERNAL_ERROR", "Internal error");
};

function access(response: Response<unknown, PrivateLocals>) {
  return { companyId: getCompanyId() as CompanyId, userId: response.locals.auth.user.id as UserId };
}

/** The query as one value per key; a repeated key is a client bug. */
function singleValues(request: Request): Record<string, string> | null {
  const values: Record<string, string> = {};
  const params = new URL(request.originalUrl, "http://localhost").searchParams;
  for (const key of params.keys()) {
    const all = params.getAll(key);
    if (all.length !== 1) return null;
    values[key] = all[0]!;
  }
  return values;
}

stockRoutes.post("/adjustments", requireApiPermission("stock.adjust"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return send(response, 415, "INVALID_INPUT", "JSON body required");
  const parsed = stockAdjustmentRequestSchema.safeParse(request.body);
  if (!parsed.success) return send(response, 400, "INVALID_INPUT", "Invalid adjustment", { issues: zodIssues(parsed.error) });
  const id = parseStockAdjustmentId(parsed.data.id);
  const note = parseAdjustmentNote(parsed.data.note);
  if (!id.success || !note.success) return send(response, 400, "INVALID_INPUT", "Invalid adjustment", { issues: [{ field: id.success ? "note" : "id", reason: "INVALID_FORMAT" }] });
  const lines = parsed.data.lines.map((line): AdjustmentLine => ({ variantId: line.variantId as VariantId, quantity: line.quantity as NonZeroInteger }));
  const adjustment: Omit<RecordStockAdjustmentInput, "warehouseId"> = { id: id.data, lines: lines as unknown as RecordStockAdjustmentInput["lines"], note: note.data };
  const who = access(response);
  try {
    const result = await withMainStock((stock) => recordConfiguredStockAdjustment({ ...adjustment, warehouseId: stock.warehouseId }, who));
    if (result.success) {
      return response.status(201).json(stockAdjustmentResponseSchema.parse({ id: result.data.adjustment.id,
        movements: result.data.movements.map((move) => ({ variantId: move.variantId, quantity: move.quantity, resultingStock: move.resultingStock })) }));
    }
    const error = result.error;
    switch (error.code) {
      case "PERSISTENCE_UNAVAILABLE": return unavailable(response);
      case "INVALID_STORED_DATA": return internal(response, error, "stock_adjustment_invalid_stored_data");
      default: {
        const rejected = error.code === "ADJUSTMENT_ALREADY_RECORDED" ? [] : error.code === "INSUFFICIENT_STOCK"
          ? error.shortLines.map((line) => ({ variantId: line.variantId, reason: "INSUFFICIENT_STOCK", available: line.available }))
          : error.variantIds.map((variantId) => ({ variantId, reason: error.code }));
        log.info({ event: "stock_adjustment_rejected", ...who, adjustmentId: adjustment.id, errorCode: error.code, lineCount: lines.length, rejectedLineCount: rejected.length }, "stock_adjustment_rejected");
        if (error.code === "ADJUSTMENT_ALREADY_RECORDED") return send(response, 409, error.code, "This adjustment was already recorded");
        return send(response, 422, error.code, error.message, { lines: rejected });
      }
    }
  } catch (error) { return internal(response, error, "stock_adjustment_unexpected_failure"); }
});

stockRoutes.get("/movements", requireApiPermission("products.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const values = singleValues(request);
  if (!values) return send(response, 400, "INVALID_INPUT", "Invalid query", { issues: [{ field: "query", reason: "DUPLICATE_FIELD" }] });
  const parsed = stockMovementListQuerySchema.safeParse(values);
  if (!parsed.success || (parsed.data.page !== undefined && parsed.data.page < 1))
    return send(response, 400, "INVALID_INPUT", "Invalid query", { issues: parsed.success ? [{ field: "page", reason: "INVALID_TYPE" }] : zodIssues(parsed.error) });
  try {
    const who = access(response);
    const result = await withMainStock((stock) => listConfiguredStockMovements({ variantId: (parsed.data.variantId ?? null) as VariantId | null,
      kind: (parsed.data.kind ?? null) as StockMovementKind | null, page: parsed.data.page ?? 1 }, who, stock.scope));
    if (!result.success) return result.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable(response) : internal(response, result.error, "stock_movements_invalid_stored_data");
    const { items, page, pageSize, total, variant } = result.data;
    return response.json(stockMovementListResponseSchema.parse({ page, pageSize, total, variant,
      items: items.map((item) => ({ id: item.id, createdAt: item.createdAt.toISOString(), kind: item.kind, saleOrigin: item.saleOrigin, variant: item.variant,
        quantity: item.quantity, resultingStock: item.resultingStock, note: item.note,
        actor: item.actor.kind === "user" ? { kind: "user", name: item.actor.name } : { kind: item.actor.kind },
        order: item.order ? { id: item.order.id as OrderId, number: item.order.number } : null })) }));
  } catch (error) { return internal(response, error, "stock_movements_unexpected_failure"); }
});

stockRoutes.get("/variants", requireApiPermission("products.view"), async (request, response: Response<unknown, PrivateLocals>) => {
  const values = singleValues(request);
  if (!values) return send(response, 400, "INVALID_INPUT", "Invalid query", { issues: [{ field: "query", reason: "DUPLICATE_FIELD" }] });
  const parsed = stockVariantSearchQuerySchema.safeParse(values);
  if (!parsed.success) return send(response, 400, "INVALID_INPUT", "Invalid query", { issues: zodIssues(parsed.error) });
  try {
    const who = access(response);
    const result = await withMainStock((stock) => searchConfiguredStockVariants(parsed.data, who, stock.scope));
    if (!result.success) return result.error.code === "PERSISTENCE_UNAVAILABLE" ? unavailable(response) : internal(response, result.error, "stock_variant_search_invalid_stored_data");
    return response.json(stockVariantSearchResponseSchema.parse({ products: result.data }));
  } catch (error) { return internal(response, error, "stock_variant_search_unexpected_failure"); }
});
