import { expect, test } from "vitest";
import { arrivalDate, clearsDispatchDay, offeredDispatchDays, parseDispatchPlan } from "@shared/dispatch-days";
import { salesCalendarDay } from "@shared/orders-date";

const tuesdayAndThursday = { weekdays: [2, 4], transitDays: 2 };

test("Tuesday and Thursday on 24/12/2026 offer 29/12, 31/12, 05/01 and 07/01", () => {
  expect(offeredDispatchDays(tuesdayAndThursday, "2026-12-24")).toEqual({ days: ["2026-12-29", "2026-12-31", "2027-01-05", "2027-01-07"], transitDays: 2 });
});

test("at 23:30 in Lima tomorrow is still the next Lima day", () => {
  const today = salesCalendarDay(new Date("2026-12-25T04:30:00.000Z"));
  expect(offeredDispatchDays({ weekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 0 }, today).days[0]).toBe("2026-12-25");
});

test("arrival adds calendar days across the end of the year", () => {
  expect(arrivalDate("2026-12-31", 2)).toBe("2027-01-02");
  expect(arrivalDate("2026-12-31", 0)).toBe("2026-12-31");
});

test("a plan with weekdays and no transit time, or the reverse, is not valid", () => {
  expect(parseDispatchPlan(tuesdayAndThursday)).toEqual({ success: true, data: tuesdayAndThursday });
  for (const plan of [{ weekdays: [2] }, { transitDays: 2 }, { weekdays: [], transitDays: 2 }, { weekdays: [4, 2], transitDays: 2 },
    { weekdays: [2, 2], transitDays: 2 }, { weekdays: [8], transitDays: 2 }, { weekdays: [2], transitDays: 8 }])
    expect(parseDispatchPlan(plan)).toMatchObject({ success: false, error: { code: "INVALID_DISPATCH_PLAN" } });
});

test("only a day with an arrival date is cleared by an option without days", () => {
  const offered = offeredDispatchDays(tuesdayAndThursday, "2026-12-24");
  expect(clearsDispatchDay({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 0 }, null)).toBe(true);
  expect(clearsDispatchDay({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 2 }, offered)).toBe(false);
  expect(clearsDispatchDay({ scheduledDispatchDate: "2026-12-31", deliveryTransitDays: null }, null)).toBe(false);
  expect(clearsDispatchDay({ scheduledDispatchDate: null, deliveryTransitDays: 2 }, null)).toBe(false);
});
