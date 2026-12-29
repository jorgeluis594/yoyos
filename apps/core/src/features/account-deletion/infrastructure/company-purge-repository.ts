import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MarkedCompany, PurgeError } from "@core/src/features/account-deletion/application/delete-marked-companies";
import { protectedCompanyTables, type CompanyTable } from "@core/src/features/account-deletion/infrastructure/company-tables";
import { companyImages } from "@core/src/shared/images";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";

/** A batch may check foreign keys without an index, so it gets more than Prisma's 5 s. */
const batchTransaction = { timeout: 30_000, statementTimeoutMs: 25_000, lockTimeoutMs: 5_000 } as const;

async function attempt<T>(work: () => Promise<T>): Promise<Result<T, PurgeError>> {
  try {
    return ok(await work());
  } catch (cause) {
    log.warn({ event: "company_deletion_statement_failed", err: cause }, "company_deletion_statement_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to delete the company's data" });
  }
}

/** One transaction under the company's tenant: row level security keeps every other company out of reach. */
const inCompany = <T>(companyId: string, work: () => Promise<T>) => attempt(() => withTenantIsolation(companyId, async () =>
  (await withinTransaction(async () => ok(await work()), batchTransaction)).data));

export function listMarkedCompanies(): Promise<Result<readonly MarkedCompany[], PurgeError>> {
  return attempt(() => systemPrisma.$queryRaw<MarkedCompany[]>`SELECT "companyId", "requestedAt" FROM public.list_companies_marked_for_deletion()`);
}

export const hasMessages = (companyId: string) => inCompany(companyId, async () =>
  await prisma.chatMessage.findFirst({ where: { companyId }, select: { id: true } }) !== null);

export const readImages = (companyId: string, afterId: string | null, limit: number) => inCompany(companyId, async () => await companyImages.readAfter(afterId, limit));

export const deleteImages = (companyId: string, ids: readonly string[]) => inCompany(companyId, () => companyImages.deleteRows(ids));

export const deleteRows = (companyId: string, table: CompanyTable, limit: number) => inCompany(companyId, async () => {
  if (protectedCompanyTables.includes(table)) {
    const [{ deleted }] = await prisma.$queryRaw<{ deleted: number }[]>`SELECT public.delete_marked_company_records(${companyId}::uuid, ${limit}::int) AS deleted`;
    return deleted;
  }
  // The name comes from the constant list, never from a request.
  const name = Prisma.raw(`public."${table}"`);
  return prisma.$executeRaw`DELETE FROM ${name} WHERE ctid IN (SELECT ctid FROM ${name} WHERE "companyId" = ${companyId}::uuid LIMIT ${limit})`;
});

export const deleteCompany = (companyId: string) => inCompany(companyId, async () => {
  // Deleting a person cascades to the assistant registrations that name them, which other people may use.
  const people = await prisma.user.findMany({ where: { companyId }, select: { id: true } });
  await prisma.oauthClient.updateMany({ where: { userId: { in: people.map((person) => person.id) } }, data: { userId: null } });
  await prisma.user.deleteMany({ where: { companyId } });
  // Only a marked company: a row that does not match fails the transaction, and the people stay.
  await prisma.company.delete({ where: { id: companyId, deletionRequestedAt: { not: null } } });
  return null;
});
