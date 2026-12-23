import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "@core/tests/e2e/fixtures";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { normalizeCategoryName } from "@core/src/features/products/domain/category";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { seedTransferMethod } from "@core/tests/support/payment-method-seed";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";

const baseURL = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`;

async function addCategory(companyId: string, name: string) {
  const id = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.productCategory.create({ data: { id, name, normalizedName: normalizeCategoryName(name) } }));
  return id;
}

test("a buyer browses the sections home, opens a category with Ver más at /productos, returns home with the store name, searches from the home, opens a product with payment methods and WhatsApp, adds it to the cart and continues to a checkout in the private look", async ({ page }) => {
  const email = `catalog-private-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Tienda Diamond", country: "PE" });
  const company = parseCompanyId(companyId);
  if (!company.success) throw new Error("Invalid company id");
  const vestidos = await addCategory(companyId, "Vestidos");
  const blusas = await addCategory(companyId, "Blusas");
  await withTenantIsolation(companyId, async () => {
    let clock = Date.parse("2026-01-01T00:00:00.000Z");
    const addProduct = async (name: string, categoryId: string) => {
      const { productId } = await seedProduct({ name, createdAt: new Date(clock += 1000), variants: [{ salePrice: 45, stock: 5 }] });
      await prisma.productCategoryAssignment.createMany({ data: [{ productId, categoryId, position: 0 }] });
    };
    for (let index = 1; index <= 5; index++) await addProduct(`Vestido ${index}`, vestidos);
    // Reduced prices in the Vestidos carousel: their spoken text must stay inside each card, past the edge of the screen too.
    const dresses = await prisma.product.findMany({ select: { id: true } });
    const promotionId = randomUUID();
    await prisma.productPromotion.create({ data: { id: promotionId, name: "Vestidos", percent: 20, currency: "PEN",
      startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() } });
    await prisma.productPromotionProduct.createMany({ data: dresses.map(({ id }) => ({ promotionId, productId: id })) });
    for (let index = 1; index <= 4; index++) await addProduct(`Blusa ${index}`, blusas);
  });
  const storeAddress = await publishCatalog(companyId);
  expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: company.data })).toEqual({ success: true, data: { change: "assigned" } });
  expect((await storefrontContent.set(company.data, { announcement: "Envíos gratis a todo el Perú", homeSections: true, chatPhone: "51987654321" } as never)).success).toBe(true);
  await withTenantIsolation(companyId, async () => {
    await seedTransferMethod("BCP", { position: 0, holder: "Tienda", cci: "00200000000000000001" });
  });

  const buyer = await page.context().browser()!.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const buyerPage = await buyer.newPage();
  try {
    await buyerPage.goto(storeAddress);
    await browserExpect(buyerPage.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "rosa");
    await browserExpect(buyerPage.getByText("Envíos gratis a todo el Perú")).toBeVisible();
    await browserExpect(buyerPage.getByRole("heading", { name: "Nuevo ingreso" })).toBeVisible();
    await browserExpect(buyerPage.getByRole("heading", { name: "Vestidos" })).toBeVisible();
    await browserExpect(buyerPage.getByRole("heading", { name: "Blusas" })).toBeVisible();
    const chat = buyerPage.locator('[data-store-part="chat-float"]');
    await browserExpect(chat).toHaveAttribute("href", /^https:\/\/wa\.me\/51987654321\?text=/);
    // The store home carries the 4 newest cards and each category's carousel (5 Vestidos, 4 Blusas): no category row and no grid.
    await browserExpect(buyerPage.locator('[data-store-part="catalog-card"]')).toHaveCount(4 + 5 + 4);
    await browserExpect(buyerPage.locator('[data-store-part="catalog-chip"]')).toHaveCount(0);
    await browserExpect(buyerPage.locator('[data-store-part="catalog-card"]').filter({ hasText: "Antes S/ 45.00, ahora S/ 36.00" }).first()).toBeAttached();
    expect(await buyerPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    // Clicks before hydration are lost: retry until the address reflects the click.
    await browserExpect(async () => {
      await buyerPage.getByRole("link", { name: "Ver más de Vestidos" }).click();
      await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${vestidos}$`), { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(buyerPage.locator('[data-store-part="hero"]')).toHaveCount(0);
    await browserExpect(buyerPage.getByRole("heading", { name: "Nuevo ingreso" })).toHaveCount(0);
    await browserExpect(buyerPage.getByRole("link", { name: /Todos/ }).first()).not.toHaveAttribute("aria-current", "true");
    // The header's logo is the way back to the home with its sections.
    await buyerPage.locator('[data-store-part="rosa-header"] a').first().click();
    await buyerPage.waitForURL(`${storeAddress}`);
    await browserExpect(buyerPage.getByRole("heading", { name: "Nuevo ingreso" })).toBeVisible();

    // Searching from the home opens the listing with the text kept and the field focused; Back returns to the home.
    const field = buyerPage.getByRole("searchbox", { name: "Buscar productos" });
    await field.fill("Vestido");
    await buyerPage.waitForURL(/\/productos\?q=Vestido$/);
    await browserExpect(buyerPage.getByRole("searchbox", { name: "Buscar productos" })).toHaveValue("Vestido");
    await browserExpect(buyerPage.getByRole("searchbox", { name: "Buscar productos" })).toBeFocused();
    await buyerPage.getByRole("link", { name: /Vestido 5/ }).first().click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);
    await buyerPage.getByRole("button", { name: "Volver al catálogo" }).click();
    await buyerPage.waitForURL(/\/productos\?q=Vestido$/);
    await browserExpect(buyerPage.getByRole("searchbox", { name: "Buscar productos" })).not.toBeFocused();
    await buyerPage.goBack();
    await browserExpect(buyerPage.getByRole("heading", { name: "Nuevo ingreso" })).toBeVisible();

    // An old listing address on the home lands on the listing without an extra step for the buyer.
    await buyerPage.goto(`${storeAddress}?categoria=${vestidos}`);
    await buyerPage.waitForURL(new RegExp(`/productos\\?categoria=${vestidos}$`));

    await buyerPage.getByRole("link", { name: /Vestido 5/ }).first().click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);
    await browserExpect(buyerPage.getByRole("link", { name: "Vestidos" })).toHaveAttribute("href", `/productos?categoria=${vestidos}`);
    await browserExpect(buyerPage.locator('[data-store-part="rosa-payments"]').getByText("BCP")).toBeVisible();
    await browserExpect(buyerPage.locator('[data-store-part="chat-order"]')).toHaveAttribute("href", /^https:\/\/wa\.me\/51987654321\?text=.*Vestido%205/);
    await browserExpect(buyerPage.getByText("Precio unitario")).toBeVisible();
    await browserExpect(async () => {
      await buyerPage.getByRole("button", { name: "Agregar al carrito", exact: true }).click();
      await browserExpect(buyerPage.getByRole("button", { name: "Carrito, 1 unidad" })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await buyerPage.getByRole("button", { name: "Carrito, 1 unidad" }).click();
    const cart = buyerPage.getByRole("dialog", { name: "Carrito" });
    await browserExpect(cart).toBeVisible();
    // The open cart sheet hides the floating button where it exists; the product page has none.
    await cart.getByRole("button", { name: "Continuar" }).click();
    await buyerPage.waitForURL(new RegExp(`/checkout/[0-9a-f-]{36}$`));
    await browserExpect(buyerPage.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "rosa");
  } finally {
    await buyer.close();
    await withTenantIsolation(companyId, async () => {
      await prisma.companyStorefrontContent.deleteMany(); await prisma.companyPaymentMethod.deleteMany(); await prisma.companyCheckoutAppearance.deleteMany();
      await prisma.productPromotion.deleteMany();
    });
  }
});
