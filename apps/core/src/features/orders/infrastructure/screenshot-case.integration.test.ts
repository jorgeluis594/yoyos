import { emptyPhotoSearch } from "@core/src/features/products/domain/photo-search";
import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ScreenshotReading } from "@core/src/features/products/domain/screenshot-reading";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { OrderLineQuantity } from "@core/src/features/orders/domain/order-edit";
import type { ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import { deleteConfiguredExpiredScreenshotCases, orders, readMessageTraces, reportConfiguredScreenshotCases } from "@core/src/features/orders/composition";
import { saveScreenshotCase } from "@core/src/features/orders/application/save-screenshot-case";
import { findScreenshotCases, insertScreenshotCase, recordResolvedProduct } from "@core/src/features/orders/infrastructure/screenshot-case-repository";
import { hashToken, parseTraceReaders } from "@core/src/shared/infrastructure/reader-token";
import { runTraceRead } from "@core/src/features/orders/presentation/trace-read-command";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, createTestCompany, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";

afterAll(() => systemPrisma.$disconnect());

const day = 24 * 60 * 60 * 1000;
const window = { since: new Date(Date.now() - 30 * day), until: new Date(Date.now() + day) };

/** A company with two products, a chat and an order holding «Traje S», for the cases of its screenshots. */
async function shop() {
  const companyId = randomUUID() as CompanyId;
  const sellerId = randomUUID() as UserId;
  const context = { companyId, userId: sellerId, userName: "Seller", discountAuthority: "unlimited" as const };
  const run = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => work());
  const seeded = await run(async () => {
    await createTestCompany({ data: { id: companyId, name: "Screenshot cases", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId, companyRole: "admin" } });
    const traje = await seedProduct({ name: "Traje", variants: [{ attributes: { Talla: "S" }, salePrice: 89, stock: 9 }] });
    const deadpool = await seedProduct({ name: "Deadpool", variants: [{ attributes: { Talla: "M" }, salePrice: 120, stock: 9 }] });
    const gorra = await seedProduct({ name: "Gorra", variants: [{ attributes: { Color: "Negro" }, salePrice: 20, stock: 9 }] });
    const contact = await prisma.contact.create({ data: { whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    return { traje, deadpool, gorra, chatId: chat.id as ChatId };
  });
  const [trajeS] = seeded.traje.variantIds as [VariantId];
  const [deadpoolM] = seeded.deadpool.variantIds as [VariantId];
  const [gorraN] = seeded.gorra.variantIds as [VariantId];
  const products = { traje: seeded.traje.productId as ProductId, deadpool: seeded.deadpool.productId as ProductId, gorra: seeded.gorra.productId as ProductId };
  const message = () => run(async () => {
    const id = randomUUID() as ChatMessageId;
    await prisma.chatMessage.create({ data: { id, chatId: seeded.chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, direction: "incoming", source: "contact", type: "text",
      text: "foto", uploadedByUserId: sellerId, sentAt: new Date(), receivedAt: new Date() } });
    return id;
  });
  const order = (variantId: VariantId = trajeS) => run(async () => {
    const id = randomUUID() as OrderId;
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id, items: [{ variantId, quantity: 1 as PositiveInteger }] }, context);
    if (!created.success) throw new Error(created.error.message);
    const itemId = (await prisma.orderItem.findFirstOrThrow({ where: { orderId: id } })).id as OrderItemId;
    return { id, itemId };
  });
  /** The change row the screenshot message wrote, as the reader does: an `added` row of the order's item. */
  const addedChange = (messageId: ChatMessageId, orderId: OrderId, itemId: OrderItemId, verdict: "kept" | "removed" | "undone" | null = null) => run(async () => {
    await prisma.orderItemChange.create({ data: { orderId, messageId, position: 0, seq: 1, kind: "added", itemId, after: {}, decision: "applied", verdict, verdictAt: verdict ? new Date() : null } });
  });
  const reading = (choice: ScreenshotReading["choice"]): ScreenshotReading => ({ location: { kind: "located", box: { x: 0.1, y: 0.1, width: 0.6, height: 0.6 }, tags: [] },
    candidates: [{ productId: products.traje, sources: ["image"], imageDistance: 0.2, nameScore: null, tagMatches: 0 }], choice,
    calls: [{ step: "choose", model: "m", usage: { inputTokens: 10, outputTokens: 2 }, costUsd: 0.002, durationMs: 30, attempts: 1 }], durationMs: 400 });
  const chosen = (productId: ProductId, confidence: number): ImageIdentification => ({ kind: "found", method: "visual", productId, confidence: confidence as MatchConfidence, candidates: 1, topDistance: 0.1, search: emptyPhotoSearch("found") });
  const keep = (messageId: ChatMessageId, identification: ImageIdentification, over: { orderId?: OrderId | null; pendingId?: ChatPendingId | null; choice?: ScreenshotReading["choice"]; messageAt?: Date } = {}) =>
    run(() => saveScreenshotCase({ companyId, messageId, chatId: seeded.chatId, orderId: over.orderId ?? null, pendingId: over.pendingId ?? null, messageAt: over.messageAt ?? new Date(),
      reading: reading(over.choice === undefined ? null : over.choice), identification }, { taxonomyVersion: () => "test-taxonomy", retentionDays: 90, insertScreenshotCase }));
  const caseOf = (messageId: ChatMessageId) => run(async () => {
    const found = await findScreenshotCases([messageId]);
    if (!found.success) throw new Error(found.error.message);
    return found.data[0];
  });
  const edit = async (orderId: OrderId, lines: [VariantId, number][]) => run(async () => {
    const found = await orders.getAggregate(orderId, context);
    if (!found.success) throw new Error(found.error.message);
    const edited = await orders.edit({ orderId, items: { base: orders.revisions(found.data).items, lines: lines.map(([variantId, quantity]) => ({ variantId, quantity: quantity as OrderLineQuantity })) as never } }, context);
    if (!edited.success) throw new Error(JSON.stringify(edited.error));
  });
  const cleanup = () => run(async () => {
    await prisma.screenshotCase.deleteMany();
    await prisma.orderItemChange.deleteMany();
    await prisma.pendingResolution.deleteMany();
    await prisma.messageTraceRead.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.chat.deleteMany();
    await prisma.contact.deleteMany();
    await prisma.customer.deleteMany();
    await deleteSeededProducts();
    await systemPrisma.user.deleteMany({ where: { companyId } });
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
  return { companyId, sellerId, chatId: seeded.chatId, run, products, variants: { trajeS, deadpoolM, gorraN }, message, order, addedChange, keep, chosen, caseOf, edit, cleanup };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function inShop(work: (s: Shop) => Promise<void>) {
  const s = await shop();
  try { await work(s); } finally { await s.cleanup(); }
}
const unwrap = <T>(result: { success: true; data: T } | { success: false; error: unknown }) => { if (!result.success) throw new Error(JSON.stringify(result.error)); return result.data; };

test("a screenshot case is saved after the message commits and a re-run keeps the first case", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    expect((await s.keep(messageId, s.chosen(s.products.traje, 0.9))).success).toBe(true);
    expect((await s.keep(messageId, { kind: "not_product", search: emptyPhotoSearch("not_product") })).success).toBe(true);
    expect(await s.caseOf(messageId)).toMatchObject({ decision: "chosen", chosenProductId: s.products.traje, confidence: 0.9, taxonomyVersion: "test-taxonomy", costUsd: 0.002, durationMs: 400,
      box: { x: 0.1, y: 0.1, width: 0.6, height: 0.6 }, resolvedProductId: null, correctedProductId: null });
  });
});

test("a case keeps the model's product and confidence when the pick was under the threshold", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    await s.keep(messageId, { kind: "not_found", reason: "low_confidence", search: emptyPhotoSearch("not_found") }, { choice: { kind: "product", productId: s.products.deadpool, confidence: 0.75 as MatchConfidence } });
    expect(await s.caseOf(messageId)).toMatchObject({ decision: "none", chosenProductId: null, confidence: null, choice: { kind: "product", productId: s.products.deadpool, confidence: 0.75 } });
  });
});

test("undoing the message of a screenshot pick labels its case corrected in the report", async () => {
  await inShop(async (s) => {
    const [kept, undone] = [await s.message(), await s.message()];
    const keptOrder = await s.order();
    const undoneOrder = await s.order();
    await s.keep(kept, s.chosen(s.products.traje, 0.9), { orderId: keptOrder.id });
    await s.keep(undone, s.chosen(s.products.traje, 0.9), { orderId: undoneOrder.id });
    await s.addedChange(kept, keptOrder.id, keptOrder.itemId, "kept");
    await s.addedChange(undone, undoneOrder.id, undoneOrder.itemId, "undone");
    const report = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: s.companyId }));
    expect(report).toMatchObject({ screenshots: 2, surePicks: { total: 2, kept: 1, corrected: 1, unlabelled: 0 } });
  });
});

test("an edit that removes the screenshot item and adds one other product records it as the right product", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    const order = await s.order();
    await s.keep(messageId, s.chosen(s.products.traje, 0.9), { orderId: order.id });
    await s.addedChange(messageId, order.id, order.itemId);
    await s.edit(order.id, [[s.variants.deadpoolM, 1]]);
    expect(await s.caseOf(messageId)).toMatchObject({ correctedProductId: s.products.deadpool });
    const report = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: s.companyId }));
    expect(report.surePicks).toEqual({ total: 1, kept: 0, corrected: 1, unlabelled: 0 });
  });
});

test("an edit that adds two products, or only adds to a case nobody removed, records no right product", async () => {
  await inShop(async (s) => {
    const [two, untouched] = [await s.message(), await s.message()];
    const twoOrder = await s.order();
    const untouchedOrder = await s.order();
    await s.keep(two, s.chosen(s.products.traje, 0.9), { orderId: twoOrder.id });
    await s.keep(untouched, s.chosen(s.products.traje, 0.9), { orderId: untouchedOrder.id });
    await s.addedChange(two, twoOrder.id, twoOrder.itemId);
    await s.addedChange(untouched, untouchedOrder.id, untouchedOrder.itemId);
    await s.edit(twoOrder.id, [[s.variants.deadpoolM, 1], [s.variants.gorraN, 1]]);
    await s.edit(untouchedOrder.id, [[s.variants.trajeS, 1], [s.variants.deadpoolM, 1]]);
    expect(await s.caseOf(two)).toMatchObject({ correctedProductId: null });
    expect(await s.caseOf(untouched)).toMatchObject({ correctedProductId: null });
  });
});

test("completing a screenshot doubt pending by a later message records the resolved product", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    const pendingId = randomUUID() as ChatPendingId;
    await s.keep(messageId, { kind: "between", productIds: [s.products.traje, s.products.deadpool], search: emptyPhotoSearch("between") }, { pendingId });
    expect((await s.run(() => withinTransaction(() => recordResolvedProduct(pendingId, s.products.traje)))).success).toBe(true);
    expect((await s.run(() => withinTransaction(() => recordResolvedProduct(pendingId, s.products.deadpool)))).success).toBe(true);
    expect(await s.caseOf(messageId)).toMatchObject({ decision: "between", pendingId, resolvedProductId: s.products.traje });
    const report = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: s.companyId }));
    expect(report.doubts).toEqual({ total: 1, resolved: 1 });
  });
});

test("the case report counts only, per company or for all companies, with the under-threshold bands", async () => {
  const [a, b] = [await shop(), await shop()];
  try {
    for (const [s, confidence] of [[a, 0.75], [a, 0.3], [b, 0.6]] as const) {
      const messageId = await s.message();
      await s.keep(messageId, { kind: "not_found", reason: "low_confidence", search: emptyPhotoSearch("not_found") }, { choice: { kind: "product", productId: s.products.traje, confidence: confidence as MatchConfidence } });
    }
    const forA = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: a.companyId }));
    expect(forA).toMatchObject({ screenshots: 2, handOffs: { none: 2 }, underThreshold: { total: 2 } });
    expect(forA.underThreshold.bands.filter(({ cases }) => cases > 0)).toEqual([{ band: 0, cases: 1 }, { band: 0.75, cases: 1 }]);
    expect(JSON.stringify(forA)).not.toContain(a.products.traje);
    const all = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: null }));
    expect(all.screenshots).toBeGreaterThanOrEqual(3);
    expect(await reportConfiguredScreenshotCases({ since: window.since, until: new Date(window.since.getTime() + 400 * day), companyId: null })).toMatchObject({ success: false, error: { code: "INVALID_PERIOD" } });
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("expired screenshot cases are deleted per company in batches and younger ones stay", async () => {
  await inShop(async (s) => {
    const old = [await s.message(), await s.message(), await s.message()];
    const recent = await s.message();
    for (const id of old) await s.keep(id, { kind: "not_product", search: emptyPhotoSearch("not_product") }, { messageAt: new Date(Date.now() - 91 * day) });
    await s.keep(recent, { kind: "not_product", search: emptyPhotoSearch("not_product") }, { messageAt: new Date(Date.now() - 89 * day) });
    expect(unwrap(await deleteConfiguredExpiredScreenshotCases({ cutoff: new Date(), batchSize: 2 }))).toMatchObject({ deleted: expect.any(Number), failedCompanies: 0 });
    expect(await s.caseOf(recent)).toBeDefined();
    for (const id of old) expect(await s.caseOf(id)).toBeUndefined();
  });
});

test("screenshot cases are isolated by company under forced row level security", async () => {
  const [a, b] = [await shop(), await shop()];
  try {
    const messageId = await a.message();
    await a.keep(messageId, { kind: "not_product", search: emptyPhotoSearch("not_product") });
    expect(await b.run(() => prisma.screenshotCase.count())).toBe(0);
    expect(await b.caseOf(messageId)).toBeUndefined();
    expect(await a.run(() => prisma.screenshotCase.count())).toBe(1);
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("trace read prints the message case and records the audit row", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    await s.keep(messageId, s.chosen(s.products.traje, 0.9));
    const out: string[] = [];
    const exit = await runTraceRead({ args: ["--company", s.companyId, "--message", messageId], readers: parseTraceReaders(`Ana:${hashToken("ana-token")}`), token: async () => "ana-token", osUser: "node",
      read: readMessageTraces, print: (text) => out.push(text), fail: (text) => out.push(text) });
    expect(exit).toBe(0);
    expect(JSON.parse(out.join("")).cases).toMatchObject([{ messageId, decision: "chosen", chosenProductId: s.products.traje }]);
    expect(await s.run(() => prisma.messageTraceRead.count({ where: { readerName: "Ana" } }))).toBe(1);
  });
});

test("the case report ignores the changes of a seller's choice", async () => {
  await inShop(async (s) => {
    const messageId = await s.message();
    const order = await s.order();
    await s.keep(messageId, s.chosen(s.products.traje, 0.9), { orderId: order.id });
    await s.run(async () => {
      const resolutionId = randomUUID();
      await prisma.pendingResolution.create({ data: { id: resolutionId, chatId: s.chatId, messageId, pendingId: randomUUID(), kind: "added", orderId: order.id,
        createdOrder: false, item: {}, pendingsBefore: [], pendingsAfter: [], readyBefore: false, userId: s.sellerId, createdAt: new Date() } });
      await prisma.orderItemChange.create({ data: { orderId: order.id, messageId, position: 0, seq: 1, kind: "added", itemId: order.itemId, after: {}, decision: "applied", verdict: "undone", verdictAt: new Date(), resolutionId } });
    });
    const report = unwrap(await reportConfiguredScreenshotCases({ ...window, companyId: s.companyId }));
    expect(report).toMatchObject({ screenshots: 1, surePicks: { total: 1, kept: 0, corrected: 0, unlabelled: 1 } });
  });
});
