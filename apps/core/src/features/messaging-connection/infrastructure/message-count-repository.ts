import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isLostConnection, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { MessageCount } from "@core/src/features/messaging-connection/domain/message-count";
import type { PersistenceError } from "@core/src/features/messaging-connection/application/errors";

function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause) && !isLostConnection(cause)) throw cause;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The message count could not be read.", stage });
}

/** Needs the company context, like the read below. */
export async function findCountedNumber(): Promise<Result<Readonly<{ externalNumberId: string; timeZone: string | null }> | null, PersistenceError>> {
  try {
    return ok(await prisma.messagingConnection.findFirst({ where: { companyId: getCompanyId(), status: "connected" },
      select: { externalNumberId: true, timeZone: true } }));
  } catch (cause) {
    return persistenceFailure("find_counted_number", cause);
  }
}

export async function findMessageCount(externalNumberId: string, month: string): Promise<Result<MessageCount | null, PersistenceError>> {
  try {
    const row = await prisma.providerMessageCount.findUnique({
      where: { companyId_externalNumberId_month: { companyId: getCompanyId(), externalNumberId, month } }, select: { sent: true, stoppedAt: true } });
    return ok(row && { sent: row.sent, stopped: row.stoppedAt !== null });
  } catch (cause) {
    return persistenceFailure("find_message_count", cause);
  }
}
