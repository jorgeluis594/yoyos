import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { openReplyReading, type OpenReplyReadingDependencies, type SentReply } from "@core/src/features/automatic-replies/application/open-reply-reading";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId } from "@shared/identity";

const at = (time: string) => new Date(`2026-12-30T${time}Z`);
const message = { companyId: "c" as CompanyId, chatId: "chat" as ChatId, receivedAt: at("12:00:00"), chosenOption: null };
const reply: SentReply = { at: at("11:00:00"), text: "¿Cuál?", externalMessageId: "ext", purpose: null, content: { language: "es", changes: [], unavailable: [], stillMissing: [], complete: null,
  question: { kind: "which_product", pendingId: "q" as never, products: [{ productId: "a" as never, name: "Polo" }, { productId: "b" as never, name: "Gorra" }] } } };

function dependencies(over: Partial<OpenReplyReadingDependencies> = {}) {
  return {
    findSettings: vi.fn(async () => ok({ mode: "attends" as const, keyword: null, switchedOnAt: at("10:00:00"), pauseMinutes: 30 as never })),
    findFeatureSwitchedOnAt: vi.fn(async () => ok(at("09:00:00"))),
    findSentReplies: vi.fn(async () => ok([reply] as readonly SentReply[])),
    hasMessageBetween: vi.fn(async () => ok(false)),
    findUnfinishedTakings: vi.fn(async () => ok([] as readonly OrderTaking[])),
    findListOptions: vi.fn(async () => ok(null)),
    ...over,
  } satisfies OpenReplyReadingDependencies;
}

describe("openReplyReading", () => {
  test("with the setting off reads only the setting", async () => {
    const deps = dependencies({ findSettings: vi.fn(async () => ok({ mode: "off" as const, keyword: null, switchedOnAt: null, pauseMinutes: 30 as never })) });
    expect(await openReplyReading(message, deps)).toEqual(ok(null));
    expect(deps.findFeatureSwitchedOnAt).not.toHaveBeenCalled();
    expect(deps.findSentReplies).not.toHaveBeenCalled();
  });

  test("with «Solo toma el pedido» a chat without a taking is read as with «Apagado»", async () => {
    const deps = dependencies({ findSettings: vi.fn(async () => ok({ mode: "takes_order" as const, keyword: null, switchedOnAt: at("10:00:00"), pauseMinutes: 30 as never })) });
    expect(await openReplyReading(message, deps)).toEqual(ok(null));
    expect(deps.findSentReplies).not.toHaveBeenCalled();
  });

  test("a message that reached core before either was switched on, or without the feature, is not read with replies", async () => {
    expect(await openReplyReading({ ...message, receivedAt: at("09:30:00") }, dependencies())).toEqual(ok(null));
    expect(await openReplyReading(message, dependencies({ findFeatureSwitchedOnAt: vi.fn(async () => ok(at("12:30:00"))) }))).toEqual(ok(null));
    expect(await openReplyReading(message, dependencies({ findFeatureSwitchedOnAt: vi.fn(async () => ok(null)) }))).toEqual(ok(null));
  });

  test("gives the sent replies and the list of the last one while nobody wrote after it", async () => {
    const deps = dependencies();
    expect(await openReplyReading(message, deps)).toEqual(ok({ taking: null, sentReplies: [{ at: reply.at, text: "¿Cuál?" }], lastList: { pendingId: "q", products: [{ productId: "a", name: "Polo" }, { productId: "b", name: "Gorra" }] } }));
    expect(deps.hasMessageBetween).toHaveBeenCalledWith("chat", reply.at, message.receivedAt, "ext");
    expect(await openReplyReading(message, dependencies({ hasMessageBetween: vi.fn(async () => ok(true)) }))).toMatchObject({ success: true, data: { lastList: null } });
  });

  test("a taking in progress gives its context and what the picked row meant", async () => {
    const replyId = "11111111-1111-4111-8111-111111111111";
    const taking = { id: "t", orderId: null, returnedAt: null, finishedAt: null, handedOverAt: at("11:30:00"), startedAt: at("11:00:00") } as unknown as OrderTaking;
    const deps = dependencies({
      findSettings: vi.fn(async () => ok({ mode: "takes_order" as const, keyword: null, switchedOnAt: at("10:00:00"), pauseMinutes: 30 as never })),
      findUnfinishedTakings: vi.fn(async () => ok([taking])),
      findSentReplies: vi.fn(async () => ok([] as readonly SentReply[])),
      findListOptions: vi.fn(async () => ok([{ optionId: "o0" as never, agencyId: null, total: null }, { optionId: "o1" as never, agencyId: "a1" as never, total: null }])),
    });
    expect(await openReplyReading({ ...message, chosenOption: `${replyId}:1` }, deps))
      .toMatchObject({ success: true, data: { taking: { id: "t", orderId: null, asked: [], chosen: { optionId: "o1", agencyId: "a1" } } } });
    expect(deps.findListOptions).toHaveBeenCalledWith("chat", replyId);
    expect(await openReplyReading({ ...message, chosenOption: "another" }, deps)).toMatchObject({ success: true, data: { taking: { chosen: null } } });
  });

  test("the taking of the open order goes before the last handed over, and one of another order leaves it as it was", async () => {
    const taking = (id: string, orderId: string, time: string) => ({ id, orderId, returnedAt: null, finishedAt: null, handedOverAt: at(time), startedAt: at(time) }) as unknown as OrderTaking;
    const deps = dependencies({
      findSettings: vi.fn(async () => ok({ mode: "takes_order" as const, keyword: null, switchedOnAt: at("10:00:00"), pauseMinutes: 30 as never })),
      findUnfinishedTakings: vi.fn(async () => ok([taking("open", "o1", "11:00:00"), taking("later", "o2", "11:30:00")])),
    });
    expect(await openReplyReading({ ...message, openOrderId: "o1" as never }, deps)).toMatchObject({ success: true, data: { taking: { id: "open", startedAt: at("11:00:00") } } });
    expect(await openReplyReading({ ...message, openOrderId: "o3" as never }, deps)).toMatchObject({ success: true, data: { taking: { id: "later" } } });
  });

  test("a failed read is returned", async () => {
    const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
    expect(await openReplyReading(message, dependencies({ findSentReplies: vi.fn(async () => failure) }))).toEqual(failure);
  });
});
