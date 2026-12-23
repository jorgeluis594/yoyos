import { expect, expectTypeOf, test } from "vitest";
import { ok, err } from "@shared/functional";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { loadUserAccess } from "@core/src/features/users/application/load-user-access";
import { requireCompany, type ReadyAccess, type UserAccess } from "@core/src/features/users/application/user-access";

const companyId = "123e4567-e89b-42d3-a456-426614174000";
const identity = { id: "user-id", name: "Ana", emailVerified: true, companyId };
const user = { ...identity, companyRole: "admin", companyAccessActive: true };
const company = { id: companyId, name: "Tienda", country: "PE" as const };
const found = { company, features: ["test_only"] };
const ready = { status: "ready", user: identity, company, permissions: permissionsOf("admin"), features: ["test_only"] };

test("load access blocks unverified accounts before looking up company", async () => {
  let companyLookups = 0;
  const pendingUser = { ...user, emailVerified: false };
  const pending = await loadUserAccess("user-id", { findUser: async () => ok(pendingUser), findCompanyAccess: async () => { companyLookups++; return ok(found); } });
  expect(pending).toEqual(ok({ status: "verification_required", user: { id: user.id, name: user.name, emailVerified: false, companyId: null }, company: null }));
  expect(companyLookups).toBe(0);
  if (pending.success && pending.data) expect(requireCompany(pending.data)).toMatchObject({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED" } });
});

test("load access distinguishes absence, pending company, and ready company", async () => {
  const findCompanyAccess = async () => ok(found);
  expect(await loadUserAccess("user-id", { findUser: async () => ok(null), findCompanyAccess })).toEqual(ok(null));
  const pending = await loadUserAccess("user-id", { findUser: async () => ok({ ...user, companyId: null }), findCompanyAccess });
  expect(pending).toEqual(ok({ status: "company_required", user: { ...identity, companyId: null }, company: null }));
  if (pending.success && pending.data) expect(requireCompany(pending.data)).toEqual(err({ code: "COMPANY_REQUIRED", message: "Company required" }));
  const loaded = await loadUserAccess("user-id", { findUser: async () => ok(user), findCompanyAccess });
  expect(loaded).toEqual(ok(ready));
  if (loaded.success && loaded.data) expect(requireCompany(loaded.data)).toEqual(loaded);
});

test("load access preserves persistence failures and rejects broken stored links", async () => {
  const unavailable = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "database failed" });
  expect(await loadUserAccess("u", { findUser: async () => unavailable, findCompanyAccess: async () => ok(null) })).toEqual(unavailable);
  expect(await loadUserAccess("u", { findUser: async () => ok(user), findCompanyAccess: async () => unavailable })).toEqual(unavailable);
  expect(await loadUserAccess("u", { findUser: async () => ok(user), findCompanyAccess: async () => ok(null) })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  expect(await loadUserAccess("u", { findUser: async () => ok(user), findCompanyAccess: async () => ok({ ...found, company: { ...company, id: crypto.randomUUID() } }) })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  expect(await loadUserAccess("u", { findUser: async () => ok({ ...user, companyId: "bad" }), findCompanyAccess: async () => ok(found) })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

const load = (record: typeof user | (Omit<typeof user, "companyRole"> & { companyRole: string | null })) =>
  loadUserAccess("user-id", { findUser: async () => ok(record), findCompanyAccess: async () => ok(found) });

test("a linked user without a valid role is invalid stored data", async () => {
  for (const companyRole of [null, "owner"])
    expect(await load({ ...user, companyRole })).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});

test("an inactive person gets the deactivated status with only the company", async () => {
  expect(await load({ ...user, companyAccessActive: false })).toEqual(ok({ status: "deactivated", user: identity, company }));
});

test("a ready access carries its permissions and the company's features", async () => {
  expect(await load({ ...user, companyRole: "seller" })).toEqual(ok({ ...ready, permissions: permissionsOf("seller") }));
});

test("requireCompany refuses a deactivated person", async () => {
  const loaded = await load({ ...user, companyAccessActive: false });
  if (!loaded.success || !loaded.data) throw new Error("Expected an access");
  expect(requireCompany(loaded.data)).toEqual(err({ code: "ACCESS_DEACTIVATED", message: "Access deactivated" }));
});

test("a pending access cannot be typed as ready", () => {
  expectTypeOf<Extract<UserAccess, { status: "company_required" }>>().not.toMatchTypeOf<ReadyAccess>();
});
