import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { settleNotice, type SettleNoticeDependencies } from "@core/src/features/orders/application/settle-notice";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision, ReplyNotice } from "@core/src/features/orders/domain/notice-decision";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { isChangeNoticeArmed } from "@core/src/features/orders/domain/change-notice";
import { confirmedPayment, paidOrder } from "@core/src/features/orders/domain/paid-order.fixture";

const messageId = "m1" as ChatMessageId;
const orderId = "order-1" as OrderId;
const changed: ChatMessageOutcomes = [{ kind: "changed_after_link", orderId }];
const told = (others: ReplyNotice[]): NoticeDecision => ({ kind: "outcomes", positions: [0], others });

type State = { outcomes: ChatMessageOutcomes; decision: NoticeDecision | null; noticeSentAt: Date | null };

function harness(state: Partial<State> = {}, armed = true) {
  const deps = {
    findNoticeState: vi.fn<SettleNoticeDependencies["findNoticeState"]>(async () => ok({ outcomes: changed, decision: { kind: "undecided" } as NoticeDecision, noticeSentAt: null, ...state })),
    isChangeNoticeArmed: vi.fn(async () => ok(armed)),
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
  expect(h.deps.isChangeNoticeArmed).not.toHaveBeenCalled();
});

test("an undecided message is settled with nothing to send again", async () => {
  const h = harness();
  await h.settle({ kind: "reply", notice: { kind: "reply_not_sent" }, alsoWrote: false });
  expect(h.deps.saveNoticeDecision.mock.calls[0]?.[2]).toBe(false);
});

describe("a change of a confirmed or paid order", () => {
  const grew: ChatMessageOutcomes = [{ kind: "added", variantId: "v" as never, quantity: 1 as never, identification: { method: "text", productId: "p" as never, confidence: null } },
    { kind: "changed_after_link", orderId, afterCommitment: true }];
  const short: NoticeDecision = { kind: "reply", notice: { kind: "short_stock", orderId, productIds: ["p" as never], more: 0 }, alsoWrote: false };

  test("settleNotice arms the notice with a payment approved after the message", async () => {
    const h = harness({ outcomes: grew });
    // The last notice told is older than the confirmation the seller gave while the reply was on its way.
    const order = paidOrder({ payments: [confirmedPayment(95, new Date("2026-10-01T12:00:00Z"))] });
    h.deps.isChangeNoticeArmed.mockImplementation(async () => ok(isChangeNoticeArmed(order, { personLinkAt: null, linkAt: null, reviewedAt: null, noticedAt: new Date("2026-10-01T11:00:00Z") })));
    await h.settle({ kind: "none" });
    expect(h.saved()).toEqual({ kind: "outcomes", positions: [1], others: [] });
    expect(h.deps.markLinkChangeNotice).toHaveBeenCalledWith(orderId, messageId);
  });

  test("settleNotice keeps the change when the reply answered everything", async () => {
    const answered = harness({ outcomes: grew });
    await answered.settle({ kind: "none" });
    expect(answered.saved()).toEqual({ kind: "outcomes", positions: [1], others: [] });
    const partly = harness({ outcomes: grew });
    await partly.settle(told([]));
    expect(partly.saved()).toEqual({ kind: "outcomes", positions: [0, 1], others: [] });
  });

  test("settleNotice adds the change to a short stock notice and closes the cycle", async () => {
    const h = harness({ outcomes: grew });
    await h.settle(short);
    expect(h.saved()).toEqual({ ...short, alsoChangedOrderId: orderId });
    expect(h.deps.markLinkChangeNotice).toHaveBeenCalledWith(orderId, messageId);
  });

  test("a change already told leaves the decision as it came", async () => {
    const h = harness({ outcomes: grew }, false);
    await h.settle(short);
    expect(h.saved()).toEqual(short);
    expect(h.deps.markLinkChangeNotice).not.toHaveBeenCalled();
  });

  test("settling again before the notice leaves keeps the change its own mark closed", async () => {
    const h = harness({ outcomes: grew, decision: { kind: "outcomes", positions: [1], others: [] } }, false);
    await h.settle({ kind: "none" });
    expect(h.deps.saveNoticeDecision).not.toHaveBeenCalled();
  });
});
