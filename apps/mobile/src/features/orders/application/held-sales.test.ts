import { err, ok } from "@shared/functional";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { addDraftItem, emptyOrderDraft, type OrderDraft } from "@mobile/features/orders/domain/order-draft";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1);
const storage = () => {
  const values = new Map<string, string>();
  const store = createPendingOrderConfirmationStore({ getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => { values.set(key, value); }, deleteItemAsync: async key => { values.delete(key); } });
  return { values, store };
};
const entry = (n: number) => ({ version: 2 as const, companyId, id: id(n), shownTotal: { amount: 10, currency: "PEN" as const },
  request: { id: id(n), items: [{ variantId: id(2), quantity: 1 }] } });
const draft = (): OrderDraft => {
  const added = addDraftItem(emptyOrderDraft(), { variantId: id(2), productName: "Polo".repeat(40), variantAttributes: { Talla: "M" }, sku: null,
    shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 3, quantity: 1 }, () => id(3));
  if (!added.success) throw new Error("Invalid test cart");
  return { ...added.data, payments: [{ paymentId: id(8), amount: "5", paymentMethodId: id(7), methodName: "Yape tienda", deductStockIfPartial: false }] };
};
const order = () => ({ revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1001, id: id(3), companyId, sellerId: "seller", buyerContact: null, buyer: null, source: "manual",
  checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, createdAt: "2026-09-29T11:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null,
  cancelledAt: null, stockDeductedAt: null, status: "active", paymentStatus: "pending", paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 10, currency: "PEN" },
  overpaidAmount: { amount: 0, currency: "PEN" }, cancelled: false, delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDue: null,
  itemsTotal: { amount: 10, currency: "PEN" }, deliveryCost: { amount: 0, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, extraFeeCharge: { amount: 0, currency: "PEN" }, total: { amount: 10, currency: "PEN" },
  payments: [], items: [{ id: id(5), variantId: id(2), productName: "Sample", variantAttributes: {}, sku: null, quantity: 1,
    unitPrice: { amount: 10, currency: "PEN" }, subtotal: { amount: 10, currency: "PEN" }, mentionedPrice: null }] }) as unknown as OrderAggregateResponse;
const absent = () => err({ code: "API_ERROR" as const, message: "Absent", http: { status: 404, body: { code: "ORDER_NOT_FOUND", error: "Absent" } } });
const deactivated = () => err({ code: "ACCESS_DEACTIVATED" as const, message: "Access deactivated", http: { status: 403, body: { code: "ACCESS_DEACTIVATED", error: "Access deactivated" } } });
const offline = () => err({ code: "NETWORK_ERROR" as const, message: "Offline" });

test("a new sale keeps its product and payment names", async () => {
  const { store } = storage();
  await createOrderOperations(createOrderApi(async () => offline()), store).completeOrder(draft(), companyId);
  expect(await store.read(companyId, id(3))).toMatchObject({ success: true, data: {
    productNames: { [id(2)]: "Polo".repeat(30) }, paymentNames: { [id(8)]: "Yape tienda" }, itemLabels: { [id(2)]: "M" } } });
});

test("a sale saved by the previous version is still read", async () => {
  const { values, store } = storage();
  values.set(`yoyos_pending_order_${companyId}_${id(3)}`, JSON.stringify({ ...entry(3), itemLabels: { [id(2)]: "M" } }));
  values.set(`yoyos_pending_orders_${companyId}`, JSON.stringify([id(3)]));
  expect(await store.list(companyId)).toEqual(ok([{ ...entry(3), itemLabels: { [id(2)]: "M" } }]));
});

test("a marked sale is not sent after reactivation", async () => {
  const { store } = storage();
  await store.save(entry(3));
  await store.save({ ...entry(4), rejection: { code: "INSUFFICIENT_STOCK", message: "No stock" } });
  expect(await store.hold(companyId)).toEqual(ok(undefined));
  const paths: string[] = [];
  const operations = createOrderOperations(createOrderApi(async path => { paths.push(path); return absent(); }), store);
  expect(await operations.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
  expect(await operations.completeOrder(draft(), companyId)).toMatchObject({ success: false, error: { code: "PENDING_CONFIRMATION" } });
  expect(paths).toEqual([]);
  expect(await store.list(companyId)).toMatchObject({ success: true, data: [
    { id: id(3), rejection: { code: "ACCESS_DEACTIVATED" } }, { id: id(4), rejection: { code: "ACCESS_DEACTIVATED" } }] });
});

test("a sale held while an earlier one is being sent is not sent", async () => {
  const { store } = storage();
  await store.save(entry(3));
  await store.save(entry(4));
  const paths: string[] = [];
  const operations = createOrderOperations(createOrderApi(async path => {
    paths.push(path);
    await store.hold(companyId);
    return offline();
  }), store);
  await operations.syncPendingOrders(companyId);
  expect(paths).toEqual([`/api/orders/${id(3)}/aggregate`]);
});

test("the sync stops at the first deactivated answer", async () => {
  const { store } = storage();
  await store.save(entry(3));
  await store.save(entry(4));
  const paths: string[] = [];
  const operations = createOrderOperations(createOrderApi(async path => { paths.push(path); return deactivated(); }), store);
  expect(await operations.syncPendingOrders(companyId)).toEqual({ waiting: 1 });
  expect(paths).toHaveLength(1);
  expect(await store.list(companyId)).toEqual(ok([entry(3), entry(4)]));
});

test("a sale saved as the person is deactivated stays queued", async () => {
  const { store } = storage();
  const operations = createOrderOperations(createOrderApi(async () => deactivated()), store);
  expect(await operations.completeOrder(draft(), companyId)).toMatchObject({ success: true, data: { kind: "queued" } });
  expect(await store.read(companyId, id(3))).toMatchObject({ success: true, data: { id: id(3) } });
});

test("only a held sale is discarded, and it alone", async () => {
  const { store } = storage();
  await store.save(entry(3));
  await store.save({ ...entry(4), rejection: { code: "INSUFFICIENT_STOCK", message: "No stock" } });
  const operations = createOrderOperations(createOrderApi(async () => offline()), store);
  expect(await operations.discardHeldSale(companyId, id(4))).toMatchObject({ success: false });
  await store.hold(companyId);
  expect(await operations.discardHeldSale(companyId, id(4))).toEqual(ok(undefined));
  expect(await store.list(companyId)).toMatchObject({ success: true, data: [{ id: id(3) }] });
});

test("a held sale saved from review loses the mark and keeps its names", async () => {
  const { store } = storage();
  await createOrderOperations(createOrderApi(async () => offline()), store).completeOrder(draft(), companyId);
  await store.hold(companyId);
  const operations = createOrderOperations(createOrderApi(async path => path === "/api/orders" ? offline() : absent()), store);
  const unnamed = { ...draft(), payments: [{ paymentId: id(8), amount: "5", paymentMethodId: id(7), deductStockIfPartial: false }] };
  expect(await operations.reviewPendingOrder(companyId, unnamed)).toMatchObject({ success: true, data: { kind: "queued" } });
  const kept = await store.read(companyId, id(3));
  expect(kept).toMatchObject({ success: true, data: { paymentNames: { [id(8)]: "Yape tienda" } } });
  expect(kept.success && kept.data?.rejection).toBeUndefined();
});

test("a sale of someone who becomes seller is sent as always", async () => {
  const { store } = storage();
  await store.save(entry(3));
  let sent = 0;
  const operations = createOrderOperations(createOrderApi(async path => path === "/api/orders" ? (sent++, ok(order())) : absent()), store);
  expect(await operations.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
  expect(sent).toBe(1);
  expect(await store.list(companyId)).toEqual(ok([]));
});

test("reviewing a sale that had arrived opens the order and clears the card", async () => {
  const { store } = storage();
  await store.save(entry(3));
  await store.hold(companyId);
  const operations = createOrderOperations(createOrderApi(async () => ok(order())), store);
  expect(await operations.loadPendingOrderReview(companyId, id(3))).toMatchObject({ success: true, data: { kind: "completed", order: { id: id(3) } } });
  expect(await store.list(companyId)).toEqual(ok([]));
});

/** A phone that cannot store a sale with names. */
const namelessStorage = () => {
  const values = new Map<string, string>();
  return createPendingOrderConfirmationStore({ getItemAsync: async key => values.get(key) ?? null,
    setItemAsync: async (key, value) => {
      if (value.includes("productNames") || value.includes("paymentNames")) throw new Error("Value too large");
      values.set(key, value);
    }, deleteItemAsync: async key => { values.delete(key); } });
};

test("a sale the phone cannot store with names is saved and reviewed without them", async () => {
  const store = namelessStorage();
  const operations = createOrderOperations(createOrderApi(async path => path === "/api/orders" ? offline() : absent()), store);
  for (const save of [operations.completeOrder, (next: OrderDraft, company: string) => operations.reviewPendingOrder(company, next)]) {
    const outcome = await save(draft(), companyId);
    expect(outcome).toMatchObject({ success: true, data: { kind: "queued", pending: { itemLabels: { [id(2)]: "M" } } } });
    const kept = await store.read(companyId, id(3));
    expect(kept).toEqual(ok(outcome.success && outcome.data.kind === "queued" ? outcome.data.pending : null));
    expect(kept.success && kept.data).not.toHaveProperty("productNames");
    expect(kept.success && kept.data).not.toHaveProperty("paymentNames");
  }
});
