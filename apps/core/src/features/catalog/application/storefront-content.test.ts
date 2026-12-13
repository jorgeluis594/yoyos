import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import {
  readStorefrontContent, setStorefrontContent,
  type ReadStorefrontContentDependencies, type SetStorefrontContentDependencies,
} from "@core/src/features/catalog/application/storefront-content";
import type { AnnouncementText, ChatPhone, HeroAlt, ImageId, StoredStorefrontContent } from "@core/src/features/catalog/domain/storefront-content";

const companyId = "6f1c5a7e-3b2d-4e8a-9c10-1a2b3c4d5e6f" as CompanyId;
const image = "00000000-0000-4000-8000-000000000001" as ImageId;
const stored: StoredStorefrontContent = { announcement: "Envíos" as AnnouncementText, hero: { imageId: image, alt: "Vestidos" as HeroAlt }, homeSections: true, chatPhone: "51987654321" as ChatPhone };

describe("readStorefrontContent", () => {
  const reads = (overrides: Partial<ReadStorefrontContentDependencies> = {}): ReadStorefrontContentDependencies => ({
    load: async () => ok({ content: stored, heroStorageKey: "key.jpg" }), publicImageUrl: async (key) => `https://cdn.example/${key}`, ...overrides });

  test("reads no content for a company without a row", async () => {
    expect(await readStorefrontContent({ companyId }, reads({ load: async () => ok(null) }))).toEqual(ok(null));
  });

  test("builds the hero URL from the joined storage key", async () => {
    expect(await readStorefrontContent({ companyId }, reads())).toMatchObject({ success: true, data: { hero: { url: "https://cdn.example/key.jpg", alt: "Vestidos" }, homeSections: true } });
  });

  test("drops the hero when its storage URL cannot be built and keeps the rest", async () => {
    const result = await readStorefrontContent({ companyId }, reads({ publicImageUrl: async () => null }));
    expect(result).toMatchObject({ success: true, data: { hero: null, announcement: "Envíos", chatPhone: "51987654321" } });
  });
});

describe("setStorefrontContent", () => {
  function writes(overrides: Partial<SetStorefrontContentDependencies> = {}) {
    const save = vi.fn(async () => ok(null));
    const deps: SetStorefrontContentDependencies = {
      transaction: (_company, work) => work(), companyExists: async () => ok(true), findForUpdate: async () => ok(null),
      imageOwned: async () => ok(true), save, ...overrides };
    return { deps, save };
  }

  test("creates the row and reports the changed fields", async () => {
    const { deps, save } = writes();
    const result = await setStorefrontContent({ announcement: "Envíos" as AnnouncementText, hero: { imageId: image, alt: "Vestidos" as HeroAlt } }, { companyId }, deps);
    expect(result).toMatchObject(ok({ change: "created", changedFields: ["announcement", "hero"] }));
    expect(save).toHaveBeenCalledOnce();
  });

  test("reports unchanged and writes nothing when the values repeat", async () => {
    const { deps, save } = writes({ findForUpdate: async () => ok(stored) });
    expect(await setStorefrontContent({ announcement: stored.announcement, homeSections: true }, { companyId }, deps)).toMatchObject(ok({ change: "unchanged", changedFields: [] }));
    expect(save).not.toHaveBeenCalled();
  });

  test("updates only what changed", async () => {
    const { deps, save } = writes({ findForUpdate: async () => ok(stored) });
    expect(await setStorefrontContent({ homeSections: false }, { companyId }, deps)).toMatchObject(ok({ change: "updated", changedFields: ["homeSections"] }));
    expect(save).toHaveBeenCalledWith(companyId, { ...stored, homeSections: false });
  });

  test("rejects an image of another company as hero and writes nothing", async () => {
    const { deps, save } = writes({ imageOwned: async () => ok(false) });
    expect(await setStorefrontContent({ hero: { imageId: image, alt: "Vestidos" as HeroAlt } }, { companyId }, deps)).toMatchObject({ success: false, error: { code: "INVALID_IMAGE" } });
    expect(save).not.toHaveBeenCalled();
  });

  test("rejects an unknown company and writes nothing", async () => {
    const { deps, save } = writes({ companyExists: async () => ok(false) });
    expect(await setStorefrontContent({ homeSections: true }, { companyId }, deps)).toMatchObject({ success: false, error: { code: "COMPANY_NOT_FOUND" } });
    expect(save).not.toHaveBeenCalled();
  });

  test("propagates a failed write", async () => {
    const { deps } = writes({ save: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(await setStorefrontContent({ homeSections: true }, { companyId }, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  });
});
