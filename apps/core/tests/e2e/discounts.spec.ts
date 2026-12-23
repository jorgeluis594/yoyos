import { randomUUID } from "node:crypto";
import { browserExpect, chooseOption, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("an administrator manages promotions, a lost answer included, and the sellers' cap", async ({ page }) => {
  const email = `discounts-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Descuentos", companyName: "Empresa Descuentos", country: "PE" });
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
  try {
    await withTenantIsolation(companyId, () => seedProduct({ name: "Polo básico", variants: [{ salePrice: 50, stock: 5 }] }));
    await page.goto("/es-PE/dashboard");
    await page.getByRole("link", { name: "Descuentos" }).click();
    await browserExpect(page.getByText("Aún no tienes descuentos.", { exact: false })).toBeVisible();
    await shot("01-empty");

    await page.getByRole("button", { name: "Nuevo descuento" }).first().click();
    await page.getByRole("menuitem", { name: "Promoción de producto" }).click();
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page.getByText("Escribe un nombre.")).toBeVisible();
    await browserExpect(page.getByText("Elige al menos un producto.")).toBeVisible();
    await page.getByLabel("Nombre").fill("Semana del polo");
    await page.getByLabel("Porcentaje de rebaja").fill("20");
    await page.getByLabel("Hasta").fill("2030-12-27");
    await page.getByRole("button", { name: "Elegir productos" }).click();
    await page.getByRole("combobox", { name: "Buscar por nombre" }).click();
    await page.getByRole("option", { name: "Polo básico" }).click();
    await shot("02-picker");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Listo · 1 elegido" }).click();
    await browserExpect(page.getByText("Antes S/ 50.00, ahora S/ 40.00")).toBeAttached();
    await shot("03-form");

    // The server saves and the answer is lost: the form verifies and ends with one promotion.
    let lost = false;
    await page.route("**/discounts/promotions/new.data*", async (route) => {
      if (lost || route.request().method() !== "POST") return route.fallback();
      lost = true;
      await route.fetch();
      await route.fulfill({ status: 502, body: "gateway" });
    });
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/discounts$/);
    await browserExpect(page.getByText("Promoción creada.", { exact: true })).toBeVisible();
    browserExpect(lost).toBe(true);
    await browserExpect(page.getByRole("row", { name: /Semana del polo/ })).toContainText("Activa");
    await withTenantIsolation(companyId, async () => { browserExpect(await prisma.productPromotion.count()).toBe(1); });
    await shot("04-list");

    await page.getByRole("button", { name: "Apagar Semana del polo" }).click();
    await page.getByRole("button", { name: "Apagar promoción" }).click();
    await browserExpect(page.getByText("Promoción apagada.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("row", { name: /Semana del polo/ })).toContainText("Apagada");

    // Another administrator changes it while it is open: saving is refused and Recargar reads it again.
    await page.getByRole("link", { name: "Editar Semana del polo" }).click();
    await page.getByLabel("Nombre").fill("Mi cambio");
    await withTenantIsolation(companyId, async () => { await prisma.productPromotion.updateMany({ data: { name: "Cambio ajeno", version: 2 } }); });
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Este descuento cambió mientras lo editabas.")).toBeVisible();
    await shot("05-changed");
    await page.getByRole("button", { name: "Recargar" }).click();
    await browserExpect(page.getByLabel("Nombre")).toHaveValue("Cambio ajeno");
    await chooseOption(page, "Rebaja", "Monto por unidad");
    await page.getByLabel("Monto de rebaja por unidad (PEN)").fill("60");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Debe ser menor que el precio de Polo básico (S/ 50.00).")).toBeVisible();

    // Leaving with changes asks first.
    await page.getByRole("link", { name: "Cancelar" }).click();
    await browserExpect(page.getByText("¿Descartar los cambios?")).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/discounts$/);

    await page.getByLabel("Máximo por pedido (%)").fill("10");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByText("Máximo guardado.", { exact: true })).toBeVisible();
    await page.reload();
    await browserExpect(page.getByLabel("Máximo por pedido (%)")).toHaveValue("10");

    await page.getByRole("button", { name: "Nuevo descuento" }).click();
    await page.getByRole("menuitem", { name: "Entrega gratis" }).click();
    await browserExpect(page.getByText("Primero crea tus zonas de entrega.")).toBeVisible();
    await withTenantIsolation(companyId, async () => {
      await prisma.companyDeliverySettings.upsert({ where: { companyId }, create: { version: 1, storeEnabled: false }, update: {} });
      await prisma.deliveryZone.create({ data: { id: randomUUID(), name: "Lima Centro", enabled: true, districts: { create: [{ districtCode: "150101" }] } } });
    });
    await page.reload();
    await page.getByLabel("Nombre").fill("Entrega gratis Lima");
    await page.getByLabel("Compra mínima (PEN)").fill("100");
    await page.getByRole("radio", { name: "Solo algunas zonas" }).click();
    await page.getByRole("button", { name: "Crear entrega gratis" }).click();
    await browserExpect(page.getByText("Elige al menos una zona.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Lima Centro" }).click();
    await shot("06-free-delivery");
    await page.getByRole("button", { name: "Crear entrega gratis" }).click();
    await browserExpect(page.getByText("Entrega gratis creada.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("row", { name: /Entrega gratis Lima/ })).toContainText("Desde S/ 100.00");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("07-list-mobile");
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.productPromotion.deleteMany(); await prisma.freeDelivery.deleteMany(); await prisma.sellerDiscountCap.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZone.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
