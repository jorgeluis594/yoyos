import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";

type Values = Readonly<{ number: number; store: string; link: string }>;

const texts: Readonly<Record<BuyerLanguage, (values: Values) => string>> = {
  es: ({ number, store, link }) => `¡Hola! Aquí está tu pedido #${number} de ${store}. Revísalo y confírmalo aquí: ${link}`,
  pt: ({ number, store, link }) => `Olá! Aqui está o seu pedido #${number} de ${store}. Revise e confirme aqui: ${link}`,
};

/** The message the seller sends with the order link, in the buyer's language (the business's country), whatever language the seller's interface uses. */
export function orderSendMessage(language: BuyerLanguage, values: Values): string {
  return texts[language](values);
}
