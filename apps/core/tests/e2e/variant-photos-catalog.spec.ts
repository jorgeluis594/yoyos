import { resetCompanyStock } from "@core/tests/support/admin-sql";
import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const names = ["p1.png", "p2.png", "p3.png", "p4.png"];

test("buyer picks Rojo, sees its photo large and the cart line shows it", async ({ page }) => {
  const email = `variant-photos-${randomUUID()}@example.test`;
  const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`, viewport: { width: 390, height: 844 } });
  const buyerPage = await buyer.newPage();
  let companyId: string | undefined;
  try {
    await buyerPage.route("**/test-images/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Fotos", companyName: "Tienda de fotos", country: "PE" });
    const tenantId = companyId;
    const photos = await Promise.all(names.map((name) => withTenantIsolation(tenantId, async () => await prisma.image.create({ data: { companyId: tenantId, storageKey: name } }))));
    const [p1, p2, p3, p4] = photos.map((photo) => photo.id);
    const [color, rojo, negro, azul, talla, medium] = Array.from({ length: 6 }, () => randomUUID());
    const variant = (values: string[], photoId?: string) => ({ values, sku: null, salePrice: 45, purchasePrice: null, initialStock: 5, ...(photoId ? { photoId } : {}) });
    // Seeded through the product API, as the seller's forms do.
    const created = await page.request.post("/api/products", { data: { id: randomUUID(), name: "Blusa", description: null, photoIds: [p1, p2, p3, p4], currency: "PEN", hidden: false,
      options: [{ id: talla, name: "Talla", values: [{ id: medium, name: "M" }] }, { id: color, name: "Color", values: [{ id: rojo, name: "Rojo" }, { id: negro, name: "Negro" }, { id: azul, name: "Azul" }] }],
      variants: [variant([medium, rojo], p2), variant([medium, negro], p3), variant([medium, azul])] } });
    expect(created.status()).toBe(201);

    const address = await publishCatalog(tenantId);
    await buyerPage.goto(address);
    await buyerPage.getByRole("link", { name: /Blusa/ }).click();
    await buyerPage.waitForURL(/\/productos\/[0-9a-f-]{36}$/);
    const large = buyerPage.locator('[data-store-part="catalog-gallery-large"]:not([aria-hidden="true"]) img');
    const thumbnails = buyerPage.locator('[data-store-part="catalog-gallery-thumbnail"]');
    await browserExpect(thumbnails).toHaveCount(4);
    await browserExpect(large).toHaveAttribute("src", /p1\.png$/);

    // Clicks before hydration are lost: retry the first choice until React reflects it.
    await browserExpect(async () => {
      await buyerPage.getByRole("button", { name: "Rojo", exact: true }).click();
      await browserExpect(large).toHaveAttribute("src", /p2\.png$/, { timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    await browserExpect(thumbnails).toHaveCount(4);
    await buyerPage.getByRole("button", { name: "M", exact: true }).click();
    await browserExpect(large).toHaveAttribute("src", /p2\.png$/);
    await buyerPage.getByRole("button", { name: "Negro", exact: true }).click();
    await browserExpect(large).toHaveAttribute("src", /p3\.png$/);
    await buyerPage.getByRole("button", { name: "Azul", exact: true }).click();
    await browserExpect(large).toHaveAttribute("src", /p1\.png$/);

    await buyerPage.getByRole("button", { name: "Rojo", exact: true }).click();
    await buyerPage.getByRole("button", { name: "Agregar al carrito" }).click();
    await browserExpect(buyerPage.getByRole("status").filter({ hasText: "Agregado al carrito" })).toBeVisible();
    await buyerPage.getByRole("button", { name: /^Carrito, \d+ unidad/ }).click();
    await browserExpect(buyerPage.getByRole("dialog", { name: "Carrito" }).locator("img")).toHaveAttribute("src", /p2\.png$/);
  } finally {
    await buyer.close();
    if (companyId) {
      // The seller's stock movements keep the user: they go first.
      const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
      if (user?.companyId) await resetCompanyStock(user.companyId);
      await systemPrisma.user.deleteMany({ where: { email } });
      if (user?.companyId) {
        const id = user.companyId;
        await withTenantIsolation(id, async () => {
          await prisma.productPhoto.deleteMany({ where: { companyId: id } });
          await prisma.productVariant.deleteMany({ where: { companyId: id } });
          await prisma.productOption.deleteMany({ where: { companyId: id } });
          await prisma.product.deleteMany({ where: { companyId: id } });
          await prisma.image.deleteMany({ where: { companyId: id } });
          await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id } });
        });
      }
    }
  }
});
