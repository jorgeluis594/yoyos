import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { QueuedReceipt, ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { CheckReceiptError, CheckSummary, ClaimedReceipt } from "@core/src/features/invoicing/application/check-receipt";
import type { SendQueuedReceiptError } from "@core/src/features/invoicing/application/send-queued-receipt";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type ChecksRunOutput = Readonly<{
  pass: number; companies: number; checked: number; sent: number; resolved: number; inconclusive: number; deferredLocked: number; failedCompanies: number;
  budgetExhausted: boolean; listCompaniesMs: number; durationMs: number;
}>;

export type RunDueReceiptChecksDependencies = Readonly<{
  /** Definer function: company ids with `nextCheckAt <= now` and no live claim; one statement. */
  listCompaniesWithDueChecks: (now: Date) => Promise<Result<readonly CompanyId[], PersistenceUnavailable>>;
  /** Under the company's RLS, one statement: claims the earliest due, unclaimed receipt (`FOR UPDATE SKIP LOCKED` inside) and returns it without `document`. */
  claimNextDueReceipt: (companyId: CompanyId, now: Date, leaseUntil: Date) => Promise<Result<ClaimedReceipt | null, PersistenceUnavailable | InvalidStoredData>>;
  checkClaimed: (companyId: CompanyId, receipt: ClaimedReceipt, signal: AbortSignal) => Promise<Result<CheckSummary, CheckReceiptError>>;
  /** Sends a claimed `queued` receipt (the scheduled trigger). Claimed rows of any other status go to `checkClaimed`. */
  sendClaimed: (companyId: CompanyId, receipt: QueuedReceipt, signal: AbortSignal) => Promise<Result<CheckSummary, SendQueuedReceiptError>>;
  /** Releases a claim and makes the receipt due at `at`, for a send the run has no time left to make. */
  releaseClaimed: (companyId: CompanyId, receiptId: ReceiptId, at: Date) => Promise<Result<null, PersistenceUnavailable>>;
  /** Increases by one on every run of this worker; the company that goes first rotates with it. */
  passSequence: () => number;
  /** `startCutoffMs`: no claim starts after it. `hardEndMs`: every external deadline ends by it. `perCompanyPerRound`: checks one company gets in one round. `sendTimeoutMs`: a send starts only with at least this much left before `hardEndMs`. */
  budget: Readonly<{ startCutoffMs: number; hardEndMs: number; perCompanyPerRound: number; sendTimeoutMs: number }>;
  claimLeaseMs?: number;
  signalAfter: (ms: number) => AbortSignal;
  log: InvoicingLog;
  clock: () => Date;
}>;

const defaultLeaseMs = 120_000;

/**
 * One run of the scheduled check job (section 5.6). Companies are rotated, each gets a few claims per round, and a company with nothing due leaves the run.
 * The checks are sequential; the run stops starting work at the cutoff or when the job's `signal` aborts.
 */
export async function runDueReceiptChecks(signal: AbortSignal, deps: RunDueReceiptChecksDependencies): Promise<Result<ChecksRunOutput, PersistenceUnavailable>> {
  const started = deps.clock().getTime();
  const elapsed = () => deps.clock().getTime() - started;
  const pass = deps.passSequence();
  const listed = await deps.listCompaniesWithDueChecks(deps.clock());
  const listCompaniesMs = elapsed();
  if (!listed.success) {
    deps.log.error({ event: "electronic_receipt_checks_run_failed", stage: "list_companies", errorCode: listed.error.code }, "electronic_receipt_checks_run_failed");
    return err(listed.error);
  }
  const companies = listed.data;
  const counts = { checked: 0, sent: 0, resolved: 0, inconclusive: 0, deferredLocked: 0, failedCompanies: 0 };
  let budgetExhausted = false;
  const canStart = (): boolean => {
    if (signal.aborted || elapsed() >= deps.budget.startCutoffMs) { budgetExhausted = true; return false; }
    return true;
  };

  /** Up to `perCompanyPerRound` checks of one company; true when it used its whole share (it may have more). */
  const serve = async (companyId: CompanyId): Promise<boolean> => {
    let served = 0;
    try {
      while (served < deps.budget.perCompanyPerRound) {
        if (!canStart()) return false;
        const claimedAt = deps.clock();
        const claimed = await deps.claimNextDueReceipt(companyId, claimedAt, new Date(claimedAt.getTime() + (deps.claimLeaseMs ?? defaultLeaseMs)));
        if (!claimed.success) { counts.failedCompanies += 1; return false; }
        if (claimed.data === null) return false;
        served += 1;
        const checkSignal = AbortSignal.any([signal, deps.signalAfter(Math.max(1, deps.budget.hardEndMs - elapsed()))]);
        const receipt = claimed.data;
        if (receipt.status === "queued") {
          // A send cut short by the run's hard end may already have reached the provider and would leave the document «sin confirmar» for no reason: it waits for the next run.
          if (deps.budget.hardEndMs - elapsed() < deps.budget.sendTimeoutMs) {
            await deps.releaseClaimed(companyId, receipt.id, deps.clock());
            budgetExhausted = true;
            return false;
          }
          counts.sent += 1;
          record(await deps.sendClaimed(companyId, receipt, checkSignal), counts);
        } else {
          record(await deps.checkClaimed(companyId, receipt, checkSignal), counts);
        }
      }
    } catch (cause) {
      counts.failedCompanies += 1;
      deps.log.error({ event: "electronic_receipt_checks_run_failed", stage: "check", companyId, errorCode: "UNEXPECTED", err: cause }, "electronic_receipt_checks_run_failed");
      return false;
    }
    return true;
  };

  const rotation = companies.length === 0 ? 0 : pass % companies.length;
  let active: readonly CompanyId[] = [...companies.slice(rotation), ...companies.slice(0, rotation)];
  while (active.length > 0 && !budgetExhausted) {
    const filled: CompanyId[] = [];
    for (const companyId of active) {
      if (!canStart()) break;
      if (await serve(companyId)) filled.push(companyId);
    }
    active = filled;
  }

  const output: ChecksRunOutput = { pass, companies: companies.length, ...counts, budgetExhausted, listCompaniesMs, durationMs: elapsed() };
  const level = budgetExhausted || output.durationMs > 50_000 ? "warn" : "info";
  deps.log[level]({ event: "electronic_receipt_checks_run", ...output }, "electronic_receipt_checks_run");
  return ok(output);
}

function record(result: Result<CheckSummary, CheckReceiptError | SendQueuedReceiptError>, counts: { checked: number; resolved: number; inconclusive: number; deferredLocked: number }): void {
  counts.checked += 1;
  if (result.success) {
    if (result.data.kind === "resolved") counts.resolved += 1;
    if (result.data.kind === "deferred") counts.deferredLocked += 1;
    return;
  }
  if (result.error.code !== "NOTHING_TO_CHECK" && result.error.code !== "CHECK_IN_PROGRESS") counts.inconclusive += 1;
}
