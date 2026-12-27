import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";

export function useMoney(): (value: Money) => string {
  const { i18n } = useTranslation();
  const locale = i18n.language === "pt-BR" ? "pt-BR" : "es-PE";
  return ({ amount, currency }) => new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}
