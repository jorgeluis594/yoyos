import { browserExpect, expect, prepareVerifiedCompany, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { chooseDistrict } from "@core/tests/e2e/district-combobox";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";

/** Screenshots for the review: only when the run asks for them (`E2E_SCREENSHOT_DIR`), never committed. */
async function screenshot(page: import("@playwright/test").Page, name: string) {
  const directory = process.env.E2E_SCREENSHOT_DIR;
  if (!directory) return;
  for (const [width, height, suffix] of [[1280, 800, "desktop"], [390, 844, "mobile"]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${directory}/${name}-${suffix}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

// The server and worker of this suite talk to the fake Factpro that server-setup.ts starts; WhatsApp is answered here: nothing leaves the machine.
test("a paid order marked as delivered shows its boleta", async ({ page, request }) => {
  await page.context().route("https://wa.me/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>chat</p>" }));
  const email = `automatic-document-${crypto.randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Kira Store", country: "PE" });
  const variantId = await withTenantIsolation(companyId, async () => {
    const product = await productEditing.create({ name: "Traje de Príncipe Azul", currency: "PEN", options: [], variants: [{ values: [], salePrice: 89, initialStock: 20 }] }, await signedUpSeller());
    if (!product.success) throw new Error("Product setup failed");
    return (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id;
  });

  await page.goto("/es-PE/settings/invoicing");
  await waitForReactHydration(page, "[id='issuer.taxId']");
  await page.getByLabel("RUC", { exact: true }).fill("20601234569");
  await page.getByLabel("Razón social", { exact: true }).fill("Kira Store SAC");
  await page.getByLabel("Dirección fiscal", { exact: true }).fill("Av. Larco 123");
  await chooseDistrict(page, "150122");
  await page.getByLabel("Serie de boletas", { exact: true }).fill("B001");
  await page.getByLabel("Próximo número", { exact: true }).first().fill("124");
  await page.getByLabel("Serie de facturas", { exact: true }).fill("F001");
  await page.getByLabel("Próximo número", { exact: true }).nth(1).fill("1");
  await page.locator("form", { has: page.locator("[id='issuer.taxId']") }).getByRole("button", { name: "Guardar", exact: true }).click();
  await browserExpect(page.getByText("Listo para emitir boletas y facturas.")).toBeVisible();
  await page.getByRole("switch", { name: "Emitir al entregar" }).click();
  await browserExpect(page.getByText("Emisión automática activada.").first()).toBeVisible();

  expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, agency: { enabled: false },
    home: { enabled: false }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Lima", instructions: null } } } })).ok()).toBe(true);
  const paidOrder = async (quantity: number) => {
    const orderId = crypto.randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity }] } })).status()).toBe(201);
    expect((await page.request.put(`/api/orders/${orderId}/delivery`, { data: {
      delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } } })).ok()).toBe(true);
    expect((await page.request.post(`/api/orders/${orderId}/payments`, { data: {
      paymentId: crypto.randomUUID(), amount: { amount: 89 * quantity, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);
    return orderId;
  };

  const orderId = await paidOrder(1);
  await withTenantIsolation(companyId, async () => await prisma.orderBuyer.upsert({ where: { orderId }, create: { orderId, name: "Ana", phone: "+51999111222" }, update: { phone: "+51999111222" } }));
  await page.goto(`/es-PE/orders/${orderId}`);
  const delivery = page.locator("#order-delivery");
  await waitForReactHydration(page, "#order-sale-document-button");
  await delivery.getByRole("button", { name: "Marcar entregado", exact: true }).click();

  await browserExpect(page.getByTestId("header-sale-document-number")).toContainText("Boleta B001-124", { timeout: 30_000 });
  await browserExpect(page.getByText("Envíale la boleta a tu cliente.")).toBeVisible();
  await screenshot(page, "order-boleta-to-send");

  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Enviar boleta" }).click();
  const chat = new URL((await popup).url());
  expect(chat.pathname).toBe("/51999111222");
  const text = chat.searchParams.get("text") ?? "";
  expect(text).toContain("Aquí está la boleta B001-124");
  await browserExpect(page.getByText("Envíale la boleta a tu cliente.")).toBeHidden();
  await page.reload();
  await browserExpect(page.getByRole("button", { name: "Enviar boleta" })).toBeVisible();
  await browserExpect(page.getByText("Envíale la boleta a tu cliente.")).toHaveCount(0);
  await screenshot(page, "order-boleta-handed-over");

  // The link of the message, opened by someone without a session.
  const link = /https?:\/\/\S+\/documents\/[0-9a-f-]{36}/u.exec(text)?.[0] ?? "";
  const pdf = await request.get(new URL(link).pathname);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await request.get(`/documents/${crypto.randomUUID()}`)).status()).toBe(404);

  // Once the document is refused the same link says so instead of giving the PDF. This suite's worker sends nothing, so the state is set here.
  const shareId = link.split("/").pop() ?? "";
  await withTenantIsolation(companyId, async () => await prisma.taxSubmission.updateMany({ where: { saleDocument: { orderId } }, data: { status: "rejected", rejectedAt: new Date(), rejectionReason: "provider_rejected" } }));
  expect((await page.goto(`/documents/${shareId}`))?.status()).toBe(410);
  await browserExpect(page.getByText("Esta boleta ya no es válida. Escríbele a la tienda.")).toBeVisible();
  await screenshot(page, "shared-link-voided");
  expect((await page.goto(`/documents/${crypto.randomUUID()}`))?.status()).toBe(404);
  await screenshot(page, "shared-link-not-found");

  // Above the limit without the buyer's document: the line says why, next to «Emitir comprobante».
  const overId = await paidOrder(8);
  await page.goto(`/es-PE/orders/${overId}`);
  await waitForReactHydration(page, "#order-sale-document-button");
  await page.locator("#order-delivery").getByRole("button", { name: "Marcar entregado", exact: true }).click();
  await browserExpect(page.getByText("No se emitió la boleta: el pedido pasa de S/ 700 y falta el documento del cliente.")).toBeVisible({ timeout: 30_000 });
  await browserExpect(page.getByRole("button", { name: "Emitir comprobante" })).toBeVisible();
  await screenshot(page, "order-not-issued");
});
