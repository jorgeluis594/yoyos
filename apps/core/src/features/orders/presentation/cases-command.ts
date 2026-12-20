import { z } from "zod";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ReportScreenshotCasesInput } from "@core/src/features/orders/application/report-screenshot-cases";
import type { ScreenshotCaseSummary } from "@core/src/features/orders/domain/screenshot-case";
import { readerNameOf, type TraceReader } from "@core/src/features/orders/presentation/trace-reader-token";

const argumentsSchema = z.strictObject({ since: z.iso.date(), until: z.iso.date(), company: z.uuid().optional() });

export type CasesCommand = Readonly<{
  args: readonly string[];
  readers: readonly TraceReader[];
  osUser: string;
  /** Asked for only after the arguments are valid; the token never comes from argv or env. */
  token: () => Promise<string | null>;
  report: (input: ReportScreenshotCasesInput) => Promise<Result<ScreenshotCaseSummary, Readonly<{ code?: string; message: string }>>>;
  print: (text: string) => void;
  fail: (text: string) => void;
}>;

function parseArguments(args: readonly string[]): ReportScreenshotCasesInput | null {
  const values: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    if (!flag?.startsWith("--") || args[index + 1] === undefined) return null;
    values[flag.slice(2)] = args[index + 1]!;
  }
  const parsed = argumentsSchema.safeParse(values);
  return parsed.success ? { since: new Date(`${parsed.data.since}T00:00:00Z`), until: new Date(`${parsed.data.until}T00:00:00Z`), companyId: parsed.data.company ?? null } : null;
}

/** Exit codes: 0 reported, 1 refused or failed (nothing printed), 2 bad usage. The report holds counts only, so the read is logged but not audited; the company is never logged. */
export async function runCasesReport(command: CasesCommand): Promise<number> {
  const window = parseArguments(command.args);
  if (!window) { command.fail("Usage: cases:report --since <YYYY-MM-DD> --until <YYYY-MM-DD> [--company <uuid>] (until is exclusive, at most 366 days); the token comes from standard input"); return 2; }
  const token = await command.token();
  const readerName = token === null ? null : readerNameOf(command.readers, token);
  if (readerName === null) {
    log.warn({ event: "screenshot_cases_report_refused", osUser: command.osUser, reason: token === null ? "missing_token" : "unknown_token" }, "Screenshot case report refused");
    command.fail(token === null ? "A reader token is required on standard input" : "Unknown reader token");
    return 1;
  }
  const result = await command.report(window);
  if (!result.success) { command.fail(`Unable to report the screenshot cases: ${result.error.code ?? "UNKNOWN"}`); return 1; }
  log.info({ event: "screenshot_cases_reported", reader: readerName, since: window.since, until: window.until, scope: window.companyId === null ? "all" : "company", cases: result.data.screenshots }, "Screenshot cases reported");
  command.print(`${JSON.stringify(result.data, null, 2)}\n`);
  return 0;
}
