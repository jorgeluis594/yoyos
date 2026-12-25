import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { readDashboard, type ReadDashboardDependencies } from "@core/src/features/dashboard/application/read-dashboard";

const access = { companyId: "company" as CompanyId, userId: "user" as UserId };

function dependencies(now: string, storeHasOrders = true): ReadDashboardDependencies {
  return {
    clock: () => new Date(now),
    snapshot: (read) => read(),
    describeStore: vi.fn(async () => ok({ currency: "PEN" as const, catalogPublished: true })),
    summarizeSales: vi.fn(async () => ok({ current: [], previous: [], storeHasOrders })),
    summarizeReceivable: vi.fn(async () => ok({ orders: 0, owed: [] })),
    countOrders: vi.fn(async () => ok(0)),
    countVariantsByStockLevel: vi.fn(async () => ok({ soldOut: 0, low: 0 })),
    hasProducts: vi.fn(async () => ok(true)),
  };
}

const day = (from: string, before: string) => ({ from: new Date(`${from}T05:00:00.000Z`), before: new Date(`${before}T05:00:00.000Z`) });

test("on 01/12/2026 it compares with the whole 30/11/2026", async () => {
  const deps = dependencies("2026-12-01T15:00:00.000Z");
  await readDashboard({}, access, deps);
  expect(deps.summarizeSales).toHaveBeenCalledWith({ current: day("2026-12-01", "2026-12-02"), previous: day("2026-11-30", "2026-12-01") }, access);
});

test("at 23:30 in Lima today is still that day although it is the next one in UTC", async () => {
  const deps = dependencies("2026-12-25T04:30:00.000Z");
  await readDashboard({}, access, deps);
  expect(deps.summarizeSales).toHaveBeenCalledWith({ current: day("2026-12-24", "2026-12-25"), previous: day("2026-12-23", "2026-12-24") }, access);
  expect(deps.countOrders).toHaveBeenCalledWith("overdue", "2026-12-24", access);
});

test("a business without orders gets first steps with what it already did and no figures", async () => {
  const deps = dependencies("2026-12-24T15:00:00.000Z", false);
  expect(await readDashboard({}, access, deps)).toEqual(ok({ kind: "first_steps", hasProducts: true, catalogPublished: true }));
  expect(deps.summarizeReceivable).not.toHaveBeenCalled();
  expect(deps.countOrders).not.toHaveBeenCalled();
});

test("a business whose only order is cancelled gets the dashboard", async () => {
  const deps = { ...dependencies("2026-12-24T15:00:00.000Z"),
    summarizeSales: async () => ok({ current: [{ currency: "PEN" as const, orders: 0, total: { amount: 0, currency: "PEN" as const }, received: { amount: 0, currency: "PEN" as const } }], previous: [], storeHasOrders: true }) };
  const result = await readDashboard({}, access, deps);
  expect(result).toMatchObject(ok({ kind: "summary", today: { orders: 0, averageTicket: [] } }));
});

test("any failed read answers unavailable and never a zero or first steps", async () => {
  const failed = async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" });
  const unavailable = err({ code: "DASHBOARD_UNAVAILABLE", message: "Unable to read the dashboard" });
  for (const name of ["describeStore", "summarizeSales", "summarizeReceivable", "countOrders", "countVariantsByStockLevel"] as const) {
    expect(await readDashboard({}, access, { ...dependencies("2026-12-24T15:00:00.000Z"), [name]: failed }), name).toEqual(unavailable);
  }
  expect(await readDashboard({}, access, { ...dependencies("2026-12-24T15:00:00.000Z", false), hasProducts: failed })).toEqual(unavailable);
});
