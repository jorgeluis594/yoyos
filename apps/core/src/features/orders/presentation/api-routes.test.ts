import { testBranchId } from "@core/tests/support/test-branch";
import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { orderRoutes } from "@core/src/features/orders/presentation/api-routes";
import { orderDeliveryRoutes } from "@core/src/features/orders/presentation/order-delivery-routes";
import { hasDuplicateJsonKeys } from "@core/src/shared/presentation/json-keys";
import * as orderComposition from "@core/src/features/orders/composition";
import { orders } from "@core/src/features/orders/composition";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { app as fullApp } from "@core/src/app";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { buildPendingOrder } from "@core/src/features/orders/domain/order-state-machine";

const companyId = "00000000-0000-4000-8000-000000000001";
const contactId = "00000000-0000-4000-8000-000000000002";
const servers: import("node:http").Server[] = [];

async function request(path: string, country = "PE", init?: RequestInit) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => {
    response.locals.auth = { permissions: permissionsOf("admin"), features: [], company: { id: companyId, country }, user: { id: "seller" } };
    next();
  });
  app.use("/api/orders", orderDeliveryRoutes);
  app.use("/api/orders", orderRoutes);
  const server = app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/orders${path}`, init);
  return { status: response.status, body: await response.json() };
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

test("order API validates filters before reading orders", async () => {
  const list = vi.spyOn(orders, "list");
  expect(await request(`/?customer=all&contactId=${contactId}`)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await request("/?page=1&page=2")).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(list).not.toHaveBeenCalled();
});

test("order API maps a validated customer and UTC interval to the existing list operation", async () => {
  const list = vi.spyOn(orders, "list").mockResolvedValue({ success: true, data: { items: [], page: 2, pageSize: 20, total: 0 } });
  const response = await request(`/?page=2&customer=general_public&completedFrom=2026-09-28T05%3A00%3A00.000Z&completedBefore=2026-09-29T05%3A00%3A00.000Z`, "CL");
  expect(response).toMatchObject({ status: 200, body: { page: 2, items: [] } });
  expect(list).toHaveBeenCalledWith({ page: 2, customer: { kind: "general_public" },
    completedFrom: new Date("2026-09-28T05:00:00.000Z"), completedBefore: new Date("2026-09-29T05:00:00.000Z") });
});

const saleScope = ["00000000-0000-4000-8000-000000000009" as WarehouseId];

test("order API takes company and seller from access and identifies rejected stock", async () => {
  const create = vi.spyOn(orders, "registerImmediateSale").mockResolvedValue({ success: false,
    error: { code: "INSUFFICIENT_STOCK", message: "No stock", variantId: contactId } });
  const pending = vi.spyOn(orderComposition, "createConfiguredOrder").mockResolvedValue({ success: false,
    error: { code: "ORDER_ALREADY_EXISTS", message: "Exists" } });
  const input = { id: "00000000-0000-4000-8000-000000000003",
    items: [{ variantId: contactId, quantity: 2 }] };
  expect(await request("/", "PE", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...input, sellerId: "intruder" }) }))
    .toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  const response = await request("/", "PE", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, payment: { method: "digital_wallet" }, delivery: { method: "handover" } }) });
  expect(response).toMatchObject({ status: 409, body: { code: "INSUFFICIENT_STOCK",
    issues: [{ field: "items", variantId: contactId }] } });
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith({ ...input, pricing: "automatic_discounts", source: "installed_app", place: { kind: "person", branchId: null, permissions: permissionsOf("admin"), features: [] } }, { companyId, userId: "seller" });
  expect(pending).not.toHaveBeenCalled();
  expect(await request("/", "PE", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }))
    .toMatchObject({ status: 409, body: { code: "ORDER_ALREADY_EXISTS" } });
  expect(pending).toHaveBeenCalledWith({ ...input, pricing: "automatic_discounts", source: "installed_app", payments: undefined, delivery: undefined, deliverImmediately: undefined, place: { kind: "person", branchId: null, permissions: permissionsOf("admin"), features: [] } }, { companyId, userId: "seller" });
  expect(create).toHaveBeenCalledOnce();
  expect(await request("/", "PE", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input, payment: { method: "digital_wallet" } }) }))
    .toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(pending).toHaveBeenCalledOnce();
});

test("JSON key validation scopes keys to each object and decodes escaped names", () => {
  expect(hasDuplicateJsonKeys('{"id":1,"items":[{"id":2},{"id":3}]}')).toBe(false);
  expect(hasDuplicateJsonKeys('{"id":1,"\\u0069d":2}')).toBe(true);
  expect(hasDuplicateJsonKeys('{"items":[{"quantity":1,"quantity":2}]}')).toBe(true);
});

test("delivery HTTP rejects client authority and maps disabled or locked delivery", async () => {
  const set = vi.spyOn(orders, "setDelivery").mockResolvedValue({ success: false, error: { code: "DELIVERY_METHOD_DISABLED", message: "Disabled" } });
  const body = { delivery: { method: "store", recipient: { name: "Recipient", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } };
  const put = (input: unknown): RequestInit => ({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  for (const extra of [{ cost: 0 }, { companyId: "other" }, { recordedBy: { kind: "buyer" } }]) {
    expect(await request(`/${contactId}/delivery`, "PE", put({ ...body, ...extra }))).toMatchObject({ status: 400 });
  }
  for (const extra of [{ recordedBy: { kind: "seller", userId: "other" } }, { pickupPoint: { name: "Fake", address: "Fake", instructions: null } }]) {
    expect(await request(`/${contactId}/delivery`, "PE", put({ ...body, delivery: { ...body.delivery, ...extra } }))).toMatchObject({ status: 400 });
  }
  for (const obsoleteCharge of [true, false]) {
    expect(await request(`/${contactId}/delivery`, "PE", put({ delivery: body.delivery, obsoleteCharge }))).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  }
  expect(set).not.toHaveBeenCalled();
  expect(await request(`/${contactId}/delivery`, "PE", put(body))).toMatchObject({ status: 422, body: { code: "DELIVERY_METHOD_DISABLED" } });
  expect(set).toHaveBeenCalledWith({ orderId: contactId, change: { kind: "replace", selection: body.delivery, expectedPrice: body.expectedPrice },
    dispatch: { kind: "unstated" } }, { companyId, userId: "seller" });
  set.mockResolvedValueOnce({ success: false, error: { code: "DELIVERY_LOCKED", message: "Locked" } });
  expect(await request(`/${contactId}/delivery`, "PE", put(body))).toMatchObject({ status: 409, body: { code: "DELIVERY_LOCKED" } });
});

test("order JSON errors preserve no-store before authentication", async () => {
  const server = fullApp.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const base = `http://127.0.0.1:${address.port}/api/orders`;
  for (const [body, status] of [['{"id":1,"id":2}', 400], ["{", 400], [JSON.stringify({ value: "x".repeat(103_000) }), 413]] as const) {
    const response = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).code).toBe(status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_INPUT");
  }
});


test("mixed order API validates and forwards search and work filters", async () => {
  const list = vi.spyOn(orders, "listAggregates").mockResolvedValue({ success: true, data: { items: [], page: 1, pageSize: 20, total: 0 } });
  expect(await request("/mixed?view=invalid")).toMatchObject({ status: 400 });
  expect(await request(`/mixed?search=${"a".repeat(121)}`)).toMatchObject({ status: 400 });
  expect(list).not.toHaveBeenCalled();
  expect(await request("/mixed?search=%231005&view=unpaid")).toMatchObject({ status: 200 });
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ search: "#1005", view: "unpaid" }),
    expect.objectContaining({ companyId }));
});

test("rated assignment errors preserve public price metadata and distinguish storage failures", async () => {
  const id = "00000000-0000-4000-8000-000000000003";
  const input = { delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } },
    expectedPrice: { amount: 0, currency: "PEN" } };
  const set = vi.spyOn(orders, "setDelivery");
  for (const [error, status] of [[{ code: "TOTAL_CHANGED", currentPrice: { amount: 8, currency: "PEN" }, message: "private price" }, 409],
    [{ code: "RATE_UNAVAILABLE", message: "private tenant detail" }, 422], [{ code: "SERVICE_UNAVAILABLE", message: "private SQL detail" }, 503],
    [{ code: "INTERNAL_ERROR", message: "private stored data" }, 500], [{ code: "INVALID_DISTRICT", message: "private district" }, 422]] as const) {
    set.mockResolvedValueOnce({ success: false, error });
    const response = await request(`/${id}/delivery`, "PE", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    expect(response.status).toBe(status);
    expect(response.body.code).toBe(error.code);
    expect(JSON.stringify(response.body)).not.toContain("private");
    if (error.code === "TOTAL_CHANGED") expect(response.body.currentPrice).toEqual(error.currentPrice);
  }
});


test("creation API rejects obsolete delivery choices without dispatching a save", async () => {
  const create = vi.spyOn(orderComposition, "createConfiguredOrder");
  const immediate = vi.spyOn(orders, "registerImmediateSale");
  for (const obsoleteCharge of [true, false]) {
    const body = { id: "00000000-0000-4000-8000-000000000003", items: [{ variantId: contactId, quantity: 1 }],
      delivery: { delivery: { method: "store", recipient: { name: "Recipient", phone: "999", identity: { kind: "absent" } } }, obsoleteCharge } };
    expect(await request("/", "PE", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  }
  expect(create).not.toHaveBeenCalled();
  expect(immediate).not.toHaveBeenCalled();
});

test("rejects more than 100 variant ids in the catalog query", async () => {
  const search = vi.spyOn(orders, "searchProducts");
  const ids = (count: number) => Array.from({ length: count }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`).join(",");
  expect(await request(`/catalog?variantIds=${ids(101)}`)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(search).not.toHaveBeenCalled();
});

test("accepts exactly 100 variant ids in the catalog query", async () => {
  vi.spyOn(orders, "readSaleScope").mockResolvedValue({ success: true, data: saleScope });
  const search = vi.spyOn(orders, "searchProducts").mockResolvedValue({ success: true, data: [] });
  const ids = Array.from({ length: 100 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  expect(await request(`/catalog?variantIds=${ids.join(",")}`)).toMatchObject({ status: 200, body: [] });
  expect(search).toHaveBeenCalledWith(saleScope, "", ids, { inStock: false });
});

test("passes the in-stock flag to the catalog search and rejects other values", async () => {
  vi.spyOn(orders, "readSaleScope").mockResolvedValue({ success: true, data: saleScope });
  const search = vi.spyOn(orders, "searchProducts").mockResolvedValue({ success: true, data: [] });
  expect(await request("/catalog?search=pr&inStock=true")).toMatchObject({ status: 200, body: [] });
  expect(search).toHaveBeenLastCalledWith(saleScope, "pr", undefined, { inStock: true });
  expect(await request("/catalog?search=pr")).toMatchObject({ status: 200 });
  expect(search).toHaveBeenLastCalledWith(saleScope, "pr", undefined, { inStock: false });
  expect(await request("/catalog?inStock=false")).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await request(`/catalog?variantIds=${"00000000-0000-4000-8000-000000000001"}&inStock=true`)).toMatchObject({ status: 400 });
});

test("the catalog of a saved order reads its warehouse, and never takes a branch with it", async () => {
  const orderId = "00000000-0000-4000-8000-000000000009";
  const read = vi.spyOn(orders, "readOrderStockScope").mockResolvedValue({ success: true, data: saleScope });
  const sale = vi.spyOn(orders, "readSaleScope");
  const search = vi.spyOn(orders, "searchProducts").mockResolvedValue({ success: true, data: [] });
  expect(await request(`/catalog?orderId=${orderId}`)).toMatchObject({ status: 200 });
  expect(read).toHaveBeenCalledWith(orderId, { companyId, userId: "seller" });
  expect(search).toHaveBeenCalledWith(saleScope, "", undefined, { inStock: false });
  expect(sale).not.toHaveBeenCalled();
  expect(await request(`/catalog?orderId=${orderId}&branchId=${orderId}`)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await request(`/catalog?variantIds=${orderId}&orderId=${orderId}&branchId=${orderId}`)).toMatchObject({ status: 400 });
  read.mockResolvedValue({ success: false, error: { code: "ORDER_NOT_FOUND", message: "Order not found" } });
  expect(await request(`/catalog?orderId=${orderId}`)).toMatchObject({ status: 404, body: { code: "ORDER_NOT_FOUND" } });
});

test("answers 409 PAYMENT_EXCEEDS_BALANCE with the pending balance", async () => {
  vi.spyOn(orders, "registerPayment").mockResolvedValue({ success: false,
    error: { code: "PAYMENT_EXCEEDS_BALANCE", message: "private detail", balanceDue: { amount: 60, currency: "PEN" } } });
  const response = await request("/00000000-0000-4000-8000-000000000003/payments", "PE", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ paymentId: "00000000-0000-4000-8000-000000000004", amount: { amount: 999, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false }) });
  expect(response).toEqual({ status: 409, body: { code: "PAYMENT_EXCEEDS_BALANCE", error: "Payment exceeds the pending balance", balanceDue: { amount: 60, currency: "PEN" } } });
});

test("GET /variant-prices answers sale price and tiers of the found variants", async () => {
  const variantId = "00000000-0000-4000-8000-0000000000aa";
  const pricing = vi.spyOn(orders, "findSalePrices").mockResolvedValue({ success: true, data: [{ variantId: variantId as never, promotions: [], salePrice: { amount: 10, currency: "PEN" }, volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] }] });
  expect(await request(`/variant-prices?variantIds=${variantId}`)).toEqual({ status: 200, body: [{ variantId, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" } }] }] });
  expect(pricing).toHaveBeenCalledWith([variantId]);
});

test("GET /variant-prices rejects missing, repeated, malformed and more than 100 ids", async () => {
  const pricing = vi.spyOn(orders, "findSalePrices");
  const one = "00000000-0000-4000-8000-0000000000aa";
  const many = Array.from({ length: 101 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`).join(",");
  for (const query of ["", `?variantIds=${one},${one}`, "?variantIds=nope", `?variantIds=${many}`]) expect(await request(`/variant-prices${query}`)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(pricing).not.toHaveBeenCalled();
});

test("GET /variant-prices answers 503 when pricing cannot be read", async () => {
  vi.spyOn(orders, "findSalePrices").mockResolvedValue({ success: false, error: { code: "INVALID_STORED_DATA", message: "x" } });
  expect(await request("/variant-prices?variantIds=00000000-0000-4000-8000-0000000000aa")).toMatchObject({ status: 503, body: { code: "SERVICE_UNAVAILABLE" } });
});

test("wallet candidates route lists the candidates as the contract and maps a missing order to 404", async () => {
  const orderId = "00000000-0000-4000-8000-000000000010";
  const paymentId = "00000000-0000-4000-8000-000000000011";
  const walletId = "00000000-0000-4000-8000-000000000012";
  const list = vi.spyOn(orders, "listWalletCandidates")
    .mockResolvedValueOnce({ success: true, data: [{ id: walletId as never, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe", code: "482",
      occurredAt: new Date("2026-12-07T10:42:00Z") }] })
    .mockResolvedValueOnce({ success: false, error: { code: "ORDER_NOT_FOUND", message: "missing" } });
  expect(await request(`/${orderId}/payments/${paymentId}/wallet-candidates`)).toEqual({ status: 200, body: { candidates: [{ id: walletId, provider: "yape",
    amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe", code: "482", occurredAt: "2026-12-07T10:42:00.000Z" }] } });
  expect(await request(`/${orderId}/payments/${paymentId}/wallet-candidates`)).toMatchObject({ status: 404, body: { code: "ORDER_NOT_FOUND" } });
  expect(await request(`/${orderId}/payments/not-a-uuid/wallet-candidates`)).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(list).toHaveBeenCalledTimes(2);
});

test("wallet match route validates the body and maps an unavailable read payment to 409", async () => {
  const orderId = "00000000-0000-4000-8000-000000000010";
  const paymentId = "00000000-0000-4000-8000-000000000011";
  const confirm = vi.spyOn(orders, "confirmWithWalletPayment").mockResolvedValue({ success: false, error: { code: "WALLET_PAYMENT_UNAVAILABLE", message: "used" } });
  const send = (body: unknown, contentType = "application/json") => request(`/${orderId}/payments/${paymentId}/wallet-match`, "PE", { method: "POST", headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body) });
  expect(await send({ walletPaymentId: "x" })).toMatchObject({ status: 400, body: { code: "INVALID_INPUT" } });
  expect(await send({ walletPaymentId: "00000000-0000-4000-8000-000000000012", extra: 1 })).toMatchObject({ status: 400 });
  expect(await send("walletPaymentId", "text/plain")).toMatchObject({ status: 415 });
  expect(confirm).not.toHaveBeenCalled();
  expect(await send({ walletPaymentId: "00000000-0000-4000-8000-000000000012" })).toMatchObject({ status: 409, body: { code: "WALLET_PAYMENT_UNAVAILABLE" } });
  expect(confirm).toHaveBeenCalledWith({ orderId, paymentId, walletPaymentId: "00000000-0000-4000-8000-000000000012" }, expect.objectContaining({ userId: "seller" }));
});

test("wallet match answers the transit time only with the dispatch header", async () => {
  const id = "00000000-0000-4000-8000-000000000003";
  const built = buildPendingOrder({ branchId: testBranchId, number: 1042 as never, id: id as never, companyId: companyId as never, sellerId: "seller" as never,
    customer: { kind: "general_public" }, createdAt: new Date("2026-10-31T12:00:00Z"), items: [{ id: "00000000-0000-4000-8000-000000000005" as never, variantId: contactId as never,
      productName: "Polo", variantAttributes: {}, sku: null, quantity: 1, unitPrice: { amount: 35, currency: "PEN" } }] });
  if (!built.success) throw new Error("Invalid test order");
  vi.spyOn(orders, "confirmWithWalletPayment").mockResolvedValue({ success: true, data: { order: { ...built.data, deliveryTransitDays: 2 }, stockDue: null, outcome: null } as never });
  const post = (headers: Record<string, string> = {}) => request(`/${id}/payments/00000000-0000-4000-8000-000000000004/wallet-match`, "PE", { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ walletPaymentId: "00000000-0000-4000-8000-000000000006" }) });

  expect(await post({ "x-delivery-dispatch": "1" })).toMatchObject({ status: 200, body: { order: { deliveryTransitDays: 2 } } });
  const installed = await post();
  expect(installed.status).toBe(200);
  expect(installed.body.order).not.toHaveProperty("deliveryTransitDays");
});
