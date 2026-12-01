import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

async function cleanUp(email: string, companyId: string | undefined) {
  if (!companyId) return;
  await withTenantIsolation(companyId, async () => {
    await prisma.productVariantVolumePrice.deleteMany();
    await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
    await systemPrisma.user.deleteMany({ where: { email } }); await prisma.company.delete({ where: { id: companyId } });
  });
}

test("the seller adds two tiers in the product form and the link reads «Precios por volumen · 2 tramos» after saving", async ({ page }) => {
  const email = `volume-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Volumen", companyName: "Empresa Volumen", country: "PE" });
    await page.goto("/es-PE/products/new");
    await page.getByLabel("Nombre *").fill("Polo básico");
    await page.getByLabel("Precio de venta (PEN) *").fill("10");
    await browserExpect(page.getByRole("button", { name: "Agregar precios por volumen" })).toHaveText("+ Precios por volumen");

    await page.getByRole("button", { name: "Agregar precios por volumen" }).click();
    await browserExpect(page.getByRole("dialog", { name: "Precios por volumen" })).toBeVisible();
    await page.getByLabel("Desde, tramo 1").fill("10");
    await page.getByLabel("Precio por unidad, tramo 1").fill("8");
    await page.getByRole("button", { name: "Agregar tramo" }).click();
    await page.getByLabel("Desde, tramo 2").fill("50");
    await page.getByLabel("Precio por unidad, tramo 2").fill("6");
    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: "Precios por volumen, 2 tramos" })).toHaveText("Precios por volumen · 2 tramos");

    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);
    await browserExpect(page.getByRole("button", { name: "Precios por volumen, 2 tramos" })).toHaveText("Precios por volumen · 2 tramos");

    const stored = await withTenantIsolation(companyId, async () => await prisma.productVariantVolumePrice.findMany({ orderBy: { minQuantity: "asc" } }));
    expect(stored.map((tier) => [tier.minQuantity, Number(tier.unitPrice)])).toEqual([[10, 8], [50, 6]]);
  } finally {
    await cleanUp(email, companyId);
  }
});
