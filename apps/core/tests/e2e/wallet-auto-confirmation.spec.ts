import { browserExpect, expect, prepareVerifiedCompany, brandHostHeaders, subdomainOf, test } from "@core/tests/e2e/fixtures";
import { productEditing } from "@core/src/features/products/product-editing";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { signedUpSeller } from "@core/tests/support/test-seller";

test("a report whose checkout name matches the sender of a read Yape of the order total is confirmed automatically", async ({ page, request }) => {
  const email = `wallet-auto-${crypto.randomUUID()}@example.test`;
  const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedora", companyName: "Tienda", country: "PE" });
  const brand = brandHostHeaders(subdomainOf(tenantId));
  await withTenantIsolation(tenantId, async () => { await prisma.company.update({ where: { id: tenantId }, data: { catalogSubdomain: subdomainOf(tenantId) } }); });
  const product = await withTenantIsolation(tenantId, async () => productEditing.create({ name: "Cuaderno", currency: "PEN",
    options: [], variants: [{ values: [], sku: `WAL-${crypto.randomUUID()}`, salePrice: 25, initialStock: 2 }] }, await signedUpSeller()));
  expect(product.success).toBe(true);
  if (!product.success) return;
  const variantId = await withTenantIsolation(tenantId, async () => (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id);
  const orderId = crypto.randomUUID();
  expect((await page.request.post("/api/orders/pending", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  // The buyer already confirmed the checkout: the report is the next step of the order.
  await withTenantIsolation(tenantId, async () => {
    await prisma.orderBuyer.create({ data: { orderId, name: "Ana Torres", phone: "+51987654321" } });
    await prisma.order.update({ where: { id: orderId }, data: { checkoutEnabledAt: new Date(), checkoutConfirmedAt: new Date() } });
  });
  const imageId = crypto.randomUUID();
  await withTenantIsolation(tenantId, async () => await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } }));
  const report = await request.post(`/api/buyer/orders/${orderId}/reports`, { headers: brand, data: { paymentId: crypto.randomUUID(), receiptImageId: imageId } });
  expect(report.status()).toBe(201);
  // The seller's phone reads the Yape after the report: its sender matches the buyer's checkout name and nothing else of S/ 25.00 is pending.
  const read = await page.request.post("/api/wallet-payments", { data: { id: crypto.randomUUID(), provider: "yape", amount: { amount: 25, currency: "PEN" },
    senderName: "Ana Torres Rojas", code: "482", occurredAt: new Date().toISOString() } });
  expect(read.status()).toBe(201);
  await page.goto(`/es-PE/orders/${orderId}`);
  await expect.poll(async () => {
    await page.reload();
    return (await page.getByText("Confirmado automáticamente").count());
  }, { timeout: 30000, interval: 1000 }).toBeGreaterThan(0);
  await browserExpect(page.getByText("Pagado", { exact: true }).first()).toBeVisible();
  await browserExpect(page.getByText("Confirmado automáticamente · Cód. 482")).toBeVisible();
  await browserExpect(page.locator("#order-payments").getByText("Yape", { exact: true }).first()).toBeVisible();
});
