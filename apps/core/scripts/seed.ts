import { auth } from "@core/src/shared/infrastructure/auth";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { createCompanyForUser } from "@core/src/features/companies/application/create-company-for-user";
import { companyRepository } from "@core/src/features/companies/infrastructure/company-repository";
import { branches } from "@core/src/features/branches/composition";

const email = "demo@yoyos.local";
const password = "demo-password-123";

export async function seed() {
  if (process.env.NODE_ENV === "production") throw new Error("Seed is disabled in production");

  let user = await systemPrisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) {
    const result = await auth.api.signUpEmail({ body: { name: "Usuario Demo", email, password } });
    user = { id: result.user.id };
  }
  await systemPrisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });

  const credential = await systemPrisma.account.findFirst({
    where: { userId: user.id, providerId: "credential", accountId: user.id, password: { not: null } },
    select: { id: true },
  });
  if (!credential) throw new Error(`Seed user ${email} has no password account`);

  // No event bus in the seed: the main places are created directly (idempotent), so a repaired or repeated seed always has them.
  const company = await createCompanyForUser({ userId: user.id, name: "Yoyos Demo", country: "PE" }, { ...companyRepository, publishCompanyCreated: async () => ({ success: true, data: undefined }) });
  if (!company.success) throw new Error(company.error.message);
  const places = await branches.createMainPlaces(company.data.companyId);
  if (!places.success) throw new Error(places.error.message);
  console.log(`Seed ready: ${email}`);
}

try {
  await seed();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await systemPrisma.$disconnect();
}
