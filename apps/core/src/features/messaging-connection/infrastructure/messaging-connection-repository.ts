import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { InvalidStoredConnection, NumberTaken, PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import type { NewMessagingConnection } from "@core/src/features/messaging-connection/application/connect-messaging-number";
import type { MessagingConnectionId, MessagingConnectionView } from "@core/src/features/messaging-connection/domain/messaging-connection";
import { parseConnectionViewRow } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-rows";

function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The messaging connection could not be reached.", stage });
}

/** Only the number's unique index means «taken»; any other constraint is a persistence failure. */
function isNumberTaken(cause: unknown): boolean {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError) || cause.code !== "P2002") return false;
  let meta = "";
  try { meta = JSON.stringify(cause.meta ?? {}); } catch { /* circular driver detail: the message is enough */ }
  return /phoneNumber/.test(`${cause.message} ${meta}`);
}

/**
 * One upsert by company: the row is replaced by a connected one with a new id. Two tabs serialize on the company's unique index and the last one wins,
 * except that two simultaneous first connections of a company can, rarely, refuse one tab with «taken»: only the company's index arbitrates the upsert.
 * Two companies with the same number serialize on the number's index, and the second is refused.
 */
export async function saveConnection(connection: NewMessagingConnection): Promise<Result<null, NumberTaken | PersistenceError>> {
  const companyId = getCompanyId();
  const connected = { ...connection, access: connection.access, status: "connected", disconnectedAt: null };
  try {
    await prisma.messagingConnection.upsert({ where: { companyId }, create: { ...connected, companyId }, update: connected, select: { id: true } });
    return ok(null);
  } catch (cause) {
    if (isNumberTaken(cause)) return err({ code: "NUMBER_TAKEN", message: "The number is connected in another business." });
    return persistenceFailure("save_connection", cause);
  }
}

/** One `DELETE … RETURNING`, only of a connected row: a cut keeps its number and date. */
export async function deleteConnected(): Promise<Result<MessagingConnectionId | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`DELETE FROM "MessagingConnection" WHERE "companyId" = ${getCompanyId()}::uuid AND status = 'connected' RETURNING id`);
    return ok((rows[0]?.id ?? null) as MessagingConnectionId | null);
  } catch (cause) { return persistenceFailure("delete_connection", cause); }
}

/** The screen read: explicit columns, never `access`. */
export async function findConnectionView(): Promise<Result<MessagingConnectionView | null, PersistenceError | InvalidStoredConnection>> {
  let row: unknown;
  try {
    row = await prisma.messagingConnection.findUnique({ where: { companyId: getCompanyId() }, select: { status: true, phoneNumber: true, connectedAt: true, disconnectedAt: true } });
  } catch (cause) { return persistenceFailure("find_connection", cause); }
  return row === null ? ok(null) : parseConnectionViewRow(row);
}
