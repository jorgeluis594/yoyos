import type { Locator, Page } from "@playwright/test";
import type { CompanyId } from "@shared/identity";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { branchesFeature, inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

/** A scanner types the code and presses Enter, far faster than a person. */
async function scan(page: Page, code: string) {
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
}

/** A store that sells in person, with one product and these payment methods, on a computer at the counter. */
async function prepareStore(page: Page, methods: readonly Readonly<{ kind: "cash" | "card" | "bank_transfer"; name: string }>[]) {
  const email = `in-store-sale-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana", companyName: "Kira Store", country: "PE" }) as CompanyId;
  await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, inStoreSalesFeature, true);
  await withTenantIsolation(companyId, async () => {
    await seedProduct({ name: "Polo", variants: [{ sku: "7501234567890", salePrice: 59, stock: 5 }] });
    const at = new Date();
    for (const [position, method] of methods.entries()) await prisma.companyPaymentMethod.create({ data: { id: crypto.randomUUID(), ...method, nameKey: method.name.toLowerCase(), visibleToBuyers: false, position, details: method.kind === "bank_transfer" ? { bank: "BCP", holder: "Kira", accountNumber: "0012", cci: null } : {}, createdAt: at, updatedAt: at } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  return companyId;
}

const counterMethods = [{ kind: "cash", name: "Efectivo" }, { kind: "card", name: "Tarjeta" }, { kind: "bank_transfer", name: "Transferencia" }] as const;

async function openRegister(page: Page) {
  await page.goto("/es-PE/in-store-sale");
  await page.getByLabel("Monto inicial").fill("50");
  await page.getByRole("button", { name: "Abrir caja" }).click();
  await browserExpect(page.locator("[data-product]").first()).toBeVisible();
}

/** Scans the product and opens the charge, which takes the place of the catalog. */
async function startCharge(page: Page) {
  await scan(page, "7501234567890");
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await browserExpect(confirmButton(page)).toBeVisible();
}

const confirmButton = (page: Page) => page.getByRole("button", { name: "Confirmar cobro" });
const card = (page: Page, name: string) => page.locator("[data-product]").filter({ hasText: name });
/** The payment method or voucher chosen by this name; one of the row at `index`. */
const method = (page: Page, name: string, index = 0) => page.getByRole("radiogroup", { name: "Medio de cobro" }).nth(index).getByRole("radio", { name });
const charged = (page: Page, number = 1001) => page.getByRole("heading", { name: `Venta #${number} cobrada` });

/** Moves with Tab, as a person without a mouse, until the control has the focus. */
async function tabTo(page: Page, control: Locator) {
  for (let presses = 0; presses < 40; presses += 1) {
    if (await control.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("The control cannot be reached with Tab.");
}

test("a card sale leaves the expected cash unchanged, also after its method is gone", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  await openRegister(page);
  await startCharge(page);
  await browserExpect(method(page, "Efectivo")).toBeChecked();

  await method(page, "Transferencia").click();
  await browserExpect(method(page, "Transferencia")).toBeChecked();
  await withTenantIsolation(companyId, async () => { await prisma.companyPaymentMethod.deleteMany({ where: { kind: "bank_transfer" } }); });
  await confirmButton(page).click();
  await browserExpect(page.getByText("Ese medio de cobro ya no existe. Elige otro.")).toBeVisible();

  await method(page, "Tarjeta").click();
  await browserExpect(method(page, "Tarjeta")).toBeChecked();
  await confirmButton(page).click();
  await browserExpect(charged(page)).toBeVisible();

  await page.getByRole("link", { name: "Caja abierta" }).click();
  await browserExpect(page.locator("dt", { hasText: "Efectivo esperado" }).locator("xpath=following-sibling::dd")).toHaveText("S/ 50.00");
});

test("a payment is split between two methods chosen with the keyboard, and going back to the sale loses nothing", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  await openRegister(page);
  await startCharge(page);
  await page.getByRole("button", { name: "Volver a la venta" }).click();
  await browserExpect(card(page, "Polo")).toBeVisible();
  await browserExpect(page.getByLabel("Cantidad de Polo")).toHaveValue("1");

  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await page.getByRole("button", { name: "Agregar otro medio" }).click();
  await page.getByLabel("Monto").first().fill("20");
  await browserExpect(method(page, "Efectivo")).toBeChecked();
  await browserExpect(method(page, "Tarjeta", 1)).toBeChecked();
  await tabTo(page, method(page, "Tarjeta", 1));
  await page.keyboard.press("ArrowRight");
  await browserExpect(method(page, "Transferencia", 1)).toBeFocused();
  await page.keyboard.press("Space");
  await browserExpect(method(page, "Transferencia", 1)).toBeChecked();
  await browserExpect(method(page, "Efectivo")).toBeChecked();
  await confirmButton(page).click();
  await browserExpect(charged(page)).toBeVisible();

  await withTenantIsolation(companyId, async () => {
    const payments = await prisma.payment.findMany({ orderBy: { amount: "asc" } });
    expect(payments.map((payment) => [payment.method, Number(payment.amount)])).toEqual([["cash", 20], ["bank_transfer", 39]]);
  });
});

test("the search filters the catalog and keeps what is typed, and a scan leaves it as it was", async ({ page }) => {
  await prepareStore(page, counterMethods);
  await openRegister(page);
  const search = page.getByLabel("Escanea o busca por nombre o código");
  const quantity = page.getByLabel("Cantidad de Polo");

  await search.pressSequentially("polo", { delay: 100 });
  await browserExpect(card(page, "Polo")).toBeVisible();
  await search.pressSequentially(" xl", { delay: 200 });
  await browserExpect(search).toHaveValue("polo xl");
  await browserExpect(page.getByText("No encontramos productos con «polo xl».")).toBeVisible();
  await browserExpect(card(page, "Polo")).toHaveCount(0);

  await search.fill("75012");
  await browserExpect(card(page, "Polo")).toBeVisible();
  await search.fill("zapato");
  await browserExpect(page.getByText("No encontramos productos con «zapato».")).toBeVisible();

  // A scan over what was typed puts the text back as it was.
  await scan(page, "7501234567890");
  await browserExpect(quantity).toHaveValue("1");
  await browserExpect(search).toHaveValue("zapato");

  await search.fill("");
  await browserExpect(card(page, "Polo")).toBeVisible();
  await scan(page, "7501234567890");
  await browserExpect(quantity).toHaveValue("2");
  await browserExpect(search).toHaveValue("");
});

test("a store opens the register, scans, charges in cash, prints and closes", async ({ page }) => {
  const email = `in-store-sale-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Ana", companyName: "Kira Store", country: "PE" }) as CompanyId;
  await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, inStoreSalesFeature, true);
  await withTenantIsolation(companyId, async () => {
    await seedProduct({ name: "Polo", variants: [{ sku: "7501234567890", salePrice: 59, stock: 5 }] });
    const at = new Date();
    await prisma.companyPaymentMethod.create({ data: { id: crypto.randomUUID(), kind: "cash", name: "Efectivo", nameKey: "efectivo", visibleToBuyers: false, position: 0, details: {}, createdAt: at, updatedAt: at } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  // Headless Chromium has no PDF viewer; a computer at the counter has one, so the ticket prints by itself after the charge.
  await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true }));

  // The menu leads to the sale, which asks to open the register first.
  await page.goto("/es-PE/dashboard");
  await page.getByRole("link", { name: "Venta en tienda" }).click();
  await page.getByLabel("Monto inicial").fill("50");
  await page.getByRole("button", { name: "Abrir caja" }).click();
  await browserExpect(page.getByText("Escanea un producto o búscalo para empezar.")).toBeVisible();

  await scan(page, "7501234567890");
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await page.getByLabel("Recibido").fill("100");
  await browserExpect(page.getByText("Vuelto S/ 41.00")).toBeVisible();
  const ticket = page.waitForResponse((response) => response.url().endsWith("/ticket"));
  await confirmButton(page).click();
  await browserExpect(charged(page)).toBeVisible();
  await browserExpect(page.getByText("Vuelto S/ 41.00")).toBeVisible();

  await browserExpect(page.getByRole("button", { name: "Imprimir ticket" })).toBeVisible();
  const printed = await ticket;
  expect([printed.status(), printed.headers()["content-type"]]).toEqual([200, "application/pdf"]);

  await page.getByRole("link", { name: "Caja abierta" }).click();
  await page.getByRole("button", { name: "Cerrar caja" }).click();
  const closing = page.getByRole("dialog");
  await closing.getByLabel("Efectivo contado").fill("109");
  await browserExpect(closing.getByText("Cuadra")).toBeVisible();
  await closing.getByRole("button", { name: "Cerrar caja" }).click();
  await browserExpect(page.getByRole("heading", { name: "Turno cerrado" })).toBeVisible();

  await withTenantIsolation(companyId, async () => {
    expect(await prisma.order.findFirstOrThrow()).toMatchObject({ registerShiftId: expect.any(String) });
    expect((await prisma.registerShift.findFirstOrThrow()).closedAt).not.toBeNull();
  });
});

test("a seller opens the register of the branch, charges and sees its stock go down", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, branchesFeature, true);
  const warehouseId = crypto.randomUUID();
  await withTenantIsolation(companyId, async () => {
    const variant = await prisma.productVariant.findFirstOrThrow();
    await prisma.warehouse.create({ data: { id: warehouseId, name: "Miraflores", nameKey: "miraflores" } });
    const branch = await prisma.branch.create({ data: { id: crypto.randomUUID(), name: "Miraflores", nameKey: "miraflores", warehouseId, isMain: false } });
    await prisma.warehouseStock.create({ data: { warehouseId, variantId: variant.id, quantity: 3 } });
    // Ana is a seller of Miraflores: there is nothing to choose.
    const user = await prisma.user.findFirstOrThrow({ where: { companyId } });
    await systemPrisma.user.update({ where: { id: user.id }, data: { companyRole: "seller" } });
    await prisma.branchAssignment.deleteMany({ where: { userId: user.id } });
    await prisma.branchAssignment.create({ data: { userId: user.id, branchId: branch.id } });
  });

  await openRegister(page);
  await browserExpect(page.getByText("Sucursal: Miraflores")).toBeVisible();
  await browserExpect(card(page, "Polo")).toContainText("3 en stock");
  await startCharge(page);
  await page.getByLabel("Recibido").fill("59");
  await confirmButton(page).click();
  await browserExpect(charged(page)).toBeVisible();

  // The units of the sale are those of Miraflores: two are left, and «Principal» keeps its five.
  await page.getByRole("button", { name: "Nueva venta" }).click();
  await browserExpect(card(page, "Polo")).toContainText("2 en stock");
  await withTenantIsolation(companyId, async () => {
    const stock = await prisma.warehouseStock.findMany();
    expect(stock.map((row) => [row.warehouseId === warehouseId, Number(row.quantity)]).sort()).toEqual([[false, 5], [true, 2]]);
  });
});

const widths = [["a computer", { width: 1280, height: 900 }], ["a phone", { width: 390, height: 844 }]] as const;

/** The store of the full sales: «Polo» without options and «Casaca» by size and color, with one sold-out combination and one that does not exist. */
async function prepareFullSale(page: Page) {
  const companyId = await prepareStore(page, counterMethods);
  await withTenantIsolation(companyId, async () => {
    await seedProduct({
      name: "Casaca", options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Negro", "Beige"] }],
      variants: [
        { attributes: { Talla: "S", Color: "Negro" }, sku: "CASACA-S-N", salePrice: 100, stock: 4 },
        { attributes: { Talla: "M", Color: "Negro" }, sku: "CASACA-M-N", salePrice: 100, stock: 0 },
        { attributes: { Talla: "S", Color: "Beige" }, sku: "CASACA-S-B", salePrice: 100, stock: 2 },
      ],
    });
  });
  return companyId;
}

/** What was recorded of the only sale: its units by code, and its payments. */
const recordedSale = (companyId: CompanyId) => withTenantIsolation(companyId, async () => {
  const [orders, payments, variants] = await Promise.all([prisma.order.findMany({ include: { items: true } }), prisma.payment.findMany(), prisma.productVariant.findMany()]);
  const sku = new Map(variants.map((variant) => [variant.id, variant.sku]));
  return {
    orders: orders.length,
    units: orders.flatMap((order) => order.items.map((item) => [sku.get(item.variantId ?? "") ?? null, Number(item.quantity)])).sort(),
    payments: payments.map((payment) => [payment.method, Number(payment.amount)]),
  };
});

test.for(widths)("a whole sale is made with the finger on %s", async ([name, viewport], { page: setup }) => {
  const companyId = await prepareFullSale(setup);
  await openRegister(setup);
  const context = await setup.context().browser()!.newContext({ baseURL: new URL(setup.url()).origin, storageState: await setup.context().storageState(), hasTouch: true, viewport });
  const page = await context.newPage();
  await page.goto("/es-PE/in-store-sale");

  await card(page, "Polo").tap();
  await card(page, "Casaca").tap();
  const box = page.getByRole("dialog", { name: "Casaca" });
  // A sold-out combination cannot be tapped, and one that does not exist is not even a button.
  await browserExpect(box.getByRole("button", { name: /Agotado/ })).toBeDisabled();
  await browserExpect(box.getByText("No existe")).toHaveCount(1);
  await box.getByRole("button", { name: /4 en stock/ }).tap();
  await browserExpect(box).toBeHidden();
  await browserExpect(card(page, "Casaca")).toContainText("1 en la venta");

  if (name === "a phone") {
    await browserExpect(page.getByRole("button", { name: "Cobrar S/ 159.00" })).toBeVisible();
    await page.getByRole("button", { name: /Ver venta/ }).tap();
  }
  await page.getByRole("button", { name: "Agregar una unidad de Polo" }).tap();
  await page.getByRole("button", { name: /^Quitar Casaca/ }).tap();
  await page.getByRole("button", { name: "Cobrar", exact: true }).tap();
  await page.getByRole("button", { name: "S/ 200", exact: true }).tap();
  await browserExpect(page.getByText("Vuelto S/ 82.00")).toBeVisible();
  await confirmButton(page).tap();
  await browserExpect(charged(page)).toBeVisible();
  await browserExpect(page.getByText("Vuelto S/ 82.00")).toBeVisible();
  expect(await recordedSale(companyId)).toEqual({ orders: 1, units: [["7501234567890", 2]], payments: [["cash", 118]] });

  await page.getByRole("button", { name: "Nueva venta" }).tap();
  await browserExpect(card(page, "Polo")).toContainText("3 en stock");
  await context.close();
});

test.for(widths)("a whole sale is made with the keyboard on %s", async ([name, viewport], { page }) => {
  const companyId = await prepareFullSale(page);
  await page.setViewportSize(viewport);
  await openRegister(page);
  await browserExpect(page.getByLabel("Escanea o busca por nombre o código")).toBeFocused();

  await page.keyboard.type("casaca", { delay: 80 });
  await browserExpect(card(page, "Polo")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await browserExpect(card(page, "Casaca")).toBeFocused();
  // Escape closes the box and leaves the focus where it was.
  const box = page.getByRole("dialog", { name: "Casaca" });
  await page.keyboard.press("Enter");
  await browserExpect(box).toBeVisible();
  await page.keyboard.press("Escape");
  await browserExpect(box).toBeHidden();
  await browserExpect(card(page, "Casaca")).toBeFocused();
  await page.keyboard.press("Enter");
  await tabTo(page, box.getByRole("button", { name: /2 en stock/ }));
  await page.keyboard.press("Enter");
  await browserExpect(box).toBeHidden();

  await tabTo(page, page.getByRole("button", { name: name === "a phone" ? "Cobrar S/ 100.00" : "Cobrar", exact: true }));
  await page.keyboard.press("Enter");
  await browserExpect(confirmButton(page)).toBeVisible();
  await tabTo(page, method(page, "Efectivo"));
  await page.keyboard.press("ArrowRight");
  await browserExpect(method(page, "Tarjeta")).toBeFocused();
  await page.keyboard.press("Space");
  await browserExpect(method(page, "Tarjeta")).toBeChecked();
  // Enter never confirms, not even on the button.
  await tabTo(page, confirmButton(page));
  await page.keyboard.press("Enter");
  await browserExpect(confirmButton(page)).toBeEnabled();
  expect((await recordedSale(companyId)).orders).toBe(0);
  await page.keyboard.press("Space");
  await browserExpect(charged(page)).toBeVisible();
  expect(await recordedSale(companyId)).toEqual({ orders: 1, units: [["CASACA-S-B", 1]], payments: [["card", 100]] });
});

test.for(widths)("sales follow one another with the scanner on %s", async ([name, viewport], { page }) => {
  const companyId = await prepareFullSale(page);
  await page.setViewportSize(viewport);
  await openRegister(page);

  await scan(page, "7501234567890");
  await scan(page, "casaca-s-n");
  await scan(page, "7501234567890");
  await page.getByRole("button", { name: name === "a phone" ? "Cobrar S/ 218.00" : "Cobrar", exact: true }).click();
  // While charging the reader adds nothing, writes nothing and never confirms.
  await page.getByLabel("Recibido").focus();
  await scan(page, "7501234567890");
  await browserExpect(page.getByText("Vuelve a la venta para agregar productos.")).toBeVisible();
  await browserExpect(page.getByLabel("Recibido")).toHaveValue("");
  await browserExpect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();
  await browserExpect(charged(page)).toBeVisible();
  expect(await recordedSale(companyId)).toEqual({ orders: 1, units: [["7501234567890", 2], ["CASACA-S-N", 1]], payments: [["cash", 218]] });

  // The next product starts another sale.
  await scan(page, "7501234567890");
  await browserExpect(charged(page)).toBeHidden();
  await browserExpect(card(page, "Polo")).toContainText("1 en la venta");
});

test("the usual sizes fit whole on a narrow phone, and more of them show that there are more", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  const sized = (name: string, code: string, sizes: readonly string[]) => seedProduct({ name, options: [{ name: "Talla", values: [...sizes] }, { name: "Color", values: ["Negro", "Blanco"] }],
    variants: ["Negro", "Blanco"].flatMap((Color) => sizes.map((Talla, index) => ({ attributes: { Talla, Color }, sku: `${code}-${Talla}-${Color}`, salePrice: 119.9 + index * 10, stock: 3 }))) });
  await withTenantIsolation(companyId, async () => {
    await sized("Casaca", "CAS", ["S", "M", "L", "XL", "XXL"]);
    await sized("Jean", "JEAN", ["26", "28", "30", "32", "34", "36", "38", "40"]);
  });
  await openRegister(page);
  await page.setViewportSize({ width: 360, height: 740 });

  await card(page, "Casaca").click();
  const box = page.getByRole("dialog");
  const cells = box.locator("[data-variant-cell]");
  await browserExpect(cells).toHaveCount(10);
  await browserExpect(box.locator("[data-more]")).toHaveAttribute("data-more", "false");
  for (const cell of await cells.all()) {
    const area = (await cell.boundingBox())!;
    expect(area.width).toBeGreaterThanOrEqual(44);
    expect(area.height).toBeGreaterThanOrEqual(44);
    expect(area.x + area.width).toBeLessThanOrEqual(360);
  }
  await page.keyboard.press("Escape");

  await card(page, "Jean").click();
  await browserExpect(cells).toHaveCount(16);
  await browserExpect(box.locator("[data-more]")).toHaveAttribute("data-more", "true");
  await box.getByRole("button", { name: /40.*Blanco|Blanco.*40/ }).click();
  await browserExpect(page.getByRole("button", { name: "Cobrar S/ 189.90" })).toBeVisible();
});

test.for(widths)("a scan with the options box or the sale open adds its product in sight on %s", async ([name, viewport], { page }) => {
  await prepareFullSale(page);
  await openRegister(page);
  await page.setViewportSize(viewport);
  await card(page, "Casaca").click();
  await browserExpect(page.getByRole("dialog", { name: "Casaca" })).toBeVisible();
  await scan(page, "7501234567890");
  await browserExpect(page.getByRole("dialog")).toBeHidden();
  await browserExpect(card(page, "Polo")).toContainText("1 en la venta");
  if (name === "a phone") {
    await page.getByRole("button", { name: /Ver venta/ }).click();
    await scan(page, "CASACA-S-N");
    await browserExpect(page.getByRole("dialog").locator("li[data-variant]")).toHaveCount(2);
    await browserExpect(page.getByRole("dialog").locator("li[data-variant]").first()).toContainText("Casaca");
  } else await browserExpect(page.getByRole("complementary").locator("li[data-variant]")).toHaveCount(1);
});
