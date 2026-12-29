import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { inActiveTransaction, prisma, requireActiveTransaction, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { roles, type Role } from "@core/src/features/users";
import type { Member } from "@core/src/features/team/domain/team-change";
import type { CompanyLock, LockedCompany, Unavailable } from "@core/src/features/team/application/team-ports";
import type { Account } from "@core/src/features/team/application/list-my-invitations";

// `user` has no RLS, so every query here filters by the company, or by the account's own id. They use the tenant client,
// which joins the active transaction: its reads wait for the company's lock and its writes roll back with it.

const memberSchema = z.object({ id: z.string().min(1), name: z.string(), email: z.string(), companyRole: z.enum(roles), companyAccessActive: z.boolean() });
const accountSchema = z.object({ email: z.string(), emailVerified: z.boolean(), companyId: z.uuid().nullable() });

function failure(event: string, companyId: CompanyId | null, cause: unknown): Result<never, Unavailable> {
  if (!(cause instanceof z.ZodError) && !isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId, err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Team unavailable" });
}

/** `FOR NO KEY UPDATE` serializes the team changes of one company without blocking its sales, which take `FOR KEY SHARE`. */
export async function lockCompany(companyId: CompanyId, lock: CompanyLock = "team_changes"): Promise<Result<LockedCompany | null, Unavailable>> {
  requireActiveTransaction(companyId);
  try {
    const rows = await prisma.$queryRaw<{ name: string; closing: boolean }[]>(Prisma.sql`SELECT "name", "deletionRequestedAt" IS NOT NULL AS "closing" FROM "Company" WHERE "id" = ${companyId}::uuid ${lock === "closing" ? Prisma.sql`FOR UPDATE` : Prisma.sql`FOR NO KEY UPDATE`}`);
    return ok(rows[0] ?? null);
  } catch (cause) { return failure("unable_to_lock_company", companyId, cause); }
}

export async function findMembers(companyId: CompanyId): Promise<Result<readonly Member[], Unavailable>> {
  try {
    const rows = await withTenantIsolation(companyId, async () => await prisma.user.findMany({ where: { companyId, deletedAt: null },
      select: { id: true, name: true, email: true, companyRole: true, companyAccessActive: true } }));
    return ok(z.array(memberSchema).parse(rows).map((row) => ({ id: row.id as UserId, name: row.name, email: row.email, role: row.companyRole, active: row.companyAccessActive })));
  } catch (cause) { return failure("unable_to_load_team_members", companyId, cause); }
}

export async function saveMember(companyId: CompanyId, member: Member): Promise<Result<null, Unavailable>> {
  try {
    await prisma.user.updateMany({ where: { id: member.id, companyId }, data: { companyRole: member.role, companyAccessActive: member.active } });
    return ok(null);
  } catch (cause) { return failure("unable_to_save_team_member", companyId, cause); }
}

/** Without a transaction there is no tenant yet (an account without company), so the read takes the system client. */
export async function findAccount(userId: UserId): Promise<Result<Account | null, Unavailable>> {
  try {
    const query = { where: { id: userId, deletedAt: null }, select: { email: true, emailVerified: true, companyId: true } } as const;
    const row = inActiveTransaction() ? await prisma.user.findUnique(query) : await systemPrisma.user.findUnique(query);
    if (!row) return ok(null);
    const account = accountSchema.parse(row);
    return ok({ ...account, companyId: account.companyId as CompanyId | null });
  } catch (cause) { return failure("unable_to_load_invited_account", null, cause); }
}

export async function linkAccount(userId: UserId, companyId: CompanyId, role: Role): Promise<Result<boolean, Unavailable>> {
  try {
    const linked = await prisma.user.updateMany({ where: { id: userId, companyId: null }, data: { companyId, companyRole: role, companyAccessActive: true } });
    return ok(linked.count === 1);
  } catch (cause) { return failure("unable_to_join_company", companyId, cause); }
}

export async function findCompanyName(companyId: CompanyId): Promise<Result<string | null, Unavailable>> {
  try {
    const row = await withTenantIsolation(companyId, async () => await prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }));
    return ok(row?.name ?? null);
  } catch (cause) { return failure("unable_to_load_company_name", companyId, cause); }
}
