import { randomUUID } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createMainPlacesHandler } from "@core/src/features/branches/composition";
import { insertMainWarehouse, newWarehouseId } from "@core/src/features/products/infrastructure/warehouse-repository";
import { findMainWarehouseId } from "@core/src/features/products/infrastructure/stock-movements";

const created: string[] = [];
async function newCompany() {
  const id = randomUUID();
  created.push(id);
  await withTenantIsolation(id, async () => { await prisma.company.create({ data: { id, name: "Warehouse test", country: "PE" } }); });
  return id;
}
const warehousesOf = (companyId: string) => withTenantIsolation(companyId, async () => await prisma.warehouse.findMany({ where: { companyId } }));

afterEach(async () => {
  vi.restoreAllMocks();
  for (const id of created.splice(0)) await withTenantIsolation(id, async () => {
    await prisma.branch.deleteMany({ where: { companyId: id } }); await prisma.warehouse.deleteMany({ where: { companyId: id } });
    await prisma.company.deleteMany({ where: { id } });
  });
});

test("rejects a second main warehouse for the same company and accepts one in another company", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  await withTenantIsolation(a, () => insertMainWarehouse({ id: newWarehouseId(), name: "Principal" }));
  await expect(withTenantIsolation(a, async () => await prisma.warehouse.create({ data: { id: randomUUID(), name: "Otro", nameKey: "otro", isMain: true } }))).rejects.toThrow();
  await expect(withTenantIsolation(a, async () => await prisma.warehouse.create({ data: { id: randomUUID(), name: "Secundario", nameKey: "secundario", isMain: false } }))).resolves.toMatchObject({ isMain: false });
  expect(await withTenantIsolation(b, () => insertMainWarehouse({ id: newWarehouseId(), name: "Principal" }))).toEqual({ success: true, data: null });
});

test("a company never reads or writes another company's warehouse", async () => {
  const [a, b] = [await newCompany(), await newCompany()];
  await withTenantIsolation(a, () => insertMainWarehouse({ id: newWarehouseId(), name: "Principal" }));
  expect(await warehousesOf(a)).toHaveLength(1);
  expect(await withTenantIsolation(b, async () => await prisma.warehouse.findMany({ where: { companyId: a } }))).toEqual([]);
  expect(await withTenantIsolation(b, () => findMainWarehouseId("write_stock"))).toBeNull();
  await expect(withTenantIsolation(b, async () => await prisma.warehouse.create({ data: { id: randomUUID(), companyId: a, name: "Intruso", nameKey: "intruso", isMain: false } }))).rejects.toThrow();
});

test("handling company_created twice leaves one main warehouse and logs created false the second time", async () => {
  const companyId = await newCompany();
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const metadata = { eventId: randomUUID(), occurredAt: new Date().toISOString() };
  const context = { attempt: 1 } as Parameters<typeof createMainPlacesHandler>[2];
  const payload = { companyId: companyId as CompanyId };
  expect(await createMainPlacesHandler(payload, metadata, context)).toEqual({ success: true, data: undefined });
  expect(await createMainPlacesHandler(payload, metadata, context)).toEqual({ success: true, data: undefined });
  expect(await warehousesOf(companyId)).toHaveLength(1);
  const outcomes = info.mock.calls.filter(([entry]) => (entry as { event?: string }).event === "main_warehouse_created").map(([entry]) => (entry as { created: boolean }).created);
  expect(outcomes).toEqual([true, false]);
});
