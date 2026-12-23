import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import type { Clock, MessageApi, MessageStore, OrderLinkGateway, RegistrationOutcome, Session, StoreError, TakenLink, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { classifyFailure, retryDelayMs } from "@mobile/features/whatsapp/domain/sync-policy";

export type SyncSummary = Readonly<{ synced: number; retried: number; rejected: number }>;
export type SyncError = StoreError | Readonly<{ code: "NO_SESSION" | "SESSION_BLOCKED"; message: string }>;

export type SyncWorkerDeps = Readonly<{
  store: MessageStore;
  api: MessageApi;
  orderLinks: Pick<OrderLinkGateway, "recordTakenLink">;
  images: Pick<WhatsAppGateway, "downloadImage" | "deleteDownloadedImage">;
  uploadImage: (uri: string, mimeType: string) => Promise<Result<Readonly<{ id: string }>, Readonly<{ code: string; message: string; http?: Readonly<{ status: number }> }>>>;
  session: () => Session | null;
  now: Clock;
  /** A value in [0, 1) used for backoff jitter. */
  random: () => number;
  schedule: (ms: number, run: () => void) => () => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

const batchSize = 20;

/** Core refuses the person or the company, not the action: it stays pending. */
const refusedCodes = ["UNAUTHENTICATED", "COMPANY_REQUIRED", "INVALID_COMPANY", "SECURE_STORAGE_ERROR"];

type TakenRun = Readonly<{ stoppedFor: "cancel" | "refused" | null }> | Readonly<{ stoppedFor: "batch"; backoffMs: number }>;

type Failure = Readonly<{ code: string; message: string; http?: Readonly<{ status: number }> }>;
type Upload =
  | Readonly<{ kind: "ready"; message: StoredMessage }>
  | Readonly<{ kind: "failed"; error: Failure }>
  | Readonly<{ kind: "store"; error: StoreError }>;

export function createSyncWorker(deps: SyncWorkerDeps) {
  let queued = false;
  let running = false;
  let rerun = false;
  let epoch = 0;
  let cancelTimer: (() => void) | null = null;

  const clearTimer = () => { cancelTimer?.(); cancelTimer = null; };

  /** Downloads the WhatsApp image once and uploads it to core; the local file never outlives the attempt. */
  async function upload(message: StoredMessage & Readonly<{ content: Extract<StoredMessage["content"], { type: "image" }> }>): Promise<Upload> {
    const downloaded = await deps.images.downloadImage({ messageId: message.id, downloadReference: message.content.reference });
    if (!downloaded.success) return { kind: "failed", error: downloaded.error };
    let uploaded: Awaited<ReturnType<SyncWorkerDeps["uploadImage"]>>;
    try {
      uploaded = await deps.uploadImage(downloaded.data.uri, downloaded.data.mimeType);
    } finally {
      await deps.images.deleteDownloadedImage(message.id);
    }
    if (!uploaded.success) return { kind: "failed", error: uploaded.error };
    const saved = await deps.store.saveCoreImageId(message.id, uploaded.data.id);
    return saved.success ? { kind: "ready", message: { ...message, coreImageId: uploaded.data.id } } : { kind: "store", error: saved.error };
  }

  /** Records the links the seller took, one request each. 400 and 404 can never succeed; a refusal stops the run. */
  async function recordTakenLinks(companyId: Session["companyId"], unchanged: () => boolean): Promise<Result<TakenRun, StoreError>> {
    const report = (link: TakenLink, result: "recorded" | "dropped" | "pending") =>
      deps.debug?.("taken_link_recorded", { result, attempts: link.attempts + 1 });
    while (unchanged()) {
      const pending = await deps.store.nextTakenLinks(companyId, deps.now(), batchSize);
      if (!pending.success) return pending;
      if (pending.data.length === 0) break;
      for (const link of pending.data) {
        if (!unchanged()) return ok({ stoppedFor: "cancel" });
        const recorded = await deps.orderLinks.recordTakenLink(link.orderId, { id: link.actionId, action: "send" });
        const status = recorded.success ? null : recorded.error.http?.status ?? null;
        if (recorded.success || status === 400 || status === 404) {
          const state = recorded.success ? "recorded" : "dropped";
          const closed = await deps.store.closeTakenLink(link, state);
          if (!closed.success) return closed;
          report(link, state);
          continue;
        }
        if (recorded.error.code === "OPERATION_CANCELLED") return ok({ stoppedFor: "cancel" });
        if (status === 401 || status === 403 || refusedCodes.includes(recorded.error.code)) return ok({ stoppedFor: "refused" });
        const attempts = link.attempts + 1;
        const backoffMs = retryDelayMs(attempts, deps.random());
        const marked = await deps.store.retryTakenLink(link, attempts, new Date(deps.now().getTime() + backoffMs));
        if (!marked.success) return marked;
        report(link, "pending");
        const decision = classifyFailure({ code: recorded.error.code, httpStatus: status });
        if (decision.action === "retry" && decision.stopBatch) return ok({ stoppedFor: "batch", backoffMs });
      }
    }
    return ok({ stoppedFor: null });
  }

  async function runOnce(): Promise<Result<SyncSummary, SyncError>> {
    const session = deps.session();
    if (!session) return err({ code: "NO_SESSION", message: "No Yoyos session" });
    const startedEpoch = epoch;
    const unchanged = () => startedEpoch === epoch && deps.session()?.generation === session.generation && deps.session()?.companyId === session.companyId;
    let synced = 0, retried = 0, rejected = 0;
    // Why the loop stopped early; the due messages left behind must not be retried before the backoff.
    let stoppedFor: "batch" | "cancel" | null = null;
    let batchBackoffMs = 0;

    batches: while (unchanged()) {
      const pending = await deps.store.nextPending(session.companyId, deps.now(), batchSize);
      if (!pending.success) return pending;
      if (pending.data.length === 0) break;
      for (const message of pending.data) {
        if (!unchanged()) break batches;
        if (message.companyId !== session.companyId) continue;
        let outgoing: StoredMessage = message;
        let sent: Result<RegistrationOutcome, Failure> | undefined;
        if (message.content.type === "image" && message.coreImageId === null) {
          const prepared = await upload(message as Parameters<typeof upload>[0]);
          if (prepared.kind === "store") return err(prepared.error);
          if (prepared.kind === "failed") sent = err(prepared.error);
          else outgoing = prepared.message;
        }
        sent ??= await deps.api.register(outgoing);
        if (sent.success) {
          const marked = await deps.store.markSynced(message.id, sent.data.messageId, deps.now());
          if (!marked.success) return marked;
          synced += 1;
          continue;
        }
        let decision = classifyFailure({ code: sent.error.code, httpStatus: sent.error.http?.status ?? null });
        if (decision.action === "reupload") {
          const cleared = await deps.store.clearCoreImageId(message.id);
          if (!cleared.success) return cleared;
          decision = { action: "retry", stopBatch: false };
        }
        if (decision.action === "cancel") { stoppedFor = "cancel"; break batches; }
        if (decision.action === "block") return err({ code: "SESSION_BLOCKED", message: "Core rejected the session" });
        if (decision.action === "reject") {
          const marked = await deps.store.markRejected(message.id, decision.code, deps.now());
          if (!marked.success) return marked;
          rejected += 1;
          continue;
        }
        const attempts = message.sync.state === "pending" ? message.sync.attempts + 1 : 1;
        const delay = retryDelayMs(attempts, deps.random());
        const marked = await deps.store.markRetry(message.id, attempts, new Date(deps.now().getTime() + delay));
        if (!marked.success) return marked;
        retried += 1;
        if (decision.stopBatch) { stoppedFor = "batch"; batchBackoffMs = delay; break batches; }
      }
    }
    if (stoppedFor !== "cancel" && unchanged()) {
      const taken = await recordTakenLinks(session.companyId, unchanged);
      if (!taken.success) return taken;
      const nextMessage = await deps.store.nextRetryAt(session.companyId);
      if (!nextMessage.success) return nextMessage;
      const nextTaken = taken.data.stoppedFor === "refused" ? ok(null) : await deps.store.nextTakenRetryAt(session.companyId);
      if (!nextTaken.success) return nextTaken;
      const wait = (at: Date, floorMs: number) => Math.max(0, at.getTime() - deps.now().getTime(), floorMs);
      const waits = [
        ...(nextMessage.data === null ? [] : [wait(nextMessage.data, stoppedFor === "batch" ? batchBackoffMs : 0)]),
        ...(nextTaken.data === null ? [] : [wait(nextTaken.data, taken.data.stoppedFor === "batch" ? taken.data.backoffMs : 0)]),
      ];
      if (waits.length > 0 && unchanged()) {
        clearTimer();
        cancelTimer = deps.schedule(Math.min(...waits), wake);
      }
    }
    return ok({ synced, retried, rejected });
  }

  async function drain(): Promise<void> {
    const debug = deps.debug ?? (() => undefined);
    running = true;
    try {
      do {
        rerun = false;
        const result = await runOnce();
        debug("sync_run", result.success ? { ...result.data } : { errorCode: result.error.code });
        if (!result.success) rerun = false;
      } while (rerun);
    } finally {
      running = false;
    }
  }

  function wake(): void {
    if (running) { rerun = true; return; }
    if (queued) return;
    queued = true;
    // Deferred so several wakes in the same tick start a single run.
    void Promise.resolve().then(() => { queued = false; return drain(); });
  }

  function stop(): void {
    epoch += 1;
    rerun = false;
    clearTimer();
  }

  return { wake, stop, runOnce } as const;
}
