import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { DocumentRequest } from "@core/src/features/orders/domain/document-request";
import type { SaleDocumentId as NoticeSaleDocumentId, TeamNotice, TeamNoticeId } from "@core/src/features/orders/domain/team-notice";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { InvalidStoredData, PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

type Failure = PersistenceUnavailable | InvalidStoredData;

export type NoteVerdictDeps = Readonly<{
  findAutomaticIssueSince: () => Promise<Result<Date | null, Failure>>;
  findDocumentRequest: (orderId: OrderId) => Promise<Result<DocumentRequest | null, Failure>>;
  findDocumentShare: (saleDocumentId: SaleDocumentId) => Promise<Result<Readonly<{ handedOverAt: Date | null }> | null, Failure>>;
  recordTeamNotice: (notice: TeamNotice) => Promise<Result<TeamNoticeId | null, Failure>>;
  publishTeamNoticeDue: (payload: Readonly<{ companyId: string; noticeId: TeamNoticeId }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  afterCommit: (observe: () => void) => void;
  log: InvoicingLog;
}>;

/** Called inside the transaction that saves a verdict, so the notice exists exactly when the verdict does. */
export type NoteVerdict = (before: TaxSubmission, after: TaxSubmission) => Promise<Result<null, Failure>>;

export async function noteVerdict(before: TaxSubmission, after: TaxSubmission, deps: NoteVerdictDeps): Promise<Result<null, Failure>> {
  if (before.status === after.status) return ok(null);
  const notice = await noticeOf(after, deps);
  if (!notice.success) return notice;
  if (!notice.data) return ok(null);
  const recorded = await deps.recordTeamNotice(notice.data);
  if (!recorded.success) return recorded;
  const noticeId = recorded.data;
  if (noticeId !== null) deps.afterCommit(() => { void publish(after.companyId, noticeId, deps); });
  return ok(null);
}

/** What the team is told about a verdict, if anything. */
async function noticeOf(after: TaxSubmission, deps: NoteVerdictDeps): Promise<Result<TeamNotice | null, Failure>> {
  const { saleDocumentId, document: { orderId } } = after;
  const about = { data: { saleDocumentId: saleDocumentId as string as NoticeSaleDocumentId }, orderId, messageId: null };
  if (after.status === "rejected") {
    const since = await deps.findAutomaticIssueSince();
    if (!since.success) return since;
    return ok(since.data === null ? null : { ...about, kind: "document_rejected", dedupeKey: `document_rejected:${saleDocumentId}` });
  }
  if (after.status !== "issued") return ok(null);
  // The seller sends it only when Yoyos issued it by itself and nobody was on a screen.
  const request = await deps.findDocumentRequest(orderId);
  if (!request.success) return request;
  if (!request.data || request.data.attended || (request.data.id as string) !== saleDocumentId) return ok(null);
  const share = await deps.findDocumentShare(saleDocumentId);
  if (!share.success) return share;
  if (!share.data || share.data.handedOverAt !== null) return ok(null);
  return ok({ ...about, kind: "document_to_send", dedupeKey: `document_to_send:${saleDocumentId}` });
}

async function publish(companyId: string, noticeId: TeamNoticeId, deps: NoteVerdictDeps): Promise<void> {
  const published = await deps.publishTeamNoticeDue({ companyId, noticeId });
  // The minute job sends the unsent notices.
  if (!published.success) deps.log.warn({ event: "team_notice_not_published", companyId, noticeId, errorCode: published.error.code }, "team_notice_not_published");
}
