import { expect, test } from "vitest";
import { pauseInputOf, pauseMinutesOf } from "./reply-pause.ts";

test("a pause accepts 1 to 1440 whole minutes", () => {
  expect(pauseMinutesOf({ value: "1", unit: "minutes" })).toBe(1);
  expect(pauseMinutesOf({ value: "24", unit: "hours" })).toBe(1440);
  for (const [value, unit] of [["0", "minutes"], ["25", "hours"], ["1.5", "minutes"], ["1,5", "hours"], ["1441", "minutes"], ["", "minutes"], ["-3", "hours"]])
    expect(pauseMinutesOf({ value, unit })).toBeNull();
  expect(pauseInputOf(120)).toEqual({ value: "2", unit: "hours" });
  expect(pauseInputOf(90)).toEqual({ value: "90", unit: "minutes" });
});
