import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";


vi.mock("@core/src/shared/infrastructure/persistance", () => ({
  withinTransaction: vi.fn(), afterTransactionCommit: vi.fn(), requireNoActiveTransaction: () => undefined,
  withTenantIsolation: (_company: string, work: () => unknown) => work(), getCompanyId: () => "11111111-1111-4111-8111-111111111111", prisma: {},
}));
vi.mock("@core/src/features/social-publications/infrastructure/social-publication-repository", () => ({}));
vi.mock("@core/src/features/social-publications/infrastructure/social-account-connection-repository", () => ({}));
vi.mock("@core/src/features/social-publications/infrastructure/publication-weeks-read", () => ({}));

const access = { companyId: "11111111-1111-4111-8111-111111111111" as never, userId: "user-1" };
const key = Buffer.alloc(32, 7).toString("base64");
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); vi.restoreAllMocks(); });
beforeEach(() => { vi.spyOn(log, "error").mockImplementation(() => undefined); });

async function load(tokenKey: string | undefined) {
  vi.resetModules();
  vi.stubEnv("SOCIAL_ACCOUNT_TOKEN_KEY", tokenKey ?? "");
  return (await import("@core/src/features/social-publications/composition")).socialAccounts;
}

test("starting answers unconfigured without TikTok credentials, whatever the key", async () => {
  const accounts = await load(key);
  expect(accounts.start({ channel: "tiktok", locale: "es-PE" }, access)).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNCONFIGURED" } });
});

test("a social account token key that is not 32 bytes leaves connecting unconfigured", async () => {
  const accounts = await load(Buffer.alloc(16).toString("base64"));
  expect(accounts.start({ channel: "tiktok", locale: "es-PE" }, access)).toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
});

test("the request cookie lives as long as the configured request seconds", async () => {
  vi.stubEnv("SOCIAL_CONNECT_REQUEST_SECONDS", "120");
  expect((await load(key)).requestSeconds).toBe(120);
});
