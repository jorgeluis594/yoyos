import type { Page } from "@playwright/test";
import type { CompanyId } from "@shared/identity";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

/** A scanner types the code and presses Enter, far faster than a person. */
async function scan(page: Page, code: string) {
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
}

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
  await charge.locator('input[name="received"]').fill("100");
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
