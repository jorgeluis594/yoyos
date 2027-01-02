import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isLostConnection, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { InvalidStoredConnection, NumberTaken, PersistenceError } from "@core/src/features/messaging-connection/application/errors";
import type { NewMessagingConnection, NumberMarkId } from "@core/src/features/messaging-connection/application/connect-messaging-number";
import type { ConnectionHolder } from "@core/src/features/messaging-connection/application/cut-messaging-connection";
import type { CompanyId } from "@shared/identity";
import type { ClaimedHistoryRequest } from "@core/src/features/messaging-connection/application/request-message-history";
import type { PhoneHold } from "@core/src/features/messaging-connection/application/holds-phone-message";
import type { MessagingConnectionId, MessagingConnectionView, PhoneNumber, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { NumberHolding } from "@core/src/features/messaging-connection/domain/number-holder";
import { parseClaimedHistoryRow, parseConnectionViewRow, parseNumberHoldingRows } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-rows";

function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause) && !isLostConnection(cause)) throw cause;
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
 * Runs in the caller's transaction: a replaced row leaves its `ended` mark, and the attempt's `connecting` mark gives way to the row.
 */
export async function saveConnection(connection: NewMessagingConnection, markId: NumberMarkId, savedAt: Date): Promise<Result<null, NumberTaken | PersistenceError>> {
  const companyId = getCompanyId();
  const connected = { ...connection, access: connection.access, status: "connected", disconnectedAt: null,
    historyRequestDueAt: connection.connectedAt, contactsRequestedAt: null, historyRequestedAt: null };
  try {
    const [replaced] = await prisma.$queryRaw<{ externalNumberId: string; disconnectedAt: Date | null }[]>(
      Prisma.sql`SELECT "externalNumberId", "disconnectedAt" FROM "MessagingConnection" WHERE "companyId" = ${companyId}::uuid FOR UPDATE`);
    await prisma.messagingConnection.upsert({ where: { companyId }, create: { ...connected, companyId }, update: connected, select: { id: true } });
    if (replaced) await prisma.messagingNumberMark.create({ data:
      { id: randomUUID(), externalNumberId: replaced.externalNumberId, kind: "ended", at: replaced.disconnectedAt ?? savedAt } });
    await prisma.messagingNumberMark.deleteMany({ where: { id: markId, companyId, kind: "connecting" } });
    return ok(null);
  } catch (cause) {
    if (isNumberTaken(cause)) return err({ code: "NUMBER_TAKEN", message: "The number is connected in another business." });
    return persistenceFailure("save_connection", cause);
  }
}

/** One per company: a second attempt replaces the first one's mark under a new id, so the first one's failure leaves it. */
export async function markConnecting({ externalNumberId, at }: Readonly<{ externalNumberId: string; at: Date }>): Promise<Result<NumberMarkId, PersistenceError>> {
  const id = randomUUID() as NumberMarkId;
  try {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "MessagingNumberMark" (id, "companyId", "externalNumberId", kind, at)
      VALUES (${id}::uuid, ${getCompanyId()}::uuid, ${externalNumberId}, 'connecting', ${at})
      ON CONFLICT ("companyId") WHERE kind = 'connecting' DO UPDATE SET id = EXCLUDED.id, "externalNumberId" = EXCLUDED."externalNumberId", at = EXCLUDED.at`);
    return ok(id);
  } catch (cause) { return persistenceFailure("mark_connecting", cause); }
}

export async function clearConnecting(markId: NumberMarkId): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.messagingNumberMark.deleteMany({ where: { id: markId, companyId: getCompanyId(), kind: "connecting" } });
    return ok(null);
  } catch (cause) { return persistenceFailure("clear_connecting", cause); }
}

/** One statement: deletes only a connected row (a cut keeps its number and date) and leaves its `ended` mark. */
export async function deleteConnected(endedAt: Date): Promise<Result<MessagingConnectionId | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      WITH deleted AS (
        DELETE FROM "MessagingConnection" WHERE "companyId" = ${getCompanyId()}::uuid AND status = 'connected' RETURNING id, "companyId", "externalNumberId"
      ), marked AS (
        INSERT INTO "MessagingNumberMark" (id, "companyId", "externalNumberId", kind, at)
        SELECT ${randomUUID()}::uuid, "companyId", "externalNumberId", 'ended', ${endedAt} FROM deleted
      )
      SELECT id FROM deleted`);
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

/** A disconnection deletes the row and leaves its `ended` mark. */
export async function findEverConnected(): Promise<Result<boolean, PersistenceError>> {
  try {
    const companyId = getCompanyId();
    const row = await prisma.messagingConnection.findUnique({ where: { companyId }, select: { id: true } });
    return ok(row !== null || await prisma.messagingNumberMark.findFirst({ where: { companyId, kind: "ended" }, select: { id: true } }) !== null);
  } catch (cause) { return persistenceFailure("find_ever_connected", cause); }
}

/** Across companies, so without tenant context: the database function returns only the ids of the connected rows of the account. */
export async function findHolders(externalAccountId: string): Promise<Result<readonly ConnectionHolder[], PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<ConnectionHolder[]>(
      Prisma.sql`SELECT "companyId", "connectionId" FROM public.find_connected_messaging_accounts(${externalAccountId})`);
    return ok(rows);
  } catch (cause) { return persistenceFailure("find_holders", cause); }
}

/** One `UPDATE` whose condition is the rule: a cut counts only when it is newer than the connection, checked in the statement that writes. */
export async function markCut(connectionId: MessagingConnectionId, cutAt: Date): Promise<Result<boolean, PersistenceError>> {
  try {
    const { count } = await prisma.messagingConnection.updateMany({
      where: { id: connectionId, companyId: getCompanyId(), status: "connected", connectedAt: { lt: cutAt } },
      data: { status: "disconnected", access: null, disconnectedAt: cutAt },
    });
    return ok(count === 1);
  } catch (cause) { return persistenceFailure("mark_cut", cause); }
}

/**
 * The rows and marks of a provider number across companies, in one statement so both come from the same snapshot:
 * saving a connection replaces the mark with the row in one transaction, and a notice sees one of the two.
 */
export async function findNumberHolding(externalNumberId: string): Promise<Result<NumberHolding, PersistenceError | InvalidStoredConnection>> {
  let rows: unknown[];
  try {
    rows = await systemPrisma.$queryRaw<unknown[]>(Prisma.sql`
      SELECT 'holder' AS source, "companyId", "connectionId", status, "connectedAt", "disconnectedAt", "phoneNumber", NULL::text AS kind, NULL::timestamptz AS "at"
      FROM public.find_messaging_number_holders(${externalNumberId})
      UNION ALL
      SELECT 'mark', "companyId", NULL, NULL, NULL, NULL, NULL, kind, "at" FROM public.find_messaging_number_marks(${externalNumberId})`);
  } catch (cause) { return persistenceFailure("find_number_holding", cause); }
  return parseNumberHoldingRows(rows);
}

/** Across companies, so without tenant context: only the ids of the connections that owe a request. */
export async function listDueHistoryRequests(due: Date): Promise<Result<readonly ConnectionHolder[], PersistenceError>> {
  try {
    return ok(await systemPrisma.$queryRaw<ConnectionHolder[]>(
      Prisma.sql`SELECT "companyId", "connectionId" FROM public.list_due_history_requests(${due})`));
  } catch (cause) { return persistenceFailure("list_due_history", cause); }
}

/**
 * One `UPDATE … RETURNING`: it moves the due date ahead by the time since connecting, between 1 and 15 minutes, so two workers cannot ask at once
 * and one that dies leaves the row due again. `null` when another claimed it or nothing is owed.
 */
export async function claimHistoryRequest(connectionId: MessagingConnectionId, now: Date):
Promise<Result<ClaimedHistoryRequest | null, PersistenceError | InvalidStoredConnection>> {
  let rows: unknown[];
  try {
    rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      UPDATE "MessagingConnection"
      SET "historyRequestDueAt" = ${now}::timestamptz + LEAST(GREATEST(${now}::timestamptz - "connectedAt", interval '1 minute'), interval '15 minutes')
      WHERE id = ${connectionId}::uuid AND "companyId" = ${getCompanyId()}::uuid AND status = 'connected' AND "historyRequestDueAt" <= ${now}::timestamptz
      RETURNING "externalNumberId", access, "connectedAt", "contactsRequestedAt", "historyRequestedAt"`);
  } catch (cause) { return persistenceFailure("claim_history", cause); }
  return rows.length === 0 ? ok(null) : parseClaimedHistoryRow(rows[0]);
}

export async function endHistoryRequest(connectionId: MessagingConnectionId): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.messagingConnection.updateMany({ where: { id: connectionId, companyId: getCompanyId() }, data: { historyRequestDueAt: null } });
    return ok(null);
  } catch (cause) { return persistenceFailure("end_history", cause); }
}

/** Sets the date once, and leaves nothing due when both contacts and history have theirs. */
export async function markSyncAnswered(connectionId: MessagingConnectionId, kind: "contacts" | "history", at = new Date()): Promise<Result<boolean, PersistenceError>> {
  const [column, other] = kind === "contacts"
    ? [Prisma.raw('"contactsRequestedAt"'), Prisma.raw('"historyRequestedAt"')]
    : [Prisma.raw('"historyRequestedAt"'), Prisma.raw('"contactsRequestedAt"')];
  try {
    const count = await prisma.$executeRaw(Prisma.sql`
      UPDATE "MessagingConnection" SET ${column} = ${at}, "historyRequestDueAt" = CASE WHEN ${other} IS NULL THEN "historyRequestDueAt" END
      WHERE id = ${connectionId}::uuid AND "companyId" = ${getCompanyId()}::uuid AND ${column} IS NULL`);
    return ok(count === 1);
  } catch (cause) { return persistenceFailure("mark_sync", cause); }
}

/** The connected row's sealed access, for a call to the provider. `null` without a connected row. */
export async function findConnectedAccess(): Promise<Result<SealedAccess | null, PersistenceError>> {
  try {
    const row = await prisma.messagingConnection.findFirst({ where: { companyId: getCompanyId(), status: "connected" }, select: { access: true } });
    return ok((row?.access ?? null) as SealedAccess | null);
  } catch (cause) { return persistenceFailure("find_access", cause); }
}

/** The company of the connected row with that number, across companies: the id only. */
export async function findConnectedNumberCompany(phoneNumber: PhoneNumber): Promise<Result<CompanyId | null, PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: CompanyId }[]>(Prisma.sql`SELECT "companyId" FROM public.find_connected_number_company(${phoneNumber})`);
    return ok(rows[0]?.companyId ?? null);
  } catch (cause) { return persistenceFailure("find_number_company", cause); }
}

/** One read: since when the company is connected, and whether that account ever reported its number. */
export async function findPhoneHold(accountId: string): Promise<Result<PhoneHold | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<PhoneHold[]>(Prisma.sql`
      SELECT c."connectedAt", EXISTS (SELECT 1 FROM "LinkedStoreNumber" n WHERE n."companyId" = c."companyId" AND n."whatsappAccountId" = ${accountId}) AS reported
      FROM "MessagingConnection" c WHERE c."companyId" = ${getCompanyId()}::uuid AND c.status = 'connected'`);
    return ok(rows[0] ?? null);
  } catch (cause) { return persistenceFailure("find_phone_hold", cause); }
}

/** What sending needs of the connected row; `null` without one. */
export async function findOpenConnection(): Promise<Result<Readonly<{
  externalNumberId: string; externalAccountId: string; access: SealedAccess; timeZone: string | null;
}> | null, PersistenceError>> {
  try {
    const row = await prisma.messagingConnection.findFirst({ where: { companyId: getCompanyId(), status: "connected" },
      select: { externalNumberId: true, externalAccountId: true, access: true, timeZone: true } });
    return ok(row?.access ? { ...row, access: row.access as SealedAccess } : null);
  } catch (cause) { return persistenceFailure("find_open_connection", cause); }
}

export async function saveTimeZone(externalNumberId: string, timeZone: string): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.messagingConnection.updateMany({ where: { companyId: getCompanyId(), externalNumberId, timeZone: null }, data: { timeZone } });
    return ok(null);
  } catch (cause) { return persistenceFailure("save_time_zone", cause); }
}
