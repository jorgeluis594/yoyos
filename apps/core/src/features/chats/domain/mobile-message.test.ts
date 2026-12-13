import { expect, test } from "vitest";
import { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";

const receivedAt = new Date("2026-11-09T05:20:00.000Z");

test("uses the send time of an incoming message", () => {
  const sentAt = new Date("2026-11-09T04:50:00.000Z");
  expect(incomingMessageTime({ sentAt, receivedAt })).toEqual(sentAt);
});

test("uses the received time when the message has no send time", () => {
  expect(incomingMessageTime({ sentAt: null, receivedAt })).toEqual(receivedAt);
});

test("never uses a send time later than the received time", () => {
  expect(incomingMessageTime({ sentAt: new Date("2026-11-09T09:00:00.000Z"), receivedAt })).toEqual(receivedAt);
});
