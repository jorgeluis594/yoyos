import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { prisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import type { AnnouncementText, ChatPhone, HeroAlt, ImageId, StoredStorefrontContent } from "@core/src/features/catalog/domain/storefront-content";
import {
  findStorefrontContentForUpdate, loadStorefrontContent, saveStorefrontContent,
} from "@core/src/features/catalog/infrastructure/storefront-content-repository";

async function withCompanies(run: (a: { id: CompanyId; imageId: ImageId }, b: { id: CompanyId; imageId: ImageId }) => Promise<void>) {
  const companies = [randomUUID(), randomUUID()].map((id) => ({ id: id as CompanyId, imageId: randomUUID() as ImageId }));
  for (const { id, imageId } of companies) await withTenantIsolation(id, async () => {
    await prisma.company.create({ data: { id, name: `Content ${id.slice(0, 4)}`, country: "PE" } });
    await prisma.image.create({ data: { id: imageId, storageKey: `hero/${imageId}.jpg` } });
  });
  try {
    await run(companies[0], companies[1]);
  } finally {
    for (const { id } of companies) await withTenantIsolation(id, async () => {
      await prisma.companyStorefrontContent.deleteMany();
      await prisma.image.deleteMany();
      await prisma.company.deleteMany({ where: { id } });
    });
  }
}

const content = (imageId: ImageId): StoredStorefrontContent => ({
  announcement: "Envíos a todo el Perú 🚚" as AnnouncementText, hero: { imageId, alt: "Vestidos" as HeroAlt }, homeSections: true, chatPhone: "51987654321" as ChatPhone });

describe("storefront content repository", () => {
  test("creates the content row under the company context and reads it back with the hero storage key in one statement", async () => {
    await withCompanies(async (a) => {
      await withTenantIsolation(a.id, async () => {
        expect(await loadStorefrontContent(a.id)).toEqual({ success: true, data: null });
        expect(await saveStorefrontContent(a.id, content(a.imageId))).toEqual({ success: true, data: null });
        expect(await loadStorefrontContent(a.id)).toEqual({ success: true, data: { content: content(a.imageId), heroStorageKey: `hero/${a.imageId}.jpg` } });
        const cleared = { ...content(a.imageId), hero: null };
        await saveStorefrontContent(a.id, cleared);
        expect(await loadStorefrontContent(a.id)).toEqual({ success: true, data: { content: cleared, heroStorageKey: null } });
        const locked = await withinTransaction(() => findStorefrontContentForUpdate(a.id));
        expect(locked).toEqual({ success: true, data: cleared });
      });
    });
  });

  test("rejects another company's image as hero through the composite key", async () => {
    await withCompanies(async (a, b) => {
      await withTenantIsolation(a.id, async () => {
        expect(await saveStorefrontContent(a.id, content(b.imageId))).toMatchObject({ success: false, error: { code: "INVALID_IMAGE" } });
      });
    });
  });

  test("rejects a hero without description and a malformed chat number at the database", async () => {
    await withCompanies(async (a) => {
      await withTenantIsolation(a.id, async () => {
        await expect(prisma.companyStorefrontContent.create({ data: { companyId: a.id, heroImageId: a.imageId, heroAlt: null } })).rejects.toThrow();
        await expect(prisma.companyStorefrontContent.create({ data: { companyId: a.id, chatPhone: "+51 987" } })).rejects.toThrow();
      });
    });
  });

  test("never reads another company's content", async () => {
    await withCompanies(async (a, b) => {
      await withTenantIsolation(a.id, async () => { await saveStorefrontContent(a.id, content(a.imageId)); });
      await withTenantIsolation(b.id, async () => {
        expect(await loadStorefrontContent(a.id)).toEqual({ success: true, data: null });
        expect(await prisma.companyStorefrontContent.count()).toBe(0);
      });
    });
  });
});
