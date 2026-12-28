import express, { type Response } from "express";
import { z } from "zod";
import {
  createPaymentMethodSchema, paymentMethodsResponseSchema, paymentQrCheckResponseSchema, paymentQrCheckSchema, reorderPaymentMethodsSchema,
  setPaymentMethodVisibilitySchema, updatePaymentMethodSchema, webPaymentMethodApiErrorSchema, webPaymentMethodResponseSchema, webPaymentMethodsResponseSchema,
} from "@shared/contracts/payment-methods";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { companyPaymentMethods, type PaymentMethodWithImages } from "@core/src/features/companies/composition";
import { inStoreSalesFeature } from "@core/src/features/business-features/composition";
import type { ImageId, PaymentMethod } from "@core/src/features/companies/domain/payment-method";

export const paymentMethodRoutes = express.Router();

type Locals = Response<unknown, PrivateLocals>;
const idParam = z.uuid();

/** The contract shape of a method; a wallet whose image URL is unknown cannot be shown and fails the output check. `withPhone` is off for a client that does not know the wallet number and would refuse it. */
function toResponse(method: PaymentMethod, urls: ReadonlyMap<ImageId, string>, withPhone = true): unknown {
  const image = (id: ImageId | null) => id === null ? null : { id, url: urls.get(id) };
  switch (method.kind) {
    case "digital_wallet":
      return { id: method.id, version: method.version, kind: method.kind, name: method.name, visibleToBuyers: method.visibleToBuyers, provider: method.provider,
        walletProvider: method.walletProvider, holder: method.holder, ...(withPhone && method.phone ? { phone: method.phone } : {}), image: image(method.qrImageId) };
    case "bank_transfer":
      return { id: method.id, version: method.version, kind: method.kind, name: method.name, visibleToBuyers: method.visibleToBuyers, bank: method.bank, holder: method.holder,
        accountNumber: method.accountNumber, cci: method.cci, image: image(method.imageId) };
    case "cash":
    case "card": return { id: method.id, version: method.version, kind: method.kind, name: method.name };
  }
}

function sendMethod(response: Locals, status: number, shown: PaymentMethodWithImages, withPhone = true) {
  const output = webPaymentMethodResponseSchema.safeParse({ method: toResponse(shown.method, shown.imageUrls, withPhone) });
  return output.success ? response.status(status).json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid payment method");
}

/** `schema` is the web one, with cards and wallet numbers, except for the list that installed apps also read. */
function sendList(response: Locals, listed: Readonly<{ methods: readonly PaymentMethod[]; imageUrls: ReadonlyMap<ImageId, string>; limit: number }>,
  schema: typeof paymentMethodsResponseSchema | typeof webPaymentMethodsResponseSchema = webPaymentMethodsResponseSchema) {
  const output = schema.safeParse({ methods: listed.methods.map((method) => toResponse(method, listed.imageUrls, schema === webPaymentMethodsResponseSchema)), limit: listed.limit });
  return output.success ? response.json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid payment methods");
}

const unavailable = (response: Locals) => apiError(response, 503, "SERVICE_UNAVAILABLE", "Payment methods unavailable");

/** The codes that mean the same on every route; undefined for the ones a route answers itself. */
function commonError(response: Locals, code: string) {
  switch (code) {
    case "INVALID_PAYMENT_METHOD":
    case "INVALID_IMAGE":
    case "PAYMENT_METHOD_KIND_CHANGED": return apiError(response, 400, "INVALID_INPUT", "Invalid payment method");
    case "INVALID_PAYMENT_QR": return apiError(response, 400, "INVALID_PAYMENT_QR", "The wallet image does not hold a readable QR code");
    case "QR_CHECK_UNAVAILABLE": return apiError(response, 503, "QR_CHECK_UNAVAILABLE", "The QR code could not be checked");
    case "PAYMENT_METHOD_NAME_TAKEN": return apiError(response, 422, "PAYMENT_METHOD_NAME_TAKEN", "Another payment method already has this name");
    case "PAYMENT_METHODS_LIMIT_REACHED": return apiError(response, 422, "PAYMENT_METHODS_LIMIT_REACHED", "The payment methods limit was reached");
    case "PAYMENT_METHOD_NOT_FOUND": return apiError(response, 404, "PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
    case "PAYMENT_METHOD_CHANGED": return apiError(response, 409, "PAYMENT_METHOD_CHANGED", "The payment method changed");
    case "PAYMENT_METHODS_CHANGED": return apiError(response, 409, "PAYMENT_METHODS_CHANGED", "The payment methods changed");
    default: return unavailable(response);
  }
}

paymentMethodRoutes.get("/", requireApiPermission("orders.view"), async (request, response: Locals) => {
  const { company, user } = response.locals.auth;
  const listed = await companyPaymentMethods.list(company.id, user.id);
  if (!listed.success) return unavailable(response);
  // Cards and wallet numbers only on request (the web): an installed app rejects the whole list if it holds a kind or a field it does not know.
  if (request.query.include === "card") return sendList(response, listed.data);
  return sendList(response, { ...listed.data, methods: listed.data.methods.filter((method) => method.kind !== "card") }, paymentMethodsResponseSchema);
});

paymentMethodRoutes.post("/", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = createPaymentMethodSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method");
  const { company, user, features } = response.locals.auth;
  // A new card is offered only to a business that sells in store; the ones it has stay usable and editable.
  if (input.data.kind === "card" && !features.includes(inStoreSalesFeature)) return apiError(response, 403, "FEATURE_OFF", "Feature is off");
  const created = await companyPaymentMethods.create(company.id, user.id, input.data);
  if (created.success) return sendMethod(response, 201, created.data);
  if (created.error.code !== "PAYMENT_METHOD_ALREADY_EXISTS") return commonError(response, created.error.code);
  const stored = created.error.method;
  const body = webPaymentMethodApiErrorSchema.safeParse({ code: "PAYMENT_METHOD_ALREADY_EXISTS", error: "The payment method was already saved",
    ...(stored ? { method: toResponse(stored.method, stored.imageUrls) } : {}) });
  return body.success ? response.status(409).json(body.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid payment method");
});

// Registered before `/:id`, so «order» is never read as an id.
paymentMethodRoutes.put("/order", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = reorderPaymentMethodsSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment methods order");
  const { company, user } = response.locals.auth;
  const reordered = await companyPaymentMethods.reorder(company.id, user.id, input.data.ids);
  return reordered.success ? sendList(response, reordered.data) : commonError(response, reordered.error.code);
});

paymentMethodRoutes.post("/qr-checks", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = paymentQrCheckSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid QR check");
  const result = await companyPaymentMethods.checkQr(response.locals.auth.company.id, input.data.imageId);
  if (!result.success) return commonError(response, result.error.code);
  return response.json(paymentQrCheckResponseSchema.parse({ status: result.data }));
});

paymentMethodRoutes.put("/:id/visibility", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  const id = idParam.safeParse(request.params.id);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method id");
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = setPaymentMethodVisibilitySchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method visibility");
  const { company, user } = response.locals.auth;
  const updated = await companyPaymentMethods.setVisibility(company.id, user.id, id.data, input.data.visibleToBuyers);
  return updated.success ? sendMethod(response, 200, updated.data) : commonError(response, updated.error.code);
});

paymentMethodRoutes.put("/:id", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  const id = idParam.safeParse(request.params.id);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method id");
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = updatePaymentMethodSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method");
  const { company, user } = response.locals.auth;
  const updated = await companyPaymentMethods.update(company.id, user.id, id.data, input.data);
  const knowsPhone = input.data.kind !== "digital_wallet" || input.data.phone !== undefined;
  return updated.success ? sendMethod(response, 200, updated.data, knowsPhone) : commonError(response, updated.error.code);
});

paymentMethodRoutes.delete("/:id", requireApiPermission("settings.manage"), async (request, response: Locals) => {
  const id = idParam.safeParse(request.params.id);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid payment method id");
  const { company, user } = response.locals.auth;
  const deleted = await companyPaymentMethods.delete(company.id, user.id, id.data);
  return deleted.success ? response.status(204).end() : commonError(response, deleted.error.code);
});
