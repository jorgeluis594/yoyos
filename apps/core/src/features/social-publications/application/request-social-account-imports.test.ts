import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import { requestSocialAccountImports, type ConnectedAccount, type RequestImportsDependencies } from "@core/src/features/social-publications/application/request-social-account-imports";

const account = (n: number): ConnectedAccount => ({ companyId: `${n}${n}111111-1111-4111-8111-111111111111` as CompanyId, connectionId: `${n}${n}222222-2222-4222-8222-222222222222` as SocialAccountConnectionId });
const now = new Date("2026-12-04T11:00:00Z");
const dayStart = new Date("2026-12-04T05:00:00Z");

function fakes(overrides: Partial<RequestImportsDependencies> = {}): RequestImportsDependencies {
  return {
    clock: () => now,
    dayStart: vi.fn(() => dayStart),
    listConnectedAccounts: vi.fn(async () => ok([account(1), account(2)])),
    requestImport: vi.fn(async () => ok(undefined)),
    log: vi.fn(),
    ...overrides,
  };
}

test("the daily run requests one import per connected account not imported since the start of the day in Lima, each inside that company's context, and fails retryably when a publication fails", async () => {
  const requestImport = vi.fn(async (a: ConnectedAccount) => a.companyId === account(2).companyId ? err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "down" }) : ok(undefined));
  const deps = fakes({ requestImport, listConnectedAccounts: vi.fn(async () => ok([account(1), account(2), account(3)])) });
  const result = await requestSocialAccountImports(deps);
  expect(deps.dayStart).toHaveBeenCalledWith(now);
  expect(deps.listConnectedAccounts).toHaveBeenCalledWith(dayStart);
  expect(requestImport.mock.calls.map(([a]) => a)).toEqual([account(1), account(2), account(3)]);
  expect(result).toMatchObject({ success: false, error: { retryable: true } });
  expect(vi.mocked(deps.log).mock.calls.filter(([, event]) => event === "social_account_import_request_failed")).toHaveLength(1);
  expect(vi.mocked(deps.log)).toHaveBeenCalledWith("info", "social_account_imports_requested", expect.objectContaining({ connections: 3, failed: 1 }));
});

test("the daily run succeeds when every publication succeeds", async () => {
  const deps = fakes();
  expect(await requestSocialAccountImports(deps)).toEqual(ok({ connections: 2, failed: 0 }));
});

test("a retried daily run does not re-import a store that already succeeded that day", async () => {
  const imported = new Set([account(1).connectionId]);
  const listConnectedAccounts = vi.fn(async (since: Date) => ok([account(1), account(2)].filter((a) => !imported.has(a.connectionId) && since.getTime() === dayStart.getTime())));
  const requestImport = vi.fn(async () => ok(undefined));
  await requestSocialAccountImports(fakes({ listConnectedAccounts, requestImport }));
  expect(requestImport).toHaveBeenCalledTimes(1);
  expect(requestImport).toHaveBeenCalledWith(account(2));
});

test("the daily run fails retryably when the accounts cannot be listed", async () => {
  const deps = fakes({ listConnectedAccounts: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
  expect(await requestSocialAccountImports(deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", retryable: true } });
  expect(deps.requestImport).not.toHaveBeenCalled();
});
