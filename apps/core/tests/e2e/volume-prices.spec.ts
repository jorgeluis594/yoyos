import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { addToOrder, orderTotal } from "@core/tests/e2e/order-view-helpers";

test("a variant with tiers sells 12 in Nueva venta at 8.00 and the order keeps 96.00 after the tiers change", async ({ page }) => {
  const email = `volume-prices-${crypto.randomUUID()}@example.test`;
  try {
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedor Tramos", companyName: "Tramos", country: "PE" });
    const seeded = await withTenantIsolation(tenantId, () => seedProduct({ name: "Polo básico", variants: [{ attributes: {}, salePrice: 10, stock: 40, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }] }));
    const [productId, variantId] = [seeded.productId, seeded.variantIds[0]!];

    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Polo básico");
    const quantity = page.getByLabel(/^Cantidad: Polo básico/);
    await quantity.fill("9");
    await browserExpect(orderTotal(page)).toHaveText(/90\.00/);
    await quantity.fill("12");
    await browserExpect(page.getByText(/8\.00 c\/u/)).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText(/96\.00/);
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/orders\/[0-9a-f-]+$/);
    const orderId = page.url().split("/").at(-1)!;
    expect(await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json()).toMatchObject({ total: { amount: 96 }, items: [{ unitPrice: { amount: 8 }, quantity: 12 }] });

    // The seller changes the tiers through the API: the stored order is not touched.
    const patched = await page.request.patch(`/api/products/${productId}/variants/${variantId}`, { data: { volumePrices: [{ minQuantity: 10, unitPrice: 7 }] } });
    expect(patched.status()).toBe(200);
    await page.reload();
    await browserExpect(page.getByText(/8\.00 c\/u/)).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText(/96\.00/);

    // Editing the quantity estimates the current tier before saving, and the stored amount is the one estimated.
    await page.getByLabel(/^Cantidad: Polo básico/).fill("15");
    await browserExpect(page.getByText(/7\.00 c\/u/)).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText(/105\.00/);
    await browserExpect(page.getByText("El total final se calcula al guardar con los precios vigentes.")).toBeVisible();
    await page.getByRole("button", { name: "Guardar cambios" }).first().click();
    await browserExpect(page.getByText("Cambios guardados.", { exact: true })).toBeVisible();
    expect(await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json()).toMatchObject({ total: { amount: 105 }, items: [{ unitPrice: { amount: 7 }, quantity: 15 }] });
  } finally {
    const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.orderBuyer.deleteMany(); await prisma.order.deleteMany();
      await prisma.productVariantVolumePrice.deleteMany();
      await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
    });
    await systemPrisma.user.deleteMany({ where: { email } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => await prisma.company.delete({ where: { id: user.companyId! } }));
  }
});
