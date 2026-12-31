import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { readMessagingConnection } from "./read-messaging-connection";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1" };

test("no stored row is not connected", async () => {
  expect(await readMessagingConnection(access, { findConnectionView: async () => ok(null), log: vi.fn() })).toEqual(ok({ kind: "not_connected" }));
});

test("a failed read is never reported as not connected", async () => {
  const log = vi.fn();
  const failure = { code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const;
  expect(await readMessagingConnection(access, { findConnectionView: async () => err(failure), log })).toEqual(err(failure));
  expect(log).toHaveBeenCalledWith("error", "messaging_connection_read_failed", { ...access, errorCode: "PERSISTENCE_UNAVAILABLE" });
});
