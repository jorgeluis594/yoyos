import type { UserId } from "@shared/identity";
import express from "express";
import type { Request, Response } from "express";
import { changeVariantStatusRequestSchema, updateVariantRequestSchema } from "@shared/contracts/products";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import { withMainStock, type MainStock } from "@core/src/features/branches/composition";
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

function answer(response: Response, result: Outcome | Awaited<ReturnType<typeof withMainStock<never>>>) {
  const { permissions } = response.locals.auth as PrivateLocals["auth"];
  if (result.success) return response.json(toProductDetailResponse(result.data, permissions.includes("products.view_cost")));
  if (result.error.code === "IMAGE_NOT_FOUND") return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
  return sendOperationError(response, result.error);
}

async function run(request: Request, response: Response, action: (target: { productId: ProductId; variantId: VariantId }, userId: UserId, stock: MainStock) => Promise<Outcome>) {
  const target = ids(request, response);
  if (!target) return;
  try {
    const userId = response.locals.auth.user.id as UserId;
    const result = await withMainStock((stock) => action(target, userId, stock));
    return answer(response, result);
  } catch (error) {
    return handleUnexpected(response, error);
  }
}

variantRoutes.patch("/:variantId", requireApiPermission("products.manage"), async (request, response) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = updateVariantRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid variant input", zodIssues(parsed.error));
  return run(request, response, (target, userId, stock) => productVariantActions.update({ ...target, ...parsed.data, warehouseId: stock.warehouseId }, userId, stock.scope));
});

variantRoutes.put("/:variantId/status", requireApiPermission("products.manage"), async (request, response) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = changeVariantStatusRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid status input", zodIssues(parsed.error));
  return run(request, response, (target, userId, stock) => productVariantActions.changeStatus({ ...target, status: parsed.data.status }, userId, stock.scope));
});

variantRoutes.delete("/:variantId", requireApiPermission("products.manage"), (request, response) => run(request, response, (target, userId, stock) => productVariantActions.delete(target, userId, stock.scope)));
