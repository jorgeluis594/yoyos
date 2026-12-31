import { err, ok } from "@shared/functional";
import { createSyncWorker, type SyncWorkerDeps } from "@mobile/features/whatsapp/application/sync-messages";
import type { MessageApi, MessageKind, MessageStore, SentCopy, Session, TakenLink, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, CoreMessageId, ImageDownloadReference, LinkId, NativeMessageId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import type { RejectCode } from "@mobile/features/whatsapp/domain/sync-policy";
import type { TransportError } from "@mobile/shared/application/transport-error";

const now = new Date(1_000_000);
const session = (generation = 1): Session => ({ companyId: "c1" as CompanyId, userId: "u1" as UserId, generation });

function message(n: number, companyId = "c1", attempts = 0): StoredMessage {
  return {
    id: `wa-message:v1:m${n}` as NativeMessageId, accountId: "1@lid" as never, chatId: "2@lid" as never, whatsappMessageId: `W${n}` as never,
    direction: "incoming", sentAt: new Date(n), content: { type: "text", text: "t" }, history: false, linkId: "l" as LinkId, companyId: companyId as CompanyId,
    coreImageId: null, contact: { phone: null, username: null }, arrivalSeq: n, storedAt: now, sync: { state: "pending", attempts, nextAttemptAt: now }, send: { kind: "sent" }, sentByUserId: null,
  };
}

function imageMessage(n: number, coreImageId: string | null = null, direction: "incoming" | "outgoing" = "incoming"): StoredMessage {
  return { ...message(n), direction, coreImageId, content: { type: "image", caption: null, mimeType: "image/jpeg", size: 5, reference: "wa-image:v1:secret" as ImageDownloadReference } };
}

const photoReady = (m: StoredMessage) => m.content.type !== "image" || m.coreImageId !== null;

type Download = Awaited<ReturnType<WhatsAppGateway["downloadImage"]>>;
type Upload = Awaited<ReturnType<SyncWorkerDeps["uploadImage"]>>;
const uploaded = (id = "00000000-0000-4000-8000-0000000000aa") => ok({ id });

function setup(initial: StoredMessage[], respond: (m: StoredMessage) => ReturnType<MessageApi["register"]> | Awaited<ReturnType<MessageApi["register"]>>,
  media: { download?: () => Download; upload?: () => Upload | Promise<Upload> } = {},
  options: { historyAllowed?: () => boolean; whatsAppConnected?: () => boolean; takenLinks?: () => readonly TakenLink[]; recordTakenLink?: () => ReturnType<SyncWorkerDeps["orderLinks"]["recordTakenLink"]> } = {}) {
  const rows = new Map(initial.map((m) => [m.id, m]));
  const sent: string[] = [];
  const marks: string[] = [];
  const retries: { id: string; attempts: number; at: Date }[] = [];
  const calls: string[] = [];
  const reads: MessageKind[] = [];
  let currentSession: Session | null = session();
  const store = {
    nextPending: async (companyId: CompanyId, at: Date, limit: number, kind: MessageKind, photosToo: boolean) => {
      reads.push(kind);
      return ok([...rows.values()]
        .filter((m) => m.companyId === companyId && m.history === (kind === "history") && m.sync.state === "pending" && m.sync.nextAttemptAt <= at && (photosToo || photoReady(m))).slice(0, limit));
    },
    nextRetryAt: async (companyId: CompanyId, kind: MessageKind, photosToo: boolean) => {
      const times = [...rows.values()].flatMap((m) => m.companyId === companyId && m.history === (kind === "history") && m.sync.state === "pending" && (photosToo || photoReady(m)) ? [m.sync.nextAttemptAt.getTime()] : []);
      return ok(times.length === 0 ? null : new Date(Math.min(...times)));
    },
    markSynced: async ({ id }: SentCopy, core: CoreMessageId) => { marks.push(`synced:${id}`); const m = rows.get(id)!; rows.set(id, { ...m, sync: { state: "synced", coreMessageId: core, syncedAt: now } }); return ok(undefined); },
    markRejected: async ({ id }: SentCopy, code: RejectCode) => { marks.push(`rejected:${code}`); const m = rows.get(id)!; rows.set(id, { ...m, sync: { state: "rejected", code, at: now } }); return ok(undefined); },
    saveCoreImageId: async (id: NativeMessageId, imageId: string) => { calls.push(`save:${imageId}`); rows.set(id, { ...rows.get(id)!, coreImageId: imageId }); return ok(undefined); },
    clearCoreImageId: async (id: NativeMessageId) => { calls.push("clear"); rows.set(id, { ...rows.get(id)!, coreImageId: null }); return ok(undefined); },
    markRetry: async ({ id }: SentCopy, attempts: number, at: Date) => { retries.push({ id, attempts, at }); const m = rows.get(id)!; rows.set(id, { ...m, sync: { state: "pending", attempts, nextAttemptAt: at } }); return ok(undefined); },
    nextTakenLinks: async () => ok(options.takenLinks?.() ?? []),
    nextTakenRetryAt: async () => ok(null),
    closeTakenLink: async () => { calls.push("taken"); return ok(undefined); },
    retryTakenLink: async () => ok(undefined),
  } as unknown as MessageStore;
  const api: MessageApi = { register: async (m) => { sent.push(m.id); calls.push(`register:${m.coreImageId}`); return respond(rows.get(m.id)!); } };
  const images = {
    downloadImage: async () => { calls.push("download"); return (media.download ?? (() => ok({ uri: "file:///x", mimeType: "image/png", size: 1 })))(); },
    deleteDownloadedImage: async () => { calls.push("delete"); return ok(undefined); },
  } as SyncWorkerDeps["images"];
  const uploadImage: SyncWorkerDeps["uploadImage"] = async (uri, mimeType) => { calls.push(`upload:${uri}:${mimeType}`); return (media.upload ?? (() => uploaded()))(); };
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const worker = createSyncWorker({
    store, api, orderLinks: { recordTakenLink: options.recordTakenLink ?? (async () => ok(undefined)) }, images, uploadImage, session: () => currentSession, now: () => now, random: () => 0.5,
    historyAllowed: options.historyAllowed ?? (() => true),
    whatsAppConnected: options.whatsAppConnected ?? (() => true),
    schedule: (ms, run) => { const timer = { ms, run, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
  });
  return { worker, sent, marks, retries, rows, timers, calls, reads, setSession: (s: Session | null) => { currentSession = s; } };
}

const stored = (id = "00000000-0000-4000-8000-000000000001") => ok({ status: "stored" as const, messageId: id as CoreMessageId });
const failure = (code: TransportError["code"], status?: number) => err<TransportError>({ code, message: "m", ...(status ? { http: { status, body: {} } } : {}) });

test("sends pending messages one at a time in arrival order", async () => {
  const { worker, sent } = setup([message(2), message(1), message(3)].sort((a, b) => a.arrivalSeq - b.arrivalSeq), () => stored());
  await worker.runOnce();
  expect(sent).toEqual([message(1).id, message(2).id, message(3).id]);
});

test("without WhatsApp a photo waits for the connection without spending attempts, and the rest goes up", async () => {
  let connected = false;
  const { worker, sent, retries, timers, calls } = setup([imageMessage(1), message(2), imageMessage(3, "00000000-0000-4000-8000-0000000000bb")], () => stored(), {}, { whatsAppConnected: () => connected });
  await worker.runOnce();
  expect(sent).toEqual([message(2).id, message(3).id]);
  expect(calls).not.toContain("download");
  expect(retries).toEqual([]);
  expect(timers).toEqual([]);

  connected = true;
  await worker.runOnce();
  expect(sent).toEqual([message(2).id, message(3).id, message(1).id]);
});

test("marks stored and duplicate responses as synced with the core message id", async () => {
  const { worker, rows } = setup([message(1), message(2)], (m) => ok({ status: m.arrivalSeq === 1 ? "stored" as const : "duplicate" as const, messageId: `core-${m.arrivalSeq}` as CoreMessageId }));
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 2, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(rows.get(message(2).id)?.sync).toMatchObject({ state: "synced", coreMessageId: "core-2" });
});

test("marks permanent rejections and continues with the next message", async () => {
  const { worker, sent, marks } = setup([message(1), message(2)], (m) => m.arrivalSeq === 1 ? failure("API_ERROR", 400) : stored());
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  expect(sent).toHaveLength(2);
  expect(marks[0]).toBe("rejected:INVALID_INPUT");
});

test("schedules a retry with backoff for retryable errors", async () => {
  const { worker, retries, timers, sent } = setup([message(1, "c1", 2), message(2)], () => failure("SERVER_ERROR", 500));
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 2, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(sent).toHaveLength(2);
  expect(retries[0]).toMatchObject({ attempts: 3, at: new Date(now.getTime() + 8000) });
  expect(retries[1]).toMatchObject({ attempts: 1, at: new Date(now.getTime() + 2000) });
  expect(timers).toHaveLength(1);
  expect(timers[0]?.ms).toBe(2000);
});

test("stops the batch after a network or rate-limit error", async () => {
  for (const code of ["NETWORK_ERROR", "RATE_LIMITED"] as const) {
    const { worker, sent } = setup([message(1), message(2)], () => failure(code));
    await worker.runOnce();
    expect(sent).toHaveLength(1);
  }
});

test("never sends messages of another company", async () => {
  const { worker, sent } = setup([message(1, "c2"), message(2)], () => stored());
  await worker.runOnce();
  expect(sent).toEqual([message(2).id]);
});

test("leaves the message pending without an attempt when the session generation changes mid-run", async () => {
  let ctx: ReturnType<typeof setup> | undefined;
  ctx = setup([message(1), message(2)], () => { ctx?.setSession(session(2)); return failure("OPERATION_CANCELLED"); });
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(ctx.sent).toHaveLength(1);
  expect(ctx.retries).toEqual([]);
  expect(ctx.rows.get(message(1).id)?.sync).toMatchObject({ state: "pending", attempts: 0 });
});

test("stops with SESSION_BLOCKED without changing any message", async () => {
  const { worker, marks, retries, rows } = setup([message(1), message(2)], () => failure("UNAUTHENTICATED", 401));
  expect(await worker.runOnce()).toMatchObject({ success: false, error: { code: "SESSION_BLOCKED" } });
  expect(marks).toEqual([]);
  expect(retries).toEqual([]);
  expect(rows.get(message(1).id)?.sync.state).toBe("pending");
});

test("stops after one send when Core refuses the access, leaving every message untouched", async () => {
  for (const code of ["ACCESS_DEACTIVATED", "PERMISSION_DENIED", "FEATURE_OFF"] as const) {
    const { worker, sent, marks, retries, timers } = setup([message(1), message(2)], () => failure(code, 403));
    expect(await worker.runOnce()).toMatchObject({ success: false, error: { code: "SESSION_BLOCKED" } });
    expect(sent).toHaveLength(1);
    expect(marks).toEqual([]);
    expect(retries).toEqual([]);
    expect(timers).toEqual([]);
  }
});

test("returns NO_SESSION and sends nothing without a session", async () => {
  const { worker, sent, setSession } = setup([message(1)], () => stored());
  setSession(null);
  expect(await worker.runOnce()).toMatchObject({ success: false, error: { code: "NO_SESSION" } });
  expect(sent).toEqual([]);
});

test("starts a single run for several wakes while idle", async () => {
  const { worker, sent } = setup([message(1)], () => stored());
  worker.wake(); worker.wake(); worker.wake();
  await new Promise((resolve) => setImmediate(resolve));
  expect(sent).toHaveLength(1);
});

test("runs exactly once more when woken during a run", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const ctx = setup([message(1)], async () => { calls += 1; await gate; return stored(); });
  ctx.worker.wake();
  await new Promise((resolve) => setImmediate(resolve));
  ctx.rows.set(message(2).id, message(2));
  ctx.worker.wake(); ctx.worker.wake();
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toBe(2);
  expect(ctx.sent).toEqual([message(1).id, message(2).id]);
});

test("keeps syncing pending messages of an ended link of the same company", async () => {
  const ended = { ...message(1), linkId: "old-link" as LinkId };
  const { worker, sent } = setup([ended], () => stored());
  await worker.runOnce();
  expect(sent).toEqual([ended.id]);
});

test("stop cancels the scheduled retry", async () => {
  const { worker, timers } = setup([message(1)], () => failure("SERVER_ERROR", 500));
  await worker.runOnce();
  worker.stop();
  expect(timers[0]?.cancelled).toBe(true);
});

test("reports synced, retried and rejected counts", async () => {
  const { worker } = setup([message(1), message(2), message(3)], (m) => m.arrivalSeq === 1 ? stored() : m.arrivalSeq === 2 ? failure("SERVER_ERROR", 500) : failure("API_ERROR", 413));
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 1, rejected: 1, historySynced: 0, historyStopped: false } });
});

test("rejects a message that fails local contract validation instead of retrying it", async () => {
  const { worker, marks, retries } = setup([message(1)], () => err({ code: "INVALID_MESSAGE", message: "m" }));
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  expect(marks).toEqual(["rejected:INVALID_INPUT"]);
  expect(retries).toHaveLength(0);
});

test("schedules a timer for pending messages retried by an earlier run", async () => {
  const later: StoredMessage = { ...message(1), sync: { state: "pending", attempts: 3, nextAttemptAt: new Date(now.getTime() + 300_000) } };
  const { worker, sent, timers } = setup([later], () => stored());
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(sent).toHaveLength(0);
  expect(timers).toHaveLength(1);
  expect(timers[0]?.ms).toBe(300_000);
});

test("waits for the backoff when a network error stops a batch with due messages left", async () => {
  const { worker, sent, timers } = setup([message(1), message(2)], () => failure("NETWORK_ERROR"));
  await worker.runOnce();
  expect(sent).toHaveLength(1);
  expect(timers).toHaveLength(1);
  expect(timers[0]?.ms).toBe(2000);
});

test("does not schedule a timer after the operation is cancelled", async () => {
  const { worker, sent, timers } = setup([message(1), message(2)], () => failure("OPERATION_CANCELLED"));
  await worker.runOnce();
  expect(sent).toHaveLength(1);
  expect(timers).toHaveLength(0);
});

const aa = "00000000-0000-4000-8000-0000000000aa";
const wa = (code: string) => err({ code, message: "m" }) as Download;

test("downloads, uploads with the real mimeType, saves coreImageId and registers an image message", async () => {
  const { worker, calls, rows } = setup([imageMessage(1)], () => stored());
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(calls).toEqual(["download", `upload:file:///x:image/png`, "delete", `save:${aa}`, `register:${aa}`]);
  expect(rows.get(imageMessage(1).id)?.coreImageId).toBe(aa);
});

test("does not download or upload again when coreImageId exists", async () => {
  const { worker, calls } = setup([imageMessage(1, aa)], () => stored());
  await worker.runOnce();
  expect(calls).toEqual([`register:${aa}`]);
});

test("deletes the downloaded file after a successful upload and after a failed one", async () => {
  const ok1 = setup([imageMessage(1)], () => stored());
  await ok1.worker.runOnce();
  expect(ok1.calls).toContain("delete");
  const failed = setup([imageMessage(1)], () => stored(), { upload: () => failure("SERVER_ERROR", 500) });
  await failed.worker.runOnce();
  expect(failed.calls).toEqual(["download", "upload:file:///x:image/png", "delete"]);
  expect(failed.sent).toEqual([]);
});

test("registers text messages without touching images", async () => {
  const { worker, calls } = setup([message(1)], () => stored());
  await worker.runOnce();
  expect(calls).toEqual(["register:null"]);
});

test("uploads outgoing images too", async () => {
  const { worker, calls } = setup([imageMessage(1, null, "outgoing")], () => stored());
  await worker.runOnce();
  expect(calls).toContain("upload:file:///x:image/png");
});

test("clears coreImageId on 404 so the next run uploads again", async () => {
  let first = true;
  const ctx = setup([imageMessage(1)], () => { if (first) { first = false; return failure("API_ERROR", 404); } return stored(); });
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(ctx.rows.get(imageMessage(1).id)?.coreImageId).toBeNull();
  expect(ctx.calls).toContain("clear");
  ctx.calls.length = 0;
  ctx.rows.set(imageMessage(1).id, { ...ctx.rows.get(imageMessage(1).id)!, sync: { state: "pending", attempts: 1, nextAttemptAt: now } });
  await ctx.worker.runOnce();
  expect(ctx.calls).toEqual(["download", "upload:file:///x:image/png", "delete", `save:${aa}`, `register:${aa}`]);
});

test("rejects an expired WhatsApp image without registering it", async () => {
  const { worker, marks, sent } = setup([imageMessage(1)], () => stored(), { download: () => wa("IMAGE_UNAVAILABLE") });
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  expect(marks).toEqual(["rejected:IMAGE_UNAVAILABLE"]);
  expect(sent).toEqual([]);
});

test("classifies an upload failure by its HTTP status", async () => {
  const blocked = setup([imageMessage(1)], () => stored(), { upload: () => err({ code: "API_ERROR", message: "m", http: { status: 403 } }) });
  expect(await blocked.worker.runOnce()).toMatchObject({ success: false, error: { code: "SESSION_BLOCKED" } });
  const rejected = setup([imageMessage(1)], () => stored(), { upload: () => err({ code: "API_ERROR", message: "m", http: { status: 400 } }) });
  expect(await rejected.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 1, historySynced: 0, historyStopped: false } });
  expect(rejected.sent).toEqual([]);
});

test("leaves the message pending when WhatsApp is disconnected", async () => {
  const { worker, retries, sent, rows } = setup([imageMessage(1)], () => stored(), { download: () => wa("ACCOUNT_NOT_CONNECTED") });
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 1, rejected: 0, historySynced: 0, historyStopped: false } });
  expect(retries).toHaveLength(1);
  expect(sent).toEqual([]);
  expect(rows.get(imageMessage(1).id)?.sync.state).toBe("pending");
});

test("retries a failed registration with the same imageId", async () => {
  let attempt = 0;
  const ctx = setup([imageMessage(1)], () => (attempt++ === 0 ? failure("SERVER_ERROR", 500) : stored()));
  await ctx.worker.runOnce();
  ctx.rows.set(imageMessage(1).id, { ...ctx.rows.get(imageMessage(1).id)!, sync: { state: "pending", attempts: 1, nextAttemptAt: now } });
  await ctx.worker.runOnce();
  expect(ctx.calls.filter((call) => call.startsWith("upload"))).toHaveLength(1);
  expect(ctx.calls.filter((call) => call.startsWith("register"))).toEqual([`register:${aa}`, `register:${aa}`]);
});

const past = (n: number, attempts = 0): StoredMessage => ({ ...message(n, "c1", attempts), history: true });
const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => past(from + i));
const due = (m: StoredMessage): StoredMessage => ({ ...m, sync: { state: "pending", attempts: 1, nextAttemptAt: now } });
const refused = () => err({ code: "HISTORY_REFUSED" as const, message: "m" });
const takenLink: TakenLink = { messageId: "wa-message:v1:link" as NativeMessageId, orderId: "o1", actionId: "a1", attempts: 0 };

test("new messages go first and history follows, one at a time", async () => {
  const { worker, sent, reads } = setup([past(1), message(2), past(3)], () => stored());
  expect(await worker.runOnce()).toEqual({ success: true, data: { synced: 3, retried: 0, rejected: 0, historySynced: 2, historyStopped: false } });
  expect(sent).toEqual([message(2).id, message(1).id, message(3).id]);
  expect(reads.filter((kind) => kind === "history")).toHaveLength(3);
});

test("a refused history message stops history and not new messages", async () => {
  const ctx = setup([past(1), past(2)], (m) => m.history ? refused() : stored());
  ctx.rows.set(message(3).id, message(3));
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 1, retried: 0, rejected: 0, historySynced: 0, historyStopped: true } });
  expect(ctx.sent).toEqual([message(3).id, message(1).id]);
  expect(ctx.retries).toEqual([]);
  expect(ctx.marks).toEqual([`synced:${message(3).id}`]);
  expect(ctx.timers).toEqual([]);
});

test("a 5xx or a network failure on a history message stops history for that run and the next run continues", async () => {
  for (const [code, status] of [["SERVER_ERROR", 500], ["NETWORK_ERROR", undefined], ["RATE_LIMITED", undefined], ["API_ERROR", 502], ["INVALID_RESPONSE", undefined]] as const) {
    let down = true;
    const ctx = setup([past(1), past(2)], () => down ? failure(code, status) : stored());
    expect(await ctx.worker.runOnce()).toMatchObject({ data: { retried: 1, historyStopped: true } });
    expect(ctx.sent).toEqual([message(1).id]);
    expect(ctx.retries).toMatchObject([{ id: message(1).id, attempts: 1 }]);
    expect(ctx.timers.map((timer) => timer.ms)).toEqual([2000]);
    down = false;
    ctx.rows.set(message(1).id, due(ctx.rows.get(message(1).id)!));
    expect(await ctx.worker.runOnce()).toMatchObject({ data: { historySynced: 2, historyStopped: false } });
  }
});

test("a failed photo upload stops history on a server error, and a failed WhatsApp download does not", async () => {
  const photo = (n: number): StoredMessage => ({ ...imageMessage(n), history: true });
  const server = setup([photo(1), past(2)], () => stored(), { upload: () => failure("SERVER_ERROR", 500) });
  expect(await server.worker.runOnce()).toMatchObject({ data: { retried: 1, historySynced: 0, historyStopped: true } });
  expect(server.sent).toEqual([]);
  const proxy = setup([photo(1), past(2)], () => stored(), { upload: () => failure("INVALID_RESPONSE") });
  expect(await proxy.worker.runOnce()).toMatchObject({ data: { retried: 1, historySynced: 0, historyStopped: true } });
  expect(proxy.sent).toEqual([]);
  const whatsapp = setup([photo(1), past(2)], () => stored(), { download: () => wa("IMAGE_DOWNLOAD_FAILED") });
  expect(await whatsapp.worker.runOnce()).toMatchObject({ data: { retried: 1, historySynced: 1, historyStopped: false } });
  expect(whatsapp.sent).toEqual([message(2).id]);
});

test("a photo WhatsApp no longer has is rejected and the other history goes up", async () => {
  let downloads = 0;
  const photo = (n: number): StoredMessage => ({ ...imageMessage(n), history: true });
  const ctx = setup([photo(1), photo(2), photo(3), past(4)], () => stored(), { download: () => ++downloads === 2 ? wa("IMAGE_UNAVAILABLE") : ok({ uri: "file:///x", mimeType: "image/png", size: 1 }) });
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { rejected: 1, historySynced: 3 } });
  expect(ctx.marks).toContain("rejected:IMAGE_UNAVAILABLE");
});

test("a rejected history message does not stop the next one", async () => {
  const { worker, sent } = setup([past(1), past(2)], (m) => m.arrivalSeq === 1 ? failure("API_ERROR", 400) : stored());
  expect(await worker.runOnce()).toMatchObject({ data: { rejected: 1, historySynced: 1, historyStopped: false } });
  expect(sent).toHaveLength(2);
});

test("a 5xx on a new message still lets the next new message be tried", async () => {
  for (const [code, status] of [["SERVER_ERROR", 500], ["INVALID_RESPONSE", undefined]] as const) {
    const { worker, sent } = setup([message(1), message(2)], () => failure(code, status));
    await worker.runOnce();
    expect(sent).toEqual([message(1).id, message(2).id]);
  }
});

test("a network failure on a new message leaves the history for the next run", async () => {
  const { worker, sent, timers } = setup([message(1), past(2)], () => failure("NETWORK_ERROR"));
  await worker.runOnce();
  expect(sent).toEqual([message(1).id]);
  expect(timers.map((timer) => timer.ms)).toEqual([2000]);
});

test("with 500 history messages waiting, a new one goes up after at most one", async () => {
  let arrived = false;
  const ctx = setup(range(1, 500), () => {
    if (!arrived) { arrived = true; ctx.rows.set(message(900).id, message(900)); }
    return stored();
  });
  await ctx.worker.runOnce();
  expect(ctx.sent.slice(0, 3)).toEqual([message(1).id, message(900).id, message(2).id]);
  expect(ctx.sent).toHaveLength(501);
});

test("taken links are recorded before history", async () => {
  let links: readonly TakenLink[] = [takenLink];
  const ctx = setup([past(1)], () => stored(), {}, { takenLinks: () => { const next = links; links = []; return next; } });
  await ctx.worker.runOnce();
  expect(ctx.calls).toEqual(["taken", "register:null"]);
});

test("a refused taken link is not asked again before every history message", async () => {
  const recordTakenLink = jest.fn(async () => failure("PERMISSION_DENIED", 403));
  const ctx = setup(range(1, 3), () => stored(), {}, { takenLinks: () => [takenLink], recordTakenLink });
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { historySynced: 3 } });
  expect(recordTakenLink).toHaveBeenCalledTimes(1);
});

test("history is not read, downloaded or scheduled while it is not allowed", async () => {
  const waiting: StoredMessage = { ...past(1), sync: { state: "pending", attempts: 1, nextAttemptAt: new Date(now.getTime() + 5000) } };
  const ctx = setup([waiting, { ...imageMessage(2), history: true }], () => stored(), {}, { historyAllowed: () => false });
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: false } });
  expect([ctx.reads, ctx.calls, ctx.timers]).toEqual([["new"], [], []]);
});

test("history stops when the feature is switched off halfway and new messages continue", async () => {
  let allowed = true;
  const ctx = setup(range(1, 3), () => { allowed = false; ctx.rows.set(message(9).id, message(9)); return stored(); }, {}, { historyAllowed: () => allowed });
  await ctx.worker.runOnce();
  expect(ctx.sent).toEqual([message(1).id, message(9).id]);
});

test("waits for the backoff of a history message retried by an earlier run", async () => {
  const later: StoredMessage = { ...past(1), sync: { state: "pending", attempts: 3, nextAttemptAt: new Date(now.getTime() + 300_000) } };
  const { worker, timers } = setup([later], () => stored());
  await worker.runOnce();
  expect(timers.map((timer) => timer.ms)).toEqual([300_000]);
});

const pastPhoto: StoredMessage = { ...imageMessage(1), history: true };
const localFile = () => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }) as Download;

test("a history photo does not leave when the feature is switched off while it downloads", async () => {
  let allowed = true;
  const ctx = setup([pastPhoto], () => stored(), { download: () => { allowed = false; return localFile(); } }, { historyAllowed: () => allowed });
  expect(await ctx.worker.runOnce()).toEqual({ success: true, data: { synced: 0, retried: 0, rejected: 0, historySynced: 0, historyStopped: true } });
  expect(ctx.calls).toEqual(["download", "delete"]);
  expect([ctx.marks, ctx.retries, ctx.timers]).toEqual([[], [], []]);
  expect(ctx.rows.get(pastPhoto.id)?.sync).toMatchObject({ state: "pending", attempts: 0 });
});

test("a history photo uploaded before the feature is switched off is not registered, and later goes up without another upload", async () => {
  let allowed = true;
  let uploads = 0;
  const ctx = setup([pastPhoto], () => stored(), { upload: () => { uploads += 1; allowed = false; return uploaded(); } }, { historyAllowed: () => allowed });
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { retried: 0, historySynced: 0, historyStopped: true } });
  expect(ctx.sent).toEqual([]);
  expect(ctx.retries).toEqual([]);
  allowed = true;
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { historySynced: 1 } });
  expect(uploads).toBe(1);
  expect(ctx.sent).toEqual([pastPhoto.id]);
});

test("a history photo does not leave when the session or the company changes while it downloads", async () => {
  for (const next of [session(2), { ...session(1), companyId: "c2" as CompanyId }, null]) {
    let ctx: ReturnType<typeof setup> | undefined;
    ctx = setup([pastPhoto], () => stored(), { download: () => { ctx?.setSession(next); return localFile(); } });
    await ctx.worker.runOnce();
    expect(ctx.calls).toEqual(["download", "delete"]);
    expect([ctx.marks, ctx.retries, ctx.timers]).toEqual([[], [], []]);
  }
});

test("a history photo that becomes new while it downloads goes up as new although history is switched off", async () => {
  let allowed = true;
  let ctx: ReturnType<typeof setup> | undefined;
  ctx = setup([pastPhoto], () => stored(), {
    download: () => { allowed = false; ctx?.rows.set(pastPhoto.id, { ...ctx.rows.get(pastPhoto.id)!, history: false }); return localFile(); },
  }, { historyAllowed: () => allowed });
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { synced: 1, historySynced: 0 } });
  expect(ctx.calls).toEqual(["download", "delete", "download", "upload:file:///x:image/png", "delete", `save:${aa}`, `register:${aa}`]);
});

test("a new photo goes up although history is switched off while it downloads", async () => {
  let allowed = true;
  const ctx = setup([imageMessage(1)], () => stored(), { download: () => { allowed = false; return localFile(); } }, { historyAllowed: () => allowed });
  expect(await ctx.worker.runOnce()).toMatchObject({ data: { synced: 1 } });
  expect(ctx.sent).toEqual([imageMessage(1).id]);
});

test("a new photo does not leave when the session or the company changes while it downloads", async () => {
  for (const next of [session(2), { ...session(1), companyId: "c2" as CompanyId }, null]) {
    let ctx: ReturnType<typeof setup> | undefined;
    ctx = setup([imageMessage(1)], () => stored(), { download: () => { ctx?.setSession(next); return localFile(); } });
    await ctx.worker.runOnce();
    expect(ctx.calls).toEqual(["download", "delete"]);
    expect([ctx.marks, ctx.retries, ctx.timers]).toEqual([[], [], []]);
    expect(ctx.rows.get(imageMessage(1).id)?.sync).toMatchObject({ state: "pending", attempts: 0 });
  }
});

test("a new photo uploaded before the session changes is not registered, and later goes up without another upload", async () => {
  let uploads = 0;
  let ctx: ReturnType<typeof setup> | undefined;
  ctx = setup([imageMessage(1)], () => stored(), { upload: () => { uploads += 1; ctx?.setSession(session(2)); return uploaded(); } });
  await ctx.worker.runOnce();
  expect(ctx.sent).toEqual([]);
  expect([ctx.marks, ctx.retries, ctx.timers]).toEqual([[], [], []]);
  await ctx.worker.runOnce();
  expect(uploads).toBe(1);
  expect(ctx.sent).toEqual([imageMessage(1).id]);
});
