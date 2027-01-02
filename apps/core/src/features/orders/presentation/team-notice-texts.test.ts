import { expect, test } from "vitest";
import type { SaleDocumentId, TeamNoticeContent } from "@core/src/features/orders/domain/team-notice";
import { teamNoticeText } from "@core/src/features/orders/presentation/team-notice-texts";

const saleDocumentId = "7b0f3b53-7c0a-4a53-9f43-0a3f9d0d7a11" as SaleDocumentId;
const boleta = { orderNumber: 1042, document: { kind: "consumer", number: "B001-124" } } as const;
const noDocument = { orderNumber: 1042, document: null } as const;
const notIssued = (kind: "consumer" | "business", reason: "buyer_document_missing" | "business_data_missing" | "invoicing_unavailable" | "failed"): TeamNoticeContent =>
  ({ kind: "document_not_issued", data: { kind, reason } });

test.each([
  ["consumer", "buyer_document_missing", "No se emitió la boleta del pedido #1042", "Pasa de S/ 700 y falta el documento del cliente. Emítela en la web."],
  ["business", "business_data_missing", "No se emitió la factura del pedido #1042", "Falta el RUC o la razón social. Emítela en la web."],
  ["consumer", "invoicing_unavailable", "No se emitió la boleta del pedido #1042", "Revisa tu facturación electrónica en la web."],
  ["consumer", "failed", "No se emitió la boleta del pedido #1042", "Algo falló. Emítela en la web."],
] as const)("a %s not issued for %s says the product's text", (kind, reason, title, body) => {
  expect(teamNoticeText(notIssued(kind, reason), "es", noDocument)).toEqual({ title, body });
});

test("a rejection and a document to send name the document and the order", () => {
  expect(teamNoticeText({ kind: "document_rejected", data: { saleDocumentId } }, "es", boleta)).toEqual({
    title: "SUNAT rechazó la boleta B001-124", body: "Es del pedido #1042. Escríbenos para corregirla y, si tu cliente ya la tiene, avísale." });
  expect(teamNoticeText({ kind: "document_to_send", data: { saleDocumentId } }, "es", boleta)).toEqual({
    title: "Envía la boleta B001-124", body: "El pedido #1042 ya está entregado y pagado." });
});

test("the Portuguese texts follow the language of the phone", () => {
  expect(teamNoticeText({ kind: "document_to_send", data: { saleDocumentId } }, "pt-BR", boleta)?.title).toBe("Envie a boleta B001-124");
  expect(teamNoticeText(notIssued("business", "failed"), "pt-BR", noDocument)).toEqual({
    title: "A fatura do pedido #1042 não foi emitida", body: "Algo deu errado. Emita na web." });
});

test("a kind without text here, or a document that cannot be named, has none", () => {
  expect(teamNoticeText({ kind: "total_changed", data: {} }, "es", boleta)).toBeNull();
  expect(teamNoticeText({ kind: "document_rejected", data: { saleDocumentId } }, "es", noDocument)).toBeNull();
});
