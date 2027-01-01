import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { applyMessageStatus, type ApplyMessageStatusDependencies } from "@core/src/features/automatic-replies/application/apply-message-status";
import type { ReplyRecord } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";

const startedAt = new Date("2027-01-10T12:00:00Z");
const record = (status: ReplyStatus, sendStartedAt: Date | null = startedAt) =>
  ({ id: "reply-1", contactId: "contact-1", status, sendStartedAt, purpose: null }) as unknown as ReplyRecord;

function setup(found: ReplyRecord | null, delivered = false) {
  const deps = {
    lockContact: vi.fn(async () => ok(null)),
    settleReply: vi.fn(async () => ok(true)),
    clock: () => new Date("2027-01-10T12:01:00Z"),
    findReplyOfStatus: vi.fn(async () => ok(found && { reply: found, delivered })),
    markReceipt: vi.fn(async () => ok(null)),
    failReply: vi.fn(async () => ok({ orderId: null, messageId: null, closing: false })),
    recordTeamNotice: vi.fn(async () => ok(null)),
  } satisfies ApplyMessageStatusDependencies;
  const failed = vi.fn(async () => ok("refused" as const));
  const base = { externalNumberId: "700", externalMessageId: "wamid.1", reference: "reply-1", at: startedAt };
  return { deps, failed, base };
}
const sent: ReplyStatus = { kind: "sent", at: startedAt, externalMessageId: "wamid.1" };

test("a delivery confirms a doubtful message and dates its receipt", async () => {
  const { deps, failed, base } = setup(record({ kind: "in_doubt" }));
  expect(await applyMessageStatus({ ...base, kind: "delivered" }, failed, deps)).toEqual(ok("applied"));
  expect(deps.settleReply).toHaveBeenCalledWith("reply-1", { state: "in_doubt", sendStartedAt: startedAt }, expect.objectContaining({ kind: "sent" }), expect.any(Date));
  expect(deps.markReceipt).toHaveBeenCalledWith("reply-1", "delivered", startedAt);
});

test("a failure gives the message back, fails it and tells the team", async () => {
  const { deps, failed, base } = setup(record(sent));
  expect(await applyMessageStatus({ ...base, kind: "failed", failure: "other", providerErrorCode: "1" }, failed, deps)).toEqual(ok("applied"));
  expect(failed).toHaveBeenCalledWith(startedAt);
  expect(deps.failReply).toHaveBeenCalledWith("reply-1", "sent", "refused", expect.any(Date));
  expect(deps.recordTeamNotice).toHaveBeenCalledWith(expect.objectContaining({ kind: "message_not_sent", dedupeKey: "not_sent:reply-1" }));
});

test("a failure after the delivery, of a settled message or of an unknown one changes nothing", async () => {
  for (const [found, delivered] of [[record(sent), true], [record({ kind: "not_sent", reason: "refused" }), false], [null, false]] as const) {
    const { deps, failed, base } = setup(found, delivered);
    expect(await applyMessageStatus({ ...base, kind: "failed", failure: "other", providerErrorCode: null }, failed, deps)).toEqual(ok("ignored"));
    expect(failed).not.toHaveBeenCalled();
    expect(deps.failReply).not.toHaveBeenCalled();
  }
});

test("a message whose send is out is not ready yet", async () => {
  const { deps, failed, base } = setup(record({ kind: "saved", sendStartedAt: startedAt }));
  expect(await applyMessageStatus({ ...base, kind: "sent" }, failed, deps)).toEqual(ok("not_ready"));
});
