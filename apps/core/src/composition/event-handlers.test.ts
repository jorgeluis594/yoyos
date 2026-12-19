import { parseMessageCreated } from "@core/src/features/chats/infrastructure/event-payloads";
import { parseOrderCancelled } from "@core/src/features/orders/infrastructure/event-payloads";
import { parseChatMessageProcessed } from "@core/src/features/orders/infrastructure/event-payloads";
import { eventHandlers } from "@core/src/composition/event-handlers";
import { describe, expect, it, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { bootstrapEventHandlers, defineEventHandler } from "@core/src/composition/event-handlers";
import type { EventSubscriber } from "@core/src/shared/events/application/contracts";

type Events = { "order.completed": { orderId: string } };
const handler = defineEventHandler<Events, "order.completed">("order.completed", async () => ok(undefined), {
  id: "submission", parsePayload: input => ok(input as { companyId: string; orderId: string }),
});

describe("handler bootstrap", () => {
  it("registers once across concurrent calls and cleans up once", async () => {
    const unsubscribe = vi.fn(async () => ok(undefined));
    const subscribe = vi.fn(async () => ok(unsubscribe));
    const bootstrap = bootstrapEventHandlers<Events>({ subscribe } as EventSubscriber<Events>, [handler]);
    const [first, second] = await Promise.all([bootstrap(), bootstrap()]);
    expect(first.success && second.success).toBe(true);
    expect(subscribe).toHaveBeenCalledOnce();
    if (first.success) await first.data();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("cleans up partial registration on failure", async () => {
    const unsubscribe = vi.fn(async () => ok(undefined));
    const subscribe = vi.fn()
      .mockResolvedValueOnce(ok(unsubscribe))
      .mockResolvedValueOnce(err({ code: "INVALID_SUBSCRIPTION", message: "duplicate" }));
    const bootstrap = bootstrapEventHandlers<Events>({ subscribe } as EventSubscriber<Events>, [handler, { ...handler, id: "second" }]);
    expect(await bootstrap()).toEqual(err({ code: "INVALID_SUBSCRIPTION", message: "duplicate" }));
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});


it("registers stock restoration for the producer and worker and rejects invalid payloads", () => {
  expect(eventHandlers.filter(handler => handler.name === "order_cancelled").map(handler => handler.id)).toEqual(["restore-cancelled-order-stock"]);
  expect(parseOrderCancelled({ orderId: "invalid", companyId: "invalid" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

it("registers apply-chat-message for message_created, ordered by chat, with its dead-letter handler", () => {
  const registered = eventHandlers.filter(handler => handler.name === "message_created");
  expect(registered.map(handler => handler.id)).toEqual(["apply-chat-message"]);
  expect(registered[0].policy).toMatchObject({ concurrency: 16, retries: 8, groupConcurrency: 8, expireInSeconds: 90, heartbeatSeconds: 30,
    deadLetter: { id: "apply-chat-message-dead-letter", policy: { retries: 8, retryDelaySeconds: 30 } } });
  const payload = { companyId: "company", chatId: "chat", messageId: "message" } as never;
  expect(registered[0].policy.orderingKey?.(payload)).toBe("chat");
  expect(registered[0].policy.groupKey?.(payload)).toBe("company");
});

it("parses its payload with parseMessageCreated", () => {
  const registered = eventHandlers.find(handler => handler.id === "apply-chat-message");
  expect(registered?.parsePayload).toBe(parseMessageCreated);
  expect(registered?.parsePayload({ companyId: "invalid", messageId: "invalid" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

it("registers index-product-photos for product_photos_added with concurrency 1 and 8 retries", () => {
  const registered = eventHandlers.filter(handler => handler.name === "product_photos_added");
  expect(registered.map(handler => handler.id)).toEqual(["index-product-photos"]);
  expect(registered[0].policy).toMatchObject({ concurrency: 1, retries: 8 });
  expect(registered[0].parsePayload({ companyId: "x", productId: "y" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

it("registers tag-product for product_appearance_changed without ordering, 2 at a time, retrying 5 times from 30 s up to 600 s", () => {
  const registered = eventHandlers.filter(handler => handler.name === "product_appearance_changed");
  expect(registered.map(handler => handler.id)).toEqual(["tag-product"]);
  expect(registered[0].policy).toMatchObject({ concurrency: 2, retries: 5, retryDelaySeconds: 30, exponentialBackoff: true, retryDelayMaxSeconds: 600, expireInSeconds: 180 });
  expect(registered[0].policy.orderingKey).toBeUndefined();
  expect(registered[0].parsePayload({ companyId: "x", productId: "y" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

it("registers send-chat-message-notice for chat_message_processed without ordering and bounds an Expo outage to 6 to 10 minutes", () => {
  const registered = eventHandlers.filter(handler => handler.name === "chat_message_processed");
  expect(registered.map(handler => handler.id)).toEqual(["send-chat-message-notice"]);
  const policy = registered[0].policy;
  expect(policy).toMatchObject({ concurrency: 4, retries: 5, retryDelaySeconds: 15, exponentialBackoff: true, retryDelayMaxSeconds: 150, expireInSeconds: 15, deleteAfterSeconds: 604800 });
  expect(policy.orderingKey).toBeUndefined();
  expect(registered[0].parsePayload).toBe(parseChatMessageProcessed);
  // Delays double from the first one up to the cap; the last attempt can still run until its expiry.
  const delays = Array.from({ length: policy.retries }, (_, retry) => Math.min(policy.retryDelaySeconds * 2 ** retry, policy.retryDelayMaxSeconds ?? Infinity));
  const worstCaseSeconds = delays.reduce((total, delay) => total + delay, 0) + (policy.retries + 1) * (policy.expireInSeconds ?? 0);
  expect(worstCaseSeconds).toBeGreaterThanOrEqual(6 * 60);
  expect(worstCaseSeconds).toBeLessThanOrEqual(10 * 60);
});

it("the import handler is registered with ordering per company, dead letter and four attempts within an hour", () => {
  const registered = eventHandlers.filter(handler => handler.name === "social_account_import_requested");
  expect(registered.map(handler => handler.id)).toEqual(["import-social-account-videos"]);
  expect(registered[0].policy).toMatchObject({ retries: 3, retryDelaySeconds: 1200, exponentialBackoff: false, concurrency: 2, expireInSeconds: 900, heartbeatSeconds: 30, deleteAfterSeconds: 604800,
    deadLetter: { id: "record-social-account-import-failure", policy: { retries: 3, retryDelaySeconds: 30, exponentialBackoff: false, concurrency: 1 } } });
  const payload = { companyId: "company", connectionId: "connection" } as never;
  expect(registered[0].policy.orderingKey?.(payload)).toBe("company");
  const { retries, retryDelaySeconds } = registered[0].policy;
  expect((retries + 1) * 840 + retries * retryDelaySeconds).toBeLessThanOrEqual(2 * 3600);
  expect(registered[0].parsePayload({ companyId: "invalid", connectionId: "invalid" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

it("registers the matching handlers for payment_reported and wallet_payment_received", () => {
  const reported = eventHandlers.filter(handler => handler.name === "payment_reported");
  const received = eventHandlers.filter(handler => handler.name === "wallet_payment_received");
  expect(reported.map(handler => handler.id)).toEqual(["match-reported-payment"]);
  expect(received.map(handler => handler.id)).toEqual(["match-received-wallet-payment"]);
  for (const registered of [reported[0], received[0]])
    expect(registered.policy).toMatchObject({ retries: 3, retryDelaySeconds: 5, exponentialBackoff: true, expireInSeconds: 30 });
  const id = "00000000-0000-4000-8000-000000000001";
  expect(reported[0].parsePayload({ companyId: id, orderId: id, paymentId: id })).toMatchObject({ success: true });
  expect(reported[0].parsePayload({ companyId: id })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
  expect(received[0].parsePayload({ companyId: id, walletPaymentId: id })).toMatchObject({ success: true });
  expect(received[0].parsePayload({ companyId: id, walletPaymentId: "x" })).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});
