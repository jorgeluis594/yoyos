import { err, ok } from "@shared/functional";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { AmountsCheck } from "@core/src/features/invoicing/domain/tax-submission";
import type { LineReductions, SaleDocumentLine, TaxTotals } from "@core/src/features/invoicing/domain/sale-document";

export type BuildLinesError = Readonly<{ code: "NOTHING_TO_INVOICE" | "INVALID_STORED_DATA"; message: string }>;

type Splitter = InvoicingCountryRules["splitTaxIncluded"];
const moneyOf = (cents: bigint, currency: Currency): Money => ({ amount: Number(cents) / 100, currency });
const centsOf = (money: Money): bigint => BigInt(Math.round(money.amount * 100));

const lineOf = (split: Splitter, currency: Currency, description: string, unit: SaleDocumentLine["unit"], quantity: number, unitPrice: Money, totalCents: bigint, code: string | null, reductions: LineReductions = {}): SaleDocumentLine => {
  const { baseCents, taxCents } = split(totalCents);
  return { description, unit, quantity, unitPrice, total: moneyOf(totalCents, currency), base: moneyOf(baseCents, currency), tax: moneyOf(taxCents, currency), code, ...reductions };
};

const invalidStored = (message: string): Result<never, BuildLinesError> => err({ code: "INVALID_STORED_DATA", message });

/** The lines and totals of the submission for an order, in the country's currency and with its tax split. */
export function buildSaleDocumentLines(order: OrderForSaleDocument, rules: Pick<InvoicingCountryRules, "currency" | "splitTaxIncluded">): Result<Readonly<{ lines: readonly SaleDocumentLine[]; totals: TaxTotals }>, BuildLinesError> {
  const { currency, splitTaxIncluded } = rules;
  if (order.total.currency !== currency) return invalidStored("The order currency is not the submission currency");
  const totalCents = centsOf(order.total);
  if (totalCents === 0n) return err({ code: "NOTHING_TO_INVOICE", message: "The order total is zero" });
  const lines: SaleDocumentLine[] = [];
  for (const item of order.items) {
    const subtotal = centsOf(item.subtotal);
    // A line without stored discounts has none: its price is the regular one.
    const share = item.discounts ? centsOf(item.discounts.orderShare) : 0n;
    const net = subtotal - share;
    // A line that charges nothing is left out.
    if (net === 0n) continue;
    if (item.subtotal.currency !== currency || item.unitPrice.currency !== currency) return invalidStored("The order currency is not the submission currency");
    // The provider's total is Σ price × quantity, so the line must be exactly its quantity times its price.
    if (centsOf(item.unitPrice) * BigInt(item.quantity) !== subtotal) return invalidStored("An item subtotal is not its quantity times its unit price");
    const description = [item.productName, ...Object.values(item.variantAttributes)].join(" · ");
    const regular = item.discounts?.regularUnitPrice ?? item.unitPrice;
    const productDiscount = centsOf(regular) * BigInt(item.quantity) - subtotal;
    lines.push(lineOf(splitTaxIncluded, currency, description, "product", item.quantity, regular, net, item.sku, {
      ...productDiscount > 0n ? { productDiscount: moneyOf(productDiscount, currency) } : {},
      ...share > 0n ? { orderDiscountShare: moneyOf(share, currency) } : {},
    }));
  }
  const delivery = order.deliveryCharge;
  if (centsOf(delivery) > 0n) lines.push(lineOf(splitTaxIncluded, currency, "Entrega", "service", 1, delivery, centsOf(delivery), null));
  const extraFee = order.delivery && order.delivery.method !== "store" ? order.delivery.pricing.extraFee : null;
  if (extraFee && centsOf(order.extraFeeCharge) > 0n)
    lines.push(lineOf(splitTaxIncluded, currency, extraFee.name, "service", 1, order.extraFeeCharge, centsOf(order.extraFeeCharge), null));
  const sum = (pick: (line: SaleDocumentLine) => Money) => lines.reduce((acc, line) => acc + centsOf(pick(line)), 0n);
  const totals: TaxTotals = { taxable: moneyOf(sum((line) => line.base), currency), tax: moneyOf(sum((line) => line.tax), currency), total: moneyOf(sum((line) => line.total), currency) };
  if (centsOf(totals.total) !== totalCents) return invalidStored("The lines do not add up to the order total");
  return ok({ lines, totals });
}

/** The signed document is the fiscal record: its taxable and tax amounts replace ours when they add up to the same payable. */
export function reconcileAmounts(stored: TaxTotals, signed: Readonly<{ taxable: Money; tax: Money; payable: Money }>): Readonly<{ check: AmountsCheck; totals: TaxTotals }> {
  const payable = centsOf(signed.payable);
  if (payable !== centsOf(stored.total)) return { check: "total_differs", totals: stored };
  const taxable = centsOf(signed.taxable);
  const tax = centsOf(signed.tax);
  if (taxable === centsOf(stored.taxable) && tax === centsOf(stored.tax)) return { check: "matches", totals: stored };
  if (taxable + tax !== payable) return { check: "total_differs", totals: stored };
  return { check: "tax_adjusted", totals: { taxable: signed.taxable, tax: signed.tax, total: stored.total } };
}
