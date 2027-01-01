import { createHmac, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { afterAll, beforeAll, vi } from "vitest";
import { ok } from "@shared/functional";
import type { UserId } from "@shared/identity";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { startFakeS3 } from "@core/tests/e2e/fake-s3";
import { messagingConnectionFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CompanyId } from "@shared/identity";

const e2ePort = Number(process.env.CORE_E2E_PORT ?? "4173");
const storagePort = e2ePort + 1000;
process.env.R2_ENDPOINT ??= `http://127.0.0.1:${storagePort}`;
process.env.R2_BUCKET ??= "test-images";
process.env.R2_ACCESS_KEY_ID ??= "test";
process.env.R2_SECRET_ACCESS_KEY ??= "test";
process.env.R2_PUBLIC_BASE_URL ??= `http://127.0.0.1:${e2ePort}/test-images`;

// The model that reads texts is scripted: it answers that the buyer adds the product the message names.
const reader = vi.hoisted(() => ({ productId: "" }));
vi.mock("@core/src/features/orders/infrastructure/reader/runtime/reader-stages-from-env", () => ({
  readerStagesFromEnv: () => {
    const quote = (text: string) => ({ source: "current", text });
    const call = (stage: string, reading: string) => ({ stage, reading, provider: "fake", model: "fake", promptVersion: "v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 });
    return {
      readIntent: async (input: { current: { text: string } }, reading: string) => ({ success: true, data: { call: call("intent", reading),
        value: { kind: "requests", requests: [{ id: "R1", kind: "add", quote: quote(input.current.text) }], language: "es", addresses: [] } } }),
      extractRequests: async (input: { current: { text: string } }, _intents: unknown, reading: string) => ({ success: true, data: { call: call("extraction", reading),
        value: [{ request: "R1", kind: "add", target: { kind: "named", words: quote(input.current.text) },
          values: ["M", "Negro"].map((value) => ({ attributeWords: null, valueWords: quote(value === "M" ? "M" : "negro") })), quantity: null, price: null, changeVerb: null }] } }),
      chooseProducts: async (_mentions: unknown, _candidates: unknown, reading: string) => ({ success: true, data: { call: call("resolution", reading),
        value: [{ request: "R1", kind: "chosen", productId: reader.productId, values: [{ attribute: "Talla", value: "M", quote: quote("M") }, { attribute: "Color", value: "Negro", quote: quote("negro") }] }] } }),
      confirms: { intent: false, extraction: false, resolution: false },
    };
  },
}));

// What the photo shows: label.jpg carries this QR (see generate-fixtures.mjs), which proves to the fixed visual match that the bytes are the ones Meta served.
const labelQr = "3f2b8c1e-5a47-4d0e-9b6a-1c7d2e8f4a90";
const label = readFileSync(new URL("../../src/shared/images/infrastructure/qr-fixtures/label.jpg", import.meta.url));

const photo = { productId: "" };

let storage: Server;
let fake: FakeMeta;
let runtime: ReturnType<typeof import("@core/src/composition/event-bus")["createEventBusRuntime"]>;
const globalEvents = globalThis as typeof globalThis & { __yoyosEvents?: typeof runtime };

beforeAll(async () => {
  storage = await startFakeS3(storagePort);
  fake = await startFakeMetaServer({ port: Number(new URL(process.env.META_API_URL!).port) });
  process.env.META_APP_ID = fakeMetaCredentials.appId;
  process.env.META_APP_SECRET = fakeMetaCredentials.appSecret;
  process.env.META_SIGNUP_CONFIGURATION_ID = fakeMetaCredentials.configurationId;
  // The visual match is fixed: the real one needs the models.
  const { products } = await import("@core/src/features/products/composition");
  const { readQrCodes } = await import("@core/src/shared/images/infrastructure/qr-code-reader");
  const { emptyPhotoSearch } = await import("@core/src/features/products/domain/photo-search");
  vi.spyOn(products, "identifyProductsInImage").mockImplementation(async (input) => {
    const decoded = await readQrCodes(input.image);
    if (!decoded.success || decoded.data[0] !== labelQr) throw new Error("Unknown photo");
    return ok({ kind: "found", method: "visual", productId: photo.productId as never, confidence: 0.99 as never, candidates: 1, topDistance: 0, search: emptyPhotoSearch("found") });
  });
  // The worker of this test: brings the photo and applies the messages; the server only receives the notice.
  const { createEventBusRuntime } = await import("@core/src/composition/event-bus");
  runtime = createEventBusRuntime(true);
  globalEvents.__yoyosEvents = runtime;
  await runtime.provider.start();
  const { bootstrapEventHandlers } = await import("@core/src/composition/event-handlers");
  const subscribed = await bootstrapEventHandlers(runtime.provider, runtime.handlers)();
  if (!subscribed.success) throw new Error(subscribed.error.message);
});
afterAll(async () => {
  await runtime?.provider.stop();
  delete globalEvents.__yoyosEvents;
  await fake?.close();
  await new Promise<void>((resolve) => storage?.close(() => resolve()));
  await systemPrisma.$disconnect();
});

test("a text and a photo received through Meta build one order without a seller", async ({ page, request }) => {
  const email = `official-messages-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Tienda Demo", country: "PE" }) as CompanyId;
  const numberId = String(randomInt(1_000_000_000, 2_000_000_000));
  const accountId = String(randomInt(1_000_000_000, 2_000_000_000));
  const phone = `519${randomInt(10_000_000, 100_000_000)}`;
  try {
    await withTenantIsolation(companyId, async () => {
      const polo = await seedProduct({ name: "Polo básico", variants: ["M", "L"].map((Talla) => ({ attributes: { Talla, Color: "Negro" }, salePrice: 40, stock: 10 })) });
      reader.productId = polo.productId;
      const cap = await seedProduct({ name: "Gorra trucker", variants: [{ salePrice: 25, stock: 10 }] });
      photo.productId = cap.productId;
    });
    await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, messagingConnectionFeature, true);
    Object.assign(fake.script, { numberId, accountId, displayPhoneNumber: phone });
    fake.script.media["media-label"] = { bytes: label, mimeType: "image/jpeg" };
    const { messagingConnection } = await import("@core/src/features/messaging-connection/composition");
    const userId = (await systemPrisma.user.findUniqueOrThrow({ where: { email } })).id as UserId;
    expect(await messagingConnection.connect({ code: "code", externalAccountId: accountId, externalNumberId: numberId }, { companyId, userId })).toMatchObject(ok({}));

    const buyer = "PE.13491208655302741918";
    const now = Math.floor(Date.now() / 1000);
    const from = { from: "51988111222", from_user_id: buyer };
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: accountId, time: now, changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: phone, phone_number_id: numberId },
      contacts: [{ user_id: buyer, wa_id: "51988111222", profile: { name: "Carla" } }],
      messages: [{ ...from, id: "wamid.text", timestamp: String(now), type: "text", text: { body: "quiero el polo básico negro en M" } },
        { ...from, id: "wamid.photo", timestamp: String(now + 1), type: "image", image: { id: "media-label", mime_type: "image/jpeg" } }] } }] }] });
    const received = await request.post("/messaging-channel/notices", { data: Buffer.from(body),
      headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", fakeMetaCredentials.appSecret).update(body).digest("hex")}` } });
    expect(received.status()).toBe(200);

    const orders = () => withTenantIsolation(companyId, async () => await prisma.order.findMany({ include: { items: true } }));
    await expect.poll(async () => (await orders()).map((order) => order.items.map((item) => item.productName).sort()), { timeout: 30_000 })
      .toEqual([["Gorra trucker", "Polo básico"]]);
    const [order] = await orders();
    expect(order!.sellerId).toBeNull();

    await page.goto(`/es-PE/orders/${order!.id}`);
    await browserExpect(page.getByText("Polo básico", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Gorra trucker", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("img", { name: "WhatsApp" })).toBeVisible();
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.messagingConnection.deleteMany();
      await prisma.messagingNumberMark.deleteMany();
    });
  }
}, 120_000);
