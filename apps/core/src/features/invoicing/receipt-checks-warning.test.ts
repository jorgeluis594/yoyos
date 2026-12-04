import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/logger", () => ({ log: { warn, error: vi.fn(), info: vi.fn() } }));

/** Loads the composition with the real environment reader, as the worker process does. */
async function load(environment: Readonly<Record<string, string>>) {
  vi.resetModules();
  vi.stubEnv("INVOICING_TOKEN_KEY", ""); vi.stubEnv("FACTPRO_API_URL", "");
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  return import("@core/src/features/invoicing/receipt-composition");
}

describe("warnIfReceiptChecksUnconfigured", () => {
  beforeEach(() => warn.mockClear());
  afterEach(() => vi.unstubAllEnvs());

  test("a worker without the invoicing configuration warns once with the event invoicing_checks_unconfigured", async () => {
    const { warnIfReceiptChecksUnconfigured } = await load({});
    expect(warnIfReceiptChecksUnconfigured()).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatchObject({ event: "invoicing_checks_unconfigured", hasTokenKey: false, hasFactproApiUrl: false });
  });

  test("a worker with the key and the Factpro URL stays silent", async () => {
    const { warnIfReceiptChecksUnconfigured } = await load({ INVOICING_TOKEN_KEY: Buffer.alloc(32, 1).toString("base64"), FACTPRO_API_URL: "http://127.0.0.1:9/api/v2" });
    expect(warnIfReceiptChecksUnconfigured()).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
