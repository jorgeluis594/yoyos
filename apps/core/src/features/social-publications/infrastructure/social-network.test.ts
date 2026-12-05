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

test("the TikTok adapter is used only when client key and secret are set", () => {
  const configured = { TIKTOK_CLIENT_KEY: "key", TIKTOK_CLIENT_SECRET: "secret" };
  expect(configuredSocialNetwork(configured).authorizationUrl("s")).toMatchObject({ success: true });
  expect(configuredSocialNetwork({ TIKTOK_CLIENT_KEY: "key" }).authorizationUrl("s")).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNCONFIGURED" } });
  expect(configuredSocialNetwork({ TIKTOK_CLIENT_SECRET: "secret" }).authorizationUrl("s")).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNCONFIGURED" } });
  expect(configuredSocialNetwork({ ...configured, TIKTOK_CLIENT_SECRET: "" }).authorizationUrl("s")).toMatchObject({ success: false });
});
