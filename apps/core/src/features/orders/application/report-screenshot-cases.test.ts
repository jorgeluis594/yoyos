import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { reportScreenshotCases } from "@core/src/features/orders/application/report-screenshot-cases";

const since = new Date("2026-12-01T00:00:00Z");

test("reports the summary of the counted rows for the company asked", async () => {
  const count = vi.fn(async () => ok([{ decision: "chosen" as const, verdict: "kept" as const, resolved: false, band: null, cases: 2, costUsdSum: 0.004, durationMsSum: 2000 }]));
  const result = await reportScreenshotCases({ since, until: new Date("2026-12-08T00:00:00Z"), companyId: "co" }, { countScreenshotCases: count });
  expect(count).toHaveBeenCalledWith(since, new Date("2026-12-08T00:00:00Z"), "co");
  expect(result).toMatchObject({ success: true, data: { screenshots: 2, surePicks: { kept: 2 } } });
});

test("refuses an empty period or one over 366 days before counting", async () => {
  const count = vi.fn(async () => ok([]));
  for (const until of [since, new Date("2025-12-01T00:00:00Z"), new Date("2027-12-03T00:00:00Z")])
    expect(await reportScreenshotCases({ since, until, companyId: null }, { countScreenshotCases: count })).toMatchObject({ success: false, error: { code: "INVALID_PERIOD" } });
  expect(count).not.toHaveBeenCalled();
});

test("passes a timeout of the aggregate through", async () => {
  const timeout = err({ code: "REPORT_TIMEOUT" as const, message: "slow" });
  expect(await reportScreenshotCases({ since, until: new Date("2026-12-08T00:00:00Z"), companyId: null }, { countScreenshotCases: async () => timeout })).toEqual(timeout);
});
