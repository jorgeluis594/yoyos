import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { formatCurrency } from "@core/app/format-currency";

/** A delivery covered by free delivery: its cost struck through next to «Gratis». */
export function FreeDeliveryPrice({ cost, className }: Readonly<{ cost: Money; className?: string }>) {
  const { t, i18n } = useTranslation();
  const regular = formatCurrency(cost.amount, cost.currency, i18n.language);
  const price = t("checkoutSections.free");
  return <ReducedPrice regular={regular} price={price} spokenText={t("checkoutCustomer.priceBefore", { regular, price })} className={className} />;
}
