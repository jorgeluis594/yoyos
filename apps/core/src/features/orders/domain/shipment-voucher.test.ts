import { describe, expect, test } from "vitest";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { decideShipment, voucherOf, type ShipmentDecision, type ShipmentVoucher, type VoucherFacts, type VoucherOrder, type VoucherReading } from "@core/src/features/orders/domain/shipment-voucher";
import { testVoucherReader, voucherText } from "@core/src/features/orders/domain/shipment-voucher.fixture";

const today = "2026-12-14" as DispatchDate;
const voucher: ShipmentVoucher = { courierCode: "shalom", number: "1001", issuedOn: "2026-12-14" as DispatchDate, document: "12345678", name: "ROJAS QUISPE CARLA", agency: "Trujillo Centro" };
const read = (patch: Partial<ShipmentVoucher> = {}): VoucherReading => ({ kind: "read", voucher: { ...voucher, ...patch } });
const agency = { kind: "agency" as const, courierCode: "shalom", agencyId: "a1", document: "12345678", name: "Carla Rojas" };
const at = (day: string) => new Date(`${day}T17:00:00.000Z`);
const order = (id: string, patch: Partial<VoucherOrder> = {}): VoucherOrder => ({ id: id as OrderId, createdAt: at("2026-12-10"), cancelled: false, paid: true,
  delivery: agency, markedAt: null, hasVoucher: false, waiting: true, ...patch });
const facts: VoucherFacts = { numberUsed: false, agencyIds: ["a1"], sentBeforeDays: 7 };
const ship = (id: string): ShipmentDecision => ({ kind: "ship", orderId: id as OrderId });
const doubt = (id: string, reason: string) => ({ kind: "doubt", orderId: id, reason });
const nothing: ShipmentDecision = { kind: "nothing" };
const marked = (day: string, patch: Partial<VoucherOrder> = {}) => ({ markedAt: at(day), waiting: false, ...patch });

describe("decideShipment follows each row of its table", () => {
  test.each<[string, VoucherReading, readonly VoucherOrder[], Partial<VoucherFacts>, unknown]>([
    ["a used number", read(), [order("1042")], { numberUsed: true }, nothing],
    ["a number or date that cannot be read", { kind: "incomplete", courierCode: "shalom" }, [order("1042")], {}, doubt("1042", "unreadable")],
    ["the one candidate already sent", read(), [order("1042", marked("2026-12-13")), order("1050", { createdAt: at("2026-12-15") })], {}, nothing],
    ["no candidate", read({ document: "99999999" }), [order("1042")], {}, doubt("1042", "no_match")],
    ["several candidates", read(), [order("1042"), order("1050", { createdAt: at("2026-12-11") })], {}, doubt("1050", "several")],
    ["one, and the same document", read({ name: null, agency: null }), [order("1042")], { agencyIds: [] }, ship("1042")],
    ["one without document on the voucher, same name and agency", read({ document: null }), [order("1042")], {}, ship("1042")],
    ["a name of another person", read({ name: "Lucía Paz" }), [order("1042")], {}, doubt("1042", "no_match")],
    ["a matching order without a confirmed payment", read(), [order("1042", { paid: false })], {}, doubt("1042", "unpaid")],
    ["another agency", read(), [order("1042")], { agencyIds: ["a2"] }, doubt("1042", "no_match")],
    ["another courier", read(), [order("1042", { delivery: { ...agency, courierCode: "olva" } })], {}, doubt("1042", "no_match")],
    ["a home delivery", read(), [order("1042", { delivery: { kind: "other" }, waiting: false })], {}, nothing],
    ["an order without delivery, which has no document to compare", read(), [order("1042", { delivery: { kind: "none" } })], {}, doubt("1042", "no_match")],
    ["a cancelled order", read(), [order("1042", { cancelled: true, waiting: false })], {}, nothing],
    ["nothing waiting in the chat any more", read({ document: "99999999" }), [order("1042", { waiting: false })], {}, nothing],
  ])("%s", (_case, reading, orders, patch, expected) => {
    expect(decideShipment(reading as Exclude<VoucherReading, { kind: "not_voucher" }>, orders, { ...facts, ...patch })).toEqual(expected);
  });
});

test("an order marked by hand up to 7 days before the voucher keeps it from marking another", () => {
  const other = order("1050", { createdAt: at("2026-12-12") });
  expect(decideShipment(read() as never, [order("1042", marked("2026-12-07")), other], facts)).toEqual(doubt("1050", "several"));
  expect(decideShipment(read() as never, [order("1042", marked("2026-12-06")), other], facts)).toEqual(ship("1050"));
  expect(decideShipment(read() as never, [order("1042", marked("2026-12-13", { hasVoucher: true })), other], facts)).toEqual(ship("1050"));
});

test("an order created the day after the voucher is not its owner", () => {
  // 04:00 UTC is still the day before where the store sells.
  expect(decideShipment(read() as never, [order("1042", { createdAt: new Date("2026-12-15T04:00:00.000Z") })], facts)).toEqual(ship("1042"));
  expect(decideShipment(read() as never, [order("1042", { createdAt: at("2026-12-15") })], facts)).toEqual(doubt("1042", "no_match"));
});

test("a voucher without document needs two words of the name and the same agency", () => {
  const oneWord = order("1042", { delivery: { ...agency, name: "Carla" } });
  expect(decideShipment(read({ document: null }) as never, [oneWord], facts)).toEqual(doubt("1042", "no_match"));
  expect(decideShipment(read({ document: null }) as never, [order("1042")], { ...facts, agencyIds: [] })).toEqual(doubt("1042", "no_match"));
  expect(decideShipment(read({ document: null, name: null }) as never, [order("1042")], facts)).toEqual(doubt("1042", "no_match"));
  // With the same document, one word of the name does not contradict it.
  expect(decideShipment(read() as never, [oneWord], facts)).toEqual(ship("1042"));
});

test("a product photo and a payment capture are not vouchers", () => {
  expect(voucherOf("Polo básico S/ 45.00 talla M", [testVoucherReader], today)).toEqual({ kind: "not_voucher" });
  expect(voucherOf("Yapeaste S/ 45.00 a Kira Store. Número de operación 1001", [testVoucherReader], today)).toEqual({ kind: "not_voucher" });
  expect(voucherOf(voucherText(), [testVoucherReader], today)).toMatchObject({ kind: "read", voucher: { courierCode: "shalom", number: "1001" } });
  expect(voucherOf(voucherText(), [], today)).toEqual({ kind: "not_voucher" });
});

test("a voucher dated after today counts as not read", () => {
  expect(voucherOf(voucherText({ date: "2026-12-14" }), [testVoucherReader], today)).toMatchObject({ kind: "read" });
  expect(voucherOf(voucherText({ date: "2026-12-15" }), [testVoucherReader], today)).toEqual({ kind: "incomplete", courierCode: "shalom" });
});

test("two agencies with the same name still contradict an order for another one, and without a document tie none", () => {
  const twins = { ...facts, agencyIds: ["a1", "a2"] };
  expect(decideShipment(read() as never, [order("1042")], twins)).toEqual(ship("1042"));
  expect(decideShipment(read() as never, [order("1042", { delivery: { ...agency, agencyId: "a3" } })], twins)).toEqual(doubt("1042", "no_match"));
  expect(decideShipment(read({ document: null }) as never, [order("1042")], twins)).toEqual(doubt("1042", "no_match"));
});
