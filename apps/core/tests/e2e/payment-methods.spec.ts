import type { Server } from "node:http";
import type { Page } from "@playwright/test";
import QRCode from "qrcode";
import { afterAll, beforeAll } from "vitest";
import { paymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import { brandHostHeaders, browserExpect, expect, prepareVerifiedCompany, publishCatalog, storeUrl, subdomainOf, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { startFakeS3 } from "@core/tests/e2e/fake-s3";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";

// The QR is uploaded to the object storage the e2e server uses (server-setup.ts points R2_ENDPOINT at port + 1000).
let storage: Server;
beforeAll(async () => { storage = await startFakeS3(Number(process.env.CORE_E2E_PORT ?? "4173") + 1000); });
afterAll(async () => { await new Promise<void>((resolve) => storage?.close(() => resolve())); });

async function addWallet(page: Page, input: { name: string; provider: string; holder: string; phone?: string }) {
  await page.getByRole("button", { name: "Agregar medio de cobro" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar medio de cobro" });
  await dialog.getByLabel("Proveedor").fill(input.provider);
  await dialog.getByLabel("Nombre", { exact: true }).fill(input.name);
  await dialog.getByLabel("Titular").fill(input.holder);
  if (input.phone) await dialog.getByLabel("Número de celular (opcional)").fill(input.phone);
  const qr = await QRCode.toBuffer(`https://pay.example/${input.name}`, { type: "png", margin: 4, scale: 6 });
  await dialog.locator('[data-testid="wallet-qr-field"] input[type=file]').setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: qr });
  await browserExpect(dialog.getByText("✓ QR válido")).toBeVisible();
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await browserExpect(page.getByText("Medio de cobro guardado.", { exact: true })).toBeVisible();
  await browserExpect(dialog).toBeHidden();
}

async function addTransfer(page: Page, input: { bank: string; holder: string; accountNumber: string }) {
  await page.getByRole("button", { name: "Agregar medio de cobro" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar medio de cobro" });
  await dialog.getByLabel("Transferencia bancaria").check();
  await dialog.getByLabel("Banco").fill(input.bank);
  await dialog.getByLabel("Titular").fill(input.holder);
  await dialog.getByLabel("Número de cuenta").fill(input.accountNumber);
  await browserExpect(dialog.getByLabel("Nombre", { exact: true })).toHaveValue(input.bank);
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await browserExpect(dialog).toBeHidden();
}

test("a seller adds two wallets and two transfers, orders them, and the checkout and store line follow that order", async ({ page }) => {
  const email = `payment-methods-${crypto.randomUUID()}@example.test`;
  try {
    const companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Tienda de Rosa", country: "PE" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/es-PE/settings/payments");
    await browserExpect(page.getByText("Aún no tienes medios de cobro.")).toBeVisible();

    // Saving a wallet without QR keeps the form and says what is missing.
    await page.getByRole("button", { name: "Agregar medio de cobro" }).click();
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Sube el QR de cobro para guardar.")).toBeVisible();
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await browserExpect(page.getByRole("dialog")).toBeHidden();

    await addWallet(page, { name: "Yape Rosa", provider: "Yape", holder: "Rosa Quispe", phone: "987 654 321" });
    await addWallet(page, { name: "Yape Carla", provider: "Yape", holder: "Carla Quispe" });
    await addTransfer(page, { bank: "BCP", holder: "Rosa Quispe", accountNumber: "19412345678" });
    await addTransfer(page, { bank: "Interbank", holder: "Rosa Quispe", accountNumber: "20034567890" });

    // A second method with the same name, compared without case, is refused under the field.
    await page.getByRole("button", { name: "Agregar medio de cobro" }).click();
    await page.getByLabel("Efectivo").check();
    await page.getByLabel("Nombre", { exact: true }).fill("yape rosa");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Ya tienes un medio de cobro con ese nombre.")).toBeVisible();
    await page.getByLabel("Nombre", { exact: true }).fill("Efectivo");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("dialog")).toBeHidden();

    // The drag handle and the actions menu are touch targets of at least 44 px.
    for (const name of ["Mover Yape Rosa", "Acciones de Yape Rosa"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    const names = () => page.getByTestId("payment-method-row").getByTestId("payment-method-name").allTextContents();
    expect(await names()).toEqual(["Yape Rosa", "Yape Carla", "BCP", "Interbank", "Efectivo"]);

    // The screen drops a move made while another is being saved, and the toast can still be the previous one's: wait for this save.
    const move = async (direction: "Subir" | "Bajar", name: string) => {
      await page.getByRole("button", { name: `Acciones de ${name}` }).click();
      const saved = page.waitForResponse((response) => response.url().endsWith("/api/company/payment-methods/order"));
      await page.getByRole("menuitem", { name: `${direction} ${name}` }).click();
      await (await saved).finished();
      await browserExpect(page.getByText("Cambios guardados.", { exact: true })).toBeVisible();
    };
    await move("Subir", "Interbank"); await move("Subir", "Interbank"); await move("Subir", "Interbank");
    await move("Bajar", "Yape Carla");
    await browserExpect.poll(names).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla", "Efectivo"]);

    const stored = async () => paymentMethodsResponseSchema.parse(await (await page.request.get("/api/company/payment-methods")).json()).methods.map((method) => method.name);
    await browserExpect.poll(stored).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla", "Efectivo"]);

    await page.getByRole("switch", { name: "Mostrar BCP a compradores" }).click();
    await browserExpect(page.getByTestId("payment-method-row").filter({ hasText: "BCP" }).getByText("Oculto")).toBeVisible();
    await browserExpect.poll(async () => paymentMethodsResponseSchema.parse(await (await page.request.get("/api/company/payment-methods")).json()).methods
      .find((method) => method.name === "BCP")).toMatchObject({ visibleToBuyers: false });

    await page.reload();
    await browserExpect(page.getByTestId("payment-method-row").filter({ hasText: "BCP" }).getByText("Oculto")).toBeVisible();
    expect(await names()).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla", "Efectivo"]);
    expect(await withTenantIsolation(companyId, async () => await prisma.companyPaymentMethod.count({ where: { deletedAt: null } }))).toBe(5);

    // Deleting asks first, keeps the method on Conservar medio and frees its place on Eliminar medio.
    await page.getByRole("button", { name: "Acciones de Efectivo" }).click();
    await page.getByRole("menuitem", { name: "Eliminar Efectivo" }).click();
    await browserExpect(page.getByRole("dialog", { name: "¿Eliminar Efectivo?" })).toBeVisible();
    await page.getByRole("button", { name: "Conservar medio" }).click();
    await browserExpect(page.getByRole("button", { name: "Acciones de Efectivo" })).toBeFocused();
    await page.getByRole("button", { name: "Acciones de Efectivo" }).click();
    await page.getByRole("menuitem", { name: "Eliminar Efectivo" }).click();
    await page.getByRole("button", { name: "Eliminar medio" }).click();
    await browserExpect(page.getByText("Medio de cobro eliminado.", { exact: true })).toBeVisible();
    expect(await names()).toEqual(["Interbank", "Yape Rosa", "BCP", "Yape Carla"]);

    // The previous settings API is gone.
    expect((await page.request.get("/api/company/payment-settings")).status()).toBe(404);

    // The checkout and the store line follow the same order and leave out the hidden and the deleted methods.
    const subdomain = subdomainOf(companyId);
    const brand = brandHostHeaders(subdomain);
    const product = await withTenantIsolation(companyId, async () => productEditing.create({ name: "Cuaderno", currency: "PEN",
      options: [], variants: [{ values: [], sku: `PM-${crypto.randomUUID()}`, salePrice: 12.5, initialStock: 2 }] }, await signedUpSeller()));
    expect(product.success).toBe(true);
    if (!product.success) return;
    const variantId = await withTenantIsolation(companyId, async () => (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id);
    const orderId = crypto.randomUUID();
    expect((await page.request.post("/api/orders/pending", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, home: { enabled: true }, agency: { enabled: false },
      store: { enabled: true, pickupPoint: { name: "Tienda", address: "Av. Arequipa 123, Lima", instructions: null } } } })).ok()).toBe(true);
    await withTenantIsolation(companyId, async () => { await prisma.company.update({ where: { id: companyId }, data: { catalogSubdomain: subdomain } }); });
    const checkoutAddress = storeUrl(subdomain, `/checkout/${orderId}`);
    await page.goto(checkoutAddress);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana Torres");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Cómo pagar" })).toBeVisible();
    const offered = ["Interbank", "Yape Rosa", "Yape Carla"];
    const radios = page.getByRole("radio", { name: /^(Interbank|Yape Rosa|Yape Carla|BCP|Efectivo)$/ });
    await browserExpect(radios).toHaveCount(3);
    expect(await radios.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? ""))).toEqual(offered);
    // The wallet with a number shows it and copies it with one tap; the one without a number shows none.
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await radios.nth(1).check();
    await browserExpect(page.getByText("987 654 321", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Copiar número" }).click();
    await browserExpect(page.getByText("Número copiado.", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("987 654 321");
    await radios.nth(2).check();
    await browserExpect(page.getByText("Carla Quispe", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Copiar número" })).toHaveCount(0);
    expect((await page.request.get(`/api/buyer/orders/${orderId}/payment`, { headers: brand })).status()).toBe(200);

    await publishCatalog(companyId, subdomain);
    const company = parseCompanyId(companyId);
    if (!company.success) throw new Error("Invalid company id");
    expect(await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: company.data })).toEqual({ success: true, data: { change: "assigned" } });
    await page.goto(storeUrl(subdomain, `/productos/${product.data}`));
    await browserExpect(page.locator('[data-store-part="rosa-payments"]')).toContainText("Interbank · Yape Rosa · Yape Carla");
    await browserExpect(page.locator('[data-store-part="rosa-payments"]')).not.toContainText("BCP");
  } finally {
    const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
      await prisma.payment.deleteMany();
      await prisma.orderItem.deleteMany();
      await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany();
      await prisma.productVariant.deleteMany();
      await prisma.productOption.deleteMany();
      await prisma.product.deleteMany();
      await prisma.companyPaymentMethod.deleteMany();
      await prisma.companyCheckoutAppearance.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await prisma.image.deleteMany();
      await prisma.customer.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: user.companyId! } });
    });
  }
});
