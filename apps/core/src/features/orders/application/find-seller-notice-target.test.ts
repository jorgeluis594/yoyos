import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { findSellerNoticeTarget, type FindSellerNoticeTargetDependencies } from "@core/src/features/orders/application/find-seller-notice-target";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

const messageId = "message-1" as ChatMessageId;
const openOrder = "order-open" as OrderId;
const notIdentified: ChatMessageOutcomes = [{ kind: "not_identified", source: "photo", identification: null, silent: false }];

const deps = (over: Partial<FindSellerNoticeTargetDependencies> = {}): FindSellerNoticeTargetDependencies => ({
  findNoticeState: async () => ok({ outcomes: notIdentified }),
  orderExists: async () => ok(true),
  findProviderMessageChat: async () => ok("chat-1" as ChatId),
  findOpenChatOrder: async () => ok(openOrder),
  ...over,
});

test("a message notice of a provider message opens the chat's open order", async () => {
  expect(await findSellerNoticeTarget(messageId, deps())).toEqual(ok({ kind: "order", orderId: openOrder }));
});

test("a message notice of a provider message without an open order opens the customer message", async () => {
  expect(await findSellerNoticeTarget(messageId, deps({ findOpenChatOrder: async () => ok(null) }))).toEqual(ok({ kind: "customer_message" }));
});

test("a message notice of a phone message still opens the message", async () => {
  expect(await findSellerNoticeTarget(messageId, deps({ findProviderMessageChat: async () => ok(null) }))).toEqual(ok({ kind: "message" }));
});

test("an order notice keeps its own order", async () => {
  const ready = "order-ready" as OrderId;
  expect(await findSellerNoticeTarget(messageId, deps({ findNoticeState: async () => ok({ outcomes: [{ kind: "ready", orderId: ready }] }) })))
    .toEqual(ok({ kind: "order", orderId: ready }));
});
