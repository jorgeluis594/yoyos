import express, { type Response } from "express";
import { orderClosingSettingsSchema } from "@shared/contracts/order-closing";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { orders } from "@core/src/features/orders/composition";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";

const accessOf = (response: Response<unknown, PrivateLocals>) =>
  ({ companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId });

const send = (response: Response, closing: OrderClosing) => response.json(orderClosingSettingsSchema.parse({ version: 1, closing }));

const refuse = (response: Response, code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA") => code === "PERSISTENCE_UNAVAILABLE"
  ? apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable") : apiError(response, 500, "INTERNAL_ERROR", "Internal error");

export function createOrderClosingRoutes(settings: Pick<typeof orders, "getClosing" | "changeClosing">) {
  const routes = express.Router();
  routes.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });

  routes.get("/", requireApiPermission("settings.manage"), async (_request, response: Response<unknown, PrivateLocals>) => {
    const result = await settings.getClosing(accessOf(response));
    return result.success ? send(response, result.data) : refuse(response, result.error.code);
  });

  routes.put("/", requireApiPermission("settings.manage"), async (request, response: Response<unknown, PrivateLocals>) => {
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
    const input = orderClosingSettingsSchema.safeParse(request.body);
    if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order closing settings");
    const result = await settings.changeClosing({ closing: input.data.closing }, accessOf(response));
    return result.success ? send(response, result.data.closing) : refuse(response, result.error.code);
  });

  return routes;
}

export const orderClosingRoutes = createOrderClosingRoutes(orders);
