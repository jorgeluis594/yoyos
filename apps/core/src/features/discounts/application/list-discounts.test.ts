import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { listDiscounts, type DiscountListCriteria, type ListDiscountsDependencies } from "@core/src/features/discounts/application/list-discounts";
import type { ListedDiscount } from "@core/src/features/discounts/domain/discount";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";

const today = "2027-01-02";
const periods = {
  active: { startsOn: "2027-01-01", endsOn: "2027-01-05", switchedOff: false },
  scheduled: { startsOn: "2027-02-15", endsOn: "2027-03-01", switchedOff: false },
  off: { startsOn: "2026-12-20", endsOn: "2027-01-31", switchedOff: true },
  ended: { startsOn: "2026-12-10", endsOn: "2026-12-25", switchedOff: false },
} as const;
const discount = (id: string, state: keyof typeof periods, day = 1, name = id): ListedDiscount =>
  ({ kind: "promotion", id, name, ...periods[state], createdAt: new Date(Date.UTC(2026, 11, day)) });
const stored = (row: ListedDiscount): StoredPromotion => ({ id: row.id, name: row.name, value: { kind: "percent", percent: 20 }, productIds: ["product"],
  startsOn: row.startsOn, endsOn: row.endsOn!, switchedOff: row.switchedOff, version: 1, createdAt: row.createdAt });

function dependencies(rows: readonly ListedDiscount[], orders: ReadonlyMap<string, number> = new Map()): ListDiscountsDependencies {
  return {
    readSummaries: async () => ok(rows),
    readPromotions: async (ids) => ok(rows.filter((row) => ids.includes(row.id)).map(stored)),
    readFreeDeliveries: async () => ok([]),
    countUnreachedProducts: async () => ok(new Map()),
    countOrders: async () => ok({ promotions: orders, freeDeliveries: new Map() }),
    today: () => today,
  };
}

async function list(criteria: Partial<DiscountListCriteria>, deps: ListDiscountsDependencies) {
  const result = await listDiscounts({ search: null, state: null, page: 1, ...criteria }, deps);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
const ids = (page: Awaited<ReturnType<typeof list>>) => page.rows.map((row) => row.kind === "promotion" ? row.promotion.id : row.freeDelivery.id);

test("orders active, scheduled, switched off and ended, the newest first within each", async () => {
  const page = await list({}, dependencies([discount("ended", "ended"), discount("off", "off"), discount("older", "active", 1), discount("scheduled", "scheduled"), discount("newer", "active", 2)]));
  expect(ids(page)).toEqual(["newer", "older", "scheduled", "off", "ended"]);
  expect(page.total).toBe(5);
});

test("finds «Live de Año Nuevo» by «ano nuevo» and takes % as a plain character", async () => {
  const deps = dependencies([discount("live", "active", 1, "Live de Año Nuevo"), discount("navidad", "ended", 1, "Campaña navideña"), discount("rebaja", "off", 1, "20% en polos")]);
  expect(ids(await list({ search: "ano nuevo" }, deps))).toEqual(["live"]);
  expect(ids(await list({ search: "NAVIDEÑA" }, deps))).toEqual(["navidad"]);
  expect(ids(await list({ search: "%" }, deps))).toEqual(["rebaja"]);
  expect(ids(await list({ search: "_" }, deps))).toEqual([]);
});

test("counts each state with the search and whatever state is chosen", async () => {
  const deps = dependencies([discount("a", "active", 1, "Live uno"), discount("b", "ended", 1, "Live dos"), discount("c", "ended", 2, "Live tres"), discount("d", "off", 1, "Polos")]);
  for (const state of [null, "active", "scheduled"] as const) expect((await list({ search: "live", state }, deps)).counts).toEqual({ active: 1, scheduled: 0, off: 0, ended: 2 });
});

test("the total is what the search and the state leave, and a page past the end shows the last one", async () => {
  const deps = dependencies(Array.from({ length: 25 }, (_, index) => discount(`old-${String(index).padStart(2, "0")}`, "ended", index + 1)).concat(discount("live", "active")));
  const page = await list({ state: "ended", page: 9 }, deps);
  expect(page).toMatchObject({ page: 2, pages: 2, total: 25 });
  expect(page.rows).toHaveLength(5);
});

test("no match is not an empty business", async () => {
  expect(await list({ search: "nada" }, dependencies([discount("a", "active")]))).toMatchObject({ total: 0, isEmpty: false, rows: [] });
  expect(await list({}, dependencies([]))).toMatchObject({ total: 0, isEmpty: true });
});

test("fails the list when the orders cannot be counted", async () => {
  const failure = { success: false as const, error: { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to count" } };
  const result = await listDiscounts({ search: null, state: null, page: 1 }, { ...dependencies([discount("a", "active")]), countOrders: async () => failure });
  expect(result).toEqual(failure);
});

test("shows 0 orders for a discount without an entry", async () => {
  const page = await list({}, dependencies([discount("used", "active", 2), discount("unused", "active", 1)], new Map([["used", 128]])));
  expect(page.rows.map((row) => row.orders)).toEqual([128, 0]);
});
