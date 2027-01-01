import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { receiveProviderNotice, type ReceiveProviderNoticeDependencies } from "@core/src/features/messaging-connection/application/receive-provider-notice";
import type { MessageStatus } from "@core/src/features/messaging-connection/domain/message-status";

const companyId = "7c0f3a7e-2f0f-4a4b-9d0f-1b1f5d0a1c11" as CompanyId;
const now = new Date("2026-12-31T12:00:00.000Z");
const status: MessageStatus = { kind: "delivered", externalNumberId: "700800900", externalMessageId: "wamid.1", reference: "reply-1", at: now } as MessageStatus;

const setup = (over: Partial<ReceiveProviderNoticeDependencies> = {}) => ({
  findNumberHolding: async () => ok({ rows: [{ companyId, connectionId: "c", status: "connected" as const, phoneNumber: "+51900000100", connectedAt: new Date(0), disconnectedAt: null }], marks: [] }),
  isFeatureOn: async () => ok(true),
  recordMessageStatus: vi.fn(async () => ok(null)),
  withTenant: <T,>(_: CompanyId, work: () => Promise<T>) => work(),
  log: vi.fn(),
  now: () => now,
  ...over,
}) as unknown as ReceiveProviderNoticeDependencies;
const deliver = (deps: ReceiveProviderNoticeDependencies) => receiveProviderNotice({ groups: [], statuses: [status], answeredSyncs: [], unsupported: 0 }, deps);

test("a status that no business holds the number for is dropped and logged", async () => {
  const deps = setup({ findNumberHolding: async () => ok({ rows: [], marks: [] }) });
  expect((await deliver(deps)).success).toBe(true);
  expect(deps.recordMessageStatus).not.toHaveBeenCalled();
  expect(deps.log).toHaveBeenCalledWith("info", "provider_status_dropped", expect.objectContaining({ status: "delivered", reference: "reply-1" }));
});

test("a status that overtakes the end of its send is asked again without reporting an error", async () => {
  const deps = setup({ recordMessageStatus: async () => err({ code: "MESSAGE_NOT_SETTLED", message: "Not yet" }) });
  expect((await deliver(deps)).success).toBe(false);
  expect(deps.log).toHaveBeenCalledWith("info", "provider_messages_retry_requested", { count: 1 });
  expect(deps.log).not.toHaveBeenCalledWith("error", expect.anything(), expect.anything());
});
