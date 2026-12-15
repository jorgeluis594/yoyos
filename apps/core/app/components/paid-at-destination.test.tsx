// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { DestinationFeeSentence, destinationDeliveryOf } from "@core/app/components/paid-at-destination";

const fee = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const } };
async function sentence(language: string, delivery: Parameters<typeof DestinationFeeSentence>[0]["delivery"], extraFee = null as typeof fee | null) {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: language, resources, interpolation: { escapeValue: false } });
  const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><DestinationFeeSentence delivery={delivery} extraFee={extraFee} /></I18nextProvider>);
  const host = document.createElement("div");
  host.innerHTML = html;
  return (host.textContent ?? "").replace(/\u00a0/g, " ");
}

test("closing sentence for an unpriced delivery with a prepaid fee is only La entrega se paga en destino", async () => {
  expect(await sentence("es", { kind: "unpriced" })).toBe("La entrega se paga en destino.");
});

test("closing sentence for an unpriced delivery with a fee at destination keeps the fee in its own sentence", async () => {
  expect(await sentence("es", { kind: "unpriced" }, fee)).toBe("La entrega se paga en destino. También se paga en destino: Embalaje S/ 5.00.");
});

test("a priced delivery keeps today's sentence", async () => {
  expect(await sentence("es", { kind: "priced", amount: { amount: 12, currency: "PEN" } })).toBe("La entrega cuesta S/ 12.00 y se paga en destino.");
});

test("checkout texts in Portuguese show Paga-se no destino", async () => {
  expect(await sentence("pt", { kind: "unpriced" })).toBe("A entrega é paga no destino.");
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "pt", resources });
  expect(i18n.t("paidAtDestination.unpriced")).toBe("Paga-se no destino");
});

test("destinationDeliveryOf tells a priced, an unpriced and a prepaid delivery apart", () => {
  const home = (deliveryPayment: "prepaid" | "at_destination") => ({ method: "home", pricing: { deliveryPayment } }) as never;
  expect(destinationDeliveryOf({ delivery: home("at_destination"), deliveryCost: null })).toEqual({ kind: "unpriced" });
  expect(destinationDeliveryOf({ delivery: home("at_destination"), deliveryCost: { amount: 12, currency: "PEN" } })).toEqual({ kind: "priced", amount: { amount: 12, currency: "PEN" } });
  expect(destinationDeliveryOf({ delivery: home("prepaid"), deliveryCost: { amount: 12, currency: "PEN" } })).toBeNull();
});
