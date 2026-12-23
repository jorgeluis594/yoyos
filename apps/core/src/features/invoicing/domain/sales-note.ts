import { err, ok } from "@shared/functional";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { DocumentNumber, LineReductions, SaleDocumentId, SaleDocumentKind, SaleDocumentLine, Series, TaxId } from "@core/src/features/invoicing/domain/sale-document";

/** Who issues the nota de venta: the fiscal profile's business when the company has one, otherwise the company's name in Yoyos alone. */
export type SalesNoteIssuer = Readonly<{ kind: "fiscal"; name: string; taxId: TaxId; address: string }> | Readonly<{ kind: "company"; name: string }>;
export type SalesNoteLine = Readonly<{ description: string; quantity: number; unitPrice: Money; total: Money }> & LineReductions;
/** The frozen copy: what was agreed with the buyer. Later edits of the order, the profile or the company never change it. */
export type SalesNoteSnapshot = Readonly<{
  series: Series; number: DocumentNumber; issuedOn: string; issuer: SalesNoteIssuer; customerName: string | null;
  lines: readonly SalesNoteLine[]; total: Money; currency: Currency;
}>;
/** A `SaleDocument` row of kind `sales_note`: no tax split, no submission. */
export type SalesNote = Readonly<{
  id: SaleDocumentId; companyId: string; orderId: OrderId; kind: "sales_note"; series: Series; number: DocumentNumber; requestedAt: Date; pdfSource: "own";
  total: Money; snapshot: SalesNoteSnapshot;
}>;
export type SalesNoteRefusal = Readonly<{ code: "ORDER_HAS_SALES_NOTE" | "ORDER_HAS_TAX_DOCUMENT" | "ORDER_CANCELLED" | "NOTHING_TO_INVOICE"; message: string }>;
/** What an order already has: whether any tax document (any state) and the id of its sales note. */
export type OrderDocumentKinds = Readonly<{ taxDocument: boolean; salesNote: SaleDocumentId | null }>;
/** One read by id: where the document belongs and, only when it is a nota de venta of the order asked for, the note. */
export type SaleDocumentReplay = Readonly<{ orderId: OrderId; kind: SaleDocumentKind; salesNote: SalesNote | null }>;

const refuse = (code: SalesNoteRefusal["code"], message: string): Result<null, SalesNoteRefusal> => err({ code, message });

/** A sales note comes first: an existing note, then an existing tax document, then a cancelled order, then an order with nothing to invoice. */
export function canIssueSalesNote(order: OrderForSaleDocument, kinds: OrderDocumentKinds): Result<null, SalesNoteRefusal> {
  if (kinds.salesNote !== null) return refuse("ORDER_HAS_SALES_NOTE", "The order already has a sales note");
  if (kinds.taxDocument) return refuse("ORDER_HAS_TAX_DOCUMENT", "The order already has a tax document");
  if (order.cancelled) return refuse("ORDER_CANCELLED", "The order is cancelled");
  if (order.total.amount <= 0) return refuse("NOTHING_TO_INVOICE", "The order total is zero");
  return ok(null);
}

export const maxCustomerNameLength = 200;

/** Trimmed, up to 200 characters; empty is `null` (printed as the public). */
export function parseCustomerName(value: unknown): Result<string | null, Readonly<{ code: "INVALID_CUSTOMER"; message: string }>> {
  if (typeof value !== "string") return err({ code: "INVALID_CUSTOMER", message: "The customer name must be a text" });
  const name = value.trim();
  if (name.length > maxCustomerNameLength) return err({ code: "INVALID_CUSTOMER", message: "The customer name is too long" });
  return ok(name === "" ? null : name);
}

/** A tax document's lines without base and tax. */
export const salesNoteLinesOf = (lines: readonly SaleDocumentLine[]): readonly SalesNoteLine[] =>
  lines.map((line) => ({ description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, total: line.total,
    ...line.productDiscount ? { productDiscount: line.productDiscount } : {}, ...line.orderDiscountShare ? { orderDiscountShare: line.orderDiscountShare } : {} }));

/** What the seller saw, in a fixed key order so equal documents give equal text. SHA-256 hex in production; the hasher is injected. */
export function salesNoteDigest(lines: readonly SalesNoteLine[], total: Money, sha256Hex: (text: string) => string): string {
  return sha256Hex(JSON.stringify({ kind: "sales_note", lines: lines.map((line) => [line.description, line.quantity, line.unitPrice.amount, line.total.amount,
    ...line.productDiscount || line.orderDiscountShare ? [line.productDiscount?.amount ?? 0, line.orderDiscountShare?.amount ?? 0] : []]), total: total.amount }));
}

export function salesNoteIssuerOf(profile: FiscalProfileView | null, companyName: string): SalesNoteIssuer {
  if (!profile) return { kind: "company", name: companyName };
  return { kind: "fiscal", name: profile.issuer.tradeName || profile.issuer.legalName, taxId: profile.issuer.taxId, address: profile.issuer.address };
}
