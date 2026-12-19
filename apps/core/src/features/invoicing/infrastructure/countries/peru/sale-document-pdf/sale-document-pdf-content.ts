import type { TaxSnapshot, TaxTotals } from "@core/src/features/invoicing/domain/sale-document";
import type { DrawSaleDocumentPdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import { amountInWords } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/amount-in-words";
import { saleDocumentPdfTexts as texts } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-texts";
import { taxAuthorityQrContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/tax-authority-qr";

/** Everything the document prints, already formatted: the drawing only places it. */
export type SaleDocumentPdfContent = Readonly<{
  header: Readonly<{ tradeName: string | null; legalName: string; taxIdLine: string; address: string; title: string; documentId: string }>;
  meta: readonly string[];
  columns: Readonly<{ quantity: string; unit: string; description: string; unitPrice: string; amount: string }>;
  rows: readonly Readonly<{ quantity: string; unit: string; description: string; unitPrice: string; amount: string }>[];
  totals: readonly Readonly<{ label: string; value: string; strong: boolean }>[];
  inWords: string;
  stamp: Readonly<{ hashLine: string; qr: string }> | null;
  footer: string;
}>;

const money = (value: number) => `${texts.currencySymbol} ${value.toFixed(2)}`;
/** The stored issue date `2026-12-18` as printed: `18/12/2026`. The send date never reaches it. */
const dateOf = (issuedOn: string) => issuedOn.split("-").reverse().join("/");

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
      unitPrice: line.unitPrice.amount.toFixed(2), amount: line.total.amount.toFixed(2) })),
    totals: [{ label: texts.taxable, value: money(totals.taxable.amount), strong: false }, { label: texts.tax, value: money(totals.tax.amount), strong: false },
      { label: texts.total, value: money(totals.total.amount), strong: true }],
    inWords: `${texts.inWords}: ${amountInWords(totals.total.amount)}`,
    stamp: stamp ? { hashLine: `${texts.hash}: ${stamp.hash}`, qr: taxAuthorityQrContent(document, totals, stamp.hash) } : null,
    footer: texts.footer[document.kind],
  };
}
