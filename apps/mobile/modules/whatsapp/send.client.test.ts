import { createWhatsAppClient } from "@mobile/modules/whatsapp/client";

const input = { accountId: "111@lid", chatId: "555@lid", whatsappMessageId: "3EB0AAAAAAAAAAAAAAAA01", text: "hola", timeoutMs: 30000 };

async function ready(overrides: Record<string, unknown>) {
  const native = {
    addListener: () => ({ remove() {} }),
    initialize: async () => ({ success: true, data: { state: "disconnected" } }),
    ...overrides,
  };
  const client = createWhatsAppClient(() => native as never);
  await client.initialize();
  return client;
}
const answering = (data: unknown) => ({ sendText: async () => ({ success: true, data }) });
const answer = (value: object) => JSON.stringify({ contractVersion: 1, ...value });

test("a native module without the method does not support sending", async () => {
  const without = await ready({});
  expect(without.supportsSending()).toBe(false);
  expect(await without.sendText(input)).toEqual({ success: true, data: { kind: "not_sent" } });
  expect(await without.newOutgoingMessage(input)).toMatchObject({ success: false });
  expect((await ready(answering(""))).supportsSending()).toBe(true);
});

test.each([
  [{ outcome: "accepted", timestamp: 1_700_000_000_000 }, { kind: "accepted", timestamp: 1_700_000_000_000 }],
  [{ outcome: "accepted" }, { kind: "accepted", timestamp: null }],
  [{ outcome: "refused", code: 463 }, { kind: "refused", code: 463 }],
  [{ outcome: "not_sent" }, { kind: "not_sent" }],
  [{ outcome: "unconfirmed" }, { kind: "unconfirmed" }],
])("the answer %j is its outcome", async (native, outcome) => {
  const client = await ready(answering(answer(native)));
  expect(await client.sendText(input)).toEqual({ success: true, data: outcome });
});

test("an unreadable native answer is unconfirmed", async () => {
  const answers = ["", "nonsense", answer({ outcome: "other" }), answer({ outcome: "accepted", extra: 1 }), 7];
  for (const data of answers) {
    const client = await ready(answering(data));
    expect(await client.sendText(input)).toEqual({ success: true, data: { kind: "unconfirmed" } });
  }
  const throwing = await ready({ sendText: async () => { throw new Error("private"); } });
  expect(await throwing.sendText(input)).toEqual({ success: true, data: { kind: "unconfirmed" } });
});

test("a call that could not have reached WhatsApp did not send", async () => {
  const sendText = jest.fn(async () => ({ success: false, error: { code: "NOT_INITIALIZED" } }));
  const client = await ready({ sendText });
  expect(await client.sendText(input)).toEqual({ success: true, data: { kind: "not_sent" } });
  expect(await client.sendText({ ...input, chatId: "123@g.us" })).toEqual({ success: true, data: { kind: "not_sent" } });
  expect(await client.sendText({ ...input, text: "" })).toEqual({ success: true, data: { kind: "not_sent" } });
  expect(sendText).toHaveBeenCalledTimes(1);
});

test("a new identity is read from Go's answer and needs no prepared session", async () => {
  const identity = { id: "wa-message:v1:abc", whatsappMessageId: input.whatsappMessageId };
  const newOutgoingMessage = jest.fn(async () => ({ success: true, data: answer(identity) }));
  const client = createWhatsAppClient(() => ({ addListener: () => ({ remove() {} }), newOutgoingMessage }) as never);
  expect(await client.newOutgoingMessage({ accountId: "111@lid", chatId: "555@lid" })).toEqual({ success: true, data: identity });
  expect(newOutgoingMessage).toHaveBeenCalledWith(answer({ accountId: "111@lid", chatId: "555@lid" }));
});

test("the connected account reaches the listeners from initialize and from the event", async () => {
  const handlers = new Map<string, (payload: unknown) => void>();
  const native = {
    addListener: (name: string, handler: (payload: unknown) => void) => { handlers.set(name, handler); return { remove() {} }; },
    initialize: async () => ({ success: true, data: { state: "connected", accountId: "111@lid" } }),
  };
  const client = createWhatsAppClient(() => native as never);
  const states: unknown[] = [];
  client.addListener("connectionChanged", (state) => states.push(state));
  await client.initialize();
  handlers.get("connectionChanged")?.({ state: "reconnecting" });
  handlers.get("connectionChanged")?.({ state: "connected", accountId: "222@lid" });
  expect(states).toEqual([{ state: "connected", accountId: "111@lid" }, { state: "reconnecting" }, { state: "connected", accountId: "222@lid" }]);
});
