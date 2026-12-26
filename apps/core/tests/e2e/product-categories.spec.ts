import { randomUUID } from "node:crypto";
import { browserExpect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("the seller creates, renames and deletes a category from Productos › Gestionar categorías", async ({ page }) => {
  const email = `categories-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Categorías", companyName: "Empresa Categorías", country: "PE" });
  try {
    const sold = await withTenantIsolation(companyId, () => seedProduct({ name: "Polo básico", variants: [{ salePrice: 45, stock: 5 }] }));
    const rows = page.getByRole("main").getByRole("listitem");
    await page.goto("/es-PE/products");
    await page.getByRole("link", { name: "Gestionar categorías" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/categories$/);
    await browserExpect(page.getByText("Todavía no tienes categorías. Créalas aquí o desde un producto.")).toBeVisible();

    await page.getByRole("button", { name: "Nueva categoría" }).click();
    await page.getByLabel("Nombre").fill("Polos");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("status")).toHaveText("Categoría creada.");
    await browserExpect(rows.filter({ hasText: "Polos" })).toContainText("Sin productos");

    // Creating the same name again (different case and accents) creates nothing and says so.
    await page.getByRole("button", { name: "Nueva categoría" }).click();
    await page.getByLabel("Nombre").fill("pólos ");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("status")).toHaveText("Ya tenías la categoría «Polos».");
    await browserExpect(rows).toHaveCount(1);

    await page.getByRole("button", { name: "Nueva categoría" }).click();
    await page.getByLabel("Nombre").fill("Casacas");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(rows).toHaveCount(2);

    // Renaming to another category's name is refused under the field with the text intact; a case change of its own name is allowed.
    await page.getByRole("button", { name: "Renombrar Casacas" }).click();
    await page.getByLabel("Nombre").fill("polos");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("Ya tienes otra categoría llamada «Polos».");
    await browserExpect(page.getByLabel("Nombre")).toHaveValue("polos");
    await page.getByLabel("Nombre").fill("CASACAS");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("status")).toHaveText("Categoría renombrada.");
    await browserExpect(rows.filter({ hasText: "CASACAS" })).toBeVisible();

    // Offline, the create is not sent: the dialog stays with its text and Reintentar; back online it goes through.
    await page.getByRole("button", { name: "Nueva categoría" }).click();
    await page.getByLabel("Nombre").fill("Gorras");
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("No pudimos guardar el cambio. Revisa tu conexión.");
    await browserExpect(page.getByLabel("Nombre")).toHaveValue("Gorras");
    await page.context().setOffline(false);
    await page.getByRole("button", { name: "Reintentar" }).click();
    await browserExpect(page.getByRole("status")).toHaveText("Categoría creada.");
    await browserExpect(rows.filter({ hasText: "Gorras" })).toBeVisible();

    // Deleting a category in use removes it from its products and keeps the products.
    await withTenantIsolation(companyId, async () => {
      const category = await prisma.productCategory.findFirstOrThrow({ where: { name: "Polos" } });
      await prisma.productCategoryAssignment.create({ data: { productId: sold.productId, categoryId: category.id, position: 0 } });
    });
    await page.reload();
    await browserExpect(rows.filter({ hasText: "Polos" })).toContainText("1 producto");
    await page.getByRole("button", { name: "Eliminar Polos" }).click();
    await browserExpect(page.getByText("Se quitará de 1 producto. Los productos no se eliminan.")).toBeVisible();
    await page.getByRole("button", { name: "Eliminar categoría" }).click();
    await browserExpect(page.getByRole("status")).toHaveText("Categoría eliminada.");
    await browserExpect(rows).toHaveCount(2);
    await withTenantIsolation(companyId, async () => {
      browserExpect(await prisma.product.count({ where: { id: sold.productId } })).toBe(1);
    });
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.productCategory.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
