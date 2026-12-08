import { z } from "zod";

type Env = Readonly<Record<string, string | undefined>>;
export type WalletMatchLimits = Readonly<{ seedReports: number; seedBudgetMs: number; pendingReportsWarn: number }>;

const schema = z.object({
  WALLET_MATCH_SEED_MAX_REPORTS: z.coerce.number().int().min(1).default(20),
  /** Below the 30 s job expiry, leaving room for one more evaluation within its 5 s transaction limit. */
  WALLET_MATCH_SEED_BUDGET_MS: z.coerce.number().int().min(1).default(20_000),
  WALLET_MATCH_PENDING_REPORTS_WARN: z.coerce.number().int().min(1).default(500),
});

/** Bounds of the read-payment seed and the pending-reports warning threshold. An invalid value fails at startup; an empty one counts as unset. */
export function readWalletMatchLimits(env: Env): WalletMatchLimits {
  const parsed = schema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  return { seedReports: parsed.WALLET_MATCH_SEED_MAX_REPORTS, seedBudgetMs: parsed.WALLET_MATCH_SEED_BUDGET_MS, pendingReportsWarn: parsed.WALLET_MATCH_PENDING_REPORTS_WARN };
}
