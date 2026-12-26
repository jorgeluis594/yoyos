import type { UserId } from "@shared/identity";
import express from "express";
import type { Request, Response } from "express";
import { changeVariantStatusRequestSchema, updateVariantRequestSchema } from "@shared/contracts/products";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";
import { loadStockPlaces, stockScopeOf, variantStockWhere, workplaceAccess, writtenWarehouse } from "@core/src/composition/stock-places";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";
import { sendPlaceRefusal } from "@core/src/features/products/presentation/api-places";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { handleUnexpected, productIdFrom, sendInvalid, sendOperationError, zodIssues } from "@core/src/features/products/presentation/api-errors";
import { toProductDetailResponse } from "@core/src/features/products/presentation/product-presenter";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** Mounted at `/api/products/:productId/variants`. */
export const variantRoutes = express.Router({ mergeParams: true });

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ids(request: Request, response: Response): { productId: ProductId; variantId: VariantId } | null {
  const productId = productIdFrom(request, response);
  if (!productId) return null;
  const variantId = request.params.variantId;
  if (typeof variantId !== "string" || !uuid.test(variantId)) {
    sendInvalid(response, "variantId", "INVALID_FORMAT");
    return null;
  }
  return { productId, variantId: variantId as VariantId };
}

type Outcome = Awaited<ReturnType<typeof productVariantActions.delete>>;
type Target = Readonly<{ productId: ProductId; variantId: VariantId }>;
type Places = Readonly<{ userId: UserId; scope: StockScope; warehouseId: WarehouseId | null; workplaces: Workplaces }>;
/** `named`: the request's warehouse; `writes`: it holds a count, so the warehouse is resolved. */
type Stock = Readonly<{ named?: string; writes?: boolean }>;

async function answer(request: Request, response: Response, result: Outcome, target: Target, workplaces: Workplaces) {
  const { permissions } = response.locals.auth as PrivateLocals["auth"];
  if (result.success) return response.json(toProductDetailResponse(result.data, permissions.includes("products.view_cost")));
  if (result.error.code === "IMAGE_NOT_FOUND") return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
  const where = readsBranches(request) && result.error.code === "VARIANT_HAS_STOCK" ? await variantStockWhere([target.variantId], workplaces) : undefined;
  return sendOperationError(response, result.error, where);
}

async function run(request: Request, response: Response, stock: Stock, action: (target: Target, places: Places) => Promise<Outcome>) {
  const target = ids(request, response);
  if (!target) return;
  try {
    const auth = response.locals.auth as PrivateLocals["auth"];
    const workplaces = await loadStockPlaces(workplaceAccess(auth));
    if (!workplaces.success) return sendOperationError(response, workplaces.error);
    const client = readsBranches(request) ? "current" : "installed";
    const scope = stockScopeOf(stock.named, workplaces.data, client);
    if (!scope.success) return sendPlaceRefusal(response, "update_variant", scope.error, readsBranches(request));
    const warehouse = writtenWarehouse(stock.named, stock.writes ?? false, workplaces.data);
    if (!warehouse.success) return sendPlaceRefusal(response, "update_variant", warehouse.error, readsBranches(request));
    const result = await action(target, { userId: auth.user.id as UserId, scope: scope.data, warehouseId: warehouse.data, workplaces: workplaces.data });
    return await answer(request, response, result, target, workplaces.data);
  } catch (error) {
    return handleUnexpected(response, error);
  }
}

variantRoutes.patch("/:variantId", requireApiPermission("products.manage"), async (request, response) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = updateVariantRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid variant input", zodIssues(parsed.error));
  const { warehouseId: named, ...changes } = parsed.data;
  return run(request, response, { named, writes: changes.stock !== undefined },
    (target, { userId, scope, warehouseId }) => productVariantActions.update({ ...target, ...changes, warehouseId }, userId, scope));
});

variantRoutes.put("/:variantId/status", requireApiPermission("products.manage"), async (request, response) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = changeVariantStatusRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid status input", zodIssues(parsed.error));
  return run(request, response, {}, (target, { userId, scope }) => productVariantActions.changeStatus({ ...target, status: parsed.data.status }, userId, scope));
});

variantRoutes.delete("/:variantId", requireApiPermission("products.manage"),
  (request, response) => run(request, response, {}, (target, { userId, scope }) => productVariantActions.delete(target, userId, scope)));
