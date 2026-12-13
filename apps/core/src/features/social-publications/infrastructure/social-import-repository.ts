import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { socialChannels } from "@shared/social-publications";
import { getCompanyId, prisma, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { log } from "@core/src/shared/infrastructure/logger";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { ConnectionForImport, InvalidStoredConnection } from "@core/src/features/social-publications/application/import-social-account-videos";
import type { ConnectedAccount } from "@core/src/features/social-publications/application/request-social-account-imports";
import type { ImportedPublication } from "@core/src/features/social-publications/domain/imported-video";
import type { SealedAccess, SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

/** A database failure becomes an answer with the stage that failed; anything else is a bug and is rethrown. */
function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The social account import could not reach the database.", stage, cause });
}

const importRowSchema = z.object({
  id: z.uuid(),
  channel: z.enum(socialChannels),
  status: z.enum(["connected", "reconnect"]),
  access: z.instanceof(Uint8Array).nullable(),
  lastImportSucceededAt: z.date().nullable(),
});

/** The connection with its sealed access, for the import only; the screen's read never selects `access`. Runs under the company's isolation. */
export async function findConnectionForImport(id: SocialAccountConnectionId): Promise<Result<ConnectionForImport | null, PersistenceError | InvalidStoredConnection>> {
  const companyId = getCompanyId();
  try {
    const row = await prisma.socialAccountConnection.findFirst({
      where: { companyId, id }, select: { id: true, channel: true, status: true, access: true, lastImportSucceededAt: true },
    });
    if (row === null) return ok(null);
    const parsed = importRowSchema.safeParse(row);
    if (!parsed.success) {
      log.error({ event: "social_account_connection_invalid_stored_data", companyId, connectionId: id, field: String(parsed.error.issues[0]?.path[0] ?? "row") }, "social_account_connection_invalid_stored_data");
      return err({ code: "INVALID_STORED_DATA", message: "A stored connection does not match the rules." });
    }
    return ok({ id, channel: parsed.data.channel, status: parsed.data.status, access: parsed.data.access as SealedAccess | null, lastImportSucceededAt: parsed.data.lastImportSucceededAt });
  } catch (cause) { return persistenceFailure("find_connection", cause); }
}

/** The rotated access, saved at once and by itself; a replaced or reconnecting connection matches nothing. */
export async function saveRefreshedAccess(id: SocialAccountConnectionId, access: SealedAccess): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.socialAccountConnection.updateMany({ where: { companyId: getCompanyId(), id, status: "connected" }, data: { access } });
    return ok(null);
  } catch (cause) { return persistenceFailure("save_refreshed_access", cause); }
}

/** Reconnect keeps no access (the table's CHECK). */
export async function markAccessEnded(id: SocialAccountConnectionId): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.socialAccountConnection.updateMany({ where: { companyId: getCompanyId(), id, status: "connected" }, data: { status: "reconnect", access: null } });
    return ok(null);
  } catch (cause) { return persistenceFailure("mark_access_ended", cause); }
}

/** The first completion is kept; a success clears the failure. By id: a deleted or replaced connection matches nothing. */
export async function markImportSucceeded(id: SocialAccountConnectionId, at: Date): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.$executeRaw(Prisma.sql`UPDATE "SocialAccountConnection" SET "firstImportCompletedAt" = COALESCE("firstImportCompletedAt", ${at}::timestamptz),
      "lastImportSucceededAt" = ${at}::timestamptz, "lastImportFailedAt" = NULL, "updatedAt" = now()
      WHERE id = ${id}::uuid AND "companyId" = ${getCompanyId()}::uuid`);
    return ok(null);
  } catch (cause) { return persistenceFailure("mark_import_succeeded", cause); }
}

/** Written by the dead letter once the last attempt failed. */
export async function markImportFailed(id: SocialAccountConnectionId, at: Date): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.socialAccountConnection.updateMany({ where: { companyId: getCompanyId(), id }, data: { lastImportFailedAt: at } });
    return ok(null);
  } catch (cause) { return persistenceFailure("mark_import_failed", cause); }
}

/**
 * One statement per page. Start, duration and format are never updated after the first insert; a count that did not change writes no row version,
 * so `RETURNING` lists only inserted and changed rows. `companyId` comes from the column default under the tenant setting. The caller sends at least one row.
 */
export async function upsertImportedPublications(rows: readonly ImportedPublication[]): Promise<Result<Readonly<{ inserted: number; updated: number }>, PersistenceError>> {
  const values = rows.map((row) => Prisma.sql`(${row.id}::uuid, ${row.channel}, ${row.contentType}, ${row.startedAt}::timestamptz, ${row.durationSeconds}::integer,
    ${row.viewCount}::integer, ${row.shareCount}::integer, ${row.externalId}, now())`);
  try {
    const returned = await prisma.$queryRaw<{ inserted: boolean }[]>(Prisma.sql`INSERT INTO "SocialPublication"
      (id, channel, "contentType", "startedAt", "durationSeconds", "viewCount", "shareCount", "externalId", "updatedAt")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("companyId", channel, "externalId") DO UPDATE SET
        "viewCount" = COALESCE(EXCLUDED."viewCount", "SocialPublication"."viewCount"),
        "shareCount" = COALESCE(EXCLUDED."shareCount", "SocialPublication"."shareCount"),
        "updatedAt" = now()
      WHERE (COALESCE(EXCLUDED."viewCount", "SocialPublication"."viewCount"), COALESCE(EXCLUDED."shareCount", "SocialPublication"."shareCount"))
        IS DISTINCT FROM ("SocialPublication"."viewCount", "SocialPublication"."shareCount")
      RETURNING (xmax = 0) AS inserted`);
    const inserted = returned.filter((row) => row.inserted).length;
    return ok({ inserted, updated: returned.length - inserted });
  } catch (cause) { return persistenceFailure("upsert_imported_publications", cause); }
}

/** Definer function: only ids leave it, so each import runs under its company's isolation. */
export async function listConnectedAccounts(notImportedSince: Date): Promise<Result<readonly ConnectedAccount[], PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string; connectionId: string }[]>(
      Prisma.sql`SELECT "companyId", "connectionId" FROM public.list_connected_social_accounts(${notImportedSince}::timestamptz)`);
    return ok(rows.map((row) => ({ companyId: row.companyId as CompanyId, connectionId: row.connectionId as SocialAccountConnectionId })));
  } catch (cause) { return persistenceFailure("list_connected_accounts", cause); }
}
