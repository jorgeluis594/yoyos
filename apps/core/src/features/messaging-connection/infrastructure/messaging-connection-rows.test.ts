import { expect, test } from "vitest";
import { parseConnectionViewRow } from "./messaging-connection-rows";

const row = { status: "connected", phoneNumber: "+51900000100", connectedAt: new Date("2026-12-30T15:00:00Z"), disconnectedAt: null };

test("reads a stored view and refuses one with another shape", () => {
  expect(parseConnectionViewRow(row)).toEqual({ success: true, data: row });
  for (const invalid of [{ ...row, phoneNumber: "51900000100" }, { ...row, status: "disconnected" }, { ...row, access: new Uint8Array([1]) }]) {
    expect(parseConnectionViewRow(invalid)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  }
});
