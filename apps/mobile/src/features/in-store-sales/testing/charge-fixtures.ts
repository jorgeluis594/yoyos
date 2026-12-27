import { newAttempt } from "@shared/in-store-charge";
import { untouchedVoucher } from "@shared/in-store-voucher";
import type { ChargeAccess, KeptCharge } from "../domain/kept-charge";
import type { KeptChargeStore } from "../infrastructure/kept-charge-store";
import { bag, mockId } from "./sale-fixtures";

const soles = (amount: number) => ({ amount, currency: "PEN" as const });

/** A charge of one «Bolso tote», paid with S/ 100 in cash. `seed` gives it its own ids. */
export function keptChargeOf(seed = 0, overrides: Partial<KeptCharge> = {}): KeptCharge {
  let next = seed * 100 + 500;
  return {
    attempt: newAttempt(() => mockId(next++)), shiftId: mockId(2),
    sent: { total: soles(49), change: soles(51), voucher: { kind: "sales_note" }, customerName: "", voucherOffered: true },
    lines: [{ variant: bag, quantity: 1, short: null, unavailable: false }],
    rows: [{ paymentMethodId: mockId(60), amount: "49.00", received: "100", typed: false }],
    voucher: untouchedVoucher, customer: null, seller: { id: "seller", name: "Rosa" }, branch: null, ...overrides,
  };
}
export const saleOf = (charge: KeptCharge, number = 1042) => ({ orderId: charge.attempt.orderId, number, total: charge.sent.total });

/** What the store has kept; a phone that cannot be read fails the test. */
export async function keptIn(store: Pick<KeptChargeStore, "read">, access: ChargeAccess) {
  const read = await store.read(access);
  if (!read.success) throw new Error(read.error.message);
  return read.data;
}
