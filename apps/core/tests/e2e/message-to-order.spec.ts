import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, vi } from "vitest";
import { ok } from "@shared/functional";
import { listOrderAggregatesResponseSchema } from "@shared/contracts/orders";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { startFakeS3 } from "@core/tests/e2e/fake-s3";
import { startMobileWeb } from "@core/tests/e2e/mobile-web";
import type { Page } from "@playwright/test";
import { signedUpSeller } from "@core/tests/support/test-seller";

// The images module reads R2_* when it is first imported, so the env is set before the dynamic import in beforeAll.
const e2ePort = Number(process.env.CORE_E2E_PORT ?? "4173");
const storagePort = e2ePort + 1000;
process.env.R2_ENDPOINT ??= `http://127.0.0.1:${storagePort}`;
process.env.R2_BUCKET ??= "test-images";
process.env.R2_ACCESS_KEY_ID ??= "test";
process.env.R2_SECRET_ACCESS_KEY ??= "test";
process.env.R2_PUBLIC_BASE_URL ??= `http://127.0.0.1:${e2ePort}/test-images`;

const fixtures = new URL("../../src/shared/images/infrastructure/qr-fixtures/", import.meta.url);
const photoFile = (name: string) => readFileSync(new URL(name, fixtures));
// What each photo shows: the fixtures carry a QR (see generate-fixtures.mjs), which tells the photos apart for the fixed visual match.
const firstPhotoCode = "3f2b8c1e-5a47-4d0e-9b6a-1c7d2e8f4a90";
const secondPhotoCode = "9d4e7a12-6b3c-4f85-a0d1-52e8c9b7f316";
const productByPhotoCode = new Map<string, string>();

let storage: Server;

const accounts: Array<{ email: string; companyId?: string }> = [];
let runtime: ReturnType<typeof import("@core/src/composition/event-bus")["createEventBusRuntime"]>;
const globalEvents = globalThis as typeof globalThis & { __yoyosEvents?: typeof runtime };

beforeAll(async () => {
  storage = await startFakeS3(storagePort);
  // Consume message_created in this process with the real bus and handler and a fixed visual match; the server only publishes.
  const { products } = await import("@core/src/features/products/composition");
  const { readQrCodes } = await import("@core/src/shared/images/infrastructure/qr-code-reader");
  const { emptyPhotoSearch } = await import("@core/src/features/products/domain/photo-search");
  vi.spyOn(products, "identifyProductsInImage").mockImplementation(async (input) => {
    const decoded = await readQrCodes(input.image);
    const productId = decoded.success ? productByPhotoCode.get(decoded.data[0]!) : undefined;
    if (!productId) throw new Error("Unknown photo");
    return ok({ kind: "found", method: "visual", productId: productId as never, confidence: 0.99 as never, candidates: 1, topDistance: 0, search: emptyPhotoSearch("found") });
  });
  const { createEventBusRuntime } = await import("@core/src/composition/event-bus");
  runtime = createEventBusRuntime(true);
  globalEvents.__yoyosEvents = runtime;
  await runtime.provider.start();
  const { bootstrapEventHandlers, eventHandlers } = await import("@core/src/composition/event-handlers");
  const subscribed = await bootstrapEventHandlers(runtime.provider, eventHandlers)();
  if (!subscribed.success) throw new Error(subscribed.error.message);
});
afterAll(async () => {
  await runtime?.provider.stop();
  delete globalEvents.__yoyosEvents;
  await new Promise<void>(resolve => storage?.close(() => resolve()));
  await systemPrisma.$disconnect();
});
afterEach(async () => {
  for (const { email, companyId } of accounts.splice(0)) {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany({ where: { companyId } });
      await prisma.orderMessage.deleteMany({ where: { companyId } });
      await prisma.orderItem.deleteMany({ where: { companyId } });
      await prisma.order.deleteMany({ where: { companyId } });
      await prisma.chatMessageOutcome.deleteMany({ where: { companyId } });
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.orderBuyer.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.customer.deleteMany({ where: { companyId } });
      await prisma.warehouseStock.deleteMany({ where: { companyId } });
      await prisma.productVariant.deleteMany({ where: { companyId } });
      await prisma.productOption.deleteMany({ where: { companyId } });
      await prisma.product.deleteMany({ where: { companyId } });
      await prisma.image.deleteMany({ where: { companyId } });
    });
    await systemPrisma.user.deleteMany({ where: { email } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } }); });
  }
});

async function sellerWithVariants(page: Page) {
  const email = `message-order-${crypto.randomUUID()}@example.test`;
  const account: { email: string; companyId?: string } = { email };
  accounts.push(account);
  const companyId = account.companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Message orders", country: "PE" });
  const { productEditing } = await import("@core/tests/support/main-stock");
  await withTenantIsolation(companyId, async () => {
    for (const [name, salePrice, photoCode] of [["Camisa lino", 10, firstPhotoCode], ["Pantalon lino", 25, secondPhotoCode]] as const) {
      const product = await productEditing.create({ name, currency: "PEN", options: [], variants: [{ values: [], salePrice, initialStock: 10 }] }, await signedUpSeller());
      if (!product.success) throw new Error("Product setup failed");
      productByPhotoCode.set(photoCode, product.data);
    }
  });
  return companyId;
}

// The mobile app uploads the photo first, then registers the message with its imageId.
async function receivePhoto(page: Page, photo: string) {
  const upload = await page.request.post("/api/images", { multipart: { file: { name: photo, mimeType: "image/jpeg", buffer: photoFile(photo) } } });
  expect(upload.status()).toBe(201);
  const { id: imageId } = await upload.json();
  const whatsappMessageId = crypto.randomUUID();
  const chatId = "2@lid";
  const nativeId = `wa-message:v1:${Buffer.from(JSON.stringify(["1@lid", chatId, whatsappMessageId])).toString("base64url")}`;
  const stored = await page.request.post("/api/messages", { data: { version: 1, message: { id: nativeId, accountId: "1@lid", chatId, whatsappMessageId,
    direction: "incoming", timestamp: Date.now(), content: { type: "image", imageId } } } });
  expect(stored.status()).toBe(201);
}
async function mobileHistory(page: Page) {
  const response = await page.request.get("/api/orders/mixed?page=1&customer=all");
  expect(response.status()).toBe(200);
  return listOrderAggregatesResponseSchema.parse(await response.json()).items;
}

test("a photo of a product creates a WhatsApp order, visible in the order list and detail", async ({ page }) => {
  await sellerWithVariants(page);
  await receivePhoto(page, "label.jpg");
  await expect.poll(async () => (await mobileHistory(page)).length, { timeout: 30000 }).toBe(1);

  await page.goto("/es-PE/orders?source=whatsapp");
  const row = page.getByRole("table", { name: "Órdenes" }).locator("tbody tr");
  await browserExpect(row).toHaveCount(1);
  await browserExpect(row.getByRole("img", { name: "WhatsApp" })).toHaveCount(0);
  await row.getByRole("link").first().click();
  await browserExpect(page.getByRole("img", { name: "WhatsApp" })).toBeVisible();
  await browserExpect(page.getByText("Camisa lino", { exact: true })).toBeVisible();
  await browserExpect(page.getByText(/S\/\s*10\.00/).first()).toBeVisible();
}, 90000);

test("a second product photo in the same chat adds its variant to the same order and updates the total", async ({ page }) => {
  await sellerWithVariants(page);
  await receivePhoto(page, "label.jpg");
  await expect.poll(async () => (await mobileHistory(page)).length, { timeout: 30000 }).toBe(1);
  await receivePhoto(page, "label-second.jpg");
  await expect.poll(async () => (await mobileHistory(page))[0]?.total.amount, { timeout: 30000 }).toBe(35);

  const orders = await mobileHistory(page);
  expect(orders).toHaveLength(1);
  expect(orders[0].total.amount).toBe(35);
  await page.goto(`/es-PE/orders/${orders[0].id}`);
  await browserExpect(page.getByText("Camisa lino", { exact: true })).toBeVisible();
  await browserExpect(page.getByText("Pantalon lino", { exact: true })).toBeVisible();
  await browserExpect(page.getByText(/S\/\s*35\.00/).first()).toBeVisible();
}, 90000);

test("with Al despachar a product asked after paying enters the same order and the balance is charged", async ({ page }) => {
  const companyId = await sellerWithVariants(page);
  await page.goto("/es-PE/dashboard");
  await page.getByRole("complementary").getByRole("link", { name: "Cierre de pedidos" }).click();
  const options = page.getByRole("radiogroup", { name: "¿Cuándo se cierra un pedido?" });
  await browserExpect(options.getByRole("radio", { name: "Al confirmar o pagar" })).toBeChecked();
  await browserExpect(page.getByRole("button", { name: "Guardar" })).toBeDisabled();
  await options.getByRole("radio", { name: "Al despachar" }).click();
  await page.getByRole("button", { name: "Guardar" }).click();
  await browserExpect(page.getByText("Cierre de pedidos guardado.").first()).toBeVisible();

  await receivePhoto(page, "label.jpg");
  await expect.poll(async () => (await mobileHistory(page)).length, { timeout: 30000 }).toBe(1);
  const orderId = (await mobileHistory(page))[0]!.id;
  expect((await page.request.post(`/api/orders/${orderId}/payments`, { data: { paymentId: crypto.randomUUID(),
    amount: { amount: 10, currency: "PEN" }, method: "digital_wallet", deductStockIfPartial: false } })).ok()).toBe(true);
  // A receipt that arrives before the addition, still to be reviewed.
  const imageId = crypto.randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } });
    await prisma.payment.create({ data: { id: crypto.randomUUID(), orderId, status: "reported", currency: "PEN", amount: null, method: null,
      data: { receiptImageId: imageId, reportedAt: new Date().toISOString() } } });
  });
  await receivePhoto(page, "label-second.jpg");
  await expect.poll(async () => (await mobileHistory(page))[0]?.total.amount, { timeout: 30000 }).toBe(35);
  expect(await mobileHistory(page)).toHaveLength(1);
  expect((await mobileHistory(page))[0]).toMatchObject({ id: orderId, balanceDue: { amount: 25 } });

  await page.goto(`/es-PE/orders/${orderId}`);
  await page.getByRole("button", { name: /^Aprobar pago reportado el/ }).click();
  const dialog = page.getByRole("dialog");
  await browserExpect(dialog.getByText("Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.")).toBeVisible();
  await browserExpect(dialog.getByLabel("Importe recibido")).toHaveValue("");
  await browserExpect(dialog.getByRole("button", { name: "Aprobar pago" })).toBeDisabled();
  await dialog.getByLabel("Importe recibido").fill("25");
  await dialog.getByRole("combobox", { name: "Medio de pago" }).click();
  await page.getByRole("listbox").getByRole("option", { name: "Yape", exact: true }).click();
  await dialog.getByRole("button", { name: "Aprobar pago S/ 25.00" }).click();
  await browserExpect(dialog).toHaveCount(0);
  await expect.poll(async () => (await mobileHistory(page))[0]?.balanceDue.amount, { timeout: 15000 }).toBe(0);
}, 120000);

test("mobile order history shows the WhatsApp order with its icon", async ({ page }) => {
  const mobile = await startMobileWeb();
  try {
    await sellerWithVariants(page);
    await receivePhoto(page, "label.jpg");
    await expect.poll(async () => (await mobileHistory(page)).length, { timeout: 30000 }).toBe(1);
    expect((await mobileHistory(page))[0]).toMatchObject({ source: "whatsapp", total: { amount: 10, currency: "PEN" } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${mobile.origin}/orders`, { timeout: 90000 });
    await browserExpect(page.getByText(/S\/\s*10/).first()).toBeVisible({ timeout: 90000 });
    // Expo Web renders SymbolView as an empty box, so the accessible icon is attached but has no visible size.
    await browserExpect(page.getByRole("img", { name: "WhatsApp" })).toHaveCount(1);
  } finally { await mobile.close(); }
}, 180000);
