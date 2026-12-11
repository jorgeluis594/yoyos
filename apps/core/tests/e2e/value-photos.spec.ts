import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const publicBase = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}/test-images`;
const file = (name: string) => ({ name, mimeType: "image/png", buffer: png });
const names = ["rojo-1.png", "rojo-2.png"];

test("a seller adds two photos to Rojo, saves, and sees them on Rojo after reloading", async ({ page }) => {
  const email = `value-photos-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const uploads = new Map<string, { id: string; url: string }>();
  try {
    await page.route("**/test-images/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
    await page.route("**/api/images", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postData() ?? "";
      const name = names.find((candidate) => body.includes(`filename="${candidate}"`))!;
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(uploads.get(name)) });
    });
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Valor", companyName: "Empresa Valor", country: "PE" });
    const tenantId = companyId;
    for (const name of names) {
      const image = await withTenantIsolation(tenantId, async () => await prisma.image.create({ data: { companyId: tenantId, storageKey: name } }));
      uploads.set(name, { id: image.id, url: `${publicBase}/${name}` });
    }

    await page.goto("/es-PE/products/new");
    await page.getByLabel("Nombre *").fill("Blusa");
    await page.getByLabel("Precio de venta (PEN) *").fill("45");
    await page.getByLabel("Stock inicial").fill("3");
    await page.getByRole("button", { name: "Agregar opciones como talla o color" }).click();
    await page.getByLabel("Nombre de la opción").fill("Color");
    await page.getByLabel("Agregar otro valor").fill("Rojo");
    await page.getByLabel("Agregar otro valor").fill("Azul");

    await page.getByRole("button", { name: "Fotos de Rojo, sin fotos" }).click();
    await browserExpect(page.getByRole("dialog", { name: "Fotos de Rojo" })).toBeVisible();
    await page.getByRole("dialog").locator("input[type=file]").setInputFiles(names.map(file));
    await browserExpect(page.getByRole("dialog").getByText("2 de 8 fotos")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();
    await browserExpect(page.getByRole("button", { name: "Fotos de Rojo, 2 fotos" })).toBeFocused();

    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);

    await page.reload();
    await page.getByRole("button", { name: /^Editar Color/ }).click();
    const button = page.getByRole("button", { name: "Fotos de Rojo, 2 fotos" });
    await browserExpect(button).toBeVisible();
    await browserExpect(button.locator("img")).toHaveAttribute("src", /rojo-1\.png$/);
    await browserExpect(page.getByRole("button", { name: "Fotos de Azul, sin fotos" })).toBeVisible();

    const stored = await withTenantIsolation(tenantId, async () => await prisma.productOptionValuePhoto.findMany({ where: { companyId: tenantId }, orderBy: { position: "asc" }, include: { image: true } }));
    expect(stored.map((photo) => photo.image.storageKey)).toEqual(names);
  } finally {
    if (companyId) {
      const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
      await systemPrisma.user.deleteMany({ where: { email } });
      if (user?.companyId) {
        await withTenantIsolation(user.companyId, async () => {
          await prisma.productOptionValuePhoto.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.productStock.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.productVariant.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.productOption.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.product.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.image.deleteMany({ where: { companyId: user.companyId! } });
          await prisma.company.delete({ where: { id: user.companyId! } });
        });
      }
    }
  }
});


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

test("a seller edits a variant's price in the modal without leaving the product", async ({ page }) => {
  const email = `variant-modal-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Modal", companyName: "Empresa Modal", country: "PE" });
  try {
    const ids = { id: randomUUID(), option: randomUUID(), rojo: randomUUID(), azul: randomUUID() };
    const created = await page.request.post("/api/products", { data: { id: ids.id, name: "Polo modal", description: null, currency: "PEN", hidden: false, photoIds: [],
      options: [{ id: ids.option, name: "Color", values: [{ id: ids.rojo, name: "Rojo" }, { id: ids.azul, name: "Azul" }] }],
      variants: [ids.rojo, ids.azul].map((value) => ({ values: [value], sku: null, salePrice: 45, purchasePrice: null, initialStock: 5 })) } });
    expect(created.status()).toBe(201);
    const productUrl = `/es-PE/products/${ids.id}`;
    await page.goto(productUrl);
    await page.getByLabel("Nombre *").fill("Polo modal nuevo");
    await browserExpect(async () => {
      await page.locator("table").getByRole("button", { name: "Rojo", exact: true }).click();
      await browserExpect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    const modal = page.getByRole("dialog");
    await browserExpect(modal.getByRole("heading", { name: "Rojo" })).toBeVisible();
    await browserExpect(page).toHaveURL(new RegExp(`${productUrl}$`));
    await modal.getByLabel(/^Precio de venta/).fill("52");
    await modal.getByRole("button", { name: "Guardar variante" }).click();
    await browserExpect(modal.getByText("Variante guardada.")).toBeVisible();
    await modal.getByRole("button", { name: "Cerrar" }).click();
    await browserExpect(modal).toBeHidden();
    await browserExpect(page.getByLabel("Precio de venta de Rojo")).toHaveValue("52.00");
    await browserExpect(page.getByLabel("Nombre *")).toHaveValue("Polo modal nuevo");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page).toHaveURL(/\?saved=1$/);
    const stored = await withTenantIsolation(companyId, async () => await prisma.productVariant.findMany({ where: { productId: ids.id }, select: { salePrice: true }, orderBy: { salePrice: "desc" } }));
    expect(stored.map((variant) => Number(variant.salePrice))).toEqual([52, 45]);
    await page.goto(`${productUrl}/variants/${ids.rojo}`);
    await browserExpect(page).toHaveURL(new RegExp(`${productUrl}$`));
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
