import type { ChatTarget } from "@core/app/storefront/storefront-data";

/** The three message templates of the catalog texts, each already bound to the catalog's translator. */
export type ChatText = Readonly<{
  store: (values: Readonly<{ link: string }>) => string;
  product: (values: Readonly<{ product: string; link: string }>) => string;
  productOptions: (values: Readonly<{ product: string; options: string; link: string }>) => string;
}>;
export type ChatMessage =
  | Readonly<{ kind: "store" }>
  /** `options` are the chosen combination's values in the cart's form («M», «Azul»); empty when nothing is chosen. */
  | Readonly<{ kind: "product"; product: Readonly<{ id: string; name: string }>; options: readonly string[] }>;

/** The only place that names the chat provider. A message names the product, its combination and a link, never price, stock or quantity. */
export function chatLink(chat: ChatTarget, message: ChatMessage, text: ChatText): string {
  return `https://wa.me/${chat.phone}?text=${encodeURIComponent(messageText(chat, message, text))}`;
}

function messageText({ storeUrl }: ChatTarget, message: ChatMessage, text: ChatText): string {
  if (message.kind === "store") return text.store({ link: storeUrl });
  const link = new URL(`productos/${message.product.id}`, storeUrl).href;
  if (message.options.length === 0) return text.product({ product: message.product.name, link });
  return text.productOptions({ product: message.product.name, options: message.options.join(" · "), link });
}
