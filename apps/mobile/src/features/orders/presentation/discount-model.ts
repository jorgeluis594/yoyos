/** What the screens say about a discount and what the discount form accepts. */
import type { TFunction } from "i18next";
import { sellerCapOf, type SellerCap, type SellerCapLine } from "@shared/discount-cap";
import type { DiscountLimitResponse } from "@shared/contracts/order-discounts";
import { orderDiscountAmount, priceLine, type DiscountValue, type Promotion } from "@shared/discounts";
import { err, ok } from "@shared/functional";
import { subtract, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { FreeDeliveryLoss, ManualDiscountInput, SellerDiscountLimit } from "@mobile/features/orders/domain/order-discounts";
import { normalizeDecimalInput } from "@mobile/shared/decimal-input";

export type FormatMoney = (value: Money) => string;

export const discountValueText = (value: DiscountValue, t: TFunction, format: FormatMoney, perUnit: boolean) =>
  value.kind === "percent" ? t("orderDiscounts.percentText", { percent: value.percent })
    : perUnit ? t("orderDiscounts.perUnit", { amount: format(value.amount) }) : format(value.amount);

type Mark = Readonly<{ regularUnitPrice: Money; unitPrice: Money; promotion: Promotion | null; manual: (ManualDiscountInput & Readonly<{ givenBy?: Readonly<{ name: string }> }>) | null }>;

/**
 * The one mark under a line, or null when it is charged at its regular price: a line can keep a promotion that is not applied.
 * «Descuento 10 % · Rosa Díaz · Cliente frecuente» or «Promoción Semana del polo · 20 %».
 */
export function lineMark({ regularUnitPrice, unitPrice, promotion, manual }: Mark, t: TFunction, format: FormatMoney): string | null {
  if (regularUnitPrice.amount <= unitPrice.amount) return null;
  const promotions = promotion ? [promotion] : [];
  if (manual && priceLine({ regularUnitPrice, promotions, manual: manual.value }).applied === "manual")
    return t("orderDiscounts.manualMark", { detail: manualDetail(manual, t, format, true) });
  return promotion ? t("orderDiscounts.promotionMark", { name: promotion.name, value: discountValueText(promotion.value, t, format, true) }) : null;
}

/** «10 % · Rosa Díaz · Cliente frecuente». */
export const manualDetail = (manual: NonNullable<Mark["manual"]>, t: TFunction, format: FormatMoney, perUnit: boolean) =>
  [discountValueText(manual.value, t, format, perUnit),
    // An empty stored name is a deleted account; a discount without giver shows none.
    manual.givenBy && (manual.givenBy.name || t("orderDiscounts.deletedAccount")), manual.reason].filter(Boolean).join(" · ");

export type DiscountTarget =
  | Readonly<{ kind: "line"; regularUnitPrice: Money; quantity: number; promotion: Promotion | null;
    /** The other lines and the order discount, to know whether something is left to charge. */
    rest: (unitPrice: Money) => Money | null }>
  | Readonly<{ kind: "order"; products: Money }>;

export type DiscountForm = Readonly<{ kind: DiscountValue["kind"]; value: string; reason: string }>;
export type DiscountFormError = Readonly<{ code: "percentOnLine" | "percentOnOrder" | "amountInvalid" | "overPrice" | "leaveSomething" | "promotionWins"; message: string }>;
const invalid = (code: DiscountFormError["code"]) => err<DiscountFormError>({ code, message: "Invalid discount" });

export const discountFormOf = (current: ManualDiscountInput | null): DiscountForm => !current ? { kind: "percent", value: "", reason: "" }
  : { kind: current.value.kind, value: String(current.value.kind === "percent" ? current.value.percent : current.value.amount.amount), reason: current.reason ?? "" };

function typedValue(form: DiscountForm, target: DiscountTarget): Result<DiscountValue, DiscountFormError> {
  if (form.kind === "percent") {
    const percent = Number(form.value.trim());
    const max = target.kind === "line" ? 100 : 99;
    return /^\d+$/.test(form.value.trim()) && percent >= 1 && percent <= max ? ok({ kind: "percent", percent })
      : invalid(target.kind === "line" ? "percentOnLine" : "percentOnOrder");
  }
  const text = normalizeDecimalInput(form.value.trim());
  const amount = Number(text);
  const currency = target.kind === "line" ? target.regularUnitPrice.currency : target.products.currency;
  return /^\d{1,9}(\.\d{1,2})?$/.test(text) && amount > 0 ? ok({ kind: "amount", amount: { amount, currency } }) : invalid("amountInvalid");
}

export type DiscountPreview = Readonly<{ discount: ManualDiscountInput; off: Money; rest: Money }>;

/** The discount the form describes, with what it takes off and what remains, or why it cannot be applied. */
export function readDiscountForm(form: DiscountForm, target: DiscountTarget): Result<DiscountPreview, DiscountFormError> {
  const value = typedValue(form, target);
  if (!value.success) return value;
  const discount = { value: value.data, reason: form.reason.trim() || null };
  if (target.kind === "order") {
    const off = orderDiscountAmount(value.data, target.products);
    const rest = subtract(off)(target.products);
    if (!rest.success || (value.data.kind === "amount" && value.data.amount.amount >= target.products.amount) || rest.data.amount <= 0) return invalid("leaveSomething");
    return ok({ discount, off, rest: rest.data });
  }
  const { regularUnitPrice, quantity, promotion } = target;
  if (value.data.kind === "amount" && value.data.amount.amount > regularUnitPrice.amount) return invalid("overPrice");
  const priced = priceLine({ regularUnitPrice, promotions: promotion ? [promotion] : [], manual: value.data });
  if (priced.applied !== "manual") return invalid("promotionWins");
  const left = target.rest(priced.unitPrice);
  if (left && left.amount <= 0) return invalid("leaveSomething");
  const cents = (amount: number) => Math.round(amount * 100);
  const currency = regularUnitPrice.currency;
  return ok({ discount, off: { amount: (cents(regularUnitPrice.amount) - cents(priced.unitPrice.amount)) * quantity / 100, currency },
    rest: { amount: cents(priced.unitPrice.amount) * quantity / 100, currency } });
}

/** The cap a discount form works under; null for a person without one. */
export const sellerCapFor = (limit: DiscountLimitResponse | undefined, input: Readonly<{ lines: readonly SellerCapLine[]; order: DiscountValue | null;
  target: string | null; saved: DiscountValue | null }>): SellerCap | null =>
  !limit || limit.kind === "unlimited" ? null : sellerCapOf({ ...input, percent: limit.kind === "percent" ? limit.percent : null });

/** «Tu máximo para este pedido: …» and, when other discounts already take from it, «Ya hay …». */
export function capNote(cap: SellerCap, t: TFunction, format: FormatMoney, newSale = false): string {
  if (!cap.maximum) return t(newSale ? "orderDiscounts.stopped" : "orderDiscounts.lowerOnly");
  return [t("orderDiscounts.givenText", { maximum: format(cap.maximum) }), ...(cap.others.amount > 0 ? [t("orderDiscounts.others", { amount: format(cap.others) })] : [])].join(" ");
}

export type DiscountRefusal = Readonly<{ title: string; text: string }>;

export type DiscountRefusalCode = "DISCOUNTS_COVER_PRODUCTS" | "SELLER_DISCOUNT_LIMIT" | "INVALID_DISCOUNT";

/** What a save refused because of the discounts says. */
export function discountRefusalText(code: DiscountRefusalCode, limit: SellerDiscountLimit | undefined, t: TFunction, format: FormatMoney): DiscountRefusal {
  if (code === "INVALID_DISCOUNT") return { title: t("orderDiscounts.invalidTitle"), text: t("orderDiscounts.invalidText") };
  if (code === "DISCOUNTS_COVER_PRODUCTS") return { title: t("orderDiscounts.coverTitle"), text: t("orderDiscounts.coverText") };
  // Core's amounts did not come: still a refusal of the cap, not of discounts that cover the order.
  if (!limit) return { title: t("orderDiscounts.givenTitle"), text: t("orderDiscounts.askText") };
  const values = { discounts: format(limit.discounts), maximum: limit.maximum ? format(limit.maximum) : "" };
  if (limit.cause === "given") return limit.maximum ? { title: t("orderDiscounts.givenTitle"), text: t("orderDiscounts.givenText", values) }
    : { title: t("orderDiscounts.stoppedTitle"), text: t("orderDiscounts.askText") };
  return limit.maximum ? { title: t("orderDiscounts.overTitle"), text: t("orderDiscounts.overText", values) }
    : { title: t("orderDiscounts.noCapTitle"), text: t("orderDiscounts.noCapText", values) };
}

/** The same refusal where there is no dialog title: in a line of text. */
export function discountRefusalLine(limit: SellerDiscountLimit | undefined, t: TFunction, format: FormatMoney): string {
  const { title, text } = discountRefusalText("SELLER_DISCOUNT_LIMIT", limit, t, format);
  return `${title}. ${text}`;
}

export function freeDeliveryLossText(loss: FreeDeliveryLoss, documentLive: boolean, t: TFunction, format: FormatMoney) {
  const values = { products: format(loss.products), minimum: format(loss.minimum), delivery: format(loss.deliveryCharge), total: format(loss.total) };
  const atDestination = loss.reason === "at_destination";
  const text = t(atDestination ? "orderDiscounts.lossAtDestination" : loss.reason === "minimum" ? "orderDiscounts.lossMinimum" : "orderDiscounts.lossOption", values);
  return { title: t("orderDiscounts.lossTitle"), text: documentLive ? `${text} ${t("orderDiscounts.documentUnchanged")}` : text,
    accept: t(atDestination ? "orderDiscounts.lossAcceptAtDestination" : "orderDiscounts.lossAccept") };
}
