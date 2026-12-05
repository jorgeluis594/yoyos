import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId, SocialAccountConnectionView } from "@core/src/features/social-publications/domain/social-account-connection";
import { readSocialAccountConnection } from "./read-social-account-connection";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1" };
const view: SocialAccountConnectionView = {
  id: "22222222-2222-4222-8222-222222222222" as SocialAccountConnectionId, channel: "tiktok", displayName: "Kira Store", status: "connected",
  firstImportCompletedAt: new Date("2026-12-04T15:00:00Z"), lastImportSucceededAt: new Date("2026-12-04T15:00:00Z"), lastImportFailedAt: null,
};

test("reading maps the stored row to its connection state", async () => {
  const log = vi.fn();
  expect(await readSocialAccountConnection({ channel: "tiktok" }, access, { findConnectionView: async () => ok(view), log }))
    .toEqual(ok({ kind: "connected", displayName: "Kira Store", import: { kind: "updated", at: view.lastImportSucceededAt } }));
  expect(await readSocialAccountConnection({ channel: "tiktok" }, access, { findConnectionView: async () => ok(null), log })).toEqual(ok({ kind: "not_connected" }));
});

test("reading answers the failure and logs it once", async () => {
  const log = vi.fn();
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" } as const);
  expect(await readSocialAccountConnection({ channel: "tiktok" }, access, { findConnectionView: async () => failure, log })).toEqual(failure);
  expect(log).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith("error", "social_account_connection_read_failed", { companyId: access.companyId, userId: "user-1", errorCode: "PERSISTENCE_UNAVAILABLE" });
});
