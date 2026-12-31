import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { StoredMessage } from "@mobile/features/whatsapp/domain/stored-message";
import type { Clock, MessageApi, MessageStore, OrderLinkGateway, RegistrationOutcome, Session, StoreError, TakenLink, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import { classifyFailure, retryDelayMs } from "@mobile/features/whatsapp/domain/sync-policy";

/** `synced`, `retried` and `rejected` count both kinds. `historyStopped`: history ended early and waits for another run. */
export type SyncSummary = Readonly<{ synced: number; retried: number; rejected: number; historySynced: number; historyStopped: boolean }>;
export type SyncError = StoreError | Readonly<{ code: "NO_SESSION" | "SESSION_BLOCKED"; message: string }>;

export type SyncWorkerDeps = Readonly<{
  store: MessageStore;
  api: MessageApi;
  orderLinks: Pick<OrderLinkGateway, "recordTakenLink">;
  images: Pick<WhatsAppGateway, "downloadImage" | "deleteDownloadedImage">;
  uploadImage: (uri: string, mimeType: string) => Promise<Result<Readonly<{ id: string }>, Readonly<{ code: string; message: string; http?: Readonly<{ status: number }> }>>>;
  session: () => Session | null;
  /** The last access read lists `whatsapp_history`. False with no session. */
  historyAllowed: () => boolean;
  /** Photos are downloaded from WhatsApp: without a connection they wait for it without spending attempts. */
  whatsAppConnected: () => boolean;
  now: Clock;
  /** A value in [0, 1) used for backoff jitter. */
  random: () => number;
  schedule: (ms: number, run: () => void) => () => void;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

const batchSize = 20;

// INVALID_RESPONSE: a proxy's error page carries neither core's code nor, through the client, its status.
const serverFailureCodes = ["SERVER_ERROR", "SERVICE_UNAVAILABLE", "INVALID_RESPONSE"];

type Sent =
  | Readonly<{ kind: "synced" | "rejected" | "cancel" | "history_refused" }>
  | Readonly<{ kind: "retried"; delayMs: number; connectionLost: boolean; serverFailing: boolean }>;

/** Core refuses the person or the company, not the action: it stays pending. */
const refusedCodes = ["UNAUTHENTICATED", "COMPANY_REQUIRED", "INVALID_COMPANY", "SECURE_STORAGE_ERROR"];

type TakenRun = Readonly<{ stoppedFor: "cancel" | "refused" | null }> | Readonly<{ stoppedFor: "batch"; backoffMs: number }>;

type Failure = Readonly<{ code: string; message: string; http?: Readonly<{ status: number }> }>;
type Upload =
  | Readonly<{ kind: "ready"; message: StoredMessage }>
  | Readonly<{ kind: "failed"; error: Failure }>
  | Readonly<{ kind: "held" }>
  | Readonly<{ kind: "store"; error: StoreError }>;

export function createSyncWorker(deps: SyncWorkerDeps) {
  let queued = false;
  let running = false;
  let rerun = false;
  let epoch = 0;
  let cancelTimer: (() => void) | null = null;

  const clearTimer = () => { cancelTimer?.(); cancelTimer = null; };

  /**
   * Downloads the WhatsApp image once and uploads it to core; the local file never outlives the attempt. `mayLeave` is
   * read after the download: the answer may have changed while it ran.
   */
  async function upload(message: StoredMessage & Readonly<{ content: Extract<StoredMessage["content"], { type: "image" }> }>, mayLeave: () => boolean): Promise<Upload> {
    const downloaded = await deps.images.downloadImage({ messageId: message.id, downloadReference: message.content.reference });
    if (!downloaded.success) return { kind: "failed", error: downloaded.error };
    let uploaded: Awaited<ReturnType<SyncWorkerDeps["uploadImage"]>>;
    try {
      if (!mayLeave()) return { kind: "held" };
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

  /**
   * One attempt to register a message, with its photo first when core does not have it yet. A message that may not leave
   * stays pending without an attempt, as when core refuses history.
   */
  async function send(message: StoredMessage, mayLeave: () => boolean): Promise<Result<Sent, SyncError>> {
    let outgoing: StoredMessage = message;
    let answer: Result<RegistrationOutcome, Failure> | undefined;
    if (message.content.type === "image" && message.coreImageId === null) {
      const prepared = await upload(message as Parameters<typeof upload>[0], mayLeave);
      if (prepared.kind === "store") return err(prepared.error);
      if (prepared.kind === "held") return ok({ kind: "history_refused" });
      if (prepared.kind === "failed") answer = err(prepared.error);
      else outgoing = prepared.message;
    }
    if (answer === undefined) {
      // Again after the upload: the image id is saved, so the photo is not uploaded twice.
      if (!mayLeave()) return ok({ kind: "history_refused" });
      answer = await deps.api.register(outgoing);
    }
    if (answer.success) {
      const marked = await deps.store.markSynced(message, answer.data.messageId, deps.now());
      return marked.success ? ok({ kind: "synced" }) : marked;
    }
    const httpStatus = answer.error.http?.status ?? null;
    let decision = classifyFailure({ code: answer.error.code, httpStatus });
    if (decision.action === "reupload") {
      const cleared = await deps.store.clearCoreImageId(message.id);
      if (!cleared.success) return cleared;
      decision = { action: "retry", stopBatch: false };
    }
    if (decision.action === "cancel") return ok({ kind: "cancel" });
    if (decision.action === "stop_history") return ok({ kind: "history_refused" });
    if (decision.action === "block") return err({ code: "SESSION_BLOCKED", message: "Core rejected the session" });
    if (decision.action === "reject") {
      const marked = await deps.store.markRejected(message, decision.code, deps.now());
      return marked.success ? ok({ kind: "rejected" }) : marked;
    }
    const attempts = message.sync.state === "pending" ? message.sync.attempts + 1 : 1;
    const delayMs = retryDelayMs(attempts, deps.random());
    const marked = await deps.store.markRetry(message, attempts, new Date(deps.now().getTime() + delayMs));
    if (!marked.success) return marked;
    const serverFailing = serverFailureCodes.includes(answer.error.code) || (httpStatus !== null && httpStatus >= 500);
    return ok({ kind: "retried", delayMs, connectionLost: decision.stopBatch, serverFailing });
  }

  async function runOnce(): Promise<Result<SyncSummary, SyncError>> {
    const session = deps.session();
    if (!session) return err({ code: "NO_SESSION", message: "No Yoyos session" });
    const startedEpoch = epoch;
    const unchanged = () => startedEpoch === epoch && deps.session()?.generation === session.generation && deps.session()?.companyId === session.companyId;
    let synced = 0, retried = 0, rejected = 0, historySynced = 0;
    const count = (sent: Sent) => {
      if (sent.kind === "synced") synced += 1;
      else if (sent.kind === "rejected") rejected += 1;
      else if (sent.kind === "retried") retried += 1;
    };
    // Why the run stopped early; the due messages left behind must not be retried before the backoff.
    let stoppedFor: "batch" | "cancel" | null = null;
    let batchBackoffMs = 0;
    // Set once the links step stops: a refused link stays due, and it would be asked again before every history message.
    let takenStopped: Exclude<TakenRun, { stoppedFor: null }> | null = null;
    let historyStopped: "refused" | "failed" | null = null;
    let historyBackoffMs = 0;

    run: while (unchanged()) {
      batches: while (unchanged()) {
        const pending = await deps.store.nextPending(session.companyId, deps.now(), batchSize, "new", deps.whatsAppConnected());
        if (!pending.success) return pending;
        if (pending.data.length === 0) break;
        for (const message of pending.data) {
          if (!unchanged()) break batches;
          if (message.companyId !== session.companyId) continue;
          const sent = await send(message, unchanged);
          if (!sent.success) return sent;
          count(sent.data);
          if (sent.data.kind === "cancel") { stoppedFor = "cancel"; break batches; }
          if (sent.data.kind === "retried" && sent.data.connectionLost) { stoppedFor = "batch"; batchBackoffMs = sent.data.delayMs; break batches; }
        }
      }
      if (stoppedFor === "cancel" || !unchanged()) break;
      if (takenStopped === null) {
        const taken = await recordTakenLinks(session.companyId, unchanged);
        if (!taken.success) return taken;
        if (taken.data.stoppedFor !== null) takenStopped = taken.data;
      }
      if (stoppedFor === "batch" || historyStopped !== null || !deps.historyAllowed() || !unchanged()) break;
      const waiting = await deps.store.nextPending(session.companyId, deps.now(), 1, "history", deps.whatsAppConnected());
      if (!waiting.success) return waiting;
      const message = waiting.data[0];
      if (message === undefined || message.companyId !== session.companyId || !unchanged()) break;
      const sent = await send(message, () => unchanged() && deps.historyAllowed());
      if (!sent.success) return sent;
      count(sent.data);
      switch (sent.data.kind) {
        case "synced": historySynced += 1; break;
        case "cancel": stoppedFor = "cancel"; break run;
        case "history_refused": historyStopped = "refused"; break;
        case "retried":
          if (sent.data.connectionLost || sent.data.serverFailing) { historyStopped = "failed"; historyBackoffMs = sent.data.delayMs; }
      }
    }

    if (stoppedFor !== "cancel" && unchanged()) {
      const photosToo = deps.whatsAppConnected();
      const nextMessage = await deps.store.nextRetryAt(session.companyId, "new", photosToo);
      if (!nextMessage.success) return nextMessage;
      const nextTaken = takenStopped?.stoppedFor === "refused" ? ok(null) : await deps.store.nextTakenRetryAt(session.companyId);
      if (!nextTaken.success) return nextTaken;
      // Refused history continues on the next wake, and history not allowed is not even read.
      const nextHistory = historyStopped === "refused" || !deps.historyAllowed() ? ok(null) : await deps.store.nextRetryAt(session.companyId, "history", photosToo);
      if (!nextHistory.success) return nextHistory;
      const wait = (at: Date, floorMs: number) => Math.max(0, at.getTime() - deps.now().getTime(), floorMs);
      const waits = [
        ...(nextMessage.data === null ? [] : [wait(nextMessage.data, batchBackoffMs)]),
        ...(nextTaken.data === null ? [] : [wait(nextTaken.data, takenStopped?.stoppedFor === "batch" ? takenStopped.backoffMs : 0)]),
        ...(nextHistory.data === null ? [] : [wait(nextHistory.data, Math.max(batchBackoffMs, historyBackoffMs))]),
      ];
      if (waits.length > 0 && unchanged()) {
        clearTimer();
        cancelTimer = deps.schedule(Math.min(...waits), wake);
      }
    }
    return ok({ synced, retried, rejected, historySynced, historyStopped: historyStopped !== null });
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
