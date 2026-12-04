import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "@core/tests/e2e/fixtures";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { normalizeCategoryName } from "@core/src/features/products/domain/category";

const baseURL = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`;
const polosCount = 26;

async function addCategory(companyId: string, name: string) {
  const id = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.productCategory.create({ data: { id, name, normalizedName: normalizeCategoryName(name) } }));
  return id;
}

test("a buyer filters by a category, pages inside it, opens a product and returns through the breadcrumb", async ({ page }) => {
  const companyId = await prepareVerifiedCompany(page, { email: `catalog-categories-${randomUUID()}@example.test`, name: "Seller", companyName: "Tienda con categorías", country: "PE" });
  const polos = await addCategory(companyId, "Polos");
  const casacas = await addCategory(companyId, "Casacas");
  await withTenantIsolation(companyId, async () => {
    let clock = Date.parse("2026-01-01T00:00:00.000Z");
    const addProduct = async (name: string, categoryIds: string[]) => {
      const { productId } = await seedProduct({ name, createdAt: new Date(clock += 1000), variants: [{ salePrice: 45, stock: 5 }] });
      await prisma.productCategoryAssignment.createMany({ data: categoryIds.map((categoryId, position) => ({ productId, categoryId, position })) });
    };
    for (let index = 1; index <= polosCount; index++) await addProduct(`Polo ${index}`, index === 1 ? [polos, casacas] : [polos]);
    for (let index = 1; index <= 3; index++) await addProduct(`Casaca ${index}`, [casacas]);
  });
  const storeAddress = await publishCatalog(companyId);

  const buyer = await page.context().browser()!.newContext({ baseURL, viewport: { width: 1100, height: 900 } });
  const buyerPage = await buyer.newPage();
  try {
    await buyerPage.goto(storeAddress);
    const row = buyerPage.getByRole("navigation", { name: "Categorías" });
    await browserExpect(row.getByRole("link", { name: `Todos, ${polosCount + 3} productos` })).toHaveAttribute("aria-current", "true");
    await browserExpect(row.getByRole("link", { name: `Polos, ${polosCount} productos` })).toBeVisible();
    await browserExpect(row.getByRole("link", { name: "Casacas, 4 productos" })).toBeVisible();

    // Clicks before hydration are lost: retry until the address reflects the filter.
    await browserExpect(async () => {
      await row.getByRole("link", { name: `Polos, ${polosCount} productos` }).click();
      await buyerPage.waitForURL(new RegExp(`\\?categoria=${polos}$`), { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(row.getByRole("link", { name: `Polos, ${polosCount} productos` })).toHaveAttribute("aria-current", "true");
    await browserExpect(buyerPage.getByRole("link", { name: /Casaca 2/ })).toHaveCount(0);

    // The category holds 26 products: 24 on the first page and 2 on the second.
    await buyerPage.getByRole("link", { name: "Siguiente" }).click();
    await buyerPage.waitForURL(new RegExp(`\\?categoria=${polos}&page=2$`));
    await browserExpect(buyerPage.getByRole("link", { name: /Polo \d+/ })).toHaveCount(2);
    await buyerPage.getByRole("link", { name: "Polo 1" }).click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);

    // «Polo 1» is in «Polos» and «Casacas»: the breadcrumb shows only the first one.
    const breadcrumb = buyerPage.getByRole("navigation", { name: "Ruta del producto" });
    await browserExpect(breadcrumb).toContainText("Catálogo");
    await browserExpect(breadcrumb.getByRole("link", { name: "Polos" })).toHaveAttribute("href", `/?categoria=${polos}`);
    await browserExpect(breadcrumb.getByRole("link", { name: "Casacas" })).toHaveCount(0);

    await breadcrumb.getByRole("button", { name: "Catálogo" }).click();
    await buyerPage.waitForURL(new RegExp(`\\?categoria=${polos}&page=2$`));

    // A link to a category that no longer exists falls back to the catalog.
    await withTenantIsolation(companyId, async () => await prisma.productCategory.delete({ where: { companyId_id: { companyId, id: casacas } } }));
    await buyerPage.goto(`${storeAddress}?categoria=${casacas}&q=polo`);
    await buyerPage.waitForURL(`${storeAddress}?q=polo`);
    expect(buyerPage.url()).not.toContain("categoria");
  } finally {
    await buyer.close();
  }
});
