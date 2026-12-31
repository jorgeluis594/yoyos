import type { ReportLinkedNumberResponse } from "@shared/contracts/messaging-connection";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { WhatsAppError } from "@mobile/modules/whatsapp/types";
import { emptyInbox, type Inbox } from "@mobile/features/whatsapp/application/link-account";
import type { Clock, GatewayConfigurationError, LinkStore, Session } from "@mobile/features/whatsapp/application/ports";
import type { DrainInboxError, DrainInboxOutcome } from "@mobile/features/whatsapp/application/drain-inbox";
import type { WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";
import { decideNumberCheck, type LinkedNumberAnswer, type NumberRejection } from "@mobile/features/whatsapp/domain/number-check";

/** What a connection says about the linked device; either may be missing. */
export type ConnectedIdentity = Readonly<{ accountId: WhatsAppAccountId | null; phoneNumber: string | null }>;

export type CheckLinkedNumberDeps = Readonly<{
  links: LinkStore;
  api: Readonly<{ reportLinkedNumber(accountId: WhatsAppAccountId, phoneNumber: string): Promise<Result<ReportLinkedNumberResponse["result"], TransportError>> }>;
  session: () => Session | null;
  /** The company's access lists the official connection. */
  officialAllowed: () => boolean;
  /** Stops reception and logs out of WhatsApp. */
  logout: () => Promise<Result<void, WhatsAppError | GatewayConfigurationError>>;
  inbox: Inbox;
  drain: () => Promise<Result<DrainInboxOutcome, DrainInboxError>>;
  /** Reads what the inbox kept while the link was unchecked. */
  resumeDraining: () => void;
  /** Lets what core was holding until it knew the number leave at once. */
  wakeSync: () => void;
  now: Clock;
  debug?: (event: string, detail?: Readonly<Record<string, string | number | boolean | null>>) => void;
}>;

/**
 * Reports the number of the linked phone on each connection and applies what core answers: a number that already
 * receives through the official connection, here or in another business, is unlinked.
 */
export function createLinkedNumberCheck(deps: CheckLinkedNumberDeps) {
  let rejection: NumberRejection | null = null;
  const listeners = new Set<() => void>();
  const reject = (reason: NumberRejection | null) => {
    if (rejection === reason) return;
    rejection = reason;
    for (const listener of [...listeners]) listener();
  };

  async function check(identity: ConnectedIdentity): Promise<void> {
    const session = deps.session();
    const active = await deps.links.active();
    if (!session || !active.success || !active.data || active.data.companyId !== session.companyId) return;
    const linkId = active.data.id;

    let answer: LinkedNumberAnswer = "failed";
    if (identity.accountId !== null && identity.phoneNumber !== null) {
      // Kept before asking: the chats of this account need it even when core cannot be reached.
      await deps.links.saveNumber(linkId, identity.accountId, identity.phoneNumber);
      const reported = await deps.api.reportLinkedNumber(identity.accountId, identity.phoneNumber);
      if (reported.success) answer = reported.data;
    }

    // The request takes time: the seller may have signed out or unlinked meanwhile.
    const current = await deps.links.active();
    if (deps.session()?.generation !== session.generation || !current.success || current.data?.id !== linkId) return;

    const checked = current.data.numberCheckedAt !== null;
    const decision = decideNumberCheck({ answer, officialAllowed: deps.officialAllowed(), checked });
    deps.debug?.("linked_number_checked", { answer, decision: decision.kind });
    if (decision.kind === "retry_later") return;
    if (decision.kind === "keep") {
      if (!checked && !(await deps.links.markNumberChecked(linkId, deps.now())).success) return;
      if (!checked) deps.resumeDraining();
      if (answer !== "failed") deps.wakeSync();
      return;
    }

    const loggedOut = await deps.logout();
    if (!loggedOut.success && loggedOut.error.code !== "REMOTE_LOGOUT_UNCONFIRMED") return;
    if (checked) {
      // What a checked link received is kept and uploads; it is read once more before the link ends.
      for (let more = true; more;) {
        const drained = await deps.drain();
        more = drained.success && drained.data.more;
      }
    } else if (!(await emptyInbox(deps.inbox)).success) return;
    if ((await deps.links.end(linkId, deps.now())).success) reject(decision.reason);
  }

  // One check at a time; a connection that arrives meanwhile is checked afterwards, as it may belong to a new link.
  let running = false;
  let next: ConnectedIdentity | null = null;

  return {
    async run(identity: ConnectedIdentity): Promise<void> {
      if (running) { next = identity; return; }
      running = true;
      try {
        for (let pending: ConnectedIdentity | null = identity; pending !== null; pending = next) {
          next = null;
          await check(pending);
        }
      } finally {
        running = false;
      }
    },
    rejection: () => rejection,
    clearRejection: () => reject(null),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  } as const;
}
