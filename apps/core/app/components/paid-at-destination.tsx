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

/** «Pago en destino» as an icon with its visible name, so the agreement never depends on color or on the icon alone. */
export function PaidAtDestinationMark({ className = "" }: Readonly<{ className?: string }>) {
  const { t } = useTranslation();
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap ${className}`}><HandCoins aria-hidden="true" className="size-4 shrink-0" />{t("paidAtDestination.label")}</span>;
}

/** «La entrega cuesta S/ 12.00 y se paga en destino.» for the screens after the buyer paid. */
export function DestinationFeeSentence({ fee }: Readonly<{ fee: Money }>) {
  const { t, i18n } = useTranslation();
  return <p>{t("paidAtDestination.sentence", { amount: formatCurrency(fee.amount, fee.currency, i18n.language) })}</p>;
}
