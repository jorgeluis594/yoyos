import express, { type Request, type Response } from "express";
import { z } from "zod";
import { createBranchRequestSchema, createWarehouseRequestSchema, placesResponseSchema, renameWarehouseRequestSchema,
  savedPlaceResponseSchema, updateBranchRequestSchema } from "@shared/contracts/branches";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { branches } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { requireApiFeature } from "@core/src/features/business-features/http-composition";
import { branchesFeature } from "@core/src/features/business-features/composition";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export const branchesRoutes = express.Router();
branchesRoutes.use(requireApiPermission("branches.manage"));
branchesRoutes.use(requireApiFeature(branchesFeature));

type Locals = Response<unknown, PrivateLocals>;

const accessOf = (response: Locals) => ({ companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId });
const placeId = z.uuid();

function refusal(response: Locals, code: string) {
  switch (code) {
    case "INVALID_INPUT": return apiError(response, 400, "INVALID_INPUT", "Invalid name or details");
    case "NAME_TAKEN": return apiError(response, 409, "NAME_TAKEN", "The name is already used");
    case "LIMIT_REACHED": return apiError(response, 409, "LIMIT_REACHED", "Limit reached");
    case "BRANCH_NOT_FOUND": return apiError(response, 404, "BRANCH_NOT_FOUND", "Branch not found");
    case "WAREHOUSE_NOT_FOUND": return apiError(response, 404, "WAREHOUSE_NOT_FOUND", "Warehouse not found");
    default: return apiError(response, 503, "SERVICE_UNAVAILABLE", "Branches unavailable");
  }
}

const invalid = (response: Locals) => apiError(response, 400, "INVALID_INPUT", "Invalid request");
type Saved = Readonly<{ success: true; data: Readonly<{ id: string }> }> | Readonly<{ success: false; error: Readonly<{ code: string }> }>;
const answerSaved = (response: Locals, result: Saved) =>
  result.success ? response.json(savedPlaceResponseSchema.parse({ id: result.data.id })) : refusal(response, result.error.code);

branchesRoutes.get("/", async (_request, response: Locals) => {
  const listed = await branches.listPlaces(accessOf(response).companyId);
  if (!listed.success) return refusal(response, listed.error.code);
  return response.json(placesResponseSchema.parse(listed.data));
});

branchesRoutes.post("/branches", async (request, response: Locals) => {
  const input = createBranchRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const { id, warehouseId, ...details } = input.data;
  return answerSaved(response, await branches.createBranch({ ...details, id: id as BranchId, warehouseId: warehouseId as WarehouseId }, accessOf(response)));
});

branchesRoutes.put("/branches/:id", async (request: Request<{ id: string }>, response: Locals) => {
  const id = placeId.safeParse(request.params.id);
  const input = updateBranchRequestSchema.safeParse(request.body);
  if (!id.success || !input.success) return invalid(response);
  const { warehouseId, ...details } = input.data;
  return answerSaved(response, await branches.updateBranch({ ...details, id: id.data as BranchId, warehouseId: warehouseId as WarehouseId | undefined }, accessOf(response)));
});

branchesRoutes.post("/warehouses", async (request, response: Locals) => {
  const input = createWarehouseRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  return answerSaved(response, await branches.createWarehouse({ id: input.data.id as WarehouseId, name: input.data.name }, accessOf(response)));
});

branchesRoutes.put("/warehouses/:id", async (request: Request<{ id: string }>, response: Locals) => {
  const id = placeId.safeParse(request.params.id);
  const input = renameWarehouseRequestSchema.safeParse(request.body);
  if (!id.success || !input.success) return invalid(response);
  return answerSaved(response, await branches.renameWarehouse({ id: id.data as WarehouseId, name: input.data.name }, accessOf(response)));
});
