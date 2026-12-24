import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import { createOrderToolsModule } from "@core/src/features/assistants/presentation/tools/orders-tools";
import { orderToolsDependencies } from "@core/src/composition/assistant-order-capabilities";
import { productSalesTools } from "@core/src/composition/assistant-product-sales-capabilities";
import { salesSummaryTools } from "@core/src/composition/assistant-sales-summary-capabilities";
import { productToolsDependencies } from "@core/src/composition/assistant-product-capabilities";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { orders } from "@core/src/features/orders/composition";
import type { OrderId, PaymentId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createSalesStore, lima } from "../../tests/support/sales-summary-seed";

const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
const october = { desde: "2026-10-01", hasta: "2026-10-31" };
const pickup = { method: "store", recipient: { name: "Luis Soto", phone: "+51999111222", identity: { kind: "absent" } }, settingsVersion: 1, recordedBy: { kind: "buyer" },
  pickupPoint: { name: "Tienda principal", address: "Av. Lima 1", instructions: null } };

/** A store with branches: «Principal» with 10 units of the polo and «Miraflores», whose warehouse «Surco» has none. */
async function store() {
  const seeded = await createSalesStore("Tienda Sucursales");
  const companyId = seeded.companyId as CompanyId;
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
  const surco = randomUUID(), miraflores = randomUUID() as BranchId;
  await run(async () => {
    await prisma.warehouse.create({ data: { id: surco, name: "Surco", nameKey: "surco" } });
    await prisma.branch.create({ data: { id: miraflores, name: "Miraflores", nameKey: "miraflores", warehouseId: surco, isMain: false } });
  });
  await switches.setFeature(companyId, branchesFeature, true);
  const access: AssistantAccess = {
    companyId, userId: seeded.sellerId as UserId, connectionId: randomUUID() as AssistantConnectionId, ...auditAccessData, scopes: ["orders:read", "products:read"], lastUsedAt: null,
  };
  const use = async (tool: { inputSchema: { parse: (raw: unknown) => unknown }; run: (input: never, access: AssistantAccess) => Promise<unknown> }, raw: unknown) =>
    await run(async () => await tool.run(tool.inputSchema.parse(raw) as never, access)) as { success: boolean; error?: { message: string }; data: { output: Output } };
  return { ...seeded, companyId, run, access, miraflores, use };
}

type Output = { resumen?: string; mensaje?: string; bloques: { ventas: string }[]; preparacion: { texto: string } };
const salesOf = (output: Output) => Number(/^S\/ ([\d,.]+)/.exec(output.bloques[0].ventas)![1]!.replaceAll(",", ""));

test("the sales summary of the branches adds up to the whole business", async () => {
  const s = await store();
  await s.sell({ number: 1001, createdAt: lima("2026-10-03T11:00"), items: 100, charge: 10 });
  await s.sell({ number: 1002, createdAt: lima("2026-10-04T11:00"), items: 40, branchId: s.miraflores });
  await s.sell({ number: 1003, createdAt: lima("2026-10-05T11:00"), items: 25, branchId: s.miraflores });

  const summary = salesSummaryTools[0]!;
  const whole = salesOf((await s.use(summary, october)).data.output);
  const main = salesOf((await s.use(summary, { ...october, sucursal: "Principal" })).data.output);
  const other = salesOf((await s.use(summary, { ...october, sucursal: "miraflores" })).data.output);
  expect([whole, main, other]).toEqual([175, 110, 65]);

  const [bestSellers, unsold] = productSalesTools;
  expect(bestSellers!.name).toBe("lo_mas_vendido");
  expect((await s.use(bestSellers!, { ...october, sucursal: "Miraflores" })).data.output.resumen).toContain("S/ 65.00 en productos");
  // Surco holds nothing, so the branch has no stocked product to check.
  expect((await s.use(unsold!, { ...october, sucursal: "Miraflores" })).data.output.mensaje).toBe("Ninguno de tus productos tiene stock hoy en el almacén Surco, así que no hay productos parados que revisar.");
});

test("an order waiting for stock names its warehouse, and Ver producto the units of each", async () => {
  const s = await store();
  const id = randomUUID() as OrderId;
  const context = { companyId: s.companyId, userId: s.access.userId, userName: "Ana", discountAuthority: "unlimited" as const };
  const number = await s.run(async () => {
    const created = await orders.create({ place: { kind: "register", branchId: s.miraflores }, pricing: "automatic_discounts", id, items: [{ variantId: s.variantId as VariantId, quantity: 1 as PositiveInteger }] }, context);
    if (!created.success) throw new Error(created.error.message);
    const order = await prisma.order.findUniqueOrThrow({ where: { id } });
    const paid = await orders.registerPayment({ orderId: id, paymentId: randomUUID() as PaymentId, amount: { amount: Number(order.total), currency: "PEN" },
      choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, context);
    if (!paid.success) throw new Error(paid.error.message);
    await prisma.order.update({ where: { id }, data: { delivery: pickup } });
    return Number(order.number);
  });

  const view = createOrderToolsModule(orderToolsDependencies).tools.find((tool) => tool.name === "ver_pedido")!;
  const output = (await s.use(view, { numero: String(number) })).data.output;
  expect(output.preparacion.texto).toContain("en el almacén Surco.");

  const found = await s.run(async () => await productToolsDependencies.find({ by: "sku", sku: "none" }, s.access));
  expect(found).toMatchObject({ success: true, data: { product: null } });
  const productId = await s.run(async () => (await prisma.productVariant.findUniqueOrThrow({ where: { id: s.variantId } })).productId);
  const detail = await s.run(async () => await productToolsDependencies.find({ by: "id", id: productId }, s.access));
  expect(detail).toMatchObject({ success: true, data: { product: { warehouses: ["Principal", "Surco"], variants: [{ stock: 10, byWarehouse: [{ warehouse: "Principal", stock: 10 }, { warehouse: "Surco", stock: 0 }] }] } } });
});
