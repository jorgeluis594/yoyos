import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { createEditVariantTool } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import { editVariantToolDependencies } from "@core/src/composition/assistant-edit-variant-capabilities";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const suffix = randomUUID();
const userId = `edit-variant-user-${suffix}` as UserId;
const companyId = randomUUID() as CompanyId;
const connectionId = randomUUID() as AssistantConnectionId;
const authorizedAt = new Date("2026-12-10T12:00:00.000Z");
const access: AssistantAccess = {
  companyId, userId, connectionId, scopes: ["products:read", "products:write"], lastUsedAt: null,
  oauthClientId: `edit-variant-${suffix}` as OAuthClientId, agentName: null, returnTarget: { kind: "this_device" }, authorizedByUserId: userId,
};
const tool = createEditVariantTool(editVariantToolDependencies);
const call = (input: unknown) => withTenantIsolation(companyId, () => tool.run(tool.inputSchema.parse(input), access));
const audits = () => withTenantIsolation(companyId, async () => await prisma.assistantWriteAudit.findMany({ orderBy: { createdAt: "asc" } }));

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Tienda", country: "PE" } });
    await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    await prisma.assistantConnection.create({ data: { id: connectionId, authorizedByUserId: userId, oauthClientId: access.oauthClientId, returnKind: "this_device", scopes: ["products:read", "products:write"], authorizedAt } });
  });
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.assistantWriteAudit.deleteMany({});
    await prisma.assistantConnection.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await systemPrisma.user.deleteMany({ where: { id: userId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.$disconnect();
});

const blusa = (tag: string) => seedProduct({ name: "Blusa lino", variants: [
  { attributes: { Color: "Rojo", Talla: "M" }, sku: `BL-RM${tag}`, stock: 2, salePrice: 59.9, purchasePrice: 30 },
  { attributes: { Color: "Azul", Talla: "L" }, sku: `BL-AL${tag}`, stock: 4, salePrice: 59.9 },
] });

test("editar_variante stock goes through setVariantStock and records the audit", async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const seeded = await withTenantIsolation(companyId, () => blusa(tag));
  const pg = await import("pg");
  const original = pg.Client.prototype.query;
  const writes: string[] = [];
  vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const sql = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "";
    if (/UPDATE "WarehouseStock"/i.test(sql)) writes.push(sql);
    return (original as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);

  const result = await call({ producto: seeded.productId, variante: "m / rojo", stock: 5 });
  vi.restoreAllMocks();
  expect(result).toMatchObject({ success: true, data: { empty: false, output: { resumen: ["Blusa lino Rojo / M: stock 2 → 5."] } } });
  expect(writes).toHaveLength(1);
  const stored = await withTenantIsolation(companyId, async () => await prisma.warehouseStock.findFirst({ where: { variantId: seeded.variantIds[0]! } }));
  expect(stored?.quantity).toBe(5n);
  const moved = await withTenantIsolation(companyId, async () => await prisma.stockMovement.findMany({ where: { variantId: seeded.variantIds[0]!, kind: "count_edit" } }));
  expect(moved.map((row) => [Number(row.quantity), Number(row.resultingStock), row.userId])).toEqual([[3, 5, userId]]);
  const rows = await audits();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    operation: "edit_variant", connectionId, productId: seeded.productId, variantId: seeded.variantIds[0], variantLabel: "Rojo / M", variantSku: `BL-RM${tag}`, authorizedByUserId: userId,
    changes: [{ field: "stock", before: 2, after: 5 }], photoSources: [],
  });

  const again = await call({ producto: seeded.productId, variante: "Rojo / M", stock: 5 });
  expect(again).toMatchObject({ success: true, data: { output: { resumen: ["No había nada que cambiar: Rojo / M ya tenía stock 5."] } } });
  expect(await audits()).toHaveLength(1);
});

test("finds a variant by SKU, clears its SKU and records price and SKU in the audit", async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const seeded = await withTenantIsolation(companyId, () => blusa(tag));
  const result = await call({ sku: `bl-al${tag}`, nuevo_sku: null, precio: "64.90", precio_compra: "20" });
  expect(result).toMatchObject({ success: true, data: { output: { resumen: [
    "Blusa lino Azul / L: precio S/ 59.90 → S/ 64.90.", "Blusa lino Azul / L: precio de compra sin precio de compra → S/ 20.00.", `Blusa lino Azul / L: SKU BL-AL${tag} → sin SKU.`,
  ] } } });
  const row = (await audits()).find((audit) => audit.variantId === seeded.variantIds[1]);
  expect(row).toMatchObject({ variantLabel: "Azul / L", variantSku: `BL-AL${tag}` });
  expect(row?.changes).toEqual([
    { field: "sale_price", before: "PEN 59.90", after: "PEN 64.90" }, { field: "purchase_price", before: null, after: "PEN 20.00" }, { field: "sku", before: `BL-AL${tag}`, after: null },
  ]);
});

test("refuses an extra decimal and a SKU in use together and writes nothing", async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const seeded = await withTenantIsolation(companyId, () => blusa(tag));
  const before = (await audits()).length;
  const result = await call({ producto: seeded.productId, variante: "Rojo / M", precio: "10.999" });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  const duplicate = await call({ producto: seeded.productId, variante: "Rojo / M", nuevo_sku: `BL-AL${tag}` });
  expect(duplicate).toMatchObject({ success: false, error: { code: "INVALID_INPUT", message: expect.stringContaining(`El SKU BL-AL${tag} ya lo usa otra variante de tu tienda.`) } });
  expect(await audits()).toHaveLength(before);
});

test("answers an unknown variant and another store's product the same way", async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const seeded = await withTenantIsolation(companyId, () => blusa(tag));
  expect(await call({ producto: seeded.productId, variante: "Verde / XL", stock: 1 })).toMatchObject({ success: false, error: { code: "NOT_FOUND", message: "Esa variante no está en tu tienda. Búscala con Ver producto." } });
  expect(await call({ producto: randomUUID(), variante: "Rojo / M", stock: 1 })).toMatchObject({ success: false, error: { code: "NOT_FOUND", message: "Ese producto no está en tu tienda. Búscalo con Buscar productos." } });
});

test("deactivating the last active variant of a hidden product names only Nueva venta", async () => {
  const seeded = await withTenantIsolation(companyId, () => seedProduct({ name: "Polo", hidden: true, variants: [{ attributes: { Talla: "M" }, stock: 3 }, { attributes: { Talla: "L" }, status: "inactive" }] }));
  const result = await call({ producto: seeded.productId, variante: "M", activa: "no" });
  expect(result).toMatchObject({ success: true, data: { output: { avisos: ["Tiene 3 unidades en stock.", "Polo ya no tiene variantes a la venta: salió de Nueva venta."] } } });
});
