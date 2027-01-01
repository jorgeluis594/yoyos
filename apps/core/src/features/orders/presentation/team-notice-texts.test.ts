import { expect, test } from "vitest";
import { handoverRefusals, type SaleDocumentId, type TeamNoticeContent } from "@core/src/features/orders/domain/team-notice";
import { teamNoticeText, type TeamNoticeNames } from "@core/src/features/orders/presentation/team-notice-texts";
import type { ProductId } from "@core/src/features/products/domain/product";

const saleDocumentId = "7b0f3b53-7c0a-4a53-9f43-0a3f9d0d7a11" as SaleDocumentId;
const polo = "9a1c2b3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d" as ProductId;
const order: TeamNoticeNames = { orderNumber: 1042, document: null, productNames: new Map([[polo, "Polo básico"]]) };
const noOrder: TeamNoticeNames = { ...order, orderNumber: null };
const boleta: TeamNoticeNames = { ...order, document: { kind: "consumer", number: "B001-124" } };
const notIssued = (kind: "consumer" | "business", reason: "buyer_document_missing" | "business_data_missing" | "invoicing_unavailable" | "failed"): TeamNoticeContent =>
  ({ kind: "document_not_issued", data: { kind, reason } });

/** One of each kind: a new kind does not compile until it is here, and then needs its text. */
const samples: { readonly [Kind in TeamNoticeContent["kind"]]: (TeamNoticeContent & { kind: Kind })["data"] } = {
  handover_unclear: {}, seller_wrote_first: {}, started_without_product: {},
  handover_refused: { reason: "no_stock", productId: polo },
  data_missing: { missing: ["district"], products: [] },
  district_not_covered: {}, total_changed: {}, delivery_raised_total: {}, message_not_sent: {}, closing_not_sent: {},
  out_of_stock: { productIds: [polo] }, paid_waiting_stock: { productIds: [polo] },
  free_messages_ending: {}, free_messages_used: {}, sending_stopped: {},
  document_not_issued: { kind: "consumer", reason: "failed" },
  document_rejected: { saleDocumentId }, document_to_send: { saleDocumentId },
};

test("every kind has a title and a body in each language", () => {
  for (const [kind, data] of Object.entries(samples))
    for (const locale of ["es", "pt-BR"] as const) {
      const text = teamNoticeText({ kind, data } as TeamNoticeContent, locale, boleta);
      expect(text, `${kind} ${locale}`).not.toBeNull();
      expect(`${text!.title} ${text!.body}`, `${kind} ${locale}`).not.toMatch(/undefined|null|\n|•/);
    }
});

test.each<[TeamNoticeContent, string, string]>([
  [{ kind: "handover_unclear", data: {} }, "Yoyos no tomó el pedido", "No quedó claro si le pasabas el chat. Pásalo otra vez si quieres que siga."],
  [{ kind: "seller_wrote_first", data: {} }, "Yoyos no tomó el pedido", "Escribiste después de pasar el chat. Pásalo otra vez si quieres que siga."],
  [{ kind: "started_without_product", data: {} }, "Revisa el pedido #1042", "Yoyos lo está tomando sin un producto que no reconoció. Agrégalo si corresponde."],
  [{ kind: "data_missing", data: { missing: ["district"], products: [] } }, "Faltan datos del pedido #1042", "Falta: distrito. Escríbele tú al cliente."],
  [{ kind: "data_missing", data: { missing: ["name", "district"], products: [{ productId: polo, options: ["Talla"] }] } }, "Faltan datos del pedido #1042",
    "Falta: talla de Polo básico, nombre y apellido y distrito. Escríbele tú al cliente."],
  [{ kind: "district_not_covered", data: {} }, "Faltan datos del pedido #1042", "No haces envíos a ese distrito. Escríbele tú al cliente."],
  [{ kind: "total_changed", data: {} }, "Pedido #1042 cambió", "Dile al cliente el nuevo total."],
  [{ kind: "delivery_raised_total", data: {} }, "Pedido #1042 cambió",
    "Se agregó el envío después de aprobar el pago. Mira en la captura si el cliente ya lo pagó y registra la diferencia."],
  [{ kind: "closing_not_sent", data: {} }, "Avísale al cliente del pedido #1042", "Ya está pagado y Yoyos no le escribió."],
  [{ kind: "paid_waiting_stock", data: { productIds: [polo] } }, "Avísale al cliente del pedido #1042", "Ya está pagado, pero falta stock de Polo básico."],
  [{ kind: "out_of_stock", data: { productIds: [polo] } }, "Revisa el chat", "El pedido #1042 no tiene stock suficiente de Polo básico."],
  [{ kind: "message_not_sent", data: {} }, "No pudimos responderle a un cliente", "Revisa el chat y contéstale."],
  [{ kind: "free_messages_ending", data: {} }, "Te quedan 200 mensajes gratis", "Yoyos ya envió 800 este mes."],
  [{ kind: "free_messages_used", data: {} }, "Usaste los 1,000 mensajes gratis", "Yoyos seguirá enviando solo si tienes una tarjeta en Meta."],
  [{ kind: "sending_stopped", data: {} }, "Yoyos dejó de enviar mensajes", "Usaste los 1,000 gratis del mes. Agrega una tarjeta en Meta o sigue desde tu celular."],
])("%o says the product's text", (notice, title, body) => {
  expect(teamNoticeText(notice, "es", order)).toEqual({ title, body });
});

test.each<[(typeof handoverRefusals)[number], string]>([
  ["no_clear_product", "No hay un producto claro. Pídele al cliente el nombre y vuelve a pasar el chat."],
  ["has_payment", "El pedido #1042 ya tiene un pago."],
  ["order_closed", "El pedido #1042 ya está cerrado."],
  ["no_stock", "El pedido #1042 no tiene stock suficiente de Polo básico."],
  ["no_payment_method", "Agrega en la web un medio de cobro con número o cuenta."],
  ["no_delivery_method", "Activa una forma de entrega."],
  ["window_closed", "Pasaron más de 24 horas desde el último mensaje del cliente."],
  ["monthly_limit", "Usaste los 1,000 mensajes gratis del mes. Agrega una tarjeta en Meta o sigue tú."],
])("a handover refused for %s gives the reason", (reason, body) => {
  expect(teamNoticeText({ kind: "handover_refused", data: { reason, productId: polo } }, "es", order)).toEqual({ title: "Yoyos no tomó el pedido", body });
});

test("without an order it says «el pedido» without a number", () => {
  expect(teamNoticeText({ kind: "data_missing", data: { missing: ["district"], products: [] } }, "es", noOrder)?.title).toBe("Faltan datos del pedido");
  expect(teamNoticeText({ kind: "handover_refused", data: { reason: "has_payment", productId: null } }, "es", noOrder)?.body).toBe("El pedido ya tiene un pago.");
});

test.each([
  ["consumer", "buyer_document_missing", "No se emitió la boleta del pedido #1042", "Pasa de S/ 700 y falta el documento del cliente. Emítela en la web."],
  ["business", "business_data_missing", "No se emitió la factura del pedido #1042", "Falta el RUC o la razón social. Emítela en la web."],
  ["consumer", "invoicing_unavailable", "No se emitió la boleta del pedido #1042", "Revisa tu facturación electrónica en la web."],
  ["consumer", "failed", "No se emitió la boleta del pedido #1042", "Algo falló. Emítela en la web."],
] as const)("a %s not issued for %s says the product's text", (kind, reason, title, body) => {
  expect(teamNoticeText(notIssued(kind, reason), "es", order)).toEqual({ title, body });
});

test("a rejection and a document to send name the document and the order", () => {
  expect(teamNoticeText({ kind: "document_rejected", data: { saleDocumentId } }, "es", boleta)).toEqual({
    title: "SUNAT rechazó la boleta B001-124", body: "Es del pedido #1042. Escríbenos para corregirla y, si tu cliente ya la tiene, avísale." });
  expect(teamNoticeText({ kind: "document_to_send", data: { saleDocumentId } }, "es", boleta)).toEqual({
    title: "Envía la boleta B001-124", body: "El pedido #1042 ya está entregado y pagado." });
});

test("the Portuguese texts follow the language of the phone", () => {
  expect(teamNoticeText({ kind: "document_to_send", data: { saleDocumentId } }, "pt-BR", boleta)?.title).toBe("Envie a boleta B001-124");
  expect(teamNoticeText(notIssued("business", "failed"), "pt-BR", order)).toEqual({
    title: "A fatura do pedido #1042 não foi emitida", body: "Algo deu errado. Emita na web." });
});

test("a document that cannot be named has no text", () => {
  expect(teamNoticeText({ kind: "document_rejected", data: { saleDocumentId } }, "es", order)).toBeNull();
});
