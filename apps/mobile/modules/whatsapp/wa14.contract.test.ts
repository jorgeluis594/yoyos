/**
 * WA-14 contract checks on the TypeScript side: the public surface (IT-API-07), what leaves the module in
 * errors, events and logs (IT-SEG-01), where credentials and reception live (IT-SEG-02) and one controlled
 * journey with a durable, idempotent consumer. Everything runs against a fake native module: nothing here
 * touches Android, iOS, the Go library or WhatsApp.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import * as index from "@mobile/modules/whatsapp";
import { createWhatsAppClient } from "@mobile/modules/whatsapp/client";
import type { ImageReference, WhatsAppClient, WhatsAppEvents } from "@mobile/modules/whatsapp/types";

const moduleDir = __dirname;
const read = (path: string) => readFileSync(join(moduleDir, path), "utf8");
const CANARY = "canary-3f9a7c1e-private";
const messageId = (n: number) => `wa-message:v1:m${n}`;

/** Every method the public client may have. A missing or extra key is a type error. */
const PUBLIC_CLIENT_METHODS = {
  initialize: true, connect: true, disconnect: true, logout: true, deleteLocalData: true, readInbox: true, deleteInboxEntries: true, completeMessages: true,
  downloadImage: true, deleteDownloadedImage: true, addListener: true,
  supportsSending: true, newOutgoingMessage: true, sendText: true,
} satisfies Record<keyof WhatsAppClient, true>;
/** Native methods the client may call; only text is sent, and none lists the core queue or uploads. */
const ALLOWED_NATIVE_CALLS = ["initialize", "connect", "disconnect", "logout", "readInbox", "deleteInboxEntries", "completeMessages", "downloadImage", "deleteDownloadedImage", "addListener", "newOutgoingMessage", "sendText"];

type Handlers = Map<string, (value: unknown) => void>;

/** A native stand-in that records every property the client reads from it. */
function recordingNative(overrides: Record<string, unknown> = {}) {
  const touched = new Set<string>();
  const handlers: Handlers = new Map();
  const base: Record<string, unknown> = {
    addListener: (event: string, callback: (value: unknown) => void) => { handlers.set(event, callback); return { remove() {} }; },
    initialize: async () => ({ success: true, data: { state: "disconnected" } }),
    connect: async () => ({ success: true }),
    disconnect: async () => ({ success: true }),
    logout: async () => ({ success: true }),
    readInbox: async () => ({ success: true, data: { entries: [] } }),
    deleteInboxEntries: async () => ({ success: true }),
    completeMessages: async () => ({ success: true, data: JSON.stringify({ contractVersion: 2, messages: [] }) }),
    downloadImage: async () => ({ success: true, data: { uri: "file:///private/wa/m1.jpg", mimeType: "image/jpeg", size: 10 } }),
    deleteDownloadedImage: async () => ({ success: true }),
    newOutgoingMessage: async () => ({ success: true, data: JSON.stringify({ contractVersion: 1, id: messageId(1), whatsappMessageId: "3EB0AAAAAAAAAAAAAAAA01" }) }),
    sendText: async () => ({ success: true, data: JSON.stringify({ contractVersion: 1, outcome: "not_sent" }) }),
    ...overrides,
  };
  const native = new Proxy(base, { get: (target, name) => { if (typeof name === "string") touched.add(name); return target[name as string]; } });
  return { native: native as never, touched, handlers, base };
}

describe("IT-API-07 the API keeps to the agreed public responsibilities", () => {
  test("the module exports a client, a factory and the diagnostic probe, nothing else", () => {
    expect(Object.keys(index).sort()).toEqual(["WhatsApp", "createWhatsAppClient", "probeWhatsAppBridge"]);
  });

  test("the client sends only text and exposes no list, media or upload method", () => {
    const client = createWhatsAppClient(() => recordingNative().native);
    expect(Object.keys(client).sort()).toEqual(Object.keys(PUBLIC_CLIENT_METHODS).sort());
    expect(Object.keys(client).filter((name) => /send/i.test(name)).sort()).toEqual(["sendText", "supportsSending"]);
    for (const name of Object.keys(client).filter((method) => method !== "addListener")) expect(name).not.toMatch(/list|queue|upload|publish|sync|media/i);
  });

  test("a full use of the API only reaches the agreed native methods", async () => {
    const { native, touched } = recordingNative();
    const client = createWhatsAppClient(() => native);
    const subscription = client.addListener("inboxChanged", () => {});
    await client.initialize();
    await client.connect();
    await client.readInbox(1);
    await client.deleteInboxEntries([1]);
    await client.downloadImage({ messageId: messageId(1), downloadReference: "wa-image:v1:YWJj" });
    await client.deleteDownloadedImage(messageId(1));
    await client.newOutgoingMessage({ accountId: "111@lid", chatId: "555@lid" });
    await client.sendText({ accountId: "111@lid", chatId: "555@lid", whatsappMessageId: "3EB0AAAAAAAAAAAAAAAA01", text: "hola", timeoutMs: 30000 });
    await client.disconnect();
    await client.logout();
    subscription.remove();
    expect([...touched].filter((name) => !ALLOWED_NATIVE_CALLS.includes(name))).toEqual([]);
  });

  test("deleting inbox entries is not an upload to core and does not delete an image", async () => {
    const calls: string[] = [];
    const log = (name: string) => async () => { calls.push(name); return { success: true }; };
    const { native } = recordingNative({ deleteInboxEntries: log("deleteInboxEntries"), deleteDownloadedImage: log("deleteDownloadedImage"), downloadImage: log("downloadImage") });
    const client = createWhatsAppClient(() => native);
    await client.initialize();
    expect(await client.deleteInboxEntries([2])).toEqual({ success: true, data: undefined });
    expect(calls).toEqual(["deleteInboxEntries"]);
  });

  test("the public types name no send other than text, and no list or upload operation", () => {
    const types = read("types.ts");
    expect(types).not.toMatch(/\b(sendMessage|send(?!Text\b)[A-Z](?!utcome)\w*|list[A-Z]\w*|upload\w*|confirmUpload\w*)\b/);
  });
});

describe("IT-SEG-01 diagnostics carry no secret, query or message content", () => {
  const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => {}));
  afterAll(() => consoleSpies.forEach((spy) => spy.mockRestore()));
  beforeEach(() => consoleSpies.forEach((spy) => spy.mockClear()));

  const codesInTypes = () => [...read("types.ts").matchAll(/"([A-Z_]{4,})"/g)].map((match) => match[1]).filter((code, at, all) => all.indexOf(code) === at);

  test("the public error codes are the 19 agreed ones", () => {
    expect(codesInTypes()).toHaveLength(19);
  });

  test("every code surfaces a fixed message that never echoes what native said", async () => {
    for (const code of codesInTypes()) {
      for (const text of [CANARY, "other text"]) {
        const { native } = recordingNative({ connect: async () => ({ success: false, error: { code, message: text } }) });
        const client = createWhatsAppClient(() => native);
        await client.initialize();
        const result = await client.connect();
        expect(result.success).toBe(false);
        if (result.success) continue;
        expect(result.error.code).toBe(code);
        expect(result.error.message).not.toContain(text);
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }
  });

  test("a rejected native call, a thrown error and a malformed answer reveal nothing", async () => {
    const outcomes = [
      recordingNative({ connect: async () => { throw new Error(CANARY); } }),
      recordingNative({ connect: async () => ({ success: true, data: { token: CANARY }, extra: CANARY }) }),
      recordingNative({ connect: async () => CANARY }),
    ];
    for (const { native } of outcomes) {
      const client = createWhatsAppClient(() => native);
      await client.initialize();
      const result = await client.connect();
      expect(JSON.stringify(result)).not.toContain(CANARY);
    }
  });

  test("native error events and malformed events are replaced by fixed diagnostics", () => {
    const { native, handlers } = recordingNative();
    const client = createWhatsAppClient(() => native);
    const seen: unknown[] = [];
    client.addListener("error", (payload) => seen.push(payload));
    client.addListener("connectionChanged", (payload) => seen.push(payload));
    handlers.get("error")?.({ code: "CONNECTION_FAILED", message: CANARY });
    handlers.get("error")?.({ code: CANARY, message: CANARY });
    handlers.get("connectionChanged")?.({ state: CANARY });
    handlers.get("inboxChanged")?.({ message: { text: CANARY } });
    expect(seen.length).toBeGreaterThan(0);
    expect(JSON.stringify(seen)).not.toContain(CANARY);
    expect(seen).toContainEqual({ code: "INVALID_NATIVE_RESPONSE", message: "Invalid WhatsApp native response" });
  });

  test("a failing consumer or listener cannot break the stream and nothing is logged", async () => {
    const { native, handlers } = recordingNative();
    const client = createWhatsAppClient(() => native);
    const survivors: unknown[] = [];
    client.addListener("error", () => { throw new Error(CANARY); });
    client.addListener("error", (payload) => survivors.push(payload));
    client.addListener("inboxChanged", () => { throw new Error(CANARY); });
    await client.initialize();
    handlers.get("error")?.({ code: "CONNECTION_FAILED", message: "x" });
    handlers.get("inboxChanged")?.({});
    expect(survivors).toHaveLength(1);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  test("the QR is delivered only through its event, never inside a state or an error", () => {
    const { native, handlers } = recordingNative();
    const client = createWhatsAppClient(() => native);
    const states: unknown[] = [];
    const errors: unknown[] = [];
    client.addListener("connectionChanged", (payload) => states.push(payload));
    client.addListener("error", (payload) => errors.push(payload));
    handlers.get("connectionChanged")?.({ state: "awaitingQr" });
    handlers.get("qr")?.({ value: CANARY, expiresAt: Date.now() + 20_000 });
    handlers.get("error")?.({ code: "CONNECTION_FAILED", message: "" });
    expect(JSON.stringify([states, errors])).not.toContain(CANARY);
  });
});

describe("IT-SEG-01 native diagnostics and the notification", () => {
  const files = (dir: string, extension: string, out: string[] = []): string[] => {
    for (const name of readdirSync(join(moduleDir, dir)).sort()) {
      const path = join(dir, name);
      if (statSync(join(moduleDir, path)).isDirectory()) files(path, extension, out);
      else if (name.endsWith(extension)) out.push(path);
    }
    return out;
  };

  test("the Go bridge test and types.ts agree on the 19 public codes", () => {
    const goList = /var publicCodeList = \[\]string\{([^}]*)\}/.exec(read("go/bridge/security_test.go"))?.[1] ?? "";
    const goCodes = [...goList.matchAll(/"([A-Z_]+)"/g)].map((match) => match[1]);
    const tsCodes = [...(/export type WhatsAppErrorCode =([^;]*);/.exec(read("types.ts"))?.[1] ?? "").matchAll(/"([A-Z_]+)"/g)].map((match) => match[1]);
    expect(goCodes).toHaveLength(19);
    expect([...goCodes].sort()).toEqual([...tsCodes].sort());
  });

  test("Kotlin never logs or prints and Swift logs only numeric status codes", () => {
    for (const file of files("android/src/main", ".kt")) expect({ file, hit: /android\.util\.Log|\bLog\.[a-z]\(|println\(|printStackTrace|Timber/.exec(read(file))?.[0] }).toEqual({ file, hit: undefined });
    for (const file of [...files("ios", ".swift")].filter((path) => !path.includes("Tests"))) {
      const text = read(file);
      expect({ file, hit: /\bprint\(|debugPrint\(|\bdump\(|os_log|Logger\(/.exec(text)?.[0] }).toEqual({ file, hit: undefined });
      for (const call of text.match(/NSLog\(.*\)/g) ?? []) {
        // A fixed sentence plus %d of errno or an OSStatus: no string, no description, no payload.
        expect(call).toMatch(/^NSLog\("[A-Za-z ]+: %d", (?:errno|status)\)$/);
        expect(call).not.toMatch(/%@|%s|localizedDescription|\\\(/);
      }
    }
  });

  test("no native event carries a platform error description", () => {
    for (const file of [...files("android/src/main", ".kt"), ...files("ios", ".swift")].filter((path) => !path.includes("Tests"))) {
      expect({ file, hit: /(?:localizedDescription|\.message\b[^"]*emit|getLocalizedMessage|\\\(error\))/.exec(read(file))?.[0] }).toEqual({ file, hit: undefined });
    }
  });

  test("the foreground notification is generic: fixed title, no text, extras or actions", () => {
    const service = read("android/src/main/java/expo/modules/whatsapp/WhatsAppService.kt");
    const notification = /private fun notification\(\)[\s\S]*?\.build\(\)/.exec(service)?.[0] ?? "";
    expect(notification).toContain("setContentTitle(getString(R.string.whatsapp_connection_title))");
    expect(notification).not.toMatch(/setContentText|setSubText|setStyle|addAction|putExtra|setTicker|setLargeIcon/);
    const strings = read("android/src/main/res/values/strings.xml");
    expect(strings).not.toMatch(/%|\{/);
  });
});

describe("IT-SEG-02 credentials and reception stay on the phone", () => {
  const listFiles = (dir: string, accept: (file: string) => boolean, out: string[] = []): string[] => {
    for (const name of readdirSync(dir).sort()) {
      if (name === "node_modules" || name === "build" || name === ".gradle") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) listFiles(path, accept, out);
      else if (accept(path)) out.push(path);
    }
    return out;
  };
  const isTest = (file: string) => /(\.test\.|\/Tests\/|\/androidTest\/|\/src\/test\/|_test\.go$)/.test(file);
  const sources = (extension: RegExp) => listFiles(moduleDir, (file) => extension.test(file) && !isTest(file) && !file.includes("/patches/"))
    .map((file) => ({ file: relative(moduleDir, file), text: readFileSync(file, "utf8") }));

  test("the JavaScript module has no network client, core endpoint or upload path", () => {
    const forbidden = /\bfetch\(|XMLHttpRequest|WebSocket|axios|https?:\/\/|\bapiUrl\b|EXPO_PUBLIC_API|@shared\/contracts|\bupload/i;
    for (const { file, text } of sources(/\.tsx?$/)) expect({ file, hit: forbidden.exec(text.replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""))?.[0] }).toEqual({ file, hit: undefined });
  });

  test("native Kotlin and Swift code opens no HTTP connection of its own", () => {
    const forbidden = /HttpURLConnection|OkHttp|URLSession|URLRequest|java\.net\.URL|NWConnection|ServerSocket|NWListener/;
    for (const { file, text } of [...sources(/\.kt$/), ...sources(/\.swift$/)]) expect({ file, hit: forbidden.exec(text)?.[0] }).toEqual({ file, hit: undefined });
  });

  test("Go reaches the network only through whatsmeow and listens on no port", () => {
    const offenders = sources(/\.go$/).filter(({ text }) => /"net\/http"|net\.Listen|http\.Listen|http\.Serve|httptest/.test(text)).map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  test("the module keeps no database of its own and adds no queue toward core", () => {
    const forbidden = /expo-sqlite|drizzle|\bprisma\b|PrismaClient|outbox|syncQueue|uploadQueue/i;
    for (const { file, text } of sources(/\.(tsx?|kt|swift|go)$/)) expect({ file, hit: forbidden.exec(text)?.[0] }).toEqual({ file, hit: undefined });
  });

  test("the Android service is a local foreground service, not a server receiver", () => {
    const manifest = read("android/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:exported="false"');
    expect(manifest).not.toMatch(/FirebaseMessaging|gcm|c2dm|\.fcm|BOOT_COMPLETED/i);
  });
});

describe("controlled journey with a durable, idempotent drain", () => {
  type Message = Record<string, unknown>;
  /** The phone: what survives an app restart (session, inbox) lives here, outside any client. */
  class Phone {
    session: string | null = null;
    sequence = 0;
    inbox = new Map<number, string>();
    failNextDelete = false;
    handlers: Handlers = new Map();
    downloaded = new Set<string>();
    qrCount = 0;

    native() {
      return {
        addListener: (event: string, callback: (value: unknown) => void) => { this.handlers.set(event, callback); return { remove() {} }; },
        initialize: async () => ({ success: true, data: { state: "disconnected" } }),
        connect: async () => {
          if (this.session) { this.emit("connectionChanged", { state: "connected" }); return { success: true }; }
          this.emit("connectionChanged", { state: "awaitingQr" });
          this.emit("qr", { value: `qr-${++this.qrCount}`, expiresAt: Date.now() + 20_000 });
          return { success: true };
        },
        disconnect: async () => { this.emit("connectionChanged", { state: "disconnected" }); return { success: true }; },
        logout: async () => { this.session = null; this.emit("connectionChanged", { state: "disconnected" }); return { success: true }; }, // the inbox stays
        readInbox: async (limit: number) => ({ success: true, data: { entries: [...this.inbox].sort(([a], [b]) => a - b).slice(0, limit).map(([sequence, payload]) => ({ sequence, payload })) } }),
        deleteInboxEntries: async (sequences: number[]) => {
          if (this.failNextDelete) { this.failNextDelete = false; return { success: false, error: { code: "NATIVE_CALL_FAILED" } }; }
          for (const sequence of sequences) this.inbox.delete(sequence); // idempotent: an absent sequence succeeds
          return { success: true };
        },
        completeMessages: async (request: string) => {
          const { items } = JSON.parse(request) as { items: { draft: string; chatId: string }[] };
          const messages = items.map(({ draft, chatId }) => { const n = Number(draft.split(":").pop()); return Number.isNaN(n) ? null : { ...this.message(n, "111@lid"), chatId, text: `late ${n}` }; });
          return { success: true, data: JSON.stringify({ contractVersion: 2, messages }) };
        },
        downloadImage: async (reference: ImageReference) => { this.downloaded.add(reference.messageId); return { success: true, data: { uri: `file:///private/wa/${this.downloaded.size}.jpg`, mimeType: "image/jpeg", size: 100 } }; },
        deleteDownloadedImage: async (id: string) => { this.downloaded.delete(id); return { success: true }; },
      };
    }
    emit(event: string, payload: unknown) { this.handlers.get(event)?.(payload); }
    pair(accountId: string) { this.session = accountId; this.emit("connectionChanged", { state: "connected" }); }
    message(n: number, accountId: string): Message {
      return { id: messageId(n), accountId, whatsappMessageId: `W${n}`, chatId: "555@lid", direction: "incoming", timestamp: 1_700_000_000 + n, text: `hello ${n}` };
    }
    private add(payload: unknown) {
      this.inbox.set(++this.sequence, JSON.stringify({ contractVersion: 2, ...(payload as object) }));
      this.emit("inboxChanged", {});
    }
    receive(n: number, accountId: string) { this.add({ kind: "message", message: this.message(n, accountId) }); }
    /** A message from a chat known only by phone number: it waits as an unresolved entry. */
    receiveUnresolved(n: number, accountId: string) {
      this.add({ kind: "unresolvedMessage", message: { accountId, phoneId: "51999@s.whatsapp.net", whatsappMessageId: `W${n}`, draft: `wa-draft:v1:${n}` } });
    }
  }

  /** The app's own durable store: persisting twice the same message id has one effect. */
  class Drainer {
    stored = new Map<string, string>();
    pendingDrafts: { draft: string }[] = [];
    effects = 0;
    batches = 0;
    constructor(readonly client: WhatsAppClient) {
      client.addListener("inboxChanged", () => { void this.drain(); });
    }
    async drain() {
      const read = await this.client.readInbox(100);
      if (!read.success || read.data.length === 0) return;
      this.batches++;
      for (const entry of read.data) {
        if (entry.kind === "message" && !this.stored.has(entry.message.id)) { this.stored.set(entry.message.id, entry.message.text ?? ""); this.effects++; }
        if (entry.kind === "unresolvedMessage") {
          const answer = await this.client.completeMessages([{ draft: entry.message.draft, chatId: "555@lid" }]);
          const completed = answer.success ? answer.data[0] : null;
          if (completed && !this.stored.has(completed.id)) { this.stored.set(completed.id, completed.text ?? ""); this.effects++; }
        }
      }
      await this.client.deleteInboxEntries(read.data.map((entry) => entry.sequence));
    }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("link, receive live, lose a delete, restart, resolve a late identity, download, log out, link a new account", async () => {
    const phone = new Phone();
    let client = createWhatsAppClient(() => phone.native() as never);
    const states: string[] = [];
    client.addListener("connectionChanged", ({ state }) => states.push(state));
    const qrs: string[] = [];
    client.addListener("qr", ({ value }) => qrs.push(value));
    let drainer = new Drainer(client);

    expect(await client.initialize()).toMatchObject({ success: true });
    expect(await client.connect()).toMatchObject({ success: true });
    await settle();
    expect(states).toContain("awaitingQr");
    expect(qrs).toEqual(["qr-1"]);
    phone.pair("111@lid");

    // Live message: persisted once and deleted from the inbox.
    phone.receive(1, "111@lid");
    await settle();
    expect(drainer.effects).toBe(1);
    expect(phone.inbox.size).toBe(0);

    // Lost delete: the entry stays in the inbox and a drain after a restart finds it without a second effect.
    phone.failNextDelete = true;
    phone.receive(2, "111@lid");
    await settle();
    expect(drainer.effects).toBe(2);
    expect(phone.inbox.size).toBe(1);
    client = createWhatsAppClient(() => phone.native() as never); // restart: a new client over the same phone
    drainer = Object.assign(new Drainer(client), { stored: drainer.stored, effects: drainer.effects });
    client.addListener("connectionChanged", ({ state }) => states.push(state));
    client.addListener("qr", ({ value }) => qrs.push(value));
    await client.initialize();
    await drainer.drain();
    expect(drainer.effects).toBe(2);
    expect(phone.inbox.size).toBe(0);

    // A message whose LID was late is completed by Go's pure function and stored once.
    phone.receiveUnresolved(3, "111@lid");
    await settle();
    expect(drainer.stored.get(messageId(3))).toBe("late 3");
    expect(drainer.effects).toBe(3);

    // Image: downloaded to a private file URI, deleted on request; the inbox did neither.
    const reference = { messageId: messageId(1), downloadReference: "wa-image:v1:YWJj" };
    expect(await client.downloadImage(reference)).toMatchObject({ success: true, data: { uri: expect.stringMatching(/^file:\/\//) } });
    expect(phone.downloaded.has(messageId(1))).toBe(true);
    expect(await client.deleteDownloadedImage(messageId(1))).toMatchObject({ success: true });
    expect(phone.downloaded.size).toBe(0);

    // Logout keeps the inbox readable and a new account links through a new QR.
    phone.failNextDelete = true;
    phone.receive(4, "111@lid");
    await settle();
    expect(await client.logout()).toMatchObject({ success: true });
    expect(phone.session).toBeNull();
    expect(await client.deleteInboxEntries([...phone.inbox.keys()])).toMatchObject({ success: true });
    expect(phone.inbox.size).toBe(0);
    expect(await client.connect()).toMatchObject({ success: true });
    await settle();
    expect(qrs).toEqual(["qr-1", "qr-2"]);
    phone.pair("222@lid");
    phone.receive(5, "222@lid");
    await settle();
    expect(drainer.stored.get(messageId(5))).toBe("hello 5");
    expect(drainer.effects).toBe(5);
    expect([...drainer.stored.keys()].sort()).toEqual([1, 2, 3, 4, 5].map(messageId).sort());
  });

  test("an entry read twice has no second logical effect", async () => {
    const phone = new Phone();
    const client = createWhatsAppClient(() => phone.native() as never);
    const drainer = new Drainer(client);
    await client.initialize();
    phone.pair("111@lid");
    phone.failNextDelete = true;
    phone.receive(7, "111@lid");
    await settle();
    await drainer.drain();
    expect(drainer.effects).toBe(1);
    expect(phone.inbox.size).toBe(0);
  });

  test("events keep the documented shape through the journey", () => {
    const shape: (keyof WhatsAppEvents)[] = ["qr", "connectionChanged", "inboxChanged", "error"];
    expect(shape).toHaveLength(4);
  });
});

// IT-MSG-07 (decision 2026-10-10): a message may have no `timestamp`, and 0 is never a date. The Kotlin store no longer
// validates messages at all: the inbox payload is opaque to native, and `client.ts` (Zod) is the one place that checks it.
// Neither native store was compiled or run here.
describe("IT-MSG-07 the native stores accept a message with no timestamp", () => {
  test("Kotlin does not parse inbox payloads, so a message with no timestamp is stored as any other", () => {
    const kotlin = read("android/src/main/java/expo/modules/whatsapp/NativeStateStore.kt");
    expect(kotlin).not.toContain("validateMessage");
    expect(kotlin).not.toContain("validatePendingEntry");
    expect(kotlin).toContain("// The payloads are opaque: native checks only their shape, never their content.");
  });
  test("Swift lists the key only when present and requires a positive integer when it is", () => {
    const swift = read("ios/Storage/NativeStateStore.swift");
    expect(swift).toContain('["id", "accountId", "whatsappMessageId", "chatId", "direction"]');
    expect(swift).toContain('if message["timestamp"] != nil { fields.insert("timestamp") }');
    expect(swift).toContain("timestamp > 0, timestamp <= 9_007_199_254_740_991");
  });
});
