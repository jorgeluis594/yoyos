import { randomUUID } from "node:crypto";
import { browserExpect, prepareVerifiedCompany, publishCatalog, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

test("the seller creates a product in two new categories and the catalog shows it under both with its breadcrumb, then finds an existing one by a part of its name and edits only the categories", async ({ page }) => {
  const email = `product-categories-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Categorías", companyName: "Empresa Formulario", country: "PE" });
  const chips = page.getByTestId("category-chip");
  const storedNames = () => withTenantIsolation(companyId, async () =>
    (await prisma.productCategoryAssignment.findMany({ orderBy: { position: "asc" }, include: { category: true } })).map((row) => row.category.name));
  try {
    await withTenantIsolation(companyId, async () => { await prisma.productCategory.create({ data: { id: randomUUID(), name: "Casacas", normalizedName: "casacas" } }); });
    await page.goto("/es-PE/products/new");
    await page.getByLabel("Nombre *").fill("Polo oversize");
    await page.getByLabel(/Precio de venta/).fill("59");
    await browserExpect(page.getByRole("heading", { name: "Categorías" })).toBeVisible();

    await page.getByRole("button", { name: "Agregar categoría" }).click();
    await page.getByRole("combobox").fill("Polos");
    await page.getByRole("option", { name: "Crear «Polos»" }).click();
    await page.getByRole("button", { name: "Agregar categoría" }).click();
    await page.getByRole("combobox").fill("Liquidación");
    await page.keyboard.press("Enter");
    await browserExpect(chips).toHaveText(["Polos", "Liquidación"]);
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]{36}\?saved=1&created=1$/);
    await browserExpect(chips).toHaveText(["Polos", "Liquidación"]);
    browserExpect(await storedNames()).toEqual(["Polos", "Liquidación"]);

    // The buyer finds the product under both categories and its page shows only the main one in the breadcrumb.
    const storeAddress = await publishCatalog(companyId);
    const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`, viewport: { width: 390, height: 844 } });
    const buyerPage = await buyer.newPage();
    try {
      for (const name of ["Polos", "Liquidación"]) {
        await buyerPage.goto(storeAddress);
        const row = buyerPage.getByRole("navigation", { name: "Categorías" });
        await browserExpect(async () => {
          await row.getByRole("link", { name: `${name}, 1 producto` }).click();
          await buyerPage.waitForURL(/\?categoria=[0-9a-f-]{36}$/, { timeout: 1000 });
        }).toPass({ timeout: 10_000 });
        await browserExpect(buyerPage.getByRole("link", { name: /Polo oversize/ })).toBeVisible();
      }
      await buyerPage.getByRole("link", { name: /Polo oversize/ }).click();
      await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);
      const breadcrumb = buyerPage.getByRole("navigation", { name: "Ruta del producto" });
      await browserExpect(breadcrumb).toContainText("Catálogo");
      await browserExpect(breadcrumb).toContainText("Polos");
      await browserExpect(breadcrumb).not.toContainText("Liquidación");
    } finally { await buyer.close(); }

    // «pol» + Enter assigns the existing «Polos»; nothing named «pol» is created. Here «Casacas» is found by «cas».
    await page.getByRole("button", { name: "Quitar Liquidación" }).click();
    await page.getByRole("button", { name: "Agregar categoría" }).click();
    await page.getByRole("combobox").fill("cas");
    await browserExpect(page.getByRole("option").first()).toHaveText("Casacas");
    await page.keyboard.press("Enter");
    await browserExpect(chips).toHaveText(["Polos", "Casacas"]);

    // Adding «liquidacion» again with the typed spelling stores the existing name and the form comes back clean.
    await page.getByRole("button", { name: "Agregar categoría" }).click();
    await page.getByRole("combobox").fill("liquidacion");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]{36}\?saved=1$/);
    await browserExpect(chips).toHaveText(["Polos", "Casacas", "Liquidación"]);
    browserExpect(await storedNames()).toEqual(["Polos", "Casacas", "Liquidación"]);
    browserExpect(await withTenantIsolation(companyId, async () => await prisma.productCategory.count())).toBe(3);

    // Leaving after that save does not ask to discard changes.
    await page.getByRole("link", { name: "Volver a productos" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products$/);
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.productCategory.deleteMany();
      await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
