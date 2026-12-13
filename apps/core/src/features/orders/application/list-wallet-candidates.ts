import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import type { OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";
import { isCandidate, walletMatchWindowMs, type ReportForMatch } from "@core/src/features/orders/domain/wallet-match";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";

/** What the seller sees of a read payment: the sender is decrypted only here. */
export type WalletCandidate = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money; senderName: string; code: string | null; occurredAt: Date }>;
export type ListWalletCandidatesInput = Readonly<{ orderId: OrderId; paymentId: PaymentId }>;
export type ListWalletCandidatesError = Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ListWalletCandidatesDependencies = Readonly<{
  /** `null` when the order or the payment is not the company's; a report that can no longer be confirmed answers `eligible: false`. */
  findReportForMatch: (orderId: OrderId, paymentId: PaymentId) => Promise<Result<ReportForMatch | null, ListWalletCandidatesError>>;
  findAvailableWalletPaymentsWithSender: (amount: Money, since: Date) => Promise<Result<readonly WalletCandidate[], ListWalletCandidatesError>>;
  clock: () => Date;
}>;

/** The read payments the matching rule would consider for this report, newest first. Nothing is consumed and nothing is decrypted for other companies. */
export async function listWalletCandidates(input: ListWalletCandidatesInput, _access: OrderAccess,
  deps: ListWalletCandidatesDependencies): Promise<Result<readonly WalletCandidate[], ListWalletCandidatesError>> {
  const found = await deps.findReportForMatch(input.orderId, input.paymentId);
  if (!found.success) return found;
  if (!found.data) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
  if (!found.data.eligible) return ok([]);
  const report = found.data.report;
  const now = deps.clock();
  const read = await deps.findAvailableWalletPaymentsWithSender(report.total, new Date(now.getTime() - walletMatchWindowMs));
  if (!read.success) return read;
  return ok(read.data.filter((candidate) => isCandidate(candidate, report, now))
    .toSorted((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime() || a.id.localeCompare(b.id)));
}
