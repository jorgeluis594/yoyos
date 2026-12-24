import type { CompanyId } from "@shared/identity";
import { prisma } from "@core/src/shared/infrastructure/persistance";

/** Serializes the management changes of one company inside the active transaction, without blocking its sales. */
export async function lockCompanyRow(companyId: CompanyId): Promise<void> {
  await prisma.$queryRaw`SELECT 1 FROM "Company" WHERE id = ${companyId}::uuid FOR NO KEY UPDATE`;
}
