import { log } from "@core/src/shared/infrastructure/logger";
import { afterTransactionCommit, withinSavepoint } from "@core/src/shared/infrastructure/persistance";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import { recordTeamNotice } from "@core/src/features/automatic-replies/team-notice-composition";
import { noteVerdict, type NoteVerdict, type NoteVerdictDeps } from "@core/src/features/invoicing/application/note-verdict";
import { findDocumentShare } from "@core/src/features/invoicing/infrastructure/document-share-repository";

// Imports neither the event bus nor the orders wiring: the caller injects both.

/** What a verdict asks the orders. The orders wiring supplies it. */
export type VerdictOrders = Readonly<{
  automaticIssue: Readonly<{ findSince: NoteVerdictDeps["findAutomaticIssueSince"] }>;
  documentRequests: Pick<NoteVerdictDeps, "findDocumentRequest">;
}>;
export type PublishTeamNoticeDue = (name: "team_notice_due", payload: AppEvents["team_notice_due"]) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;

export const createNoteVerdict = (orders: VerdictOrders, publish: PublishTeamNoticeDue): NoteVerdict => {
  const deps: NoteVerdictDeps = {
    findAutomaticIssueSince: orders.automaticIssue.findSince, findDocumentRequest: orders.documentRequests.findDocumentRequest, findDocumentShare, recordTeamNotice,
    publishTeamNoticeDue: ({ companyId, noticeId }) => publish("team_notice_due", { companyId: companyId as CompanyId, noticeId }),
    // The verdict's transaction allows 1000 ms per statement and 3000 ms in all: the notice's three statements leave it time to commit.
    contain: (work) => withinSavepoint(work, { limitMs: (elapsedMs, timeoutMs) => Math.min(1000, (timeoutMs - 500 - elapsedMs) / 3) }),
    afterCommit: afterTransactionCommit, log,
  };
  return (before, after) => noteVerdict(before, after, deps);
};
