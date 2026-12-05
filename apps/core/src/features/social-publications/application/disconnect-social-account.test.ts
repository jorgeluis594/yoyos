import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import { disconnectSocialAccount, type DisconnectSocialAccountDependencies } from "./disconnect-social-account";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1" };
const connectionId = "22222222-2222-4222-8222-222222222222" as SocialAccountConnectionId;

function setup(deleted: Awaited<ReturnType<DisconnectSocialAccountDependencies["deleteConnection"]>>) {
  const deps = {
    transaction: vi.fn(async (_company: unknown, work: () => Promise<never>) => work()),
    deleteConnection: vi.fn(async () => deleted),
    log: vi.fn(),
  };
  return deps as unknown as typeof deps & DisconnectSocialAccountDependencies;
}

test("disconnecting deletes the connection and calls nothing at the network", async () => {
  const deps = setup(ok(connectionId));
  expect(await disconnectSocialAccount({ channel: "tiktok" }, access, deps)).toEqual(ok({ disconnected: true }));
  expect(deps.deleteConnection).toHaveBeenCalledWith("tiktok");
  expect(deps.log).toHaveBeenCalledWith("info", "social_account_disconnected", { companyId: access.companyId, userId: "user-1", connectionId, channel: "tiktok" });
});

test("disconnecting with nothing connected succeeds", async () => {
  const deps = setup(ok(null));
  expect(await disconnectSocialAccount({ channel: "tiktok" }, access, deps)).toEqual(ok({ disconnected: false }));
  expect(deps.log).not.toHaveBeenCalledWith("info", "social_account_disconnected", expect.anything());
});

test("disconnecting answers persistence unavailable when the delete fails", async () => {
  const deps = setup(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  expect(await disconnectSocialAccount({ channel: "tiktok" }, access, deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(deps.log).toHaveBeenCalledWith("error", "social_account_disconnect_failed", { companyId: access.companyId, userId: "user-1", channel: "tiktok", errorCode: "PERSISTENCE_UNAVAILABLE" });
});
