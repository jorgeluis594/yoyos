import { expect, test } from "vitest";
import { parseNameAndDates } from "@core/src/features/discounts/domain/discount";
import { promotionRowSchema } from "@core/src/features/discounts/infrastructure/discount-rows";

test("a date that does not exist is refused, not thrown", () => {
  expect(parseNameAndDates({ name: "Polos", startsOn: "2026-13-01", endsOn: null })).toMatchObject({ success: false, error: { field: "startsOn" } });
  expect(parseNameAndDates({ name: "Polos", startsOn: "2026-01-01", endsOn: "2026-01-40" })).toMatchObject({ success: false, error: { field: "endsOn" } });
});

test("a name is counted the same when it is saved and when it is read", () => {
  const name = `${"a".repeat(59)}🎉`;
  expect(parseNameAndDates({ name, startsOn: "2026-01-01", endsOn: null })).toMatchObject({ success: true });
  expect(promotionRowSchema.shape.name.safeParse(name).success).toBe(true);
  expect(promotionRowSchema.shape.name.safeParse(`${name}a`).success).toBe(false);
});
