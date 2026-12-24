import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { roles, type Role } from "@core/src/features/users";
import type { Invitation, InvitationEmail, InvitationId, ReceivedInvitation } from "@core/src/features/team/domain/invitation";
import type { MemberPlaces } from "@core/src/features/team/domain/member-places";
import type { Unavailable } from "@core/src/features/team/application/team-ports";

const invitationSchema = z.object({ id: z.uuid(), email: z.string().min(1), role: z.enum(roles), branchIds: z.array(z.uuid()), warehouseIds: z.array(z.uuid()), expiresAt: z.date(), sentAt: z.date() });
const receivedSchema = z.object({ company_id: z.uuid(), company_name: z.string(), role: z.enum(roles), sent_at: z.date() });
const consumedSchema = z.object({ role: z.enum(roles), branchIds: z.array(z.uuid()), warehouseIds: z.array(z.uuid()) });
const columns = { id: true, email: true, role: true, branchIds: true, warehouseIds: true, expiresAt: true, sentAt: true } as const;

function parseInvitation(row: unknown): Invitation {
  const parsed = invitationSchema.parse(row);
  return { ...parsed, id: parsed.id as InvitationId, email: parsed.email as InvitationEmail };
}

function failure(event: string, companyId: CompanyId | null, cause: unknown): Result<never, Unavailable> {
  if (!(cause instanceof z.ZodError) && !isPersistenceFailure(cause)) throw cause;
  log.error({ event, companyId, err: cause }, event);
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Invitations unavailable" });
}

/** Runs a statement in the company's tenant, joining its active transaction. */
async function inCompany<T>(event: string, companyId: CompanyId, work: () => Promise<T>): Promise<Result<T, Unavailable>> {
  try { return ok(await withTenantIsolation(companyId, async () => await work())); }
  catch (cause) { return failure(event, companyId, cause); }
}

export const findInvitations = (companyId: CompanyId) => inCompany("unable_to_load_invitations", companyId, async () =>
  (await prisma.teamInvitation.findMany({ where: { companyId }, select: columns, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map(parseInvitation));

export const findInvitation = (companyId: CompanyId, id: InvitationId) => inCompany("unable_to_load_invitation", companyId, async () => {
  const row = await prisma.teamInvitation.findFirst({ where: { id, companyId }, select: columns });
  return row ? parseInvitation(row) : null;
});

export const saveInvitation = (companyId: CompanyId, invitation: Readonly<{ email: InvitationEmail; role: Role; invitedByUserId: UserId; expiresAt: Date; sentAt: Date }> & MemberPlaces) =>
  inCompany("unable_to_save_invitation", companyId, async () => {
    const { email, branchIds, warehouseIds, ...rest } = invitation;
    const values = { ...rest, branchIds: [...branchIds], warehouseIds: [...warehouseIds] };
    return parseInvitation(await prisma.teamInvitation.upsert({ where: { companyId_email: { companyId, email } },
      create: { id: randomUUID(), companyId, email, ...values }, update: values, select: columns }));
  });

export const renewInvitation = (companyId: CompanyId, id: InvitationId, dates: Readonly<{ expiresAt: Date; sentAt: Date }>) =>
  inCompany("unable_to_renew_invitation", companyId, async () => parseInvitation(await prisma.teamInvitation.update({ where: { id, companyId }, data: dates, select: columns })));

export const deleteInvitation = (companyId: CompanyId, id: InvitationId) => inCompany("unable_to_delete_invitation", companyId, async () =>
  (await prisma.teamInvitation.deleteMany({ where: { id, companyId } })).count > 0);

export const consumeInvitation = (companyId: CompanyId, email: InvitationEmail, now: Date) => inCompany("unable_to_consume_invitation", companyId, async () => {
  const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`DELETE FROM "TeamInvitation" WHERE "companyId" = ${companyId}::uuid AND "email" = ${email} AND "expiresAt" > ${now} RETURNING "role"::text AS "role", "branchIds"::text[] AS "branchIds", "warehouseIds"::text[] AS "warehouseIds"`);
  return rows[0] ? consumedSchema.parse(rows[0]) : null;
});

/** Across companies, through the function that resolves the address from the account inside the database. */
export async function findReceivedInvitations(userId: UserId): Promise<Result<readonly ReceivedInvitation[], Unavailable>> {
  try {
    const rows = await systemPrisma.$queryRaw<unknown[]>(Prisma.sql`SELECT * FROM public.account_invitations(${userId})`);
    return ok(z.array(receivedSchema).parse(rows).map((row) => ({ companyId: row.company_id as CompanyId, companyName: row.company_name, role: row.role, sentAt: row.sent_at })));
  } catch (cause) { return failure("unable_to_load_received_invitations", null, cause); }
}
