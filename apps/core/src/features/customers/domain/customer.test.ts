import { expect, test } from "vitest";
import { isEmptyCustomer, parseCustomerDocument, parseCustomerName, parseCustomerSearchQuery } from "@core/src/features/customers/domain/customer";

test("normalizes document numbers without spaces and in uppercase", () => {
  expect(parseCustomerDocument({ type: "passport", number: " ab 12 34 " })).toEqual({ success: true, data: { type: "passport", number: "AB1234" } });
});

test("rejects a DNI that is not 8 digits", () => {
  expect(parseCustomerDocument({ type: "national_id", number: "1234567" })).toMatchObject({ success: false, error: { code: "INVALID_DOCUMENT" } });
  expect(parseCustomerDocument({ type: "tax_id", number: "20123456789" })).toMatchObject({ success: false });
});

test("normalizes a search query by removing spaces and rejects fewer than 3 characters", () => {
  expect(parseCustomerSearchQuery(" 4567 ")).toEqual({ success: true, data: "4567" });
  expect(parseCustomerSearchQuery("45")).toMatchObject({ success: false, error: { code: "INVALID_QUERY" } });
});

test("trims customer names and refuses empty or long ones", () => {
  expect(parseCustomerName("  Carla ")).toEqual({ success: true, data: "Carla" });
  expect(parseCustomerName("   ")).toMatchObject({ success: false });
  expect(parseCustomerName("a".repeat(121))).toMatchObject({ success: false });
  expect(isEmptyCustomer({ id: "x", name: null, phone: null, document: null, lastDelivery: null, lastBilling: null } as never)).toBe(true);
});
