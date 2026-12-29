import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

/** Whether background work may still run for the company: it exists and is not being deleted. One read by primary key, because every job asks. */
export function isCompanyOpen(companyId: string): Promise<boolean> {
  return withTenantIsolation(companyId, async () => {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { deletionRequestedAt: true } });
    return company !== null && company.deletionRequestedAt === null;
  });
}
