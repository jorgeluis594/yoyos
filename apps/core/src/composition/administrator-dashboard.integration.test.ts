import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { RouterContextProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { addDays, salesCalendarDay } from "@shared/orders-date";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders";
import { orderListCriteria, parseOrderListQuery } from "@core/src/features/orders/presentation/order-list-filters";
import { mainWarehouseId, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { branches } from "@core/src/features/branches/composition";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { permissionsOf, type Role } from "@core/src/features/users";
import { readDashboard } from "@core/src/features/dashboard/application/read-dashboard";
import type { Dashboard } from "@core/src/features/dashboard/domain/dashboard";
import { windowOf } from "@core/src/features/assistants/domain/sales-period";
import { salesSummaryDependencies } from "@core/src/composition/assistant-sales-summary-capabilities";
import { administratorDashboard, dashboardDependencies, dashboardPathStatements, dashboardReadBudget } from "@core/src/composition/administrator-dashboard";
import { loader } from "@core/app/routes/dashboard";
import { loader as productsLoader } from "@core/app/routes/product-list";
import { privateUserContext } from "@core/app/private-user-context";
import { createSalesStore, lima, type SalesStore, type SeedSale } from "../../tests/support/sales-summary-seed";

const today = "2026-12-24";
const stores: SalesStore[] = [];
let orderNumber = 1001;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: lima(`${today}T10:00`) }); });
afterEach(async () => {
  vi.useRealTimers(); vi.restoreAllMocks();
  for (const store of stores.splice(0)) {
    await store.dispose();
  }
});

async function store(name: string) { const created = await createSalesStore(name); stores.push(created); return created; }
const mainScope = async () => ok([await mainWarehouseId()]);
const access = (shop: SalesStore) => ({ companyId: shop.companyId as CompanyId, userId: shop.sellerId as UserId });
const inStore = <T>(shop: SalesStore, work: () => Promise<T>) => withTenantIsolation(shop.companyId, work);
const sell = (shop: SalesStore, sale: Partial<SeedSale> & Readonly<{ items: number }>) => shop.sell({ number: orderNumber++, createdAt: lima(`${today}T09:00`), ...sale });
const yape = (amount: number) => ({ status: "confirmed" as const, amount });
const report = { status: "reported" as const };

async function read(shop: SalesStore): Promise<Dashboard> {
  const result = await inStore(shop, () => administratorDashboard.read(access(shop), mainScope));
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
async function summary(shop: SalesStore) {
  const dashboard = await read(shop);
  if (dashboard.kind !== "summary") throw new Error(`expected the summary, got ${dashboard.kind}`);
  return dashboard;
}

/** The loader context of a person of the store. */
function inicioOf(shop: SalesStore, role: Role, features: readonly string[] = []) {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { permissions: permissionsOf(role), features, company: { id: shop.companyId, name: "Tienda", country: "PE" }, user: { id: shop.sellerId, name: "Rosa" } } as never);
  return context;
}

/** The total of the list a stock counter opens, read as the «Productos» page reads it. */
async function stockList(shop: SalesStore, link: string, features: readonly string[] = []) {
  const request = new Request(new URL(link, "http://localhost"));
  const answer = await inStore(shop, () => productsLoader({ request, context: inicioOf(shop, "admin", features), params: {} } as never));
  return answer.list.total;
}

const schedule = (shop: SalesStore, id: string, day: string, deliveryStatus = "pending") => inStore(shop, async () => {
  await prisma.order.update({ where: { id }, data: { scheduledDispatchDate: new Date(`${day}T00:00:00.000Z`), deliveryStatus,
    ...(deliveryStatus === "shipped" ? { stockDeducted: true, stockDeductedAt: new Date(), stockWarehouseId: await mainWarehouseId(), shippedAt: new Date() } : {}) } });
});

/** The data of the counters: three orders to review, three scheduled ones and stock at both levels. */
async function pendingData(shop: SalesStore) {
  await sell(shop, { items: 50, payments: [report, report] });
  await sell(shop, { items: 50, payments: [yape(50), report] });
  await sell(shop, { items: 50, payments: [report] });
  await sell(shop, { items: 50, cancelled: true, payments: [report] });
  await schedule(shop, await sell(shop, { items: 10 }), "2026-12-22");
  await schedule(shop, await sell(shop, { items: 10 }), today);
  await schedule(shop, await sell(shop, { items: 10 }), "2026-12-26");
  await sell(shop, { items: 10 });
  await schedule(shop, await sell(shop, { items: 10 }), "2026-12-22", "shipped");
  await inStore(shop, () => seedProduct({ name: "Polo", variants: [
    ...Object.entries({ S: 0, M: 2, L: 10 }).map(([size, stock]) => ({ attributes: { Size: size }, sku: null, stock })),
    { attributes: { Size: "XL" }, sku: null, stock: 0, status: "inactive" as const },
  ] }));
}

/** An in-store sale of an open shift, and the discount of a manual order, stored as the operations write them. */
async function markInStoreAndDiscounted(shop: SalesStore, inStoreId: string, discountedId: string, discount: number) {
  await inStore(shop, async () => {
    const registerId = randomUUID(), shiftId = randomUUID();
    await prisma.cashRegister.create({ data: { id: registerId, branchId: shop.companyId, createdAt: new Date() } });
    await prisma.registerShift.create({ data: { id: shiftId, registerId, currency: "PEN", openingAmount: new Prisma.Decimal(0), openedAt: new Date(), openedByUserId: shop.sellerId } });
    await prisma.order.update({ where: { id: inStoreId }, data: { registerShiftId: shiftId, cashierId: shop.sellerId } });
    const order = await prisma.order.findFirstOrThrow({ where: { id: discountedId } });
    await prisma.order.update({ where: { id: discountedId }, data: {
      total: order.total.minus(discount), discountAmount: new Prisma.Decimal(discount),
      discount: { value: { kind: "amount", amount: discount }, reason: null, givenBy: { userId: shop.sellerId, name: "Seller" } },
    } });
  });
}

describe("the figures of the business", () => {
  test("today's sold, received, orders and average equal the assistant's summary for the date with a discounted order, an in-store sale and a partial payment", async () => {
    const shop = await store("Summary");
    const discounted = await sell(shop, { items: 100, charge: 10, payments: [yape(30)] });
    const atRegister = await sell(shop, { items: 45.5, payments: [yape(45.5)] });
    await sell(shop, { items: 80.25, payments: [yape(20)] });
    await sell(shop, { items: 60, cancelled: true, payments: [yape(60)] });
    await markInStoreAndDiscounted(shop, atRegister, discounted, 15);

    const window = (day: string) => windowOf({ from: day, through: day } as never);
    const assistant = await inStore(shop, () => salesSummaryDependencies.summarize(
      { periodDays: 1, current: window(today), previous: window(addDays(today, -1)) } as never, { ...access(shop), connectionId: "connection" } as never));
    if (!assistant.success) throw new Error("The assistant's summary failed");
    const [figures] = assistant.data.summary.current;

    const { today: shown } = await summary(shop);
    expect(shown.sold).toEqual([figures!.total]);
    expect(shown.received).toEqual([figures!.received]);
    expect(shown.orders).toBe(figures!.orders);
    expect(shown).toMatchObject({ sold: [{ amount: 220.75 }], received: [{ amount: 95.5 }], orders: 3, averageTicket: [{ amount: 73.58, currency: "PEN" }] });
  });

  test("every counter equals the total of the list its link opens", async () => {
    const shop = await store("Counters");
    await pendingData(shop);
    const answer = await inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, "admin"), params: {} } as never));
    const { dashboard } = answer;
    if (dashboard?.kind !== "summary") throw new Error("expected the summary");
    expect(dashboard.pending).toEqual({ paymentsToReview: 3, toDispatch: 2, overdue: 1, soldOut: 1, lowStock: 1 });

    const listTotal = async (link: string) => {
      const url = new URL(link, "http://localhost");
      if (url.pathname.endsWith("/products")) return stockList(shop, link);
      const filters = parseOrderListQuery(url.searchParams);
      if (!filters.success) throw new Error(filters.error.message);
      const page = await inStore(shop, () => orders.listAggregates(orderListCriteria(filters.data, salesCalendarDay(new Date())), access(shop)));
      if (!page.success) throw new Error(page.error.message);
      return page.data.total;
    };
    const { links, pending, today: figures } = dashboard;
    expect(await listTotal(links.paymentsToReview)).toBe(pending.paymentsToReview);
    expect(await listTotal(links.toDispatch)).toBe(pending.toDispatch);
    expect(await listTotal(links.soldOut)).toBe(pending.soldOut);
    expect(await listTotal(links.lowStock)).toBe(pending.lowStock);
    expect(await listTotal(links.receivable)).toBe(figures.receivable.orders);
    expect(links.paymentsToReview).toBe("/es-PE/orders?payment=to_review");
  });

  test("with two warehouses each variant counts once, by its total, in the counters and in the lists they open", async () => {
    const shop = await store("Two warehouses");
    await sell(shop, { items: 30 });
    await inStore(shop, async () => {
      const second = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Surco", nameKey: "surco" } });
      const { variantIds } = await seedProduct({ name: "Polo", variants: ["S", "M", "L", "XL"].map((size) => ({ attributes: { Size: size }, sku: null, stock: 0 })) });
      const main = await mainWarehouseId();
      // S 0+0 is sold out; M 0+2 and L 1+2 are low; XL 2+2 is neither, although each warehouse alone is low.
      for (const [index, [inMain, inSecond]] of [[0, 0], [0, 2], [1, 2], [2, 2]].entries()) {
        await prisma.warehouseStock.updateMany({ where: { variantId: variantIds[index], warehouseId: main }, data: { quantity: inMain } });
        await prisma.warehouseStock.create({ data: { warehouseId: second.id, variantId: variantIds[index]!, quantity: inSecond } });
      }
    });
    const features = [branchesFeature];
    const answer = await inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, "admin", features), params: {} } as never));
    const { dashboard } = answer;
    if (dashboard?.kind !== "summary") throw new Error("expected the summary");
    expect(dashboard.pending).toMatchObject({ soldOut: 1, lowStock: 2 });
    expect(await stockList(shop, dashboard.links.soldOut, features)).toBe(1);
    expect(await stockList(shop, dashboard.links.lowStock, features)).toBe(2);
  });

  test("an order created and cancelled today is in no figure", async () => {
    const shop = await store("Cancelled");
    await schedule(shop, await sell(shop, { items: 90, cancelled: true, payments: [report] }), "2026-12-22");
    const dashboard = await summary(shop);
    expect(dashboard.pending).toEqual({ paymentsToReview: 0, toDispatch: 0, overdue: 0, soldOut: 0, lowStock: 0 });
    expect(dashboard.today).toMatchObject({ sold: [{ amount: 0 }], received: [{ amount: 0 }], orders: 0, averageTicket: [], receivable: { orders: 0, owed: [{ amount: 0 }] } });
  });

  test("an unpaid order from two months ago is in the receivable and not in today's figures", async () => {
    const shop = await store("Old");
    await sell(shop, { items: 70, createdAt: lima("2026-10-24T11:00") });
    expect((await summary(shop)).today).toMatchObject({ sold: [{ amount: 0 }], orders: 0, receivable: { orders: 1, owed: [{ amount: 70, currency: "PEN" }] } });
  });

  test("an order of 23:30 in Lima counts that day and the next one in yesterday's amount", async () => {
    const shop = await store("Late night");
    await sell(shop, { items: 40, createdAt: lima(`${today}T23:30`) });
    vi.setSystemTime(lima(`${today}T23:45`));
    expect((await summary(shop)).today).toMatchObject({ sold: [{ amount: 40 }], soldYesterday: [{ amount: 0 }] });
    vi.setSystemTime(lima("2026-12-25T00:15"));
    expect((await summary(shop)).today).toMatchObject({ sold: [{ amount: 0 }], soldYesterday: [{ amount: 40 }] });
  });

  test("an unconfirmed catalog order neither counts nor ends first steps", async () => {
    const shop = await store("Unconfirmed");
    await sell(shop, { items: 175, unconfirmedCatalog: true });
    expect(await read(shop)).toEqual({ kind: "first_steps", hasProducts: true, catalogPublished: false });
    await sell(shop, { items: 20 });
    expect((await summary(shop)).today).toMatchObject({ sold: [{ amount: 20 }], orders: 1 });
  });

  test("two businesses with data never see each other's figures", async () => {
    const mine = await store("Mine"), other = await store("Other");
    await sell(mine, { items: 30 });
    await pendingData(other);
    const dashboard = await summary(mine);
    expect(dashboard.pending).toEqual({ paymentsToReview: 0, toDispatch: 0, overdue: 0, soldOut: 0, lowStock: 0 });
    expect(dashboard.today).toMatchObject({ sold: [{ amount: 30 }], orders: 1, receivable: { orders: 1 } });
  });
});

describe("who reads it and what happens when it cannot be read", () => {
  test("a seller's Inicio answers without dashboard data and reads none, and an administrator's with it", async () => {
    const shop = await store("Roles");
    await sell(shop, { items: 30 });
    const inicio = (role: Role) => inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, role), params: {} } as never));
    const reads = vi.spyOn(administratorDashboard, "read");
    expect(await inicio("seller")).toEqual({ name: "Rosa", dashboard: null });
    expect(await inicio("warehouse_keeper")).toEqual({ name: "Rosa", dashboard: null });
    expect(reads).not.toHaveBeenCalled();
    expect(await inicio("admin")).toMatchObject({ dashboard: { kind: "summary" } });
  });

  test("a statement over its limit answers unavailable and logs dashboard_read_failed once without amounts", async () => {
    const shop = await store("Slow");
    await sell(shop, { items: 30 });
    const logged = vi.spyOn(log, "error");
    const low = { ...dashboardReadBudget, statementTimeoutMs: 100 };
    const result = await inStore(shop, () => readDashboard({}, access(shop), {
      ...dashboardDependencies(access(shop), mainScope, low),
      countOrders: async () => { await prisma.$queryRaw`SELECT pg_sleep(0.6)`; return { success: true, data: 0 }; },
    }));
    expect(result).toEqual({ success: false, error: { code: "DASHBOARD_UNAVAILABLE", message: "Unable to read the dashboard" } });
    const events = logged.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "dashboard_read_failed");
    expect(events).toHaveLength(1);
    expect(Object.keys(events[0]![0] as object).sort()).toEqual(["companyId", "durationMs", "err", "errorCode", "event"]);
    expect(events[0]![0]).toMatchObject({ companyId: shop.companyId, errorCode: "STATEMENT_TIMEOUT" });
  });

  test("a company still without its main branch, as right after activation, reads first steps", async () => {
    const companyId = randomUUID(), userId = `owner-${companyId}`;
    await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Nueva", country: "PE" } }));
    const logged = vi.spyOn(log, "error");
    try {
      const shop = { companyId, sellerId: userId } as SalesStore;
      const answer = await inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, "admin"), params: {} } as never));
      expect(answer.dashboard).toMatchObject({ kind: "first_steps", hasProducts: false });
      expect(logged).not.toHaveBeenCalledWith(expect.objectContaining({ event: "main_branch_missing" }), expect.anything());
    } finally {
      await withTenantIsolation(companyId, async () => await prisma.company.deleteMany({ where: { id: companyId } }));
    }
  });

  test("a failed read of the person's places answers unavailable", async () => {
    const shop = await store("No places");
    await sell(shop, { items: 30 });
    vi.spyOn(branches, "loadWorkplaces").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const answer = await inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, "admin"), params: {} } as never));
    expect(answer.dashboard).toEqual({ kind: "unavailable" });
  });

  test("the budget holds for the statements of both paths", async () => {
    const shop = await store("Statements");
    const pg = await import("pg");
    const original = pg.Client.prototype.query;
    const statementsOf = async () => {
      const issued: string[] = [];
      const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
        const first = args[0];
        issued.push(typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "");
        return (original as (...rest: unknown[]) => unknown).apply(this, args);
      } as never);
      // Through the page, so the read of the person's places is counted.
      try {
        const answer = await inStore(shop, () => loader({ request: new Request("http://localhost/es-PE/dashboard"), context: inicioOf(shop, "admin"), params: {} } as never));
        expect(answer.dashboard?.kind).not.toBe("unavailable");
      } finally { spy.mockRestore(); }
      const start = issued.findIndex((text) => /REPEATABLE READ/i.test(text));
      const end = issued.findIndex((text, index) => index > start && /^\s*COMMIT/i.test(text));
      return issued.slice(start + 1, end).filter((text) => !/^\s*(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/i.test(text));
    };
    expect(await statementsOf()).toHaveLength(dashboardPathStatements.first_steps);
    await sell(shop, { items: 30 });
    expect(await statementsOf()).toHaveLength(dashboardPathStatements.summary);
    expect(Math.max(...Object.values(dashboardPathStatements))).toBeLessThanOrEqual(dashboardReadBudget.maxStatements);
    expect(dashboardReadBudget.maxStatements * dashboardReadBudget.statementTimeoutMs + dashboardReadBudget.maxWait).toBeLessThanOrEqual(dashboardReadBudget.timeout);
  });
});
