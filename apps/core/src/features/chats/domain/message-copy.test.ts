import { expect, test } from "vitest";
import { isSameMessage, planMessageCopies, type CopyRow, type IncomingCopy } from "@core/src/features/chats/domain/message-copy";

const at = new Date("2026-12-31T10:00:00.000Z");
const later = (ms: number) => new Date(at.getTime() + ms);
const text = (value: string) => ({ type: "text" as const, text: value });
const photo = (contentHash: string | null, imageId: string | null = "image") =>
  ({ type: "image" as const, caption: null, imageId, photoState: imageId === null ? "pending" as const : null, contentHash });

const row = (over: Partial<CopyRow> = {}): CopyRow => ({ id: "row", externalId: "phone-1", whatsappMessageId: "phone-1", pairedMessageId: null, direction: "incoming",
  sentAt: at, receivedAt: at, fromHistory: false, uploadedByUserId: "seller", registeredBySessionId: "session", sentFromAppByUserId: null, content: text("quiero 2 gorras"), ...over });
const copy = (over: Partial<IncomingCopy> = {}): IncomingCopy => ({ id: "new", externalId: "wamid-1", whatsappMessageId: "wamid-1", direction: "incoming", sentAt: at,
  receivedAt: later(5000), history: false, uploadedByUserId: null, registeredBySessionId: null, sentFromAppByUserId: null, content: text("quiero 2 gorras"), ...over });

test("equal texts 60 seconds apart by two ways are the same message and 61 are not", () => {
  expect(isSameMessage(row(), copy({ sentAt: later(60_000) }), 60_000)).toBe(true);
  expect(isSameMessage(row(), copy({ sentAt: later(61_000) }), 60_000)).toBe(false);
});

test("only an unpaired row of the other way and the same direction is compared", () => {
  expect(isSameMessage(row({ pairedMessageId: "other" }), copy(), 60_000)).toBe(false);
  expect(isSameMessage(row({ uploadedByUserId: null }), copy(), 60_000)).toBe(false);
  expect(isSameMessage(row({ direction: "outgoing" }), copy(), 60_000)).toBe(false);
  expect(isSameMessage(row({ sentAt: null }), copy(), 60_000)).toBe(false);
});

test("two photos without caption are the same only with the same file", () => {
  expect(isSameMessage(row({ content: photo("a") }), copy({ content: photo("a") }), 60_000)).toBe(true);
  expect(isSameMessage(row({ content: photo("a") }), copy({ content: photo("b") }), 60_000)).toBe(false);
  expect(isSameMessage(row({ content: photo(null) }), copy({ content: photo(null) }), 60_000)).toBe(false);
});

test("repeated texts of one way stay separate rows", () => {
  const plan = planMessageCopies([], [
    copy({ id: "a", whatsappMessageId: "wamid-a", content: text("uno más") }),
    copy({ id: "b", whatsappMessageId: "wamid-b", content: text("uno más"), sentAt: later(10_000) }),
  ], 60_000);
  expect(plan.inserted.map((inserted) => inserted.id)).toEqual(["a", "b"]);
});

test("a copy pairs with the nearest row only once", () => {
  const plan = planMessageCopies([row({ id: "far", sentAt: later(30_000), whatsappMessageId: "far" }), row({ id: "near", whatsappMessageId: "near" })], [copy()], 60_000);
  expect(plan.changed).toMatchObject([{ id: "near", pairedMessageId: "wamid-1" }]);
  expect(plan.outcomes[0]).toMatchObject({ created: false, paired: { by: "text", deltaMs: 0 } });
});

test("a phone copy gives its file to the pending provider photo with the same identifier", () => {
  const pending = row({ uploadedByUserId: null, registeredBySessionId: null, content: photo(null, null) });
  const plan = planMessageCopies([pending], [copy({ whatsappMessageId: "phone-1", uploadedByUserId: "seller", content: photo("hash", "file") })], 60_000);
  expect(plan.changed).toMatchObject([{ id: "row", pairedMessageId: "phone-1", receivedAt: at, content: { imageId: "file", photoState: null } }]);
  expect(plan.outcomes[0]).toMatchObject({ tookImage: true, becameNew: false, paired: { by: "identifier" } });
});

test("a history row met by a new copy becomes new with that copy's reception", () => {
  const plan = planMessageCopies([row({ fromHistory: true })], [copy()], 60_000);
  expect(plan.changed).toMatchObject([{ fromHistory: false, receivedAt: later(5000), uploadedByUserId: null, pairedMessageId: "wamid-1" }]);
});

test("a row with the identifier of a later copy is not taken by an equal text", () => {
  const plan = planMessageCopies([row({ id: "stored-b", externalId: "phone-b", whatsappMessageId: "b", sentAt: later(10_000), content: text("uno más") })], [
    copy({ id: "a", whatsappMessageId: "a", content: text("uno más") }),
    copy({ id: "b", whatsappMessageId: "b", content: text("uno más"), sentAt: later(10_000) }),
  ], 60_000);
  expect(plan.inserted.map((inserted) => inserted.id)).toEqual(["a"]);
  expect(plan.outcomes).toMatchObject([{ created: true, row: { id: "a" } }, { created: false, row: { id: "stored-b" }, paired: { by: "identifier" } }]);
});

test.each([
  ["the phone stored it first", row(), copy({ content: { ...text("quiero 2 gorras"), chosenOption: "reply:1" } })],
  ["the provider stored it first", row({ uploadedByUserId: null, content: { ...text("quiero 2 gorras"), chosenOption: "reply:1" } }), copy({ uploadedByUserId: "seller" })],
])("the option the buyer touched is kept when %s", (_, stored, arrives) => {
  const plan = planMessageCopies([stored], [arrives], 60_000);
  expect(plan.changed).toMatchObject([{ content: { text: "quiero 2 gorras", chosenOption: "reply:1" } }]);
});
