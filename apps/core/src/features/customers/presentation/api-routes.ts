import express, { type Response } from "express";
import { customerConflictsRequestSchema, customerConflictsResponseSchema, customerSearchRequestSchema, customerSearchResponseSchema } from "@shared/contracts/customers";
import { dialCodeOf } from "@shared/phone";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { findCustomerConflicts, searchCustomers } from "@core/src/features/customers/composition";
import { parseCustomerDocument, type CustomerSearchQuery, type PhoneNumber } from "@core/src/features/customers/domain/customer";

/** Seller routes: mounted after `requireApiCompany`, so every read already runs in the session's company. POST keeps documents and phones out of URLs and access logs. */
export const customerRoutes = express.Router();

function failure(response: Response, error: { code: string }, event: string) {
  if (error.code === "PERSISTENCE_UNAVAILABLE") return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
  log.error({ event, errorCode: error.code }, event);
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

customerRoutes.post("/search", requireApiPermission("customers.manage"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = customerSearchRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid customer search");
  const { company } = response.locals.auth;
  const started = performance.now();
  const result = await searchCustomers({ q: parsed.data.q as CustomerSearchQuery }, { companyId: company.id, dialCode: dialCodeOf(company.country) });
  if (!result.success) return failure(response, result.error, "customer_search_failed");
  log.debug({ event: "customer_search_completed", companyId: company.id, resultCount: result.data.customers.length, truncated: result.data.truncated,
    durationMs: Math.round(performance.now() - started) }, "customer_search_completed");
  // The «Pago favorito» only on request (the web): installed mobile apps parse this answer strictly.
  const favorite = request.query.include === "favorite";
  return response.set("Cache-Control", "no-store").json(customerSearchResponseSchema.parse({
    customers: result.data.customers.map((customer) => ({ id: customer.id, name: customer.name, phone: customer.phone, document: customer.document, lastBilling: customer.lastBilling,
      ...(favorite ? { favoritePaymentMethodId: customer.favoritePaymentMethodId } : {}) })),
    truncated: result.data.truncated, hasCustomers: result.data.hasCustomers,
  }));
});

customerRoutes.post("/conflicts", requireApiPermission("customers.manage"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = customerConflictsRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid customer conflicts request");
  const document = parsed.data.document ? parseCustomerDocument(parsed.data.document) : null;
  if (document && !document.success) return apiError(response, 400, "INVALID_INPUT", "Invalid customer conflicts request");
  const result = await findCustomerConflicts({ phone: parsed.data.phone as PhoneNumber, document: document?.data ?? null });
  if (!result.success) return failure(response, result.error, "customer_conflicts_failed");
  return response.set("Cache-Control", "no-store").json(customerConflictsResponseSchema.parse(result.data));
});
