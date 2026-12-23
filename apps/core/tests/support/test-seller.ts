import type { UserId } from "@shared/identity";
import { getCompanyId, systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

/** The seller of a test company: a real user of that company, so a movement that records who acted satisfies the (company, user) key. */
export const testSellerOf = (companyId: string) => `test-seller-${companyId}` as UserId;

/** The seller of the company the test is running in; call it inside withTenantIsolation. */
export const testSeller = (): UserId => testSellerOf(getCompanyId());

/** Creates the company's seller; call it inside withTenantIsolation after the company exists. Remove it with `deleteTestSeller` before deleting the company. */
export async function createTestSeller(companyId = getCompanyId()): Promise<UserId> {
  const id = testSellerOf(companyId);
  await systemPrisma.user.create({ data: { id, name: "Seller", email: `${id}@example.test`, emailVerified: true, companyId, companyRole: "admin" } });
  return id;
}

export const deleteTestSeller = async (companyId = getCompanyId()) => { await systemPrisma.user.deleteMany({ where: { id: testSellerOf(companyId) } }); };

/** `createTestCompany` plus its seller. */
export async function createTestCompanyWithSeller(args: Parameters<typeof createTestCompany>[0]) {
  const company = await createTestCompany(args);
  await createTestSeller(company.id);
  return company;
}

/** The seller who signed up in the company the test is running in (the one `POST /api/company` linked); call it inside withTenantIsolation of a company created through the app. */
export async function signedUpSeller(companyId = getCompanyId()): Promise<UserId> {
  const user = await systemPrisma.user.findFirstOrThrow({ where: { companyId }, orderBy: { createdAt: "asc" }, select: { id: true } });
  return user.id as UserId;
}
