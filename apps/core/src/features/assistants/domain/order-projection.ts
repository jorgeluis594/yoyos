/**
 * The masked view of an order that agents receive. This file is the only code that reads the buyer, the recipient and the destination of an order:
 * the output types have no field that can hold a full phone, a street, a delivery reference or an identity document.
 */

type Money = Readonly<{ amount: number; currency: string }>;
type Place = Readonly<{ district: string; province: string; department: string }>;
type Contact = Readonly<{ name: string | null; phone: string | null }>;
type DiscountValue = Readonly<{ kind: "percent"; percent: number }> | Readonly<{ kind: "amount"; amount: Money }>;
type ProjectableLineDiscounts = Readonly<{ regularUnitPrice: Money; promotion: Readonly<{ value: DiscountValue }> | null; manual: Readonly<{ value: DiscountValue }> | null }>;
type ProjectableOrderDiscounts = Readonly<{ order: Readonly<{ value: DiscountValue; amount: Money }> | null; freeDelivery: object | null }>;

export type ProjectablePayment =
  | Readonly<{ status: "reported"; data: Readonly<{ reportedAt: Date }> }>
  | Readonly<{ status: "confirmed"; amount: Money; method: "digital_wallet" | "bank_transfer" | "cash" | "card"; paymentMethod?: Readonly<{ name: string }>; data: Readonly<{ confirmedAt: Date; evidence: Readonly<{ kind: "manual" | "buyer_report" }> }> }>
  | Readonly<{ status: "voided"; amount: Money; method: "digital_wallet" | "bank_transfer" | "cash" | "card"; paymentMethod?: Readonly<{ name: string }>; data: Readonly<{ voidedAt: Date }> }>
  | Readonly<{ status: "rejected"; data: Readonly<{ rejectedAt: Date; reason: string | null }> }>;

type ProjectablePricing = Readonly<{ extraFee: Readonly<{ name: string }> | null }>;
export type ProjectableDelivery =
  | Readonly<{ method: "home"; recipient: Readonly<{ name: string; phone: string }>; destination: Place; pricing?: ProjectablePricing }>
  | Readonly<{ method: "agency"; recipient: Readonly<{ name: string; phone: string }>; destination: Place; pricing?: ProjectablePricing;
      courier: Readonly<{ name: string }>; agency: Readonly<{ name: string; address: string; location: Place }> }>
  | Readonly<{ method: "store"; recipient: Readonly<{ name: string; phone: string }>; pickupPoint: Readonly<{ name: string; address: string }> }>;

export type ProjectableOrder = Readonly<{
  number: number; id: string; createdAt: Date; scheduledDispatchDate: string | null; shippedAt: Date | null; deliveredAt: Date | null;
  completedAt: Date | null; cancelled: boolean; fromCatalog: boolean; chatId?: string | null;
  /** Present for an in-store sale. */
  inStore?: object | null;
  buyer: Contact | null;
  /** The chat contact's number, which names a buyer with no data of its own; the username never enters the projection. */
  buyerContact?: Readonly<{ phone: string | null }> | null;
  items: readonly Readonly<{ variantId: string; productName: string; variantAttributes: Readonly<Record<string, string>>; quantity: number;
    unitPrice: Money; subtotal: Money; mentionedPrice?: Readonly<{ amount: Money; units: number }> | null; discounts?: ProjectableLineDiscounts }>[];
  payments: readonly ProjectablePayment[];
  delivery: ProjectableDelivery | null;
  deliveryStatus: "pending" | "shipped" | "delivered";
  /** `itemsTotal` is the products before the order discount; `deliveryCost` is what a given delivery would have charged. */
  itemsTotal: Money; deliveryCharge: Money; extraFeeCharge: Money; total: Money; deliveryCost?: Money | null; discounts?: ProjectableOrderDiscounts;
}>;

export type ProjectableReadiness =
  | Readonly<{ kind: "ready"; operation: "ship" | "deliver" }>
  | Readonly<{ kind: "blocked"; operation: "ship" | "deliver"; reason:
      | Readonly<{ code: "SHIP_PAYMENT_REQUIRED" | "PAYMENT_REQUIRED"; pendingReport: boolean }>
      /** `warehouse`: the name of the order's warehouse, in a store that uses warehouses. */
      | Readonly<{ code: "STOCK_WAITING"; variantIds: readonly string[]; warehouse?: string }> }>
  | Readonly<{ kind: "delivery_unassigned" }>;

export type Display = Readonly<{ money: (money: Money) => string; date: (date: Date) => string; dateTime: (date: Date) => string; day: (day: string) => string }>;
export type ReadinessLine = Readonly<{ listo: boolean; texto: string }>;
export type ProjectionContext = Readonly<{
  display: Display;
  link: (orderId: string) => string;
  /** The sentence for a readiness; `shortItems` are the names of the short items and `owed` the formatted balance. */
  readinessText: (readiness: ProjectableReadiness, shortItems: readonly string[], owed: string | null) => string;
}>;

export type OrderSource = "Desde el catálogo" | "WhatsApp" | "Venta manual" | "Venta en tienda";
export type Modality = "A domicilio" | "Agencia" | "Recojo en tienda" | "Por definir";

export type AssistantOrderSummary = Readonly<{
  numero: string; creado: string; cliente: string; origen: OrderSource; total: string; recibido: string;
  estado_pago: "Pagado" | "Pago pendiente"; por_cobrar?: string; pago_por_revisar?: true; estado?: "Cancelado" | "Completado";
  estado_entrega: "Pendiente" | "Enviada" | "Entregada"; modalidad: Modality; courier?: string; despacho_programado?: string; enlace: string;
}>;

export type AssistantPayment = Readonly<{
  estado: "Confirmado" | "Por revisar" | "Rechazado" | "Anulado"; fecha: string; monto?: string; metodo?: string;
  con_comprobante?: true; motivo?: string;
}>;
export type AssistantItem = Readonly<{
  producto: string; combinacion?: string; cantidad: number; precio_unitario: string; subtotal: string; precio_mencionado?: string;
  descuento?: string;
}>;
export type AssistantDelivery = Readonly<{
  modalidad: Modality; destino: string; courier?: string; destinatario?: string; telefono?: string; punto_de_recojo?: string;
}>;
export type AssistantOrder = AssistantOrderSummary & Readonly<{
  despachado?: string; entregado?: string; productos: readonly AssistantItem[]; total_productos: string; descuento_del_pedido?: string; entrega_cobrada?: string; entrega_regalada?: string;
  cargo_adicional?: Readonly<{ nombre: string; monto: string }>;
  sobrepago?: string; pagos: readonly AssistantPayment[]; entrega: AssistantDelivery; stock?: "Esperando stock" | "Descontando stock";
  preparacion?: ReadinessLine;
}>;
export type DispatchStockState = Readonly<{ stockDue: Readonly<{ kind: "waiting" | "partial_waiting" | "deducting" }> | null }>;

/** Unicode NFKC (fullwidth digits become ASCII), every Unicode space as a plain space, default-ignorable code points (invisible Hangul fillers such as U+3164, variation selectors), format, control, private-use and unassigned characters (zero-width spaces, bidi marks) and the combining marks that follow a numeric character (keycaps, accents on digits) removed; marks on letters stay, so «José» and scripts with vowel signs survive. */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/[\s\p{Z}]/gu, " ").replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Co}\p{Cn}]/gu, "").replace(/(\p{N})\p{M}+/gu, "$1").replace(/ +/g, " ").trim();
}

const lastThree = (digits: string) => Array.from(digits).slice(-3).join("");
const digitsOf = (text: string) => normalizeText(text).replace(/[^\p{N}]/gu, "");
// A run of numeric characters (any Unicode \p{N}: circled, dingbat, superscript, subscript, roman and so on, besides the decimal digits), allowing any characters other than letters and digits between them (spaces, any dash, underscore, comma, dots, slashes, brackets, plus signs, emoji), with the brackets or plus sign that open or close it.
const digitRun = /[+(]*\p{N}(?:[^\p{L}\p{N}]*\p{N})*\)*/gu;
const maskedRun = "•••";

/** `"termina en 789"`; `null` when the phone has fewer than three digits. */
export function maskPhone(phone: string | null): string | null {
  const digits = phone === null ? "" : digitsOf(phone);
  return Array.from(digits).length < 3 ? null : `termina en ${lastThree(digits)}`;
}

/** Every run of six or more digits (separators ignored) becomes «•••» plus its last three digits, so a name never carries a complete phone. Normalizes first. */
export function maskDigitRuns(text: string): string {
  return normalizeText(text).replace(digitRun, (run) => {
    const digits = run.replace(/[^\p{N}]/gu, "");
    return Array.from(digits).length >= 6 ? `${maskedRun}${lastThree(digits)}` : run;
  });
}

/** A name that, once its long digit runs are masked, has no letters left: a chat contact saved with its number as name counts as no name. */
export function isPhoneLikeName(name: string): boolean {
  const masked = maskDigitRuns(name);
  return masked.includes(maskedRun) && !/\p{L}/u.test(masked);
}

/** The name to show: normalized and with phone numbers masked; `null` when nothing usable is left (empty or phone-like). */
export function displayName(name: string | null): string | null {
  if (name === null || isPhoneLikeName(name)) return null;
  const masked = maskDigitRuns(name);
  return masked === "" ? null : masked;
}

/** The buyer's name; else «Cliente que termina en 427» from the buyer's phone or the chat contact's; else «Público general». */
export function customerLabel(buyer: Contact | null, contactPhone: string | null = null): string {
  if (buyer === null) return "Público general";
  const name = displayName(buyer.name);
  if (name !== null) return name;
  const masked = maskPhone(buyer.phone) ?? (buyer.name !== null && isPhoneLikeName(buyer.name) ? maskPhone(buyer.name) : null) ?? maskPhone(contactPhone);
  return masked === null ? "Público general" : `Cliente que ${masked}`;
}

export function recipientLabel(recipient: Contact): string {
  return displayName(recipient.name) ?? customerLabel({ name: null, phone: recipient.phone });
}

const place = ({ district, province, department }: Place) => `${district}, ${province}, ${department}`;

/** District, province and department for a home delivery; the agency's own address for an agency; never the street, the reference or a document. */
export function destinationLabel(delivery: ProjectableDelivery | null): string {
  if (delivery === null) return "Entrega por definir";
  switch (delivery.method) {
    case "home": return place(delivery.destination);
    case "agency": return `${delivery.courier.name} · ${delivery.agency.name}, ${delivery.agency.address}, ${place(delivery.agency.location)}`;
    case "store": return `Recojo en tienda · ${delivery.pickupPoint.name}, ${delivery.pickupPoint.address}`;
  }
}

const modalityOf = (delivery: ProjectableDelivery | null): Modality =>
  delivery === null ? "Por definir" : delivery.method === "home" ? "A domicilio" : delivery.method === "agency" ? "Agencia" : "Recojo en tienda";

/** Item names and rejection reasons are shortened to these lengths, so an order of sixty lines stays inside the 24 KB budget of a tool response. */
export const maxProductName = 100;
export const maxCombination = 50;
export const maxRejectionReason = 100;
/** A large order with discounts shortens its names further, to make room for the discount of each line. */
export const largeOrderLines = 30;
export const maxDiscountedProductName = 50;
export const maxDiscountedCombination = 40;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const combinationOf = (attributes: Readonly<Record<string, string>>, max: number = maxCombination): string | undefined => {
  const values = Object.values(attributes).filter((value) => value.trim() !== "");
  return values.length === 0 ? undefined : clip(values.join(" · "), max);
};

/** «Camisa (M · Azul)», the name the owner sees for a variant. */
export const itemLabel = (item: Readonly<{ productName: string; variantAttributes: Readonly<Record<string, string>> }>): string => {
  const combination = combinationOf(item.variantAttributes);
  const name = clip(item.productName, maxProductName);
  return combination === undefined ? name : `${name} (${combination})`;
};

/** The labels of the given variants once each: two lines of the same variant, or two variants with one label, name it a single time. */
export function shortItemNames(order: Pick<ProjectableOrder, "items">, variantIds: readonly string[]): readonly string[] {
  const labels = variantIds.flatMap((variantId) => {
    const item = order.items.find((candidate) => candidate.variantId === variantId);
    return item === undefined ? [] : [itemLabel(item)];
  });
  return [...new Set(labels)];
}

const cents = (money: Money) => Math.round(money.amount * 100);
const moneyOfCents = (value: number, currency: string): Money => ({ amount: value / 100, currency });

function paymentFigures(order: ProjectableOrder) {
  const received = order.payments.reduce((sum, payment) => (payment.status === "confirmed" ? sum + cents(payment.amount) : sum), 0);
  const balance = cents(order.total) - received;
  return { received, balance, paid: balance <= 0 };
}

const sourceOf = (order: ProjectableOrder): OrderSource => (order.inStore ? "Venta en tienda" : order.fromCatalog ? "Desde el catálogo" : order.chatId ? "WhatsApp" : "Venta manual");
const deliveryStateWord = { pending: "Pendiente", shipped: "Enviada", delivered: "Entregada" } as const;
const courierOf = (delivery: ProjectableDelivery | null) => (delivery?.method === "agency" ? delivery.courier.name : undefined);

export function toAssistantOrderSummary(order: ProjectableOrder, context: ProjectionContext): AssistantOrderSummary {
  const { display } = context;
  const { received, balance, paid } = paymentFigures(order);
  const owes = !order.cancelled && !paid;
  const courier = courierOf(order.delivery);
  return {
    numero: `#${order.number}`, creado: display.date(order.createdAt), cliente: customerLabel(order.buyer, order.buyerContact?.phone ?? null), origen: sourceOf(order),
    total: display.money(order.total), recibido: display.money(moneyOfCents(received, order.total.currency)),
    estado_pago: paid ? "Pagado" : "Pago pendiente",
    ...(owes ? { por_cobrar: display.money(moneyOfCents(balance, order.total.currency)) } : {}),
    ...(!order.cancelled && order.payments.some((payment) => payment.status === "reported") ? { pago_por_revisar: true as const } : {}),
    ...(order.cancelled ? { estado: "Cancelado" as const } : order.completedAt ? { estado: "Completado" as const } : {}),
    estado_entrega: deliveryStateWord[order.deliveryStatus], modalidad: modalityOf(order.delivery),
    ...(courier ? { courier } : {}),
    ...(order.scheduledDispatchDate ? { despacho_programado: display.day(order.scheduledDispatchDate) } : {}),
    enlace: context.link(order.id),
  };
}

const methodWord = { digital_wallet: "Billetera digital", bank_transfer: "Transferencia bancaria", cash: "Efectivo", card: "Tarjeta" } as const;

function toAssistantPayment(payment: ProjectablePayment, display: Display): AssistantPayment {
  switch (payment.status) {
    case "confirmed": return { estado: "Confirmado", fecha: display.dateTime(payment.data.confirmedAt), monto: display.money(payment.amount), metodo: payment.paymentMethod?.name ?? methodWord[payment.method],
      ...(payment.data.evidence.kind === "buyer_report" ? { con_comprobante: true as const } : {}) };
    case "reported": return { estado: "Por revisar", fecha: display.dateTime(payment.data.reportedAt), con_comprobante: true };
    case "rejected": return { estado: "Rechazado", fecha: display.dateTime(payment.data.rejectedAt), con_comprobante: true, ...(payment.data.reason ? { motivo: clip(maskDigitRuns(payment.data.reason), maxRejectionReason) } : {}) };
    case "voided": return { estado: "Anulado", fecha: display.dateTime(payment.data.voidedAt), monto: display.money(payment.amount), metodo: payment.paymentMethod?.name ?? methodWord[payment.method] };
  }
}

function toAssistantDelivery(delivery: ProjectableDelivery | null): AssistantDelivery {
  if (delivery === null) return { modalidad: "Por definir", destino: destinationLabel(null) };
  const phone = maskPhone(delivery.recipient.phone);
  return {
    modalidad: modalityOf(delivery), destino: destinationLabel(delivery), destinatario: recipientLabel(delivery.recipient), ...(phone ? { telefono: phone } : {}),
    ...(delivery.method === "agency" ? { courier: delivery.courier.name } : {}), ...(delivery.method === "store" ? { punto_de_recojo: delivery.pickupPoint.name } : {}),
  };
}

const valueText = (value: DiscountValue, display: Display) => (value.kind === "percent" ? `${value.percent} %` : display.money(value.amount));

/** The discount a line kept: the one given by hand, which is only stored when it wins, or else the promotion. */
function lineDiscount(item: ProjectableOrder["items"][number], display: Display): Pick<AssistantItem, "descuento"> {
  const stored = item.discounts;
  if (!stored) return {};
  const taken = cents(stored.regularUnitPrice) * item.quantity - cents(item.subtotal);
  const applied = stored.manual ?? stored.promotion;
  if (!applied || taken <= 0) return {};
  const kind = stored.manual ? "Manual" : "Promoción";
  const value = `${valueText(applied.value, display)}${applied.value.kind === "amount" ? " c/u" : ""}`;
  return { descuento: `${kind} ${value}: −${display.money(moneyOfCents(taken, item.subtotal.currency))}` };
}

function toAssistantItem(item: ProjectableOrder["items"][number], display: Display, short: boolean): AssistantItem {
  const combination = combinationOf(item.variantAttributes, short ? maxDiscountedCombination : maxCombination);
  const mentioned = item.mentionedPrice;
  const differs = mentioned && Math.round(item.unitPrice.amount * 100) * mentioned.units !== cents(mentioned.amount);
  return {
    producto: clip(item.productName, short ? maxDiscountedProductName : maxProductName), ...(combination ? { combinacion: combination } : {}), cantidad: item.quantity,
    precio_unitario: display.money(item.unitPrice), subtotal: display.money(item.subtotal), ...lineDiscount(item, display),
    ...(mentioned && differs ? { precio_mencionado: `${display.money(mentioned.amount)} por ${mentioned.units}` } : {}),
  };
}

/** The readiness line of an order: the sentence and whether the order can be dispatched now. */
export function toReadinessLine(order: ProjectableOrder, readiness: ProjectableReadiness, context: ProjectionContext): ReadinessLine {
  const { balance } = paymentFigures(order);
  const short = readiness.kind === "blocked" && readiness.reason.code === "STOCK_WAITING" ? shortItemNames(order, readiness.reason.variantIds) : [];
  const owed = balance > 0 ? context.display.money(moneyOfCents(balance, order.total.currency)) : null;
  return { listo: readiness.kind === "ready", texto: context.readinessText(readiness, short, owed) };
}

/** `readiness` is `null` for an order that is not waiting for dispatch (cancelled, shipped, delivered). */
export function toAssistantOrder(order: ProjectableOrder, state: DispatchStockState, readiness: ProjectableReadiness | null, context: ProjectionContext): AssistantOrder {
  const { display } = context;
  const { balance } = paymentFigures(order);
  const delivery = order.deliveryCharge.amount > 0 ? display.money(order.deliveryCharge) : undefined;
  const extraFeeName = order.delivery && order.delivery.method !== "store" ? order.delivery.pricing?.extraFee?.name : undefined;
  const discount = order.discounts?.order ?? null;
  const products = discount ? moneyOfCents(cents(order.itemsTotal) - cents(discount.amount), order.itemsTotal.currency) : order.itemsTotal;
  const given = order.discounts?.freeDelivery && order.deliveryCost ? cents(order.deliveryCost) - cents(order.deliveryCharge) : 0;
  const short = order.items.length > largeOrderLines && order.items.some((item) => lineDiscount(item, display).descuento !== undefined);
  return {
    ...toAssistantOrderSummary(order, context),
    ...(order.shippedAt ? { despachado: display.dateTime(order.shippedAt) } : {}),
    ...(order.deliveredAt ? { entregado: display.dateTime(order.deliveredAt) } : {}),
    productos: order.items.map((item) => toAssistantItem(item, display, short)), total_productos: display.money(products),
    ...(discount ? { descuento_del_pedido: `Descuento manual ${valueText(discount.value, display)}: −${display.money(discount.amount)}, ya restado en total_productos` } : {}),
    ...(delivery ? { entrega_cobrada: delivery } : {}),
    ...(given > 0 ? { entrega_regalada: display.money(moneyOfCents(given, order.total.currency)) } : {}),
    ...(order.extraFeeCharge.amount > 0 && extraFeeName ? { cargo_adicional: { nombre: extraFeeName, monto: display.money(order.extraFeeCharge) } } : {}),
    ...(balance < 0 ? { sobrepago: display.money(moneyOfCents(-balance, order.total.currency)) } : {}),
    pagos: order.payments.map((payment) => toAssistantPayment(payment, display)),
    entrega: toAssistantDelivery(order.delivery),
    ...(state.stockDue?.kind === "waiting" || state.stockDue?.kind === "partial_waiting" ? { stock: "Esperando stock" as const } : state.stockDue?.kind === "deducting" ? { stock: "Descontando stock" as const } : {}),
    ...(readiness && !order.cancelled ? { preparacion: toReadinessLine(order, readiness, context) } : {}),
  };
}

export type DispatchGroupWord = "Atrasados" | "Para hoy";
export type AssistantDispatchEntry = Readonly<{
  grupo: DispatchGroupWord; numero: string; cliente: string; modalidad: Modality; courier?: string; punto_de_recojo?: string; destino: string;
  despacho_programado: string; estado_pago: "Pagado" | "Pago pendiente"; por_cobrar?: string; pago_por_revisar?: true; preparacion: ReadinessLine; enlace: string;
}>;

/** One order of the dispatch queue: who, how, where (district for a home delivery), payment, readiness. */
export function toAssistantDispatchEntry(order: ProjectableOrder, group: "overdue" | "today", readiness: ProjectableReadiness, context: ProjectionContext): AssistantDispatchEntry {
  const summary = toAssistantOrderSummary(order, context);
  const delivery = toAssistantDelivery(order.delivery);
  return {
    grupo: group === "overdue" ? "Atrasados" : "Para hoy", numero: summary.numero, cliente: summary.cliente, modalidad: summary.modalidad,
    ...(delivery.courier ? { courier: delivery.courier } : {}), ...(delivery.punto_de_recojo ? { punto_de_recojo: delivery.punto_de_recojo } : {}),
    destino: delivery.destino, despacho_programado: summary.despacho_programado ?? "", estado_pago: summary.estado_pago,
    ...(summary.por_cobrar ? { por_cobrar: summary.por_cobrar } : {}), ...(summary.pago_por_revisar ? { pago_por_revisar: true as const } : {}),
    preparacion: toReadinessLine(order, readiness, context), enlace: summary.enlace,
  };
}
