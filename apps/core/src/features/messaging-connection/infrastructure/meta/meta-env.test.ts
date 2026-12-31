import { expect, test } from "vitest";
import { readMessagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import { readMetaEnv } from "./meta-env";

const key = Buffer.alloc(32, 7).toString("base64");

test("reads the Meta variables, treats empty ones as missing and refuses a malformed one", () => {
  const empty = { META_APP_ID: "", META_SIGNUP_CONFIGURATION_ID: "", META_APP_SECRET: "", META_NOTICE_VERIFY_TOKEN: "", META_API_URL: "", META_API_VERSION: "", META_TIMEOUT_MS: "" };
  expect(readMetaEnv(empty)).toEqual({ appId: null, signupConfigurationId: null, appSecret: null, noticeVerifyToken: null, apiUrl: "https://graph.facebook.com", apiVersion: "v27.0", timeoutMs: 10_000 });
  expect(readMetaEnv({ META_APP_ID: "123", META_SIGNUP_CONFIGURATION_ID: "456", META_APP_SECRET: "secret", META_NOTICE_VERIFY_TOKEN: "verify", META_API_URL: "http://127.0.0.1:1/", META_API_VERSION: "v28.0", META_TIMEOUT_MS: "500" }))
    .toEqual({ appId: "123", signupConfigurationId: "456", appSecret: "secret", noticeVerifyToken: "verify", apiUrl: "http://127.0.0.1:1", apiVersion: "v28.0", timeoutMs: 500 });
  for (const malformed of [{ META_APP_ID: "abc" }, { META_API_URL: "graph" }, { META_API_VERSION: "27" }, { META_TIMEOUT_MS: "0" }]) expect(() => readMetaEnv(malformed)).toThrow();
  expect(readMessagingConnectionEnv({ MESSAGING_CONNECTION_TOKEN_KEY: "" })).toEqual({ tokenKey: null });
  expect(readMessagingConnectionEnv({ MESSAGING_CONNECTION_TOKEN_KEY: key }).tokenKey).toEqual(Buffer.alloc(32, 7));
  expect(() => readMessagingConnectionEnv({ MESSAGING_CONNECTION_TOKEN_KEY: "c2hvcnQ=" })).toThrow();
});
