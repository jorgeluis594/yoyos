import { createInstance } from "i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { deliveryAmountText } from "@core/app/delivery-amount";

const i18n = createInstance();
await i18n.init({ lng: "es", resources });
const pen = (amount: number) => ({ amount, currency: "PEN" as const });

test("deliveryAmountText shows Se paga en destino for null and Gratis only for a prepaid zero", () => {
  const text = (price: ReturnType<typeof pen> | null, payment: "prepaid" | "at_destination") => deliveryAmountText(price, payment, i18n.t, "es", "checkoutDelivery.free").replace(/\u00a0/g, " ");
  expect(text(null, "at_destination")).toBe("Se paga en destino");
  expect(text(pen(0), "prepaid")).toBe("Gratis");
  expect(text(pen(0), "at_destination")).toBe("S/ 0.00");
  expect(text(pen(12), "prepaid")).toBe("S/ 12.00");
});
