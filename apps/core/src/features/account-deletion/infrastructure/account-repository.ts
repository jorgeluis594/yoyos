import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, requireActiveTransaction, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { branches } from "@core/src/features/branches/composition";
import type { AccountToDelete } from "@core/src/features/account-deletion/application/delete-account";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

function failure(stage: string, ids: Readonly<{ userId?: UserId; companyId?: CompanyId }>, cause: unknown): Result<never, Unavailable> {
  if (!isPersistenceFailure(cause)) throw cause;
  log.error({ event: "account_deletion_failed", ...ids, stage, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "account_deletion_failed");
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to delete the account" });
}

/** The account that signs in with that email, with the business it belongs to. Deleted accounts are not found. */
export async function findAccountByEmail(email: string): Promise<Result<AccountToDelete | null, Unavailable>> {
  try {
    // Exact, lowercased as sign-up stores it: an insensitive filter is an ILIKE, where `_` matches another person's address.
    const user = await systemPrisma.user.findFirst({ where: { email: email.toLowerCase(), deletedAt: null },
      select: { id: true, name: true, email: true, companyId: true } });
    if (!user) return ok(null);
    const companyId = user.companyId as CompanyId | null;
    const company = companyId && await withTenantIsolation(companyId, async () => await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }));
    return ok({ userId: user.id as UserId, name: user.name, email: user.email, company: companyId && company ? { id: companyId, name: company.name } : null });
  } catch (cause) { return failure("find_account", {}, cause); }
}

/**
 * Erases the account of a person of a business that continues: what identifies them or lets them in goes, and the row
 * stays with id, company, role and dates, which orders, stock and register reference. Runs inside the deletion's
 * transaction; most of these tables have no RLS, so every statement names the account.
 */
export async function eraseAccount(companyId: CompanyId, userId: UserId, at: Date): Promise<Result<null, Unavailable>> {
  requireActiveTransaction(companyId);
  const owned = { userId };
  let stage = "lock_account";
  try {
    // It waits for a sale of the person in flight, which holds a key-share lock on their row.
    const rows = await prisma.$queryRaw<{ email: string }[]>(Prisma.sql`SELECT "email" FROM "user" WHERE "id" = ${userId} AND "companyId" = ${companyId}::uuid FOR UPDATE`);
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
    const keys = [userId, ...rows.map((row) => row.email)];
    await prisma.verification.deleteMany({ where: { OR: [{ identifier: { in: keys } }, { value: { in: keys } }] } });
    stage = "access";
    await prisma.assistantConnection.deleteMany({ where: { companyId, authorizedByUserId: userId } });
    const unassigned = await branches.removeAssignments(companyId, [userId]);
    if (!unassigned.success) return unassigned;
    stage = "row";
    // Random, not the id: an address known beforehand could be registered first and break the unique email for good.
    await prisma.$executeRaw(Prisma.sql`UPDATE "user" SET "name" = '', "email" = 'deleted-' || gen_random_uuid() || '@deleted.invalid', "emailVerified" = false, "image" = NULL,
      "companyAccessActive" = false, "deletedAt" = ${at}, "updatedAt" = ${at} WHERE "id" = ${userId} AND "companyId" = ${companyId}::uuid`);
    return ok(null);
  } catch (cause) { return failure(stage, { userId, companyId }, cause); }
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
  } catch (cause) { return failure("loose_account", { userId }, cause); }
}
