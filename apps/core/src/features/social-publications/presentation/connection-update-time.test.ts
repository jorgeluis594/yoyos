import { expect, test } from "vitest";
import { describeUpdate } from "./connection-update-time";

test("the updated time reads today or the date in Lima, never the browser's zone", () => {
  const now = new Date("2026-12-04T22:30:00.000Z"); // 17:30 in Lima, still the 4th (the UTC day is also the 4th)
  expect(describeUpdate(new Date("2026-12-04T11:10:00.000Z"), now, "es")).toEqual({ today: true, date: "4 dic 2026", time: "06:10" });
  expect(describeUpdate(new Date("2026-12-02T11:10:00.000Z"), now, "es")).toEqual({ today: false, date: "2 dic 2026", time: "06:10" });
  // 03:30 UTC of the 5th is 22:30 of the 4th in Lima: same Lima day as `now`.
  expect(describeUpdate(new Date("2026-12-05T03:30:00.000Z"), now, "pt")).toEqual({ today: true, date: "4 dez 2026", time: "22:30" });
  // 23:30 Lima of the 3rd is 04:30 UTC of the 4th: not today in Lima although the UTC day matches.
  expect(describeUpdate(new Date("2026-12-04T04:30:00.000Z"), now, "es").today).toBe(false);
});
