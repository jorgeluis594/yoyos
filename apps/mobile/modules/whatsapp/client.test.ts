import { createWhatsAppClient, parseCompletedMessages, parseInboxEntry } from "@mobile/modules/whatsapp/client";

const draft = "wa-draft:v1:YWJj";

function fakeNative() {
  const handlers = new Map<string, (value: unknown) => void>();
  return {
    handlers,
    addListener: jest.fn((event: string, callback: (value: unknown) => void) => {
      handlers.set(event, callback);
      return { remove() {} };
    }),
    initialize: jest.fn().mockResolvedValue({ success: true, data: { state: "disconnected" } }),
    connect: jest.fn().mockResolvedValue({ success: true }),
    disconnect: jest.fn().mockResolvedValue({ success: true }),
    logout: jest.fn().mockResolvedValue({ success: true }),
    readInbox: jest.fn().mockResolvedValue({ success: true, data: { entries: [] } }),
    deleteInboxEntries: jest.fn().mockResolvedValue({ success: true }),
    completeMessages: jest.fn().mockResolvedValue({ success: true, data: JSON.stringify({ contractVersion: 2, messages: [] }) }),
    downloadImage: jest.fn().mockResolvedValue({ success: false, error: { code: "IMAGE_UNAVAILABLE", message: "secret" } }),
    deleteDownloadedImage: jest.fn().mockResolvedValue({ success: true }),
  };
}

test("reports unavailable module without simulating capability", async () => {
  const client = createWhatsAppClient(() => null);
  const subscription = client.addListener("connectionChanged", jest.fn());
  expect(await client.initialize()).toMatchObject({ success:false, error:{code:"MODULE_UNAVAILABLE"} });
  expect(await client.connect()).toMatchObject({ success:false, error:{code:"MODULE_UNAVAILABLE"} });
  expect(await client.disconnect()).toMatchObject({ success:false, error:{code:"MODULE_UNAVAILABLE"} });
  subscription.remove();
});

test("requires initialization for every available local operation", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  const reference = {messageId:"wa-message:v1:YWJj",downloadReference:"wa-image:v1:YWJj"};
  for (const operation of [client.connect,client.disconnect,client.logout,()=>client.readInbox(1),()=>client.deleteInboxEntries([1]),()=>client.completeMessages([{draft,chatId:"2@lid"}]),()=>client.downloadImage(reference),()=>client.deleteDownloadedImage(reference.messageId)]) {
    expect(await operation()).toMatchObject({success:false,error:{code:"NOT_INITIALIZED"}});
  }
  expect(native.connect).not.toHaveBeenCalled();
});

test("cleans up partial native event registration", async () => {
  const native = fakeNative();
  const remove = jest.fn();
  native.addListener.mockImplementationOnce(() => ({remove})).mockImplementationOnce(() => {throw new Error("not ready")});
  const client = createWhatsAppClient(() => native);
  expect(await client.initialize()).toMatchObject({success:false,error:{code:"MODULE_UNAVAILABLE"}});
  expect(remove).toHaveBeenCalledTimes(1);
});

test("coalesces preparation, accepts connect before QR, and retries failed preparation", async () => {
  const native = fakeNative();
  let resolve!: (value: unknown) => void;
  native.initialize.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const client = createWhatsAppClient(() => native);
  const first = client.initialize();
  const second = client.initialize();
  expect(native.initialize).toHaveBeenCalledTimes(1);
  resolve({ success: false, error: { code: "SESSION_STORAGE_FAILED", message: "secret" } });
  await expect(first).resolves.toMatchObject({ success: false, error: { code: "SESSION_STORAGE_FAILED", message: "WhatsApp session storage failed" } });
  await second;
  expect(await client.initialize()).toEqual({ success: true, data: undefined });
  expect(native.initialize).toHaveBeenCalledTimes(2);
  expect(await client.connect()).toEqual({ success: true, data: undefined });
});

test("keeps the inbox available for invalid session and validates inputs before mutation", async () => {
  const native = fakeNative();
  native.initialize.mockResolvedValueOnce({ success: false, error: { code: "SESSION_STATE_INVALID" } });
  const client = createWhatsAppClient(() => native);
  expect(await client.connect()).toMatchObject({ success: false, error: { code: "NOT_INITIALIZED" } });
  expect(await client.initialize()).toMatchObject({ success: false, error: { code: "SESSION_STATE_INVALID" } });
  expect(await client.connect()).toMatchObject({ success: false, error: { code: "SESSION_STATE_INVALID" } });
  expect(await client.readInbox(1)).toEqual({ success: true, data: [] });
  expect(await client.deleteInboxEntries([1])).toEqual({ success: true, data: undefined });
  expect(await client.deleteInboxEntries([0])).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(native.deleteInboxEntries).toHaveBeenCalledTimes(1);
});

test("validates native results and sanitizes diagnostics", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  native.connect.mockResolvedValueOnce({ success: true, data: "unexpected" }).mockRejectedValueOnce(new Error("secret"));
  expect(await client.connect()).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
  expect(await client.connect()).toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED", message: "WhatsApp native call failed" } });
  expect(await client.downloadImage({ messageId: "wa-message:v1:YWJj", downloadReference: "wa-image:v1:YWJj" })).toMatchObject({ success: false, error: { code: "IMAGE_UNAVAILABLE", message: "WhatsApp image is unavailable" } });
});

test("replays only current state and unexpired QR to each new listener", async () => {
  const native = fakeNative();
  let now = 100;
  const client = createWhatsAppClient(() => native, () => now);
  const prior = jest.fn();
  client.addListener("connectionChanged", prior);
  await client.initialize();
  prior.mockClear();
  const next = jest.fn();
  client.addListener("connectionChanged", next);
  await Promise.resolve();
  expect(next).toHaveBeenCalledWith({ state: "disconnected" });
  expect(prior).not.toHaveBeenCalled();
  native.handlers.get("connectionChanged")?.({ state: "awaitingQr" });
  native.handlers.get("qr")?.({ value: "private-qr", expiresAt: 200 });
  const qr = jest.fn();
  const subscription = client.addListener("qr", qr);
  await Promise.resolve();
  expect(qr).toHaveBeenCalledWith({ value: "private-qr", expiresAt: 200 });
  subscription.remove();
  now = 200;
  const expired = jest.fn();
  client.addListener("qr", expired);
  await Promise.resolve();
  expect(expired).not.toHaveBeenCalled();
  native.handlers.get("connectionChanged")?.({ state: "connected" });
  expect(qr).toHaveBeenCalledTimes(1);
});

test("drops stale queued replay and rejects malformed events", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const status = jest.fn();
  client.addListener("connectionChanged", status);
  native.handlers.get("connectionChanged")?.({ state: "connected" });
  await Promise.resolve();
  expect(status).toHaveBeenCalledTimes(1);
  expect(status).toHaveBeenCalledWith({ state: "connected" });
  const error = jest.fn();
  client.addListener("error", error);
  native.handlers.get("inboxChanged")?.({ message: {} });
  expect(error).toHaveBeenCalledWith({ code: "INVALID_NATIVE_RESPONSE", message: "Invalid WhatsApp native response" });
});

// IT-ID-07: IDENTITY_UNAVAILABLE reaches error listeners with a sanitized message and leaves the connection untouched.
test("identity unavailable is an informational error that does not change connection state", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const status = jest.fn();
  const error = jest.fn();
  client.addListener("connectionChanged", status);
  client.addListener("error", error);
  native.handlers.get("connectionChanged")?.({ state: "connected" });
  native.handlers.get("error")?.({ code: "IDENTITY_UNAVAILABLE", message: "secret 34600@s.whatsapp.net" });
  await Promise.resolve();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledWith({ code: "IDENTITY_UNAVAILABLE", message: "WhatsApp identity is unavailable" });
  expect(status).toHaveBeenCalledTimes(1);
  expect(status).toHaveBeenLastCalledWith({ state: "connected" });
});

// IT-HIS-05 / IT-HIS-06: a refused history batch reaches listeners as a sanitized informational error and leaves the connection running.
test.each([
  ["HISTORY_LIMIT_REACHED", "WhatsApp history limit reached"],
  ["RECOVERY_BUFFER_FULL", "WhatsApp recovery buffer is full"],
])("%s from a rejected history batch does not change connection state", async (code, message) => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const status = jest.fn();
  const error = jest.fn();
  client.addListener("connectionChanged", status);
  client.addListener("error", error);
  native.handlers.get("connectionChanged")?.({ state: "connected" });
  native.handlers.get("error")?.({ code, message: "batch /v/t62/secret-path had 40000 messages" });
  await Promise.resolve();
  expect(error).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledWith({ code, message });
  expect(status).toHaveBeenCalledTimes(1);
  expect(status).toHaveBeenLastCalledWith({ state: "connected" });
});

test("remote logout uncertainty still permits a new explicit link request", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  native.logout.mockResolvedValueOnce({ success: false, error: { code: "REMOTE_LOGOUT_UNCONFIRMED" } });
  expect(await client.logout()).toMatchObject({ success: false, error: { code: "REMOTE_LOGOUT_UNCONFIRMED" } });
  expect(await client.connect()).toEqual({ success: true, data: undefined });
});

test("initialization adopts a valid native QR without requesting another connection", async () => {
  const native = fakeNative();
  native.initialize.mockResolvedValueOnce({ success: true, data: { state: "awaitingQr", qr: { value: "active", expiresAt: 300 } } });
  const client = createWhatsAppClient(() => native, () => 100);
  await client.initialize();
  const qr = jest.fn();
  client.addListener("qr", qr);
  await Promise.resolve();
  expect(qr).toHaveBeenCalledWith({ value: "active", expiresAt: 300 });
  expect(native.connect).not.toHaveBeenCalled();
});

test("removing one registration keeps an identical callback registered elsewhere", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const listener = jest.fn();
  const first = client.addListener("connectionChanged", listener);
  client.addListener("connectionChanged", listener);
  await Promise.resolve();
  listener.mockClear();
  first.remove();
  native.handlers.get("connectionChanged")?.({ state: "connected" });
  expect(listener).toHaveBeenCalledTimes(1);
});

test("failed option update requires a fresh native initialization", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  native.initialize.mockResolvedValueOnce({ success: false, error: { code: "SESSION_STORAGE_FAILED" } });
  expect(await client.initialize({ maxRecoveryBufferBytes: 1234 })).toMatchObject({ success: false });
  expect(await client.connect()).toMatchObject({ success: false, error: { code: "NOT_INITIALIZED" } });
  expect(await client.initialize()).toEqual({ success: true, data: undefined });
  expect(native.initialize).toHaveBeenCalledTimes(3);
});

const received = {
  id: "wa-message:v1:YWJj", accountId: "1@lid", whatsappMessageId: "m", chatId: "2@lid", direction: "incoming", timestamp: 1, text: "hola",
};
const messagePayload = (message: unknown = received) => JSON.stringify({ contractVersion: 2, kind: "message", message });
const unresolvedPayload = JSON.stringify({ contractVersion: 2, kind: "unresolvedMessage", message: { accountId: "1@lid", phoneId: "51999@s.whatsapp.net", whatsappMessageId: "m", draft } });
const mappingsPayload = JSON.stringify({ contractVersion: 2, kind: "identityMappings", accountId: "1@lid", mappings: [{ phoneId: "51999@s.whatsapp.net", lid: "2@lid" }, { phoneId: "51888@s.whatsapp.net", lid: "3@lid" }] });
const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };

test("the client exposes exactly the agreed methods: no list, no upload", () => {
  const client = createWhatsAppClient(() => fakeNative());
  expect(Object.keys(client).sort()).toEqual(["addListener", "completeMessages", "connect", "deleteDownloadedImage", "deleteInboxEntries", "deleteLocalData", "disconnect", "downloadImage", "initialize", "logout", "newOutgoingMessage", "readInbox", "sendText", "supportsSending"]);
});

test("readInbox maps each payload to its entry kind and an invalid payload to unreadable", async () => {
  const native = fakeNative();
  native.readInbox.mockResolvedValueOnce({ success: true, data: { entries: [
    { sequence: 1, payload: messagePayload() },
    { sequence: 2, payload: unresolvedPayload },
    { sequence: 3, payload: mappingsPayload },
    { sequence: 4, payload: "not json" },
    { sequence: 5, payload: JSON.stringify({ contractVersion: 1, kind: "message", message: received }) },
    { sequence: 6, payload: messagePayload({ ...received, base64: "AAAA" }) },
    { sequence: 7, payload: JSON.stringify({ contractVersion: 2, kind: "identityMappings", accountId: "1@lid", mappings: [] }) },
    { sequence: 8, payload: JSON.stringify({ contractVersion: 2, kind: "other" }) },
  ] } });
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const result = await client.readInbox(100);
  expect(native.readInbox).toHaveBeenCalledWith(100);
  expect(result).toEqual({ success: true, data: [
    { sequence: 1, kind: "message", message: received },
    { sequence: 2, kind: "unresolvedMessage", message: { accountId: "1@lid", phoneId: "51999@s.whatsapp.net", whatsappMessageId: "m", draft } },
    { sequence: 3, kind: "identityMappings", accountId: "1@lid", mappings: [{ phoneId: "51999@s.whatsapp.net", lid: "2@lid" }, { phoneId: "51888@s.whatsapp.net", lid: "3@lid" }] },
    { sequence: 4, kind: "unreadable" }, { sequence: 5, kind: "unreadable" }, { sequence: 6, kind: "unreadable" },
    { sequence: 7, kind: "unreadable" }, { sequence: 8, kind: "unreadable" },
  ] });
});

test("readInbox refuses a native answer that is not a list of sequenced payloads or exceeds the limit", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  native.readInbox.mockResolvedValueOnce({ success: true, data: { entries: [{ sequence: 0, payload: "{}" }] } });
  expect(await client.readInbox(5)).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
  native.readInbox.mockResolvedValueOnce({ success: true, data: { entries: [{ sequence: 1, payload: "{}" }, { sequence: 2, payload: "{}" }] } });
  expect(await client.readInbox(1)).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
  native.readInbox.mockResolvedValueOnce({ success: false, error: { code: "SESSION_STATE_INVALID", message: "secret" } });
  expect(await client.readInbox(1)).toMatchObject({ success: false, error: { code: "SESSION_STATE_INVALID", message: "WhatsApp session state is invalid" } });
});

test("readInbox and deleteInboxEntries refuse limits outside 1..100 without calling native", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  for (const limit of [0, -1, 101, 1.5, Number.NaN]) expect(await client.readInbox(limit)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  const many = Array.from({ length: 101 }, (_, i) => i + 1);
  for (const sequences of [[], many, [0], [-1], [1.5], [Number.MAX_SAFE_INTEGER + 1]]) {
    expect(await client.deleteInboxEntries(sequences)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  }
  expect(native.readInbox).not.toHaveBeenCalled();
  expect(native.deleteInboxEntries).not.toHaveBeenCalled();
  expect(await client.deleteInboxEntries(many.slice(0, 100))).toEqual({ success: true, data: undefined });
  expect(native.deleteInboxEntries).toHaveBeenCalledWith(many.slice(0, 100));
});

test("completeMessages returns one message or null per item in order", async () => {
  const native = fakeNative();
  native.completeMessages.mockResolvedValueOnce({ success: true, data: JSON.stringify({ contractVersion: 2, messages: [received, null] }) });
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const result = await client.completeMessages([{ draft, chatId: "2@lid" }, { draft: "wa-draft:v1:Zm9v", chatId: "3@lid" }]);
  expect(result).toEqual({ success: true, data: [received, null] });
  expect(JSON.parse(native.completeMessages.mock.calls[0][0])).toEqual({ contractVersion: 2, items: [{ draft, chatId: "2@lid" }, { draft: "wa-draft:v1:Zm9v", chatId: "3@lid" }] });
});

test("completeMessages refuses malformed items and answers of the wrong length", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  expect(await client.completeMessages([])).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await client.completeMessages([{ draft: "bad", chatId: "2@lid" }])).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(await client.completeMessages([{ draft, chatId: "51999@s.whatsapp.net" }])).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(native.completeMessages).not.toHaveBeenCalled();
  native.completeMessages.mockResolvedValueOnce({ success: true, data: JSON.stringify({ contractVersion: 2, messages: [] }) });
  expect(await client.completeMessages([{ draft, chatId: "2@lid" }])).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
});

test("inboxChanged is forwarded without payload and replayed to no one", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  const listener = jest.fn();
  const errors = jest.fn();
  client.addListener("inboxChanged", listener);
  client.addListener("error", errors);
  await client.initialize();
  native.handlers.get("inboxChanged")?.({});
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledWith({});
  native.handlers.get("inboxChanged")?.(null);
  native.handlers.get("inboxChanged")?.(undefined);
  expect(listener).toHaveBeenCalledTimes(3);
  expect(listener).toHaveBeenLastCalledWith({});
  native.handlers.get("inboxChanged")?.({ deliveryId: "x" });
  expect(listener).toHaveBeenCalledTimes(3);
  expect(errors).toHaveBeenCalledWith({ code: "INVALID_NATIVE_RESPONSE", message: "Invalid WhatsApp native response" });
});

test("the inbox is available after an invalid session and after logout", async () => {
  const native = fakeNative();
  native.initialize.mockResolvedValueOnce({ success: false, error: { code: "SESSION_STATE_INVALID" } });
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  expect(await client.readInbox(1)).toMatchObject({ success: true });
  await client.logout();
  expect(await client.readInbox(1)).toMatchObject({ success: true });
});

test("inbox payloads parse with the exported pure functions", () => {
  expect(parseInboxEntry(9, messagePayload())).toEqual({ sequence: 9, kind: "message", message: received });
  expect(parseInboxEntry(9, "{")).toEqual({ sequence: 9, kind: "unreadable" });
  expect(parseCompletedMessages("not json", 1)).toBeNull();
  expect(parseCompletedMessages(JSON.stringify({ contractVersion: 2, messages: [null] }), 2)).toBeNull();
  expect(parseCompletedMessages(JSON.stringify({ contractVersion: 2, messages: [null] }), 1)).toEqual([null]);
});

// IT-OUT-05: simultaneous logouts share one native call and one result; a repeat is requested again and stays local.
test("simultaneous logout calls share one native call and result", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  let release: (value: unknown) => void = () => {};
  native.logout.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
  const first = client.logout();
  const second = client.logout();
  release({ success: false, error: { code: "REMOTE_LOGOUT_UNCONFIRMED" } });
  const results = await Promise.all([first, second]);
  expect(native.logout).toHaveBeenCalledTimes(1);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]).toMatchObject({ success: false, error: { code: "REMOTE_LOGOUT_UNCONFIRMED" } });
  expect(await client.logout()).toEqual({ success: true, data: undefined });
  expect(native.logout).toHaveBeenCalledTimes(2);
});

// UT-CON-10 / IT-CON-10: connect and disconnect requested during a logout are admitted after it.
test("connect and disconnect wait for a logout in flight", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const order: string[] = [];
  let release: (value: unknown) => void = () => {};
  native.logout.mockImplementationOnce(() => new Promise((resolve) => { release = (value) => { order.push("logout"); resolve(value); }; }));
  native.connect.mockImplementationOnce(async () => { order.push("connect"); return { success: true }; });
  native.disconnect.mockImplementationOnce(async () => { order.push("disconnect"); return { success: true }; });
  const logout = client.logout();
  const connect = client.connect();
  const disconnect = client.disconnect();
  await flush();
  expect(order).toEqual([]);
  release({ success: true });
  await Promise.all([logout, connect, disconnect]);
  expect(order).toEqual(["logout", "connect", "disconnect"]);
});

// IT-OUT-03: a local failure while retiring keeps the instance's session state and reports the storage error.
test("a failed local retirement is reported and does not announce a disconnected account", async () => {
  const native = fakeNative();
  const client = createWhatsAppClient(() => native);
  await client.initialize();
  const states = jest.fn();
  client.addListener("connectionChanged", states);
  await flush();
  states.mockClear();
  native.logout.mockResolvedValueOnce({ success: false, error: { code: "SESSION_STORAGE_FAILED" } });
  expect(await client.logout()).toMatchObject({ success: false, error: { code: "SESSION_STORAGE_FAILED" } });
  await flush();
  expect(states).not.toHaveBeenCalled();
});

// WA-10 / IT-API-08: the image calls carry only the opaque reference or the message ID to native,
// and a download answers with a private file URI, a verified MIME and a measured size.
describe("private image files", () => {
  const messageId = "wa-message:v1:YWJj";
  const reference = { messageId, downloadReference: "wa-image:v1:YWJj" };
  const image = { uri: "file:///data/user/0/app/files/whatsapp/images/ab12.img", mimeType: "image/jpeg", size: 2048 };

  async function ready() {
    const native = fakeNative();
    const client = createWhatsAppClient(() => native);
    await client.initialize();
    return { native, client };
  }

  test("IT-IMG-06: returns the verified file and sends only the opaque reference", async () => {
    const { native, client } = await ready();
    native.downloadImage.mockResolvedValueOnce({ success: true, data: image });
    expect(await client.downloadImage(reference)).toEqual({ success: true, data: image });
    expect(native.downloadImage).toHaveBeenCalledWith(reference);
    native.deleteDownloadedImage.mockClear();
    expect(await client.deleteDownloadedImage(messageId)).toMatchObject({ success: true });
    expect(native.deleteDownloadedImage).toHaveBeenCalledWith(messageId);
  });

  test("UT-IMG-02: rejects malformed references before native is called", async () => {
    const { native, client } = await ready();
    const bad = [
      { messageId, downloadReference: "wa-image:v2:YWJj" },
      { messageId, downloadReference: `wa-image:v1:${"A".repeat(16 * 1024)}` },
      { messageId, downloadReference: "wa-image:v1:a b" },
      { messageId: "../../etc/passwd", downloadReference: "wa-image:v1:YWJj" },
      { ...reference, path: "/etc/passwd" },
      { messageId },
    ];
    for (const value of bad) {
      expect(await client.downloadImage(value as never)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    }
    expect(await client.deleteDownloadedImage("file:///etc/passwd")).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(native.downloadImage).not.toHaveBeenCalled();
    expect(native.deleteDownloadedImage).not.toHaveBeenCalled();
  });

  test("IT-IMG-04/05/09/10/12: every image error code keeps its meaning and drops native text", async () => {
    const { native, client } = await ready();
    for (const code of ["IMAGE_UNAVAILABLE", "ACCOUNT_NOT_CONNECTED", "STORAGE_LIMIT_REACHED", "IMAGE_DOWNLOAD_FAILED", "INVALID_INPUT"] as const) {
      native.downloadImage.mockResolvedValueOnce({ success: false, error: { code, message: "wa-image:v1:secret-key" } });
      const result = await client.downloadImage(reference);
      expect(result).toMatchObject({ success: false, error: { code } });
      expect(JSON.stringify(result)).not.toContain("secret-key");
    }
    native.deleteDownloadedImage.mockResolvedValueOnce({ success: false, error: { code: "IMAGE_DELETE_FAILED", message: "/private/path" } });
    const failed = await client.deleteDownloadedImage(messageId);
    expect(failed).toMatchObject({ success: false, error: { code: "IMAGE_DELETE_FAILED" } });
    expect(JSON.stringify(failed)).not.toContain("/private/path");
  });

  test("IT-IMG-06/07: an answer without a verified private file is not a success", async () => {
    const { native, client } = await ready();
    for (const data of [
      undefined,
      { ...image, uri: "https://example.com/a.jpg" },
      { ...image, uri: "" },
      { ...image, mimeType: "text/html" },
      { ...image, mimeType: "" },
      { ...image, size: 0 },
      { ...image, size: -1 },
      { ...image, size: 1.5 },
      { ...image, base64: "AAAA" },
      { uri: image.uri, size: 1 },
    ]) {
      native.downloadImage.mockResolvedValueOnce({ success: true, data });
      expect(await client.downloadImage(reference)).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
    }
  });

  test("a delete answer carrying data is not a success", async () => {
    const { native, client } = await ready();
    native.deleteDownloadedImage.mockResolvedValueOnce({ success: true, data: { freed: 1 } });
    expect(await client.deleteDownloadedImage(messageId)).toMatchObject({ success: false, error: { code: "INVALID_NATIVE_RESPONSE" } });
  });

  test("IT-IMG-17: downloads neither wait for nor block the inbox", async () => {
    const { native, client } = await ready();
    let finish!: (value: unknown) => void;
    native.downloadImage.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = client.downloadImage(reference);
    expect(await client.readInbox(1)).toMatchObject({ success: true });
    expect(await client.logout()).toMatchObject({ success: true });
    finish({ success: true, data: image });
    expect(await pending).toMatchObject({ success: true });
    native.downloadImage.mockResolvedValueOnce({ success: true, data: image });
    expect(await client.downloadImage(reference)).toMatchObject({ success: true });
  });

  test("B1: disconnect and logout reach native while a download is still pending", async () => {
    const { native, client } = await ready();
    native.downloadImage.mockImplementationOnce(() => new Promise(() => { /* never settles: a stalled transfer */ }));
    void client.downloadImage(reference);
    expect(await client.disconnect()).toMatchObject({ success: true });
    expect(await client.logout()).toMatchObject({ success: true });
    expect(native.disconnect).toHaveBeenCalledTimes(1);
    expect(native.logout).toHaveBeenCalledTimes(1);
  });

  test("a call before initialization or without the module keeps its own error", async () => {
    const client = createWhatsAppClient(() => null);
    expect(await client.downloadImage(reference)).toMatchObject({ success: false, error: { code: "MODULE_UNAVAILABLE" } });
    expect(await client.deleteDownloadedImage(messageId)).toMatchObject({ success: false, error: { code: "MODULE_UNAVAILABLE" } });
  });
});

// IT-MSG-07 (WA-14 review n2, decision 2026-10-10): an unknown date (absent or null) is valid and reaches the reader
// without a timestamp; a real date is kept; 0 and other non-dates are not an "unknown" marker and make the entry unreadable.
describe("IT-MSG-07 a message with an unknown date", () => {
  const { timestamp: _dropped, ...withoutTimestamp } = received;
  const entryFor = (timestamp: unknown) => parseInboxEntry(1, messagePayload(timestamp === "absent" ? withoutTimestamp : { ...withoutTimestamp, timestamp }));
  test.each([["absent", "absent"], ["null", null]])("a %s timestamp passes validation and reaches the reader with no date", (_name, value) => {
    const entry = entryFor(value);
    expect(entry.kind).toBe("message");
    if (entry.kind !== "message") return;
    expect(entry.message.text).toBe("hola");
    expect(entry.message.timestamp).toBeUndefined();
  });
  test("a real timestamp is delivered unchanged", () => {
    const entry = entryFor(1_700_000_000_000);
    expect(entry.kind === "message" && entry.message.timestamp).toBe(1_700_000_000_000);
  });
  test.each([0, -1, 1.5, "1700", Number.MAX_SAFE_INTEGER + 2])("%p is not a date and not an unknown marker: the entry is unreadable", (value) => {
    expect(entryFor(value).kind).toBe("unreadable");
  });
});

test("client parses a contactProfiles inbox entry", () => {
  const entry = (profiles: unknown) => JSON.stringify({ contractVersion: 2, kind: "contactProfiles", accountId: "1@lid", profiles });
  expect(parseInboxEntry(5, entry([{ chatId: "2@lid", username: "carla.rios" }])))
    .toEqual({ sequence: 5, kind: "contactProfiles", accountId: "1@lid", profiles: [{ chatId: "2@lid", username: "carla.rios" }] });
  expect(parseInboxEntry(6, entry([]))).toEqual({ sequence: 6, kind: "unreadable" });
  expect(parseInboxEntry(7, entry([{ chatId: "2@lid", username: "@carla" }]))).toEqual({ sequence: 7, kind: "unreadable" });
  expect(parseInboxEntry(8, entry([{ chatId: "2@lid", username: "carla rios" }]))).toEqual({ sequence: 8, kind: "unreadable" });
});

test("deleting the local data makes the next initialize reach native again, and is unavailable where the module cannot", async () => {
  const native = fakeNative();
  const deleteLocalData = jest.fn().mockResolvedValue({ success: true });
  const client = createWhatsAppClient(() => ({ ...native, deleteLocalData }));
  await client.initialize();
  expect(await client.deleteLocalData()).toMatchObject({ success: true });
  await client.initialize();
  expect(native.initialize).toHaveBeenCalledTimes(2);
  expect(await createWhatsAppClient(() => fakeNative()).deleteLocalData()).toMatchObject({ success: false, error: { code: "MODULE_UNAVAILABLE" } });
});
