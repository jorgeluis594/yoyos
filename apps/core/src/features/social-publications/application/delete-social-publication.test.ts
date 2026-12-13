import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { deleteSocialPublication } from "@core/src/features/social-publications/application/delete-social-publication";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "44444444-4444-4444-8444-444444444444" as UserId };
const id = "22222222-2222-4222-8222-222222222222";
const deps = (outcome: "deleted" | "missing") => ({ transaction: <T,>(_c: CompanyId, work: () => Promise<T>) => work(), deletePublication: vi.fn(async () => ok(outcome)) });

test("delete removes an existing publication", async () => {
  expect(await deleteSocialPublication({ id }, access, deps("deleted"))).toEqual({ success: true, data: null });
});

test("delete answers not found for an id already deleted", async () => {
  expect(await deleteSocialPublication({ id }, access, deps("missing"))).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
});

test("delete answers not found for an invalid id without touching the database", async () => {
  const d = deps("deleted");
  expect(await deleteSocialPublication({ id: "nope" }, access, d)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
  expect(d.deletePublication).not.toHaveBeenCalled();
});
