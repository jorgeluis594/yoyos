import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { createSyncWorker } from "@mobile/features/whatsapp/application/sync-messages";
import type { MessageStore, Session, StoreError } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, CoreMessageId, ImageDownloadReference, LinkId, NativeMessageId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import { retryDelayMs } from "@mobile/features/whatsapp/domain/sync-policy";

const now = new Date(1_000_000);
const storeFailure: StoreError = { code: "LOCAL_STORAGE_FAILED", message: "db" };
const session = (generation = 1, companyId = "c1"): Session => ({ companyId: companyId as CompanyId, userId: "u1" as UserId, generation });
const textMessage = (n: number, attempts = 0): StoredMessage => ({
  id: `wa-message:v1:m${n}` as NativeMessageId, accountId: "1@lid" as never, chatId: "2@lid" as never, whatsappMessageId: `W${n}` as never,
  direction: "incoming", sentAt: new Date(n), content: { type: "text", text: "t" }, linkId: "l" as LinkId, companyId: "c1" as CompanyId,
  coreImageId: null, arrivalSeq: n, storedAt: now, sync: { state: "pending", attempts, nextAttemptAt: now },
});
const imageMessage = (n: number): StoredMessage => ({ ...textMessage(n), content: { type: "image", caption: null, mimeType: "image/jpeg", size: 5, reference: "wa-image:v1:ref" as ImageDownloadReference } });
const stored = ok({ status: "stored" as const, messageId: "core-1" as CoreMessageId });
const failure = (code: string, status?: number) => err({ code, message: "m", ...(status ? { http: { status, body: {} } } : {}) } as never);
const flush = () => new Promise((resolve) => setImmediate(resolve));

type Register = (message: StoredMessage) => Promise<Result<{ status: "stored"; messageId: CoreMessageId }, never>> | Result<{ status: "stored"; messageId: CoreMessageId }, never>;
type Overrides = Partial<Record<"nextPending" | "markSynced" | "markRejected" | "markRetry" | "saveCoreImageId" | "clearCoreImageId" | "nextRetryAt", (...args: never[]) => unknown>>;

function setup(initial: StoredMessage[], register: Register = () => stored, overrides: Overrides = {}, upload: () => Promise<Result<{ id: string }, never>> = async () => ok({ id: "img-1" })) {
  const rows = new Map(initial.map((m) => [m.id, m]));
  let current: Session | null = session();
  const sent: string[] = [];
  const debug = jest.fn();
  const retries: { id: string; attempts: number; at: Date }[] = [];
  const store = {
    nextPending: async (companyId: CompanyId) => ok([...rows.values()].filter((m) => m.companyId === companyId && m.sync.state === "pending" && m.sync.nextAttemptAt <= now)),
    nextRetryAt: async () => { const times = [...rows.values()].flatMap((m) => m.sync.state === "pending" ? [m.sync.nextAttemptAt.getTime()] : []); return ok(times.length ? new Date(Math.min(...times)) : null); },
    markSynced: async (id: NativeMessageId) => { rows.set(id, { ...rows.get(id)!, sync: { state: "synced", coreMessageId: "core-1" as CoreMessageId, syncedAt: now } }); return ok(undefined); },
    markRejected: async (id: NativeMessageId, code: never) => { rows.set(id, { ...rows.get(id)!, sync: { state: "rejected", code, at: now } }); return ok(undefined); },
    markRetry: async (id: NativeMessageId, attempts: number, at: Date) => { retries.push({ id, attempts, at }); rows.set(id, { ...rows.get(id)!, sync: { state: "pending", attempts, nextAttemptAt: at } }); return ok(undefined); },
    saveCoreImageId: async (id: NativeMessageId, imageId: string) => { rows.set(id, { ...rows.get(id)!, coreImageId: imageId }); return ok(undefined); },
    clearCoreImageId: async (id: NativeMessageId) => { rows.set(id, { ...rows.get(id)!, coreImageId: null }); return ok(undefined); },
    ...overrides,
  } as unknown as MessageStore;
  const download = jest.fn(async (_input: unknown) => ok({ uri: "file:///x", mimeType: "image/png", size: 1 }));
  const timers: { ms: number; cancelled: boolean }[] = [];
  const worker = createSyncWorker({
    store, api: { register: async (m) => { sent.push(m.id); return register(rows.get(m.id)!) as never; } },
    images: { downloadImage: download, deleteDownloadedImage: async () => ok(undefined) } as never,
    uploadImage: upload as never, session: () => current, now: () => now, random: () => 0.5, debug,
    schedule: (ms) => { const timer = { ms, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true; }; },
  });
  return { worker, rows, sent, retries, timers, download, debug, setSession: (value: Session | null) => { current = value; } };
}

describe("run errors", () => {
  test("having no session or a blocked one reports why with a readable message", async () => {
    const none = setup([textMessage(1)]);
    none.setSession(null);
    expect(await none.worker.runOnce()).toEqual(err({ code: "NO_SESSION", message: "No Yoyos session" }));
    const blocked = setup([textMessage(1)], () => failure("UNAUTHENTICATED"));
    expect(await blocked.worker.runOnce()).toEqual(err({ code: "SESSION_BLOCKED", message: "Core rejected the session" }));
    expect(blocked.rows.get(textMessage(1).id)?.sync).toMatchObject({ state: "pending", attempts: 0 });
  });

  test("a store failure reading pending messages is returned without sending", async () => {
    const s = setup([textMessage(1)], () => stored, { nextPending: async () => err(storeFailure) });
    expect(await s.worker.runOnce()).toEqual(err(storeFailure));
    expect(s.sent).toEqual([]);
  });

  test.each([
    ["marking a message synced", () => stored, { markSynced: async () => err(storeFailure) }],
    ["marking a rejected message", () => failure("INVALID_MESSAGE"), { markRejected: async () => err(storeFailure) }],
    ["scheduling a retry", () => failure("SERVER_ERROR"), { markRetry: async () => err(storeFailure) }],
    ["forgetting an image core does not know", () => failure("API_ERROR", 404), { clearCoreImageId: async () => err(storeFailure) }],
    ["reading the next retry time", () => stored, { nextRetryAt: async () => err(storeFailure) }],
  ] as const)("a store failure %s ends the run with that failure and stops processing", async (_name, register, overrides) => {
    const s = setup([textMessage(1), textMessage(2)], register as Register, overrides as Overrides);
    expect(await s.worker.runOnce()).toEqual(err(storeFailure));
    expect(s.sent.length).toBe(overrides && "nextRetryAt" in overrides ? 2 : 1);
  });

  test("a store failure saving the uploaded image id ends the run before registering the message", async () => {
    const s = setup([imageMessage(1)], () => stored, { saveCoreImageId: async () => err(storeFailure) });
    expect(await s.worker.runOnce()).toEqual(err(storeFailure));
    expect(s.sent).toEqual([]);
  });
});

describe("images", () => {
  test("the image is downloaded by message ID and its download reference", async () => {
    const s = setup([imageMessage(1)]);
    await s.worker.runOnce();
    expect(s.download).toHaveBeenCalledWith({ messageId: imageMessage(1).id, downloadReference: "wa-image:v1:ref" });
    expect(s.rows.get(imageMessage(1).id)?.coreImageId).toBe("img-1");
  });

  test("core not knowing the image forgets its ID and the message is retried later without stopping the batch", async () => {
    const rows = [imageMessage(1), textMessage(2)];
    let first = true;
    const s = setup(rows, (message) => { if (message.id === rows[0].id && first) { first = false; return failure("API_ERROR", 404); } return stored; });
    expect(await s.worker.runOnce()).toEqual(ok({ synced: 1, retried: 1, rejected: 0 }));
    expect(s.sent).toEqual([rows[0].id, rows[1].id]);
    expect(s.rows.get(rows[0].id)?.coreImageId).toBeNull();
    expect(s.retries).toEqual([{ id: rows[0].id, attempts: 1, at: new Date(now.getTime() + retryDelayMs(1, 0.5)) }]);
  });
});

describe("retries and scheduling", () => {
  test("each failed attempt increases the attempt count and delays the next try with the backoff", async () => {
    const s = setup([textMessage(1, 2)], () => failure("SERVER_ERROR"));
    await s.worker.runOnce();
    expect(s.retries).toEqual([{ id: textMessage(1).id, attempts: 3, at: new Date(now.getTime() + retryDelayMs(3, 0.5)) }]);
  });

  test("the next retry is scheduled for when it is due, replacing an earlier timer", async () => {
    const s = setup([textMessage(1)], () => failure("SERVER_ERROR"));
    await s.worker.runOnce();
    expect(s.timers.map((t) => t.ms)).toEqual([retryDelayMs(1, 0.5)]);
    await s.worker.runOnce();
    expect(s.timers.map((t) => t.cancelled)).toEqual([true, false]);
    s.rows.set(textMessage(1).id, { ...textMessage(1), sync: { state: "pending", attempts: 1, nextAttemptAt: new Date(now.getTime() + 5_000) } });
    await s.worker.runOnce();
    expect(s.timers.map((t) => [t.ms, t.cancelled])).toEqual([[retryDelayMs(1, 0.5), true], [retryDelayMs(1, 0.5), true], [5_000, false]]);
  });

  test("with nothing left to retry no timer is scheduled", async () => {
    const s = setup([textMessage(1)]);
    await s.worker.runOnce();
    expect(s.timers).toEqual([]);
  });

  test("a due retry time already past is scheduled immediately and a network failure waits at least its backoff", async () => {
    const late = { ...textMessage(1), sync: { state: "pending" as const, attempts: 0, nextAttemptAt: new Date(now.getTime() - 9_000) } };
    const other = textMessage(2);
    const s = setup([late, other], (message) => message.id === other.id ? failure("NETWORK_ERROR") : stored);
    s.rows.set(late.id, { ...late, sync: { ...late.sync, nextAttemptAt: new Date(now.getTime() + 1) } });
    await s.worker.runOnce();
    expect(s.timers.map((t) => t.ms)).toEqual([retryDelayMs(1, 0.5)]);
    const quick = setup([textMessage(3)], () => failure("SERVER_ERROR"));
    quick.rows.set(textMessage(3).id, { ...textMessage(3), sync: { state: "pending", attempts: 0, nextAttemptAt: new Date(now.getTime() - 1) } });
    await quick.worker.runOnce();
    expect(quick.timers.every((t) => t.ms >= 0)).toBe(true);
  });

  test("stopping the worker during a run keeps later messages unsent and schedules nothing", async () => {
    const holder: { stop: () => void } = { stop: () => {} };
    const s = setup([textMessage(1), textMessage(2)], () => { holder.stop(); return stored; });
    holder.stop = () => s.worker.stop();
    expect(await s.worker.runOnce()).toEqual(ok({ synced: 1, retried: 0, rejected: 0 }));
    expect(s.sent.length).toBe(1);
    expect(s.timers).toEqual([]);
  });

  test("a company or generation change during a run stops the batch before the next message", async () => {
    for (const next of [session(2), session(1, "c2"), null]) {
      const holder: { change: () => void } = { change: () => {} };
      const s = setup([textMessage(1), textMessage(2)], () => { holder.change(); return stored; });
      holder.change = () => s.setSession(next);
      await s.worker.runOnce();
      expect(s.sent.length).toBe(1);
      expect(s.timers).toEqual([]);
    }
  });

  test("messages of another company are skipped without being sent", async () => {
    const foreign = { ...textMessage(1), companyId: "c2" as CompanyId };
    const s = setup([foreign, textMessage(2)]);
    await s.worker.runOnce();
    expect(s.sent).toEqual([textMessage(2).id]);
  });
});

describe("wake", () => {
  test("a run is reported through diagnostics with its counts, or the error code", async () => {
    const ok1 = setup([textMessage(1)]);
    ok1.worker.wake();
    await flush();
    expect(ok1.debug).toHaveBeenCalledWith("sync_run", { synced: 1, retried: 0, rejected: 0 });
    const failed = setup([textMessage(1)]);
    failed.setSession(null);
    failed.worker.wake();
    await flush();
    expect(failed.debug).toHaveBeenCalledWith("sync_run", { errorCode: "NO_SESSION" });
  });

  test("a wake during a run that then fails does not run again", async () => {
    let wakeNow: () => void = () => {};
    const s = setup([textMessage(1)], () => { wakeNow(); return failure("UNAUTHENTICATED"); });
    wakeNow = () => s.worker.wake();
    s.worker.wake();
    await flush();
    await flush();
    expect(s.sent.length).toBe(1);
    expect(s.debug.mock.calls.filter(([name]) => name === "sync_run").length).toBe(1);
  });

  test("a wake during a run runs again once, and stopping before it ends cancels that extra run", async () => {
    let wakeNow: () => void = () => {};
    const again = setup([textMessage(1)], () => { wakeNow(); return stored; });
    wakeNow = () => again.worker.wake();
    again.worker.wake();
    await flush();
    await flush();
    expect(again.debug.mock.calls.filter(([name]) => name === "sync_run").length).toBe(2);

    let action: () => void = () => {};
    const stopped = setup([textMessage(1)], () => { action(); return stored; });
    action = () => { stopped.worker.wake(); stopped.worker.stop(); };
    stopped.worker.wake();
    await flush();
    await flush();
    expect(stopped.debug.mock.calls.filter(([name]) => name === "sync_run").length).toBe(1);
  });

  test("a run that wakes nothing new ends after one pass", async () => {
    const s = setup([textMessage(1)]);
    s.worker.wake();
    await flush();
    await flush();
    expect(s.debug.mock.calls.filter(([name]) => name === "sync_run").length).toBe(1);
  });
});
