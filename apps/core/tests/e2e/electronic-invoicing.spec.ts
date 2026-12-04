import { readFile } from "node:fs/promises";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { chooseDistrict } from "@core/tests/e2e/district-combobox";
import { productEditing } from "@core/src/features/products/product-editing";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

// The server of this suite talks to the fake Factpro that server-setup.ts starts: no outbound network. The fake answers `data.numero` as "B001-124", as v3 does.
test("a seller configures invoicing, issues a boleta for a paid order, downloads its PDF and confirms before issuing an unpaid one", async ({ page }) => {
  const email = `invoicing-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Invoicing", country: "PE" });
  const variantId = await withTenantIsolation(companyId, async () => {
    const product = await productEditing.create({ name: "Traje de Príncipe Azul", currency: "PEN", options: [], variants: [{ values: [], salePrice: 89, initialStock: 5 }] });
    if (!product.success) throw new Error("Product setup failed");
    return (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id;
  });

  // Configuración → Facturación electrónica: the business, the series and the token.
  await page.goto("/es-PE/settings/invoicing");
  await page.getByLabel("RUC", { exact: true }).fill("20601234567");
  await page.getByLabel("Razón social", { exact: true }).fill("Kira Store SAC");
  await page.getByLabel("Dirección fiscal", { exact: true }).fill("Av. Larco 123");
  await chooseDistrict(page, "150122");
  await page.getByLabel("Serie de boletas", { exact: true }).fill("B001");
  await page.getByLabel("Próximo número", { exact: true }).first().fill("124");
  await page.getByLabel("Serie de facturas", { exact: true }).fill("F001");
  await page.getByLabel("Próximo número", { exact: true }).last().fill("1");
  await page.getByLabel("Token de Factpro", { exact: true }).fill("e2e-factpro-token");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await browserExpect(page.getByText("Datos guardados.")).toBeVisible();
  await browserExpect(page.getByText("Token guardado")).toBeVisible();
  expect(await page.content()).not.toContain("e2e-factpro-token");

  // A paid order with its delivery defined.
  expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, agency: { enabled: false },
    home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Lima", instructions: null } } } })).ok()).toBe(true);
  const orderId = crypto.randomUUID();
  expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  expect((await page.request.put(`/api/orders/${orderId}/delivery`, { data: {
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
  expect((await page.request.post(`/api/orders/${orderId}/payments`, { data: {
    paymentId: crypto.randomUUID(), amount: { amount: 89, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);

  // «Boleta o factura» on the order: issue to Clientes Varios.
  await page.goto(`/es-PE/orders/${orderId}`);
  const card = page.locator("#order-receipt");
  await card.getByRole("button", { name: "Emitir boleta o factura" }).click();
  const dialog = page.getByRole("dialog", { name: "Emitir boleta o factura" });
  await browserExpect(dialog.getByText("Se emitirá con la serie B001.")).toBeVisible();
  await dialog.getByRole("button", { name: "Emitir boleta", exact: true }).click();
  await browserExpect(card.getByText("Boleta B001-124")).toBeVisible();
  await browserExpect(card.getByText("Emitida", { exact: true })).toBeVisible();
  await browserExpect(card.getByText("Clientes Varios")).toBeVisible();
  await browserExpect(card.getByText(/Total.*89[.,]00/)).toBeVisible();

  // Descargar PDF: streamed through Yoyos, so the link of Factpro never reaches the page.
  const [download] = await Promise.all([page.waitForEvent("download"), card.getByRole("button", { name: "Descargar PDF" }).click()]);
  expect(download.suggestedFilename()).toBe("B001-124.pdf");
  expect((await readFile(await download.path())).toString()).toContain("%PDF-1.4 fake B001-124");
  expect(await page.content()).not.toContain("/files/");

  // Changing an order that has a receipt is the business's decision: saving the products asks first, «Volver» keeps the edit and sends nothing.
  const quantity = page.locator("input[data-quantity]").first();
  await quantity.fill("2");
  await page.getByRole("button", { name: "Guardar cambios" }).first().click();
  const saveConfirmation = page.getByRole("dialog", { name: "Este pedido ya tiene la boleta B001-124" });
  await browserExpect(saveConfirmation.getByText("Si guardas los cambios, la boleta no cambia.")).toBeVisible();
  await saveConfirmation.getByRole("button", { name: "Volver" }).click();
  await browserExpect(saveConfirmation).toBeHidden();
  await browserExpect(quantity).toHaveValue("2");
  await page.getByRole("button", { name: "Guardar cambios" }).first().click();
  await page.getByRole("dialog", { name: "Este pedido ya tiene la boleta B001-124" }).getByRole("button", { name: "Guardar de todos modos" }).click();
  await browserExpect(page.getByText("Cambios guardados.")).toBeVisible();
  await browserExpect(card.getByText("Boleta B001-124")).toBeVisible();
  await browserExpect(card.getByText("Emitida", { exact: true })).toBeVisible();

  // Issuing is the business's decision: with S/ 40.00 of S/ 89.00 confirmed, the button asks first and «Volver» changes nothing.
  const unpaidId = crypto.randomUUID();
  expect((await page.request.post("/api/orders", { data: { id: unpaidId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  expect((await page.request.put(`/api/orders/${unpaidId}/delivery`, { data: {
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
  expect((await page.request.post(`/api/orders/${unpaidId}/payments`, { data: {
    paymentId: crypto.randomUUID(), amount: { amount: 40, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);
  await page.goto(`/es-PE/orders/${unpaidId}`);
  const unpaidCard = page.locator("#order-receipt");
  await unpaidCard.getByRole("button", { name: "Emitir boleta o factura" }).click();
  const confirmation = page.getByRole("dialog", { name: "¿Emitir de todos modos?" });
  await browserExpect(confirmation.getByText(/no cubren el total del pedido/)).toBeVisible();
  await confirmation.getByRole("button", { name: "Volver" }).click();
  await browserExpect(confirmation).toBeHidden();
  await unpaidCard.getByRole("button", { name: "Emitir boleta o factura" }).click();
  await page.getByRole("dialog", { name: "¿Emitir de todos modos?" }).getByRole("button", { name: "Emitir de todos modos" }).click();
  await browserExpect(page.getByRole("dialog", { name: "Emitir boleta o factura" })).toBeVisible();

  // The country's formats are the server's to judge: a RUC of 10 digits is sent, refused with INVALID_BUYER and marked on its field.
  const issueDialog = page.getByRole("dialog", { name: "Emitir boleta o factura" });
  await issueDialog.getByRole("tab", { name: "Factura" }).click();
  await issueDialog.getByLabel("RUC", { exact: true }).fill("2060123456");
  await issueDialog.getByLabel("Razón social", { exact: true }).fill("Bodega Rosita S.A.C.");
  await issueDialog.getByRole("button", { name: "Emitir factura", exact: true }).click();
  await browserExpect(issueDialog.getByText("El RUC tiene 11 dígitos y empieza con 1 o 2.")).toBeVisible();
  await browserExpect(issueDialog.getByText("No se emitió: revisa 1 campo marcado.")).toBeVisible();
});
