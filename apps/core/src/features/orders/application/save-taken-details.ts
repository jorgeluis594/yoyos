import { err, ok } from "@shared/functional";
import { compare, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import { orderStateMachine, type OrderAggregate, type RatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import { maxCustomerNameLength, parseBuyer, type CheckoutAccess, type ConfirmedBuyer } from "@core/src/features/orders/domain/checkout";
import { buyerDispatch } from "@core/src/features/orders/domain/delivery-dispatch";
import { lockOrderContact, type ConfirmCheckoutDeliveryDependencies, type ConfirmCheckoutDeliveryError } from "@core/src/features/orders/application/checkout";
import { persistDeliveryChange } from "@core/src/features/orders/application/set-delivery";
import { resolveShippingCost } from "@core/src/features/orders/application/resolve-delivery-selection";

export type SaveTakenDetailsInput = Readonly<{
  buyer: Readonly<{ name: string; phone: string }> | null;
  delivery: Readonly<{ selection: RatedDeliverySelection; expectedPrice: Money | null }> | null;
}>;
/** `totalRaisedAfterPayment`: the delivery raised the total of an order that already had a confirmed payment. */
export type SavedTakenDetails = Readonly<{ order: OrderAggregate; total: Money; totalRaisedAfterPayment: boolean }>;
export type SaveTakenDetailsError = ConfirmCheckoutDeliveryError;
export type SaveTakenDetailsDependencies = Pick<ConfirmCheckoutDeliveryDependencies, "transaction" | "findOrderContact" | "lockContact" | "findOrderForUpdate" |
  "saveBuyer" | "saveDelivery" | "publishStockEvent" | "findVariantStock" | "activeFreeDeliveries" | "getStoreSettings" | "resolveSelectedDeliveryRate">;

function parseTakenBuyer(value: NonNullable<SaveTakenDetailsInput["buyer"]>) {
  const buyer = parseBuyer(value);
  if (!buyer.success) return buyer;
  return buyer.data.name.length > maxCustomerNameLength
    ? err({ code: "INVALID_BUYER" as const, message: "Buyer name is too long", field: "buyer.name" as const }) : buyer;
}

/**
 * Saves the name and the delivery the buyer gave in the chat, with the checkout's rules and the first day the delivery offers. It does not confirm the
 * checkout and writes neither the customer record, its last delivery nor its billing.
 */
export async function saveTakenDetails(input: SaveTakenDetailsInput, access: CheckoutAccess,
  deps: SaveTakenDetailsDependencies): Promise<Result<SavedTakenDetails, SaveTakenDetailsError>> {
  const buyer = input.buyer ? parseTakenBuyer(input.buyer) : ok(null);
  if (!buyer.success) return buyer;
  return deps.transaction<SavedTakenDetails>(access.companyId, async () => {
    const contact = await lockOrderContact(access, deps);
    if (!contact.success) return contact;
    const found = await deps.findOrderForUpdate(access);
    if (!found.success) return found;
    const order = found.data;
    if (!order) return err({ code: "ORDER_NOT_FOUND", message: "Order is not available" });
    const allowed = orderStateMachine.canSetDelivery(order);
    if (!allowed.success) return allowed;
    let next: typeof order = order;
    if (input.delivery) {
      const resolved = await resolveShippingCost(input.delivery.selection, { companyId: access.companyId, author: { kind: "buyer" } },
        order.total.currency, input.delivery.expectedPrice, deps);
      if (!resolved.success) return resolved;
      const offers = await deps.activeFreeDeliveries();
      if (!offers.success) return offers;
      const changed = orderStateMachine.setDelivery(order, { resolved: resolved.data });
      if (!changed.success) return changed;
      const settled = orderStateMachine.settleFreeDelivery(changed.data, offers.data);
      if (!settled.success) return settled;
      const dispatch = buyerDispatch(order, resolved.data.dispatch, resolved.data.dispatch?.days[0] ?? null);
      if (!dispatch.success) return dispatch;
      next = { ...order, ...settled.data, ...dispatch.data };
    }
    const persisted = await persistDeliveryChange(order, next, deps);
    if (!persisted.success) return persisted;
    let saved = persisted.data.order;
    if (buyer.data) {
      const snapshot: ConfirmedBuyer = { ...buyer.data, contactId: order.buyer?.contactId ?? null };
      const written = await deps.saveBuyer(access, snapshot);
      if (!written.success) return written;
      saved = { ...saved, buyer: snapshot };
    }
    const raised = compare(saved.total)(order.total);
    return ok({ order: saved, total: saved.total,
      totalRaisedAfterPayment: raised.success && raised.data > 0 && order.payments.some((payment) => payment.status === "confirmed") });
  });
}
