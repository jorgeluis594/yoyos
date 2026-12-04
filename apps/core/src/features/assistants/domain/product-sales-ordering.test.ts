import { describe, expect, test } from "vitest";
import {
  clipText, listUnsoldProducts, otherCurrencySales, rankOneProduct, rankSoldProducts,
  type ProjectableDescribedVariant, type ProjectableSoldVariant, type ProjectableStockedProduct,
} from "@core/src/features/assistants/domain/product-sales-projection";

type Code = "PEN" | "USD" | "COP" | "BRL";
const row = (variantId: string, units: number, amount: number, currency: Code = "PEN"): ProjectableSoldVariant => ({ variantId, currency, units, amount: { amount, currency } });
const variant = (variantId: string, productId: string, productName: string, values: readonly string[] = [], matchesText = true): ProjectableDescribedVariant =>
  ({ variantId, productId, productName, values, matchesText });
const totals = (currency: Code, units: number, amount: number, orders = 1) => ({ currency, orders, units, amount: { amount, currency } });
const names = (ranking: ReturnType<typeof rankSoldProducts>) => ranking.items.map((item) => item.productId);
const units = { order: "units" as const, page: 1, storeCurrency: "PEN" as const };
const amount = { ...units, order: "amount" as const };

describe("ranking ties", () => {
  const products = [variant("a", "pa", "Beta"), variant("b", "pb", "Alfa"), variant("c", "pc", "Alfa"), variant("d", "pd", "Gamma")];
  const wholeOf = (rows: ProjectableSoldVariant[]) => ({ variants: rows, currencies: [totals("PEN", 99, 999)] });

  test("by units, equal units are broken by amount, then name, then id", () => {
    const rows = [row("a", 5, 10), row("b", 5, 50), row("c", 5, 50), row("d", 2, 900)];
    expect(names(rankSoldProducts(wholeOf(rows), products, units))).toEqual(["pb", "pc", "pa", "pd"]);
    expect(names(rankSoldProducts(wholeOf([row("a", 5, 10), row("b", 5, 10), row("c", 5, 10)]), products, units))).toEqual(["pb", "pc", "pa"]);
    expect(names(rankSoldProducts(wholeOf([row("c", 5, 10), row("b", 5, 10)]), products, units))).toEqual(["pb", "pc"]);
  });

  test("by amount, equal amounts are broken by units, then name, then id", () => {
    const rows = [row("a", 1, 50), row("b", 9, 50), row("c", 9, 50), row("d", 99, 10)];
    expect(names(rankSoldProducts(wholeOf(rows), products, amount))).toEqual(["pb", "pc", "pa", "pd"]);
    expect(names(rankSoldProducts(wholeOf([row("a", 3, 50), row("d", 7, 50)]), products, amount))).toEqual(["pd", "pa"]);
  });

  test("ignores variants of other currencies, unknown variants and products not matching the text", () => {
    const rows = [row("a", 1, 10), row("b", 9, 90, "USD"), row("ghost", 4, 40), row("c", 2, 20)];
    const ranking = rankSoldProducts(wholeOf(rows), [...products.slice(0, 2), variant("c", "pc", "Alfa", [], false)], units);
    expect(names(ranking)).toEqual(["pa"]);
    expect(ranking).toMatchObject({ total: 1, units: 1, amount: { amount: 10, currency: "PEN" } });
  });

  test("shows the best three variants of a product with options and counts the rest, but none for a product without options", () => {
    const rows = [row("v1", 1, 10), row("v2", 4, 10), row("v3", 4, 30), row("v4", 4, 30), row("v5", 2, 5)];
    const described = ["v1", "v2", "v3", "v4", "v5"].map((id, index) => variant(id, "p", "Polo", [["Z", "A", "B", "A", "C"][index]]));
    const [item] = rankSoldProducts(wholeOf(rows), described, units).items;
    expect(item.variants.map((value) => value.combination)).toEqual(["A", "B", "A"]);
    expect(item.variants).toHaveLength(3);
    expect(item.variants.map((value) => [value.units, value.amount.amount])).toEqual([[4, 30], [4, 30], [4, 10]]);
    expect(item.moreVariants).toBe(2);
    const bare = rankSoldProducts(wholeOf([row("v1", 1, 10), row("v2", 2, 20)]), [variant("v1", "p", "Polo"), variant("v2", "p", "Polo")], units).items[0];
    expect(bare).toMatchObject({ variants: [], moreVariants: 0 });
    expect(rankOneProduct(wholeOf(rows), described, "PEN")?.variants).toHaveLength(5);
  });

  test("among variants with the same units and amount the combination decides, A to Z", () => {
    const described = [variant("v1", "p", "Polo", ["Beta"]), variant("v2", "p", "Polo", ["alfa"])];
    expect(rankOneProduct(wholeOf([row("v1", 1, 10), row("v2", 1, 10)]), described, "PEN")?.variants.map((value) => value.combination)).toEqual(["alfa", "Beta"]);
    expect(rankOneProduct(wholeOf([row("v1", 1, 10)]), [variant("v1", "p", "Polo")], "USD")).toBeNull();
  });
});

describe("other currencies", () => {
  const catalog = [variant("a", "pa", "Alfa"), variant("b", "pb", "Beta", [], false)];

  test("unfiltered, lists every other currency with sales by code, without the store currency or empty ones", () => {
    const sold = { variants: [], currencies: [totals("USD", 3, 30), totals("PEN", 9, 90), totals("BRL", 1, 5), totals("COP", 0, 0)] };
    expect(otherCurrencySales(sold, catalog, "PEN", false).map((entry) => entry.currency)).toEqual(["BRL", "USD"]);
    expect(otherCurrencySales(sold, catalog, "PEN", false)[1]).toEqual(totals("USD", 3, 30));
    expect(otherCurrencySales(sold, catalog, "USD", false).map((entry) => entry.currency)).toEqual(["BRL", "PEN"]);
  });

  test("filtered, sums only matching products per currency by code and cannot know the order count", () => {
    const sold = { variants: [row("a", 2, 20, "USD"), row("a", 1, 7, "BRL"), row("a", 3, 30, "USD"), row("b", 9, 90, "COP"), row("a", 5, 50, "PEN")], currencies: [] };
    expect(otherCurrencySales(sold, catalog, "PEN", true)).toEqual([
      { currency: "BRL", orders: null, units: 1, amount: { amount: 7, currency: "BRL" } }, { currency: "USD", orders: null, units: 5, amount: { amount: 50, currency: "USD" } }]);
  });
});

describe("products without sales", () => {
  const product = (id: string, name: string, total: number, variantIds: string[]): ProjectableStockedProduct =>
    ({ id, name, createdAt: new Date("2026-01-01"), stock: { total, soldOut: 0, low: 0, onlyLevel: null }, variantIds });
  const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

  test("orders by most stock, then oldest previous sale with none first, then name and id, skipping products that sold", () => {
    const checked = [product("p1", "Beta", 5, ["v1"]), product("p2", "Alfa", 5, ["v2"]), product("p3", "Zeta", 9, ["v3"]), product("p4", "Alfa", 5, ["v4"]),
      product("p5", "Sold", 99, ["v5"]), product("p6", "Late", 5, ["v6"])];
    const dates = [
      { variantId: "v1", soldInWindow: false, lastBefore: at(10), firstAfter: null }, { variantId: "v2", soldInWindow: false, lastBefore: at(20), firstAfter: null },
      { variantId: "v3", soldInWindow: false, lastBefore: null, firstAfter: null }, { variantId: "v4", soldInWindow: false, lastBefore: at(20), firstAfter: null },
      { variantId: "v5", soldInWindow: true, lastBefore: null, firstAfter: null }, { variantId: "v6", soldInWindow: false, lastBefore: null, firstAfter: null },
    ];
    const list = listUnsoldProducts(checked, dates, { page: 1, periodEndedBeforeToday: false });
    expect(list).toMatchObject({ checked: 6, total: 5, page: 1 });
    expect(list.items.map((item) => item.product.id)).toEqual(["p3", "p6", "p1", "p2", "p4"]);
  });

  test("folds the latest sale before and the earliest sale after from the variants, the latter only when the period ended before today", () => {
    const checked = [product("p1", "Alfa", 1, ["v1", "v2", "missing"])];
    const dates = [{ variantId: "v1", soldInWindow: false, lastBefore: at(5), firstAfter: at(25) }, { variantId: "v2", soldInWindow: false, lastBefore: at(9), firstAfter: at(22) }];
    expect(listUnsoldProducts(checked, dates, { page: 1, periodEndedBeforeToday: true }).items[0]).toMatchObject({ lastBefore: at(9), firstAfter: at(22) });
    expect(listUnsoldProducts(checked, dates, { page: 1, periodEndedBeforeToday: false }).items[0]).toMatchObject({ lastBefore: at(9), firstAfter: null });
    expect(listUnsoldProducts(checked, [], { page: 1, periodEndedBeforeToday: true }).items[0]).toMatchObject({ lastBefore: null, firstAfter: null });
  });
});

test("clips a text to its maximum with an ellipsis", () => {
  expect(clipText("abcde", 5)).toBe("abcde");
  expect(clipText("abcdef", 5)).toBe("abcd…");
});
