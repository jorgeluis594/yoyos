import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { ScreenshotCaseSummary } from "@core/src/features/orders/domain/screenshot-case";
import { hashToken, parseTraceReaders } from "@core/src/features/orders/presentation/trace-reader-token";
import { runCasesReport } from "@core/src/features/orders/presentation/cases-command";

const readers = parseTraceReaders(`Ana:${hashToken("ana-token")}`);
const company = "11111111-1111-4111-8111-111111111111";
const summary = { screenshots: 3 } as ScreenshotCaseSummary;

function run(token: string | null, args = ["--since", "2026-12-01", "--until", "2026-12-08"]) {
  const report = vi.fn(async () => ok(summary));
  const out: string[] = [];
  const errors: string[] = [];
  return { report, out, errors, result: runCasesReport({ args, readers, osUser: "jorge", token: async () => token, report, print: (text) => out.push(text), fail: (text) => errors.push(text) }) };
}

test("a wrong token prints nothing and reports nothing", async () => {
  for (const token of [null, "nope"]) {
    const { report, out, result } = run(token);
    expect(await result).toBe(1);
    expect(report).not.toHaveBeenCalled();
    expect(out).toEqual([]);
  }
});

test("prints counts for all companies without --company and for one company with it", async () => {
  const all = run("ana-token");
  expect(await all.result).toBe(0);
  expect(all.report).toHaveBeenCalledWith({ since: new Date("2026-12-01T00:00:00Z"), until: new Date("2026-12-08T00:00:00Z"), companyId: null });
  expect(JSON.parse(all.out.join(""))).toEqual(summary);
  const one = run("ana-token", ["--since", "2026-12-01", "--until", "2026-12-08", "--company", company]);
  expect(await one.result).toBe(0);
  expect(one.report).toHaveBeenCalledWith(expect.objectContaining({ companyId: company }));
});

test("rejects malformed arguments before asking for the token", async () => {
  const token = vi.fn(async () => "ana-token");
  for (const args of [["--since", "2026-12-01"], ["--since", "x", "--until", "y"], ["--since", "2026-12-01", "--until", "2026-12-08", "--company", "c"]]) {
    const report = vi.fn(async () => ok(summary));
    expect(await runCasesReport({ args, readers, osUser: "j", token, report, print: () => undefined, fail: () => undefined })).toBe(2);
    expect(report).not.toHaveBeenCalled();
  }
  expect(token).not.toHaveBeenCalled();
});

test("prints nothing when the report fails", async () => {
  const out: string[] = [];
  const errors: string[] = [];
  const exit = await runCasesReport({ args: ["--since", "2026-12-01", "--until", "2026-12-08"], readers, osUser: "j", token: async () => "ana-token",
    report: async () => err({ code: "REPORT_TIMEOUT", message: "slow" }), print: (t) => out.push(t), fail: (t) => errors.push(t) });
  expect(exit).toBe(1);
  expect(out).toEqual([]);
  expect(errors.join("")).toContain("REPORT_TIMEOUT");
});
