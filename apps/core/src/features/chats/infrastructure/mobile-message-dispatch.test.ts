import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { releaseChatMessages } from "@core/src/features/chats/application/release-chat-messages";
import { applicationPublisher } from "@core/src/features/chats/infrastructure/application-publisher";
import { dispatchMessageRecorded } from "@core/src/features/chats/infrastructure/mobile-message-dispatch";
import type { MessageCreated } from "@core/src/features/chats/application/events";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const companyId = randomUUID() as MessageCreated["companyId"];
const messageId = randomUUID() as MessageCreated["messageId"];
const chatId = randomUUID() as MessageCreated["chatId"];
const payload = { companyId, chatId, messageId };
const metadata = { eventId: messageId, occurredAt: "2026-10-08T12:00:00.456Z" };

test("validates message event and tenant even when the provider has no subscribers", async () => {
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockResolvedValue(ok(undefined));
  try {
    expect(await withTenantIsolation(companyId, () => dispatchMessageRecorded(applicationPublisher, payload, metadata))).toEqual(ok(undefined));
    expect(publish).toHaveBeenCalledWith("message_created", payload, metadata);
    for (const invalid of [
      { ...payload, companyId: randomUUID() as typeof companyId },
      { ...payload, messageId: "invalid" as typeof messageId },
      { companyId, messageId } as never,
      { ...payload, extra: "private" },
    ]) expect(await withTenantIsolation(companyId, () => dispatchMessageRecorded(applicationPublisher, invalid, metadata)))
      .toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
    expect(await withTenantIsolation(companyId, () => dispatchMessageRecorded(applicationPublisher, payload, { ...metadata, eventId: randomUUID() })))
      .toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
    for (const invalid of [
      { ...metadata, occurredAt: "invalid" },
      { eventId: messageId },
      { ...metadata, extra: "private" },
    ]) expect(await withTenantIsolation(companyId, () => dispatchMessageRecorded(applicationPublisher, payload, invalid as typeof metadata)))
      .toMatchObject({ success: false, error: { code: "INVALID_EVENT", message: "Invalid message event" } });
    expect(await dispatchMessageRecorded(applicationPublisher, payload, metadata)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
    expect(publish).toHaveBeenCalledTimes(1);
  } finally { publish.mockRestore(); }
});

test("publishes message_created and then marks the message dispatched", async () => {
  const steps: string[] = [];
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => { steps.push("publish"); return ok(undefined); });
  const receivedAt = new Date("2026-10-08T12:00:00.456Z");
  try {
    const result = await withTenantIsolation(companyId, () => releaseChatMessages({ chatId, messageId }, {
      findUnreleased: async () => ok([{ id: messageId, receivedAt, sentAt: null, photoState: null }]),
      dispatch: (...args) => dispatchMessageRecorded(applicationPublisher, ...args),
      markDispatched: async () => { steps.push("mark"); return ok(undefined); },
      publishHeldDue: async () => ok(undefined), reportSkipped: () => {}, companyId: () => companyId, now: () => receivedAt, waitMs: 120_000,
    }));
    expect(result).toEqual(ok({ released: 1 }));
    expect(steps).toEqual(["publish", "mark"]);
    expect(publish).toHaveBeenCalledWith("message_created", payload, { eventId: messageId, occurredAt: receivedAt.toISOString() });
  } finally { publish.mockRestore(); }
});
