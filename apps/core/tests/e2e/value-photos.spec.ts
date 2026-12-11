import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const baseURL = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`;
// A 1x1 PNG: the e2e storage serves no object for these keys, so the buyer's browser gets this instead.
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("a buyer chooses Rojo and the large photo jumps to Rojo's first photo", async ({ page }) => {
  const email = `value-photos-buyer-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Tienda de colores", country: "PE" });
  const buyer = await page.context().browser()!.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const buyerPage = await buyer.newPage();
  await buyerPage.route("**/test-images/**", (route) => route.fulfill({ contentType: "image/png", body: pixel }));
  try {
    const [general, rojo1, rojo2] = await withTenantIsolation(companyId, async () => await Promise.all(["general", "rojo-1", "rojo-2"].map((name) =>
      prisma.image.create({ data: { companyId, storageKey: `value-photos/${name}-${randomUUID()}.png` } }))));
    const ids = { option: randomUUID(), rojo: randomUUID(), azul: randomUUID() };
    const created = await page.request.post("/api/products", { data: { id: randomUUID(), name: "Polo de colores", description: null, currency: "PEN", hidden: false,
      photoIds: [general.id], options: [{ id: ids.option, name: "Color", values: [{ id: ids.rojo, name: "Rojo", photoIds: [rojo1.id, rojo2.id] }, { id: ids.azul, name: "Azul" }] }],
      variants: [ids.rojo, ids.azul].map((value) => ({ values: [value], sku: null, salePrice: 45, purchasePrice: null, initialStock: 5 })) } });
    expect(created.status()).toBe(201);
    const storeAddress = await publishCatalog(companyId);
    await buyerPage.goto(storeAddress);
    await buyerPage.getByRole("link", { name: /Polo de colores/ }).click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);

    const thumbnails = buyerPage.locator('[data-store-part="catalog-gallery-thumbnail"]');
    await browserExpect(thumbnails).toHaveCount(3);
    await browserExpect(thumbnails.nth(0)).toHaveAttribute("aria-current", "true");
    // Clicks before hydration are lost: retry until the choice lands.
    await browserExpect(async () => {
      await buyerPage.getByRole("button", { name: "Rojo", exact: true }).click();
      await browserExpect(buyerPage.getByRole("button", { name: "Rojo", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(thumbnails.nth(0)).toHaveAttribute("aria-label", "Ver foto 1 de 3, Rojo");
    await browserExpect(thumbnails.nth(0)).toHaveAttribute("aria-current", "true");
    await browserExpect(buyerPage.locator('[data-store-part="catalog-gallery-large"] button:not([tabindex="-1"])')).toHaveAttribute("aria-label", "Ver foto 1 de 3, Rojo");
    await browserExpect(thumbnails.nth(2)).toHaveAttribute("aria-label", "Ver foto 3 de 3");
  } finally {
    await buyer.close();
    await withTenantIsolation(companyId, async () => {
      await prisma.productOptionValuePhoto.deleteMany(); await prisma.productPhoto.deleteMany(); await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany();
      await prisma.productOption.deleteMany(); await prisma.product.deleteMany(); await prisma.image.deleteMany({ where: { companyId } });
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
