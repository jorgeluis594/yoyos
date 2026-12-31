import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { doubtfulPendingOf, productId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { loadChatPendings, type LoadChatPendingsDependencies } from "@core/src/features/orders/application/load-chat-pendings";
import type { ChangeSeq, OrderItemChange, OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import type { CompanyId, OrderId, OrderItem, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { PendingResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

const at = new Date("2026-12-26T12:00:00Z");
const access = { companyId: "company" as CompanyId, userId: "seller" as UserId };
const pending = { ...doubtfulPendingOf(["polo", "gorra"]), lastChangedAt: at, order: null };
const messageId = pending.sourceMessageId as ChatMessageId;
const names = new Map([[productId("polo"), { name: "Polo básico", attributeNames: [] }], [productId("gorra"), { name: "Gorra", attributeNames: [] }]]);

function dependencies(offered: readonly string[]): LoadChatPendingsDependencies<{ id: string }> {
  return {
    inSnapshot: (work) => work(),
    findMessageChats: async () => ok(new Map([[messageId, "chat" as ChatId]])),
    findOrderClosing: async () => ok("confirmation_or_payment" as const), findDocumentClosedOrderIds: async () => ok(new Set()),
    findChatOrderTarget: async () => ok({ kind: "none" }),
    findChatPendings: async () => ok({ pendings: [pending], readyRemembered: false }),
    findChatOrdersOpenedSince: async () => ok([]),
    findResolutions: async () => ok([]),
    findUnverdictedChanges: async () => ok({ lastSeq: 0 }),
    findResolutionChanges: async () => ok([]),
    findLaterChanges: async () => ok([]),
    findSellableVariants: async () => ok([]),
    findOrderNumbers: async () => ok(new Map()),
    findMessageTimes: async () => ok(new Map([[messageId, at]])),
    findOfferedProducts: async () => ok(offered.map((id) => ({ id }))),
    findProductNames: async () => ok(names),
    findOutcome: async () => ok(null),
    findBuyerLanguage: async () => ok("es"),
    clock: () => at,
    pendingTtlMs: 7 * 86_400_000,
  };
}

test("a doubtful pending with one offered candidate keeps it and with none is unavailable", async () => {
  expect(await loadChatPendings([messageId], access, dependencies([productId("gorra")])))
    .toMatchObject({ success: true, data: { current: { kind: "product", name: null, options: [{ id: productId("gorra") }] } } });
  expect(await loadChatPendings([messageId], access, dependencies([])))
    .toMatchObject({ success: true, data: { current: { kind: "unavailable", name: "Polo básico", options: [] } } });
});

const id = <Id extends string>(n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as Id;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const line = (n: number, quantity: number): OrderItem => ({ id: id<OrderItemId>(n), variantId: id<VariantId>(n + 100), productName: `Line ${n}`, variantAttributes: {}, sku: null,
  quantity: quantity as PositiveInteger, unitPrice: money(10), subtotal: money(10 * quantity), mentionedPrice: null, stockDeductedQuantity: 0 });
const snapshot = (n: number, quantity: number) => ({ itemId: id<OrderItemId>(n), variantId: id<VariantId>(n + 100), productName: `Line ${n}`, variantAttributes: {}, sku: null,
  quantity: quantity as PositiveInteger, unitPrice: money(10), mentionedPrice: null, position: 0 });
const orderId = id<OrderId>(1);
const order = { id: orderId, chatId: "chat" as ChatId, createdAt: at, cancelled: false, completedAt: null, checkoutConfirmedAt: null, cancelledAt: null, shippedAt: null, deliveredAt: null, stockDeductedAt: null, deliveryStatus: "pending", stockDeducted: false,
  payments: [], delivery: null, items: [line(3, 2), line(4, 1), line(5, 1)], total: money(40), itemsTotal: money(40), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0) } as unknown as OrderAggregate;
const added = (n: number, of: OrderId = orderId): PendingResolution => ({ id: id<PendingResolutionId>(n), chatId: "chat" as ChatId, messageId, pendingId: pending.id, userId: access.userId,
  createdAt: at, undoneAt: null, readyBefore: false, pendingsBefore: [], pendingsAfter: [],
  result: { kind: "added", orderId: of, createdOrder: false, discountsBefore: null, repeatedAt: null,
    item: { productId: id<ProductId>(9), variantId: id<VariantId>(103), productName: "Polo", variantAttributes: {}, quantity: 1 as PositiveInteger } } });
const changeOf = (source: number, seq: number, item: number, from: number, to: number): OrderItemChange => ({ id: id<OrderItemChangeId>(seq + 900), orderId, messageId: id<PendingResolutionId>(source),
  position: 0, seq: seq as ChangeSeq, kind: from ? "quantity_changed" : "added", before: from ? snapshot(item, from) : null, after: snapshot(item, to),
  decision: { kind: "applied" }, quoteId: null, supersededBy: null, reviewId: null, verdict: { kind: "kept", at }, createdAt: at });

test("reads the changes of all choices once, and refuses only the one a later choice moved", async () => {
  // The first two choices are on the same line: the second raised what the first added.
  const changes = [changeOf(11, 1, 3, 0, 1), changeOf(12, 2, 3, 1, 2), changeOf(13, 3, 4, 0, 1)];
  const findResolutionChanges = vi.fn(async () => ok(changes));
  const findLaterChanges = vi.fn(async () => ok(changes.slice(1)));
  const findSellableVariants = vi.fn(async () => ok([{ variantId: id<VariantId>(103), productName: "Line 3", variantAttributes: {}, sku: null, unitPrice: money(10), available: 9, volumePrices: [] }]));
  const loaded = await loadChatPendings([messageId], access, { ...dependencies([]), findChatOrderTarget: async () => ok({ kind: "open", order, productIds: new Map() }),
    findResolutions: async () => ok([added(11), added(12), added(13), added(14, id<OrderId>(2))]), findResolutionChanges, findLaterChanges, findSellableVariants });
  expect(loaded).toMatchObject({ success: true, data: { resolutions: [
    { undo: { kind: "refused", reason: "later_change" } }, { undo: { kind: "available" } }, { undo: { kind: "available" } }, { undo: { kind: "none" } }] } });
  expect(findResolutionChanges.mock.calls).toEqual([[orderId, [id(11), id(12), id(13)]]]);
  expect(findLaterChanges.mock.calls).toEqual([[orderId, 1]]);
  expect(findSellableVariants).toHaveBeenCalledTimes(1);
});

test("reads no changes for the choices of another order", async () => {
  const findResolutionChanges = vi.fn(async () => ok([]));
  const findLaterChanges = vi.fn(async () => ok([]));
  const loaded = await loadChatPendings([messageId], access, { ...dependencies([]), findResolutions: async () => ok([added(14, id<OrderId>(2))]), findResolutionChanges, findLaterChanges });
  expect(loaded).toMatchObject({ success: true, data: { resolutions: [{ undo: { kind: "none" } }] } });
  expect(findResolutionChanges).not.toHaveBeenCalled();
  expect(findLaterChanges).not.toHaveBeenCalled();
});
