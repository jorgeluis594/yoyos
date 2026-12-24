import { randomUUID } from "node:crypto";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { orders } from "@core/src/features/orders/composition";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { confirmPayment, voidPayment, type PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { CompanyId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { findOrderAggregate, savePayment, updatePayment } from "@core/src/features/orders/infrastructure/order-repository";
import { salesFiguresStatement } from "@core/src/features/orders/infrastructure/sales-summary-repository";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { removeStores, seedStore } from "@core/tests/support/sales-load-fixture";

async function fixture() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const variantId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Copy test", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await seedProduct({ id: randomUUID(), name: "Sample", qrCode: randomUUID(), variants: [{ id: variantId, attributes: { Size: "M" }, sku: `SKU-${variantId}`, salePrice: 0.1, qrCode: variantId, stock: 3n }] });
  });
  return { companyId: companyId as CompanyId, sellerId: sellerId as UserId, variantId: variantId as VariantId, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.companyPaymentMethod.deleteMany();
      await prisma.image.deleteMany();
      await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: sellerId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

const now = new Date("2026-12-13T10:00:00.000Z");
const confirmedBy = (userId: UserId) => ({ kind: "seller" as const, userId });

test("stores and reads back a payment's method id and copy through confirm and void", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const methodId = randomUUID() as PaymentMethodId;
      await prisma.companyPaymentMethod.create({ data: { id: methodId, kind: "bank_transfer", name: "BCP", nameKey: "bcp", visibleToBuyers: true, position: 0,
        details: { bank: "BCP", holder: "Ana", accountNumber: "0012", cci: null }, createdAt: now, updatedAt: now } });
      const orderId = randomUUID() as OrderId;
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: f.variantId, quantity: 2 as PositiveInteger }] }, { companyId: f.companyId, userId: f.sellerId });
      expect(created).toMatchObject({ success: true });
      const copy = { id: methodId, name: "BCP", kind: "bank_transfer" as const, bank: "BCP", holder: "Ana", accountNumber: "0012", cci: null };
      const confirmed = confirmPayment({ id: randomUUID() as PaymentId, orderId, source: "manual", amount: { amount: 0.2, currency: "PEN" }, method: "bank_transfer",
        paymentMethod: copy, deductStockIfPartial: false, confirmedBy: confirmedBy(f.sellerId), confirmedAt: now }, null);
      if (!confirmed.success) throw new Error("Expected a confirmed payment");
      expect(await withinTransaction(() => savePayment(confirmed.data, f.companyId))).toMatchObject({ success: true });
      const row = await prisma.payment.findUniqueOrThrow({ where: { id: confirmed.data.id } });
      expect(row).toMatchObject({ paymentMethodId: methodId, paymentMethodName: "BCP" });
      expect(row.data).toMatchObject({ paymentMethod: { kind: "bank_transfer", bank: "BCP", holder: "Ana", accountNumber: "0012", cci: null } });
      expect(JSON.stringify(row.data)).not.toContain(methodId);
      expect(await findOrderAggregate(orderId, f.companyId)).toMatchObject({ success: true, data: { payments: [{ status: "confirmed", paymentMethod: copy }] } });

      const voided = voidPayment(confirmed.data, f.sellerId, now);
      if (!voided.success) throw new Error("Expected a voided payment");
      expect(await withinTransaction(() => updatePayment(voided.data, f.companyId, "confirmed"))).toMatchObject({ success: true });
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: confirmed.data.id } })).toMatchObject({ status: "voided", paymentMethodId: methodId, paymentMethodName: "BCP" });
      expect(await findOrderAggregate(orderId, f.companyId)).toMatchObject({ success: true, data: { payments: [{ status: "voided", paymentMethod: copy }] } });
    });
  } finally { await f.cleanup(); }
});

test("reads a stored payment with a method id and no copied text data as invalid stored data", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const methodId = randomUUID();
      await prisma.companyPaymentMethod.create({ data: { id: methodId, kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: now, updatedAt: now } });
      const orderId = randomUUID() as OrderId;
      await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: f.variantId, quantity: 1 as PositiveInteger }] }, { companyId: f.companyId, userId: f.sellerId });
      await prisma.payment.create({ data: { id: randomUUID(), orderId, status: "confirmed", amount: new Prisma.Decimal("0.1"), currency: "PEN", method: "cash",
        paymentMethodId: methodId, paymentMethodName: "Efectivo", data: { confirmedAt: now.toISOString(), confirmedBy: { kind: "seller", userId: f.sellerId }, evidence: { kind: "manual" } } } });
      expect(await findOrderAggregate(orderId, f.companyId)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    });
  } finally { await f.cleanup(); }
});

test("reads the sales summary payments with an index-only scan of the covering index", async () => {
  const admin = new pg.Client({ connectionString: process.env.MIGRATION_TEST_DATABASE_URL });
  await admin.connect();
  const store = await seedStore(admin, { companyId: randomUUID(), start: "2026-01-01", end: "2027-01-01", ordersPerDay: 6, products: 20 });
  try {
    await admin.query('VACUUM ANALYZE "Payment"');
    await admin.query('VACUUM ANALYZE "Order"');
    const columns = await admin.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'Payment_companyId_orderId_covering_idx'`);
    expect(columns.rows[0]?.indexdef).toContain('INCLUDE (status, amount, method, "walletProvider", "paymentMethodName")');
    const statement = salesFiguresStatement({ current: { from: new Date("2026-03-01T05:00:00Z"), before: new Date("2026-04-01T05:00:00Z") },
      previous: { from: new Date("2026-02-01T05:00:00Z"), before: new Date("2026-03-01T05:00:00Z") } }, store.companyId as CompanyId);
    // Every other way to reach a payment is switched off, so the plan has an index-only probe only when the index holds every column the statement reads.
    const plan = await withTenantIsolation(store.companyId, async () => {
      const run = await withinTransaction(async () => {
        for (const setting of ["enable_seqscan", "enable_bitmapscan", "enable_indexscan"]) await prisma.$queryRaw`SELECT set_config(${setting}, 'off', true)`;
        return ok(await prisma.$queryRaw<{ "QUERY PLAN": unknown }[]>(Prisma.sql`EXPLAIN (FORMAT JSON) ${statement}`));
      });
      return run.success ? run.data : [];
    });
    type Node = { "Node Type": string; "Index Name"?: string; "Relation Name"?: string; Plans?: Node[] };
    const nodesOf = (node: Node): Node[] => [node, ...(node.Plans ?? []).flatMap(nodesOf)];
    const nodes = nodesOf((plan[0]!["QUERY PLAN"] as { Plan: Node }[])[0]!.Plan);
    const onPayment = nodes.filter((node) => node["Relation Name"] === "Payment" || node["Index Name"]?.startsWith("Payment_"));
    expect(onPayment.length).toBeGreaterThan(0);
    expect(onPayment.every((node) => node["Node Type"] === "Index Only Scan" && node["Index Name"] === "Payment_companyId_orderId_covering_idx")).toBe(true);
  } finally { await removeStores(admin, [store.companyId]); await admin.end(); }
});
