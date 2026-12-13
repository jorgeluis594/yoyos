import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SocialChannel } from "@shared/social-publications";
import { getCompanyId, prisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { NewSocialAccountConnection } from "@core/src/features/social-publications/application/complete-social-account-connection";
import type { InvalidStoredConnection } from "@core/src/features/social-publications/application/read-social-account-connection";
import type { SocialAccountConnectionId, SocialAccountConnectionView } from "@core/src/features/social-publications/domain/social-account-connection";
import { parseConnectionViewRow } from "@core/src/features/social-publications/infrastructure/social-account-connection-rows";

function persistenceFailure(stage: string, cause: unknown): Result<never, PersistenceError> {
  if (!isPersistenceFailure(cause)) throw cause;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "The social account connection could not be reached.", stage, cause });
}

/**
 * One statement: the row of `(companyId, channel)` is replaced by a connected one with a new id, so a job queued for the previous grant finds nothing.
 * Two callbacks of two tabs serialize on the unique index and the last one wins. `companyId` comes from the column default under the tenant setting.
 */
export async function saveConnection(connection: NewSocialAccountConnection): Promise<Result<null, PersistenceError>> {
  try {
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "SocialAccountConnection" (id, channel, "accountId", "displayName", status, access, "connectedByUserId", "connectedAt", "firstImportCompletedAt", "lastImportSucceededAt", "lastImportFailedAt", "updatedAt")
      VALUES (${connection.id}::uuid, ${connection.channel}, ${connection.accountId}, ${connection.displayName}, 'connected', ${Buffer.from(connection.access)}, ${connection.connectedByUserId}, ${connection.connectedAt}, NULL, NULL, NULL, now())
      ON CONFLICT ("companyId", channel) DO UPDATE SET
        id = EXCLUDED.id, "accountId" = EXCLUDED."accountId", "displayName" = EXCLUDED."displayName", status = EXCLUDED.status, access = EXCLUDED.access,
        "connectedByUserId" = EXCLUDED."connectedByUserId", "connectedAt" = EXCLUDED."connectedAt", "firstImportCompletedAt" = NULL,
        "lastImportSucceededAt" = NULL, "lastImportFailedAt" = NULL, "updatedAt" = now()`);
    return ok(null);
  } catch (cause) { return persistenceFailure("save_connection", cause); }
}

/** One `DELETE … RETURNING`: a concurrent import's later writes match no row. */
export async function deleteConnection(channel: SocialChannel): Promise<Result<SocialAccountConnectionId | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`DELETE FROM "SocialAccountConnection" WHERE "companyId" = ${getCompanyId()}::uuid AND channel = ${channel} RETURNING id`);
    return ok((rows[0]?.id ?? null) as SocialAccountConnectionId | null);
  } catch (cause) { return persistenceFailure("delete_connection", cause); }
}

/** The screen read: explicit columns, never `access`. */
export async function findConnectionView(channel: SocialChannel): Promise<Result<SocialAccountConnectionView | null, PersistenceError | InvalidStoredConnection>> {
  let rows: unknown[];
  try {
    rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
      SELECT id, channel, "displayName", status, "firstImportCompletedAt", "lastImportSucceededAt", "lastImportFailedAt"
      FROM "SocialAccountConnection" WHERE "companyId" = ${getCompanyId()}::uuid AND channel = ${channel}`);
  } catch (cause) { return persistenceFailure("find_connection", cause); }
  return rows.length === 0 ? ok(null) : parseConnectionViewRow(rows[0]);
}
