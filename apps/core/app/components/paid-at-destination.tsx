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

const markLayout = { inline: "inline-flex", underLabel: "mt-0.5 flex w-fit text-xs" } as const;

/** «Pago en destino» as an icon with its visible name, so the agreement never depends on color or on the icon alone.
 * Under a summary label it goes on its own line, so the amount keeps its place in the value column. */
export function PaidAtDestinationMark({ layout = "inline" }: Readonly<{ layout?: keyof typeof markLayout }>) {
  const { t } = useTranslation();
  return <span className={`${markLayout[layout]} items-center gap-1 whitespace-nowrap`}><HandCoins aria-hidden="true" className={layout === "inline" ? "size-4 shrink-0" : "size-3.5 shrink-0"} />{t("paidAtDestination.label")}</span>;
}

/** «La entrega cuesta S/ 12.00 y se paga en destino.» for the screens after the buyer paid. */
export function DestinationFeeSentence({ fee }: Readonly<{ fee: Money }>) {
  const { t, i18n } = useTranslation();
  return <p>{t("paidAtDestination.sentence", { amount: formatCurrency(fee.amount, fee.currency, i18n.language) })}</p>;
}
