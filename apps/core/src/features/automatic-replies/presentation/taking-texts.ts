import type { DispatchDate } from "@shared/dispatch-date";
import type { Money } from "@shared/money";
import { isChoice } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { maxListRows, optionList } from "@core/src/features/automatic-replies/domain/taking/option-list";
import type { TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingContent, TakingDelivery, TakingOffer, TakingPaymentMethod } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { TakingDatum } from "@core/src/features/orders/domain/team-notice";
import { countedLine, listOf, pendingSentences } from "@core/src/features/automatic-replies/presentation/reply-texts";
import { formatAmount } from "@core/src/shared/presentation/format-amount";

type Method = TakingDelivery["method"];

type Texts = Readonly<{
  and: string;
  or: string;
  order: (products: string) => string;
  subtotal: (amount: string) => string;
  discount: (amount: string) => string;
  send: (data: string) => string;
  stillMissing: (data: string) => string;
  also: (data: string) => string;
  data: Readonly<Record<Exclude<TakingDatum, "method">, string>>;
  method: (ways: string | null) => string;
  ways: Readonly<Record<Method, string>>;
  delivery: (cost: string | null) => string;
  pickup: string;
  deliveryAtDestination: (cost: string | null) => string;
  fee: (name: string, amount: string) => string;
  feeAtDestination: (name: string, amount: string) => string;
  total: (amount: string) => string;
  pay: (methods: string) => string;
  wallet: (provider: string, phone: string, holder: string) => string;
  transfer: (bank: string, account: string, cci: string | null, holder: string) => string;
  chooseWithTotal: Readonly<Record<"home" | "agency", string>>;
  choose: Readonly<Record<"home" | "agency", string>>;
  widened: (district: string, to: "province" | "department", name: string) => string;
  agency: (name: string, address: string) => string;
  notListed: string;
  rowTotal: (amount: string) => string;
  onReceiving: Readonly<Record<"home" | "agency", (amount: string | null, unpricedDelivery: boolean) => string>>;
  other: string;
  button: Readonly<Record<"home" | "agency", string>>;
  section: Readonly<Record<"home" | "agency", string>>;
  closing: Readonly<{
    start: string;
    home: (products: string, address: string, district: string) => string;
    agency: (products: string, name: string, address: string) => string;
    store: (products: string, name: string, address: string, instructions: string | null) => string;
    owedDelivery: (cost: string | null) => string;
    owedFee: (name: string, amount: string) => string;
    dispatch: (day: DispatchDate, arrival: DispatchDate | null) => string;
    preparing: string;
  }>;
}>;

const weekdayOf = (day: DispatchDate) => new Date(`${day}T00:00:00.000Z`).getUTCDay();
const dayText = (day: DispatchDate, weekdays: readonly string[], months: readonly string[]) =>
  `${weekdays[weekdayOf(day)]} ${Number(day.slice(8, 10))} ${months[Number(day.slice(5, 7)) - 1]}`;
const dayEs = (day: DispatchDate) => dayText(day, ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"],
  ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"]);
const dayPt = (day: DispatchDate) => dayText(day, ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"],
  ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]);
/** «no sáb» and «no dom», «na» for the other days. */
const onDayPt = (day: DispatchDate) => `${weekdayOf(day) % 6 === 0 ? "no" : "na"} ${dayPt(day)}`;

const onReceivingEs = (when: string) => (amount: string | null, unpriced: boolean) =>
  `+ ${unpriced ? (amount ? `envío y ${amount}` : "envío") : amount} ${when}`;
const onReceivingPt = (when: string) => (amount: string | null, unpriced: boolean) =>
  `+ ${unpriced ? (amount ? `entrega e ${amount}` : "entrega") : amount} ${when}`;

const texts: Readonly<Record<BuyerLanguage, Texts>> = {
  es: {
    and: "y",
    or: "o",
    order: (products) => `Tu pedido: ${products}.`,
    subtotal: (amount) => `Subtotal: ${amount}.`,
    discount: (amount) => `Descuento: ${amount}.`,
    send: (data) => `Para continuar, envíame: ${data}.`,
    stillMissing: (data) => `Para terminar tu pedido falta: ${data}.`,
    also: (data) => `Además, envíame: ${data}.`,
    data: { name: "tu nombre y apellido", phone: "tu número de teléfono", district: "tu distrito", province: "la provincia de tu distrito",
      address: "tu dirección", agency: "tu agencia", delivery_option: "cuál entrega prefieres", document: "el DNI de quien recoge", recipient_name: "el nombre de quien recibe",
      recipient_phone: "el teléfono de quien recibe" },
    method: (ways) => `cómo lo quieres recibir${ways ? ` (${ways})` : ""}`,
    ways: { home: "a domicilio, con tu dirección", agency: "por agencia, con el DNI de quien recoge", store: "recojo en tienda" },
    delivery: (cost) => `Envío: ${cost ?? "gratis"}.`,
    pickup: "Recojo en tienda: gratis.",
    deliveryAtDestination: (cost) => (cost ? `El envío cuesta ${cost} y lo pagas al recibir.` : "El envío lo pagas al recibir."),
    fee: (name, amount) => `${name}: ${amount}.`,
    feeAtDestination: (name, amount) => `${name}: ${amount}, lo pagas al recibir.`,
    total: (amount) => `Total a pagar ahora: ${amount}.`,
    pay: (methods) => `Paga por ${methods} y envíame la captura por aquí.`,
    wallet: (provider, phone, holder) => `${provider} al ${phone}, a nombre de ${holder}`,
    transfer: (bank, account, cci, holder) => `transferencia ${bank}: cuenta ${account}${cci ? `, CCI ${cci}` : ""}, a nombre de ${holder}`,
    chooseWithTotal: { home: "Elige tu entrega: ahí ves el total con el envío.", agency: "Elige tu agencia: ahí ves el total con el envío." },
    choose: { home: "Elige tu entrega en la lista.", agency: "Elige tu agencia en la lista." },
    widened: (district, to, name) => `No hay agencias en ${district}; estas son las ${to === "province" ? "de la provincia" : "del departamento"} de ${name}.`,
    agency: (name, address) => `Tu agencia: ${name}, ${address}.`,
    notListed: "Si la tuya no está, escribe su nombre.",
    rowTotal: (amount) => `Total ${amount}`,
    onReceiving: { home: onReceivingEs("al recibir"), agency: onReceivingEs("al recoger") },
    other: "Otra agencia",
    button: { home: "Elegir entrega", agency: "Elegir agencia" },
    section: { home: "Entrega", agency: "Agencias" },
    closing: {
      start: "¡Todo listo! Confirmamos tu pago.",
      home: (products, address, district) => `Te enviamos ${products} a ${address}, ${district}.`,
      agency: (products, name, address) => `Te enviamos ${products} a la agencia ${name}, ${address}.`,
      store: (products, name, address, instructions) => `Recoge ${products} en ${name}, ${address}.${instructions ? ` ${instructions}` : ""}`,
      owedDelivery: (cost) => (cost ? `Al recibir pagas ${cost} del envío.` : "Al recibir pagas el envío."),
      owedFee: (name, amount) => `Al recibir pagas ${amount} de ${name}.`,
      dispatch: (day, arrival) => `Sale el ${dayEs(day)}${arrival ? ` y llega aproximadamente el ${dayEs(arrival)}` : ""}.`,
      preparing: "Ya lo estamos preparando.",
    },
  },
  pt: {
    and: "e",
    or: "ou",
    order: (products) => `Seu pedido: ${products}.`,
    subtotal: (amount) => `Subtotal: ${amount}.`,
    discount: (amount) => `Desconto: ${amount}.`,
    send: (data) => `Para continuar, envie: ${data}.`,
    stillMissing: (data) => `Para terminar seu pedido falta: ${data}.`,
    also: (data) => `Além disso, envie: ${data}.`,
    data: { name: "seu nome e sobrenome", phone: "seu número de telefone", district: "seu distrito", province: "a província do seu distrito",
      address: "seu endereço", agency: "sua agência", delivery_option: "qual entrega prefere", document: "o documento de quem retira", recipient_name: "o nome de quem recebe",
      recipient_phone: "o telefone de quem recebe" },
    method: (ways) => `como quer receber${ways ? ` (${ways})` : ""}`,
    ways: { home: "em casa, com seu endereço", agency: "por agência, com o documento de quem retira", store: "retirada na loja" },
    delivery: (cost) => `Entrega: ${cost ?? "grátis"}.`,
    pickup: "Retirada na loja: grátis.",
    deliveryAtDestination: (cost) => (cost ? `A entrega custa ${cost} e você paga ao receber.` : "A entrega você paga ao receber."),
    fee: (name, amount) => `${name}: ${amount}.`,
    feeAtDestination: (name, amount) => `${name}: ${amount}, você paga ao receber.`,
    total: (amount) => `Total a pagar agora: ${amount}.`,
    pay: (methods) => `Pague por ${methods} e envie o comprovante por aqui.`,
    wallet: (provider, phone, holder) => `${provider} para ${phone}, em nome de ${holder}`,
    transfer: (bank, account, cci, holder) => `transferência ${bank}: conta ${account}${cci ? `, CCI ${cci}` : ""}, em nome de ${holder}`,
    chooseWithTotal: { home: "Escolha sua entrega: ali você vê o total com a entrega.", agency: "Escolha sua agência: ali você vê o total com a entrega." },
    choose: { home: "Escolha sua entrega na lista.", agency: "Escolha sua agência na lista." },
    widened: (district, to, name) => `Não há agências em ${district}; estas são as ${to === "province" ? "da província" : "do departamento"} de ${name}.`,
    agency: (name, address) => `Sua agência: ${name}, ${address}.`,
    notListed: "Se a sua não estiver, escreva o nome dela.",
    rowTotal: (amount) => `Total ${amount}`,
    onReceiving: { home: onReceivingPt("ao receber"), agency: onReceivingPt("ao retirar") },
    other: "Outra agência",
    button: { home: "Escolher entrega", agency: "Escolher agência" },
    section: { home: "Entrega", agency: "Agências" },
    closing: {
      start: "Tudo pronto! Confirmamos seu pagamento.",
      home: (products, address, district) => `Enviamos ${products} para ${address}, ${district}.`,
      agency: (products, name, address) => `Enviamos ${products} para a agência ${name}, ${address}.`,
      store: (products, name, address, instructions) => `Retire ${products} em ${name}, ${address}.${instructions ? ` ${instructions}` : ""}`,
      owedDelivery: (cost) => (cost ? `Ao receber, você paga ${cost} da entrega.` : "Ao receber, você paga a entrega."),
      owedFee: (name, amount) => `Ao receber, você paga ${amount} de ${name}.`,
      dispatch: (day, arrival) => `Sai ${onDayPt(day)}${arrival ? ` e chega aproximadamente ${onDayPt(arrival)}` : ""}.`,
      preparing: "Já estamos preparando.",
    },
  },
};

const amountText = (money: Money) => formatAmount(money);
const listKind = (offers: readonly TakingOffer[]) => (offers.some((offer) => offer.agencyId !== null) ? "agency" : "home");

function dataText({ missing, methods, list }: TakingContent, text: Texts): string | null {
  // What a list is chosen from is not asked again in words.
  const named = missing.filter((datum) => !list || !isChoice(datum)).map((datum) => datum === "method"
    ? text.method(methods.length > 0 ? listOf(methods.map((method) => text.ways[method]), text.or) : null) : text.data[datum]);
  return named.length > 0 ? listOf(named, text.and) : null;
}

function deliveryText(delivery: TakingDelivery, text: Texts): string {
  if (delivery.method === "store") return text.pickup;
  const cost = delivery.cost && delivery.cost.amount > 0 ? amountText(delivery.cost) : null;
  return delivery.paidAtDestination ? text.deliveryAtDestination(cost) : text.delivery(cost);
}

const feeText = ({ extraFee }: TakingDelivery, text: Texts) => extraFee
  ? [(extraFee.paidAtDestination ? text.feeAtDestination : text.fee)(extraFee.name, amountText(extraFee.amount))] : [];

/** With no total said, only what is paid there. */
function paidThere(delivery: TakingDelivery, text: Texts): readonly string[] {
  return [...(delivery.paidAtDestination ? [deliveryText(delivery, text)] : []), ...(delivery.extraFee?.paidAtDestination ? feeText(delivery, text) : [])];
}

const paymentText = (method: TakingPaymentMethod, text: Texts) => method.kind === "wallet"
  ? text.wallet(method.provider, method.phone, method.holder) : text.transfer(method.bank, method.accountNumber, method.cci, method.holder);

/** What opens a message: the order and what of its products is still to be given. The only part an AI may word. */
export function takingHead(content: TakingContent, purpose: TakingPurpose): string {
  // The closing is always the fixed text.
  if (purpose === "closing") return "";
  const text = texts[content.language];
  const order = purpose !== "still_missing" && content.products.length > 0 ? [text.order(content.products.map(countedLine).join(", "))] : [];
  return [...order, ...pendingSentences(content.question, content.stillMissing, content.language)].join(" ");
}

/** What the list says about itself, before the amounts of a total or after the data asked. */
function listNotes(content: TakingContent, text: Texts) {
  const { list } = content;
  if (!list) return { widened: [], notListed: [] };
  const { widened } = list;
  return { widened: widened ? [text.widened(widened.district, widened.to, widened.name)] : [],
    notListed: list.offers.length > maxListRows ? [text.notListed] : [] };
}

/** What is sent, how it is received, what is paid on receiving and the day. It asks nothing. */
function closingText({ products, destination, delivery, dispatch, left }: TakingContent, text: Texts): string {
  const { closing } = text;
  const named = listOf(products.map(countedLine), text.and);
  const sent = !destination ? [] : [destination.method === "home" ? closing.home(named, destination.address, destination.district)
    : destination.method === "agency" ? closing.agency(named, destination.name, destination.address)
    : closing.store(named, destination.name, destination.address, destination.instructions)];
  const cost = delivery?.cost && delivery.cost.amount > 0 ? amountText(delivery.cost) : null;
  const owed = [...(delivery?.paidAtDestination ? [closing.owedDelivery(cost)] : []),
    ...(delivery?.extraFee?.paidAtDestination ? [closing.owedFee(delivery.extraFee.name, amountText(delivery.extraFee.amount))] : [])];
  const next = dispatch ? [closing.dispatch(dispatch.day, dispatch.arrival)] : left ? [] : [closing.preparing];
  return [closing.start, ...sent, ...owed, ...next].join(" ");
}

/** Amounts, data and payment: always written by code, never by an AI. */
export function takingTail(content: TakingContent, purpose: TakingPurpose): string {
  const text = texts[content.language];
  if (purpose === "closing") return closingText(content, text);
  const { subtotal, discount, delivery, total, list, destination } = content;
  const data = dataText(content, text);
  const notes = listNotes(content, text);
  const pay = content.paymentMethods.length > 0 ? [text.pay(content.paymentMethods.map((method) => paymentText(method, text)).join(` ${text.or} `))] : [];
  const subtotalLine = subtotal ? [text.subtotal(amountText(subtotal))] : [];
  const agency = !list && destination?.method === "agency" ? [text.agency(destination.name, destination.address)] : [];
  if (purpose === "total") {
    if (list) {
      return [...notes.widened, ...subtotalLine, text.chooseWithTotal[listKind(list.offers)], ...notes.notListed, ...pay,
        ...(data ? [text.also(data)] : [])].join(" ");
    }
    const amounts = delivery && total ? [
      ...(discount && discount.amount > 0 ? [text.discount(amountText(discount))] : []),
      deliveryText(delivery, text),
      ...feeText(delivery, text),
      text.total(amountText(total)),
    ] : subtotalLine;
    return [...agency, ...amounts, ...pay, ...(data ? [text.also(data)] : [])].join(" ");
  }
  const there = agency.length > 0 && delivery ? paidThere(delivery, text) : [];
  const asked = data ? [purpose === "data" ? text.send(data) : text.stillMissing(data)] : [];
  const choose = list ? [text.choose[listKind(list.offers)], ...notes.notListed] : [];
  return [...notes.widened, ...agency, ...there, ...subtotalLine, ...asked, ...choose].join(" ");
}

const joined = (head: string, tail: string) => [head, tail].filter(Boolean).join(" ");

export const takingText = (content: TakingContent, purpose: TakingPurpose): string => joined(takingHead(content, purpose), takingTail(content, purpose));

/** The message as it leaves: text, or a list when the buyer is to choose a way of delivery or an agency. */
export function takingMessage(replyId: string, content: TakingContent, text: string): OutgoingMessage {
  const { list, language } = content;
  if (!list || list.offers.length === 0) return { kind: "text", text };
  const words = texts[language];
  const kind = listKind(list.offers);
  const rows = optionList(replyId, list.offers, {
    other: words.other,
    total: ({ total, atDestination, agencyId }) => {
      const paidNow = total === null ? "" : words.rowTotal(amountText(total));
      if (atDestination.amount === null && !atDestination.unpricedDelivery) return paidNow;
      const later = words.onReceiving[agencyId === null ? "home" : "agency"](atDestination.amount && amountText(atDestination.amount), atDestination.unpricedDelivery);
      return [paidNow, later].filter(Boolean).join(" ");
    },
  });
  return { kind: "list", text, button: words.button[kind], sectionTitle: words.section[kind], rows: rows as [typeof rows[number], ...typeof rows] };
}
