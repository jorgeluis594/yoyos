import { resetCompanyStock } from "@core/tests/support/admin-sql";
import { formatCurrency } from "@core/app/format-currency";
import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("create products from the private form, validate input, and reload detail", async ({ page, request }) => {
  const email = `product-${crypto.randomUUID()}@example.test`;
  const otherEmail = `product-other-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    expect((await request.get("/es-PE/products", { maxRedirects: 0 })).status()).toBe(302);
    expect((await request.get("/es-PE/products/new", { maxRedirects: 0 })).status()).toBe(302);
    expect((await request.get(`/es-PE/products/${crypto.randomUUID()}`, { maxRedirects: 0 })).status()).toBe(302);
    expect((await request.post("/es-PE/products/new", { maxRedirects: 0, data: { name: "Sin sesión", currency: "PEN", variants: [{ attributes: {}, salePrice: 1 }] } })).status()).toBe(302);
    companyId = await prepareVerifiedCompany(page, { email, name: "Ana Producto", companyName: "Empresa Producto", country: "PE" });
    await page.goto("/es-PE/dashboard");
    const tenantId = companyId;

    await page.getByRole("complementary").getByRole("link", { name: "Productos" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products$/);
    await browserExpect(page.getByText("Aún no hay productos en el catálogo.")).toBeVisible();
    await browserExpect(page.getByRole("complementary").getByRole("link", { name: "Productos" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("link", { name: "Nuevo producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/new$/);
    await page.goto("/es-US/products/new?draft=1");
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/new\?draft=1$/);
    await browserExpect(page.getByRole("complementary").getByRole("link", { name: "Productos" })).toHaveAttribute("data-active", "true");
    await page.setViewportSize({ width: 390, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByLabel("Nombre *").focus();
    await page.keyboard.press("Tab");
    await browserExpect(page.getByLabel("Descripción")).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel("Nombre *").fill("  Cuaderno  ");
    await page.getByLabel("Precio de venta (PEN) *").fill("12.50");
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);
    await browserExpect(page.getByRole("link", { name: "Crear otro producto" })).toBeVisible();
    const firstProductUrl = page.url().replace(/\?.*$/, "");
    await browserExpect(page.getByRole("heading", { name: "Cuaderno" })).toBeVisible();
    await browserExpect(page.getByLabel("Precio de venta (PEN) *")).toHaveValue("12.50");
    await browserExpect(page.getByLabel("SKU")).toHaveValue("");
    await browserExpect(page.getByLabel("Precio de compra (PEN)")).toHaveValue("");
    await browserExpect(page.getByLabel("Stock", { exact: true })).toHaveValue("0");
    await page.reload();
    await browserExpect(page.getByRole("heading", { name: "Cuaderno" })).toBeVisible();
    await page.getByRole("link", { name: "Volver a productos" }).click();
    await browserExpect(page.getByRole("row", { name: /Cuaderno/ })).toContainText("Sin SKU");
    await page.getByRole("searchbox", { name: "Buscar por nombre o SKU" }).fill("cuad");
    await page.getByRole("button", { name: "Buscar" }).click();
    await browserExpect(page.getByRole("row", { name: /Cuaderno/ })).toBeVisible();
    await page.getByRole("link", { name: "Cuaderno" }).click();
    await browserExpect(page).toHaveURL(firstProductUrl);

    await page.getByRole("complementary").getByRole("link", { name: "Productos" }).click();
    await page.getByRole("link", { name: "Nuevo producto" }).click();
    await page.getByLabel("Nombre *").fill("Lápiz");
    await page.getByLabel("SKU").fill("LAP-1");
    await page.getByLabel("Precio de venta (PEN) *").fill("3.25");
    await page.getByLabel("Precio de compra (PEN)").fill("1.20");
    await page.getByLabel("Stock", { exact: true }).fill("7");
    await page.getByLabel("Descripción").fill("Grafito");
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);
    await page.reload();
    await browserExpect(page.getByLabel("SKU")).toHaveValue("LAP-1");
    await browserExpect(page.getByLabel("Precio de compra (PEN)")).toHaveValue("1.20");
    await browserExpect(page.getByLabel("Descripción")).toHaveValue("Grafito");
    await browserExpect(page.getByLabel("Stock", { exact: true })).toHaveValue("7");

    await page.getByRole("complementary").getByRole("link", { name: "Productos" }).click();
    await page.getByRole("searchbox", { name: "Buscar por nombre o SKU" }).fill("lap-1");
    await page.getByRole("button", { name: "Buscar" }).click();
    await browserExpect(page.getByRole("row", { name: /Lápiz/ })).toContainText("LAP-1");
    await page.getByRole("searchbox", { name: "Buscar por nombre o SKU" }).fill("missing-product");
    await page.getByRole("button", { name: "Buscar" }).click();
    await browserExpect(page.getByText("No se encontraron productos para esta búsqueda.")).toBeVisible();
    await page.getByRole("link", { name: "Nuevo producto" }).click();
    await page.getByLabel("Nombre *").fill("Otro lápiz");
    await page.getByLabel("SKU").fill("lap-1");
    await page.getByLabel("Precio de venta (PEN) *").fill("0");
    await page.getByLabel("Stock", { exact: true }).fill("-1");
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page.getByText("Este SKU ya está en uso.")).toHaveCount(0);
    await browserExpect(page.getByText(/precio de venta debe estar/)).toBeVisible();
    await browserExpect(page.getByText(/stock inicial debe ser/)).toBeVisible();
    await browserExpect(page.getByLabel("Nombre *")).toHaveValue("Otro lápiz");
    await page.getByLabel("Precio de venta (PEN) *").fill("5");
    await page.getByLabel("Stock", { exact: true }).fill("1");
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page.getByText("Este SKU ya está en uso.")).toBeVisible();
    await page.getByLabel("SKU").fill("LAP-2");
    await page.getByRole("button", { name: "Guardar producto" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/[0-9a-f-]+\?saved=1&created=1$/);

    const count = await withTenantIsolation(companyId, async () => prisma.product.count({ where: { companyId } }));
    expect(count).toBe(3);
    await page.goto("/es-PE/products/new");
    await page.getByLabel("Nombre *").fill("Cancelado");
    await page.getByRole("link", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Seguir editando" }).click();
    await browserExpect(page.getByLabel("Nombre *")).toHaveValue("Cancelado");
    await page.getByRole("link", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Descartar" }).click();
    await browserExpect(page).toHaveURL(/\/products$/);
    expect(await withTenantIsolation(companyId, async () => prisma.product.count({ where: { companyId } }))).toBe(3);

    const manipulated = await page.request.post("/es-PE/products/new", { data: { name: "Intruso", currency: "PEN", variants: [{ attributes: {}, salePrice: 1 }], companyId: crypto.randomUUID() } });
    expect(manipulated.status()).toBe(200);
    expect(await manipulated.text()).toContain("La solicitud contiene campos no permitidos.");
    expect(await withTenantIsolation(companyId, async () => prisma.product.count({ where: { companyId } }))).toBe(3);

    const prepared = await withTenantIsolation(tenantId, async () => {
      const image = await prisma.image.create({ data: { companyId: tenantId, storageKey: "prepared-product.jpg" } });
      return seedProduct({
        name: "Camisa con tallas", photoIds: [image.id],
        variants: [
          { attributes: { Talla: "M" }, sku: "CAM-M", salePrice: 20, stock: 2 },
          { attributes: { Talla: "L" }, sku: "CAM-L", salePrice: 25, stock: 3 },
        ],
      });
    });
    await page.route("**/test-images/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64") }));
    await page.goto(`/es-PE/products/${prepared.productId}`);
    await browserExpect(page.getByRole("heading", { name: "Camisa con tallas" })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: /^Editar M, sin foto elegida, S\/\s20\.00, 2 en stock$/ })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: /^Editar L, sin foto elegida, S\/\s25\.00, 3 en stock$/ })).toBeVisible();
    await browserExpect(page.getByText("Stock total").locator("..")).toContainText("5");
    await browserExpect(page.getByRole("group", { name: "Foto 1 de 1, principal" }).locator("img")).toHaveAttribute("src", /prepared-product\.jpg$/);
    await page.getByRole("link", { name: "Volver a productos" }).click();
    const catalogRow = page.getByRole("row", { name: /Camisa con tallas/ });
    await browserExpect(catalogRow).toContainText("Varias variantes");
    await browserExpect(catalogRow).toContainText(`Desde ${formatCurrency(20, "PEN", "es")}`);
    await browserExpect(catalogRow).toContainText("5");
    await page.goto("/es-PE/products?pageSize=1");
    await browserExpect(page.getByRole("row")).toHaveCount(2);
    await browserExpect(page.getByRole("navigation", { name: "Páginas de productos" }).getByRole("link", { name: "Página 2" })).toBeVisible();
    await page.getByRole("link", { name: "Página 2" }).click();
    await browserExpect(page).toHaveURL(/page=2&pageSize=1/);
    await browserExpect(page.getByRole("row")).toHaveCount(2);
    await page.setViewportSize({ width: 390, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("searchbox", { name: "Buscar por nombre o SKU" }).focus();
    await browserExpect(page.getByRole("searchbox", { name: "Buscar por nombre o SKU" })).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await browserExpect(page).toHaveURL(/\/login$/);
    await prepareVerifiedCompany(page, { email: otherEmail, name: "Otra persona", companyName: "Otra empresa", country: "US" });
    await page.goto("/es-US/dashboard");
    await page.goto(firstProductUrl);
    await browserExpect(page).toHaveURL(/\/es-US\/products\/[0-9a-f-]+(\?saved=1)?$/);
    await browserExpect(page.getByRole("heading", { name: "Producto no encontrado" })).toBeVisible();
    await page.goto("/es-US/products?search=Cuaderno");
    await browserExpect(page.getByText("No se encontraron productos para esta búsqueda.")).toBeVisible();
  } finally {
    for (const accountEmail of [email, otherEmail]) {
      const user = await systemPrisma.user.findUnique({ where: { email: accountEmail }, select: { companyId: true } });
      // The seller's stock movements keep the user: they go first.
      if (user?.companyId) await resetCompanyStock(user.companyId);
      await systemPrisma.user.deleteMany({ where: { email: accountEmail } });
      if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
        await prisma.warehouseStock.deleteMany({ where: { companyId: user.companyId! } });
        await prisma.productVariant.deleteMany({ where: { companyId: user.companyId! } });
        await prisma.productOption.deleteMany({ where: { companyId: user.companyId! } });
        await prisma.product.deleteMany({ where: { companyId: user.companyId! } });
        await prisma.image.deleteMany({ where: { companyId: user.companyId! } });
        await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: user.companyId! } });
      });
    }
  }
});
