import { expect, test } from "vitest";
import { readWalletMatchLimits } from "@core/src/features/orders/infrastructure/wallet-match-env";

test("defaults the seed bounds and the pending-reports threshold and reads the overrides", () => {
  expect(readWalletMatchLimits({})).toEqual({ seedReports: 20, seedBudgetMs: 20_000, pendingReportsWarn: 500 });
  expect(readWalletMatchLimits({ WALLET_MATCH_SEED_MAX_REPORTS: "" })).toMatchObject({ seedReports: 20 });
  expect(readWalletMatchLimits({ WALLET_MATCH_SEED_MAX_REPORTS: "5", WALLET_MATCH_SEED_BUDGET_MS: "10000", WALLET_MATCH_PENDING_REPORTS_WARN: "50" }))
    .toEqual({ seedReports: 5, seedBudgetMs: 10_000, pendingReportsWarn: 50 });
});

test("rejects a bound that is not a positive integer", () => {
  expect(() => readWalletMatchLimits({ WALLET_MATCH_SEED_MAX_REPORTS: "0" })).toThrow();
  expect(() => readWalletMatchLimits({ WALLET_MATCH_SEED_BUDGET_MS: "soon" })).toThrow();
});
