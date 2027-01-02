import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { editOrderItemsErrorSchema, editOrderItemsResponseSchema, orderItemPhotosResponseSchema } from "@shared/contracts/order-items-edit";
import { branchesHeader } from "@shared/contracts/branches";
import type { CompanyId, UserId } from "@shared/identity";
import { chatPendingsHeader, orderReviewResponseSchema } from "@shared/contracts/order-review";
import { orderAggregateSchema, pickerCatalogSchema } from "@shared/contracts/orders";
import { orderFulfillmentAuthorsHeader } from "@shared/contracts/order-fulfillment-authors";
import { parseAsClient } from "@core/src/features/orders/presentation/main-order-schema.fixture";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { withinTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { replaceAssignments } from "@core/src/features/branches/infrastructure/assignment-repository";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { setVariantStock } from "@core/src/features/products/application/set-variant-stock";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { setVariantStockDependencies } from "@core/src/features/products/stock-writer";

// The images module reads it at import time; no request is made to it.
process.env.R2_PUBLIC_BASE_URL = "http://127.0.0.1:9/test-images";
const { app } = await import("@core/src/app");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Order items test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const cleanups: (() => Promise<void>)[] = [];

async function call(path: string, cookie: string, input?: unknown, method?: string, extra?: Readonly<Record<string, string>>) {
  return fetch(`${base}${path}`, { method: method ?? (input === undefined ? "GET" : "POST"), headers: { origin, cookie, ...extra, ...(input === undefined ? {} : { "content-type": "application/json" }) },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}

/** A signed-in seller with an open order of «Polo básico» ×3 and a «Gorra» ×1. */
async function openOrder() {
  const companyId = randomUUID();
  const email = `order-items-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Order items", country: "PE" } }); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Order items test session missing");
  const { poloId, gorraId } = await withTenantIsolation(companyId, async () => {
    const polo = await seedProduct({ name: "Polo básico", variants: [{ attributes: { Talla: "M" }, salePrice: 30, stock: 10 }] });
    const gorra = await seedProduct({ name: "Gorra trucker", variants: [{ attributes: { Color: "Negro" }, salePrice: 20, stock: 10 }] });
    return { poloId: polo.variantIds[0]!, gorraId: gorra.variantIds[0]! };
  });
  cleanups.push(async () => {
    await withTenantIsolation(companyId, async () => {
      await prisma.taxSubmission.deleteMany(); await prisma.saleDocument.deleteMany(); await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await deleteSeededProducts();
      await systemPrisma.user.delete({ where: { id: userId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  });
  const orderId = randomUUID();
  expect((await call("/api/orders/pending", cookie, { id: orderId, items: [{ variantId: poloId, quantity: 3 }, { variantId: gorraId, quantity: 1 }] }, "POST")).status).toBe(201);
  const aggregate = async () => orderAggregateSchema.parse(await (await call(`/api/orders/${orderId}/aggregate`, cookie)).json());
  const add = (variantId: string, quantity = 1, additionId: string = randomUUID(), target = orderId) =>
    call(`/api/orders/${target}/items`, cookie, { version: 1, additionId, variantId, quantity });
  return { companyId, cookie, orderId, poloId, gorraId, aggregate, add };
}

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

test("PATCH items lowers a quantity and removes a line with the edit's revisions and locks", async () => {
  const seller = await openOrder();
  const loaded = await seller.aggregate();
  const baseRevision = loaded.revisions?.items;
  expect(baseRevision).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const edit = { version: 1, base: baseRevision, lines: [{ variantId: seller.poloId, quantity: 2 }] };

  const saved = await call(`/api/orders/${seller.orderId}/items`, seller.cookie, edit, "PATCH");
  expect(saved.status).toBe(200);
  const body = editOrderItemsResponseSchema.parse(await saved.json());
  expect(body.applied).toEqual(["items"]);
  expect(body.order.items.map((item) => [item.productName, item.quantity])).toEqual([["Polo básico", 2]]);
  expect(body.order.itemsTotal).toEqual({ amount: 60, currency: "PEN" });
  expect(body.order.revisions.items).toBe(body.revisions.items);
  expect(body.revisions.items).not.toBe(baseRevision);
  expect((await seller.aggregate()).revisions.items).toBe(body.revisions.items);

  // The same final state is a repeat: nothing is applied, nothing is refused.
  const repeated = editOrderItemsResponseSchema.parse(await (await call(`/api/orders/${seller.orderId}/items`, seller.cookie, edit, "PATCH")).json());
  expect(repeated.applied).toEqual([]);

  // The same variant twice is the client's mistake, not a server failure.
  const duplicated = await call(`/api/orders/${seller.orderId}/items`, seller.cookie, { ...edit, base: body.revisions.items, lines: [{ variantId: seller.poloId, quantity: 1 }, { variantId: seller.poloId, quantity: 2 }] }, "PATCH");
  expect(duplicated.status).toBe(400);
  expect(editOrderItemsErrorSchema.parse(await duplicated.json())).toMatchObject({ code: "INVALID_INPUT" });

  // A cancelled order is locked.
  expect((await call(`/api/orders/${seller.orderId}/cancel`, seller.cookie, undefined, "POST")).status).toBe(200);
  const locked = await call(`/api/orders/${seller.orderId}/items`, seller.cookie, { ...edit, base: body.revisions.items, lines: [{ variantId: seller.poloId, quantity: 1 }] }, "PATCH");
  expect(locked.status).toBe(409);
  expect(editOrderItemsErrorSchema.parse(await locked.json())).toMatchObject({ code: "ORDER_CANCELLED" });

  // Malformed edits and unknown orders.
  expect((await call(`/api/orders/${seller.orderId}/items`, seller.cookie, { version: 1, base: "x", lines: [] }, "PATCH")).status).toBe(400);
  expect((await call(`/api/orders/${randomUUID()}/items`, seller.cookie, edit, "PATCH")).status).toBe(404);
});

test("the item edit and addition answers carry who delivered and shipped only with the header", async () => {
  const seller = await openOrder();
  for (const readsAuthors of [false, true]) {
    const headers: Record<string, string> = readsAuthors ? { [orderFulfillmentAuthorsHeader]: "1" } : {};
    const path = `/api/orders/${seller.orderId}/items`;
    const edit = { version: 1, base: (await seller.aggregate()).revisions.items, lines: [{ variantId: seller.poloId, quantity: readsAuthors ? 2 : 1 }] };
    for (const response of [await call(path, seller.cookie, edit, "PATCH", headers),
      await call(path, seller.cookie, { version: 1, additionId: randomUUID(), variantId: seller.gorraId, quantity: 1 }, "POST", headers)]) {
      expect(response.status).toBe(200);
      parseAsClient((await response.json() as { order: unknown }).order, readsAuthors);
    }
  }
});

test("PATCH items answers ORDER_CHANGED when a message changed the items meanwhile", async () => {
  const seller = await openOrder();
  const loaded = await seller.aggregate();
  // What a message does meanwhile: the stored lines change under the seller's loaded revision.
  await withTenantIsolation(seller.companyId, async () => {
    await prisma.orderItem.updateMany({ where: { orderId: seller.orderId, variantId: seller.gorraId }, data: { quantity: 2, subtotal: 40 } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { itemsTotal: 130, total: 130 } });
  });
  const stale = await call(`/api/orders/${seller.orderId}/items`, seller.cookie, { version: 1, base: loaded.revisions?.items, lines: [{ variantId: seller.poloId, quantity: 2 }] }, "PATCH");
  expect(stale.status).toBe(409);
  expect(editOrderItemsErrorSchema.parse(await stale.json())).toMatchObject({ code: "ORDER_CHANGED" });
  const after = await seller.aggregate();
  expect(after.items.map((item) => [item.productName, item.quantity])).toEqual([["Polo básico", 3], ["Gorra trucker", 2]]);
  expect(after.revisions?.items).not.toBe(loaded.revisions?.items);
});

test("PATCH items of an order with an issued sale document saves, and the sale document row and its lock stay as they were", async () => {
  const seller = await openOrder();
  const loaded = await seller.aggregate();
  const saleDocumentId = randomUUID();
  const receipt = { id: saleDocumentId, orderId: seller.orderId, kind: "consumer", series: "B001", number: 124, requestedAt: new Date(),
    taxableAmount: 8.47, taxAmount: 1.53, totalAmount: 10, currency: "PEN", document: {}, pdfSource: "provider" };
  await withTenantIsolation(seller.companyId, async () => {
    await prisma.saleDocument.create({ data: receipt });
    await prisma.taxSubmission.create({ data: { saleDocumentId, status: "issued", issuedAt: new Date() } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { taxSubmissionLock: { saleDocumentId, status: "issued" } } });
  });
  const readReceipt = () => withTenantIsolation(seller.companyId, async () => prisma.saleDocument.findUniqueOrThrow({ where: { id: saleDocumentId }, include: { taxSubmission: true } }));
  const before = await readReceipt();
  const saved = await call(`/api/orders/${seller.orderId}/items`, seller.cookie, { version: 1, base: loaded.revisions.items, lines: [{ variantId: seller.poloId, quantity: 2 }, { variantId: seller.gorraId, quantity: 1 }] }, "PATCH");
  expect(saved.status).toBe(200);
  const after = await seller.aggregate();
  expect(after.items.map((item) => [item.productName, item.quantity])).toEqual([["Polo básico", 2], ["Gorra trucker", 1]]);
  expect(after.taxSubmissionLock).toEqual({ status: "issued" });
  expect(await readReceipt()).toEqual(before);
});

/** «Polo básico» ×3 and «Gorra» ×1, S/ 110.00, with S/ 50.00 off the order given by a client that reads discounts. */
async function discountedOrder() {
  const seller = await openOrder();
  const lines = [{ variantId: seller.poloId, quantity: 3 }, { variantId: seller.gorraId, quantity: 1 }];
  const orderDiscount = { value: { kind: "amount", amount: { amount: 50, currency: "PEN" } }, reason: null };
  const given = await fetch(`${base}/api/orders/${seller.orderId}/items`, { method: "PATCH", headers: { origin, cookie: seller.cookie, "content-type": "application/json", "x-order-discounts": "1" },
    body: JSON.stringify({ version: 1, base: (await seller.aggregate()).revisions.items, lines, orderDiscount }) });
  expect(given.status).toBe(200);
  const discounts = async () => (await (await fetch(`${base}/api/orders/${seller.orderId}/aggregate`, { headers: { origin, cookie: seller.cookie, "x-order-discounts": "1" } })).json()).discounts;
  const edit = async (next: readonly object[]) => call(`/api/orders/${seller.orderId}/items`, seller.cookie, { version: 1, base: (await seller.aggregate()).revisions.items, lines: next }, "PATCH");
  return { ...seller, discounts, edit };
}

test("an installed app edits a quantity and keeps the discounts", async () => {
  const seller = await discountedOrder();
  const saved = await seller.edit([{ variantId: seller.poloId, quantity: 2 }, { variantId: seller.gorraId, quantity: 1 }]);
  expect(saved.status).toBe(200);
  expect(editOrderItemsResponseSchema.parse(await saved.json()).order.total).toEqual({ amount: 30, currency: "PEN" });
  expect(await seller.discounts()).toMatchObject({ order: { amount: { amount: 50, currency: "PEN" } } });
});

test("an installed app's edit refused for its discounts answers a code it knows", async () => {
  const seller = await discountedOrder();
  const refused = await seller.edit([{ variantId: seller.gorraId, quantity: 1 }]);
  expect(refused.status).toBe(400);
  expect(editOrderItemsErrorSchema.parse(await refused.json())).toMatchObject({ code: "INVALID_INPUT" });
  expect((await seller.aggregate()).total).toEqual({ amount: 60, currency: "PEN" });
});

const lines = (order: { items: readonly { productName: string; quantity: number }[] }) => order.items.map((item) => [item.productName, item.quantity]);

test("adding from the detail keeps the other lines and their discounts", async () => {
  const seller = await discountedOrder();
  // Someone else changes a line after this seller's detail loaded: the addition keeps it.
  expect((await seller.edit([{ variantId: seller.poloId, quantity: 2 }, { variantId: seller.gorraId, quantity: 1 }])).status).toBe(200);
  const saved = await seller.add(seller.gorraId, 2);
  expect(saved.status).toBe(200);
  const body = editOrderItemsResponseSchema.parse(await saved.json());
  expect(body.applied).toEqual(["items"]);
  expect(lines(body.order)).toEqual([["Polo básico", 2], ["Gorra trucker", 3]]);
  expect(body.order.total).toEqual({ amount: 70, currency: "PEN" });
  expect(await seller.discounts()).toMatchObject({ order: { amount: { amount: 50, currency: "PEN" } } });
});

test("adding from the detail to a paid order leaves the difference as balance", async () => {
  const seller = await openOrder();
  expect((await call(`/api/orders/${seller.orderId}/payments`, seller.cookie, { paymentId: randomUUID(), amount: { amount: 110, currency: "PEN" },
    method: "digital_wallet", deductStockIfPartial: false })).status).toBe(200);
  expect((await seller.add(seller.gorraId)).status).toBe(200);
  const after = await seller.aggregate();
  expect(after.total).toEqual({ amount: 130, currency: "PEN" });
  expect(after.balanceDue).toEqual({ amount: 20, currency: "PEN" });
});

test("repeating an addition from the detail adds it once", async () => {
  const seller = await openOrder();
  const additionId = randomUUID();
  expect((await seller.add(seller.gorraId, 1, additionId)).status).toBe(200);
  const repeated = await seller.add(seller.gorraId, 1, additionId);
  expect(repeated.status).toBe(200);
  expect(editOrderItemsResponseSchema.parse(await repeated.json()).applied).toEqual([]);
  expect(lines(await seller.aggregate())).toEqual([["Polo básico", 3], ["Gorra trucker", 2]]);
  // A new addition id is a new addition.
  expect((await seller.add(seller.gorraId)).status).toBe(200);
  expect(lines(await seller.aggregate())).toEqual([["Polo básico", 3], ["Gorra trucker", 3]]);
});

test("two simultaneous requests with the same addition id add it once", async () => {
  const seller = await openOrder();
  const additionId = randomUUID();
  const answers = await Promise.all([seller.add(seller.gorraId, 1, additionId), seller.add(seller.gorraId, 1, additionId)]);
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  expect(lines(await seller.aggregate())).toEqual([["Polo básico", 3], ["Gorra trucker", 2]]);
});

test("a shipped order refuses the addition, and a hidden product is refused too", async () => {
  const seller = await openOrder();
  const hiddenId = await withTenantIsolation(seller.companyId, async () => {
    const hidden = await seedProduct({ name: "Casaca oculta", variants: [{ attributes: {}, salePrice: 90, stock: 5 }] });
    await prisma.product.update({ where: { id: hidden.productId }, data: { hidden: true } });
    return hidden.variantIds[0]!;
  });
  const refusedHidden = await seller.add(hiddenId);
  expect(refusedHidden.status).toBe(422);
  expect(editOrderItemsErrorSchema.parse(await refusedHidden.json())).toMatchObject({ code: "VARIANT_NOT_FOUND" });

  await withTenantIsolation(seller.companyId, async () => {
    const { warehouseId } = await prisma.branch.findFirstOrThrow({ where: { isMain: true } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { deliveryStatus: "shipped", shippedAt: new Date(), stockDeducted: true, stockDeductedAt: new Date(), stockWarehouseId: warehouseId } });
  });
  const refused = await seller.add(seller.gorraId);
  expect(refused.status).toBe(409);
  expect(editOrderItemsErrorSchema.parse(await refused.json())).toMatchObject({ code: "DELIVERY_LOCKED" });
  expect(lines(await seller.aggregate())).toEqual([["Polo básico", 3], ["Gorra trucker", 1]]);
});

/** Makes the seller's order one of a WhatsApp chat with a product still to be resolved; answers the message of that point. */
async function attachChatPending(seller: Awaited<ReturnType<typeof openOrder>>) {
  const [contactId, chatId, messageId] = [randomUUID(), randomUUID(), randomUUID()];
  await withTenantIsolation(seller.companyId, async () => {
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "111@lid", whatsappLid: "222@lid" } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { chatId } });
    const { productId } = await prisma.productVariant.findUniqueOrThrow({ where: { id: seller.poloId } });
    const pendingId = randomUUID() as ChatPendingId;
    const now = new Date();
    const saved = await withinTransaction(() => saveChatPendings(chatId as ChatId, { readyRemembered: false, pendings: [{ id: pendingId,
      subject: { kind: "variant", productId: productId as ProductId }, known: {}, quantity: 1 as PositiveInteger, price: null,
      order: { orderId: seller.orderId as OrderId, attachedAt: now }, lastChangedAt: now, sourceMessageId: messageId as ChatMessageId, requestId: pendingId,
      doubt: null, pointSince: now, acknowledgedAt: null }] }));
    expect(saved.success).toBe(true);
  });
  cleanups.push(async () => { await withTenantIsolation(seller.companyId, async () => {
    await prisma.chatPendings.deleteMany(); await prisma.order.updateMany({ data: { chatId: null } }); await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
  }); });
  return messageId;
}

test("a client without the header receives today's review and catalog", async () => {
  const seller = await openOrder();
  const messageId = await attachChatPending(seller);
  const review = async (headers: Record<string, string>) => (await fetch(`${base}/api/orders/${seller.orderId}/review`, { headers: { origin, cookie: seller.cookie, ...headers } })).json();

  const installed = await review({});
  expect(installed.points).toHaveLength(1);
  expect(installed.points[0]).not.toHaveProperty("messageId");
  const current = orderReviewResponseSchema.parse(await review({ [chatPendingsHeader]: "1" }));
  expect(current.points[0]?.messageId).toBe(messageId);

  const catalog = await (await call("/api/orders/catalog?search=polo", seller.cookie)).json();
  expect(catalog).toEqual([expect.objectContaining({ name: "Polo básico", variants: [expect.objectContaining({ id: seller.poloId })] })]);
  expect(catalog[0]).not.toHaveProperty("photoUrl");
});

test("the picker needs one place and accepts a new chat order", async () => {
  const seller = await openOrder();
  await withTenantIsolation(seller.companyId, async () => {
    const hidden = await seedProduct({ name: "Polo oculto", variants: [{ attributes: {}, salePrice: 90, stock: 5 }] });
    await prisma.product.update({ where: { id: hidden.productId }, data: { hidden: true } });
  });
  // «Nueva venta» of the installed app, without the picker's parameters, keeps offering the hidden product.
  const sale = await (await call("/api/orders/catalog?search=polo", seller.cookie)).json();
  expect(sale.map((product: { name: string }) => product.name).sort()).toEqual(["Polo básico", "Polo oculto"]);
  const picker = (place: string) => call(`/api/orders/catalog?view=picker&search=polo${place}`, seller.cookie);
  expect((await picker("")).status).toBe(400);
  expect((await picker(`&orderId=${seller.orderId}&newChatOrder=true`)).status).toBe(400);
  for (const place of [`&orderId=${seller.orderId}`, "&newChatOrder=true"]) {
    const answer = await picker(place);
    expect(answer.status).toBe(200);
    expect(pickerCatalogSchema.parse(await answer.json()).map((product) => product.name)).toEqual(["Polo básico"]);
  }
});

/**
 * The order's business with the branches feature on and a second branch, «Miraflores»: each branch's warehouse holds the given units
 * of «Polo básico», and the person sells as a `seller` in the named branches.
 */
async function twoBranches(stock: Readonly<{ main: number; miraflores: number }>, sellsIn: readonly ("main" | "miraflores")[]) {
  const seller = await openOrder();
  const { companyId, poloId } = seller;
  const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
  cleanups.push(async () => {
    await switches.setFeature(companyId as CompanyId, branchesFeature, false);
    await withTenantIsolation(companyId, async () => { await prisma.branchAssignment.deleteMany(); });
  });
  expect((await switches.setFeature(companyId as CompanyId, branchesFeature, true)).success).toBe(true);
  const branches = await withTenantIsolation(companyId, async () => {
    const userId = (await prisma.user.findFirstOrThrow({ where: { companyId } })).id as UserId;
    const main = await prisma.branch.findFirstOrThrow({ where: { isMain: true } });
    const warehouse = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Miraflores", nameKey: "miraflores" } });
    const miraflores = await prisma.branch.create({ data: { id: randomUUID(), name: "Miraflores", nameKey: "miraflores", warehouseId: warehouse.id, isMain: false } });
    for (const [warehouseId, units] of [[main.warehouseId, stock.main], [warehouse.id, stock.miraflores]] as const) {
      const counted = await withinTransaction(() => setVariantStock({ warehouseId: warehouseId as WarehouseId, counts: [{ variantId: poloId as VariantId, stock: units }] },
        { companyId: companyId as CompanyId, userId }, setVariantStockDependencies));
      expect(counted.success).toBe(true);
    }
    const ids = { main: main.id, miraflores: miraflores.id };
    const assigned = await replaceAssignments(companyId as CompanyId, userId, { branchIds: sellsIn.map((name) => ids[name]) as BranchId[], warehouseIds: [] });
    expect(assigned.success).toBe(true);
    await systemPrisma.user.update({ where: { id: userId }, data: { companyRole: "seller" } });
    return ids;
  });
  const poloStock = async (place: string) => {
    const answer = await call(`/api/orders/catalog?view=picker&search=polo&${place}`, seller.cookie);
    expect(answer.status).toBe(200);
    return pickerCatalogSchema.parse(await answer.json())[0]?.variants[0]?.stock;
  };
  return { ...seller, branches, poloStock };
}

test("shows the stock of the order's warehouse", async () => {
  const seller = await twoBranches({ main: 10, miraflores: 6 }, ["miraflores"]);
  await withTenantIsolation(seller.companyId, async () => { await prisma.order.update({ where: { id: seller.orderId }, data: { branchId: seller.branches.miraflores } }); });

  expect(await seller.poloStock(`orderId=${seller.orderId}`)).toBe(6);
  expect((await call(`/api/orders/catalog?view=picker&orderId=${randomUUID()}`, seller.cookie)).status).toBe(404);

  // The addition from the detail answers where the order is.
  const added = await fetch(`${base}/api/orders/${seller.orderId}/items`, { method: "POST", headers: { origin, cookie: seller.cookie, "content-type": "application/json", [branchesHeader]: "1" },
    body: JSON.stringify({ version: 1, additionId: randomUUID(), variantId: seller.poloId, quantity: 1 }) });
  expect(added.status).toBe(200);
  expect(editOrderItemsResponseSchema.parse(await added.json()).order.place?.branch.id).toBe(seller.branches.miraflores);
});

test("the picker of a cancelled order keeps showing its warehouse, and the addition is what refuses", async () => {
  const seller = await twoBranches({ main: 10, miraflores: 6 }, ["miraflores"]);
  await withTenantIsolation(seller.companyId, async () => { await prisma.order.update({ where: { id: seller.orderId }, data: { branchId: seller.branches.miraflores } }); });
  // Cancelling is the administrator's; the person here is a seller.
  await withTenantIsolation(seller.companyId, async () => { await prisma.order.update({ where: { id: seller.orderId }, data: { cancelled: true, cancelledAt: new Date() } }); });

  expect(await seller.poloStock(`orderId=${seller.orderId}`)).toBe(6);
  const refused = await seller.add(seller.poloId);
  expect(refused.status).toBe(409);
  expect(editOrderItemsErrorSchema.parse(await refused.json())).toMatchObject({ code: "ORDER_CANCELLED" });

  // As after its stock was returned: the order keeps the warehouse its units left, which is not its branch's one today.
  await withTenantIsolation(seller.companyId, async () => {
    const { warehouseId } = await prisma.branch.findFirstOrThrow({ where: { isMain: true } });
    await prisma.order.update({ where: { id: seller.orderId }, data: { stockWarehouseId: warehouseId, stockDeducted: false } });
  });
  expect(await seller.poloStock(`orderId=${seller.orderId}`)).toBe(10);
});

test("the picker of a new chat order shows the main branch to a seller of several branches", async () => {
  const seller = await twoBranches({ main: 6, miraflores: 10 }, ["main", "miraflores"]);
  expect(await seller.poloStock("newChatOrder=true")).toBe(6);
});

test("the picker of a new chat order shows the main branch to a seller of another branch", async () => {
  const seller = await twoBranches({ main: 6, miraflores: 10 }, ["miraflores"]);
  expect(await seller.poloStock("newChatOrder=true")).toBe(6);
});

test("the item photos answer the photo of each variant that has one", async () => {
  const seller = await openOrder();
  const imageId = randomUUID();
  await withTenantIsolation(seller.companyId, async () => {
    const { productId } = await prisma.productVariant.findUniqueOrThrow({ where: { id: seller.poloId } });
    await prisma.image.create({ data: { id: imageId, storageKey: imageId } });
    await prisma.productPhoto.create({ data: { productId, imageId, position: 0 } });
  });
  cleanups.push(async () => { await withTenantIsolation(seller.companyId, async () => { await prisma.productPhoto.deleteMany(); await prisma.image.deleteMany(); }); });
  const answer = await call(`/api/orders/${seller.orderId}/item-photos`, seller.cookie);
  expect(answer.status).toBe(200);
  expect(orderItemPhotosResponseSchema.parse(await answer.json()).photos).toEqual([{ variantId: seller.poloId, url: `${process.env.R2_PUBLIC_BASE_URL}/${imageId}` }]);
});

test("another company's order takes no addition and shows no photos", async () => {
  const owner = await openOrder();
  const stranger = await openOrder();
  const added = await stranger.add(stranger.gorraId, 1, randomUUID(), owner.orderId);
  expect(added.status).toBe(404);
  expect(await added.json()).toMatchObject({ code: "ORDER_NOT_FOUND" });
  const photos = await call(`/api/orders/${owner.orderId}/item-photos`, stranger.cookie);
  expect(photos.status).toBe(404);
  expect(await photos.json()).toMatchObject({ code: "ORDER_NOT_FOUND" });
  expect(lines(await owner.aggregate())).toEqual([["Polo básico", 3], ["Gorra trucker", 1]]);
});
