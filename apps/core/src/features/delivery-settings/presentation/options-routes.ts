/** Configuración → Entregas for current clients: one read, and a save of one zone or one option that answers the whole new state. */
import express, { type Request, type Response } from "express";
import type { z } from "zod";
import { createDeliveryOptionSchema, deliveryOptionsApiErrorSchema, deliveryOptionsSchema, saveDeliveryOptionSchema, saveDeliveryZoneSchema,
  type DeliveryOptionsApiError, type DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { deliveryOptions } from "@core/src/features/delivery-settings/delivery-options-composition";
import type { DeliverySettingsAccess } from "@core/src/features/delivery-settings/application/delivery-settings";
import type { DeliveryOptionsError, DeliveryOptionsState } from "@core/src/features/delivery-settings/application/delivery-options";

type Reply = Response<unknown, PrivateLocals>;

function refuse(response: Reply, status: number, body: DeliveryOptionsApiError) {
  return response.status(status).json(deliveryOptionsApiErrorSchema.parse(body));
}

function httpError(response: Reply, error: DeliveryOptionsError) {
  switch (error.code) {
    case "ZONE_NOT_FOUND": return refuse(response, 404, { code: error.code, error: "Delivery zone not found" });
    case "OPTION_NOT_FOUND": return refuse(response, 404, { code: error.code, error: "Delivery option not found" });
    case "INVALID_DELIVERY_ZONE": return refuse(response, 422, { code: error.code, error: "Invalid delivery zone", field: error.field, reason: error.reason });
    case "INVALID_DELIVERY_OPTION": return refuse(response, 422, { code: error.code, error: "Invalid delivery option", field: error.field, reason: error.reason });
    case "DELIVERY_SETTINGS_CONFLICT": return refuse(response, 409, { code: error.code, error: "Delivery settings changed; reload before saving again",
      currentVersion: error.currentVersion, reason: error.reason });
    case "UNSUPPORTED_COUNTRY": return apiError(response, 422, error.code, "Delivery zones are available only in Peru");
    case "INVALID_DELIVERY_SETTINGS": return apiError(response, 422, error.code, "Invalid delivery settings");
    case "PERSISTENCE_UNAVAILABLE":
    case "SERVICE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    case "INVALID_STORED_DATA":
    case "INTERNAL_ERROR": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

/** Keeps only the fields of the contract: the stored option also carries what installed apps and the engine need. */
function toResponse(state: DeliveryOptionsState): DeliveryOptionsResponse {
  return deliveryOptionsSchema.parse({ ...state, zones: state.zones.map(zone => ({ id: zone.id, name: zone.name, enabled: zone.enabled,
    departmentCodes: zone.departmentCodes, provinceCodes: zone.provinceCodes, districtCodes: zone.districtCodes,
    options: zone.options.map(option => ({ id: option.id, method: option.method, name: option.name, enabled: option.enabled, price: option.price,
      deliveryPayment: option.deliveryPayment, extraFee: option.extraFee, dispatch: option.dispatch,
      ...(option.method === "agency" ? { courierId: option.courierId } : {}) })) })) });
}

/** Runs a use case for the signed-in company and answers its state. */
async function reply(response: Reply, operation: string, status: number,
  run: (context: DeliverySettingsAccess) => Promise<{ success: true; data: DeliveryOptionsState } | { success: false; error: DeliveryOptionsError }>) {
  const context = { companyId: response.locals.auth.company.id, userId: response.locals.auth.user.id };
  try {
    const result = await run(context);
    return result.success ? response.status(status).json(toResponse(result.data)) : httpError(response, result.error);
  } catch (cause) {
    log.error({ event: "delivery_settings_request_failed", operation, entryPoint: "api", userId: context.userId, errorCode: "INTERNAL_ERROR", err: cause },
      "Unable to handle delivery options request");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

function save<Input>(operation: string, status: number, schema: z.ZodType<Input>,
  run: (input: Input, params: Request["params"], context: DeliverySettingsAccess) => ReturnType<typeof deliveryOptions.saveZone>) {
  return async (request: Request, response: Reply) => {
    if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid delivery settings input");
    return reply(response, operation, status, context => run(parsed.data, request.params, context));
  };
}

const param = (params: Request["params"], name: string) => String(params[name]);

export const deliveryOptionsRoutes = express.Router();
deliveryOptionsRoutes.get("/options", requireApiPermission("orders.view"), (_request, response: Reply) =>
  reply(response, "get_delivery_options", 200, context => deliveryOptions.read(context)));
deliveryOptionsRoutes.post("/zones", requireApiPermission("settings.manage"), save("save_delivery_zone", 201, saveDeliveryZoneSchema,
  (input, _params, context) => deliveryOptions.saveZone({ ...input, zone: { kind: "new" } }, context)));
deliveryOptionsRoutes.put("/zones/:zoneId", requireApiPermission("settings.manage"), save("save_delivery_zone", 200, saveDeliveryZoneSchema,
  (input, params, context) => deliveryOptions.saveZone({ ...input, zone: { kind: "existing", id: param(params, "zoneId") } }, context)));
deliveryOptionsRoutes.post("/zones/:zoneId/options", requireApiPermission("settings.manage"), save("save_delivery_option", 201, createDeliveryOptionSchema,
  ({ method, ...input }, params, context) => deliveryOptions.saveOption({ ...input, option: { kind: "new", zoneId: param(params, "zoneId"), method } }, context)));
deliveryOptionsRoutes.put("/options/:optionId", requireApiPermission("settings.manage"), save("save_delivery_option", 200, saveDeliveryOptionSchema,
  (input, params, context) => deliveryOptions.saveOption({ ...input, option: { kind: "existing", id: param(params, "optionId") } }, context)));
