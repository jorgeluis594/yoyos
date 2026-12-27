import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WhatsAppError } from "@mobile/modules/whatsapp/types";
import type {
  Clock, IdentityLookup, LinkStore, MessageStore, PendingIdentityKey, ResolvedIdentity, StoreError, WhatsAppGateway,
} from "@mobile/features/whatsapp/application/ports";
import { fromReceivedMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import { placementsByAccount } from "@mobile/features/whatsapp/domain/link";

export type ResolveIdentitiesOutcome = Readonly<{ resolved: number; dropped: number; remaining: number }>;
export type ResolveIdentitiesError = StoreError | WhatsAppError;

export type ResolveIdentitiesDependencies = Readonly<{
  store: Pick<MessageStore, "nextResolvable" | "saveResolved" | "countPendingIdentities">;
  links: Pick<LinkStore, "all">;
  whatsapp: Pick<WhatsAppGateway, "completeMessages">;
  now: Clock;
  wakeSync: () => void;
}>;

export const RESOLVE_PAGE_SIZE = 100;

/**
 * Completes the unresolved messages that now have a mapping. `lookups` limits the work to the (account, phone) pairs a
 * drain brought; `null` looks at every pending identity (reception start, to cover a crash between steps).
 * Never expires a pending identity.
 */
export function resolvePendingIdentities(deps: ResolveIdentitiesDependencies): (lookups: readonly IdentityLookup[] | null) => Promise<Result<ResolveIdentitiesOutcome, ResolveIdentitiesError>> {
  async function remaining(): Promise<Result<number, ResolveIdentitiesError>> {
    const links = await deps.links.all();
    if (!links.success) return links;
    // Only the pending identities of the account of the active link count; none while it has no account yet.
    const accountId = links.data.find((link) => link.endedAt === null)?.accountId ?? null;
    return accountId === null ? ok(0) : deps.store.countPendingIdentities(accountId);
  }

  return async (lookups) => {
    let resolved = 0;
    let dropped = 0;
    for (;;) {
      const page = await deps.store.nextResolvable(lookups, RESOLVE_PAGE_SIZE);
      if (!page.success) return page;
      if (page.data.length === 0) break;

      const completed = await deps.whatsapp.completeMessages(page.data.map((item) => ({ draft: item.draft, chatId: item.chatId })));
      if (!completed.success) return completed;

      const stored: ResolvedIdentity[] = [];
      const rejected: PendingIdentityKey[] = [];
      page.data.forEach((item, at) => {
        const answer = completed.data[at];
        const message = answer ? fromReceivedMessage(answer, item.history) : null;
        if (message?.success) stored.push({ key: item.key, message: message.data });
        else rejected.push(item.key); // Go rejected the draft or the result is not a valid message
      });

      const links = await deps.links.all();
      if (!links.success) return links;
      const placements = placementsByAccount(links.data, stored.map((item) => item.message.accountId));
      const saved = await deps.store.saveResolved(stored, rejected, placements, deps.now());
      if (!saved.success) return saved;
      resolved += stored.length;
      dropped += rejected.length;
      // Right after each commit: a later failing page must not leave these messages waiting for another wake.
      if (saved.data.pendingSync + saved.data.promoted > 0) deps.wakeSync();
      if (page.data.length < RESOLVE_PAGE_SIZE) break;
    }
    const left = await remaining();
    return left.success ? ok({ resolved, dropped, remaining: left.data }) : err(left.error);
  };
}
