import express from "express";
import { toNodeHandler } from "better-auth/node";
import { createCompanyRequestSchema, createCompanyResponseSchema, currentAccessDtoSchema } from "@shared/contracts/registration";
import { messageCountRoutes, replySettingsRoutes } from "@core/src/features/automatic-replies/presentation/settings-routes";
import { orderClosingRoutes } from "@core/src/features/orders/presentation/order-closing-routes";
import { registerCompany } from "@core/src/features/companies/registration-composition";
import { dispatchSenderRoutes } from "@core/src/features/dispatch-sender/presentation/api-routes";
import { courierUploadFileRoutes } from "@core/src/features/courier-upload-files/presentation/api-routes";
import { labelPrinterRoutes } from "@core/src/features/label-printer/presentation/api-routes";
import { dispatchLabelRoutes } from "@core/src/features/dispatch-labels/presentation/api-routes";
import { cashRegisterRoutes } from "@core/src/features/cash-register/presentation/api-routes";
import { inStoreSaleRoutes } from "@core/src/features/in-store-sales/presentation/api-routes";
import { orderTaxDocumentRoutes } from "@core/src/features/invoicing/presentation/order-tax-document-routes";
import { orderTicketRoutes } from "@core/src/features/in-store-sales/presentation/ticket-api-route";
import { paymentMethodRoutes } from "@core/src/features/companies/presentation/payment-method-routes";
import { auth } from "@core/src/shared/infrastructure/auth";
import { oauthMetadataRoutes } from "@core/src/features/assistants/presentation/oauth-metadata-routes";
import { assistantMcpRoutes } from "@core/src/composition/assistant-server";
import { noticeRoutes } from "@core/src/features/messaging-connection/presentation/notice-routes";
import { anyActivePerson, apiError, loadApiAccess, requireApiCompany, type AuthenticatedLocals, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import type { Response } from "express";
import { imageRoutes } from "@core/src/shared/images/presentation/routes";
import { imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { r2ImageStorageFromEnvironment } from "@core/src/shared/images/infrastructure/r2-image-storage";
import { mobileMessageParser, mobileMessageRoutes } from "@core/src/features/chats/presentation/mobile-message-routes";
import { registerMobileMessage } from "@core/src/features/chats";
import { messagingNumber } from "@core/src/features/messaging-connection/composition";
import { messagingNumberRoutes } from "@core/src/features/messaging-connection/presentation/number-routes";
import { createProductRoutes } from "@core/src/features/products/presentation/api-routes";
import { stockRoutes } from "@core/src/features/products/presentation/stock-api-routes";
import { variantRoutes } from "@core/src/features/products/presentation/variant-api-routes";
import { walletPaymentRoutes } from "@core/src/features/wallet-payments/presentation/api-routes";
import { customerRoutes } from "@core/src/features/customers/presentation/api-routes";
import { orderRoutes } from "@core/src/features/orders/presentation/api-routes";
import { messageUndoRoutes } from "@core/src/features/orders/presentation/message-undo-routes";
import { hasDuplicateJsonKeys } from "@core/src/shared/presentation/json-keys";
import { deliverySettingsRoutes } from "@core/src/features/delivery-settings/presentation/api-routes";
import { deliveryOptionsRoutes } from "@core/src/features/delivery-settings/presentation/options-routes";
import { quotationRoutes } from "@core/src/features/delivery-settings/presentation/quotation-routes";
import { storeAppearanceRoutes } from "@core/src/features/store-appearance/presentation/api-routes";
import { catalogStorefront } from "@core/src/features/catalog";
import { catalogRoutes } from "@core/src/features/catalog/presentation/api-routes";
import { brandHostBuyerOwner, brandHostEdge } from "@core/src/features/catalog/presentation/brand-host-edge";
import { buyerPaymentRoutes } from "@core/src/features/orders/presentation/buyer-payment-routes";
import { messageOrderRoutes } from "@core/src/features/orders/presentation/message-order-routes";
import { messagePendingRoutes } from "@core/src/features/orders/presentation/message-pending-routes";
import { contactNameRoutes } from "@core/src/features/contacts/presentation/contact-name-routes";
import { messageQuestionRoutes } from "@core/src/features/orders/presentation/message-question-routes";
import { replyRoutes } from "@core/src/features/automatic-replies/presentation/reply-routes";
import { sellerNoticeRoutes } from "@core/src/features/orders/presentation/seller-notice-routes";
import { teamNoticeRoutes } from "@core/src/features/orders/presentation/team-notice-routes";
import { orderReviewRoutes } from "@core/src/features/orders/presentation/order-review-routes";
import { orderDeliveryRoutes } from "@core/src/features/orders/presentation/order-delivery-routes";
import { orderItemsRoutes } from "@core/src/features/orders/presentation/order-items-routes";
import { pushDeviceRoutes, pushDeviceUnregisterRoutes } from "@core/src/features/notifications/presentation/push-device-routes";
import { versionRoute } from "@core/src/shared/presentation/version-route";
import { log, requestLogging } from "@core/src/shared/infrastructure/logger";
import { linkQrHub } from "@core/src/features/whatsapp-link/link-qr-hub";
import { linkQrRoutes } from "@core/src/features/whatsapp-link/link-qr-routes";
import { workplacesRoutes } from "@core/src/features/branches/presentation/workplaces-routes";
import { branchesRoutes } from "@core/src/features/branches/presentation/branches-routes";
import { sellerCapRoutes } from "@core/src/features/discounts/presentation/seller-cap-routes";
import { teamRoutes } from "@core/src/features/team/presentation/team-routes";
import { invitationRoutes } from "@core/src/features/team/presentation/invitation-routes";
import { accountActivationRouter, createAccountSignupRouter } from "@core/src/composition/account-signups";

export const app = express();
// Coolify's proxy terminates HTTPS; without this React Router sees http and rejects actions as CSRF.
app.set("trust proxy", "loopback, uniquelocal");
const images = imageRoutes(r2ImageStorageFromEnvironment(), imageRepository);
// Before request logging so Coolify's container healthcheck doesn't flood the logs.
app.get("/health", (_request, response) => { response.send("ok"); });
app.get("/version", versionRoute);
app.use(requestLogging);
app.use(brandHostEdge);

app.all("/api/auth/{*splat}", toNodeHandler(auth));
app.use(oauthMetadataRoutes);
// The remote MCP endpoint: outside /api, with its own body parser and bearer check.
app.use(assistantMcpRoutes);
// The messaging provider's notices: no session, their signature proves them over the raw body.
app.use(noticeRoutes);

app.use("/api/products", (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
app.use("/api/stock", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/in-store-sales", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/cash-register", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/orders", (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
app.use("/api/delivery-settings", (_request, response, next) => {
  response.set("Cache-Control", "no-store");
  next();
});
app.use("/api/quotations", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/catalog", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/store-appearance", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/push-devices", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/wallet-payments", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/discounts", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/contacts", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/seller-notices", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/messaging-connection", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/team-notices", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/whatsapp-link", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/orders", express.json({ limit: "100kb", verify: (_request, _response, body) => {
  if (hasDuplicateJsonKeys(body.toString("utf8"))) throw new Error("Duplicate JSON key");
} }));
app.post("/api/messages", mobileMessageParser);
// Only the installed apps' replacement of every zone: it echoes every agency of each agency option, about 18 kB apiece.
app.put("/api/delivery-settings/zones", express.json({ limit: "1mb" }));
// Before the "/api" parser: without its key not even malformed JSON answers differently, and it needs no session.
app.use("/api/account-signups", createAccountSignupRouter());
app.use("/api", express.json({ limit: "100kb" }));
app.use("/api/buyer/orders", brandHostBuyerOwner, buyerPaymentRoutes(images));
app.use("/api/quotations", brandHostBuyerOwner, quotationRoutes);
app.use("/api/push-devices", pushDeviceUnregisterRoutes);
// The token of the link authorizes it: the person has no session yet.
app.use("/api/account-activations", accountActivationRouter);
app.use("/api/team", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/workplaces", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/places", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/invitations", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api/label-printer", (_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
app.use("/api", loadApiAccess);

app.get("/api/me", (_request, response: Response<unknown, AuthenticatedLocals>) => {
  const parsed = currentAccessDtoSchema.safeParse(response.locals.auth);
  if (!parsed.success) {
    log.error({ event: "access_projection_invalid", errorCode: "INVALID_STORED_DATA" }, "Invalid access projection");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
  return response.set("Cache-Control", "no-store").json(parsed.data);
});

app.post("/api/company", async (request, response: Response<unknown, AuthenticatedLocals>) => {
  if (response.locals.auth.status === "deactivated") return apiError(response, 403, "ACCESS_DEACTIVATED", "Access deactivated");
  const parsed = createCompanyRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_COMPANY", "Invalid company");
  const result = await registerCompany({ userId: response.locals.auth.user.id, ...parsed.data });
  if (!result.success) {
    switch (result.error.code) {
      case "INVALID_COMPANY": return apiError(response, 400, "INVALID_COMPANY", "Invalid company");
      case "USER_NOT_FOUND": return apiError(response, 401, "UNAUTHENTICATED", "Unauthorized");
      case "EMAIL_VERIFICATION_REQUIRED": return apiError(response, 403, "EMAIL_VERIFICATION_REQUIRED", "Email verification required");
      case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
      default: return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
  }
  const output = createCompanyResponseSchema.safeParse({ companyId: result.data.companyId });
  if (!output.success) {
    log.error({ event: "company_response_invalid", errorCode: "INVALID_STORED_DATA" }, "Invalid company response");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
  return response.status(result.data.created ? 201 : 200).json(output.data);
});

app.use("/api/invitations", invitationRoutes);

app.use("/api", requireApiCompany);
app.use("/api/team", teamRoutes);
app.use("/api/discounts", sellerCapRoutes);
app.use("/api/workplaces", workplacesRoutes);
app.use("/api/places", branchesRoutes);
app.use("/api/messages", mobileMessageRoutes(registerMobileMessage, messagingNumber.holdsPhoneMessage));
app.use("/api/messaging-connection", messagingNumberRoutes);
app.use("/api/messages", messageQuestionRoutes);
app.use("/api/messages", messageOrderRoutes);
app.use("/api/messages", messagePendingRoutes);
app.use("/api/messages", replyRoutes);
app.use("/api/contacts", contactNameRoutes);
app.use("/api/push-devices", pushDeviceRoutes);
app.use("/api/wallet-payments", walletPaymentRoutes);
app.use("/api/seller-notices", sellerNoticeRoutes);
app.use("/api/team-notices", teamNoticeRoutes);
app.use("/api/whatsapp-link/qr", linkQrRoutes(linkQrHub));
app.use("/api/company/payment-methods", paymentMethodRoutes);
app.use("/api/company/dispatch-sender", dispatchSenderRoutes);
app.use("/api/automatic-replies/settings", replySettingsRoutes);
app.use("/api/automatic-replies/message-count", messageCountRoutes);
app.use("/api/order-closing", orderClosingRoutes);
app.use("/api/dispatch-labels", dispatchLabelRoutes);
app.use("/api/label-printer", labelPrinterRoutes);
app.use("/api/courier-upload-files", courierUploadFileRoutes);
app.use("/api/stock", stockRoutes);
app.use("/api/in-store-sales", inStoreSaleRoutes);
app.use("/api/cash-register", cashRegisterRoutes);
app.use("/api/products/:productId/variants", variantRoutes);
app.use("/api/products", createProductRoutes({ describeStorefront: catalogStorefront.describe }));
app.use("/api/orders", orderTicketRoutes);
app.use("/api/orders", messageUndoRoutes);
app.use("/api/orders", orderItemsRoutes);
app.use("/api/orders", orderDeliveryRoutes);
app.use("/api/orders", orderReviewRoutes);
app.use("/api/orders", orderTaxDocumentRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/delivery-settings", deliveryOptionsRoutes);
app.use("/api/delivery-settings", deliverySettingsRoutes);
app.use("/api/catalog", catalogRoutes);
app.use("/api/store-appearance", storeAppearanceRoutes());
// Receipts and product photos share these routes, which the public buyer pages mount too.
app.use("/api/images", express.Router().use(anyActivePerson, images));

app.use("/api", (_request, response: Response<unknown, PrivateLocals>) => {
  apiError(response, 404, "NOT_FOUND", "Not found");
});

app.use("/api", (error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  void _next;
  const pathname = _request.originalUrl.split("?", 1)[0];
  const isFeatureRequest = ["/api/products", "/api/stock", "/api/in-store-sales", "/api/cash-register", "/api/orders", "/api/delivery-settings", "/api/quotations", "/api/catalog", "/api/store-appearance", "/api/push-devices", "/api/seller-notices", "/api/team-notices", "/api/wallet-payments", "/api/messages/questions", "/api/messages/replies", "/api/messages/orders", "/api/messages/pendings", "/api/messages/resolutions", "/api/contacts", "/api/team", "/api/places", "/api/invitations", "/api/account-signups", "/api/account-activations", "/api/label-printer", "/api/automatic-replies", "/api/order-closing", "/api/discounts"].some((base) => pathname === base || pathname.startsWith(`${base}/`))
    // What a seller does about one pending of a message.
    || /^\/api\/messages\/[^/]+\/pendings\//.test(pathname);
  if (pathname.startsWith("/api/orders") && typeof error === "object" && error !== null && "type" in error && error.type === "entity.verify.failed")
    return apiError(response, 400, "INVALID_INPUT", "Duplicate JSON key");
  if (error instanceof SyntaxError && "body" in error) return apiError(response, 400, isFeatureRequest ? "INVALID_INPUT" : "INVALID_COMPANY", "Invalid JSON", isFeatureRequest ? [{ field: "body", reason: "INVALID_JSON" }] : undefined);
  if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
    return apiError(response, 413, "PAYLOAD_TOO_LARGE", "Request exceeds 100 kB");
  }
  log.error({ event: "api_unhandled_error", err: error }, "Unhandled API error");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
});

