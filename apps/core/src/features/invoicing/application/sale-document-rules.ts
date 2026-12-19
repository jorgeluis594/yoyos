import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { saleDocumentDigest } from "@core/src/features/invoicing/domain/sale-document-digest";
import { buildSaleDocumentLines, type BuildLinesError } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { TaxDocumentKind, SaleDocumentLine, TaxTotals, Series } from "@core/src/features/invoicing/domain/sale-document";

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
