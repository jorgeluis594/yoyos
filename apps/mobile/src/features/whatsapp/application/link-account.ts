import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WhatsAppError } from "@mobile/modules/whatsapp/types";
import type { Clock, GatewayConfigurationError, LinkStore, Session, StoreError, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { DrainInboxError, DrainInboxOutcome } from "@mobile/features/whatsapp/application/drain-inbox";
import type { ReceptionHandle, StartError } from "@mobile/features/whatsapp/application/reception-lifecycle";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";

export type LinkAccountError =
  | Readonly<{ code: "ALREADY_LINKED" | "NO_SESSION"; message: string }>
  | StartError | StoreError;

export type LinkAccountDeps = Readonly<{
  links: LinkStore;
  session: () => Session | null;
  now: Clock;
  /** Registers the message consumer, initializes and connects; the QR is delivered through the `qr` event. */
  startReception: () => Promise<Result<ReceptionHandle, StartError>>;
}>;

/** UC-01. The link is created first because reception only connects with an active link of the session company. */
export function linkAccount(deps: LinkAccountDeps): () => Promise<Result<WhatsAppLink, LinkAccountError>> {
  return async () => {
    const session = deps.session();
    if (!session) return err({ code: "NO_SESSION", message: "No Yoyos session" });
    const active = await deps.links.active();
    if (!active.success) return active;
    if (active.data) return err({ code: "ALREADY_LINKED", message: "A WhatsApp account is already linked" });

    const started = await deps.links.start(session.companyId, session.userId, deps.now());
    if (!started.success) return started;

    const connected = await deps.startReception();
    if (!connected.success) {
      // Close the link so linking can be retried.
      const ended = await deps.links.end(started.data.id, deps.now());
      return ended.success ? connected : ended;
    }
    return ok(started.data);
  };
}

export type UnlinkOutcome = Readonly<{ remoteLogoutConfirmed: boolean }>;
export type UnlinkError = StoreError | WhatsAppError | GatewayConfigurationError | DrainInboxError | Readonly<{ code: "NOT_LINKED"; message: string }>;

export type UnlinkAccountDeps = Readonly<{
  links: LinkStore;
  /** Stops reception, initializes the client if needed and logs out of WhatsApp. */
  logout: () => Promise<Result<void, WhatsAppError | GatewayConfigurationError>>;
  inbox: Inbox;
  drain: Drain;
  now: Clock;
}>;

export type Inbox = Pick<WhatsAppGateway, "readInbox" | "deleteInboxEntries">;

/** Discards what a link whose number was never accepted left behind, so it is not stored under the next number. */
export async function emptyInbox(inbox: Inbox): Promise<Result<void, WhatsAppError>> {
  for (;;) {
    const read = await inbox.readInbox(100);
    if (!read.success) return read;
    if (read.data.length === 0) return ok(undefined);
    const deleted = await inbox.deleteInboxEntries(read.data.map((entry) => entry.sequence));
    if (!deleted.success) return deleted;
  }
}

type Drain = () => Promise<Result<DrainInboxOutcome, DrainInboxError>>;

/**
 * Stores everything a checked link left unread. It has to happen before the link ends: an ended link without an account
 * can no longer claim its messages, and the next link may empty the inbox.
 */
export async function readWholeInbox(drain: Drain): Promise<Result<void, DrainInboxError>> {
  for (;;) {
    const drained = await drain();
    if (drained.success) {
      if (!drained.data.more) return ok(undefined);
    } else if (drained.error.stage !== "resolve") {
      return drained;
    } else if (!drained.error.more) {
      // The batch was stored and deleted; its identities are resolved later.
      return ok(undefined);
    }
  }
}

/** UC-06. Pending messages of the ended link keep syncing; local data is not deleted. */
export function unlinkAccount(deps: UnlinkAccountDeps): () => Promise<Result<UnlinkOutcome, UnlinkError>> {
  return async () => {
    const active = await deps.links.active();
    if (!active.success) return active;
    if (!active.data) return err({ code: "NOT_LINKED", message: "No active WhatsApp link" });

    const loggedOut = await deps.logout();
    if (!loggedOut.success && loggedOut.error.code !== "REMOTE_LOGOUT_UNCONFIRMED") return loggedOut;

    const read = active.data.numberCheckedAt === null ? await emptyInbox(deps.inbox) : await readWholeInbox(deps.drain);
    if (!read.success) return read;

    const ended = await deps.links.end(active.data.id, deps.now());
    if (!ended.success) return ended;
    return ok({ remoteLogoutConfirmed: loggedOut.success });
  };
}
