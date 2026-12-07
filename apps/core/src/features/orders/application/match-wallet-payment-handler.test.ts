import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { createMatchWalletPaymentHandlers, type MatchWalletPaymentHandlerDependencies } from "@core/src/features/orders/application/match-wallet-payment-handler";
import type { MatchOutcome } from "@core/src/features/orders/application/match-wallet-payment";
import { companyId, orderIdOf, paymentIdOf, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

const context = { signal: new AbortController().signal, attempt: 2 };
const metadata = { eventId: "e", occurredAt: "2026-12-07T10:43:00Z" };
const reported = { companyId, orderId: orderIdOf(1), paymentId: paymentIdOf(1) };
const received = { companyId, walletPaymentId: walletId(1) };
const counts = { candidateCount: 1, reportCount: 1 };
type Match = MatchWalletPaymentHandlerDependencies["match"];
const handlersFor = (match: Match) => createMatchWalletPaymentHandlers({ withTenant: (_company, work) => work(), match });

test("seeds the match from the report or from the read payment and completes the job for every outcome", async () => {
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const outcomes: MatchOutcome[] = [
    { kind: "confirmed", orderId: orderIdOf(1), paymentId: paymentIdOf(1), walletPaymentId: walletId(1), stockStatus: "deducted", ...counts },
    { kind: "no_candidate", ...counts }, { kind: "ambiguous", ...counts }, { kind: "not_eligible", ...counts }, { kind: "raced", ...counts }];
  try {
    for (const outcome of outcomes) {
      const match = vi.fn<Match>(async () => ok(outcome));
      const handlers = handlersFor(match);
      expect(await handlers.reported(reported, metadata, context)).toEqual(ok(undefined));
      expect(await handlers.received(received, metadata, context)).toEqual(ok(undefined));
      expect(match.mock.calls.map(([seed]) => seed)).toEqual([{ kind: "report", orderId: orderIdOf(1), paymentId: paymentIdOf(1) }, { kind: "wallet_payment", walletPaymentId: walletId(1) }]);
    }
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_match_evaluated", result: "confirmed", attempt: 2, candidateCount: 1, reportCount: 1 }), expect.any(String));
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/senderName|amount|code":"482/);
  } finally { info.mockRestore(); }
});

test("retries a persistence failure and fails any other error for good", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    const persistence = handlersFor(vi.fn<Match>(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" })));
    expect(await persistence.reported(reported, metadata, context)).toEqual(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down", retryable: true }));
    for (const code of ["INVALID_STORED_DATA", "PAYMENT_EXCEEDS_BALANCE"]) {
      const permanent = handlersFor(vi.fn<Match>(async () => err({ code, message: "no" } as never)));
      expect(await permanent.received(received, metadata, context)).toEqual(err({ code, message: "no", retryable: false }));
    }
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_match_failed", seed: "report", retryable: true, attempt: 2 }), expect.any(String));
  } finally { error.mockRestore(); }
});
