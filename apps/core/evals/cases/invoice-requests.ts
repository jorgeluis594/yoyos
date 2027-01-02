import type { EvalCaseInput } from "@core/evals/cases/schema";
import { after, kept, line, M_NEGRO } from "@core/evals/cases/builders";

/**
 * What a buyer asks of the document of their purchase (docs/drafts/boleta-automatica-configurable-al-entreg-technical.md, «Request for a
 * factura»), read only while the business issues by itself. Every chat is invented. Any doubt counts as asked: a personal document issued in
 * place of a business one cannot be undone.
 */

const polo = line("polo-basico", M_NEGRO);
const seller = (text: string) => ({ from: "seller" as const, text });
const on = { order: [polo], automaticIssue: true as const };

/** The request is no change of the order: the reader may answer it as nothing asked, a question or another matter, and all are silent (docs/message-to-order.md, «Rules»). */
const reading = (invoiceRequested: boolean) => (["no_intent", "questions", "not_sales"] as const).map((outcome) => ({ invoiceRequested, outcomes: [outcome], notice: null }));
const asked = reading(true);
const notAsked = reading(false);
const nothingOrdered = { intent: "no_intent" as const };

export const invoiceRequestCases: readonly EvalCaseInput[] = [
  { id: "inv-direct", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "necesito factura por favor", ...on }, expected: asked },
  { id: "inv-company-name", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "la compra va para mi negocio, ¿pueden facturarle a la empresa?", ...on }, expected: asked },
  { id: "inv-tax-id", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "te paso el ruc 20123456789 para el comprobante", ...on }, expected: asked },
  { id: "inv-typos", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "porfa con fatura q es para la empresa", ...on }, expected: asked },
  { id: "inv-portuguese", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "vocês conseguem emitir nota no CNPJ da minha loja?", ...on }, expected: asked },
  { id: "inv-answer-to-question", pass: "interpretation", criterion: 1, kind: "invoice-asked", input: { text: "sí, porfa", earlier: [seller("¿Vas a querer factura?")], ...on }, expected: asked },
  { id: "inv-whether-issued", pass: "interpretation", criterion: 1, kind: "invoice-doubt", input: { text: "¿ustedes dan factura?", ...on }, expected: asked },
  { id: "inv-expense", pass: "interpretation", criterion: 1, kind: "invoice-doubt", input: { text: "en mi trabajo me piden sustentar este gasto, ¿qué me pueden dar?", ...on }, expected: asked },
  { id: "inv-with-purchase", pass: "interpretation", criterion: 1, kind: "invoice-and-request", input: { text: "agrégame una gorra trucker roja, y todo con factura", ...on },
    expected: [{ invoiceRequested: true, notice: null, order: [kept(polo), after("gorra-trucker", { Color: "Rojo" })] }] },

  { id: "inv-personal-receipt", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "con boleta nomás, gracias", ...on }, expected: notAsked },
  { id: "inv-refused", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "no, factura no necesito", earlier: [seller("¿Vas a querer factura?")], ...on }, expected: notAsked },
  { id: "inv-payment-capture", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "ahí te envié el comprobante de la transferencia", ...on }, expected: notAsked },
  { id: "inv-shipment-receipt", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "¿me mandas la foto del voucher de envío?", ...on }, expected: notAsked },
  { id: "inv-own-bill", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "salgo a pagar la factura de la luz y te escribo", ...on }, expected: notAsked },
  { id: "inv-total", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "¿cuánto sería en total?", ...on }, expected: notAsked },
  { id: "inv-thanks", pass: "interpretation", criterion: 1, kind: "invoice-none", input: { text: "perfecto, muchas gracias", ...on }, expected: notAsked },

  // Asked before there is an order: the one the chat creates next keeps it.
  { id: "conv-inv-before-order", pass: "conversation", kind: "invoice-second", automaticIssue: true, steps: [
    { input: { text: "hola, si compro me pueden dar factura?" }, expected: { invoiceRequested: true, notice: null, stages: nothingOrdered, order: [] } },
    { input: { text: "quiero un polo básico negro talla M" }, expected: { invoiceRequested: true, notice: null, order: [kept(polo)] } },
  ] },
  // Asked once: a later message that says nothing about it keeps the request.
  { id: "conv-inv-kept", pass: "conversation", kind: "invoice-second", ...on, steps: [
    { input: { text: "lo necesito facturado a mi empresa" }, expected: { invoiceRequested: true, notice: null, stages: nothingOrdered, order: [kept(polo)] } },
    { input: { text: "gracias, quedo atento" }, expected: { invoiceRequested: true, notice: null, stages: nothingOrdered, order: [kept(polo)] } },
  ] },
];
