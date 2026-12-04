import { describe, expect, test, vi } from "vitest";
import { warnIfReceiptChecksUnconfigured } from "@core/src/features/invoicing/infrastructure/receipt-checks-warning";

const key = Buffer.alloc(32, 1);
const url = "http://127.0.0.1:9/api/v2";

describe("warnIfReceiptChecksUnconfigured", () => {
  test.each([
    ["neither the key nor the URL", null, null, { hasTokenKey: false, hasFactproApiUrl: false }],
    ["only the key", key, null, { hasTokenKey: true, hasFactproApiUrl: false }],
    ["only the URL (the likely production mistake)", null, url, { hasTokenKey: false, hasFactproApiUrl: true }],
  ])("warns once with the event invoicing_checks_unconfigured when %s is set", (_title, tokenKey, factproApiUrl, fields) => {
    const warn = vi.fn();
    expect(warnIfReceiptChecksUnconfigured({ tokenKey, factproApiUrl }, warn)).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toEqual({ event: "invoicing_checks_unconfigured", ...fields });
  });

  test("stays silent with the key and the Factpro URL", () => {
    const warn = vi.fn();
    expect(warnIfReceiptChecksUnconfigured({ tokenKey: key, factproApiUrl: url }, warn)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
