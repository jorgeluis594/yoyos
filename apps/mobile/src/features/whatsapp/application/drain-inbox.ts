import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { InboxEntry, WhatsAppError } from "@mobile/modules/whatsapp/types";
import type { Clock, DeliverySignal, IdentityLookup, InboxBatch, LinkStore, MessageStore, StoreError, WhatsAppGateway } from "@mobile/features/whatsapp/application/ports";
import type { ResolveIdentitiesError, ResolveIdentitiesOutcome } from "@mobile/features/whatsapp/application/resolve-pending-identities";
import { parseAccountId, parseChatId, parseProtocolMessageId, type ProtocolMessageId } from "@mobile/features/whatsapp/domain/ids";
import { fromContactProfiles, fromIdentityMappings, type ContactProfile, type IdentityMapping } from "@mobile/features/whatsapp/domain/identity";
import { fromReceivedMessage, fromUnresolvedMessage, type InboundMessage, type UnresolvedInboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import { placementsByAccount } from "@mobile/features/whatsapp/domain/link";

/** Entries read and deleted per drain (initial value, adjustable). Native refuses more than 100. */
export const INBOX_BATCH_SIZE = 100;

export type DrainStage = "read" | "store" | "delete" | "resolve";
export type DrainInboxOutcome = Readonly<{
  read: number; stored: number; duplicates: number; unresolved: number; skipped: number; more: boolean;
  /** Messages in doubt that a delivery signal settled as sent. */
  settled: number;
  /** The result of the identity resolution this drain triggered, or null when it brought nothing to resolve. */
  resolution: ResolveIdentitiesOutcome | null;
}>;
/** `more` is true when the batch was full: a failure after the delete (stage `resolve`) must not stall the rest of the inbox. */
export type DrainInboxError = (StoreError | WhatsAppError | ResolveIdentitiesError) & Readonly<{ stage: DrainStage; more?: boolean }>;

export type DrainInboxDependencies = Readonly<{
  inbox: Pick<WhatsAppGateway, "readInbox" | "deleteInboxEntries">;
  links: Pick<LinkStore, "all">;
  store: Pick<MessageStore, "saveInboxBatch">;
  /** Resolves the pending identities of the given (account, phone) pairs. */
  resolveIdentities: (lookups: readonly IdentityLookup[]) => Promise<Result<ResolveIdentitiesOutcome, ResolveIdentitiesError>>;
  now: Clock;
  wakeSync: () => void;
}>;

const failed = (stage: DrainStage, error: StoreError | WhatsAppError | ResolveIdentitiesError): Result<never, DrainInboxError> => err({ ...error, stage });

type Mapped = Readonly<{ batch: InboxBatch; skipped: number }>;

function toDelivery(entry: Extract<InboxEntry, { kind: "messageDelivery" }>): DeliverySignal | null {
  const account = parseAccountId(entry.accountId), chat = parseChatId(entry.chatId);
  const ids = entry.whatsappMessageIds.map((id) => parseProtocolMessageId(id));
  if (!account.success || !chat.success) return null;
  return {
    accountId: account.data, chatId: chat.data,
    whatsappMessageIds: ids.flatMap((id): ProtocolMessageId[] => id.success ? [id.data] : []),
  };
}

/** Maps entries to the domain; an entry that can never be valid is skipped, or it would block the inbox forever. */
function mapEntries(entries: readonly InboxEntry[]): Mapped {
  const messages: InboundMessage[] = [];
  const unresolved: UnresolvedInboundMessage[] = [];
  const mappings: IdentityMapping[] = [];
  const profiles: ContactProfile[] = [];
  const deliveries: DeliverySignal[] = [];
  let skipped = 0;
  for (const entry of entries) {
    if (entry.kind === "message") {
      const parsed = fromReceivedMessage(entry.message, entry.history === true);
      if (parsed.success) messages.push(parsed.data); else skipped += 1;
    } else if (entry.kind === "unresolvedMessage") {
      const parsed = fromUnresolvedMessage(entry.message, entry.history === true);
      if (parsed.success) unresolved.push(parsed.data); else skipped += 1;
    } else if (entry.kind === "identityMappings") {
      const parsed = fromIdentityMappings(entry.accountId, entry.mappings);
      if (parsed.success) mappings.push(...parsed.data); else skipped += 1;
    } else if (entry.kind === "contactProfiles") {
      const parsed = fromContactProfiles(entry.accountId, entry.profiles);
      if (parsed.success) profiles.push(...parsed.data); else skipped += 1;
    } else if (entry.kind === "messageDelivery") {
      const delivery = toDelivery(entry);
      if (delivery) deliveries.push(delivery); else skipped += 1;
    } else skipped += 1;
  }
  return { batch: { messages, unresolved, mappings, profiles, deliveries }, skipped };
}

function lookupsOf(batch: InboxBatch): IdentityLookup[] {
  const seen = new Map<string, IdentityLookup>();
  for (const item of [...batch.mappings, ...batch.unresolved]) seen.set(`${item.accountId}\0${item.phoneId}`, { accountId: item.accountId, phoneId: item.phoneId });
  return [...seen.values()];
}

/**
 * Critical path: reads one batch, stores it in one local transaction and only then deletes exactly those entries.
 * A failure before the delete leaves the inbox untouched; the next drain stores the same entries as duplicates.
 * No network calls and no logging of message content here.
 */
export async function drainInbox(deps: DrainInboxDependencies): Promise<Result<DrainInboxOutcome, DrainInboxError>> {
  const read = await deps.inbox.readInbox(INBOX_BATCH_SIZE);
  if (!read.success) return failed("read", read.error);
  const entries = read.data;
  if (entries.length === 0) return ok({ read: 0, stored: 0, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more: false, resolution: null });

  const { batch, skipped } = mapEntries(entries);
  const links = await deps.links.all();
  if (!links.success) return failed("store", links.error);
  const placements = placementsByAccount(links.data, batch.messages.map((message) => message.accountId));
  const saved = await deps.store.saveInboxBatch(batch, placements, deps.now());
  if (!saved.success) return failed("store", saved.error);
  // Right after the commit: a failed delete or resolution must not leave these messages waiting for another wake.
  if (saved.data.pendingSync + saved.data.settled + saved.data.promoted > 0) deps.wakeSync();

  const deleted = await deps.inbox.deleteInboxEntries(entries.map((entry) => entry.sequence));
  if (!deleted.success) return failed("delete", deleted.error);

  let resolution: ResolveIdentitiesOutcome | null = null;
  const lookups = lookupsOf(batch);
  if (lookups.length > 0) {
    const resolved = await deps.resolveIdentities(lookups);
    // The batch is already safe in the local database; the error is reported after the delete.
    if (!resolved.success) return err({ ...resolved.error, stage: "resolve", more: entries.length === INBOX_BATCH_SIZE });
    resolution = resolved.data;
  }
  return ok({
    read: entries.length, stored: saved.data.stored, duplicates: saved.data.duplicates, unresolved: batch.unresolved.length, skipped, settled: saved.data.settled,
    more: entries.length === INBOX_BATCH_SIZE, resolution,
  });
}
