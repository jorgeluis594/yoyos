import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { findCustomerMessage, type FindCustomerMessageDependencies, type ProviderMessageFacts } from "@core/src/features/orders/application/find-customer-message";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

const messageId = "message-1" as ChatMessageId;
const orderId = "order-1042" as OrderId;
const sentAt = new Date("2026-12-31T02:04:00Z");
const facts: ProviderMessageFacts = { chatId: "chat-1" as ChatId, content: "photo", sentAt, customerName: "Carla Ríos", phone: "+51988111222", username: null };

const deps = (over: Partial<FindCustomerMessageDependencies> = {}): FindCustomerMessageDependencies => ({
  findProviderMessage: async () => ok(facts),
  findLatestChatOrder: async () => ok(orderId),
  findOrderNumbers: async () => ok(new Map([[orderId, 1042]])),
  ...over,
});

test("answers who wrote, when and the latest order", async () => {
  expect(await findCustomerMessage(messageId, deps())).toEqual(ok({ buyer: { name: "Carla Ríos", phone: "+51988111222", username: null },
    sentAt, content: "photo", latestOrder: { id: orderId, number: 1042 } }));
});

test("answers the username of a buyer without name, number or order", async () => {
  const found = await findCustomerMessage(messageId, deps({ findProviderMessage: async () => ok({ ...facts, content: "text", customerName: " ", phone: null, username: "carla.rios" }),
    findLatestChatOrder: async () => ok(null) }));
  expect(found).toEqual(ok({ buyer: { name: null, phone: null, username: "carla.rios" }, sentAt, content: "text", latestOrder: null }));
});

test("does not find a missing message, one of another company or one of the phone", async () => {
  expect(await findCustomerMessage(messageId, deps({ findProviderMessage: async () => ok(null) }))).toMatchObject({ success: false, error: { code: "CUSTOMER_MESSAGE_NOT_FOUND" } });
});
