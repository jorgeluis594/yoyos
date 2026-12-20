import { describe, expect, test } from "vitest";
import type { CheckoutLinkState } from "@core/src/features/orders/application/checkout-url";
import type { ContactDetails } from "@core/src/features/contacts";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { withSendUrl } from "@core/src/features/orders/presentation/checkout-link-json";

const ready: CheckoutLinkState = { kind: "ready", url: "https://kira.yoyos.lat/checkout/o-1042", sendUrl: null };
const contact = (phone: string | null) => ({ phone, username: null }) as unknown as ContactDetails;
const number = 1042 as OrderNumber;
const order = (phone: string | null) => ({ number, buyerContact: contact(phone) });
const store = (language: "es" | "pt") => ({ name: "Kira Store", language });

describe("withSendUrl", () => {
  test("builds the send address with the contact number digits and the encoded Spanish message", () => {
    const state = withSendUrl(ready, order("+51987654321"), store("es"));
    expect(state).toEqual({ ...ready, sendUrl: `https://wa.me/51987654321?text=${encodeURIComponent("¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: https://kira.yoyos.lat/checkout/o-1042")}` });
  });

  test("builds the Portuguese message for a business in Brazil", () => {
    const state = withSendUrl(ready, order("+5511987654321"), store("pt"));
    expect(state.kind === "ready" && decodeURIComponent(state.sendUrl!.split("?text=")[1]!)).toBe("Olá! Aqui está o seu pedido #1042 de Kira Store. Revise e confirme aqui: https://kira.yoyos.lat/checkout/o-1042");
  });

  test("the checkout link has no send address when the contact has no number", () => {
    expect(withSendUrl(ready, order(null), store("es"))).toEqual(ready);
    expect(withSendUrl(ready, { number, buyerContact: null }, store("es"))).toEqual(ready);
  });

  test("leaves a link that is not ready as it is", () => {
    expect(withSendUrl({ kind: "subdomain_required" }, order("+51987654321"), store("es"))).toEqual({ kind: "subdomain_required" });
  });
});
