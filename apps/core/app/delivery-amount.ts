import type { TFunction } from "i18next";
import type { Money } from "@shared/money";
import { formatCurrency } from "@core/app/format-currency";

/** What a delivery shows where its amount goes: «Se paga en destino» without a price, the «free» text only for a prepaid zero, the amount otherwise. */
export function deliveryAmountText(price: Money | null, deliveryPayment: "prepaid" | "at_destination" | null, t: TFunction, language: string, freeKey: "checkoutDelivery.free" | "checkoutSections.free" | "deliveryZones.free"): string {
  if (price === null) return t("paidAtDestination.unpriced");
  return price.amount === 0 && deliveryPayment !== "at_destination" ? t(freeKey) : formatCurrency(price.amount, price.currency, language);
}

/** Whether free delivery covers this cost: core charges 0 for a prepaid cost above 0. A delivery paid at destination never reads «Gratis». */
export function isDeliveryGiven(price: Money | null, deliveryCharge: Money | undefined, deliveryPayment: "prepaid" | "at_destination" | null): boolean {
  return deliveryPayment !== "at_destination" && price !== null && price.amount > 0 && deliveryCharge?.amount === 0;
}
