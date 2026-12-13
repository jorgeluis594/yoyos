import { afterEach, expect, test } from "vitest";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import { createSalesStore, lima, type SalesStore } from "../../../../tests/support/sales-summary-seed";

const stores: SalesStore[] = [];
afterEach(async () => { await Promise.all(stores.splice(0).map((store) => store.dispose())); });
async function store(name: string) { const created = await createSalesStore(name); stores.push(created); return created; }

const bounds = [lima("2026-11-09T00:00"), lima("2026-11-16T00:00"), lima("2026-11-23T00:00"), lima("2026-11-30T00:00")];
const count = (companyId: string, given = bounds) => withTenantIsolation(companyId, () => orders.countSalesPerBucket(given));

test("counts not cancelled orders per bucket and excludes cancelled and unconfirmed catalog orders", async () => {
  const shop = await store("Per bucket");
  await shop.sell({ number: 1001, createdAt: lima("2026-11-10T10:00"), items: 50 });
  await shop.sell({ number: 1002, createdAt: lima("2026-11-11T10:00"), items: 50 });
  await shop.sell({ number: 1003, createdAt: lima("2026-11-12T10:00"), items: 50, cancelled: true });
  await shop.sell({ number: 1004, createdAt: lima("2026-11-13T10:00"), items: 50, unconfirmedCatalog: true });
  await shop.sell({ number: 1005, createdAt: lima("2026-11-25T10:00"), items: 50 });
  await shop.sell({ number: 1006, createdAt: lima("2026-11-08T10:00"), items: 50 }); // before the range
  await shop.sell({ number: 1007, createdAt: lima("2026-11-30T10:00"), items: 50 }); // after the range
  expect(await count(shop.companyId)).toEqual({ success: true, data: [2, 0, 1] });
});

test("an order created Sunday 15 nov 23:30 Lima counts before Monday 16 nov 00:00 Lima and one at 00:10 after", async () => {
  const shop = await store("Cut");
  await shop.sell({ number: 1001, createdAt: lima("2026-11-15T23:30"), items: 10 });
  await shop.sell({ number: 1002, createdAt: lima("2026-11-16T00:00"), items: 10 });
  await shop.sell({ number: 1003, createdAt: lima("2026-11-16T00:10"), items: 10 });
  expect(await count(shop.companyId)).toEqual({ success: true, data: [1, 2, 0] });
});

test("never counts another company's orders", async () => {
  const mine = await store("Mine"), other = await store("Other");
  await other.sell({ number: 1001, createdAt: lima("2026-11-10T10:00"), items: 10 });
  await mine.sell({ number: 1001, createdAt: lima("2026-11-17T10:00"), items: 10 });
  expect(await count(mine.companyId)).toEqual({ success: true, data: [0, 1, 0] });
  expect(await count(other.companyId)).toEqual({ success: true, data: [1, 0, 0] });
});
