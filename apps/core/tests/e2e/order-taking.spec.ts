import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { afterAll, beforeAll, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { messagingConnectionFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import type { OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import { seedTransferMethod } from "@core/tests/support/payment-method-seed";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

// The models that read are scripted: the buyer asks for the polo, the seller hands the chat over and the buyer gives the data.
const reader = vi.hoisted(() => {
  // Without a key every text Yoyos writes is the fixed one.
  delete process.env.OPENAI_API_KEY;
  return { productId: "" };
});
vi.mock("@core/src/features/orders/infrastructure/reader/runtime/reader-stages-from-env", () => ({
  readerStagesFromEnv: () => {
    const quote = (text: string) => ({ source: "current", text });
    const reply = { facts: { otherLanguage: false, alsoForSeller: false, complaint: false, waitsForSeller: false }, listChoice: null };
    const call = (stage: string, reading: string) => ({ stage, reading, provider: "fake", model: "fake", promptVersion: "v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 });
    const noWords = { buyerName: null, recipientName: null, recipientPhone: null, phone: null, document: null, address: null, district: null, province: null, agency: null, method: null, methodWords: null };
    return {
      readHandover: async () => ({ success: true, data: { call: call("handover", "primary"), value: { handsOver: "yes", language: "es", words: noWords } } }),
      readIntent: async (input: { current: { text: string } }, reading: string) => ({ success: true, data: { call: call("intent", reading),
        value: input.current.text.startsWith("quiero")
          ? { kind: "requests", requests: [{ id: "R1", kind: "add", quote: quote(input.current.text) }], language: "es", addresses: [], reply }
          : { kind: "no_intent", reason: "other", language: "es", addresses: [], taking: { ...noWords, buyerName: "Ana Torres", address: "Av. Cayma 412", district: "Cayma" }, reply } } }),
      extractRequests: async (input: { current: { text: string } }, _intents: unknown, reading: string) => ({ success: true, data: { call: call("extraction", reading),
        value: [{ request: "R1", kind: "add", target: { kind: "named", words: quote(input.current.text) },
          values: [{ attributeWords: null, valueWords: quote("M") }], quantity: null, price: null, changeVerb: null }] } }),
      chooseProducts: async (_mentions: unknown, _candidates: unknown, reading: string) => ({ success: true, data: { call: call("resolution", reading),
        value: [{ request: "R1", kind: "chosen", productId: reader.productId, values: [{ attribute: "Talla", value: "M", quote: quote("M") }] }] } }),
      confirms: { intent: false, extraction: false, resolution: false },
    };
  },
}));

let fake: FakeMeta;
let runtime: ReturnType<typeof import("@core/src/composition/event-bus")["createEventBusRuntime"]>;
const globalEvents = globalThis as typeof globalThis & { __yoyosEvents?: typeof runtime };

beforeAll(async () => {
  fake = await startFakeMetaServer({ port: Number(new URL(process.env.META_API_URL!).port) });
  process.env.META_APP_ID = fakeMetaCredentials.appId;
  process.env.META_APP_SECRET = fakeMetaCredentials.appSecret;
  process.env.META_SIGNUP_CONFIGURATION_ID = fakeMetaCredentials.configurationId;
  // The worker of this test: reads the chat and writes the messages; the server only receives the notices.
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
  await systemPrisma.$disconnect();
});

test("a handed over chat ends paid with three messages", async ({ page, request }) => {
  const email = `order-taking-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Tienda Demo", country: "PE" }) as CompanyId;
  const numberId = String(randomInt(1_000_000_000, 2_000_000_000));
  const accountId = String(randomInt(1_000_000_000, 2_000_000_000));
  const phone = `519${randomInt(10_000_000, 100_000_000)}`;
  const buyer = `PE.${randomInt(1_000_000_000, 2_000_000_000)}`;
  const buyerPhone = "51988111222";
  try {
    const userId = (await systemPrisma.user.findUniqueOrThrow({ where: { email } })).id as UserId;
    const seller = { companyId, userId };
    await withTenantIsolation(companyId, async () => {
      await seedTransferMethod("BCP", { position: 1, holder: "Tienda Demo" });
      reader.productId = (await seedProduct({ name: "Polo básico", variants: ["M", "L"].map((Talla) => ({ attributes: { Talla }, salePrice: 35, stock: 10 })) })).productId;
      expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: true }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } }, seller)).success).toBe(true);
      expect((await deliverySettings.saveZones({ expectedVersion: 1, zones: [{ kind: "new", name: "Arequipa", enabled: true, districtCodes: ["040103"],
        options: [{ kind: "new", method: "home", name: "Delivery", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null }] }] }, seller)).success).toBe(true);
    });
    await createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "").setFeature(companyId, messagingConnectionFeature, true);
    Object.assign(fake.script, { numberId, accountId, displayPhoneNumber: phone });
    const { messagingConnection } = await import("@core/src/features/messaging-connection/composition");
    expect(await messagingConnection.connect({ code: "code", externalAccountId: accountId, externalNumberId: numberId }, { companyId, userId })).toMatchObject(ok({}));

    const notify = async (api: APIRequestContext, field: "messages" | "smb_message_echoes", text: string) => {
      const now = Math.floor(Date.now() / 1000);
      const message = { id: `wamid.${randomUUID()}`, timestamp: String(now), type: "text", text: { body: text } };
      const value = { messaging_product: "whatsapp", metadata: { display_phone_number: phone, phone_number_id: numberId },
        contacts: [{ user_id: buyer, wa_id: buyerPhone, profile: { name: "Ana" } }],
        ...field === "messages" ? { messages: [{ ...message, from: buyerPhone, from_user_id: buyer }] } : { message_echoes: [{ ...message, from: phone, to: buyerPhone, to_user_id: buyer }] } };
      const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: accountId, time: now, changes: [{ field, value }] }] });
      const received = await api.post("/messaging-channel/notices", { data: Buffer.from(body),
        headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", fakeMetaCredentials.appSecret).update(body).digest("hex")}` } });
      expect(received.status()).toBe(200);
    };
    const orders = () => withTenantIsolation(companyId, async () => await prisma.order.findMany());
    const written = () => fake.requests.filter((sent) => sent.path.endsWith(`/${numberId}/messages`)).map((sent) => JSON.stringify(sent.body));

    await notify(request, "messages", "quiero el polo básico en M");
    await expect.poll(async () => (await orders()).length, { timeout: 30_000 }).toBe(1);

    await notify(request, "smb_message_echoes", "el asistente te toma el pedido");
    await expect.poll(() => written().length, { timeout: 30_000 }).toBe(1);

    await notify(request, "messages", "Ana Torres, Av. Cayma 412, Cayma");
    await expect.poll(() => written().length, { timeout: 30_000 }).toBe(2);
    expect(written()[1]).toContain("Total a pagar");

    const [order] = await orders();
    const { orders: orderUseCases } = await import("@core/src/features/orders/composition");
    expect(await withTenantIsolation(companyId, async () => await orderUseCases.registerPayment({ orderId: order!.id as OrderId, paymentId: randomUUID() as PaymentId,
      amount: { amount: 43, currency: "PEN" }, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, seller))).toMatchObject({ success: true });
    await expect.poll(() => written().length, { timeout: 30_000 }).toBe(3);
    expect(written()[2]).toContain("Confirmamos tu pago");
    await expect.poll(() => withTenantIsolation(companyId, async () => await prisma.orderTaking.findMany()), { timeout: 30_000 })
      .toMatchObject([{ orderId: order!.id, finishedAt: expect.any(Date), paidAt: expect.any(Date) }]);
    expect(written()).toHaveLength(3);

    await page.goto(`/es-PE/orders/${order!.id}`);
    await browserExpect(page.getByText("Polo básico", { exact: true })).toBeVisible();
  } finally {
    await withTenantIsolation(companyId, async () => {
      await prisma.orderTaking.updateMany({ data: { dueAt: null } });
      await prisma.messagingConnection.deleteMany();
      await prisma.messagingNumberMark.deleteMany();
    });
  }
}, 180_000);
