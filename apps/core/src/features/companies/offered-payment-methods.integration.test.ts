import { randomUUID } from "node:crypto";
import { afterAll, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { seedProduct, deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import { seedCashMethod, seedTransferMethod, seedWalletMethod } from "@core/tests/support/payment-method-seed";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";

// The integration project has no image storage: URLs are faked so that a verified wallet's QR resolves, as it does in production.
const unresolvable = new Set<string>();
vi.mock("@core/src/shared/images", async (importOriginal) => ({ ...await importOriginal<typeof import("@core/src/shared/images")>(),
  resolvePublicImages: vi.fn(async (ids: readonly string[]) => ok({ images: ids.filter((id) => !unresolvable.has(id)).map((id) => ({ id, url: `https://cdn.example/${id}` })), failures: [] })) }));

const companies: string[] = [];

afterAll(async () => {
  for (const companyId of companies) await withTenantIsolation(companyId, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.orderBuyer.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await deleteSeededProducts();
    await prisma.companyPaymentMethod.deleteMany();
    await prisma.image.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
});

/** A company with a buyer-confirmed order; its payment methods are seeded by each test inside its tenant context. */
async function company(seed: () => Promise<void>) {
  const companyId = randomUUID();
  const orderId = randomUUID();
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Offered", country: "PE" } });
    await seed();
    const productId = randomUUID();
    const variantId = randomUUID();
    await seedProduct({ id: productId, name: "Camisa", qrCode: productId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 10, qrCode: variantId }] });
    await prisma.order.create({ data: { branchId: getCompanyId(), id: orderId, number: 1001n, fromCatalog: true, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date(),
      checkoutEnabledAt: new Date(), checkoutConfirmedAt: new Date(), buyer: { create: { name: "Ana", phone: "+51987654321" } },
      items: { create: { variantId, productName: "Camisa", variantAttributes: { Talla: "M" }, sku: `SKU-${variantId}`, quantity: 1n, unitPrice: 10, subtotal: 10 } } } });
  });
  return { companyId, orderId };
}

const image = async () => (await prisma.image.create({ data: { storageKey: `test/${randomUUID()}` } })).id;

const buyerNames = async ({ companyId, orderId }: { companyId: string; orderId: string }) => {
  const view = await orders.getBuyerPaymentView(orderId, companyId as CompanyId);
  if (!view.success) throw new Error(`buyer view failed: ${view.error.code}`);
  return view.data.methods.map((method) => method.name);
};

test("serves the checkout view with the visible methods in list order", async () => {
  const seller = await company(async () => {
    await seedTransferMethod("Interbank", { position: 0 });
    await seedWalletMethod("Yape Rosa", { position: 1, imageId: await image() });
    await seedTransferMethod("BCP", { position: 2 });
    await seedWalletMethod("Yape Carla", { position: 3, imageId: await image() });
  });
  expect(await buyerNames(seller)).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla"]);
  const view = await orders.getBuyerPaymentView(seller.orderId, seller.companyId as CompanyId);
  expect(view.success && view.data.methods[0]).toMatchObject({ id: expect.any(String), name: "Interbank", method: "bank_transfer", accountNumber: "00123" });
});

test("leaves a hidden method, a cash method and a deleted method out of the checkout view", async () => {
  const seller = await company(async () => {
    await seedCashMethod("Efectivo", { position: 0 });
    await seedTransferMethod("BCP", { position: 1, visibleToBuyers: false });
    await seedTransferMethod("Antiguo", { position: 2, deletedAt: new Date() });
    await seedTransferMethod("Interbank", { position: 3 });
  });
  expect(await buyerNames(seller)).toEqual(["Interbank"]);
});

test("offers nothing when the company has only cash or hidden methods", async () => {
  const seller = await company(async () => {
    await seedCashMethod("Efectivo", { position: 0 });
    await seedTransferMethod("BCP", { position: 1, visibleToBuyers: false });
  });
  expect(await buyerNames(seller)).toEqual([]);
});

test("buyer view leaves out a wallet whose QR image url does not resolve", async () => {
  const broken = randomUUID();
  const seller = await company(async () => {
    await prisma.image.create({ data: { id: broken, storageKey: `test/${broken}` } });
    await seedWalletMethod("Yape Rosa", { position: 0, imageId: broken });
    await seedTransferMethod("BCP", { position: 1 });
  });
  unresolvable.add(broken);
  try {
    expect(await buyerNames(seller)).toEqual(["BCP"]);
  } finally { unresolvable.delete(broken); }
});

test("store-appearance checkout preview lists exactly what the checkout offers", async () => {
  const seller = await company(async () => {
    await seedWalletMethod("Yape Rosa", { position: 0, imageId: await image() });
    await seedTransferMethod("BCP", { position: 1, visibleToBuyers: false });
    await seedTransferMethod("Interbank", { position: 2 });
    await seedCashMethod("Efectivo", { position: 3 });
  });
  const preview = await withTenantIsolation(seller.companyId, () => storeAppearance.getPreview(seller.companyId as never));
  expect(preview.success && preview.data.paymentMethods?.map((method) => method.name)).toEqual(["Yape Rosa", "Interbank"]);
  expect(await buyerNames(seller)).toEqual(["Yape Rosa", "Interbank"]);
});

test("a private design shows its first-time method on the customer's first checkout and their «Pago favorito» afterwards", async () => {
  const ids = { first: randomUUID(), favorite: randomUUID(), customer: randomUUID(), later: randomUUID() };
  const seller = await company(async () => {
    await seedTransferMethod("Primera vez", { id: ids.first, position: 0, visibleToBuyers: false });
    await seedWalletMethod("Favorito", { id: ids.favorite, position: 1, imageId: await image() });
    await seedTransferMethod("Interbank", { position: 2 });
  });
  const fixed = { firstTimeMethodId: ids.first, favoriteMethodId: ids.favorite };
  const names = async (orderId: string) => {
    const view = await orders.getBuyerPaymentView(orderId, seller.companyId as CompanyId, fixed);
    if (!view.success) throw new Error(`buyer view failed: ${view.error.code}`);
    return view.data.methods.map((method) => method.name);
  };
  await withTenantIsolation(seller.companyId, async () => {
    await prisma.customer.create({ data: { id: ids.customer, name: "Ana", phone: "+51987654321", createdAt: new Date() } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { customerId: ids.customer, checkoutConfirmedAt: new Date("2026-12-01T10:00:00Z") } });
  });
  expect(await names(seller.orderId)).toEqual(["Primera vez"]);

  // The first confirmation made the favorite: the first order keeps its first-time method, the next checkout shows the favorite.
  await withTenantIsolation(seller.companyId, async () => {
    await prisma.customer.update({ where: { id: ids.customer }, data: { favoritePaymentMethodId: ids.favorite } });
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: seller.orderId } });
    await prisma.order.create({ data: { branchId: getCompanyId(), id: ids.later, number: 1002n, fromCatalog: true, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date(), customerId: ids.customer,
      checkoutEnabledAt: new Date(), checkoutConfirmedAt: new Date("2026-12-05T10:00:00Z"), buyer: { create: { name: "Ana", phone: "+51987654321" } },
      items: { create: { variantId: item.variantId, productName: item.productName, variantAttributes: item.variantAttributes ?? {}, sku: item.sku, quantity: item.quantity, unitPrice: item.unitPrice, subtotal: item.subtotal } } } });
  });
  expect(await names(seller.orderId)).toEqual(["Primera vez"]);
  expect(await names(ids.later)).toEqual(["Favorito"]);
  // Without the design every visible method is offered, as before.
  expect(await buyerNames({ companyId: seller.companyId, orderId: ids.later })).toEqual(["Favorito", "Interbank"]);

  // A deleted fixed method never leaves the buyer without a way to pay.
  await withTenantIsolation(seller.companyId, async () => { await prisma.companyPaymentMethod.update({ where: { id: ids.first }, data: { deletedAt: new Date() } }); });
  expect(await names(seller.orderId)).toEqual(["Favorito", "Interbank"]);
});
