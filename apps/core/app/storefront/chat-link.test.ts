import { describe, expect, test } from "vitest";
import resources from "@core/app/locales";
import { chatLink, type ChatText } from "@core/app/storefront/chat-link";

const chat = { phone: "51987654321", storeUrl: "https://tienda.yoyos.lat/" };
const catalog = resources.es.translation.catalogStorefront as Record<string, string>;
/** The catalog's Spanish templates, filled the way the translator fills them. */
const fill = (key: string, values: Readonly<Record<string, string>>) => Object.entries(values).reduce((message, [name, value]) => message.replaceAll(`{{${name}}}`, value), catalog[key]!);
const text: ChatText = { store: (values) => fill("storeMessage", values), product: (values) => fill("productMessage", values), productOptions: (values) => fill("productOptionsMessage", values) };
const product = { id: "p-1", name: "Vestido Lila Midi" };
const messageOf = (link: string) => decodeURIComponent(new URL(link).searchParams.get("text") ?? "");

describe("chatLink", () => {
  test("prefills the product, its combination and its link for Pedir por WhatsApp", () => {
    const link = chatLink(chat, { kind: "product", product, options: ["M", "Azul"] }, text);
    expect(link.startsWith("https://wa.me/51987654321?text=")).toBe(true);
    expect(messageOf(link)).toBe("Hola, me interesa Vestido Lila Midi en M · Azul: https://tienda.yoyos.lat/productos/p-1");
  });

  test("prefills the product and its link when nothing is chosen", () => {
    expect(messageOf(chatLink(chat, { kind: "product", product, options: [] }, text))).toBe("Hola, me interesa Vestido Lila Midi: https://tienda.yoyos.lat/productos/p-1");
  });

  test("prefills the store link for the floating button", () => {
    expect(messageOf(chatLink(chat, { kind: "store" }, text))).toBe("Hola, vi tu catálogo y tengo una consulta: https://tienda.yoyos.lat/");
  });

  test("never writes price, stock or quantity in a message", () => {
    const messages = [chatLink(chat, { kind: "store" }, text), chatLink(chat, { kind: "product", product, options: ["M"] }, text)].map(messageOf);
    for (const message of messages) expect(message).not.toMatch(/S\/ ?\d|stock|cantidad|unidad|\d+[.,]\d{2}/i);
  });
});
