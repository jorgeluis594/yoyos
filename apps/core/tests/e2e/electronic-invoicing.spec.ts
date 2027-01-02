import { browserExpect, expect, prepareVerifiedCompany, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { chooseDistrict } from "@core/tests/e2e/district-combobox";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";

/** Screenshots of the settings form for the review: only when the run asks for them (`E2E_SCREENSHOT_DIR`), never committed. */
async function screenshot(page: import("@playwright/test").Page, name: string) {
  if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/${name}.png`, fullPage: true });
}

/** «Emitir comprobante» is drawn by the server: until React owns it, a click opens nothing. */
async function openIssueMenu(page: import("@playwright/test").Page) {
  await waitForReactHydration(page, "#order-sale-document-button");
  await page.getByRole("button", { name: "Emitir comprobante" }).click();
}

// The server of this suite talks to the fake Factpro that server-setup.ts starts: no outbound network. The fake answers `data.numero` as "B001-124", as v3 does.
test("a seller configures invoicing, issues a boleta for a paid order at once and confirms before issuing an unpaid one", async ({ page }) => {
  const email = `invoicing-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Invoicing", country: "PE" });
  const variantId = await withTenantIsolation(companyId, async () => {
    const product = await productEditing.create({ name: "Traje de Príncipe Azul", currency: "PEN", options: [], variants: [{ values: [], salePrice: 89, initialStock: 5 }] }, await signedUpSeller());
    if (!product.success) throw new Error("Product setup failed");
    return (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id;
  });

  // Configuración → Facturación electrónica: the business and the series.
  await page.goto("/es-PE/settings/invoicing");
  await page.getByLabel("RUC", { exact: true }).fill("20601234567");
  await page.getByLabel("Razón social", { exact: true }).fill("Kira Store SAC");
  await page.getByLabel("Dirección fiscal", { exact: true }).fill("Av. Larco 123");
  await chooseDistrict(page, "150122");
  await page.getByLabel("Serie de boletas", { exact: true }).fill("B001");
  await page.getByLabel("Próximo número", { exact: true }).first().fill("124");
  await page.getByLabel("Serie de facturas", { exact: true }).fill("F001");
  await page.getByLabel("Próximo número", { exact: true }).nth(1).fill("1");
  await screenshot(page, "settings-form-empty");
  await page.locator("form", { has: page.locator("[id='issuer.taxId']") }).getByRole("button", { name: "Guardar", exact: true }).click();
  // The first save sets the business up at the provider: there is no token to enter, and nothing on the page names the provider or shows a token.
  await browserExpect(page.getByText("Datos guardados.")).toBeVisible();
  await browserExpect(page.getByText("Listo para emitir boletas y facturas.")).toBeVisible();
  await screenshot(page, "settings-form-saved");
  const settingsPage = await page.content();
  expect(settingsPage).not.toMatch(/factpro|token/i);
  expect(await page.getByLabel(/token/i).count()).toBe(0);

  // A paid order with its delivery defined.
  expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, agency: { enabled: false },
    home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Lima", instructions: null } } } })).ok()).toBe(true);
  const orderId = crypto.randomUUID();
  expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  expect((await page.request.put(`/api/orders/${orderId}/delivery`, { data: {
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
  expect((await page.request.post(`/api/orders/${orderId}/payments`, { data: {
    paymentId: crypto.randomUUID(), amount: { amount: 89, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);

  // «Emitir comprobante» › «Boleta» on the order: issue to Clientes Varios; the number shows in the header and the button prints it.
  await page.goto(`/es-PE/orders/${orderId}`);
  const documentNumber = page.getByTestId("header-sale-document-number");
  const issue = async (type: "Boleta" | "Factura") => {
    await openIssueMenu(page);
    await page.getByRole("menuitem", { name: type, exact: true }).click();
  };
  await issue("Boleta");
  const dialog = page.getByRole("dialog", { name: "Emitir boleta" });
  await browserExpect(dialog.getByText("Se emitirá con la serie B001.")).toBeVisible();
  // Issuing answers at once with Yoyos's own PDF: it downloads without waiting for the provider.
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Emitir boleta", exact: true }).click();
  const pdf = await downloading;
  expect(pdf.suggestedFilename()).toBe("B001-124.pdf");
  const { readFile } = await import("node:fs/promises");
  expect((await readFile(await pdf.path())).subarray(0, 5).toString()).toBe("%PDF-");
  await browserExpect(documentNumber).toContainText("Boleta B001-124");
  await browserExpect(page.getByRole("button", { name: "Imprimir comprobante" })).toBeFocused();

  // Issuing answers at once: the document is stored for delivery, so the number is already in the header. The worker's handler of the created event then sends it to the provider: the card turns issued.
  await browserExpect.poll(async () => {
    const card = await (await page.request.get(`/es-PE/orders/${orderId}/sale-documents`)).json() as { kind: string; taxDocument?: { status: string } };
    return card.kind === "tax_document" ? card.taxDocument?.status : card.kind;
  }, { timeout: 30_000 }).toBe("issued");
  await browserExpect(documentNumber).toHaveText("Boleta B001-124", { timeout: 20_000 });

  // Changing an order that has a tax document is the business's decision: saving the products asks first, «Volver» keeps the edit and sends nothing.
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
  await browserExpect(documentNumber).toContainText("Boleta B001-124");

  // Issuing is the business's decision: with S/ 40.00 of S/ 89.00 confirmed, the button asks first and «Volver» changes nothing.
  const unpaidId = crypto.randomUUID();
  expect((await page.request.post("/api/orders", { data: { id: unpaidId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  expect((await page.request.put(`/api/orders/${unpaidId}/delivery`, { data: {
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
  expect((await page.request.post(`/api/orders/${unpaidId}/payments`, { data: {
    paymentId: crypto.randomUUID(), amount: { amount: 40, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);
  await page.goto(`/es-PE/orders/${unpaidId}`);
  await issue("Boleta");
  const confirmation = page.getByRole("dialog", { name: "¿Emitir de todos modos?" });
  await browserExpect(confirmation.getByText(/no cubren el total del pedido/)).toBeVisible();
  await confirmation.getByRole("button", { name: "Volver" }).click();
  await browserExpect(confirmation).toBeHidden();
  await issue("Factura");
  await page.getByRole("dialog", { name: "¿Emitir de todos modos?" }).getByRole("button", { name: "Emitir de todos modos" }).click();

  // The country's formats are the server's to judge: a RUC of 10 digits is sent, refused with INVALID_BUYER and marked on its field.
  const issueDialog = page.getByRole("dialog", { name: "Emitir factura" });
  await browserExpect(issueDialog).toBeVisible();
  await issueDialog.getByLabel("RUC", { exact: true }).fill("2060123456");
  await issueDialog.getByLabel("Razón social", { exact: true }).fill("Bodega Rosita S.A.C.");
  await issueDialog.getByRole("button", { name: "Emitir factura", exact: true }).click();
  await browserExpect(issueDialog.getByText("El RUC tiene 11 dígitos y empieza con 1 o 2.")).toBeVisible();
  await browserExpect(issueDialog.getByText("No se emitió: revisa 1 campo marcado.")).toBeVisible();
});

test("a seller issues a sales note, then a boleta for the same order, and prints both", async ({ page }) => {
  const email = `invoicing-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Invoicing note", country: "PE" });
  const variantId = await withTenantIsolation(companyId, async () => {
    const product = await productEditing.create({ name: "Traje de Príncipe Azul", currency: "PEN", options: [], variants: [{ values: [], salePrice: 89, initialStock: 5 }] }, await signedUpSeller());
    if (!product.success) throw new Error("Product setup failed");
    return (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id;
  });
  const { readFile } = await import("node:fs/promises");
  const expectPdf = async (download: import("@playwright/test").Download, filename: string) => {
    expect(download.suggestedFilename()).toBe(filename);
    expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe("%PDF-");
  };

  // A paid order with its delivery defined. The nota de venta needs no invoicing settings, so it is issued first.
  expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, agency: { enabled: false },
    home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Lima", instructions: null } } } })).ok()).toBe(true);
  const orderId = crypto.randomUUID();
  expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
  expect((await page.request.put(`/api/orders/${orderId}/delivery`, { data: {
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
  expect((await page.request.post(`/api/orders/${orderId}/payments`, { data: {
    paymentId: crypto.randomUUID(), amount: { amount: 89, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);

  await page.goto(`/es-PE/orders/${orderId}`);
  const documentNumber = page.getByTestId("header-sale-document-number");
  await openIssueMenu(page);
  await page.getByRole("menuitem", { name: "Nota de venta", exact: true }).click();
  const noteDialog = page.getByRole("dialog", { name: "Emitir nota de venta" });
  await browserExpect(noteDialog.getByText("Se emitirá con la serie NV01.")).toBeVisible();
  await noteDialog.getByLabel("Cliente", { exact: true }).fill("Carla Ríos");
  const notePdf = page.waitForEvent("download");
  await noteDialog.getByRole("button", { name: "Emitir nota de venta", exact: true }).click();
  await expectPdf(await notePdf, "NV01-1.pdf");
  await browserExpect(documentNumber).toContainText("Nota de venta NV01-1");

  // The nota de venta is not a tax document: the order still gets its boleta, and the header shows both.
  await page.goto("/es-PE/settings/invoicing");
  await page.getByLabel("RUC", { exact: true }).fill("20601234568");
  await page.getByLabel("Razón social", { exact: true }).fill("Kira Store SAC");
  await page.getByLabel("Dirección fiscal", { exact: true }).fill("Av. Larco 123");
  await chooseDistrict(page, "150122");
  await page.getByLabel("Serie de boletas", { exact: true }).fill("B002");
  await page.getByLabel("Próximo número", { exact: true }).first().fill("1");
  await page.getByLabel("Serie de facturas", { exact: true }).fill("F002");
  await page.getByLabel("Próximo número", { exact: true }).nth(1).fill("1");
  await page.locator("form", { has: page.locator("[id='issuer.taxId']") }).getByRole("button", { name: "Guardar", exact: true }).click();
  await browserExpect(page.getByText("Datos guardados.")).toBeVisible();

  await page.goto(`/es-PE/orders/${orderId}`);
  await openIssueMenu(page);
  await page.getByRole("menuitem", { name: "Boleta", exact: true }).click();
  const boletaDialog = page.getByRole("dialog", { name: "Emitir boleta" });
  const boletaPdf = page.waitForEvent("download");
  await boletaDialog.getByRole("button", { name: "Emitir boleta", exact: true }).click();
  await expectPdf(await boletaPdf, "B002-1.pdf");
  await browserExpect(documentNumber).toContainText("Boleta B002-1");
  await browserExpect(documentNumber).toContainText("Nota de venta NV01-1");

  // Both print again: the button prints the boleta and «Más acciones» the nota de venta.
  const reprintedBoleta = page.waitForEvent("download");
  await page.getByRole("button", { name: "Imprimir comprobante" }).click();
  await expectPdf(await reprintedBoleta, "B002-1.pdf");
  await page.getByRole("button", { name: "Más acciones", exact: true }).click();
  const reprintedNote = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Imprimir nota de venta" }).click();
  await expectPdf(await reprintedNote, "NV01-1.pdf");
});

// The fake provider keeps the companies it created, so a second business with the same RUC meets the existing-RUC answer.
test("a seller whose RUC already has electronic invoicing at the provider sees a clear error, with the data saved and no provider name", async ({ page }) => {
  const taxId = "20512345678";
  const fillAndSave = async () => {
    await page.goto("/es-PE/settings/invoicing");
    await page.getByLabel("RUC", { exact: true }).fill(taxId);
    await page.getByLabel("Razón social", { exact: true }).fill("Otra Tienda SAC");
    await page.getByLabel("Dirección fiscal", { exact: true }).fill("Av. Larco 456");
    await chooseDistrict(page, "150122");
    await page.getByLabel("Serie de boletas", { exact: true }).fill("B001");
    await page.getByLabel("Próximo número", { exact: true }).first().fill("1");
    await page.getByLabel("Serie de facturas", { exact: true }).fill("F001");
    await page.getByLabel("Próximo número", { exact: true }).nth(1).fill("1");
    await page.locator("form", { has: page.locator("[id='issuer.taxId']") }).getByRole("button", { name: "Guardar", exact: true }).click();
  };
  // The first business with that RUC is set up.
  await prepareVerifiedCompany(page, { email: `invoicing-${crypto.randomUUID()}@example.test`, name: "Seller", companyName: "Invoicing RUC owner", country: "PE" });
  await fillAndSave();
  await browserExpect(page.getByText("Listo para emitir boletas y facturas.")).toBeVisible();
  // Another business with the same RUC is not linked to it.
  await prepareVerifiedCompany(page, { email: `invoicing-${crypto.randomUUID()}@example.test`, name: "Seller", companyName: "Invoicing RUC duplicate", country: "PE" });
  await fillAndSave();
  // The error sits on the RUC field, which has the focus.
  await browserExpect(page.locator("[id='issuer.taxId-error']")).toHaveText("Este RUC ya tiene facturación electrónica con otro sistema. Escríbenos para revisarlo.");
  await browserExpect(page.getByLabel("RUC", { exact: true })).toBeFocused();
  expect(await page.content()).not.toMatch(/factpro/i);
  await screenshot(page, "settings-form-existing-ruc");
});
