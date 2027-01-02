import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { factproVersionMismatch, readInvoicingEnabled, readInvoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";

test("reads a 32-byte base64 key and the Factpro URL", () => {
  const key = randomBytes(32);
  const read = readInvoicingEnv({ INVOICING_TOKEN_KEY: key.toString("base64"), FACTPRO_API_URL: "http://127.0.0.1:9/api/v3" });
  expect(read.tokenKey?.equals(key)).toBe(true);
  expect(read.keyProblem).toBeNull();
  expect(read.factproApiUrl).toBe("http://127.0.0.1:9/api/v3");
});

test("reports a missing key and a key of another length without keeping it", () => {
  expect(readInvoicingEnv({})).toMatchObject({ tokenKey: null, keyProblem: "missing", factproApiUrl: null });
  expect(readInvoicingEnv({ INVOICING_TOKEN_KEY: "" }).keyProblem).toBe("missing");
  const short = readInvoicingEnv({ INVOICING_TOKEN_KEY: randomBytes(16).toString("base64") });
  expect(short).toMatchObject({ tokenKey: null, keyProblem: "wrong_length" });
});

test("gives every limit its initial value and lets the environment change it", () => {
  expect(readInvoicingEnv({}).limits).toMatchObject({ sendTimeoutMs: 22_000, lookupTimeoutMs: 10_000, xmlFetchTimeoutMs: 5_000,
    probeTimeoutMs: 3_000, notFoundGraceSeconds: 600, claimLeaseSeconds: 120, overdueAfterSeconds: 86_400,
    delivery: { fastSeconds: 300, fastWindowSeconds: 86_400, slowSeconds: 3_600 }, checkRunBudgetMs: 45_000, checksPerCompanyRound: 5 });
  expect(readInvoicingEnv({ INVOICING_SEND_TIMEOUT_MS: "15000" }).limits.sendTimeoutMs).toBe(15_000);
});

test("a malformed URL or limit stops startup, while a missing key or URL does not", () => {
  expect(() => readInvoicingEnv({ FACTPRO_API_URL: "api.factpro.la/api/v3" })).toThrow();
  expect(() => readInvoicingEnv({ INVOICING_SEND_TIMEOUT_MS: "abc" })).toThrow();
  expect(() => readInvoicingEnv({})).not.toThrow();
});

test("FACTPRO_API_VERSION defaults to v2, accepts v3 and rejects anything else", () => {
  expect(readInvoicingEnv({}).factproApiVersion).toBe("v2");
  expect(readInvoicingEnv({ FACTPRO_API_VERSION: "v3" }).factproApiVersion).toBe("v3");
  expect(readInvoicingEnv({ FACTPRO_API_VERSION: "" }).factproApiVersion).toBe("v2");
  expect(() => readInvoicingEnv({ FACTPRO_API_VERSION: "v4" })).toThrow();
});

test("a version that does not match the URL's /api/<version> is reported, and a URL without one is not", () => {
  expect(factproVersionMismatch("https://dev.factpro.la/api/v2", "v3")).toBe("v2");
  expect(factproVersionMismatch("https://api.factpro.la/api/v3/", "v2")).toBe("v3");
  expect(factproVersionMismatch("https://dev.factpro.la/api/v2", "v2")).toBeNull();
  expect(factproVersionMismatch("http://127.0.0.1:9", "v2")).toBeNull();
  expect(factproVersionMismatch(null, "v2")).toBeNull();
});

test("FACTPRO_ACCOUNT_TOKEN is read as plain data, trimmed, and an empty one is not configured", () => {
  expect(readInvoicingEnv({ FACTPRO_ACCOUNT_TOKEN: " account-token " }).factproAccountToken).toBe("account-token");
  expect(readInvoicingEnv({ FACTPRO_ACCOUNT_TOKEN: "" }).factproAccountToken).toBeNull();
  expect(readInvoicingEnv({}).factproAccountToken).toBeNull();
});

test("invoicing is on only when INVOICING_ENABLED is exactly true", () => {
  expect(readInvoicingEnabled({ INVOICING_ENABLED: "true" })).toBe(true);
  for (const value of [undefined, "", "false", "TRUE", "True", "1", "yes", " true"]) expect(readInvoicingEnabled({ INVOICING_ENABLED: value }), String(value)).toBe(false);
  expect(readInvoicingEnabled({})).toBe(false);
});

test("an operational value that is not a positive number stops the start", () => {
  expect(readInvoicingEnv({}).limits).toMatchObject({ automaticRetrySeconds: 60, automaticGiveUpSeconds: 600, dueDocumentsPerCompany: 50 });
  expect(readInvoicingEnv({ INVOICING_AUTOMATIC_RETRY_SECONDS: "5", INVOICING_AUTOMATIC_GIVE_UP_SECONDS: "20" }).limits)
    .toMatchObject({ automaticRetrySeconds: 5, automaticGiveUpSeconds: 20 });
  for (const value of ["0", "-1", "abc"]) expect(() => readInvoicingEnv({ INVOICING_AUTOMATIC_GIVE_UP_SECONDS: value })).toThrow();
});
