import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { summarizeScreenshotCases, type ScreenshotCaseSummary, type ScreenshotCountRow } from "@core/src/features/orders/domain/screenshot-case";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type ReportTimeout = Readonly<{ code: "REPORT_TIMEOUT"; message: string }>;
type InvalidPeriod = Readonly<{ code: "INVALID_PERIOD"; message: string }>;

export type ReportScreenshotCasesInput = Readonly<{ since: Date; until: Date; companyId: string | null }>;
export type ReportScreenshotCasesDependencies = Readonly<{
  /** Reads through the SECURITY DEFINER aggregate, with its own statement timeout. */
  countScreenshotCases: (since: Date, until: Date, companyId: string | null) => Promise<Result<readonly ScreenshotCountRow[], PersistenceError | ReportTimeout>>;
}>;

const maxWindowMs = 366 * 24 * 60 * 60 * 1000;

/** Counts only, for one company or for all; `until` is exclusive and the period at most 366 days. */
export async function reportScreenshotCases(input: ReportScreenshotCasesInput, deps: ReportScreenshotCasesDependencies):
  Promise<Result<ScreenshotCaseSummary, PersistenceError | ReportTimeout | InvalidPeriod>> {
  const span = input.until.getTime() - input.since.getTime();
  if (!(span > 0) || span > maxWindowMs) return err({ code: "INVALID_PERIOD", message: "The period must be positive and at most 366 days" });
  const counted = await deps.countScreenshotCases(input.since, input.until, input.companyId);
  return counted.success ? ok(summarizeScreenshotCases(counted.data)) : counted;
}
