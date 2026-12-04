import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { createCompanyForUser } from "@core/src/features/companies/application/create-company-for-user";
import { companyRepository } from "@core/src/features/companies/infrastructure/company-repository";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

async function user(overrides: { emailVerified?: boolean; companyId?: string } = {}) {
  const id = randomUUID();
  await systemPrisma.user.create({ data: { id, name: "Founder", email: `${id}@example.test`, emailVerified: overrides.emailVerified ?? true, companyId: overrides.companyId } });
  return id;
}
const createdCompanies: string[] = [];
const createdUsers: string[] = [];
async function cleanup() {
  await systemPrisma.user.deleteMany({ where: { id: { in: createdUsers } } });
  for (const id of createdCompanies) await withTenantIsolation(id, () => prisma.company.deleteMany({ where: { id } }));
}
const newUser = async (overrides: { emailVerified?: boolean; companyId?: string } = {}) => { const id = await user(overrides); createdUsers.push(id); return id; };

test("a verified user without company gets one with a trimmed name, a Peru country and a link to it", async () => {
  try {
    const userId = await newUser();
    const created = await createCompanyForUser({ userId, name: "  Kira Store  ", country: "PE" }, companyRepository);
    if (!created.success) throw new Error(created.error.message);
    createdCompanies.push(created.data.companyId);
    expect(created.data.created).toBe(true);
    expect(await systemPrisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ companyId: created.data.companyId });
    expect(await systemPrisma.company.findUniqueOrThrow({ where: { id: created.data.companyId } })).toMatchObject({ name: "Kira Store", country: "PE" });
    const again = await createCompanyForUser({ userId, name: "Another", country: "US" }, companyRepository);
    expect(again).toEqual({ success: true, data: { companyId: created.data.companyId, created: false } });
    expect(await systemPrisma.company.count({ where: { name: "Another" } })).toBe(0);
  } finally { await cleanup(); }
});

test("names of one to one hundred and twenty characters are accepted and anything else is refused before touching the user", async () => {
  try {
    const invalid = { success: false, error: { code: "INVALID_COMPANY", message: "Company name or country is invalid" } };
    const userId = await newUser();
    for (const name of ["", "   ", "x".repeat(121)]) expect(await createCompanyForUser({ userId, name, country: "PE" }, companyRepository)).toEqual(invalid);
    expect(await createCompanyForUser({ userId, name: "Kira", country: "XX" as never }, companyRepository)).toEqual(invalid);
    expect(await systemPrisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ companyId: null });
    const edges = await Promise.all(["x", "y".repeat(120)].map(async name => {
      const owner = await newUser();
      const created = await createCompanyForUser({ userId: owner, name, country: "CO" }, companyRepository);
      if (!created.success) throw new Error(created.error.message);
      createdCompanies.push(created.data.companyId);
      return systemPrisma.company.findUniqueOrThrow({ where: { id: created.data.companyId } });
    }));
    expect(edges.map(company => [company.name.length, company.country])).toEqual([[1, "CO"], [120, "CO"]]);
  } finally { await cleanup(); }
});

test("an unknown or unverified user cannot create a company", async () => {
  try {
    expect(await createCompanyForUser({ userId: randomUUID(), name: "Kira", country: "PE" }, companyRepository))
      .toEqual({ success: false, error: { code: "USER_NOT_FOUND", message: "User no longer exists" } });
    const unverified = await newUser({ emailVerified: false });
    expect(await createCompanyForUser({ userId: unverified, name: "Kira", country: "PE" }, companyRepository))
      .toEqual({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED", message: "Email verification required" } });
    expect(await systemPrisma.user.findUniqueOrThrow({ where: { id: unverified } })).toMatchObject({ companyId: null });
  } finally { await cleanup(); }
});

test("two simultaneous creations for one user produce a single company that both answers name", async () => {
  try {
    const userId = await newUser();
    const results = await Promise.all([1, 2, 3].map(() => createCompanyForUser({ userId, name: "Kira", country: "PE" }, companyRepository)));
    const data = results.map(result => { if (!result.success) throw new Error(result.error.message); return result.data; });
    const linked = (await systemPrisma.user.findUniqueOrThrow({ where: { id: userId } })).companyId;
    if (linked) createdCompanies.push(linked);
    expect(data.filter(outcome => outcome.created)).toHaveLength(1);
    expect(new Set(data.map(outcome => outcome.companyId))).toEqual(new Set([linked]));
  } finally { await cleanup(); }
});
