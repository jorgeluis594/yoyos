import { expect, test } from "vitest";
import { chatAnswerState, type AnswerConnection } from "@core/src/features/inbox/domain/chat-answer-state";

const now = new Date("2027-01-02T17:00:00.000Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const connected: AnswerConnection = { kind: "connected", phoneNumber: "+51999000111" };
const cut: AnswerConnection = { kind: "disconnected", phoneNumber: "+51999000111" };
const ofNumber = { ofStoreNumber: true, linkedIdentity: false };

test("a chat of the connected number is open until 24 hours after the buyer's last message", () => {
  const state = (lastBuyerAt: Date | null) => chatAnswerState({ connection: connected, chatNumber: ofNumber, lastBuyerAt, now });
  expect(state(hoursAgo(1))).toEqual({ kind: "open", until: new Date("2027-01-03T16:00:00.000Z") });
  expect(state(hoursAgo(24))).toEqual({ kind: "window_closed" });
  expect(state(null)).toEqual({ kind: "never_wrote" });
});

test("a number that moved from QR to the provider can answer its earlier chats", () => {
  expect(chatAnswerState({ connection: connected, chatNumber: { ofStoreNumber: true, linkedIdentity: true }, lastBuyerAt: hoursAgo(1), now }))
    .toMatchObject({ kind: "open" });
});

test("a linked number, a cut number and another number each close the chat with their own reason", () => {
  const state = (connection: AnswerConnection, chatNumber: typeof ofNumber) => chatAnswerState({ connection, chatNumber, lastBuyerAt: hoursAgo(1), now }).kind;
  expect(state(connected, { ofStoreNumber: false, linkedIdentity: true })).toBe("linked_phone");
  expect(state({ kind: "not_connected" }, { ofStoreNumber: false, linkedIdentity: true })).toBe("linked_phone");
  expect(state(cut, ofNumber)).toBe("disconnected");
  expect(state({ kind: "not_connected" }, { ofStoreNumber: false, linkedIdentity: false })).toBe("disconnected");
  expect(state(connected, { ofStoreNumber: false, linkedIdentity: false })).toBe("other_number");
  expect(state(cut, { ofStoreNumber: false, linkedIdentity: false })).toBe("other_number");
});
