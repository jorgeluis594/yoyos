import { expect, test } from "vitest";
import { canAccessBuyerPayment, checkExpectedTotal, checkoutState, checkoutView, parseBuyer, parseOrderNumber } from "@core/src/features/orders/domain/checkout";

test("order numbers continue past four digits and preserve safe integer precision", () => {
  for (const value of [1001, 9999, 10000, Number.MAX_SAFE_INTEGER]) expect(parseOrderNumber(value)).toEqual({ success: true, data: value });
  for (const value of [1000, -1, 1001.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1001"]) expect(parseOrderNumber(value).success).toBe(false);
});

test("buyer requires a nonempty name, not surnames, and the existing international phone format", () => {
  expect(parseBuyer({ name: " Ana ", phone: "+51987654321" })).toEqual({ success: true, data: { name: "Ana", phone: "+51987654321" } });
  expect(parseBuyer({ name: "Ana Pérez", phone: "+14155552671" }).success).toBe(true);
  for (const name of [null, "", "   "]) expect(parseBuyer({ name, phone: "+51987654321" }).success).toBe(false);
  for (const phone of [null, "", "987654321", "+012345678", "+1234567", "+1234567890123456", "+51 987654321"])
    expect(parseBuyer({ name: "Ana", phone }).success).toBe(false);
});

test("state derives from timestamps and cancellation takes precedence without erasing history", () => {
  const enabled = new Date("2026-01-01T00:00:00Z");
  const confirmed = new Date("2026-01-02T00:00:00Z");
  const base = { checkoutEnabledAt: null, checkoutConfirmedAt: null, cancelled: false, buyer: null };
  expect(checkoutState(base)).toMatchObject({ data: { kind: "not_enabled" } });
  expect(checkoutState({ ...base, checkoutEnabledAt: enabled })).toMatchObject({ data: { kind: "pending" } });
  const complete = { ...base, checkoutEnabledAt: enabled, checkoutConfirmedAt: confirmed, buyer: { contactId: null, name: "Ana", phone: "+51987654321" } };
  expect(checkoutState(complete)).toMatchObject({ data: { kind: "confirmed", confirmedAt: confirmed } });
  expect(checkoutState({ ...complete, cancelled: true })).toMatchObject({ data: { kind: "cancelled" } });
  expect(complete.checkoutConfirmedAt).toEqual(confirmed);
  for (const order of [{ ...complete, checkoutEnabledAt: null }, { ...complete, buyer: null }, { ...complete, checkoutConfirmedAt: new Date(NaN) }])
    expect(checkoutState(order)).toMatchObject({ success: false, error: { code: "INVALID_CHECKOUT" } });
});

test("expected total checks amount and currency without rounding client values into a match", () => {
  const current = { amount: 100.5, currency: "PEN" as const };
  expect(checkExpectedTotal(current, current)).toEqual({ success: true, data: null });
  expect(checkExpectedTotal({ ...current, amount: 100 }, current)).toMatchObject({ error: { code: "TOTAL_CHANGED" } });
  expect(checkExpectedTotal({ ...current, currency: "USD" }, current)).toMatchObject({ error: { code: "TOTAL_CHANGED" } });
  expect(checkExpectedTotal({ ...current, amount: 100.501 }, current)).toMatchObject({ error: { code: "INVALID_CHECKOUT" } });
});

test("buyer payment requires an enabled and confirmed checkout", () => {
  const notEnabled = { checkoutEnabledAt: null, checkoutConfirmedAt: null, cancelled: false, buyer: null };
  expect(canAccessBuyerPayment(notEnabled)).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
  const pending = { ...notEnabled, checkoutEnabledAt: new Date("2026-01-01T00:00:00Z") };
  expect(canAccessBuyerPayment(pending)).toMatchObject({ error: { code: "CHECKOUT_UNAVAILABLE" } });
  const confirmed = { ...pending, checkoutConfirmedAt: new Date("2026-01-02T00:00:00Z"),
    buyer: { contactId: null, name: "Ana", phone: "+51987654321" } };
  expect(canAccessBuyerPayment(confirmed)).toEqual({ success: true, data: null });
  expect(canAccessBuyerPayment({ ...confirmed, cancelled: true })).toMatchObject({ error: { code: "ORDER_CANCELLED" } });
  expect(canAccessBuyerPayment({ ...confirmed, buyer: null })).toMatchObject({ error: { code: "INVALID_CHECKOUT" } });
});

test("the checkout view shows nothing of a tax submission lock", () => {
  const total = { amount: 10, currency: "PEN" as const };
  const order = { id: "00000000-0000-4000-8000-000000000001", companyId: "00000000-0000-4000-8000-000000000002", companyName: "Store", number: 1001, buyer: null, items: [],
    itemsTotal: total, total, delivery: null, deliveryCharge: { amount: 0, currency: "PEN" as const }, cancelled: false,
    checkoutEnabledAt: new Date("2026-01-01T00:00:00Z"), checkoutConfirmedAt: null, fromCatalog: false, taxSubmissionLock: null, billing: null } as unknown as Parameters<typeof checkoutView>[0];
  for (const status of ["issued", "in_doubt"] as const) {
    const view = checkoutView({ ...order, taxSubmissionLock: { saleDocumentId: "00000000-0000-4000-8000-000000000003", status } });
    expect(view).toMatchObject({ success: true });
    expect(JSON.stringify(view)).not.toMatch(/receipt|deliveryLocked|00000000-0000-4000-8000-000000000003/i);
  }
});

test("a pending checkout fills the buyer's missing data from the order's customer", () => {
  const total = { amount: 10, currency: "PEN" as const };
  const order = { id: "00000000-0000-4000-8000-000000000001", companyId: "00000000-0000-4000-8000-000000000002", companyName: "Store", number: 1001,
    buyer: { contactId: null, name: null, phone: "+51977909427" }, customer: { name: "Jorge Gonzalez", phone: "+51911111111", document: { type: "national_id", number: "12345678" }, lastDelivery: { method: "home", districtCode: "150122", address: "Av. Larco 123", recipientDocument: null } },
    items: [], itemsTotal: total, total, delivery: null, deliveryCost: null, cancelled: false,
    checkoutEnabledAt: new Date("2026-01-01T00:00:00Z"), checkoutConfirmedAt: null, fromCatalog: false, taxSubmissionLock: null, billing: null } as unknown as Parameters<typeof checkoutView>[0];
  expect(checkoutView(order)).toMatchObject({ success: true,
    data: { buyer: { name: "Jorge Gonzalez", phone: "+51977909427", document: { type: "national_id", number: "12345678" } }, lastDelivery: { method: "home", districtCode: "150122", address: "Av. Larco 123", recipientDocument: null } } });
  expect(checkoutView({ ...order, buyer: null })).toMatchObject({ data: { buyer: { name: "Jorge Gonzalez", phone: "+51911111111" } } });
});
