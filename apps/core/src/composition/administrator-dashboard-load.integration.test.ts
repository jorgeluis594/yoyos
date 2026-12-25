import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { administratorDashboard } from "@core/src/composition/administrator-dashboard";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { removeStores, salesLoadEnabled, seedStore, type SeededStore } from "@core/tests/support/sales-load-fixture";

// Opt-in: `SALES_LOAD=1 sh scripts/run-tests.sh integration src/composition/administrator-dashboard-load.integration.test.ts`.
const budgetMs = 1000;
const today = "2026-12-24";
// Vitest hides the output of passing tests, so the measurement is appended to this file.
const reportPath = join(tmpdir(), "administrator-dashboard-load-report.jsonl");

let admin: pg.Client;
let store: SeededStore;

/** The fixture leaves every order without a scheduled date and few variants low on stock: the counters would measure almost nothing. */
async function spreadPendingWork(companyId: string) {
  // Half of the pending orders get a date, a third of them each before today, today and later.
  await admin.query(`UPDATE "Order" SET "scheduledDispatchDate" = $2::date + ((number / 2) % 3 - 1)::int WHERE "companyId" = $1 AND NOT cancelled AND number % 2 = 0`, [companyId, today]);
  // A third of the variants sold out and another third between 1 and 3 units.
  await admin.query(`WITH ranked AS (SELECT "variantId", row_number() OVER (ORDER BY "variantId") AS n FROM "WarehouseStock" WHERE "companyId" = $1)
    UPDATE "WarehouseStock" s SET quantity = CASE r.n % 3 WHEN 0 THEN 0 WHEN 1 THEN 1 + (r.n / 3) % 3 ELSE 20 END FROM ranked r WHERE s."companyId" = $1 AND s."variantId" = r."variantId"`, [companyId]);
}

describe.skipIf(!salesLoadEnabled)("the dashboard on a large store", () => {
  beforeAll(async () => {
    admin = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
    await admin.connect();
    // 100 days at 100 orders a day, ending today.
    store = await seedStore(admin, { companyId: randomUUID(), start: "2026-09-16", end: "2026-12-25", ordersPerDay: 100, products: 3000 });
    await spreadPendingWork(store.companyId);
    for (const table of ["Company", "Order", "Payment", "Product", "ProductVariant", "WarehouseStock"]) await admin.query(`VACUUM (ANALYZE) "${table}"`);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T18:00:00-05:00`) });
  }, 600_000);

  afterAll(async () => {
    vi.useRealTimers();
    if (store) await removeStores(admin, [store.companyId]);
    await admin?.end();
  }, 600_000);

  test("with 10,000 orders and 3,000 products of 4 variants the dashboard is read in under one second", async () => {
    expect([store.orders, store.variants]).toEqual([10_000, 12_000]);
    const scope = (await admin.query<{ id: WarehouseId }>(`SELECT id FROM "Warehouse" WHERE "companyId" = $1`, [store.companyId])).rows.map((row) => row.id);
    const times: number[] = [];
    let dashboard;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const started = performance.now();
      const read = await withTenantIsolation(store.companyId, () => administratorDashboard.read({ companyId: store.companyId as CompanyId, userId: store.sellerId as UserId }, async () => ok(scope)));
      times.push(performance.now() - started);
      if (!read.success) throw new Error(read.error.message);
      dashboard = read.data;
    }
    if (dashboard?.kind !== "summary") throw new Error("expected the summary");
    for (const [name, value] of Object.entries(dashboard.pending)) expect(value, name).toBeGreaterThan(0);
    expect(dashboard.today.sold[0]!.amount).toBeGreaterThan(0);
    expect(dashboard.today.soldYesterday[0]!.amount).toBeGreaterThan(0);
    appendFileSync(reportPath, `${JSON.stringify({ milliseconds: times.map(Math.round), pending: dashboard.pending })}\n`);
    expect(Math.max(...times)).toBeLessThan(budgetMs);
  }, 60_000);
});
