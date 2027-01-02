import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { readSellerMessage, type ReadSellerMessageDependencies } from "@core/src/features/automatic-replies/application/taking/read-seller-message";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { SellerMessage } from "@core/src/features/orders/application/reply-capabilities";

const now = new Date("2027-01-04T15:00:00Z");
const before = new Date(now.getTime() - 60_000);
const message = (text: string) => ({ messageId: "message", companyId: "company", chatId: "chat", contactId: "contact", externalId: "external", text,
  sentAt: now, receivedAt: now, fromHistory: false }) as unknown as SellerMessage;
const taking = (id: string) => ({ id, chatId: "chat", contactId: "contact", orderId: `order-${id}`, handedOverAt: before, returnedAt: null, finishedAt: null,
  data: emptyTakenData }) as unknown as OrderTaking;

/** The dependencies the two paths use; `writes` keeps the order of what they write. */
function fakes(changes: Partial<ReadSellerMessageDependencies> = {}) {
  const writes: string[] = [];
  const write = (name: string) => async () => {
    writes.push(name);
    return ok(null) as never;
  };
  const deps = {
    findSettings: async () => ok({ mode: "takes_order", switchedOnAt: null, keyword: null, pauseMinutes: 30 }),
    connectionState: async () => ok("connected"),
    findUnfinishedTakings: async () => ok([taking("one"), taking("two")]),
    findOwnMessages: async () => ok([]),
    findTakingOfOrder: async () => ok(null),
    findTakingsOfChat: async () => ok([]),
    findRecentChat: async () => ok([]),
    findLastBuyerMessage: async () => ok({ at: before }),
    hasSentSince: async () => ok(false),
    hasOutcome: async () => ok(false),
    lockContact: async () => ok(null),
    transaction: (work: () => unknown) => work(),
    cancelUnstartedMessages: async () => ok(null),
    updateTaking: write("taking"),
    insertTaking: write("taking"),
    recordTeamNotice: write("notice"),
    recordOutcome: async () => ok(null),
    clock: () => now,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    ...changes,
  } as unknown as ReadSellerMessageDependencies;
  return { deps, writes };
}

test("taking the chat back writes every notice before any taking", async () => {
  const { deps, writes } = fakes();
  expect(await readSellerMessage(message("gracias"), deps, new AbortController().signal)).toMatchObject({ success: true, data: { kind: "returned" } });
  expect(writes).toEqual(["notice", "notice", "taking", "taking"]);
});

test("a handover that leaves a product out writes its notice before the taking", async () => {
  const { deps, writes } = fakes({
    findUnfinishedTakings: async () => ok([]),
    readPurchase: async () => ok({ orderId: null, since: null, products: [], hasClearProduct: true, hasPayment: false, closed: false, withoutStock: null, leftOut: true }),
    readHandover: async () => ok({ handsOver: "yes", data: null, language: "es" }),
    startConditions: async () => ok({ hasPaymentMethod: true, hasDeliveryMethod: true, sendingStopped: false }),
  } as unknown as Partial<ReadSellerMessageDependencies>);
  expect(await readSellerMessage(message("el asistente te atiende"), deps, new AbortController().signal)).toMatchObject({ success: true, data: { kind: "handed_over" } });
  expect(writes).toEqual(["notice", "taking"]);
});
