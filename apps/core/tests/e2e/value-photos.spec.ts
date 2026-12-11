import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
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
