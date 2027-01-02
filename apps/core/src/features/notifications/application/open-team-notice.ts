import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

type Failure = Readonly<{ code: string; message: string }>;

export type OpenTeamNoticeDependencies = Readonly<{
  /** Null when the company has no such notice. */
  findNotice: (noticeId: string) => Promise<Result<Readonly<{ content: Readonly<{ kind: string }>; orderId: string | null }> | null, Failure>>;
}>;

export type TeamNoticeTarget = Readonly<{ kind: "order"; orderId: string }>;

/** The kinds that open their order. A kind without a target here is not supported. */
const orderKinds: ReadonlySet<string> = new Set(["document_not_issued", "document_rejected", "document_to_send"]);

/** Where a tapped team notice opens. */
export async function openTeamNotice(noticeId: string, deps: OpenTeamNoticeDependencies): Promise<Result<TeamNoticeTarget, Failure>> {
  const found = await deps.findNotice(noticeId);
  if (!found.success) return found;
  const notice = found.data;
  if (!notice) return err({ code: "NOTICE_NOT_FOUND", message: "Notice not found" });
  if (!orderKinds.has(notice.content.kind) || !notice.orderId) return err({ code: "NOTICE_NOT_SUPPORTED", message: "This notice has no target" });
  return ok({ kind: "order", orderId: notice.orderId });
}
