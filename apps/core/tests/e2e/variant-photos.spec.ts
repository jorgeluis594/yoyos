import { resetCompanyStock } from "@core/tests/support/admin-sql";
import { browserExpect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { Page } from "@playwright/test";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const publicBase = `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}/test-images`;
const files = ["p1.png", "p2.png", "p3.png"].map((name) => ({ name, mimeType: "image/png", buffer: png }));

async function mockImages(page: Page, ids: ReadonlyMap<string, string>) {
  await page.route("**/test-images/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
  await page.route("**/api/images", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const name = (route.request().postData() ?? "").match(/filename="([^"]+)"/)?.[1] ?? "x.png";
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: ids.get(name), url: `${publicBase}/${name}` }) });
  });
}

async function cleanup(email: string) {
  // The seller's stock movements keep the user: they go first.
  const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
  if (user?.companyId) await resetCompanyStock(user.companyId);
  await systemPrisma.user.deleteMany({ where: { email } });
  if (!user?.companyId) return;
  await withTenantIsolation(user.companyId, async () => {
    for (const model of [prisma.productPhoto, prisma.productVariant, prisma.productOption, prisma.product, prisma.image] as const) await (model as unknown as { deleteMany: (args: object) => Promise<unknown> }).deleteMany({ where: { companyId: user.companyId! } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: user.companyId! } });
  });
}

test("seller chooses a photo for the Rojo variants and sees it after reloading", async ({ page }) => {
  const email = `variant-photos-${crypto.randomUUID()}@example.test`;
  try {
    await page.setViewportSize({ width: 1280, height: 1000 });
    const ids = new Map<string, string>();
    await mockImages(page, ids);
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Ana Foto", companyName: "Empresa Foto", country: "PE" });
    for (const { name } of files) ids.set(name, (await withTenantIsolation(tenantId, async () => await prisma.image.create({ data: { companyId: tenantId, storageKey: name } }))).id);

    await page.goto("/es-PE/products/new");
    await page.locator("#name").fill("Blusa");
    await page.locator("#salePrice").fill("30");
    await page.locator("#initialStock").fill("2");
    await page.locator("input[type=file]").setInputFiles(files);
    await browserExpect(page.locator("[data-photo] button[data-action=remove]")).toHaveCount(3);
    await page.getByRole("button", { name: "Agregar opciones como talla o color" }).click();
    for (const [index, [name, values]] of [["Talla", ["S", "M"]], ["Color", ["Rojo", "Azul"]]].entries()) {
      if (index > 0) await page.getByRole("button", { name: "Agregar otra opción" }).click();
      await page.getByLabel("Nombre de la opción").fill(name as string);
      for (const value of values as string[]) await page.getByLabel("Agregar otro valor").fill(value);
      await page.getByRole("button", { name: "Listo", exact: true }).click();
    }

    for (const label of ["S / Rojo", "M / Rojo"]) await page.getByRole("checkbox", { name: `Seleccionar ${label}` }).click();
    await page.getByRole("button", { name: "Elegir foto" }).click();
    const chooser = page.getByRole("dialog");
    await browserExpect(chooser).toContainText("Para 2 variantes");
    await chooser.getByRole("radio", { name: "Foto 2 de 3" }).click();
    await chooser.getByRole("button", { name: "Aplicar" }).click();
    await browserExpect(chooser).toHaveCount(0);

    // At phone width the variant list with its thumbnails keeps no horizontal scroll.
    await page.setViewportSize({ width: 390, height: 900 });
    browserExpect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 1000 });

    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/products\/[0-9a-f-]+\?saved=1&created=1$/);
    await page.reload();
    const second = await page.locator("[data-photo]").nth(1).locator("img").getAttribute("src");
    const rows = (color: string) => page.locator("section[aria-labelledby=price-stock-heading] li").filter({ has: page.getByRole("checkbox", { name: new RegExp(`/ ${color}$`) }) });
    await browserExpect(rows("Rojo")).toHaveCount(2);
    for (const row of await rows("Rojo").all()) await browserExpect(row.locator("img")).toHaveAttribute("src", second!);
    await browserExpect(rows("Azul").locator("img")).toHaveCount(0);
    await browserExpect(page.getByRole("button", { name: /^Editar S \/ Rojo, foto 2 de 3,/ })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: /^Editar S \/ Azul, sin foto elegida,/ })).toBeVisible();
  } finally { await cleanup(email); }
});
