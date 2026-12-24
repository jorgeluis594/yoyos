import { browserExpect, expect, publishCatalog, storeUrl, subdomainOf, test } from "@core/tests/e2e/fixtures";
import { openEditor, saveCompanyAppearance } from "@core/tests/e2e/store-appearance-fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("a seller with a private design sees the Diseño a medida notice, changes the logo and previews the private look", async ({ page }) => {
  const email = `appearance-private-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await openEditor(page, email);
    const company = parseCompanyId(companyId);
    if (!company.success) throw new Error("Invalid company id");
    await withTenantIsolation(company.data, async () => { await seedProduct({ name: "Cuaderno", variants: [{ attributes: { Color: "Azul" }, salePrice: 10, stock: 3 }] }); });
    await saveCompanyAppearance(companyId, { theme: "boutique", withLogo: true });
    expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: company.data })).toEqual({ success: true, data: { change: "assigned" } });
    const subdomain = subdomainOf(companyId);
    await publishCatalog(companyId);

    await page.reload({ waitUntil: "networkidle" });
    await browserExpect(page.getByRole("heading", { name: "Diseño a medida" })).toBeVisible();
    await browserExpect(page.getByText("Yoyos lo hizo para tu marca")).toBeVisible();
    await browserExpect(page.getByRole("radio")).toHaveCount(0);
    await browserExpect(page.getByRole("status").filter({ hasText: "Diseño a medida · " })).toBeVisible();
    const frame = page.frameLocator('iframe[title="Vista previa de la tienda"]');
    await browserExpect(frame.locator('[data-store-theme-id="rosa"]')).toBeVisible();
    await page.getByRole("button", { name: "Checkout", exact: true }).click();
    await browserExpect(page.getByRole("status").filter({ hasText: "Diseño a medida · Datos de ejemplo" })).toBeVisible();
    await browserExpect(frame.locator('[data-store-theme-id="rosa"]')).toBeVisible();

    await page.getByRole("button", { name: "Quitar logo" }).click();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Apariencia actualizada", { exact: true })).toBeVisible();
    const row = await withTenantIsolation(company.data, async () => await prisma.companyCheckoutAppearance.findUniqueOrThrow({ where: { companyId } }));
    expect(row).toMatchObject({ logoImageId: null, theme: "boutique", customThemeId: "rosa" });

    // Buyers keep seeing the private theme, in the catalog and its product page.
    const buyer = await page.context().newPage();
    await buyer.goto(storeUrl(subdomain), { waitUntil: "networkidle" });
    await browserExpect(buyer.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "rosa");
    await buyer.getByRole("link", { name: /Cuaderno/ }).first().click();
    await browserExpect(buyer.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "rosa");

    // Removing the assignment returns the store to the saved public theme.
    expect(await storeAppearance.assignPrivateTheme({ privateTheme: null }, { companyId: company.data })).toEqual({ success: true, data: { change: "removed" } });
    await buyer.goto(storeUrl(subdomain), { waitUntil: "networkidle" });
    await browserExpect(buyer.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "boutique");
  } finally {
    if (companyId) {
      await withTenantIsolation(companyId, async () => {
        await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
        await prisma.companyCheckoutAppearance.deleteMany(); await prisma.image.deleteMany();
        await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId! } });
      });
    } else await systemPrisma.user.deleteMany({ where: { email } });
  }
});
