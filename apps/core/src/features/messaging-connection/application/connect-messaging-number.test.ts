import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { MessagingConnectionId, PhoneNumber, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import { connectMessagingNumber, type ConnectMessagingNumberDependencies, type NumberMarkId } from "./connect-messaging-number";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1" };
const input = { code: "signup-code-secret", externalAccountId: "900100200", externalNumberId: "700800900" };
const now = new Date("2026-12-30T15:00:00.000Z");
const connectionId = "22222222-2222-4222-8222-222222222222" as MessagingConnectionId;
const phoneNumber = "+51900000100" as PhoneNumber;
const markId = "33333333-3333-4333-8333-333333333333" as NumberMarkId;
const sealed = new Uint8Array([1, 2, 3]) as SealedAccess;
const unavailable = { code: "PROVIDER_UNAVAILABLE", message: "down", providerErrorCode: "2" } as const;

function setup(overrides: Partial<ConnectMessagingNumberDependencies> = {}) {
  return {
    clock: () => now,
    newId: () => connectionId,
    exchangeCode: vi.fn<ConnectMessagingNumberDependencies["exchangeCode"]>(async () => ok({ accessToken: "access-token-secret", accessExpiresAt: null })),
    readNumber: vi.fn<ConnectMessagingNumberDependencies["readNumber"]>(async () => ok({ phoneNumber, usedInBusinessApp: true })),
    sealAccess: vi.fn<ConnectMessagingNumberDependencies["sealAccess"]>(() => ok(sealed)),
    subscribeToNotices: vi.fn<ConnectMessagingNumberDependencies["subscribeToNotices"]>(async () => ok(null)),
    readAccountTimeZone: vi.fn<ConnectMessagingNumberDependencies["readAccountTimeZone"]>(async () => ok("America/Lima")),
    transaction: ((_company, work) => work()) as ConnectMessagingNumberDependencies["transaction"],
    saveConnection: vi.fn<ConnectMessagingNumberDependencies["saveConnection"]>(async () => ok(null)),
    markConnecting: vi.fn<ConnectMessagingNumberDependencies["markConnecting"]>(async () => ok(markId)),
    clearConnecting: vi.fn<ConnectMessagingNumberDependencies["clearConnecting"]>(async () => ok(null)),
    ...overrides,
    log: vi.fn<ConnectMessagingNumberDependencies["log"]>(),
  };
}

test("connects the number and saves its access sealed", async () => {
  const deps = setup();
  expect(await connectMessagingNumber(input, access, deps)).toEqual(ok({ connectionId, phoneNumber, connectedAt: now }));
  expect(deps.exchangeCode).toHaveBeenCalledWith("signup-code-secret");
  expect(deps.subscribeToNotices).toHaveBeenCalledWith({ externalAccountId: "900100200", accessToken: "access-token-secret" });
  expect(deps.saveConnection).toHaveBeenCalledWith({ id: connectionId, phoneNumber, externalAccountId: "900100200", externalNumberId: "700800900", access: sealed, connectedAt: now, timeZone: "America/Lima" }, expect.any(String));
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_connected", { ...access, connectionId, accessExpires: false, durationMs: 0 });
});

test.each([
  ["exchange", { exchangeCode: async () => err(unavailable) }],
  ["number", { readNumber: async () => err(unavailable) }],
  ["seal", { sealAccess: () => err({ code: "TOKEN_SEAL_UNAVAILABLE" as const, message: "no key" }) }],
  ["subscribe", { subscribeToNotices: async () => err(unavailable) }],
] satisfies [string, Partial<ConnectMessagingNumberDependencies>][])("keeps the previous state when the provider fails at any step before saving: %s", async (stage, override) => {
  const deps = setup(override);
  expect((await connectMessagingNumber(input, access, deps)).success).toBe(false);
  expect(deps.saveConnection).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("error", "messaging_connection_connect_failed", expect.objectContaining({ ...access, stage }));
});

test("connects without the account's time zone when the provider does not tell it", async () => {
  const deps = setup({ readAccountTimeZone: async () => err(unavailable) });
  expect((await connectMessagingNumber(input, access, deps)).success).toBe(true);
  expect(deps.saveConnection).toHaveBeenCalledWith(expect.objectContaining({ timeZone: null }), expect.any(String));
});

test("keeps the country's time zone when the provider names none Yoyos knows, so it is not asked again", async () => {
  const deps = setup({ readAccountTimeZone: async () => ok(null) });
  expect((await connectMessagingNumber(input, access, deps)).success).toBe(true);
  expect(deps.saveConnection).toHaveBeenCalledWith(expect.objectContaining({ timeZone: "America/Lima" }), expect.any(String));
});

test("reports a save that fails at the persist stage", async () => {
  const deps = setup({ saveConnection: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
  expect(await connectMessagingNumber(input, access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(deps.log).toHaveBeenCalledWith("error", "messaging_connection_connect_failed", expect.objectContaining({ stage: "persist" }));
});

test("does not subscribe to notices when the access cannot be sealed", async () => {
  const deps = setup({ sealAccess: () => err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "no key" }) });
  await connectMessagingNumber(input, access, deps);
  expect(deps.subscribeToNotices).not.toHaveBeenCalled();
});

test.each([
  ["not in the account", null],
  ["not used in the business app", { phoneNumber, usedInBusinessApp: false }],
])("refuses a number that is not in the account or is not used in the business app: %s", async (_name, number) => {
  const deps = setup({ readNumber: async () => ok(number) });
  expect(await connectMessagingNumber(input, access, deps)).toMatchObject({ success: false, error: { code: "NUMBER_NOT_ELIGIBLE" } });
  expect(deps.subscribeToNotices).not.toHaveBeenCalled();
  expect(deps.saveConnection).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_rejected", { ...access, reason: "number_not_eligible" });
});

test("says the number is taken when another company holds it", async () => {
  const deps = setup({ saveConnection: async () => err({ code: "NUMBER_TAKEN", message: "taken" }) });
  expect(await connectMessagingNumber(input, access, deps)).toMatchObject({ success: false, error: { code: "NUMBER_TAKEN" } });
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_rejected", { ...access, reason: "number_taken" });
});

test("logs of a failed connection carry neither the code nor the access", async () => {
  for (const override of [{ subscribeToNotices: async () => err(unavailable) }, { saveConnection: async () => err({ code: "NUMBER_TAKEN" as const, message: "taken" }) }, {}]) {
    const deps = setup(override);
    await connectMessagingNumber(input, access, deps);
    const logged = JSON.stringify(deps.log.mock.calls);
    for (const secret of ["signup-code-secret", "access-token-secret", phoneNumber, "900100200", "700800900"]) expect(logged).not.toContain(secret);
  }
});

test("marks the number as being connected before calling the provider, and removes the mark only when it fails", async () => {
  const connected = setup();
  await connectMessagingNumber(input, access, connected);
  expect(connected.markConnecting).toHaveBeenCalledWith({ externalNumberId: "700800900", at: now });
  expect(vi.mocked(connected.markConnecting).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(connected.exchangeCode).mock.invocationCallOrder[0]);
  expect(connected.clearConnecting).not.toHaveBeenCalled();

  const refused = setup({ subscribeToNotices: async () => err(unavailable) });
  await connectMessagingNumber(input, access, refused);
  expect(refused.clearConnecting).toHaveBeenCalledWith(markId);

  const thrown = setup({ saveConnection: async () => { throw new Error("boom"); } });
  await expect(connectMessagingNumber(input, access, thrown)).rejects.toThrow("boom");
  expect(thrown.clearConnecting).toHaveBeenCalledWith(markId);
});

test("does not call the provider when the mark cannot be written", async () => {
  const deps = setup({ markConnecting: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
  expect(await connectMessagingNumber(input, access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(deps.exchangeCode).not.toHaveBeenCalled();
});
