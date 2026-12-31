import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, subdomainOf, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { Page } from "@playwright/test";

const poloVariants = ["S", "M", "L"].flatMap((Talla) => ["Negro", "Azul"].map((Color) => ({ attributes: { Talla, Color }, salePrice: 39.9, stock: 4 })));
const poloOptions = [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Negro", "Azul"] }];

async function cleanUp(email: string, companyId: string | undefined) {
  if (!companyId) return;
  await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
    await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
    await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  });
}

async function addOption(page: Page, name: string, values: readonly string[]) {
  await page.getByLabel("Nombre de la opción").fill(name);
  for (const value of values) await page.getByLabel("Agregar otro valor").fill(value);
  await page.getByRole("button", { name: "Listo", exact: true }).click();
}

const escaped = (text: string) => text.replace(/[/.()]/g, "\\$&");
/** The button of a variant row, named «Editar S / Azul, S/ 39.90, Agotado». */
const row = (page: Page, label: string) => page.getByRole("button", { name: new RegExp(`^Editar ${escaped(label)},`) });
/** Opens a variant in the panel from its row; clicks before hydration are lost, so it retries. */
async function openRow(page: Page, label: string) {
  await browserExpect(async () => {
    await row(page, label).click();
    await browserExpect(page.getByRole("heading", { name: label, exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}
const rowLabels = (page: Page) => page.locator("section[aria-labelledby=price-stock-heading] li").filter({ has: page.getByRole("checkbox", { name: /^Seleccionar / }) });
const stockTotal = (page: Page) => page.getByText("Stock total", { exact: true }).locator("..");

test("creates Polo básico with Talla and Color, removes S / Azul and saves five variants", async ({ page }) => {
  const email = `variants-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Variantes", companyName: "Empresa Variantes", country: "PE" });
    await page.goto("/es-PE/products/new");
    await page.getByLabel("Nombre *").fill("Polo básico");
    await page.getByLabel("Precio de venta (PEN) *").fill("39.90");
    await page.getByLabel("Stock", { exact: true }).fill("4");

    await page.getByRole("button", { name: "Agregar opciones como talla o color" }).click();
    await addOption(page, "Talla", ["S", "M", "L"]);
    await page.getByRole("button", { name: "Agregar otra opción" }).click();
    await addOption(page, "Color", ["Negro", "Azul"]);

    await browserExpect(rowLabels(page)).toHaveCount(6);
    await browserExpect(rowLabels(page).first()).toContainText("S / Negro");
    await browserExpect(rowLabels(page).last()).toContainText("L / Azul");
    await browserExpect(row(page, "S / Negro")).toHaveAccessibleName(/^Editar S \/ Negro, S\/\s39\.90, 4 en stock$/);
    await browserExpect(row(page, "S / Azul")).toHaveAccessibleName(/^Editar S \/ Azul, S\/\s39\.90, Agotado$/);
    await browserExpect(stockTotal(page)).toContainText("4");
    await browserExpect(page.getByRole("heading", { name: "Todas las variantes" })).toBeVisible();
    await browserExpect(page.getByLabel("SKU")).toBeDisabled();

    for (const label of ["L / Negro", "L / Azul"]) await page.getByRole("checkbox", { name: `Seleccionar ${label}` }).click();
    await browserExpect(page.getByRole("heading", { name: "L / Negro y L / Azul" })).toBeVisible();
    await page.locator("#panel-salePrice").fill("42.90");
    await browserExpect(row(page, "L / Azul")).toHaveAccessibleName(/S\/\s42\.90/);
    await browserExpect(row(page, "M / Azul")).toHaveAccessibleName(/S\/\s39\.90/);
    for (const label of ["L / Negro", "L / Azul"]) await page.getByRole("checkbox", { name: `Seleccionar ${label}` }).click();
    await browserExpect(page.getByText("2 seleccionadas")).toHaveCount(0);

    await openRow(page, "S / Azul");
    await page.getByRole("button", { name: "Quitar variante" }).click();
    await browserExpect(page.getByText("Se quitará", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Todas las variantes · 5")).toBeVisible();
    await browserExpect(stockTotal(page)).toContainText("4");

    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);
    await browserExpect(page.getByRole("link", { name: "Crear otro producto" })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Polo básico" })).toBeVisible();
    await browserExpect(rowLabels(page)).toHaveCount(5);
    await browserExpect(rowLabels(page).filter({ hasText: "S / Azul" })).toHaveCount(0);
    await browserExpect(row(page, "L / Negro")).toHaveAccessibleName(/S\/\s42\.90/);
    await browserExpect(page.getByText("1 combinación sin crear: S / Azul")).toBeVisible();
    expect(await withTenantIsolation(companyId, async () => await prisma.productVariant.count())).toBe(5);

    await page.goto("/es-PE/products");
    await browserExpect(page.getByRole("row", { name: /Polo básico/ })).toContainText("4");
  } finally {
    await cleanUp(email, companyId);
  }
});

test("adds XL to a saved product and shows the two new variants in the saved list", async ({ page }) => {
  const email = `variants-add-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Agrega", companyName: "Empresa Agrega", country: "PE" });
    const tenantId = companyId;
    const { productId } = await withTenantIsolation(tenantId, async () => await seedProduct({ name: "Polo básico", options: poloOptions, variants: poloVariants }));
    await page.goto(`/es-PE/products/${productId}`);
    await browserExpect(rowLabels(page)).toHaveCount(6);
    await browserExpect(stockTotal(page)).toContainText("24");

    await page.getByRole("button", { name: "Editar Talla" }).click();
    await page.getByLabel("Agregar otro valor").fill("XL");
    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await browserExpect(rowLabels(page)).toHaveCount(8);
    await browserExpect(rowLabels(page).nth(6)).toContainText("XL / Negro");
    await browserExpect(rowLabels(page).nth(6)).toContainText("Nueva");
    await browserExpect(row(page, "XL / Azul")).toHaveAccessibleName(/Agotado, nueva$/);
    await browserExpect(row(page, "XL / Negro")).toHaveAccessibleName(/S\/\s39\.90/);

    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page).toHaveURL(`/es-PE/products/${productId}?saved=1`);
    await browserExpect(rowLabels(page)).toHaveCount(8);
    await browserExpect(page.getByText("Nueva", { exact: true })).toHaveCount(0);
    await browserExpect(rowLabels(page).nth(7)).toContainText("XL / Azul");
    const variants = await withTenantIsolation(tenantId, async () => await prisma.productVariant.findMany({ include: { stocks: true } }));
    expect(variants).toHaveLength(8);
    expect(variants.filter((variant) => variant.stocks[0]?.quantity === 4n)).toHaveLength(6);
  } finally {
    await cleanUp(email, companyId);
  }
});

test("renames Negro in the editor and a new order shows Negro carbón while the old one keeps Negro", async ({ page }) => {
  const email = `variants-rename-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Renombra", companyName: "Empresa Renombra", country: "PE" });
    const tenantId = companyId;
    const { productId, variantIds } = await withTenantIsolation(tenantId, async () => await seedProduct({ name: "Polo básico", options: poloOptions, variants: poloVariants }));
    const mNegro = variantIds[2];
    const oldOrder = crypto.randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: oldOrder, items: [{ variantId: mNegro, quantity: 1 }] } })).status()).toBe(201);

    await page.goto(`/es-PE/products/${productId}`);
    await page.getByRole("button", { name: "Editar Color" }).click();
    await page.getByLabel("Valor 1 de Color").fill("Negro carbón");
    await browserExpect(page.getByText("Antes «Negro». Los pedidos anteriores conservan el nombre «Negro».")).toBeVisible();
    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await browserExpect(page.getByText("M / Negro carbón")).toBeVisible();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page).toHaveURL(`/es-PE/products/${productId}?saved=1`);

    const newOrder = crypto.randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: newOrder, items: [{ variantId: mNegro, quantity: 1 }] } })).status()).toBe(201);
    const attributes = async (orderId: string) => (await withTenantIsolation(tenantId, async () => await prisma.orderItem.findFirstOrThrow({ where: { orderId } }))).variantAttributes;
    expect(await attributes(oldOrder)).toEqual({ Talla: "M", Color: "Negro" });
    expect(await attributes(newOrder)).toEqual({ Talla: "M", Color: "Negro carbón" });
  } finally {
    await cleanUp(email, companyId);
  }
});

test("deactivates a variant and the public catalog no longer offers it", async ({ page }) => {
  const email = `variants-off-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}` });
  const buyerPage = await buyer.newPage();
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Desactiva", companyName: "Empresa Desactiva", country: "PE" });
    const tenantId = companyId;
    const { productId, variantIds } = await withTenantIsolation(tenantId, async () => await seedProduct({ name: "Polo básico", options: [{ name: "Talla", values: ["S", "XL"] }],
      variants: [{ attributes: { Talla: "S" }, salePrice: 39.9, stock: 4 }, { attributes: { Talla: "XL" }, salePrice: 39.9, stock: 6 }] }));
    const subdomain = subdomainOf(tenantId);
    const storeAddress = await publishCatalog(tenantId, subdomain);
    // Check the visible size options, not the raw HTML, which also holds hashed asset names and inline scripts.
    const offersXl = async (expected: number) => {
      await buyerPage.goto(`${storeAddress}productos/${productId}`);
      await browserExpect(buyerPage.getByRole("heading", { name: "Polo básico", level: 1 })).toBeVisible();
      await browserExpect(buyerPage.getByRole("button", { name: "XL" })).toHaveCount(expected);
    };
    await offersXl(1);

    await page.goto(`/es-PE/products/${productId}`);
    await openRow(page, "XL");
    const panel = page.locator("section[aria-labelledby=price-stock-heading]");
    await panel.getByRole("button", { name: "Desactivar variante" }).click();
    await browserExpect(page.getByText("¿Desactivar XL?")).toBeVisible();
    await browserExpect(page.getByText("Todavía tiene 6 unidades en stock.")).toBeVisible();
    await page.getByRole("button", { name: "Desactivar", exact: true }).click();
    await browserExpect(panel.getByText("Variante desactivada.", { exact: true })).toBeVisible();
    await browserExpect(panel.getByRole("button", { name: "Activar variante" })).toBeVisible();
    expect((await withTenantIsolation(tenantId, async () => await prisma.productVariant.findUniqueOrThrow({ where: { id: variantIds[1] } }))).status).toBe("inactive");
    await offersXl(0);

    await panel.getByRole("button", { name: "Activar variante" }).click();
    await browserExpect(panel.getByText("Variante activada.", { exact: true })).toBeVisible();
    await offersXl(1);
  } finally {
    await buyer.close();
    await cleanUp(email, companyId);
  }
});

test("prints a variant label from the panel", async ({ page }) => {
  const email = `variants-print-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Imprime", companyName: "Empresa Imprime", country: "PE" });
    const { productId } = await withTenantIsolation(companyId, async () => await seedProduct({ name: "Polo básico", options: poloOptions,
      variants: poloVariants.map((variant, index) => ({ ...variant, sku: index === 5 ? "POLO-L-AZ" : null })) }));
    await page.addInitScript(() => { Object.assign(window, { printCalls: 0 }); window.print = () => { (window as unknown as { printCalls: number }).printCalls += 1; }; });
    await page.goto(`/es-PE/products/${productId}`);
    await openRow(page, "L / Azul");
    await page.getByRole("button", { name: "Imprimir etiqueta" }).click();
    await browserExpect(async () => expect(await page.evaluate(() => (window as unknown as { printCalls: number }).printCalls)).toBe(1)).toPass();
    const label = page.locator("#variant-label");
    await browserExpect(label).toContainText("Polo básico");
    await browserExpect(label).toContainText("L / Azul");
    await browserExpect(label).toContainText("POLO-L-AZ");
    await browserExpect(label.locator("img, svg, canvas")).toHaveCount(0);
    await page.emulateMedia({ media: "print" });
    await browserExpect(label).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "L / Azul" })).toBeHidden();
  } finally {
    await cleanUp(email, companyId);
  }
});

test("deletes a variant without orders or stock and stays on the product without asking to discard", async ({ page }) => {
  const email = `variants-delete-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Elimina", companyName: "Empresa Elimina", country: "PE" });
    const tenantId = companyId;
    const { productId } = await withTenantIsolation(tenantId, async () => await seedProduct({ name: "Polo básico", options: poloOptions, variants: poloVariants.map((variant) => ({ ...variant, stock: 0 })) }));
    await page.goto(`/es-PE/products/${productId}`);
    await openRow(page, "S / Negro");
    await page.getByRole("button", { name: "Eliminar variante" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Eliminar variante" }).click();
    await browserExpect(page.getByText("Variante eliminada.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page).toHaveURL(`/es-PE/products/${productId}`);
    await browserExpect(rowLabels(page)).toHaveCount(5);
    expect(await withTenantIsolation(tenantId, async () => await prisma.productVariant.count())).toBe(5);
  } finally {
    await cleanUp(email, companyId);
  }
});
