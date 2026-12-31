import type { Currency, Money } from "@shared/money";

/** Each currency is written as its country writes it, whatever language the buyer writes in. */
const currencyLocales: Readonly<Record<Currency, string>> = { PEN: "es-PE", USD: "en-US", COP: "es-CO", ARS: "es-AR", CLP: "es-CL", BRL: "pt-BR" };

export const replyAmount = ({ amount, currency }: Money) =>
  new Intl.NumberFormat(currencyLocales[currency], { style: "currency", currency, minimumFractionDigits: 2 }).format(amount).replace(/\s/g, " ");
