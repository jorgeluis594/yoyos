import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";
import { cutMessagingConnection, type CutMessagingConnectionDependencies } from "@core/src/features/messaging-connection/application/cut-messaging-connection";

const holder = { companyId: "company-1" as CompanyId, connectionId: "connection-1" as MessagingConnectionId };
const cut = { externalAccountId: "900100200", cutAt: new Date("2027-01-14T15:00:00Z") };
const unavailable = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });

function dependencies(overrides: Partial<CutMessagingConnectionDependencies> = {}) {
  return {
    findHolders: vi.fn<CutMessagingConnectionDependencies["findHolders"]>(async () => ok([holder])),
    isFeatureOn: vi.fn<CutMessagingConnectionDependencies["isFeatureOn"]>(async () => ok(true)),
    markCut: vi.fn<CutMessagingConnectionDependencies["markCut"]>(async () => ok(true)),
    log: vi.fn<CutMessagingConnectionDependencies["log"]>(),
    ...overrides,
  };
}

test("a proven cut marks each connected company and logs it", async () => {
  const deps = dependencies();
  expect(await cutMessagingConnection(cut, deps)).toEqual(ok({ cut: 1 }));
  expect(deps.markCut).toHaveBeenCalledWith(holder, cut.cutAt);
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_cut", holder);
});

test("a cut skips a company whose feature is off and says so in the log", async () => {
  const deps = dependencies({ isFeatureOn: vi.fn(async () => ok(false)) });
  expect(await cutMessagingConnection(cut, deps)).toEqual(ok({ cut: 0 }));
  expect(deps.markCut).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_cut_skipped", { ...holder, reason: "feature_off" });
});

test("a cut of an account nobody has connected succeeds and is logged", async () => {
  const deps = dependencies({ findHolders: vi.fn(async () => ok([])) });
  expect(await cutMessagingConnection(cut, deps)).toEqual(ok({ cut: 0 }));
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_cut_skipped", { reason: "no_connection" });
});

test("a cut that changes nothing is logged as not applied", async () => {
  const deps = dependencies({ markCut: vi.fn(async () => ok(false)) });
  expect(await cutMessagingConnection(cut, deps)).toEqual(ok({ cut: 0 }));
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_cut_skipped", { ...holder, reason: "not_applied" });
});

test.each([
  ["find_holders", { findHolders: async () => unavailable }, {}],
  ["feature", { isFeatureOn: async () => unavailable }, holder],
  ["mark_cut", { markCut: async () => unavailable }, holder],
] as const)("a cut that cannot be saved is reported as a failure so it is retried (%s)", async (stage, overrides, ids) => {
  const deps = dependencies(overrides);
  expect(await cutMessagingConnection(cut, deps)).toEqual(unavailable);
  expect(deps.log).toHaveBeenCalledWith("error", "messaging_connection_cut_failed", { ...ids, stage, errorCode: "PERSISTENCE_UNAVAILABLE" });
});

test.each([
  ["feature", () => ({ isFeatureOn: vi.fn<CutMessagingConnectionDependencies["isFeatureOn"]>(async () => ok(true)).mockResolvedValueOnce(unavailable) })],
  ["mark_cut", () => ({ markCut: vi.fn<CutMessagingConnectionDependencies["markCut"]>(async () => ok(true)).mockResolvedValueOnce(unavailable) })],
] as const)("a company that fails at %s does not stop the cuts of the others and the notice is still a failure", async (stage, failingOnce) => {
  const second = { companyId: "company-2" as CompanyId, connectionId: "connection-2" as MessagingConnectionId };
  const deps = dependencies({ findHolders: vi.fn(async () => ok([holder, second])), ...failingOnce() });
  expect(await cutMessagingConnection(cut, deps)).toEqual(unavailable);
  expect(deps.markCut).toHaveBeenLastCalledWith(second, cut.cutAt);
  expect(deps.log).toHaveBeenCalledWith("error", "messaging_connection_cut_failed", { ...holder, stage, errorCode: "PERSISTENCE_UNAVAILABLE" });
  expect(deps.log).toHaveBeenCalledWith("info", "messaging_connection_cut", second);
});
