import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import { recordSocialAccountImportFailure } from "@core/src/features/social-publications/application/record-social-account-import-failure";

const payload = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, connectionId: "22222222-2222-4222-8222-222222222222" as SocialAccountConnectionId };
const now = new Date("2026-12-04T11:00:00Z");

test("the dead letter records the failed import on the connection", async () => {
  const markImportFailed = vi.fn(async () => ok(null));
  const log = vi.fn();
  expect(await recordSocialAccountImportFailure(payload, { clock: () => now, markImportFailed, log })).toEqual(ok(null));
  expect(markImportFailed).toHaveBeenCalledWith(payload.connectionId, now);
  expect(log).toHaveBeenCalledWith("social_account_import_failed", expect.objectContaining({ companyId: payload.companyId, connectionId: payload.connectionId }));
});

test("the dead letter fails retryably when the failure cannot be written, so the key stays held", async () => {
  const markImportFailed = vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }));
  expect(await recordSocialAccountImportFailure(payload, { clock: () => now, markImportFailed, log: vi.fn() })).toMatchObject({ success: false, error: { retryable: true } });
});
