import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CompanyId, ContactId, OrderId } from "@core/src/features/orders/domain/order";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { decideReception, receptionDoubtReasonOf, receptionOf, type Reception, type ReceptionDoubtCause, type ReceptionDoubtReason, type ReceptionOrder, type ReceptionReading } from "@core/src/features/orders/domain/reception";
import { deliverOrder, type FulfillOrderDependencies, type FulfillOrderError } from "@core/src/features/orders/application/fulfill-order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

export type ReceptionDependencies = Readonly<{
  findOrdersAwaitingDelivery: (chatId: ChatId) => Promise<Result<readonly OrderId[], PersistenceError>>;
  /** The orders to decide over, in the order they are locked in. */
  findReceptionCandidates: (chatId: ChatId, contactId: ContactId, since: Date) => Promise<Result<readonly Readonly<{ id: OrderId; number: number }>[], PersistenceError>>;
  /** What delivering an order needs, saving the delivery as one nobody did on a screen. */
  delivery: FulfillOrderDependencies;
  findProductIdsOfVariants: (variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, PersistenceError | InvalidStoredData>>;
  saveDeliveredMessage: (orderId: OrderId, messageId: ChatMessageId) => Promise<Result<null, PersistenceError>>;
  /** False when the seller was already told this doubt of the order. */
  addToldDoubt: (orderId: OrderId, reason: ReceptionDoubtReason) => Promise<Result<boolean, PersistenceError>>;
}>;

export type ReceptionInput = Readonly<{ companyId: CompanyId; chatId: ChatId; contactId: ContactId; messageId: ChatMessageId; reception: ReceptionReading; now: Date; recentDays: number }>;

/** What a reception did, for the outcomes of the message and its log. The log names the order by its number: its id opens the checkout. */
export type AppliedReception = Readonly<{
  outcome: Extract<ChatMessageOutcome, { kind: "order_delivered" | "delivery_doubt" }> | null;
  orderNumber: number | null;
  reading: Reception;
  confirmed: boolean;
  result: "delivered" | "doubt" | "nothing";
  reason: ReceptionDoubtCause | null;
}>;

const dayMs = 24 * 60 * 60 * 1000;

const isWaiting = (order: OrderAggregate, chatId: ChatId) => order.chatId === chatId && !order.cancelled && order.deliveryStatus !== "delivered"
  && order.payments.some((payment) => payment.status === "confirmed");

const receptionOrder = (order: OrderAggregate): ReceptionOrder => ({ id: order.id, createdAt: order.createdAt, sent: order.deliveryStatus === "shipped", pickup: order.delivery?.method === "store" });

/**
 * Applies what the buyer said about having their order, inside the message transaction and after the contact lock: it locks the orders in
 * question, decides over them and delivers the one it is sure of. In doubt nothing is marked and the seller is told, once per order and reason.
 */
export async function applyReception(input: ReceptionInput, deps: ReceptionDependencies): Promise<Result<AppliedReception, PersistenceError | InvalidStoredData | FulfillOrderError>> {
  const reading = receptionOf(input.reception);
  const unmarked: AppliedReception = { outcome: null, orderNumber: null, reading, confirmed: input.reception.confirmed === true, result: "nothing", reason: null };
  if (reading === "none") return ok(unmarked);
  const since = new Date(input.now.getTime() - input.recentDays * dayMs);
  const candidates = await deps.findReceptionCandidates(input.chatId, input.contactId, since);
  if (!candidates.success) return candidates;
  const locked: OrderAggregate[] = [];
  for (const { id } of candidates.data) {
    const found = await deps.delivery.findOrderForUpdate(id, input.companyId);
    if (!found.success) return found;
    if (found.data) locked.push(found.data);
  }
  const waiting = locked.filter((order) => isWaiting(order, input.chatId));
  // Read again under the lock: the query's answer may have changed while it waited.
  const recentlyDelivered = locked.some((order) => !order.cancelled && order.deliveredAt !== null && order.deliveredAt >= since && !order.inStore);
  const decision = decideReception(reading, { waiting: waiting.map(receptionOrder), recentlyDelivered });
  if (decision.kind === "nothing") return ok(unmarked);
  const order = waiting.find(({ id }) => id === decision.orderId)!;
  const orderNumber = candidates.data.find(({ id }) => id === order.id)!.number;
  const done = { ...unmarked, orderNumber };
  if (decision.kind === "doubt") return doubt(done, order.id, decision.cause, null, deps);

  const delivered = await deliverOrder(order, input.now, deps.delivery);
  if (!delivered.success) {
    if (delivered.error.code !== "INSUFFICIENT_STOCK") return delivered;
    const variantId = "variantId" in delivered.error ? delivered.error.variantId as VariantId | undefined : undefined;
    const products = await deps.findProductIdsOfVariants(variantId ? [variantId] : []);
    if (!products.success) return products;
    return doubt(done, order.id, "short_stock", variantId ? products.data.get(variantId) ?? null : null, deps);
  }
  const saved = await deps.delivery.saveFulfillment(order.id, input.companyId, delivered.data);
  if (!saved.success) return err(saved.error);
  const marked = await deps.saveDeliveredMessage(order.id, input.messageId);
  if (!marked.success) return marked;
  return ok({ ...done, outcome: { kind: "order_delivered", orderId: order.id }, result: "delivered" });
}

async function doubt(done: AppliedReception, orderId: OrderId, cause: ReceptionDoubtCause, productId: ProductId | null, deps: ReceptionDependencies): Promise<Result<AppliedReception, PersistenceError>> {
  const reason = receptionDoubtReasonOf(cause);
  const told = await deps.addToldDoubt(orderId, reason);
  if (!told.success) return told;
  return ok({ ...done, result: "doubt", reason: cause, outcome: { kind: "delivery_doubt", orderId, reason, told: told.data, ...(productId ? { productId } : {}) } });
}
