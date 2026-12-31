import { ok } from "@shared/functional";
import { describe, expect, test, vi } from "vitest";
import { undoResolution, type UndoResolutionDependencies } from "@core/src/features/orders/application/undo-resolution";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import type { ChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-10-01T12:00:00Z");
const orderId = id(1) as OrderId;
const pending = { id: id(2), requestId: id(2), subject: { kind: "variant", productId: id(3) }, order: { orderId, attachedAt: now }, lastChangedAt: now } as unknown as ChatPending;

function dependencies(target: ChatOrderTarget, documentClosed: OrderId[]) {
  const saveChatPendings = vi.fn(async () => ok(null));
  const deps = {
    findResolution: async () => ok({ id: id(4), messageId: id(5), undoneAt: null, readyBefore: false, pendingsBefore: [pending], result: { kind: "declined", orderId } }),
    findSourceMessage: async () => ok({ companyId: id(6), chatId: id(7), contactId: id(8) }),
    transaction: async (_company: CompanyId, work: () => Promise<unknown>) => work(),
    lockContact: async () => ok(null),
    findOrderClosing: async () => ok("dispatch" as const),
    findChatOrderTargetForUpdate: async () => ok(target),
    findChatPendingsForUpdate: async () => ok({ pendings: [], readyRemembered: false }),
    findChatMemory: async () => ok({ lastIncomingPhoto: null, lastRequestAt: null }),
    findChatOrdersOpenedSince: async () => ok([]),
    findDocumentClosedOrderIds: async () => ok(new Set(documentClosed)),
    saveChatPendings,
    markResolutionUndone: async () => ok(null),
    clock: () => now,
    pendingTtlMs: 7 * 86_400_000,
  } as unknown as UndoResolutionDependencies;
  return { deps, saveChatPendings };
}
const access = { companyId: id(6) as CompanyId, userId: "seller" as UserId };

describe("undoResolution under the dispatch closing", () => {
  test("undoing a choice is refused when its pending would come back held", async () => {
    const h = dependencies({ kind: "closed", orderId, number: 1 as never }, [orderId]);
    expect(await undoResolution(id(4) as PendingResolutionId, access, h.deps)).toMatchObject({ success: false, error: { code: "UNDO_REFUSED", reason: "order_moved_on" } });
    expect(h.saveChatPendings).not.toHaveBeenCalled();
  });
});
