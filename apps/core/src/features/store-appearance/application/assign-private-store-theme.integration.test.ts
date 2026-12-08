import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId, type CompanyId, type ImageId } from "@core/src/features/store-appearance/domain/store-appearance";

function newCompanyId(): CompanyId {
  const parsed = parseCompanyId(randomUUID());
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
}

describe("assignPrivateTheme", () => {
  test("assigns and removes a private theme under the company context without touching the logo or public theme", async () => {
    const id = newCompanyId();
    const imageId = randomUUID() as ImageId;
    await withTenantIsolation(id, async () => {
      await prisma.company.create({ data: { id, name: `Assign ${id.slice(0, 4)}`, country: "PE" } });
      await prisma.image.create({ data: { id: imageId, storageKey: `logos/${imageId}` } });
      await prisma.companyCheckoutAppearance.create({ data: { companyId: id, logoImageId: imageId, theme: "boutique" } });
    });
    try {
      const read = () => withTenantIsolation(id, async () => await prisma.companyCheckoutAppearance.findUniqueOrThrow({ where: { companyId: id } }));
      expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: id })).toEqual({ success: true, data: { change: "assigned" } });
      expect(await read()).toMatchObject({ customThemeId: "rosa", logoImageId: imageId, theme: "boutique" });
      expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: id })).toEqual({ success: true, data: { change: "unchanged" } });
      expect(await storeAppearance.assignPrivateTheme({ privateTheme: null }, { companyId: id })).toEqual({ success: true, data: { change: "removed" } });
      expect(await read()).toMatchObject({ customThemeId: null, logoImageId: imageId, theme: "boutique" });
    } finally {
      await withTenantIsolation(id, async () => {
        await prisma.companyCheckoutAppearance.deleteMany();
        await prisma.image.deleteMany();
        await prisma.company.deleteMany({ where: { id } });
      });
    }
  });

  test("creates the appearance row with the defaults for a company that never saved one", async () => {
    const id = newCompanyId();
    await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: `Assign ${id.slice(0, 4)}`, country: "PE" } }));
    try {
      expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: id })).toEqual({ success: true, data: { change: "assigned" } });
      expect(await withTenantIsolation(id, async () => await prisma.companyCheckoutAppearance.findUniqueOrThrow({ where: { companyId: id } })))
        .toMatchObject({ customThemeId: "rosa", logoImageId: null, theme: "classic" });
    } finally {
      await withTenantIsolation(id, async () => {
        await prisma.companyCheckoutAppearance.deleteMany();
        await prisma.company.deleteMany({ where: { id } });
      });
    }
  });

  test("stops with COMPANY_NOT_FOUND for an unknown company and writes nothing", async () => {
    const id = newCompanyId();
    expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: id })).toMatchObject({ success: false, error: { code: "COMPANY_NOT_FOUND" } });
    expect(await withTenantIsolation(id, async () => await prisma.companyCheckoutAppearance.count())).toBe(0);
  });
});
