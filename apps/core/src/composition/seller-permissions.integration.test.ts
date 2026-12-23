import { randomUUID } from "node:crypto";
import { RouterContextProvider, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { afterAll, beforeAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { action as salesNoteAction } from "@core/app/routes/order-sales-note";
import { loader as orderLoader } from "@core/app/routes/order-detail";
import { loader as productLoader } from "@core/app/routes/product-detail";
import { loader as productListLoader } from "@core/app/routes/product-list";
import { loader as newSaleLoader } from "@core/app/routes/order-new";
import { loader as stockMovementsLoader } from "@core/app/routes/stock-movements";
import { loader as newAdjustmentLoader } from "@core/app/routes/stock-adjustment-new";
import { loader as customerListLoader } from "@core/app/routes/customer-list";
import { loader as customerLoader } from "@core/app/routes/customer-detail";
import { privateUserContext } from "@core/app/private-user-context";
import { permissionsOf } from "@core/src/features/users";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { seedTransferMethod } from "@core/tests/support/payment-method-seed";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";

const companyId = randomUUID();
const productId = randomUUID();
const variantId = randomUUID();
let rosa = { userId: "", cookie: "" };
let ana = { userId: "", cookie: "" };

const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") => fetch(`${base}${path}`, {
  method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } }, ...body === undefined ? {} : { body: JSON.stringify(body) } });

async function person(name: string, companyRole: "admin" | "seller") {
  const email = `seller-permissions-${randomUUID()}@example.test`;
  const signup = await call("/api/auth/sign-up/email", "", { name, email, password });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole } });
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  return { userId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

const inTenant = <T>(work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());
const stock = async () => (await inTenant(() => prisma.warehouseStock.findFirstOrThrow({ where: { variantId } }))).quantity;

/** An order Rosa records; `quantity` polos at S/ 40.00. */
async function orderOfRosa(quantity = 1) {
  const id = randomUUID();
  expect((await call("/api/orders", rosa.cookie, { id, items: [{ variantId, quantity }] })).status).toBe(201);
  return id;
}
const pay = (orderId: string, cookie: string, amount: number, paymentId = randomUUID()) =>
  call(`/api/orders/${orderId}/payments`, cookie, { paymentId, amount: { amount, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false });

/** Each property named like a purchase price that carries a value, anywhere in an answer. */
function costsIn(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => costsIn(item, `${path}[${index}]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) => /purchase|cost_?price/i.test(key) && item !== null && item !== undefined ? [`${path}.${key}`] : costsIn(item, `${path}.${key}`));
}

beforeAll(async () => {
  await inTenant(async () => { await createTestCompany({ data: { id: companyId, name: "Kira Store", country: "PE" } }); });
  await inTenant(() => seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: "POLO-M", salePrice: 40, purchasePrice: 18, qrCode: variantId, stock: 20n }] }));
  await inTenant(() => seedTransferMethod("BCP", { position: 1 }));
  rosa = await person("Rosa", "admin");
  ana = await person("Ana", "seller");
});

afterAll(async () => {
  await inTenant(async () => {
    await prisma.saleDocument.deleteMany();
    await prisma.documentSeries.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await deleteSeededProducts();
    await prisma.companyPaymentMethod.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { id: { in: [rosa.userId, ana.userId] } } });
  await inTenant(async () => {
    await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("a seller is refused on each administrator route and nothing changes", async () => {
  const orderId = await orderOfRosa();
  const paymentId = randomUUID();
  expect((await pay(orderId, rosa.cookie, 10, paymentId)).status).toBe(200);
  const methodId = (await inTenant(() => prisma.companyPaymentMethod.findFirstOrThrow())).id;
  const before = await snapshot();
  const attempts: readonly [string, string, unknown?][] = [
    ["POST", `/api/orders/${orderId}/cancel`], ["POST", `/api/orders/${orderId}/payments/${paymentId}/void`],
    ["POST", "/api/products", {}], ["PUT", `/api/products/${productId}`, {}], ["PATCH", `/api/products/${productId}/variants/${variantId}`, {}],
    ["PUT", `/api/products/${productId}/variants/${variantId}/status`, { status: "inactive" }], ["DELETE", `/api/products/${productId}/variants/${variantId}`],
    ["POST", "/api/stock/adjustments", {}], ["POST", "/api/company/payment-methods", {}], ["PUT", "/api/company/payment-methods/order", {}],
    ["POST", "/api/company/payment-methods/qr-checks", {}], ["PUT", `/api/company/payment-methods/${methodId}/visibility`, {}],
    ["PUT", `/api/company/payment-methods/${methodId}`, {}], ["DELETE", `/api/company/payment-methods/${methodId}`],
    ["PUT", "/api/company/dispatch-sender", {}], ["PUT", "/api/delivery-settings", {}], ["PUT", "/api/delivery-settings/zones", {}],
    ["GET", "/api/catalog/settings"], ["PUT", "/api/catalog/settings", {}], ["GET", "/api/catalog/subdomain-availability?subdomain=kira"], ["PUT", "/api/catalog/subdomain", {}],
    ["GET", "/api/store-appearance"], ["PUT", "/api/store-appearance", {}], ["POST", "/api/wallet-payments", {}],
  ];
  for (const [method, path, body] of attempts) {
    const response = await call(path, ana.cookie, body, method);
    expect([response.status, (await response.json()).code], `${method} ${path}`).toEqual([403, "PERMISSION_DENIED"]);
  }
  expect(await snapshot()).toEqual(before);
});

async function snapshot() {
  return inTenant(async () => ({
    orders: await prisma.order.findMany({ orderBy: { id: "asc" } }),
    payments: await prisma.payment.findMany({ select: { id: true, status: true }, orderBy: { id: "asc" } }),
    product: await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { name: true, updatedAt: true } }),
    variants: await prisma.productVariant.findMany({ where: { productId }, select: { id: true, status: true } }),
    methods: await prisma.companyPaymentMethod.findMany({ select: { id: true, visibleToBuyers: true, deletedAt: true } }),
    stock: await stock(),
  }));
}

function sellerContext() {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { status: "ready", user: { id: ana.userId, name: "Ana", emailVerified: true, companyId },
    company: { id: companyId as never, name: "Kira Store", country: "PE" }, permissions: permissionsOf("seller"), features: [] } as never);
  return context;
}

test("a seller sells, records a payment, ships and issues a document on another person's order", async () => {
  const orderId = await orderOfRosa();
  // Ana adds a polo to the order Rosa recorded.
  const seen = await (await call(`/api/orders/${orderId}/aggregate`, ana.cookie)).json();
  expect(seen.items).toHaveLength(1);
  const edited = await call(`/api/orders/${orderId}/items`, ana.cookie, { version: 1, base: seen.revisions.items, lines: [{ variantId, quantity: 2 }] }, "PATCH");
  expect(edited.status).toBe(200);
  expect((await pay(orderId, ana.cookie, 80)).status).toBe(200);
  expect((await call(`/api/orders/${orderId}/ship`, ana.cookie, undefined, "POST")).status).toBe(200);
  const context = sellerContext();
  const note = (body: unknown) => inTenant(() => salesNoteAction({ context, params: { orderId }, request: new Request(`${origin}/orders/${orderId}/sales-note`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
  const preview = await (await note({ intent: "preview" })).json() as { digest: string };
  const issued = await note({ intent: "issue", documentId: randomUUID(), customerName: "Carla", expectedDigest: preview.digest });
  expect(issued.status).toBe(200);
});

test("shipping by a seller deducts stock", async () => {
  const before = await stock();
  const orderId = await orderOfRosa(2);
  // A deposit leaves the stock in the warehouse: shipping is what takes it.
  expect((await pay(orderId, ana.cookie, 10)).status).toBe(200);
  expect(await stock()).toBe(before);
  expect((await call(`/api/orders/${orderId}/ship`, ana.cookie, undefined, "POST")).status).toBe(200);
  expect(await stock()).toBe(before - 2n);
});

test("no answer to a seller contains a purchase price", async () => {
  const orderId = await orderOfRosa();
  const paths = ["/api/products", `/api/products/${productId}`, "/api/orders", "/api/orders/mixed", "/api/orders/catalog?search=Polo",
    `/api/orders/variant-prices?variantIds=${variantId}`, `/api/orders/${orderId}/aggregate`, "/api/stock/movements", "/api/stock/variants?search=Polo"];
  for (const path of paths) {
    const response = await call(path, ana.cookie);
    expect(response.status, path).toBe(200);
    expect(costsIn(await response.json()), path).toEqual([]);
  }
  const labels = await call("/api/dispatch-labels", ana.cookie, { orderIds: [orderId], size: "label_62x100" });
  expect(labels.status).toBe(200);
  expect(costsIn(await labels.json())).toEqual([]);
  // The page data of the product and of the order, as the browser receives them.
  const context = sellerContext();
  const pageArgs = (path: string, params: Record<string, string>) => ({ context, params, request: new Request(`${origin}${path}`) }) as unknown as LoaderFunctionArgs;
  const pages = await inTenant(async () => [await productLoader(pageArgs(`/es-PE/products/${productId}`, { productId })), await orderLoader(pageArgs(`/es-PE/orders/${orderId}`, { orderId }))]);
  for (const page of pages) expect(costsIn(JSON.parse(JSON.stringify(page)))).toEqual([]);
  // The other private pages a seller opens.
  const customer = await inTenant(() => prisma.customer.create({ data: { id: randomUUID(), companyId, name: "Carla Ruiz", createdAt: new Date() } }));
  const others = await inTenant(async () => ({
    products: await productListLoader(pageArgs("/es-PE/products", {})),
    newSale: await newSaleLoader(pageArgs("/es-PE/orders/new", {})),
    movements: await stockMovementsLoader(pageArgs("/es-PE/products/stock-movements", {})),
    customers: await customerListLoader(pageArgs("/es-PE/customers", {})),
    customer: await customerLoader(pageArgs(`/es-PE/customers/${customer.id}`, { customerId: customer.id })),
  }));
  for (const [name, page] of Object.entries(others)) expect(costsIn(await pageData(page)), name).toEqual([]);
  // A new adjustment is not the seller's: the page is refused before it reads anything.
  await expect((async () => newAdjustmentLoader(pageArgs("/es-PE/products/stock-movements/new", {})))()).rejects.toMatchObject({ init: { status: 403 }, data: { reason: "section_forbidden" } });
});

/** What a loader sends to the browser, whether it answers data, a response or `data()` with a status. */
async function pageData(page: unknown): Promise<unknown> {
  if (page instanceof Response) return page.json();
  const value = typeof page === "object" && page !== null && "data" in page && "type" in page ? (page as { data: unknown }).data : page;
  return JSON.parse(JSON.stringify(value));
}

test("an administrator still sees the purchase price", async () => {
  const response = await call(`/api/products/${productId}`, rosa.cookie);
  expect(response.status).toBe(200);
  expect((await response.json()).product.variants[0].purchasePrice).toEqual({ amount: 18, currency: "PEN" });
});

test("a seller's read payment is refused and not stored", async () => {
  const id = randomUUID();
  const response = await call("/api/wallet-payments", ana.cookie, { id, provider: "yape", amount: { amount: 25, currency: "PEN" }, senderName: "Lucía Quispe",
    code: "482", occurredAt: new Date().toISOString() });
  expect([response.status, (await response.json()).code]).toEqual([403, "PERMISSION_DENIED"]);
  expect(await inTenant(() => prisma.walletPaymentEvent.count())).toBe(0);
});
