import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { afterAll, beforeAll } from "vitest";
import { seedTransferMethod } from "@core/tests/support/payment-method-seed";
import { startFakeS3 } from "./fake-s3";
import { browserExpect, chooseOption, expect, prepareVerifiedCompany, storeUrl, subdomainOf, test, waitForReactHydration } from "./fixtures";
import { addToOrder, copyOrderLink, orderTotal } from "./order-view-helpers";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { formatCurrency } from "@core/app/format-currency";
import { deliverySettings } from "@core/src/features/delivery-settings";
import type { UserId } from "@core/src/features/orders/domain/order";
import { expectDistrict } from "./district-combobox";

test("an administrator manages and finds discounts, a lost answer included", async ({ page }) => {
  const email = `discounts-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Descuentos", companyName: "Empresa Descuentos", country: "PE" });
  try {
    await withTenantIsolation(companyId, () => seedProduct({ name: "Polo básico", variants: [{ salePrice: 50, stock: 5 }] }));
    await page.goto("/es-PE/dashboard");
    await page.getByRole("link", { name: "Descuentos" }).click();
    await browserExpect(page.getByText("Elige qué quieres ofrecer a tus clientes.")).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Nuevo descuento" })).toHaveCount(0);

    await page.getByRole("link", { name: "Crear promoción" }).click();
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page.getByText("Escribe un nombre.")).toBeVisible();
    await browserExpect(page.getByText("Elige al menos un producto.")).toBeVisible();
    await page.getByLabel("Nombre").fill("Semana del polo");
    await page.getByLabel("Porcentaje de rebaja").fill("20");
    await page.getByLabel("Hasta").fill("2030-12-27");
    await page.getByRole("button", { name: "Elegir productos" }).click();
    await page.getByRole("combobox", { name: "Buscar por nombre" }).click();
    await page.getByRole("option", { name: "Polo básico" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Listo · 1 elegido" }).click();
    await browserExpect(page.getByText("Antes S/ 50.00, ahora S/ 40.00")).toBeAttached();

    // The server saves and the answer is lost: the form verifies and ends with one promotion.
    let lost = false;
    await page.route("**/discounts/promotions/new.data*", async (route) => {
      if (lost || route.request().method() !== "POST") return route.fallback();
      lost = true;
      await route.fetch();
      await route.fulfill({ status: 502, body: "gateway" });
    });
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/discounts$/);
    await browserExpect(page.getByText("Promoción creada.", { exact: true })).toBeVisible();
    browserExpect(lost).toBe(true);
    await browserExpect(page.getByRole("row", { name: /Semana del polo/ })).toContainText("Activo");
    await withTenantIsolation(companyId, async () => { browserExpect(await prisma.productPromotion.count()).toBe(1); });

    // With only «Activos» on, switching it off takes the row out and moves it to the other counter.
    const filter = (name: string) => page.getByRole("group", { name: "Filtros rápidos" }).getByRole("button", { name: new RegExp(`^${name}`) });
    await browserExpect(filter("Activos")).toHaveText("Activos, 1");
    await filter("Activos").click();
    await browserExpect(page).toHaveURL(/\?state=active$/);
    await rowAction(page, "Semana del polo", "Apagar");
    await page.getByRole("button", { name: "Apagar promoción" }).click();
    await browserExpect(page.getByText("Promoción apagada.", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("No hay descuentos con estos filtros.")).toBeVisible();
    await browserExpect(filter("Apagados")).toHaveText("Apagados, 1");
    await page.getByRole("link", { name: "Ver todos los descuentos" }).click();
    await browserExpect(page.getByRole("row", { name: /Semana del polo/ })).toContainText("Apagado");

    // The search ignores case and accents, and the counters count only what it finds.
    await page.getByRole("searchbox", { name: "Buscar por nombre" }).fill("ninguno");
    await page.getByRole("button", { name: "Buscar" }).click();
    await browserExpect(filter("Apagados")).toHaveText("Apagados, 0");
    await page.getByRole("searchbox", { name: "Buscar por nombre" }).fill("SEMANA");
    await page.getByRole("button", { name: "Buscar" }).click();
    await browserExpect(filter("Apagados")).toHaveText("Apagados, 1");

    // Another administrator changes it while it is open: saving is refused and Recargar reads it again.
    await rowAction(page, "Semana del polo", "Editar");
    await browserExpect(page.getByRole("heading", { name: "Editar promoción" })).toBeVisible();
    await page.getByLabel("Nombre").fill("Mi cambio");
    await withTenantIsolation(companyId, async () => { await prisma.productPromotion.updateMany({ data: { name: "Cambio ajeno", version: 2 } }); });
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Este descuento cambió mientras lo editabas.")).toBeVisible();
    await page.getByRole("button", { name: "Recargar" }).click();
    await browserExpect(page.getByLabel("Nombre")).toHaveValue("Cambio ajeno");
    await page.getByRole("radio", { name: "Monto por unidad" }).click();
    await page.getByLabel("Monto de rebaja por unidad (PEN)").fill("60");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Debe ser menor que el precio de Polo básico (S/ 50.00).")).toBeVisible();

    // Leaving with changes asks first.
    await page.getByRole("link", { name: "Cancelar" }).click();
    await browserExpect(page.getByText("¿Descartar los cambios?")).toBeVisible();
    await page.getByRole("button", { name: "Descartar" }).click();
    // It returns to the search the form was opened from.
    await browserExpect(page).toHaveURL(/\/es-PE\/discounts\?search=SEMANA$/);

    await page.getByRole("button", { name: "Nuevo descuento" }).click();
    await page.getByRole("menuitem", { name: "Entrega gratis" }).click();
    await browserExpect(page.getByText("Primero crea tus zonas de entrega.")).toBeVisible();
    await withTenantIsolation(companyId, async () => {
      await prisma.companyDeliverySettings.upsert({ where: { companyId }, create: { version: 1, storeEnabled: false }, update: {} });
      await prisma.deliveryZone.create({ data: { id: randomUUID(), name: "Lima Centro", enabled: true, districts: { create: [{ districtCode: "150101" }] } } });
    });
    await page.reload();
    await page.getByLabel("Nombre").fill("Entrega gratis Lima");
    await page.getByLabel("Compra mínima (PEN)").fill("100");
    await page.getByRole("radio", { name: "Solo algunas zonas" }).click();
    await page.getByRole("button", { name: "Crear entrega gratis" }).click();
    await browserExpect(page.getByText("Elige al menos una zona.")).toBeVisible();
    await page.getByRole("checkbox", { name: "Lima Centro" }).click();
    await page.getByRole("button", { name: "Crear entrega gratis" }).click();
    await browserExpect(page.getByText("Entrega gratis creada.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("row", { name: /Entrega gratis Lima/ })).toContainText("Gratis desde S/ 100.00");
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.productPromotion.deleteMany(); await prisma.freeDelivery.deleteMany(); await prisma.sellerDiscountCap.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZone.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("an administrator changes the sellers' cap in Equipo", async ({ page }) => {
  const email = `discounts-team-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Descuentos", companyName: "Empresa Descuentos", country: "PE" });
  try {
    await page.goto("/es-PE/team");
    await browserExpect(page.getByText("Los vendedores no pueden dar descuentos.")).toBeVisible();
    await page.getByRole("button", { name: "Cambiar" }).click();
    const dialog = page.getByRole("dialog", { name: "Descuentos que pueden dar los vendedores" });
    await dialog.getByLabel("Máximo por pedido (%)").fill("101");
    await dialog.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(dialog.getByText("Escribe un porcentaje entero de 1 a 100.")).toBeVisible();
    await dialog.getByLabel("Máximo por pedido (%)").fill("10");
    await dialog.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Máximo guardado.", { exact: true })).toBeVisible();
    await page.reload();
    await browserExpect(page.getByText("Hasta 10 % por pedido. Los administradores no tienen tope.")).toBeVisible();
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.sellerDiscountCap.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");

async function rowAction(page: Parameters<typeof prepareVerifiedCompany>[0], name: string, action: string) {
  await page.getByRole("button", { name: `Acciones de ${name}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

// Receipts are uploaded to the object storage the e2e server uses (server-setup.ts points R2_ENDPOINT at port + 1000).
let storage: Server;
beforeAll(async () => { storage = await startFakeS3(Number(process.env.CORE_E2E_PORT ?? "4173") + 1000); });
afterAll(async () => { await new Promise<void>((resolve) => storage?.close(() => resolve())); });

/** A company with a store address and one product, so the buyer can open the link of a sale. */
async function sellingCompany(page: Parameters<typeof prepareVerifiedCompany>[0], email: string, salePrice: number, productName = "Polo básico") {
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana Descuentos", companyName: "Empresa Descuentos", country: "PE" });
  await withTenantIsolation(companyId, async () => {
    await prisma.company.update({ where: { id: companyId }, data: { catalogSubdomain: subdomainOf(companyId) } });
    await seedProduct({ name: productName, variants: [{ salePrice, stock: 5 }] });
  });
  return companyId;
}

async function offerStorePickup(page: Parameters<typeof prepareVerifiedCompany>[0]) {
  expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, home: { enabled: false }, agency: { enabled: false },
    store: { enabled: true, pickupPoint: { name: "Tienda", address: "Av. Arequipa 123, Lima", instructions: null } } } })).ok()).toBe(true);
}

/**
 * On a phone and on a desktop: the discount amount keeps the right column, level with its label, and a long product name pushes
 * neither the line subtotal nor «Descuento» out of the products card.
 */
async function expectDiscountLayout(page: Parameters<typeof prepareVerifiedCompany>[0], productName: string) {
  const original = page.viewportSize();
  const box = async (locator: ReturnType<typeof page.locator>) => (await locator.boundingBox())!;
  const action = page.getByRole("button", { name: `Descuento en ${productName}` });
  const card = page.locator('[data-slot="card"]').filter({ has: action });
  const lineSubtotal = page.locator('li[id^="order-line-"]').getByText("S/ 80.00", { exact: true });
  const term = page.locator("dl dt", { hasText: /^Descuento/ });
  const amount = term.locator("xpath=following-sibling::dd");
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const [amountBox, totalBox, termBox, cardBox] = [await box(amount), await box(orderTotal(page)), await box(term), await box(card)];
    browserExpect(Math.abs(amountBox.x + amountBox.width - totalBox.x - totalBox.width), `right column at ${width}`).toBeLessThanOrEqual(1);
    browserExpect(Math.abs(amountBox.y - termBox.y), `level with its label at ${width}`).toBeLessThanOrEqual(4);
    for (const inside of [lineSubtotal, action]) {
      const found = await box(inside);
      browserExpect(found.x + found.width, `inside the card at ${width}`).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }
    await action.click({ trial: true });
  }
  if (original) await page.setViewportSize(original);
}

async function removeSellingCompany(companyId: string, email: string) {
  await withTenantIsolation(companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
    await prisma.freeDelivery.deleteMany(); await prisma.deliveryRate.deleteMany(); await prisma.quotation.deleteMany();
    await prisma.deliveryOption.deleteMany(); await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZone.deleteMany();
    await prisma.companyPaymentMethod.deleteMany(); await prisma.image.deleteMany(); await prisma.companyDeliverySettings.deleteMany(); await prisma.productPromotion.deleteMany(); await prisma.sellerDiscountCap.deleteMany();
    await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
    await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
  });
}

test("an administrator finds an ended campaign, duplicates it and creates it", async ({ page }) => {
  const email = `discounts-copy-${randomUUID()}@example.test`;
  const companyId = await sellingCompany(page, email, 50);
  const campaign = randomUUID();
  try {
    const productId = (await withTenantIsolation(companyId, async () => await prisma.product.findFirstOrThrow())).id;
    await withTenantIsolation(companyId, async () => await prisma.productPromotion.create({ data: { id: campaign, name: "Campaña navideña", percent: 15, currency: "PEN",
      startsOn: new Date("2026-12-10"), endsOn: new Date("2026-12-25"), createdAt: new Date("2026-12-01"), products: { create: [{ productId }] } } }));

    await page.goto("/es-PE/discounts");
    const ended = page.getByRole("group", { name: "Filtros rápidos" }).getByRole("button", { name: /^Terminados/ });
    await waitForReactHydration(page, 'button[aria-pressed]');
    await ended.click();
    await browserExpect(page).toHaveURL(/\?state=ended$/);
    await rowAction(page, "Campaña navideña", "Duplicar");
    await browserExpect(page).toHaveURL(new RegExp(`/promotions/new\\?from=${campaign}$`));
    await browserExpect(page.getByLabel("Nombre")).toHaveValue("Campaña navideña");
    await browserExpect(page.getByLabel("Porcentaje de rebaja")).toHaveValue("15");
    await browserExpect(page.getByLabel("Hasta")).toHaveValue("");
    await browserExpect(page.getByText("Antes S/ 50.00, ahora S/ 42.50")).toBeAttached();
    const summary = page.getByRole("region", { name: "Resumen" });
    await browserExpect(summary).toContainText("15 % de descuento");
    await browserExpect(summary).toContainText("1 producto");

    await page.getByLabel("Nombre").fill("Live de Año Nuevo");
    await page.getByLabel("Hasta").fill("2030-12-27");
    // On a phone the summary sits between the last card and the buttons.
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 900 });
    const [card, box, create] = await Promise.all([page.getByLabel("Hasta").boundingBox(), summary.boundingBox(), page.getByRole("button", { name: "Crear promoción" }).boundingBox()]);
    browserExpect(card!.y).toBeLessThan(box!.y);
    browserExpect(box!.y + box!.height).toBeLessThan(create!.y);
    if (desktop) await page.setViewportSize(desktop);
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/discounts$/);
    await browserExpect(page.getByText("Promoción creada.", { exact: true })).toBeVisible();
    await withTenantIsolation(companyId, async () => {
      browserExpect(await prisma.productPromotion.count()).toBe(2);
      browserExpect(await prisma.productPromotion.findFirstOrThrow({ where: { id: campaign } })).toMatchObject({ name: "Campaña navideña", version: 1 });
    });

    await page.goto(`/es-PE/discounts/promotions/new?from=${randomUUID()}`);
    await browserExpect(page.getByText("No se pudo cargar el descuento.")).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Reintentar" })).toBeVisible();
  } finally {
    await removeSellingCompany(companyId, email);
  }
});

test("a promotion is created and the buyer pays the reduced total", async ({ page }) => {
  const email = `discounts-buyer-${randomUUID()}@example.test`;
  const companyId = await sellingCompany(page, email, 50);
  try {
    await withTenantIsolation(companyId, () => seedTransferMethod("BCP", { position: 0 }));
    await offerStorePickup(page);
    await page.goto("/es-PE/discounts/promotions/new");
    await page.getByLabel("Nombre").fill("Semana del polo");
    await page.getByLabel("Porcentaje de rebaja").fill("20");
    await page.getByLabel("Hasta").fill("2030-12-27");
    await page.getByRole("button", { name: "Elegir productos" }).click();
    await page.getByRole("combobox", { name: "Buscar por nombre" }).click();
    await page.getByRole("option", { name: "Polo básico" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Listo · 1 elegido" }).click();
    await page.getByRole("button", { name: "Crear promoción" }).click();
    await browserExpect(page.getByText("Promoción creada.", { exact: true })).toBeVisible();

    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Polo básico");
    await page.getByLabel(/^Cantidad: Polo básico/).fill("2");
    await browserExpect(page.getByText("Promoción Semana del polo", { exact: false })).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText("S/ 80.00");
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page.getByText("Venta guardada.")).toBeVisible();
    const orderId = page.url().split("/").at(-1)!;

    const checkout = storeUrl(subdomainOf(companyId), `/checkout/${orderId}`);
    await page.goto(checkout);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana Torres");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Cómo pagar" })).toBeVisible();
    await browserExpect(page.getByText(formatCurrency(80, "PEN", "es")).first()).toBeVisible();
    const imageId = randomUUID();
    await withTenantIsolation(companyId, async () => await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } }));
    await page.route(`**/api/buyer/orders/${orderId}/images`, (route) => route.fulfill({ status: 201, contentType: "application/json",
      body: JSON.stringify({ id: imageId, url: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}/test-images/test%2F${imageId}` }) }));
    await page.getByLabel("Captura del pago").setInputFiles({ name: "pago.png", mimeType: "image/png", buffer: png });
    await page.getByRole("button", { name: "Ya pagué" }).click();
    await browserExpect(page.getByRole("heading", { name: "Recibimos tu comprobante" })).toBeVisible();

    await page.goto(`/es-PE/orders/${orderId}`);
    await page.getByRole("button", { name: /^Ver captura del/ }).click();
    const dialog = page.getByRole("dialog", { name: "Comprobante de pago" });
    await dialog.getByRole("button", { name: "Aprobar", exact: true }).click();
    await browserExpect(dialog.getByLabel("Importe recibido")).toHaveValue("80.00");
  } finally {
    await removeSellingCompany(companyId, email);
  }
});

test("a seller gives a discount and the order, the link and the document show it", async ({ page }) => {
  const email = `discounts-seller-${randomUUID()}@example.test`;
  const productName = "Polo básico de algodón peinado con cuello redondo para uniforme de verano de la promoción escolar";
  const companyId = await sellingCompany(page, email, 40, productName);
  try {
    await offerStorePickup(page);
    await page.goto("/es-PE/orders/new");
    await addToOrder(page, productName);
    await page.getByLabel(/^Cantidad: Polo básico/).fill("2");
    await page.getByRole("button", { name: "Agregar descuento" }).click();
    const dialog = page.getByRole("dialog", { name: "Descuento" });
    await dialog.getByRole("textbox", { name: "Porcentaje" }).fill("10");
    await browserExpect(dialog.getByRole("status")).toHaveText("Rebaja S/ 8.00. Quedan S/ 72.00.");
    await dialog.getByLabel("Motivo (opcional)").fill("Cliente frecuente de la tienda");
    await dialog.getByRole("button", { name: "Aplicar descuento" }).click();
    await browserExpect(page.locator("dl dt", { hasText: /^Descuento/ }).locator("xpath=following-sibling::dd")).toHaveText("−S/ 8.00");
    await browserExpect(orderTotal(page)).toHaveText("S/ 72.00");
    await expectDiscountLayout(page, productName);
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page.getByText("Venta guardada.")).toBeVisible();
    const orderId = page.url().split("/").at(-1)!;

    await page.reload();
    await browserExpect(orderTotal(page)).toHaveText("S/ 72.00");
    await browserExpect(page.getByRole("button", { name: "Editar descuento", exact: true })).toBeVisible();
    await expectDiscountLayout(page, productName);
    expect(await copyOrderLink(page)).toMatch(new RegExp(`/checkout/${orderId}$`));
    // The buyer's link shows the discounted total. The sale document belongs to its own journey.
    await page.goto(storeUrl(subdomainOf(companyId), `/checkout/${orderId}`));
    await page.getByLabel("Nombre", { exact: true }).fill("Ana Torres");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Cómo pagar" })).toBeVisible();
    await browserExpect(page.getByText(formatCurrency(72, "PEN", "es")).first()).toBeVisible();
  } finally {
    await removeSellingCompany(companyId, email);
  }
});

test("a seller is held to the cap, also when it changes while selling, and without one only lowers", async ({ page }) => {
  const email = `discounts-cap-${randomUUID()}@example.test`;
  const companyId = await sellingCompany(page, email, 40, "Polo básico");
  const setCap = (percent: number | null) => withTenantIsolation(companyId, async () => { await prisma.sellerDiscountCap.upsert({ where: { companyId },
    create: { companyId, percent, version: 1 }, update: { percent } }); });
  const sale = async () => {
    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Polo básico");
    await page.getByLabel(/^Cantidad: Polo básico/).fill("2");
  };
  const dialog = page.getByRole("dialog", { name: "Descuento" });
  const give = async (percent: string) => {
    await dialog.getByRole("textbox", { name: "Porcentaje" }).fill(percent);
    await dialog.getByRole("button", { name: "Aplicar descuento" }).click();
  };
  try {
    // The administrator leaves an order with S/ 24.00 off, then the same person goes on as a seller.
    await sale();
    await page.getByRole("button", { name: "Agregar descuento" }).click();
    await give("30");
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page.getByText("Venta guardada.")).toBeVisible();
    const administratorOrder = page.url();
    await systemPrisma.user.updateMany({ where: { email }, data: { companyRole: "seller" } });
    await setCap(10);

    await sale();
    await page.getByRole("button", { name: "Agregar descuento" }).click();
    await browserExpect(dialog.getByText("Tu máximo para este pedido: S/ 8.00 en total.", { exact: true })).toBeVisible();
    await give("20");
    await browserExpect(dialog.getByRole("alert")).toHaveText("Supera tu máximo. Tu máximo para este pedido: S/ 8.00 en total.");
    await give("10");
    // The administrator lowers the cap meanwhile.
    await setCap(5);
    await page.getByRole("button", { name: "Guardar venta" }).click();
    const refusal = page.getByRole("dialog", { name: "Supera tu máximo" });
    await browserExpect(refusal).toContainText("Tu máximo para este pedido: S/ 4.00 en total.");
    await setCap(null);
    await refusal.getByRole("button", { name: "Volver" }).click();
    await page.getByRole("button", { name: "Guardar venta" }).click();
    const stopped = page.getByRole("dialog", { name: "Ya no puedes dar descuentos" });
    await browserExpect(stopped.getByRole("button", { name: "Quitar descuentos" })).toBeVisible();
    await stopped.getByRole("button", { name: "Quitar descuentos" }).click();
    await browserExpect(page.getByRole("button", { name: "Agregar descuento" })).toHaveCount(0);
    await browserExpect(page.getByRole("button", { name: /^Descuento en/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page.getByText("Venta guardada.")).toBeVisible();

    await page.goto(administratorOrder);
    await page.getByRole("button", { name: "Editar descuento", exact: true }).click();
    await browserExpect(dialog.getByText("Solo puedes bajar o quitar este descuento.", { exact: true })).toBeVisible();
    await give("40");
    await browserExpect(dialog.getByRole("alert")).toHaveText("Solo puedes bajar o quitar este descuento.");
    await give("20");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByText("Cambios guardados.")).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText("S/ 64.00");
  } finally {
    await removeSellingCompany(companyId, email);
  }
});

test("a buyer sees what they save before and after confirming", async ({ page }) => {
  const email = `discounts-savings-${randomUUID()}@example.test`;
  const companyId = await sellingCompany(page, email, 120, "Jean");
  try {
    const userId = (await systemPrisma.user.findFirstOrThrow({ where: { email } })).id as UserId;
    await withTenantIsolation(companyId, async () => {
      const productId = (await prisma.product.findFirstOrThrow()).id;
      await prisma.productPromotion.create({ data: { id: randomUUID(), name: "Semana del jean", percent: 20, currency: "PEN", startsOn: new Date("2026-01-01"), endsOn: new Date("2030-12-27"),
        createdAt: new Date(), products: { create: [{ productId }] } } });
      const access = { companyId, userId };
      const zones = await deliverySettings.saveZones({ expectedVersion: 0, zones: (["prepaid", "at_destination"] as const).map((deliveryPayment) => ({ kind: "new", name: deliveryPayment, enabled: true,
        districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: deliveryPayment === "prepaid" ? "Motorizado" : "Contraentrega", enabled: true,
          price: { amount: 10, currency: "PEN" }, deliveryPayment, extraFee: null }] })) }, access);
      if (!zones.success) throw new Error(zones.error.message);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Tienda", address: "Av. Arequipa 123, Lima", instructions: null } } }, access)).success).toBe(true);
      await prisma.freeDelivery.create({ data: { id: randomUUID(), name: "Desde 100", minimum: 100, currency: "PEN", allZones: true, startsOn: new Date("2026-01-01"), endsOn: null, createdAt: new Date() } });
    });

    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Jean");
    await page.getByLabel(/^Cantidad: Jean/).fill("2");
    await page.getByRole("button", { name: "Agregar descuento" }).click();
    const dialog = page.getByRole("dialog", { name: "Descuento" });
    await dialog.getByRole("radio", { name: "Monto" }).click();
    await dialog.getByRole("textbox", { name: "Monto" }).fill("12");
    await dialog.getByRole("button", { name: "Aplicar descuento" }).click();
    await browserExpect(orderTotal(page)).toHaveText("S/ 180.00");
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page.getByText("Venta guardada.")).toBeVisible();
    const orderId = page.url().split("/").at(-1)!;

    await page.goto(storeUrl(subdomainOf(companyId), `/checkout/${orderId}`));
    const savings = page.locator('[data-store-part="savings"]');
    await expectDistrict(page, "150122");
    await browserExpect(savings).toHaveText(/Ahorras\s*S\/\s60\.00/);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana Torres");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    const chooseRate = async (name: string) => {
      await chooseOption(page, "Tarifa de envío", name);
      await page.getByLabel("Dirección de entrega").fill("Av. Larco 123");
    };
    await chooseRate("Motorizado");
    await browserExpect(savings).toHaveText(/70\.00/);
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await browserExpect(savings).toHaveText(/60\.00/);
    await page.getByRole("radio", { name: "Entrega a domicilio" }).check();
    await chooseRate("Contraentrega");
    await browserExpect(savings).toHaveText(/60\.00/);
    await chooseRate("Motorizado");
    await browserExpect(savings).toHaveText(/70\.00/);

    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByText("Total del pedido", { exact: true }).first()).toBeVisible();
    await browserExpect(savings).toHaveText(/70\.00/);
    await browserExpect(savings).toHaveCount(1);
  } finally {
    await removeSellingCompany(companyId, email);
  }
});
