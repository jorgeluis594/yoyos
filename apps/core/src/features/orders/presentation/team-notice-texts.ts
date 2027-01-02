import type { HandoverRefusal, NoticeDocumentKind, NotIssuedReason, TakingDatum, TeamNoticeContent } from "@core/src/features/orders/domain/team-notice";
import type { ProductId } from "@core/src/features/products/domain/product";

export type TeamNoticeLocale = "es" | "pt-BR";
export type TeamNoticeText = Readonly<{ title: string; body: string }>;
/**
 * What a notice names, read when it is described: the notice stores only ids. `orderNumber` is null while there is no order, `document` for
 * a notice about no issued document, and `productNames` has the products that still exist.
 */
export type TeamNoticeNames = Readonly<{
  orderNumber: number | null;
  document: Readonly<{ kind: NoticeDocumentKind; number: string }> | null;
  productNames: ReadonlyMap<ProductId, string>;
}>;

type Texts = Readonly<{
  and: string;
  order: (number: number | null) => string;
  aProduct: string;
  notTaken: string;
  refused: Readonly<Record<Exclude<HandoverRefusal, "has_payment" | "order_closed" | "no_stock">, string>> & Readonly<{
    has_payment: (order: string) => string;
    order_closed: (order: string) => string;
    no_stock: (order: string, product: string) => string;
  }>;
  unclear: string;
  sellerWrote: string;
  check: (number: number | null) => string;
  startedWithoutProduct: string;
  dataMissingTitle: (number: number | null) => string;
  data: Readonly<Record<TakingDatum, string>>;
  option: (option: string, product: string) => string;
  dataMissing: (list: string) => string;
  districtNotCovered: string;
  changed: (number: number | null) => string;
  totalChanged: string;
  deliveryRaisedTotal: string;
  tellBuyer: (number: number | null) => string;
  closingNotSent: string;
  paidWaitingStock: (products: string) => string;
  outOfStock: Readonly<{ title: string; body: (order: string, products: string) => string }>;
  messageNotSent: TeamNoticeText;
  freeEnding: TeamNoticeText;
  freeUsed: TeamNoticeText;
  sendingStopped: TeamNoticeText;
  document: Readonly<Record<NoticeDocumentKind, string>>;
  notIssuedTitle: (document: string, orderNumber: number) => string;
  notIssuedBody: Readonly<Record<NotIssuedReason, string>>;
  rejected: (document: string, number: string, orderNumber: number) => TeamNoticeText;
  toSend: (document: string, number: string, orderNumber: number) => TeamNoticeText;
}>;

const ref = (number: number | null) => (number === null ? "" : ` #${number}`);

const es: Texts = {
  and: "y",
  order: (number) => `el pedido${ref(number)}`,
  aProduct: "un producto",
  notTaken: "Yoyos no tomó el pedido",
  refused: {
    no_clear_product: "No hay un producto claro. Pídele al cliente el nombre y vuelve a pasar el chat.",
    has_payment: (order) => `${order} ya tiene un pago.`,
    order_closed: (order) => `${order} ya está cerrado.`,
    no_stock: (order, product) => `${order} no tiene stock suficiente de ${product}.`,
    no_payment_method: "Agrega en la web un medio de cobro con número o cuenta.",
    no_delivery_method: "Activa una forma de entrega.",
    window_closed: "Pasaron más de 24 horas desde el último mensaje del cliente.",
    monthly_limit: "Usaste los 1,000 mensajes gratis del mes. Agrega una tarjeta en Meta o sigue tú.",
  },
  unclear: "No quedó claro si le pasabas el chat. Pásalo otra vez si quieres que siga.",
  sellerWrote: "Escribiste después de pasar el chat. Pásalo otra vez si quieres que siga.",
  check: (number) => `Revisa el pedido${ref(number)}`,
  startedWithoutProduct: "Yoyos lo está tomando sin un producto que no reconoció. Agrégalo si corresponde.",
  dataMissingTitle: (number) => `Faltan datos del pedido${ref(number)}`,
  data: {
    name: "nombre y apellido", phone: "teléfono", method: "forma de entrega", district: "distrito", province: "provincia", address: "dirección",
    agency: "agencia", delivery_option: "cuál entrega prefiere", document: "DNI de quien recoge", recipient_name: "nombre de quien recibe", recipient_phone: "teléfono de quien recibe",
  },
  option: (option, product) => `${option.toLocaleLowerCase("es")} de ${product}`,
  dataMissing: (list) => `Falta: ${list}. Escríbele tú al cliente.`,
  districtNotCovered: "No haces envíos a ese distrito. Escríbele tú al cliente.",
  changed: (number) => `Pedido${ref(number)} cambió`,
  totalChanged: "Dile al cliente el nuevo total.",
  deliveryRaisedTotal: "Se agregó el envío después de aprobar el pago. Mira en la captura si el cliente ya lo pagó y registra la diferencia.",
  tellBuyer: (number) => `Avísale al cliente del pedido${ref(number)}`,
  closingNotSent: "Ya está pagado y Yoyos no le escribió.",
  paidWaitingStock: (products) => `Ya está pagado, pero falta stock de ${products}.`,
  outOfStock: { title: "Revisa el chat", body: (order, products) => `${order} no tiene stock suficiente de ${products}.` },
  messageNotSent: { title: "No pudimos responderle a un cliente", body: "Revisa el chat y contéstale." },
  freeEnding: { title: "Te quedan 200 mensajes gratis", body: "Yoyos ya envió 800 este mes." },
  freeUsed: { title: "Usaste los 1,000 mensajes gratis", body: "Yoyos seguirá enviando solo si tienes una tarjeta en Meta." },
  sendingStopped: { title: "Yoyos dejó de enviar mensajes", body: "Usaste los 1,000 gratis del mes. Agrega una tarjeta en Meta o sigue desde tu celular." },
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
  and: "e",
  order: (number) => `o pedido${ref(number)}`,
  aProduct: "um produto",
  notTaken: "O Yoyos não anotou o pedido",
  refused: {
    no_clear_product: "Não há um produto claro. Peça o nome ao cliente e passe o chat de novo.",
    has_payment: (order) => `${order} já tem um pagamento.`,
    order_closed: (order) => `${order} já está fechado.`,
    no_stock: (order, product) => `${order} não tem estoque suficiente de ${product}.`,
    no_payment_method: "Adicione na web um meio de cobrança com número ou conta.",
    no_delivery_method: "Ative uma forma de entrega.",
    window_closed: "Passaram mais de 24 horas desde a última mensagem do cliente.",
    monthly_limit: "Você usou as 1.000 mensagens grátis do mês. Adicione um cartão na Meta ou continue você.",
  },
  unclear: "Não ficou claro se você passou o chat. Passe de novo se quiser que ele continue.",
  sellerWrote: "Você escreveu depois de passar o chat. Passe de novo se quiser que ele continue.",
  check: (number) => `Revise o pedido${ref(number)}`,
  startedWithoutProduct: "O Yoyos está anotando sem um produto que não reconheceu. Adicione se for o caso.",
  dataMissingTitle: (number) => `Faltam dados do pedido${ref(number)}`,
  data: {
    name: "nome e sobrenome", phone: "telefone", method: "forma de entrega", district: "distrito", province: "província", address: "endereço",
    agency: "agência", delivery_option: "qual entrega prefere", document: "documento de quem retira", recipient_name: "nome de quem recebe", recipient_phone: "telefone de quem recebe",
  },
  option: (option, product) => `${option.toLocaleLowerCase("pt-BR")} de ${product}`,
  dataMissing: (list) => `Falta: ${list}. Escreva você para o cliente.`,
  districtNotCovered: "Você não faz entregas nesse distrito. Escreva você para o cliente.",
  changed: (number) => `Pedido${ref(number)} mudou`,
  totalChanged: "Diga o novo total ao cliente.",
  deliveryRaisedTotal: "A entrega foi adicionada depois de aprovar o pagamento. Veja no comprovante se o cliente já a pagou e registre a diferença.",
  tellBuyer: (number) => `Avise o cliente do pedido${ref(number)}`,
  closingNotSent: "Já está pago e o Yoyos não escreveu para ele.",
  paidWaitingStock: (products) => `Já está pago, mas falta estoque de ${products}.`,
  outOfStock: { title: "Veja o chat", body: (order, products) => `${order} não tem estoque suficiente de ${products}.` },
  messageNotSent: { title: "Não conseguimos responder a um cliente", body: "Veja o chat e responda." },
  freeEnding: { title: "Restam 200 mensagens grátis", body: "O Yoyos já enviou 800 este mês." },
  freeUsed: { title: "Você usou as 1.000 mensagens grátis", body: "O Yoyos continuará enviando só se você tiver um cartão na Meta." },
  sendingStopped: { title: "O Yoyos parou de enviar mensagens", body: "Você usou as 1.000 grátis do mês. Adicione um cartão na Meta ou continue pelo celular." },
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

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const listOf = (items: readonly string[], and: string) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;

/** The title and body of a team notice, without any data of the buyer. Null only for a document notice whose order or document cannot be named. */
export function teamNoticeText(notice: TeamNoticeContent, locale: TeamNoticeLocale, names: TeamNoticeNames): TeamNoticeText | null {
  const texts = textsOf[locale];
  const number = names.orderNumber;
  const order = capitalized(texts.order(number));
  const product = (id: ProductId | null) => (id === null ? undefined : names.productNames.get(id)) ?? texts.aProduct;
  const products = (ids: readonly ProductId[]) => (ids.length ? listOf(ids.map(product), texts.and) : texts.aProduct);
  switch (notice.kind) {
    case "handover_unclear": return { title: texts.notTaken, body: texts.unclear };
    case "seller_wrote_first": return { title: texts.notTaken, body: texts.sellerWrote };
    case "handover_refused": {
      const { reason, productId } = notice.data;
      const body = reason === "has_payment" || reason === "order_closed" ? texts.refused[reason](order)
        : reason === "no_stock" ? texts.refused.no_stock(order, product(productId))
        : texts.refused[reason];
      return { title: texts.notTaken, body };
    }
    case "started_without_product": return { title: texts.check(number), body: texts.startedWithoutProduct };
    case "data_missing": {
      const options = notice.data.products.flatMap(({ productId, options }) =>
        options.length ? options.map((option) => texts.option(option, product(productId))) : [product(productId)]);
      const missing = [...options, ...notice.data.missing.map((datum) => texts.data[datum])];
      return { title: texts.dataMissingTitle(number), body: texts.dataMissing(listOf(missing, texts.and)) };
    }
    case "district_not_covered": return { title: texts.dataMissingTitle(number), body: texts.districtNotCovered };
    case "total_changed": return { title: texts.changed(number), body: texts.totalChanged };
    case "delivery_raised_total": return { title: texts.changed(number), body: texts.deliveryRaisedTotal };
    case "message_not_sent": return texts.messageNotSent;
    case "closing_not_sent": return { title: texts.tellBuyer(number), body: texts.closingNotSent };
    case "out_of_stock": return { title: texts.outOfStock.title, body: texts.outOfStock.body(order, products(notice.data.productIds)) };
    case "paid_waiting_stock": return { title: texts.tellBuyer(number), body: texts.paidWaitingStock(products(notice.data.productIds)) };
    case "free_messages_ending": return texts.freeEnding;
    case "free_messages_used": return texts.freeUsed;
    case "sending_stopped": return texts.sendingStopped;
    case "document_not_issued":
      return number === null ? null : { title: texts.notIssuedTitle(texts.document[notice.data.kind], number), body: texts.notIssuedBody[notice.data.reason] };
    case "document_rejected":
    case "document_to_send": {
      if (number === null || !names.document) return null;
      const write = notice.kind === "document_rejected" ? texts.rejected : texts.toSend;
      return write(texts.document[names.document.kind], names.document.number, number);
    }
  }
}
