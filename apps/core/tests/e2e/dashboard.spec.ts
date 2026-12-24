import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("the administrator goes from first steps to the dashboard, opens the payments to review from its counter and sees one less after reviewing one", async ({ page }) => {
  const email = `dashboard-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const fitsTheScreen = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Tienda del tablero", country: "PE" });
    const tenantId = companyId;
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/es-PE/dashboard");
    await browserExpect(page.getByRole("heading", { name: "Hola, Rosa" })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Primeros pasos" })).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Registra una venta" })).toHaveAttribute("href", "/es-PE/orders/new");
    await browserExpect(page.getByRole("link", { name: /Listo/ })).toHaveCount(0);

    const variantId = await withTenantIsolation(tenantId, async () => (await seedProduct({ name: "Polo", variants: [
      { attributes: { Talla: "S" }, sku: null, salePrice: 40, stock: 2 }, { attributes: { Talla: "M" }, sku: null, salePrice: 40, stock: 20 },
    ] })).variantIds[1]!);
    await page.reload();
    await browserExpect(page.getByRole("link", { name: "Crea un producto Listo" })).toBeVisible();
    expect(await fitsTheScreen()).toBe(true);

    for (let order = 0; order < 2; order += 1) {
      const id = crypto.randomUUID();
      expect((await page.request.post("/api/orders/pending", { data: { id, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
      const imageId = crypto.randomUUID();
      await withTenantIsolation(tenantId, async () => {
        await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } });
        await prisma.payment.create({ data: { id: crypto.randomUUID(), orderId: id, status: "reported", currency: "PEN", amount: null, method: null,
          data: { receiptImageId: imageId, reportedAt: new Date().toISOString() } } });
      });
    }
    await page.reload();
    await browserExpect(page.getByRole("heading", { name: "Por resolver hoy" })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Primeros pasos" })).toHaveCount(0);
    await browserExpect(page.getByRole("link", { name: /variante con stock bajo/ })).toHaveAttribute("href", "/es-PE/products?stock=low");
    await browserExpect(page.getByRole("link", { name: /^Por cobrar S\/\s80\.00 En toda la tienda · 2 pedidos$/ })).toHaveAttribute("href", "/es-PE/orders?unpaid=1");
    expect(await fitsTheScreen()).toBe(true);

    // The counter is tapped on the phone; the order is reviewed on a wider screen, where Ventas is a table.
    await page.getByRole("link", { name: "2 pagos por revisar" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/orders\?payment=to_review$/);
    await page.setViewportSize({ width: 1280, height: 800 });
    const rows = page.getByRole("table", { name: "Órdenes" }).locator("tbody tr");
    await browserExpect(rows).toHaveCount(2);
    await rows.first().getByRole("link").first().click();
    await page.getByRole("button", { name: /^Rechazar pago reportado el/ }).click();
    const rejection = page.getByRole("dialog", { name: "¿Rechazar este comprobante?" });
    await rejection.getByRole("button", { name: "Rechazar comprobante" }).click();
    await browserExpect(rejection).toHaveCount(0);

    await page.goto("/es-PE/dashboard");
    await browserExpect(page.getByRole("link", { name: "1 pago por revisar" })).toBeVisible();
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); });
    await systemPrisma.user.deleteMany({ where: { email } });
  }
});
