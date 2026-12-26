import { describe, expect, test } from "vitest";
import { createChat, doubtfulPendingOf, pendingOf, reader, productId as scenarioProductId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import { applyChatActions, changeTargetsOf, chatOrderBuyerCopy, linesToPrice, needsNewChatOrder, priceAppliedLines, productsToPromote, type ChatOrderCatalogItem, type ChatOrderTarget, type ItemTarget, type NewChatOrderSeed, type ReportOutcome, type ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import { buildPendingOrder, orderStateMachine, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ChatPendingId, ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ContactId, MentionedPrice, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantPricing } from "@shared/volume-prices";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { discountLine } from "@core/src/features/orders/domain/order-discounts";
import type { DiscountValue, Promotion } from "@shared/discounts";
import { mentionedPriceNote } from "@shared/mentioned-price";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const at = new Date("2026-10-22T12:00:00Z");
const limits = { maxItemQuantity: 99 as PositiveInteger };
const seed: NewChatOrderSeed = { branchId: testBranchId, number: 1024 as OrderNumber, companyId: id(2) as CompanyId, sellerId: "seller" as UserId, chatId: id(50) as ChatId, contactId: id(60) as ContactId, messageId: id(70) as ChatMessageId, buyer: { kind: "none" } };
let counter = 200;
let pendingCounter = 300;
const ids = { newOrderId: () => id(900) as OrderId, newItemId: () => id(counter++) as OrderItemId, newPendingId: () => id(pendingCounter++) as ChatPendingId };
const noPendings: ChatPendings = { pendings: [], readyRemembered: false };

type Item = ChatOrderCatalogItem;
const poloM: Item = { variantId: id(11) as VariantId, productName: "Polo", variantAttributes: { Talla: "M" }, sku: null, unitPrice: money(35) };
const poloL: Item = { ...poloM, variantId: id(12) as VariantId, variantAttributes: { Talla: "L" } };
const gorra: Item = { variantId: id(13) as VariantId, productName: "Gorra", variantAttributes: {}, sku: null, unitPrice: money(25) };
const productOf = (variantId: VariantId) => ({ [poloM.variantId]: id(21), [poloL.variantId]: id(21), [gorra.variantId]: id(22) })[variantId] as ProductId;
const identification = (item: { variantId: VariantId }) => ({ method: "text" as const, productId: productOf(item.variantId), confidence: 0.9 });

const orderWith = (...lines: [Item, number][]): OrderAggregate => {
  const built = buildPendingOrder({ branchId: testBranchId, number: 1023 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId, sellerId: "seller" as UserId,
    customer: { kind: "general_public" }, createdAt: at,
    items: lines.map(([item, quantity], index) => ({ id: id(100 + index) as OrderItemId, ...item, quantity })) });
  if (!built.success) throw new Error(built.error.message);
  return { ...built.data, chatId: id(50) as ChatId };
};
const open = (...lines: [Item, number][]): ChatOrderTarget => ({ kind: "open", order: orderWith(...lines),
  productIds: new Map(lines.map(([item]) => [item.variantId, productOf(item.variantId)])) });
const closed: ChatOrderTarget = { kind: "closed", orderId: id(1) as OrderId, number: 1023 as OrderNumber };

const add = (item: Item, quantity = 1, mentionedPrice: MentionedPrice | null = null): ResolvedChatAction =>
  ({ kind: "add", item, quantity: quantity as PositiveInteger, mentionedPrice, identification: identification(item) });
const named = (item: Item): ItemTarget => ({ kind: "variant", variantId: item.variantId });
const unnamed: ItemTarget = { kind: "unnamed" };
const run = (target: ChatOrderTarget, ...actions: ResolvedChatAction[]) => {
  const result = applyChatActions(target, noPendings, actions, ids, at, limits, seed);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};
const lines = (order: OrderAggregate | null | undefined) => order?.items.map((item) => [item.productName + (item.variantAttributes["Talla"] ? ` ${item.variantAttributes["Talla"]}` : ""), item.quantity]);
const finalOrder = (result: ReturnType<typeof run>) => result.createdOrder ?? (result.target.kind === "open" ? result.target.order : null);
const kinds = (result: ReturnType<typeof run>) => result.outcomes.map((outcome) => outcome.kind);

describe("chatOrderBuyerCopy", () => {
  test("chatOrderBuyerCopy copies name and phone only when the customer has both", () => {
    expect(chatOrderBuyerCopy({ name: "Carla Ríos", phone: "+51988111222" })).toEqual({ kind: "copy", name: "Carla Ríos", phone: "+51988111222" });
  });

  test("chatOrderBuyerCopy copies nothing for a customer with a name and no phone", () => {
    expect(chatOrderBuyerCopy({ name: "Carla Ríos", phone: null })).toEqual({ kind: "none" });
    expect(chatOrderBuyerCopy({ name: null, phone: "+51988111222" })).toEqual({ kind: "none" });
    expect(chatOrderBuyerCopy({ name: null, phone: null })).toEqual({ kind: "none" });
  });
});

describe("new chat orders", () => {
  const seeded = (buyer: NewChatOrderSeed["buyer"]) => {
    const result = applyChatActions({ kind: "none" }, noPendings, [add(gorra)], ids, at, limits, { ...seed, buyer });
    if (!result.success) throw new Error(result.error.message);
    return result.data.createdOrder;
  };

  test("a new chat order starts with the contact customer's name and phone", () => {
    expect(seeded({ kind: "copy", name: "Carla Ríos", phone: "+51988111222" })?.buyer).toEqual({ contactId: seed.contactId, name: "Carla Ríos", phone: "+51988111222" });
  });

  test("a new chat order after a closed one copies the customer's current name and phone", () => {
    const result = applyChatActions(closed, noPendings, [add(gorra)], ids, at, limits, { ...seed, buyer: { kind: "copy", name: "Carla R. Ríos", phone: "+51988111222" } });
    if (!result.success) throw new Error(result.error.message);
    expect(result.data.createdOrder?.buyer).toMatchObject({ name: "Carla R. Ríos", phone: "+51988111222" });
  });

  test("a chat order whose customer has no phone keeps empty buyer data tied to the contact", () => {
    expect(seeded({ kind: "none" })?.buyer).toEqual({ contactId: seed.contactId, name: null, phone: null });
  });
});

describe("applyChatActions", () => {
  test("adds a new item with the interpreted quantity and the current catalog price", () => {
    const result = run(open([gorra, 1]), add(poloM, 2));
    expect(lines(finalOrder(result))).toEqual([["Gorra", 1], ["Polo M", 2]]);
    expect(finalOrder(result)?.total).toEqual(money(95));
    expect(result.outcomes[0]).toMatchObject({ kind: "added", variantId: poloM.variantId, quantity: 2 });
    expect(result.changes.added.map((item) => item.variantId)).toEqual([poloM.variantId]);
  });

  test("grows the quantity when the variant is already in the open order", () => {
    const result = run(open([poloM, 2]), add(poloM, 3));
    expect(lines(finalOrder(result))).toEqual([["Polo M", 5]]);
    expect(result.changes.updated.map((item) => item.quantity)).toEqual([5]);
    expect(result.changes.added).toEqual([]);
  });

  test("keeps the item and reports quantity above limit when 98 units plus 2 would exceed 99", () => {
    const result = run(open([poloM, 98], [gorra, 1]), add(poloM, 2));
    expect(lines(finalOrder(result))).toEqual([["Polo M", 98], ["Gorra", 1]]);
    expect(result.outcomes).toEqual([{ kind: "quantity_above_limit", productId: id(21), identification: identification(poloM) }]);
    expect(result.changes).toEqual({ added: [], updated: [], removedItemIds: [] });
  });

  test("reports quantity above limit for a request of 1000 units", () => {
    const withOrder = run(open([gorra, 1]), add(poloM, 1000));
    expect(lines(finalOrder(withOrder))).toEqual([["Gorra", 1]]);
    expect(kinds(withOrder)).toEqual(["quantity_above_limit"]);
    const without = run({ kind: "none" }, add(poloM, 1000));
    expect(without.createdOrder).toBeNull();
    expect(kinds(without)).toEqual(["quantity_above_limit"]);
  });

  test("creates a new order and reports a new order after the latest order was paid", () => {
    const result = run(closed, add(gorra), add(poloM, 2));
    expect(result.createdOrder).toMatchObject({ id: id(900), number: 1024, companyId: id(2), sellerId: "seller", chatId: id(50), buyer: { contactId: id(60) } });
    expect(lines(result.createdOrder)).toEqual([["Gorra", 1], ["Polo M", 2]]);
    expect(kinds(result)).toEqual(["new_order_after_closed", "added", "added"]);
    expect(result.outcomes[0]).toEqual({ kind: "new_order_after_closed", orderId: id(900), previousOrderId: id(1) });
    expect(result.target).toMatchObject({ kind: "open", order: { id: id(900) } });
    expect(needsNewChatOrder(closed, noPendings, [add(gorra)], limits)).toBe(true);
  });

  test("creates a new order without a closed-order outcome after the latest order was cancelled", () => {
    for (const target of [{ kind: "cancelled" }, { kind: "none" }] as const) {
      const result = run(target, add(gorra));
      expect(kinds(result)).toEqual(["added"]);
      expect(lines(result.createdOrder)).toEqual([["Gorra", 1]]);
    }
    expect(needsNewChatOrder({ kind: "none" }, noPendings, [{ kind: "remove", target: unnamed, amount: "all" }], limits)).toBe(false);
    expect(needsNewChatOrder({ kind: "none" }, noPendings, [add(poloM, 1000)], limits)).toBe(false);
    expect(needsNewChatOrder(open([gorra, 1]), noPendings, [add(poloM)], limits)).toBe(false);
  });

  test("removes a named item and keeps the others", () => {
    const result = run(open([poloM, 2], [gorra, 1]), { kind: "remove", target: named(gorra), amount: "all" });
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2]]);
    expect(finalOrder(result)?.total).toEqual(money(70));
    expect(result.outcomes).toEqual([{ kind: "removed", variantId: gorra.variantId, namedItem: true }]);
    expect(result.changes.removedItemIds).toEqual([id(101)]);
  });

  test("keeps the only item and reports only item kept when it is removed", () => {
    const result = run(open([gorra, 1]), { kind: "remove", target: unnamed, amount: "all" });
    expect(lines(finalOrder(result))).toEqual([["Gorra", 1]]);
    expect(result.outcomes).toEqual([{ kind: "only_item_kept", orderId: id(1) }]);
    expect(result.changes.removedItemIds).toEqual([]);
  });

  test("lowers the quantity by one for remove one and removes the item at quantity one", () => {
    const lowered = run(open([poloM, 2], [gorra, 1]), { kind: "remove", target: named(poloM), amount: "one" });
    expect(lines(finalOrder(lowered))).toEqual([["Polo M", 1], ["Gorra", 1]]);
    expect(lowered.outcomes).toEqual([{ kind: "quantity_lowered", variantId: poloM.variantId, namedItem: true }]);
    const removed = run(open([poloM, 1], [gorra, 1]), { kind: "remove", target: named(gorra), amount: "one" });
    expect(lines(finalOrder(removed))).toEqual([["Polo M", 1]]);
    expect(kinds(removed)).toEqual(["removed"]);
    expect(kinds(run(open([gorra, 1]), { kind: "remove", target: unnamed, amount: "one" }))).toEqual(["only_item_kept"]);
  });

  test("treats a quantity change to zero as a removal", () => {
    const result = run(open([poloM, 2], [gorra, 1]), { kind: "set_quantity", target: named(poloM), quantity: 0 });
    expect(lines(finalOrder(result))).toEqual([["Gorra", 1]]);
    expect(kinds(result)).toEqual(["removed"]);
    expect(kinds(run(open([gorra, 1]), { kind: "set_quantity", target: unnamed, quantity: 0 }))).toEqual(["only_item_kept"]);
  });

  test("sets the quantity of the only item and reports a quantity above the limit", () => {
    const changed = run(open([poloM, 2]), { kind: "set_quantity", target: unnamed, quantity: 3 });
    expect(lines(finalOrder(changed))).toEqual([["Polo M", 3]]);
    expect(changed.outcomes).toEqual([{ kind: "quantity_changed", variantId: poloM.variantId, quantity: 3, namedItem: false }]);
    const above = run(open([poloM, 2]), { kind: "set_quantity", target: unnamed, quantity: 100 });
    expect(lines(finalOrder(above))).toEqual([["Polo M", 2]]);
    expect(above.outcomes).toEqual([{ kind: "quantity_above_limit", productId: id(21), identification: null }]);
  });

  test("replaces the variant with the same quantity and merges into an existing variant", () => {
    const replaced = run(open([poloM, 2], [gorra, 1]), { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null });
    expect(lines(finalOrder(replaced))).toEqual([["Polo L", 2], ["Gorra", 1]]);
    expect(replaced.outcomes).toEqual([{ kind: "variant_changed", fromVariantId: poloM.variantId, toVariantId: poloL.variantId, namedItem: true }]);
    const merged = run(open([poloM, 2], [poloL, 1]), { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null });
    expect(lines(finalOrder(merged))).toEqual([["Polo L", 3]]);
    const above = run(open([poloM, 60], [poloL, 40]), { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null });
    expect(lines(finalOrder(above))).toEqual([["Polo M", 60], ["Polo L", 40]]);
    expect(kinds(above)).toEqual(["quantity_above_limit"]);
  });

  test("reports the unresolved variant of a change without touching the order", () => {
    const target = open([poloM, 2]);
    const missing = run(target, { kind: "change_variant", target: unnamed, to: { kind: "missing", productId: id(21) as ProductId }, mentionedPrice: null });
    expect(missing.outcomes).toEqual([{ kind: "variant_missing", productId: id(21), identification: null }]);
    const unavailable = run(target, { kind: "change_variant", target: unnamed, to: { kind: "not_available", productId: id(21) as ProductId }, mentionedPrice: null });
    expect(kinds(unavailable)).toEqual(["variant_not_available"]);
    expect(lines(finalOrder(unavailable))).toEqual([["Polo M", 2]]);
  });

  test("applies an unnamed reference only when the order has exactly one item", () => {
    const result = run(open([poloM, 2]), { kind: "remove", target: unnamed, amount: "one" });
    expect(lines(finalOrder(result))).toEqual([["Polo M", 1]]);
    expect(result.outcomes).toEqual([{ kind: "quantity_lowered", variantId: poloM.variantId, namedItem: false }]);
  });

  test("reports an unclear item when an unnamed reference meets two items", () => {
    const result = run(open([poloM, 2], [gorra, 1]), { kind: "set_quantity", target: unnamed, quantity: 3 });
    expect(result.outcomes).toEqual([{ kind: "unclear_item", orderId: id(1), namedItem: false, namedProductId: null }]);
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2], ["Gorra", 1]]);
    const passed = run(open([poloM, 2]), { kind: "remove", target: { kind: "unclear", namedItem: true, namedProductId: id(22) as ProductId }, amount: "all" });
    expect(passed.outcomes).toEqual([{ kind: "unclear_item", orderId: id(1), namedItem: true, namedProductId: id(22) }]);
  });

  test("reports an unclear item when the targeted variant left the order before the lock", () => {
    const result = run(open([poloM, 2]), { kind: "remove", target: named(gorra), amount: "all" });
    expect(result.outcomes).toEqual([{ kind: "unclear_item", orderId: id(1), namedItem: true, namedProductId: null }]);
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2]]);
  });

  test("reports order closed for a removal after checkout was confirmed", () => {
    const result = run(closed, { kind: "remove", target: named(poloM), amount: "all" });
    expect(result.outcomes).toEqual([{ kind: "order_closed", orderId: id(1) }]);
    expect(result.createdOrder).toBeNull();
    expect(kinds(run(closed, { kind: "set_quantity", target: unnamed, quantity: 2 }))).toEqual(["order_closed"]);
  });

  test("resolves item actions against the target before this message created an order, whatever the action order", () => {
    const removal: ResolvedChatAction = { kind: "remove", target: named(poloM), amount: "all" };
    for (const actions of [[add(gorra), removal], [removal, add(gorra)]]) {
      const result = run(closed, ...actions);
      expect(lines(result.createdOrder)).toEqual([["Gorra", 1]]);
      expect(kinds(result).sort()).toEqual(["added", "new_order_after_closed", "order_closed"]);
    }
  });

  test("degrades to an unclear item when the target does not know the product of an item", () => {
    const target = open([poloM, 60], [poloL, 40]);
    const unknown: ChatOrderTarget = target.kind === "open" ? { ...target, productIds: new Map() } : target;
    expect(run(unknown, { kind: "set_quantity", target: named(poloM), quantity: 100 }).outcomes)
      .toEqual([{ kind: "unclear_item", orderId: id(1), namedItem: true, namedProductId: null }]);
    expect(run(unknown, { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null }).outcomes)
      .toEqual([{ kind: "unclear_item", orderId: id(1), namedItem: true, namedProductId: null }]);
  });

  test("fills the order of an unclear item reported by a tool when the chat has an open order", () => {
    const outcome: ReportOutcome = { kind: "unclear_item", orderId: null, namedItem: true, namedProductId: null };
    expect(run(open([poloM, 1]), { kind: "report", outcome }).outcomes).toEqual([{ ...outcome, orderId: id(1) }]);
    expect(run(closed, { kind: "report", outcome }).outcomes).toEqual([outcome]);
  });

  test("reports no open order for a removal when the chat has no order", () => {
    for (const target of [{ kind: "none" }, { kind: "cancelled" }] as const)
      expect(run(target, { kind: "remove", target: { kind: "unclear", namedItem: true, namedProductId: null }, amount: "all" }).outcomes).toEqual([{ kind: "no_open_order" }]);
  });

  test("reports ready only when the open order has at least one item", () => {
    expect(run(open([gorra, 1]), { kind: "ready" }).outcomes).toEqual([{ kind: "ready", orderId: id(1) }]);
    expect(run(closed, { kind: "ready" }).outcomes).toEqual([{ kind: "no_intent" }]);
    expect(run({ kind: "none" }, { kind: "ready" }).outcomes).toEqual([{ kind: "no_intent" }]);
    expect(run({ kind: "cancelled" }, { kind: "ready" }).outcomes).toEqual([{ kind: "no_intent" }]);
  });

  test("keeps the mentioned price on a variant change only when the message states a price", () => {
    const price: MentionedPrice = { amount: money(30), units: 1 };
    const target = open([poloM, 1]);
    const priced = run(target, add(poloM, 1, price));
    expect(finalOrder(priced)?.items[0]?.mentionedPrice).toEqual(price);
    const withPrice = priced.target;
    const dropped = run(withPrice, { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null });
    expect(finalOrder(dropped)?.items[0]?.mentionedPrice).toBeNull();
    const stated = run(withPrice, { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: { amount: money(50), units: 2 } });
    expect(finalOrder(stated)?.items[0]?.mentionedPrice).toEqual({ amount: money(50), units: 2 });
  });

  test("replaces the mentioned price of an item and leaves it when a later message states none", () => {
    const price: MentionedPrice = { amount: money(20), units: 1 };
    const set = run(open([gorra, 1]), { kind: "set_mentioned_price", target: unnamed, price });
    expect(set.outcomes).toEqual([{ kind: "mentioned_price_set", variantId: gorra.variantId }]);
    expect(finalOrder(set)?.items[0]?.mentionedPrice).toEqual(price);
    expect(finalOrder(set)?.total).toEqual(money(25));
    const grown = run(set.target, add(gorra, 1));
    expect(finalOrder(grown)?.items[0]).toMatchObject({ quantity: 2, mentionedPrice: price });
    const replaced = run(set.target, add(gorra, 1, { amount: money(50), units: 3 }));
    expect(finalOrder(replaced)?.items[0]?.mentionedPrice).toEqual({ amount: money(50), units: 3 });
    expect(kinds(run(set.target, { kind: "set_mentioned_price", target: unnamed, price: null }))).toEqual(["no_intent"]);
  });

  test("records the report of a report action in any target state", () => {
    const report: ResolvedChatAction = { kind: "report", outcome: { kind: "unnamed_add" } };
    for (const target of [open([gorra, 1]), closed, { kind: "none" } as const, { kind: "cancelled" } as const])
      expect(run(target, report).outcomes).toEqual([{ kind: "unnamed_add" }]);
  });

  test("applies the other actions of a message after a failed one", () => {
    const miss: ReportOutcome = { kind: "variant_missing", productId: id(22) as ProductId, identification: null };
    const result = run(open([poloM, 1]), add(poloL, 2), { kind: "report", outcome: miss });
    expect(lines(finalOrder(result))).toEqual([["Polo M", 1], ["Polo L", 2]]);
    expect(kinds(result)).toEqual(["added", "variant_missing"]);
  });

  test("never leaves an order without items", () => {
    const target = open([poloM, 1], [gorra, 1]);
    const result = run(target, { kind: "remove", target: named(poloM), amount: "all" }, { kind: "remove", target: named(gorra), amount: "all" },
      { kind: "set_quantity", target: unnamed, quantity: 0 });
    expect(finalOrder(result)?.items.length).toBe(1);
    expect(kinds(result)).toEqual(["removed", "only_item_kept", "only_item_kept"]);
  });

  test("rejects an empty list of actions and an invalid new order seed", () => {
    expect(applyChatActions(open([gorra, 1]), noPendings, [], ids, at, limits, seed)).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
    expect(applyChatActions({ kind: "none" }, noPendings, [add(gorra)], ids, at, limits, { ...seed, number: 0 as OrderNumber })).toMatchObject({ success: false });
  });
});

describe("applyChatActions with chat pendings", () => {
  const { add, complete, say } = reader;
  const ref = (n: number): string => `I${n}`;
  const withPolo = () => createChat({ items: [["polo", { Talla: "M", Color: "Negro" }, 2]] });

  test("increases the item quantity by the stated units for «uno más» and sets it for «que sean»", () => {
    const chat = withPolo();
    chat.say(say({ kind: "change_quantity", item: { kind: "ref", ref: ref(1) }, mode: "increase", quantity: 1 }));
    expect(chat.items()).toEqual(["Polo básico · M · Negro · ×3"]);
    chat.say(say({ kind: "change_quantity", item: { kind: "unnamed" }, mode: "set", quantity: 5 }));
    expect(chat.items()).toEqual(["Polo básico · M · Negro · ×5"]);
  });

  test("reports quantity above limit when «uno más» would pass 99", () => {
    const chat = createChat({ items: [["polo", { Talla: "M", Color: "Negro" }, 99]] });
    expect(chat.say(say({ kind: "change_quantity", item: { kind: "unnamed" }, mode: "increase", quantity: 1 })).kinds).toEqual(["quantity_above_limit"]);
  });

  test("creates the chat order when a pending completes without an open order", () => {
    const pendings = { pendings: [pendingOf("polo")], readyRemembered: false };
    const chat = createChat({ pendings: pendings.pendings });
    const actions = chat.say(say(complete(1, { Talla: "M", Color: "Negro" }))).actions;
    expect(chat.order).not.toBeNull();
    expect(chat.items()).toEqual(["Polo básico · M · Negro · ×1"]);
    expect(needsNewChatOrder({ kind: "none" }, pendings, actions, limits)).toBe(true);
    expect(needsNewChatOrder({ kind: "none" }, pendings, [{ kind: "decline_pending", pendingId: pendings.pendings[0]!.id }], limits)).toBe(false);
  });

  test("adds a completed pending to the chat's open order", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo")] });
    chat.say(say(complete(1, { Talla: "M", Color: "Negro" })));
    expect(chat.items()).toEqual(["Gorra trucker · Negro · ×1", "Polo básico · M · Negro · ×1"]);
  });

  test("remembers ready when ready leaves a pending and reports ready with pendings", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo"), doubtfulPendingOf(["gorra", "polera"], 2)] });
    const said = chat.say(say(reader.ready));
    expect(said.outcomes).toEqual([{ kind: "ready_with_pendings", orderId: chat.order?.id, productIds: [scenarioProductId("polo")], unnamed: 1 }]);
    expect(chat.pendings.readyRemembered).toBe(true);
  });

  test("reports ready when a later message completes the last pending after a remembered ready", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo")], readyRemembered: true });
    expect(chat.say(say(complete(1, { Talla: "M", Color: "Negro" }))).kinds).toEqual(["pending_completed", "added", "ready"]);
    expect(chat.pendings.readyRemembered).toBe(false);
  });

  test("reports ready for «quita la gorra y listo»", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1], ["polo", { Talla: "M", Color: "Negro" }, 1]] });
    expect(chat.say(say({ kind: "remove", item: { kind: "ref", ref: ref(1) }, amount: "all" }, reader.ready)).kinds).toEqual(["removed", "ready"]);
  });

  test("reports variant missing and remembers ready for a photo captioned «eso nomás, listo» whose product has variants", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]] });
    const photo = { shown: [["polo"]] } as const;
    expect(chat.say(say(add({ product: "polo" }), reader.ready), photo).kinds).toEqual(["pending_created", "variant_missing", "ready_with_pendings"]);
    expect(chat.pendings.readyRemembered).toBe(true);
    expect(chat.say(say(complete(1, { Talla: "M", Color: "Negro" }))).kinds).toEqual(["pending_completed", "added", "ready"]);
  });

  test("reports ready when the buyer declines the last pending with items left after a remembered ready", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo")], readyRemembered: true });
    expect(chat.say(say(reader.decline(1))).kinds).toEqual(["pending_ended", "ready"]);
  });

  test("sends nothing when the buyer declines the last pending with no items after a remembered ready", () => {
    const chat = createChat({ pendings: [pendingOf("polo")], readyRemembered: true });
    expect(chat.say(say(reader.decline(1))).kinds).toEqual(["pending_ended"]);
    expect(chat.pendings).toEqual({ pendings: [], readyRemembered: false });
  });

  test("drops the remembered ready when a later message adds a new item", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo")], readyRemembered: true });
    expect(chat.say(say(add({ product: "gorra", attributes: { Color: "Rojo" } }))).kinds).toEqual(["added"]);
    expect(chat.pendings.readyRemembered).toBe(false);
    expect(chat.say(say(complete(1, { Talla: "M", Color: "Negro" }))).kinds).toEqual(["pending_completed", "added"]);
  });

  test("keeps the remembered ready when a later message completes a pending that is not the last", () => {
    const chat = createChat({ items: [["gorra", { Color: "Negro" }, 1]], pendings: [pendingOf("polo", { n: 1 }), pendingOf("polera", { n: 2 })], readyRemembered: true });
    expect(chat.say(say(complete(1, { Talla: "M", Color: "Negro" }))).kinds).toEqual(["pending_completed", "added"]);
    expect(chat.pendings.readyRemembered).toBe(true);
  });

  test("reports no intent for ready with no items and no pending", () => {
    expect(createChat().say(say(reader.ready)).kinds).toEqual(["no_intent"]);
  });

  test("applies the passing actions of a message when one fails a check", () => {
    const chat = createChat();
    const said = chat.say(say(add({ product: "gorra", attributes: { Color: "Rojo" } }), { kind: "remove", item: { kind: "ref", ref: "I9" }, amount: "all" }));
    expect(said.kinds).toEqual(["added", "no_open_order"]);
    expect(chat.items()).toEqual(["Gorra trucker · Rojo · ×1"]);
  });

  test("resolves item actions against the order as it was before the message", () => {
    const chat = createChat();
    chat.say(say(add({ product: "gorra", attributes: { Color: "Rojo" } }), { kind: "remove", item: { kind: "unnamed" }, amount: "all" }));
    expect(chat.items()).toEqual(["Gorra trucker · Rojo · ×1"]);
  });
});

describe("applyChatActions: lowering quantities", () => {
  const lower = (target: ChatOrderTarget, quantity: number) => run(target, { kind: "lower_quantity", target: named(poloM), quantity: quantity as PositiveInteger });

  test("lowering an item by N leaves the rest and reports quantity_lowered", () => {
    const result = lower(open([poloM, 3], [gorra, 1]), 1);
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2], ["Gorra", 1]]);
    expect(result.outcomes).toEqual([{ kind: "quantity_lowered", variantId: poloM.variantId, namedItem: true }]);
  });

  test("lowering an item to exactly zero removes it", () => {
    const result = lower(open([poloM, 3], [gorra, 1]), 3);
    expect(lines(finalOrder(result))).toEqual([["Gorra", 1]]);
    expect(result.outcomes).toEqual([{ kind: "removed", variantId: poloM.variantId, namedItem: true }]);
  });

  test("lowering the only item to exactly zero keeps it and reports only_item_kept", () => {
    const result = lower(open([poloM, 2]), 2);
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2]]);
    expect(result.outcomes).toEqual([{ kind: "only_item_kept", orderId: id(1) }]);
  });

  test("lowering an item by more than it has changes nothing and reports quantity_below_zero", () => {
    const result = lower(open([poloM, 2], [gorra, 1]), 5);
    expect(lines(finalOrder(result))).toEqual([["Polo M", 2], ["Gorra", 1]]);
    expect(result.outcomes).toEqual([{ kind: "invalid_action", orderId: id(1), reason: "quantity_below_zero" }]);
  });

  test("lowering with no open order reports the closed order or no order", () => {
    expect(lower(closed, 1).outcomes).toEqual([{ kind: "order_closed", orderId: id(1) }]);
    expect(lower({ kind: "none" }, 1).outcomes).toEqual([{ kind: "no_open_order" }]);
  });
});

describe("applyChatActions: fallbacks of quantity changes", () => {
  const unnamedAdd: ResolvedChatAction = { kind: "report", outcome: { kind: "unnamed_add" } };
  const setPhoto = (expectedQuantity: number, orderId = id(1)): ResolvedChatAction =>
    ({ kind: "set_photo_item_quantity", orderId: orderId as OrderId, variantId: poloM.variantId, expectedQuantity: expectedQuantity as PositiveInteger, quantity: 5, otherwise: unnamedAdd });

  test("a pending quantity change on a pending that ended applies its fallback", () => {
    const result = run(open([gorra, 1]), { kind: "change_pending_quantity", pendingId: id(999) as ChatPendingId, mode: "set", quantity: 3, otherwise: unnamedAdd });
    expect(result.outcomes).toEqual([{ kind: "unnamed_add" }]);
  });

  test("a set on the remembered item sets it when the order and quantity are the ones remembered", () => {
    const result = run(open([poloM, 2]), setPhoto(2));
    expect(lines(finalOrder(result))).toEqual([["Polo M", 5]]);
    expect(result.outcomes).toMatchObject([{ kind: "quantity_changed", quantity: 5 }]);
  });

  test("a set on the remembered item applies its fallback when the item's quantity changed or its order closed under the lock", () => {
    const changed = run(open([poloM, 3]), setPhoto(2));
    expect(lines(finalOrder(changed))).toEqual([["Polo M", 3]]);
    expect(changed.outcomes).toEqual([{ kind: "unnamed_add" }]);
    expect(run(closed, setPhoto(2)).outcomes).toEqual([{ kind: "unnamed_add" }]);
    expect(run(open([poloM, 2]), setPhoto(2, id(77))).outcomes).toEqual([{ kind: "unnamed_add" }]);
  });

  test("a set on the remembered item whose item an earlier action of the same message changed applies its fallback", () => {
    const result = run(open([poloM, 2]), { kind: "increase_quantity", target: named(poloM), quantity: 1 as PositiveInteger }, setPhoto(2));
    expect(lines(finalOrder(result))).toEqual([["Polo M", 3]]);
    expect(result.outcomes.map((outcome) => outcome.kind)).toEqual(["quantity_changed", "unnamed_add"]);
  });

});

describe("applyChatActions: payment requests", () => {
  const payment: ResolvedChatAction = { kind: "report", outcome: { kind: "payment_requested", order: { kind: "none" }, productIds: [], unnamed: 0 } };

  test("a payment request with an open order records the order it went to", () => {
    expect(run(open([gorra, 1]), payment).outcomes).toEqual([{ kind: "payment_requested", order: { kind: "open", orderId: id(1) }, productIds: [], unnamed: 0 }]);
  });

  test("a payment request that also creates a new order after a closed one records the new order", () => {
    const result = run(closed, add(gorra), payment);
    expect(result.outcomes).toContainEqual({ kind: "payment_requested", order: { kind: "open", orderId: id(900) }, productIds: [], unnamed: 0 });
  });

  test("a payment request after a closed order records the closed order", () => {
    expect(run(closed, payment).outcomes).toEqual([{ kind: "payment_requested", order: { kind: "closed", orderId: id(1) }, productIds: [], unnamed: 0 }]);
  });

  test("a payment request with no order records none", () => {
    expect(run({ kind: "none" }, payment).outcomes).toEqual([{ kind: "payment_requested", order: { kind: "none" }, productIds: [], unnamed: 0 }]);
    expect(run({ kind: "cancelled" }, payment).outcomes).toEqual([{ kind: "payment_requested", order: { kind: "none" }, productIds: [], unnamed: 0 }]);
  });

  test("a payment request changes no payment of the order", () => {
    const target = open([gorra, 1]);
    const result = run(target, payment);
    expect(finalOrder(result)?.payments).toEqual((target as { order: OrderAggregate }).order.payments);
  });
});

describe("pricing the lines a message touched", () => {
  /** Polo M sells at 10.00 with 8.00 from 10 units (the reading says 35.00 and is never used); polo L and the cap have no tiers. */
  const pricing = (...entries: [Item, VariantPricing][]): ReadonlyMap<VariantId, VariantPricing> => new Map(entries.map(([item, value]) => [item.variantId, value]));
  const tiered: VariantPricing = { salePrice: money(10), volumePrices: [{ minQuantity: 10, unitPrice: money(8) }] };
  const flat = (amount: number): VariantPricing => ({ salePrice: money(amount), volumePrices: [] });
  const newItemId = () => id(counter++) as OrderItemId;
  const priced = (target: ChatOrderTarget, actions: ResolvedChatAction[], read: ReadonlyMap<VariantId, VariantPricing>) => {
    const applied = run(target, ...actions);
    const result = priceAppliedLines(target, applied, read, newItemId);
    if (!result.success) throw new Error(result.error.message);
    return { repricedLines: result.data.repricedLines, applied: result.data.applied, order: finalOrder(result.data.applied) };
  };
  const unitPrices = (order: OrderAggregate | null) => order?.items.map((item) => [item.quantity, item.unitPrice.amount, item.subtotal.amount]);

  test("linesToPrice lists added lines, quantity-changed lines and every line of a created order, and not a mentioned-price-only change", () => {
    const added = run(open([gorra, 1]), add(poloM, 2));
    expect(linesToPrice(open([gorra, 1]), added)).toEqual([poloM.variantId]);
    const raised = run(open([poloM, 2], [gorra, 1]), { kind: "increase_quantity", target: named(poloM), quantity: 1 as PositiveInteger });
    expect(linesToPrice(open([poloM, 2], [gorra, 1]), raised)).toEqual([poloM.variantId]);
    const created = run({ kind: "none" }, add(poloM, 2), add(gorra, 1));
    expect(linesToPrice({ kind: "none" }, created)).toEqual([poloM.variantId, gorra.variantId]);
    const mentioned = run(open([poloM, 2]), { kind: "set_mentioned_price", target: named(poloM), price: { amount: { amount: 7, currency: "PEN" }, units: 1 } as unknown as MentionedPrice });
    expect(linesToPrice(open([poloM, 2]), mentioned)).toEqual([]);
    expect(linesToPrice(open([poloM, 2]), run(open([poloM, 2]), { kind: "report", outcome: { kind: "no_intent" } }))).toEqual([]);
  });

  test("a chat item of 12 is priced at the tier with the sale price of the pricing read, not the reading's", () => {
    const result = priced({ kind: "none" }, [add(poloM, 12)], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[12, 8, 96]]);
    expect(result.order?.total).toEqual(money(96));
    const belowTier = priced({ kind: "none" }, [add(poloM, 9)], pricing([poloM, tiered]));
    expect(unitPrices(belowTier.order)).toEqual([[9, 10, 90]]);
    expect(result.repricedLines).toBe(1);
    expect(belowTier.repricedLines).toBe(0);
  });

  test("raising an item by message to 10 takes the tier price", () => {
    const result = priced(open([poloM, 3], [gorra, 1]), [{ kind: "set_quantity", target: named(poloM), quantity: 10 }], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[10, 8, 80], [1, 25, 25]]);
    expect(result.order?.total).toEqual(money(105));
    expect(result.applied.changes.updated.map(({ unitPrice, quantity }) => [quantity, unitPrice.amount])).toEqual([[10, 8]]);
  });

  test("returns repriced changes so message snapshots carry the charged price", () => {
    const result = priced(open([poloM, 3]), [{ kind: "set_quantity", target: named(poloM), quantity: 10 }], pricing([poloM, tiered]));
    expect(result.applied.changes.updated.map(({ unitPrice, subtotal }) => [unitPrice.amount, subtotal.amount])).toEqual([[8, 80]]);
    expect(result.applied.target.kind === "open" ? result.applied.target.order.items[0]?.unitPrice : null).toEqual(money(8));
  });

  test("a variant change keeps the quantity and resolves the new variant's price", () => {
    const result = priced(open([poloL, 12]), [{ kind: "change_variant", target: named(poloL), to: { kind: "resolved", item: poloM }, mentionedPrice: null }], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[12, 8, 96]]);
  });

  test("an item merged into an existing one resolves with the summed quantity", () => {
    const result = priced(open([poloM, 7]), [add(poloM, 5)], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[12, 8, 96]]);
  });

  test("a lowered kept line of a variant with tiers takes the sale price, and one without a pricing entry keeps its price", () => {
    const stored = open([poloM, 12]);
    const lowered = priced(stored, [{ kind: "set_quantity", target: named(poloM), quantity: 5 }], pricing([poloM, tiered]));
    expect(unitPrices(lowered.order)).toEqual([[5, 10, 50]]);
    const unknown = priced(stored, [{ kind: "set_quantity", target: named(poloM), quantity: 5 }], pricing());
    expect(unitPrices(unknown.order)).toEqual([[5, 35, 175]]);
  });

  test("a line of a variant without tiers keeps its stored price when its quantity changes", () => {
    const result = priced(open([gorra, 2]), [add(gorra, 1)], pricing([gorra, flat(25)]));
    expect(unitPrices(result.order)).toEqual([[3, 25, 75]]);
    expect(result.repricedLines).toBe(0);
  });

  test("an advance_pending whose pending is gone falls back to an add of 12 at the tier price", () => {
    const gone = { kind: "advance_pending", request: { pendingId: id(999) as ChatPendingId }, otherwise: add(poloM, 12) } as unknown as ResolvedChatAction;
    const result = priced(open([gorra, 1]), [gone], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[1, 25, 25], [12, 8, 96]]);
  });

  test("a set_photo_item_quantity fallback to set_quantity 10 reprices the line", () => {
    const fallback: ResolvedChatAction = { kind: "set_photo_item_quantity", orderId: id(77) as OrderId, variantId: poloM.variantId, expectedQuantity: 2 as PositiveInteger, quantity: 5,
      otherwise: { kind: "set_quantity", target: named(poloM), quantity: 10 } };
    const result = priced(open([poloM, 2]), [fallback], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[10, 8, 80]]);
  });

  test("a new line without a pricing entry is VARIANT_NOT_FOUND", () => {
    const applied = run(open([gorra, 1]), add(poloM, 12));
    expect(priceAppliedLines(open([gorra, 1]), applied, pricing(), newItemId)).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", variantId: poloM.variantId } });
  });

  test("the mentioned price stays a note and never sets the unit price", () => {
    const mentioned = { amount: money(7), units: 1 } as unknown as MentionedPrice;
    const result = priced({ kind: "none" }, [add(poloM, 12, mentioned)], pricing([poloM, tiered]));
    expect(unitPrices(result.order)).toEqual([[12, 8, 96]]);
    expect(result.order?.items[0]?.mentionedPrice).toEqual(mentioned);
  });
});

describe("promotions and kept discounts in chat orders", () => {
  const promotion = (percent: number, n = 71): Promotion => ({ id: id(n), name: `Menos ${percent}`, value: { kind: "percent", percent } });
  const percentOff = (percent: number): DiscountValue => ({ kind: "percent", percent });
  const amountOff = (amount: number): DiscountValue => ({ kind: "amount", amount: money(amount) });
  const tiered: VariantPricing = { salePrice: money(10), volumePrices: [{ minQuantity: 10, unitPrice: money(8) }] };
  const flat = (amount: number): VariantPricing => ({ salePrice: money(amount), volumePrices: [] });
  const newItemId = () => id(counter++) as OrderItemId;

  type Stored = Readonly<{ item: Item; quantity: number; regular: number; promotion?: Promotion; manual?: DiscountValue }>;
  /** An open order whose lines already hold these discounts, charged as the engine prices them. */
  const discounted = (...stored: Stored[]): ChatOrderTarget => {
    const base = open(...stored.map(({ item, quantity, regular }): [Item, number] => [{ ...item, unitPrice: money(regular) }, quantity]));
    if (base.kind !== "open") throw new Error("Expected an open order");
    const lines = base.order.items.map((line, index) => {
      const { promotion: applied, manual, regular } = stored[index]!;
      if (!applied && !manual) return line;
      const priced = discountLine(line, { regular: money(regular), promotions: applied ? [applied] : [], author: { userId: "seller", name: "Seller" },
        request: manual ? { value: manual, reason: null } : undefined });
      if (!priced.success) throw new Error(priced.error.message);
      // A promotion that does not apply at this price is stored all the same.
      return applied && !priced.data.discounts ? { ...line, discounts: { regularUnitPrice: money(regular), promotion: applied, manual: null, orderShare: money(0) } } : priced.data;
    });
    const rebuilt = orderStateMachine.appendItems({ ...base.order, items: lines as unknown as OrderAggregate["items"] }, [], newItemId);
    if (!rebuilt.success) throw new Error(rebuilt.error.message);
    return { ...base, order: rebuilt.data };
  };

  const priced = (target: ChatOrderTarget, actions: ResolvedChatAction[], read: ReadonlyMap<VariantId, VariantPricing>, active = new Map<ProductId, readonly Promotion[]>()) => {
    const applied = applyChatActions(target, noPendings, actions, ids, at, limits, seed, read);
    if (!applied.success) throw new Error(applied.error.message);
    const result = priceAppliedLines(target, applied.data, read, newItemId, active);
    if (!result.success) throw new Error(result.error.message);
    return finalOrder(result.data.applied)!;
  };
  const read = (...entries: [Item, VariantPricing][]) => new Map(entries.map(([item, value]) => [item.variantId, value]));
  const lower: ResolvedChatAction = { kind: "set_quantity", target: named(poloM), quantity: 1 };

  test.each([
    { name: "a promotion", stored: { promotion: promotion(10) }, unitPrice: 9, promotionId: id(71) },
    { name: "a manual discount", stored: { manual: percentOff(20) }, unitPrice: 8, promotionId: undefined },
    { name: "a stored promotion that does not apply", stored: { promotion: { id: id(72), name: "Menos 9", value: amountOff(9) } }, unitPrice: 1, promotionId: id(72) },
  ])("a message that lowers a discounted line out of its price by quantity is applied, with $name", ({ stored, unitPrice, promotionId }) => {
    const order = priced(discounted({ item: poloM, quantity: 10, regular: 8, ...stored }), [lower], read([poloM, tiered]));
    expect(order.items[0]).toMatchObject({ quantity: 1, unitPrice: money(unitPrice), discounts: { regularUnitPrice: money(10) } });
    expect(order.items[0]?.discounts?.promotion?.id).toBe(promotionId);
  });

  test("a variant change takes the price of the resulting quantity before choosing the manual discount, and keeps the discounts", () => {
    // At the sale price of 10.00, 1.00 off and 15 % take off 1.00 and 1.50; at the tier of 8.00 they take 1.00 and 1.20.
    const target = discounted({ item: poloL, quantity: 1, regular: 10, manual: amountOff(1) }, { item: poloM, quantity: 9, regular: 10, manual: percentOff(15) });
    const order = priced(target, [{ kind: "change_variant", target: named(poloL), to: { kind: "resolved", item: { ...poloM, unitPrice: money(10) } }, mentionedPrice: null }], read([poloM, tiered]));
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ quantity: 10, unitPrice: money(6.8), discounts: { regularUnitPrice: money(8), manual: { value: percentOff(15) } } });
  });

  test("two lines that a message turns into one keep the largest manual discount for all the units, also when only one had it", () => {
    const target = discounted({ item: poloM, quantity: 1, regular: 50, manual: percentOff(30) }, { item: poloL, quantity: 10, regular: 50 });
    const order = priced(target, [{ kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null }], read([poloL, flat(50)]));
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ variantId: poloL.variantId, quantity: 11, unitPrice: money(35), discounts: { manual: { value: percentOff(30) } } });
  });

  test("another size of a product already in the order keeps its promotion and never takes the active one", () => {
    const target = discounted({ item: poloM, quantity: 1, regular: 50, promotion: promotion(10) });
    const to = { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null } as const;
    const active = new Map([[productOf(poloL.variantId), [promotion(50, 73)]]]);
    expect(priced(target, [to], read([poloL, flat(60)]), active).items[0]).toMatchObject({ unitPrice: money(54), discounts: { promotion: { id: id(71) } } });
    expect(priced(target, [add(poloL)], read([poloL, flat(60)]), active).items[1]).toMatchObject({ unitPrice: money(54), discounts: { promotion: { id: id(71) } } });
    const plain = discounted({ item: poloM, quantity: 1, regular: 50 });
    expect(priced(plain, [add(poloL)], read([poloL, flat(60)]), active).items[1]).not.toHaveProperty("discounts");
  });

  test("a new chat order and a new product in an open one take the active promotion", () => {
    const active = new Map([[productOf(gorra.variantId), [promotion(20)]]]);
    expect(priced({ kind: "none" }, [add(gorra)], read([gorra, flat(50)]), active).items[0]).toMatchObject({ unitPrice: money(40), discounts: { regularUnitPrice: money(50) } });
    expect(priced(open([poloM, 1]), [add(gorra)], read([gorra, flat(50)]), active).items[1]).toMatchObject({ unitPrice: money(40) });
  });

  test("the mentioned price note disappears when the promotion already gives that price", () => {
    const mentioned = { amount: money(40), units: 1 } as unknown as MentionedPrice;
    const active = new Map([[productOf(gorra.variantId), [promotion(20)]]]);
    const withPromotion = priced({ kind: "none" }, [add(gorra, 1, mentioned)], read([gorra, flat(50)]), active);
    expect(mentionedPriceNote({ unitPrice: withPromotion.items[0]!.unitPrice, mentionedPrice: withPromotion.items[0]!.mentionedPrice ?? null })).toBeNull();
    expect(mentionedPriceNote({ unitPrice: money(50), mentionedPrice: priced({ kind: "none" }, [add(gorra, 1, mentioned)], read([gorra, flat(50)])).items[0]!.mentionedPrice ?? null })).toEqual({ amount: 40, units: 1 });
  });

  test("only the products new to the order need their active promotions", () => {
    const target = open([poloM, 1]);
    const applied = run(target, add(poloL), add(gorra));
    expect(productsToPromote(target, applied)).toEqual([productOf(gorra.variantId)]);
  });

  test("the pricing of the variants a message changes to is read before applying, also behind a fallback", () => {
    const change: ResolvedChatAction = { kind: "change_variant", target: named(poloM), to: { kind: "resolved", item: poloL }, mentionedPrice: null };
    const fallback: ResolvedChatAction = { kind: "set_photo_item_quantity", orderId: id(1) as OrderId, variantId: poloM.variantId, expectedQuantity: 1 as PositiveInteger, quantity: 2, otherwise: change };
    expect(changeTargetsOf([add(gorra), fallback, change])).toEqual([poloL.variantId]);
  });

  /** `target` with 5.00 off the whole order, so every line holds its share. */
  const withFiveOff = (target: ChatOrderTarget): ChatOrderTarget => {
    if (target.kind !== "open") throw new Error("Expected an open order");
    const given = { value: amountOff(5), reason: null, givenBy: { userId: "seller", name: "Seller" }, amount: money(0) };
    const rebuilt = orderStateMachine.appendItems({ ...target.order, discounts: { order: given, freeDelivery: null } }, [], newItemId);
    if (!rebuilt.success) throw new Error(rebuilt.error.message);
    return { ...target, order: rebuilt.data };
  };

  test("a new product in an order with an order discount takes the active promotion", () => {
    const target = withFiveOff(open([poloM, 1]));
    expect(productsToPromote(target, run(target, add(gorra)))).toEqual([productOf(gorra.variantId)]);
    const active = new Map([[productOf(gorra.variantId), [promotion(20)]]]);
    expect(priced(target, [add(gorra)], read([gorra, flat(50)]), active).items[1]).toMatchObject({ unitPrice: money(40), discounts: { promotion: { id: id(71) } } });
  });

  test("with an order discount, another size takes the stored promotion and a line without one never takes the active one", () => {
    const stored = withFiveOff(discounted({ item: poloM, quantity: 1, regular: 50, promotion: promotion(10) }));
    expect(priced(stored, [add(poloL)], read([poloL, flat(60)])).items[1]).toMatchObject({ unitPrice: money(54), discounts: { promotion: { id: id(71) } } });
    const plain = withFiveOff(open([poloM, 1]));
    const active = new Map([[productOf(poloM.variantId), [promotion(50, 73)]]]);
    const raised = priced(plain, [{ kind: "set_quantity", target: named(poloM), quantity: 2 }], read([poloM, flat(50)]), active);
    expect(raised.items[0]).toMatchObject({ quantity: 2, unitPrice: money(35), discounts: { promotion: null } });
  });

  test.each([
    { name: "a 10 % promotion", stored: { promotion: promotion(10) }, unitPrice: 45 },
    { name: "a 20 % manual discount", stored: { manual: percentOff(20) }, unitPrice: 40 },
  ])("a quantity raised by message takes $name once, from the regular price", ({ stored, unitPrice }) => {
    const target = discounted({ item: poloM, quantity: 1, regular: 50, ...stored });
    const order = priced(target, [{ kind: "set_quantity", target: named(poloM), quantity: 3 }], read([poloM, flat(50)]));
    expect(order.items[0]).toMatchObject({ quantity: 3, unitPrice: money(unitPrice), discounts: { regularUnitPrice: money(50) } });
  });
});
