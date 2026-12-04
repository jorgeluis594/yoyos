import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { confirmPaymentFailure, createOrderOperations, type OrderRequestError, type PendingOrderConfirmation, type PendingOrderStoreError } from "@mobile/features/orders/application/order-operations";
import { addDraftItem, emptyOrderDraft } from "@mobile/features/orders/domain/order-draft";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1);
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const item = { variantId: id(2), productName: "Polo", variantAttributes: { Talla: "L", Color: "Azul" }, sku: null, shownUnitPrice: pen(10), shownStock: 3, quantity: 1 };
const draft = () => {
  const result = addDraftItem(emptyOrderDraft(), item, () => id(3));
  if (!result.success) throw new Error("Invalid test cart");
  return result.data;
};
const aggregate = (overrides: Record<string, unknown> = {}) => ({
  companyId, id: id(3), status: "completed", paymentStatus: "paid", balanceDue: pen(0), deliveryStatus: "delivered", stockDeducted: true, ...overrides,
}) as unknown as OrderAggregateResponse;
const notFound: OrderRequestError = { code: "ORDER_NOT_FOUND", message: "absent" };
const offline: OrderRequestError = { code: "NETWORK_ERROR", message: "offline" };

function memoryStore(overrides: { clear?: () => Promise<Result<void, PendingOrderStoreError>>; list?: () => Promise<Result<PendingOrderConfirmation[], PendingOrderStoreError>> } = {}) {
  const rows = new Map<string, PendingOrderConfirmation>();
  const key = (company: string, orderId: string) => `${company}/${orderId}`;
  const clear = jest.fn(overrides.clear ?? (async () => ok(undefined)));
  const store = {
    list: overrides.list ?? (async (company: string) => ok([...rows.values()].filter((row) => row.companyId === company))),
    read: async (company: string, orderId: string) => ok(rows.get(key(company, orderId)) ?? null),
    save: async (pending: PendingOrderConfirmation) => { const existing = rows.get(key(pending.companyId, pending.id)); if (existing) return ok(existing); rows.set(key(pending.companyId, pending.id), pending); return ok(pending); },
    clear: async (company: string, orderId: string) => { const result = await clear(); if (result.success) rows.delete(key(company, orderId)); return result; },
    discard: async () => ok(undefined),
    replace: async (previous: PendingOrderConfirmation, next: PendingOrderConfirmation) => { rows.set(key(previous.companyId, previous.id), next); return ok(next); },
  };
  return { store, rows, clear };
}

function setup(api: { create?: () => Promise<Result<OrderAggregateResponse, OrderRequestError>>; get?: () => Promise<Result<OrderAggregateResponse, OrderRequestError>>; findCatalog?: () => Promise<Result<never, OrderRequestError>>; rejectPayment?: () => Promise<Result<OrderAggregateResponse, OrderRequestError>> } = {}, storeOverrides = {}) {
  const create = jest.fn(api.create ?? (async () => ok(aggregate())));
  const get = jest.fn(api.get ?? (async () => err(notFound)));
  const findCatalog = jest.fn(api.findCatalog ?? (async () => ok([] as never)));
  const rejectPayment = jest.fn(api.rejectPayment ?? (async () => ok(aggregate())));
  const memory = memoryStore(storeOverrides);
  const operations = createOrderOperations({ create, get, findCatalog, rejectPayment } as never, memory.store as never);
  return { operations, create, get, findCatalog, rejectPayment, ...memory };
}

describe("payment confirmation outcomes", () => {
  test("a payment over the balance carries the amount still owed, and a conflict or finished transition reads as already reviewed", () => {
    expect(confirmPaymentFailure({ code: "PAYMENT_EXCEEDS_BALANCE", balanceDue: pen(5) })).toEqual({ kind: "exceeds_balance", balanceDue: pen(5) });
    expect(confirmPaymentFailure({ code: "PAYMENT_EXCEEDS_BALANCE" })).toEqual({ kind: "exceeds_balance", balanceDue: null });
    expect(confirmPaymentFailure({ code: "PAYMENT_CONFLICT" })).toBe("already_reviewed");
    expect(confirmPaymentFailure({ code: "INVALID_TRANSITION" })).toBe("already_reviewed");
  });

  test.each(["NETWORK_ERROR", "SERVER_ERROR", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR", "INVALID_RESPONSE"] as const)("%s means the answer was lost and the order must be reloaded", (code) => {
    expect(confirmPaymentFailure({ code })).toBe("unknown");
  });

  test("any other failure is a plain failure", () => {
    expect(confirmPaymentFailure({ code: "INVALID_PAYMENT" })).toBe("failed");
  });

  test("rejecting a payment reports the updated order, or why it was not rejected", async () => {
    const order = aggregate();
    expect(await setup({ rejectPayment: async () => ok(order) }).operations.rejectPayment(id(3), id(4), "wrong")).toEqual({ kind: "rejected", order });
    const kind = async (error: OrderRequestError) => (await setup({ rejectPayment: async () => err(error) }).operations.rejectPayment(id(3), id(4), null));
    expect(await kind({ code: "PAYMENT_CONFLICT", message: "x" })).toEqual({ kind: "already_reviewed" });
    expect(await kind({ code: "INVALID_TRANSITION", message: "x" })).toEqual({ kind: "already_reviewed" });
    expect(await kind({ code: "ORDER_CANCELLED", message: "x" })).toEqual({ kind: "order_cancelled" });
    expect(await kind(offline)).toEqual({ kind: "unknown" });
    expect(await kind({ code: "INVALID_PAYMENT", message: "x" })).toEqual({ kind: "failed", error: { code: "INVALID_PAYMENT", message: "x" } });
  });
});

describe("completing an order", () => {
  test("a confirmed sale completes with the total first shown and leaves the queue", async () => {
    const { operations, rows, create } = setup();
    const result = await operations.completeOrder(draft(), companyId);
    expect(result).toEqual(ok({ kind: "completed", order: aggregate(), shownTotal: pen(10) }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(rows.size).toBe(0);
  });

  test("the saved sale remembers how each item was named for later reviews", async () => {
    const { operations, rows } = setup({ create: async () => err(offline) });
    await operations.completeOrder(draft(), companyId);
    expect(rows.get(`${companyId}/${id(3)}`)?.itemLabels).toEqual({ [id(2)]: "L / Azul" });
  });

  test.each([
    ["another company", { companyId: id(99) }],
    ["another order", { id: id(98) }],
    ["a completed order still unpaid", { paymentStatus: "pending" }],
    ["a completed order with a balance due", { balanceDue: pen(1) }],
    ["a completed order not delivered", { deliveryStatus: "pending" }],
    ["a completed order without stock deducted", { stockDeducted: false }],
  ])("a response describing %s is rejected as invalid and the sale stays queued", async (_name, overrides) => {
    const { operations, rows } = setup({ create: async () => ok(aggregate(overrides)) });
    expect(await operations.completeOrder(draft(), companyId)).toEqual(err({ code: "INVALID_RESPONSE", message: "Order identity or state mismatch" }));
    expect(rows.size).toBe(1);
  });

  test("an active order is accepted even though it is not paid or delivered", async () => {
    const active = aggregate({ status: "active", paymentStatus: "pending", balanceDue: pen(10), deliveryStatus: "pending", stockDeducted: false });
    const { operations } = setup({ create: async () => ok(active) });
    expect(await operations.completeOrder(draft(), companyId)).toMatchObject({ success: true, data: { kind: "completed", order: active } });
  });

  test("a sale that stays queued when its confirmation cannot be cleared still completes", async () => {
    const { operations, rows } = setup({}, { clear: async () => err({ code: "PENDING_STORAGE_UNAVAILABLE", message: "locked" }) });
    expect(await operations.completeOrder(draft(), companyId)).toMatchObject({ success: true, data: { kind: "completed" } });
    expect(rows.size).toBe(1);
  });

  test("a refusal from core is returned and the queued sale is cleared", async () => {
    const refusal: OrderRequestError = { code: "INSUFFICIENT_STOCK", message: "No stock" };
    const { operations, rows, get } = setup({ create: async () => err(refusal) });
    expect(await operations.completeOrder(draft(), companyId)).toEqual(err(refusal));
    expect(rows.size).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });

  test("a refusal whose queued sale cannot be cleared reports the storage problem instead", async () => {
    const storage = { code: "PENDING_STORAGE_UNAVAILABLE" as const, message: "locked" };
    const { operations } = setup({ create: async () => err({ code: "INSUFFICIENT_STOCK", message: "No stock" }) }, { clear: async () => err(storage) });
    expect(await operations.completeOrder(draft(), companyId)).toEqual(err(storage));
  });

  test("a lost answer checks core and completes when the sale is there, otherwise stays queued", async () => {
    const found = setup({ create: async () => err(offline), get: async () => ok(aggregate()) });
    expect(await found.operations.completeOrder(draft(), companyId)).toMatchObject({ success: true, data: { kind: "completed" } });
    const absent = setup({ create: async () => err(offline), get: async () => err(offline) });
    const result = await absent.operations.completeOrder(draft(), companyId);
    expect(result).toMatchObject({ success: true, data: { kind: "queued", pending: { id: id(3), companyId } } });
    expect(absent.rows.size).toBe(1);
  });

  test("a cart that is not ready is refused before anything is saved or sent", async () => {
    const { operations, rows, create } = setup();
    expect(await operations.completeOrder(emptyOrderDraft(), companyId)).toMatchObject({ success: false });
    expect(rows.size).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  test("a saved sale that core refused earlier is not sent again until it is reviewed", async () => {
    const { operations, rows, create } = setup({ create: async () => err(offline) });
    await operations.completeOrder(draft(), companyId);
    const saved = rows.get(`${companyId}/${id(3)}`)!;
    rows.set(`${companyId}/${id(3)}`, { ...saved, rejection: { code: "INSUFFICIENT_STOCK", message: "x" } });
    create.mockClear();
    expect(await operations.completeOrder(draft(), companyId)).toEqual(err({ code: "PENDING_CONFIRMATION", message: "Saved sale needs review" }));
    expect(create).not.toHaveBeenCalled();
  });
});

describe("syncing queued sales", () => {
  const queue = async (setupResult: ReturnType<typeof setup>) => { await setupResult.operations.completeOrder(draft(), companyId); setupResult.create.mockClear(); setupResult.get.mockClear(); };

  test("a storage failure listing the queue counts one waiting only when storage is unavailable", async () => {
    const failing = (code: PendingOrderStoreError["code"]) => setup({}, { list: async () => err({ code, message: "x" }) }).operations.syncPendingOrders(companyId);
    expect(await failing("PENDING_STORAGE_UNAVAILABLE")).toEqual({ waiting: 1 });
    expect(await failing("INVALID_PENDING_DATA")).toEqual({ waiting: 0 });
  });

  test("a sale core already has is cleared without being sent", async () => {
    const s = setup({ create: async () => err(offline) });
    await queue(s);
    s.get.mockImplementation(async () => ok(aggregate()));
    expect(await s.operations.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
    expect(s.create).not.toHaveBeenCalled();
    expect(s.rows.size).toBe(0);
  });

  test("a sale core does not have is sent, and stays waiting while the network fails", async () => {
    const s = setup({ create: async () => err(offline), get: async () => err(notFound) });
    await queue(s);
    expect(await s.operations.syncPendingOrders(companyId)).toEqual({ waiting: 1 });
    expect(s.create).toHaveBeenCalledTimes(1);
    expect(s.rows.size).toBe(1);
  });

  test("a failed lookup keeps the sale waiting without sending it", async () => {
    const s = setup({ create: async () => err(offline) });
    await queue(s);
    s.get.mockImplementation(async () => err(offline));
    expect(await s.operations.syncPendingOrders(companyId)).toEqual({ waiting: 1 });
    expect(s.create).not.toHaveBeenCalled();
  });

  test("a sale core refuses is kept for review with the refusal and the item core named, and no longer counts as waiting", async () => {
    const long = "x".repeat(600);
    const s = setup({ create: async () => err(offline) });
    await queue(s);
    s.create.mockImplementation(async () => err({ code: "VARIANT_NOT_FOUND", message: long, issues: [{ field: "items", reason: "gone" }, { field: "items", reason: "gone", variantId: id(2) }] }));
    s.get.mockImplementation(async () => err(notFound));
    expect(await s.operations.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
    expect(s.rows.get(`${companyId}/${id(3)}`)?.rejection).toEqual({ code: "VARIANT_NOT_FOUND", message: "x".repeat(500), variantId: id(2) });
    s.create.mockClear();
    expect(await s.operations.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
    expect(s.get).toHaveBeenCalledTimes(1);
    expect(s.create).not.toHaveBeenCalled();
  });

  test("a refusal without a named item is kept without a variant", async () => {
    const s = setup({ create: async () => err(offline) });
    await queue(s);
    s.create.mockImplementation(async () => err({ code: "INVALID_ORDER", message: "bad" }));
    await s.operations.syncPendingOrders(companyId);
    expect(s.rows.get(`${companyId}/${id(3)}`)?.rejection).toEqual({ code: "INVALID_ORDER", message: "bad" });
  });

  test("two syncs at once share one attempt per sale", async () => {
    const s = setup({ create: async () => err(offline) });
    await queue(s);
    s.get.mockImplementation(async () => err(notFound));
    await Promise.all([s.operations.syncPendingOrders(companyId), s.operations.syncPendingOrders(companyId)]);
    expect(s.create).toHaveBeenCalledTimes(1);
  });
});

describe("reviewing a refused sale", () => {
  const refused = async (s: ReturnType<typeof setup>) => {
    await s.operations.completeOrder(draft(), companyId);
    const saved = s.rows.get(`${companyId}/${id(3)}`)!;
    s.rows.set(`${companyId}/${id(3)}`, { ...saved, rejection: { code: "INSUFFICIENT_STOCK", message: "x" } });
    return saved;
  };

  test("a review with nothing saved, or for a cart without items, has no matching attempt", async () => {
    const s = setup({ create: async () => err(offline) });
    const missing = err({ code: "PENDING_CONFIRMATION", message: "No matching saved attempt to review" });
    expect(await s.operations.reviewPendingOrder(companyId, emptyOrderDraft())).toEqual(missing);
    expect(await s.operations.reviewPendingOrder(companyId, draft())).toEqual(missing);
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err({ code: "PENDING_CONFIRMATION", message: "No saved request to review" }));
  });

  test("a review of a sale core already has completes it without resending", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    s.get.mockImplementation(async () => ok(aggregate()));
    expect(await s.operations.reviewPendingOrder(companyId, draft())).toMatchObject({ success: true, data: { kind: "completed" } });
    expect(s.rows.size).toBe(0);
    await refused(s);
    s.get.mockImplementation(async () => err(offline));
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err(offline));
  });

  test("corrections replace the refusal, keep earlier labels and are sent again, staying for review if refused again", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    s.create.mockImplementation(async () => err({ code: "INSUFFICIENT_STOCK", message: "still" }));
    const result = await s.operations.reviewPendingOrder(companyId, draft());
    expect(result).toEqual(err({ code: "INSUFFICIENT_STOCK", message: "still" }));
    const saved = s.rows.get(`${companyId}/${id(3)}`)!;
    expect(saved.rejection).toEqual({ code: "INSUFFICIENT_STOCK", message: "still" });
    expect(saved.itemLabels).toEqual({ [id(2)]: "L / Azul" });
    s.create.mockImplementation(async () => ok(aggregate()));
    expect(await s.operations.reviewPendingOrder(companyId, draft())).toMatchObject({ success: true, data: { kind: "completed" } });
    expect(s.rows.size).toBe(0);
  });

  test("a cart that is not ready cannot be sent from a review and keeps the saved refusal", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    s.create.mockClear();
    const invalid = { ...draft(), items: [{ ...draft().items[0], quantity: 0 }] } as never;
    expect(await s.operations.reviewPendingOrder(companyId, invalid)).toMatchObject({ success: false });
    expect(s.create).not.toHaveBeenCalled();
    expect(s.rows.get(`${companyId}/${id(3)}`)?.rejection).toBeDefined();
  });

  test("loading a review lists the items core no longer has with the labels they were saved with", async () => {
    const s = setup({ create: async () => err(offline), findCatalog: async () => ok([] as never) });
    await refused(s);
    const review = await s.operations.loadPendingOrderReview(companyId, id(3));
    expect(review).toMatchObject({ success: true, data: { kind: "review", unavailableVariantIds: [id(2)], unavailableLabels: { [id(2)]: "L / Azul" } } });
    expect(s.findCatalog).toHaveBeenCalledWith([id(2)]);
  });

  test("loading a review of a sale core already has completes it, and a catalog failure is returned", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    s.get.mockImplementation(async () => ok(aggregate()));
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toMatchObject({ success: true, data: { kind: "completed" } });
    s.get.mockImplementation(async () => err(notFound));
    await refused(s);
    s.findCatalog.mockImplementation(async () => err(offline));
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err(offline));
  });

  test("a review whose current product uses another currency is refused", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    s.findCatalog.mockImplementation(async () => ok([{ id: id(9), name: "Polo", currency: "USD", variants: [{ id: id(2), attributes: {}, sku: null, price: 3, stock: 5, volumePrices: [] }] }] as never));
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err({ code: "CURRENCY_MISMATCH", message: "Saved product currency differs" }));
  });

  test("a review whose saved payment uses another currency is refused", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    const saved = s.rows.get(`${companyId}/${id(3)}`)!;
    s.rows.set(`${companyId}/${id(3)}`, { ...saved, request: { ...saved.request, payments: [{ paymentId: id(8), amount: { amount: 1, currency: "USD" }, method: "cash", deductStockIfPartial: false }] } as never });
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err({ code: "CURRENCY_MISMATCH", message: "Saved payment currency differs" }));
  });

  test("a review rebuilds the cart with current prices, scheduling and delivery options", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    const saved = s.rows.get(`${companyId}/${id(3)}`)!;
    s.rows.set(`${companyId}/${id(3)}`, { ...saved, request: { ...saved.request, deliverImmediately: true, scheduledDispatchDate: "2026-10-01" } as never });
    s.findCatalog.mockImplementation(async () => ok([{ id: id(9), name: "Polo nuevo", currency: "PEN", variants: [{ id: id(2), attributes: { Talla: "M" }, sku: "P-1", price: 12, stock: 4, volumePrices: [] }] }] as never));
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toMatchObject({ success: true, data: { kind: "review", unavailableVariantIds: [], unavailableLabels: {},
      draft: { id: id(3), deliverImmediately: true, scheduledDispatchDate: "2026-10-01", items: [{ productName: "Polo nuevo", shownUnitPrice: pen(12), shownStock: 4, sku: "P-1" }] } } });
  });

  test("a saved delivery with an invalid shape cannot be reviewed", async () => {
    const s = setup({ create: async () => err(offline) });
    await refused(s);
    const saved = s.rows.get(`${companyId}/${id(3)}`)!;
    s.rows.set(`${companyId}/${id(3)}`, { ...saved, request: { ...saved.request, delivery: { expectedPrice: "bad" } } as never });
    expect(await s.operations.loadPendingOrderReview(companyId, id(3))).toEqual(err({ code: "INVALID_CART", message: "Invalid saved delivery" }));
  });
});

describe("order lists", () => {
  const listed = () => { const list = jest.fn(async () => ok({ items: [], page: 1, pageSize: 20, total: 0 })); const operations = createOrderOperations({ list, listAggregates: list } as never, memoryStore().store as never); return { list, operations }; };

  test("a single malformed or inverted day is rejected before any request", async () => {
    const { list, operations } = listed();
    const invalid = { code: "INVALID_INPUT", message: "Invalid order days" };
    for (const days of [{ fromDay: "2026-13-45" }, { throughDay: "nope" }, { fromDay: "2026-10-02", throughDay: "2026-10-01" }]) {
      expect(await operations.loadOrders({ page: 1, customer: { kind: "all" }, ...days })).toEqual(err(invalid));
      expect(await operations.loadMixedOrders({ page: 1, customer: { kind: "all" }, ...days })).toEqual(err(invalid));
    }
    for (const days of [{ scheduledFrom: "bad" }, { shippedThroughDay: "bad" }, { unscheduled: true as const, scheduledThrough: "2026-10-01" }])
      expect(await operations.loadMixedOrders({ page: 1, customer: { kind: "all" }, ...days })).toEqual(err(invalid));
    expect(list).not.toHaveBeenCalled();
  });

  test("a single day, the same day twice and general-public filters are accepted", async () => {
    const { list, operations } = listed();
    expect((await operations.loadOrders({ page: 1, customer: { kind: "general_public" }, fromDay: "2026-10-01" })).success).toBe(true);
    expect((await operations.loadOrders({ page: 1, customer: { kind: "all" }, throughDay: "2026-10-01" })).success).toBe(true);
    expect((await operations.loadMixedOrders({ page: 2, customer: { kind: "all" }, scheduledFrom: "2026-10-01", scheduledThrough: "2026-10-01", unscheduled: undefined })).success).toBe(true);
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ customer: "general_public", page: 1 }));
    expect(list).toHaveBeenCalledTimes(3);
  });
});
