import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { advanceChatReplies, type AdvanceChatRepliesDependencies, type AnswerReply, type ChatTurn } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { SentReply } from "@core/src/features/automatic-replies/application/open-reply-reading";
import type { SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";

const now = new Date("2026-12-30T10:10:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const input = { companyId: "company" as never, chatId: "chat" as never };
const context = { signal: new AbortController().signal, attempt: 1, lastAttempt: false };
const content = { language: "es", changes: [], unavailable: [], stillMissing: [], question: null, complete: null } as const;
const savedReply = (sendStartedAt: Date | null): AnswerReply => ({ id: "reply" as never, purpose: null, messageId: "message" as never, chatId: input.chatId, content, text: "Listo", writtenBy: "fixed",
  status: { kind: "saved", sendStartedAt }, sendStartedAt, contactId: "contact" as never });
const turn = (state: ChatTurn["state"], at: Date): ChatTurn => ({ messageId: "message" as never, state, replyMessageId: state === "replied" ? "message" as never : null, at, receivedAt: at,
  text: "hola", contactId: "contact" as never, reading: { facts: "no_text", intent: "requests", payment: null, lowerPrice: false, unavailable: [] } });

/** Every write succeeds and every read finds a chat with the setting on; a test overrides what it is about. */
function dependencies(over: Partial<AdvanceChatRepliesDependencies>) {
  const done = async () => ok(null);
  const spies = {
    moveTurns: vi.fn(done), settleReply: vi.fn(async () => ok(true)), markSendStarted: vi.fn(async () => ok(true)), settleNotice: vi.fn(done),
    send: vi.fn(async (): Promise<SendOutcome> => ({ kind: "sent", externalMessageId: "wa-1" })),
  };
  const deps: AdvanceChatRepliesDependencies = {
    transaction: (work) => work(), lockContact: done, findChatTurns: async () => ok([]), findSavedReply: async () => ok(null), findReplyOfMessage: async () => ok(null),
    saveReply: async () => ok(true), rewriteReply: async () => ok(true), findSavedReplyMark: async () => ok(null),
    findOpenTurnRefs: async () => ok([]), findLastBuyerLanguage: async () => ok(null), markSendStarted: spies.markSendStarted, settleReply: spies.settleReply, moveTurns: spies.moveTurns, findUnclaimedNotices: async () => ok([]),
    findSettings: async () => ok({ mode: "attends" as const, keyword: null, switchedOnAt: minutesAgo(1000), pauseMinutes: 30 as never }), findFeatureSwitchedOnAt: async () => ok(minutesAgo(1000)),
    findSentReplies: async () => ok([]), findOwnExternalIds: async () => ok([]), findLastSellerMessageTime: async () => ok(null), findLastBuyerMessage: async () => ok({ at: minutesAgo(1), sentAt: minutesAgo(1) }),
    findRecentChat: async () => ok([]),
    readReplyState: async () => ok({ outcomes: new Map([["message" as never, [{ kind: "no_intent" }] as never]]), order: null, pendings: [], unrecognized: 0, products: new Map(), variants: new Map(),
      link: null, countryLanguage: "es" }),
    settleNotice: spies.settleNotice, findUndecidedNotices: async (ids) => ok(new Set(ids)), recordReplyLink: done, composeText: async () => ({ text: "Listo", writtenBy: "fixed" }),
    fixedText: () => "Listo", sender: { send: spies.send }, publishNotice: done, newReplyId: () => "reply" as never, clock: () => now, signalAfter: (ms) => AbortSignal.timeout(ms),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, ...over,
  };
  return { deps, ...spies };
}

test("the pause counts from the seller's last message and ignores Yoyos' own and the history", async () => {
  const sent: SentReply = { at: minutesAgo(20), text: "Listo", purpose: null, content, externalMessageId: "wa-yoyos" };
  // The history is left out by the read of the last seller message; Yoyos' own are left out by their ids.
  const findLastSellerMessageTime = vi.fn(async () => ok(minutesAgo(10)));
  const { deps, moveTurns, send } = dependencies({ findChatTurns: async () => ok([turn("open", minutesAgo(5))]), findSentReplies: async () => ok([sent]), findOwnExternalIds: async () => ok(["wa-yoyos"]), findLastSellerMessageTime });
  expect(await advanceChatReplies(input, deps, context)).toEqual(ok(null));
  expect(findLastSellerMessageTime).toHaveBeenCalledWith(input.chatId, ["wa-yoyos"]);
  expect(moveTurns).toHaveBeenCalledWith(["message"], { state: "waiting", dueAt: new Date(minutesAgo(10).getTime() + 30 * 60_000) });
  expect(send).not.toHaveBeenCalled();
});

test("«Solo toma el pedido» is not «Atiende solo»: a waiting turn is closed and nothing is sent", async () => {
  const { deps, moveTurns, send } = dependencies({ findChatTurns: async () => ok([turn("open", minutesAgo(5))]),
    findSettings: async () => ok({ mode: "takes_order" as const, keyword: null, switchedOnAt: minutesAgo(1000), pauseMinutes: 30 as never }) });
  expect(await advanceChatReplies(input, deps, context)).toEqual(ok(null));
  expect(moveTurns).toHaveBeenCalledWith(["message"], { state: "closed", dueAt: null });
  expect(send).not.toHaveBeenCalled();
});

test("a send that started and has no result is in doubt and is never repeated", async () => {
  const saved = vi.fn(async () => ok<AnswerReply | null>(null)).mockResolvedValueOnce(ok(savedReply(minutesAgo(1))));
  const { deps, settleReply, send } = dependencies({ findSavedReply: saved, findReplyOfMessage: async () => ok(savedReply(minutesAgo(1))), findChatTurns: async () => ok([turn("replied", minutesAgo(2))]) });
  await advanceChatReplies(input, deps, context);
  expect(settleReply).toHaveBeenCalledWith("reply", { state: "saved", sendStartedAt: minutesAgo(1) }, { kind: "in_doubt" }, now);
  expect(send).not.toHaveBeenCalled();
});

test("a retryable refusal is sent again; a final one is not", async () => {
  const run = async (retryable: boolean) => {
    const send = vi.fn(async (): Promise<SendOutcome> => ({ kind: "not_sent", reason: "refused", retryable }));
    const harness = dependencies({ findSavedReply: async () => ok(savedReply(null)), findReplyOfMessage: async () => ok(savedReply(null)), findChatTurns: async () => ok([turn("replied", minutesAgo(1))]), sender: { send },
      // A removed line gives the last look something to still answer.
      readReplyState: async () => ok({ outcomes: new Map([["message" as never, [{ kind: "removed", variantId: "variant", namedItem: true }] as never]]), order: null, pendings: [], unrecognized: 0,
        products: new Map(), variants: new Map([["variant" as never, { productId: "product" as never, product: "Polo", values: [] }]]), link: null, countryLanguage: "es" }) });
    return { ...harness, send, result: await advanceChatReplies(input, harness.deps, context) };
  };
  const again = await run(true);
  expect(again.result).toMatchObject({ success: false, error: { code: "REPLY_NOT_SENT_YET" } });
  expect(again.markSendStarted).toHaveBeenLastCalledWith("reply", now, null);
  expect(again.settleReply).not.toHaveBeenCalled();
  const final = await run(false);
  expect(final.settleReply).toHaveBeenCalledWith("reply", { state: "saved", sendStartedAt: now }, { kind: "not_sent", reason: "refused" }, now);
});
