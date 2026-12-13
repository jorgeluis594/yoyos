import type { Server } from "node:http";
import type { Page } from "@playwright/test";
import QRCode from "qrcode";
import { afterAll, beforeAll } from "vitest";
import { paymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { startFakeS3 } from "@core/tests/e2e/fake-s3";

// The QR is uploaded to the object storage the e2e server uses (server-setup.ts points R2_ENDPOINT at port + 1000).
let storage: Server;
beforeAll(async () => { storage = await startFakeS3(Number(process.env.CORE_E2E_PORT ?? "4173") + 1000); });
afterAll(async () => { await new Promise<void>((resolve) => storage?.close(() => resolve())); });

async function addWallet(page: Page, input: { name: string; provider: string; holder: string }) {
  await page.getByRole("button", { name: "Agregar medio de cobro" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar medio de cobro" });
  await dialog.getByLabel("Proveedor").fill(input.provider);
  await dialog.getByLabel("Nombre", { exact: true }).fill(input.name);
  await dialog.getByLabel("Titular").fill(input.holder);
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
  // The checkout and store line half of this journey is completed by the task that removes the previous settings (T8).
  const email = `payment-methods-${crypto.randomUUID()}@example.test`;
  const legacyCalls: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/company/payment-settings")) legacyCalls.push(request.url()); });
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

    await addWallet(page, { name: "Yape Rosa", provider: "Yape", holder: "Rosa Quispe" });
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

    const up = async (name: string) => {
      await page.getByRole("button", { name: `Acciones de ${name}` }).click();
      await page.getByRole("menuitem", { name: `Subir ${name}` }).click();
      await browserExpect(page.getByText("Cambios guardados.", { exact: true })).toBeVisible();
    };
    await up("Interbank"); await up("Interbank"); await up("Interbank");
    await page.getByRole("button", { name: "Acciones de Yape Carla" }).click();
    await page.getByRole("menuitem", { name: "Bajar Yape Carla" }).click();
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
    expect(legacyCalls).toEqual([]);
  } finally {
    const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
    if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
      await prisma.companyPaymentMethod.deleteMany();
      await prisma.image.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.company.delete({ where: { id: user.companyId! } });
    });
  }
});
