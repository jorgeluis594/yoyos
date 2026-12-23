import type { TaxDocumentKind, SaleDocumentLine, TaxTotals } from "@core/src/features/invoicing/domain/sale-document";

/** What the seller saw: type, lines and totals, in a fixed key order so equal documents give equal text. */
export function canonicalSaleDocumentJson(kind: TaxDocumentKind, lines: readonly SaleDocumentLine[], totals: TaxTotals): string {
  return JSON.stringify({
    kind,
    lines: lines.map((line) => [line.description, line.unit, line.quantity, line.unitPrice.amount, line.total.amount, line.base.amount, line.tax.amount, line.code,
      // Only when there are discounts, so the digest of a document without them does not change.
      ...line.productDiscount || line.orderDiscountShare ? [line.productDiscount?.amount ?? 0, line.orderDiscountShare?.amount ?? 0] : []]),
    totals: [totals.taxable.amount, totals.tax.amount, totals.total.amount],
  });
}

/** SHA-256 hex in production; the hasher is injected so the domain stays free of Node crypto. */
export function saleDocumentDigest(kind: TaxDocumentKind, lines: readonly SaleDocumentLine[], totals: TaxTotals, sha256Hex: (text: string) => string): string {
  return sha256Hex(canonicalSaleDocumentJson(kind, lines, totals));
}
