import type { TFunction } from "i18next";
import { orderDiscountAmount, priceLine, type DiscountValue, type PricedLine, type Promotion } from "@shared/discounts";
import { add, multiply, subtract, type Money } from "@shared/money";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { personNameText } from "@core/src/features/users/presentation/person-name-text";
import type { DraftDiscount } from "@core/src/features/orders/presentation/order-view-state";

/** What the discount surfaces say and check. Pure; core decides on save. */

export type FormatAmount = (money: Money) => string;

export const discountValueText = (t: TFunction, value: DiscountValue, money: FormatAmount, perUnit: boolean): string =>
  value.kind === "percent" ? t("orderDiscounts.value.percent", { percent: value.percent })
    : perUnit ? t("orderDiscounts.value.perUnit", { amount: money(value.amount) }) : money(value.amount);

/** «Descuento 10 % · Rosa Díaz · Cliente frecuente»; `author` is the person typing, for a discount not saved yet. */
export function manualMarkText(t: TFunction, discount: DraftDiscount, author: string, money: FormatAmount, perUnit: boolean): string {
  const lead = t("orderDiscounts.mark.manual", { value: discountValueText(t, discount.value, money, perUnit) });
  return [lead, discount.givenBy === null ? author : personNameText(t, discount.givenBy), discount.reason].filter(Boolean).join(" · ");
}

/** The one mark under a line, only when it is charged under its regular price. */
export function lineMarkText(t: TFunction, priced: PricedLine, discount: DraftDiscount | null | undefined, author: string, money: FormatAmount): string | null {
  if (priced.unitPrice.amount >= priced.regularUnitPrice.amount) return null;
  if (priced.applied === "manual" && discount) return manualMarkText(t, discount, author, money, true);
  return priced.promotion ? t("orderDiscounts.mark.promotion", { name: priced.promotion.name, value: discountValueText(t, priced.promotion.value, money, true) }) : null;
}

/** The price one unit of a sale price costs with the promotions, or null when none reaches it. */
export function promotedPrice(regular: Money, promotions: readonly Promotion[]): Money | null {
  const price = priceLine({ regularUnitPrice: regular, promotions, manual: null }).unitPrice;
  return price.amount < regular.amount ? price : null;
}

/** What the discount form works on: one line, or the whole order over the products after their discounts. */
export type DiscountTarget =
  | Readonly<{ scope: "line"; regular: Money; quantity: number; promotions: readonly Promotion[]; otherProducts: Money; orderDiscount: DiscountValue | null }>
  | Readonly<{ scope: "order"; products: Money }>;

export type DiscountProblem = "percent" | "amount" | "overPrice" | "leaveSomething" | "promotion" | "nothing";
export type CheckedDiscount = Readonly<{ value: DiscountValue; off: Money; left: Money }>;

export const maxPercentOf = (target: DiscountTarget) => target.scope === "line" ? 100 : 99;

function parseValue(kind: DiscountValue["kind"], text: string, target: DiscountTarget): Result<DiscountValue, Readonly<{ code: DiscountProblem; message: string }>> {
  const typed = text.trim().replace(",", ".");
  const problem = (code: DiscountProblem) => err({ code, message: code });
  if (kind === "percent") {
    const percent = Number(typed);
    return /^\d+$/.test(typed) && percent >= 1 && percent <= maxPercentOf(target) ? ok({ kind, percent }) : problem("percent");
  }
  const amount = Number(typed);
  const currency = target.scope === "line" ? target.regular.currency : target.products.currency;
  return /^\d{1,9}(\.\d{1,2})?$/.test(typed) && amount > 0 ? ok({ kind, amount: { amount, currency } }) : problem("amount");
}

/** The typed value with what it takes off and what remains, or why the form refuses it. */
export function checkDiscount(kind: DiscountValue["kind"], text: string, target: DiscountTarget): Result<CheckedDiscount, Readonly<{ code: DiscountProblem; message: string }>> {
  const problem = (code: DiscountProblem) => err({ code, message: code });
  const parsed = parseValue(kind, text, target);
  if (!parsed.success) return parsed;
  const value = parsed.data;
  if (target.scope === "order") {
    const off = orderDiscountAmount(value, target.products);
    if (value.kind === "amount" && value.amount.amount >= target.products.amount) return problem("leaveSomething");
    if (off.amount <= 0) return problem("nothing");
    const left = subtract(off)(target.products);
    return left.success && left.data.amount > 0 ? ok({ value, off, left: left.data }) : problem("leaveSomething");
  }
  if (value.kind === "amount" && value.amount.amount > target.regular.amount) return problem("overPrice");
  const priced = priceLine({ regularUnitPrice: target.regular, promotions: target.promotions, manual: value });
  if (priced.applied !== "manual") return problem(priced.promotion ? "promotion" : "nothing");
  const left = multiply(priced.unitPrice)(target.quantity);
  const regular = multiply(target.regular)(target.quantity);
  if (!left.success || !regular.success) return problem("amount");
  const off = subtract(left.data)(regular.data);
  const products = add(left.data)(target.otherProducts);
  if (!off.success || !products.success) return problem("amount");
  const orderOff = target.orderDiscount ? orderDiscountAmount(target.orderDiscount, products.data).amount : 0;
  return products.data.amount - orderOff > 0 ? ok({ value, off: off.data, left: left.data }) : problem("leaveSomething");
}
