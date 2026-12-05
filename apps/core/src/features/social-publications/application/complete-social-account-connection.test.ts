import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { ConnectRequest, GrantedAccess, SealedAccess, SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import { completeSocialAccountConnection, type CompleteSocialAccountConnectionDependencies, type CompleteSocialAccountConnectionInput } from "./complete-social-account-connection";

const companyId = "11111111-1111-4111-8111-111111111111" as CompanyId;
const access = { companyId, userId: "user-1" };
const now = new Date("2026-12-04T15:05:00.000Z");
const request: ConnectRequest = { state: "state-1", companyId, userId: "user-1", locale: "pt-BR", expiresAt: new Date("2026-12-04T15:10:00.000Z") };
const granted: GrantedAccess = { accessToken: "access", accessExpiresAt: new Date("2026-12-04T17:00:00.000Z"), refreshToken: "refresh", accountId: "open-1", scopes: ["user.info.basic", "video.list"] };
const input: CompleteSocialAccountConnectionInput = { requestCookie: "cookie", state: "state-1", code: "code-1", error: null };
const connectionId = "22222222-2222-4222-8222-222222222222" as SocialAccountConnectionId;

function setup(overrides: Partial<CompleteSocialAccountConnectionDependencies> = {}) {
  const deps = {
    openRequest: vi.fn(() => ok(request)),
    clock: () => now,
    exchangeCode: vi.fn(async () => ok(granted)),
    readProfile: vi.fn(async () => ok({ accountId: "open-1", displayName: "Kira Store" })),
    revokeAccess: vi.fn(async () => ok(undefined)),
    sealAccess: vi.fn(() => ok(new Uint8Array([1, 2, 3]) as SealedAccess)),
    newId: () => connectionId,
    transaction: vi.fn(async (_company: unknown, work: () => Promise<never>) => work()),
    saveConnection: vi.fn(async () => ok(null)),
    requestImport: vi.fn(async () => ok(undefined)),
    log: vi.fn(),
    ...overrides,
  } as unknown as CompleteSocialAccountConnectionDependencies & { saveConnection: ReturnType<typeof vi.fn>; requestImport: ReturnType<typeof vi.fn>; revokeAccess: ReturnType<typeof vi.fn>; exchangeCode: ReturnType<typeof vi.fn>; log: ReturnType<typeof vi.fn> };
  return deps;
}

test("completing saves a connected row with the sealed access and the display name, then requests the import", async () => {
  const deps = setup();
  const completion = await completeSocialAccountConnection(input, access, deps);
  expect(completion).toEqual({ outcome: ok({ connectionId, displayName: "Kira Store" }), locale: "pt-BR" });
  expect(deps.saveConnection).toHaveBeenCalledWith({ id: connectionId, channel: "tiktok", accountId: "open-1", displayName: "Kira Store", access: new Uint8Array([1, 2, 3]), connectedByUserId: "user-1", connectedAt: now });
  expect(deps.requestImport).toHaveBeenCalledWith({ companyId, connectionId });
  expect(deps.log).toHaveBeenCalledWith("info", "social_account_connected", expect.objectContaining({ companyId, userId: "user-1", connectionId, channel: "tiktok" }));
});

test("completing still succeeds when requesting the import fails", async () => {
  const deps = setup({ requestImport: vi.fn(async () => err({ code: "EVENT_BUS_UNAVAILABLE", message: "down" })) } as never);
  const completion = await completeSocialAccountConnection(input, access, deps);
  expect(completion.outcome.success).toBe(true);
  expect(deps.log).toHaveBeenCalledWith("error", "social_account_import_request_failed", expect.objectContaining({ connectionId, trigger: "connect", errorCode: "EVENT_BUS_UNAVAILABLE" }));
});

test.each([
  ["a request from another user", { ...request, userId: "user-2" }, input],
  ["a request from another company", { ...request, companyId: "99999999-9999-4999-8999-999999999999" as CompanyId }, input],
  ["an expired request", { ...request, expiresAt: new Date("2026-12-04T15:04:59.000Z") }, input],
  ["a different state", request, { ...input, state: "other" }],
  ["a missing state", request, { ...input, state: null }],
  ["a missing code", request, { ...input, code: null }],
])("completing with %s answers expired and stores nothing", async (_name, opened, query) => {
  const deps = setup({ openRequest: vi.fn(() => ok(opened)) } as never);
  const completion = await completeSocialAccountConnection(query, access, deps);
  expect(completion.outcome).toMatchObject({ success: false, error: { code: "CONNECT_REQUEST_EXPIRED" } });
  expect(deps.exchangeCode).not.toHaveBeenCalled();
  expect(deps.saveConnection).not.toHaveBeenCalled();
});

test("completing without a cookie or with an unreadable one answers expired with no locale", async () => {
  const missing = await completeSocialAccountConnection({ ...input, requestCookie: null }, access, setup());
  expect(missing).toEqual({ outcome: err(expect.objectContaining({ code: "CONNECT_REQUEST_EXPIRED" })), locale: null });
  const unreadable = await completeSocialAccountConnection(input, access, setup({ openRequest: () => err({ code: "REQUEST_UNREADABLE", message: "x" }) }));
  expect(unreadable.outcome).toMatchObject({ success: false, error: { code: "CONNECT_REQUEST_EXPIRED" } });
  expect(unreadable.locale).toBeNull();
});

test("completing with an error from the network answers cancelled and stores nothing", async () => {
  const deps = setup();
  const completion = await completeSocialAccountConnection({ ...input, error: "access_denied", code: null }, access, deps);
  expect(completion).toMatchObject({ outcome: { success: false, error: { code: "CONNECTION_CANCELLED" } }, locale: "pt-BR" });
  expect(deps.exchangeCode).not.toHaveBeenCalled();
  expect(deps.saveConnection).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("info", "social_account_connect_rejected", expect.objectContaining({ reason: "cancelled" }));
});

test("completing with granted scopes lacking the videos permission answers permission missing, stores nothing and revokes the access", async () => {
  const deps = setup({ exchangeCode: vi.fn(async () => ok({ ...granted, scopes: ["user.info.basic"] })) } as never);
  const completion = await completeSocialAccountConnection(input, access, deps);
  expect(completion.outcome).toMatchObject({ success: false, error: { code: "VIDEOS_PERMISSION_MISSING" } });
  expect(deps.revokeAccess).toHaveBeenCalledWith("access");
  expect(deps.saveConnection).not.toHaveBeenCalled();
});

test("a failed revoke on the permission missing path is logged and does not change the answer", async () => {
  const deps = setup({ exchangeCode: vi.fn(async () => ok({ ...granted, scopes: [] })), revokeAccess: vi.fn(async () => err({ code: "SOCIAL_NETWORK_UNAVAILABLE", message: "down", providerErrorCode: "x" })) } as never);
  const completion = await completeSocialAccountConnection(input, access, deps);
  expect(completion.outcome).toMatchObject({ success: false, error: { code: "VIDEOS_PERMISSION_MISSING" } });
  expect(deps.log).toHaveBeenCalledWith("warn", "social_account_access_revoke_failed", expect.objectContaining({ errorCode: "SOCIAL_NETWORK_UNAVAILABLE" }));
});

test("completing when the exchange fails answers could not finish and stores nothing", async () => {
  const failure = { code: "SOCIAL_NETWORK_UNAVAILABLE", message: "down", providerErrorCode: "server_error" } as const;
  const deps = setup({ exchangeCode: vi.fn(async () => err(failure)) } as never);
  const completion = await completeSocialAccountConnection(input, access, deps);
  expect(completion.outcome).toEqual(err(failure));
  expect(deps.saveConnection).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("error", "social_account_connect_failed", expect.objectContaining({ stage: "exchange", errorCode: "SOCIAL_NETWORK_UNAVAILABLE", providerErrorCode: "server_error" }));
});

test("completing when the profile cannot be read, the seal is unavailable or the save fails stores nothing and logs its stage", async () => {
  const profile = setup({ readProfile: vi.fn(async () => err({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "bad" })) } as never);
  expect((await completeSocialAccountConnection(input, access, profile)).outcome.success).toBe(false);
  expect(profile.log).toHaveBeenCalledWith("error", "social_account_connect_failed", expect.objectContaining({ stage: "profile" }));
  const seal = setup({ sealAccess: () => err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "no key" }) } as never);
  expect((await completeSocialAccountConnection(input, access, seal)).outcome).toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
  expect(seal.log).toHaveBeenCalledWith("error", "social_account_connect_failed", expect.objectContaining({ stage: "seal" }));
  const save = setup({ saveConnection: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" })) } as never);
  expect((await completeSocialAccountConnection(input, access, save)).outcome).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(save.log).toHaveBeenCalledWith("error", "social_account_connect_failed", expect.objectContaining({ stage: "persist" }));
  expect(save.requestImport).not.toHaveBeenCalled();
});
