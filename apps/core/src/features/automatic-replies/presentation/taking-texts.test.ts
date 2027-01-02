import { describe, expect, test } from "vitest";
import { contentFor } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { takingMessage, takingText } from "@core/src/features/automatic-replies/presentation/taking-texts";
import type { TakingContent, TakingDelivery } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { VariantId } from "@core/src/features/products/domain/product";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const content: TakingContent = {
  language: "es", products: [{ variantId: "variant" as VariantId, product: "Polo básico", values: ["Negro", "M"], quantity: 1 }],
  stillMissing: [], question: null, missing: [], methods: [], subtotal: money(35), discount: null, delivery: null, total: money(43),
  paymentMethods: [{ kind: "wallet", provider: "Yape", holder: "Kira Store", phone: "999111222" }], list: null, destination: null, dispatch: null,
};
const delivery = (changes: Partial<TakingDelivery> = {}): TakingDelivery =>
  ({ method: "home", cost: money(8), paidAtDestination: false, extraFee: null, ...changes });
const fee = (paidAtDestination: boolean) => ({ name: "Embalaje", amount: money(5), paidAtDestination });

describe("the texts of an order taking", () => {
  test.each([
    ["es", delivery(), "Envío: S/ 8.00."],
    ["es", delivery({ cost: money(0) }), "Envío: gratis."],
    ["es", delivery({ method: "store", cost: money(0) }), "Recojo en tienda: gratis."],
    ["es", delivery({ paidAtDestination: true }), "El envío cuesta S/ 8.00 y lo pagas al recibir."],
    ["es", delivery({ paidAtDestination: true, cost: null }), "El envío lo pagas al recibir."],
    ["es", delivery({ extraFee: fee(false) }), "Envío: S/ 8.00. Embalaje: S/ 5.00."],
    ["es", delivery({ extraFee: fee(true) }), "Embalaje: S/ 5.00, lo pagas al recibir."],
    ["pt", delivery(), "Entrega: S/ 8.00."],
    ["pt", delivery({ cost: money(0) }), "Entrega: grátis."],
    ["pt", delivery({ method: "store", cost: money(0) }), "Retirada na loja: grátis."],
    ["pt", delivery({ paidAtDestination: true }), "A entrega custa S/ 8.00 e você paga ao receber."],
    ["pt", delivery({ paidAtDestination: true, cost: null }), "A entrega você paga ao receber."],
    ["pt", delivery({ extraFee: fee(true) }), "Embalagem: S/ 5.00, você paga ao receber."],
  ] as const)("delivery and extra fee are said for each way of paying (%s, %o)", (language, given, said) => {
    const named = language === "pt" && given.extraFee ? { ...given, extraFee: { ...given.extraFee, name: "Embalagem" } } : given;
    expect(takingText({ ...content, language, delivery: named }, "total").replace(/\s/g, " ")).toContain(said);
  });

  test("the total message says the order, the amounts and how to pay", () => {
    expect(takingText({ ...content, delivery: delivery(), discount: money(5), missing: ["name"] }, "total").replace(/\s/g, " ")).toBe(
      "Tu pedido: 1 × Polo básico · Negro · M. Descuento: S/ 5.00. Envío: S/ 8.00. Total a pagar ahora: S/ 43.00. " +
      "Paga por Yape al 999111222, a nombre de Kira Store y envíame la captura por aquí. Además, envíame: tu nombre y apellido.");
  });

  test("a data request names the ways of receiving the store offers", () => {
    expect(takingText({ ...content, total: null, paymentMethods: [], missing: ["name", "method"], methods: ["home", "store"] }, "data").replace(/\s/g, " ")).toBe(
      "Tu pedido: 1 × Polo básico · Negro · M. Subtotal: S/ 35.00. Para continuar, envíame: tu nombre y apellido y " +
      "cómo lo quieres recibir (a domicilio, con tu dirección o recojo en tienda).");
  });

  test("agencies go as a list with its button and section title", () => {
    const list = { widened: { district: "San Isidro", to: "province" as const, name: "Lima" }, offers: [{ optionId: "option" as DeliveryOptionId,
      agencyId: "agency" as DeliveryAgencyId, name: "Shalom Cayma", courier: "Shalom", address: "Av. Cayma 412", total: money(35),
      atDestination: { amount: money(8), unpricedDelivery: false } }] };
    const text = takingText({ ...content, total: null, list }, "total");
    expect(text).toContain("No hay agencias en San Isidro; estas son las de la provincia de Lima.");
    expect(text).toContain("Elige tu agencia: ahí ves el total con el envío.");
    const message = takingMessage("reply", { ...content, total: null, list }, text);
    expect(message).toMatchObject({ kind: "list", button: "Elegir agencia", sectionTitle: "Agencias" });
    expect(message.kind === "list" && message.rows[0].description!.replace(/\s/g, " ")).toBe("Av. Cayma 412 · Total S/ 35.00 + S/ 8.00 al recoger");
    expect(takingMessage("reply", { ...content, language: "pt", total: null, list }, text)).toMatchObject({ sectionTitle: "Agências", button: "Escolher agência" });
  });

  test("after a capture the only agency is named with its address and no total", () => {
    const captured = contentFor({ ...content, missing: ["document"], destination: { method: "agency", name: "Shalom Cayma", address: "Av. Cayma 412" } }, "still_missing", true);
    expect(takingText(captured, "still_missing")).toBe("Tu agencia: Shalom Cayma, Av. Cayma 412. Para terminar tu pedido falta: el DNI de quien recoge.");
  });

  const home = { method: "home" as const, name: "Delivery", address: "Av. Cayma 412", district: "Cayma" };

  test("a closing without dispatch days says no date", () => {
    const closing = { ...content, total: null, delivery: delivery(), destination: home };
    expect(takingText(closing, "closing")).toBe("¡Todo listo! Confirmamos tu pago. Te enviamos 1 × Polo básico · Negro · M a Av. Cayma 412, Cayma. Ya lo estamos preparando.");
    expect(takingText({ ...closing, language: "pt" }, "closing")).toContain("Já estamos preparando.");
  });

  test.each([
    ["es", "¡Todo listo! Confirmamos tu pago. Te enviamos 1 × Polo básico · Negro · M a Av. Cayma 412, Cayma."],
    ["pt", "Tudo pronto! Confirmamos seu pagamento. Enviamos 1 × Polo básico · Negro · M para Av. Cayma 412, Cayma."],
  ] as const)("the closing of an order that already left says no day and not that it is being prepared (%s)", (language, said) => {
    expect(takingText({ ...content, language, total: null, delivery: delivery(), destination: home, left: true }, "closing")).toBe(said);
  });

  test.each([
    ["es", "Sale el mar 5 ene y llega aproximadamente el jue 7 ene."],
    ["pt", "Sai na ter"],
  ] as const)("a closing says its days (%s)", (language, said) => {
    const dispatch = { day: "2027-01-05", arrival: "2027-01-07" } as never;
    expect(takingText({ ...content, language, total: null, delivery: delivery(), destination: home, dispatch }, "closing")).toContain(said);
  });

  const agencyDestination = { method: "agency" as const, name: "Shalom Cayma", address: "Av. Cayma 412" };

  test("the total names the only agency", () => {
    expect(takingText({ ...content, delivery: delivery({ method: "agency" }), destination: agencyDestination }, "total"))
      .toContain("Tu agencia: Shalom Cayma, Av. Cayma 412.");
  });

  test.each([
    ["es", "El envío cuesta S/ 8.00 y lo pagas al recibir. Embalaje: S/ 5.00, lo pagas al recibir."],
    ["pt", "A entrega custa S/ 8.00 e você paga ao receber. Embalaje: S/ 5.00, você paga ao receber."],
  ] as const)("without a total, what is paid at the agency is said and no other amount (%s)", (language, said) => {
    const paidThere = delivery({ method: "agency", paidAtDestination: true, extraFee: fee(true) });
    const text = takingText(contentFor({ ...content, language, missing: ["document"], delivery: paidThere, destination: agencyDestination }, "still_missing", true),
      "still_missing").replace(/\s/g, " ");
    expect(text).toContain(said);
    expect(text).not.toContain("43.00");
  });

  test("a row without a total says what is paid on collecting", () => {
    const list = { widened: null, offers: [{ optionId: "option" as DeliveryOptionId, agencyId: "agency" as DeliveryAgencyId, name: "Shalom Cayma", courier: "Shalom",
      address: "Av. Cayma 412", total: null, atDestination: { amount: money(8), unpricedDelivery: false } }] };
    const message = takingMessage("reply", { ...content, total: null, list }, "");
    expect(message.kind === "list" && message.rows[0].description!.replace(/\s/g, " ")).toBe("Av. Cayma 412 · + S/ 8.00 al recoger");
  });

  test("a list is not asked again in words", () => {
    const list = { widened: null, offers: [{ optionId: "option" as DeliveryOptionId, agencyId: "agency" as DeliveryAgencyId, name: "Shalom Cayma", courier: "Shalom",
      address: null, total: money(43), atDestination: { amount: null, unpricedDelivery: false } }] };
    expect(takingText({ ...content, total: null, list, missing: ["agency"] }, "total")).not.toContain("tu agencia.");
    expect(takingText({ ...content, total: null, list, missing: ["agency", "name"] }, "total")).toContain("Además, envíame: tu nombre y apellido.");
  });
});
