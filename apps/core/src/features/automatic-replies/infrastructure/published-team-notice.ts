import { err } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { afterTransactionCommit, getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { recordTeamNotice as storeTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import type { PublishTeamNoticeDue, TeamNoticeDue } from "@core/src/features/orders/application/events";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

/** The event takes the notice's id. A failure never raises: what was decided stands and the minute job brings the notice back. */
export const publishTeamNoticeDue: PublishTeamNoticeDue = async (payload) => {
  const failed = (detail: Readonly<{ errorCode: string; err?: unknown }>) =>
    log.error({ event: "team_notice_due_publish_failed", companyId: payload.companyId, noticeId: payload.noticeId, ...detail }, "team_notice_due_publish_failed");
  try {
    // Loaded when used: the event bus builds the handlers, which record notices.
    const { applicationEventBus } = await import("@core/src/composition/event-bus");
    const published = await applicationEventBus().provider.publish("team_notice_due", payload, { eventId: payload.noticeId, occurredAt: new Date().toISOString() });
    if (!published.success) failed({ errorCode: published.error.code });
    return published;
  } catch (cause) {
    failed({ errorCode: "EVENT_BUS_UNAVAILABLE", err: cause });
    return err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "Event publication failed" });
  }
};

/** Records a notice and publishes it once its transaction commits. A repeated `dedupeKey` publishes nothing. */
export async function recordTeamNotice(notice: TeamNotice): ReturnType<typeof storeTeamNotice> {
  const recorded = await storeTeamNotice(notice);
  if (recorded.success && recorded.data) {
    const payload: TeamNoticeDue = { companyId: getCompanyId() as TeamNoticeDue["companyId"], noticeId: recorded.data };
    await afterTransactionCommit(async () => { await publishTeamNoticeDue(payload); });
  }
  return recorded;
}
