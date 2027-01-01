import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { resolvePending, type ResolvePendingDependencies, type ResolvePendingInput } from "@core/src/features/orders/application/resolve-pending";
import type { ChatPending, ChatPendingId, ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { paidOrder } from "@core/src/features/orders/domain/paid-order.fixture";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = new Date("2026-10-01T12:00:00Z");
const access = { companyId: id(2) as CompanyId, userId: "seller" as UserId };
const order = paidOrder();
const target: ChatOrderTarget = { kind: "open", order, productIds: new Map() };
const pendingOf = (n: number, orderId: OrderId) => ({ id: id(n) as ChatPendingId, requestId: id(n), sourceMessageId: id(5), doubt: null, acknowledgedAt: null, known: {}, quantity: 1,
  subject: { kind: "variant", productId: id(20) }, order: { orderId, attachedAt: now }, lastChangedAt: now }) as unknown as ChatPending;
const alive = pendingOf(30, order.id);
const other = { ...pendingOf(32, order.id), subject: { kind: "variant", productId: id(21) } } as ChatPending;
// Its order is closed by a boleta, so it is held while the other one is answered.
const held = pendingOf(31, id(90) as OrderId);

function dependencies(pendings: readonly ChatPending[]) {
  const saveChatPendings = vi.fn<ResolvePendingDependencies["saveChatPendings"]>(async () => ok(null));
  const deps = {
    findSourceMessage: async () => ok({ companyId: access.companyId, chatId: order.chatId, contactId: id(8) }),
    findOfferedVariants: async () => ok([{ variantId: id(40), productId: id(20), productName: "Gorra", variantAttributes: {}, sku: null, unitPrice: { amount: 25, currency: "PEN" } }]),
    transaction: async (_company: CompanyId, work: () => Promise<unknown>) => work(),
    lockContact: async () => ok(null),
    findOrderClosing: async () => ok("dispatch" as const),
    findDocumentClosedOrderIds: async () => ok(new Set([id(90)])),
    findChatOrderTargetForUpdate: async () => ok(target),
    findChatPendingsForUpdate: async () => ok<ChatPendings>({ pendings, readyRemembered: true }),
    findChatMemory: async () => ok({ lastIncomingPhoto: null, lastRequestAt: null }),
    findChatOrdersOpenedSince: async () => ok([]),
    findResolution: async () => ok(null),
    findVariantPricing: async () => ok(new Map([[id(40), { salePrice: { amount: 25, currency: "PEN" }, volumePrices: [] }]])),
    activePromotions: async () => ok(new Map()),
    saveItemChanges: async () => ok(null),
    insertResolution: async () => ok(null),
    findUnverdictedChanges: async () => ok({ open: [], lastSeq: 0 }),
    findNextChangePosition: async () => ok(0),
    saveResolutionChanges: async () => ok(null),
    recordCaseResolution: async () => ok(null),
    saveChatPendings,
    newItemId: () => id(50),
    newChangeId: () => id(51),
    newOrderId: () => id(52),
    newPendingId: () => id(53),
    clock: () => now,
    pendingTtlMs: 7 * 86_400_000,
    attachOrder: async () => ok({ attached: false, captureWithoutOrder: false }),
  } as unknown as ResolvePendingDependencies;
  return { deps, saveChatPendings };
}

const choose = (h: ReturnType<typeof dependencies>, choice: ResolvePendingInput["choice"]) =>
  resolvePending({ resolutionId: id(4) as PendingResolutionId, messageId: id(5) as never, pendingId: alive.id, revision: now, choice }, access, h.deps);

describe("a seller choice while another pending is held", () => {
  test("declining the last live pending keeps the remembered «listo»", async () => {
    const h = dependencies([alive, held]);
    expect(await choose(h, { kind: "decline" })).toMatchObject({ success: true });
    expect(h.saveChatPendings).toHaveBeenCalledWith(order.chatId, { readyRemembered: true, pendings: [held] }, expect.anything());
  });

  test("adding one of two live pendings keeps the remembered «listo» and the held one", async () => {
    const h = dependencies([alive, other, held]);
    expect(await choose(h, { kind: "add", variantId: id(40) as never, quantity: 1 as never, seen: null })).toMatchObject({ success: true });
    expect(h.saveChatPendings).toHaveBeenCalledWith(order.chatId, { readyRemembered: true, pendings: [other, held] }, expect.anything());
  });
});
