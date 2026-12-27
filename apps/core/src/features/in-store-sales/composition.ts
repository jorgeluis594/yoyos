import { err, map, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { chargeInStoreSale, type ChargeInStoreSaleDependencies, type ChargeAccess, type ChargeInStoreSaleError, type ChargeInStoreSaleInput, type InStoreSaleAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { readInStoreSale } from "@core/src/features/in-store-sales/application/read-in-store-sale";
import { cashRegister } from "@core/src/features/cash-register/composition";
import { companyPaymentMethods } from "@core/src/features/companies/composition";
import { createConfiguredOrder, orders } from "@core/src/features/orders/composition";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { findSellableVariantStock } from "@core/src/features/products";
import { branches, sellsInBranch } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { branchesFeature } from "@core/src/features/business-features/composition";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { findActivePerson, findUserNames, listActivePeople, permissionsOf } from "@core/src/features/users/composition";
import { drawOrderTicket, type DrawOrderTicketDependencies, type TicketAccess } from "@core/src/features/in-store-sales/application/draw-order-ticket";
import type { TicketWording } from "@core/src/features/in-store-sales/application/ticket-content";
import { drawTicketPdf } from "@core/src/features/in-store-sales/infrastructure/ticket-pdf";
import { issueInStoreVoucher, type IssueInStoreVoucherDependencies, type IssueInStoreVoucherInput, type VoucherAccess } from "@core/src/features/in-store-sales/application/issue-in-store-voucher";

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
  loadWorkplaces: ({ companyId, userId, permissions, features }) => reading(branches.loadWorkplaces({ companyId, userId, permissions, features })),
  findActivePerson: (userId) => reading(findActivePerson(userId)),
  sellerSellsIn: async (seller, branchId) => {
    const assigned = await reading(branches.listBranchSellerIds(getCompanyId() as ChargeAccess["companyId"], branchId));
    return map(assigned, (ids) => sellsInBranch({ id: seller.id, permissions: seller.role ? permissionsOf(seller.role) : [] }, ids));
  },
  listCurrentPaymentMethods: async ({ companyId, userId }) => {
    const listed = await reading(companyPaymentMethods.list(companyId, userId));
    return map(listed, ({ methods }) => new Set<string>(methods.map((method) => method.id)));
  },
  checkVoucher: (input, access) => saleDocuments.checkVoucher(access, input),
  createOrder: createConfiguredOrder,
  findSellableVariantStock: (warehouseId, variantIds) => reading(findSellableVariantStock([warehouseId], variantIds)),
};

const ticketDependencies: DrawOrderTicketDependencies = {
  findOrder: orders.getAggregate,
  findUserNames,
  readPrintableDocument: (orderId, access) => saleDocuments.readPrintableDocument(access, orderId),
  findTicketBranch: async (orderId, { companyId, features }) => features.includes(branchesFeature) ? branches.findTicketBranch(companyId, orderId) : ok(null),
  draw: drawTicketPdf,
};

const voucherDependencies: IssueInStoreVoucherDependencies = {
  readSale: (orderId, access) => readInStoreSale({ orderId }, access, { findOrder: orders.getAggregate }),
  preview: ({ orderId, voucher }, access) => voucher.kind === "sales_note" ? saleDocuments.previewSalesNote(access, { orderId })
    : saleDocuments.previewSaleDocument(access, { orderId, kind: voucher.kind }),
  issue: ({ orderId, documentId, voucher, customerName, expectedDigest }, access) => voucher.kind === "sales_note"
    ? saleDocuments.issueSalesNote(access, { documentId, orderId, customerName, companyName: access.companyName, expectedDigest })
    : saleDocuments.issueSaleDocument(access, { saleDocumentId: documentId, orderId, kind: voucher.kind, buyer: voucher.buyer, expectedDigest }),
};

function requireTenant(access: Readonly<{ companyId: string }>) {
  if (getCompanyId() !== access.companyId) throw new Error("Sale company differs from tenant context");
}

/** The capabilities of the in-store sale. They run inside the company's tenant context. */
export const inStoreSales = {
  charge: async (input: ChargeInStoreSaleInput, access: ChargeAccess, surface: "web" | "app" = "web") => {
    requireTenant(access);
    const startedAt = performance.now();
    const charged = await chargeInStoreSale(input, access, dependencies);
    const fields = { companyId: access.companyId, userId: access.userId, orderId: input.orderId, shiftId: input.shiftId, surface };
    if (charged.success) log.info({ event: "in_store_sale_charged", ...fields, paymentsCount: input.payments.length, voucherKind: input.voucher.kind,
      durationMs: Math.round(performance.now() - startedAt) }, "in_store_sale_charged");
    else log.info({ event: "in_store_sale_refused", ...fields, errorCode: charged.error.code }, "in_store_sale_refused");
    return charged;
  },
  /** The voucher of a recorded sale in one request, for the app; a repeat answers the same document. */
  issueVoucher: async (input: IssueInStoreVoucherInput, access: VoucherAccess) => {
    requireTenant(access);
    const issued = await issueInStoreVoucher(input, access, voucherDependencies);
    if (!issued.success) log.info({ event: "in_store_voucher_refused", companyId: access.companyId, userId: access.userId, orderId: input.orderId,
      documentId: input.documentId, voucherKind: input.voucher.kind, errorCode: issued.error.code }, "in_store_voucher_refused");
    return issued;
  },
  /** Who can be named «Vendedor»: every active person, or with `branchId` those who sell in that branch. */
  people: async (branchId: BranchId | null) => {
    const listed = await listActivePeople();
    if (!listed.success) return listed;
    const named = (people: typeof listed.data) => ok(people.map(({ id, name }) => ({ id, name })));
    if (!branchId) return named(listed.data);
    const assigned = await branches.listBranchSellerIds(getCompanyId() as ChargeAccess["companyId"], branchId);
    return assigned.success ? named(listed.data.filter((person) => sellsInBranch({ id: person.id, permissions: person.role ? permissionsOf(person.role) : [] }, assigned.data))) : assigned;
  },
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
