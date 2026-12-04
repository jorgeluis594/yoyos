import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/peru/igv";
import type { IssueRefusal } from "@core/src/features/invoicing/domain/peru/issue-rules";
import type { DocumentType } from "@core/src/features/invoicing/domain/receipt";
import { previewOf, type ReceiptCountryRules, type ReceiptPreview } from "@core/src/features/invoicing/application/receipt-rules";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type PreviewReceiptInput = Readonly<{ orderId: OrderId; documentType: DocumentType }>;
export type PreviewReceiptError = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData | IssueRefusal | BuildLinesError
  | Readonly<{ code: "ORDER_NOT_FOUND" | "PROFILE_INCOMPLETE"; message: string }>;

export type PreviewReceiptDeps = Readonly<{
  countryOf: (country: string) => ReceiptCountryRules | null;
  /** Without a transaction it reads without a lock. */
  findOrderForReceipt: (orderId: OrderId) => Promise<Result<OrderForReceipt | null, PersistenceUnavailable | InvalidStoredData>>;
  findFiscalProfile: (companyId: string) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  sha256Hex: (text: string) => string;
  clock: () => Date;
}>;

/** Shows the seller the document Yoyos would issue. It says nothing about reconciliation: the split is the tax authority's rule applied to the order. */
export async function previewReceipt(input: PreviewReceiptInput, access: SellerAccess, deps: PreviewReceiptDeps): Promise<Result<ReceiptPreview, PreviewReceiptError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const profile = await deps.findFiscalProfile(access.companyId);
  if (!profile.success) return profile;
  if (!profile.data) return err({ code: "PROFILE_INCOMPLETE", message: "The fiscal profile is not configured" });
  const order = await deps.findOrderForReceipt(input.orderId);
  if (!order.success) return order;
  if (!order.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const allowed = rules.canIssue(order.data);
  if (!allowed.success) return allowed;
  const preview = previewOf(order.data, input.documentType, profile.data.series[input.documentType].series, deps.clock(), rules, deps.sha256Hex);
  return preview.success ? ok(preview.data) : preview;
}
