import { expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { findChatReplies } from "@core/src/features/automatic-replies/application/find-chat-replies";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { replyContentSchema } from "@core/src/features/automatic-replies/infrastructure/reply-content-row";
import { notConnectedReplySender } from "@core/src/features/automatic-replies/composition";
import { parsePauseMinutes } from "@core/src/features/automatic-replies/domain/reply-settings";
import { noticeDecisionSchema } from "@core/src/features/orders/domain/notice-decision";
import { replyReadingSchema } from "@core/src/features/orders/domain/reply-facts";

const uuid = "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11";
const line = { variantId: uuid, product: "Polo básico", values: ["Negro", "M"], quantity: 1 };

test("the stored reply content keeps what it was saved with and rejects anything else", () => {
  const content = {
    language: "es", changes: [{ kind: "added", ...line }], stillMissing: [{ product: "Gorra", options: ["Color"] }],
    unavailable: [{ kind: "value", productId: uuid, attribute: "talla", value: "XL", product: "Casaca" }],
    question: { kind: "options", pendingId: uuid, quantity: 1, product: "Polo", known: {}, options: [{ name: "Talla", values: ["S", "M"] }] },
    complete: { orderId: uuid, lines: [line], total: { amount: 35, currency: "PEN" }, link: "https://kira.yoyos.lat/checkout/x",
      payment: { paid: { amount: 10, currency: "PEN" }, balance: { amount: 25, currency: "PEN" } }, linkPurpose: "pay" },
  };
  expect(replyContentSchema.parse(content)).toEqual(content);
  const tooManyToList = { ...content, question: { ...content.question, options: [{ name: "Talla", values: [] }] } };
  expect(replyContentSchema.parse(tooManyToList)).toEqual(tooManyToList);
  expect(replyContentSchema.safeParse({ ...content, unavailable: [{ kind: "photo_model", value: "Rojo" }] }).success).toBe(false);
  expect(replyContentSchema.safeParse({ ...content, extra: 1 }).success).toBe(false);
});

test("the stored reading and notice decision are strict", () => {
  const reading = { facts: "no_text", intent: null, payment: null, lowerPrice: false, unavailable: [{ kind: "photo_model", value: "Rojo" }] };
  expect(replyReadingSchema.parse(reading)).toEqual(reading);
  expect(replyReadingSchema.safeParse({ ...reading, text: "hola" }).success).toBe(false);
  expect(replyReadingSchema.safeParse({ ...reading, unavailable: [{ kind: "photo_model", value: "x".repeat(61) }] }).success).toBe(false);
  const decision = { kind: "reply", notice: { kind: "short_stock", orderId: uuid, productIds: [uuid], more: 0 }, alsoWrote: true };
  expect(noticeDecisionSchema.parse(decision)).toEqual(decision);
  expect(noticeDecisionSchema.safeParse({ kind: "none", alsoWrote: true }).success).toBe(false);
});

test("a pause is a whole number of minutes from 1 to 1440", () => {
  expect([1, 1440, 0, 1441, 1.5, "30"].map((value) => parsePauseMinutes(value).success)).toEqual([true, true, false, false, false, false]);
});

test("until the official connection exists nothing is connected and nothing leaves", async () => {
  expect(await notConnectedReplySender.connectionState(uuid as CompanyId)).toEqual({ success: true, data: "not_connected" });
  const reply = { companyId: uuid as CompanyId, replyId: uuid as BuyerReplyId, chatId: uuid as ChatId, message: { kind: "text" as const, text: "Listo" } };
  expect(await notConnectedReplySender.send(reply, AbortSignal.timeout(1000))).toEqual({ kind: "not_sent", reason: "disconnected", retryable: false });
});

test("the apps are told a message refused by the monthly limit as refused", async () => {
  const stored = { id: uuid, messageId: uuid as ChatMessageId, text: "Listo", createdAt: new Date(), status: { kind: "not_sent" as const, reason: "monthly_limit" as const } };
  const found = await findChatReplies([uuid as ChatMessageId], { findReplies: async () => ({ success: true, data: [stored] }) });
  expect(found).toMatchObject({ success: true, data: [{ state: "not_sent", reason: "refused" }] });
});

test("a stored reply without payment data reads as one to confirm", () => {
  const complete = { orderId: uuid, lines: [line], total: { amount: 35, currency: "PEN" }, link: "https://kira.yoyos.lat/checkout/x" };
  const stored = { language: "es", changes: [], unavailable: [], stillMissing: [], question: null, complete };
  expect(replyContentSchema.parse(stored).complete).toEqual({ ...complete, payment: null, linkPurpose: "confirm" });
});
