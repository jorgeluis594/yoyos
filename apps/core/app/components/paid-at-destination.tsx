import { useTranslation } from "react-i18next";
import { HandCoins } from "lucide-react";
import type { Money } from "@shared/money";
import type { PublicCheckoutResponse } from "@shared/contracts/order-checkout";
import { formatCurrency } from "@core/app/format-currency";

/** The delivery fee the buyer pays the courier on arrival, from a confirmed checkout; null when the delivery is prepaid or absent. */
export function destinationFeeOf(checkout: Pick<PublicCheckoutResponse, "delivery" | "deliveryCost">): Money | null {
  const { delivery } = checkout;
  return delivery && delivery.method !== "store" && delivery.pricing.deliveryPayment === "at_destination" ? checkout.deliveryCost : null;
}

/** The extra fee the buyer pays the courier on arrival; null when it is prepaid, absent or the delivery is store pickup. */
export type DestinationExtraFee = Readonly<{ name: string; amount: Money }>;
export function destinationExtraFeeOf(checkout: Pick<PublicCheckoutResponse, "delivery">): DestinationExtraFee | null {
  const { delivery } = checkout;
  const extraFee = delivery && delivery.method !== "store" ? delivery.pricing.extraFee : null;
  return extraFee && extraFee.payment === "at_destination" ? { name: extraFee.name, amount: extraFee.amount } : null;
}

const markLayout = { inline: "inline-flex", underLabel: "mt-0.5 flex w-fit text-xs" } as const;

/** «Pago en destino» as an icon with its visible name, so the agreement never depends on color or on the icon alone.
 * Under a summary label it goes on its own line, so the amount keeps its place in the value column. */
export function PaidAtDestinationMark({ layout = "inline" }: Readonly<{ layout?: keyof typeof markLayout }>) {
  const { t } = useTranslation();
  return <span className={`${markLayout[layout]} items-center gap-1 whitespace-nowrap`}><HandCoins aria-hidden="true" className={layout === "inline" ? "size-4 shrink-0" : "size-3.5 shrink-0"} />{t("paidAtDestination.label")}</span>;
}

/** «La entrega cuesta S/ 12.00 y se paga en destino.» for the screens after the buyer paid; with a fee at destination, one list: «Se paga en destino: Entrega S/ 12.00 · Embalaje S/ 5.00.».
 * The fee's name is the seller's text, so it is never put after an article. */
export function DestinationFeeSentence({ fee, extraFee = null }: Readonly<{ fee: Money | null; extraFee?: DestinationExtraFee | null }>) {
  const { t, i18n } = useTranslation();
  const amount = (money: Money) => formatCurrency(money.amount, money.currency, i18n.language);
  if (!extraFee && fee) return <p>{t("paidAtDestination.sentence", { amount: amount(fee) })}</p>;
  const items = [...(fee ? [t("paidAtDestination.deliveryItem", { amount: amount(fee) })] : []), ...(extraFee ? [`${extraFee.name} ${amount(extraFee.amount)}`] : [])];
  return items.length === 0 ? null : <p>{t("paidAtDestination.list", { items: items.join(" · ") })}</p>;
}
