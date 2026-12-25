import { expect, test } from "vitest";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OfferedDispatch } from "@shared/dispatch-days";
import { buyerDispatch, dispatchAfterDayChange, dispatchAfterReplacement, dispatchDayChange, dispatchRequestOf, optionOfferingDays } from "@core/src/features/orders/domain/delivery-dispatch";
import type { DeliverySnapshot } from "@core/src/features/orders/domain/order-state-machine";

const day = (value: string) => value as DispatchDate;
const offered: OfferedDispatch = { days: [day("2026-12-29"), day("2026-12-31")], transitDays: 2 };
const withArrival = { scheduledDispatchDate: day("2026-12-31"), deliveryTransitDays: 2 as const };
const noted = { scheduledDispatchDate: day("2026-12-31"), deliveryTransitDays: null };
const rated = { method: "agency", pricing: { optionId: "option" } } as unknown as DeliverySnapshot;

test("a replacement that states no day keeps the saved day with the new transit time", () => {
  expect(dispatchAfterReplacement(withArrival, { ...offered, transitDays: 5 }, dispatchRequestOf(undefined))).toEqual({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 5 });
  expect(dispatchAfterReplacement(withArrival, null, dispatchRequestOf(undefined))).toEqual({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: null });
});

test("a day with an arrival date is cleared by an option without days and a noted one stays", () => {
  expect(dispatchAfterReplacement(withArrival, null, dispatchRequestOf(null))).toEqual({ scheduledDispatchDate: null, deliveryTransitDays: null });
  expect(dispatchAfterReplacement(noted, null, dispatchRequestOf(noted.scheduledDispatchDate))).toEqual({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: null });
});

test("changing the day keeps the agreed transit time", () => {
  expect(dispatchAfterDayChange(withArrival, { ...offered, transitDays: 7 }, day("2027-01-05"))).toEqual({ scheduledDispatchDate: "2027-01-05", deliveryTransitDays: 2 });
});

test("adding one of the option's days copies its transit time only when the order has none", () => {
  const empty = { scheduledDispatchDate: null, deliveryTransitDays: null };
  expect(dispatchAfterDayChange(empty, offered, day("2026-12-29"))).toEqual({ scheduledDispatchDate: "2026-12-29", deliveryTransitDays: 2 });
  expect(dispatchAfterDayChange(empty, offered, day("2026-12-30"))).toEqual({ scheduledDispatchDate: "2026-12-30", deliveryTransitDays: null });
  expect(dispatchAfterDayChange(noted, offered, noted.scheduledDispatchDate)).toEqual(noted);
});

test("the option's days are read only for a new day on a rated delivery without transit time", () => {
  expect(optionOfferingDays({ ...noted, delivery: rated }, day("2026-12-29"))).toBe("option");
  expect(optionOfferingDays({ ...noted, delivery: rated }, null)).toBeNull();
  expect(optionOfferingDays({ ...noted, delivery: rated }, noted.scheduledDispatchDate)).toBeNull();
  expect(optionOfferingDays({ ...withArrival, delivery: rated }, day("2026-12-29"))).toBeNull();
  expect(optionOfferingDays({ ...noted, delivery: null }, day("2026-12-29"))).toBeNull();
});

test("the day change is named by what happened to the saved day", () => {
  const none = { scheduledDispatchDate: null };
  expect([dispatchDayChange(none, noted), dispatchDayChange(noted, none), dispatchDayChange(noted, noted), dispatchDayChange(none, none),
    dispatchDayChange(noted, { scheduledDispatchDate: day("2027-01-05") })]).toEqual(["set", "cleared", "kept", "none", "moved"]);
});

test("a buyer's day is refused as required, unavailable or removed", () => {
  expect(buyerDispatch(withArrival, offered, null)).toMatchObject({ error: { code: "DISPATCH_DAY_REQUIRED" } });
  expect(buyerDispatch(withArrival, offered, day("2026-12-30"))).toMatchObject({ error: { code: "DISPATCH_DAY_UNAVAILABLE" } });
  expect(buyerDispatch(withArrival, null, day("2026-12-31"))).toMatchObject({ error: { code: "DISPATCH_DAY_REMOVED" } });
});

test("a buyer keeps one of the offered days with its transit time, and a delivery without days clears only a day with arrival", () => {
  expect(buyerDispatch(noted, offered, day("2026-12-29"))).toEqual({ success: true, data: { scheduledDispatchDate: "2026-12-29", deliveryTransitDays: 2 } });
  expect(buyerDispatch(withArrival, null, null)).toEqual({ success: true, data: { scheduledDispatchDate: null, deliveryTransitDays: null } });
  expect(buyerDispatch(noted, null, null)).toEqual({ success: true, data: noted });
});
