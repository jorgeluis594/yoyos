import { expect, test } from "vitest";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";

const request = (headers: Record<string, string>) => ({ header: (name: string) => headers[name] });

test("only a client that sends the header with 1 reads discounts", () => {
  expect(readsDiscounts(request({ "x-order-discounts": "1" }))).toBe(true);
  expect(readsDiscounts(request({ "x-order-discounts": "true" }))).toBe(false);
  expect(readsDiscounts(request({}))).toBe(false);
});
