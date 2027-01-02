import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { salesTimeZone } from "@shared/orders-date";
import type { CompanyId } from "@shared/identity";
import { endingMessagesPerMonth, freeMessagesPerMonth, messageMonth } from "@core/src/features/messaging-connection/domain/message-count";
import type { AfterLimit, OutgoingMessage, SendOutcome } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { GrantedAccess, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { CompanyTransaction } from "@core/src/features/messaging-connection/application/connection-access";
import type { PersistenceError, TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";
import type { MessagingDelivery, PostedMessage, Recipient } from "@core/src/features/messaging-connection/application/messaging-provider";
import { countNotice, giveBackMessage, type CountedMonth, type GiveBackDependencies } from "@core/src/features/messaging-connection/application/count-messages";

export type SendProviderMessageInput = Readonly<{
  companyId: CompanyId;
  chatId: string;
  /** Opaque; the provider gives it back with the statuses of the message. */
  reference: string;
  /** When the send of this message was started: its month is the one that counts it. */
  startedAt: Date;
  message: OutgoingMessage;
  afterLimit: AfterLimit;
}>;

export type OpenConnection = Readonly<{ externalNumberId: string; externalAccountId: string; access: SealedAccess; timeZone: string | null }>;

export type SendProviderMessageDependencies = GiveBackDependencies & MessagingDelivery & Readonly<{
  findOpenConnection: () => Promise<Result<OpenConnection | null, PersistenceError>>;
  openAccess: (sealed: SealedAccess) => Result<GrantedAccess, TokenSealUnavailable>;
  /** `null` when the chat has neither a phone nor an identifier of the person. */
  findRecipient: (chatId: string) => Promise<Result<Recipient | null, PersistenceError>>;
  saveTimeZone: (externalNumberId: string, timeZone: string) => Promise<Result<null, PersistenceError>>;
  /** `null`: the number is stopped and nothing was counted. */
  reserveMessage: (counted: CountedMonth, evenIfStopped: boolean) => Promise<Result<Readonly<{ sent: number; stopped: boolean }> | null, PersistenceError>>;
  /** True only for the first time the month reaches the threshold. */
  markNoticed: (counted: CountedMonth, threshold: 800 | 1000, at: Date) => Promise<Result<boolean, PersistenceError>>;
  resumeNumber: (counted: CountedMonth) => Promise<Result<boolean, PersistenceError>>;
  transaction: CompanyTransaction;
}>;

type NotSent = Extract<SendOutcome, { kind: "not_sent" }>;
const notSent = (reason: NotSent["reason"], retryable = false): NotSent => ({ kind: "not_sent", reason, retryable });

/** The zone is optional to a send: it never takes more of the send's time than this. */
const timeZoneReadMs = 2_000;

/**
 * The zone of the account; asked once when the connection could not, and never a reason to hold a message. An answer without a zone Yoyos
 * knows keeps the country's one, so it is not asked again and the month of a message does not change later.
 */
async function timeZoneOf(connection: OpenConnection, accessToken: string, signal: AbortSignal, deps: SendProviderMessageDependencies): Promise<string> {
  if (connection.timeZone !== null) return connection.timeZone;
  const read = await deps.readAccountTimeZone({ externalAccountId: connection.externalAccountId, accessToken,
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeZoneReadMs)]) });
  if (!read.success) return salesTimeZone;
  const zone = read.data ?? salesTimeZone;
  const saved = await deps.saveTimeZone(connection.externalNumberId, zone);
  return saved.success ? zone : salesTimeZone;
}

/**
 * Counts the message and records, in the same transaction, the notice of a threshold it reaches. `null`: the number is stopped and nothing
 * was counted; `stopped`: it was counted on a stopped number.
 */
const reserve = (input: SendProviderMessageInput, counted: CountedMonth, deps: SendProviderMessageDependencies) =>
  deps.transaction(input.companyId, async (): Promise<Result<Readonly<{ stopped: boolean }> | null, Readonly<{ code: string; message: string }>>> => {
    const reserved = await deps.reserveMessage(counted, input.afterLimit === "try");
    if (!reserved.success) return reserved;
    if (reserved.data === null) return ok(null);
    for (const [threshold, kind] of [[endingMessagesPerMonth, "free_messages_ending"], [freeMessagesPerMonth, "free_messages_used"]] as const) {
      if (reserved.data.sent < threshold) continue;
      const first = await deps.markNoticed(counted, threshold as 800 | 1000, deps.clock());
      if (!first.success) return first;
      if (!first.data) continue;
      const told = await deps.recordTeamNotice(countNotice(kind, `${kind}:${counted.externalNumberId}:${counted.month}`));
      if (!told.success) return told;
    }
    return ok({ stopped: reserved.data.stopped });
  });

const retryableCauses: ReadonlySet<string> = new Set(["throughput", "unavailable"]);

async function refusal(input: SendProviderMessageInput, counted: CountedMonth, posted: Extract<PostedMessage, { kind: "refused" }>,
  deps: SendProviderMessageDependencies): Promise<SendOutcome> {
  const given = await deps.transaction(input.companyId, () =>
    giveBackMessage({ companyId: input.companyId, counted, unpaid: posted.cause === "payment" }, deps));
  // The message certainly did not leave; only the count stays one ahead.
  if (!given.success) deps.log("error", "provider_message_not_given_back", { companyId: input.companyId, reference: input.reference, errorCode: given.error.code });
  if (posted.cause === "payment") return notSent(given.success && given.data.stopped ? "monthly_limit" : "refused");
  if (posted.cause === "window_closed") return notSent("window_closed");
  if (posted.cause === "access") return notSent("disconnected");
  return notSent("refused", retryableCauses.has(posted.cause));
}

async function send(input: SendProviderMessageInput, signal: AbortSignal, deps: SendProviderMessageDependencies):
Promise<Readonly<{ outcome: SendOutcome; providerErrorCode?: string }>> {
  const unavailable = { outcome: notSent("other", true) };
  const connection = await deps.findOpenConnection();
  if (!connection.success) return unavailable;
  if (connection.data === null) return { outcome: notSent("disconnected") };
  const access = deps.openAccess(connection.data.access);
  if (!access.success) return { outcome: notSent("disconnected") };
  const { accessToken } = access.data;
  const recipient = await deps.findRecipient(input.chatId);
  if (!recipient.success) return unavailable;
  if (recipient.data === null) return { outcome: notSent("other") };
  const { externalNumberId } = connection.data;
  const counted = { externalNumberId, month: messageMonth(input.startedAt, await timeZoneOf(connection.data, accessToken, signal, deps)) };
  // Stopped before counting: certainly nothing left.
  if (signal.aborted) return unavailable;
  const reserved = await reserve(input, counted, deps);
  if (!reserved.success) return unavailable;
  if (!reserved.data) return { outcome: notSent("monthly_limit") };
  // The publication of a notice may have outlasted the send's time: nothing was posted, so the message is given back.
  if (signal.aborted) {
    const given = await deps.transaction(input.companyId, () => giveBackMessage({ companyId: input.companyId, counted, unpaid: false }, deps));
    if (!given.success) deps.log("error", "provider_message_not_given_back", { companyId: input.companyId, reference: input.reference, errorCode: given.error.code });
    return unavailable;
  }

  const posted = await deps.postMessage({ externalNumberId, accessToken, recipient: recipient.data, message: input.message, reference: input.reference, signal });
  if (posted.kind === "unknown") return { outcome: { kind: "in_doubt" }, providerErrorCode: posted.providerErrorCode };
  if (posted.kind === "refused") return { outcome: await refusal(input, counted, posted, deps), providerErrorCode: posted.providerErrorCode };
  // A message counted before the stop says nothing about it: only one tried on a stopped number clears it.
  if (reserved.data.stopped) {
    const resumed = await deps.resumeNumber(counted);
    if (resumed.success && resumed.data) deps.log("info", "provider_sending_resumed", { companyId: input.companyId });
  }
  return { outcome: { kind: "sent", externalMessageId: posted.externalMessageId } };
}

/**
 * The only exit to the provider: it counts each message before it leaves and gives back the ones that certainly did not. One attempt.
 * Runs in the company's context with no transaction open.
 */
export async function sendProviderMessage(input: SendProviderMessageInput, signal: AbortSignal, deps: SendProviderMessageDependencies): Promise<SendOutcome> {
  const startedMs = deps.clock().getTime();
  const { outcome, providerErrorCode } = await send(input, signal, deps);
  deps.log("info", "provider_message_sent", { companyId: input.companyId, reference: input.reference, kind: input.message.kind,
    outcome: outcome.kind, reason: outcome.kind === "not_sent" ? outcome.reason : undefined, providerErrorCode, durationMs: deps.clock().getTime() - startedMs });
  return outcome;
}
