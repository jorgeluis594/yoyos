import { err, ok } from "@shared/functional";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import { deliveryPaymentOf, orderStateMachine, parseRatedDeliverySelection, type RatedDeliverySelection, type OrderAggregate, type OrderDomainError, type ResolvedDelivery } from "@core/src/features/orders/domain/order-state-machine";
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

export type RatedSetDeliveryInput = Readonly<{ orderId: OrderId; delivery: RatedDeliverySelection; expectedPrice: Money | null;
  /** What a client that knows the notice asks: «refuse» saves nothing when the change loses the free delivery. Absent charges it. */
  freeDeliveryLoss?: "refuse" | "accept";
  /** The active free deliveries, when the caller already read them. */
  freeDeliveries?: readonly FreeDeliveryTerms[] }>;
export type SetDeliveryInput = RatedSetDeliveryInput;
export type InitialOrderDeliveryInput = Omit<RatedSetDeliveryInput, "orderId" | "freeDeliveryLoss">;
export type SetDeliveryError = OrderDomainError | ResolveRateError | PeruDistrictError | ActiveDiscountsError | Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }> | Readonly<{ code: "ORDER_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "DELIVERY_UNAVAILABLE" | "DELIVERY_METHOD_DISABLED" | "INVALID_STORED_DATA"; message: string; reason?: "resolver_not_integrated" | "availability_unconfirmed" }>;
export type SetDeliveryDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, SetDeliveryError>>) => Promise<Result<T, SetDeliveryError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, SetDeliveryError>>;
  resolveRatedDelivery: (selection: RatedDeliverySelection, context: OrderAccess, currency: Currency, expectedPrice: Money | null) => Promise<Result<ResolvedDelivery, SetDeliveryError>>;
  saveDelivery: (id: OrderId, companyId: CompanyId, change: Pick<OrderAggregate, "delivery" | "deliveryCost" | "deliveryCharge" | "extraFeeCharge" | "total" | "discounts" | "deliveryZoneId">) => Promise<Result<null, SetDeliveryError>>;
  /** Discounts capability: read only when the input brings no free deliveries. */
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  reportFreeDeliveryLossRefused: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; reason: FreeDeliveryLoss["reason"] }>) => void;
  /** Customers capability: records the order's home delivery as its customer's last delivery, in this transaction. */
  rememberOrderDetails: (details: Readonly<{ customerId: CustomerId; homeDelivery: CustomerDelivery }>) => Promise<Result<null, SetDeliveryError>>;
  /** In-transaction event: the orders listener deducts the stock when the new delivery makes the order due and it fits. */
  publishStockEvent: (payload: OrderDeliveryChanged) => Promise<Result<DeductionOutcome, TransactionEndingError>>;
  findVariantStock: StockReader;
}>;

type FreeDeliveryLoss = Extract<OrderDiscountError, { code: "FREE_DELIVERY_LOST" }>;

/**
 * What a change of delivery takes away: the free delivery the order had, when it now has none and either Yoyos charges or the buyer
 * pays the courier. A change to store pickup, or to a delivery that costs nothing, loses nothing.
 */
export function freeDeliveryLossOf(previous: OrderAggregate, changed: OrderAggregate): FreeDeliveryLoss | null {
  const kept = previous.discounts?.freeDelivery;
  if (!kept || changed.discounts?.freeDelivery) return null;
  const atDestination = deliveryPaymentOf(changed.delivery) === "at_destination";
  if (!atDestination && changed.deliveryCharge.amount === 0) return null;
  const discount = changed.discounts?.order?.amount;
  // Cents, as every stored amount; the order discount is always below the items total.
  const products = { amount: (Math.round(changed.itemsTotal.amount * 100) - Math.round((discount?.amount ?? 0) * 100)) / 100, currency: changed.itemsTotal.currency };
  const reason = atDestination ? "at_destination" : products.amount < kept.minimum.amount ? "minimum" : "option";
  return { code: "FREE_DELIVERY_LOST", message: "The change loses the free delivery", reason, minimum: kept.minimum, products,
    deliveryCharge: changed.deliveryCharge, total: changed.total };
}

/** The delivery once assigned, with the free delivery it keeps or wins among `offers`. */
function deliveryWithOffers(order: OrderAggregate, resolved: ResolvedDelivery, offers: readonly FreeDeliveryTerms[]): Result<OrderAggregate, OrderDomainError> {
  const changed = orderStateMachine.setDelivery(order, { resolved });
  return changed.success ? orderStateMachine.settleFreeDelivery(changed.data, offers) : changed;
}

export async function setOrderDelivery(input: SetDeliveryInput, context: OrderAccess, deps: SetDeliveryDependencies): Promise<Result<StockEventResult, SetDeliveryError>> {
  if (!("expectedPrice" in input))
    return err({ code: "INVALID_ORDER", message: "Delivery requires a reviewed price" });
  const selection = parseRatedDeliverySelection(input.delivery);
  if (!selection.success) return selection;
  return deps.transaction(context.companyId, async () => {
    const found = await deps.findOrderForUpdate(input.orderId, context.companyId);
    if (!found.success) return found;
    if (!found.data) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
    const allowed = orderStateMachine.canSetDelivery(found.data);
    if (!allowed.success) return allowed;
    const resolved = await deps.resolveRatedDelivery(selection.data, context, found.data.total.currency, input.expectedPrice);
    if (!resolved.success) return resolved;
    const offers = input.freeDeliveries ? ok(input.freeDeliveries) : await deps.activeFreeDeliveries();
    if (!offers.success) return offers;
    const changed = deliveryWithOffers(found.data, resolved.data, offers.data);
    if (!changed.success) return changed;
    const loss = input.freeDeliveryLoss === "refuse" ? freeDeliveryLossOf(found.data, changed.data) : null;
    if (loss) {
      deps.reportFreeDeliveryLossRefused({ companyId: context.companyId, orderId: input.orderId, reason: loss.reason });
      return err(loss);
    }
    const { customerId } = changed.data;
    const home = changed.data.delivery;
    if (customerId && home?.method === "home") {
      const remembered = await deps.rememberOrderDetails({ customerId, homeDelivery: { districtCode: home.destination.districtCode, address: home.destination.address } });
      if (!remembered.success) return remembered;
    }
    return persistDeliveryChange(found.data, changed.data, deps);
  });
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
