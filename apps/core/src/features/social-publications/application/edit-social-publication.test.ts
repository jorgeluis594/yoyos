import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { editSocialPublication, type EditSocialPublicationDependencies, type EditSocialPublicationInput } from "@core/src/features/social-publications/application/edit-social-publication";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "44444444-4444-4444-8444-444444444444" as UserId };
const input: EditSocialPublicationInput = {
  id: "22222222-2222-4222-8222-222222222222", channel: "instagram", contentType: "video", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: null,
  viewCount: 10, saveCount: null, shareCount: null, productIds: [],
};
const deps = (replacePublication: EditSocialPublicationDependencies["replacePublication"]): EditSocialPublicationDependencies => ({
  transaction: (_companyId, work) => work(), replacePublication, clock: () => new Date("2026-12-01T14:15:00Z"), timeZone: "America/Lima",
});

test("edit replaces the publication with the change built from the fields", async () => {
  const replace = vi.fn(async () => ok(null));
  expect(await editSocialPublication(input, access, deps(replace))).toEqual({ success: true, data: null });
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({ id: input.id, metrics: { viewCount: 10, saveCount: null, shareCount: null } }));
});

test("edit answers not found when the row is gone and writes nothing else", async () => {
  const replace = vi.fn(async () => err({ code: "SOCIAL_PUBLICATION_NOT_FOUND" as const, message: "gone" }));
  expect(await editSocialPublication(input, access, deps(replace))).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
});

test("edit rejects a broken rule before touching the database", async () => {
  const replace = vi.fn(async () => ok(null));
  expect(await editSocialPublication({ ...input, durationMinutes: 30 }, access, deps(replace))).toMatchObject({ success: false, error: { issue: "DURATION_NOT_OFFERED" } });
  expect(replace).not.toHaveBeenCalled();
});

test("edit answers product not found from the store", async () => {
  const replace = vi.fn(async () => err({ code: "PRODUCT_NOT_FOUND" as const, message: "missing" }));
  expect(await editSocialPublication(input, access, deps(replace))).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
});
