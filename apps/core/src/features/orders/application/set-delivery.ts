import { err, ok } from "@shared/functional";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { Currency, Money } from "@shared/money";
import type { AppError, Result } from "@shared/result";
import { orderStateMachine, parseRatedDeliverySelection, type RatedDeliverySelection, type OrderAggregate, type OrderDomainError, type ResolvedDelivery, type DispatchScheduleChange } from "@core/src/features/orders/domain/order-state-machine";
import type { CustomerDelivery, CustomerId } from "@core/src/features/customers/domain/customer";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { CompanyId, OrderDiscountError, OrderId } from "@core/src/features/orders/domain/order";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import type { ResolveRateError } from "@core/src/features/delivery-settings";
import type { PeruDistrictError } from "@shared/peru-geography";
import type { TransactionEndingError } from "@core/src/shared/application/contained-failure";
import type { OrderDeliveryChanged } from "@core/src/features/orders/application/events";
import type { DeductionOutcome } from "@core/src/features/orders/application/deduct-due-stock";
import { describeOrderStockDue, orderWithStockDue, type StockEventResult, type StockReader } from "@core/src/features/orders/application/describe-order-stock-due";
import { freeDeliveryLossOf } from "@core/src/features/orders/domain/order-discounts";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OfferedDispatch } from "@shared/dispatch-days";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings";
import { orderEdit, type DeliveryAmendment, type DeliveryEdit } from "@core/src/features/orders/domain/order-edit";
import { dispatchAfterDayChange, dispatchAfterReplacement, optionOfferingDays, unstatedDispatch, type DispatchRequest } from "@core/src/features/orders/domain/delivery-dispatch";

export type RatedSetDeliveryInput = Readonly<{ orderId: OrderId; delivery: RatedDeliverySelection; expectedPrice: Money | null;
  /** What a client that knows the notice asks: «refuse» saves nothing when the change loses the free delivery. Absent charges it. */
  freeDeliveryLoss?: "refuse" | "accept";
  /** The active free deliveries, when the caller already read them. */
  freeDeliveries?: readonly FreeDeliveryTerms[] }>;
/** A new delivery, a correction that keeps the agreed price and agency, or only the dispatch day. */
export type DeliveryRouteChange = DeliveryEdit | Readonly<{ kind: "day" }>;
export type SetDeliveryInput = Readonly<{ orderId: OrderId; change: DeliveryRouteChange; dispatch: DispatchRequest }> &
  Pick<RatedSetDeliveryInput, "freeDeliveryLoss" | "freeDeliveries">;
export type InitialOrderDeliveryInput = Omit<RatedSetDeliveryInput, "orderId" | "freeDeliveryLoss">;
export type SetDeliveryError = OrderDomainError | ResolveRateError | PeruDistrictError | ActiveDiscountsError | Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }> | Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "DELIVERY_UNAVAILABLE" | "DELIVERY_METHOD_DISABLED" | "INVALID_STORED_DATA"; message: string; reason?: "resolver_not_integrated" | "availability_unconfirmed" }>;
export type SetDeliveryDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, SetDeliveryError>>) => Promise<Result<T, SetDeliveryError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, SetDeliveryError>>;
  resolveRatedDelivery: (selection: RatedDeliverySelection, context: OrderAccess, currency: Currency, expectedPrice: Money | null) => Promise<Result<ResolvedDelivery, SetDeliveryError>>;
  saveDelivery: (id: OrderId, companyId: CompanyId, change: DeliveryWrite) => Promise<Result<null, SetDeliveryError>>;
  /** The write of the day alone, which also serves an order without delivery. */
  saveDispatchSchedule: (id: OrderId, companyId: CompanyId, change: DispatchScheduleChange) => Promise<Result<null, SetDeliveryError>>;
  /** Delivery settings capability: the days an option offers now, read only when a day is added to a delivery without transit time. */
  readOptionDispatch: (companyId: CompanyId, optionId: DeliveryOptionId) => Promise<Result<OfferedDispatch | null, SetDeliveryError>>;
  /** Discounts capability: read only when the input brings no free deliveries. */
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  reportFreeDeliveryLossRefused: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; reason: FreeDeliveryLoss["reason"] }>) => void;
  /** Customers capability: records the order's home delivery as its customer's last delivery, in this transaction. */
  rememberOrderDetails: (details: Readonly<{ customerId: CustomerId; homeDelivery: CustomerDelivery }>) => Promise<Result<null, SetDeliveryError>>;
  /** In-transaction event: the orders listener deducts the stock when the new delivery makes the order due and it fits. */
  publishStockEvent: (payload: OrderDeliveryChanged) => Promise<Result<DeductionOutcome, TransactionEndingError>>;
  findVariantStock: StockReader;
}>;

/** What one write of a delivery stores, its day and transit time included. */
export type DeliveryWrite = Pick<OrderAggregate, "delivery" | "deliveryCost" | "deliveryCharge" | "extraFeeCharge" | "total" | "discounts" | "deliveryZoneId"> & DispatchScheduleChange;

/** The input of a new delivery that states no day, so the saved one stays. */
export function replacementOf({ delivery, expectedPrice, ...rest }: RatedSetDeliveryInput): SetDeliveryInput {
  return { ...rest, change: { kind: "replace", selection: delivery, expectedPrice }, dispatch: unstatedDispatch };
}

type FreeDeliveryLoss = Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }>;

/** The delivery once assigned, with the free delivery it keeps or wins among `offers`. */
function deliveryWithOffers(order: OrderAggregate, resolved: ResolvedDelivery, offers: readonly FreeDeliveryTerms[]): Result<OrderAggregate, OrderDomainError> {
  const changed = orderStateMachine.setDelivery(order, { resolved });
  return changed.success ? orderStateMachine.settleFreeDelivery(changed.data, offers) : changed;
}

export async function setOrderDelivery(input: SetDeliveryInput, context: OrderAccess, deps: SetDeliveryDependencies): Promise<Result<StockEventResult, SetDeliveryError>> {
  const change = parseChange(input);
  if (!change.success) return change;
  return deps.transaction(context.companyId, async () => {
    const found = await deps.findOrderForUpdate(input.orderId, context.companyId);
    if (!found.success) return found;
    if (!found.data) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
    const order = found.data;
    const allowed = orderStateMachine.canSetDelivery(order);
    if (!allowed.success) return allowed;
    if (change.data.kind === "day") return saveDayAlone(order, change.data.day, deps);
    const changed = change.data.kind === "amend" ? await amendedDelivery(order, change.data.amendment, input.dispatch, context, deps)
      : await replacedDelivery(order, change.data, input, context, deps);
    if (!changed.success) return changed;
    const { customerId, delivery: home } = changed.data;
    if (customerId && home?.method === "home") {
      const remembered = await deps.rememberOrderDetails({ customerId, homeDelivery: { districtCode: home.destination.districtCode, address: home.destination.address } });
      if (!remembered.success) return remembered;
    }
    return persistDeliveryChange(order, changed.data, deps);
  });
}

type ParsedChange = Exclude<DeliveryRouteChange, { kind: "day" }> | Readonly<{ kind: "day"; day: DispatchDate | null }>;

/** What can be refused before any lock: a replacement without a reviewed price or with an invalid selection, and a day change that states no day. */
function parseChange({ change, dispatch }: SetDeliveryInput): Result<ParsedChange, SetDeliveryError | PeruDistrictError> {
  if (change.kind === "amend") return ok(change);
  if (change.kind === "day")
    return dispatch.kind === "stated" ? ok({ kind: "day", day: dispatch.day }) : err({ code: "INVALID_ORDER", message: "A day change requires a day" });
  if (change.expectedPrice === undefined) return err({ code: "INVALID_ORDER", message: "Delivery requires a reviewed price" });
  const selection = parseRatedDeliverySelection(change.selection);
  return selection.success ? ok({ ...change, selection: selection.data }) : selection;
}

async function replacedDelivery(order: OrderAggregate, change: Extract<ParsedChange, { kind: "replace" }>, input: SetDeliveryInput, context: OrderAccess,
  deps: SetDeliveryDependencies): Promise<Result<OrderAggregate, SetDeliveryError>> {
  const resolved = await deps.resolveRatedDelivery(change.selection, context, order.total.currency, change.expectedPrice);
  if (!resolved.success) return resolved;
  const offers = input.freeDeliveries ? ok(input.freeDeliveries) : await deps.activeFreeDeliveries();
  if (!offers.success) return offers;
  const changed = deliveryWithOffers(order, resolved.data, offers.data);
  if (!changed.success) return changed;
  const loss = input.freeDeliveryLoss === "refuse" ? freeDeliveryLossOf(order, changed.data) : null;
  if (loss) {
    deps.reportFreeDeliveryLossRefused({ companyId: context.companyId, orderId: order.id, reason: loss.reason });
    return err(loss);
  }
  return ok({ ...changed.data, ...dispatchAfterReplacement(order, resolved.data.dispatch, input.dispatch) });
}

/** Resolves no rate and settles no free delivery: the agreed price and agency stay. */
async function amendedDelivery(order: OrderAggregate, amendment: DeliveryAmendment, dispatch: DispatchRequest, context: OrderAccess,
  deps: SetDeliveryDependencies): Promise<Result<OrderAggregate, SetDeliveryError>> {
  const amended = orderEdit.amendDelivery(order, amendment, { kind: "seller", userId: context.userId });
  if (!amended.success || dispatch.kind === "unstated") return amended;
  const moved = await movedDay(order, dispatch.day, deps);
  return moved.success ? ok({ ...amended.data, ...moved.data }) : moved;
}

/** The day and transit time after only the day changes, reading the option's days when the order has no transit time yet. */
export async function movedDay<E extends AppError>(order: OrderAggregate, day: DispatchDate | null,
  deps: Readonly<{ readOptionDispatch: (companyId: CompanyId, optionId: DeliveryOptionId) => Promise<Result<OfferedDispatch | null, E>> }>):
  Promise<Result<DispatchScheduleChange, E>> {
  const optionId = optionOfferingDays(order, day);
  const offered = optionId ? await deps.readOptionDispatch(order.companyId, optionId) : ok<OfferedDispatch | null>(null);
  return offered.success ? ok(dispatchAfterDayChange(order, offered.data, day)) : offered;
}

/** The delivery and its author stay as they are, also when the order has no delivery yet. No stock event: neither units nor total change. */
async function saveDayAlone(order: OrderAggregate, day: DispatchDate | null, deps: SetDeliveryDependencies): Promise<Result<StockEventResult, SetDeliveryError>> {
  const moved = await movedDay(order, day, deps);
  if (!moved.success) return moved;
  if (moved.data.scheduledDispatchDate === order.scheduledDispatchDate) return persistDeliveryChange(order, order, deps);
  const saved = await deps.saveDispatchSchedule(order.id, order.companyId, moved.data);
  if (!saved.success) return saved;
  const next = { ...order, ...moved.data };
  const described = await describeOrderStockDue([next], { readStock: deps.findVariantStock, inSnapshot: (read) => read() });
  return described.success ? ok({ order: next, stockDue: described.data.get(next.id) ?? null, outcome: null }) : described;
}

/** Saves the delivery and, when it changed, lets the orders listener deduct the stock the new total may have made due. A delivery is never refused because of stock. */
export async function persistDeliveryChange(previous: OrderAggregate, changed: OrderAggregate,
  deps: Pick<SetDeliveryDependencies, "saveDelivery" | "publishStockEvent" | "findVariantStock">): Promise<Result<StockEventResult, SetDeliveryError>> {
  const after = orderStateMachine.getPaymentSummary(changed);
  if (!after.success) return after;
  if (changed === previous) {
    const described = await describeOrderStockDue([changed], { readStock: deps.findVariantStock, inSnapshot: (read) => read() });
    return described.success ? ok({ order: changed, stockDue: described.data.get(changed.id) ?? null, outcome: null }) : described;
  }
  const saved = await deps.saveDelivery(previous.id, previous.companyId, changed);
  if (!saved.success) return saved;
  const outcome = await deps.publishStockEvent({ companyId: previous.companyId, orderId: previous.id });
  if (!outcome.success) return outcome;
  return orderWithStockDue(changed, outcome.data, deps.findVariantStock);
}
