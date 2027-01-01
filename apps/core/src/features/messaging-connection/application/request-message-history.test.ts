import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { MessagingConnectionId, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import { requestMessageHistory, type ClaimedHistoryRequest, type RequestMessageHistoryDependencies } from "./request-message-history";

const holder = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, connectionId: "22222222-2222-4222-8222-222222222222" as MessagingConnectionId };
const connectedAt = new Date("2026-12-30T15:00:00.000Z");
const after = (hours: number) => new Date(connectedAt.getTime() + hours * 60 * 60 * 1000);
const claimed: ClaimedHistoryRequest = { externalNumberId: "700800900", access: new Uint8Array([1]) as SealedAccess, connectedAt, contactsRequestedAt: null, historyRequestedAt: null };
const refused = err({ code: "PROVIDER_REJECTED" as const, message: "no", providerErrorCode: "100" });

function setup(now: Date, overrides: Partial<RequestMessageHistoryDependencies> = {}) {
  return {
    clock: () => now,
    listDue: async () => ok([holder]),
    inCompany: <T>(_company: CompanyId, work: () => Promise<T>) => work(),
    isFeatureOn: async () => ok(true),
    claim: async () => ok(claimed),
    openAccess: () => ok({ accessToken: "access-token-secret", accessExpiresAt: null }),
    requestContacts: vi.fn<RequestMessageHistoryDependencies["requestContacts"]>(async () => ok(null)),
    requestHistory: vi.fn<RequestMessageHistoryDependencies["requestHistory"]>(async () => ok(null)),
    markSyncAnswered: vi.fn<RequestMessageHistoryDependencies["markSyncAnswered"]>(async () => ok(true)),
    endRequest: vi.fn<RequestMessageHistoryDependencies["endRequest"]>(async () => ok(null)),
    ...overrides,
    log: vi.fn<RequestMessageHistoryDependencies["log"]>(),
  };
}
const run = (deps: RequestMessageHistoryDependencies) => requestMessageHistory(new AbortController().signal, deps);

test("the history request ends with an error after 24 hours", async () => {
  const retrying = setup(after(23), { requestContacts: async () => refused, requestHistory: async () => refused });
  await run(retrying);
  expect(retrying.endRequest).not.toHaveBeenCalled();
  expect(retrying.log.mock.calls.map(([level]) => level)).toEqual(["warn", "warn"]);

  const expired = setup(after(24));
  expect(await run(expired)).toEqual(ok(null));
  expect(expired.requestContacts).not.toHaveBeenCalled();
  expect(expired.endRequest).toHaveBeenCalledWith(holder.connectionId);
  expect(expired.log.mock.calls).toEqual([["error", "message_history_request_failed", { ...holder, kind: "contacts,history", errorCode: "REQUEST_EXPIRED" }]]);
});

test("asks only for what is still owed and marks only what was accepted, without logging the access", async () => {
  const deps = setup(after(1), { claim: async () => ok({ ...claimed, contactsRequestedAt: connectedAt }), requestHistory: async () => refused });
  await run(deps);
  expect(deps.requestContacts).not.toHaveBeenCalled();
  expect(deps.markSyncAnswered).not.toHaveBeenCalled();
  expect(JSON.stringify(deps.log.mock.calls)).not.toContain("access-token-secret");
});

test("a business without the feature is not claimed", async () => {
  const claim = vi.fn<RequestMessageHistoryDependencies["claim"]>(async () => ok(claimed));
  await run(setup(after(1), { isFeatureOn: async () => ok(false), claim }));
  expect(claim).not.toHaveBeenCalled();
});
