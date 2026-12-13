import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { readSocialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";

test("the defaults are the design's initial values and a missing key is reported", () => {
  expect(readSocialAccountEnv({})).toEqual({ tokenKey: null, keyProblem: "missing", connectRequestSeconds: 600, import: { cron: "0 6 * * *", retries: 3, retryDelaySeconds: 1200 } });
});

test("a base64 key of 32 bytes is accepted and any other length leaves it unconfigured", () => {
  const key = randomBytes(32);
  expect(readSocialAccountEnv({ SOCIAL_ACCOUNT_TOKEN_KEY: key.toString("base64") })).toMatchObject({ tokenKey: key, keyProblem: null });
  expect(readSocialAccountEnv({ SOCIAL_ACCOUNT_TOKEN_KEY: randomBytes(16).toString("base64") })).toMatchObject({ tokenKey: null, keyProblem: "wrong_length" });
});

test("the import and request settings are adjustable and a malformed number fails at startup", () => {
  expect(readSocialAccountEnv({ SOCIAL_IMPORT_CRON: "0 5 * * *", SOCIAL_IMPORT_RETRIES: "1", SOCIAL_IMPORT_RETRY_DELAY_SECONDS: "60", SOCIAL_CONNECT_REQUEST_SECONDS: "300" }))
    .toMatchObject({ connectRequestSeconds: 300, import: { cron: "0 5 * * *", retries: 1, retryDelaySeconds: 60 } });
  expect(() => readSocialAccountEnv({ SOCIAL_IMPORT_RETRIES: "many" })).toThrow();
});
