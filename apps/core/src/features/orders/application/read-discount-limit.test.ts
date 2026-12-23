import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { readDiscountLimit } from "@core/src/features/orders/application/read-discount-limit";

test("answers no limit, the sellers' percentage, or nothing while no cap is defined", async () => {
  const cap = (percent: number | null) => ({ sellerDiscountCap: async () => ok(percent) });
  expect(await readDiscountLimit({ discountAuthority: "unlimited" }, cap(10))).toEqual(ok({ kind: "unlimited" }));
  expect(await readDiscountLimit({ discountAuthority: "capped" }, cap(10))).toEqual(ok({ kind: "percent", percent: 10 }));
  expect(await readDiscountLimit({ discountAuthority: "capped" }, cap(null))).toEqual(ok({ kind: "none" }));
});
