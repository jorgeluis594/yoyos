import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, requireActiveTransaction, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { branches } from "@core/src/features/branches/composition";
import { releaseCatalog } from "@core/src/features/catalog/composition";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

/** Where a failure is logged from: the person who asked. */
type Actor = Readonly<{ userId: UserId; companyId: CompanyId | null }>;

function failure(actor: Actor, stage: string, cause: unknown): Result<never, Unavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "account_deletion_failed", ...actor, stage, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to delete the account" });
}

/**
 * Erases the accounts of people of a business that keeps their rows: what identifies them or lets them in goes, and the
 * row stays with id, company, role and dates, which orders, stock and register reference. Runs inside the deletion's
 * transaction; most of these tables have no RLS, so every statement names the accounts.
 */
export async function eraseAccounts(actor: Actor, companyId: CompanyId, userIds: readonly UserId[], at: Date): Promise<Result<null, Unavailable>> {
  requireActiveTransaction(companyId);
  const ids = [...userIds];
  const owned = { userId: { in: ids } };
  let stage = "lock_accounts";
  try {
    // In id order. It waits for a sale of the person in flight, which holds a key-share lock on their row.
    const rows = await prisma.$queryRaw<{ email: string }[]>(Prisma.sql`SELECT "email" FROM "user" WHERE "id" = ANY(${ids}) AND "companyId" = ${companyId}::uuid ORDER BY "id" FOR UPDATE`);
    stage = "sign_ins";
    await prisma.pushDevice.deleteMany({ where: owned });
    await prisma.oauthAccessToken.deleteMany({ where: owned });
    await prisma.oauthRefreshToken.deleteMany({ where: owned });
    await prisma.oauthConsent.deleteMany({ where: owned });
    // An assistant's registration can serve other people: it stays, without naming this one.
    await prisma.oauthClient.updateMany({ where: owned, data: { userId: null } });
    await prisma.session.deleteMany({ where: owned });
    await prisma.account.deleteMany({ where: owned });
    await prisma.accountSignup.deleteMany({ where: owned });
    stage = "verifications";
    // One statement: only `identifier` is indexed.
    const keys = [...ids, ...rows.map((row) => row.email)];
    await prisma.verification.deleteMany({ where: { OR: [{ identifier: { in: keys } }, { value: { in: keys } }] } });
    stage = "access";
    await prisma.assistantConnection.deleteMany({ where: { companyId, authorizedByUserId: { in: ids } } });
    const unassigned = await branches.removeAssignments(companyId, userIds);
    if (!unassigned.success) return unassigned;
    stage = "rows";
    // Random, not the id: an address known beforehand could be registered first and break the unique email for good.
    await prisma.$executeRaw(Prisma.sql`UPDATE "user" SET "name" = '', "email" = 'deleted-' || gen_random_uuid() || '@deleted.invalid', "emailVerified" = false, "image" = NULL,
      "companyAccessActive" = false, "deletedAt" = ${at}, "updatedAt" = ${at} WHERE "id" = ANY(${ids}) AND "companyId" = ${companyId}::uuid`);
    return ok(null);
  } catch (cause) { return failure(actor, stage, cause); }
}

/**
 * Takes the business offline and marks it for the worker, inside the deletion's transaction: its public pages answer 404
 * from the commit on, and nobody can join it.
 */
export async function closeCompany(actor: Actor, companyId: CompanyId, at: Date): Promise<Result<null, Unavailable>> {
  requireActiveTransaction(companyId);
  try {
    await prisma.company.update({ where: { id: companyId }, data: { deletionRequestedAt: at }, select: { id: true } });
    await prisma.teamInvitation.deleteMany({ where: { companyId } });
    const released = await releaseCatalog(companyId);
    return released.success ? ok(null) : released;
  } catch (cause) { return failure(actor, "close_company", cause); }
}

/**
 * Deletes an account without a business, whole: nothing references it. False when it has one by now, or is gone. The
 * assistants' registrations are detached first, because that key cascades.
 */
export async function deleteLooseAccount(userId: UserId): Promise<Result<boolean, Unavailable>> {
  try {
    return ok(await systemPrisma.$transaction(async (tx) => {
      const [account] = await tx.$queryRaw<{ email: string }[]>(Prisma.sql`SELECT "email" FROM "user" WHERE "id" = ${userId} AND "companyId" IS NULL FOR UPDATE`);
      if (!account) return false;
      const keys = [userId, account.email];
      await tx.oauthClient.updateMany({ where: { userId }, data: { userId: null } });
      await tx.verification.deleteMany({ where: { OR: [{ identifier: { in: keys } }, { value: { in: keys } }] } });
      await tx.user.deleteMany({ where: { id: userId, companyId: null } });
      return true;
    }));
  } catch (cause) { return failure({ userId, companyId: null }, "loose_account", cause); }
}
