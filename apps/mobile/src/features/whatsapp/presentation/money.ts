type Money = Readonly<{ amount: number; currency: string }>;

/** The same locales as the order list, so the amounts read the same. */
export const moneyLocale = (language: string) => language === "pt-BR" ? "pt-BR" : "es-PE";

export const formatMoney = (value: Money, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: value.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value.amount);
