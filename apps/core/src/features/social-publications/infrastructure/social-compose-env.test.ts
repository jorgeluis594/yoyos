import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const compose = (file: string) => readFileSync(new URL(`../../../../../../${file}`, import.meta.url), "utf8");
const webService = (text: string) => text.slice(text.indexOf("\n  web:"), text.indexOf("\n  worker:") > 0 ? text.indexOf("\n  worker:") : undefined);
const workerService = (text: string) => text.slice(text.indexOf("\n  worker:"), text.indexOf("\nvolumes:"));
const lines = (service: string, names: readonly string[]) => service.split("\n").filter((line) => names.some((name) => line.trim().startsWith(`${name}:`))).map((line) => line.trim());

const both = ["TIKTOK_REDIRECT_URI", "TIKTOK_API_URL", "TIKTOK_TIMEOUT_MS", "TIKTOK_MIN_CALL_INTERVAL_MS", "SOCIAL_ACCOUNT_TOKEN_KEY", "SOCIAL_IMPORT_RETRIES", "SOCIAL_IMPORT_RETRY_DELAY_SECONDS"];
const webOnly = ["TIKTOK_AUTH_URL", "SOCIAL_CONNECT_REQUEST_SECONDS"];
const workerOnly = ["SOCIAL_IMPORT_CRON"];
const secrets = ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"];

test("compose files declare the TikTok and social account variables for web and worker without blanking env_file secrets", () => {
  const prod = compose("compose.prod.yaml");
  const dev = compose("compose.yaml");
  for (const [file, text] of [["compose.yaml", dev], ["compose.prod.yaml", prod]] as const) {
    for (const name of both) {
      expect(lines(webService(text), [name]), `${file} web ${name}`).toHaveLength(1);
      expect(lines(workerService(text), [name]), `${file} worker ${name}`).toHaveLength(1);
    }
    for (const name of webOnly) expect(lines(webService(text), [name]), `${file} web ${name}`).toHaveLength(1);
    for (const name of workerOnly) expect(lines(workerService(text), [name]), `${file} worker ${name}`).toHaveLength(1);
  }
  // The client key and secret come from env_file in development: listing them would blank the value with an empty default.
  expect(lines(dev, secrets)).toEqual([]);
  // Production lists them with an empty default (Coolify stores `:?` text literally).
  for (const service of [webService(prod), workerService(prod)]) {
    expect(lines(service, secrets)).toEqual(["TIKTOK_CLIENT_KEY: ${TIKTOK_CLIENT_KEY:-}", "TIKTOK_CLIENT_SECRET: ${TIKTOK_CLIENT_SECRET:-}"]);
  }
});

test("web and worker carry the same defaults for the shared social variables in both compose files", () => {
  for (const file of ["compose.yaml", "compose.prod.yaml"]) {
    expect(lines(workerService(compose(file)), both), file).toEqual(lines(webService(compose(file)), both));
  }
});

test("production defaults are TikTok's redirect, hosts and the design's initial values, and the key defaults empty", () => {
  const web = webService(compose("compose.prod.yaml"));
  expect(web).toContain("TIKTOK_REDIRECT_URI: ${TIKTOK_REDIRECT_URI:-https://app.yoyos.lat/tiktok/callback}");
  expect(web).toContain("TIKTOK_AUTH_URL: ${TIKTOK_AUTH_URL:-https://www.tiktok.com/v2/auth/authorize/}");
  expect(web).toContain("TIKTOK_API_URL: ${TIKTOK_API_URL:-https://open.tiktokapis.com}");
  expect(web).toContain("TIKTOK_TIMEOUT_MS: ${TIKTOK_TIMEOUT_MS:-10000}");
  expect(web).toContain("TIKTOK_MIN_CALL_INTERVAL_MS: ${TIKTOK_MIN_CALL_INTERVAL_MS:-250}");
  expect(web).toContain("SOCIAL_ACCOUNT_TOKEN_KEY: ${SOCIAL_ACCOUNT_TOKEN_KEY:-}");
  expect(web).toContain("SOCIAL_CONNECT_REQUEST_SECONDS: ${SOCIAL_CONNECT_REQUEST_SECONDS:-600}");
  expect(workerService(compose("compose.prod.yaml"))).toContain("SOCIAL_IMPORT_CRON: ${SOCIAL_IMPORT_CRON:-0 6 * * *}");
  expect(web).toContain("SOCIAL_IMPORT_RETRIES: ${SOCIAL_IMPORT_RETRIES:-3}");
  expect(web).toContain("SOCIAL_IMPORT_RETRY_DELAY_SECONDS: ${SOCIAL_IMPORT_RETRY_DELAY_SECONDS:-1200}");
});

test(".env.example documents every variable, with the client key and secret empty", () => {
  const example = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
  for (const name of [...both, ...webOnly, ...workerOnly]) expect(example, name).toMatch(new RegExp(`^#? ?${name}=`, "m"));
  expect(example).toMatch(/^TIKTOK_CLIENT_KEY=$/m);
  expect(example).toMatch(/^TIKTOK_CLIENT_SECRET=$/m);
});
