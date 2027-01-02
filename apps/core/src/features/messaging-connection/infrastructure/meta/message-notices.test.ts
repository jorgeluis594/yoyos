import { expect, test } from "vitest";
import { noticesOf } from "@core/src/features/messaging-connection/infrastructure/meta/notices";

const metadata = { display_phone_number: "51900000100", phone_number_id: "700800900" };
const buyer = "PE.13491208655302741918";
const contacts = [{ user_id: buyer, wa_id: "51988111222", profile: { name: "Carla", username: "carla.rios" } }];
const person = { externalUserId: buyer, phone: "+51988111222", username: "carla.rios" };
const seconds = 1_800_000_000;
const at = (offset = 0) => new Date((seconds + offset) * 1000);
const text = (id: string, body: string, offset = 0) => ({ from: "51988111222", from_user_id: buyer, id, timestamp: String(seconds + offset), type: "text", text: { body } });
const notice = (field: string, value: object) => noticesOf(Buffer.from(JSON.stringify({ object: "whatsapp_business_account",
  entry: [{ id: "900", changes: [{ field, value: { messaging_product: "whatsapp", metadata, ...value } }], time: seconds }] })), "1");
const messagesOf = (field: string, value: object) => notice(field, value).delivery.groups.flatMap((group) => group.messages);

test("a text and a photo of a message notice become provider messages", () => {
  const photo = { from: "51988111222", from_user_id: buyer, id: "wamid.2", timestamp: seconds + 1, type: "image", image: { id: "media-1", caption: "2 de estas", mime_type: "image/jpeg" } };
  const read = notice("messages", { contacts, messages: [text("wamid.1", "quiero el polo"), photo] });
  expect(read.delivery.groups).toEqual([
    { externalNumberId: "700800900", history: false, person, messages: [{ externalMessageId: "wamid.1", direction: "incoming", sentAt: at(), content: { type: "text", text: "quiero el polo" } }] },
    { externalNumberId: "700800900", history: false, person, messages: [{ externalMessageId: "wamid.2", direction: "incoming", sentAt: at(1), content: { type: "image", mediaId: "media-1", caption: "2 de estas" } }] },
  ]);
  expect([read.invalid, read.delivery.unsupported]).toEqual([0, 0]);
});

test("an echo becomes an outgoing message to its recipient", () => {
  const echo = { from: "51900000100", to: "51988111222", to_user_id: buyer, id: "wamid.3", timestamp: String(seconds), type: "text", text: { body: "¿en qué talla?" } };
  expect(notice("smb_message_echoes", { contacts, message_echoes: [echo] }).delivery.groups).toEqual([
    { externalNumberId: "700800900", history: false, person, messages: [{ externalMessageId: "wamid.3", direction: "outgoing", sentAt: at(), content: { type: "text", text: "¿en qué talla?" } }] },
  ]);
});

test("audio, sticker and contact are kept as kind and time; reactions, edits and groups are dropped", () => {
  const other = (type: string, extra: object = {}) => ({ from_user_id: buyer, id: `wamid.${type}`, timestamp: String(seconds), type, ...extra });
  const read = notice("messages", { contacts, messages: [
    other("audio", { audio: { id: "a" } }), other("sticker", { sticker: { id: "s" } }), other("contacts", { contacts: [] }), other("order"),
    other("reaction", { reaction: { emoji: "👍" } }), other("edit", { edit: {} }), other("revoke", { revoke: {} }), other("system"),
    { ...text("wamid.g", "hola"), group_id: "group-1" },
  ] });
  expect(read).toMatchObject({ invalid: 0, delivery: { unsupported: 5 } });
  expect(read.delivery.groups.flatMap((group) => group.messages.map((message) => message.content))).toEqual(
    ["audio", "sticker", "contact", "other"].map((kind) => ({ type: "unshown", kind })));
});

test("what Yoyos does not show adds no line in the history nor when the business wrote it", () => {
  const audio = { from: "51988111222", from_user_id: buyer, id: "wamid.h", timestamp: String(seconds), type: "audio" };
  const past = notice("history", { history: [{ threads: [{ id: "51988111222", context: { user_id: buyer }, messages: [audio] }] }] });
  const echo = notice("smb_message_echoes", { contacts, message_echoes: [{ ...audio, from: "51900000100", to_user_id: buyer }] });
  expect([past.delivery, echo.delivery]).toMatchObject([{ groups: [], unsupported: 1 }, { groups: [], unsupported: 1 }]);
});

test("one unreadable message does not drop the others of its delivery", () => {
  const read = notice("messages", { contacts, messages: [{ id: "wamid.bad" }, text("wamid.nul", "a\u0000b"), text("wamid.ok", "hola")] });
  expect(read.delivery.groups.flatMap((group) => group.messages.map((message) => message.externalMessageId))).toEqual(["wamid.ok"]);
  expect(read).toMatchObject({ invalid: 2, invalidFields: ["messages"] });
});

test("a number identifier that is not only digits makes the notice invalid", () => {
  const read = notice("messages", { metadata: { ...metadata, phone_number_id: "700800900\u0000" }, contacts, messages: [text("wamid.1", "hola")] });
  expect(read).toMatchObject({ invalid: 1, delivery: { groups: [] } });
});

test("history in parts out of order gives the same messages", () => {
  const sent = { ...text("wamid.out", "sí hay", 5), from: "51900000100", from_user_id: undefined };
  const chunk = (order: number, messages: object[]) => ({ metadata: { phase: 0, chunk_order: order, progress: 50 },
    threads: [{ id: "51988111222", context: { wa_id: "51988111222", user_id: buyer, username: "carla.rios" }, messages }] });
  const sorted = (history: object[]) => messagesOf("history", { history }).sort((left, right) => left.sentAt.getTime() - right.sentAt.getTime());
  const inOrder = sorted([chunk(1, [text("wamid.in", "¿hay polos?")]), chunk(2, [sent])]);
  expect(inOrder.map((message) => [message.externalMessageId, message.direction])).toEqual([["wamid.in", "incoming"], ["wamid.out", "outgoing"]]);
  expect(sorted([chunk(2, [sent]), chunk(1, [text("wamid.in", "¿hay polos?")])])).toEqual(inOrder);
});

test("a later history photo enters when the person sent it, and not when the business did", () => {
  const photo = (id: string, from: string, fromUser?: string) => ({ from, from_user_id: fromUser, id, timestamp: String(seconds), type: "image", image: { id: "media-2" } });
  const read = notice("history", { messages: [photo("wamid.in", "51988111222", buyer), photo("wamid.out", "51900000100")] });
  expect(read.delivery.groups).toEqual([expect.objectContaining({ history: true, person: { ...person, username: null } })]);
  expect(read.delivery.unsupported).toBe(1);
  expect(read.delivery.answeredSyncs).toEqual([{ externalNumberId: "700800900", kind: "history", declined: false }]);
});

test("a declined history is read as answered", () => {
  const read = notice("history", { history: [{ errors: [{ code: 2593109, title: "History sync is turned off by the business from the WhatsApp Business App" }] }] });
  expect(read).toMatchObject({ invalid: 0, delivery: { groups: [], statuses: [], answeredSyncs: [{ externalNumberId: "700800900", kind: "history", declined: true }] } });
});

test("a contacts notice only says the request was answered", () => {
  const read = notice("smb_app_state_sync", { state_sync: [{ type: "contact", contact: { full_name: "Carla", phone_number: "51988111222" } }] });
  expect(read.delivery).toEqual({ groups: [], statuses: [], answeredSyncs: [{ externalNumberId: "700800900", kind: "contacts", declined: false }], unsupported: 0 });
});
