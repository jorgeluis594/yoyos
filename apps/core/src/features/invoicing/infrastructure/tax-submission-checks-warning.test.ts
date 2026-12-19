import { describe, expect, test, vi } from "vitest";
import { warnIfTaxSubmissionChecksUnconfigured } from "@core/src/features/invoicing/infrastructure/tax-submission-checks-warning";

const key = Buffer.alloc(32, 1);
const url = "http://127.0.0.1:9/api/v2";

describe("warnIfTaxSubmissionChecksUnconfigured", () => {
  test.each([
    ["neither the key nor the URL", null, null, { hasTokenKey: false, hasProviderUrl: false }],
    ["only the key", key, null, { hasTokenKey: true, hasProviderUrl: false }],
    ["only the URL (the likely production mistake)", null, url, { hasTokenKey: false, hasProviderUrl: true }],
  ])("warns once with the event invoicing_checks_unconfigured when %s is set", (_title, tokenKey, factproApiUrl, fields) => {
    const warn = vi.fn();
    expect(warnIfTaxSubmissionChecksUnconfigured({ tokenKey, factproApiUrl }, warn)).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toEqual({ event: "invoicing_checks_unconfigured", ...fields });
  });

  test("stays silent with the key and the Factpro URL", () => {
    const warn = vi.fn();
    expect(warnIfTaxSubmissionChecksUnconfigured({ tokenKey: key, factproApiUrl: url }, warn)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});
