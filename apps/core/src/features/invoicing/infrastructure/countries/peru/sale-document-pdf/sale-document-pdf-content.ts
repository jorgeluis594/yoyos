import { lineAmountOf, orderDiscountOf, type LineReductions, type TaxSnapshot, type TaxTotals } from "@core/src/features/invoicing/domain/sale-document";
import type { SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import type { DrawSaleDocumentPdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import { amountInWords } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/amount-in-words";
import { saleDocumentPdfTexts as texts } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-texts";
import { taxAuthorityQrContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/tax-authority-qr";

/** Everything the document prints, already formatted: the drawing only places it. */
export type SaleDocumentPdfContent = Readonly<{
  /** A nota de venta of a company without a fiscal profile has neither a tax id line nor an address. */
  header: Readonly<{ tradeName: string | null; legalName: string; taxIdLine: string | null; address: string | null; title: string; documentId: string }>;
  meta: readonly string[];
  /** `unit` is `null` for a document without a unit column (the nota de venta). */
  columns: Readonly<{ quantity: string; unit: string | null; description: string; unitPrice: string; amount: string }>;
  /** `note` is what was taken off the line, printed under its description. */
  rows: readonly Readonly<{ quantity: string; unit: string | null; description: string; unitPrice: string; amount: string; note?: string }>[];
  totals: readonly Readonly<{ label: string; value: string; strong: boolean }>[];
  /** The first total is the order discount: the drawing reserves one more row. */
  hasOrderDiscount: boolean;
  inWords: string;
  stamp: Readonly<{ hashLine: string; qr: string }> | null;
  footer: string;
}>;

const money = (value: number) => `${texts.currencySymbol} ${value.toFixed(2)}`;
/** The stored issue date `2026-12-18` as printed: `18/12/2026`. The send date never reaches it. */
const dateOf = (issuedOn: string) => issuedOn.split("-").reverse().join("/");

const noteOf = (line: LineReductions) => line.productDiscount ? { note: `${texts.discount}: −${money(line.productDiscount.amount)}` } : {};
/** The order discount's own row, from the shares of the printed lines; none without one. */
function orderDiscountRows(lines: readonly LineReductions[]): SaleDocumentPdfContent["totals"] {
  const discount = orderDiscountOf(lines);
  return discount === 0 ? [] : [{ label: texts.discount, value: `−${money(discount)}`, strong: false }];
}

function buyerLines(document: TaxSnapshot): readonly string[] {
  const { buyer } = document;
  switch (buyer.kind) {
    case "anonymous": return [texts.anonymousBuyer];
    case "person": return [`${texts.buyerName}: ${buyer.name}`, `${texts.documentType[buyer.document.type]}: ${buyer.document.number}`];
    case "business": return [`${texts.buyerLegalName}: ${buyer.legalName}`, `${texts.taxId}: ${buyer.taxId}`, ...(buyer.address ? [`${texts.buyerAddress}: ${buyer.address}`] : [])];
  }
}

export function saleDocumentPdfContent(input: Parameters<DrawSaleDocumentPdf>[0]): SaleDocumentPdfContent {
  const { document, stamp } = input;
  const totals: TaxTotals = input.totals;
  const { issuer } = document;
  return {
    header: { tradeName: issuer.tradeName, legalName: issuer.legalName, taxIdLine: `${texts.taxId} ${issuer.taxId}`, address: issuer.address,
      title: texts.title[document.kind], documentId: `${document.series}-${document.number}` },
    meta: [`${texts.issueDate}: ${dateOf(document.issuedOn)}`, ...buyerLines(document), texts.currency, texts.payment],
    columns: texts.columns,
    rows: document.lines.map((line) => ({ quantity: String(line.quantity), unit: texts.units[line.unit], description: line.description,
      unitPrice: line.unitPrice.amount.toFixed(2), amount: lineAmountOf(line).toFixed(2), ...noteOf(line) })),
    hasOrderDiscount: orderDiscountOf(document.lines) > 0,
    totals: [...orderDiscountRows(document.lines), { label: texts.taxable, value: money(totals.taxable.amount), strong: false }, { label: texts.tax, value: money(totals.tax.amount), strong: false },
      { label: texts.total, value: money(totals.total.amount), strong: true }],
    inWords: `${texts.inWords}: ${amountInWords(totals.total.amount)}`,
    stamp: stamp ? { hashLine: `${texts.hash}: ${stamp.hash}`, qr: taxAuthorityQrContent(document, totals, stamp.hash) } : null,
    footer: texts.footer[document.kind],
  };
}

/** The nota de venta: the issuer, the customer, the lines and the total in words; never a tax breakdown, a QR or a hash. */
export function salesNotePdfContent(note: SalesNoteSnapshot): SaleDocumentPdfContent {
  const { issuer } = note;
  const fiscal = issuer.kind === "fiscal" ? issuer : null;
  return {
    header: { tradeName: null, legalName: issuer.name, taxIdLine: fiscal ? `${texts.taxId} ${fiscal.taxId}` : null, address: fiscal?.address ?? null, title: texts.salesNote.title, documentId: `${note.series}-${note.number}` },
    meta: [`${texts.issueDate}: ${dateOf(note.issuedOn)}`, `${texts.salesNote.customer}: ${note.customerName ?? texts.salesNote.publicCustomer}`, texts.currency],
    columns: { quantity: texts.columns.quantity, unit: null, description: texts.columns.description, unitPrice: texts.columns.unitPrice, amount: texts.columns.amount },
    rows: note.lines.map((line) => ({ quantity: String(line.quantity), unit: null, description: line.description, unitPrice: line.unitPrice.amount.toFixed(2), amount: lineAmountOf(line).toFixed(2), ...noteOf(line) })),
    hasOrderDiscount: orderDiscountOf(note.lines) > 0,
    totals: [...orderDiscountRows(note.lines), { label: texts.total, value: money(note.total.amount), strong: true }],
    inWords: `${texts.inWords}: ${amountInWords(note.total.amount)}`,
    stamp: null,
    footer: texts.salesNote.footer,
  };
}
