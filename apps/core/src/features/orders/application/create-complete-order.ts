import { err, map, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { Money } from "@shared/money";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import type { OrderWithStockDue } from "@core/src/features/orders/domain/stock-deduction";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import { stockRefusalOf, type StockRefusal } from "@core/src/features/orders/application/describe-order-stock-due";
import type { CreateOrderInput, CreateOrderError, OrderAccess } from "@core/src/features/orders/application/create-order";
import type { RegisterPaymentInput, RecordPaymentInput, RegisterPaymentDependencies, RegisterPaymentOutput, RegisterPaymentError } from "@core/src/features/orders/application/register-payment";
import { listedMethodIds, resolvePaymentChoices } from "@core/src/features/orders/application/resolve-payment-choices";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";
import { replacementOf, type InitialOrderDeliveryInput, type SetDeliveryInput, type SetDeliveryError } from "@core/src/features/orders/application/set-delivery";
import type { FulfillOrderError } from "@core/src/features/orders/application/fulfill-order";
import { finishChatSale, startChatSale, type ChatSaleDependencies, type ChatSaleError, type ChatSaleInput, type FinishedChatSale, type StartedChatSale } from "@core/src/features/orders/application/chat-sale";

export type CreateCompleteOrderInput = Omit<CreateOrderInput, "ofChat"> & Readonly<{
  /** The sale is saved from a chat: it is an order of that chat. */
  chat?: ChatSaleInput;
  payments?: readonly Omit<RegisterPaymentInput, "orderId" | "source">[];
  delivery?: InitialOrderDeliveryInput;
  deliverImmediately?: boolean;
  /** Leaves the order shipped in the creation transaction; needs a confirmed payment, delivery data and stock. */
  shipImmediately?: boolean;
}>;
/** The price of a line as the order recorded it. */
export type PricedLine = Readonly<{ variantId: VariantId; quantity: PositiveInteger; unitPrice: Money; subtotal: Money }>;
/** An in-store sale whose total is not the one the customer heard; nothing is stored. */
export type ExpectedTotalChanged = Readonly<{ code: "TOTAL_CHANGED"; message: string; total: Money; lines: readonly PricedLine[] }>;
export type CreateCompleteOrderError = CreateOrderError | RegisterPaymentError | SetDeliveryError | FulfillOrderError | StockRefusal | ExpectedTotalChanged | ChatSaleError;
/** `chat` only comes with a sale of a chat that wrote something; a repeat writes nothing. */
export type CreatedCompleteOrder = OrderWithStockDue & Readonly<{ chat?: FinishedChatSale }>;
export type CreateCompleteOrderDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreateCompleteOrderError>>) => Promise<Result<T, CreateCompleteOrderError>>;
  /** `at` is the instant the whole sale of a chat happens in; without it each step reads its own clock. */
  create: (input: CreateOrderInput, context: OrderAccess, at?: Date) => Promise<Result<OrderAggregate, CreateOrderError>>;
  setDelivery: (input: SetDeliveryInput, context: OrderAccess) => Promise<Result<Readonly<{ order: OrderAggregate }>, SetDeliveryError>>;
  /** One read for the distinct listed methods of all the payments, whatever their number. */
  findPaymentMethodsForPayments: RegisterPaymentDependencies["findPaymentMethodsForPayments"];
  /** Discounts capability: read once, only for a sale with a delivery. */
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  recordPayment: (input: RecordPaymentInput, context: OrderAccess, at?: Date) => Promise<Result<RegisterPaymentOutput, RegisterPaymentError>>;
  ship: (id: CreateOrderInput["id"], context: OrderAccess, at?: Date) => Promise<Result<OrderAggregate, FulfillOrderError>>;
  deliver: (id: CreateOrderInput["id"], context: OrderAccess, at?: Date) => Promise<Result<OrderAggregate, FulfillOrderError>>;
  /** What a sale of a chat needs; the other sales have none. */
  chatSale?: ChatSaleDependencies;
}>;

/** Every field of the creation, without the ones this use case handles itself and the deferral option that nothing reads any more. */
function selectionOf(input: CreateCompleteOrderInput): CreateOrderInput {
  const selection: { -readonly [K in keyof CreateCompleteOrderInput]?: CreateCompleteOrderInput[K] } & { deferStockDeduction?: unknown } = { ...input };
  delete selection.chat;
  delete selection.payments;
  delete selection.delivery;
  delete selection.deliverImmediately;
  delete selection.shipImmediately;
  delete selection.deferStockDeduction;
  // A sale that leaves the store as it is saved has no day to dispatch.
  if (input.deliverImmediately || input.shipImmediately) delete selection.scheduledDispatchDate;
  return selection as CreateOrderInput;
}

function expectedTotalChange(order: OrderAggregate, expected: Money): ExpectedTotalChanged | null {
  if (order.total.amount === expected.amount && order.total.currency === expected.currency) return null;
  return { code: "TOTAL_CHANGED", message: "The total changed since it was shown", total: order.total,
    lines: order.items.map(({ variantId, quantity, unitPrice, subtotal }) => ({ variantId, quantity, unitPrice, subtotal })) };
}

export async function createCompleteOrder(input: CreateCompleteOrderInput, context: OrderAccess,
  deps: CreateCompleteOrderDependencies): Promise<Result<CreatedCompleteOrder, CreateCompleteOrderError>> {
  if (input.delivery && !("expectedPrice" in input.delivery))
    return err({ code: "INVALID_ORDER", message: "Initial delivery requires a reviewed configured rate" });
  if ((input.deliverImmediately !== undefined && typeof input.deliverImmediately !== "boolean") ||
    (input.shipImmediately !== undefined && typeof input.shipImmediately !== "boolean") ||
    new Set(input.payments?.map(payment => payment.paymentId)).size !== (input.payments?.length ?? 0))
    return err({ code: "INVALID_ORDER", message: "Invalid creation options or duplicate payment identifiers" });
  if (input.shipImmediately && input.deliverImmediately)
    return err({ code: "INVALID_ORDER", message: "Shipping immediately excludes delivering immediately" });
  if (input.shipImmediately && (!input.delivery || input.delivery.delivery.method === "store"))
    return err({ code: "INVALID_ORDER", message: "Shipping immediately requires home delivery or agency" });
  const { chat, id } = input;
  if (chat && !deps.chatSale) return err({ code: "INVALID_ORDER", message: "A sale of a chat is not available here" });
  return deps.transaction(context.companyId, async (): Promise<Result<CreatedCompleteOrder, CreateCompleteOrderError>> => {
    if (!chat || !deps.chatSale) return writeSale(input, context, deps);
    const started = await startChatSale(chat, id, context.companyId, deps.chatSale);
    if (!started.success) return started;
    if (started.data.kind === "repeated") return ok({ order: started.data.order, stockDue: null });
    const written = await writeSale(input, context, deps, started.data);
    if (!written.success) return written;
    const finished = await finishChatSale(written.data.order, started.data, deps.chatSale);
    return finished.success ? ok({ ...written.data, chat: finished.data }) : finished;
  });
}

/** The sale itself: the order, its delivery, its payments and what leaves the store with it. Part of the sale's transaction. */
async function writeSale(input: CreateCompleteOrderInput, context: OrderAccess, deps: CreateCompleteOrderDependencies,
  started?: Extract<StartedChatSale, { kind: "started" }>): Promise<Result<OrderWithStockDue, CreateCompleteOrderError>> {
  // A sale of a chat happens in one instant; the others let each step read its clock.
  const instant: [at: Date] | [] = started ? [started.locked.now] : [];
  const payments = input.payments ?? [];
  const choices = payments.map((payment) => payment.choice);
  const ids = listedMethodIds(choices);
  const methods = ids.length === 0 ? ok(new Map<PaymentMethodId, PaymentMethodSnapshotSource>()) : await deps.findPaymentMethodsForPayments(ids, context.companyId);
  if (!methods.success) return methods;
  const resolved = resolvePaymentChoices(choices, methods.data);
  if (!resolved.success) return resolved;
  // Read before the sale takes its number; the delivery step receives them.
  const offers = input.delivery && input.pricing === "automatic_discounts" ? await deps.activeFreeDeliveries() : ok<readonly FreeDeliveryTerms[]>([]);
  if (!offers.success) return offers;
  const home = input.delivery?.delivery.method === "home" ? input.delivery.delivery.destination : null;
  // Everything but what this use case handles itself reaches the creation, so a new field of `CreateOrderInput` is never lost.
  const result = await deps.create({ ...selectionOf(input), ...started ? { ofChat: started.chat } : {}, ...home ? { homeDelivery: { districtCode: home.districtCode, address: home.address } } : {} }, context, ...instant);
  if (!result.success) return result;
  // Compared inside the transaction, before any payment: the prices compared are the ones recorded.
  const changed = input.inStore ? expectedTotalChange(result.data, input.inStore.expectedTotal) : null;
  if (changed) return err(changed);
  let current: OrderWithStockDue = { order: result.data, stockDue: null };
  let lastOutcome: DeductionOutcome | null = null;
  if (input.delivery) {
    // The day of the request is already on the new order: stating none here keeps it and copies the transit time of the rate next to it.
    const delivered = await deps.setDelivery(replacementOf({ ...input.delivery, orderId: input.id, freeDeliveries: offers.data }), context);
    if (!delivered.success) return delivered;
    current = { order: delivered.data.order, stockDue: null };
  }
  for (const [index, payment] of payments.entries()) {
    const paid = await deps.recordPayment({ orderId: input.id, paymentId: payment.paymentId, source: "manual", amount: payment.amount,
      deductStockIfPartial: payment.deductStockIfPartial, resolved: resolved.data[index] }, context, ...instant);
    if (!paid.success) return paid;
    current = { order: paid.data.order, stockDue: paid.data.stockDue };
    lastOutcome = paid.data.outcome ?? lastOutcome;
  }
  // Shipping and delivering deduct the stock by themselves; a short outcome of the payment listener is refused here with its own error.
  if (input.shipImmediately) return map(await deps.ship(input.id, context, ...instant), (order) => ({ order, stockDue: null }));
  if (!input.deliverImmediately) return ok(current);
  const refusal = current.order.stockDeducted ? null : stockRefusalOf(lastOutcome);
  if (refusal) return err(refusal);
  return map(await deps.deliver(input.id, context, ...instant), (order) => ({ order, stockDue: null }));
}
