import { expect, test } from "vitest";
import { parseConnectionViewRow } from "./social-account-connection-rows";

const row = { id: "22222222-2222-4222-8222-222222222222", channel: "tiktok", displayName: "Kira Store", status: "connected", firstImportCompletedAt: null, lastImportSucceededAt: null, lastImportFailedAt: null };

test("a stored connection row is parsed into the view", () => {
  expect(parseConnectionViewRow(row)).toEqual({ success: true, data: row });
});

test.each([
  ["an unknown status", { ...row, status: "paused" }],
  ["an unknown channel", { ...row, channel: "myspace" }],
  ["an empty display name", { ...row, displayName: "" }],
  ["a date that is not a date", { ...row, lastImportFailedAt: "yesterday" }],
  ["an extra column such as the sealed access", { ...row, access: Buffer.from("x") }],
])("%s is invalid stored data", (_name, bad) => {
  expect(parseConnectionViewRow(bad)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
});
