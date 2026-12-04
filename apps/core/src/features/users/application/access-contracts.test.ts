import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { loadUserAccess, type AccessUserRecord } from "@core/src/features/users/application/load-user-access";
import { requireCompany, requireVerifiedAccount, type UserAccess } from "@core/src/features/users/application/user-access";
import { accountVerificationUrlSchema, passwordResetUrlSchema } from "@core/src/features/users/application/account-links";
import { register } from "@core/src/features/users/application/register";

const companyId = "00000000-0000-4000-8000-0000000000c1";
const company = { id: companyId, name: "Kira", country: "PE" } as never;
const user = (overrides: Record<string, unknown> = {}) => ({ id: "u1", name: "Ana", emailVerified: true, companyId, ...overrides }) as AccessUserRecord;
const load = (record: AccessUserRecord | null, found: unknown = company) => loadUserAccess("u1", {
  findUser: async () => ok(record), findCompany: async () => ok(found as never) });

describe("loading what a user may access", () => {
  const invalid = { success: false, error: { code: "INVALID_STORED_DATA", message: "Invalid stored user" } };

  test("answers nothing for an unknown user and passes storage failures on", async () => {
    expect(await load(null)).toEqual({ success: true, data: null });
    const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
    expect(await loadUserAccess("u1", { findUser: async () => err(failure), findCompany: async () => ok(null) })).toEqual({ success: false, error: failure });
    expect(await loadUserAccess("u1", { findUser: async () => ok(user()), findCompany: async () => err(failure) })).toEqual({ success: false, error: failure });
  });

  test("refuses a stored user with a missing id, a non-text name, a non-boolean verification or a malformed company id", async () => {
    expect(await load(user({ id: "" }))).toEqual(invalid);
    expect(await load(user({ name: null }))).toEqual(invalid);
    expect(await load(user({ emailVerified: "yes" }))).toEqual(invalid);
    expect(await load(user({ companyId: "not-a-uuid" }))).toEqual(invalid);
    expect(await load(user({ companyId: undefined }))).toEqual(invalid);
  });

  test("an unverified user needs verification even when linked, and a verified user without company needs one", async () => {
    expect(await load(user({ emailVerified: false }))).toEqual({ success: true, data: { status: "verification_required",
      user: { id: "u1", name: "Ana", emailVerified: false, companyId: null }, company: null } });
    expect(await load(user({ emailVerified: false, companyId: null }))).toMatchObject({ success: true, data: { status: "verification_required" } });
    expect(await load(user({ companyId: null }))).toEqual({ success: true, data: { status: "company_required",
      user: { id: "u1", name: "Ana", emailVerified: true, companyId: null }, company: null } });
    expect(await load(user({ name: "" }))).toMatchObject({ success: true, data: { status: "ready", user: { name: "" } } });
  });

  test("a verified linked user is ready with their company, and a missing or different company is invalid stored data", async () => {
    expect(await load(user())).toEqual({ success: true, data: { status: "ready", user: { id: "u1", name: "Ana", emailVerified: true, companyId }, company } });
    const unavailable = { success: false, error: { code: "INVALID_STORED_DATA", message: "Linked company is unavailable" } };
    expect(await load(user(), null)).toEqual(unavailable);
    expect(await load(user(), { ...company as object, id: "00000000-0000-4000-8000-0000000000c2" })).toEqual(unavailable);
  });
});

describe("account requirements", () => {
  const access = (status: UserAccess["status"]) => ({ status, user: { id: "u1", name: "Ana" }, company: null }) as unknown as UserAccess;
  test("names the missing verification or company", () => {
    expect(requireVerifiedAccount(access("verification_required"))).toEqual({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED", message: "Email verification required" } });
    expect(requireVerifiedAccount(access("company_required"))).toMatchObject({ success: true });
    expect(requireCompany(access("verification_required"))).toEqual({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED", message: "Email verification required" } });
    expect(requireCompany(access("company_required"))).toEqual({ success: false, error: { code: "COMPANY_REQUIRED", message: "Company required" } });
    expect(requireCompany(access("ready"))).toMatchObject({ success: true });
  });
});

describe("account email links", () => {
  const previous = process.env.BETTER_AUTH_URL;
  beforeEach(() => { delete process.env.BETTER_AUTH_URL; });
  afterEach(() => { if (previous === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = previous; });
  const verification = (url: string) => accountVerificationUrlSchema.safeParse(url).success;
  const reset = (url: string) => passwordResetUrlSchema.safeParse(url).success;

  test("verification links are exactly the verify-email endpoint of the app origin", () => {
    expect(verification("http://localhost:3000/api/auth/verify-email?token=abc")).toBe(true);
    expect(verification("http://localhost:3000/api/auth/verify-email/abc")).toBe(false);
    expect(verification("http://localhost:3000/api/auth/verify-email/")).toBe(false);
    expect(verification("http://localhost:3000/x/api/auth/verify-email")).toBe(false);
    expect(verification("http://localhost:3000/api/auth/verify-email.evil")).toBe(false);
    expect(verification("http://localhost:3001/api/auth/verify-email")).toBe(false);
    expect(verification("https://localhost:3000/api/auth/verify-email")).toBe(false);
    expect(verification("not a url")).toBe(false);
  });

  test("reset links carry exactly one non-empty token segment under reset-password", () => {
    expect(reset("http://localhost:3000/api/auth/reset-password/abc?callbackURL=%2Freset")).toBe(true);
    expect(reset("http://localhost:3000/api/auth/reset-password/")).toBe(false);
    expect(reset("http://localhost:3000/api/auth/reset-password")).toBe(false);
    expect(reset("http://localhost:3000/api/auth/reset-password/a/b")).toBe(false);
    expect(reset("http://localhost:3000/x/api/auth/reset-password/abc")).toBe(false);
    expect(reset("http://localhost:3000/api/auth/verify-email")).toBe(false);
    expect(reset("https://evil.example/api/auth/reset-password/abc")).toBe(false);
  });

  test("the app origin comes from BETTER_AUTH_URL when set", () => {
    process.env.BETTER_AUTH_URL = "https://app.example.com";
    expect(verification("https://app.example.com/api/auth/verify-email?token=1")).toBe(true);
    expect(reset("https://app.example.com/api/auth/reset-password/abc")).toBe(true);
    expect(verification("http://localhost:3000/api/auth/verify-email")).toBe(false);
    expect(reset("http://localhost:3000/api/auth/reset-password/abc")).toBe(false);
  });
});

describe("registering an account", () => {
  test("refuses malformed details with the exact error and never calls the registration", async () => {
    let calls = 0;
    expect(await register({ email: "nope" }, { registerAccount: async () => { calls += 1; return ok(undefined); } }))
      .toEqual({ success: false, error: { code: "INVALID_INPUT", message: "Invalid account details" } });
    expect(calls).toBe(0);
  });
});
