import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { receiptDigest } from "@core/src/features/invoicing/domain/receipt-digest";
import { buildReceiptLines, type BuildLinesError } from "@core/src/features/invoicing/domain/receipt-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import type { ReceiptKind, ReceiptLine, ReceiptTotals, Series } from "@core/src/features/invoicing/domain/receipt";

/** What the seller sees before issuing: the lines, the totals and the digest the issue request must send back. */
export type ReceiptPreview = Readonly<{
  receiptKind: ReceiptKind; series: Series; issueDate: string; lines: readonly ReceiptLine[]; totals: ReceiptTotals; buyerRequiredAbove: Money; digest: string;
}>;

export function previewOf(order: OrderForReceipt, receiptKind: ReceiptKind, series: Series, now: Date, rules: InvoicingCountryRules, sha256Hex: (text: string) => string):
  Result<ReceiptPreview, BuildLinesError> {
  const built = buildReceiptLines(order, rules);
  if (!built.success) return built;
  const { lines, totals } = built.data;
  return { success: true, data: { receiptKind, series, issueDate: rules.issueDateOf(now), lines, totals, buyerRequiredAbove: rules.buyerRequiredAbove,
    digest: receiptDigest(receiptKind, lines, totals, sha256Hex) } };
}
