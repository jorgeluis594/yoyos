import { expect, test } from "vitest";
import { activityKind, chatActivity, type ActivityItem } from "@core/src/features/chats/domain/chat-activity";

const at = (second: number) => new Date(Date.UTC(2027, 0, 2, 10, 0, second));
const item = (kind: ActivityItem["kind"], second: number): ActivityItem => ({ kind, sentAt: at(second), receivedAt: at(second) });

test("the buyer's messages after the last one of the store are the unread ones", () => {
  expect(chatActivity([item("buyer", 1), item("buyer", 2)])).toEqual({ at: at(2), unread: 2, readAt: null });
  expect(chatActivity([item("buyer", 1), item("store", 2), item("buyer", 3)])).toEqual({ at: at(3), unread: 1, readAt: at(2) });
});

test("the order of reception decides, not the order of the list", () => {
  expect(chatActivity([item("store", 2), item("buyer", 1)])).toEqual({ at: at(2), unread: 0, readAt: at(2) });
  expect(chatActivity([item("store", 2), item("buyer", 3), item("buyer", 1)])).toEqual({ at: at(3), unread: 1, readAt: at(2) });
});

test("history and copies only move the time, never past the reception, and a history row that arrives as new counts", () => {
  expect(chatActivity([{ kind: "past", sentAt: at(50), receivedAt: at(5) }])).toEqual({ at: at(5), unread: 0, readAt: null });
  expect(chatActivity([])).toBeNull();
  expect(activityKind({ direction: "incoming", fromHistory: true }, true)).toBe("past");
  expect(activityKind({ direction: "incoming", fromHistory: false }, false)).toBe("past");
  expect(activityKind({ direction: "outgoing", fromHistory: false }, true)).toBe("store");
});
