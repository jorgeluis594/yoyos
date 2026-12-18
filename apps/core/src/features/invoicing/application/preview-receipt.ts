import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/receipt-lines";
import type { ReceiptId, ReceiptKind } from "@core/src/features/invoicing/domain/receipt";
import { previewOf, type ReceiptPreview } from "@core/src/features/invoicing/application/receipt-rules";
import { canIssue, type IssueRefusal } from "@core/src/features/invoicing/domain/issue-rules";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type PreviewReceiptInput = Readonly<{ orderId: OrderId; receiptKind: ReceiptKind }>;
export type PreviewReceiptError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | IssueRefusal | BuildLinesError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "PROFILE_INCOMPLETE"; message: string }>;

export type PreviewReceiptDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** Without a transaction it reads without a lock. */
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>;
  /** The id of any receipt of the order, whatever its status. */
  findOrderReceiptId: (orderId: OrderId) => Promise<Result<ReceiptId | null, PersistenceUnavailable>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  sha256Hex: (text: string) => string;
  clock: () => Date;
}>;

/** Shows the seller the document Yoyos would issue. It says nothing about reconciliation: the split is the tax authority's rule applied to the order. */
export async function previewReceipt(input: PreviewReceiptInput, access: SellerAccess, deps: PreviewReceiptDeps): Promise<Result<ReceiptPreview, PreviewReceiptError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  if (!profile.data) return err({ code: "PROFILE_INCOMPLETE", message: "The fiscal profile is not configured" });
  const order = await deps.findOrderForReceipt(input.orderId);
  if (!order.success) return order;
  if (!order.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const existing = await deps.findOrderReceiptId(input.orderId);
  if (!existing.success) return existing;
  const allowed = canIssue(order.data, existing.data);
  if (!allowed.success) return allowed;
  const preview = previewOf(order.data, input.receiptKind, profile.data.series[input.receiptKind].series, deps.clock(), rules, deps.sha256Hex);
  return preview.success ? ok(preview.data) : preview;
}
