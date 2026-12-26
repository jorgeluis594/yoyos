import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { findOrderAggregate, findOrderContact, findOrderCustomer, saveOrderCustomer, savePendingOrder, setOrderCustomer } from "@core/src/features/orders/infrastructure/order-repository";
import { buildPendingOrder } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, ContactId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { CustomerId } from "@core/src/features/customers/domain/customer";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { BranchId } from "@core/src/features/branches/domain/branch";

async function fixture() {
  const [companyId, sellerId, productId, variantId, contactId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Order customer test", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await seedProduct({ id: productId, name: "Sample", qrCode: productId, variants: [{ id: variantId, attributes: { Size: "M" }, sku: `SKU-${variantId}`, salePrice: 0.1, qrCode: variantId, stock: 3n }] });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
  });
  const order = (number: number) => {
    const built = buildPendingOrder({ branchId: companyId as CompanyId as string as BranchId, number: number as OrderNumber, id: randomUUID() as OrderId, companyId: companyId as CompanyId, sellerId: sellerId as UserId,
      customer: { kind: "general_public" }, createdAt: new Date(), items: [{ id: randomUUID() as never, variantId: variantId as VariantId, productName: "Sample", variantAttributes: { Size: "M" }, sku: null, quantity: 1, unitPrice: { amount: 10, currency: "PEN" } }] });
    if (!built.success) throw new Error(built.error.message);
    return built.data;
  };
  return { companyId: companyId as CompanyId, contactId, order, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.contact.deleteMany();
      await prisma.customer.deleteMany();
      await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: sellerId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

test("setOrderCustomer ties the order to a customer, the aggregate carries it and findOrderCustomer reads the current data", async () => {
  const f = await fixture();
  const other = await fixture();
  try {
    const order = f.order(1001);
    const customerId = randomUUID() as CustomerId;
    await withTenantIsolation(f.companyId, async () => {
      expect(await withinTransaction(() => savePendingOrder(order))).toMatchObject({ success: true });
      expect(await findOrderCustomer(order.id, f.companyId)).toEqual({ success: true, data: { customer: null } });
      expect((await findOrderAggregate(order.id, f.companyId)).success && (await findOrderAggregate(order.id, f.companyId) as { data: { customerId?: string } }).data.customerId).toBeFalsy();
      await prisma.customer.create({ data: { id: customerId, createdAt: new Date(), name: "Carla", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912" } });
      expect(await withinTransaction(() => setOrderCustomer(order.id, f.companyId, customerId))).toEqual({ success: true, data: null });
      expect(await findOrderAggregate(order.id, f.companyId)).toMatchObject({ success: true, data: { customerId } });
      expect(await findOrderCustomer(order.id, f.companyId)).toEqual({ success: true,
        data: { customer: { id: customerId, name: "Carla", phone: "+51977909427", document: { type: "national_id", number: "45678912" }, favoritePaymentMethodId: null } } });
      expect(await findOrderCustomer(randomUUID() as OrderId, f.companyId)).toEqual({ success: true, data: null });
      expect(await withinTransaction(() => setOrderCustomer(order.id, f.companyId, null))).toEqual({ success: true, data: null });
      expect(await findOrderCustomer(order.id, f.companyId)).toEqual({ success: true, data: { customer: null } });
    });
    await withTenantIsolation(other.companyId, async () => {
      expect(await findOrderCustomer(order.id, other.companyId)).toEqual({ success: true, data: null });
      expect(await withinTransaction(() => setOrderCustomer(order.id, other.companyId, null))).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    });
  } finally { await f.cleanup(); await other.cleanup(); }
});

test("findOrderContact reads the buyer's contact without a lock and is null without a buyer contact", async () => {
  const f = await fixture();
  try {
    const order = f.order(1001);
    await withTenantIsolation(f.companyId, async () => {
      await withinTransaction(() => savePendingOrder(order));
      expect(await findOrderContact(order.id, f.companyId)).toEqual({ success: true, data: null });
      await withinTransaction(() => saveOrderCustomer(order.id, f.companyId, { contactId: f.contactId as ContactId, name: null, phone: null }));
      expect(await findOrderContact(order.id, f.companyId)).toEqual({ success: true, data: f.contactId });
      await withinTransaction(() => saveOrderCustomer(order.id, f.companyId, { contactId: null, name: "Ana", phone: "+51987654321" }));
      expect(await findOrderContact(order.id, f.companyId)).toEqual({ success: true, data: null });
      expect(await findOrderContact(randomUUID() as OrderId, f.companyId)).toEqual({ success: true, data: null });
    });
  } finally { await f.cleanup(); }
});
