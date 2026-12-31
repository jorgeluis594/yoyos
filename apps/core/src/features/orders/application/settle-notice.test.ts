import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { settleNotice, type SettleNoticeDependencies } from "@core/src/features/orders/application/settle-notice";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision, ReplyNotice } from "@core/src/features/orders/domain/notice-decision";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

const messageId = "m1" as ChatMessageId;
const orderId = "order-1" as OrderId;
const changed: ChatMessageOutcomes = [{ kind: "changed_after_link", orderId }];
const told = (others: ReplyNotice[]): NoticeDecision => ({ kind: "outcomes", positions: [0], others });

type State = { outcomes: ChatMessageOutcomes; decision: NoticeDecision | null; noticeSentAt: Date | null };

function harness(state: Partial<State> = {}, armed = true) {
  const deps = {
    findNoticeState: vi.fn<SettleNoticeDependencies["findNoticeState"]>(async () => ok({ outcomes: changed, decision: { kind: "undecided" } as NoticeDecision, noticeSentAt: null, ...state })),
    findLinkNoticeArming: vi.fn(async () => ok(armed)),
    saveNoticeDecision: vi.fn<SettleNoticeDependencies["saveNoticeDecision"]>(async () => ok(null)),
    markLinkChangeNotice: vi.fn(async () => ok(null)),
  };
  const settle = async (decision: NoticeDecision) => expect(await settleNotice(messageId, decision, deps)).toEqual(ok(null));
  return { deps, settle, saved: () => deps.saveNoticeDecision.mock.calls[0]?.[1] };
}

describe("a change another message already told", () => {
  test.each(["payment_reported", "needs_answer", "lower_price"] as const)("keeps the notice of %s behind it", async (kind) => {
    const h = harness({}, false);
    await h.settle(told([{ kind }]));
    expect(h.saved()).toEqual({ kind: "reply", notice: { kind }, alsoWrote: false });
    expect(h.deps.markLinkChangeNotice).not.toHaveBeenCalled();
  });

  test("gives no notice when nothing else applied", async () => {
    const h = harness({}, false);
    await h.settle(told([]));
    expect(h.saved()).toEqual({ kind: "none" });
  });
});

test("the change nobody told closes the link cycle", async () => {
  const h = harness();
  await h.settle(told([]));
  expect(h.saved()).toEqual(told([]));
  expect(h.deps.markLinkChangeNotice).toHaveBeenCalledWith(orderId, messageId);
});

describe("a notice already sent", () => {
  const sent = { decision: told([]), noticeSentAt: new Date() };

  test("keeps its decision when the reply answered everything", async () => {
    const h = harness(sent);
    await h.settle({ kind: "none" });
    expect(h.deps.saveNoticeDecision).not.toHaveBeenCalled();
  });

  test("gives way to the notice of a reply that failed, which is sent again", async () => {
    const h = harness(sent);
    await h.settle({ kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false });
    expect(h.deps.saveNoticeDecision).toHaveBeenCalledWith(messageId, { kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false }, true);
  });
});

test("the same decision twice writes nothing, so the change keeps its own mark", async () => {
  const h = harness({ decision: told([]) }, false);
  await h.settle(told([]));
  expect(h.deps.saveNoticeDecision).not.toHaveBeenCalled();
  expect(h.deps.findLinkNoticeArming).not.toHaveBeenCalled();
});

test("an undecided message is settled with nothing to send again", async () => {
  const h = harness();
  await h.settle({ kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false });
  expect(h.deps.saveNoticeDecision.mock.calls[0]?.[2]).toBe(false);
});
