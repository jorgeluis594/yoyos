import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { RegisterProviderMessages, RegisterProviderMessagesInput } from "@core/src/features/chats/application/register-provider-messages";
import type { ProviderMessage } from "@core/src/features/chats/domain/provider-message";
import type { ConnectionLog } from "@core/src/features/messaging-connection/application/connection-access";
import type { MarkSyncAnswered } from "@core/src/features/messaging-connection/application/mark-sync-answered";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";
import { historyWindowStart } from "@core/src/features/messaging-connection/domain/history-window";
import { holderAt, type NumberHolder, type NumberHolding } from "@core/src/features/messaging-connection/domain/number-holder";
import type { ProviderDelivery, ProviderMessageGroup } from "@core/src/features/messaging-connection/domain/provider-delivery";

type Failure = Readonly<{ code: string; message: string }>;

export type ReceiveProviderNoticeDependencies = Readonly<{
  /** Across companies, in one statement. */
  findNumberHolding: (externalNumberId: string) => Promise<Result<NumberHolding, Failure>>;
  isFeatureOn: (companyId: CompanyId) => Promise<Result<boolean, Failure>>;
  /** Since when the business accepts the history, or `null`. */
  findHistoryAcceptedAt: (companyId: CompanyId) => Promise<Result<Date | null, Failure>>;
  registerProviderMessages: RegisterProviderMessages;
  markSyncAnswered: MarkSyncAnswered;
  /** In the company's context. */
  recordMessageStatus: (companyId: CompanyId, status: MessageStatus) => Promise<Result<unknown, Failure>>;
  withTenant: <T>(companyId: CompanyId, work: () => Promise<T>) => Promise<T>;
  log: ConnectionLog;
  now: () => Date;
}>;

export type ReceiveProviderNoticeError = Readonly<{ code: "NOTICE_NOT_STORED"; message: string }>;
type Received = Readonly<{ stored: number; duplicates: number; dropped: number }>;
type DropReason = "no_holder" | "held_by_another_business" | "feature_off" | "outside_window" | "unsupported_type";

/** One group per number, person and way, each in the order its messages were sent; new messages before history. */
function groupsByPerson(groups: readonly ProviderMessageGroup[]): readonly ProviderMessageGroup[] {
  const merged = new Map<string, ProviderMessageGroup>();
  for (const group of groups) {
    const key = JSON.stringify([group.externalNumberId, group.person.externalUserId, group.history]);
    const known = merged.get(key);
    merged.set(key, known ? { ...known,
      person: { externalUserId: known.person.externalUserId, phone: known.person.phone ?? group.person.phone, username: known.person.username ?? group.person.username },
      messages: [...known.messages, ...group.messages] } : group);
  }
  return [...merged.values()]
    .map((group) => ({ ...group, messages: [...group.messages].sort((left, right) => left.sentAt.getTime() - right.sentAt.getTime()) }))
    .sort((left, right) => Number(left.history) - Number(right.history));
}

function once<K, V>(read: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const known = new Map<K, Promise<V>>();
  return (key) => {
    const found = known.get(key) ?? read(key);
    known.set(key, found);
    return found;
  };
}

/**
 * Stores what a proven delivery brings, each message in the business that held the number when it was sent. The groups are
 * stored one after another, and one that fails does not stop the others. An error asks the provider to send it again.
 */
export async function receiveProviderNotice(delivery: ProviderDelivery, deps: ReceiveProviderNoticeDependencies):
  Promise<Result<Received, ReceiveProviderNoticeError>> {
  const holdingOf = once(deps.findNumberHolding);
  const featureOn = once(deps.isFeatureOn);
  const historyAcceptedAt = once(deps.findHistoryAcceptedAt);
  const dropped = new Map<DropReason, number>();
  const drop = (reason: DropReason, count = 1) => { if (count) dropped.set(reason, (dropped.get(reason) ?? 0) + count); };
  let stored = 0;
  let duplicates = 0;
  let retried = 0;
  let failed = false;
  const storeFailed = (errorCode: string, history: boolean, companyId?: CompanyId) => {
    failed = true;
    deps.log("error", "provider_messages_store_failed", { companyId, history, errorCode });
  };

  /** The messages of a group, by the business that gets them. */
  function byHolder(group: ProviderMessageGroup, holding: NumberHolding) {
    const buckets = new Map<CompanyId, { holder: NumberHolder; messages: ProviderMessage[] }>();
    for (const message of group.messages) {
      const decision = holderAt(holding.rows, holding.marks, { sentAt: message.sentAt, history: group.history }, deps.now());
      if (decision.kind === "retry") retried += 1;
      else if (decision.kind === "drop") drop(decision.reason);
      else {
        const bucket = buckets.get(decision.holder.companyId) ?? { holder: decision.holder, messages: [] };
        bucket.messages.push(message);
        buckets.set(decision.holder.companyId, bucket);
      }
    }
    return buckets;
  }

  async function storeFor(group: ProviderMessageGroup, holder: NumberHolder, messages: readonly ProviderMessage[]) {
    const { companyId } = holder;
    const on = await featureOn(companyId);
    if (!on.success) return storeFailed(on.error.code, group.history, companyId);
    if (!on.data) return drop("feature_off", messages.length);
    let wanted = messages;
    if (group.history) {
      const acceptedAt = await historyAcceptedAt(companyId);
      if (!acceptedAt.success) return storeFailed(acceptedAt.error.code, true, companyId);
      const start = historyWindowStart(holder.connectedAt, acceptedAt.data !== null && acceptedAt.data <= holder.connectedAt);
      wanted = messages.filter((message) => message.sentAt >= start);
      drop("outside_window", messages.length - wanted.length);
    }
    if (!wanted.length) return;
    const registered = await deps.withTenant(companyId, () => deps.registerProviderMessages(
      { storePhone: holder.phoneNumber as string as RegisterProviderMessagesInput["storePhone"], person: group.person, history: group.history, messages: wanted }));
    if (!registered.success) return storeFailed(registered.error.code, group.history, companyId);
    stored += registered.data.stored;
    duplicates += registered.data.duplicates;
  }

  for (const group of groupsByPerson(delivery.groups)) {
    const holding = await holdingOf(group.externalNumberId);
    if (!holding.success) { storeFailed(holding.error.code, group.history); continue; }
    for (const { holder, messages } of byHolder(group, holding.data).values()) await storeFor(group, holder, messages);
  }

  // The number gives the business, as for a message.
  for (const status of delivery.statuses) {
    const holding = await holdingOf(status.externalNumberId);
    if (!holding.success) { storeFailed(holding.error.code, false); continue; }
    const decision = holderAt(holding.data.rows, holding.data.marks, { sentAt: status.at, history: false }, deps.now());
    if (decision.kind === "retry") retried += 1;
    else if (decision.kind === "drop") deps.log("info", "provider_status_dropped", { reason: decision.reason, status: status.kind, reference: status.reference });
    if (decision.kind !== "store") continue;
    const { companyId } = decision.holder;
    const on = await featureOn(companyId);
    if (!on.success) { storeFailed(on.error.code, false, companyId); continue; }
    if (!on.data) continue;
    const recorded = await deps.withTenant(companyId, () => deps.recordMessageStatus(companyId, status));
    if (recorded.success) continue;
    // Expected: the status overtook the end of the send, so it is asked again without reporting a failure.
    if (recorded.error.code === "MESSAGE_NOT_SETTLED") retried += 1;
    else storeFailed(recorded.error.code, false, companyId);
  }

  // A request is answered for the connection of the number today.
  for (const { externalNumberId, kind, declined } of delivery.answeredSyncs) {
    const holding = await holdingOf(externalNumberId);
    if (!holding.success) { storeFailed(holding.error.code, kind === "history"); continue; }
    const connected = holding.data.rows.find((row) => row.status === "connected");
    if (!connected) continue;
    const { companyId, connectionId, connectedAt } = connected;
    const on = await featureOn(companyId);
    if (!on.success) { storeFailed(on.error.code, kind === "history", companyId); continue; }
    if (!on.data) continue;
    const marked = await deps.withTenant(companyId, () => deps.markSyncAnswered(connectionId, kind));
    if (!marked.success) storeFailed(marked.error.code, kind === "history", companyId);
    else if (declined) deps.log("info", "message_history_declined", { companyId, connectionId, elapsedMs: deps.now().getTime() - connectedAt.getTime() });
  }

  drop("unsupported_type", delivery.unsupported);
  for (const [reason, count] of dropped) deps.log("info", "provider_messages_dropped", { reason, count });
  if (retried) deps.log("info", "provider_messages_retry_requested", { count: retried });
  if (failed || retried) return err({ code: "NOTICE_NOT_STORED", message: "The delivery has to be sent again." });
  return ok({ stored, duplicates, dropped: [...dropped.values()].reduce((total, count) => total + count, 0) });
}
