import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { salesCalendarDay } from "@shared/orders-date";

test("seller reads short states, combines quick filters, search and drawer filters, and sees the narrow blocks", async ({ page }) => {
  const email = `order-list-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  // The screen leaves the year out of this year's dates, so the recent sales belong to the year of the run.
  const october = `${salesCalendarDay(new Date()).slice(0, 4)}-10`;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Pedidos de prueba", country: "PE" });
    const tenantId = companyId;
    const variantIds = await withTenantIsolation(tenantId, async () => {
      const seeded = await seedProduct({ name: "Producto", variants: [
        { attributes: { Size: "M" }, salePrice: 10, stock: 20 },
        { attributes: { Size: "L" }, salePrice: 20, stock: 20 },
      ] });
      return [...seeded.variantIds];
    });
    const summaries: { id: string; number: number; kind: string }[] = [];
    for (const [index, kind] of ["partial", "paid", "shipped", "completed", "cancelled", "historical"].entries()) {
      const id = crypto.randomUUID();
      const complete = kind === "completed" || kind === "historical";
      const created = await page.request.post("/api/orders", { data: { id,
        items: kind === "partial" ? [{ variantId: variantIds[0], quantity: 3 }, { variantId: variantIds[1], quantity: 2 }]
          : [{ variantId: variantIds[0], quantity: 1 }],
        ...(complete ? { payment: { method: "digital_wallet" }, delivery: { method: "handover" } } : {}),
      } });
      expect(created.status()).toBe(201);
      if (!complete) await withTenantIsolation(tenantId, async () => await prisma.orderBuyer.create({ data: { orderId: id, name: "Ana María Fernández del Castillo", phone: "+51912345678" } }));
      summaries.push({ id, number: (await created.json()).number, kind });
      if (["partial", "paid", "shipped"].includes(kind)) {
        expect((await page.request.post(`/api/orders/${id}/payments`, { data: { paymentId: crypto.randomUUID(),
          amount: { amount: kind === "partial" ? 20 : 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);
      }
      if (kind === "shipped") expect((await page.request.post(`/api/orders/${id}/ship`)).ok()).toBe(true);
      if (kind === "cancelled") expect((await page.request.post(`/api/orders/${id}/cancel`)).ok()).toBe(true);
      await withTenantIsolation(tenantId, async () => await prisma.order.update({ where: { id }, data: {
        createdAt: new Date(kind === "historical" ? "2020-01-01T12:00:00Z" : `${october}-${String(6 - index).padStart(2, "0")}T13:00:00Z`),
      } }));
    }
    await withTenantIsolation(tenantId, async () => {
      const categoryId = crypto.randomUUID();
      const product = await prisma.productVariant.findFirstOrThrow({ where: { id: variantIds[0] }, select: { productId: true } });
      await prisma.productCategory.create({ data: { id: categoryId, name: "Polos", normalizedName: "polos" } });
      await prisma.productCategoryAssignment.create({ data: { productId: product.productId, categoryId, position: 0 } });
    });
    const number = (kind: string) => summaries.find((summary) => summary.kind === kind)!.number;
    await page.goto("/es-PE/orders");
    const table = page.getByRole("table", { name: "Órdenes" });
    const rows = table.locator("tbody tr");
    const row = (kind: string) => rows.filter({ hasText: `#${number(kind)}` });
    const toggle = (name: string) => page.getByRole("group", { name: "Filtros rápidos" }).getByRole("button", { name: new RegExp(`^${name}`) });
    await browserExpect(rows).toHaveCount(6);
    await browserExpect(table.getByRole("columnheader")).toHaveText(["", "Pedido", "Cliente", "Pago", "Entrega", "Total"]);
    await browserExpect(row("partial").locator('[data-column="payment"]')).toHaveText(/Falta S\/\s50\.00/);
    await browserExpect(row("partial").locator('[data-column="customer"]')).toHaveText("Ana María Fernández del Castillo");
    await browserExpect(row("shipped").locator('[data-column="delivery"]')).toHaveText("Enviado");
    await browserExpect(row("paid").locator('[data-column="payment"]')).toHaveText("Pagado");
    await browserExpect(row("completed").locator('[data-column="payment"]')).toHaveText("Completado");
    await browserExpect(row("cancelled").locator('[data-column="payment"]')).toHaveText("Cancelado");
    await browserExpect(row("historical").locator('[data-column="number"]')).toContainText("1 ene 2020");
    await browserExpect(table).not.toContainText("912345678");
    await browserExpect(toggle("Por cobrar")).toHaveText("Por cobrar, 1");
    await browserExpect(toggle("Por entregar")).toHaveText("Por entregar, 3");
    await toggle("Por cobrar").click();
    await browserExpect(toggle("Por cobrar")).toHaveAttribute("aria-pressed", "true");
    await browserExpect(rows).toHaveCount(1);
    await toggle("Por entregar").click();
    await browserExpect(rows).toHaveCount(1);
    await toggle("Por cobrar").click();
    await browserExpect(rows).toHaveCount(3);
    await toggle("Por entregar").click();
    await browserExpect(rows).toHaveCount(6);
    const search = page.getByRole("searchbox", { name: "Buscar por nombre, teléfono o n.º de pedido" });
    for (const [query, count] of [["Ana María", 4], ["912345678", 4], [`#${number("shipped")}`, 1]] as const) {
      await search.fill(query);
      await search.press("Enter");
      await browserExpect(page).toHaveURL((url) => url.searchParams.get("search") === query);
      await browserExpect(rows).toHaveCount(count);
    }
    await toggle("Por entregar").click();
    await browserExpect(page).toHaveURL((url) => url.searchParams.get("undelivered") === "1" && url.searchParams.has("search"));
    await browserExpect(rows).toHaveCount(1);
    await search.fill("");
    await search.press("Enter");
    await browserExpect(page).toHaveURL((url) => url.searchParams.get("undelivered") === "1" && !url.searchParams.get("search"));
    await browserExpect(rows).toHaveCount(3);

    // The drawer counts what its choices will show, with the toggle on, and applies only on its button.
    await page.getByRole("button", { name: "Filtros", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Filtros de ventas" });
    await drawer.getByRole("button", { name: "Sin pago" }).click();
    await drawer.getByRole("button", { name: "Pago parcial" }).click();
    await browserExpect(drawer.getByRole("button", { name: "Ver 1 venta" })).toBeVisible();
    await drawer.getByRole("button", { name: "Pago parcial" }).click();
    await browserExpect(drawer.getByRole("button", { name: "Ver 0 ventas" })).toBeVisible();
    await page.keyboard.press("Escape");
    await browserExpect(rows).toHaveCount(3);
    await page.getByRole("button", { name: "Filtros", exact: true }).click();
    await drawer.getByRole("button", { name: "Entre dos fechas" }).click();
    await drawer.getByLabel("Desde", { exact: true }).fill(`${october}-04`);
    await drawer.getByLabel("Hasta", { exact: true }).fill(`${october}-05`);
    await drawer.getByRole("combobox", { name: "Categoría" }).click();
    await page.getByRole("option", { name: "Polos" }).click();
    await drawer.getByRole("button", { name: /^Ver \d+ ventas?$/ }).click();
    await browserExpect(page).toHaveURL((url) => url.searchParams.get("date") === "range" && url.searchParams.get("to") === `${october}-05`);
    await browserExpect(rows).toHaveCount(2);
    await browserExpect(page.getByText("Filtrando por:")).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Filtros, 2 aplicados" })).toBeVisible();
    await page.getByRole("link", { name: "Quitar 4 oct – 5 oct" }).click();
    await browserExpect(page.getByRole("button", { name: "Filtros, 1 aplicado" })).toBeVisible();
    await browserExpect(rows).toHaveCount(3);
    await page.getByRole("link", { name: "Borrar filtros" }).click();
    await browserExpect(page.getByText("Filtrando por:")).toHaveCount(0);
    await browserExpect(page).toHaveURL((url) => url.searchParams.get("undelivered") === "1" && !url.searchParams.has("category"));
    await page.goto("/es-PE/orders?source=catalog");
    await browserExpect(page.getByText("No hay ventas con estos filtros.").first()).toBeVisible();
    await page.getByRole("link", { name: "Ver todas las ventas" }).first().click();
    await browserExpect(rows).toHaveCount(6);

    // Real test orders, captured in both themes and the responsive layouts.
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const [name, width, height] of [["desktop", 1280, 900], ["intermediate", 1056, 900], ["mobile", 390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `test-results/order-list-${name}-${theme}.png`, fullPage: true, animations: "disabled" });
      }
    }
    // At 390 px each sale is a block and its order link is a touch-sized target.
    const blocks = page.getByRole("list", { name: "Órdenes" }).getByRole("listitem");
    await browserExpect(blocks).toHaveCount(6);
    await browserExpect(blocks.filter({ hasText: `#${number("partial")}` })).toContainText("Falta S/");
    const link = await page.getByRole("link", { name: `Pedido #${number("partial")}`, exact: true }).boundingBox();
    expect(link!.height).toBeGreaterThanOrEqual(44);
    await page.getByRole("button", { name: "Filtros", exact: true }).click();
    await browserExpect(drawer.getByRole("button", { name: /^Ver/ })).toBeInViewport();
    await page.screenshot({ path: "test-results/order-list-mobile-drawer.png", animations: "disabled" });
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/pt-BR/orders");
    await browserExpect(page.getByRole("columnheader")).toHaveText(["", "Pedido", "Cliente", "Pagamento", "Entrega", "Total"]);
    await browserExpect(page.getByText("Concluído", { exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/order-list-desktop-pt.png", fullPage: true, animations: "disabled" });
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.productCategoryAssignment.deleteMany(); await prisma.productCategory.deleteMany();
      await prisma.contact.deleteMany(); await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
