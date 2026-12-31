import { expect, test } from "vitest";
import { connectionState, parsePhoneNumber, type PhoneNumber } from "./messaging-connection";

const phoneNumber = "+51900000100" as PhoneNumber;
const connectedAt = new Date("2026-12-30T15:00:00Z");
const disconnectedAt = new Date("2027-01-14T15:00:00Z");

test("a phone number is only a plus sign and digits", () => {
  expect(parsePhoneNumber("+51900000100")).toEqual({ success: true, data: "+51900000100" });
  for (const text of ["51900000100", "+51 900 000 100", "+0900000100", "+519", "+51900000100a", ""]) {
    expect(parsePhoneNumber(text)).toMatchObject({ success: false, error: { code: "INVALID_PHONE_NUMBER" } });
  }
});

test("a stored view is one of the three states, each with its own date", () => {
  expect(connectionState(null)).toEqual({ kind: "not_connected" });
  expect(connectionState({ status: "connected", phoneNumber, connectedAt, disconnectedAt: null })).toEqual({ kind: "connected", phoneNumber, connectedAt });
  expect(connectionState({ status: "disconnected", phoneNumber, connectedAt, disconnectedAt })).toEqual({ kind: "disconnected", phoneNumber, disconnectedAt });
});
