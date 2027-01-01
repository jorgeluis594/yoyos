import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ConnectionState, WhatsAppError, WhatsAppErrorCode } from "@mobile/modules/whatsapp/types";
import { parseAccountId, type WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { Clock, ConnectedIdentity, GatewayConfigurationError, IdentityLookup, LinkStore, Session, StoreError, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { DrainInboxError, DrainInboxOutcome } from "@mobile/features/whatsapp/application/drain-inbox";
import type { ResolveIdentitiesError, ResolveIdentitiesOutcome } from "@mobile/features/whatsapp/application/resolve-pending-identities";

export type ReceptionHandle = Readonly<{ stop(): void }>;
export type StartError =
  | Readonly<{ code: "NO_SESSION" | "NO_ACTIVE_LINK" | "LINK_OF_OTHER_COMPANY" | "CANCELLED"; message: string }>
  | WhatsAppError | GatewayConfigurationError | StoreError;

/** Errors the library reports without cutting the connection; shown as a non-blocking notice. */
const libraryNoticeCodes: readonly WhatsAppErrorCode[] = ["RECOVERY_BUFFER_FULL", "HISTORY_LIMIT_REACHED"];
/** Every code the presentation may show as a notice. IDENTITY_UNAVAILABLE is derived here from the pending identities, never reported by the library. */
export const informationalErrorCodes: readonly WhatsAppErrorCode[] = [...libraryNoticeCodes, "IDENTITY_UNAVAILABLE"];

export type ReceptionStatus = Readonly<{
  connection: ConnectionState;
  /** The connected number; null while not connected or when the library does not say it. */
  accountId: WhatsAppAccountId | null;
  qr: Readonly<{ value: string; expiresAt: number }> | null;
  notice: WhatsAppErrorCode | null;
  lastError: Readonly<{ code: string; message: string }> | null;
}>;

export type ReceptionDeps = Readonly<{
  whatsapp: Pick<WhatsAppGateway, "initialize" | "connect" | "disconnect" | "logout" | "addListener">;
  links: LinkStore;
  session: () => Session | null;
  /** Reads one inbox batch, stores it and deletes it (`drainInbox` with its dependencies bound). */
  drain: () => Promise<Result<DrainInboxOutcome, DrainInboxError>>;
  /** Resolves pending identities of the given pairs, or of every pair when `null` (`resolvePendingIdentities`). */
  resolveIdentities: (lookups: readonly IdentityLookup[] | null) => Promise<Result<ResolveIdentitiesOutcome, ResolveIdentitiesError>>;
  now: Clock;
  /** Same port as sync: the JavaScript thread yields between batches. */
  schedule: (ms: number, run: () => void) => () => void;
  sync: Readonly<{ wake(): void; stop(): void }>;
  /** Discards what the inbox kept of a number that was never accepted (`emptyInbox`). */
  emptyInbox?: () => Promise<Result<void, WhatsAppError>>;
  /** Checks the number of a connected phone against core (`createLinkedNumberCheck`). */
  checkNumber?: (identity: ConnectedIdentity) => void;
  /** Development diagnostics: event names and codes only, never message content, ids or LIDs. */
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

export function createReceptionLifecycle(deps: ReceptionDeps) {
  let subscriptions: readonly { remove(): void }[] = [];
  let status: ReceptionStatus = { connection: "disconnected", accountId: null, qr: null, notice: null, lastError: null };
  const listeners = new Set<(status: ReceptionStatus) => void>();

  const debug = deps.debug ?? (() => undefined);
  const publish = (next: Partial<ReceptionStatus>) => {
    status = { ...status, ...next };
    listeners.forEach((listener) => listener(status));
  };

  // Concurrent start() calls share one attempt; stop() bumps the generation so an attempt in flight gives up.
  let starting: Promise<Result<ReceptionHandle, StartError>> | null = null;
  let generation = 0;

  // One drain at a time. An `inboxChanged` during a run sets `again`; `more` or `again` schedule the next run so the
  // JavaScript thread yields between batches.
  let draining = false;
  let again = false;
  let resolveAll = false;
  let cancelNext: (() => void) | null = null;

  const identityNotice: WhatsAppErrorCode = "IDENTITY_UNAVAILABLE";
  /** `remaining` counts the pending identities of the active link's account only. */
  const applyRemaining = (remaining: number) => {
    if (remaining > 0 && status.notice === null) publish({ notice: identityNotice });
    else if (remaining === 0 && status.notice === identityNotice) publish({ notice: null });
  };
  const reportFailure = (stage: string, error: Readonly<{ code: string; message: string }>) => {
    debug("inbox_drain_failed", { stage, errorCode: error.code });
    publish({ lastError: { code: error.code, message: error.message } });
  };

  async function runDrain(): Promise<void> {
    draining = true;
    again = false;
    const startedGeneration = generation;
    const isStale = () => startedGeneration !== generation;
    let more = false;
    try {
      // Nothing is read from a link whose number is not checked yet: it may be one that must not be linked.
      const active = await deps.links.active();
      if (!active.success) reportFailure("link", active.error);
      else if (active.data?.numberCheckedAt === null) debug("inbox_drain_held", {});
      else await drainOnce();
    } finally {
      draining = false;
    }
    // An `again` set by a newer generation while a stale run finished still needs its run.
    if ((more && !isStale()) || again) {
      cancelNext = deps.schedule(0, () => { cancelNext = null; void runDrain(); });
    }

    async function drainOnce(): Promise<void> {
      if (resolveAll) {
        resolveAll = false;
        const begun = deps.now().getTime();
        const resolved = await deps.resolveIdentities(null);
        if (!isStale()) {
          if (resolved.success) {
            debug("identities_resolved", { ...resolved.data, durationMs: deps.now().getTime() - begun });
            applyRemaining(resolved.data.remaining);
          } else reportFailure("resolve", resolved.error);
        }
      }
      const begun = deps.now().getTime();
      const result = await deps.drain();
      if (!isStale()) {
        if (!result.success) {
          reportFailure(result.error.stage, result.error);
          more = result.error.more === true;
        } else {
          const { resolution, ...counts } = result.data;
          debug("inbox_batch_stored", { ...counts, durationMs: deps.now().getTime() - begun });
          if (counts.settled > 0) debug("message_delivery_settled", { count: counts.settled });
          if (resolution) {
            debug("identities_resolved", { ...resolution, durationMs: deps.now().getTime() - begun });
            applyRemaining(resolution.remaining);
          }
          if (status.lastError !== null) publish({ lastError: null });
          more = result.data.more;
        }
      }
    }
  }

  function requestDrain() {
    if (draining) { again = true; return; }
    if (cancelNext !== null) return;
    void runDrain();
  }

  const removeSubscriptions = () => {
    subscriptions.forEach((subscription) => subscription.remove());
    subscriptions = [];
  };

  const stop = () => {
    generation += 1;
    cancelNext?.();
    cancelNext = null;
    again = false;
    resolveAll = false;
    starting = null; // an attempt in flight is cancelled; a start() right after must begin its own
    removeSubscriptions();
    publish({ connection: "disconnected", accountId: null, qr: null, notice: null, lastError: null });
  };

  /**
   * The QR of a link whose number was never accepted waits until the inbox is emptied: what a rejected number left
   * there, when emptying it was interrupted, must not be stored under the number scanned next.
   */
  function createQrGate(link: WhatsAppLink) {
    let open = link.numberCheckedAt !== null || deps.emptyInbox === undefined;
    let held: ReceptionStatus["qr"] = null;
    let opening = false;

    async function openGate(): Promise<void> {
      opening = true;
      const startedGeneration = generation;
      try {
        // The number may have been checked since reception started: then the inbox holds accepted messages.
        const active = await deps.links.active();
        if (startedGeneration !== generation) return;
        if (!active.success) return reportFailure("link", active.error);
        if (active.data?.numberCheckedAt === null) {
          const emptied = await deps.emptyInbox?.();
          if (startedGeneration !== generation) return;
          if (emptied && !emptied.success) return reportFailure("empty", emptied.error);
        }
        open = true;
        if (held !== null) publish({ qr: held });
      } finally {
        opening = false;
      }
    }

    return {
      show(qr: NonNullable<ReceptionStatus["qr"]>) {
        if (open) return publish({ qr });
        held = qr;
        if (!opening) void openGate();
      },
      drop() { held = null; },
    } as const;
  }

  const listen = (link: WhatsAppLink) => {
    const qrGate = createQrGate(link);
    return [
      deps.whatsapp.addListener("inboxChanged", () => { requestDrain(); }),
      deps.whatsapp.addListener("qr", (qr) => { debug("qr", { expiresAt: qr.expiresAt }); qrGate.show(qr); }),
      deps.whatsapp.addListener("connectionChanged", ({ state, accountId, phoneNumber }) => {
        debug("connection_changed", { state });
        if (state === "connected") qrGate.drop();
        const parsed = state === "connected" && accountId !== undefined ? parseAccountId(accountId) : null;
        const connected = parsed?.success ? parsed.data : null;
        publish(state === "connected" ? { connection: state, accountId: connected, qr: null, lastError: null } : { connection: state, accountId: null });
        if (state === "connected") {
          deps.sync.wake(); // the photos waiting for the connection
          deps.checkNumber?.({ linkId: link.id, accountId: connected, phoneNumber: phoneNumber ?? null });
        }
      }),
      deps.whatsapp.addListener("error", (error) => {
        debug("library_error", { code: error.code });
        if (libraryNoticeCodes.includes(error.code)) publish({ notice: error.code });
        else publish({ lastError: { code: error.code, message: error.message } });
      }),
    ];
  };

  const cancelled = (): Result<never, StartError> => err({ code: "CANCELLED", message: "Reception was stopped while starting" });

  async function doStart(): Promise<Result<ReceptionHandle, StartError>> {
    const handle: ReceptionHandle = { stop };
    const startedGeneration = generation;
    const isStale = () => startedGeneration !== generation;

    const session = deps.session();
    if (!session) return err({ code: "NO_SESSION", message: "No Yoyos session" });
    const active = await deps.links.active();
    if (isStale()) return cancelled();
    if (!active.success) return active;
    if (!active.data) return err({ code: "NO_ACTIVE_LINK", message: "No active WhatsApp link" });
    if (active.data.companyId !== session.companyId) return err({ code: "LINK_OF_OTHER_COMPANY", message: "WhatsApp is linked to another company" });

    // The inbox listener goes first so entries inserted while starting are not missed.
    const mine = listen(active.data);
    subscriptions = mine;
    // A stop() that ran meanwhile already removed its subscriptions; only this attempt's own are dropped.
    const abandon = () => {
      mine.forEach((subscription) => subscription.remove());
      if (subscriptions === mine) subscriptions = [];
    };
    const initialized = await deps.whatsapp.initialize();
    debug("initialize", { ok: initialized.success, errorCode: initialized.success ? null : initialized.error.code });
    if (isStale()) { abandon(); return cancelled(); }
    if (!initialized.success) { abandon(); return initialized; }
    // Entries left while JavaScript was not running, and identities pending since before a crash.
    resolveAll = true;
    requestDrain();
    const connected = await deps.whatsapp.connect();
    debug("connect", { ok: connected.success, errorCode: connected.success ? null : connected.error.code });
    if (isStale()) { abandon(); return cancelled(); }
    if (!connected.success) { abandon(); return connected; }
    if (status.lastError !== null) publish({ lastError: null });
    return ok(handle);
  }

  function start(): Promise<Result<ReceptionHandle, StartError>> {
    if (subscriptions.length > 0) return Promise.resolve(ok({ stop }));
    if (starting !== null) return starting;
    const attempt = doStart().finally(() => { if (starting === attempt) starting = null; });
    starting = attempt;
    return attempt;
  }

  return {
    start,
    stop,
    /** Asks the library for a fresh QR (or a new connection attempt); starts reception again when it is stopped. */
    connect: () => subscriptions.length > 0 ? deps.whatsapp.connect() : start(),
    /** Says why reception was left stopped, so the seller can reconnect. */
    halted(error: Readonly<{ code: string; message: string }>) { publish({ lastError: { code: error.code, message: error.message } }); },
    status: () => status,
    /** Reads the inbox again, after something that held it back ended. */
    requestDrain: () => { if (subscriptions.length > 0) requestDrain(); },
    subscribe(listener: (status: ReceptionStatus) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /**
     * Ends the WhatsApp session. Reception stops but pending messages keep syncing (UC-06); the client is
     * initialized first because logout needs it and the link may belong to another company (never started).
     */
    async logout(): Promise<Result<void, WhatsAppError | GatewayConfigurationError>> {
      stop();
      const initialized = await deps.whatsapp.initialize();
      if (!initialized.success) return initialized;
      return deps.whatsapp.logout();
    },
    /** Yoyos sign-out: stops work but neither logs out of WhatsApp nor deletes local data. */
    async signedOut(): Promise<Result<void, WhatsAppError>> {
      deps.sync.stop();
      stop();
      return deps.whatsapp.disconnect();
    },
    async signedIn(): Promise<Result<ReceptionHandle, StartError>> {
      const started = await start();
      if (started.success) deps.sync.wake();
      return started;
    },
  };
}
