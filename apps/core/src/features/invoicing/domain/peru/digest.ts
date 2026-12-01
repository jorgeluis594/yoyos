import type { DocumentType, ReceiptLine, ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";

/** What the seller saw: type, lines and totals, in a fixed key order so equal documents give equal text. */
export function canonicalReceiptJson(documentType: DocumentType, lines: readonly ReceiptLine[], totals: ReceiptTotals): string {
  return JSON.stringify({
    documentType,
    lines: lines.map((line) => [line.description, line.unit, line.quantity, line.unitPrice.amount, line.total.amount, line.base.amount, line.igv.amount, line.code]),
    totals: [totals.taxable.amount, totals.igv.amount, totals.total.amount],
  });
}

/** SHA-256 hex in production; the hasher is injected so the domain stays free of Node crypto. */
export function receiptDigest(documentType: DocumentType, lines: readonly ReceiptLine[], totals: ReceiptTotals, sha256Hex: (text: string) => string): string {
  return sha256Hex(canonicalReceiptJson(documentType, lines, totals));
}
