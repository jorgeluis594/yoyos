import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { saleDocumentDigest } from "@core/src/features/invoicing/domain/sale-document-digest";
import { buildSaleDocumentLines, type BuildLinesError } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { TaxDocumentKind, SaleDocumentLine, TaxTotals, Series } from "@core/src/features/invoicing/domain/sale-document";
import { salesNoteDigest, salesNoteLinesOf, type SalesNoteLine } from "@core/src/features/invoicing/domain/sales-note";

/** What the seller sees before issuing: the lines, the totals and the digest the issue request must send back. */
export type SaleDocumentPreview = Readonly<{
  kind: TaxDocumentKind; series: Series; issueDate: string; lines: readonly SaleDocumentLine[]; totals: TaxTotals; buyerRequiredAbove: Money; digest: string;
}>;

export function previewOf(order: OrderForSaleDocument, kind: TaxDocumentKind, series: Series, now: Date, rules: InvoicingCountryRules, sha256Hex: (text: string) => string):
  Result<SaleDocumentPreview, BuildLinesError> {
  const built = buildSaleDocumentLines(order, rules);
  if (!built.success) return built;
  const { lines, totals } = built.data;
  return { success: true, data: { kind, series, issueDate: rules.issueDateOf(now), lines, totals, buyerRequiredAbove: rules.buyerRequiredAbove,
    digest: saleDocumentDigest(kind, lines, totals, sha256Hex) } };
}

/** What the seller sees before issuing a sales note: a tax document's lines without tax, the total and the digest the issue request must send back. */
export type SalesNotePreview = Readonly<{ series: Series; issueDate: string; lines: readonly SalesNoteLine[]; total: Money; digest: string }>;

export function salesNotePreviewOf(order: OrderForSaleDocument, series: Series, now: Date, rules: InvoicingCountryRules, sha256Hex: (text: string) => string): Result<SalesNotePreview, BuildLinesError> {
  const built = buildSaleDocumentLines(order, rules);
  if (!built.success) return built;
  const lines = salesNoteLinesOf(built.data.lines);
  const { total } = built.data.totals;
  return { success: true, data: { series, issueDate: rules.issueDateOf(now), lines, total, digest: salesNoteDigest(lines, total, sha256Hex) } };
}
