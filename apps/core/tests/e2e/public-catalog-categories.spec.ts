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

test("a buyer filters by a category, pages inside it, opens a product, sees its categories line and returns with «Volver al catálogo»", async ({ page }) => {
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
    await buyerPage.goto(`${storeAddress}productos`);
    const row = buyerPage.getByRole("navigation", { name: "Categorías" });
    await browserExpect(row.getByRole("link", { name: `Todos, ${polosCount + 3} productos` })).toHaveAttribute("aria-current", "true");
    await browserExpect(row.getByRole("link", { name: `Polos, ${polosCount} productos` })).toBeVisible();
    await browserExpect(row.getByRole("link", { name: "Casacas, 4 productos" })).toBeVisible();
    // The active chip is the solid selection of the theme (Clásico), not a faint tint.
    const active = row.getByRole("link", { name: `Todos, ${polosCount + 3} productos` });
    await browserExpect(active).toHaveCSS("background-color", "rgb(17, 17, 17)");
    await browserExpect(active).toHaveCSS("color", "rgb(255, 255, 255)");

    // Clicks before hydration are lost: retry until the address reflects the filter.
    await browserExpect(async () => {
      await row.getByRole("link", { name: `Polos, ${polosCount} productos` }).click();
      await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${polos}$`), { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(row.getByRole("link", { name: `Polos, ${polosCount} productos` })).toHaveAttribute("aria-current", "true");
    await browserExpect(buyerPage.getByRole("link", { name: /Casaca 2/ })).toHaveCount(0);

    // The category holds 26 products: 24 on the first page and 2 on the second.
    await buyerPage.getByRole("link", { name: "Siguiente" }).click();
    await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${polos}&page=2$`));
    await browserExpect(buyerPage.getByRole("link", { name: /Polo \d+/ })).toHaveCount(2);
    await buyerPage.getByRole("link", { name: "Polo 1" }).click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);

    // «Polo 1» is in «Polos» and «Casacas»: its page lists both in that order, each linking to the filtered index.
    const line = buyerPage.locator('[data-store-part="catalog-product-categories"]');
    await browserExpect(line).toHaveText(/^Polos\s+·\s+Casacas$/);
    await browserExpect(line.getByRole("link", { name: "Polos" })).toHaveAttribute("href", `/productos?categoria=${polos}`);
    await browserExpect(line.getByRole("link", { name: "Casacas" })).toHaveAttribute("href", `/productos?categoria=${casacas}`);
    // The link opens the listing in one navigation, with no `301` in between.
    const navigations: number[] = [];
    buyerPage.on("response", (response) => { if (response.request().isNavigationRequest()) navigations.push(response.status()); });
    await line.getByRole("link", { name: "Casacas" }).click();
    await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${casacas}$`));
    expect(navigations.filter((status) => status >= 300 && status < 400)).toEqual([]);
    await buyerPage.goBack();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);

    await buyerPage.getByRole("button", { name: "Volver al catálogo" }).click();
    await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${polos}&page=2$`));

    // A link to a category that no longer exists falls back to the catalog.
    await withTenantIsolation(companyId, async () => await prisma.productCategory.delete({ where: { companyId_id: { companyId, id: casacas } } }));
    await buyerPage.goto(`${storeAddress}productos?categoria=${casacas}&q=polo`);
    await buyerPage.waitForURL(`${storeAddress}productos?q=polo`);
    expect(buyerPage.url()).not.toContain("categoria");
  } finally {
    await buyer.close();
  }
});

test("on a phone the category row stays one line, scrolls within itself and shows the active chip, and the panel wraps long names", async ({ page }) => {
  const companyId = await prepareVerifiedCompany(page, { email: `catalog-categories-phone-${randomUUID()}@example.test`, name: "Seller", companyName: "Tienda móvil", country: "PE" });
  const longName = "Camisetas de manga larga para niños";
  const names = ["Polos", "Casacas", "Pantalones", "Zapatillas", "Gorras", "Medias", "Bolsos", longName];
  const ids: string[] = [];
  for (const name of names) ids.push(await addCategory(companyId, name));
  await withTenantIsolation(companyId, async () => {
    // Category k (1-based) holds 9 - k products: counts 8, 7, … 1, so the long name is the smallest and sits outside the top five.
    for (let product = 1; product <= 8; product++) {
      const { productId } = await seedProduct({ name: `Producto ${product}`, variants: [{ salePrice: 45, stock: 5 }] });
      await prisma.productCategoryAssignment.createMany({ data: ids.slice(0, 9 - product).map((categoryId, position) => ({ productId, categoryId, position })) });
    }
  });
  const storeAddress = await publishCatalog(companyId);
  const buyer = await page.context().browser()!.newContext({ baseURL, viewport: { width: 375, height: 800 } });
  const buyerPage = await buyer.newPage();
  try {
    await buyerPage.goto(`${storeAddress}productos?categoria=${ids[7]}`);
    const row = buyerPage.getByRole("navigation", { name: "Categorías" });
    const list = row.getByRole("list");
    await browserExpect(row.getByRole("link", { name: `${longName}, 1 producto` })).toHaveAttribute("aria-current", "true");
    // The cut chip keeps its full name in a native tooltip.
    await browserExpect(row.getByRole("link", { name: `${longName}, 1 producto` })).toHaveAttribute("title", longName);
    const measure = () => buyerPage.evaluate(() => {
      const element = document.querySelector('[data-store-part="catalog-categories"] ul')!;
      const box = element.getBoundingClientRect();
      const items = [...element.querySelectorAll("li")].map((item) => item.getBoundingClientRect());
      const active = element.querySelector('[aria-current="true"]')!.getBoundingClientRect();
      return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrolls: element.scrollWidth > element.clientWidth,
        tops: new Set(items.map((item) => Math.round(item.top))).size, gaps: items.slice(1).map((item, index) => item.left - items[index]!.right),
        activeInside: active.left >= box.left - 0.5 && active.right <= box.right + 0.5 };
    });
    // The active chip is scrolled into view once React hydrates.
    await browserExpect(async () => expect((await measure()).activeInside).toBe(true)).toPass({ timeout: 10_000 });
    const metrics = await measure();
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    expect(metrics.scrolls).toBe(true);
    expect(metrics.tops).toBe(1);
    expect(metrics.activeInside).toBe(true);
    for (const gap of metrics.gaps) expect(gap).toBeGreaterThanOrEqual(8);
    await browserExpect(list).toBeVisible();

    // The panel wraps a long name over several lines and keeps its count on the first one.
    await buyerPage.goto(`${storeAddress}productos`);
    await browserExpect(async () => {
      await row.getByRole("button", { name: "Ver todas las categorías, 8" }).click();
      await browserExpect(buyerPage.getByRole("dialog")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    const panel = await buyerPage.evaluate(() => {
      const link = [...document.querySelectorAll('[role="dialog"] a')].find((anchor) => anchor.getAttribute("aria-label")?.startsWith("Camisetas"))!;
      const [name, count] = [...link.querySelectorAll(":scope > span")].map((span) => span.getBoundingClientRect());
      return { height: link.getBoundingClientRect().height, nameHeight: name!.height, countTop: count!.top, nameTop: name!.top };
    });
    // 35 characters do not fit one line in 375 px minus the paddings, so the row grows and the count stays level with the first line.
    expect(panel.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(panel.countTop - panel.nameTop)).toBeLessThanOrEqual(2);
  } finally {
    await buyer.close();
  }
});
