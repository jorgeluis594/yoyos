import type { Page } from "@playwright/test";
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
  await browserExpect(page.getByText("Escanea un producto o búscalo para empezar.")).toBeVisible();
}

/** Scans the product and opens **Cobrar**. */
async function startCharge(page: Page) {
  await scan(page, "7501234567890");
  await page.getByRole("button", { name: "Cobrar S/ 59.00" }).click();
  const charge = page.getByRole("dialog");
  await browserExpect(charge).toBeVisible();
  return charge;
}

test("a card sale chosen from the list leaves the expected cash unchanged, also after its method is gone", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  await openRegister(page);
  const charge = await startCharge(page);
  const method = charge.getByRole("combobox", { name: "Medio de cobro" });
  await browserExpect(method).toContainText("Efectivo");

  await method.click();
  await page.getByRole("option", { name: "Transferencia" }).click();
  await browserExpect(method).toContainText("Transferencia");
  await withTenantIsolation(companyId, async () => { await prisma.companyPaymentMethod.deleteMany({ where: { kind: "bank_transfer" } }); });
  await charge.getByRole("button", { name: "Confirmar cobro" }).click();
  await browserExpect(charge.getByText("Ese medio de cobro ya no existe. Elige otro.")).toBeVisible();

  await method.click();
  await page.getByRole("option", { name: "Tarjeta" }).click();
  await browserExpect(method).toContainText("Tarjeta");
  await charge.getByRole("button", { name: "Confirmar cobro" }).click();
  await browserExpect(page.getByText("Venta #1001 cobrada.")).toBeVisible();

  await page.getByRole("link", { name: "Caja", exact: true }).click();
  await browserExpect(page.locator("dt", { hasText: "Efectivo esperado" }).locator("xpath=following-sibling::dd")).toHaveText("S/ 50.00");
});

test("a payment is split between two methods chosen with the keyboard, and Escape closes the list before the dialog", async ({ page }) => {
  const companyId = await prepareStore(page, counterMethods);
  await openRegister(page);
  const charge = await startCharge(page);
  const methods = charge.getByRole("combobox", { name: "Medio de cobro" });
  const list = page.getByRole("listbox");

  for (const select of [charge.getByRole("combobox", { name: "Comprobante" }), methods]) {
    await select.click();
    await browserExpect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await browserExpect(list).toHaveCount(0);
    await browserExpect(charge).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await browserExpect(charge).toBeHidden();

  await page.getByRole("button", { name: "Cobrar S/ 59.00" }).click();
  await charge.getByRole("button", { name: "Agregar otro medio" }).click();
  await charge.getByLabel("Monto").first().fill("20");
  await browserExpect(methods).toContainText(["Efectivo", "Tarjeta"]);
  await methods.nth(1).focus();
  await page.keyboard.press("ArrowDown");
  await browserExpect(page.getByRole("option", { name: "Tarjeta" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await browserExpect(page.getByRole("option", { name: "Transferencia" })).toBeFocused();
  await page.keyboard.press("Enter");
  await browserExpect(methods).toContainText(["Efectivo", "Transferencia"]);
  await charge.getByRole("button", { name: "Confirmar cobro" }).click();
  await browserExpect(page.getByText("Venta #1001 cobrada.")).toBeVisible();

  await withTenantIsolation(companyId, async () => {
    const payments = await prisma.payment.findMany({ orderBy: { amount: "asc" } });
    expect(payments.map((payment) => [payment.method, Number(payment.amount)])).toEqual([["cash", 20], ["bank_transfer", 39]]);
  });
});

test("the product search keeps what is typed after results appear, and a scan still leaves it empty", async ({ page }) => {
  await prepareStore(page, counterMethods);
  await openRegister(page);
  const search = page.getByLabel("Escanea o busca por nombre o código");
  const results = page.getByRole("listbox");

  await search.pressSequentially("polo", { delay: 100 });
  await browserExpect(results).toBeVisible();
  await search.pressSequentially(" xl", { delay: 200 });
  await browserExpect(search).toHaveValue("polo xl");
  await browserExpect(page.getByText("No encontramos productos con «polo xl».")).toBeVisible();

  await search.fill("polo");
  await browserExpect(results).toBeVisible();
  await search.fill("zapato");
  await browserExpect(page.getByText("No encontramos productos con «zapato».")).toBeVisible();
  await browserExpect(search).toHaveValue("zapato");

  // A scan over what was typed puts the text back as it was.
  await scan(page, "7501234567890");
  await browserExpect(page.getByRole("button", { name: "Cobrar S/ 59.00" })).toBeVisible();
  await browserExpect(search).toHaveValue("zapato");

  await search.fill("polo");
  await browserExpect(results).toBeVisible();
  await search.press("Escape");
  await browserExpect(results).toHaveCount(0);
  await search.fill("");
  await scan(page, "7501234567890");
  await browserExpect(page.getByRole("button", { name: "Cobrar S/ 118.00" })).toBeVisible();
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
  await page.getByRole("button", { name: "Cobrar S/ 59.00" }).click();
  const charge = page.getByRole("dialog");
  await charge.getByLabel("Recibido").fill("100");
  await browserExpect(charge.getByText("Vuelto: S/ 41.00")).toBeVisible();
  const ticket = page.waitForResponse((response) => response.url().endsWith("/ticket"));
  await charge.getByRole("button", { name: "Confirmar cobro" }).click();
  await browserExpect(page.getByText("Venta #1001 cobrada. Vuelto: S/ 41.00")).toBeVisible();

  await browserExpect(page.getByRole("button", { name: "Imprimir ticket" })).toBeVisible();
  const printed = await ticket;
  expect([printed.status(), printed.headers()["content-type"]]).toEqual([200, "application/pdf"]);

  await page.getByRole("link", { name: "Caja", exact: true }).click();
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
  const charge = await startCharge(page);
  await browserExpect(charge.getByText("Cobrar en Miraflores")).toBeVisible();
  await charge.getByLabel("Recibido").fill("59");
  await charge.getByRole("button", { name: "Confirmar cobro" }).click();
  await browserExpect(page.getByText("Venta #1001 cobrada.")).toBeVisible();

  // The units of the sale are those of Miraflores: two are left, and «Principal» keeps its five.
  const search = page.getByLabel("Escanea o busca por nombre o código");
  await search.fill("polo");
  await browserExpect(page.getByRole("option").filter({ hasText: "2" }).first()).toBeVisible();
  await withTenantIsolation(companyId, async () => {
    const stock = await prisma.warehouseStock.findMany();
    expect(stock.map((row) => [row.warehouseId === warehouseId, Number(row.quantity)]).sort()).toEqual([[false, 5], [true, 2]]);
  });
});
