import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { Prisma } from "@prisma/client";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { chatMessageOutcomesSchema, type ChatMessageFailureCode, type ChatMessageOutcomes, type StoredChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import { noticeDecisionSchema, type NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type MessageAlreadyProcessed = Readonly<{ code: "MESSAGE_ALREADY_PROCESSED"; message: string }>;

/** `createdAt`: the message transaction passes its own time, so `ChatPendings.lastRequestAt` is never later than the outcome (the chat view reads equal as open). */
export type ChatMessageOutcomeRecord = Readonly<{ messageId: ChatMessageId; outcomes: ChatMessageOutcomes; createdAt?: Date; noticeDecision?: NoticeDecision }>;

export async function findOutcome(messageId: ChatMessageId): Promise<Result<StoredChatMessageOutcome | null, PersistenceError | InvalidStoredData>> {
  try {
    const row = await prisma.chatMessageOutcome.findFirst({ where: { companyId: getCompanyId(), messageId }, select: { outcomes: true, noticeSentAt: true, noticeDecision: true } });
    if (!row) return ok(null);
    const parsed = chatMessageOutcomesSchema.safeParse(row.outcomes);
    const decision = row.noticeDecision === null ? null : noticeDecisionSchema.safeParse(row.noticeDecision);
    if (!parsed.success || decision?.success === false) {
      log.error({ event: "invalid_stored_chat_message_outcome", messageId }, "invalid_stored_chat_message_outcome");
      return err({ code: "INVALID_STORED_DATA", message: "Invalid stored chat message outcome" });
    }
    return ok({ outcomes: parsed.data, noticeSentAt: row.noticeSentAt, ...(decision ? { noticeDecision: decision.data } : {}) });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_chat_message_outcome", messageId, err: cause }, "unable_to_find_chat_message_outcome");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read chat message outcome" });
  }
}

/** Part of the message transaction: the primary key closes the race between two jobs of the same message. */
export async function recordOutcome(record: ChatMessageOutcomeRecord): Promise<Result<null, PersistenceError | InvalidStoredData | MessageAlreadyProcessed>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const parsed = chatMessageOutcomesSchema.safeParse(record.outcomes);
  const decision = record.noticeDecision ? noticeDecisionSchema.safeParse(record.noticeDecision) : null;
  if (!parsed.success || decision?.success === false) return err({ code: "INVALID_STORED_DATA", message: "Invalid chat message outcomes" });
  try {
    await prisma.chatMessageOutcome.create({ data: { companyId, messageId: record.messageId, outcomes: parsed.data as unknown as Prisma.InputJsonArray,
      ...(decision ? { noticeDecision: record.noticeDecision as unknown as Prisma.InputJsonObject } : {}), ...(record.createdAt ? { createdAt: record.createdAt } : {}) } });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2002") return err({ code: "MESSAGE_ALREADY_PROCESSED", message: "Message already processed" });
    log.error({ event: "unable_to_record_chat_message_outcome", messageId: record.messageId, err: cause }, "unable_to_record_chat_message_outcome");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record chat message outcome" });
  }
}

export type InsertedFailedOutcome = Readonly<{ inserted: boolean; stored: StoredChatMessageOutcome | null }>;

/**
 * Part of the failed message's transaction: inserts `failed` unless the message already has an outcome, and returns what is stored after
 * the call. The insert selects from `ChatMessage`, so a message that does not exist inserts nothing (`stored: null`) without a foreign-key
 * error aborting the transaction. A message of the seller is only ever read for their voucher, so it records that the voucher was not read
 * and notifies nothing.
 */
export async function insertFailedOutcome(messageId: ChatMessageId, errorCode: ChatMessageFailureCode): Promise<Result<InsertedFailedOutcome, PersistenceError | InvalidStoredData>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const outcomes: ChatMessageOutcomes = [{ kind: "failed", errorCode }];
  const parsed = chatMessageOutcomesSchema.safeParse(outcomes);
  if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid chat message outcomes" });
  try {
    const ofSeller: ChatMessageOutcomes = [{ kind: "voucher_not_read" }];
    const [inserted] = await prisma.$queryRaw<{ ofVoucher: boolean }[]>`INSERT INTO "ChatMessageOutcome" ("companyId", "messageId", "outcomes")
      SELECT "companyId", "id", CASE WHEN "direction"::text = 'outgoing' AND "type"::text = 'image' THEN ${JSON.stringify(ofSeller)}::jsonb ELSE ${JSON.stringify(parsed.data)}::jsonb END
      FROM "ChatMessage" WHERE "companyId" = ${companyId}::uuid AND "id" = ${messageId}::uuid
      ON CONFLICT ("companyId", "messageId") DO NOTHING
      RETURNING (SELECT "direction"::text = 'outgoing' AND "type"::text = 'image' FROM "ChatMessage" WHERE "companyId" = ${companyId}::uuid AND "id" = ${messageId}::uuid) AS "ofVoucher"`;
    if (inserted) return ok({ inserted: true, stored: { outcomes: inserted.ofVoucher ? ofSeller : parsed.data, noticeSentAt: null } });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_record_failed_chat_message_outcome", messageId, err: cause }, "unable_to_record_failed_chat_message_outcome");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record failed chat message outcome" });
  }
  const existing = await findOutcome(messageId);
  if (!existing.success) return existing;
  if (!existing.data) log.warn({ event: "chat_message_outcome_without_message", messageId, errorCode }, "chat_message_outcome_without_message");
  return ok({ inserted: false, stored: existing.data });
}
