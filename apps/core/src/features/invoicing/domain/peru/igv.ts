import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { AmountsCheck, ReceiptLine, ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";

export type BuildLinesError = Readonly<{ code: "NOTHING_TO_INVOICE" | "INVALID_STORED_DATA"; message: string }>;

const pen = (cents: bigint): Money => ({ amount: Number(cents) / 100, currency: "PEN" });
const centsOf = (money: Money): bigint => BigInt(Math.round(money.amount * 100));

/** IGV is 18 %: the base is the total over 1.18 rounded half up to the cent, and the IGV is what is left, so they always add up. */
export function splitIgvIncluded(totalCents: bigint): Readonly<{ baseCents: bigint; igvCents: bigint }> {
  const baseCents = (200n * totalCents + 118n) / 236n;
  return { baseCents, igvCents: totalCents - baseCents };
}

const lineOf = (description: string, unit: ReceiptLine["unit"], quantity: number, unitPrice: Money, totalCents: bigint, code: string | null): ReceiptLine => {
  const { baseCents, igvCents } = splitIgvIncluded(totalCents);
  return { description, unit, quantity, unitPrice, total: pen(totalCents), base: pen(baseCents), igv: pen(igvCents), code };
};

const invalidStored = (message: string): Result<never, BuildLinesError> => err({ code: "INVALID_STORED_DATA", message });

export function buildReceiptLines(order: OrderForReceipt): Result<Readonly<{ lines: readonly ReceiptLine[]; totals: ReceiptTotals }>, BuildLinesError> {
  if (order.total.currency !== "PEN") return invalidStored("Receipts are issued in PEN only");
  const totalCents = centsOf(order.total);
  if (totalCents === 0n) return err({ code: "NOTHING_TO_INVOICE", message: "The order total is S/ 0.00" });
  const lines: ReceiptLine[] = [];
  for (const item of order.items) {
    const subtotal = centsOf(item.subtotal);
    if (subtotal === 0n) continue;
    if (item.subtotal.currency !== "PEN" || item.unitPrice.currency !== "PEN") return invalidStored("Receipts are issued in PEN only");
    // Factpro's total is Σ precio × cantidad, so the line must be exactly its quantity times its price.
    if (centsOf(item.unitPrice) * BigInt(item.quantity) !== subtotal) return invalidStored("An item subtotal is not its quantity times its unit price");
    const description = [item.productName, ...Object.values(item.variantAttributes)].join(" · ");
    lines.push(lineOf(description, "product", item.quantity, item.unitPrice, subtotal, item.sku));
  }
  const delivery = order.deliveryCharge;
  if (centsOf(delivery) > 0n) lines.push(lineOf("Entrega", "service", 1, delivery, centsOf(delivery), null));
  const sum = (pick: (line: ReceiptLine) => Money) => lines.reduce((acc, line) => acc + centsOf(pick(line)), 0n);
  const totals: ReceiptTotals = { taxable: pen(sum((line) => line.base)), igv: pen(sum((line) => line.igv)), total: pen(sum((line) => line.total)) };
  if (centsOf(totals.total) !== totalCents) return invalidStored("The lines do not add up to the order total");
  return ok({ lines, totals });
}

/** The signed document is the fiscal record: its taxable and IGV replace ours when they add up to the same payable. */
export function reconcileAmounts(stored: ReceiptTotals, signed: Readonly<{ taxable: Money; igv: Money; payable: Money }>): Readonly<{ check: AmountsCheck; totals: ReceiptTotals }> {
  const payable = centsOf(signed.payable);
  if (payable !== centsOf(stored.total)) return { check: "total_differs", totals: stored };
  const taxable = centsOf(signed.taxable);
  const igv = centsOf(signed.igv);
  if (taxable === centsOf(stored.taxable) && igv === centsOf(stored.igv)) return { check: "matches", totals: stored };
  if (taxable + igv !== payable) return { check: "total_differs", totals: stored };
  return { check: "tax_adjusted", totals: { taxable: signed.taxable, igv: signed.igv, total: stored.total } };
}
