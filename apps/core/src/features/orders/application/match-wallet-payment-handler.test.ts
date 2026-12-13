import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { createMatchWalletPaymentHandlers, type MatchWalletPaymentHandlerDependencies } from "@core/src/features/orders/application/match-wallet-payment-handler";
import type { MatchOutcome, MatchResult } from "@core/src/features/orders/application/match-wallet-payment";
import { companyId, orderIdOf, paymentIdOf, walletId } from "@core/src/features/orders/application/wallet-match-fixtures";

const context = { signal: new AbortController().signal, attempt: 2 };
const metadata = { eventId: "e", occurredAt: "2026-12-07T10:43:00Z" };
const reported = { companyId, orderId: orderIdOf(1), paymentId: paymentIdOf(1) };
const received = { companyId, walletPaymentId: walletId(1) };
const counts = { paymentCount: 1, exactCount: 1, competitorCount: 0, reportCount: 1 };
const peruRules = { particles: new Set(["de"]) };
type Match = MatchWalletPaymentHandlerDependencies["match"];
type Dependencies = Partial<MatchWalletPaymentHandlerDependencies> & Pick<MatchWalletPaymentHandlerDependencies, "match">;
const handlersFor = (deps: Dependencies) => createMatchWalletPaymentHandlers({ withTenant: (_company, work) => work(), findNameRules: async () => ok(peruRules), pendingReportsWarn: 500, ...deps });
const resultOf = (outcomes: MatchOutcome[], extra: Partial<MatchResult> = {}): MatchResult => ({ outcomes, truncated: false, truncation: null, maxReportCount: 1, ...extra });
const ids = { orderId: orderIdOf(1), paymentId: paymentIdOf(1) };

test("seeds the match from the report or from the read payment and completes the job for every outcome", async () => {
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const outcomes: MatchOutcome[] = [
    { kind: "confirmed", ...ids, walletPaymentId: walletId(1), stockStatus: "deducted", paymentMethodAttached: false, ...counts },
    { kind: "amount_mismatch", ...ids, walletPaymentId: walletId(1), ...counts },
    ...(["not_eligible", "noticed", "no_buyer_name", "single_word_name", "no_name_rules", "no_name_match", "ambiguous", "competing", "notice_competing", "raced"] as const)
      .map((kind): MatchOutcome => ({ kind, orderId: null, paymentId: null, ...counts }))];
  try {
    for (const outcome of outcomes) {
      const match = vi.fn<Match>(async () => ok(resultOf([outcome])));
      const handlers = handlersFor({ match });
      expect(await handlers.reported(reported, metadata, context)).toEqual(ok(undefined));
      expect(await handlers.received(received, metadata, context)).toEqual(ok(undefined));
      expect(match.mock.calls.map(([seed]) => seed)).toEqual([{ kind: "report", orderId: orderIdOf(1), paymentId: paymentIdOf(1) }, { kind: "wallet_payment", walletPaymentId: walletId(1) }]);
      expect(match.mock.calls.map(([, , rules]) => rules)).toEqual([peruRules, peruRules]);
    }
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_match_evaluated", result: "confirmed", attempt: 2, paymentCount: 1, exactCount: 1, competitorCount: 0, reportCount: 1 }), expect.any(String));
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ result: "single_word_name", seed: "wallet_payment", walletPaymentId: walletId(1) }), expect.any(String));
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/senderName|buyerName|amount"|code":"482/);
  } finally { info.mockRestore(); }
});

test("logs one line per evaluated report of a read-payment seed and the truncation", async () => {
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  try {
    const outcome = (n: number): MatchOutcome => ({ kind: "amount_mismatch", orderId: orderIdOf(n), paymentId: paymentIdOf(n), walletPaymentId: walletId(1), ...counts });
    const handlers = handlersFor({ match: async () => ok(resultOf([outcome(1), outcome(2)], { truncated: true, truncation: { reason: "budget", evaluatedCount: 2, remainingCount: 3 } })) });
    expect(await handlers.received(received, metadata, context)).toEqual(ok(undefined));
    expect(info.mock.calls.filter(([fields]) => (fields as { event: string }).event === "wallet_payment_match_evaluated")).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_match_seed_truncated", walletPaymentId: walletId(1), evaluatedCount: 2, remainingCount: 3, reason: "budget" }), expect.any(String));
  } finally { info.mockRestore(); warn.mockRestore(); }
});

test("a failed company-country read is retried as PERSISTENCE_UNAVAILABLE and never answers no_name_rules", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    const match = vi.fn<Match>(async () => ok(resultOf([])));
    const handlers = handlersFor({ match, findNameRules: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(await handlers.reported(reported, metadata, context)).toEqual(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down", retryable: true }));
    expect(match).not.toHaveBeenCalled();
  } finally { error.mockRestore(); }
});

test("logs wallet_match_pending_reports_high once per job above the threshold", async () => {
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  try {
    const outcome: MatchOutcome = { kind: "competing", ...ids, ...counts };
    const handlers = handlersFor({ match: async () => ok(resultOf([outcome, outcome, outcome], { maxReportCount: 501 })) });
    await handlers.received(received, metadata, context);
    const high = warn.mock.calls.filter(([fields]) => (fields as { event: string }).event === "wallet_match_pending_reports_high");
    expect(high).toHaveLength(1);
    expect(high[0][0]).toMatchObject({ companyId, reportCount: 501, threshold: 500 });
    warn.mockClear();
    await handlersFor({ match: async () => ok(resultOf([outcome], { maxReportCount: 500 })) }).received(received, metadata, context);
    expect(warn).not.toHaveBeenCalled();
  } finally { info.mockRestore(); warn.mockRestore(); }
});

test("retries a persistence failure and fails any other error for good", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  try {
    const persistence = handlersFor({ match: vi.fn<Match>(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" })) });
    expect(await persistence.reported(reported, metadata, context)).toEqual(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down", retryable: true }));
    for (const code of ["INVALID_STORED_DATA", "PAYMENT_EXCEEDS_BALANCE", "WALLET_PAYMENT_KEY_MISSING"]) {
      const permanent = handlersFor({ match: vi.fn<Match>(async () => err({ code, message: "no" } as never)) });
      expect(await permanent.received(received, metadata, context)).toEqual(err({ code, message: "no", retryable: false }));
    }
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "wallet_payment_match_failed", seed: "report", retryable: true, attempt: 2 }), expect.any(String));
  } finally { error.mockRestore(); }
});
