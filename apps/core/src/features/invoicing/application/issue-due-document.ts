import { err, ok } from "@shared/functional";
import type { OrderBilling } from "@shared/orders-billing";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentRequest, DocumentRequestSettlement } from "@core/src/features/orders/domain/document-request";
import type { NotIssuedReason, SaleDocumentId as NoticeSaleDocumentId, TeamNotice, TeamNoticeId } from "@core/src/features/orders/domain/team-notice";
import { documentFor, requestedKind } from "@core/src/features/invoicing/domain/automatic-document";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { SaleDocumentId, TaxDocumentKind, TaxSnapshot } from "@core/src/features/invoicing/domain/sale-document";
import { recordSaleDocument, type RecordSaleDocumentDeps } from "@core/src/features/invoicing/application/issue-sale-document";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { SaleDocumentStoreOps } from "@core/src/features/invoicing/application/sale-document-store";

export type IssueDueDocumentInput = Readonly<{ companyId: string; orderId: OrderId }>;

export type SkippedReason = "setting_off" | "has_document" | "zero_total";
export type IssueDueDocumentOutput =
  | Readonly<{ outcome: "issued"; saleDocumentId: SaleDocumentId }>
  | Readonly<{ outcome: "not_issued"; reason: NotIssuedReason }>
  | Readonly<{ outcome: "skipped"; reason: SkippedReason }>
  | Readonly<{ outcome: "waiting" | "nothing_due" | "will_retry" }>;

type Failure = Readonly<{ code: string; message: string }>;
export type OrderForAutomaticIssue = Readonly<{ order: OrderForSaleDocument; billing: OrderBilling | null; invoiceRequested: boolean; fullyPaid: boolean }>;

export type IssueDueDocumentDeps = RecordSaleDocumentDeps & Pick<SaleDocumentStoreOps, "findTaxSubmission"> & Readonly<{
  /** Whether this deployment can issue at all: invoicing on and the provider configured. */
  available: boolean;
  countryOf: (country: string) => InvoicingCountryRules | null;
  findCompanyCountry: () => Promise<Result<string | null, Failure>>;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, Failure>>;
  /** The issue transaction (lock 2000 ms, statement 3000 ms). */
  transaction: <T>(companyId: string, work: () => Promise<Result<T, Failure>>) => Promise<Result<T, Failure>>;
  /** Locks the order. */
  findOrderForAutomaticIssue: (orderId: OrderId) => Promise<Result<OrderForAutomaticIssue | null, Failure>>;
  lockDocumentRequest: (orderId: OrderId) => Promise<Result<DocumentRequest | null, Failure>>;
  settleDocumentRequest: (orderId: OrderId, settlement: DocumentRequestSettlement, at: Date) => Promise<Result<null, Failure>>;
  deferDocumentRequest: (orderId: OrderId, change: Readonly<{ firstFailedAt: Date; dueAt: Date }>) => Promise<Result<null, Failure>>;
  findAutomaticIssueSince: () => Promise<Result<Date | null, Failure>>;
  /** The same read, holding the setting until the commit. */
  lockAutomaticIssueSetting: () => Promise<Result<Date | null, Failure>>;
  insertShare: (saleDocumentId: SaleDocumentId) => Promise<Result<null, Failure>>;
  recordTeamNotice: (notice: TeamNotice) => Promise<Result<TeamNoticeId | null, Failure>>;
  publishTaxSubmissionQueued: (payload: Readonly<{ companyId: string; saleDocumentId: SaleDocumentId }>) => Promise<Result<unknown, Failure>>;
  publishTeamNoticeDue: (payload: Readonly<{ companyId: string; noticeId: TeamNoticeId }>) => Promise<Result<unknown, Failure>>;
  limits: Readonly<{ retrySeconds: number; giveUpSeconds: number }>;
  log: InvoicingLog;
}>;

/** What one transaction left behind, published and logged after its commit. */
type Settled = Readonly<{ output: IssueDueDocumentOutput; noticeId?: TeamNoticeId; document?: TaxSnapshot }>;
type Issuing = Readonly<{ rules: InvoicingCountryRules; profile: FiscalProfileView }>;
type Progress = { stage: string };

/**
 * Issues the document of a due request in one transaction that also closes the request, so a crash neither loses it nor repeats it.
 * Any technical failure rolls everything back and keeps the request due, until it gives up with a notice.
 */
export async function issueDueDocument(input: IssueDueDocumentInput, deps: IssueDueDocumentDeps): Promise<IssueDueDocumentOutput> {
  const started = deps.clock();
  const progress: Progress = { stage: "read_profile" };
  const settled = await attempt(input, progress, deps, async () => {
    const issuing = await readIssuing(input.companyId, deps);
    return issuing.success ? deps.transaction(input.companyId, () => settle(input, issuing.data, progress, deps)) : issuing;
  });
  if (!settled.success) return afterFailure(input, progress.stage, settled.error.code, deps);
  await announce(input, settled.data, started, deps);
  return settled.data.output;
}

/** A thrown error counts as a failed attempt too: without this the request would be tried forever and never give up. */
async function attempt<T>(input: IssueDueDocumentInput, progress: Progress, deps: IssueDueDocumentDeps, work: () => Promise<Result<T, Failure>>): Promise<Result<T, Failure>> {
  try {
    return await work();
  } catch (cause) {
    deps.log.error({ event: "automatic_issue_unexpected_error", companyId: input.companyId, orderId: input.orderId, stage: progress.stage, err: cause }, "automatic_issue_unexpected_error");
    return err({ code: "UNEXPECTED", message: "Unexpected error while issuing" });
  }
}

/** Read outside the transaction. Null when the business cannot issue. */
async function readIssuing(companyId: string, deps: IssueDueDocumentDeps): Promise<Result<Issuing | null, Failure>> {
  const country = await deps.findCompanyCountry();
  if (!country.success) return country;
  const rules = country.data === null ? null : deps.countryOf(country.data);
  if (!rules || !deps.available) return ok(null);
  const profile = await deps.findFiscalProfile(companyId, rules);
  if (!profile.success) return profile;
  return ok(profile.data?.connected ? { rules, profile: profile.data } : null);
}

async function settle(input: IssueDueDocumentInput, issuing: Issuing | null, progress: Progress, deps: IssueDueDocumentDeps): Promise<Result<Settled, Failure>> {
  const { companyId, orderId } = input;
  progress.stage = "lock";
  const found = await deps.findOrderForAutomaticIssue(orderId);
  if (!found.success) return found;
  const request = await deps.lockDocumentRequest(orderId);
  if (!request.success) return request;
  if (!found.data || request.data?.state !== "due") return ok({ output: { outcome: "nothing_due" } });

  progress.stage = "check_order";
  const { order, billing, invoiceRequested, fullyPaid } = found.data;
  const since = await deps.findAutomaticIssueSince();
  if (!since.success) return since;
  if (since.data === null) return close(orderId, { state: "skipped" }, { output: { outcome: "skipped", reason: "setting_off" } }, deps);
  if (!fullyPaid) return close(orderId, { state: "waiting" }, { output: { outcome: "waiting" } }, deps);
  const existing = await deps.findOrderTaxDocumentId(orderId);
  if (!existing.success) return existing;
  if (existing.data !== null) return skipForDocument(orderId, existing.data, deps);
  if (order.total.amount <= 0) return close(orderId, { state: "skipped" }, { output: { outcome: "skipped", reason: "zero_total" } }, deps);

  const facts = { billing, invoiceRequested, total: order.total };
  if (!issuing) return notIssued(orderId, requestedKind(facts), "invoicing_unavailable", deps);
  const chosen = documentFor(facts, issuing.rules);
  if (!chosen.success) return notIssued(orderId, requestedKind(facts), chosen.error.code, deps);

  progress.stage = "record";
  const saleDocumentId = request.data.id;
  const recorded = await recordSaleDocument({ saleDocumentId, orderId, kind: chosen.data.kind, buyer: chosen.data.buyer, expectedDigest: null,
    beforeNumber: async () => {
      const locked = await deps.lockAutomaticIssueSetting();
      // The failure is only passed on to roll back.
      return locked.success ? ok(locked.data !== null) : err({ code: "PERSISTENCE_UNAVAILABLE", message: locked.error.message });
    } }, { companyId }, issuing.profile, issuing.rules, deps);
  if (!recorded.success) return recorded;
  if (recorded.data.kind === "stopped") return close(orderId, { state: "skipped" }, { output: { outcome: "skipped", reason: "setting_off" } }, deps);
  if (recorded.data.kind !== "created") return err({ code: "DOCUMENT_ID_CONFLICT", message: "The request id already has a document" });

  progress.stage = "share";
  const shared = await deps.insertShare(saleDocumentId);
  if (!shared.success) return shared;
  return close(orderId, { state: "issued" }, { output: { outcome: "issued", saleDocumentId }, document: recorded.data.document }, deps);
}

async function close(orderId: OrderId, settlement: DocumentRequestSettlement, settled: Settled, deps: IssueDueDocumentDeps): Promise<Result<Settled, Failure>> {
  const saved = await deps.settleDocumentRequest(orderId, settlement, deps.clock());
  return saved.success ? ok(settled) : saved;
}

/** An order gets no second document. A rejected one is told to the team, once per document. */
async function skipForDocument(orderId: OrderId, saleDocumentId: SaleDocumentId, deps: IssueDueDocumentDeps): Promise<Result<Settled, Failure>> {
  const stored = await deps.findTaxSubmission(saleDocumentId);
  if (!stored.success) return stored;
  const skipped: IssueDueDocumentOutput = { outcome: "skipped", reason: "has_document" };
  if (stored.data?.submission.status !== "rejected") return close(orderId, { state: "skipped" }, { output: skipped }, deps);
  const notice = await deps.recordTeamNotice({ kind: "document_rejected", data: { saleDocumentId: saleDocumentId as string as NoticeSaleDocumentId },
    dedupeKey: `document_rejected:${saleDocumentId}`, orderId, messageId: null });
  if (!notice.success) return notice;
  return close(orderId, { state: "skipped" }, { output: skipped, noticeId: notice.data ?? undefined }, deps);
}

async function notIssued(orderId: OrderId, kind: TaxDocumentKind, reason: NotIssuedReason, deps: IssueDueDocumentDeps): Promise<Result<Settled, Failure>> {
  const notice = await deps.recordTeamNotice({ kind: "document_not_issued", data: { kind, reason }, dedupeKey: `document_not_issued:${orderId}`, orderId, messageId: null });
  if (!notice.success) return notice;
  return close(orderId, { state: "not_issued", reason, kind }, { output: { outcome: "not_issued", reason }, noticeId: notice.data ?? undefined }, deps);
}

/** In a transaction of its own: remembers the first failure and moves the due time, or gives up. */
async function afterFailure(input: IssueDueDocumentInput, stage: string, errorCode: string, deps: IssueDueDocumentDeps): Promise<IssueDueDocumentOutput> {
  const { companyId, orderId } = input;
  const recorded = await attempt(input, { stage: "record_failure" }, deps, () => deps.transaction(companyId, async (): Promise<Result<Settled & { firstFailedAt?: Date }, Failure>> => {
    const found = await deps.findOrderForAutomaticIssue(orderId);
    const request = await deps.lockDocumentRequest(orderId);
    if (!request.success) return request;
    if (request.data?.state !== "due") return ok({ output: { outcome: "nothing_due" } });
    const now = deps.clock();
    const firstFailedAt = request.data.firstFailedAt ?? now;
    if (now.getTime() - firstFailedAt.getTime() < deps.limits.giveUpSeconds * 1000) {
      const deferred = await deps.deferDocumentRequest(orderId, { firstFailedAt, dueAt: new Date(now.getTime() + deps.limits.retrySeconds * 1000) });
      return deferred.success ? ok({ output: { outcome: "will_retry" }, firstFailedAt }) : deferred;
    }
    // An order whose stored data cannot be read still ends with its notice. After a database error nothing is recorded here: the minute job tries again.
    const kind = found.success && found.data ? requestedKind(found.data) : "consumer";
    const gaveUp = await notIssued(orderId, kind, "failed", deps);
    return gaveUp.success ? ok({ ...gaveUp.data, firstFailedAt }) : gaveUp;
  }));
  if (!recorded.success) {
    deps.log.warn({ event: "automatic_issue_failed", companyId, orderId, stage, errorCode, firstFailedAt: null, gaveUp: false }, "automatic_issue_failed");
    return { outcome: "will_retry" };
  }
  const { output, noticeId, firstFailedAt } = recorded.data;
  if (output.outcome === "nothing_due") return output;
  const gaveUp = output.outcome === "not_issued";
  deps.log[gaveUp ? "error" : "warn"]({ event: "automatic_issue_failed", companyId, orderId, stage, errorCode, firstFailedAt: firstFailedAt?.toISOString(), gaveUp }, "automatic_issue_failed");
  await publishNotice(companyId, noticeId, deps);
  return output;
}

async function publishNotice(companyId: string, noticeId: TeamNoticeId | undefined, deps: IssueDueDocumentDeps): Promise<void> {
  if (!noticeId) return;
  const published = await deps.publishTeamNoticeDue({ companyId, noticeId });
  // The minute job sends the unsent notices.
  if (!published.success) deps.log.warn({ event: "team_notice_not_published", companyId, noticeId, errorCode: published.error.code }, "team_notice_not_published");
}

async function announce(input: IssueDueDocumentInput, settled: Settled, started: Date, deps: IssueDueDocumentDeps): Promise<void> {
  const { companyId, orderId } = input;
  const { output, document, noticeId } = settled;
  if (output.outcome === "nothing_due" || output.outcome === "will_retry") return;
  const durationMs = deps.clock().getTime() - started.getTime();
  const saleDocumentId = output.outcome === "issued" ? output.saleDocumentId : undefined;
  if (output.outcome === "issued" && document) {
    deps.log.info({ event: "sale_document_issued", companyId, orderId, saleDocumentId, kind: document.kind, series: document.series, number: document.number, durationMs, automatic: true },
      "sale_document_issued");
  }
  deps.log.info({ event: "automatic_issue_settled", companyId, orderId, saleDocumentId, outcome: output.outcome, reason: "reason" in output ? output.reason : undefined, durationMs },
    "automatic_issue_settled");
  if (saleDocumentId) {
    const published = await deps.publishTaxSubmissionQueued({ companyId, saleDocumentId });
    if (!published.success) deps.log.warn({ event: "tax_submission_delivery_not_published", companyId, saleDocumentId, errorCode: published.error.code }, "tax_submission_delivery_not_published");
  }
  await publishNotice(companyId, noticeId, deps);
}
