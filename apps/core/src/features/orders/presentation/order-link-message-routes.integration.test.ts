import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { orderLinkMessageResponseSchema } from "@shared/contracts/order-link-message";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createTestCompany, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Link message server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const fixtures: { companyId: string; userId: string }[] = [];

async function vendedor(country: "PE" | "BR") {
  const companyId = randomUUID();
  const email = `link-message-${randomUUID()}@example.test`;
  const subdomain = `lm-${companyId.slice(0, 8)}`;
  await withTenantIsolation(companyId, async () => await createTestCompany({ data: { id: companyId, name: "Kira Store", country, catalogSubdomain: subdomain } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "seller" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  // No contact and no buyer: the order has no buyer's number at all.
  const orderId = randomUUID();
  const variantId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await seedProduct({ id: randomUUID(), name: "Polo", qrCode: randomUUID(), variants: [{ id: variantId, attributes: {}, sku: `SKU-${variantId}`, salePrice: 10, stock: 5, qrCode: variantId }] });
    const createdAt = new Date();
    await prisma.order.create({ data: { branchId: getCompanyId(), id: orderId, number: 1042n, sellerId: userId, currency: country === "BR" ? "BRL" : "PEN", total: 10, itemsTotal: 10, createdAt, checkoutEnabledAt: createdAt } });
    await prisma.orderItem.create({ data: { orderId, orderCreatedAt: createdAt, variantId, productName: "Polo", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
  });
  return { companyId, subdomain, orderId, cookie };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => {
      for (const table of ["orderItem", "order", "warehouseStock", "productVariant", "productOption", "product"] as const)
        await (prisma[table] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } }); });
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const read = (cookie: string, orderId: string) => fetch(`${base}/api/orders/${orderId}/link-message`, { headers: { cookie } });
const messageOf = async (response: Response) => orderLinkMessageResponseSchema.parse(await response.json()).message;

test("a Vendedor reads the link message of an order without a buyer's number, in the business's language", async () => {
  const [peru, brazil] = [await vendedor("PE"), await vendedor("BR")];
  const response = await read(peru.cookie, peru.orderId);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const spanish = await messageOf(response);
  if (spanish.kind !== "ready") throw new Error("Expected a ready link");
  expect(spanish.url).toContain(`://${peru.subdomain}.`);
  expect(spanish.url.endsWith(`/checkout/${peru.orderId}`)).toBe(true);
  expect(spanish).toMatchObject({ number: 1042, reviewDue: false, text: `¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: ${spanish.url}` });
  const portuguese = await messageOf(await read(brazil.cookie, brazil.orderId));
  expect(portuguese).toMatchObject({ kind: "ready", text: expect.stringMatching(/^Olá! Aqui está o seu pedido #1042 de Kira Store\. Revise e confirme aqui: /) });
});

test("an order of another company is not found, and a cancelled order or a missing store link answer their kinds", async () => {
  const [seller, other] = [await vendedor("PE"), await vendedor("PE")];
  const foreign = await read(other.cookie, seller.orderId);
  expect(foreign.status).toBe(404);
  expect(await foreign.json()).toMatchObject({ code: "ORDER_NOT_FOUND" });

  await withTenantIsolation(seller.companyId, async () => await prisma.company.update({ where: { id: seller.companyId }, data: { catalogSubdomain: null } }));
  expect(await messageOf(await read(seller.cookie, seller.orderId))).toEqual({ kind: "store_link_required", number: 1042 });
  await withTenantIsolation(seller.companyId, async () => await prisma.order.update({ where: { id: seller.orderId }, data: { cancelled: true, cancelledAt: new Date() } }));
  expect(await messageOf(await read(seller.cookie, seller.orderId))).toEqual({ kind: "cancelled", number: 1042 });
});
