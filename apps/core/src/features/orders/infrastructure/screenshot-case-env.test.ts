import { expect, test } from "vitest";
import { readScreenshotCaseSettings } from "@core/src/features/orders/infrastructure/screenshot-case-env";

test("defaults the case retention to 90 days and the delete batch to 500, and reads both from the env", () => {
  expect(readScreenshotCaseSettings({})).toEqual({ retentionDays: 90, deleteBatch: 500 });
  expect(readScreenshotCaseSettings({ SCREENSHOT_CASE_RETENTION_DAYS: "", SCREENSHOT_CASE_DELETE_BATCH: "" })).toEqual({ retentionDays: 90, deleteBatch: 500 });
  expect(readScreenshotCaseSettings({ SCREENSHOT_CASE_RETENTION_DAYS: "30", SCREENSHOT_CASE_DELETE_BATCH: "100" })).toEqual({ retentionDays: 30, deleteBatch: 100 });
});

test("fails on a retention or batch that is not a positive whole number", () => {
  expect(() => readScreenshotCaseSettings({ SCREENSHOT_CASE_RETENTION_DAYS: "0" })).toThrow();
  expect(() => readScreenshotCaseSettings({ SCREENSHOT_CASE_DELETE_BATCH: "abc" })).toThrow();
});
