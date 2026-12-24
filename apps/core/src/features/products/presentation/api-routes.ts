import express from "express";
import type { CompanyId, UserId } from "@shared/identity";
import type { Result } from "@shared/result";
import { catalogSearchReadinessResponseSchema } from "@shared/contracts/catalog-search-readiness";
import { createProductRequestSchema, productListQuerySchema, productStockByWarehouseResponseSchema, productWarehouseQuerySchema, saveProductRequestSchema } from "@shared/contracts/products";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";
import { productEditing } from "@core/src/features/products/product-editing";
import { createNeedsWarehouse, loadStockPlaces, refusedForStock, saveNeedsWarehouse, stockScopeOf, variantStockWhere, workplaceAccess, writtenWarehouse } from "@core/src/composition/stock-places";
import { resolveCatalogEmptied, type StorefrontReading } from "@core/src/features/products/presentation/catalog-emptied";
import { productCategories } from "@core/src/features/products/product-categories";
import { products } from "@core/src/features/products/composition";
import { handleUnexpected, productIdFrom, sendInvalid, sendOperationError, zodIssues } from "@core/src/features/products/presentation/api-errors";
import { sendPlaceRefusal } from "@core/src/features/products/presentation/api-places";
import { toCreateInput, toSaveInput } from "@core/src/features/products/presentation/request-input";
import { toProductDetailResponse, toProductCategoryListResponse, toProductIdResponse, toProductListResponse, toSaveProductResponse } from "@core/src/features/products/presentation/product-presenter";

/** `describeStorefront` is injected by the application so products never imports catalog. */
export type ProductRouteDependencies = Readonly<{
  describeStorefront: (companyId: CompanyId) => Promise<Result<StorefrontReading, Readonly<{ code: string; message: string }>>>;
}>;

const auth = (response: express.Response) => response.locals.auth as PrivateLocals["auth"];
const canSeeCost = (response: express.Response) => auth(response).permissions.includes("products.view_cost");
const placesOf = (response: express.Response) => loadStockPlaces(workplaceAccess(auth(response)));
const clientOf = (request: express.Request) => readsBranches(request) ? "current" as const : "installed" as const;

export function createProductRoutes({ describeStorefront }: ProductRouteDependencies) {
  const productRoutes = express.Router();

  productRoutes.get("/", requireApiPermission("products.view"), async (request, response) => {
    const searchParams = new URL(request.originalUrl, "http://localhost").searchParams;
    const values: Record<string, string> = {};
    for (const key of searchParams.keys()) {
      const all = searchParams.getAll(key);
      if (all.length !== 1) return sendInvalid(response, key, "DUPLICATE_FIELD");
      values[key] = all[0];
    }
    const parsed = productListQuerySchema.safeParse(values);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid query", zodIssues(parsed.error));
    try {
      const places = await placesOf(response);
      if (!places.success) return sendOperationError(response, places.error);
      const scope = stockScopeOf(null, places.data, clientOf(request));
      if (!scope.success) return sendPlaceRefusal(response, "list_products", scope.error, readsBranches(request));
      const result = await productEditing.list(parsed.data, scope.data, { includeImages: true });
      if (!result.success) return sendOperationError(response, result.error);
      return response.json(toProductListResponse(result.data));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.get("/search-readiness", requireApiPermission("products.view"), async (_request, response) => {
    try {
      const readiness = await products.catalogSearchReadiness();
      if (!readiness.success) return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
      return response.json(catalogSearchReadinessResponseSchema.parse({ version: 1, state: readiness.data }));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.get("/categories", requireApiPermission("products.view"), async (_request, response) => {
    try {
      const result = await productCategories.list();
      if (!result.success) return sendOperationError(response, result.error);
      return response.json(toProductCategoryListResponse(result.data));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.get("/:productId", requireApiPermission("products.view"), async (request, response) => {
    const id = productIdFrom(request, response);
    if (!id) return;
    const query = productWarehouseQuerySchema.safeParse(request.query);
    if (!query.success) return apiError(response, 400, "INVALID_INPUT", "Invalid query", zodIssues(query.error));
    try {
      const places = await placesOf(response);
      if (!places.success) return sendOperationError(response, places.error);
      const scope = stockScopeOf(query.data.warehouseId, places.data, clientOf(request));
      if (!scope.success) return sendPlaceRefusal(response, "read_product", scope.error, readsBranches(request));
      const result = await productEditing.get(id, scope.data);
      if (!result.success) {
        if (result.error.code === "IMAGE_NOT_FOUND") {
          return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
        }
        return sendOperationError(response, result.error);
      }
      if (!result.data) return apiError(response, 404, "PRODUCT_NOT_FOUND", "Product not found");
      return response.json(toProductDetailResponse(result.data, canSeeCost(response)));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.get("/:productId/stock", requireApiPermission("products.view"), async (request, response) => {
    const id = productIdFrom(request, response);
    if (!id) return;
    const query = productWarehouseQuerySchema.safeParse(request.query);
    if (!query.success) return apiError(response, 400, "INVALID_INPUT", "Invalid query", zodIssues(query.error));
    try {
      const places = await placesOf(response);
      if (!places.success) return sendOperationError(response, places.error);
      const scope = stockScopeOf(query.data.warehouseId, places.data, clientOf(request));
      if (!scope.success) return sendPlaceRefusal(response, "read_stock", scope.error, readsBranches(request));
      // A person with no warehouse reads nothing.
      if (scope.data.length === 0) return response.json(productStockByWarehouseResponseSchema.parse({ warehouses: [], variants: [] }));
      const result = await products.readStockByWarehouse(id, scope.data);
      if (!result.success) return sendOperationError(response, result.error);
      // Every product has a variant: none read means it does not exist.
      if (result.data.length === 0) return apiError(response, 404, "PRODUCT_NOT_FOUND", "Product not found");
      const inScope = new Set<string>(scope.data);
      return response.json(productStockByWarehouseResponseSchema.parse({
        warehouses: places.data.warehouses.filter((warehouse) => inScope.has(warehouse.id)).map(({ id: warehouseId, name }) => ({ id: warehouseId, name })),
        variants: result.data,
      }));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.post("/", requireApiPermission("products.manage"), async (request, response) => {
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
    const parsed = createProductRequestSchema.safeParse(request.body);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid product input", zodIssues(parsed.error));
    try {
      const userId = response.locals.auth.user.id as UserId;
      const places = await placesOf(response);
      if (!places.success) return sendOperationError(response, places.error);
      const warehouse = writtenWarehouse(parsed.data.warehouseId, createNeedsWarehouse(parsed.data), places.data);
      if (!warehouse.success) return sendPlaceRefusal(response, "create_product", warehouse.error, readsBranches(request));
      const result = await productEditing.create({ ...toCreateInput(parsed.data), warehouseId: warehouse.data }, userId);
      if (!result.success) return sendOperationError(response, result.error);
      return response.status(201).json(toProductIdResponse(result.data));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  productRoutes.put("/:productId", requireApiPermission("products.manage"), async (request, response) => {
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
    const id = productIdFrom(request, response);
    if (!id) return;
    const parsed = saveProductRequestSchema.safeParse(request.body);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid product input", zodIssues(parsed.error));
    try {
      const userId = response.locals.auth.user.id as UserId;
      const places = await placesOf(response);
      if (!places.success) return sendOperationError(response, places.error);
      const named = parsed.data.warehouseId;
      const scope = stockScopeOf(named, places.data, clientOf(request));
      if (!scope.success) return sendPlaceRefusal(response, "save_product", scope.error, readsBranches(request));
      const warehouse = writtenWarehouse(named, saveNeedsWarehouse(parsed.data), places.data);
      if (!warehouse.success) return sendPlaceRefusal(response, "save_product", warehouse.error, readsBranches(request));
      const result = await productEditing.save({ ...toSaveInput(id, parsed.data), warehouseId: warehouse.data }, userId, scope.data);
      if (!result.success) {
        const where = readsBranches(request) && refusedForStock(result.error) ? await variantStockWhere(parsed.data.deletedVariantIds, places.data) : undefined;
        return sendOperationError(response, result.error, where);
      }
      const catalogEmptied = await resolveCatalogEmptied(result.data, { companyId: getCompanyId() as CompanyId }, describeStorefront);
      return response.json(toSaveProductResponse(result.data.detail, catalogEmptied, canSeeCost(response)));
    } catch (error) {
      return handleUnexpected(response, error);
    }
  });

  return productRoutes;
}
