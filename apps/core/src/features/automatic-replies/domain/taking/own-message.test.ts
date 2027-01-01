import { expect, test } from "vitest";
import { isOwnMessage } from "@core/src/features/automatic-replies/domain/taking/own-message";

const at = new Date("2027-01-01T12:00:00Z");
const copy = { externalId: "wa-1", text: "Total S/ 43.00", receivedAt: at };
const minutesBefore = (minutes: number) => new Date(at.getTime() - minutes * 60_000);

test("a message equal to one Yoyos is sending is its own", () => {
  expect(isOwnMessage(copy, [{ externalId: null, text: copy.text, sendStartedAt: minutesBefore(10) }])).toBe(true);
  expect(isOwnMessage(copy, [{ externalId: "wa-1", text: "another text", sendStartedAt: minutesBefore(60) }])).toBe(true);
});

test("the same text is not enough once ours has its id, never started or started long ago", () => {
  expect(isOwnMessage(copy, [{ externalId: "wa-2", text: copy.text, sendStartedAt: minutesBefore(1) }])).toBe(false);
  expect(isOwnMessage(copy, [{ externalId: null, text: copy.text, sendStartedAt: null }])).toBe(false);
  expect(isOwnMessage(copy, [{ externalId: null, text: copy.text, sendStartedAt: minutesBefore(11) }])).toBe(false);
});

test("a message of ours that failed after Meta accepted it is still its own by its id", () => {
  expect(isOwnMessage(copy, [{ externalId: "wa-1", text: copy.text, sendStartedAt: minutesBefore(600) }])).toBe(true);
});
