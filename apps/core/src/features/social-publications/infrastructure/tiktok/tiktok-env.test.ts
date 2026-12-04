import { expect, test } from "vitest";
import { readTikTokEnv } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-env";

test("the defaults are TikTok's hosts, the registered redirect URI, 10 s and 250 ms", () => {
  expect(readTikTokEnv({})).toEqual({
    clientKey: null, clientSecret: null, redirectUri: "https://app.yoyos.lat/tiktok/callback",
    authUrl: "https://www.tiktok.com/v2/auth/authorize/", apiUrl: "https://open.tiktokapis.com", timeoutMs: 10_000, minCallIntervalMs: 250,
  });
});

test("empty values count as unset and the API base loses its trailing slash", () => {
  const env = readTikTokEnv({ TIKTOK_CLIENT_KEY: "", TIKTOK_CLIENT_SECRET: "secret", TIKTOK_API_URL: "http://127.0.0.1:4900/", TIKTOK_MIN_CALL_INTERVAL_MS: "" });
  expect(env).toMatchObject({ clientKey: null, clientSecret: "secret", apiUrl: "http://127.0.0.1:4900", minCallIntervalMs: 250 });
});

test("a malformed number or URL throws at startup", () => {
  expect(() => readTikTokEnv({ TIKTOK_TIMEOUT_MS: "soon" })).toThrow();
  expect(() => readTikTokEnv({ TIKTOK_REDIRECT_URI: "not a url" })).toThrow();
});
