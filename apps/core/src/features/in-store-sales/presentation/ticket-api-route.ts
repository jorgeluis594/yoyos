import express, { type Request, type Response } from "express";
import { z } from "zod";
import { orderTicketResponseSchema } from "@shared/contracts/order-ticket";
import { countryCurrencies, type Country } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { formatCurrency } from "@core/app/format-currency";
import { apiRefusal, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { sendParsed } from "@core/src/shared/presentation/in-store-api";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { inStoreSaleTextsEs, inStoreSaleTextsPt } from "@core/src/features/in-store-sales/presentation/in-store-sale-texts";
import type { OrderId } from "@core/src/features/orders/domain/order";

/** Mounted under `/api/orders`: reading an order's ticket is reading the order, so it stays with the feature switched off. */
export const orderTicketRoutes = express.Router();

const statuses = { ORDER_NOT_FOUND: 404, INVOICING_UNAVAILABLE: 422, TICKET_FAILED: 500, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500 } as const;

/** The 80 mm ticket of an in-store sale, with the PDF in base64. */
orderTicketRoutes.get("/:id/ticket", requireApiPermission("orders.view"), async (request: Request<{ id: string }>, response: Response<unknown, PrivateLocals>) => {
  const orderId = z.uuid().safeParse(request.params.id);
  if (!orderId.success) return apiRefusal(response, 404, { code: "ORDER_NOT_FOUND" }, "Order not found");
  const language = request.query.language === "pt" ? "pt" : "es";
  const { company, user, features } = response.locals.auth;
  const currency = countryCurrencies[company.country as Country];
  const drawn = await inStoreSales.ticket(orderId.data as OrderId,
    { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country, companyName: company.name, features },
    { texts: (language === "pt" ? inStoreSaleTextsPt : inStoreSaleTextsEs).ticket, money: (amount) => formatCurrency(amount, currency, language) });
  if (!drawn.success) return apiRefusal(response, statuses[drawn.error.code], { code: drawn.error.code }, drawn.error.message);
  return sendParsed(response, "order_ticket", () => orderTicketResponseSchema.parse({ fileName: drawn.data.fileName, pdf: Buffer.from(drawn.data.bytes).toString("base64") }));
});
