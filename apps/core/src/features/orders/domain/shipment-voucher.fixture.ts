import type { DispatchDate } from "@shared/dispatch-date";
import type { CourierVoucherReader, ShipmentVoucher } from "@core/src/features/orders/domain/shipment-voucher";

/**
 * The voucher reader of the tests. Its layout is made up on purpose: it is not the one of any courier's voucher.
 * `TEST-VOUCHER number=1001; date=2026-12-14; document=12345678; name=Carla Rojas; agency=Trujillo Centro`, each part optional.
 */
export const testVoucherReader: CourierVoucherReader = { courierCode: "shalom", read: (text) => {
  if (!text.startsWith("TEST-VOUCHER")) return { kind: "not_voucher" };
  const fields = new Map(text.replace("TEST-VOUCHER", "").split(";").map((part) => part.split("=").map((side) => side.trim()) as [string, string]));
  const number = fields.get("number");
  const date = fields.get("date");
  if (!number || !date) return { kind: "incomplete", courierCode: "shalom" };
  return { kind: "read", voucher: { courierCode: "shalom", number, issuedOn: date as DispatchDate,
    document: fields.get("document") || null, name: fields.get("name") || null, agency: fields.get("agency") || null } };
} };

export const voucherText = (patch: Partial<Record<keyof ShipmentVoucher | "date", string | null>> = {}): string => {
  const fields = { number: "1001", date: "2026-12-14", document: "12345678", name: "Carla Rojas", agency: "Trujillo Centro", ...patch };
  return `TEST-VOUCHER ${Object.entries(fields).filter(([, value]) => value !== null).map(([key, value]) => `${key}=${value}`).join("; ")}`;
};
