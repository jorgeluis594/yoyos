import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DispatchDate } from "@shared/dispatch-date";
import { clearsDispatchDay, type OfferedDispatch } from "@shared/dispatch-days";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings";
import type { DeliverySnapshot, DispatchScheduleChange, OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** What a request says of the dispatch day. An installed app states nothing when it changes a delivery, so the saved day stays. */
export type DispatchRequest = Readonly<{ kind: "unstated" }> | Readonly<{ kind: "stated"; day: DispatchDate | null }>;
/** The day of an order next to the transit time agreed with its delivery. */
type OrderDispatch = Pick<OrderAggregate, "scheduledDispatchDate" | "deliveryTransitDays">;
/** How a write moved the day, as the logs say it. */
export type DispatchDayChange = "set" | "moved" | "cleared" | "kept" | "none";

export const unstatedDispatch: DispatchRequest = { kind: "unstated" };

/** An absent day states nothing; `null` states that there is none. */
export function dispatchRequestOf(day: DispatchDate | null | undefined): DispatchRequest {
  return day === undefined ? unstatedDispatch : { kind: "stated", day };
}

/** A new delivery: its transit time is that of what it offers, and the day is the stated one or the saved one. */
export function dispatchAfterReplacement(order: OrderDispatch, offered: OfferedDispatch | null, request: DispatchRequest): DispatchScheduleChange {
  return { scheduledDispatchDate: request.kind === "stated" ? request.day : order.scheduledDispatchDate, deliveryTransitDays: offered?.transitDays ?? null };
}

/**
 * Only the day changes: the agreed transit time stays. An order without one takes the offered one when the day chosen is one the option offers;
 * stating the saved day again adds nothing.
 */
export function dispatchAfterDayChange(order: OrderDispatch, offered: OfferedDispatch | null, day: DispatchDate | null): DispatchScheduleChange {
  const adopted = day !== null && day !== order.scheduledDispatchDate && offered?.days.includes(day) ? offered.transitDays : null;
  return { scheduledDispatchDate: day, deliveryTransitDays: order.deliveryTransitDays ?? adopted };
}

export type DispatchDayError = Readonly<{
  code: "DISPATCH_DAY_REQUIRED" | "DISPATCH_DAY_UNAVAILABLE" | "DISPATCH_DAY_REMOVED";
  message: string;
  /** Which confirmation was refused, for the caller to log. */
  refusal?: Readonly<{ orderNumber: number; optionId: string | null }>;
}>;

/**
 * The buyer's day for the delivery they choose: one of those offered when there are any, and none otherwise. A delivery without days clears
 * a saved day that had an arrival date and keeps one the seller noted.
 */
export function buyerDispatch(order: OrderDispatch, offered: OfferedDispatch | null, day: DispatchDate | null): Result<DispatchScheduleChange, DispatchDayError> {
  if (offered === null) {
    if (day !== null) return err({ code: "DISPATCH_DAY_REMOVED", message: "This delivery no longer has a dispatch day" });
    return ok({ scheduledDispatchDate: clearsDispatchDay(order, offered) ? null : order.scheduledDispatchDate, deliveryTransitDays: null });
  }
  if (day === null) return err({ code: "DISPATCH_DAY_REQUIRED", message: "Choose a dispatch day" });
  if (!offered.days.includes(day)) return err({ code: "DISPATCH_DAY_UNAVAILABLE", message: "That dispatch day is no longer available" });
  return ok({ scheduledDispatchDate: day, deliveryTransitDays: offered.transitDays });
}

/** The option whose days must be read for a day change: only when a day is added or moved on a rated delivery that has no transit time. */
export function optionOfferingDays(order: OrderDispatch & Readonly<{ delivery: DeliverySnapshot | null }>, day: DispatchDate | null): DeliveryOptionId | null {
  if (day === null || day === order.scheduledDispatchDate || order.deliveryTransitDays !== null) return null;
  return order.delivery === null || order.delivery.method === "store" ? null : order.delivery.pricing.optionId;
}

export function dispatchDayChange(before: Pick<OrderAggregate, "scheduledDispatchDate">, after: Pick<OrderAggregate, "scheduledDispatchDate">): DispatchDayChange {
  const [from, to] = [before.scheduledDispatchDate, after.scheduledDispatchDate];
  if (from === to) return to === null ? "none" : "kept";
  if (from === null) return "set";
  return to === null ? "cleared" : "moved";
}
