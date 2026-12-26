import express, { type Response } from "express";
import { workplacesResponseSchema, type WorkplacesResponse } from "@shared/contracts/branches";
import type { CompanyId, UserId } from "@shared/identity";
import { anyActivePerson, apiError, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { branches } from "@core/src/features/branches/composition";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";

export const workplacesRoutes = express.Router();
workplacesRoutes.use(anyActivePerson);

function toWorkplacesJson({ enabled, branches: visible, sellsIn, warehouses }: Workplaces): WorkplacesResponse {
  const sells = new Set(sellsIn.map((branch) => branch.id));
  return { enabled, warehouses: warehouses.map(({ id, name }) => ({ id, name })),
    branches: visible.map(({ id, name, isMain, warehouse }) => ({ id, name, isMain, sellsHere: sells.has(id), warehouse: { id: warehouse.id, name: warehouse.name } })) };
}

workplacesRoutes.get("/", async (_request, response: Response<unknown, PrivateLocals>) => {
  const { company, user, permissions, features } = response.locals.auth;
  const loaded = await branches.loadWorkplaces({ companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features });
  if (!loaded.success) return loaded.error.code === "PERSISTENCE_UNAVAILABLE"
    ? apiError(response, 503, "SERVICE_UNAVAILABLE", "Workplaces unavailable") : apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  return response.json(workplacesResponseSchema.parse(toWorkplacesJson(loaded.data)));
});
