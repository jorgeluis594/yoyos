import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import { salesCalendarDay } from "@shared/orders-date";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Courier upload files server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fixtures: { companyId: string; userId: string }[] = [];

const district = { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" };
const pricing = () => ({ quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null });
const recordedBy = { kind: "seller", userId: "seller" };
const recipient = { name: "Ana Pérez Rojas", phone: "999 888 777", identity: { kind: "document", documentType: "national_id", document: "12345678" } };
const home = () => ({ method: "home", recipient, pricing: pricing(), recordedBy, destination: { address: "Calle 2 #123", ...district, instructions: "Portón azul" } });
const store = () => ({ method: "store", recipient, pickupPoint: { name: "Tienda", address: "Jr. 1", instructions: null }, settingsVersion: 1, recordedBy });

function post(body: unknown, cookie?: string) {
  return fetch(`${base}/api/courier-upload-files`, { method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body) });
}

async function seller(country = "PE") {
  const companyId = randomUUID();
  const email = `courier-upload-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Mi Negocio", country } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Courier upload files test session missing");
  const productId = randomUUID();
  const variantId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await seedProduct({ id: productId, name: "Camisa", qrCode: productId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 10, qrCode: variantId }] });
  });
  let next = 1001n;
  async function order(delivery: unknown, extra: { cancelled?: boolean } = {}) {
    const id = randomUUID();
    const createdAt = new Date();
    await withTenantIsolation(companyId, async () => {
      await prisma.order.create({ data: { branchId: getCompanyId(), id, number: next++, sellerId: userId, currency: "PEN", total: 10, itemsTotal: 10, createdAt,
        delivery: delivery as object ?? undefined, cancelled: extra.cancelled ?? false, ...(extra.cancelled ? { cancelledAt: new Date() } : {}) } });
      await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId, productName: "Camisa", variantAttributes: { Talla: "M" }, sku: null, quantity: 1n, unitPrice: 10, subtotal: 10 } });
    });
    return { id, number: Number(next - 1n) };
  }
  return { companyId, cookie, order };
}

async function readSheet(response: Response) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => (sheet.getRow(index + 1).values as unknown[]).slice(1));
  return { name: sheet.name, rows };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) await withTenantIsolation(companyId, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.delete({ where: { id: userId } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("returns an xlsx attachment with the format's file name and one row per order", async () => {
  const mine = await seller();
  const homeOrder = await mine.order(home());
  const pickup = await mine.order(store());
  const unassigned = await mine.order(null);

  const response = await post({ format: "olva", orderIds: [unassigned.id, homeOrder.id, pickup.id] }, mine.cookie);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-disposition")).toBe(`attachment; filename="CargaMasiva_Olva_${salesCalendarDay(new Date())}.xlsx"`);
  const { name, rows } = await readSheet(response);
  expect(name).toBe("InputData");
  const [headers, ...data] = rows;
  expect(data).toHaveLength(3);
  const column = (title: string) => (headers as string[]).indexOf(title);
  expect(data.map((row) => row[column("Nro envío")])).toEqual([1, 2, 3]);
  expect(data[1][column("Dirección")]).toBe("Calle 2 #123 (Portón azul)");
  expect(data[0][column("Distrito")] || null).toBeNull();
  expect(data[1][column("Distrito")]).toBe("Miraflores");
  expect(data[1][column("Nombres")]).toBe("Ana");
});

test("never exports orders of another company", async () => {
  const mine = await seller();
  const other = await seller();
  const own = await mine.order(home());
  const foreign = await other.order(home());
  const mixed = await readSheet(await post({ format: "shalom", orderIds: [own.id, foreign.id, randomUUID()] }, mine.cookie));
  expect(mixed.rows).toHaveLength(2);
  const only = await post({ format: "shalom", orderIds: [foreign.id] }, mine.cookie);
  expect(only.status).toBe(404);
  expect((await only.json()).code).toBe("ORDERS_NOT_FOUND");
});

test("rejects an unknown format with 400", async () => {
  const mine = await seller();
  const own = await mine.order(home());
  const response = await post({ format: "fedex", orderIds: [own.id] }, mine.cookie);
  expect(response.status).toBe(400);
  expect((await response.json()).code).toBe("FORMAT_NOT_AVAILABLE");
  const unsupported = await seller("US");
  const usOrder = await unsupported.order(home());
  const country = await post({ format: "olva", orderIds: [usOrder.id] }, unsupported.cookie);
  expect(country.status).toBe(400);
  expect((await country.json()).code).toBe("FORMAT_NOT_AVAILABLE");
});

test("rejects an empty selection, duplicate ids and more than 200 ids with 400", async () => {
  const mine = await seller();
  const id = randomUUID();
  const invalid = async (body: unknown) => {
    const response = await post(body, mine.cookie);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_INPUT");
  };
  await invalid({ format: "olva", orderIds: [] });
  await invalid({ format: "olva", orderIds: [id, id] });
  await invalid({ format: "olva", orderIds: Array.from({ length: 201 }, () => randomUUID()) });
  await invalid({ orderIds: [id] });
  await invalid({ format: "olva", orderIds: ["nope"] });
  expect((await post({ format: "olva", orderIds: Array.from({ length: 200 }, () => randomUUID()) }, mine.cookie)).status).toBe(404);
  const text = await fetch(`${base}/api/courier-upload-files`, { method: "POST", headers: { origin, "content-type": "text/plain", cookie: mine.cookie }, body: "x" });
  expect(text.status).toBe(415);
});

test("answers 404 when no requested order belongs to the company", async () => {
  const mine = await seller();
  const response = await post({ format: "dinsides", orderIds: [randomUUID()] }, mine.cookie);
  expect(response.status).toBe(404);
  expect((await response.json()).code).toBe("ORDERS_NOT_FOUND");
});

test("leaves the orders unchanged after exporting", async () => {
  const mine = await seller();
  const ids = [(await mine.order(home())).id, (await mine.order(store())).id, (await mine.order(home(), { cancelled: true })).id];
  const snapshot = () => withTenantIsolation(mine.companyId, async () => JSON.stringify(await prisma.order.findMany({ orderBy: { number: "asc" } }),
    (_key, value) => typeof value === "bigint" ? value.toString() : value));
  const before = await snapshot();
  for (const format of ["shalom", "olva", "dinsides"]) expect((await post({ format, orderIds: ids }, mine.cookie)).status).toBe(200);
  expect(await snapshot()).toBe(before);
});

test("requires an authenticated company", async () => {
  expect((await post({ format: "olva", orderIds: [randomUUID()] })).status).toBe(401);
});
