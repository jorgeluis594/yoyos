import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { cashRegister } from "@core/src/features/cash-register/composition";
import type { RegisterShiftId } from "@core/src/features/cash-register/domain/register-shift";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const actor = { permissions: permissionsOf("admin"), features: [] };
const cleanups: (() => Promise<void>)[] = [];

async function createStore() {
  const companyId = randomUUID() as CompanyId;
  await withTenantIsolation(companyId, async () => { await createTestCompany({ data: { id: companyId, name: "Register", country: "PE" } }); });
  const user = async (name: string) => {
    const id = `register-${randomUUID()}` as UserId;
    await systemPrisma.user.create({ data: { id, name, email: `${id}@example.test`, emailVerified: true, companyId, companyRole: "seller" } });
    return id;
  };
  const ana = await user("Ana");
  const luis = await user("Luis");
  cleanups.push(async () => {
    await withTenantIsolation(companyId, async () => {
      await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  });
  return { companyId, ana, luis };
}
type Store = Awaited<ReturnType<typeof createStore>>;

const open = (store: Store, userId: UserId, openingAmount: number, shiftId = randomUUID() as RegisterShiftId) =>
  withTenantIsolation(store.companyId, () => cashRegister.openRegister({ shiftId, openingAmount, branchId: null }, { ...actor, companyId: store.companyId, userId, currency: "PEN" }));
const shifts = (store: Store) => withTenantIsolation(store.companyId, async () => await prisma.registerShift.findMany());

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await systemPrisma.$disconnect();
});

test("two simultaneous openings leave one open shift", async () => {
  const store = await createStore();
  const [first, second] = await Promise.all([open(store, store.ana, 50), open(store, store.luis, 80)]);
  const opened = [first, second].filter((result) => result.success);
  const refused = [first, second].filter((result) => !result.success);
  expect(opened).toHaveLength(1);
  const winner = opened[0]!.success ? opened[0]!.data : null;
  expect(refused[0]).toMatchObject({ success: false, error: { code: "SHIFT_ALREADY_OPEN", openedByName: winner!.openedByUserId === store.ana ? "Ana" : "Luis",
    openedAt: winner!.openedAt, openingAmount: winner!.openingAmount } });
  expect(await shifts(store)).toHaveLength(1);
  expect(await withTenantIsolation(store.companyId, async () => await prisma.cashRegister.count())).toBe(1);
});

test("repeating an opening returns the same shift", async () => {
  const store = await createStore();
  const shiftId = randomUUID() as RegisterShiftId;
  const first = await open(store, store.ana, 50, shiftId);
  const again = await open(store, store.ana, 50, shiftId);
  expect(first).toMatchObject({ success: true, data: { id: shiftId, openingAmount: { amount: 50, currency: "PEN" } } });
  expect(again).toEqual(first);
  expect(await shifts(store)).toHaveLength(1);
});

test("a company does not see another company's register", async () => {
  const store = await createStore();
  const other = await createStore();
  const opened = await open(store, store.ana, 50);
  if (!opened.success) throw new Error(opened.error.message);
  await withTenantIsolation(other.companyId, async () => {
    expect(await cashRegister.findOpenShift(null, { ...actor, companyId: other.companyId, userId: other.ana })).toEqual({ success: true, data: null });
    expect(await prisma.cashRegister.count()).toBe(0);
    expect(await prisma.registerShift.count()).toBe(0);
  });
  await expect(withTenantIsolation(other.companyId, async () => await withinTransaction(() => cashRegister.lockOpenShift(opened.data.id)))).resolves.toEqual({ success: true, data: null });
  await withTenantIsolation(store.companyId, async () => expect(await cashRegister.findOpenShift(null, { ...actor, companyId: store.companyId, userId: store.ana })).toEqual({ success: true, data: opened.data }));
});
