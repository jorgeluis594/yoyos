import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AdvanceFailure } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import { dueChatsPerCompany, replyRedeliveryMs } from "@core/src/features/automatic-replies/application/policy";
import type { Logger } from "@core/src/features/automatic-replies/application/reply-log";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { TeamNoticeId } from "@core/src/features/orders/domain/team-notice";

export type RepublishDueRepliesDependencies = Readonly<{
  /** Company ids only, read outside any company. */
  listCompaniesWithDueTurns: (now: Date) => Promise<Result<readonly CompanyId[], AdvanceFailure>>;
  withTenant: <T>(companyId: CompanyId, work: () => Promise<T>) => Promise<T>;
  /** Moves the due time of up to `limit` chats ahead and answers them. */
  takeDueChats: (now: Date, later: Date, limit: number) => Promise<Result<readonly ChatId[], AdvanceFailure>>;
  /** The chats of up to `limit` due order takings. */
  takeDueTakings: (now: Date, later: Date, limit: number) => Promise<Result<readonly ChatId[], AdvanceFailure>>;
  publishReplyDue: (payload: Readonly<{ companyId: CompanyId; chatId: ChatId }>) => Promise<Result<unknown, AdvanceFailure>>;
  /** The notices to the team written before `createdBefore` and still unsent, oldest first. */
  findUnsentTeamNotices: (createdBefore: Date, limit: number) => Promise<Result<readonly TeamNoticeId[], AdvanceFailure>>;
  publishTeamNoticeDue: (payload: Readonly<{ companyId: CompanyId; noticeId: TeamNoticeId }>) => Promise<Result<unknown, AdvanceFailure>>;
  clock: () => Date;
  log: Logger;
}>;

/** A notice is published when it is written: only one still unsent this much later was lost. Initial values, adjustable. */
const unsentNoticeAfterMs = 60_000;
const unsentNoticesPerCompany = 50;

/** The minute job: a pause that ended, a lost event and a changed setting all reach the chat here, and so does a notice to the team nobody sent. A company that fails does not stop the others. */
export async function republishDueReplies(signal: AbortSignal, deps: RepublishDueRepliesDependencies): Promise<Result<null, AdvanceFailure>> {
  const started = deps.clock().getTime();
  const listed = await deps.listCompaniesWithDueTurns(deps.clock());
  if (!listed.success) return listed;
  let published = 0;
  let notices = 0;
  let failedCompanies = 0;
  for (const companyId of listed.data) {
    if (signal.aborted) break;
    const served = await deps.withTenant(companyId, async (): Promise<boolean> => {
      const now = deps.clock();
      const later = new Date(now.getTime() + replyRedeliveryMs);
      const chats = await deps.takeDueChats(now, later, dueChatsPerCompany);
      const takings = await deps.takeDueTakings(now, later, dueChatsPerCompany);
      let complete = chats.success && takings.success;
      for (const chatId of new Set([...(chats.success ? chats.data : []), ...(takings.success ? takings.data : [])])) {
        const sent = await deps.publishReplyDue({ companyId, chatId });
        if (sent.success) published += 1; else complete = false;
      }
      const unsent = await deps.findUnsentTeamNotices(new Date(now.getTime() - unsentNoticeAfterMs), unsentNoticesPerCompany);
      if (!unsent.success) return false;
      for (const noticeId of unsent.data) {
        const sent = await deps.publishTeamNoticeDue({ companyId, noticeId });
        if (sent.success) notices += 1; else complete = false;
      }
      return complete;
    });
    if (!served) failedCompanies += 1;
  }
  if (listed.data.length > 0) deps.log.info({ event: "buyer_replies_due_run", companies: listed.data.length, published, notices, failedCompanies,
    durationMs: deps.clock().getTime() - started }, "buyer_replies_due_run");
  return failedCompanies > 0 ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "Some due replies could not be published" }) : ok(null);
}
