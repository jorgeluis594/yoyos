import { placeReplies, type ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";

const message = (id: string, minute: number | null) => ({ id, sentAt: minute === null ? null : new Date(minute * 60_000) }) as unknown as StoredMessage;
const reply = (id: string, messageId: string, minute: number): ChatReply => ({ id, messageId, text: id, at: new Date(minute * 60_000), state: "sent", reason: null });
const placed = (messages: readonly StoredMessage[], replies: readonly ChatReply[]) =>
  Object.fromEntries([...placeReplies(messages, replies, new Map([["core-1", "one"], ["core-2", "two"]]))].map(([id, list]) => [id, list.map((entry) => entry.id)]));

test("a reply follows the latest message of its time, never before the one it answers", () => {
  const messages = [message("three", 30), message("two", 20), message("one", 10)];
  expect(placed(messages, [reply("same-time", "core-1", 10), reply("later", "core-1", 25)])).toEqual({ one: ["same-time"], two: ["later"] });
  // Core's time can be earlier than the phone's: the reply still comes after its message.
  expect(placed(messages, [reply("skewed", "core-2", 5)])).toEqual({ two: ["skewed"] });
  expect(placed(messages, [reply("unknown", "core-9", 40)])).toEqual({});
});
