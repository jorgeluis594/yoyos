/** The discounts of a sale or an edit on the phone. Every amount comes from the shared engine; core decides when saving. */
import { orderDiscountAmount, priceLine, type DiscountValue, type FreeDeliveryTerms, type Promotion } from "@shared/discounts";
import type { Money } from "@shared/money";

/** A discount given by hand, as the phone sends it: who gave it is core's. */
export type ManualDiscountInput = Readonly<{ value: DiscountValue; reason: string | null }>;
export type SellerDiscountLimit = Readonly<{ cause: "given" | "weighs_more"; maximum: Money | null; discounts: Money }>;
export type FreeDeliveryLoss = Readonly<{ reason: "minimum" | "option" | "at_destination"; minimum: Money; products: Money; deliveryCharge: Money; total: Money }>;

/** What a saved line was charged with: its price before discounts and what reached it. */
export type LineTerms = Readonly<{ regularUnitPrice: Money; promotion: Promotion | null; manual: ManualDiscountInput | null }>;
/** The discounts changed while editing, by item id; absent keeps the stored one, `null` removes it. */
export type EditDiscounts = Readonly<{ lines: Readonly<Record<string, ManualDiscountInput | null>>; order?: ManualDiscountInput | null }>;
export const noEditDiscounts: EditDiscounts = { lines: {} };

/** The discounts of a saved order, as far as the phone's estimates read them. */
export type OrderDiscounts = Readonly<{
  lines: readonly (LineTerms & Readonly<{ itemId: string }>)[];
  order: (ManualDiscountInput & Readonly<{ amount: Money }>) | null;
  freeDelivery: Readonly<{ terms: FreeDeliveryTerms; given: Money }> | null;
}>;
type Order = Readonly<{ discounts?: OrderDiscounts }>;

/** The terms of a line with the change being edited, or undefined when it has no discount at all. */
export function lineTermsOf(order: Order, item: Readonly<{ id: string; unitPrice: Money }>, edit: EditDiscounts = noEditDiscounts): LineTerms | undefined {
  const stored = order.discounts?.lines.find((line) => line.itemId === item.id);
  const changed = edit.lines[item.id];
  if (!stored && !changed) return undefined;
  return { regularUnitPrice: stored?.regularUnitPrice ?? item.unitPrice, promotion: stored?.promotion ?? null,
    manual: changed !== undefined ? changed : stored?.manual ?? null };
}

/** The order discount with the change being edited. */
export const orderDiscountOf = (order: Order, edit: EditDiscounts = noEditDiscounts): ManualDiscountInput | null =>
  edit.order !== undefined ? edit.order : order.discounts?.order ?? null;

export const unitPriceWith = (terms: LineTerms, regularUnitPrice: Money): Money =>
  priceLine({ regularUnitPrice, promotions: terms.promotion ? [terms.promotion] : [], manual: terms.manual?.value ?? null }).unitPrice;

export const discountOnProducts = (discount: ManualDiscountInput | null, products: Money): Money =>
  discount ? orderDiscountAmount(discount.value, products) : { amount: 0, currency: products.currency };

export const sameDiscountValue = (a: DiscountValue, b: DiscountValue) => a.kind === "percent"
  ? b.kind === "percent" && a.percent === b.percent
  : b.kind === "amount" && a.amount.amount === b.amount.amount && a.amount.currency === b.amount.currency;
