import { err, ok } from "@shared/functional";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { addDraftItem, emptyOrderDraft } from "@mobile/features/orders/domain/order-draft";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";
import { createPendingOrderSync, retryDelay } from "@mobile/features/orders/application/pending-order-sync";

test("retry delay grows exponentially, is capped at five minutes and is jittered", () => {
  expect([1, 2, 3, 4].map(failures => retryDelay(failures, () => 1))).toEqual([2_000, 4_000, 8_000, 16_000]);
  expect(retryDelay(20, () => 1)).toBe(300_000);
  expect(retryDelay(4, () => 0.5)).toBe(8_000);
  expect(retryDelay(4, () => 0)).toBe(1_000);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const fakeTimers = () => {
  const scheduled: { run: () => void; ms: number }[] = [];
  return { scheduled, timers: { setTimeout: (run: () => void, ms: number) => scheduled.push({ run, ms }), clearTimeout: () => {}, random: () => 1 } };
};

test("waiting sales are retried with growing delays until they are sent", async () => {
  const waiting = [2, 1, 0];
  const calls: string[] = [];
  const { scheduled, timers } = fakeTimers();
  const synced: string[] = [];
  const sync = createPendingOrderSync(async (companyId) => { calls.push(companyId); return { waiting: waiting.shift() ?? 0 }; }, timers, id => synced.push(id));
  sync.start("company");
  await flush();
  expect(scheduled.map(entry => entry.ms)).toEqual([2_000]);
  scheduled[0].run(); await flush();
  expect(scheduled.map(entry => entry.ms)).toEqual([2_000, 4_000]);
  scheduled[1].run(); await flush();
  expect(scheduled).toHaveLength(2);
  expect(calls).toEqual(["company", "company", "company"]);
  expect(synced).toHaveLength(3);
});

test("a trigger retries at once and resets the backoff; stop cancels further retries", async () => {
  const { scheduled, timers } = fakeTimers();
  let calls = 0;
  const sync = createPendingOrderSync(async () => { calls += 1; return { waiting: 1 }; }, timers);
  sync.start("company"); await flush();
  scheduled[0].run(); await flush();
  expect(scheduled.at(-1)?.ms).toBe(4_000);
  sync.trigger(); await flush();
  expect(scheduled.at(-1)?.ms).toBe(2_000);
  sync.stop();
  scheduled.at(-1)?.run(); await flush();
  expect(calls).toBe(3);
});

test("a trigger during a running sync runs once more after it", async () => {
  let release = () => {};
  let calls = 0;
  const sync = createPendingOrderSync(() => { calls += 1; return new Promise(resolve => { release = () => resolve({ waiting: 0 }); }); }, fakeTimers().timers);
  sync.start("company");
  sync.trigger(); sync.trigger();
  release(); await flush();
  release(); await flush();
  expect(calls).toBe(2);
});

// A queued sale is sent as stored: these two check what its customer looks like on the wire.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const company = id(1);
const completedOrder = () => ({ revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1001, id: id(3), companyId: company, sellerId: "seller", buyerContact: null, buyer: null, source: "manual",
  checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, createdAt: "2026-09-29T11:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null,
  cancelledAt: null, stockDeductedAt: null, status: "active", paymentStatus: "pending", paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 10, currency: "PEN" },
  overpaidAmount: { amount: 0, currency: "PEN" }, cancelled: false, delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDue: null,
  itemsTotal: { amount: 10, currency: "PEN" }, deliveryCost: { amount: 0, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, extraFeeCharge: { amount: 0, currency: "PEN" }, total: { amount: 10, currency: "PEN" },
  payments: [], items: [{ id: id(5), variantId: id(2), productName: "Sample", variantAttributes: {}, sku: null, quantity: 1,
    unitPrice: { amount: 10, currency: "PEN" }, subtotal: { amount: 10, currency: "PEN" }, mentionedPrice: null }] });
const queue = () => {
  const values = new Map<string, string>();
  const store = createPendingOrderConfirmationStore({ getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); }, deleteItemAsync: async key => { values.delete(key); } });
  return { values, store };
};
const bodiesOf = (online: () => boolean) => {
  const bodies: Record<string, unknown>[] = [];
  const api = createOrderApi(async (path, init) => {
    if (path === "/api/orders") { bodies.push(JSON.parse(String(init?.body))); return online() ? ok(completedOrder()) : err({ code: "NETWORK_ERROR", message: "Offline" }); }
    return err({ code: "API_ERROR", message: "Absent", http: { status: 404, body: { code: "ORDER_NOT_FOUND", error: "Absent" } } });
  });
  return { bodies, api };
};

test("an offline Nuevo cliente is sent as a typed customer", async () => {
  let online = false;
  const { bodies, api } = bodiesOf(() => online);
  const { store } = queue();
  const operations = createOrderOperations(api, store);
  const drafted = addDraftItem(emptyOrderDraft(), { variantId: id(2), productName: "Sample", variantAttributes: {}, sku: null,
    shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 3, quantity: 1 }, () => id(3));
  if (!drafted.success) throw new Error("Invalid test cart");
  const customer = { kind: "new" as const, name: "Rosa Díaz", phone: "+51977909427", document: { type: "national_id" as const, number: "45678912" } };
  expect(await operations.completeOrder({ ...drafted.data, customer }, company)).toMatchObject({ success: true, data: { kind: "queued" } });
  online = true;
  expect(await operations.syncPendingOrders(company)).toEqual({ waiting: 0 });
  expect(bodies.at(-1)?.customer).toEqual({ name: "Rosa Díaz", phone: "+51977909427", document: { type: "national_id", number: "45678912" } });
  expect(bodies.at(-1)?.customer).not.toHaveProperty("customerId");
});

test("a legacy queued {name, phone} entry still syncs", async () => {
  const { bodies, api } = bodiesOf(() => true);
  const { values, store } = queue();
  const entry = { companyId: company, id: id(3), shownTotal: { amount: 10, currency: "PEN" }, version: 2,
    request: { id: id(3), customer: { name: "Carla Ríos", phone: "+51977909427" }, items: [{ variantId: id(2), quantity: 1 }] } };
  values.set(`yoyos_pending_order_${company}_${id(3)}`, JSON.stringify(entry));
  values.set(`yoyos_pending_orders_${company}`, JSON.stringify([id(3)]));
  expect(await createOrderOperations(api, store).syncPendingOrders(company)).toEqual({ waiting: 0 });
  expect(bodies.at(-1)?.customer).toEqual({ name: "Carla Ríos", phone: "+51977909427" });
});
