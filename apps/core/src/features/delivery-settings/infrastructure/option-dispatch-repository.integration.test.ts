import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { PeruDistrictCode } from "@shared/peru-geography";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { readCourierDepartments } from "@core/src/features/delivery-settings/infrastructure/agency-catalog-repository";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

async function store() {
  const companyId = randomUUID(), zoneId = randomUUID(), optionId = randomUUID();
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  await run(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Dispatch test", country: "PE" } });
    await prisma.companyDeliverySettings.create({ data: { companyId, homeEnabled: true, agencyEnabled: true, storeEnabled: false, version: 1 } });
    await prisma.deliveryZone.create({ data: { id: zoneId, companyId, name: "Lima", enabled: true } });
    await prisma.deliveryZoneDistrict.create({ data: { companyId, zoneId, districtCode: "150122" } });
    await prisma.deliveryOption.create({ data: { id: optionId, companyId, zoneId, method: "home", name: "Motorizado", enabled: true,
      priceAmount: 8, priceCurrency: "PEN", dispatchWeekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 } });
  });
  const cleanup = () => run(async () => {
    await prisma.deliveryRate.deleteMany();
    await prisma.quotation.deleteMany();
    await prisma.deliveryOption.deleteMany();
    await prisma.deliveryZoneDistrict.deleteMany();
    await prisma.deliveryZone.deleteMany();
    await prisma.companyDeliverySettings.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  return { companyId, zoneId, optionId, run, cleanup };
}

test("the rate stores the quoted transit time and the option's current days are read by company", async () => {
  const f = await store();
  const other = await store();
  try {
    await f.run(async () => {
      const quoted = await deliverySettings.createQuotation({ companyId: f.companyId, country: "PE", districtCode: "150122", address: null, instructions: null });
      if (!quoted.success) throw new Error(quoted.error.message);
      const { rate } = quoted.data.rates[0];
      expect((await prisma.deliveryRate.findFirst({ where: { id: rate.id } }))?.transitDays).toBe(2);
      await prisma.deliveryOption.updateMany({ where: { id: f.optionId }, data: { transitDays: 5, enabled: true } });
      const resolved = await deliverySettings.resolveSelectedDeliveryRate({ companyId: f.companyId as CompanyId, rateId: rate.id, method: "home",
        districtCode: "150122" as PeruDistrictCode });
      expect(resolved).toMatchObject({ success: true, data: { dispatch: { transitDays: 2 } } });

      await prisma.deliveryOption.updateMany({ where: { id: f.optionId }, data: { enabled: false } });
      const read = await deliverySettings.readOptionDispatch(f.companyId, f.optionId);
      expect(read).toMatchObject({ success: true, data: { transitDays: 5 } });
      expect(read.success && read.data?.days).toHaveLength(14);
      expect(await deliverySettings.readOptionDispatch(f.companyId, other.optionId)).toEqual(ok(null));
      await prisma.deliveryOption.updateMany({ where: { id: f.optionId }, data: { dispatchWeekdays: [], transitDays: null } });
      expect(await deliverySettings.readOptionDispatch(f.companyId, f.optionId)).toEqual(ok(null));
    });
  } finally {
    await f.cleanup();
    await other.cleanup();
  }
});

test("the previous version's read of an option without agencies does not fail", async () => {
  const f = await store();
  try {
    const courierId = (await seededCourier("shalom")).id;
    await f.run(async () => {
      await prisma.deliveryOption.create({ data: { id: randomUUID(), companyId: f.companyId, zoneId: f.zoneId, method: "agency", name: "Shalom", enabled: true,
        priceAmount: 12, priceCurrency: "PEN", courierId } });
      const read = await deliverySettings.getZones({ companyId: f.companyId, userId: "seller" });
      expect(read).toMatchObject({ success: true });
      // With no chosen agencies it is not offered.
      const quoted = await deliverySettings.createQuotation({ companyId: f.companyId, country: "PE", districtCode: "150122", address: null, instructions: null });
      expect(quoted.success && quoted.data.rates.map((entry) => entry.rate.method)).toEqual(["home"]);
    });
  } finally { await f.cleanup(); }
});

test("a courier's departments are those of its active agencies", async () => {
  const courierId = (await seededCourier("olva")).id;
  const inserted = [await insertAgency({ courierId, name: "Lima test", districtCode: "150122" }), await insertAgency({ courierId, name: "Lima two", districtCode: "150101" }),
    await insertAgency({ courierId, name: "Cusco off", districtCode: "080101", enabled: false })];
  try {
    const read = await withTenantIsolation(randomUUID(), async () => await readCourierDepartments());
    expect(read.success && read.data.find((courier) => courier.courierId === courierId)?.departmentCodes).toEqual(["15"]);
  } finally { await deleteAgencies(inserted); }
});
