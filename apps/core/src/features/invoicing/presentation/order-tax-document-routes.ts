import express, { type Response } from "express";
import { z } from "zod";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { orders } from "@core/src/features/orders/composition";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { orderTaxDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { documentSendUrlOf } from "@core/src/features/invoicing/presentation/document-send-url";
import { toOrderTaxDocumentJson } from "@core/src/features/invoicing/presentation/order-tax-document-json";

/** Authenticated: mounted after `requireApiCompany`, so every read and write runs in the session's company. */
export const orderTaxDocumentRoutes = express.Router();

const statusOf: Readonly<Record<string, number>> = { ORDER_NOT_FOUND: 404, SHARED_DOCUMENT_NOT_FOUND: 404, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 503 };
const failed = (response: Response, error: Readonly<{ code: string; message: string }>) => {
  const status = statusOf[error.code] ?? 500;
  return apiError(response, status, status === 503 ? "SERVICE_UNAVAILABLE" : status === 404 ? "NOT_FOUND" : "INTERNAL_ERROR", error.message);
};

function unexpected(response: Response, cause: unknown, orderId: string) {
  log.error({ event: "order_tax_document_unhandled_error", orderId, errorCode: "INTERNAL_ERROR", err: cause }, "order_tax_document_unhandled_error");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

orderTaxDocumentRoutes.get("/:id/tax-document", requireApiPermission("sale_documents.issue"), async (request, response: Response<unknown, PrivateLocals>) => {
  const id = z.uuid().safeParse(request.params.id);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order");
  const { company, user } = response.locals.auth;
  try {
    const found = await orderTaxDocuments.read({ companyId: company.id, userId: user.id, country: company.country }, id.data as OrderId,
      documentSendUrlOf({ name: company.name, language: orders.buyerLanguageOf(company.country) }));
    return found.success ? response.json(toOrderTaxDocumentJson(found.data)) : failed(response, found.error);
  } catch (cause) { return unexpected(response, cause, id.data); }
});

orderTaxDocumentRoutes.post("/:id/tax-document/handed-over", requireApiPermission("sale_documents.issue"), async (request, response: Response<unknown, PrivateLocals>) => {
  const id = z.uuid().safeParse(request.params.id);
  if (!id.success) return apiError(response, 400, "INVALID_INPUT", "Invalid order");
  try {
    const marked = await orderTaxDocuments.markHandedOver(id.data as OrderId);
    return marked.success ? response.status(204).end() : failed(response, marked.error);
  } catch (cause) { return unexpected(response, cause, id.data); }
});
