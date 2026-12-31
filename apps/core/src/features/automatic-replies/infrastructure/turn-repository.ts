import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Prisma } from "@prisma/client";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, prisma, requireActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { replyReadingSchema } from "@core/src/features/orders/reply-facts-composition";
import type { ReplyCapabilities } from "@core/src/features/orders/application/reply-capabilities";

/** How long after it was created a turn is due, should its event be lost. */
const lostEventMs = 2 * 60_000;

/** Part of the message's transaction: the turn is the queued work of the reply, saved with the outcome or not at all. */
export async function recordTurn({ messageId, chatId, reading }: Parameters<ReplyCapabilities["recordTurn"]>[0]):
  Promise<Result<null, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>> {
  const companyId = getCompanyId();
  requireActiveTransaction(companyId);
  const parsed = replyReadingSchema.safeParse(reading);
  if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid reply reading" });
  const createdAt = new Date();
  try {
    await prisma.replyTurn.create({ data: { companyId, messageId, chatId, reading: reading as unknown as Prisma.InputJsonObject, state: "open", createdAt, dueAt: new Date(createdAt.getTime() + lostEventMs) } });
    return ok(null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_record_reply_turn", companyId, messageId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_record_reply_turn");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to record the reply turn" });
  }
}
