import { testBranchId } from "@core/tests/support/test-branch";
import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { orderReviewErrorSchema, orderReviewResponseSchema } from "@shared/contracts/order-review";
import { orderLinkMessageResponseSchema } from "@shared/contracts/order-link-message";
import { createOrderReviewRoutes, type OrderReviewRoutesDependencies } from "@core/src/features/orders/presentation/order-review-routes";
import type { OrderReviewProjection } from "@core/src/features/orders/domain/order-review";
import { buildPendingOrder } from "@core/src/features/orders/domain/order-state-machine";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const orderId = "00000000-0000-4000-8000-000000000001";
const itemId = "00000000-0000-4000-8000-000000000003";
const servers: import("node:http").Server[] = [];

const projection = { status: { openForMessages: true, toReview: false, doubtfulCount: 0, pointCount: 0, entry: "link", hasPreviousReview: false }, doubtful: [], points: [], products: [], removedSinceLastReview: [],
  messageRows: [], moreRows: 0, loaded: { changesThrough: 0, changeIds: [], points: [], itemsRevision: "A".repeat(43) } } as unknown as OrderReviewProjection;
const dependencies = (over: Partial<OrderReviewRoutesDependencies> = {}): OrderReviewRoutesDependencies => ({ load: async () => ok(projection), confirm: async () => { throw new Error("not called"); },
  recordLinkAction: async () => ok(null), loadLinkMessage: async () => { throw new Error("not called"); }, buyerLanguageOf: () => "es", ...over });

async function call(method: "GET" | "POST", path: string, deps: OrderReviewRoutesDependencies, body?: unknown, headers: Record<string, string> = {}) {
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin"), company: { id: "00000000-0000-4000-8000-000000000002", name: "Kira Store", country: "PE" }, user: { id: "seller" } }; next(); });
  app.use("/api/orders", createOrderReviewRoutes(deps));
  const server = app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/orders${path}`, { method, headers: { ...headers, ...body ? { "content-type": "application/json" } : {} }, ...body ? { body: JSON.stringify(body) } : {} });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}
afterEach(() => { for (const server of servers.splice(0)) server.close(); });

const request = { version: 1, id: "00000000-0000-4000-8000-000000000700", origin: "link", linkAction: null, corrections: [{ itemId, quantity: 0 }],
  loaded: { changesThrough: 2, changeIds: [], points: [], itemsRevision: "A".repeat(43) } };

test("answers the review and asks for all rows with ?rows=all", async () => {
  const load = vi.fn(async () => ok(projection));
  const result = await call("GET", `/${orderId}/review?rows=all`, dependencies({ load }));
  expect(result.status).toBe(200);
  expect(orderReviewResponseSchema.safeParse(result.body).success).toBe(true);
  expect(load).toHaveBeenCalledWith({ orderId, allRows: true }, expect.objectContaining({ userId: "seller" }), undefined);
});

test("answers 404 for an unknown order, 503 when persistence fails and 400 for a malformed id", async () => {
  expect((await call("GET", `/${orderId}/review`, dependencies({ load: async () => err({ code: "ORDER_NOT_FOUND" as const, message: "x" }) }))).status).toBe(404);
  expect((await call("GET", `/${orderId}/review`, dependencies({ load: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x" }) }))).status).toBe(503);
  expect((await call("GET", "/nope/review", dependencies())).status).toBe(400);
});

test("answers 409 REVIEW_OUTDATED with the affected items when a mark arrived meanwhile", async () => {
  const confirm = async () => err({ code: "REVIEW_OUTDATED" as const, message: "x", affectedItemIds: [itemId as never], newPoints: 1 });
  const result = await call("POST", `/${orderId}/reviews`, dependencies({ confirm }), request);
  expect(result.status).toBe(409);
  expect(orderReviewErrorSchema.parse(result.body)).toEqual({ code: "REVIEW_OUTDATED", error: expect.any(String), affectedItemIds: [itemId], newPoints: 1 });
});

test.each([
  ["ORDER_CHANGED", 409], ["DELIVERY_LOCKED", 409], ["ORDER_CANCELLED", 409], ["LAST_ITEM", 422], ["INVALID_INPUT", 400], ["ORDER_NOT_FOUND", 404], ["PERSISTENCE_UNAVAILABLE", 503],
] as const)("maps %s to %i", async (code, status) => {
  const result = await call("POST", `/${orderId}/reviews`, dependencies({ confirm: async () => err({ code, message: "x" } as never) }), request);
  expect(result.status).toBe(status);
});

test("answers 400 for a review that is not valid", async () => {
  expect((await call("POST", `/${orderId}/reviews`, dependencies(), { ...request, version: 2 })).status).toBe(400);
});

test("records a link action and answers 204, or 404 for an unknown order", async () => {
  const recordLinkAction = vi.fn(async () => ok(null));
  const body = { version: 1, id: "00000000-0000-4000-8000-000000000800", action: "share" };
  expect((await call("POST", `/${orderId}/link-actions`, dependencies({ recordLinkAction }), body)).status).toBe(204);
  expect(recordLinkAction).toHaveBeenCalledWith({ id: body.id, orderId, action: "share" }, expect.objectContaining({ userId: "seller" }));
  expect((await call("POST", `/${orderId}/link-actions`, dependencies({ recordLinkAction: async () => err({ code: "ORDER_NOT_FOUND" as const, message: "x" }) }), body)).status).toBe(404);
  expect((await call("POST", `/${orderId}/link-actions`, dependencies(), { ...body, action: "print" })).status).toBe(400);
});

const linkUrl = "https://kira.yoyos.lat/checkout/00000000-0000-4000-8000-000000000001";

test("the link message does not need the buyer's number and uses the business's language", async () => {
  const loadLinkMessage = async () => ok({ kind: "ready" as const, number: 1042, url: linkUrl, reviewDue: false });
  const spanish = await call("GET", `/${orderId}/link-message`, dependencies({ loadLinkMessage }));
  expect(spanish.status).toBe(200);
  expect(orderLinkMessageResponseSchema.parse(spanish.body).message).toEqual({ kind: "ready", number: 1042, url: linkUrl, reviewDue: false,
    text: `¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: ${linkUrl}` });
  const portuguese = await call("GET", `/${orderId}/link-message`, dependencies({ loadLinkMessage, buyerLanguageOf: () => "pt" }));
  expect(portuguese.body.message.text).toBe(`Olá! Aqui está o seu pedido #1042 de Kira Store. Revise e confirme aqui: ${linkUrl}`);
});

test("the link message answers the kinds without text, and maps its errors", async () => {
  for (const kind of ["cancelled", "store_link_required"] as const)
    expect((await call("GET", `/${orderId}/link-message`, dependencies({ loadLinkMessage: async () => ok({ kind, number: 1042 }) }))).body).toEqual({ version: 1, message: { kind, number: 1042 } });
  for (const [code, status] of [["ORDER_NOT_FOUND", 404], ["PERSISTENCE_UNAVAILABLE", 503], ["INVALID_STORED_DATA", 503]] as const)
    expect((await call("GET", `/${orderId}/link-message`, dependencies({ loadLinkMessage: async () => err({ code, message: "x" }) }))).status).toBe(status);
  expect((await call("GET", "/nope/link-message", dependencies())).status).toBe(400);
});

test("without the header the removed discounts are told as what happened to the line, in today's shape", async () => {
  const line = (variant: number, quantity: number, talla: string) => ({ itemId, variantId: `00000000-0000-4000-8000-${String(variant).padStart(12, "0")}`, productName: "Polo", variantAttributes: { Talla: talla }, sku: null,
    quantity, unitPrice: { amount: 20, currency: "PEN" }, mentionedPrice: null, position: 0, regularUnitPrice: { amount: 50, currency: "PEN" }, discounts: { promotion: null, manual: null } });
  const change = (seq: number, before: unknown, after: unknown) => ({ id: `00000000-0000-4000-8000-00000000090${seq}`, messageId: "00000000-0000-4000-8000-000000000201", position: 0, seq,
    kind: before && after ? "quantity_changed" : "removed", before, after, decision: { kind: "doubtful", reason: { kind: "discounts_removed" } }, verdict: null, createdAt: new Date("2026-12-23T12:00:00Z") });
  const changes = [change(1, line(101, 1, "M"), null), change(2, line(101, 3, "M"), line(101, 2, "M")), change(3, line(101, 1, "M"), line(102, 1, "L"))];
  const load = async () => ok({ ...projection, doubtful: changes.map((entry) => ({ change: entry, quote: null })) } as unknown as OrderReviewProjection);
  const reasons = (body: { doubtful: { change: { decision: { reason: unknown } } }[] }) => body.doubtful.map(({ change: entry }) => entry.decision.reason);

  const installed = await call("GET", `/${orderId}/review`, dependencies({ load }));
  expect(installed.status).toBe(200);
  expect(reasons(installed.body)).toEqual([{ kind: "removed", product: "Polo" }, { kind: "quantity_set", quantity: 2 }, { kind: "variant_changed", attribute: "Talla", from: "M", to: "L" }]);
  expect(installed.body.doubtful[0].change.before).not.toHaveProperty("discounts");
  expect(installed.body.doubtful[0].change.before).not.toHaveProperty("regularUnitPrice");
  const current = await call("GET", `/${orderId}/review`, dependencies({ load }), undefined, { "x-order-discounts": "1" });
  expect(reasons(current.body)).toEqual(Array(3).fill({ kind: "discounts_removed" }));
});

test("review confirmation answers the transit time only with the dispatch header", async () => {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1042 as never, id: orderId as never, companyId: "00000000-0000-4000-8000-000000000002" as never, sellerId: "seller" as never,
    customer: { kind: "general_public" }, createdAt: new Date("2026-10-31T12:00:00Z"), items: [{ id: itemId as never, variantId: "00000000-0000-4000-8000-000000000103" as never,
      productName: "Polo", variantAttributes: {}, sku: null, quantity: 1, unitPrice: { amount: 35, currency: "PEN" } }] });
  if (!built.success) throw new Error("Invalid test order");
  const order = { ...built.data, deliveryTransitDays: 2 };
  const confirm = async () => ok({ review: { id: request.id as never, origin: "link" as const, correctedItems: 1, confirmedAt: new Date("2026-10-31T13:00:00Z") },
    order, changedMeanwhile: [], total: order.total, stockDue: null } as never);

  expect(await call("POST", `/${orderId}/reviews`, dependencies({ confirm }), request, { "x-delivery-dispatch": "1" })).toMatchObject({ status: 200, body: { order: { deliveryTransitDays: 2 } } });
  const installed = await call("POST", `/${orderId}/reviews`, dependencies({ confirm }), request);
  expect(installed.status).toBe(200);
  expect(installed.body.order).not.toHaveProperty("deliveryTransitDays");
});
