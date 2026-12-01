import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { BuyerError } from "@core/src/features/invoicing/domain/peru/buyer";
import type { BuildLinesError } from "@core/src/features/invoicing/domain/peru/igv";
import type { IssueRefusal } from "@core/src/features/invoicing/domain/peru/issue-rules";
import type { DocumentType, ReceiptBuyer, ReceiptLine, ReceiptTotals, Series } from "@core/src/features/invoicing/domain/receipt";

/** The issuing rules of the one country that is serving: chosen in `composition.ts` only. */
export type ReceiptCountryRules = Readonly<{
  canIssue: (order: OrderForReceipt) => Result<null, IssueRefusal>;
  buildReceiptLines: (order: OrderForReceipt) => Result<Readonly<{ lines: readonly ReceiptLine[]; totals: ReceiptTotals }>, BuildLinesError>;
  parseReceiptBuyer: (documentType: DocumentType, total: Money, input: unknown) => Result<ReceiptBuyer, BuyerError>;
  issueDateOf: (now: Date) => string;
  receiptDigest: (documentType: DocumentType, lines: readonly ReceiptLine[], totals: ReceiptTotals, sha256Hex: (text: string) => string) => string;
  /** A boleta above this total requires the buyer. */
  buyerRequiredAbove: Money;
}>;

/** What the seller sees before issuing: the lines, the totals and the digest the issue request must send back. */
export type ReceiptPreview = Readonly<{
  documentType: DocumentType; series: Series; issueDate: string; lines: readonly ReceiptLine[]; totals: ReceiptTotals; buyerRequiredAbove: Money; digest: string;
}>;

export function previewOf(order: OrderForReceipt, documentType: DocumentType, series: Series, now: Date, rules: ReceiptCountryRules, sha256Hex: (text: string) => string):
  Result<ReceiptPreview, BuildLinesError> {
  const built = rules.buildReceiptLines(order);
  if (!built.success) return built;
  const { lines, totals } = built.data;
  return { success: true, data: { documentType, series, issueDate: rules.issueDateOf(now), lines, totals, buyerRequiredAbove: rules.buyerRequiredAbove,
    digest: rules.receiptDigest(documentType, lines, totals, sha256Hex) } };
}
