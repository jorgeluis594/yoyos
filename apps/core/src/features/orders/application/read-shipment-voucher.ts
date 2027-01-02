import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { addDays, salesCalendarDay, salesMidnightUtc } from "@shared/orders-date";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import type { ChatMessageOutcome, ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { candidatesOf, comparableName, decideShipment, voucherOf, type CourierVoucherReader, type ShipmentDoubtReason, type ToldShipmentDoubt, type VoucherOrder, type VoucherReading } from "@core/src/features/orders/domain/shipment-voucher";
import { shipOrder, type FulfillOrderDependencies, type FulfillOrderError } from "@core/src/features/orders/application/fulfill-order";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ImageReadError } from "@core/src/shared/images";
import type { ImageTextError } from "@core/src/shared/images";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type ContactNotFound = Readonly<{ code: "CONTACT_NOT_FOUND"; message: string }>;
type MessageAlreadyProcessed = Readonly<{ code: "MESSAGE_ALREADY_PROCESSED"; message: string }>;
/** Another order took the number first: the transaction that tried is lost. */
export type VoucherTaken = Readonly<{ code: "VOUCHER_TAKEN"; message: string }>;

export type VoucherCourier = Readonly<{ id: string; code: string; name: string }>;
export type VoucherCandidate = Readonly<{ id: OrderId; number: number }>;

export type ShipmentVoucherError = FulfillOrderError | PersistenceError | InvalidStoredData | ContactNotFound | MessageAlreadyProcessed | VoucherTaken;

export type ShipmentVoucherDependencies = Readonly<{
  /** The readers of the company's country. */
  findVoucherReaders: (companyId: CompanyId) => Promise<Result<readonly CourierVoucherReader[], PersistenceError | InvalidStoredData>>;
  findCouriers: (codes: readonly string[]) => Promise<Result<readonly VoucherCourier[], PersistenceError>>;
  /** The chat's orders that wait to be sent to an agency of these couriers. */
  findOrdersAwaitingVoucher: (chatId: ChatId, courierIds: readonly string[]) => Promise<Result<readonly VoucherCandidate[], PersistenceError>>;
  readImage: (imageId: ImageId, signal: AbortSignal) => Promise<Result<Readonly<{ bytes: Uint8Array }>, ImageReadError>>;
  readImageText: (bytes: Uint8Array, signal?: AbortSignal) => Promise<Result<string, ImageTextError>>;
  transaction: <T, E extends Readonly<{ code: string; message: string }>>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E | PersistenceError>>;
  lockContact: (contactId: ContactId) => Promise<Result<null, PersistenceError | ContactNotFound>>;
  /**
   * The buyer's orders the voucher could be from (of the chat, of the contact's customer or with this document of who collects), in-store sales
   * aside: not sent, or marked without a voucher since `since`. In `id` order, which is the order they are locked in.
   */
  findVoucherCandidates: (chatId: ChatId, contactId: ContactId, document: string | null, since: Date) => Promise<Result<readonly VoucherCandidate[], PersistenceError>>;
  /** The courier code of each courier of the company, by the id a delivery keeps. */
  findCompanyCourierCodes: () => Promise<Result<ReadonlyMap<string, string>, PersistenceError>>;
  findCourierAgencies: (courierId: string) => Promise<Result<readonly Readonly<{ id: string; name: string }>[], PersistenceError>>;
  isVoucherNumberUsed: (courierId: string, number: string) => Promise<Result<boolean, PersistenceError>>;
  /** What shipping an order needs, saving it as marked by nobody on a screen. */
  shipment: FulfillOrderDependencies;
  saveShipmentVoucher: (orderId: OrderId, courierId: string, number: string) => Promise<Result<null, PersistenceError | VoucherTaken>>;
  findProductIdsOfVariants: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, PersistenceError | InvalidStoredData>>;
  /** False when the seller was already told this doubt of the order. */
  addToldDoubt: (orderId: OrderId, reason: ToldShipmentDoubt) => Promise<Result<boolean, PersistenceError>>;
  recordOutcome: (record: Readonly<{ messageId: ChatMessageId; outcomes: ChatMessageOutcomes; createdAt?: Date }>) => Promise<Result<null, PersistenceError | InvalidStoredData | MessageAlreadyProcessed>>;
  clock: () => Date;
  /** How many days before a voucher's date an order marked by hand may have been sent with it. */
  sentBeforeDays: number;
}>;

/** What reading the photo did, for the outcomes of the message and its log. The log names the order by its number: its id opens the checkout. */
export type AppliedVoucher = Readonly<{
  outcomes: ChatMessageOutcomes;
  log: Readonly<{ orderNumber: number | null; result: "shipped" | "doubt" | "nothing" | "not_voucher" | "not_read"; reason: ShipmentDoubtReason | null;
    candidates: number; hasDocument: boolean; ocrMs: number | null }>;
}>;

type Read = Exclude<VoucherReading, { kind: "not_voucher" }>;
const unread = { orderNumber: null, reason: null, candidates: 0, hasDocument: false } as const;

/** The text of the photo as a voucher. One attempt: the chat's messages are read in order, and a retry would hold the buyer's next ones. */
async function readVoucher(imageId: ImageId | null, readers: readonly CourierVoucherReader[], deps: ShipmentVoucherDependencies, signal: AbortSignal):
  Promise<Result<Readonly<{ reading: VoucherReading | null; ocrMs: number | null }>, PersistenceError>> {
  const notRead = ok({ reading: null, ocrMs: null });
  if (!imageId) return notRead;
  const image = await deps.readImage(imageId, signal);
  if (!image.success) return image.error.code === "PERSISTENCE_UNAVAILABLE" ? err({ code: "PERSISTENCE_UNAVAILABLE", message: image.error.message }) : notRead;
  const started = performance.now();
  const text = await deps.readImageText(image.data.bytes, signal);
  const ocrMs = Math.round(performance.now() - started);
  if (!text.success) return ok({ reading: text.error.code === "UNREADABLE_IMAGE" ? { kind: "not_voucher" } : null, ocrMs });
  return ok({ reading: voucherOf(text.data, readers, salesCalendarDay(deps.clock())), ocrMs });
}

/**
 * Reads a photo the seller sent: when it is the voucher of a courier an order of the chat waits for, marks the order it is surely from as
 * sent. In doubt nothing is marked and the seller is told, once per order and reason. `null`: the chat waits for no voucher, and the photo is
 * not even downloaded.
 */
export async function readShipmentVoucher(message: ChatSourceMessage, deps: ShipmentVoucherDependencies, signal: AbortSignal): Promise<Result<AppliedVoucher | null, ShipmentVoucherError>> {
  const readers = await deps.findVoucherReaders(message.companyId);
  if (!readers.success) return readers;
  if (!readers.data.length) return ok(null);
  const couriers = await deps.findCouriers(readers.data.map(({ courierCode }) => courierCode));
  if (!couriers.success) return couriers;
  const waiting = await deps.findOrdersAwaitingVoucher(message.chatId, couriers.data.map(({ id }) => id));
  if (!waiting.success) return waiting;
  if (!waiting.data.length) return ok(null);
  const read = await readVoucher(message.imageId, readers.data, deps, signal);
  if (!read.success) return read;
  const { reading, ocrMs } = read.data;
  if (!reading) return recordAlone(message, { kind: "voucher_not_read" }, { ...unread, result: "not_read", ocrMs }, deps);
  if (reading.kind === "not_voucher") return recordAlone(message, { kind: "no_voucher" }, { ...unread, result: "not_voucher", ocrMs }, deps);
  const courierCode = reading.kind === "read" ? reading.voucher.courierCode : reading.courierCode;
  const courier = couriers.data.find(({ code }) => code === courierCode);
  if (!courier) return err({ code: "INVALID_STORED_DATA", message: "The courier of the voucher is not in the catalog" });
  const decided = await deps.transaction(message.companyId, () => decideInTransaction(message, reading, courier, waiting.data, ocrMs, deps));
  if (decided.success || decided.error.code !== "VOUCHER_TAKEN") return decided;
  // The same voucher reached another chat at once and that one marked its order.
  return recordAlone(message, { kind: "voucher_nothing" }, { ...unread, result: "nothing", hasDocument: false, ocrMs }, deps);
}

/** An outcome that marks nothing, in a transaction of its own. */
async function recordAlone(message: ChatSourceMessage, outcome: ChatMessageOutcome, entry: AppliedVoucher["log"], deps: ShipmentVoucherDependencies):
  Promise<Result<AppliedVoucher, PersistenceError | InvalidStoredData | MessageAlreadyProcessed>> {
  const outcomes: ChatMessageOutcomes = [outcome];
  const recorded = await deps.transaction(message.companyId, () => deps.recordOutcome({ messageId: message.id, outcomes, createdAt: deps.clock() }));
  return recorded.success ? ok({ outcomes, log: entry }) : recorded;
}

async function lockCandidates(message: ChatSourceMessage, reading: Read, awaiting: readonly VoucherCandidate[], deps: ShipmentVoucherDependencies):
  Promise<Result<Readonly<{ candidates: readonly VoucherCandidate[]; orders: readonly OrderAggregate[] }>, ShipmentVoucherError>> {
  // A voucher without number or date marks nothing: only the chat's orders that wait matter, to name one.
  const found = reading.kind === "incomplete" ? ok([...awaiting].sort((a, b) => a.id.localeCompare(b.id)))
    : await deps.findVoucherCandidates(message.chatId, message.contactId, reading.voucher.document,
      new Date(salesMidnightUtc(addDays(reading.voucher.issuedOn, -deps.sentBeforeDays))));
  if (!found.success) return found;
  const orders: OrderAggregate[] = [];
  for (const { id } of found.data) {
    const order = await deps.shipment.findOrderForUpdate(id, message.companyId);
    if (!order.success) return order;
    if (order.data) orders.push(order.data);
  }
  return ok({ candidates: found.data, orders });
}

function voucherOrderOf(order: OrderAggregate, chatId: ChatId, courierCode: string, courierCodes: ReadonlyMap<string, string>): VoucherOrder {
  const { delivery } = order;
  const agency = delivery?.method === "agency" ? { kind: "agency" as const, courierCode: courierCodes.get(delivery.courier.id) ?? "",
    agencyId: delivery.agency.id as string, document: delivery.recipient.identity.document, name: delivery.recipient.name } : null;
  return {
    id: order.id, createdAt: order.createdAt, cancelled: order.cancelled, paid: order.payments.some((payment) => payment.status === "confirmed"),
    delivery: agency ?? (delivery ? { kind: "other" } : { kind: "none" }),
    markedAt: order.deliveryStatus === "pending" ? null : order.shippedAt ?? order.deliveredAt,
    hasVoucher: Boolean(order.shipmentVoucher),
    waiting: order.chatId === chatId && !order.cancelled && order.deliveryStatus === "pending" && agency?.courierCode === courierCode,
  };
}

/** What the photo's voucher says of the buyer's orders, with them locked: after the contact lock, and in `id` order. */
async function decideInTransaction(message: ChatSourceMessage, reading: Read, courier: VoucherCourier, awaiting: readonly VoucherCandidate[], ocrMs: number | null,
  deps: ShipmentVoucherDependencies): Promise<Result<AppliedVoucher, ShipmentVoucherError>> {
  const locked = await deps.lockContact(message.contactId);
  if (!locked.success) return locked;
  const found = await lockCandidates(message, reading, awaiting, deps);
  if (!found.success) return found;
  const codes = await deps.findCompanyCourierCodes();
  if (!codes.success) return codes;
  const voucher = reading.kind === "read" ? reading.voucher : null;
  const used = voucher ? await deps.isVoucherNumberUsed(courier.id, voucher.number) : ok(false);
  if (!used.success) return used;
  const agencyId = await agencyIdOf(voucher?.agency ?? null, courier.id, deps);
  if (!agencyId.success) return agencyId;
  const orders = found.data.orders.map((order) => voucherOrderOf(order, message.chatId, courier.code, codes.data));
  const facts = { numberUsed: used.data, agencyId: agencyId.data, sentBeforeDays: deps.sentBeforeDays };
  const decision = decideShipment(reading, orders, facts);
  const candidates = voucher ? candidatesOf(voucher, orders, facts).length : 0;
  const base = { candidates, hasDocument: Boolean(voucher?.document), ocrMs };
  const finish = async (outcome: ChatMessageOutcome, entry: Pick<AppliedVoucher["log"], "orderNumber" | "result" | "reason">) => {
    const outcomes: ChatMessageOutcomes = [outcome];
    const recorded = await deps.recordOutcome({ messageId: message.id, outcomes, createdAt: deps.clock() });
    return recorded.success ? ok({ outcomes, log: { ...base, ...entry } }) : recorded;
  };
  if (decision.kind === "nothing") return finish({ kind: "voucher_nothing" }, { orderNumber: null, result: "nothing", reason: null });
  const orderNumber = found.data.candidates.find(({ id }) => id === decision.orderId)!.number;
  const doubt = async (reason: ShipmentDoubtReason, productId: ProductId | null) => {
    const told = await deps.addToldDoubt(decision.orderId, `voucher_${reason}`);
    if (!told.success) return told;
    return finish({ kind: "shipment_doubt", orderId: decision.orderId, reason, courier: courier.name, told: told.data, ...(productId ? { productId } : {}) },
      { orderNumber, result: "doubt", reason });
  };
  if (decision.kind === "doubt") return doubt(decision.reason, null);

  const order = found.data.orders.find(({ id }) => id === decision.orderId)!;
  const shipped = await shipOrder(order, deps.clock(), deps.shipment);
  if (!shipped.success) {
    if (shipped.error.code !== "INSUFFICIENT_STOCK") return shipped;
    const variantId = "variantId" in shipped.error ? shipped.error.variantId as VariantId | undefined : undefined;
    const products = await deps.findProductIdsOfVariants(variantId ? [variantId] : []);
    if (!products.success) return products;
    return doubt("short_stock", variantId ? products.data.get(variantId) ?? null : null);
  }
  const saved = await deps.shipment.saveFulfillment(order.id, message.companyId, shipped.data);
  if (!saved.success) return saved;
  const marked = await deps.saveShipmentVoucher(order.id, courier.id, voucher!.number);
  if (!marked.success) return marked;
  return finish({ kind: "order_shipped", orderId: order.id }, { orderNumber, result: "shipped", reason: null });
}

/** The agency of the courier the voucher names; several or none count as not read. */
async function agencyIdOf(name: string | null, courierId: string, deps: ShipmentVoucherDependencies): Promise<Result<string | null, PersistenceError>> {
  if (!name) return ok(null);
  const agencies = await deps.findCourierAgencies(courierId);
  if (!agencies.success) return agencies;
  const [only, ...others] = agencies.data.filter((agency) => comparableName(agency.name) === comparableName(name));
  return ok(only && others.length === 0 ? only.id : null);
}
