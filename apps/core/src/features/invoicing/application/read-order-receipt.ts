import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { isOverdue, type ReceiptKind, type ReceiptBuyer, type ReceiptId, type ReceiptNumber, type ReceiptTotals, type RejectionReason, type Series, type TaxAuthorityAnswer, type Receipt } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import type { InvalidStoredData, PersistenceUnavailable, SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** `overdue` is computed when the card is read, from the `requestedAt` already on the row. */
export type IssueBlock = "nothing_to_invoice" | "cancelled";

/** One indexed row: the columns plus `document->'buyer'`. It carries no document, provider record, link, hash or amounts check. */
export type ReceiptCardRow = Readonly<{
  id: ReceiptId; receiptKind: ReceiptKind; series: Series; number: ReceiptNumber; status: Receipt["status"]; requestedAt: Date; issuedAt: Date | null;
  totals: ReceiptTotals; taxAuthority: TaxAuthorityAnswer | null; nextCheckAt: Date | null; rejection: Readonly<{ reason: RejectionReason; providerMessage: string | null; afterIssue: boolean }> | null; buyer: ReceiptBuyer;
}>;

export type OrderReceiptCard =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "no_profile" }>
  | Readonly<{ kind: "none"; blocking: IssueBlock | null }>
  | Readonly<{ kind: "receipt"; receipt: ReceiptCardRow; overdue: boolean }>;

export type ReadOrderReceiptDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** The latest document of the order, which is its only one for a document Yoyos prints; filters `"companyId"` explicitly. */
  findLatestReceiptCard: (orderId: OrderId) => Promise<Result<ReceiptCardRow | null, PersistenceUnavailable | InvalidStoredData>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  /** `overdue` threshold: a document without a verdict this long after it was requested (INVOICING_OVERDUE_AFTER_SECONDS). */
  overdueAfterMs: number;
  clock: () => Date;
}>;
export type ReadReceiptCardDeps = ReadOrderReceiptDeps & Readonly<{
  /** Without a transaction it reads without a lock. */
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>;
}>;
export type ReadReceiptCardError = PersistenceUnavailable | InvalidStoredData | Readonly<{ code: "ORDER_NOT_FOUND"; message: string }>;

/** Why the order cannot be issued now; `null` when it can. The order has no receipt here: a receipt makes the card a `receipt` card. */
export function blockingOf(order: OrderForReceipt): IssueBlock | null {
  if (order.cancelled) return "cancelled";
  return order.total.amount <= 0 ? "nothing_to_invoice" : null;
}

async function cardOf(order: OrderForReceipt | null, access: SellerAccess, rules: InvoicingCountryRules, deps: ReadOrderReceiptDeps, row: ReceiptCardRow | null): Promise<Result<OrderReceiptCard, PersistenceUnavailable | InvalidStoredData>> {
  if (row) return ok({ kind: "receipt", receipt: row, overdue: isOverdue(row as unknown as Receipt, deps.clock(), deps.overdueAfterMs) });
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  return ok(profile.data ? { kind: "none", blocking: order ? blockingOf(order) : null } : { kind: "no_profile" });
}

/** For the order-detail loader, which already has the order from the aggregate it loaded: the order is not read twice. */
export async function readOrderReceipt(input: Readonly<{ order: OrderForReceipt }>, access: SellerAccess, deps: ReadOrderReceiptDeps): Promise<Result<OrderReceiptCard, PersistenceUnavailable | InvalidStoredData>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return ok({ kind: "unavailable" });
  const row = await deps.findLatestReceiptCard(input.order.id as unknown as OrderId);
  if (!row.success) return row;
  return cardOf(input.order, access, rules, deps, row.data);
}

/** For the card's refresh. A document that exists is read from its own row alone, and any document blocks issuing; only a card without one reads the order. */
export async function readReceiptCard(input: Readonly<{ orderId: OrderId }>, access: SellerAccess, deps: ReadReceiptCardDeps): Promise<Result<OrderReceiptCard, ReadReceiptCardError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return ok({ kind: "unavailable" });
  const row = await deps.findLatestReceiptCard(input.orderId);
  if (!row.success) return row;
  if (row.data) return cardOf(null, access, rules, deps, row.data);
  const order = await deps.findOrderForReceipt(input.orderId);
  if (!order.success) return order;
  if (!order.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  return cardOf(order.data, access, rules, deps, row.data);
}
