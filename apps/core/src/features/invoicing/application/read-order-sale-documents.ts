import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { isOverdue, type RejectionReason, type TaxAuthorityAnswer, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type TaxDocumentKind, type TaxBuyer, type SaleDocumentId, type DocumentNumber, type TaxTotals, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { InvalidStoredData, PersistenceUnavailable, SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** `overdue` is computed when the card is read, from the `requestedAt` already on the row. */
export type IssueBlock = "nothing_to_invoice" | "cancelled";

/** One indexed row: the columns plus `document->'buyer'`. It carries no document, provider record, link, hash or amounts check. */
export type SaleDocumentCardRow = Readonly<{
  id: SaleDocumentId; kind: TaxDocumentKind; series: Series; number: DocumentNumber; status: TaxSubmission["status"]; requestedAt: Date; issuedAt: Date | null;
  totals: TaxTotals; taxAuthority: TaxAuthorityAnswer | null; nextCheckAt: Date | null; rejection: Readonly<{ reason: RejectionReason; providerMessage: string | null; afterIssue: boolean }> | null; buyer: TaxBuyer;
}>;

export type OrderSaleDocumentCard =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "no_profile" }>
  | Readonly<{ kind: "none"; blocking: IssueBlock | null }>
  | Readonly<{ kind: "tax_document"; taxDocument: SaleDocumentCardRow; overdue: boolean }>;

export type ReadOrderSaleDocumentsDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** The latest document of the order, which is its only one for a document Yoyos prints; filters `"companyId"` explicitly. */
  findLatestSaleDocumentCard: (orderId: OrderId) => Promise<Result<SaleDocumentCardRow | null, PersistenceUnavailable | InvalidStoredData>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  /** `overdue` threshold: a document without a verdict this long after it was requested (INVOICING_OVERDUE_AFTER_SECONDS). */
  overdueAfterMs: number;
  clock: () => Date;
}>;
export type ReadSaleDocumentCardDeps = ReadOrderSaleDocumentsDeps & Readonly<{
  /** Without a transaction it reads without a lock. */
  findOrderForSaleDocument: (orderId: OrderId) => Promise<Result<OrderForSaleDocument | null, PersistenceUnavailable | InvalidStoredData>>;
}>;
export type ReadSaleDocumentCardError = PersistenceUnavailable | InvalidStoredData | Readonly<{ code: "ORDER_NOT_FOUND"; message: string }>;

/** Why the order cannot be issued now; `null` when it can. The order has no tax document here: a tax document makes the card a `tax document` card. */
export function blockingOf(order: OrderForSaleDocument): IssueBlock | null {
  if (order.cancelled) return "cancelled";
  return order.total.amount <= 0 ? "nothing_to_invoice" : null;
}

async function cardOf(order: OrderForSaleDocument | null, access: SellerAccess, rules: InvoicingCountryRules, deps: ReadOrderSaleDocumentsDeps, row: SaleDocumentCardRow | null): Promise<Result<OrderSaleDocumentCard, PersistenceUnavailable | InvalidStoredData>> {
  if (row) return ok({ kind: "tax_document", taxDocument: row, overdue: isOverdue({ status: row.status, nextCheckAt: row.nextCheckAt, document: { requestedAt: row.requestedAt } }, deps.clock(), deps.overdueAfterMs) });
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  return ok(profile.data ? { kind: "none", blocking: order ? blockingOf(order) : null } : { kind: "no_profile" });
}

/** For the order-detail loader, which already has the order from the aggregate it loaded: the order is not read twice. */
export async function readOrderSaleDocuments(input: Readonly<{ order: OrderForSaleDocument }>, access: SellerAccess, deps: ReadOrderSaleDocumentsDeps): Promise<Result<OrderSaleDocumentCard, PersistenceUnavailable | InvalidStoredData>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return ok({ kind: "unavailable" });
  const row = await deps.findLatestSaleDocumentCard(input.order.id as unknown as OrderId);
  if (!row.success) return row;
  return cardOf(input.order, access, rules, deps, row.data);
}

/** For the card's refresh. A document that exists is read from its own row alone, and any document blocks issuing; only a card without one reads the order. */
export async function readSaleDocumentCard(input: Readonly<{ orderId: OrderId }>, access: SellerAccess, deps: ReadSaleDocumentCardDeps): Promise<Result<OrderSaleDocumentCard, ReadSaleDocumentCardError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return ok({ kind: "unavailable" });
  const row = await deps.findLatestSaleDocumentCard(input.orderId);
  if (!row.success) return row;
  if (row.data) return cardOf(null, access, rules, deps, row.data);
  const order = await deps.findOrderForSaleDocument(input.orderId);
  if (!order.success) return order;
  if (!order.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  return cardOf(order.data, access, rules, deps, row.data);
}
