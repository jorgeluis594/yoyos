import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { doubtfulPendingOf, productId } from "@core/src/features/orders/domain/chat-reading-fixtures";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { loadChatPendings, type LoadChatPendingsDependencies } from "@core/src/features/orders/application/load-chat-pendings";
import type { CompanyId, UserId } from "@core/src/features/orders/domain/order";

const at = new Date("2026-12-26T12:00:00Z");
const access = { companyId: "company" as CompanyId, userId: "seller" as UserId };
const pending = { ...doubtfulPendingOf(["polo", "gorra"]), lastChangedAt: at, order: null };
const messageId = pending.sourceMessageId as ChatMessageId;
const names = new Map([[productId("polo"), { name: "Polo básico", attributeNames: [] }], [productId("gorra"), { name: "Gorra", attributeNames: [] }]]);

function dependencies(offered: readonly string[]): LoadChatPendingsDependencies<{ id: string }> {
  return {
    inSnapshot: (work) => work(),
    findMessageChats: async () => ok(new Map([[messageId, "chat" as ChatId]])),
    findChatOrderTarget: async () => ok({ kind: "none" }),
    findChatPendings: async () => ok({ pendings: [pending], readyRemembered: false }),
    findChatOrdersOpenedSince: async () => ok([]),
    findResolutions: async () => ok([]),
    findUnverdictedChanges: async () => ok({ lastSeq: 0 }),
    findMessageChanges: async () => ok(null),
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
