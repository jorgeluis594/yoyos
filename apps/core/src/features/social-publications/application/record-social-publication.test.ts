import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { recordSocialPublication, type RecordSocialPublicationDependencies, type RecordSocialPublicationInput } from "@core/src/features/social-publications/application/record-social-publication";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "44444444-4444-4444-8444-444444444444" as UserId };
const id = "22222222-2222-4222-8222-222222222222";
const input: RecordSocialPublicationInput = {
  id, channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120,
  viewCount: null, saveCount: null, shareCount: null, productIds: [],
};

function fakes(overrides: Partial<RecordSocialPublicationDependencies> = {}) {
  const deps: RecordSocialPublicationDependencies = {
    transaction: (_companyId, work) => work(),
    publicationExists: vi.fn(async () => ok(false)),
    insertPublication: vi.fn(async () => ok(null)),
    clock: () => new Date("2026-12-01T14:15:00Z"),
    timeZone: "America/Lima",
    ...overrides,
  };
  return deps;
}

test("record saves the publication built from the fields and returns it", async () => {
  const deps = fakes();
  const result = await recordSocialPublication(input, access, deps);
  expect(result).toMatchObject({ success: true, data: { id, companyId: access.companyId, startedAt: new Date("2026-12-01T01:00:00Z"), format: { durationSeconds: 7200 } } });
  expect(deps.insertPublication).toHaveBeenCalledTimes(1);
});

test("record writes nothing when the start is in the future", async () => {
  const deps = fakes();
  const result = await recordSocialPublication({ ...input, startedOn: "2026-12-01", startedTime: "09:16" }, access, deps);
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START" } });
  expect(deps.publicationExists).not.toHaveBeenCalled();
  expect(deps.insertPublication).not.toHaveBeenCalled();
});

test("record answers already exists without inserting when the id is already stored in the company", async () => {
  const deps = fakes({ publicationExists: vi.fn(async () => ok(true)) });
  expect(await recordSocialPublication(input, access, deps)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId: id } });
  expect(deps.insertPublication).not.toHaveBeenCalled();
});

test("record answers already exists when the insert conflicts and the re-read finds the id", async () => {
  const exists = vi.fn().mockResolvedValueOnce(ok(false)).mockResolvedValueOnce(ok(true));
  const deps = fakes({ publicationExists: exists, insertPublication: vi.fn(async () => err({ code: "ID_CONFLICT" as const, message: "taken" })) });
  expect(await recordSocialPublication(input, access, deps)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId: id } });
  expect(exists).toHaveBeenCalledTimes(2);
});

test("record answers id conflict when the insert conflicts and the re-read does not find the id", async () => {
  const deps = fakes({ insertPublication: vi.fn(async () => err({ code: "ID_CONFLICT" as const, message: "taken" })) });
  expect(await recordSocialPublication(input, access, deps)).toMatchObject({ success: false, error: { code: "ID_CONFLICT" } });
});

test("record answers product not found when a product key fails, without a re-read", async () => {
  const exists = vi.fn(async () => ok(false));
  const deps = fakes({ publicationExists: exists, insertPublication: vi.fn(async () => err({ code: "PRODUCT_NOT_FOUND" as const, message: "missing" })) });
  expect(await recordSocialPublication(input, access, deps)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  expect(exists).toHaveBeenCalledTimes(1);
});

test("record answers a persistence failure of the existence read", async () => {
  const deps = fakes({ publicationExists: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
  expect(await recordSocialPublication(input, access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(deps.insertPublication).not.toHaveBeenCalled();
});
