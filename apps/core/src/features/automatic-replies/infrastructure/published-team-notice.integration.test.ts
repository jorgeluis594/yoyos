import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { parseKeyword } from "@shared/reply-keyword";
import { adminSql } from "@core/tests/support/admin-sql";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createReplyReadingCapabilities, recordTeamNotice } from "@core/src/features/automatic-replies/composition";
import { saveReplyMode } from "@core/src/features/automatic-replies/infrastructure/settings-repository";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { SellerOrderPorts } from "@core/src/features/orders/application/reply-capabilities";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ContactId } from "@core/src/features/orders/domain/order";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";

let publish: MockInstance;
const companies: CompanyId[] = [];
beforeEach(() => { publish = vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined)); });
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.teamNotice.deleteMany();
    await prisma.automaticReplySettings.deleteMany();
    await prisma.chatMessage.deleteMany(); await prisma.chat.deleteMany(); await prisma.contact.deleteMany(); await prisma.messagingConnection.deleteMany();
    await adminSql('DELETE FROM "BusinessFeature" WHERE "companyId" = $1::uuid', [companyId]);
    await prisma.company.delete({ where: { id: companyId } });
  });
});

async function inCompany<T>(work: (companyId: CompanyId) => Promise<T>): Promise<T> {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  return withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Notices", country: "PE" } });
    return work(companyId);
  });
}

const notice = (dedupeKey: string): TeamNotice => ({ kind: "free_messages_ending", data: {}, dedupeKey, orderId: null, messageId: null });
const published = () => publish.mock.calls.map(([name, payload, metadata]) => ({ name, payload, eventId: metadata.eventId }));
const due = (companyId: CompanyId, noticeId: string) => ({ name: "team_notice_due", payload: { companyId, noticeId }, eventId: noticeId });

test("a notice is published once, after its transaction commits, with its own id", () => inCompany(async (companyId) => {
  const recorded = await withinTransaction(async () => {
    const first = await recordTeamNotice(notice("one"));
    expect(publish).not.toHaveBeenCalled();
    return first;
  });
  expect(published()).toEqual([due(companyId, (recorded as { data: string }).data)]);
  expect(await recordTeamNotice(notice("one"))).toEqual(ok(null));
  expect(publish).toHaveBeenCalledTimes(1);
}));

test("a notice of a transaction that rolls back is not published", () => inCompany(async () => {
  await withinTransaction(async () => {
    await recordTeamNotice(notice("one"));
    return err({ code: "REFUSED", message: "no" });
  });
  expect(publish).not.toHaveBeenCalled();
}));

test.each([
  ["answers a failure", async () => err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "down" })],
  ["throws", async () => { throw new Error("down"); }],
])("a publication that %s leaves the work done and the notice unsent", (_, failing) => inCompany(async () => {
  publish.mockImplementation(failing);
  const done = await withinTransaction(() => recordTeamNotice(notice("one")));
  expect(done).toMatchObject({ success: true });
  expect(await prisma.teamNotice.findMany({ select: { sentAt: true } })).toEqual([{ sentAt: null }]);
}));

test("a refused handover publishes its notice", () => inCompany(async (companyId) => {
  const keyword = parseKeyword("pedido");
  if (!keyword.success) throw new Error("keyword");
  const before = new Date(Date.now() - 3_600_000);
  await adminSql('INSERT INTO "BusinessFeature" ("companyId", "feature", "switchedOnAt") VALUES ($1::uuid, $2, $3)', [companyId, "automatic_replies", before]);
  await saveReplyMode(companyId, "takes_order", before, keyword.data);
  await prisma.messagingConnection.create({ data: { id: randomUUID(), phoneNumber: `+51${Math.floor(900_000_000 + Math.random() * 99_999_999)}`,
    externalAccountId: randomUUID(), externalNumberId: randomUUID(), status: "connected", access: Buffer.from("sealed"), connectedAt: before } });
  const contact = await prisma.contact.create({ data: { externalStorePhone: "+51900000000", externalUserId: randomUUID(), phone: "+51987654321" } });
  const chat = await prisma.chat.create({ data: { contactId: contact.id } });
  const message = await prisma.chatMessage.create({ data: { id: randomUUID(), chatId: chat.id, externalId: randomUUID(), whatsappMessageId: randomUUID(),
    direction: "outgoing", source: "seller", type: "text", text: "pedido", sentAt: new Date(), receivedAt: new Date() } });
  const ports: SellerOrderPorts = {
    readPurchase: async () => ok({ orderId: null, closed: false, hasPayment: false, products: [], lacking: [], hasClearProduct: false, leftOut: false,
      withoutStock: null, since: null }),
    readHandover: async () => ok({ handsOver: "yes", data: null, language: null }),
    startConditions: async () => ok({ hasPaymentMethod: true, hasDeliveryMethod: true }),
    hasOutcome: async () => ok(false),
    recordOutcome: async () => ok(null),
  };
  const read = await createReplyReadingCapabilities(ports).onSellerMessage({ messageId: message.id as ChatMessageId, companyId: companyId as never, chatId: chat.id as ChatId,
    contactId: contact.id as ContactId, externalId: message.externalId, text: message.text, sentAt: message.sentAt!, receivedAt: message.receivedAt, fromHistory: false },
    new AbortController().signal);
  expect(read).toEqual(ok({ kind: "not_handed_over", reason: "no_clear_product" }));
  const [row] = await prisma.teamNotice.findMany({ select: { id: true, kind: true } });
  expect(row.kind).toBe("handover_refused");
  expect(published()).toEqual([due(companyId, row.id)]);
}));
