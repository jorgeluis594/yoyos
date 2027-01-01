import type { NoticeDocumentKind, NotIssuedReason, TeamNoticeContent } from "@core/src/features/orders/domain/team-notice";

export type TeamNoticeLocale = "es" | "pt-BR";
export type TeamNoticeText = Readonly<{ title: string; body: string }>;
/** What a notice names, read when it is described: the notice stores only ids. `document` is null for a notice about no issued document. */
export type TeamNoticeNames = Readonly<{ orderNumber: number; document: Readonly<{ kind: NoticeDocumentKind; number: string }> | null }>;

type Texts = Readonly<{
  document: Readonly<Record<NoticeDocumentKind, string>>;
  notIssuedTitle: (document: string, orderNumber: number) => string;
  notIssuedBody: Readonly<Record<NotIssuedReason, string>>;
  rejected: (document: string, number: string, orderNumber: number) => TeamNoticeText;
  toSend: (document: string, number: string, orderNumber: number) => TeamNoticeText;
}>;

const es: Texts = {
  document: { consumer: "boleta", business: "factura" },
  notIssuedTitle: (document, orderNumber) => `No se emitió la ${document} del pedido #${orderNumber}`,
  notIssuedBody: {
    buyer_document_missing: "Pasa de S/ 700 y falta el documento del cliente. Emítela en la web.",
    business_data_missing: "Falta el RUC o la razón social. Emítela en la web.",
    invoicing_unavailable: "Revisa tu facturación electrónica en la web.",
    failed: "Algo falló. Emítela en la web.",
  },
  rejected: (document, number, orderNumber) => ({ title: `SUNAT rechazó la ${document} ${number}`,
    body: `Es del pedido #${orderNumber}. Escríbenos para corregirla y, si tu cliente ya la tiene, avísale.` }),
  toSend: (document, number, orderNumber) => ({ title: `Envía la ${document} ${number}`, body: `El pedido #${orderNumber} ya está entregado y pagado.` }),
};

const ptBR: Texts = {
  document: { consumer: "boleta", business: "fatura" },
  notIssuedTitle: (document, orderNumber) => `A ${document} do pedido #${orderNumber} não foi emitida`,
  notIssuedBody: {
    buyer_document_missing: "Passa de S/ 700 e falta o documento do cliente. Emita na web.",
    business_data_missing: "Falta o RUC ou a razão social. Emita na web.",
    invoicing_unavailable: "Confira seu faturamento eletrônico na web.",
    failed: "Algo deu errado. Emita na web.",
  },
  rejected: (document, number, orderNumber) => ({ title: `A SUNAT rejeitou a ${document} ${number}`,
    body: `É do pedido #${orderNumber}. Escreva para nós para corrigi-la e, se o cliente já a recebeu, avise-o.` }),
  toSend: (document, number, orderNumber) => ({ title: `Envie a ${document} ${number}`, body: `O pedido #${orderNumber} já está entregue e pago.` }),
};

const textsOf: Readonly<Record<TeamNoticeLocale, Texts>> = { es, "pt-BR": ptBR };

/** The title and body of a team notice, without any data of the buyer. Null for a kind that has no text here. */
export function teamNoticeText(notice: TeamNoticeContent, locale: TeamNoticeLocale, names: TeamNoticeNames): TeamNoticeText | null {
  const texts = textsOf[locale];
  if (notice.kind === "document_not_issued")
    return { title: texts.notIssuedTitle(texts.document[notice.data.kind], names.orderNumber), body: texts.notIssuedBody[notice.data.reason] };
  if ((notice.kind !== "document_rejected" && notice.kind !== "document_to_send") || !names.document) return null;
  const write = notice.kind === "document_rejected" ? texts.rejected : texts.toSend;
  return write(texts.document[names.document.kind], names.document.number, names.orderNumber);
}
