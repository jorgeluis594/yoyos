import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import { insertPhotoSearch } from "@core/src/features/orders/infrastructure/chat-photo-search-repository";
import { emptyPhotoSearch, type PhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { chatOrderBuyerCopy } from "@core/src/features/orders/domain/chat-order";
import { findUnverdictedChanges, saveMessageChanges } from "@core/src/features/orders/infrastructure/message-change-repository";
import type { OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import express from "express";
import { chatPendingsResponseSchema } from "@shared/contracts/chat-pendings";
import { createMessagePendingRoutes } from "@core/src/features/orders/presentation/message-pending-routes";
import { orderRoutes } from "@core/src/features/orders/presentation/api-routes";
import { orderChatAdditionsHeader } from "@shared/contracts/order-chat-additions";
import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";
import { parseAsClient } from "@core/src/features/orders/presentation/main-order-schema.fixture";
import { messageUndoRoutes } from "@core/src/features/orders/presentation/message-undo-routes";
import { orderReviewRoutes } from "@core/src/features/orders/presentation/order-review-routes";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { err, ok } from "@shared/functional";
import { prisma, systemPrisma, withLockedForUpdate, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import { applyChatMessage, type ApplyChatMessageDependencies } from "@core/src/features/orders/application/apply-chat-message";
import { setTaxSubmissionLock, findOpenChatOrderCandidate, allocateOrderNumber, findChatOrderTarget, findChatOrderTargetForUpdate, findChatOrdersOpenedSince, findOrderAggregate, recordProcessedMessage, savePendingOrder, saveItemChanges as saveOrderItemChanges, saveDelivery } from "@core/src/features/orders/infrastructure/order-repository";
import { findOutcome, recordOutcome } from "@core/src/features/orders/infrastructure/chat-message-outcome-repository";
import { findChatMemory, findChatPendings, findChatPendingsForUpdate, saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { deleteUnrecognizedPendings, findAnsweredUnrecognizedForUpdate, markUnrecognizedAnswered } from "@core/src/features/orders/infrastructure/unrecognized-pending-repository";
import { findLiveResolutions, insertPendingResolution, markResolutionRepeated } from "@core/src/features/orders/infrastructure/pending-resolution-repository";
import { hasOutgoingMessageBetween } from "@core/src/features/chats/composition";
import type { AskId, ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ReaderStages } from "@core/src/features/orders/application/reader/stages";
import type { ExtractedRequest, IntentReading, ProductResolution, ReadingInput, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import { buildMessageTrace } from "@core/src/features/orders/application/reader/build-message-trace";
import { withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import { findChangeNoticeFacts } from "@core/src/features/orders/infrastructure/order-review-repository";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts/infrastructure/contact-repository";
import { orderDiscountDependencies } from "@core/src/features/orders/discount-composition";
import { seedingPhoto } from "@core/tests/support/seeding-photo";
import { findVariantPricing, findProductIdsOfVariants } from "@core/src/features/products";
import { products } from "@core/src/features/products/composition";
import { chatMessageDeadLetterHandler, createReadingContextLoader, orders, publishApplicationEvent, receptionDependencies, reportConfiguredScreenshotCases, saveChatItemChanges, sellerOrderPorts, takenOrders, voucherDependencies } from "@core/src/features/orders/composition";
import type { InvoiceRequestReading } from "@core/src/features/orders/domain/reader/readings";
import type { Reception } from "@core/src/features/orders/domain/reception";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { testVoucherReader, voucherText } from "@core/src/features/orders/domain/shipment-voucher.fixture";
import { salesCalendarDay } from "@shared/orders-date";
import { chooseSellerNotice } from "@core/src/features/orders/domain/seller-notice";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { log } from "@core/src/shared/infrastructure/logger";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { lockInvoiceRequestOrders, saveInvoiceRequest } from "@core/src/features/orders/infrastructure/document-request-repository";
import { mentionsInvoice } from "@core/src/features/orders/infrastructure/reader/stages/intent/invoice-request-words";
import { createIssueDueDocumentHandler } from "@core/src/features/invoicing/due-document-composition";
import { seedConnectedProfile, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import type { OrderLineQuantity } from "@core/src/features/orders/domain/order-edit";
import type { VariantId } from "@core/src/features/products/domain/product";
import { seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import { identifyProductsInImage, type VisualSearch } from "@core/src/features/products/application/identify-products-in-image";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { findReceptionCandidates } from "@core/src/features/orders/infrastructure/buyer-orders-repository";
import type { MessageTrace } from "@core/src/features/orders/domain/reader/trace";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import type { CompanyId, ContactId, OrderId, OrderItemId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { isOpenForMessageItems } from "@core/src/features/orders/domain/message-order";
import { setTestStock } from "@core/src/features/products/infrastructure/product-seed";
import { saveScreenshotCase } from "@core/src/features/orders/application/save-screenshot-case";
import { insertScreenshotCase, recordResolvedProduct } from "@core/src/features/orders/infrastructure/screenshot-case-repository";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import { automaticRepliesFeature } from "@core/src/features/business-features/composition";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { attachTakingOrder } from "@core/src/composition/asked-by-yoyos";
import { createReplyReadingCapabilities } from "@core/src/features/automatic-replies/composition";
import type { HandoverInput, HandoverReading } from "@core/src/features/orders/domain/reader/readings";
import type { TakenWords } from "@core/src/features/orders/domain/taken-words";
import { saveMessageTrace } from "@core/src/features/orders/infrastructure/message-trace-repository";
import { replyReadingCapabilities } from "@core/src/composition/event-handlers";
import { recordTurn } from "@core/src/features/automatic-replies/infrastructure/turn-repository";
import type { ReplyCapabilities, ReplyReadingContext } from "@core/src/features/orders/application/reply-capabilities";
import { orderStateMachine, type DeliverySnapshot } from "@core/src/features/orders/domain/order-state-machine";
import { withOrderTableGate } from "@core/tests/support/order-table-lock";
import { findDocumentClosedOrderIds, findOrderClosing } from "@core/src/features/orders/infrastructure/order-closing-repository";
import { orderStockReader } from "@core/src/features/orders/infrastructure/order-stock-reader";
import { findVariantStock } from "@core/src/features/products";
import { publishStockEvent } from "@core/src/features/orders/composition";

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** The simulated time of the use cases; a test moves it between messages. */
let simulated: Date | null = null;
const clockNow = () => simulated ?? new Date();
const setNow = (iso: string) => { simulated = new Date(iso); };
afterEach(() => { simulated = null; });

async function fixture() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const contactId = randomUUID();
  const chatId = randomUUID();
  const productId = randomUUID();
  const variantIds = [randomUUID(), randomUUID()];
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Message orders", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    await seedProduct({ id: productId, name: "Shirt", qrCode: productId, variants: variantIds.map((variantId, index) => ({
      id: variantId, attributes: { Size: index ? "L" : "M" }, sku: `SKU-${variantId}`, salePrice: index ? 20 : 10, qrCode: variantId })) });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "111@lid", whatsappLid: "222@lid" } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
  });
  return { companyId, sellerId, contactId, chatId, productId, variantIds, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      for (const table of ["chatPendings", "chatMessageOutcome", "orderItemChange", "pendingResolution", "unrecognizedPending", "orderMessage", "payment", "orderItem", "order", "chatMessage", "chat", "contact", "customer", "warehouseStock", "productVariant", "productOption", "productPromotionProduct", "productPromotion", "freeDelivery", "product", "image"] as const)
        await (prisma[table] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

/** An incoming photo whose fake QR content is given by `codes`, a product photo that adds the variant it `shows`, or a text. */
const photos = new Map<string, readonly string[]>();
const shownVariants = new Map<string, VariantId>();
async function message(f: Fixture, content: { codes: readonly string[] } | { shows: string } | { text: string }, over: { uploader?: string | null } = {}) {
  const messageId = randomUUID() as ChatMessageId;
  const imageId = "text" in content ? null : randomUUID();
  if ("shows" in content) shownVariants.set(messageId, content.shows as VariantId);
  if (imageId && "codes" in content) photos.set(imageId, content.codes);
  await withTenantIsolation(f.companyId, async () => {
    if (imageId) await prisma.image.create({ data: { id: imageId, storageKey: `images/${imageId}` } });
    await prisma.chatMessage.create({ data: { id: messageId, chatId: f.chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: "incoming",
      source: "contact", type: imageId ? "image" : "text", imageId, text: "text" in content ? content.text : null, uploadedByUserId: over.uploader === undefined ? f.sellerId : over.uploader, sentAt: new Date(), receivedAt: new Date() } });
  });
  return messageId;
}

function dependencies(f: Fixture, over: Partial<ApplyChatMessageDependencies> = {}): ApplyChatMessageDependencies {
  const companyId = f.companyId as CompanyId;
  return {
    ...orderDiscountDependencies,
    mainBranchId: async () => ok(companyId as string as BranchId),
    replies: null,
    findOutcome,
    savePhotoSearch: insertPhotoSearch,
    readCapture: async () => null,
    registerTakenCapture: takenOrders.registerTakenCapture,
    findSourceMessage: async (id) => {
      const row = await prisma.chatMessage.findFirst({ where: { id }, include: { chat: true } });
      return ok(row && { id: row.id as ChatMessageId, companyId, chatId: row.chatId as ChatId, contactId: row.chat.contactId as ContactId, direction: row.direction,
        uploadedByUserId: row.uploadedByUserId as UserId | null, type: row.type === "image" ? "image" : "text", imageId: row.imageId as ImageId | null, text: row.text, caption: row.caption, sentAt: row.sentAt, receivedAt: row.receivedAt,
        externalId: row.externalId, chosenOption: row.chosenOption, fromHistory: row.fromHistory } satisfies ChatSourceMessage);
    },
    findOrderClosing,
    findDocumentClosedOrderIds,
    findChatOrderTarget: (chatId, closing) => findChatOrderTarget(chatId, closing, findProductIdsOfVariants),
    publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
    publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId, warehouseId, variantIds }),
    findVariantStock: orderStockReader(findVariantStock),
    findVariantPricing,
    findChatOrdersOpenedSince,
    findChatPendings,
    findChatPendingsForUpdate,
    findChatMemory,
    findAnsweredUnrecognizedForUpdate,
    deleteUnrecognizedPendings,
    markUnrecognizedAnswered,
    hasOutgoingMessageBetween,
    findLiveResolutions,
    markResolutionRepeated,
    saveChatPendings,
    findRecentPhotoProducts: async () => ok([]),
    recordCaseResolution: recordResolvedProduct,
    saveScreenshotCase: (input) => saveScreenshotCase(input, { taxonomyVersion: () => "test-taxonomy", retentionDays: 90, insertScreenshotCase }),
    readImage: async (imageId) => ok({ bytes: new TextEncoder().encode(imageId), contentType: "image/jpeg" }),
    identifyProductsInImage: (input) => identifyProductsInImage(input, { visual: null,
      readQrCodes: async ({ bytes }) => ok(photos.get(new TextDecoder().decode(bytes)) ?? []), }),
    loadReadingContext: createReadingContextLoader(clockNow),
    findMentionCandidates: (mentions) => products.findMentionCandidates(mentions),
    findProductsForReading: (productIds) => products.findProductsForReading(productIds),
    findTagVocabulary: () => products.findTagVocabulary(),
    catalogSearchReadiness: async () => ok("no_searchable_photos"),
    stages: stagesFromReader(noIntent),
    readChatMessage: null,
    createDeadline: (_budget, _meta, jobSignal) => jobSignal,
    withAbort,
    transaction: (_company, work) => withinTransaction(work),
    lockContact,
    ensureCustomerForContact: async (contactId) => { const ensured = await ensureCustomerForContact(contactId); return ensured.success ? ok({ customerId: ensured.data.customerId as CustomerId, buyer: chatOrderBuyerCopy(ensured.data.customer) }) : ensured; },
    findChatOrderTargetForUpdate: (chatId, closing) => findChatOrderTargetForUpdate(chatId, closing, findProductIdsOfVariants),
    allocateNumber: () => allocateOrderNumber(companyId),
    saveNewOrder: savePendingOrder,
    saveItemChanges: saveChatItemChanges,
    recordOrderMessage: recordProcessedMessage,
    findUnverdictedChanges,
    findChangeNoticeFacts,
    saveMessageChanges,
    newChangeId: () => randomUUID() as OrderItemChangeId,
    recordOutcome,
    newOrderId: () => randomUUID() as OrderId,
    newItemId: () => randomUUID() as OrderItemId,
    newPendingId: () => randomUUID() as ChatPendingId,
    clock: () => clockNow(),
    buildMessageTrace,
    saveMessageTrace: async () => ok(null),
    shadowReader: null,
    limits: { maxItemQuantity: 99 as PositiveInteger, pendingTtlMs: 7 * 86_400_000, maxReaderProducts: 24, maxReaderItems: 40, maxReaderTextChars: 2000,
      readingBudgetMs: 60_000, candidatesPerMention: 5, recentPhotoMinutes: 10, traceRetentionDays: 90, shadowWaitMs: 0, receptionRecentDays: 7, voucherSentBeforeDays: 7 },
    reception: receptionDependencies(),
    voucher: voucherDependencies(),
    findAutomaticIssueSince: orders.automaticIssue.findSince,
    saveInvoiceRequest,
    lockInvoiceRequestOrders,
    mentionsInvoice,
    ...over,
  };
}

const apply = (f: Fixture, messageId: ChatMessageId, over?: Partial<ApplyChatMessageDependencies>) =>
  withTenantIsolation(f.companyId, () => applyChatMessage({ companyId: f.companyId as CompanyId, messageId }, dependencies(f, { ...(shownVariants.has(messageId) ? seedingPhoto(shownVariants.get(messageId)!) : {}), ...over }), new AbortController().signal));
const inTenant = <T,>(f: Fixture, work: () => Promise<T>) => withTenantIsolation(f.companyId, async () => await work()); // Prisma queries are lazy: await inside the tenant scope
const chatOrders = (f: Fixture) => inTenant(f, () => prisma.order.findMany({ where: { chatId: f.chatId }, include: { items: true, buyer: true }, orderBy: { number: "asc" } }));
const quantities = (order: { items: { variantId: string; quantity: bigint }[] }) => Object.fromEntries(order.items.map((item) => [item.variantId, Number(item.quantity)]));
const kind = (result: Awaited<ReturnType<typeof apply>>) => result.success ? result.data.kind : result.error.code;

test("an incoming product photo creates an order for the contact's new customer linked to the chat and records its outcome", async () => {
  const f = await fixture();
  try {
    const messageId = await message(f, { shows: f.variantIds[0]! });
    expect(await apply(f, messageId)).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true, noticeDue: false } });
    const [order] = await chatOrders(f);
    const contact = await inTenant(f, () => prisma.contact.findUniqueOrThrow({ where: { id: f.contactId } }));
    expect(contact.customerId).not.toBeNull();
    expect(order).toMatchObject({ customerId: contact.customerId, chatId: f.chatId, sellerId: f.sellerId, buyer: { contactId: f.contactId, name: null, phone: null } });
    expect(quantities(order!)).toEqual({ [f.variantIds[0]!]: 1 });
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(1);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.findFirstOrThrow({ where: { messageId } }))).toMatchObject({ outcomes: [{ kind: "added", variantId: f.variantIds[0], quantity: 1 }], noticeSentAt: null });
  } finally { await f.cleanup(); }
});

async function giveContactCustomer(f: Fixture, data: { name: string | null; phone: string | null }) {
  const customerId = randomUUID();
  await inTenant(f, async () => {
    await prisma.customer.create({ data: { id: customerId, createdAt: new Date(), ...data } });
    await prisma.contact.update({ where: { id: f.contactId }, data: { customerId } });
  });
  return customerId;
}

test("a chat order created from a message copies the contact customer's name and phone into the buyer data", async () => {
  const f = await fixture();
  try {
    await giveContactCustomer(f, { name: "Carla Ríos", phone: "+51988111222" });
    expect(await apply(f, await message(f, { shows: f.variantIds[0]! }))).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true } });
    const [order] = await chatOrders(f);
    expect(order?.buyer).toMatchObject({ contactId: f.contactId, name: "Carla Ríos", phone: "+51988111222" });
  } finally { await f.cleanup(); }
});

test("renaming the customer after the chat order was created keeps the order's buyer name", async () => {
  const f = await fixture();
  try {
    const customerId = await giveContactCustomer(f, { name: "Carla Ríos", phone: "+51988111222" });
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    await inTenant(f, () => prisma.customer.update({ where: { id: customerId }, data: { name: "Carla R. Ríos" } }));
    await apply(f, await message(f, { shows: f.variantIds[1]! }));
    const [order] = await chatOrders(f);
    expect(order?.buyer).toMatchObject({ name: "Carla Ríos", phone: "+51988111222" });
  } finally { await f.cleanup(); }
});

test("a contact customer without a phone leaves the buyer data empty", async () => {
  const f = await fixture();
  try {
    await giveContactCustomer(f, { name: "Carla Ríos", phone: null });
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [order] = await chatOrders(f);
    expect(order?.buyer).toMatchObject({ contactId: f.contactId, name: null, phone: null });
  } finally { await f.cleanup(); }
});

test("a second photo adds to the open order and the same variant increments its quantity", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    expect(await apply(f, await message(f, { shows: f.variantIds[1]! }))).toMatchObject({ success: true, data: { kind: "applied", createdOrder: false } });
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const all = await chatOrders(f);
    expect(all).toHaveLength(1);
    expect(quantities(all[0]!)).toEqual({ [f.variantIds[0]!]: 2, [f.variantIds[1]!]: 1 });
    expect(Number(all[0]!.total)).toBe(40);
    expect(await inTenant(f, () => prisma.customer.count())).toBe(1);
  } finally { await f.cleanup(); }
});

test("a greeting creates no customer, no order and no order message but records its outcome", async () => {
  const f = await fixture();
  try {
    const messageId = await message(f, { text: "hola" });
    expect(await apply(f, messageId)).toMatchObject({ success: true, data: { kind: "applied", orderId: null, outcomes: [{ kind: "no_intent" }], noticeDue: false } });
    expect(await inTenant(f, () => prisma.customer.count())).toBe(0);
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(0);
    expect((await inTenant(f, () => prisma.contact.findUniqueOrThrow({ where: { id: f.contactId } }))).customerId).toBeNull();
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count({ where: { messageId } }))).toBe(1);
  } finally { await f.cleanup(); }
});

test("concurrent messages of one chat without an order create a single order and customer", async () => {
  const f = await fixture();
  try {
    const [a, b] = [await message(f, { shows: f.variantIds[0]! }), await message(f, { shows: f.variantIds[1]! })];
    const results = await Promise.all([apply(f, a), apply(f, b)]);
    expect(results.every((result) => result.success)).toBe(true);
    const all = await chatOrders(f);
    expect(all).toHaveLength(1);
    expect(quantities(all[0]!)).toEqual({ [f.variantIds[0]!]: 1, [f.variantIds[1]!]: 1 });
    expect(await inTenant(f, () => prisma.customer.count())).toBe(1);
  } finally { await f.cleanup(); }
});

test("applying the same message twice, in sequence or concurrently, changes the order once and records one outcome row", async () => {
  const f = await fixture();
  try {
    const sequential = await message(f, { shows: f.variantIds[0]! });
    expect(kind(await apply(f, sequential))).toBe("applied");
    expect(kind(await apply(f, sequential))).toBe("already_processed");
    const concurrent = await message(f, { shows: f.variantIds[1]! });
    const results = await Promise.all([apply(f, concurrent), apply(f, concurrent)]);
    expect(results.map(kind).sort()).toEqual(["already_processed", "applied"]);
    const all = await chatOrders(f);
    expect(all).toHaveLength(1);
    expect(quantities(all[0]!)).toEqual({ [f.variantIds[0]!]: 1, [f.variantIds[1]!]: 1 });
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(2);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count())).toBe(2);
  } finally { await f.cleanup(); }
});

/** Holds the order lock inside a transaction while the message waits on it, then applies `change` and commits. */
async function concurrentWithLockHolder(f: Fixture, orderId: string, messageId: ChatMessageId, change: () => Promise<unknown>) {
  let locked!: () => void;
  const hasLock = new Promise<void>((resolve) => { locked = resolve; });
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const holder = withTenantIsolation(f.companyId, () => withinTransaction(async () => {
    await withLockedForUpdate(f.companyId, Prisma.sql`SELECT id FROM "Order" WHERE id = ${orderId}::uuid`, () => ok(null));
    locked();
    await released;
    await change();
    return ok(null);
  }));
  await hasLock;
  const run = apply(f, messageId);
  let blocked = false;
  for (let attempt = 0; attempt < 100 && !blocked; attempt++) { // wait until the message waits for this order's row lock
    const [waiting] = await inTenant(f, () => prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE '%FROM "Order"%' AND query LIKE '%FOR UPDATE%'`);
    blocked = waiting!.n > 0;
    if (!blocked) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(blocked).toBe(true);
  release();
  await holder;
  return run;
}

test("a payment concurrent with a photo never adds items to a paid order", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [first] = await chatOrders(f);
    const result = await concurrentWithLockHolder(f, first!.id, await message(f, { shows: f.variantIds[1]! }), () => prisma.payment.create({ data: { id: randomUUID(), orderId: first!.id,
      status: "confirmed", amount: new Prisma.Decimal("10"), currency: "PEN", method: "digital_wallet",
      data: { confirmedAt: new Date().toISOString(), confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } } }));
    expect(result).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true, outcomes: [{ kind: "new_order_after_closed" }, { kind: "added" }], noticeDue: true } });
    const all = await chatOrders(f);
    expect(quantities(all[0]!)).toEqual({ [f.variantIds[0]!]: 1 });
    expect(quantities(all[1]!)).toEqual({ [f.variantIds[1]!]: 1 });
  } finally { await f.cleanup(); }
});

test("a cancellation concurrent with a photo puts the items in a new order without a notice", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [first] = await chatOrders(f);
    const result = await concurrentWithLockHolder(f, first!.id, await message(f, { shows: f.variantIds[1]! }), () => prisma.order.update({ where: { id: first!.id }, data: { cancelled: true, cancelledAt: new Date() } }));
    expect(result).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true, noticeDue: false } });
    const all = await chatOrders(f);
    expect(all[0]).toMatchObject({ cancelled: true });
    expect(quantities(all[0]!)).toEqual({ [f.variantIds[0]!]: 1 });
    expect(quantities(all[1]!)).toEqual({ [f.variantIds[1]!]: 1 });
  } finally { await f.cleanup(); }
});

test("a seller removed from the company fails with SELLER_UNAVAILABLE and writes nothing", async () => {
  const f = await fixture();
  try {
    const removed = randomUUID();
    await systemPrisma.user.create({ data: { id: removed, name: "Gone", email: `${removed}@example.test`, companyId: f.companyId, companyRole: "admin" } });
    const messageId = await message(f, { shows: f.variantIds[0]! }, { uploader: removed });
    await systemPrisma.user.delete({ where: { id: removed } });
    expect(await apply(f, messageId)).toMatchObject({ success: false, error: { code: "SELLER_UNAVAILABLE" } });
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await inTenant(f, () => prisma.customer.count())).toBe(0);
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(0);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count())).toBe(0);
    expect((await inTenant(f, () => prisma.contact.findUniqueOrThrow({ where: { id: f.contactId } }))).customerId).toBeNull();
  } finally { await f.cleanup(); }
});

test("a failure inside the transaction rolls back customer, order, items and message", async () => {
  const f = await fixture();
  try {
    const result = await apply(f, await message(f, { shows: f.variantIds[0]! }), {
      recordOutcome: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "boom" }) });
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await inTenant(f, () => prisma.order.count())).toBe(0);
    expect(await inTenant(f, () => prisma.orderItem.count())).toBe(0);
    expect(await inTenant(f, () => prisma.customer.count())).toBe(0);
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(0);
  } finally { await f.cleanup(); }
});

/** A visual search whose only candidate, and choice, is the product. */
function visualMatching(productId: ProductId): VisualSearch {
  const call = (step: "locate" | "choose") => ({ step, model: "test", usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0, durationMs: 1, attempts: 1 }) as never;
  const imageId = randomUUID() as ImageId;
  const image = { bytes: new Uint8Array([1]), contentType: "image/jpeg" };
  return {
    model: "openai/test" as never, companyId: () => "company", imageCandidates: 5, finalCandidates: 6, minConfidence: 0.8 as never, contextMessages: 6, contextChars: 300,
    hasIndexedProducts: async () => ok(true), cropPostPhoto: async () => null, cropImage: async () => ok(image), brightenDimPhoto: async () => null,
    locateProduct: async () => ok({ location: { kind: "located", box: { x: 0, y: 0, width: 1, height: 1 }, tags: [] }, notes: { seen: "Polo", askedValues: [], otherMatter: false }, call: call("locate") }),
    embedImage: async () => ok([0.1] as never), findMentionCandidates: async () => ok({ durationMs: 0, timedOut: false, mentions: [] }),
    findNearestProductImages: async () => ok([{ productId, imageId, position: 0, distance: 0.1 }]),
    findFirstPhotos: async () => ok(new Map([[productId, imageId]])), readImage: async () => ok(image),
    chooseProduct: async () => ok({ choice: { kind: "product", productId, confidence: 0.95 as never }, sameModels: [], call: call("choose") }),
  };
}

test("a photo of an old label of a product with sizes leaves the size pending", async () => {
  const f = await fixture();
  try {
    const [mBlack, lBlack] = [randomUUID(), randomUUID()];
    const polo = await inTenant(f, () => seedProduct({ name: "Polo básico", variants: [{ id: mBlack, attributes: { Talla: "M", Color: "Negro" }, salePrice: 30 }, { id: lBlack, attributes: { Talla: "L", Color: "Negro" }, salePrice: 30 }] }));
    // The label's QR holds the id of M / Negro: it must not choose the variant.
    const result = await apply(f, await message(f, { codes: [mBlack] }), { identifyProductsInImage: (input) => identifyProductsInImage(input, {
      readQrCodes: async () => ok([mBlack]), visual: visualMatching(polo.productId as ProductId) }) });
    expect(result).toMatchObject({ success: true, data: { kind: "applied" } });
    expect(await chatOrders(f)).toEqual([]);
    const stored = await inTenant(f, () => prisma.chatPendings.findUniqueOrThrow({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } } }));
    expect(stored.pendings).toMatchObject([{ subject: { productId: polo.productId } }]);
  } finally { await f.cleanup(); }
});

test("a product photo keeps the combination of the order item in option order after reading it back", async () => {
  const f = await fixture();
  try {
    // Talla is saved before Color: stored as jsonb the keys would come back alphabetically, as Color first.
    const variantId = randomUUID();
    await inTenant(f, () => seedProduct({ name: "Polo", variants: [{ id: variantId, qrCode: variantId, attributes: { Talla: "M", Color: "Negro" }, salePrice: 45 }] }));
    expect(await apply(f, await message(f, { shows: variantId }))).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true } });
    const [order] = await chatOrders(f);
    const [stored] = await inTenant(f, () => prisma.$queryRaw<{ attributes: string }[]>`SELECT "variantAttributes"::text AS attributes FROM "OrderItem" WHERE "orderId" = ${order!.id}::uuid`);
    expect(Object.entries(JSON.parse(stored!.attributes))).toEqual([["Talla", "M"], ["Color", "Negro"]]);
    const read = await inTenant(f, () => findOrderAggregate(order!.id as OrderId, f.companyId as CompanyId));
    expect(read.success && read.data?.items.map((item) => Object.entries(item.variantAttributes))).toEqual([[["Talla", "M"], ["Color", "Negro"]]]);
  } finally { await f.cleanup(); }
});

test("a variant deleted between the reading and the item insert fails as a retryable persistence error and writes nothing", async () => {
  const f = await fixture();
  try {
    const result = await apply(f, await message(f, { shows: f.variantIds[1]! }), { saveNewOrder: async (order, source) => {
      await prisma.warehouseStock.deleteMany({ where: { variantId: f.variantIds[1]! } });
      await prisma.productVariant.delete({ where: { id: f.variantIds[1]! } });
      return savePendingOrder(order, source);
    } });
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await inTenant(f, () => prisma.order.count())).toBe(0);
  } finally { await f.cleanup(); }
});

// ---- Pendings: the reader is faked with fixed answers; everything else is real. ----

/** What the scripted stages answer for a message: the intent, the extraction and, for a named product, its resolution. */
type Script = Readonly<{ intent: IntentReading; extraction?: readonly ExtractedRequest[]; resolutions?: readonly ProductResolution[];
  /** What the second reading of a reception answers; the first one's by default. */
  secondReading?: Reception }>;
/** A reader decides from the text of the message, which the stages receive in their input. */
type Reader = (text: string, input: ReadingInput) => Script;
const quote = (text: string) => ({ source: "current" as const, text });
const requests = (kind: "add" | "complete_pending" | "ready" | "change_variant", text: string): IntentReading =>
  ({ kind: "requests", requests: [{ id: "R1" as RequestRef, kind, quote: quote(text) }], language: "es", addresses: [] });
/** A value with no product, order line or pending to go with: the buyer is asked which product. */
const variantOnly = (values: Record<string, string>): Reader => (text) => ({ intent: requests("change_variant", text),
  extraction: [{ request: "R1" as RequestRef, kind: "change_variant", target: { kind: "none" }, values: valuesOf(values), quantity: null, price: null, changeVerb: null }] });
const valuesOf = (values: Record<string, string>) => Object.values(values).map((value) => ({ attributeWords: null, valueWords: quote(value) }));
const quantityOf = (quantity: number | null, text: string) => (quantity === null ? null : { value: quantity, mode: "set" as const, quote: quote(text) });
const stageCall = (stage: "intent" | "extraction" | "resolution" | "reception" | "handover", reading: "primary" | "confirming") =>
  ({ stage, reading, provider: "fake" as const, model: "fake", promptVersion: "v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 as const });
/** Scripted stages that answer what `reader` says for the text they are given; confirming reuses the primary answer. */
const stagesFromReader = (reader: Reader): ReaderStages => ({
  readIntent: async (input, reading) => ok({ value: reader(input.current.text, input).intent, call: stageCall("intent", reading) }),
  extractRequests: async (input, _intents, reading) => ok({ value: reader(input.current.text, input).extraction ?? [], call: stageCall("extraction", reading) }),
  chooseProducts: async (mentions, _candidates, reading) => ok({ value: (mentions[0] ? reader(mentions[0].words.text, null as never).resolutions : undefined) ?? [], call: stageCall("resolution", reading) }),
  confirmReception: async (input) => {
    const script = reader(input.current.text, input);
    return ok({ value: script.secondReading ?? script.intent.reception ?? "unsure", call: stageCall("reception", "confirming") });
  },
  readHandover: async () => ok({ value: { handsOver: "no", language: null, words: nothingTaken }, call: stageCall("handover", "primary") }),
  confirms: { intent: false, extraction: false, resolution: false, reception: false, handover: false },
});
const nothingTaken: TakenWords = { buyerName: null, recipientName: null, recipientPhone: null, phone: null, document: null, address: null,
  district: null, province: null, agency: null, method: null, methodWords: null };
const asReader = (reader: Reader): Partial<ApplyChatMessageDependencies> => ({ stages: stagesFromReader(reader) });
/** Adds the product the message names; the whole text is the quote, which is always in the message. */
const addProduct = (productId: string, values: Record<string, string> = {}, quantity: number | null = null): Reader => (text) => ({ intent: requests("add", text),
  extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "named", words: quote(text) }, values: valuesOf(values), quantity: quantityOf(quantity, text), price: null, changeVerb: null }],
  resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productId as ProductId, values: [] }] });
/** Completes the chat's first pending with the values given. */
const completeFirst = (values: Record<string, string>, quantity: number | null = null): Reader => (text) => ({ intent: requests("complete_pending", text),
  extraction: [{ request: "R1" as RequestRef, kind: "complete_pending", target: { kind: "pending", ref: "Q1" as never, named: null }, values: valuesOf(values), quantity: quantityOf(quantity, text), price: null, changeVerb: null }] });
const readyReader: Reader = (text) => ({ intent: requests("ready", text),
  extraction: [{ request: "R1" as RequestRef, kind: "ready", target: { kind: "none" }, values: [], quantity: null, price: null, changeVerb: null }] });
const noIntent: Reader = () => ({ intent: { kind: "no_intent", reason: "other", language: "es", addresses: [] } });
/** The search finds this product for every mention of the message. */
const mentionsOf = (productId: string) => ({ findMentionCandidates: async (mentions: readonly MentionQuery[]) => ok({ mentions: mentions.map(() => ({ productIds: [productId as ProductId], unavailableProductIds: [], matchCount: 1, tagMatchCount: 0, reasons: [], wordsSearched: 1 })), durationMs: 0, timedOut: false }) });

type Catalog = Awaited<ReturnType<typeof seedCatalog>>;

/** A polo with Talla (M, L) and Color (Negro, Blanco), and a cap with a single variant. */
async function seedCatalog(f: Fixture) {
  const polo = await inTenant(f, () => seedProduct({ name: "Polo básico", variants: ["M", "L"].flatMap((Talla) => ["Negro", "Blanco"].map((Color) => ({ attributes: { Talla, Color }, salePrice: 40 }))) }));
  const gorra = await inTenant(f, () => seedProduct({ name: "Gorra", variants: [{ salePrice: 25 }] }));
  return { polo, gorra };
}
const variantOf = (catalog: Catalog["polo"], talla: string, color: string) => catalog.variantIds[["M/Negro", "M/Blanco", "L/Negro", "L/Blanco"].indexOf(`${talla}/${color}`)]!;

/** Applies a text through the real use case at the simulated time with the reader given. */
async function say(f: Fixture, text: string, reader: Reader, over: Partial<ApplyChatMessageDependencies> = {}) {
  const messageId = await message(f, { text });
  const result = await apply(f, messageId, { ...asReader(reader), ...over });
  if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
  return { messageId, applied: result.data };
}
/** A photo identified as the product (visual match), read with all its variants. */
async function showProduct(f: Fixture, productId: string, reader: Reader = noIntent, caption: string | null = null) {
  const messageId = await message(f, { codes: [] });
  if (caption) await inTenant(f, () => prisma.chatMessage.update({ where: { id: messageId }, data: { caption } }));
  const result = await apply(f, messageId, { ...asReader(reader),
    identifyProductsInImage: async () => ok({ kind: "found", method: "visual", productId: productId as ProductId, confidence: 0.95 as never, candidates: 1, topDistance: 0, search: emptyPhotoSearch("found") }) });
  if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
  return { messageId, applied: result.data };
}
const outcomeKindsOf = (done: Awaited<ReturnType<typeof say>>) => done.applied.kind === "applied" ? done.applied.outcomes.map(({ kind }) => kind) : [done.applied.kind];
const noticeDue = (done: Awaited<ReturnType<typeof say>>) => done.applied.kind === "applied" && done.applied.noticeDue;
const storedPendings = (f: Fixture) => inTenant(f, () => prisma.chatPendings.findUnique({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } } }));
const pendingCount = async (f: Fixture) => { const row = await storedPendings(f); return row ? (row.pendings as unknown[]).length : 0; };
const itemsOf = async (f: Fixture) => (await chatOrders(f)).map((order) => order.items.map((item) => item.variantId).sort());
const addPayment = (f: Fixture, orderId: string, status: "confirmed" | "reported", paidAt: string) => inTenant(f, async () => {
  const id = randomUUID();
  await prisma.payment.create({ data: status === "confirmed"
    ? { id, orderId, status, amount: new Prisma.Decimal("10"), currency: "PEN", method: "digital_wallet", data: { confirmedAt: paidAt, confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }
    : { id, orderId, status, amount: null, currency: "PEN", method: null, data: { receiptImageId: randomUUID(), reportedAt: paidAt } } });
  return id;
});
/** Voids a payment; one that was only reported becomes a confirmed-from-report payment voided at the same time, as the use cases store it. */
const voidPayment = (f: Fixture, paymentId: string, voidedAt: string) => inTenant(f, async () => {
  const payment = await prisma.payment.findFirstOrThrow({ where: { id: paymentId } });
  const data = payment.data as { reportedAt?: string; receiptImageId?: string };
  const confirmation = payment.status === "reported"
    ? { confirmedAt: voidedAt, confirmedBy: { kind: "legacy" }, evidence: { kind: "buyer_report", report: { receiptImageId: data.receiptImageId, reportedAt: data.reportedAt } } }
    : payment.data;
  await prisma.payment.update({ where: { id: paymentId }, data: { status: "voided", amount: new Prisma.Decimal("10"), method: "digital_wallet", data: { ...(confirmation as object), voidedAt, voidedBy: "x" } } });
});

test("photo without size, then «en talla M», then «negro» creates the order with one item and one notice", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    const first = await showProduct(f, catalog.polo.productId);
    expect(outcomeKindsOf(first)).toEqual(["pending_created", "variant_missing"]);
    setNow("2026-10-01T10:05:00Z");
    const second = await say(f, "en talla M", completeFirst({ Talla: "M" }));
    setNow("2026-10-01T10:06:00Z");
    const third = await say(f, "negro", completeFirst({ Color: "Negro" }));
    expect([first, second, third].map(noticeDue)).toEqual([true, false, false]);
    expect(await itemsOf(f)).toEqual([[variantOf(catalog.polo, "M", "Negro")]]);
    expect(outcomeKindsOf(third)).toContain("pending_completed");
    expect(await pendingCount(f)).toBe(0);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

test("a pending of an order closed by a reported payment ends and never reaches a new order, also after the payment is voided", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [order] = await chatOrders(f);
    setNow("2026-10-01T10:05:00Z");
    await showProduct(f, catalog.polo.productId);
    expect(await pendingCount(f)).toBe(1);
    const paymentId = await addPayment(f, order!.id, "reported", "2026-10-01T10:10:00.000Z");
    setNow("2026-10-01T10:20:00Z");
    const late = await say(f, "en talla M", variantOnly({ Talla: "M" }));
    expect(outcomeKindsOf(late)).toEqual(["pending_ended", "order_closed"]);
    expect(await pendingCount(f)).toBe(0);
    await voidPayment(f, paymentId, "2026-10-01T10:30:00.000Z");
    setNow("2026-10-01T10:40:00Z");
    expect(outcomeKindsOf(await say(f, "en talla M", variantOnly({ Talla: "M" })))).toEqual(["reader_doubt"]);
    expect(await chatOrders(f)).toHaveLength(1);
  } finally { await f.cleanup(); }
});

test("a pending voided out of its order never reaches the order that reopens, even before any message", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [order] = await chatOrders(f);
    setNow("2026-10-01T10:05:00Z");
    await showProduct(f, catalog.polo.productId);
    const paymentId = await addPayment(f, order!.id, "reported", "2026-10-01T10:10:00.000Z");
    await voidPayment(f, paymentId, "2026-10-01T10:30:00.000Z");
    setNow("2026-10-01T10:40:00Z");
    const done = await say(f, "negro M", (text, input) => (input.pendings.length ? completeFirst({ Talla: "M", Color: "Negro" }) : variantOnly({ Talla: "M" }))(text, input));
    expect(outcomeKindsOf(done)).toEqual(["pending_ended", "reader_doubt"]);
    expect(await itemsOf(f)).toEqual([[f.variantIds[0]!]]);
  } finally { await f.cleanup(); }
});

test("an orderless pending joins the order another message creates and ends when that order closes", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await say(f, "un polo", addProduct(catalog.polo.productId), mentionsOf(catalog.polo.productId));
    expect(await pendingCount(f)).toBe(1);
    setNow("2026-10-01T10:05:00Z");
    await say(f, "y una gorra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
    const [order] = await chatOrders(f);
    expect(order!.items.map((item) => item.variantId)).toEqual(catalog.gorra.variantIds);
    expect((await storedPendings(f))!.pendings).toMatchObject([{ order: { orderId: order!.id, attachedAt: "2026-10-01T10:05:00.000Z" } }]);
    await addPayment(f, order!.id, "reported", "2026-10-01T10:10:00.000Z");
    setNow("2026-10-01T10:20:00Z");
    const late = await say(f, "en M", variantOnly({ Talla: "M" }));
    expect(outcomeKindsOf(late)).toEqual(["pending_ended", "order_closed"]);
    expect(await chatOrders(f)).toHaveLength(1);
  } finally { await f.cleanup(); }
});

test("a pending without order expires after eight days and a partial completion on day six restarts the count", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const withPolo = mentionsOf(catalog.polo.productId);
    setNow("2026-10-01T10:00:00Z");
    await say(f, "dos polos", addProduct(catalog.polo.productId, {}, 2), withPolo);
    setNow("2026-10-07T10:00:00Z");
    const partial = await say(f, "uno en M", completeFirst({ Talla: "M" }, 1));
    expect(outcomeKindsOf(partial)).toContain("pending_split");
    setNow("2026-10-09T10:00:00Z");
    expect(outcomeKindsOf(await say(f, "hola", noIntent))).toEqual(["no_intent"]);
    expect(await pendingCount(f)).toBe(2);
    setNow("2026-10-15T10:00:00Z");
    expect(outcomeKindsOf(await say(f, "hola", noIntent))).toEqual(["pending_ended", "pending_ended", "no_intent"]);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

/** An order paid by `parts` confirmed payments on day 1, with a polo pending drafted on day 2. */
async function paidOrderWithPolo(f: Fixture, catalog: Catalog, parts: number) {
  setNow("2026-10-01T10:00:00Z");
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  const [order] = await chatOrders(f);
  const payments: string[] = [];
  for (let part = 0; part < parts; part += 1) payments.push(await addPayment(f, order!.id, "confirmed", `2026-10-01T11:0${part}:00.000Z`));
  setNow("2026-10-02T10:00:00Z");
  await showProduct(f, catalog.polo.productId);
  expect(await pendingCount(f)).toBe(1);
  return { order: order!, payments };
}

test("a pending without order joins an order reopened by a voided payment", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const { order, payments } = await paidOrderWithPolo(f, catalog, 1);
    await voidPayment(f, payments[0]!, "2026-10-03T10:00:00.000Z");
    setNow("2026-10-04T10:00:00Z");
    const done = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(outcomeKindsOf(done)).toContain("pending_completed");
    expect(await chatOrders(f)).toHaveLength(1);
    expect((await itemsOf(f))[0]).toContain(variantOf(catalog.polo, "M", "Negro"));
    expect(done.applied.kind === "applied" && done.applied.orderId).toBe(order.id);
  } finally { await f.cleanup(); }
});

test("a pending joins an order paid in two parts only when its second payment is voided, and completes into it nine days later", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const { order, payments } = await paidOrderWithPolo(f, catalog, 2);
    await voidPayment(f, payments[0]!, "2026-10-03T10:00:00.000Z");
    await voidPayment(f, payments[1]!, "2026-10-04T10:00:00.000Z");
    setNow("2026-10-11T10:00:00Z");
    const done = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(outcomeKindsOf(done)).toContain("pending_completed");
    expect(await chatOrders(f)).toHaveLength(1);
    expect(done.applied.kind === "applied" && done.applied.orderId).toBe(order.id);
  } finally { await f.cleanup(); }
});

test("a pending stays without order when a void leaves another payment confirmed, and goes into a new order", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const { order, payments } = await paidOrderWithPolo(f, catalog, 2);
    await voidPayment(f, payments[0]!, "2026-10-03T10:00:00.000Z");
    setNow("2026-10-05T10:00:00Z");
    const done = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(outcomeKindsOf(done)).toContain("pending_completed");
    const orders = await chatOrders(f);
    expect(orders).toHaveLength(2);
    expect(orders[0]!.id).toBe(order.id);
    expect(orders[1]!.items.map((item) => item.variantId)).toEqual([variantOf(catalog.polo, "M", "Negro")]);
  } finally { await f.cleanup(); }
});

test("two orderless pendings follow the two different orders reopened after each and end with them", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const withPolo = mentionsOf(catalog.polo.productId);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [first] = await chatOrders(f);
    const paidFirst = await addPayment(f, first!.id, "confirmed", "2026-10-01T10:30:00.000Z");
    setNow("2026-10-01T11:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[1]! }));
    const [, second] = await chatOrders(f);
    const paidSecond = await addPayment(f, second!.id, "confirmed", "2026-10-01T11:30:00.000Z");
    setNow("2026-10-02T10:00:00Z");
    await say(f, "un polo", addProduct(catalog.polo.productId), withPolo);
    await voidPayment(f, paidFirst, "2026-10-03T10:00:00.000Z");
    await addPayment(f, first!.id, "reported", "2026-10-03T10:30:00.000Z");
    setNow("2026-10-03T12:00:00Z");
    const secondPending = await showProduct(f, catalog.polo.productId);
    expect(outcomeKindsOf(secondPending)).toEqual(["pending_ended", "pending_created", "variant_missing"]); // the first one joined the reopened first order and its payment ended it
    await voidPayment(f, paidSecond, "2026-10-04T10:00:00.000Z");
    await addPayment(f, second!.id, "reported", "2026-10-04T10:30:00.000Z");
    setNow("2026-10-05T10:00:00Z");
    const late = await say(f, "en M", (text, input) => (input.pendings.length ? completeFirst({ Talla: "M" }) : variantOnly({ Talla: "M" }))(text, input));
    expect(outcomeKindsOf(late)).toEqual(["pending_ended", "order_closed"]);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

test("a gorra photo whose caption names the pending polo adds both items with no notice", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:05:00Z");
    const caption = "y el polo negro M";
    const done = await showProduct(f, catalog.gorra.productId, () => ({ intent: { kind: "requests", language: "es", addresses: [], requests: [
        { id: "R1" as RequestRef, kind: "add", quote: quote("y") }, { id: "R2" as RequestRef, kind: "complete_pending", quote: quote("el polo negro M") }] },
      extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "photo_same_message" }, values: [], quantity: null, price: null, changeVerb: null },
        { request: "R2" as RequestRef, kind: "complete_pending", target: { kind: "pending", ref: "Q1" as never, named: quote("el polo") }, values: valuesOf({ Talla: "M", Color: "negro" }), quantity: null, price: null, changeVerb: null }] }), caption);
    expect(caption).toContain("polo");
    expect(noticeDue(done)).toBe(false);
    expect(await itemsOf(f)).toEqual([[catalog.gorra.variantIds[0]!, variantOf(catalog.polo, "M", "Negro")].sort()]);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

test("ready with a pending, then completion sends ready", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:10:00Z");
    const ready = await say(f, "listo", readyReader);
    expect(outcomeKindsOf(ready)).toEqual(["ready_with_pendings"]);
    expect(noticeDue(ready)).toBe(true);
    setNow("2026-10-01T10:15:00Z");
    const completed = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(outcomeKindsOf(completed)).toEqual(expect.arrayContaining(["pending_completed", "ready"]));
    expect(noticeDue(completed)).toBe(true);
  } finally { await f.cleanup(); }
});

test("the same completing message delivered twice adds one item", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:05:00Z");
    const first = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    const again = await apply(f, first.messageId, asReader(completeFirst({ Talla: "M", Color: "Negro" })));
    expect(again).toMatchObject({ success: true, data: { kind: "already_processed" } });
    const [order] = await chatOrders(f);
    expect(order!.items.map((item) => Number(item.quantity))).toEqual([1]);
  } finally { await f.cleanup(); }
});

test("a deactivated product's pending ends with product not available", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await showProduct(f, catalog.polo.productId);
    await inTenant(f, () => prisma.productVariant.updateMany({ where: { productId: catalog.polo.productId }, data: { status: "inactive" } }));
    setNow("2026-10-01T10:05:00Z");
    const done = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(outcomeKindsOf(done)).toEqual(["pending_ended", "product_not_available"]);
    expect(noticeDue(done)).toBe(true);
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

test("eleven pendings end the first silently", async () => {
  const f = await fixture();
  try {
    const seeded = await Promise.all(Array.from({ length: 11 }, (_, n) => inTenant(f, () => seedProduct({ name: `Producto ${n}`, variants: [{ attributes: { Talla: "M" }, salePrice: 10 }, { attributes: { Talla: "L" }, salePrice: 10 }] }))));
    let last: Awaited<ReturnType<typeof say>> | null = null;
    for (const [n, product] of seeded.entries()) {
      setNow(`2026-10-01T10:${String(n).padStart(2, "0")}:00Z`);
      last = await say(f, `quiero producto ${n}`, addProduct(product.productId), mentionsOf(product.productId));
    }
    expect(await pendingCount(f)).toBe(10);
    expect(outcomeKindsOf(last!)).toEqual(["pending_created", "variant_missing", "pending_ended"]);
    const ids = ((await storedPendings(f))!.pendings as Array<{ subject: { productId: string } }>).map((pending) => pending.subject.productId);
    expect(ids).not.toContain(seeded[0]!.productId);
    expect(ids).toContain(seeded[10]!.productId);
  } finally { await f.cleanup(); }
});

test("two concurrent runs of one message write one item and one outcome", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:05:00Z");
    const messageId = await message(f, { text: "negro M" });
    const over = asReader(completeFirst({ Talla: "M", Color: "Negro" }));
    const results = await Promise.all([apply(f, messageId, over), apply(f, messageId, over)]);
    expect(results.map(kind).sort()).toEqual(["already_processed", "applied"]);
    const [order] = await chatOrders(f);
    expect(order!.items.map((item) => Number(item.quantity))).toEqual([1]);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count({ where: { messageId } }))).toBe(1);
  } finally { await f.cleanup(); }
});

const changesOf = (f: Fixture) => inTenant(f, () => prisma.orderItemChange.findMany({ orderBy: { seq: "asc" } }));
const access = (f: Fixture) => ({ companyId: f.companyId as CompanyId, userId: f.sellerId as UserId, userName: "Seller", discountAuthority: "unlimited" as const });
const undo = (f: Fixture, orderId: string, messageId: string) => inTenant(f, () => orders.undoMessage({ orderId: orderId as OrderId, sourceId: messageId as ChatMessageId }, access(f)));

test("the message transaction writes order lines, pendings, outcome, order message and changes together or not at all", async () => {
  const f = await fixture();
  try {
    const failing = await message(f, { shows: f.variantIds[0]! });
    const rolledBack = await apply(f, failing, { saveMessageChanges: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(rolledBack.success).toBe(false);
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await inTenant(f, () => prisma.orderMessage.count())).toBe(0);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count())).toBe(0);
    expect(await changesOf(f)).toHaveLength(0);

    expect(await apply(f, failing)).toMatchObject({ success: true, data: { kind: "applied", createdOrder: true } });
    const [order] = await chatOrders(f);
    expect(await changesOf(f)).toMatchObject([{ orderId: order!.id, messageId: failing, seq: 1, position: 0, kind: "added", decision: "applied", verdict: null, itemId: order!.items[0]!.id }]);
    expect(await inTenant(f, () => prisma.orderMessage.count({ where: { messageId: failing } }))).toBe(1);
  } finally { await f.cleanup(); }
});

test("change rows of one company are invisible to another company", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    await apply(a, await message(a, { shows: a.variantIds[0]! }));
    expect(await changesOf(a)).toHaveLength(1);
    expect(await changesOf(b)).toHaveLength(0);
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("undo restores lines and the touched pendings and records the undone verdict in one transaction", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const second = await message(f, { shows: f.variantIds[1]! });
    await apply(f, second);
    const [order] = await chatOrders(f);
    expect(Object.keys(quantities(order!))).toHaveLength(2);

    const undone = await undo(f, order!.id, second);
    expect(undone).toMatchObject({ success: true, data: { undone: true, changeCount: 1 } });
    expect(quantities((await chatOrders(f))[0]!)).toEqual({ [f.variantIds[0]!]: 1 });
    expect((await changesOf(f)).map((change) => [change.messageId === second, change.verdict])).toEqual([[false, null], [true, "undone"]]);
    expect(await inTenant(f, () => prisma.orderMessage.findFirstOrThrow({ where: { messageId: second } }))).toMatchObject({ undoneById: f.sellerId });
    expect((await inTenant(f, () => prisma.order.findUniqueOrThrow({ where: { id: order!.id } }))).sellerActedAt).not.toBeNull();

    expect(await undo(f, order!.id, second)).toMatchObject({ success: true, data: { undone: false } });
    expect(await undo(f, order!.id, randomUUID())).toMatchObject({ success: false, error: { code: "MESSAGE_CHANGES_NOT_FOUND" } });
  } finally { await f.cleanup(); }
});

/** Waits until `count` backends wait for an order row lock. */
async function waitForOrderLockWaiters(f: Fixture, count: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [waiting] = await inTenant(f, () => prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE '%FROM "Order"%' AND query LIKE '%FOR UPDATE%'`);
    if (waiting!.n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Fewer than ${count} backends waited for the order lock`);
}

test("a message waiting on the order lock applies after an undo and reads the undone order", () => withOrderTableGate("shared", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const second = await message(f, { shows: f.variantIds[1]! });
    await apply(f, second);
    const [order] = await chatOrders(f);
    const third = await message(f, { shows: f.variantIds[1]! });

    // A holder keeps the order lock so that the undo, then the message, are both seen waiting and queue in that order.
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => { locked = resolve; });
    const holder = withTenantIsolation(f.companyId, () => withinTransaction(async () => {
      await withLockedForUpdate(f.companyId, Prisma.sql`SELECT id FROM "Order" WHERE id = ${order!.id}::uuid`, () => ok(null));
      locked();
      await released;
      return ok(null);
    }));
    await hasLock;
    const undoing = undo(f, order!.id, second);
    await waitForOrderLockWaiters(f, 1);
    const waiting = apply(f, third);
    await waitForOrderLockWaiters(f, 2);
    release();
    await holder;
    expect(await undoing).toMatchObject({ success: true, data: { undone: true } });
    expect(await waiting).toMatchObject({ success: true, data: { kind: "applied", createdOrder: false } });
    expect(quantities((await chatOrders(f))[0]!)).toEqual({ [f.variantIds[0]!]: 1, [f.variantIds[1]!]: 1 });
    expect((await changesOf(f)).map((change) => change.seq)).toEqual([1, 2, 3]);
  } finally { await f.cleanup(); }
}));

test("undo restores the pending a message completed, with its earlier last change, and a repeat changes nothing", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    await showProduct(f, catalog.polo.productId);
    const pendingBefore = (await storedPendings(f))!.pendings;
    expect(pendingBefore as unknown[]).toHaveLength(1);
    setNow("2026-10-01T10:10:00Z");
    const completing = await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    expect(await pendingCount(f)).toBe(0);
    const [order] = await chatOrders(f);
    expect(order!.items).toHaveLength(2);

    expect(await undo(f, order!.id, completing.messageId)).toMatchObject({ success: true, data: { undone: true, pendingsRestored: 1 } });
    expect((await storedPendings(f))!.pendings).toEqual(pendingBefore);
    expect(Object.keys(quantities((await chatOrders(f))[0]!))).toEqual([f.variantIds[0]!]);

    expect(await undo(f, order!.id, completing.messageId)).toMatchObject({ success: true, data: { undone: false } });
    expect((await storedPendings(f))!.pendings).toEqual(pendingBefore);
  } finally { await f.cleanup(); }
});

test("an earlier undo is refused while a later message holds the line and is available again once that message is undone", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const earlier = await message(f, { shows: f.variantIds[1]! });
    await apply(f, earlier);
    const later = await message(f, { shows: f.variantIds[1]! });
    await apply(f, later);
    const [order] = await chatOrders(f);
    expect(quantities(order!)[f.variantIds[1]!]).toBe(2);

    expect(await undo(f, order!.id, earlier)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "later_change" } });
    expect(await undo(f, order!.id, later)).toMatchObject({ success: true, data: { undone: true } });
    expect(await undo(f, order!.id, earlier)).toMatchObject({ success: true, data: { undone: true } });
    expect(quantities((await chatOrders(f))[0]!)).toEqual({ [f.variantIds[0]!]: 1 });
  } finally { await f.cleanup(); }
});

test("an edit sets the verdict of the edited items' changes, clears their marks and records sellerActedAt", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    await apply(f, await message(f, { shows: f.variantIds[1]! }));
    const [order] = await chatOrders(f);
    const loaded = await inTenant(f, () => orders.getAggregate(order!.id as OrderId, access(f)));
    if (!loaded.success) throw new Error(loaded.error.message);
    const keptItem = order!.items.find((item) => item.variantId === f.variantIds[0])!;
    const removedItem = order!.items.find((item) => item.variantId === f.variantIds[1])!;
    const edited = await inTenant(f, () => orders.edit({ orderId: order!.id as OrderId,
      items: { base: orders.revisions(loaded.data).items, lines: [{ variantId: f.variantIds[0] as VariantId, quantity: 3 as OrderLineQuantity }] } }, access(f)));
    expect(edited.success).toBe(true);
    const verdicts = Object.fromEntries((await changesOf(f)).map((change) => [change.itemId, change.verdict]));
    expect(verdicts[removedItem.id]).toBe("removed");
    expect(verdicts[keptItem.id]).toBe("quantity_changed");
    expect((await inTenant(f, () => prisma.order.findUniqueOrThrow({ where: { id: order!.id } }))).sellerActedAt).not.toBeNull();
  } finally { await f.cleanup(); }
});

const hideProduct = (f: Fixture, productId: string, hidden = true) => inTenant(f, () => prisma.product.update({ where: { id: productId }, data: { hidden } }));
const outcomesOf = (messageId: string, f: Fixture) => inTenant(f, () => prisma.chatMessageOutcome.findFirstOrThrow({ where: { messageId } })).then((row) => row.outcomes);
const unoMas: Reader = (text) => ({ intent: { kind: "requests", requests: [{ id: "R1" as RequestRef, kind: "change_quantity", quote: quote(text) }], language: "es", addresses: [] },
  extraction: [{ request: "R1" as RequestRef, kind: "change_quantity", target: { kind: "context", basis: "only_item", ref: "I1" as never }, values: [], quantity: { value: 1, mode: "add", quote: quote(text) }, price: null, changeVerb: null }] });

test("a chat message changes the items of an order with a live sale document once its payment was voided: the sale document does not close the order", async () => {
  const f = await fixture();
  try {
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [order] = await chatOrders(f);
    const paymentId = await addPayment(f, order!.id, "confirmed", "2026-10-01T10:10:00.000Z");
    await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: { taxSubmissionLock: { saleDocumentId: randomUUID(), status: "issued" } } }));
    await voidPayment(f, paymentId, "2026-10-01T10:30:00.000Z");
    setNow("2026-10-01T10:40:00Z");
    const done = await say(f, "uno más", unoMas);
    expect(outcomeKindsOf(done)).not.toContain("order_closed");
    const orders = await chatOrders(f);
    expect(orders).toHaveLength(1);
    expect(quantities(orders[0]!)).toEqual({ [f.variantIds[0]!]: 2 });
    expect(orders[0]!.taxSubmissionLock).toMatchObject({ status: "issued" });
  } finally { await f.cleanup(); }
});

test("a buyer cannot raise a hidden item by message", async () => {
  const f = await fixture();
  try {
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    await hideProduct(f, f.productId);
    const done = await say(f, "uno más", unoMas);
    expect(outcomeKindsOf(done)).toEqual(["product_not_available"]);
    expect(noticeDue(done)).toBe(true);
    expect(await outcomesOf(done.messageId, f)).toEqual([{ kind: "product_not_available", productId: f.productId, reason: "hidden" }]);
    const [order] = await chatOrders(f);
    expect(quantities(order!)).toEqual({ [f.variantIds[0]!]: 1 });
  } finally { await f.cleanup(); }
});


// ---- Volume prices: a polo with 10.00 and 8.00 from 10 units. ----

async function seedTiered(f: Fixture) {
  return inTenant(f, () => seedProduct({ name: "Polo por volumen", variants: [{ attributes: { Talla: "M" }, salePrice: 10, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }, { attributes: { Talla: "L" }, salePrice: 10 }]
    .map((variant) => ({ ...variant, qrCode: randomUUID() })), options: [{ name: "Talla", values: ["M", "L"] }] }));
}
/** Adds the polo in the size given, resolved by the reading's own values. */
const addSized = (productId: string, talla: string, quantity: number): Reader => (text, input) => ({ ...addProduct(productId, { Talla: talla }, quantity)(text, input),
  resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productId as ProductId, values: [{ attribute: "Talla", value: talla, quote: quote(talla) }] }] });
const setQuantity = (quantity: number): Reader => (text) => ({ intent: { kind: "requests", requests: [{ id: "R1" as RequestRef, kind: "change_quantity", quote: quote(text) }], language: "es", addresses: [] },
  extraction: [{ request: "R1" as RequestRef, kind: "change_quantity", target: { kind: "context", basis: "only_item", ref: "I1" as never }, values: [], quantity: { value: quantity, mode: "set", quote: quote(text) }, price: null, changeVerb: null }] });
const storedLines = async (f: Fixture) => (await chatOrders(f)).flatMap((order) => order.items.map((item) => [Number(item.quantity), Number(item.unitPrice), Number(item.subtotal)]));
const statementsOf = async (work: () => Promise<unknown>) => {
  const pg = await import("pg");
  const original = pg.Client.prototype.query;
  const statements: string[] = [];
  const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "";
    if (!/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET TRANSACTION)/i.test(text)) statements.push(text);
    return (original as (...rest: unknown[]) => unknown).apply(this, args);
  } as never);
  try { await work(); } finally { spy.mockRestore(); }
  return statements;
};

test("«ponme 12 polos M» creates the line at 8.00 and 96.00", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    const done = await say(f, "ponme 12 polos M", addSized(polo.productId, "M", 12), mentionsOf(polo.productId));
    expect(done.applied).toMatchObject({ kind: "applied", repricedLines: 1 });
    expect(await storedLines(f)).toEqual([[12, 8, 96]]);
    expect(Number((await chatOrders(f))[0]!.total)).toBe(96);
  } finally { await f.cleanup(); }
});

test("«¿qué talla?» answered «M» completes the pending of 12 at 8.00", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    const asked = await say(f, "ponme 12 polos", addProduct(polo.productId, {}, 12), mentionsOf(polo.productId));
    expect(outcomeKindsOf(asked)).toContain("pending_created");
    await say(f, "M", completeFirst({ Talla: "M" }));
    expect(await storedLines(f)).toEqual([[12, 8, 96]]);
  } finally { await f.cleanup(); }
});

test("a buyer raising an item from 3 to 10 by message stores 8.00 and undoing that message restores 3 × 10.00 with the stored totals check passing", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    await say(f, "ponme 3 polos M", addSized(polo.productId, "M", 3), mentionsOf(polo.productId));
    expect(await storedLines(f)).toEqual([[3, 10, 30]]);
    const raised = await say(f, "que sean 10", setQuantity(10));
    expect(await storedLines(f)).toEqual([[10, 8, 80]]);

    const [order] = await chatOrders(f);
    expect(await undo(f, order!.id, raised.messageId)).toMatchObject({ success: true, data: { undone: true } });
    expect(await storedLines(f)).toEqual([[3, 10, 30]]);
    const read = await inTenant(f, () => findOrderAggregate(order!.id as OrderId, f.companyId as CompanyId));
    expect(read.success).toBe(true);
    expect(read.success && read.data?.total).toEqual({ amount: 30, currency: "PEN" });
  } finally { await f.cleanup(); }
});

test("a message asking for 100 reports the quantity limit and changes nothing", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    await say(f, "ponme 3 polos M", addSized(polo.productId, "M", 3), mentionsOf(polo.productId));
    const done = await say(f, "que sean 100", setQuantity(100));
    expect(outcomeKindsOf(done)).toEqual(["quantity_above_limit"]);
    expect(await storedLines(f)).toEqual([[3, 10, 30]]);
  } finally { await f.cleanup(); }
});

test("applying a message that adds one line issues exactly one volume prices statement and a message that changes no quantity issues none", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    const adding = await message(f, { text: "ponme 12 polos M" });
    const added = await statementsOf(() => apply(f, adding, { ...asReader(addSized(polo.productId, "M", 12)), ...mentionsOf(polo.productId) }));
    expect(added.filter((text) => text.includes("ProductVariantVolumePrice"))).toHaveLength(1);

    const greeting = await message(f, { text: "hola" });
    const none = await statementsOf(() => apply(f, greeting, asReader(noIntent)));
    expect(none.filter((text) => text.includes("ProductVariantVolumePrice"))).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a new line whose variant vanished before the lock is retryable and writes nothing", async () => {
  const f = await fixture();
  try {
    const polo = await seedTiered(f);
    const result = await apply(f, await message(f, { text: "ponme 12 polos M" }), { ...asReader(addSized(polo.productId, "M", 12)), ...mentionsOf(polo.productId),
      findVariantPricing: async () => ok(new Map()) });
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count())).toBe(0);
  } finally { await f.cleanup(); }
});

test("«quiero la chompa» adds the only product its tags reach as a plain item, and the trace says it came by tags alone", async () => {
  const f = await fixture();
  try {
    const sweater = await inTenant(f, () => seedProduct({ name: "Suéter tejido", variants: [{ salePrice: 95 }] }));
    // The tagger's result for a knitted sweater: the category and its ancestors below the vertical.
    const sweaters = ["aa-1", "aa-1-13", "aa-1-13-12"];
    await inTenant(f, async () => {
      await prisma.productTagging.create({ data: { productId: sweater.productId, taxonomyVersion: loadTaxonomy().version, outcome: "tagged", categoryId: "aa-1-13-12", sourceHash: "test", taggedAt: new Date() } });
      await prisma.productTag.createMany({ data: sweaters.map((taxonomyId) => ({ productId: sweater.productId, taxonomyId, kind: "category" as const })) });
    });
    const traces: MessageTrace[] = [];
    const text = "quiero la chompa";
    const stages: ReaderStages = {
      readIntent: async (_input, reading) => ok({ value: requests("add", text), call: stageCall("intent", reading) }),
      confirmReception: async () => ok({ value: "unsure" as const, call: stageCall("reception", "confirming") }),
      // The fake extraction maps «chompa» to the sweaters tag of the vocabulary it was shown.
      extractRequests: async (input, _intents, reading) => {
        const tag = input.tagVocabulary?.find(({ id }) => id === "aa-1-13-12");
        return ok({ value: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "named", words: quote("la chompa") }, values: [], quantity: null, price: null, changeVerb: null, tags: tag ? [tag.id] : [] }], call: stageCall("extraction", reading) });
      },
      readHandover: async () => ok({ value: { handsOver: "no", language: null, words: nothingTaken }, call: stageCall("handover", "primary") }),
      chooseProducts: async (mentions, _candidates, reading) => ok({ value: mentions.map(({ request, candidateIds }) => ({ request, kind: "chosen" as const, productId: candidateIds![0]!, values: [] })), call: stageCall("resolution", reading) }),
      confirms: { intent: false, extraction: false, resolution: false, reception: false, handover: false },
    };
    const done = await say(f, text, () => ({ intent: requests("add", text) }), { stages, saveMessageTrace: async (trace) => { traces.push(trace); return ok(null); } });

    expect(outcomeKindsOf(done)).toEqual(["added"]);
    expect(await itemsOf(f)).toEqual([[sweater.variantIds[0]]]);
    const resolution = traces[0]!.stages.find(({ call }) => call.stage === "resolution");
    expect(resolution?.input.candidateReasons).toEqual([{ productId: sweater.productId, nameScore: null, tagIds: ["aa-1-13-12"] }]);
    expect(traces[0]!.stages.find(({ call }) => call.stage === "extraction")?.output).toMatchObject({ requests: [{ tags: ["aa-1-13-12"] }] });
  } finally { await f.cleanup(); }
});

test("completing a screenshot doubt pending by a later message records the resolved product on its case", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    const photoId = await message(f, { codes: [] });
    const reading = { location: { kind: "located", box: { x: 0, y: 0, width: 1, height: 1 }, tags: [] }, candidates: [], choice: { kind: "between", productIds: [catalog.polo.productId, catalog.gorra.productId] }, calls: [], durationMs: 20 } as never;
    const doubt = await apply(f, photoId, { identifyProductsInImage: async () => ok({ kind: "between", productIds: [catalog.polo.productId as ProductId, catalog.gorra.productId as ProductId], reading, search: emptyPhotoSearch("between") }) });
    expect(doubt.success && doubt.data.kind === "applied" && doubt.data.photoCase?.pendingId).toBeTruthy();
    const before = await inTenant(f, () => prisma.screenshotCase.findFirstOrThrow({ where: { messageId: photoId } }));
    expect(before).toMatchObject({ decision: "between", resolvedProductId: null, pendingId: expect.any(String) });
    setNow("2026-10-01T10:05:00Z");
    const answer = await say(f, "el polo negro M", () => ({ intent: requests("complete_pending", "el polo negro M"),
      extraction: [{ request: "R1" as RequestRef, kind: "complete_pending", target: { kind: "pending", ref: "Q1" as never, named: quote("el polo") }, values: valuesOf({ Talla: "M", Color: "negro" }), quantity: null, price: null, changeVerb: null }],
      resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: catalog.polo.productId as ProductId, values: [] }] }), mentionsOf(catalog.polo.productId));
    expect(outcomeKindsOf(answer)).toContain("pending_completed");
    expect(await inTenant(f, () => prisma.screenshotCase.findFirstOrThrow({ where: { messageId: photoId } }))).toMatchObject({ resolvedProductId: catalog.polo.productId });
  } finally { await f.cleanup(); }
});

test("an edit that adds one product after an undo fills the right product of the corrected case", async () => {
  const f = await fixture();
  try {
    const modelo015 = await inTenant(f, () => seedProduct({ name: "Modelo 015", variants: [{ salePrice: 25 }] }));
    const modelo022 = await inTenant(f, () => seedProduct({ name: "Modelo 022", variants: [{ salePrice: 30 }] }));
    // The first photo's message opens the order, so it keeps a line after the screenshot's message is undone.
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    const photoId = await message(f, { codes: [] });
    const reading = { location: { kind: "located", box: { x: 0, y: 0, width: 1, height: 1 }, tags: [] }, candidates: [], choice: { kind: "product", productId: modelo015.productId, confidence: 0.9 }, calls: [], durationMs: 20 } as never;
    const picked = await apply(f, photoId, { identifyProductsInImage: async () => ok({ kind: "found", method: "visual", productId: modelo015.productId as ProductId, confidence: 0.9 as never, candidates: 1, topDistance: 0, reading, search: emptyPhotoSearch("found") }) });
    if (!picked.success || picked.data.kind !== "applied") throw new Error("the screenshot was not applied");
    const [order] = await chatOrders(f);
    expect(await inTenant(f, () => prisma.screenshotCase.findFirstOrThrow({ where: { messageId: photoId } }))).toMatchObject({ decision: "chosen", chosenProductId: modelo015.productId, orderId: order!.id, correctedProductId: null });

    expect(await undo(f, order!.id, photoId)).toMatchObject({ success: true, data: { undone: true } });
    const loaded = await inTenant(f, () => orders.getAggregate(order!.id as OrderId, access(f)));
    if (!loaded.success) throw new Error(loaded.error.message);
    const edited = await inTenant(f, () => orders.edit({ orderId: order!.id as OrderId, items: { base: orders.revisions(loaded.data).items,
      lines: [{ variantId: f.variantIds[0] as VariantId, quantity: 1 as OrderLineQuantity }, { variantId: modelo022.variantIds[0] as VariantId, quantity: 1 as OrderLineQuantity }] } }, access(f)));
    expect(edited.success).toBe(true);

    expect(await inTenant(f, () => prisma.screenshotCase.findFirstOrThrow({ where: { messageId: photoId } }))).toMatchObject({ correctedProductId: modelo022.productId });
    const report = await reportConfiguredScreenshotCases({ since: new Date(Date.now() - 86_400_000), until: new Date(Date.now() + 86_400_000), companyId: f.companyId });
    expect(report).toMatchObject({ success: true, data: { surePicks: { total: 1, kept: 0, corrected: 1, unlabelled: 0 } } });
  } finally { await f.cleanup(); }
});

/** Removes the product the message names. */
const removeProduct = (productId: string): Reader => (text) => ({ intent: { kind: "requests", requests: [{ id: "R1" as RequestRef, kind: "remove", quote: quote(text) }], language: "es", addresses: [] },
  extraction: [{ request: "R1" as RequestRef, kind: "remove", target: { kind: "named", words: quote(text) }, values: [], quantity: null, price: null, changeVerb: null }],
  resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productId as ProductId, values: [] }] });

const lastDoubt = async (f: Fixture) => (await inTenant(f, () => prisma.orderItemChange.findMany({ orderBy: { seq: "asc" } }))).at(-1)!.doubt;

test("removing the polo of a discounted order by message leaves the cap without discount, and undoing it restores the lines and the discounts as stored", async () => {
  const f = await fixture();
  try {
    const seed = (name: string, salePrice: number) => inTenant(f, () => seedProduct({ name, variants: [{ salePrice, qrCode: randomUUID() }] }));
    const [polo, cap] = [await seed("Polo en oferta", 50), await seed("Gorra simple", 20)];
    const promotionId = randomUUID();
    await inTenant(f, async () => {
      await prisma.productPromotion.create({ data: { id: promotionId, name: "Polos 20", percent: 20, currency: "PEN", startsOn: new Date("2020-01-01"), endsOn: new Date("2099-12-31"), createdAt: new Date() } });
      await prisma.productPromotionProduct.create({ data: { promotionId, productId: polo.productId } });
    });
    await say(f, "ponme el polo", addProduct(polo.productId), mentionsOf(polo.productId));
    await say(f, "y la gorra", addProduct(cap.productId), mentionsOf(cap.productId));
    const [{ id: orderId }] = await chatOrders(f) as [Awaited<ReturnType<typeof chatOrders>>[number]];
    const read = async () => {
      const found = await inTenant(f, () => findOrderAggregate(orderId as OrderId, f.companyId as CompanyId));
      if (!found.success || !found.data) throw new Error("Expected the order");
      return found.data;
    };
    const given = { value: { kind: "amount" as const, amount: { amount: 30, currency: "PEN" as const } }, reason: null, givenBy: { userId: f.sellerId as UserId, name: "Seller" }, amount: { amount: 0, currency: "PEN" as const } };
    const discounted = orderStateMachine.appendItems({ ...await read(), discounts: { order: given, freeDelivery: null } }, [], () => randomUUID() as OrderItemId);
    if (!discounted.success) throw new Error("Expected the order discount");
    await inTenant(f, () => withinTransaction(() => saveOrderItemChanges(discounted.data, { added: [], updated: [], removedItemIds: [] })));
    const before = await read();
    expect(before.total).toEqual({ amount: 30, currency: "PEN" });

    const removed = await say(f, "ya no quiero el polo", removeProduct(polo.productId), mentionsOf(polo.productId));
    const after = await read();
    expect(after).toMatchObject({ total: { amount: 20, currency: "PEN" }, items: [{ unitPrice: { amount: 20, currency: "PEN" } }] });
    expect(after.discounts).toBeUndefined();
    expect(await lastDoubt(f)).toEqual({ kind: "discounts_removed" });

    expect(await undo(f, orderId, removed.messageId)).toMatchObject({ success: true, data: { undone: true } });
    const restored = await read();
    expect(restored.total).toEqual(before.total);
    expect(restored.discounts?.order).toEqual(before.discounts?.order);
    expect(restored.items.map((item) => [item.unitPrice.amount, item.discounts?.promotion?.id ?? null]).sort()).toEqual([[20, null], [40, promotionId]]);
  } finally { await f.cleanup(); }
});

test("undoing a message that won a free delivery leaves the charge, the total and no free delivery, as before it", async () => {
  const f = await fixture();
  try {
    const pen = (amount: number) => ({ amount, currency: "PEN" as const });
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const [{ id: orderId }] = await chatOrders(f) as [Awaited<ReturnType<typeof chatOrders>>[number]];
    const read = async () => {
      const found = await inTenant(f, () => findOrderAggregate(orderId as OrderId, f.companyId as CompanyId));
      if (!found.success || !found.data) throw new Error("Expected the order");
      return found.data;
    };
    const home = { method: "home", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } },
      destination: { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", address: "Jr. 1", instructions: null },
      pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null },
      recordedBy: { kind: "seller", userId: f.sellerId } } as unknown as DeliverySnapshot;
    const delivered = orderStateMachine.setDelivery(await read(), { resolved: { delivery: home, cost: pen(10), zoneId: randomUUID(), dispatch: null } });
    if (!delivered.success) throw new Error("Expected the delivery");
    await inTenant(f, () => withinTransaction(() => saveDelivery(orderId as OrderId, f.companyId as CompanyId, delivered.data)));
    const before = await read();
    await inTenant(f, () => prisma.freeDelivery.create({ data: { id: randomUUID(), name: "Desde 25", minimum: 25, currency: "PEN", allZones: true, startsOn: new Date("2020-01-01"), createdAt: new Date() } }));

    const added = await message(f, { shows: f.variantIds[1]! });
    await apply(f, added);
    expect(await read()).toMatchObject({ deliveryCharge: pen(0), total: pen(30), discounts: { freeDelivery: { name: "Desde 25" } } });

    expect(await undo(f, orderId, added)).toMatchObject({ success: true, data: { undone: true } });
    const restored = await read();
    expect([restored.deliveryCharge, restored.total]).toEqual([before.deliveryCharge, before.total]);
    expect(restored.discounts).toBeUndefined();
  } finally { await f.cleanup(); }
});

// A frozen copy of the stored shapes of the previous core version: it must keep reading everything this version writes.
const frozenUuid = z.uuid();
const frozenDate = z.iso.datetime();
const frozenPending = z.strictObject({
  id: frozenUuid,
  subject: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("variant"), productId: frozenUuid }),
    z.strictObject({ kind: z.literal("product"), candidates: z.array(frozenUuid).min(2).max(4) }),
  ]),
  known: z.record(z.string().min(1), z.string().min(1)),
  quantity: z.number().int().min(1),
  price: z.strictObject({ amount: z.strictObject({ amount: z.number().positive(), currency: z.enum(["PEN", "USD"]) }), per: z.enum(["unit", "lot", "not_explicit"]), forQuantity: z.number().int().min(1) }).nullable(),
  order: z.strictObject({ orderId: frozenUuid, attachedAt: frozenDate }).nullable(),
  lastChangedAt: frozenDate,
  sourceMessageId: frozenUuid,
  requestId: frozenUuid,
  doubt: z.strictObject({ reason: z.unknown() }).nullable(),
  pointSince: frozenDate,
  acknowledgedAt: frozenDate.nullable(),
});
const frozenPendings = z.array(frozenPending).max(10);
const frozenPhoto = z.strictObject({ left: z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("pending"), pendingId: frozenUuid }),
  z.strictObject({ kind: z.literal("item"), orderId: frozenUuid, variantId: frozenUuid, quantity: z.number().int().min(1).max(99) }),
]).nullable() });
/** The outcomes an unrecognized photo and the message after it leave. */
const frozenOutcomes = z.array(z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("not_identified"), source: z.enum(["photo", "text"]), identification: z.unknown(), silent: z.boolean(), photoMiss: z.literal("several_products").nullable().optional() }),
  z.strictObject({ kind: z.literal("added"), variantId: frozenUuid, quantity: z.number().int().min(1), identification: z.unknown() }),
])).min(1);

async function unrecognizedPhoto(f: Fixture, over: Partial<ApplyChatMessageDependencies> = {}) {
  const messageId = await message(f, { codes: [] });
  const result = await apply(f, messageId, { identifyProductsInImage: async () => ok({ kind: "not_found", reason: "low_confidence", search: emptyPhotoSearch("not_found") }), catalogSearchReadiness: async () => ok("ready"), ...over });
  if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
  return { messageId, applied: result.data };
}
const unrecognizedRows = (f: Fixture) => inTenant(f, () => prisma.unrecognizedPending.findMany({ where: { chatId: f.chatId }, orderBy: { createdAt: "asc" } }));

test("an unrecognized pending leaves the pendings row, the outcomes and the order message as the previous version reads them", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:10:00Z");
    const photo = await unrecognizedPhoto(f);
    expect(noticeDue(photo)).toBe(true);
    expect(await unrecognizedRows(f)).toMatchObject([{ source: "photo", quantity: 1, messageId: photo.messageId, answeredByMessageId: null }]);
    const stored = async () => inTenant(f, async () => ({ row: await prisma.chatPendings.findFirstOrThrow(), outcomes: await prisma.chatMessageOutcome.findMany(), messages: await prisma.orderMessage.findMany() }));
    const check = async () => {
      const { row, outcomes, messages } = await stored();
      expect(frozenPendings.parse(row.pendings)).toHaveLength(1);
      if (row.lastIncomingPhoto !== null) frozenPhoto.parse(row.lastIncomingPhoto);
      for (const { outcomes: written } of outcomes.filter(({ messageId }) => messageId === photo.messageId)) frozenOutcomes.parse(written);
      for (const { pendingsBefore, pendingsAfter } of messages) {
        if (pendingsBefore !== null) frozenPendings.parse(pendingsBefore);
        if (pendingsAfter !== null) frozenPendings.parse(pendingsAfter);
      }
    };
    await check();
    setNow("2026-10-01T10:15:00Z");
    expect((await apply(f, await message(f, { shows: f.variantIds[1]! })))).toMatchObject({ success: true, data: { kind: "applied" } });
    await check();
    expect(await unrecognizedRows(f)).toHaveLength(1);
  } finally { await f.cleanup(); }
});

test("an answered product is kept while its life lasts and deleted after it ends", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const addGorra = () => say(f, "gorra negra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    await unrecognizedPhoto(f);
    const [asked] = await unrecognizedRows(f);
    await inTenant(f, () => prisma.unrecognizedPending.updateMany({ where: { id: asked!.id }, data: { askId: randomUUID(), askedAt: new Date("2026-10-01T10:06:00Z") } }));
    setNow("2026-10-01T10:07:00Z");
    await addGorra(); // the seller has not written since asking
    expect(await unrecognizedRows(f)).toMatchObject([{ answeredByMessageId: null }]);
    await inTenant(f, () => prisma.chatMessage.create({ data: { id: randomUUID(), chatId: f.chatId, externalId: `ext-${randomUUID()}`, whatsappMessageId: `wa-${randomUUID()}`, direction: "outgoing",
      source: "seller", type: "text", text: "¿cuál es?", uploadedByUserId: f.sellerId, sentAt: new Date("2026-10-01T10:08:00Z"), receivedAt: new Date("2026-10-01T10:08:00Z") } }));
    setNow("2026-10-01T10:10:00Z");
    const answer = await message(f, { text: "gorra negra" });
    await inTenant(f, () => prisma.chatMessage.update({ where: { id: answer }, data: { receivedAt: new Date("2026-10-01T10:10:00Z") } }));
    expect(await apply(f, answer, { ...asReader(addProduct(catalog.gorra.productId)), ...mentionsOf(catalog.gorra.productId) })).toMatchObject({ success: true, data: { kind: "applied" } });
    expect(await unrecognizedRows(f)).toMatchObject([{ answeredByMessageId: answer }]);
    for (const at of ["2026-10-01T10:11:00Z", "2026-10-01T10:12:00Z"]) { setNow(at); await say(f, "hola", noIntent); }
    expect(await unrecognizedRows(f)).toHaveLength(1);
    const [order] = await chatOrders(f);
    await addPayment(f, order!.id, "confirmed", "2026-10-01T10:13:00Z");
    setNow("2026-10-01T10:14:00Z");
    await say(f, "hola", noIntent);
    expect(await unrecognizedRows(f)).toEqual([]);
  } finally { await f.cleanup(); }
});

test("an answered product does not count, is not shown and is not replaced again", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    setNow("2026-10-01T10:00:00Z");
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    setNow("2026-10-01T10:05:00Z");
    const photo = await unrecognizedPhoto(f);
    const [row] = await unrecognizedRows(f);
    await inTenant(f, () => prisma.unrecognizedPending.updateMany({ where: { id: row!.id }, data: { askId: randomUUID(), askedAt: new Date("2026-10-01T10:06:00Z"), answeredByMessageId: photo.messageId } }));
    await inTenant(f, () => prisma.chatMessage.create({ data: { id: randomUUID(), chatId: f.chatId, externalId: `ext-${randomUUID()}`, whatsappMessageId: `wa-${randomUUID()}`, direction: "outgoing",
      source: "seller", type: "text", text: "¿cuál es?", uploadedByUserId: f.sellerId, sentAt: new Date("2026-10-01T10:08:00Z"), receivedAt: new Date("2026-10-01T10:08:00Z") } }));
    const shown = await inTenant(f, () => findChatPendings(f.chatId as ChatId));
    expect(shown).toMatchObject({ success: true, data: { pendings: [] } });
    setNow("2026-10-01T10:10:00Z");
    await say(f, "gorra negra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
    expect(await unrecognizedRows(f)).toMatchObject([{ answeredByMessageId: photo.messageId }]);
  } finally { await f.cleanup(); }
});

test("a late answer to a stored choice leaves the order as it is, and only a new value adds", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const chosen = variantOf(catalog.polo, "M", "Negro");
    setNow("2026-10-01T10:00:00Z");
    const shown = await showProduct(f, catalog.polo.productId);
    setNow("2026-10-01T10:01:00Z");
    await say(f, "negro M", completeFirst({ Talla: "M", Color: "Negro" }));
    const [order] = await chatOrders(f);
    const stored = await inTenant(f, () => withinTransaction(() => insertPendingResolution({ id: randomUUID() as PendingResolutionId, chatId: f.chatId as ChatId, messageId: shown.messageId,
      pendingId: randomUUID() as ChatPendingId, userId: f.sellerId as UserId, createdAt: new Date("2026-10-01T10:02:00Z"), undoneAt: null, readyBefore: false, pendingsBefore: [], pendingsAfter: [],
      result: { kind: "added", orderId: order!.id as OrderId, createdOrder: false, discountsBefore: null, repeatedAt: null,
        item: { productId: catalog.polo.productId as ProductId, variantId: chosen as VariantId, productName: "Polo básico", variantAttributes: { Talla: "M", Color: "Negro" }, quantity: 1 as PositiveInteger } } })));
    expect(stored).toMatchObject({ success: true });
    const quantitiesNow = async () => quantities((await chatOrders(f))[0]!);
    setNow("2026-10-01T10:05:00Z");
    const size = await say(f, "L", variantOnly({ Talla: "L" }));
    expect(outcomeKindsOf(size)).toEqual(["variant_only"]);
    for (const text of ["negro", "M"]) expect(outcomeKindsOf(await say(f, text, variantOnly({ Talla: "M" })))).toEqual(["no_intent"]);
    expect(await quantitiesNow()).toEqual({ [chosen]: 1 });
    const addChosen: Reader = (text, input) => ({ ...addProduct(catalog.polo.productId, { Talla: "M", Color: "Negro" })(text, input),
      resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: catalog.polo.productId as ProductId,
        values: [{ attribute: "Talla", value: "M", quote: quote("M") }, { attribute: "Color", value: "Negro", quote: quote("Negro") }] }] });
    const repeat = () => say(f, "polo básico Negro M", addChosen, mentionsOf(catalog.polo.productId));
    await repeat();
    expect(await quantitiesNow()).toEqual({ [chosen]: 1 });
    await repeat();
    expect(await quantitiesNow()).toEqual({ [chosen]: 2 });
  } finally { await f.cleanup(); }
});

/* A seller resolves, asks and undoes. These use the configured use cases, whose clock is the real one, so no test here moves the time. */

const person = (f: Fixture, userId: string = f.sellerId) => ({ ...access(f), userId: userId as UserId });
const unwrap = <T,>(result: { success: true; data: T } | { success: false; error: { code: string; message: string } }): T => {
  if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.data;
};
const load = async (f: Fixture, ...messageIds: string[]) => unwrap(await inTenant(f, () => orders.loadChatPendings(messageIds as ChatMessageId[], person(f))));
const currentOf = async (f: Fixture, messageId: string) => {
  const { current } = await load(f, messageId);
  if (!current) throw new Error("No pending to resolve");
  return current;
};
type Current = Awaited<ReturnType<typeof currentOf>>;
const choose = (f: Fixture, current: Current, choice: { variantId: string; quantity?: number } | "decline", over: { resolutionId?: string; userId?: string } = {}) =>
  inTenant(f, () => orders.resolvePending({ resolutionId: (over.resolutionId ?? randomUUID()) as PendingResolutionId, messageId: current.messageId, pendingId: current.id, revision: current.revision,
    choice: choice === "decline" ? { kind: "decline" } : { kind: "add", variantId: choice.variantId as VariantId, quantity: (choice.quantity ?? 1) as PositiveInteger, seen: current.seen } }, person(f, over.userId), takings));
const takings = { attachOrder: attachTakingOrder };
const undoChoice = (f: Fixture, resolutionId: string) => inTenant(f, () => orders.undoResolution(resolutionId as PendingResolutionId, person(f)));
const askAbout = (f: Fixture, current: Current, productId: string | null, askId?: string) => inTenant(f, () => orders.askAboutPending({ askId: (askId ?? randomUUID()) as AskId,
  messageId: current.messageId, pendingId: current.id, revision: current.revision, productId: productId as ProductId | null }, person(f)));
const openQuestions = async (f: Fixture, messageId: string) => unwrap(await inTenant(f, () => orders.findOpenQuestions([messageId as ChatMessageId])));
const orderOf = async (f: Fixture) => (await chatOrders(f))[0]!;

/** An order with one shirt (10) from a photo, then a photo of the polo without size or color: one pending to resolve. */
async function capAndPendingPolo(f: Fixture) {
  const catalog = await seedCatalog(f);
  const cap = f.variantIds[0]!;
  const added = await message(f, { shows: cap });
  await apply(f, added);
  const shown = await showProduct(f, catalog.polo.productId);
  return { catalog, cap, added, shown: shown.messageId, polo: variantOf(catalog.polo, "M", "Negro") };
}

/** A product core did not recognize, as a message leaves it, with the question its message suggested. */
async function leaveUnknown(f: Fixture, messageId: string, source: "photo" | "text" = "photo", orderId: string | null = null) {
  const id = randomUUID();
  const at = new Date();
  await inTenant(f, () => prisma.unrecognizedPending.create({ data: { id, chatId: f.chatId, messageId, source, quantity: 1, orderId, attachedAt: orderId ? at : null, lastChangedAt: at, createdAt: at } }));
  return id;
}
async function suggest(f: Fixture, messageId: string, outcomes: readonly Record<string, unknown>[] = []) {
  const stored = [...outcomes, { kind: "questions", questions: [{ language: "es", kind: "photo_product_name" }] }] as Prisma.InputJsonArray;
  await inTenant(f, () => prisma.chatMessageOutcome.upsert({ where: { companyId_messageId: { companyId: f.companyId, messageId } },
    create: { messageId, outcomes: stored }, update: { outcomes: stored } }));
}

test("adds the chosen variant at the current price without a doubt mark or a review", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    expect(current).toMatchObject({ kind: "variant", quantity: 1, seen: { orderId: (await orderOf(f)).id } });
    const resolutionId = randomUUID();
    expect(await choose(f, current, { variantId: polo }, { resolutionId })).toMatchObject({ success: true });
    const order = await orderOf(f);
    expect(quantities(order)).toEqual({ [cap]: 1, [polo]: 1 });
    expect(Number(order.total)).toBe(50);
    expect((await changesOf(f)).filter((change) => change.resolutionId === resolutionId))
      .toMatchObject([{ kind: "added", decision: "applied", verdict: "kept", doubt: null, messageId: shown }]);
    const view = await load(f, shown);
    expect(view).toMatchObject({ pendings: [], current: null,
      resolutions: [{ id: resolutionId, byMe: true, added: { productName: "Polo básico", values: ["M", "Negro"], quantity: 1, createdOrder: null }, undo: { kind: "available" } }] });
  } finally { await f.cleanup(); }
});

test("creates the order with the person as seller when none is open, and it belongs to the main branch", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const other = randomUUID();
    await inTenant(f, () => systemPrisma.user.create({ data: { id: other, name: "Other", email: `${other}@example.test`, companyId: f.companyId, companyRole: "seller" } }));
    await inTenant(f, async () => {
      const warehouse = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Second", nameKey: "second" } });
      const branch = await prisma.branch.create({ data: { id: randomUUID(), name: "Second", nameKey: "second", warehouseId: warehouse.id, isMain: false } });
      await prisma.branchAssignment.create({ data: { userId: other, branchId: branch.id } });
    });
    const shown = await showProduct(f, catalog.polo.productId);
    expect(await choose(f, await currentOf(f, shown.messageId), { variantId: variantOf(catalog.polo, "L", "Blanco"), quantity: 2 }, { userId: other })).toMatchObject({ success: true });
    const [order, ...rest] = await chatOrders(f);
    expect(rest).toEqual([]);
    const main = await inTenant(f, () => prisma.branch.findFirstOrThrow({ where: { isMain: true } }));
    expect(order).toMatchObject({ sellerId: other, chatId: f.chatId, branchId: main.id, buyer: { contactId: f.contactId } });
    expect((await load(f, shown.messageId)).resolutions).toMatchObject([{ byMe: false, added: { createdOrder: { id: order!.id, number: Number(order!.number) } } }]);
  } finally { await f.cleanup(); }
});

test("shows the stock of the order's warehouse", async () => {
  const f = await fixture();
  try {
    const { shown, polo } = await capAndPendingPolo(f);
    const places = await inTenant(f, async () => {
      const [main] = await prisma.warehouse.findMany({ orderBy: { createdAt: "asc" } });
      const second = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Second", nameKey: "second" } });
      await prisma.warehouseStock.deleteMany({ where: { variantId: polo } });
      for (const [warehouseId, quantity] of [[main!.id, 3], [second.id, 40]] as const)
        await prisma.warehouseStock.create({ data: { warehouseId, variantId: polo, quantity } });
      return { main: main!.id, second: second.id };
    });
    const stockOf = async () => (await currentOf(f, shown)).options.flatMap((product) => (product as unknown as { variants: { id: string; stock: number }[] }).variants).find(({ id }) => id === polo)?.stock;
    expect(await stockOf()).toBe(3);
    await inTenant(f, async () => prisma.order.updateMany({ where: { chatId: f.chatId }, data: { stockWarehouseId: places.second } }));
    expect(await stockOf()).toBe(40);
  } finally { await f.cleanup(); }
});

test("repeating a resolution adds the product once", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    const resolutionId = randomUUID();
    for (let attempt = 0; attempt < 2; attempt++) expect(await choose(f, current, { variantId: polo }, { resolutionId })).toMatchObject({ success: true, data: { resolutionId } });
    expect(await choose(f, current, "decline", { resolutionId })).toMatchObject({ success: false, error: { code: "PENDING_RESOLVED" } });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1, [polo]: 1 });
  } finally { await f.cleanup(); }
});

test("two sellers resolving the same pending leave one product", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    const results = await Promise.all([choose(f, current, { variantId: polo }), choose(f, current, { variantId: polo })]);
    expect(results.map((result) => (result.success ? "added" : result.error.code)).sort()).toEqual(["PENDING_RESOLVED", "added"]);
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1, [polo]: 1 });
  } finally { await f.cleanup(); }
});

/** Holds the order's row lock in a transaction of its own until released; `beforeCommit` writes in it, so whoever waits reads that once the lock is free. */
async function holdOrderLock(f: Fixture, orderId: string) {
  let release!: (beforeCommit?: () => Promise<unknown>) => void;
  const released = new Promise<(() => Promise<unknown>) | undefined>((resolve) => { release = resolve; });
  let locked!: (pid: number) => void;
  const hasLock = new Promise<number>((resolve) => { locked = resolve; });
  const holder = withTenantIsolation(f.companyId, () => withinTransaction(async () => {
    await withLockedForUpdate(f.companyId, Prisma.sql`SELECT id FROM "Order" WHERE id = ${orderId}::uuid`, () => ok(null));
    const [own] = await prisma.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
    locked(own!.pid);
    const beforeCommit = await released;
    await beforeCommit?.();
    return ok(null);
  }));
  const pid = await hasLock;
  /** Waits until `count` backends are blocked by this holder, directly or behind one that is. */
  const waiters = async (count: number) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const [waiting] = await inTenant(f, () => prisma.$queryRaw<{ n: number }[]>`WITH RECURSIVE blocked(pid) AS (
          SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
          UNION SELECT activity.pid FROM pg_stat_activity activity JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid)))
        SELECT count(*)::int AS n FROM blocked`);
      if (waiting!.n >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Fewer than ${count} writers waited for the held lock`);
  };
  return { waiters, async release(beforeCommit?: () => Promise<unknown>) { release(beforeCommit); await holder; } };
}

/** Holds the order row while the two writes start, so the first one is queued before the second and both re-check under the lock. */
async function queuedBehindOrderLock<First, Second>(f: Fixture, orderId: string, first: () => Promise<First>, second: () => Promise<Second>): Promise<[First, Second]> {
  const lock = await holdOrderLock(f, orderId);
  const one = first();
  await lock.waiters(1);
  const two = second();
  await lock.waiters(2);
  await lock.release();
  return [await one, await two];
}

for (const winner of ["buyer", "seller"] as const) {
  test(`a buyer answer and a seller choice at once leave one product, the ${winner} first`, () => withOrderTableGate("shared", async () => {
    const f = await fixture();
    try {
      const { shown, polo, cap } = await capAndPendingPolo(f);
      const current = await currentOf(f, shown);
      const order = await orderOf(f);
      const answer = await message(f, { text: "negro M" });
      const buyer = () => apply(f, answer, asReader(completeFirst({ Talla: "M", Color: "Negro" })));
      const seller = () => choose(f, current, { variantId: polo });
      const [applied, chosen] = winner === "buyer"
        ? await queuedBehindOrderLock(f, order.id, buyer, seller)
        : (await queuedBehindOrderLock(f, order.id, seller, buyer)).reverse() as [Awaited<ReturnType<typeof buyer>>, Awaited<ReturnType<typeof seller>>];
      expect(applied.success).toBe(true);
      expect(chosen).toMatchObject(winner === "seller" ? { success: true } : { success: false, error: { code: "PENDING_RESOLVED" } });
      expect(quantities(await orderOf(f))).toEqual({ [cap]: 1, [polo]: 1 });
    } finally { await f.cleanup(); }
  }));
}

test("a pending the buyer changed is refused and adds nothing", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    await say(f, "en talla M", completeFirst({ Talla: "M" }));
    expect(await choose(f, current, { variantId: polo })).toMatchObject({ success: false, error: { code: "PENDING_CHANGED" } });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1 });
  } finally { await f.cleanup(); }
});

test("a variant a message added meanwhile is refused once and accepted after it is seen", async () => {
  const f = await fixture();
  try {
    const cap = f.variantIds[1]!;
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    const unknown = await message(f, { text: "esa" });
    await leaveUnknown(f, unknown, "text", (await orderOf(f)).id);
    const before = await currentOf(f, unknown);
    expect(before).toMatchObject({ kind: "unrecognized", options: [], question: { kind: "text_product_name" } });
    await apply(f, await message(f, { shows: cap }));
    expect(await choose(f, before, { variantId: cap })).toMatchObject({ success: false, error: { code: "PENDING_CHANGED" } });
    expect(await choose(f, await currentOf(f, unknown), { variantId: cap })).toMatchObject({ success: true });
    expect(quantities(await orderOf(f))).toMatchObject({ [cap]: 2 });
  } finally { await f.cleanup(); }
});

test("a paid order refuses the choice and names the order", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    const order = await orderOf(f);
    await addPayment(f, order.id, "confirmed", new Date().toISOString());
    expect(await choose(f, current, { variantId: polo })).toMatchObject({ success: false, error: { code: "ORDER_CLOSED", orderNumber: Number(order.number) } });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1 });
  } finally { await f.cleanup(); }
});

test("hidden and unsold variants are refused", async () => {
  const f = await fixture();
  try {
    const { shown, polo, catalog } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    await inTenant(f, () => prisma.productVariant.update({ where: { id: polo }, data: { status: "inactive" } }));
    expect(await choose(f, current, { variantId: polo })).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId: polo } });
    await inTenant(f, () => prisma.productVariant.update({ where: { id: polo }, data: { status: "active" } }));
    await hideProduct(f, catalog.polo.productId);
    expect(await choose(f, current, { variantId: polo })).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND" } });
    expect(await currentOf(f, shown)).toMatchObject({ kind: "unavailable", name: "Polo básico", options: [] });
  } finally { await f.cleanup(); }
});

test("a choice without stock leaves the order waiting for stock", async () => {
  const f = await fixture();
  try {
    const { shown, polo } = await capAndPendingPolo(f);
    expect(await choose(f, await currentOf(f, shown), { variantId: polo, quantity: 5 })).toMatchObject({ success: true });
    expect(await orderOf(f)).toMatchObject({ stockDeducted: false });
  } finally { await f.cleanup(); }
});

test("undo takes out only that choice and returns the pending with its earlier life", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const current = await currentOf(f, shown);
    const resolutionId = randomUUID();
    await choose(f, current, { variantId: polo }, { resolutionId });
    for (let attempt = 0; attempt < 2; attempt++) expect(await undoChoice(f, resolutionId)).toMatchObject({ success: true });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1 });
    expect(await currentOf(f, shown)).toMatchObject({ id: current.id, revision: current.revision });
    expect((await load(f, shown)).resolutions).toEqual([]);
    expect(await choose(f, await currentOf(f, shown), { variantId: polo })).toMatchObject({ success: true });
  } finally { await f.cleanup(); }
});

test("undo from the web row reverts a seller's choice", async () => {
  const f = await fixture();
  try {
    const { shown, polo, cap } = await capAndPendingPolo(f);
    const resolutionId = randomUUID();
    await choose(f, await currentOf(f, shown), { variantId: polo }, { resolutionId });
    const { id } = await orderOf(f);
    const review = unwrap(await inTenant(f, () => orders.loadOrderReview({ orderId: id as OrderId }, person(f))));
    expect(review.messageRows.find((row) => row.messageId === resolutionId)).toMatchObject({ undo: { kind: "available" } });
    expect(await undo(f, id, resolutionId)).toMatchObject({ success: true, data: { undone: true, resolutionId } });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1 });
    expect(await inTenant(f, () => prisma.pendingResolution.findFirstOrThrow({ where: { id: resolutionId } }))).toMatchObject({ undoneAt: expect.any(Date) });
  } finally { await f.cleanup(); }
});

test("undo is refused for the only product of the order and after a later change", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const polo = variantOf(catalog.polo, "M", "Negro");
    const shown = await showProduct(f, catalog.polo.productId);
    const only = randomUUID();
    await choose(f, await currentOf(f, shown.messageId), { variantId: polo }, { resolutionId: only });
    expect(await undoChoice(f, only)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "would_empty" } });
    const unknown = await message(f, { text: "esa" });
    await leaveUnknown(f, unknown, "text", (await orderOf(f)).id);
    const later = randomUUID();
    await choose(f, await currentOf(f, unknown), { variantId: f.variantIds[0]! }, { resolutionId: later });
    await apply(f, await message(f, { shows: f.variantIds[0]! }));
    expect(await undoChoice(f, later)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "later_change" } });
  } finally { await f.cleanup(); }
});

test("a live choice still blocks an earlier undo after its message is undone", async () => {
  const f = await fixture();
  try {
    const { added, cap } = await capAndPendingPolo(f);
    const { id } = await orderOf(f);
    const unknown = await message(f, { text: "otra gorra" });
    await leaveUnknown(f, unknown, "text", id);
    const view = await load(f, unknown);
    const current = view.pendings.find((pending) => pending.messageId === unknown)!;
    const row = await inTenant(f, () => prisma.unrecognizedPending.findFirstOrThrow({ where: { id: current.id } }));
    await choose(f, { ...(await currentOf(f, unknown)), id: current.id, messageId: current.messageId, revision: row.lastChangedAt }, { variantId: cap });
    await inTenant(f, () => prisma.orderMessage.create({ data: { orderId: id, messageId: unknown, createdAt: new Date(), undoneAt: new Date() } }));
    expect(await undo(f, id, added)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "later_change" } });
  } finally { await f.cleanup(); }
});

test("a declined product returns only while it would be alive", async () => {
  const f = await fixture();
  try {
    const { shown, cap } = await capAndPendingPolo(f);
    const first = randomUUID();
    expect(await choose(f, await currentOf(f, shown), "decline", { resolutionId: first })).toMatchObject({ success: true });
    expect(await load(f, shown)).toMatchObject({ pendings: [], resolutions: [{ id: first, added: null, undo: { kind: "available" } }] });
    expect(await undoChoice(f, first)).toMatchObject({ success: true });
    const second = randomUUID();
    await choose(f, await currentOf(f, shown), "decline", { resolutionId: second });
    await addPayment(f, (await orderOf(f)).id, "confirmed", new Date().toISOString());
    expect((await load(f, shown)).resolutions).toMatchObject([{ id: second, undo: { kind: "none" } }]);
    expect(await undoChoice(f, second)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "order_moved_on" } });
    expect(quantities(await orderOf(f))).toEqual({ [cap]: 1 });
  } finally { await f.cleanup(); }
});

test("declining the last recognized product ends the remembered ready, and undoing it brings it back", async () => {
  const f = await fixture();
  try {
    const { shown } = await capAndPendingPolo(f);
    await inTenant(f, () => prisma.chatPendings.updateMany({ where: { chatId: f.chatId }, data: { readyRemembered: true } }));
    const resolutionId = randomUUID();
    expect(await choose(f, await currentOf(f, shown), "decline", { resolutionId })).toMatchObject({ success: true });
    expect(await storedPendings(f)).toMatchObject({ pendings: [], readyRemembered: false });
    expect(await undoChoice(f, resolutionId)).toMatchObject({ success: true });
    expect(await storedPendings(f)).toMatchObject({ readyRemembered: true });
  } finally { await f.cleanup(); }
});

test("an earlier doubt on the same line keeps asking for review", async () => {
  const f = await fixture();
  try {
    const { added, cap } = await capAndPendingPolo(f);
    const { id } = await orderOf(f);
    await inTenant(f, () => prisma.orderItemChange.updateMany({ where: { messageId: added }, data: { decision: "doubtful", doubt: { kind: "discounts_removed" } } }));
    const unknown = await message(f, { text: "otra gorra" });
    await leaveUnknown(f, unknown, "text", id);
    const resolutionId = randomUUID();
    const pending = (await load(f, unknown)).pendings.find((candidate) => candidate.messageId === unknown)!;
    const row = await inTenant(f, () => prisma.unrecognizedPending.findFirstOrThrow({ where: { id: pending.id } }));
    await choose(f, { ...(await currentOf(f, unknown)), id: pending.id, messageId: pending.messageId, revision: row.lastChangedAt }, { variantId: cap }, { resolutionId });
    expect((await changesOf(f)).find((change) => change.messageId === added)).toMatchObject({ supersededById: null, verdict: null });
    const review = unwrap(await inTenant(f, () => orders.loadOrderReview({ orderId: id as OrderId }, person(f))));
    expect(review.status.doubtfulCount).toBe(1);
  } finally { await f.cleanup(); }
});

test("a question about a resolved photo closes for installed apps", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const photo = await message(f, { codes: [] });
    await leaveUnknown(f, photo);
    await suggest(f, photo);
    expect(await openQuestions(f, photo)).toHaveLength(1);
    expect(await choose(f, await currentOf(f, photo), { variantId: catalog.gorra.variantIds[0]! })).toMatchObject({ success: true });
    expect(await openQuestions(f, photo)).toEqual([]);
  } finally { await f.cleanup(); }
});

test("the question of a message that left two products stays until both are resolved", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const text = await message(f, { text: "esa y esa otra" });
    await leaveUnknown(f, text, "text");
    await leaveUnknown(f, text, "text");
    await suggest(f, text);
    for (const open of [1, 0]) {
      expect(await choose(f, await currentOf(f, text), { variantId: catalog.gorra.variantIds[0]! })).toMatchObject({ success: true });
      expect(await openQuestions(f, text)).toHaveLength(open);
    }
  } finally { await f.cleanup(); }
});

test("resolving one of two products does not bring back a question a later request had closed", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const text = await message(f, { text: "esa y esa otra" });
    await leaveUnknown(f, text, "text");
    await leaveUnknown(f, text, "text");
    await suggest(f, text);
    expect(await openQuestions(f, text)).toHaveLength(1);
    const lastRequestAt = new Date(Date.now() + 60_000);
    await inTenant(f, () => prisma.chatPendings.upsert({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } },
      create: { chatId: f.chatId, pendings: [], readyRemembered: false, lastRequestAt, updatedAt: new Date() }, update: { lastRequestAt } }));
    expect(await openQuestions(f, text)).toEqual([]);
    expect(await choose(f, await currentOf(f, text), { variantId: catalog.gorra.variantIds[0]! })).toMatchObject({ success: true });
    expect(await unrecognizedRows(f)).toHaveLength(1);
    expect(await openQuestions(f, text)).toEqual([]);
  } finally { await f.cleanup(); }
});

test("asking twice with the same id changes the pending once", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const text = await message(f, { text: "esa" });
    const pendingId = await leaveUnknown(f, text, "text");
    const current = await currentOf(f, text);
    const askId = randomUUID();
    const first = await askAbout(f, current, catalog.polo.productId, askId);
    expect(first).toMatchObject({ success: true, data: { question: { kind: "which_variant", product: "Polo básico" }, written: { subject: "variant" } } });
    const asked = await currentOf(f, text);
    expect(asked).toMatchObject({ id: pendingId, kind: "variant" });
    expect(await askAbout(f, current, catalog.polo.productId, askId)).toMatchObject({ success: true, data: { written: null } });
    expect((await currentOf(f, text)).revision).toEqual(asked.revision);
    expect(await unrecognizedRows(f)).toEqual([]);
    expect(await askAbout(f, current, catalog.polo.productId)).toMatchObject({ success: false, error: { code: "PENDING_CHANGED" } });
  } finally { await f.cleanup(); }
});

test("asking for the name of an unrecognized product keeps it unrecognized", async () => {
  const f = await fixture();
  try {
    const photo = await message(f, { codes: [] });
    await leaveUnknown(f, photo);
    const current = await currentOf(f, photo);
    expect(await askAbout(f, current, null)).toMatchObject({ success: true, data: { question: { kind: "photo_product_name" } } });
    expect(await unrecognizedRows(f)).toMatchObject([{ askId: expect.any(String), askedAt: expect.any(Date) }]);
    expect(await askAbout(f, await currentOf(f, photo), randomUUID())).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  } finally { await f.cleanup(); }
});

test("another company cannot read, resolve, ask or undo", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    const { shown, polo } = await capAndPendingPolo(a);
    const current = await currentOf(a, shown);
    expect(await load(b, shown)).toEqual({ pendings: [], current: null, resolutions: [] });
    const notFound = { success: false, error: { code: "MESSAGE_NOT_FOUND" } };
    expect(await choose(b, current, { variantId: polo })).toMatchObject(notFound);
    expect(await choose(b, current, "decline")).toMatchObject(notFound);
    expect(await askAbout(b, current, null)).toMatchObject(notFound);
    const resolutionId = randomUUID();
    await choose(a, current, { variantId: polo }, { resolutionId });
    expect(await undoChoice(b, resolutionId)).toMatchObject({ success: false, error: { code: "RESOLUTION_NOT_FOUND" } });
    expect((await load(a, shown)).resolutions).toHaveLength(1);
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("undoing a message returns the unrecognized product it had replaced, also after later messages of the chat", async () => {
  const f = await fixture();
  try {
    const { answer, askedId } = await replacedUnknown(f);
    await say(f, "hola", noIntent);
    expect(await undo(f, (await orderOf(f)).id, answer)).toMatchObject({ success: true, data: { undone: true } });
    expect(await unrecognizedRows(f)).toMatchObject([{ id: askedId, answeredByMessageId: null }]);
  } finally { await f.cleanup(); }
});

test("undoing a message does not return a product whose life ended", async () => {
  const f = await fixture();
  try {
    const { answer, askedId } = await replacedUnknown(f);
    await inTenant(f, () => prisma.unrecognizedPending.updateMany({ where: { id: askedId }, data: { orderId: null, attachedAt: null, lastChangedAt: new Date(Date.now() - 30 * 86_400_000) } }));
    expect(await undo(f, (await orderOf(f)).id, answer)).toMatchObject({ success: true, data: { undone: true } });
    expect(await unrecognizedRows(f)).toMatchObject([{ answeredByMessageId: answer }]);
  } finally { await f.cleanup(); }
});

/** An order with another product, an asked photo and «gorra negra», which took its place. */
async function replacedUnknown(f: Fixture) {
  const catalog = await seedCatalog(f);
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  await unrecognizedPhoto(f);
  const [asked] = await unrecognizedRows(f);
  await inTenant(f, () => prisma.unrecognizedPending.updateMany({ where: { id: asked!.id }, data: { askId: randomUUID(), askedAt: new Date(Date.now() - 60_000) } }));
  await inTenant(f, () => prisma.chatMessage.create({ data: { id: randomUUID(), chatId: f.chatId, externalId: `ext-${randomUUID()}`, whatsappMessageId: `wa-${randomUUID()}`, direction: "outgoing",
    source: "seller", type: "text", text: "¿cuál es?", uploadedByUserId: f.sellerId, sentAt: new Date(Date.now() - 30_000), receivedAt: new Date(Date.now() - 30_000) } }));
  const { messageId } = await say(f, "gorra negra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
  expect(await unrecognizedRows(f)).toMatchObject([{ answeredByMessageId: messageId }]);
  return { answer: messageId, askedId: asked!.id };
}

test("the read answers what the app's contract expects", async () => {
  const f = await fixture();
  const app = express();
  app.use(express.json());
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin"), company: { id: f.companyId, country: "PE" }, user: { id: f.sellerId, name: "Seller" } };
    void withTenantIsolation(f.companyId, async () => { next(); await new Promise<void>((resolve) => response.once("close", resolve)); }); });
  app.use("/api/messages", createMessagePendingRoutes({ load: orders.loadChatPendings, resolve: (input, access) => orders.resolvePending(input, access, takings), ask: orders.askAboutPending, undo: orders.undoResolution }));
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { shown, polo } = await capAndPendingPolo(f);
    const read = async () => {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/api/messages/pendings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, messageIds: [shown] }) });
      expect(response.status).toBe(200);
      return chatPendingsResponseSchema.parse(await response.json());
    };
    const before = await read();
    expect(before.current?.options).toMatchObject([{ name: "Polo básico" }]);
    await choose(f, await currentOf(f, shown), { variantId: polo });
    expect((await read()).resolutions).toHaveLength(1);
  } finally { server.close(); await f.cleanup(); }
});

/** A message WhatsApp delivered as history, sent an hour ago and never read. */
const historyMessage = (f: Fixture, over: { direction: "incoming" | "outgoing"; text?: string; imageId?: string }) => inTenant(f, async () => {
  const at = new Date(Date.now() - 3_600_000);
  const id = randomUUID();
  if (over.imageId) await prisma.image.create({ data: { id: over.imageId, storageKey: `images/${over.imageId}` } });
  await prisma.chatMessage.create({ data: { id, chatId: f.chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: over.direction,
    source: over.direction === "incoming" ? "contact" : "seller", type: over.imageId ? "image" : "text", imageId: over.imageId ?? null, text: over.text ?? null,
    uploadedByUserId: f.sellerId, sentAt: at, receivedAt: new Date(), fromHistory: true } });
});

test("the seller's «¿En qué talla?» stored as history reaches the reader of the answer «M»", async () => {
  const f = await fixture();
  try {
    await historyMessage(f, { direction: "outgoing", text: "¿En qué talla?" });
    const seen: (string | null)[] = [];
    await say(f, "M", (text, input) => { if (input) seen.push(...input.context.map((entry) => entry.text)); return noIntent(text, input); });
    expect(seen).toContain("¿En qué talla?");
  } finally { await f.cleanup(); }
});

/** An open order holding only a polo in M that also exists in L, from a photo sent two hours ago. */
async function poloOrder(f: Fixture, catalog: Catalog) {
  const photo = await showProduct(f, catalog.polo.productId);
  await say(f, "M negro", completeFirst({ Talla: "M", Color: "Negro" }));
  await inTenant(f, () => prisma.chatMessage.update({ where: { id: photo.messageId }, data: { sentAt: new Date(Date.now() - 2 * 3_600_000) } }));
  expect(await itemsOf(f)).toEqual([[variantOf(catalog.polo, "M", "Negro")]]);
}

test("«en L» after a history photo of another product does not change the open order and asks the seller", async () => {
  for (const withHistoryPhoto of [true, false]) {
    const f = await fixture();
    try {
      const catalog = await seedCatalog(f);
      await poloOrder(f, catalog);
      if (withHistoryPhoto) await historyMessage(f, { direction: "incoming", imageId: randomUUID() });
      const done = await say(f, "en L", variantOnly({ Talla: "L" }));
      expect(await itemsOf(f)).toEqual([[variantOf(catalog.polo, withHistoryPhoto ? "M" : "L", "Negro")]]);
      // With the unread photo the seller is asked; without it the change is applied «Con duda».
      if (withHistoryPhoto) {
        expect(outcomeKindsOf(done)).toContain("variant_only");
        expect(noticeDue(done)).toBe(true);
      } else expect((await changesOf(f)).at(-1)!.doubt).not.toBeNull();
    } finally { await f.cleanup(); }
  }
});

test("«en L» after a history photo completes a live pending that L fits", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const photo = await showProduct(f, catalog.polo.productId);
    await say(f, "negro", completeFirst({ Color: "Negro" }));
    await inTenant(f, () => prisma.chatMessage.update({ where: { id: photo.messageId }, data: { sentAt: new Date(Date.now() - 2 * 3_600_000) } }));
    expect(await pendingCount(f)).toBe(1);
    await historyMessage(f, { direction: "incoming", imageId: randomUUID() });
    await say(f, "en L", completeFirst({ Talla: "L" }));
    expect(await itemsOf(f)).toEqual([[variantOf(catalog.polo, "L", "Negro")]]);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

const storedSearches = (f: Fixture) => inTenant(f, () => prisma.chatPhotoSearch.findMany({ orderBy: { messageId: "asc" } }));

/** The search of a photo that showed this product. */
const shownSearch = (productId: string, seen = "Polo negro"): PhotoSearch => ({ result: "found", seen: seen as PhotoSearch["seen"], askedValues: [], otherMatter: false,
  products: [{ productId: productId as ProductId, role: "shown", confidence: 0.95 as never, shows: [] }] });
const identifiedAs = (productId: string): Partial<ApplyChatMessageDependencies> => ({ identifyProductsInImage: async () =>
  ok({ kind: "found", method: "visual", productId: productId as ProductId, confidence: 0.95 as never, candidates: 1, topDistance: 0, search: shownSearch(productId) }) });

test("the same photo processed twice stores one search and changes the order once", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const messageId = await message(f, { codes: [] });

    const results = [await apply(f, messageId, identifiedAs(catalog.gorra.productId)), await apply(f, messageId, identifiedAs(catalog.gorra.productId))];

    expect(results.map(kind)).toEqual(["applied", "already_processed"]);
    expect((await chatOrders(f)).map(quantities)).toEqual([{ [catalog.gorra.variantIds[0]!]: 1 }]);
    expect(await storedSearches(f)).toMatchObject([{ messageId, result: "found" }]);
  } finally { await f.cleanup(); }
});

test("a photo message stores its order change and its photo search in one transaction", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const result = await apply(f, await message(f, { codes: [] }), { ...identifiedAs(catalog.gorra.productId),
      recordOrderMessage: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "boom" }) });

    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await inTenant(f, () => prisma.order.count())).toBe(0);
    expect(await storedSearches(f)).toEqual([]);
  } finally { await f.cleanup(); }
});

/** Applies a text and gives the context the stages were given. */
async function readingAfter(f: Fixture, text: string): Promise<ReadingInput["context"]> {
  let context: ReadingInput["context"] = [];
  await say(f, text, (_, input) => { if (input) context = input.context; return noIntent(_, input); });
  return context;
}

test("the next message reads what the photo showed", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    await apply(f, await message(f, { codes: [] }), identifiedAs(catalog.polo.productId));

    const photos = (await readingAfter(f, "en M")).flatMap(({ photo }) => photo ? [photo] : []);

    expect(photos).toMatchObject([{ seen: "Polo negro", products: [{ ref: "P1", productId: catalog.polo.productId, name: "Polo básico" }] }]);
  } finally { await f.cleanup(); }
});

test("a hidden product with the asked value is neither a candidate nor named", async () => {
  const f = await fixture();
  try {
    const hidden = await inTenant(f, () => seedProduct({ name: "Polo básico blanco", variants: [{ salePrice: 40 }] }));
    await apply(f, await message(f, { codes: [] }), identifiedAs(hidden.productId));
    await hideProduct(f, hidden.productId);

    const candidates = await inTenant(f, () => products.findMentionCandidates([{ words: "blanco", tagIds: [] }]));
    const named = (await readingAfter(f, "en M")).flatMap(({ photo }) => photo?.products ?? []);

    expect(candidates.success && candidates.data.mentions.flatMap(({ productIds }) => productIds)).toEqual([]);
    expect(named).toEqual([]);
  } finally { await f.cleanup(); }
});

test("the seller chooses the only product of a pending and it is added with the values it kept", async () => {
  const f = await fixture();
  try {
    const catalog = await seedCatalog(f);
    const { messageId } = await showProduct(f, catalog.polo.productId);
    const row = await storedPendings(f);
    const [created] = row!.pendings as Record<string, unknown>[];
    // The pending a photo leaves when no product of the model has the asked value: one candidate, with what every candidate sells.
    await inTenant(f, () => prisma.chatPendings.update({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } },
      data: { pendings: [{ ...created, subject: { kind: "product", candidates: [catalog.polo.productId] }, known: { Talla: "M" }, refusedOptions: [null] }] as Prisma.InputJsonArray } }));
    const current = await currentOf(f, messageId);
    expect(current.options).toMatchObject([{ name: "Polo básico" }]);
    expect(current.known).toEqual({ Talla: "M" });

    expect((await choose(f, current, { variantId: variantOf(catalog.polo, "M", "Negro") })).success).toBe(true);

    expect(await itemsOf(f)).toEqual([[variantOf(catalog.polo, "M", "Negro")]]);
    expect(await pendingCount(f)).toBe(0);
  } finally { await f.cleanup(); }
});

// ---- a refused value: photos and texts over the stored pendings ----

/** Two polos of one model (Polo B sells no black L), and an unrelated cap. */
async function seedTwins(f: Fixture) {
  const twin = async (name: string, rows: readonly (readonly [string, string])[]) => {
    const variants = rows.map(([Talla, Color]) => ({ id: randomUUID(), attributes: { Talla, Color }, salePrice: 40 }));
    const seeded = await inTenant(f, () => seedProduct({ name, variants }));
    return { productId: seeded.productId as string, whiteM: variants.find(({ attributes }) => attributes.Talla === "M" && attributes.Color === "Blanco")!.id };
  };
  const a = await twin("Polo A", [["M", "Negro"], ["M", "Blanco"], ["L", "Negro"], ["L", "Blanco"]]);
  const b = await twin("Polo B", [["M", "Negro"], ["M", "Blanco"], ["L", "Blanco"]]);
  const cap = await inTenant(f, () => seedProduct({ name: "Gorra", variants: [{ salePrice: 25 }] }));
  return { a, b, cap: cap.productId as string };
}
type Twins = Awaited<ReturnType<typeof seedTwins>>;
type Held = Readonly<{ id?: string; subject: object; known?: Record<string, string>; quantity?: number; refusedOptions?: readonly (string | null)[] }>;
type Stored = { id: string; subject: { kind: string; productId?: string; candidates?: string[] }; known: Record<string, string>; quantity: number; refusedOptions?: (string | null)[] };

const choiceOf = (twins: Twins) => ({ kind: "product", candidates: [twins.a.productId, twins.b.productId] });
const variantPendingOf = (productId: string) => ({ kind: "variant", productId });
const storedOf = async (f: Fixture) => ((await storedPendings(f))?.pendings ?? []) as unknown as Stored[];

/** Leaves exactly these pendings in the chat. A photo of Polo B was the last one and left the pending marked `left`. */
async function holding(f: Fixture, twins: Twins, pendings: readonly (Held & Readonly<{ left?: boolean }>)[]) {
  // With what the search saw, so a later text about «the last photo» finds its product.
  await apply(f, await message(f, { codes: [] }), identifiedAs(twins.b.productId));
  const [created] = (await storedPendings(f))!.pendings as Record<string, unknown>[];
  const rows = pendings.map(({ left, subject, known = {}, quantity = 1, refusedOptions }) => {
    const id = left ? created!.id as string : randomUUID();
    return { ...created, id, requestId: id, subject, known, quantity, ...(refusedOptions ? { refusedOptions } : {}) };
  });
  await inTenant(f, () => prisma.chatPendings.update({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } }, data: { pendings: rows as unknown as Prisma.InputJsonArray } }));
}

/** A caption of a photo of Polo B that says `words`. */
const captionReader = (twins: Twins, words: readonly string[]): Reader => (text) => {
  const mapped = words.map((word) => ({ attribute: word === "L" || word === "M" ? "Talla" : "Color", value: word === "negro" ? "Negro" : word, quote: quote(word) }));
  return { intent: requests("add", text),
    extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "photo_same_message" },
      values: words.map((word) => ({ attributeWords: null, valueWords: quote(word) })), quantity: null, price: null, changeVerb: null }],
    resolutions: [{ request: "R1", kind: "chosen", productId: twins.b.productId, values: mapped } as unknown as ProductResolution] };
};

const linesOf = async (f: Fixture) => (await chatOrders(f)).flatMap((order) => order.items.map((item) => ({
  name: item.productName, values: item.variantAttributes as Record<string, string>, quantity: Number(item.quantity) })));

const refusals = [[null], ["Color"], ["Color", "Talla"]] as const;
const captions = { none: null, sold: ["negro"], unsold: ["negro", "L"] } as const;
const rows = (["choice", "narrowed"] as const).flatMap((subject) => (["none", "sold", "unsold"] as const).flatMap((caption) => [1, 2].flatMap((count) => refusals.map((refused) => ({ subject, caption, count, refused })))));

test.each(rows)("a $subject refused $refused, $count pending(s) of the product, a photo of it with caption $caption keeps every unit and nothing unchosen", async ({ subject, caption, count, refused }) => {
  const f = await fixture();
  try {
    const twins = await seedTwins(f);
    // Without a caption the combination that is not sold is what the pending already knows.
    const asKnown: Record<string, string> = caption === "unsold" ? { Color: "Negro", Talla: "L" } : {};
    const known = Object.fromEntries(Object.entries(asKnown).filter(([name]) => !(refused as readonly (string | null)[]).includes(name)));
    const gorra = { subject: variantPendingOf(twins.cap), known: {}, quantity: 3 };
    await holding(f, twins, [{ subject: subject === "choice" ? choiceOf(twins) : variantPendingOf(twins.b.productId), known, quantity: 2, refusedOptions: refused, left: count === 1 },
      ...(count === 2 ? [{ subject: variantPendingOf(twins.b.productId), known: { Talla: "M" }, left: true }] : []), gorra]);
    const before = await storedOf(f);
    const words = captions[caption];

    const done = await showProduct(f, twins.b.productId, words ? captionReader(twins, words) : noIntent, words ? words.join(" en ") : null);

    const after = await storedOf(f);
    const lines = await linesOf(f);
    const total = (entries: readonly { quantity: number }[]) => entries.reduce((sum, { quantity }) => sum + quantity, 0);
    expect(total(after) + total(lines)).toBe(total(before));
    // The order the message creates takes the other product's pending too; nothing else of it changes.
    expect(after.find(({ subject: held }) => held.productId === twins.cap)).toEqual({ ...before.at(-1), order: expect.toSatisfy(() => true) });
    const said = words ? Object.fromEntries(words.map((word) => (word === "L" ? ["Talla", "L"] : ["Color", "Negro"]))) : {};
    for (const line of lines) {
      expect(line.name).toBe("Polo B");
      for (const [name, value] of Object.entries({ ...known, ...said })) expect(line.values[name]).toBe(value);
    }
    // Whatever was known or said is kept on a pending or a line, or the seller is told.
    for (const [name, value] of Object.entries({ ...known, ...said })) {
      if (![...after.map((pending) => pending.known), ...lines.map((line) => line.values)].some((values) => values[name] === value)) expect(noticeDue(done)).toBe(true);
    }
  } finally { await f.cleanup(); }
});

describe.each([null, "qué linda se ve"])("a photo without a readable request, caption %s", (caption) => {
  test.each([{ subject: "choice", refused: [null] }, { subject: "choice", refused: ["Color"] }, { subject: "narrowed", refused: [null] }] as const)(
    "of the one product of a $subject refused $refused ends the refusal and adds it as without it", async ({ subject, refused }) => {
      const f = await fixture();
      try {
        const twins = await seedTwins(f);
        // Black of Polo B comes in M only, so a kept black completes it; a refused colour is forgotten and leaves it pending.
        const known: Record<string, string> = refused[0] === null ? { Color: "Negro" } : {};
        await holding(f, twins, [{ subject: subject === "choice" ? choiceOf(twins) : variantPendingOf(twins.b.productId), known, quantity: 2, refusedOptions: refused, left: true }]);

        const done = await showProduct(f, twins.b.productId, noIntent, caption);

        expect(done.applied.kind === "applied" && done.applied.trace.answer).toBe("fixed");
        if (refused[0] === null) {
          expect(await linesOf(f)).toEqual([{ name: "Polo B", values: { Talla: "M", Color: "Negro" }, quantity: 2 }]);
          expect(await storedOf(f)).toEqual([]);
        } else {
          expect(await storedOf(f)).toMatchObject([{ subject: variantPendingOf(twins.b.productId), quantity: 2 }]);
          expect((await storedOf(f))[0]!.refusedOptions).toBeUndefined();
        }
      } finally { await f.cleanup(); }
    });

  test("of one product keeps a refusal that names an option on a narrowed pending", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      await holding(f, twins, [{ subject: variantPendingOf(twins.b.productId), known: { Talla: "M" }, refusedOptions: ["Color"], left: true }]);

      await showProduct(f, twins.b.productId, noIntent, caption);

      expect(await linesOf(f)).toEqual([]);
      expect(await storedOf(f)).toMatchObject([{ known: { Talla: "M" }, refusedOptions: ["Color"] }]);
    } finally { await f.cleanup(); }
  });
});

describe("a photo of one product of a refused choice with a caption", () => {
  test("that asks for a combination it does not sell narrows the choice, still refused, and notifies", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      await holding(f, twins, [{ subject: choiceOf(twins), refusedOptions: [null], left: true }]);

      const done = await showProduct(f, twins.b.productId, captionReader(twins, ["negro", "L"]), "negro en L");

      expect(await linesOf(f)).toEqual([]);
      expect(await storedOf(f)).toMatchObject([{ subject: variantPendingOf(twins.b.productId), refusedOptions: [null] }]);
      expect(outcomeKindsOf(done)).toContain("variant_not_available");
    } finally { await f.cleanup(); }
  });
});

test("a photo of one product of a refused choice adds it when its option is spelled with another case", async () => {
  const f = await fixture();
  try {
    const twins = await seedTwins(f);
    const lower = await inTenant(f, () => seedProduct({ name: "Polo C", variants: [{ attributes: { color: "Negro" }, salePrice: 40 }] }));
    await holding(f, twins, [{ subject: { kind: "product", candidates: [twins.a.productId, lower.productId] }, known: { Color: "Negro" }, refusedOptions: [null], left: true }]);

    const done = await showProduct(f, lower.productId);

    expect(await linesOf(f)).toEqual([{ name: "Polo C", values: { color: "Negro" }, quantity: 1 }]);
    expect(outcomeKindsOf(done)).not.toContain("variant_not_available");
  } finally { await f.cleanup(); }
});

describe("a value refused by a text after a photo", () => {
  /** «en rojo» (and more) about the last photo, which shows Polo B. */
  const refusing = (twins: Twins, lacked: readonly (readonly [string, string | null])[], kind: "add" | "change_variant" = "add"): Reader => (text) => ({ intent: requests(kind, text),
    extraction: [{ request: "R1" as RequestRef, kind, target: { kind: "context", basis: "last_photo", ref: "M1" as never }, values: lacked.map(([word]) => ({ attributeWords: null, valueWords: quote(word) })),
      quantity: null, price: null, changeVerb: null }],
    resolutions: [{ request: "R1", kind: "chosen", productId: twins.b.productId, values: [], unmatched: lacked.map(([word, attribute]) => ({ ...quote(word), attribute })) } as unknown as ProductResolution] });
  const two = (twins: Twins) => [{ subject: variantPendingOf(twins.b.productId), known: { Color: "Negro" } }, { subject: variantPendingOf(twins.b.productId), known: { Color: "Blanco" } }] as const;

  test("marks only the pending the photo left", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      const [black, white] = two(twins);
      await holding(f, twins, [black, { ...white, left: true }]);
      const before = await storedOf(f);

      const done = await say(f, "en rojo", refusing(twins, [["rojo", "Color"]]));

      const after = await storedOf(f);
      expect(after[0]).toEqual(before[0]);
      expect(after[1]).toMatchObject({ known: {}, refusedOptions: ["Color"] });
      expect(noticeDue(done)).toBe(true);
    } finally { await f.cleanup(); }
  });

  test("changes neither of two pendings when the photo left none of them, and still notifies", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      await holding(f, twins, two(twins));
      const before = await storedOf(f);

      const done = await say(f, "en rojo", refusing(twins, [["rojo", "Color"]]));

      expect(await storedOf(f)).toEqual(before);
      expect(noticeDue(done)).toBe(true);
    } finally { await f.cleanup(); }
  });

  test("by a change of variant aimed at an order line leaves the pending alone", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      for (const variantId of [twins.a.whiteM, twins.b.whiteM]) await apply(f, await message(f, { shows: variantId }));
      await holding(f, twins, [{ subject: variantPendingOf(twins.b.productId), known: { Talla: "M" }, left: true }]);
      const before = await storedOf(f);

      await say(f, "en rojo", refusing(twins, [["rojo", "Color"]], "change_variant"));

      expect(await storedOf(f)).toEqual(before);
    } finally { await f.cleanup(); }
  });

  test("keeps a lacked value with no option next to one with an option, so that one alone adds nothing", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      await holding(f, twins, [{ subject: variantPendingOf(twins.b.productId), known: { Talla: "M" }, left: true }]);

      await say(f, "en rojo y XL", refusing(twins, [["rojo", "Color"], ["XL", null]]));
      expect(await storedOf(f)).toMatchObject([{ refusedOptions: ["Color", null] }]);

      await say(f, "negro", completeFirst({ Color: "Negro" }));
      expect(await linesOf(f)).toEqual([]);
    } finally { await f.cleanup(); }
  });

  test("lists every option it lacks, so one of them alone adds nothing", async () => {
    const f = await fixture();
    try {
      const twins = await seedTwins(f);
      await holding(f, twins, [{ subject: variantPendingOf(twins.b.productId), known: { Talla: "M" }, left: true }]);

      await say(f, "en rojo y XL", refusing(twins, [["rojo", "Color"], ["XL", "Talla"]]));
      expect(await storedOf(f)).toMatchObject([{ known: {}, refusedOptions: ["Color", "Talla"] }]);

      await say(f, "negro", completeFirst({ Color: "Negro" }));
      expect(await linesOf(f)).toEqual([]);
    } finally { await f.cleanup(); }
  });
});

// ---- automatic replies: what the reading leaves for a reply ----

type Facts = Extract<NonNullable<IntentReading["reply"]>["facts"], object>;
const plainFacts: Facts = { otherLanguage: false, alsoForSeller: false, complaint: false, waitsForSeller: false };
/** The reader's answer with the block of the reply facts, which only the variant with facts gives. */
const withFacts = (reader: Reader, over: Partial<NonNullable<IntentReading["reply"]>> = {}): Reader => (text, input) => {
  const script = reader(text, input);
  return { ...script, intent: { ...script.intent, reply: { facts: plainFacts, listChoice: null, ...over } } };
};
/** Replies alone: no order is ever being taken. */
const noTakings: Omit<ReplyCapabilities, "openReplyReading" | "recordTurn"> = { onSellerMessage: async () => ok({ kind: "ignored" }),
  recordTaking: async () => ok(null), attachOrder: async () => ok({ attached: false, captureWithoutOrder: false }), markCaptureWithoutOrder: async () => ok(null) };
const repliesOn = (context: Partial<Omit<ReplyReadingContext, "taking">> = {}): ReplyCapabilities => ({
  ...noTakings,
  openReplyReading: async () => ok({ lastList: null, sentReplies: [], taking: null, ...context }),
  recordTurn,
});
const repliesOff: ReplyCapabilities = { ...noTakings, openReplyReading: async () => ok(null), recordTurn };
const turnsOf = (f: Fixture) => inTenant(f, () => prisma.replyTurn.findMany({ where: { chatId: f.chatId }, orderBy: { createdAt: "asc" } }));
const decisionsOf = (f: Fixture) => inTenant(f, () => prisma.chatMessageOutcome.findMany({ where: { companyId: f.companyId }, orderBy: { createdAt: "asc" }, select: { noticeDecision: true } }));
/** What the order and the pendings hold, without the ids each run draws. */
async function stateOf(f: Fixture, catalog: Catalog) {
  const variants = [...catalog.polo.variantIds, ...catalog.gorra.variantIds];
  const orders = (await chatOrders(f)).map((order) => ({ total: Number(order.total), items: order.items.map((item) => [variants.indexOf(item.variantId), Number(item.quantity)]).sort() }));
  const pendings = ((await storedPendings(f))?.pendings ?? []) as { known: unknown; quantity: number }[];
  const marks = await inTenant(f, () => prisma.orderItemChange.findMany({ where: { companyId: f.companyId }, orderBy: { seq: "asc" }, select: { decision: true } }));
  return { orders, pendings: pendings.map(({ known, quantity }) => ({ known, quantity })), marks };
}

test("with the setting off the reader and the photo search receive the text of today and no turn is left", async () => {
  const f = await fixture();
  try {
    const { gorra } = await seedCatalog(f);
    const inputs: ReadingInput[] = [];
    const seen: unknown[] = [];
    const reader: Reader = (text, input) => { if (input) inputs.push(input); return noIntent(text, input); };
    await say(f, "hola", reader, { replies: repliesOff });
    const messageId = await message(f, { codes: [] });
    await apply(f, messageId, { ...asReader(reader), replies: repliesOff, identifyProductsInImage: async (input) => { seen.push(input);
      return ok({ kind: "found", method: "visual", productId: gorra.productId as ProductId, confidence: 0.95 as never, candidates: 1, topDistance: 0, search: emptyPhotoSearch("found") }); } });
    expect(inputs.every((input) => !("reply" in input))).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("asksPayment");
    expect(await turnsOf(f)).toEqual([]);
    expect((await decisionsOf(f)).map(({ noticeDecision }) => noticeDecision)).toEqual([null, null]);
  } finally { await f.cleanup(); }
});

test("the same reader answers leave the same order, pendings and marks with the setting on and off", async () => {
  const run = async (replies: ReplyCapabilities) => {
    const f = await fixture();
    try {
      const catalog = await seedCatalog(f);
      const search = mentionsOf(catalog.polo.productId);
      const on = replies !== repliesOff;
      const reader = on ? withFacts(addProduct(catalog.polo.productId)) : addProduct(catalog.polo.productId);
      await say(f, "quiero el polo", reader, { replies, ...search });
      const complete = completeFirst({ Talla: "M", Color: "Negro" });
      await say(f, "M negro", on ? withFacts(complete) : complete, { replies, ...search });
      return { state: await stateOf(f, catalog), turns: (await turnsOf(f)).length, decisions: (await decisionsOf(f)).map(({ noticeDecision }) => noticeDecision) };
    } finally { await f.cleanup(); }
  };
  const off = await run(repliesOff);
  const on = await run(repliesOn());
  expect(on.state).toEqual(off.state);
  expect(off.state.orders).toHaveLength(1);
  expect([off.turns, on.turns]).toEqual([0, 2]);
  expect(on.decisions).toEqual([{ kind: "undecided" }, { kind: "undecided" }]);
});

test("invalid facts save the order as today, leave no reply and notify", async () => {
  const f = await fixture();
  try {
    const { gorra } = await seedCatalog(f);
    const done = await say(f, "una gorra", withFacts(addProduct(gorra.productId), { facts: "unavailable" }), { replies: repliesOn(), ...mentionsOf(gorra.productId) });
    expect(done.applied).toMatchObject({ kind: "applied", createdOrder: true, replyDue: true, noticeDue: false });
    expect(await chatOrders(f)).toHaveLength(1);
    expect((await turnsOf(f))[0]).toMatchObject({ state: "open", reading: { facts: "unavailable", intent: "requests", payment: null, lowerPrice: false, unavailable: [] } });
    expect((await decisionsOf(f))[0]).toEqual({ noticeDecision: { kind: "undecided" } });
    expect(await inTenant(f, () => prisma.buyerReply.count())).toBe(0);
  } finally { await f.cleanup(); }
});

test("the turn is saved with the outcome or not at all", async () => {
  const f = await fixture();
  try {
    const { gorra } = await seedCatalog(f);
    const failing: ReplyCapabilities = { ...repliesOn(), recordTurn: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) };
    const messageId = await message(f, { text: "una gorra" });
    expect(await apply(f, messageId, { ...asReader(withFacts(addProduct(gorra.productId))), replies: failing, ...mentionsOf(gorra.productId) }))
      .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await chatOrders(f)).toHaveLength(0);
    expect(await decisionsOf(f)).toEqual([]);
    expect(await turnsOf(f)).toEqual([]);
    expect(await apply(f, messageId, { ...asReader(withFacts(addProduct(gorra.productId))), replies: repliesOn(), ...mentionsOf(gorra.productId) })).toMatchObject({ success: true });
    expect(await turnsOf(f)).toHaveLength(1);
  } finally { await f.cleanup(); }
});

test("a failed read of the reply context saves the order and sends the notice of today", async () => {
  const f = await fixture();
  try {
    const { polo } = await seedCatalog(f);
    const failing: ReplyCapabilities = { ...repliesOn(), openReplyReading: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) };
    const done = await say(f, "quiero el polo", addProduct(polo.productId), { replies: failing, ...mentionsOf(polo.productId) });
    expect(done.applied).toMatchObject({ kind: "applied", replyDue: false, noticeDue: true });
    expect(await pendingCount(f)).toBe(1);
    expect(await turnsOf(f)).toEqual([]);
    expect((await decisionsOf(f))[0]).toEqual({ noticeDecision: null });
  } finally { await f.cleanup(); }
});

test("«el 2» chooses the second product of the list and «quiero 2» does not", async () => {
  const f = await fixture();
  try {
    const { polo, gorra } = await seedCatalog(f);
    const cap = await inTenant(f, () => seedProduct({ name: "Gorro de lana", variants: [{ salePrice: 30 }] }));
    const between: Reader = (text) => ({ intent: requests("add", text),
      extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "named", words: quote(text) }, values: [], quantity: null, price: null, changeVerb: null }],
      resolutions: [{ request: "R1" as RequestRef, kind: "between", productIds: [gorra.productId as ProductId, cap.productId as ProductId] }] });
    const search = { findMentionCandidates: async (mentions: readonly MentionQuery[]) => ok({ mentions: mentions.map(() => ({ productIds: [gorra.productId as ProductId, cap.productId as ProductId], unavailableProductIds: [], matchCount: 2, tagMatchCount: 0, reasons: [], wordsSearched: 1 })), durationMs: 0, timedOut: false }) };
    await say(f, "quiero una gorra", withFacts(between), { replies: repliesOn(), ...search });
    const [asked] = (await storedPendings(f))!.pendings as { id: string }[];
    const lastList = { pendingId: asked!.id as ChatPendingId, products: [{ productId: gorra.productId as ProductId, name: "Gorra" }, { productId: cap.productId as ProductId, name: "Gorro de lana" }] };
    const picking = (quantity: number | null): Reader => completeFirst({}, quantity);
    await say(f, "quiero 2", withFacts(picking(2)), { replies: repliesOn({ lastList }), ...search });
    expect((await itemsOf(f)).flat()).not.toContain(cap.variantIds[0]);
    await say(f, "el 2", withFacts(picking(2), { listChoice: { request: 1, position: 2, words: "el 2" } }), { replies: repliesOn({ lastList }), ...search });
    expect((await itemsOf(f)).flat()).toContain(cap.variantIds[0]);
    expect((await itemsOf(f)).flat()).not.toContain(polo.variantIds[0]);
  } finally { await f.cleanup(); }
});

test("«Blanco en M» with no such variant leaves the combination on the turn, and a buyer writing in English is answered in Spanish", async () => {
  const f = await fixture();
  try {
    const polo = await inTenant(f, () => seedProduct({ name: "Polo", variants: ["S", "M"].map((Talla) => ({ attributes: { Talla } })) }));
    const shirt = await inTenant(f, () => seedProduct({ name: "Camisa", options: [{ name: "Color", values: ["Blanco", "Negro"] }, { name: "Talla", values: ["S", "M"] }],
      variants: [{ attributes: { Color: "Blanco", Talla: "S" } }, { attributes: { Color: "Negro", Talla: "M" } }, { attributes: { Color: "Negro", Talla: "S" } }] }));
    const reader: Reader = (text) => ({ intent: requests("add", text),
      extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "named", words: quote(text) }, values: valuesOf({ Color: "Blanco", Talla: "M" }).map((value) => ({ ...value, valueWords: quote(text) })), quantity: null, price: null, changeVerb: null }],
      resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: shirt.productId as ProductId, values: [{ attribute: "Color", value: "Blanco", quote: quote(text) }, { attribute: "Talla", value: "M", quote: quote(text) }] }] });
    await say(f, "camisa blanco M", withFacts(reader, { facts: { ...plainFacts, otherLanguage: true } }), { replies: repliesOn(), ...mentionsOf(shirt.productId) });
    expect((await turnsOf(f))[0]!.reading).toMatchObject({ facts: { language: "es", otherLanguage: true },
      unavailable: [{ kind: "combination", productId: shirt.productId, values: [{ attribute: "Color", value: "Blanco" }, { attribute: "Talla", value: "M" }] }] });
    // A size no variant has, asked in English: the seller is offered the question of today, in Spanish.
    const unsold: Reader = (text) => ({ intent: requests("add", text),
      extraction: [{ request: "R1" as RequestRef, kind: "add", target: { kind: "named", words: quote(text) }, values: [{ attributeWords: null, valueWords: quote(text) }], quantity: null, price: null, changeVerb: null }],
      resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: polo.productId as ProductId, values: [], unmatched: [{ source: "current", text: "XL", attribute: "Talla" }] }] });
    await say(f, "the polo in XL please", withFacts(unsold, { facts: { ...plainFacts, otherLanguage: true } }), { replies: repliesOn(), ...mentionsOf(polo.productId) });
    expect((await turnsOf(f))[1]!.reading).toMatchObject({ facts: { language: "es", otherLanguage: true }, unavailable: [{ kind: "value", productId: polo.productId, attribute: "Talla", value: "XL" }] });
    const stored = await inTenant(f, () => prisma.chatMessageOutcome.findMany({ where: { companyId: f.companyId }, orderBy: { createdAt: "asc" } }));
    expect((stored[1]!.outcomes as { kind: string }[]).map((outcome) => outcome.kind)).toEqual(["pending_created", "variant_not_available"]);
  } finally { await f.cleanup(); }
});

const featureStore = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

test("the reply capabilities read the context only with the feature and the setting on, and save the turn under the company", async () => {
  const f = await fixture();
  try {
    const { gorra } = await seedCatalog(f);
    const reader = withFacts(addProduct(gorra.productId));
    const run = async () => say(f, "una gorra", reader, { replies: replyReadingCapabilities(), ...mentionsOf(gorra.productId) });
    await run();
    await inTenant(f, () => prisma.automaticReplySettings.create({ data: { mode: "attends", switchedOnAt: new Date(Date.now() - 60_000) } }));
    await run();
    expect(await turnsOf(f)).toEqual([]);
    await featureStore().setFeature(f.companyId as CompanyId, automaticRepliesFeature, true);
    await run();
    const turns = await turnsOf(f);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.dueAt!.getTime() - turns[0]!.createdAt.getTime()).toBe(120_000);
  } finally {
    await featureStore().setFeature(f.companyId as CompanyId, automaticRepliesFeature, false);
    await inTenant(f, () => prisma.automaticReplySettings.deleteMany());
    await f.cleanup();
  }
});

const setClosing = (f: Fixture, orderClosing: "confirmation_or_payment" | "dispatch") => inTenant(f, () => prisma.company.update({ where: { id: f.companyId }, data: { orderClosing } }));
const pay = (f: Fixture, orderId: string, amount: number) => inTenant(f, async () => {
  const paid = await orders.registerPayment({ orderId: orderId as OrderId, paymentId: randomUUID() as PaymentId, amount: { amount, currency: "PEN" }, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, access(f));
  if (!paid.success) throw new Error(paid.error.code);
});
const stockOf = (f: Fixture, variantId: string) => inTenant(f, async () => Number((await prisma.warehouseStock.findFirstOrThrow({ where: { variantId } })).quantity));
const orderOfDb = async (f: Fixture, orderId: string) => inTenant(f, async () => {
  const found = await findOrderAggregate(orderId as OrderId, f.companyId as CompanyId);
  if (!found.success || !found.data) throw new Error("Expected the order");
  return found.data;
});
const balanceOf = async (f: Fixture, orderId: string) => {
  const summary = orderStateMachine.getPaymentSummary(await orderOfDb(f, orderId));
  if (!summary.success) throw new Error(summary.error.code);
  return summary.data.balanceDue.amount;
};
/** A shirt (10) and a cap (25) with stock, and the chat's order of one shirt; `paid` settles it and so deducts its stock. */
async function committedOrder(f: Fixture, options: { paid?: boolean; shirtStock?: number; capStock?: number } = {}) {
  await setClosing(f, "dispatch");
  const catalog = await seedCatalog(f);
  const shirt = f.variantIds[0]!;
  const cap = catalog.gorra.variantIds[0]!;
  await inTenant(f, async () => { await setTestStock(shirt, options.shirtStock ?? 5); await setTestStock(cap, options.capStock ?? 4); });
  await apply(f, await message(f, { shows: shirt }));
  const [order] = await chatOrders(f);
  if (options.paid !== false) await pay(f, order!.id, 10);
  return { orderId: order!.id, catalog, shirt, cap };
}
const addCapTo = (f: Fixture, catalog: Catalog) => say(f, "agrégame una gorra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
async function saveHomeDelivery(f: Fixture, orderId: string, cost: number) {
  const home = { method: "home", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } },
    destination: { country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", address: "Jr. 1", instructions: null },
    pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null },
    recordedBy: { kind: "seller", userId: f.sellerId } } as unknown as DeliverySnapshot;
  const delivered = orderStateMachine.setDelivery(await orderOfDb(f, orderId), { resolved: { delivery: home, cost: { amount: cost, currency: "PEN" }, zoneId: randomUUID(), dispatch: null } });
  if (!delivered.success) throw new Error("Expected the delivery");
  await inTenant(f, () => withinTransaction(() => saveDelivery(orderId as OrderId, f.companyId as CompanyId, delivered.data)));
}
/** One committed test fixture at a time, cleaned up whatever happens. */
async function withFixture(work: (f: Fixture) => Promise<void>) {
  const f = await fixture();
  try { await work(f); } finally { await f.cleanup(); }
}

test("the SQL rule and the domain rule agree for every order state and both closings", () => withFixture(async (f) => {
  // A confirmed checkout is only valid with the buyer's name and phone.
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  const [order] = await chatOrders(f);
  const warehouseId = (await inTenant(f, () => prisma.warehouse.findFirstOrThrow())).id;
  await saveHomeDelivery(f, order!.id, 0);
  const at = new Date();
  const plain = { cancelled: false, cancelledAt: null, completedAt: null, shippedAt: null, deliveredAt: null, deliveryStatus: "pending", stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null, checkoutEnabledAt: null, checkoutConfirmedAt: null, taxSubmissionLock: Prisma.DbNull };
  const deducted = { stockDeducted: true, stockDeductedAt: at, stockWarehouseId: warehouseId };
  const states: readonly [string, Record<string, unknown>][] = [
    ["plain", {}], ["confirmed checkout", { checkoutEnabledAt: at, checkoutConfirmedAt: at }], ["deducted", deducted], ["shipped", { ...deducted, deliveryStatus: "shipped", shippedAt: at }],
    ["delivered", { ...deducted, deliveryStatus: "delivered", shippedAt: at, deliveredAt: at }], ["cancelled", { cancelled: true, cancelledAt: at }], ["document lock", { taxSubmissionLock: { saleDocumentId: randomUUID(), status: "issued" } }],
  ];
  const agree = async (name: string) => {
    for (const closing of ["confirmation_or_payment", "dispatch"] as const) {
      const sql = await inTenant(f, () => findOpenChatOrderCandidate(f.chatId as ChatId, closing));
      expect([name, closing, sql.success && sql.data !== null]).toEqual([name, closing, isOpenForMessageItems(await orderOfDb(f, order!.id), f.chatId as ChatId, closing)]);
    }
  };
  for (const [name, state] of states) {
    await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: { ...plain, ...state } as never }));
    await agree(name);
  }
  await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: plain as never }));
  const reported = await addPayment(f, order!.id, "reported", at.toISOString());
  await agree("reported payment");
  await voidPayment(f, reported, at.toISOString());
  await agree("voided payment");
  const rejected = randomUUID();
  await inTenant(f, () => prisma.payment.create({ data: { id: rejected, orderId: order!.id, status: "rejected", amount: null, currency: "PEN", method: null,
    data: { report: { receiptImageId: randomUUID(), reportedAt: at.toISOString() }, rejectedAt: at.toISOString(), rejectedBy: f.sellerId, reason: "unreadable" } } }));
  await agree("rejected payment");
  await inTenant(f, () => prisma.payment.delete({ where: { id: rejected } }));
  await addPayment(f, order!.id, "confirmed", at.toISOString());
  await agree("confirmed payment");
  await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: { ...plain, ...deducted, deliveryStatus: "delivered", shippedAt: at, deliveredAt: at, completedAt: at } as never }));
  await agree("completed");
}));

test("a newer order with a rejected receipt does not hide an older open one", () => withFixture(async (f) => {
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  const [older] = await chatOrders(f);
  const hold = await addPayment(f, older!.id, "reported", new Date().toISOString());
  await apply(f, await message(f, { shows: f.variantIds[1]! }));
  const [, newer] = await chatOrders(f);
  await voidPayment(f, hold, new Date().toISOString());
  await inTenant(f, async () => {
    const reportedAt = new Date().toISOString();
    await prisma.payment.create({ data: { id: randomUUID(), orderId: newer!.id, status: "rejected", amount: null, currency: "PEN", method: null,
      data: { report: { receiptImageId: randomUUID(), reportedAt }, rejectedAt: reportedAt, rejectedBy: f.sellerId, reason: "unreadable" } } });
  });
  expect(await inTenant(f, () => findOpenChatOrderCandidate(f.chatId as ChatId, "confirmation_or_payment"))).toEqual(ok(older!.id));
}));

test("a company without a choice opens a new order after the payment", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f);
  await setClosing(f, "confirmation_or_payment");
  await addCapTo(f, catalog);
  const all = await chatOrders(f);
  expect(all).toHaveLength(2);
  expect(all.find(({ id }) => id === orderId)!.items).toHaveLength(1);
}));

test("under dispatch a paid and deducted order grows, keeps its payment and deducts the added unit", () => withFixture(async (f) => {
  const { orderId, catalog, shirt, cap } = await committedOrder(f);
  const done = await addCapTo(f, catalog);
  expect(done.applied).toMatchObject({ kind: "applied", createdOrder: false, closing: "dispatch", additionsOnly: true });
  const order = await orderOfDb(f, orderId);
  expect(order.total.amount).toBe(35);
  expect(order.payments).toHaveLength(1);
  expect(await balanceOf(f, orderId)).toBe(25);
  expect(order.items.map((item) => item.stockDeductedQuantity)).toEqual([1, 1]);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([4, 3]);
}));

const setNamedQuantity = (productId: string, quantity: number): Reader => (text) => ({ intent: { kind: "requests", requests: [{ id: "R1" as RequestRef, kind: "change_quantity", quote: quote(text) }], language: "es", addresses: [] },
  extraction: [{ request: "R1" as RequestRef, kind: "change_quantity", target: { kind: "named", words: quote(text) }, values: [], quantity: { value: quantity, mode: "set", quote: quote(text) }, price: null, changeVerb: null }],
  resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productId as ProductId, values: [] }] });
/** A text of the buyer that the provider brought (no user uploaded it) or the seller's phone did. */
async function sayThrough(f: Fixture, uploader: string | null, text: string, catalog: Catalog, reader: Reader) {
  const messageId = await message(f, { text }, { uploader });
  const over = { ...asReader(reader), ...mentionsOf(catalog.gorra.productId) };
  const result = await apply(f, messageId, over);
  if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
  // A redelivery of the same message changes nothing.
  expect((await apply(f, messageId, over)).success).toBe(true);
}
const editMovementsOf = (f: Fixture, orderId: string) => inTenant(f, async () => (await prisma.stockMovement.findMany({ where: { orderId, kind: "order_edit" }, orderBy: { position: "asc" } }))
  .map((movement) => ({ variantId: movement.variantId, quantity: Number(movement.quantity), userId: movement.userId })));

test.each([["the provider", false], ["the phone", true]])("under dispatch a message from %s adds to and changes a deducted order, once, and records who", (_way, fromPhone) => withFixture(async (f) => {
  const { orderId, catalog, shirt, cap } = await committedOrder(f);
  const user = fromPhone ? f.sellerId : null;

  await sayThrough(f, user, "agrégame una gorra", catalog, addProduct(catalog.gorra.productId));
  expect((await orderOfDb(f, orderId)).items.map((item) => item.stockDeductedQuantity)).toEqual([1, 1]);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([4, 3]);

  await sayThrough(f, user, "mejor que sean 2 gorras", catalog, setNamedQuantity(catalog.gorra.productId, 2));
  expect((await orderOfDb(f, orderId)).items.map((item) => [Number(item.quantity), item.stockDeductedQuantity])).toEqual([[1, 1], [2, 2]]);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([4, 2]);

  // The closing rules only let a message add to a deducted order: a removal moves nothing.
  await sayThrough(f, user, "ya no quiero la gorra", catalog, removeProduct(catalog.gorra.productId));
  expect((await orderOfDb(f, orderId)).items).toHaveLength(2);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([4, 2]);

  expect(await editMovementsOf(f, orderId)).toEqual([{ variantId: cap, quantity: -1, userId: user }, { variantId: cap, quantity: -1, userId: user }]);
  expect(await chatOrders(f)).toHaveLength(1);
}));

test("an added product without stock leaves the order waiting and the rest deducted", () => withFixture(async (f) => {
  const { orderId, catalog, shirt } = await committedOrder(f, { capStock: 0 });
  await addCapTo(f, catalog);
  const order = await orderOfDb(f, orderId);
  expect(order.items).toHaveLength(2);
  expect(order.items.map((item) => item.stockDeductedQuantity).sort()).toEqual([0, 1]);
  expect(await stockOf(f, shirt)).toBe(4);
  expect(await inTenant(f, () => orders.ship(orderId as OrderId, access(f)))).toMatchObject({ success: false, error: { code: "INSUFFICIENT_STOCK" } });
}));

test("a paid order waiting for stock that grows deducts nothing until the difference is paid", () => withFixture(async (f) => {
  const { orderId, catalog, shirt, cap } = await committedOrder(f, { shirtStock: 0 });
  await addCapTo(f, catalog);
  expect((await orderOfDb(f, orderId)).stockDeducted).toBe(false);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([0, 4]);
  await inTenant(f, () => setTestStock(shirt, 5));
  expect((await orderOfDb(f, orderId)).stockDeducted).toBe(false);
  await pay(f, orderId, 25);
  expect((await orderOfDb(f, orderId)).stockDeducted).toBe(true);
  expect([await stockOf(f, shirt), await stockOf(f, cap)]).toEqual([4, 3]);
}));

test("free delivery won by an addition after paying leaves the order paid with its excess", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f, { paid: false });
  await saveHomeDelivery(f, orderId, 30);
  await pay(f, orderId, 40);
  await inTenant(f, () => prisma.freeDelivery.create({ data: { id: randomUUID(), name: "Desde 30", minimum: 30, currency: "PEN", allZones: true, startsOn: new Date("2020-01-01"), createdAt: new Date("2020-01-01") } }));
  await addCapTo(f, catalog);
  const order = await orderOfDb(f, orderId);
  expect([order.total.amount, order.deliveryCharge.amount]).toEqual([35, 0]);
  expect(orderStateMachine.getPaymentSummary(order)).toMatchObject({ success: true, data: { status: "paid", balanceDue: { amount: 0 } } });
  expect(order.payments).toMatchObject([{ status: "confirmed", amount: { amount: 40 } }]);
}));

test("raising a line of a paid order reprices only that line, by its volume price", () => withFixture(async (f) => {
  await setClosing(f, "dispatch");
  const tiered = await seedTiered(f);
  await inTenant(f, () => setTestStock(tiered.variantIds[0]!, 20));
  await say(f, "3 polos M", addSized(tiered.productId, "M", 3), mentionsOf(tiered.productId));
  const [order] = await chatOrders(f);
  await pay(f, order!.id, 30);
  await say(f, "mejor 10", setQuantity(10));
  expect(await storedLines(f)).toEqual([[10, 8, 80]]);
  expect(await balanceOf(f, order!.id)).toBe(50);
  expect(await stockOf(f, tiered.variantIds[0]!)).toBe(10);
}));

test("the questions of a held pending are not open until its order opens again", () => withFixture(async (f) => {
  await setClosing(f, "dispatch");
  const catalog = await seedCatalog(f);
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  const [order] = await chatOrders(f);
  const asked = await showProduct(f, catalog.polo.productId);
  const [pending] = (await storedPendings(f))!.pendings as { id: string }[];
  await suggest(f, asked.messageId, [{ kind: "pending_created", pendingId: pending!.id }]);
  const questions = () => inTenant(f, () => orders.findOpenQuestions([asked.messageId]));
  const openCount = async () => { const found = await questions(); if (!found.success) throw new Error(found.error.code); return found.data.length; };
  expect(await openCount()).toBe(1);
  await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: { taxSubmissionLock: { saleDocumentId: randomUUID(), status: "issued" } } }));
  expect(await openCount()).toBe(0);
  await inTenant(f, () => prisma.order.update({ where: { id: order!.id }, data: { taxSubmissionLock: Prisma.DbNull } }));
  expect(await openCount()).toBe(1);
}));

test("a deducted order rolls the message back when its stock cannot be adjusted", () => withFixture(async (f) => {
  const { orderId, catalog, cap } = await committedOrder(f);
  const messageId = await message(f, { text: "agrégame una gorra" });
  const result = await apply(f, messageId, { ...asReader(addProduct(catalog.gorra.productId)), ...mentionsOf(catalog.gorra.productId), publishStockEvent: async () => ok({ kind: "skipped_locked" } as never) });
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect((await orderOfDb(f, orderId)).items).toHaveLength(1);
  expect(await inTenant(f, () => prisma.chatMessageOutcome.count({ where: { messageId } }))).toBe(0);
  expect(await stockOf(f, cap)).toBe(4);
}));

test("the same message applied twice adds and deducts once", () => withFixture(async (f) => {
  const { orderId, catalog, cap } = await committedOrder(f);
  const messageId = await message(f, { text: "agrégame una gorra" });
  const over = { ...asReader(addProduct(catalog.gorra.productId)), ...mentionsOf(catalog.gorra.productId) };
  await apply(f, messageId, over);
  await apply(f, messageId, over);
  expect((await orderOfDb(f, orderId)).items.map((item) => Number(item.quantity))).toEqual([1, 1]);
  expect(await stockOf(f, cap)).toBe(3);
}));

test("a message that waits for the dispatch creates a new order", () => withOrderTableGate("shared", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f);
  const messageId = await message(f, { text: "agrégame una gorra" });
  const over = { ...asReader(addProduct(catalog.gorra.productId)), ...mentionsOf(catalog.gorra.productId) };
  // The message finds the order open, waits for its lock, and reads it sent once the holder commits.
  const lock = await holdOrderLock(f, orderId);
  const waiting = apply(f, messageId, over);
  await lock.waiters(1);
  await lock.release(() => prisma.order.update({ where: { id: orderId }, data: { deliveryStatus: "shipped", shippedAt: new Date() } }));
  expect(await waiting).toMatchObject({ success: true, data: { createdOrder: true } });
  expect((await orderOfDb(f, orderId)).items).toHaveLength(1);
  expect(await chatOrders(f)).toHaveLength(2);
})));

test("undoing the addition returns its unit and the order is paid again", () => withFixture(async (f) => {
  const { orderId, catalog, cap } = await committedOrder(f);
  const added = await addCapTo(f, catalog);
  expect(await undo(f, orderId, added.messageId)).toMatchObject({ success: true, data: { undone: true } });
  expect((await orderOfDb(f, orderId)).items).toHaveLength(1);
  expect(await balanceOf(f, orderId)).toBe(0);
  expect(await stockOf(f, cap)).toBe(4);
}));

test("resolving a pending on a paid order adds it and settles its stock", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f);
  const variant = variantOf(catalog.polo, "L", "Blanco");
  await inTenant(f, () => setTestStock(variant, 3));
  await showProduct(f, catalog.polo.productId);
  const loaded = await inTenant(f, () => prisma.chatPendings.findUniqueOrThrow({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } } }));
  const [stored] = loaded.pendings as unknown as { id: string; sourceMessageId: string; lastChangedAt: string }[];
  const resolved = await inTenant(f, () => orders.resolvePending({ resolutionId: randomUUID() as PendingResolutionId, messageId: stored!.sourceMessageId as ChatMessageId, pendingId: stored!.id as ChatPendingId,
    revision: new Date(stored!.lastChangedAt), choice: { kind: "add", variantId: variant as VariantId, quantity: 1 as PositiveInteger, seen: null } }, access(f), takings));
  expect(resolved).toMatchObject({ success: true });
  expect((await orderOfDb(f, orderId)).items.map((item) => item.stockDeductedQuantity)).toEqual([1, 1]);
  expect(await stockOf(f, variant)).toBe(2);
}));

test("changing the closing rule applies to the next message of an earlier order", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f);
  await setClosing(f, "confirmation_or_payment");
  await addCapTo(f, catalog);
  await setClosing(f, "dispatch");
  await say(f, "otra gorra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));
  const all = await chatOrders(f);
  expect(all).toHaveLength(2);
  expect(all.find(({ id }) => id === orderId)!.items).toHaveLength(1);
}));

test("a product held by a boleta is asked again in the same order once the boleta is rejected", () => withFixture(async (f) => {
  await setClosing(f, "dispatch");
  const catalog = await seedCatalog(f);
  await apply(f, await message(f, { shows: f.variantIds[0]! }));
  const [order] = await chatOrders(f);
  await showProduct(f, catalog.polo.productId);
  const setLock = (lock: Parameters<typeof setTaxSubmissionLock>[2]) => inTenant(f, () => withinTransaction(() => setTaxSubmissionLock(order!.id as OrderId, f.companyId as CompanyId, lock)));
  await setLock({ saleDocumentId: randomUUID() as never, status: "in_doubt" });
  await say(f, "hola", noIntent);
  expect(await pendingCount(f)).toBe(1);
  await setLock(null);
  await say(f, "en talla M negro", completeFirst({ Talla: "M", Color: "Negro" }));
  expect(await chatOrders(f)).toHaveLength(1);
  expect((await orderOfDb(f, order!.id)).items.map((item) => item.variantId).sort()).toEqual([f.variantIds[0]!, variantOf(catalog.polo, "M", "Negro")].sort());
  expect(await pendingCount(f)).toBe(0);
}));

const marksOf = async (f: Fixture, orderId: string) => (await orderOfDb(f, orderId)).payments.map((payment) => payment.status === "reported" && payment.data.productsAddedAfterReport === true);
const sendReceipt = (f: Fixture, orderId: string) => addPayment(f, orderId, "reported", new Date().toISOString());

test("a reported payment is marked after an addition from a message or a choice, and not after its undo", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f, { paid: false });
  await sendReceipt(f, orderId);
  expect(await marksOf(f, orderId)).toEqual([false]);
  const added = await addCapTo(f, catalog);
  expect(await marksOf(f, orderId)).toEqual([true]);
  // A receipt sent after the addition already covers it.
  await sendReceipt(f, orderId);
  expect((await marksOf(f, orderId)).sort()).toEqual([false, true]);
  const undone = await undo(f, orderId, added.messageId);
  if (!undone.success) throw new Error(undone.error.code);
  expect(undone.data.order.payments.map((payment) => payment.status === "reported" && payment.data.productsAddedAfterReport === true)).toEqual([false, false]);
  expect(await marksOf(f, orderId)).toEqual([false, false]);

  const variant = variantOf(catalog.polo, "L", "Blanco");
  await inTenant(f, () => setTestStock(variant, 3));
  await showProduct(f, catalog.polo.productId);
  const loaded = await inTenant(f, () => prisma.chatPendings.findUniqueOrThrow({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } } }));
  const [stored] = loaded.pendings as unknown as { id: string; sourceMessageId: string; lastChangedAt: string }[];
  expect((await marksOf(f, orderId)).some(Boolean)).toBe(false);
  expect(await inTenant(f, () => orders.resolvePending({ resolutionId: randomUUID() as PendingResolutionId, messageId: stored!.sourceMessageId as ChatMessageId, pendingId: stored!.id as ChatPendingId,
    revision: new Date(stored!.lastChangedAt), choice: { kind: "add", variantId: variant as VariantId, quantity: 1 as PositiveInteger, seen: null } }, access(f), takings))).toMatchObject({ success: true });
  expect(await marksOf(f, orderId)).toEqual([true, true]);
}));

test("the detail, message undo and review answers carry who delivered and shipped only with the header", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f, { paid: false });
  // One message to undo for each client.
  const first = await addCapTo(f, catalog), added = await addCapTo(f, catalog);
  const app = express();
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin"), company: { id: f.companyId, country: "PE" }, user: { id: f.sellerId, name: "Seller" } };
    void withTenantIsolation(f.companyId, async () => { next(); await new Promise<void>((resolve) => response.once("close", resolve)); }); });
  app.use(express.json());
  app.use("/api/orders", messageUndoRoutes, orderReviewRoutes, orderRoutes);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    const send = async (path: string, readsAuthors: boolean, body?: unknown) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/orders/${orderId}${path}`, { method: path === "/aggregate" || path.startsWith("/review?") ? "GET" : "POST",
        headers: { ...readsAuthors ? { [orderFulfillmentAuthorsHeader]: "1" } : {}, ...body === undefined ? {} : { "content-type": "application/json" } },
        ...body === undefined ? {} : { body: JSON.stringify(body) } });
      const answer = await response.json();
      expect(response.status, JSON.stringify(answer)).toBe(200);
      return answer as { order?: unknown; loaded?: unknown };
    };
    for (const [message, readsAuthors] of [[added, false], [first, true]] as const) parseAsClient((await send(`/messages/${message.messageId}/undo`, readsAuthors)).order, readsAuthors);
    const { loaded } = await send("/review?rows=all", true);
    const review = { version: 1, id: randomUUID(), origin: "detail", linkAction: null, loaded, corrections: [] };
    for (const readsAuthors of [false, true]) parseAsClient((await send("/reviews", readsAuthors, review)).order, readsAuthors);

    // Delivered by the buyer's message and shipped by voucher, so the values are not null.
    const courierId = (await seededCourier("shalom")).id;
    const at = new Date();
    const warehouseId = (await inTenant(f, () => prisma.warehouse.findFirstOrThrow())).id;
    await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: { deliveryStatus: "delivered", shippedAt: at, deliveredAt: at, stockDeducted: true,
      stockDeductedAt: at, stockWarehouseId: warehouseId, deliveredMessageId: added.messageId, voucherCourierId: courierId, voucherNumber: "A1" } }));
    const installed = await send("/aggregate", false);
    parseAsClient(installed, false);
    expect(await send("/aggregate", true)).toMatchObject({ deliveredBy: "buyer_message", shippedByVoucher: { courier: expect.stringMatching(/shalom/i) } });
  } finally { server.close(); }
}));

test("the mark is sent only to a client with the header", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f, { paid: false });
  await sendReceipt(f, orderId);
  await addCapTo(f, catalog);
  const app = express();
  app.use((_request, response, next) => { response.locals.auth = { permissions: permissionsOf("admin"), company: { id: f.companyId, country: "PE" }, user: { id: f.sellerId, name: "Seller" } };
    void withTenantIsolation(f.companyId, async () => { next(); await new Promise<void>((resolve) => response.once("close", resolve)); }); });
  app.use("/api/orders", orderRoutes);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    const read = async (headers: Record<string, string>) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/orders/${orderId}/aggregate`, { headers });
      expect(response.status).toBe(200);
      return (await response.json() as { payments: { data: Record<string, unknown> }[] }).payments[0]!.data;
    };
    expect(await read({ [orderChatAdditionsHeader]: "1" })).toMatchObject({ productsAddedAfterReport: true });
    expect(Object.keys(await read({})).sort()).toEqual(["amountMismatch", "receiptImageId", "reportedAt"]);
  } finally { server.close(); }
}));

describe("an order taking", () => {
  const keyword = "yoyos";
  const answers = (words: Partial<TakenWords> = {}, handsOver: HandoverReading["handsOver"] = "yes"): HandoverReading =>
    ({ handsOver, language: null, words: { ...nothingTaken, ...words } });

  /** The capabilities of automatic replies with a scripted handover stage; `seen` keeps what each call read. */
  function handover(reading: HandoverReading = answers()) {
    const seen: HandoverInput[] = [];
    const stages: ReaderStages = { ...stagesFromReader(noIntent),
      readHandover: async (input) => { seen.push(input); return ok({ value: reading, call: stageCall("handover", "primary") }); } };
    const replies = createReplyReadingCapabilities({ ...sellerOrderPorts(stages),
      startConditions: async () => ok({ hasPaymentMethod: true, hasDeliveryMethod: true }) });
    return { seen, replies };
  }

  /** A number connected through the provider: without one nothing is taken. */
  const connectNumber = (f: Fixture) => inTenant(f, () => prisma.messagingConnection.create({ data: { id: randomUUID(),
    phoneNumber: `+51${Math.floor(900_000_000 + Math.random() * 99_999_999)}`, externalAccountId: randomUUID(), externalNumberId: randomUUID(),
    status: "connected", access: Buffer.from("sealed"), connectedAt: new Date() } }));

  async function withTaking(work: (f: Fixture, catalog: Catalog) => Promise<void>) {
    const f = await fixture();
    try {
      const catalog = await seedCatalog(f);
      // A product with no stock refuses the handover.
      await inTenant(f, async () => { for (const id of [...catalog.polo.variantIds, ...catalog.gorra.variantIds]) await setTestStock(id, 5); });
      await inTenant(f, () => prisma.automaticReplySettings.create({ data: { mode: "takes_order", keyword, switchedOnAt: new Date(Date.now() - 60_000) } }));
      await connectNumber(f);
      await work(f, catalog);
    } finally {
      await inTenant(f, () => prisma.messagingConnection.deleteMany());
      await featureStore().setFeature(f.companyId as CompanyId, automaticRepliesFeature, false);
      await inTenant(f, async () => {
        await prisma.replyTurn.deleteMany(); await prisma.buyerReply.deleteMany(); await prisma.teamNotice.deleteMany();
        await prisma.orderTaking.deleteMany(); await prisma.messageMaskedText.deleteMany(); await prisma.messageTrace.deleteMany();
        await prisma.automaticReplySettings.deleteMany();
      });
      await f.cleanup();
    }
  }

  async function sellerMessage(f: Fixture, text: string, externalId = `ext-${randomUUID()}`) {
    const id = randomUUID() as ChatMessageId;
    await inTenant(f, () => prisma.chatMessage.create({ data: { id, chatId: f.chatId, externalId, whatsappMessageId: `wa-${id}`, direction: "outgoing",
      source: "seller", type: "text", text, sentAt: new Date(), receivedAt: new Date() } }));
    return id;
  }
  async function sellerSays(f: Fixture, text: string, caps = handover()) {
    const messageId = await sellerMessage(f, text);
    const result = await apply(f, messageId, { replies: caps.replies });
    if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
    return messageId;
  }
  const buyerSays = (f: Fixture, text: string, reader: Reader = noIntent, over: Partial<ApplyChatMessageDependencies> = {}) =>
    say(f, text, reader, { replies: handover().replies, ...over });
  const askPolo = (f: Fixture, catalog: Catalog) => buyerSays(f, "quiero el polo", addProduct(catalog.polo.productId), mentionsOf(catalog.polo.productId));

  const takingsOf = (f: Fixture) => inTenant(f, () => prisma.orderTaking.findMany({ orderBy: { createdAt: "asc" } }));
  const noticesOf = async (f: Fixture) => (await inTenant(f, () => prisma.teamNotice.findMany({ orderBy: { createdAt: "asc" } }))).map(({ kind }) => kind);
  const outcomesOfMessage = async (f: Fixture, messageId: string) => {
    const row = await inTenant(f, () => prisma.chatMessageOutcome.findFirst({ where: { messageId } }));
    return (row?.outcomes as readonly { kind: string }[] | undefined)?.map(({ kind }) => kind) ?? [];
  };

  const ana = { buyerName: "Ana Torres", address: "Jr. Lima 123", district: "Miraflores", document: "45871236" };
  const anaText = "Soy Ana Torres, DNI 45871236, vivo en Jr. Lima 123, Miraflores";

  test("a buyer's audio during a taking is left out of what the next text is read with", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, `${keyword} te toma el pedido`);
    const id = randomUUID();
    await inTenant(f, () => prisma.chatMessage.create({ data: { id, chatId: f.chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming",
      source: "contact", type: "audio", audioMediaId: `media-${id}`, sentAt: new Date(), receivedAt: new Date() } }));
    const read: string[][] = [];
    const listening: Reader = (text, input) => { read.push(input.context.map((line) => line.text ?? "")); return noIntent(text, input); };
    await buyerSays(f, "una consulta", listening);
    await buyerSays(f, "otra cosa", listening);

    expect(read.length).toBeGreaterThan(1);
    expect(read.flat()).not.toContain("");
    expect(await outcomesOfMessage(f, id)).toEqual([]);
    expect(await takingsOf(f)).toMatchObject([{ returnedAt: null }]);
  }));

  test("an outgoing message without the keyword calls no AI", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const caps = handover();
    await sellerSays(f, "Claro, ya te atiendo", caps);
    expect(caps.seen).toHaveLength(0);
    expect(await takingsOf(f)).toEqual([]);
  }));

  test("with nothing saved the word «asistente» hands the chat over", () => withTaking(async (f, catalog) => {
    await inTenant(f, () => prisma.automaticReplySettings.deleteMany());
    await askPolo(f, catalog);
    await sellerSays(f, "te paso con el asistente");
    expect(await takingsOf(f)).toHaveLength(1);
  }));

  test("with nothing saved the word «assistente» hands the chat over", () => withTaking(async (f, catalog) => {
    await inTenant(f, () => prisma.automaticReplySettings.deleteMany());
    await askPolo(f, catalog);
    await sellerSays(f, "vou te passar para o Assistente");
    expect(await takingsOf(f)).toHaveLength(1);
  }));

  test("a saved keyword stops the default words", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const caps = handover();
    await sellerSays(f, "te paso con el asistente, assistente", caps);
    expect(caps.seen).toHaveLength(0);
    expect(await takingsOf(f)).toEqual([]);
  }));

  test("«Atiende solo» saved without the feature takes a handover", () => withTaking(async (f, catalog) => {
    await inTenant(f, () => prisma.automaticReplySettings.updateMany({ data: { mode: "attends" } }));
    await askPolo(f, catalog);
    await sellerSays(f, `${keyword} te toma el pedido`);
    expect(await takingsOf(f)).toHaveLength(1);
  }));

  test("without a connected number the keyword calls no AI, opens nothing and notices nothing", () => withTaking(async (f, catalog) => {
    await inTenant(f, () => prisma.messagingConnection.deleteMany());
    await askPolo(f, catalog);
    const caps = handover();
    const messageId = await sellerSays(f, `${keyword} te toma el pedido`, caps);
    expect(caps.seen).toHaveLength(0);
    expect(await takingsOf(f)).toEqual([]);
    expect(await noticesOf(f)).toEqual([]);
    expect(await outcomesOfMessage(f, messageId)).toEqual([]);
  }));

  test("without a connected number a message with the keyword still takes the chat back", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, `${keyword} te toma el pedido`);
    const [before] = await takingsOf(f);
    const unstarted = await inTenant(f, () => prisma.buyerReply.create({ data: { id: randomUUID(), chatId: f.chatId, takingId: before!.id, purpose: "data", content: {},
      text: "¿Me das tu nombre?", writtenBy: "fixed", state: "saved" } }));
    await inTenant(f, () => prisma.messagingConnection.deleteMany());
    const caps = handover();
    const written = await sellerSays(f, `Hola, soy Rosa, ${keyword} de la tienda, yo te ayudo`, caps);
    expect(caps.seen).toHaveLength(0);
    const takings = await takingsOf(f);
    expect(takings).toHaveLength(1);
    expect(takings[0]!.returnedAt).not.toBeNull();
    expect(await inTenant(f, () => prisma.buyerReply.findFirstOrThrow({ where: { id: unstarted.id } }))).toMatchObject({ state: "cancelled" });
    expect(await outcomesOfMessage(f, written)).toEqual(["seller_returned"]);
  }));

  test("without a connected number the copy of Yoyos's own message with the keyword does not return the chat", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, `${keyword} te toma el pedido`);
    const [taking] = await takingsOf(f);
    const text = `Soy ${keyword}, ¿me das tu nombre?`;
    await inTenant(f, () => prisma.buyerReply.create({ data: { id: randomUUID(), chatId: f.chatId, takingId: taking!.id, purpose: "data", content: {},
      text, writtenBy: "fixed", state: "saved", sendStartedAt: new Date() } }));
    await inTenant(f, () => prisma.messagingConnection.deleteMany());
    await sellerSays(f, text);
    expect((await takingsOf(f))[0]!.returnedAt).toBeNull();
    expect(await noticesOf(f)).toEqual([]);
  }));

  test("«¿Ya te atendió el asistente?» opens nothing", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const caps = handover(answers({}, "no"));
    await sellerSays(f, "¿Ya te atendió yoyos?", caps);
    expect(caps.seen).toHaveLength(1);
    expect(await takingsOf(f)).toEqual([]);
    expect(await noticesOf(f)).toEqual([]);
  }));

  test("the buyer writing the keyword opens nothing", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const caps = handover();
    await say(f, "yoyos atiéndeme", noIntent, { replies: caps.replies });
    expect(caps.seen).toHaveLength(0);
    expect(await takingsOf(f)).toEqual([]);
  }));

  test("a handover stage that fails is retried and leaves no taking", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const stages: ReaderStages = { ...stagesFromReader(noIntent),
      readHandover: async () => err({ code: "AI_PROVIDER_UNAVAILABLE", stage: "handover", call: null, message: "down" }) };
    const messageId = await sellerMessage(f, "yoyos te toma el pedido");
    const result = await apply(f, messageId, { replies: createReplyReadingCapabilities(sellerOrderPorts(stages)) });
    expect(result).toMatchObject({ success: false, error: { code: "AI_PROVIDER_UNAVAILABLE" } });
    expect(await takingsOf(f)).toEqual([]);
    expect(await outcomesOfMessage(f, messageId)).toEqual([]);
  }));

  test("the same handover twice opens one taking", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const caps = handover();
    const first = await sellerSays(f, "yoyos te ayuda con tu pedido", caps);
    await apply(f, first, { replies: caps.replies });
    expect(caps.seen).toHaveLength(1);
    await sellerSays(f, "yoyos sigue contigo", caps);
    const takings = await takingsOf(f);
    expect(takings).toHaveLength(1);
    expect(takings[0]!.dueAt).not.toBeNull();
  }));

  test("«M» creates the order with the name and address given before it", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await buyerSays(f, anaText);
    await sellerSays(f, "yoyos te toma el pedido", handover(answers(ana)));
    expect(await takingsOf(f)).toMatchObject([{ orderId: null, data: { buyerName: "Ana Torres", address: "Jr. Lima 123" } }]);
    await buyerSays(f, "M Negro", completeFirst({ Talla: "M", Color: "Negro" }), mentionsOf(catalog.polo.productId));
    const [order] = await chatOrders(f);
    expect(quantities(order!)).toEqual({ [variantOf(catalog.polo, "M", "Negro")]: 1 });
    expect(await takingsOf(f)).toMatchObject([{ orderId: order!.id, data: { buyerName: "Ana Torres", document: "45871236" } }]);
  }));

  test.each([{ state: "in progress", returned: false }, { state: "returned to the seller", returned: true }])(
    "the seller completing the product in the app attaches the order with the data given before it ($state)", ({ returned }) => withTaking(async (f, catalog) => {
    const asked = await askPolo(f, catalog);
    await buyerSays(f, anaText);
    await sellerSays(f, "yoyos te toma el pedido", handover(answers(ana)));
    await inTenant(f, () => prisma.orderTaking.updateMany({ data: { returnedAt: returned ? new Date() : null, dueAt: null } }));
    const current = await currentOf(f, asked.messageId);
    expect(await choose(f, current, { variantId: variantOf(catalog.polo, "M", "Negro") })).toMatchObject({ success: true });
    const [order] = await chatOrders(f);
    const [taking] = await takingsOf(f);
    expect(taking).toMatchObject({ orderId: order!.id, data: { buyerName: "Ana Torres" } });
    expect(taking!.dueAt).not.toBeNull();
  }));

  test("data of an earlier purchase is not read at the handover", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await buyerSays(f, anaText);
    await sellerSays(f, "yoyos te toma el pedido", handover(answers(ana)));
    await inTenant(f, () => prisma.orderTaking.updateMany({ data: { finishedAt: new Date(), dueAt: null } }));
    await buyerSays(f, "ahora quiero otra cosa");
    const caps = handover();
    await sellerSays(f, "yoyos te atiende de nuevo", caps);
    const read = caps.seen[0]!.context.map(({ text }) => text);
    expect(read).toContain("ahora quiero otra cosa");
    expect(read).not.toContain(anaText);
  }));

  test("a new purchase after a closed order takes its own data, never the unfinished taking of that order", () => withTaking(async (f, catalog) => {
    await askCap(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    await sendPhoto(f);
    await buyerSays(f, anaText, withTakenWords(ana));
    const [earlier] = await chatOrders(f);
    await askPolo(f, catalog);
    const caps = handover();
    await sellerSays(f, "yoyos te atiende con lo nuevo", caps);
    expect(caps.seen[0]!.context.map(({ text }) => text)).not.toContain(anaText);
    const takings = await takingsOf(f);
    expect(takings).toMatchObject([{ orderId: earlier!.id, finishedAt: null, data: { address: "Jr. Lima 123" } }, { orderId: null, data: { address: null, buyerName: null } }]);
  }));

  test("a message of a taking is read next to the replies and the taking keeps collecting data", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    await inTenant(f, () => prisma.orderTaking.updateMany({ data: { dueAt: null } }));
    await buyerSays(f, "me llamo Ana Torres", withTakenWords({ buyerName: "Ana Torres" }));
    const [taking] = await takingsOf(f);
    expect(taking).toMatchObject({ data: { buyerName: "Ana Torres" } });
    expect(taking!.dueAt).not.toBeNull();
  }));

  test("traces and masked texts of a taking keep no name, district, address, agency or document", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido", handover(answers(ana)));
    expect(await takingsOf(f)).toHaveLength(1);
    await buyerSays(f, `${anaText}, agencia Shalom Centro`, withTakenWords({ ...ana, agency: "Shalom Centro" }), { saveMessageTrace });
    const stored = JSON.stringify(await inTenant(f, async () => [
      await prisma.messageTrace.findMany(), await prisma.messageMaskedText.findMany(), await prisma.replyTurn.findMany(), await prisma.chatMessageOutcome.findMany(),
    ]), (_key, value) => (typeof value === "bigint" ? Number(value) : value));
    for (const word of ["Ana Torres", "45871236", "Jr. Lima 123", "Miraflores", "Shalom Centro"]) expect(stored).not.toContain(word);
  }));

  test("an invalid data block stores no text of the message, nor when it returns as context", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    expect(await takingsOf(f)).toHaveLength(1);
    const invalid: Reader = () => ({ intent: { kind: "no_intent", reason: "other", language: "es", addresses: [], taking: "unavailable" } });
    await buyerSays(f, anaText, invalid, { saveMessageTrace });
    await buyerSays(f, "gracias", withTakenWords({}), { saveMessageTrace });
    const stored = JSON.stringify(await inTenant(f, async () => [await prisma.messageTrace.findMany(), await prisma.messageMaskedText.findMany()]),
      (_key, value) => (typeof value === "bigint" ? Number(value) : value));
    for (const word of ["Ana Torres", "45871236", "Jr. Lima 123", "Miraflores"]) expect(stored).not.toContain(word);
  }));

  test("the data of a message whose reading failed is not stored when it returns as context", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const down: ReaderStages = { ...stagesFromReader(noIntent),
      readIntent: async () => err({ code: "AI_PROVIDER_UNAVAILABLE", stage: "intent", call: null, message: "down" }) };
    const unread = await message(f, { text: anaText });
    expect((await apply(f, unread, { replies: handover().replies, stages: down, saveMessageTrace })).success).toBe(false);
    await buyerSays(f, "gracias", withTakenWords({}), { saveMessageTrace });
    const [traces, masks] = await inTenant(f, async () => [await prisma.messageTrace.findMany(), await prisma.messageMaskedText.findMany()] as const);
    expect(masks).toEqual(expect.arrayContaining([expect.objectContaining({ messageId: unread, text: "[dato]" })]));
    const stored = JSON.stringify([traces, masks], (_key, value) => (typeof value === "bigint" ? Number(value) : value));
    for (const word of ["Ana Torres", "45871236", "Jr. Lima 123", "Miraflores"]) expect(stored).not.toContain(word);
  }));

  test("the seller writing after the handover cancels the message and is told", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const [before] = await takingsOf(f);
    const unstarted = await inTenant(f, () => prisma.buyerReply.create({ data: { id: randomUUID(), chatId: f.chatId, takingId: before!.id, purpose: "data", content: {},
      text: "¿Me das tu nombre?", writtenBy: "fixed", state: "saved" } }));
    const caps = handover();
    const written = await sellerSays(f, "espera, yo te atiendo", caps);
    expect(await inTenant(f, () => prisma.buyerReply.findFirstOrThrow({ where: { id: unstarted.id } }))).toMatchObject({ state: "cancelled" });
    expect(caps.seen).toHaveLength(0);
    const [taking] = await takingsOf(f);
    expect(taking!.returnedAt).not.toBeNull();
    expect(await noticesOf(f)).toContain("seller_wrote_first");
    expect(await outcomesOfMessage(f, written)).toEqual(["seller_returned"]);
  }));

  test("the copy of Yoyos's own message does not return the chat", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const [taking] = await takingsOf(f);
    await inTenant(f, () => prisma.buyerReply.create({ data: { id: randomUUID(), chatId: f.chatId, takingId: taking!.id, purpose: "data", content: {},
      text: "¿Me das tu nombre?", writtenBy: "fixed", state: "saved", sendStartedAt: new Date() } }));
    await sellerSays(f, "¿Me das tu nombre?");
    expect((await takingsOf(f))[0]!.returnedAt).toBeNull();
    expect(await noticesOf(f)).toEqual([]);
  }));

  const capture = { amount: { amount: 25, currency: "PEN" as const }, operationNumber: "YP-1", paidAt: null };
  const noAi: Reader = () => { throw new Error("a capture recognized by its text calls no AI"); };
  async function sendPhoto(f: Fixture, over: Partial<ApplyChatMessageDependencies> = {}) {
    const messageId = await message(f, { codes: [] });
    const result = await apply(f, messageId, { replies: handover().replies, readCapture: async () => capture, ...asReader(noAi), ...over });
    return { messageId, result };
  }
  const paymentsOf = (f: Fixture) => inTenant(f, () => prisma.payment.findMany());
  const askCap = (f: Fixture, catalog: Catalog) => buyerSays(f, "quiero una gorra", addProduct(catalog.gorra.productId), mentionsOf(catalog.gorra.productId));

  test("a capture recognized by its text calls no AI", () => withTaking(async (f, catalog) => {
    await askCap(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const { messageId, result } = await sendPhoto(f);
    expect(result).toMatchObject({ success: true });
    expect(await outcomesOfMessage(f, messageId)).toContain("payment_captured");
    expect(await paymentsOf(f)).toHaveLength(1);
    const again = await sendPhoto(f);
    expect(await outcomesOfMessage(f, again.messageId)).toContain("payment_repeated");
    expect(await paymentsOf(f)).toHaveLength(1);
  }));

  test("a capture whose caption cannot be read is registered all the same", () => withTaking(async (f, catalog) => {
    await askCap(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const messageId = await message(f, { codes: [] });
    await inTenant(f, () => prisma.chatMessage.update({ where: { id: messageId }, data: { caption: "ya te yapeé" } }));
    const down: ReaderStages = { ...stagesFromReader(noIntent),
      readIntent: async () => err({ code: "AI_PROVIDER_UNAVAILABLE", stage: "intent", call: null, message: "down" }) };
    expect(await apply(f, messageId, { replies: handover().replies, readCapture: async () => capture, stages: down })).toMatchObject({ success: true });
    expect(await outcomesOfMessage(f, messageId)).toContain("payment_captured");
    expect(await paymentsOf(f)).toHaveLength(1);
  }));

  test("a seller message that runs out of retries ends as failed, is told once and opens no taking", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    const messageId = await sellerMessage(f, "yoyos te toma el pedido");
    const handled = await chatMessageDeadLetterHandler({ companyId: f.companyId as CompanyId, chatId: f.chatId, messageId },
      { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 6 });
    expect(handled).toMatchObject({ success: true });
    expect(await outcomesOfMessage(f, messageId)).toEqual(["failed"]);
    const claim = () => inTenant(f, () => orders.claimChatMessageNotice(messageId));
    const told = await claim();
    expect(told.success && told.data).toBeTruthy();
    expect(await claim()).toEqual({ success: true, data: null });
    expect(await takingsOf(f)).toEqual([]);
  }));

  test("the capture and the outcome of its message are saved together or not at all", () => withTaking(async (f, catalog) => {
    await askCap(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const { messageId, result } = await sendPhoto(f, { recordOutcome: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(result.success).toBe(false);
    expect(await paymentsOf(f)).toEqual([]);
    expect(await outcomesOfMessage(f, messageId)).toEqual([]);
  }));

  test("a capture leaves out a product without its option and the seller is told once", () => withTaking(async (f, catalog) => {
    await askCap(f, catalog);
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const { messageId } = await sendPhoto(f);
    const row = await inTenant(f, () => prisma.chatMessageOutcome.findFirst({ where: { messageId } }));
    expect(row!.outcomes).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "payment_captured", leftOut: [catalog.polo.productId] })]));
    // A message that reached core by the official connection names no uploader: the notice goes to who attends.
    await inTenant(f, () => prisma.chatMessage.update({ where: { id: messageId }, data: { uploadedByUserId: null } }));
    const claim = () => inTenant(f, () => orders.claimChatMessageNotice(messageId));
    const told = await claim();
    expect(told.success && told.data).toBeTruthy();
    expect(await claim()).toEqual({ success: true, data: null });
  }));

  test("a capture without an order notifies at once and is not registered later", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const { messageId, result } = await sendPhoto(f);
    expect(result).toMatchObject({ success: true, data: { noticeDue: true } });
    expect(await outcomesOfMessage(f, messageId)).toContain("capture_without_order");
    expect((await takingsOf(f))[0]!.captureWithoutOrderAt).not.toBeNull();
    const chosen = await buyerSays(f, "M Negro", completeFirst({ Talla: "M", Color: "Negro" }), mentionsOf(catalog.polo.productId));
    expect(outcomeKindsOf(chosen)).toContain("order_after_capture");
    expect(await paymentsOf(f)).toEqual([]);
  }));

  test("with a stopped taking «Atiende solo» answers the chat and an order it creates is attached", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    await featureStore().setFeature(f.companyId as CompanyId, automaticRepliesFeature, true);
    await inTenant(f, () => prisma.automaticReplySettings.updateMany({ data: { mode: "attends", switchedOnAt: new Date() } }));
    await buyerSays(f, "M Negro", completeFirst({ Talla: "M", Color: "Negro" }), mentionsOf(catalog.polo.productId));
    const [order] = await chatOrders(f);
    expect((await takingsOf(f))[0]).toMatchObject({ orderId: order!.id });
    expect(await inTenant(f, () => prisma.replyTurn.count())).toBeGreaterThan(0);
  }));

  test("a row picked in a list of the business saves the agency without AI, and one of another saves nothing", () => withTaking(async (f, catalog) => {
    await askPolo(f, catalog);
    await sellerSays(f, "yoyos te toma el pedido");
    const [taking] = await takingsOf(f);
    const replyId = randomUUID();
    const optionId = randomUUID();
    const agencyId = randomUUID();
    await inTenant(f, () => prisma.buyerReply.create({ data: { id: replyId, chatId: f.chatId, takingId: taking!.id, purpose: "data",
      content: {}, options: [{ optionId, agencyId, total: null }], text: "Elige tu agencia", writtenBy: "fixed", state: "saved" } }));
    const pick = async (chosenOption: string, reader: Reader) => {
      const messageId = await message(f, { text: "Centro" });
      await inTenant(f, () => prisma.chatMessage.update({ where: { id: messageId }, data: { chosenOption } }));
      const result = await apply(f, messageId, { replies: handover().replies, ...asReader(reader) });
      expect(result.success).toBe(true);
    };
    await pick(`${replyId}:0`, noAi);
    expect((await takingsOf(f))[0]).toMatchObject({ data: { chosen: { optionId, agencyId } } });
    await inTenant(f, () => prisma.orderTaking.updateMany({ data: { data: taking!.data as Prisma.InputJsonObject } }));
    await pick(`${randomUUID()}:0`, noAi);
    expect((await takingsOf(f))[0]).toMatchObject({ data: { chosen: null } });
    await withTaking(async (other, otherCatalog) => {
      await askPolo(other, otherCatalog);
      await sellerSays(other, "yoyos te toma el pedido");
      const [theirs] = await takingsOf(other);
      const theirReply = randomUUID();
      await inTenant(other, () => prisma.buyerReply.create({ data: { id: theirReply, chatId: other.chatId, takingId: theirs!.id, purpose: "data",
        content: {}, options: [{ optionId: randomUUID(), agencyId: randomUUID(), total: null }], text: "Elige tu agencia", writtenBy: "fixed", state: "saved" } }));
      await pick(`${theirReply}:0`, noAi);
      expect((await takingsOf(f))[0]).toMatchObject({ data: { chosen: null } });
    });
  }));

  test("no log carries the name, phone, address, document, capture text, keyword or seller text, and each event has its fields", () => withTaking(async (f, catalog) => {
    await inTenant(f, () => prisma.automaticReplySettings.updateMany({ data: { keyword: "mandarina" } }));
    const spies = (["debug", "info", "warn", "error"] as const).map((level) => vi.spyOn(log, level));
    try {
      await askPolo(f, catalog);
      await sellerSays(f, "mandarina te toma el pedido", handover(answers(ana)));
      await buyerSays(f, `${anaText}, mi número es 987654321`, withTakenWords({ ...ana, phone: "987654321" }));
      await sendPhoto(f);
      await sellerSays(f, "espera, yo te escribo");
      const calls = spies.flatMap((spy) => spy.mock.calls);
      const logged = JSON.stringify(calls, (_key, value) => (typeof value === "bigint" ? Number(value) : value));
      for (const word of [...Object.values(ana), "987654321", "YP-1", "mandarina", "te toma el pedido", "yo te escribo"]) expect(logged).not.toContain(word);
      const keysOf = (event: string) => calls.map(([fields]) => fields as unknown as Record<string, unknown>).filter((fields) => fields?.event === event)
        .map((fields) => Object.keys(fields).filter((key) => key !== "event"));
      expect(keysOf("order_taking_handover")).toEqual([["companyId", "chatId", "messageId", "result", "reason", "takingId", "continued", "durationMs"]]);
      expect(keysOf("order_taking_returned")).toEqual([["companyId", "chatId", "takingId", "beforeFirstMessage"]]);
      expect(keysOf("payment_capture_read")).toEqual([["companyId", "messageId", "by", "result", "hasAmount", "hasOperationNumber", "ocrMs"]]);
    } finally { spies.forEach((spy) => spy.mockRestore()); }
  }));

  test.each([{ mode: "off", label: "Apagado" }, { mode: "takes_order", label: "a chat never handed over" }] as const)(
    "with $mode ($label) the conversation gives the same orders and notices as before", ({ mode }) => withTaking(async (f, catalog) => {
      await inTenant(f, () => prisma.automaticReplySettings.updateMany({ data: { mode, switchedOnAt: mode === "off" ? null : new Date(Date.now() - 60_000) } }));
      const asked = await askPolo(f, catalog);
      const caps = handover();
      const written = await sellerSays(f, "Claro, ya te atiendo", caps);
      const chosen = await buyerSays(f, "M Negro", completeFirst({ Talla: "M", Color: "Negro" }), mentionsOf(catalog.polo.productId));
      expect(outcomeKindsOf(asked)).toEqual(["pending_created", "variant_missing"]);
      expect(outcomeKindsOf(chosen)).toEqual(["pending_completed", "added"]);
      expect(await outcomesOfMessage(f, written)).toEqual([]);
      expect(caps.seen).toHaveLength(0);
      expect(await takingsOf(f)).toEqual([]);
      expect(await noticesOf(f)).toEqual([]);
      expect(await inTenant(f, () => prisma.replyTurn.count())).toBe(0);
    }));
});

/** A message with nothing to buy whose reading copied these words as data of the order. */
function withTakenWords(words: Partial<TakenWords>): Reader {
  return () => ({ intent: { kind: "no_intent", reason: "other", language: "es", addresses: [], taking: { ...nothingTaken, ...words } } });
}

// ---- Receptions: what the buyer says about having their order. ----

const saying = (reception: Reception, base: Reader = noIntent, secondReading?: Reception): Reader => (text, input) => {
  const script = base(text, input);
  return { ...script, intent: { ...script.intent, reception }, secondReading };
};
const storePickup = { method: "store", recipient: { name: "Carla", phone: "+51977909427", identity: { kind: "absent" } }, settingsVersion: 1, recordedBy: { kind: "buyer" },
  pickupPoint: { name: "Tienda", address: "Av. Lima 1", instructions: null } };
/** The committed order, sent to the buyer by the seller. */
async function sentOrder(f: Fixture) {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const seeded = await committedOrder(f);
  await saveHomeDelivery(f, seeded.orderId, 0);
  const shipped = await inTenant(f, () => orders.ship(seeded.orderId as OrderId, access(f)));
  if (!shipped.success) throw new Error(shipped.error.code);
  return seeded;
}
const outcomesOfApplied = (done: Awaited<ReturnType<typeof say>>) => done.applied.kind === "applied" ? done.applied.outcomes : [];
const storedOrder = (f: Fixture, orderId: string) => inTenant(f, () => prisma.order.findFirstOrThrow({ where: { id: orderId } }));

for (const closing of ["confirmation_or_payment", "dispatch"] as const) {
  test(`«ya lo recogí, gracias» delivers a sent order with both closing settings and issues its document (${closing})`, () => withFixture(async (f) => {
    const queue: Record<string, unknown>[] = [];
    const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => {
      if (name === "order_document_due") queue.push(payload as Record<string, unknown>);
      return ok(undefined);
    });
    try {
      await seedConnectedProfile({ id: f.companyId, sellerId: f.sellerId } as Company);
      const { orderId } = await sentOrder(f);
      await setClosing(f, closing);
      await inTenant(f, () => orders.automaticIssue.saveSince(new Date(Date.now() - 60_000)));

      const done = await say(f, "ya lo recogí, gracias", saying("received"));

      expect(outcomesOfApplied(done)).toContainEqual({ kind: "order_delivered", orderId });
      expect(await storedOrder(f, orderId)).toMatchObject({ deliveryStatus: "delivered", deliveredMessageId: done.messageId });
      const request = () => inTenant(f, () => prisma.orderDocumentRequest.findFirstOrThrow({ where: { orderId } }));
      // Nobody confirmed this delivery on a screen, so the request is not attended.
      expect(await request()).toMatchObject({ state: "due", attended: false });
      const handle = createIssueDueDocumentHandler(orders, { publish: publishApplicationEvent, recordTeamNotice });
      for (const payload of queue) await handle(payload as never, { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
      expect(await inTenant(f, () => prisma.saleDocument.count({ where: { orderId } }))).toBe(1);
    } finally {
      publish.mockRestore();
      await inTenant(f, async () => {
        await prisma.saleDocumentShare.deleteMany(); await prisma.orderDocumentRequest.deleteMany(); await prisma.taxSubmissionXml.deleteMany(); await prisma.taxSubmissionAlert.deleteMany();
        await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany(); await prisma.teamNotice.deleteMany(); await prisma.documentSeries.deleteMany(); await prisma.fiscalProfile.deleteMany();
      });
    }
  }));
}

test("two readings that disagree leave the order as it was and tell the seller", () => withFixture(async (f) => {
  const { orderId } = await sentOrder(f);

  const done = await say(f, "Sí", saying("received", noIntent, "unsure"));

  expect(outcomesOfApplied(done)).toContainEqual({ kind: "delivery_doubt", orderId, reason: "not_clear", told: true });
  expect(await storedOrder(f, orderId)).toMatchObject({ deliveryStatus: "shipped", deliveredMessageId: null });
}));

test("«ya me llegó, y quiero una gorra» delivers the order and opens a new one", () => withFixture(async (f) => {
  const { orderId, catalog, cap } = await sentOrder(f);

  const done = await say(f, "ya me llegó, y quiero una gorra", saying("received", addProduct(catalog.gorra.productId)), mentionsOf(catalog.gorra.productId));

  expect(outcomeKindsOf(done).sort()).toEqual(["added", "new_order_after_closed", "order_delivered"]);
  expect(done.applied.kind === "applied" && chooseSellerNotice(done.applied.outcomes)).toMatchObject({ kind: "new_order" });
  const [first, second] = await chatOrders(f);
  expect(first).toMatchObject({ id: orderId, deliveryStatus: "delivered" });
  expect(second!.items.map((item) => item.variantId)).toEqual([cap]);
}));

test("a pickup without stock is not delivered and the notice names the product", () => withFixture(async (f) => {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const { orderId, shirt } = await committedOrder(f, { paid: false });
  await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: { delivery: storePickup } }));
  // A partial payment deducts no stock, so the delivery has to.
  await pay(f, orderId, 5);
  await inTenant(f, () => setTestStock(shirt, 0));

  const done = await say(f, "ya lo recogí", saying("received"));

  expect(outcomesOfApplied(done)).toContainEqual({ kind: "delivery_doubt", orderId, reason: "short_stock", told: true, productId: f.productId });
  expect(done.applied.kind === "applied" && chooseSellerNotice(done.applied.outcomes)).toMatchObject({ kind: "delivery_short_stock", productId: f.productId });
  expect(await storedOrder(f, orderId)).toMatchObject({ deliveryStatus: "pending", deliveredMessageId: null });
  expect(await stockOf(f, shirt)).toBe(0);
}));

test("the same doubt about an order notifies once", () => withFixture(async (f) => {
  const { orderId } = await sentOrder(f);

  const first = await say(f, "me llegó roto", saying("received_with_problem"));
  const second = await say(f, "sí, está roto", saying("received_with_problem"));

  expect(outcomesOfApplied(first)).toContainEqual(expect.objectContaining({ kind: "delivery_doubt", told: true }));
  expect(outcomesOfApplied(second)).toContainEqual(expect.objectContaining({ kind: "delivery_doubt", told: false }));
  expect(noticeDue(second)).toBe(false);
  expect((await storedOrder(f, orderId)).toldDoubts).toEqual(["delivery_problem"]);
}));

test("another doubt about the same order notifies again", () => withFixture(async (f) => {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const { orderId } = await committedOrder(f);

  const notSent = await say(f, "ya lo recibí", saying("received"));
  await saveHomeDelivery(f, orderId, 0);
  const shipped = await inTenant(f, () => orders.ship(orderId as OrderId, access(f)));
  if (!shipped.success) throw new Error(shipped.error.code);
  const unclear = await say(f, "mi hermana fue ayer", saying("unsure"));
  const broken = await say(f, "me llegó roto", saying("received_with_problem"));
  const again = await say(f, "sí, está roto", saying("received_with_problem"));

  for (const [done, reason] of [[notSent, "not_sent"], [unclear, "not_clear"], [broken, "problem"]] as const)
    expect(outcomesOfApplied(done)).toContainEqual({ kind: "delivery_doubt", orderId, reason, told: true });
  expect(broken.applied.kind === "applied" && chooseSellerNotice(broken.applied.outcomes)).toMatchObject({ kind: "delivery_unclear" });
  expect(outcomesOfApplied(again)).toContainEqual({ kind: "delivery_doubt", orderId, reason: "problem", told: false });
  expect(await storedOrder(f, orderId)).toMatchObject({ deliveryStatus: "shipped", toldDoubts: ["delivery_not_sent", "delivery_not_clear", "delivery_problem"] });
}));

test("a message nobody can tell is told as a doubt of the delivery, and as any other doubt once that was told or the order is delivered", () => withFixture(async (f) => {
  const { orderId } = await sentOrder(f);
  const unsure: Reader = (text, input) => ({ ...noIntent(text, input), intent: { kind: "unsure", language: "es", addresses: [] } });
  const noticeOf = (done: Awaited<ReturnType<typeof say>>) => done.applied.kind === "applied" && chooseSellerNotice(done.applied.outcomes);

  const first = await say(f, "creo que lo recibió mi primo", saying("unsure", unsure));
  const second = await say(f, "eso creo", saying("unsure", unsure));
  const delivered = await say(f, "ya lo recogí, y eso", saying("received", unsure));

  expect(outcomesOfApplied(first)).toEqual([{ kind: "delivery_doubt", orderId, reason: "not_clear", told: true }, { kind: "no_intent" }]);
  expect(noticeOf(first)).toMatchObject({ kind: "delivery_unclear" });
  expect(noticeOf(second)).toMatchObject({ kind: "not_applied" });
  // What else the message may want is not known, so it is not silenced by the delivery.
  expect(outcomeKindsOf(delivered)).toEqual(["order_delivered", "reader_doubt"]);
  expect(noticeOf(delivered)).toMatchObject({ kind: "not_applied" });
}));

test("a delivery without stock does not hide that the rest of the message was not understood", () => withFixture(async (f) => {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const { orderId, shirt } = await committedOrder(f, { paid: false });
  await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: { delivery: storePickup } }));
  // A partial payment deducts no stock, so the delivery has to.
  await pay(f, orderId, 5);
  await inTenant(f, () => setTestStock(shirt, 0));
  const unsure: Reader = (text, input) => ({ ...noIntent(text, input), intent: { kind: "unsure", language: "es", addresses: [] } });

  const done = await say(f, "ya lo recogí, y eso otro también", saying("received", unsure));

  expect(outcomesOfApplied(done)).toContainEqual(expect.objectContaining({ kind: "delivery_doubt", orderId, reason: "short_stock", told: true }));
  expect(outcomeKindsOf(done)).toEqual(["delivery_doubt", "reader_doubt"]);
  expect(done.applied.kind === "applied" && chooseSellerNotice(done.applied.outcomes)).toMatchObject({ kind: "not_applied" });
  expect(await storedOrder(f, orderId)).toMatchObject({ deliveryStatus: "pending", deliveredMessageId: null });
}));

test("only a recent delivery of the chat or its customer holds a reception back", () => withFixture(async (f) => {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const { orderId } = await committedOrder(f);
  const otherChatId = randomUUID();
  const shiftId = randomUUID();
  const registerId = randomUUID();
  await inTenant(f, async () => {
    const contactId = randomUUID();
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "111@lid", whatsappLid: "333@lid" } });
    await prisma.chat.create({ data: { id: otherChatId, contactId } });
    const branch = await prisma.branch.findFirstOrThrow();
    await prisma.cashRegister.create({ data: { id: registerId, branchId: branch.id, createdAt: new Date() } });
    await prisma.registerShift.create({ data: { id: shiftId, registerId, currency: "PEN", openingAmount: 0, openedAt: new Date(), openedByUserId: f.sellerId } });
  });
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const delivered = (days: number) => ({ deliveryStatus: "delivered", deliveredAt: daysAgo(days), stockDeducted: true });
  const original = await storedOrder(f, orderId);
  const rows = [
    ["an order that waits", {}, true],
    ["delivered yesterday in this chat", delivered(1), true],
    ["delivered yesterday in another chat of the customer", { ...delivered(1), chatId: otherChatId }, true],
    ["delivered 8 days ago", delivered(8), false],
    ["a counter sale", { ...delivered(1), registerShiftId: shiftId, cashierId: f.sellerId, chatId: null }, false],
    ["a cancelled order", { cancelled: true }, false],
  ] as const;
  const found = async (companyId: string) => {
    const result = await withTenantIsolation(companyId, async () => await findReceptionCandidates(f.chatId as ChatId, f.contactId as ContactId, daysAgo(7)));
    if (!result.success) throw new Error(result.error.code);
    return result.data.map(({ id }) => id);
  };
  const other = await fixture();
  try {
    for (const [name, data, included] of rows) {
      await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data }));
      expect(await found(f.companyId), name).toEqual(included ? [orderId] : []);
      await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: { chatId: original.chatId, cancelled: false, deliveryStatus: original.deliveryStatus,
        deliveredAt: null, stockDeducted: original.stockDeducted, registerShiftId: null, cashierId: null } }));
    }
    expect(await found(other.companyId), "another company").toEqual([]);
  } finally {
    await other.cleanup();
    await inTenant(f, async () => {
      await prisma.order.update({ where: { id: orderId }, data: { registerShiftId: null, cashierId: null } });
      await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany();
    });
  }
}));

test("a chat without an order that waits calls the same stages with the same versions as before", () => withFixture(async (f) => {
  const inputs: ReadingInput[] = [];
  const stages = stagesFromReader((_text, input) => { inputs.push(input); return saying("received")("", input); });
  const confirmReception = vi.fn(stages.confirmReception);

  await apply(f, await message(f, { text: "ya lo recogí" }), { stages: { ...stages, confirmReception } });

  expect(inputs.length).toBeGreaterThan(0);
  expect(inputs.every((input) => input.awaitsDelivery === undefined)).toBe(true);
  expect(confirmReception).not.toHaveBeenCalled();
}));

test("no log of a reception carries the buyer's words or the order's identifier", () => withFixture(async (f) => {
  const { orderId } = await sentOrder(f);
  const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(log, level));
  try {
    await say(f, "ya lo recogí, palabra-privada", saying("received"));

    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "chat_reception_decided")));
    expect(logged).toContain("chat_reception_decided");
    expect(logged).not.toContain("palabra-privada");
    expect(logged).not.toContain(orderId);
    expect(JSON.stringify(spies.flatMap((spy) => spy.mock.calls))).not.toContain("palabra-privada");
  } finally { for (const spy of spies) spy.mockRestore(); }
}));

const asking = (invoiceRequested: InvoiceRequestReading, base: Reader = noIntent): Reader => (text, input) => {
  const script = base(text, input);
  return { ...script, intent: { ...script.intent, invoiceRequested } };
};
const switchIssuingOn = (f: Fixture) => inTenant(f, () => orders.automaticIssue.saveSince(new Date(Date.now() - 60_000)));
const requestedInChat = async (f: Fixture) => (await inTenant(f, () => prisma.chat.findFirstOrThrow({ where: { id: f.chatId } }))).invoiceRequestedAt;

test("a factura asked before the order exists stays with the order the chat creates", () => withFixture(async (f) => {
  await switchIssuingOn(f);
  const { gorra } = await seedCatalog(f);

  await say(f, "¿me das factura?", asking("yes"));
  const asked = await requestedInChat(f);
  await say(f, "quiero una gorra", asking("no", addProduct(gorra.productId)), mentionsOf(gorra.productId));

  expect(asked).not.toBeNull();
  const [order] = await chatOrders(f);
  expect(order!.invoiceRequestedAt).toEqual(asked);
  expect(await requestedInChat(f)).toBeNull();
}));

test("a factura asked in the message that creates the order stays with it and not with the chat", () => withFixture(async (f) => {
  await switchIssuingOn(f);
  const { gorra } = await seedCatalog(f);

  await say(f, "una gorra con factura", asking("yes", addProduct(gorra.productId)), mentionsOf(gorra.productId));

  const [order] = await chatOrders(f);
  expect(order!.invoiceRequestedAt).not.toBeNull();
  expect(await requestedInChat(f)).toBeNull();
}));

test("a doubtful request for a factura counts as asked", () => withFixture(async (f) => {
  const { orderId } = await committedOrder(f);
  await switchIssuingOn(f);

  await say(f, "necesito sustentar el gasto", asking("unsure"));

  expect((await storedOrder(f, orderId)).invoiceRequestedAt).not.toBeNull();
  expect(await requestedInChat(f)).toBeNull();
}));

test("a cancelled or completed order takes no request, which waits in the chat", () => withFixture(async (f) => {
  const { orderId } = await committedOrder(f);
  await switchIssuingOn(f);

  for (const closed of [{ cancelled: true, cancelledAt: new Date() }, { cancelled: false, cancelledAt: null, completedAt: new Date() }]) {
    await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: closed }));
    await inTenant(f, () => prisma.chat.update({ where: { id: f.chatId }, data: { invoiceRequestedAt: null } }));

    await say(f, "¿me das factura?", asking("yes"));

    expect((await storedOrder(f, orderId)).invoiceRequestedAt).toBeNull();
    expect(await requestedInChat(f)).not.toBeNull();
  }
}));

test("the order a reception completes in the same message keeps the request of that message", () => withFixture(async (f) => {
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined));
  try {
    const { orderId } = await sentOrder(f);
    await switchIssuingOn(f);

    await say(f, "ya lo recogí, y necesito factura", asking("yes", saying("received")));

    const order = await storedOrder(f, orderId);
    expect(order).toMatchObject({ deliveryStatus: "delivered" });
    expect(order.completedAt).not.toBeNull();
    expect(order.invoiceRequestedAt).not.toBeNull();
  } finally {
    publish.mockRestore();
    await inTenant(f, () => prisma.orderDocumentRequest.deleteMany());
  }
}));

test("with automatic issue off nothing about a factura is asked or written", () => withFixture(async (f) => {
  const { orderId } = await committedOrder(f);
  const inputs: ReadingInput[] = [];

  await say(f, "¿me das factura?", asking("yes"), { stages: stagesFromReader((text, input) => { inputs.push(input); return asking("yes")(text, input); }) });

  expect(inputs.length).toBeGreaterThan(0);
  expect(inputs.every((input) => input.asksInvoice === undefined)).toBe(true);
  expect((await storedOrder(f, orderId)).invoiceRequestedAt).toBeNull();
  expect(await requestedInChat(f)).toBeNull();
}));

/** Runs `work` on a sent and paid order that a message has just completed, so its document is due and no one has issued it yet. */
async function withDueDocument(f: Fixture, work: (due: Awaited<ReturnType<typeof sentOrder>> & Readonly<{ issue: () => Promise<void> }>) => Promise<void>) {
  const queue: Record<string, unknown>[] = [];
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload) => {
    if (name === "order_document_due") queue.push(payload as Record<string, unknown>);
    return ok(undefined);
  });
  try {
    await seedConnectedProfile({ id: f.companyId, sellerId: f.sellerId } as Company);
    const seeded = await sentOrder(f);
    await switchIssuingOn(f);
    await say(f, "ya lo recogí, gracias", saying("received"));
    const handle = createIssueDueDocumentHandler(orders, { publish: publishApplicationEvent, recordTeamNotice });
    await work({ ...seeded, issue: async () => {
      for (const payload of queue) await handle(payload as never, { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
    } });
  } finally {
    publish.mockRestore();
    await inTenant(f, async () => {
      await prisma.saleDocumentShare.deleteMany(); await prisma.orderDocumentRequest.deleteMany(); await prisma.taxSubmissionXml.deleteMany(); await prisma.taxSubmissionAlert.deleteMany();
      await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany(); await prisma.teamNotice.deleteMany(); await prisma.documentSeries.deleteMany(); await prisma.fiscalProfile.deleteMany();
    });
  }
}

test("a completed order whose document is still due keeps the request, and the next order does not inherit it", () => withFixture((f) => withDueDocument(f, async ({ orderId, catalog }) => {
  expect((await storedOrder(f, orderId)).completedAt).not.toBeNull();

  await say(f, "necesito factura", asking("yes"));
  await say(f, "quiero una gorra", asking("no", addProduct(catalog.gorra.productId)), mentionsOf(catalog.gorra.productId));

  expect((await storedOrder(f, orderId)).invoiceRequestedAt).not.toBeNull();
  expect(await requestedInChat(f)).toBeNull();
  const [, next] = await chatOrders(f);
  expect(next!.invoiceRequestedAt).toBeNull();
})));

test("a factura asked while the boleta is being retried ends without a boleta", () => withFixture((f) => withDueDocument(f, async ({ orderId, issue }) => {
  await say(f, "necesito factura", asking("yes"));

  await issue();

  expect(await inTenant(f, () => prisma.saleDocument.count({ where: { orderId } }))).toBe(0);
  expect(await inTenant(f, () => prisma.orderDocumentRequest.findFirstOrThrow({ where: { orderId } }))).toMatchObject({ reason: "business_data_missing" });
})));

test("a request for a factura waits for the issue that holds the order, without a deadlock", () => withFixture(async (f) => {
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined));
  try {
    const { orderId, catalog } = await sentOrder(f);
    await switchIssuingOn(f);
    let locked!: () => void;
    const hasLock = new Promise<void>((resolve) => { locked = resolve; });
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    // The locks of an issue: the order first, the setting at the end.
    const issue = withTenantIsolation(f.companyId, () => withinTransaction(async () => {
      await withLockedForUpdate(f.companyId, Prisma.sql`SELECT id FROM "Order" WHERE id = ${orderId}::uuid`, () => ok(null));
      locked();
      await released;
      return orders.automaticIssue.lockSetting();
    }));
    await hasLock;

    const run = say(f, "quiero una gorra con factura", asking("yes", addProduct(catalog.gorra.productId)), mentionsOf(catalog.gorra.productId));
    let blocked = false;
    for (let attempt = 0; attempt < 100 && !blocked; attempt++) { // wait until the message waits for the held order
      const [waiting] = await inTenant(f, () => prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query LIKE '%"Order"%'`);
      blocked = waiting!.n > 0;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(blocked).toBe(true);
    release();
    const [setting, done] = await Promise.all([issue, run]);

    expect(setting.success).toBe(true);
    expect(outcomeKindsOf(done)).toContain("added");
    const [first, second] = await chatOrders(f);
    expect(first!.invoiceRequestedAt).not.toBeNull();
    expect(second!.invoiceRequestedAt).not.toBeNull();
  } finally {
    publish.mockRestore();
    await inTenant(f, () => prisma.orderDocumentRequest.deleteMany());
  }
}));

test("a factura asked in the caption of a doubtful photo stays with the order", () => withFixture(async (f) => {
  const { orderId, catalog } = await committedOrder(f, { paid: false });
  await switchIssuingOn(f);
  const photoId = await message(f, { codes: [] });
  await inTenant(f, () => prisma.chatMessage.update({ where: { id: photoId }, data: { caption: "quiero este, con factura a mi empresa" } }));

  const done = await apply(f, photoId, { identifyProductsInImage: async () => ok({ kind: "between", productIds: [catalog.polo.productId as ProductId, catalog.gorra.productId as ProductId], search: emptyPhotoSearch("between") }) });

  expect(done.success).toBe(true);
  expect((await storedOrder(f, orderId)).invoiceRequestedAt).not.toBeNull();
}));

// ---- Vouchers: the photo the seller sends of the package they left with a courier. ----

/** The chat's order waiting to be sent to an agency of the courier of the test reader, and what its photos say. */
async function voucherScene(f: Fixture, options: { paid?: boolean; shirtStock?: number } = {}) {
  await giveContactCustomer(f, { name: "Carla", phone: "+51977909427" });
  const { orderId, shirt, catalog } = await committedOrder(f, options);
  const companyCourierId = randomUUID();
  const location = { country: "PE", districtCode: "130101", district: "Trujillo", province: "Trujillo", department: "La Libertad" };
  const courier = await seededCourier(testVoucherReader.courierCode as "shalom");
  const agencyName = `Trujillo Centro ${randomUUID()}`;
  const agencyId = await insertAgency({ courierId: courier.id, name: agencyName, districtCode: "130101" });
  await inTenant(f, async () => {
    await prisma.companyDeliverySettings.create({ data: { companyId: f.companyId, version: 1, homeEnabled: false, agencyEnabled: true, storeEnabled: false } });
    await prisma.companyCourier.create({ data: { id: companyCourierId, courierId: courier.id, enabled: true } });
  });
  const delivery = (document = "12345678") => ({ method: "agency", recipient: { name: "Carla Rojas", phone: "+51977909427", identity: { kind: "document", documentType: "national_id", document } },
    destination: location, courier: { id: companyCourierId, name: courier.name }, agency: { id: agencyId, name: agencyName, address: "Av. Perú 1", location },
    pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null }, recordedBy: { kind: "buyer" } });
  await inTenant(f, () => prisma.order.update({ where: { id: orderId }, data: { delivery: delivery() } }));

  const texts = new Map<string, string>();
  const reads: string[] = [];
  const readings: { -readonly [Key in keyof ApplyChatMessageDependencies["voucher"]]?: ApplyChatMessageDependencies["voucher"][Key] } = {};
  const voucher = (): ApplyChatMessageDependencies["voucher"] => ({ ...voucherDependencies(), findVoucherReaders: async () => ok([testVoucherReader]),
    readImage: async (imageId) => { reads.push(imageId); return ok({ bytes: new TextEncoder().encode(imageId), contentType: "image/jpeg" }); },
    readImageText: async (bytes) => ok(texts.get(new TextDecoder().decode(bytes)) ?? ""), ...readings });
  const photo = async (text: string, direction: "incoming" | "outgoing" = "outgoing") => {
    const id = await message(f, { codes: [] });
    const { imageId } = await inTenant(f, () => prisma.chatMessage.update({ where: { id }, data: { direction, source: direction === "outgoing" ? "seller" : "contact" } }));
    texts.set(imageId!, text);
    return id;
  };
  const send = async (text: string, direction: "incoming" | "outgoing" = "outgoing") => {
    const messageId = await photo(text, direction);
    const result = await apply(f, messageId, { voucher: voucher() });
    if (!result.success) throw new Error(`${result.error.code}: ${result.error.message}`);
    return { messageId, applied: result.data };
  };
  const today = salesCalendarDay(new Date());
  const text = (patch: Parameters<typeof voucherText>[0] = {}) => voucherText({ date: today, agency: agencyName, ...patch });
  const cleanup = async () => {
    await inTenant(f, async () => { await prisma.companyCourier.deleteMany(); await prisma.companyDeliverySettings.deleteMany(); });
    await deleteAgencies([agencyId]);
  };
  return { orderId, shirt, catalog, courier, delivery, photo, send, text, voucher, readings, reads, cleanup };
}
type Scene = Awaited<ReturnType<typeof voucherScene>>;
const withScene = (work: (f: Fixture, scene: Scene) => Promise<void>, options?: Parameters<typeof voucherScene>[1]) => withFixture(async (f) => {
  const scene = await voucherScene(f, options);
  try { await work(f, scene); } finally { await scene.cleanup(); }
});
const voucherOutcomes = (done: Awaited<ReturnType<Scene["send"]>>) => done.applied.kind === "voucher" ? done.applied.outcomes : [done.applied.kind];
const voucherNotice = (done: Awaited<ReturnType<Scene["send"]>>) => done.applied.kind === "voucher" && done.applied.noticeDue;

test("the seller's voucher ships its order and the buyer's does nothing", () => withScene(async (f, scene) => {
  const ofBuyer = await scene.send(scene.text(), "incoming");
  expect(ofBuyer.applied.kind).toBe("applied");
  expect(await storedOrder(f, scene.orderId)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });

  const product = await scene.send("Polo básico S/ 45.00");
  expect(voucherOutcomes(product)).toEqual([{ kind: "no_voucher" }]);
  expect(voucherNotice(product)).toBe(false);

  const done = await scene.send(scene.text());
  expect(voucherOutcomes(done)).toEqual([{ kind: "order_shipped", orderId: scene.orderId }]);
  expect(voucherNotice(done)).toBe(false);
  expect(await storedOrder(f, scene.orderId)).toMatchObject({ deliveryStatus: "shipped", voucherNumber: "1001", voucherCourierId: scene.courier.id });
  expect((await orderOfDb(f, scene.orderId)).shipmentVoucher).toEqual({ courierName: scene.courier.name });
  // The same message again changes nothing.
  expect(await apply(f, done.messageId, { voucher: scene.voucher() })).toMatchObject({ success: true, data: { kind: "already_processed" } });
}));

test("a chat without an order that waits for that courier does not download the photo", () => withScene(async (f, scene) => {
  await inTenant(f, () => prisma.order.update({ where: { id: scene.orderId }, data: { delivery: storePickup } }));
  const done = await scene.send(scene.text());
  expect(done.applied).toEqual({ kind: "skipped", reason: "outgoing_message" });
  expect(scene.reads).toEqual([]);
}));

test("the same voucher ships one order", () => withScene(async (f, scene) => {
  await scene.send(scene.text());
  // Another order of the buyer, which starts waiting once the first left.
  await apply(f, await message(f, { shows: scene.shirt }));
  const second = (await chatOrders(f)).find(({ id }) => id !== scene.orderId)!;
  await pay(f, second.id, 10);
  await inTenant(f, () => prisma.order.update({ where: { id: second.id }, data: { delivery: scene.delivery() } }));

  const again = await scene.send(scene.text());

  expect(voucherOutcomes(again)).toEqual([{ kind: "voucher_nothing" }]);
  expect(await storedOrder(f, second.id)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
}));

test("an order of the buyer in another chat, with the same document, leaves the voucher in doubt", () => withScene(async (f, scene) => {
  // The chat's order moves to a chat of another of the buyer's phones, and this one gets a new order.
  await inTenant(f, async () => {
    const contact = await prisma.contact.create({ data: { id: randomUUID(), whatsappAccountId: "333@lid", whatsappLid: "444@lid" } });
    const chat = await prisma.chat.create({ data: { id: randomUUID(), contactId: contact.id } });
    await prisma.order.update({ where: { id: scene.orderId }, data: { chatId: chat.id } });
  });
  await apply(f, await message(f, { shows: scene.shirt }));
  const [waiting] = await chatOrders(f);
  await inTenant(f, () => prisma.order.update({ where: { id: waiting!.id }, data: { delivery: scene.delivery() } }));

  const done = await scene.send(scene.text());

  expect(voucherOutcomes(done)).toEqual([{ kind: "shipment_doubt", orderId: waiting!.id, reason: "several", courier: scene.courier.name, told: true }]);
  expect(await storedOrder(f, waiting!.id)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
  expect(done.applied.kind === "voucher" && chooseSellerNotice(done.applied.outcomes)).toEqual({ kind: "voucher_unclear", orderId: waiting!.id, courier: scene.courier.name });
  // Told once: the same reason about the same order is silent, and does not take the place of a reception's doubt.
  const again = await scene.send(scene.text({ number: "1002" }));
  expect(voucherNotice(again)).toBe(false);
  expect((await storedOrder(f, waiting!.id)).toldDoubts).toEqual(["voucher_several"]);
}));

test("a voucher of an order without a confirmed payment is not marked and says so", () => withScene(async (f, scene) => {
  const done = await scene.send(scene.text());
  expect(voucherOutcomes(done)).toMatchObject([{ kind: "shipment_doubt", orderId: scene.orderId, reason: "unpaid", told: true }]);
  expect(await storedOrder(f, scene.orderId)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
}, { paid: false }));

test("a voucher of an order without stock is not marked and names the product", () => withScene(async (f, scene) => {
  // A partial payment deducts no stock, so the shipment has to.
  await pay(f, scene.orderId, 5);
  await inTenant(f, () => setTestStock(scene.shirt, 0));

  const done = await scene.send(scene.text());

  expect(voucherOutcomes(done)).toMatchObject([{ kind: "shipment_doubt", reason: "short_stock", productId: f.productId }]);
  expect(await storedOrder(f, scene.orderId)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
  expect(await stockOf(f, scene.shirt)).toBe(0);
}, { paid: false }));

test("a photo whose reading times out is tried once, without a notice, and the buyer's next message is read", () => withScene(async (f, scene) => {
  const readImageText = vi.fn(async () => err({ code: "IMAGE_TEXT_TIMEOUT" as const, message: "slow" }));
  scene.readings.readImageText = readImageText;

  const done = await scene.send(scene.text());

  expect(voucherOutcomes(done)).toEqual([{ kind: "voucher_not_read" }]);
  expect(voucherNotice(done)).toBe(false);
  expect(readImageText).toHaveBeenCalledTimes(1);
  expect((await say(f, "gracias", noIntent)).applied.kind).toBe("applied");
}));

test("a photo that could not be brought, or whose message runs out of retries, is not read and notifies nothing", () => withScene(async (f, scene) => {
  const lost = await scene.photo(scene.text());
  await inTenant(f, () => prisma.chatMessage.update({ where: { id: lost }, data: { imageId: null, photoState: "unavailable" } }));
  expect(await apply(f, lost, { voucher: scene.voucher() })).toMatchObject({ success: true, data: { outcomes: [{ kind: "voucher_not_read" }], noticeDue: false } });

  const failing = await scene.photo(scene.text());
  const publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined));
  try {
    await chatMessageDeadLetterHandler({ companyId: f.companyId, chatId: f.chatId, messageId: failing } as never, { eventId: randomUUID(), occurredAt: new Date().toISOString() },
      { signal: new AbortController().signal, attempt: 1 });
    expect(publish).not.toHaveBeenCalled();
  } finally { publish.mockRestore(); }
  expect(await inTenant(f, () => prisma.chatMessageOutcome.findFirstOrThrow({ where: { messageId: failing } }))).toMatchObject({ outcomes: [{ kind: "voucher_not_read" }] });
}));

test("no log of a voucher carries its text or its number", () => withScene(async (_f, scene) => {
  const written: unknown[] = [];
  const spies = (["debug", "info", "warn", "error"] as const).map((level) => vi.spyOn(log, level).mockImplementation((...args: unknown[]) => { written.push(args); }));
  try {
    await scene.send(scene.text({ number: "99887766" }));
    await scene.send(scene.text({ number: "55443322", document: "87654321" }));
  } finally { spies.forEach((spy) => spy.mockRestore()); }
  const logged = JSON.stringify(written);
  expect(logged).toContain("chat_voucher_decided");
  for (const secret of ["99887766", "55443322", "12345678", "87654321", "Carla", "Trujillo", "TEST-VOUCHER"]) expect(logged).not.toContain(secret);
}));

test("an in-store sale of the buyer does not hold a voucher back", () => withScene(async (f, scene) => {
  const registerId = randomUUID();
  const shiftId = randomUUID();
  await inTenant(f, async () => {
    const branch = await prisma.branch.findFirstOrThrow();
    await prisma.cashRegister.create({ data: { id: registerId, branchId: branch.id, createdAt: new Date() } });
    await prisma.registerShift.create({ data: { id: shiftId, registerId, currency: "PEN", openingAmount: 0, openedAt: new Date(), openedByUserId: f.sellerId } });
    // The buyer's first order becomes a sale at the counter today: handed over there, without a chat or a delivery.
    await prisma.order.update({ where: { id: scene.orderId }, data: { chatId: null, delivery: Prisma.DbNull, deliveryStatus: "delivered", deliveredAt: new Date(), completedAt: new Date(),
      stockDeducted: true, registerShiftId: shiftId, cashierId: f.sellerId } });
  });
  try {
    await apply(f, await message(f, { shows: scene.shirt }));
    const [waiting] = await chatOrders(f);
    await pay(f, waiting!.id, 10);
    await inTenant(f, () => prisma.order.update({ where: { id: waiting!.id }, data: { delivery: scene.delivery() } }));

    const ofAnother = await scene.send(scene.text({ number: "1002", document: "99999999" }));
    expect(voucherOutcomes(ofAnother)).toEqual([{ kind: "shipment_doubt", orderId: waiting!.id, reason: "no_match", courier: scene.courier.name, told: true }]);
    expect(voucherNotice(ofAnother)).toBe(true);
    const ofTheOrder = await scene.send(scene.text());
    expect(voucherOutcomes(ofTheOrder)).toEqual([{ kind: "order_shipped", orderId: waiting!.id }]);
  } finally {
    await inTenant(f, async () => {
      await prisma.order.update({ where: { id: scene.orderId }, data: { registerShiftId: null, cashierId: null } });
      await prisma.registerShift.deleteMany(); await prisma.cashRegister.deleteMany();
    });
  }
}));

test("two chats that use the same voucher number at once ship one order and leave the other's stock whole", () => withScene(async (f, scene) => {
  // The chat's order moves to another contact's chat, without the customer they would share, and this chat gets a new one.
  const otherChatId = randomUUID();
  await inTenant(f, async () => {
    const contact = await prisma.contact.create({ data: { id: randomUUID(), whatsappAccountId: "333@lid", whatsappLid: "444@lid" } });
    await prisma.chat.create({ data: { id: otherChatId, contactId: contact.id } });
    await prisma.order.update({ where: { id: scene.orderId }, data: { chatId: otherChatId, customerId: null } });
  });
  await apply(f, await message(f, { shows: scene.shirt }));
  const [own] = await chatOrders(f);
  await inTenant(f, () => prisma.order.update({ where: { id: own!.id }, data: { delivery: scene.delivery("87654321") } }));
  // A partial payment deducts no stock, so each shipment has to.
  await pay(f, scene.orderId, 5);
  await pay(f, own!.id, 5);
  const before = await stockOf(f, scene.shirt);

  // Both read that the number is free before either marks its order.
  const real = voucherDependencies().isVoucherNumberUsed;
  let arrived = 0;
  let open = () => {};
  const both = new Promise<void>((resolve) => { open = resolve; });
  scene.readings.isVoucherNumberUsed = async (courierId, number) => {
    const used = await real(courierId, number);
    if (++arrived === 2) open();
    // A message that never gets here must fail by saying so, not by running out of the test's time.
    await Promise.race([both, pause(3_000, undefined, { ref: false }).then(() => { throw new Error("Only one message reached the number check"); })]);
    return used;
  };
  const first = await scene.photo(scene.text());
  await inTenant(f, () => prisma.chatMessage.update({ where: { id: first }, data: { chatId: otherChatId } }));
  const second = await scene.photo(scene.text({ document: "87654321" }));

  const results = await Promise.all([first, second].map((id) => apply(f, id, { voucher: scene.voucher() })));

  const kinds = results.map((result) => (result.success && result.data.kind === "voucher" ? result.data.outcomes[0]!.kind : kind(result)));
  expect([...kinds].sort()).toEqual(["order_shipped", "voucher_nothing"]);
  const stored = await Promise.all([scene.orderId, own!.id].map((id) => storedOrder(f, id)));
  expect(stored.map(({ deliveryStatus, voucherNumber }) => [deliveryStatus, voucherNumber]).sort()).toEqual([["pending", null], ["shipped", "1001"]]);
  expect(await stockOf(f, scene.shirt)).toBe(before - 1);
}, { paid: false }));

test("an order of another chat with its document written with spaces still leaves the voucher in doubt", () => withScene(async (f, scene) => {
  // Another contact's chat and no shared customer: only the document says the two orders are of the same person.
  await inTenant(f, async () => {
    const contact = await prisma.contact.create({ data: { id: randomUUID(), whatsappAccountId: "333@lid", whatsappLid: "444@lid" } });
    const chat = await prisma.chat.create({ data: { id: randomUUID(), contactId: contact.id } });
    await prisma.order.update({ where: { id: scene.orderId }, data: { chatId: chat.id, customerId: null, delivery: scene.delivery("12 345-678") } });
  });
  await apply(f, await message(f, { shows: scene.shirt }));
  const [own] = await chatOrders(f);
  await pay(f, own!.id, 10);
  await inTenant(f, () => prisma.order.update({ where: { id: own!.id }, data: { delivery: scene.delivery() } }));

  const done = await scene.send(scene.text());

  expect(voucherOutcomes(done)).toEqual([{ kind: "shipment_doubt", orderId: own!.id, reason: "several", courier: scene.courier.name, told: true }]);
  expect(await storedOrder(f, own!.id)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
}));

test("an agency name that two agencies share still contradicts an order for another agency", () => withScene(async (f, scene) => {
  const name = `Lima Norte ${randomUUID()}`;
  const twins = [await insertAgency({ courierId: scene.courier.id, name, districtCode: "150117" }),
    await insertAgency({ courierId: scene.courier.id, name, districtCode: "150117", enabled: false })];
  try {
    const done = await scene.send(scene.text({ agency: name }));
    expect(voucherOutcomes(done)).toEqual([{ kind: "shipment_doubt", orderId: scene.orderId, reason: "no_match", courier: scene.courier.name, told: true }]);
    expect(await storedOrder(f, scene.orderId)).toMatchObject({ deliveryStatus: "pending", voucherNumber: null });
  } finally { await deleteAgencies(twins); }
}));

test("with no courier's reader, the seller's photo is not downloaded nor read and nothing changes", () => withScene(async (f, scene) => {
  const readImage = vi.fn(voucherDependencies().readImage);
  const readImageText = vi.fn(voucherDependencies().readImageText);
  const before = await storedOrder(f, scene.orderId);
  const messageId = await scene.photo(scene.text());

  // The production composition: the company's country has no reader yet.
  const result = await apply(f, messageId, { voucher: { ...voucherDependencies(), readImage, readImageText } });

  expect(result).toEqual({ success: true, data: { kind: "skipped", reason: "outgoing_message" } });
  expect(readImage).not.toHaveBeenCalled();
  expect(readImageText).not.toHaveBeenCalled();
  expect(await inTenant(f, () => prisma.chatMessageOutcome.count({ where: { messageId } }))).toBe(0);
  expect(await inTenant(f, () => prisma.teamNotice.count())).toBe(0);
  expect(await storedOrder(f, scene.orderId)).toEqual(before);
}));

/** An order taking of the scene's order, over a chat in «Solo toma el pedido». */
async function withSceneTaking(f: Fixture, scene: Scene, taking: Readonly<{ returnedAt: Date | null }>, work: () => Promise<void>) {
  await inTenant(f, async () => {
    await prisma.automaticReplySettings.create({ data: { mode: "takes_order", switchedOnAt: new Date(Date.now() - 60_000) } });
    const handover = await prisma.chatMessage.findFirstOrThrow({ where: { chatId: f.chatId }, include: { chat: true } });
    await prisma.orderTaking.create({ data: { id: randomUUID(), chatId: f.chatId, contactId: handover.chat.contactId, orderId: scene.orderId, handoverMessageId: handover.id,
      handedOverAt: new Date(Date.now() - 60_000), data: emptyTakenData as object, ...taking } });
  });
  try { await work(); } finally {
    await inTenant(f, async () => { await prisma.teamNotice.deleteMany(); await prisma.orderTaking.deleteMany(); await prisma.automaticReplySettings.deleteMany(); });
  }
}

test("a voucher that ships an order marks its taking due", () => withScene((f, scene) => withSceneTaking(f, scene, { returnedAt: new Date() }, async () => {
  await scene.send(scene.text());

  expect(await inTenant(f, () => prisma.orderTaking.findFirstOrThrow())).toMatchObject({ dueAt: expect.any(Date) });
})));

test("a seller's voucher photo during a taking takes the chat back and ships the order, in one record", () => withScene((f, scene) => withSceneTaking(f, scene, { returnedAt: null }, async () => {
  const messageId = await scene.photo(scene.text());
  const result = await apply(f, messageId, { voucher: scene.voucher(), replies: createReplyReadingCapabilities(sellerOrderPorts()) });

  expect(result).toMatchObject({ success: true, data: { kind: "voucher", replyDue: true } });
  const row = await inTenant(f, () => prisma.chatMessageOutcome.findFirstOrThrow({ where: { messageId } }));
  expect((row.outcomes as unknown as readonly { kind: string }[]).map(({ kind }) => kind)).toEqual(["order_shipped", "seller_returned"]);
  expect(await inTenant(f, () => prisma.orderTaking.findFirstOrThrow())).toMatchObject({ returnedAt: expect.any(Date) });
})));
