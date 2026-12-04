import { expect, test } from "vitest";
import { configuredSocialNetwork } from "@core/src/features/social-publications/infrastructure/social-network";

test("without credentials every operation answers unconfigured", async () => {
  const network = configuredSocialNetwork({});
  const signal = new AbortController().signal;
  const unconfigured = { success: false, error: { code: "SOCIAL_NETWORK_UNCONFIGURED" } };
  expect(network.authorizationUrl("state")).toMatchObject(unconfigured);
  expect(await network.exchangeCode("code")).toMatchObject(unconfigured);
  expect(await network.refreshAccess("token", signal)).toMatchObject(unconfigured);
  expect(await network.readProfile("token")).toMatchObject(unconfigured);
  expect(await network.listVideos("token", null, signal)).toMatchObject(unconfigured);
  expect(await network.revokeAccess("token")).toMatchObject(unconfigured);
});
