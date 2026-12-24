import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import { findOrderForUpdate } from "@core/src/features/orders/infrastructure/order-repository";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts/infrastructure/contact-repository";
import { parseBuyer } from "@core/src/features/orders/domain/checkout";
import { seedProduct, deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { CompanyId, OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { CustomerDocument, DocumentNumber } from "@core/src/features/customers/domain/customer";

const dni = (number: string): CustomerDocument => ({ type: "national_id", number: number as DocumentNumber });
const total = { amount: 0.1, currency: "PEN" as const };

async function company(name: string) {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const contactId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name, country: "PE", catalogSubdomain: `t3-${companyId.slice(0, 8)}` } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await seedProduct({ id: productId, name: "Polo", qrCode: productId, variants: [{ id: variantId, attributes: { Size: "M" }, sku: `SKU-${variantId}`, salePrice: 0.1, qrCode: variantId, stock: 3n }] });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}-2@lid` } });
  });
  const context = { companyId: companyId as CompanyId, userId: sellerId as UserId };
  /** A pending checkout, optionally of a WhatsApp chat order that starts tied to its contact's empty customer. */
  async function pending(options: { chat?: boolean; billing?: unknown } = {}) {
    return withTenantIsolation(companyId, async () => {
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: randomUUID() as OrderId, items: [{ variantId: variantId as VariantId, quantity: 1 as PositiveInteger }] }, context);
      if (!created.success) throw new Error("Fixture creation failed");
      if (options.chat) {
        const customer = await withinTransaction(() => ensureCustomerForContact(contactId));
        if (!customer.success) throw new Error("Fixture customer failed");
        await prisma.orderBuyer.create({ data: { orderId: created.data.id, contactId, phone: "+51999999999" } });
        await prisma.order.update({ where: { id: created.data.id }, data: { customerId: customer.data.customerId } });
      }
      if (options.billing) await prisma.order.update({ where: { id: created.data.id }, data: { billing: options.billing as never } });
      const enabled = await orders.enableCheckout(created.data.id, context);
      if (!enabled.success) throw new Error("Fixture enable failed");
      return { companyId: context.companyId, orderId: created.data.id };
    });
  }
  async function cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.contact.deleteMany();
      await prisma.customer.deleteMany();
      await deleteSeededProducts();
      await prisma.image.deleteMany();
      await systemPrisma.user.delete({ where: { id: sellerId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  }
  return { companyId, contactId, context, pending, cleanup };
}

const buyerInput = (name: string, phone: string, document?: CustomerDocument) => {
  const buyer = parseBuyer({ name, phone });
  if (!buyer.success) throw new Error("Invalid test buyer");
  return { ...buyer.data, ...document ? { document } : {} };
};

test("checkout with document and invoice ties the customer, adds the document and saves tax billing in one transaction", async () => {
  const f = await company("Checkout customers");
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  try {
    const carla = await withTenantIsolation(f.companyId, async () => await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427" } }));
    const access = await f.pending();
    const invoice = { taxId: "20601234567" as DocumentNumber, name: "Comercial Kira S.A.C.", address: null };
    const result = await orders.confirmCheckout({ buyer: buyerInput("Carla R. Ríos", "+51977909427", dni("45678912")), invoice, expectedTotal: total }, access);
    expect(result).toMatchObject({ success: true });
    await withTenantIsolation(f.companyId, async () => {
      const customers = await prisma.customer.findMany();
      expect(customers).toHaveLength(1);
      expect(customers[0]).toMatchObject({ id: carla.id, name: "Carla R. Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912",
        lastBilling: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } });
      expect(await prisma.order.findUniqueOrThrow({ where: { id: access.orderId } })).toMatchObject({ customerId: carla.id,
        billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null }, checkoutConfirmedAt: expect.any(Date) });
    });
    const events = info.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => String(fields.event).startsWith("customer_"));
    expect(events.map((fields) => fields.event)).toEqual(expect.arrayContaining(["customer_resolved", "customer_identity_updated"]));
    expect(events.every((fields) => fields.orderNumber !== undefined && !("orderId" in fields))).toBe(true);
    expect(JSON.stringify(events)).not.toContain(access.orderId);
  } finally { info.mockRestore(); await f.cleanup(); }
});

test("a failed confirmation leaves no customer created", async () => {
  const f = await company("Checkout failure");
  try {
    const access = await f.pending();
    expect(await orders.confirmCheckout({ buyer: buyerInput("Ana", "+51911222333", dni("45678912")), expectedTotal: { amount: 99, currency: "PEN" } }, access))
      .toMatchObject({ error: { code: "TOTAL_CHANGED" } });
    expect(await orders.confirmCheckout({ buyer: buyerInput("Ana", "+51911222333"), invoice: { taxId: "20601234567" as DocumentNumber, name: " ", address: null }, expectedTotal: total }, access))
      .toMatchObject({ error: { code: "INVALID_BUYER", field: "invoice.name" } });
    await withTenantIsolation(f.companyId, async () => {
      expect(await prisma.customer.count()).toBe(0);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: access.orderId } })).toMatchObject({ customerId: null, billing: null, checkoutConfirmedAt: null });
    });
  } finally { await f.cleanup(); }
});

test("a chat order confirmed with another customer's phone moves the contact and the order to that customer", async () => {
  const f = await company("Checkout chat");
  try {
    const carla = await withTenantIsolation(f.companyId, async () => await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427" } }));
    const access = await f.pending({ chat: true });
    expect(await orders.confirmCheckout({ buyer: buyerInput("Carla Ríos", "+51977909427"), expectedTotal: total }, access)).toMatchObject({ success: true });
    await withTenantIsolation(f.companyId, async () => {
      expect(await prisma.order.findUniqueOrThrow({ where: { id: access.orderId } })).toMatchObject({ customerId: carla.id });
      expect(await prisma.contact.findUniqueOrThrow({ where: { id: f.contactId } })).toMatchObject({ customerId: carla.id });
    });
  } finally { await f.cleanup(); }
});

test("concurrent chat message and checkout on the same contact do not deadlock", async () => {
  const f = await company("Checkout deadlock");
  try {
    const access = await f.pending({ chat: true });
    const holding = Promise.withResolvers<void>();
    // A chat message locks the contact, then the order: the checkout takes them in the same order, so it only waits.
    const chatMessage = withTenantIsolation(f.companyId, () => withinTransaction(async () => {
      const locked = await lockContact(f.contactId);
      holding.resolve();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const order = await findOrderForUpdate(access.orderId, f.context.companyId);
      return locked.success && order.success ? ok(true) : err({ code: "FAILED" as const, message: "locks failed" });
    }));
    await holding.promise;
    const confirmation = await orders.confirmCheckout({ buyer: buyerInput("Luis Paredes", "+51911222333"), expectedTotal: total }, access);
    expect(confirmation).toMatchObject({ success: true });
    expect(await chatMessage).toEqual({ success: true, data: true });
  } finally { await f.cleanup(); }
});

test("lookup answers the same no match for another company's customer and for an unknown document", async () => {
  const mine = await company("Lookup mine");
  const other = await company("Lookup other");
  try {
    await withTenantIsolation(other.companyId, async () => await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912" } }));
    await withTenantIsolation(mine.companyId, async () => await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Rosa Díaz", phone: "+51988111222", documentType: "national_id", documentNumber: "11112222" } }));
    const access = await mine.pending();
    const document = (number: string) => orders.lookupCheckoutCustomer({ kind: "document", document: dni(number) }, access);
    expect(await document("45678912")).toEqual({ match: null });
    expect(await document("99999999")).toEqual({ match: null });
    expect(await document("11112222")).toEqual({ match: { name: "Rosa Díaz", phone: "+51988111222" } });
    expect(await orders.lookupCheckoutCustomer({ kind: "phone", phone: "+51988111222" }, access)).toEqual({ match: { name: "Rosa Díaz" } });
    expect(await orders.lookupCheckoutCustomer({ kind: "phone", phone: "+51977909427" }, access)).toEqual({ match: null });
    // Another company's link, a confirmed checkout and an unknown order all answer the same.
    expect(await orders.lookupCheckoutCustomer({ kind: "document", document: dni("11112222") }, { companyId: other.context.companyId, orderId: access.orderId })).toEqual({ match: null });
    expect(await orders.confirmCheckout({ buyer: buyerInput("Rosa Díaz", "+51988111222"), expectedTotal: total }, access)).toMatchObject({ success: true });
    expect(await document("11112222")).toEqual({ match: null });
  } finally { await mine.cleanup(); await other.cleanup(); }
});
