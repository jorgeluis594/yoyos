import { describe, expect, test } from "vitest";
import { applyChatActions } from "@core/src/features/orders/domain/chat-order";
import type { AskId } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ContactId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { draftPending, draftUnrecognized, type TransitionEnv } from "@core/src/features/orders/domain/pending-transitions";
import { pendingLife, type ChatPending, type ChatPendingId, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import { catalog, pendingOf, productId, variantOf } from "@core/src/features/orders/domain/chat-reading-fixtures";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { testBranchId } from "@core/tests/support/test-branch";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-12-20T10:00:00Z");
const week = 7 * 86_400_000;
const env = (n: number): TransitionEnv => ({ now, maxItemQuantity: 99, newPendingId: () => id(n) as ChatPendingId, sourceMessageId: id(900) as ChatMessageId, existingQuantity: () => 0 });
const empty: ChatPendings = { pendings: [], readyRemembered: false };

describe("an unrecognized product", () => {
  test("an unrecognized pending has the life and the limit of any other", () => {
    const left = draftUnrecognized(empty, { source: "photo", quantity: null }, env(1));
    expect(left.set.pendings).toMatchObject([{ id: id(1), subject: { kind: "unrecognized", source: "photo", asked: null }, quantity: 1, price: null, order: null, known: {} }]);
    expect(left.outcomes).toEqual([]);
    const facts = { target: { kind: "none" as const }, openedSince: [], closing: "confirmation_or_payment" as const, documentClosedOrderIds: new Set<never>() };
    expect(pendingLife(left.set, facts, new Date(now.getTime() + week - 1), week).alive).toHaveLength(1);
    expect(pendingLife(left.set, facts, new Date(now.getTime() + week), week).ended).toEqual([{ id: id(1), reason: "expired" }]);

    const full: ChatPendings = { pendings: Array.from({ length: 10 }, (_, index) => pendingOf("gorra", { n: index + 1, lastChangedAt: new Date(now.getTime() - 100_000 + index) })), readyRemembered: false };
    const over = draftUnrecognized(full, { source: "text", quantity: 3 }, env(50));
    expect(over.set.pendings).toHaveLength(10);
    expect(over.outcomes).toEqual([{ kind: "pending_ended", pendingId: full.pendings[0]!.id, reason: "limit" }]);
    // And it can be the one the limit ends for a recognized pending.
    const older: ChatPendings = { ...full, pendings: [...draftUnrecognized(empty, { source: "text", quantity: null }, { ...env(60), now: new Date(now.getTime() - 200_000) }).set.pendings, ...full.pendings.slice(1)] };
    const drafted = draftPending(older, { subject: { kind: "variant", productId: id(1) as never }, known: {}, quantity: 1, price: null, problem: "variant_missing", identification: null }, env(70));
    expect(drafted.outcomes).toContainEqual({ kind: "pending_ended", pendingId: id(60), reason: "limit" });
  });

  test("keeps the stated quantity up to 9999", () => {
    const quantityOf = (quantity: number | null) => draftUnrecognized(empty, { source: "text", quantity }, env(1)).set.pendings[0]!.quantity;
    expect([quantityOf(null), quantityOf(0), quantityOf(4), quantityOf(20_000)]).toEqual([1, 1, 4, 9999]);
  });
});

describe("an asked product", () => {
  const unrecognized = draftUnrecognized(empty, { source: "photo", quantity: null }, env(1)).set.pendings[0]!;
  const asked: ChatPending = { ...unrecognized, subject: { kind: "unrecognized", source: "photo", asked: { id: id(2) as AskId, pendingId: unrecognized.id, at: now } } };
  const seed = { number: 1001 as OrderNumber, companyId: id(3) as CompanyId, branchId: testBranchId, sellerId: "seller" as UserId, chatId: id(4) as ChatId, contactId: id(5) as ContactId, buyer: { kind: "none" as const }, messageId: id(6) as ChatMessageId };
  let counter = 100;
  const ids = { newOrderId: () => id(counter++) as OrderId, newItemId: () => id(counter++) as OrderItemId, newPendingId: () => id(counter++) as ChatPendingId };
  const apply = (pendings: ChatPendings, actions: Parameters<typeof applyChatActions>[2]) => {
    const applied = applyChatActions({ kind: "none" }, pendings, actions, ids, now, { maxItemQuantity: 99 as PositiveInteger }, seed, new Map(), { photoMessage: false, replaceable: asked });
    if (!applied.success) throw new Error(applied.error.message);
    return applied.data;
  };

  const fullWithAsked = (askedChangedAt: number): ChatPendings => ({ readyRemembered: false, pendings: [{ ...asked, lastChangedAt: new Date(askedChangedAt) },
    ...Array.from({ length: 9 }, (_, index) => pendingOf("gorra", { n: index + 20, lastChangedAt: new Date(now.getTime() - 100_000 + index) }))] });
  const newPending = (quantity: number): Parameters<typeof applyChatActions>[2] => [{ kind: "draft_pending", draft: { subject: { kind: "variant", productId: productId("polera") }, known: {}, quantity,
    price: null, problem: "variant_missing", identification: null } }];

  test.each([["newest", now.getTime()], ["oldest", now.getTime() - 200_000]])("a new pending takes the place of the asked one, the %s of ten, and no other ends", (_, changedAt) => {
    const full = fullWithAsked(changedAt);
    const applied = apply(full, newPending(1));
    expect(applied.pendings.pendings).toHaveLength(10);
    expect(applied.pendings.pendings.map(({ id: pendingId }) => pendingId)).toEqual(expect.arrayContaining(full.pendings.slice(1).map(({ id: pendingId }) => pendingId)));
    expect(applied.outcomes.map(({ kind }) => kind)).not.toContain("pending_ended");
    expect(applied.answered).toMatchObject({ id: asked.id });
  });

  test("a pending that is not created leaves the asked one", () => {
    const full = fullWithAsked(now.getTime());
    const applied = apply(full, newPending(100));
    expect(applied.outcomes).toMatchObject([{ kind: "quantity_above_limit" }]);
    expect(applied.pendings.pendings).toEqual(full.pendings);
    expect(applied.answered).toBeNull();
  });

  test("completing another pending does not take the place of an asked product", () => {
    const waiting = pendingOf("polera");
    const request = { pendingId: waiting.id, mode: "assign" as const, product: catalog.polera, productId: productId("polera"),
      identification: { method: "text" as const, productId: productId("polera"), confidence: null }, values: [{ name: "Talla", value: "M" }], quantity: null, price: null };
    const applied = apply({ pendings: [waiting, asked], readyRemembered: false }, [{ kind: "advance_pending", request, otherwise: { kind: "report", outcome: { kind: "variant_only" } } }]);
    expect(applied.outcomes).toContainEqual({ kind: "pending_completed", pendingId: waiting.id });
    expect(applied.answered).toBeNull();
    expect(applied.pendings.pendings.map(({ id: pendingId }) => pendingId)).toEqual([asked.id]);
  });

  test("a new product takes its place, joined to the order the message creates", () => {
    const item = variantOf("gorra", {});
    const applied = apply({ pendings: [asked], readyRemembered: false }, [{ kind: "add", item, quantity: 1 as PositiveInteger, mentionedPrice: null,
      identification: { method: "text", productId: productId("gorra"), confidence: null } }]);
    expect(applied.pendings.pendings).toEqual([]);
    expect(applied.answered).toMatchObject({ id: asked.id, lastChangedAt: now, order: { orderId: applied.createdOrder!.id } });
  });
});
