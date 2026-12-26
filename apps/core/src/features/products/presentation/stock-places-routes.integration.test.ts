import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { branchesHeader } from "@shared/contracts/branches";
import { productDetailResponseSchema, productListResponseSchema } from "@shared/contracts/products";
import { stockMovementListResponseSchema } from "@shared/contracts/stock";
import type { CompanyId } from "@shared/identity";
import { app } from "@core/src/app";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { adminSql } from "@core/tests/support/admin-sql";
import { seedMainPlaces } from "@core/tests/support/main-places";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
const companies: CompanyId[] = [];
const people: string[] = [];

const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());
const current = { [branchesHeader]: "1" };
const call = (path: string, cookie: string, { method = "GET", body, headers = current }: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  fetch(`${base}${path}`, { method, headers: { origin, cookie, ...headers, ...body === undefined ? {} : { "content-type": "application/json" } },
    ...body === undefined ? {} : { body: JSON.stringify(body) } });
const answer = async (response: Response) => [response.status, (await response.json()).code];

async function person(companyId: CompanyId, companyRole: "admin" | "warehouse_keeper", warehouseIds: readonly string[] = []) {
  const email = `stock-places-${randomUUID()}@example.test`;
  await call("/api/auth/sign-up/email", "", { method: "POST", body: { name: "Person", email, password } });
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole } });
  people.push(id);
  for (const warehouseId of warehouseIds) await inTenant(companyId, () => prisma.warehouseAssignment.create({ data: { userId: id, warehouseId } }));
  const login = await call("/api/auth/sign-in/email", "", { method: "POST", body: { email, password } });
  return login.headers.get("set-cookie")?.split(";")[0] ?? "";
}

/** A business with «Principal» and «Surco», and «Polo» in M (`principal` units in Principal, `surco` in Surco) and L (none). */
async function store(principal = 5, surco = 30) {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await inTenant(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } }); await seedMainPlaces(); return null; });
  await switches.setFeature(companyId, branchesFeature, true);
  const rosa = await person(companyId, "admin");
  const main = await inTenant(companyId, () => prisma.warehouse.findFirstOrThrow({ select: { id: true } }));
  const warehouses = { principal: main.id, surco: randomUUID() as string };
  expect((await call("/api/places/warehouses", rosa, { method: "POST", body: { id: warehouses.surco, name: "Surco" } })).status).toBe(200);
  const seeded = await inTenant(companyId, () => seedProduct({ name: "Polo", options: [{ name: "Talla", values: ["M", "L"] }],
    variants: [{ attributes: { Talla: "M" }, stock: principal, salePrice: 10 }, { attributes: { Talla: "L" }, stock: 0, salePrice: 10 }] }));
  const [variantId] = seeded.variantIds as [string, string];
  if (surco > 0) expect((await adjust(rosa, variantId, surco, warehouses.surco)).status).toBe(201);
  return { companyId, rosa, warehouses, productId: seeded.productId, variantId };
}

const adjust = (cookie: string, variantId: string, quantity: number, warehouseId?: string, headers: Record<string, string> = current) =>
  call("/api/stock/adjustments", cookie, { method: "POST", headers, body: { id: randomUUID(), note: null, lines: [{ variantId, quantity }], ...warehouseId ? { warehouseId } : {} } });
const detail = async (cookie: string, productId: string, query = "", headers: Record<string, string> = current) =>
  productDetailResponseSchema.parse(await (await call(`/api/products/${productId}${query}`, cookie, { headers })).json()).product;
const movements = async (cookie: string, query = "") => stockMovementListResponseSchema.parse(await (await call(`/api/stock/movements${query}`, cookie)).json());

afterAll(async () => {
  server.close();
  for (const id of companies) await inTenant(id, async () => { await prisma.warehouseAssignment.deleteMany(); return null; });
  for (const id of companies) {
    await adminSql(`DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid`, [id]);
    await adminSql(`DELETE FROM "StockAdjustment" WHERE "companyId" = $1::uuid`, [id]);
    await inTenant(id, async () => { await deleteSeededProducts(); return null; });
  }
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) {
    await switches.setFeature(id, branchesFeature, false);
    await inTenant(id, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id } }); return null; });
  }
});

test("the stock of a product adds up every warehouse of the person and lists each one", async () => {
  const s = await store();
  const list = productListResponseSchema.parse(await (await call("/api/products", s.rosa)).json());
  expect(list.items[0]!.totalStock).toBe(35);
  expect((await detail(s.rosa, s.productId)).variants[0]!.stock).toBe(35);
  expect((await detail(s.rosa, s.productId, `?warehouseId=${s.warehouses.surco}`)).variants[0]!.stock).toBe(30);
  const byWarehouse = await (await call(`/api/products/${s.productId}/stock`, s.rosa)).json();
  expect(byWarehouse.warehouses.map((warehouse: { name: string }) => warehouse.name)).toEqual(["Principal", "Surco"]);
  expect(byWarehouse.variants.find((variant: { variantId: string }) => variant.variantId === s.variantId).units)
    .toEqual([{ warehouseId: s.warehouses.principal, quantity: 5 }, { warehouseId: s.warehouses.surco, quantity: 30 }]);
});

test("an almacenero cannot read the stock or the movements of another warehouse through any product or stock route", async () => {
  const s = await store();
  const pedro = await person(s.companyId, "warehouse_keeper", [s.warehouses.principal]);
  const surco = `warehouseId=${s.warehouses.surco}`;
  for (const path of [`/api/products/${s.productId}?${surco}`, `/api/products/${s.productId}/stock?${surco}`, `/api/stock/variants?search=polo&${surco}`, `/api/stock/movements?${surco}`,
    `/api/stock/movements?variantId=${s.variantId}&${surco}`]) {
    const response = await call(path, pedro);
    const body = await response.json();
    expect([path, response.status, body.code]).toEqual([path, 409, "WAREHOUSE_NOT_ALLOWED"]);
    expect(Object.keys(body).sort()).toEqual(["code", "error"]);
  }
  expect(await answer(await adjust(pedro, s.variantId, 1, s.warehouses.surco))).toEqual([409, "WAREHOUSE_NOT_ALLOWED"]);
  expect((await detail(pedro, s.productId)).variants[0]!.stock).toBe(5);
  expect((await movements(pedro)).items.every((item) => item.warehouse?.name === "Principal")).toBe(true);
});

test("an almacenero without the header adjusts the only warehouse assigned and is refused orders", async () => {
  const s = await store();
  const pedro = await person(s.companyId, "warehouse_keeper", [s.warehouses.principal]);
  expect((await detail(pedro, s.productId, "", {})).variants[0]!.stock).toBe(5);
  expect((await adjust(pedro, s.variantId, 5, undefined, {})).status).toBe(201);
  expect((await detail(pedro, s.productId, "", {})).variants[0]!.stock).toBe(10);
  expect((await detail(s.rosa, s.productId)).variants[0]!.stock).toBe(40);
  expect((await call("/api/orders", pedro, { headers: {} })).status).toBe(403);
});

test("an adjustment that names no warehouse, by someone with several, changes nothing", async () => {
  const s = await store();
  expect(await answer(await adjust(s.rosa, s.variantId, 1))).toEqual([400, "WAREHOUSE_REQUIRED"]);
  expect(await answer(await adjust(s.rosa, s.variantId, 1, undefined, {}))).toEqual([400, "INVALID_INPUT"]);
  expect((await detail(s.rosa, s.productId)).variants[0]!.stock).toBe(35);
});

test("a price change saves without a warehouse, and subtracting in one warehouse and adding in another never raises the total", async () => {
  const s = await store();
  const product = await detail(s.rosa, s.productId);
  const saved = await call(`/api/products/${s.productId}`, s.rosa, { method: "PUT", body: {
    structureVersion: product.structureVersion, name: product.name, description: product.description,
    options: product.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map(({ id, name }) => ({ id, name })) })),
    variants: product.variants.map((variant) => ({ id: variant.id, sku: variant.sku, salePrice: 12, purchasePrice: null })), newVariants: [], deletedVariantIds: [] } });
  expect(saved.status).toBe(200);
  expect((await adjust(s.rosa, s.variantId, -3, s.warehouses.surco)).status).toBe(201);
  expect((await detail(s.rosa, s.productId)).variants[0]).toMatchObject({ stock: 32, salePrice: { amount: 12 } });
  expect((await adjust(s.rosa, s.variantId, 3, s.warehouses.principal)).status).toBe(201);
  expect((await detail(s.rosa, s.productId)).variants[0]!.stock).toBe(35);
});

test("deleting a variant names the warehouses that still hold units, and only says so with the feature off", async () => {
  const s = await store(0, 3);
  const remove = () => call(`/api/products/${s.productId}/variants/${s.variantId}`, s.rosa, { method: "DELETE" });
  const named = await remove();
  expect([named.status, await named.json()]).toMatchObject([409, { code: "VARIANT_HAS_STOCK", where: { kind: "named", warehouses: [{ name: "Surco", quantity: 3 }] } }]);
  await switches.setFeature(s.companyId, branchesFeature, false);
  const hidden = await remove();
  expect([hidden.status, await hidden.json()]).toMatchObject([409, { code: "VARIANT_HAS_STOCK", where: { kind: "hidden" } }]);
  // With the feature off a named warehouse reads the main one.
  expect((await detail(s.rosa, s.productId, `?warehouseId=${s.warehouses.surco}`)).variants[0]!.stock).toBe(0);
});
