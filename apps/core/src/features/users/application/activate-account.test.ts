import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { UserId } from "@shared/identity";
import { activateAccount, type ActivateAccountDependencies } from "@core/src/features/users/application/activate-account";
import { checkActivationLink } from "@core/src/features/users/application/check-activation-link";
import { activationExpiry, formatActivationToken, parseAccountName, parseActivationSecret, parsePasswordHash, parseSecretHash, parseSignupId,
  type ActivationRecord } from "@core/src/features/users/domain/account-activation";

const id = parseSignupId("3f2b8c1a-9d4e-4f6a-8b2c-1a2b3c4d5e6f");
const token = formatActivationToken(id, parseActivationSecret("A".repeat(43)));
const hash = parseSecretHash("a".repeat(64));
const now = new Date("2026-12-24T12:00:00Z");
const userId = "user-1" as UserId;
const store = (() => { const name = parseAccountName("Kira Store"); if (!name.success) throw new Error("name"); return name.data; })();
const pending: ActivationRecord = { userId, email: "rosa@example.com", name: "Rosa", emailVerified: false, hasPassword: false, storeName: store, secretHash: hash, expiresAt: activationExpiry(now, 3) };

function dependencies(record: ActivationRecord | null = pending, overrides: Partial<ActivateAccountDependencies<string>> = {}) {
  const writes = { activate: vi.fn(async () => ok(null)) };
  return {
    writes,
    findActivation: vi.fn(async () => ok(record)),
    hashSecret: () => hash,
    hashPassword: vi.fn(async () => ok(parsePasswordHash("hashed"))),
    withLockedActivation: ((_id, work) => work(record, writes)) as ActivateAccountDependencies<string>["withLockedActivation"],
    countInvitations: vi.fn(async () => ok(0)),
    createStore: vi.fn(async () => ok({})),
    signIn: vi.fn(async () => ok("session")),
    reportActivated: vi.fn(),
    storeCountry: "PE" as const,
    clock: () => now,
    ...overrides,
  } satisfies ActivateAccountDependencies<string> & { writes: typeof writes };
}

const activate = (deps: ActivateAccountDependencies<string>, password = "secret-password", name?: string) => activateAccount({ token, password, name }, deps);
const activated = { success: true, data: { status: "activated", session: "session" } };

test("activating saves the password, creates the requested store and signs in", async () => {
  const deps = dependencies();
  expect(await activate(deps, "secret-password", "Intruso")).toEqual(activated);
  // A name sent for an account that has one is ignored.
  expect(deps.writes.activate).toHaveBeenCalledWith({ passwordHash: "hashed", name: undefined });
  expect(deps.createStore).toHaveBeenCalledWith({ userId, name: "Kira Store", country: "PE" });
  expect(deps.signIn).toHaveBeenCalledWith({ email: "rosa@example.com", password: "secret-password" });
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "created", signedIn: true });
});

test("activating without a store name creates no store", async () => {
  const deps = dependencies({ ...pending, storeName: null });
  expect(await activate(deps)).toEqual(activated);
  expect(deps.createStore).not.toHaveBeenCalled();
  expect(deps.countInvitations).not.toHaveBeenCalled();
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "not_requested", signedIn: true });
});

test("activating with a valid invitation creates no store", async () => {
  const deps = dependencies(pending, { countInvitations: async () => ok(1) });
  expect(await activate(deps)).toEqual(activated);
  expect(deps.createStore).not.toHaveBeenCalled();
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "invited", signedIn: true });
});

test("activating creates no store when the invitations cannot be read", async () => {
  const deps = dependencies(pending, { countInvitations: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
  expect(await activate(deps)).toEqual(activated);
  expect(deps.createStore).not.toHaveBeenCalled();
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "invitations_unavailable", signedIn: true });
});

test("activating stays done when the store cannot be created", async () => {
  const deps = dependencies(pending, { createStore: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
  expect(await activate(deps)).toEqual(activated);
  expect(deps.writes.activate).toHaveBeenCalledOnce();
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "failed", signedIn: true });
});

test("activating answers already_active when the sign-in fails", async () => {
  const deps = dependencies(pending, { signIn: async () => err({ code: "SIGN_IN_FAILED", message: "no" }) });
  expect(await activate(deps)).toEqual({ success: true, data: { status: "already_active" } });
  expect(deps.reportActivated).toHaveBeenCalledWith({ userId, store: "created", signedIn: false });
});

test("activating an account without a name refuses a blank one and reports a short password with it", async () => {
  const deps = dependencies({ ...pending, name: "" });
  expect(await activate(deps, "short", "   ")).toMatchObject({ success: false, error: { code: "INVALID_INPUT", fields: ["name", "password"] } });
  expect(await activate(deps)).toMatchObject({ success: false, error: { fields: ["name"] } });
  expect(deps.writes.activate).not.toHaveBeenCalled();
  expect((await activate(deps, "secret-password", "  Rosa Díaz ")).success).toBe(true);
  expect(deps.writes.activate).toHaveBeenCalledWith({ passwordHash: "hashed", name: "Rosa Díaz" });
});

test("an unusable link is answered without hashing the password", async () => {
  const cases: readonly [ActivationRecord | null, string][] = [[null, "unusable"], [{ ...pending, expiresAt: now }, "unusable"],
    [{ ...pending, secretHash: parseSecretHash("b".repeat(64)) }, "unusable"], [{ ...pending, emailVerified: true, hasPassword: true }, "already_active"]];
  for (const [record, status] of cases) {
    const deps = dependencies(record);
    expect(await activate(deps, "short")).toEqual({ success: true, data: { status } });
    expect(deps.hashPassword).not.toHaveBeenCalled();
  }
  const deps = dependencies();
  expect(await activateAccount({ token: "nonsense", password: "secret-password" }, deps)).toEqual({ success: true, data: { status: "unusable" } });
  expect(deps.findActivation).not.toHaveBeenCalled();
});

test("a link that stopped being usable while the password was hashed writes nothing", async () => {
  for (const [locked, status] of [[{ ...pending, secretHash: parseSecretHash("b".repeat(64)) }, "unusable"], [{ ...pending, emailVerified: true, hasPassword: true }, "already_active"]] as const) {
    const deps = dependencies();
    deps.withLockedActivation = ((_id, work) => work(locked, deps.writes)) as ActivateAccountDependencies<string>["withLockedActivation"];
    expect(await activate(deps)).toEqual({ success: true, data: { status } });
    expect(deps.writes.activate).not.toHaveBeenCalled();
    expect(deps.signIn).not.toHaveBeenCalled();
  }
});

test("a failed read is unavailable, never an unusable link", async () => {
  const down = async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await activate(dependencies(pending, { findActivation: down }))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(await checkActivationLink({ token }, { findActivation: down, hashSecret: () => hash, clock: () => now })).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("checking a link gives the email and whether the name is missing", async () => {
  const check = (record: ActivationRecord) => checkActivationLink({ token }, { findActivation: async () => ok(record), hashSecret: () => hash, clock: () => now });
  expect(await check(pending)).toEqual({ success: true, data: { state: "usable", email: "rosa@example.com", needsName: false } });
  expect(await check({ ...pending, name: "" })).toMatchObject({ data: { needsName: true } });
  // Verified by the registration email but without a password: the link still works.
  expect(await check({ ...pending, emailVerified: true })).toMatchObject({ data: { state: "usable" } });
});
