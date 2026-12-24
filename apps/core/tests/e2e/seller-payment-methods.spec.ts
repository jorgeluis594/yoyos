import { formatCurrency } from "@core/app/format-currency";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedCashMethod, seedTransferMethod } from "@core/tests/support/payment-method-seed";
import { addPayment, addToOrder, orderTotal } from "@core/tests/e2e/order-view-helpers";

test("a seller records a sale with a transfer method and the order shows its name after the method is renamed", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  const email = `seller-methods-${crypto.randomUUID()}@example.test`;
  try {
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Seller Methods", companyName: "Methods company", country: "PE" });
    await withTenantIsolation(tenantId, () => seedProduct({ name: "Cuaderno POS", variants: [{ attributes: { Size: "M" }, sku: "POS-M", salePrice: 40, stock: 3 }] }));
    const methodId = await withTenantIsolation(tenantId, async () => {
      await seedCashMethod("Efectivo", { position: 0 });
      return seedTransferMethod("Interbank", { position: 1, bank: "Interbank", holder: "Ana Torres", accountNumber: "0034567" });
    });

    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Cuaderno POS", "M");
    await browserExpect(orderTotal(page)).toHaveText(formatCurrency(40, "PEN", "es"));
    await addPayment(page, "Interbank");
    await page.getByLabel("Importe recibido").fill("40");
    await browserExpect(page.getByRole("combobox", { name: "Medio de pago" })).toContainText("Interbank");
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/orders\/[0-9a-f-]+$/);
    const orderId = page.url().split("/").at(-1)!;
    await browserExpect(page.locator("#order-payments")).toContainText("Interbank");

    // Renaming the method later never changes what the order shows.
    const renamed = await page.request.put(`/api/company/payment-methods/${methodId}`, { data: { version: 1, kind: "bank_transfer", name: "Interbank soles", visibleToBuyers: true,
      bank: "Interbank", holder: "Ana Torres", accountNumber: "0034567", cci: null, imageId: null } });
    expect(renamed.ok()).toBe(true);
    await page.reload();
    await browserExpect(page.locator("#order-payments")).toContainText("Interbank");
    await browserExpect(page.locator("#order-payments")).not.toContainText("Interbank soles");
    expect(await (await page.request.get(`/api/orders/${orderId}/payment-methods`)).json()).toMatchObject({
      payments: [{ kind: "bank_transfer", paymentMethod: { id: methodId, name: "Interbank" } }] });
  } finally {
    const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.orderBuyer.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.companyPaymentMethod.deleteMany();
    });
    await systemPrisma.user.deleteMany({ where: { email } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: user.companyId! } }); });
  }
});
