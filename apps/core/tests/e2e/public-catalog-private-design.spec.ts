import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { normalizeCategoryName } from "@core/src/features/products/domain/category";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { companyPaymentSettings } from "@core/src/features/companies";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";

const baseURL = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`;

async function addCategory(companyId: string, name: string) {
  const id = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.productCategory.create({ data: { id, name, normalizedName: normalizeCategoryName(name) } }));
  return id;
}

test("a buyer browses the sections home, opens a category with Ver más, opens a product with payment methods and WhatsApp, adds it to the cart and continues to a checkout in the private look", async ({ page }) => {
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
    for (let index = 1; index <= 4; index++) await addProduct(`Blusa ${index}`, blusas);
  });
  const user = await systemPrisma.user.findFirstOrThrow({ where: { email } });
  const storeAddress = await publishCatalog(companyId);
  expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: company.data })).toEqual({ success: true, data: { change: "assigned" } });
  expect((await storefrontContent.set(company.data, { announcement: "Envíos gratis a todo el Perú", homeSections: true, chatPhone: "51987654321" } as never)).success).toBe(true);
  await withTenantIsolation(companyId, async () => {
    expect((await companyPaymentSettings.save(companyId, user.id, [{ method: "bank_transfer", bank: "BCP", holder: "Tienda", accountNumber: null, cci: "00200000000000000001", imageId: null }])).success).toBe(true);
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
    // The sections view carries the first 8 cards and the 8 section cards, not a 24-card grid.
    await browserExpect(buyerPage.locator('[data-store-part="catalog-card"]')).toHaveCount(8 + 4 + 4);
    await browserExpect(buyerPage.getByRole("link", { name: /Todos/ }).first()).toHaveAttribute("href", "/?vista=todos");

    // Clicks before hydration are lost: retry until the address reflects the click.
    await browserExpect(async () => {
      await buyerPage.getByRole("link", { name: "Ver más de Vestidos" }).click();
      await buyerPage.waitForURL(new RegExp(`\\?categoria=${vestidos}$`), { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(buyerPage.locator('[data-store-part="hero"]')).toHaveCount(0);
    // On a category page of a sections store «Todos» still opens every product, and the header link is the way back.
    await browserExpect(buyerPage.getByRole("link", { name: /Todos/ }).first()).toHaveAttribute("href", "/?vista=todos");
    await buyerPage.getByRole("link", { name: /Todos/ }).first().click();
    await buyerPage.waitForURL(/\?vista=todos$/);
    await browserExpect(buyerPage.getByRole("link", { name: /Todos/ }).first()).toHaveAttribute("aria-current", "true");
    await browserExpect(buyerPage.getByRole("heading", { name: "Nuevo ingreso" })).toHaveCount(0);

    await buyerPage.getByRole("link", { name: /Vestido 5/ }).first().click();
    await buyerPage.waitForURL(/\/productos\//);
    await browserExpect(buyerPage.getByText("Medios de pago: Transferencia BCP")).toBeVisible();
    await browserExpect(buyerPage.locator('[data-store-part="chat-order"]')).toHaveAttribute("href", /^https:\/\/wa\.me\/51987654321\?text=.*Vestido%205/);
    await browserExpect(buyerPage.getByText("Precio unitario")).toBeVisible();
    await browserExpect(async () => {
      await buyerPage.getByRole("button", { name: "Agregar al carrito" }).click();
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
      await prisma.companyStorefrontContent.deleteMany(); await prisma.companyPaymentSettings.deleteMany(); await prisma.companyCheckoutAppearance.deleteMany();
    });
  }
});
