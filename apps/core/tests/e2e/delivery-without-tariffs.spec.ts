import { mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";
import { vi } from "vitest";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { chooseDeliveryOption, deliveryOptions, editDelivery } from "@core/tests/e2e/order-view-helpers";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";

test("normal composition assigns configured pickup explicitly for free", async () => {
  const baseURL = "http://127.0.0.1:4174";
  const server = spawn("node", ["--import", "tsx", "src/server.ts"], { env: { ...process.env, PORT: "4174", BETTER_AUTH_URL: baseURL }, stdio: "inherit" });
  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const email = `no-tariffs-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    await vi.waitFor(async () => {
      expect(server.exitCode).toBeNull();
      expect((await fetch(`${baseURL}/login`)).ok).toBe(true);
    }, { timeout: 120_000, interval: 200 });
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "No tariffs", country: "PE" });
    const tenantId = companyId;
    await page.goto("/es-PE/settings/delivery");
    await page.getByLabel("Ofrecer recojo en tienda").click();
    await page.getByLabel("Nombre del punto de recojo").fill("Pickup");
    await page.getByLabel("Dirección", { exact: true }).fill("Lima");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByText("Guardado", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Ofrecer recojo en tienda")).toBeChecked();
    await page.reload();
    await browserExpect(page.getByText("Pickup · Lima", { exact: true })).toBeVisible();
    const sellerId = (await systemPrisma.user.findUniqueOrThrow({ where: { email } })).id;
    const orderId = crypto.randomUUID();
    const variantId = await withTenantIsolation(tenantId, async () => {
      const product = await productEditing.create({ name: "Product", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller());
      if (!product.success) throw new Error("Expected product");
      const variant = await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } });
      expect(await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId as OrderId, items: [{ variantId: variant.id as VariantId, quantity: 1 as PositiveInteger }] }, { companyId: tenantId as CompanyId, userId: sellerId as UserId })).toMatchObject({ success: true });
      return variant.id;
    });
    await page.goto(`/es-PE/orders/${orderId}`);
    await editDelivery(page);
    await chooseDeliveryOption(page, "Recojo en tienda");
    await page.getByLabel("Nombre del destinatario").fill("Recipient");
    await page.getByLabel("Teléfono del destinatario").fill("00123");
    await page.getByRole("button", { name: "Guardar cambios" }).first().click();
    await browserExpect(page.getByText("Cambios guardados.")).toBeVisible();
    await editDelivery(page);
    await browserExpect(page.getByLabel("Nombre del destinatario")).toHaveValue("Recipient");
    expect(await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json()).toMatchObject({ delivery: { method: "store", pickupPoint: { address: "Lima" } }, deliveryCharge: { amount: 0 }, total: { amount: 10 }, stockDeducted: false });
    await page.reload();
    await editDelivery(page);
    await browserExpect(deliveryOptions(page).filter({ hasText: "Recojo en tienda" }).getByRole("radio")).toBeChecked();
    await browserExpect(page.getByText("Lima").first()).toBeVisible();
    await mkdir("../../.impeccable/review", { recursive: true });
    for (const [width, height, label] of [[1280, 900, "desktop"], [390, 844, "mobile"]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `../../.impeccable/review/order-redesign-undefined-${label}.png`, fullPage: true });
    }
    expect(await withTenantIsolation(tenantId, async () => (await prisma.warehouseStock.findFirstOrThrow({ where: { variantId } })).quantity)).toBe(3n);
  } finally {
    await browser.close();
    server.kill();
    if (server.exitCode === null) await new Promise<void>(resolve => server.once("exit", () => resolve()));
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
