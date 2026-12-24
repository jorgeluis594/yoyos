/**
 * The sellers' cap: the one comparison core, web and mobile make. Core decides on save; the screens use it to refuse a value
 * while it is typed. Pure.
 */
import { discountMaximum, orderDiscountAmount, priceLine, type DiscountValue, type Promotion } from "@shared/discounts";
import type { Money } from "@shared/money";

/** A line as far as the cap reads it; `manual` is the discount given by hand that applies to it. */
export type CapLine = Readonly<{ regularUnitPrice: Money; quantity: number; manual: DiscountValue | null }>;

/** The cap compares in hundredths of a cent, as whole numbers: a percentage of a whole-cent amount is exact there. */
const cents = (money: Money) => BigInt(Math.round(money.amount * 100));
const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n);

/** The products at their regular price, in cents: what the percentage of the cap is taken of. */
export const regularBaseOf = (lines: readonly Readonly<{ regularUnitPrice: Money; quantity: number }>[]) =>
  sum(lines.map((line) => cents(line.regularUnitPrice) * BigInt(line.quantity)));

/** What the manual product discounts take off, a percentage at its exact value and an amount in cents. */
export function takenOnLines(lines: readonly CapLine[]): bigint {
  return sum(lines.map(({ manual, regularUnitPrice, quantity }) => {
    if (!manual) return 0n;
    const regular = cents(regularUnitPrice);
    const amount = manual.kind === "amount" ? cents(manual.amount) : 0n;
    const unit = manual.kind === "percent" ? regular * BigInt(manual.percent) : 100n * (amount < regular ? amount : regular);
    return unit * BigInt(quantity);
  }));
}

/** The same for the order discount, over the products after their discounts; `amount` is what an amount takes off. */
export function takenOnOrder(value: DiscountValue | null, products: Money, amount?: Money): bigint {
  if (!value) return 0n;
  return value.kind === "percent" ? cents(products) * BigInt(value.percent) : 100n * cents(amount ?? orderDiscountAmount(value, products));
}

/** Against the larger of the exact maximum and the maximum in cents, so rounding never refuses a percentage equal to the cap. */
export function withinDiscountCap(base: bigint, taken: bigint, percent: number): boolean {
  const exact = base * BigInt(percent);
  const inCents = ((exact + 50n) / 100n) * 100n;
  return taken <= (exact > inCents ? exact : inCents);
}

/** A line of the form's order: the discount typed or stored, before knowing whether it beats the promotion. */
export type SellerCapLine = Readonly<{ key: string; regularUnitPrice: Money; quantity: number; promotions: readonly Promotion[]; manual: DiscountValue | null }>;

/** What a seller reads in a discount form and what it refuses. */
export type SellerCap = Readonly<{
  /** No cap is defined: the stored discount can only be lowered or removed. */
  blocked: boolean;
  /** The order's whole maximum, never what is left; null without a cap. */
  maximum: Money | null;
  /** What the other manual discounts of the order take off; zero when there are none. */
  others: Money;
  refuses: (value: DiscountValue) => boolean;
}>;

/**
 * The cap of the form of one line (`target` is its key) or of the order discount (`target` null). `saved` is the stored discount of
 * that target: a value that takes off no more than it is always accepted, like core does.
 */
export function sellerCapOf({ percent, lines, order, target, saved }: Readonly<{ percent: number | null; lines: readonly SellerCapLine[];
  order: DiscountValue | null; target: string | null; saved: DiscountValue | null }>): SellerCap | null {
  const first = lines[0];
  if (!first) return null;
  const currency = first.regularUnitPrice.currency;

  const stateWith = (value: DiscountValue | null | undefined) => {
    const priced = lines.map((line) => {
      const manual = value !== undefined && line.key === target ? value : line.manual;
      const { unitPrice, applied } = priceLine({ regularUnitPrice: line.regularUnitPrice, promotions: line.promotions, manual });
      return { regularUnitPrice: line.regularUnitPrice, quantity: line.quantity, unitPrice, manual: applied === "manual" ? manual : null };
    });
    const products: Money = { amount: Number(sum(priced.map((line) => cents(line.unitPrice) * BigInt(line.quantity)))) / 100, currency };
    return { priced, products, order: value !== undefined && target === null ? value : order };
  };

  const current = stateWith(undefined);
  const onLines = sum(current.priced.filter((_, index) => lines[index]!.key !== target)
    .map((line) => line.manual ? (cents(line.regularUnitPrice) - cents(line.unitPrice)) * BigInt(line.quantity) : 0n));
  const onOrder = target !== null && current.order ? cents(orderDiscountAmount(current.order, current.products)) : 0n;

  /** Whether the value takes off more than the stored one at the same price; a new one always does. */
  const raises = (value: DiscountValue, products: Money) => {
    if (!saved) return true;
    const line = lines.find((candidate) => candidate.key === target);
    const off = (discount: DiscountValue) => line
      ? line.regularUnitPrice.amount - priceLine({ regularUnitPrice: line.regularUnitPrice, promotions: [], manual: discount }).unitPrice.amount
      : orderDiscountAmount(discount, products).amount;
    return off(value) > off(saved);
  };

  return {
    blocked: percent === null,
    maximum: percent === null ? null : discountMaximum(percent, lines),
    others: { amount: Number(onLines + onOrder) / 100, currency },
    refuses: (value) => {
      const next = stateWith(value);
      if (!raises(value, next.products)) return false;
      if (percent === null) return true;
      const taken = takenOnLines(next.priced) + takenOnOrder(next.order, next.products);
      return !withinDiscountCap(regularBaseOf(next.priced), taken, percent);
    },
  };
}
