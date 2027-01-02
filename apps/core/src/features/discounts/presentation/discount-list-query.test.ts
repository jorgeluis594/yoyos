import { expect, test } from "vitest";
import { discountListPath, parseDiscountListQuery } from "@core/src/features/discounts/presentation/discount-list-query";

const parse = (query: string) => parseDiscountListQuery(new URLSearchParams(query));

test("reads the list's address and ignores an unknown state or page", () => {
  expect(parse("search=+a%C3%B1o+&state=ended&page=2")).toEqual({ search: "año", state: "ended", page: 2 });
  expect(parse("search=&state=paused&page=0")).toEqual({ search: null, state: null, page: 1 });
  expect(parse("page=1.5")).toEqual({ search: null, state: null, page: 1 });
  expect(discountListPath("/es-PE/discounts", { search: "año nuevo", state: "off", page: 3 })).toBe("/es-PE/discounts?search=a%C3%B1o+nuevo&state=off&page=3");
  expect(discountListPath("/es-PE/discounts", { search: null, state: null, page: 1 })).toBe("/es-PE/discounts");
});
