import { err, map } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { chargeInStoreSale, type ChargeInStoreSaleDependencies, type ChargeInStoreSaleError, type ChargeInStoreSaleInput, type InStoreSaleAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { readInStoreSale } from "@core/src/features/in-store-sales/application/read-in-store-sale";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { companyPaymentMethods } from "@core/src/features/companies/composition";
import { createConfiguredOrder, orders } from "@core/src/features/orders/composition";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { findSellableVariantStock } from "@core/src/features/products";
import { withMainStock } from "@core/src/features/branches/composition";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { findActivePerson, findUserNames, listActivePeople } from "@core/src/features/users/composition";
import { drawOrderTicket, type DrawOrderTicketDependencies, type TicketAccess } from "@core/src/features/in-store-sales/application/draw-order-ticket";
import type { TicketWording } from "@core/src/features/in-store-sales/application/ticket-content";
import { drawTicketPdf } from "@core/src/features/in-store-sales/infrastructure/ticket-pdf";

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to charge the sale" } as const satisfies ChargeInStoreSaleError;

const transaction: ChargeInStoreSaleDependencies["transaction"] = async (work) => {
  try {
    return await withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_complete_in_store_sale_transaction", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_complete_in_store_sale_transaction");
    return err(unavailable);
  }
};

/** Only the code of a failed read travels: every refusal of these reads is the sale's own persistence failure. */
async function reading<T>(read: Promise<Result<T, AppError>>): Promise<Result<T, typeof unavailable>> {
  const result = await read;
  return result.success ? result : err(unavailable);
}

const dependencies: ChargeInStoreSaleDependencies = {
  transaction,
  lockOpenShift: (shiftId) => cashRegister.lockOpenShift(shiftId),
  findActivePerson: (userId) => reading(findActivePerson(userId)),
  listCurrentPaymentMethods: async ({ companyId, userId }) => {
    const listed = await reading(companyPaymentMethods.list(companyId, userId));
    return map(listed, ({ methods }) => new Set<string>(methods.map((method) => method.id)));
  },
  checkVoucher: (input, access) => saleDocuments.checkVoucher(access, input),
  createOrder: createConfiguredOrder,
  findSellableVariantStock: (variantIds) => reading(withMainStock(({ scope }) => findSellableVariantStock(scope, variantIds))),
};

const ticketDependencies: DrawOrderTicketDependencies = {
  findOrder: orders.getAggregate,
  findUserNames,
  readPrintableDocument: (orderId, access) => saleDocuments.readPrintableDocument(access, orderId),
  draw: drawTicketPdf,
};

function requireTenant(access: Readonly<{ companyId: string }>) {
  if (getCompanyId() !== access.companyId) throw new Error("Sale company differs from tenant context");
}

/** The capabilities of the in-store sale. They run inside the company's tenant context. */
export const inStoreSales = {
  charge: async (input: ChargeInStoreSaleInput, access: InStoreSaleAccess) => {
    requireTenant(access);
    const startedAt = performance.now();
    const charged = await chargeInStoreSale(input, access, dependencies);
    const fields = { companyId: access.companyId, userId: access.userId, orderId: input.orderId, shiftId: input.shiftId };
    if (charged.success) log.info({ event: "in_store_sale_charged", ...fields, paymentsCount: input.payments.length, voucherKind: input.voucher.kind,
      durationMs: Math.round(performance.now() - startedAt) }, "in_store_sale_charged");
    else log.info({ event: "in_store_sale_refused", ...fields, errorCode: charged.error.code }, "in_store_sale_refused");
    return charged;
  },
  people: async () => listActivePeople(),
  voucherOptions: (access: InStoreSaleAccess) => saleDocuments.voucherOptions(access),
  ticket: async (orderId: OrderId, access: TicketAccess, wording: TicketWording) => {
    requireTenant(access);
    const drawn = await drawOrderTicket({ orderId }, access, wording, ticketDependencies);
    if (!drawn.success && drawn.error.code !== "ORDER_NOT_FOUND") {
      // Invoicing switched off with a voucher on the order is a known state, not a fault.
      const level = drawn.error.code === "INVOICING_UNAVAILABLE" ? "warn" : "error";
      log[level]({ event: "order_ticket_failed", companyId: access.companyId, orderId, errorCode: drawn.error.code, err: drawn.error.message }, "order_ticket_failed");
    }
    return drawn;
  },
  readSale: async (orderId: OrderId, access: InStoreSaleAccess) => {
    requireTenant(access);
    return readInStoreSale({ orderId }, access, { findOrder: orders.getAggregate });
  },
};
