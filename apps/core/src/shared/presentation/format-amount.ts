import type { Currency, Money } from "@shared/money";

/** Each currency is written as its country writes it, whatever language the reader uses. */
const currencyLocales: Readonly<Record<Currency, string>> = { PEN: "es-PE", USD: "en-US", COP: "es-CO", ARS: "es-AR", CLP: "es-CL", BRL: "pt-BR" };

/** An amount as replies and seller notices write it. */
export const formatAmount = ({ amount, currency }: Money) =>
  new Intl.NumberFormat(currencyLocales[currency], { style: "currency", currency, minimumFractionDigits: 2 }).format(amount).replace(/\s/g, " ");
