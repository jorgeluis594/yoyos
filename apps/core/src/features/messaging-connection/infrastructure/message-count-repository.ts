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

type CountedMonth = Readonly<{ externalNumberId: string; month: string }>;

/**
 * Counts one more message before it leaves, in one statement, so two sends at once each add their own. A stopped number adds nothing,
 * and answers `null`, unless `evenIfStopped`. Needs the company context.
 */
export async function reserveMessage({ externalNumberId, month }: CountedMonth, evenIfStopped: boolean):
Promise<Result<Readonly<{ sent: number; stopped: boolean }> | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ sent: number; stopped: boolean }[]>`
      INSERT INTO "ProviderMessageCount" ("companyId", "externalNumberId", "month", "sent") VALUES (${getCompanyId()}::uuid, ${externalNumberId}, ${month}, 1)
      ON CONFLICT ("companyId", "externalNumberId", "month") DO UPDATE SET "sent" = "ProviderMessageCount"."sent" + 1
      WHERE ${evenIfStopped}::boolean OR "ProviderMessageCount"."stoppedAt" IS NULL
      RETURNING "sent", "stoppedAt" IS NOT NULL AS stopped`;
    return ok(rows[0] ?? null);
  } catch (cause) {
    return persistenceFailure("reserve_message", cause);
  }
}

/** Gives back a message that certainly did not leave, and answers what stays counted. */
export async function returnMessage({ externalNumberId, month }: CountedMonth): Promise<Result<MessageCount, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ sent: number; stopped: boolean }[]>`
      UPDATE "ProviderMessageCount" SET "sent" = GREATEST("sent" - 1, 0)
      WHERE "companyId" = ${getCompanyId()}::uuid AND "externalNumberId" = ${externalNumberId} AND "month" = ${month}
      RETURNING "sent", "stoppedAt" IS NOT NULL AS stopped`;
    return ok(rows[0] ?? { sent: 0, stopped: false });
  } catch (cause) {
    return persistenceFailure("return_message", cause);
  }
}

/** True only for the call that sets the date, so what follows from it happens once. */
async function setOnce({ externalNumberId, month }: CountedMonth, column: "noticed800At" | "noticed1000At" | "stoppedAt", at: Date):
Promise<Result<boolean, PersistenceError>> {
  try {
    const { count } = await prisma.providerMessageCount.updateMany({ where: { companyId: getCompanyId(), externalNumberId, month, [column]: null },
      data: { [column]: at } });
    return ok(count === 1);
  } catch (cause) {
    return persistenceFailure(`set_${column}`, cause);
  }
}

export const markNoticed = (counted: CountedMonth, threshold: 800 | 1000, at: Date) => setOnce(counted, `noticed${threshold}At`, at);
export const stopNumber = (counted: CountedMonth, at: Date) => setOnce(counted, "stoppedAt", at);

/** True when the number was stopped and is no longer. */
export async function resumeNumber({ externalNumberId, month }: CountedMonth): Promise<Result<boolean, PersistenceError>> {
  try {
    const { count } = await prisma.providerMessageCount.updateMany({ where: { companyId: getCompanyId(), externalNumberId, month, stoppedAt: { not: null } },
      data: { stoppedAt: null } });
    return ok(count === 1);
  } catch (cause) {
    return persistenceFailure("resume_number", cause);
  }
}

/** The account's time zone of a number, connected or not. */
export async function findNumberTimeZone(externalNumberId: string): Promise<Result<string | null, PersistenceError>> {
  try {
    const row = await prisma.messagingConnection.findFirst({ where: { companyId: getCompanyId(), externalNumberId }, select: { timeZone: true } });
    return ok(row?.timeZone ?? null);
  } catch (cause) {
    return persistenceFailure("find_number_time_zone", cause);
  }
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
