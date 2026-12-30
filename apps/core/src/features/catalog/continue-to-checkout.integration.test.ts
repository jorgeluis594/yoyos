import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { RouterContextProvider, type LoaderFunctionArgs } from "react-router";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { app } from "@core/src/app";
import { loader as catalogLoader } from "@core/app/routes/catalog";
import { action as checkoutAction, loader as checkoutLoader } from "@core/app/routes/checkout";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { catalogCart } from "@core/src/features/catalog/cart-composition";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { catalogStorefront } from "@core/src/features/catalog/composition";
import type { PublishedStorefront } from "@core/src/features/catalog/application/resolve-storefront";
import { action as cartAction, loader as cartLoader } from "@core/app/routes/catalog-cart";
import { brandHostCompanyContext } from "@core/app/brand-host-context";
import { requestHostContext } from "@core/app/request-host-context";
import { storefrontContext } from "@core/app/storefront-context";
import { storefrontMiddleware } from "@core/app/middleware/storefront";
import { orders } from "@core/src/features/orders/composition";
import { restoreCancelledStock } from "@core/src/composition/event-handlers";
import { parseBuyer } from "@core/src/features/orders/domain/checkout";
import { createTestCompanyWithSeller, deleteTestSeller, testSellerOf } from "@core/tests/support/test-seller";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CartQuantity } from "@core/src/features/orders/domain/catalog-order";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import { findOrderAggregate } from "@core/src/features/orders/infrastructure/order-repository";
import { catalogProductRepository } from "@core/tests/support/main-stock";

// The read of the sellable variants is real; the hook lets a test change the store right after it, like a concurrent seller would.
const afterSellableRead = vi.hoisted(() => ({ run: undefined as (() => Promise<void>) | undefined }));
vi.mock("@core/src/features/products/infrastructure/order-stock", async (importOriginal) => {
  const original = await importOriginal<typeof import("@core/src/features/products/infrastructure/order-stock")>();
  return { ...original, findOfferedVariants: async (...args: Parameters<typeof original.findOfferedVariants>) => {
    const found = await original.findOfferedVariants(...args);
    const hook = afterSellableRead.run;
    afterSellableRead.run = undefined;
    await hook?.();
    return found;
  } };
});

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Catalog test server did not bind");
const port = address.port;
const cleanups: (() => Promise<void>)[] = [];
afterEach(() => { vi.restoreAllMocks(); afterSellableRead.run = undefined; });
afterAll(async () => { for (const cleanup of cleanups) await cleanup(); await new Promise((resolve) => server.close(resolve)); });

/** The buyer payment view on the company's brand host, with the `Host` header chosen by the test. */
function buyerPayment(host: string, orderId: string) {
  return new Promise<number>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: `/api/buyer/orders/${orderId}/payment`, headers: { host: `${host}:${port}` } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
    req.on("error", reject);
    req.end();
  });
}
const subdomainOf = (companyId: string) => `s${companyId.replaceAll("-", "").slice(0, 20)}` as CatalogSubdomain;
/** What the brand host middleware resolves for a published company, as the cart compositions receive it. */
async function storefrontOf(companyId: CompanyId): Promise<PublishedStorefront> {
  const resolved = await catalogStorefront.resolve({ kind: "store", subdomain: subdomainOf(companyId) });
  if (!resolved.success || resolved.data.kind !== "published") throw new Error("Company is not published");
  return resolved.data;
}
/** The request context the storefront middleware builds for the cart route of a company's brand host. */
async function cartContext(companyId: CompanyId) {
  const context = new RouterContextProvider();
  context.set(requestHostContext, `${subdomainOf(companyId)}.localhost`);
  await storefrontMiddleware({ request: new Request("http://localhost/carrito"), params: {}, context } as never, async () => new Response());
  return context;
}
function hostContext(companyId: CompanyId) {
  const context = new RouterContextProvider();
  context.set(brandHostCompanyContext, companyId);
  return context;
}
const cartRequest = (body: unknown) => new Request("http://localhost/carrito", { method: "POST", body: JSON.stringify(body) });

async function store(published = true, volumePrices?: readonly Readonly<{ minQuantity: number; unitPrice: number }>[]) {
  const companyId = (process.env.FORCE40 ? `40${randomUUID().slice(2)}` : randomUUID()) as CompanyId;
  const productId = randomUUID();
  const [black, beige] = [randomUUID(), randomUUID()] as VariantId[];
  await withTenantIsolation(companyId, async () => {
    await createTestCompanyWithSeller({ data: { id: companyId, name: "Moda Lucía", country: "PE", catalogPublished: published, catalogSubdomain: subdomainOf(companyId) } });
    await seedProduct({ id: productId, name: "Polo básico", qrCode: productId, variants: ([[black, "Negro", 3n], [beige, "Beige", 1n]] as const).map(([variantId, color, stock]) => ({
      id: variantId, attributes: { Talla: "M", Color: color }, sku: `SKU-${variantId}`, salePrice: 45, purchasePrice: 20, qrCode: variantId, stock, volumePrices: variantId === black ? volumePrices : undefined })) });
  });
  cleanups.push(() => withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany();
    await prisma.orderBuyer.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.productPromotion.deleteMany();
    await deleteSeededProducts();
    await prisma.customer.deleteMany();
    await deleteTestSeller();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  }));
  return { companyId, productId, black, beige };
}
const nextNumber = async (companyId: CompanyId) =>
  (await withTenantIsolation(companyId, async () => await prisma.company.findUniqueOrThrow({ where: { id: companyId } }))).nextOrderNumber;
const line = (variantId: VariantId, quantity: number) => ({ variantId, quantity: quantity as CartQuantity });

test("two simultaneous Continuar with the same id create one order and consume one number", async () => {
  const { companyId, black } = await store();
  const before = await nextNumber(companyId);
  const input = { orderId: randomUUID() as OrderId, lines: [line(black, 3)] };
  const [first, second] = await Promise.all([catalogCart.continueToCheckout(input, await storefrontOf(companyId)), catalogCart.continueToCheckout(input, await storefrontOf(companyId))]);
  expect(first).toMatchObject({ success: true, data: { id: input.orderId, number: Number(before), fromCatalog: true, sellerId: null } });
  expect(second).toEqual(first);
  expect(await nextNumber(companyId)).toBe(before + 1n);
  const stored = await withTenantIsolation(companyId, async () => await prisma.order.findMany({ include: { items: true } }));
  expect(stored).toMatchObject([{ id: input.orderId, fromCatalog: true, sellerId: null, checkoutConfirmedAt: null, items: [{ quantity: 3n }] }]);
  expect(stored[0].checkoutEnabledAt).toBeInstanceOf(Date);
});

test("a catalog order keeps the combination in option order, not alphabetical, after reading it back", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId))).toMatchObject({ success: true });
  await withTenantIsolation(companyId, async () => {
    const [stored] = await prisma.$queryRaw<{ attributes: string }[]>`SELECT "variantAttributes"::text AS attributes FROM "OrderItem"`;
    expect(Object.entries(JSON.parse(stored.attributes))).toEqual([["Talla", "M"], ["Color", "Negro"]]);
    const read = await findOrderAggregate(orderId, companyId);
    expect(read.success && read.data?.items.map((item) => Object.entries(item.variantAttributes))).toEqual([[["Talla", "M"], ["Color", "Negro"]]]);
  });
});

test("a rejected cart allocates no number", async () => {
  const { companyId, black, beige } = await store();
  const before = await nextNumber(companyId);
  expect(await catalogCart.continueToCheckout({ orderId: randomUUID() as OrderId, lines: [line(black, 1), line(beige, 2)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: false, error: { code: "LINES_UNAVAILABLE", issues: [{ variantId: beige, reason: "insufficient", available: 1 }] } });
  expect(await nextNumber(companyId)).toBe(before);
  expect(await withTenantIsolation(companyId, async () => await prisma.order.count())).toBe(0);
});

test("an id already used by another company is rejected without revealing the order", async () => {
  const first = await store();
  const second = await store();
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(first.black, 1)] }, await storefrontOf(first.companyId))).toMatchObject({ success: true });
  const before = await nextNumber(second.companyId);
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(second.black, 1)] }, await storefrontOf(second.companyId)))
    .toEqual({ success: false, error: { code: "ORDER_ID_CONFLICT", message: expect.any(String) } });
  expect(await nextNumber(second.companyId)).toBe(before);
});

test("an unpublished catalog resolves unavailable, so refresh, Continuar and check_order answer CATALOG_UNAVAILABLE as JSON", async () => {
  const hidden = await store(false);
  const context = await cartContext(hidden.companyId);
  expect(context.get(storefrontContext)).toEqual({ kind: "unavailable" });
  const orderId = randomUUID();
  expect(await cartLoader({ request: new Request(`http://localhost/carrito?v=${hidden.black}`), context } as never)).toMatchObject({ data: { code: "CATALOG_UNAVAILABLE" }, init: { status: 404 } });
  expect(await cartAction({ request: cartRequest({ intent: "continue", orderId, lines: [{ variantId: hidden.black, quantity: 1 }] }), context } as never))
    .toMatchObject({ data: { code: "CATALOG_UNAVAILABLE" }, init: { status: 409 } });
  expect(await cartAction({ request: cartRequest({ intent: "check_order", orderId }), context } as never)).toMatchObject({ data: { code: "CATALOG_UNAVAILABLE" }, init: { status: 409 } });
  expect(await withTenantIsolation(hidden.companyId, async () => await prisma.order.count())).toBe(0);
});

test("the cart refresh never exposes SKU, cost or stock", async () => {
  const open = await store();
  const refreshed = await catalogCart.refresh(await storefrontOf(open.companyId), [open.black, open.beige, randomUUID() as VariantId]);
  expect(refreshed).toMatchObject({ success: true, data: { freeDelivery: null, variants: expect.arrayContaining([
    { variantId: open.black, productId: expect.any(String), productName: "Polo básico", attributes: { Talla: "M", Color: "Negro" },
      price: { amount: 45, currency: "PEN" }, maxQuantity: 3, imageUrl: null, volumePrices: [], promotions: [] }]) } });
  expect(JSON.stringify(refreshed)).not.toMatch(/SKU-|purchasePrice|"stock"|"sku"/);
});

test("Continuar on Fantasio's host with another company's variants creates no order", async () => {
  const mine = await store();
  const other = await store();
  const context = await cartContext(mine.companyId);
  const response = await cartAction({ request: cartRequest({ intent: "continue", orderId: randomUUID(), lines: [{ variantId: other.black, quantity: 1 }] }), context } as never);
  expect(response).toMatchObject({ data: { code: "LINES_UNAVAILABLE" }, init: { status: 409 } });
  expect(await withTenantIsolation(mine.companyId, async () => await prisma.order.count())).toBe(0);
  expect(await withTenantIsolation(other.companyId, async () => await prisma.order.count())).toBe(0);
});

test("check_order answers confirmed only for this store's confirmed order", async () => {
  const mine = await store();
  const other = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(mine.black, 1)] }, await storefrontOf(mine.companyId));
  if (!created.success) throw new Error(created.error.code);
  const check = async (companyId: CompanyId) => cartAction({ request: cartRequest({ intent: "check_order", orderId }), context: await cartContext(companyId) } as never);
  expect(await check(mine.companyId)).toMatchObject({ data: { order: "not_confirmed" }, init: { status: 200 } });
  const buyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
  if (!buyer.success) throw new Error(buyer.error.code);
  expect(await orders.confirmCheckout({ buyer: buyer.data, expectedTotal: created.data.total }, { companyId: mine.companyId, orderId })).toMatchObject({ success: true });
  expect(await check(mine.companyId)).toMatchObject({ data: { order: "confirmed" } });
  expect(await check(other.companyId)).toMatchObject({ data: { order: "not_confirmed" } });
});

test("confirming company A's order on company B's published host goes through the middleware and answers «no disponible»", async () => {
  const mine = await store();
  const other = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(mine.black, 1)] }, await storefrontOf(mine.companyId));
  if (!created.success) throw new Error(created.error.code);
  const context = new RouterContextProvider();
  context.set(requestHostContext, `${subdomainOf(other.companyId)}.localhost`);
  const params = { orderId };
  const form = new URLSearchParams({ name: "Ana", phone: "+51987654321", expectedTotal: JSON.stringify(created.data.total), delivery: JSON.stringify({ kind: "keep" }) });
  const request = new Request(`http://localhost/checkout/${orderId}`, { method: "POST", body: form });
  const answered = await storefrontMiddleware({ request, params, context } as never, async () => checkoutAction({ request, params, context } as never) as never);
  expect(answered).toMatchObject({ data: { unavailable: true }, init: { status: 404 } });
  // The page reads the order under the host's company: another company's order and an unknown id are the same «Enlace no disponible».
  for (const id of [orderId, randomUUID(), "not-a-uuid"]) {
    const read = await checkoutLoader({ params: { orderId: id }, context: hostContext(other.companyId), request } as unknown as LoaderFunctionArgs).catch((error) => error);
    expect(read).toMatchObject({ status: 404 });
    expect(await read.text()).toBe("Enlace no disponible");
  }
  const check = await cartAction({ request: cartRequest({ intent: "check_order", orderId }), context: await cartContext(mine.companyId) } as never);
  expect(check).toMatchObject({ data: { order: "not_confirmed" } });
});

test("Continuar answers the full checkout URL on the store's brand host", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID();
  const response = await cartAction({ request: cartRequest({ intent: "continue", orderId, lines: [{ variantId: black, quantity: 1 }] }), context: await cartContext(companyId) } as never);
  expect(response).toMatchObject({ data: { checkoutUrl: `http://${subdomainOf(companyId)}.localhost:3000/checkout/${orderId}` }, init: { status: 200 } });
});

test("buyer payment routes reject an unconfirmed catalog order, and the seller sees it only after confirmation", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 2)] }, await storefrontOf(companyId));
  if (!created.success) throw new Error(created.error.code);
  expect(await buyerPayment(`${subdomainOf(companyId)}.localhost`, orderId)).toBe(404);
  const seller = { companyId, userId: randomUUID() as UserId };
  const listed = () => withTenantIsolation(companyId, () => orders.listAggregates({ page: 1, customer: { kind: "all" } }, seller));
  expect(await listed()).toMatchObject({ success: true, data: { items: [] } });
  const buyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
  if (!buyer.success) throw new Error(buyer.error.code);
  expect(await orders.confirmCheckout({ buyer: buyer.data, expectedTotal: created.data.total }, { companyId, orderId }))
    .toMatchObject({ success: true });
  expect(await listed()).toMatchObject({ success: true, data: { items: [{ id: orderId, fromCatalog: true, sellerId: null }] } });
  expect(await buyerPayment(`${subdomainOf(companyId)}.localhost`, orderId)).toBe(200);
});

test("Continuar takes the current price and the checkout keeps working after the catalog is hidden", async () => {
  const { companyId, black } = await store();
  await withTenantIsolation(companyId, async () => await prisma.productVariant.update({ where: { id: black }, data: { salePrice: 50 } }));
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 2)] }, await storefrontOf(companyId));
  expect(created).toMatchObject({ success: true, data: { total: { amount: 100, currency: "PEN" } } });
  if (!created.success) return;
  await withTenantIsolation(companyId, async () => await prisma.company.update({ where: { id: companyId }, data: { catalogPublished: false } }));
  expect(await orders.getCheckout({ companyId, orderId })).toMatchObject({ success: true, data: { checkout: { number: created.data.number } } });
  const buyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
  if (!buyer.success) throw new Error(buyer.error.code);
  expect(await orders.confirmCheckout({ buyer: buyer.data, expectedTotal: created.data.total }, { companyId, orderId })).toMatchObject({ success: true });
});

test("a buyer whose store appearance cannot be read browses in Clásico without logo, adds to the cart and continues to the checkout", async () => {
  const { companyId, black } = await store();
  vi.spyOn(storeAppearance, "getPublic").mockRejectedValue(new Error("appearance down"));
  const catalog = await catalogLoader({ params: {}, context: await cartContext(companyId), request: new Request(`http://${subdomainOf(companyId)}.localhost/`) } as unknown as LoaderFunctionArgs);
  expect(catalog).toMatchObject({ data: { storeName: "Moda Lucía", appearance: { logoUrl: null, theme: "classic" }, items: [{ name: "Polo básico" }] } });

  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId));
  expect(created).toMatchObject({ success: true, data: { id: orderId, fromCatalog: true } });

  const checkout = await checkoutLoader({ params: { orderId }, context: hostContext(companyId), request: new Request(`http://localhost/checkout/${orderId}`) } as unknown as LoaderFunctionArgs);
  if (!created.success) return;
  expect(checkout).toMatchObject({ data: { checkout: { number: created.data.number, companyName: "Moda Lucía", items: [{ productName: "Polo básico", quantity: 1 }] }, appearance: null } });
});

test("the cart refresh and the product page carry tiers, the catalog list does not", async () => {
  const { companyId, productId, black, beige } = await store(true, [{ minQuantity: 10, unitPrice: 40 }, { minQuantity: 50, unitPrice: 35.5 }]);
  const refreshed = await catalogCart.refresh(await storefrontOf(companyId), [black]);
  expect(refreshed).toMatchObject({ success: true, data: { variants: [{ variantId: black, price: { amount: 45, currency: "PEN" },
    volumePrices: [{ minQuantity: 10, unitPrice: { amount: 40, currency: "PEN" } }, { minQuantity: 50, unitPrice: { amount: 35.5, currency: "PEN" } }] }] } });
  const catalog = await catalogLoader({ params: {}, context: await cartContext(companyId), request: new Request(`http://${subdomainOf(companyId)}.localhost/`) } as unknown as LoaderFunctionArgs);
  // 40 counts only as a whole value (number, price string or label), never as part of an id or a time.
  expect(JSON.stringify(catalog)).not.toMatch(/volumePrices|tramo|por volumen|35\.5|(?<![\w.-]|\d:)40(\.00?)?(?![\w-]|:\d|\.\d)/);
  const product = await withTenantIsolation(companyId, async () => await catalogProductRepository.find(productId as ProductId, "PEN"));
  expect(product.success && Object.fromEntries(product.data!.variants.map(({ id, volumePrices }) => [id, volumePrices]))).toEqual({
    [black]: [{ minQuantity: 10, unitPrice: 40 }, { minQuantity: 50, unitPrice: 35.5 }], [beige]: [] });
});

test("Continuar with a deactivated variant marks the line unavailable and creates no order", async () => {
  const { companyId, black, beige } = await store();
  await withTenantIsolation(companyId, async () => await prisma.productVariant.update({ where: { id: beige }, data: { status: "inactive" } }));
  const before = await nextNumber(companyId);
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1), line(beige, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: false, error: { code: "LINES_UNAVAILABLE", issues: [{ variantId: beige, reason: "unavailable" }] } });
  expect(await nextNumber(companyId)).toBe(before);
  expect(await withTenantIsolation(companyId, async () => await prisma.order.count({ where: { id: orderId } }))).toBe(0);
  const refreshed = await catalogCart.refresh(await storefrontOf(companyId), [black, beige]);
  expect(refreshed.success && refreshed.data.variants.map(({ variantId }) => variantId)).toEqual([black]);
});

const hide = (companyId: CompanyId, variantId: VariantId) => withTenantIsolation(companyId, async () => {
  const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
  await prisma.product.update({ where: { id: variant.productId }, data: { hidden: true } });
});

test("cart refresh marks a hidden line unavailable", async () => {
  const { companyId, black } = await store();
  await hide(companyId, black);
  const refreshed = await catalogCart.refresh(await storefrontOf(companyId), [black]);
  expect(refreshed).toEqual({ success: true, data: { variants: [], freeDelivery: null } });
});

test("Continuar with a hidden line creates no order", async () => {
  const { companyId, black } = await store();
  await hide(companyId, black);
  const before = await nextNumber(companyId);
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: false, error: { code: "LINES_UNAVAILABLE", issues: [{ variantId: black, reason: "unavailable" }] } });
  expect(await nextNumber(companyId)).toBe(before);
  expect(await withTenantIsolation(companyId, async () => await prisma.order.count({ where: { id: orderId } }))).toBe(0);
});

test("removing the hidden line lets Continuar create the order with the remaining one", async () => {
  const { companyId, black } = await store();
  const other = randomUUID() as VariantId;
  await withTenantIsolation(companyId, async () => await seedProduct({ name: "Casaca jean", hidden: true, variants: [{ id: other, salePrice: 120, stock: 2 }] }));
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1), line(other, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: false, error: { code: "LINES_UNAVAILABLE", issues: [{ variantId: other, reason: "unavailable" }] } });
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: true, data: { id: orderId } });
});

test("Continuar on an unchanged cart returns the pending catalog order holding a hidden line", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId));
  if (!created.success) throw new Error(created.error.code);
  await hide(companyId, black);
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: true, data: { id: orderId, number: created.data.number } });
});

test("a variant deleted after the cart was checked marks the line unavailable and leaves no order nor number", async () => {
  const { companyId, black, beige } = await store();
  const before = await nextNumber(companyId);
  afterSellableRead.run = () => withTenantIsolation(companyId, async () => {
    await prisma.warehouseStock.deleteMany({ where: { variantId: beige } });
    await prisma.productVariant.delete({ where: { id: beige } });
  });
  const orderId = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId, lines: [line(black, 1), line(beige, 1)] }, await storefrontOf(companyId)))
    .toMatchObject({ success: false, error: { code: "LINES_UNAVAILABLE", issues: [{ variantId: beige, reason: "unavailable" }] } });
  expect(await nextNumber(companyId)).toBe(before);
  expect(await withTenantIsolation(companyId, async () => await prisma.order.count({ where: { id: orderId } }))).toBe(0);
});

test("an unconfirmed catalog order with a variant deactivated later can be confirmed and paid", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 2)] }, await storefrontOf(companyId));
  if (!created.success) throw new Error(created.error.code);
  await withTenantIsolation(companyId, async () => await prisma.productVariant.update({ where: { id: black }, data: { status: "inactive" } }));
  const again = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 2)] }, await storefrontOf(companyId));
  expect(again).toMatchObject({ success: true, data: { id: orderId } });
  const buyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
  if (!buyer.success) throw new Error(buyer.error.code);
  expect(await orders.confirmCheckout({ buyer: buyer.data, expectedTotal: created.data.total }, { companyId, orderId })).toMatchObject({ success: true });
  const seller = { companyId, userId: randomUUID() as UserId };
  await withTenantIsolation(companyId, async () => {
    expect(await orders.registerPayment({ orderId, paymentId: randomUUID() as never, amount: created.data.total, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, seller))
      .toMatchObject({ success: true, data: { order: { stockDeducted: true } } });
    expect((await prisma.warehouseStock.findFirstOrThrow({ where: { variantId: black } })).quantity).toBe(1n);
  });
});

test("a catalog purchase of M / Negro reaches checkout, deducts stock when paid and restores it when cancelled", async () => {
  const { companyId, black } = await store();
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 2)] }, await storefrontOf(companyId));
  if (!created.success) throw new Error(created.error.code);
  const checkout = await orders.getCheckout({ companyId, orderId });
  expect(checkout).toMatchObject({ success: true, data: { checkout: { number: created.data.number } } });
  const buyer = parseBuyer({ name: "Ana", phone: "+51987654321" });
  if (!buyer.success) throw new Error(buyer.error.code);
  expect(await orders.confirmCheckout({ buyer: buyer.data, expectedTotal: created.data.total }, { companyId, orderId })).toMatchObject({ success: true });
  const seller = { companyId, userId: testSellerOf(companyId) };
  const stock = () => withTenantIsolation(companyId, async () => (await prisma.warehouseStock.findFirstOrThrow({ where: { variantId: black } })).quantity);
  expect(await stock()).toBe(3n);
  await withTenantIsolation(companyId, async () => {
    expect(await orders.registerPayment({ orderId, paymentId: randomUUID() as never, amount: created.data.total, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, seller))
      .toMatchObject({ success: true, data: { order: { stockDeducted: true } } });
  });
  expect(await stock()).toBe(1n);
  await withTenantIsolation(companyId, async () => expect(await orders.cancel(orderId, seller)).toMatchObject({ success: true, data: { cancelled: true } }));
  expect(await restoreCancelledStock.handler({ orderId, companyId, userId: seller.userId } as never, {} as never, {} as never)).toMatchObject({ success: true });
  expect(await stock()).toBe(3n);
});

test("renaming a seeded value keeps the old order and checkout snapshot and a new order uses the new name", async () => {
  const { companyId, black } = await store();
  const first = randomUUID() as OrderId;
  const second = randomUUID() as OrderId;
  expect(await catalogCart.continueToCheckout({ orderId: first, lines: [line(black, 1)] }, await storefrontOf(companyId))).toMatchObject({ success: true });
  await withTenantIsolation(companyId, async () => await prisma.productOptionValue.updateMany({ where: { name: "Negro" }, data: { name: "Negro carbón" } }));
  expect(await catalogCart.continueToCheckout({ orderId: second, lines: [line(black, 1)] }, await storefrontOf(companyId))).toMatchObject({ success: true });
  const attributesOf = async (id: OrderId) => {
    const read = await withTenantIsolation(companyId, () => findOrderAggregate(id, companyId));
    return read.success ? read.data?.items.map((item) => Object.entries(item.variantAttributes)) : null;
  };
  expect(await attributesOf(first)).toEqual([[["Talla", "M"], ["Color", "Negro"]]]);
  expect(await attributesOf(second)).toEqual([[["Talla", "M"], ["Color", "Negro carbón"]]]);
  const checkout = await orders.getCheckout({ companyId, orderId: first });
  expect(JSON.stringify(checkout)).toContain("Negro");
  expect(JSON.stringify(checkout)).not.toContain("carbón");
});

test("Continuar with 12 units creates the order at 8.00 and 96.00", async () => {
  const { companyId, black } = await store();
  await withTenantIsolation(companyId, async () => {
    const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: black } });
    await prisma.productVariant.update({ where: { id: black }, data: { salePrice: 10 } });
    await prisma.productVariantVolumePrice.create({ data: { productId: variant.productId, variantId: black, minQuantity: 10, unitPrice: 8 } });
    await prisma.warehouseStock.updateMany({ where: { variantId: black }, data: { quantity: 50n } });
  });
  const orderId = randomUUID() as OrderId;
  const created = await catalogCart.continueToCheckout({ orderId, lines: [line(black, 12)] }, await storefrontOf(companyId));
  expect(created).toMatchObject({ success: true, data: { total: { amount: 96, currency: "PEN" } } });
  expect(await withTenantIsolation(companyId, async () => findOrderAggregate(orderId, companyId))).toMatchObject({ success: true, data: { total: { amount: 96 }, items: [{ quantity: 12, unitPrice: { amount: 8 }, subtotal: { amount: 96 } }] } });
});

test("with a promotion the catalog and the cart show the reduced price, and a cart that showed another price creates no order", async () => {
  const { companyId, productId, black } = await store();
  const promotionId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.productPromotion.create({ data: { id: promotionId, name: "Cyber secreto", percent: 20, currency: "PEN",
      startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() } });
    await prisma.productPromotionProduct.create({ data: { promotionId, productId } });
  });
  const storefront = await storefrontOf(companyId);
  const listed = await catalogBrowse.browse({ search: null, page: 1, categoryId: null }, storefront);
  expect(listed).toMatchObject({ success: true, data: { items: [{ price: { kind: "single", amount: { amount: 36 }, regular: { amount: 45 } } }] } });
  const page = await catalogBrowse.getProduct(productId as ProductId, storefront);
  expect(page).toMatchObject({ success: true, data: { product: { price: { amount: { amount: 36 }, regular: { amount: 45 } } } } });
  expect(JSON.stringify([listed, page])).not.toMatch(/Cyber|2099/);

  const orderId = randomUUID() as OrderId;
  const before = await nextNumber(companyId);
  const showing = (amount: number) => ({ orderId, lines: [{ ...line(black, 2), expectedUnitPrice: { amount, currency: "PEN" as const } }] });
  expect(await catalogCart.continueToCheckout(showing(45), storefront)).toMatchObject({ success: false, error: { code: "PRICES_CHANGED" } });
  expect(await nextNumber(companyId)).toBe(before);
  expect(await catalogCart.continueToCheckout(showing(36), storefront))
    .toMatchObject({ success: true, data: { total: { amount: 72 }, items: [{ unitPrice: { amount: 36 }, discounts: { regularUnitPrice: { amount: 45 } } }] } });
});
