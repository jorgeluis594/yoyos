import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { branches } from "@core/src/features/branches/composition";
import { findMainBranch } from "@core/src/features/branches/infrastructure/branch-repository";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const companies: string[] = [];
async function store() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  companies.push(companyId);
  return withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Rosa", email: `${sellerId}@example.test`, companyId, companyRole: "seller" } });
    const main = await seedMainPlaces();
    const warehouse = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Miraflores", nameKey: "miraflores" } });
    const miraflores = await prisma.branch.create({ data: { id: randomUUID(), name: "Miraflores", nameKey: "miraflores", warehouseId: warehouse.id, isMain: false } });
    await prisma.branchAssignment.create({ data: { userId: sellerId, branchId: miraflores.id } });
    return { companyId: companyId as CompanyId, sellerId: sellerId as UserId, main, miraflores: miraflores.id };
  });
}
const access = (of: Awaited<ReturnType<typeof store>>, role: "admin" | "seller", features: readonly string[]) =>
  ({ companyId: of.companyId, userId: of.sellerId, permissions: permissionsOf(role), features });
const load = (of: Awaited<ReturnType<typeof store>>, role: "admin" | "seller", features: readonly string[]) =>
  withTenantIsolation(of.companyId, () => branches.loadWorkplaces(access(of, role, features)));

afterAll(async () => {
  for (const id of companies) await withTenantIsolation(id, async () => {
    await prisma.branchAssignment.deleteMany();
    await prisma.branch.deleteMany();
    await prisma.warehouse.deleteMany();
    await systemPrisma.user.deleteMany({ where: { companyId: id } });
    await prisma.company.deleteMany({ where: { id } });
  });
});

test("reads the assigned branches with the feature on and only the main one with it off", async () => {
  const shop = await store();
  const ids = async (role: "admin" | "seller", features: readonly string[]) => {
    const loaded = await load(shop, role, features);
    if (!loaded.success) throw new Error(loaded.error.message);
    return loaded.data.sellsIn.map((branch) => branch.id);
  };
  expect(await ids("seller", [branchesFeature])).toEqual([shop.miraflores]);
  expect(await ids("admin", [branchesFeature])).toEqual([shop.main, shop.miraflores]);
  expect(await ids("seller", [])).toEqual([shop.main]);
  expect(await ids("admin", [])).toEqual([shop.main]);
});

test("branches, assignments and places of another company are not found", async () => {
  const [own, other] = [await store(), await store()];
  const loaded = await load(own, "admin", [branchesFeature]);
  expect(loaded.success && loaded.data.sellsIn.map((branch) => branch.id)).toEqual([own.main, own.miraflores]);
  expect(loaded.success && loaded.data.warehouses).toHaveLength(2);
  await withTenantIsolation(own.companyId, async () => {
    expect(await prisma.branch.findMany({ where: { id: { in: [other.main, other.miraflores] } } })).toEqual([]);
    expect(await prisma.branchAssignment.findMany({ where: { userId: other.sellerId } })).toEqual([]);
    const main = await findMainBranch();
    expect(main.success && main.data?.id).toBe(own.main);
    await expect(prisma.branchAssignment.create({ data: { userId: own.sellerId, branchId: other.main } }).then((row) => row)).rejects.toThrow();
  });
});
