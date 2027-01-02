import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta, type FakeMetaRequest } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import { messageMonth } from "@core/src/features/messaging-connection/domain/message-count";
import type { AfterLimit, OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { messagingConnection as MessagingConnection } from "@core/src/features/messaging-connection/composition";
import type { providerReplySender as ProviderReplySender } from "@core/src/features/automatic-replies/composition";
import type { BuyerReplyId } from "@core/src/features/automatic-replies/application/reply-sender";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("These tests require administrative test credentials");

let fake: FakeMeta;
let messagingConnection: typeof MessagingConnection;
let sender: typeof ProviderReplySender;
let bus: typeof import("@core/src/composition/event-bus");
let server: Server;
let address: string;
const admin = new pg.Client({ connectionString: adminUrl });
const companies: CompanyId[] = [];

beforeAll(async () => {
  await admin.connect();
  fake = await startFakeMetaServer();
  vi.stubEnv("META_API_URL", fake.url);
  vi.stubEnv("META_APP_ID", fakeMetaCredentials.appId);
  vi.stubEnv("META_APP_SECRET", fakeMetaCredentials.appSecret);
  vi.stubEnv("META_SIGNUP_CONFIGURATION_ID", fakeMetaCredentials.configurationId);
  const { app } = await import("@core/src/app");
  ({ messagingConnection } = await import("@core/src/features/messaging-connection/composition"));
  ({ providerReplySender: sender } = await import("@core/src/features/automatic-replies/composition"));
  bus = await import("@core/src/composition/event-bus");
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/messaging-channel/notices`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fake.close();
  await admin.end();
});
beforeEach(() => {
  fake.reset();
  vi.spyOn(bus.applicationEventBus().provider, "publish").mockImplementation(async () => ok(undefined));
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.messagingConnection.deleteMany();
    await prisma.messagingNumberMark.deleteMany();
    await prisma.providerMessageCount.deleteMany();
    await prisma.teamNotice.deleteMany();
    await prisma.buyerReply.deleteMany({ where: { companyId } });
    await prisma.chatMessage.deleteMany({ where: { companyId } });
    await prisma.chat.deleteMany({ where: { companyId } });
    await prisma.contact.deleteMany({ where: { companyId } });
    await admin.query(`DELETE FROM "BusinessFeature" WHERE "companyId" = $1`, [companyId]);
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

const buyer = "PE.13491208655302741918";
const buyerPhone = "51988111222";
const seconds = () => Math.floor(Date.now() / 1000);
type StoreNumber = Readonly<{ numberId: string; accountId: string; phone: string }>;
const digits = () => String(randomInt(1_000_000_000, 2_000_000_000));
const notice = (number: StoreNumber, value: object) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: number.accountId, time: seconds(),
  changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: number.phone, phone_number_id: number.numberId }, ...value } }] }] });
async function deliver(body: string) {
  const signature = `sha256=${createHmac("sha256", fakeMetaCredentials.appSecret).update(body).digest("hex")}`;
  return (await fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": signature }, body })).status;
}
const incoming = (number: StoreNumber, message: object, phone: string | null = buyerPhone) =>
  notice(number, { contacts: [{ user_id: buyer, wa_id: phone ?? undefined }], messages: [{ from: phone ?? undefined, from_user_id: buyer, timestamp: String(seconds()), ...message }] });
const status = (number: StoreNumber, value: object) => notice(number, { statuses: [{ timestamp: String(seconds()), ...value }] });
const failed = (number: StoreNumber, id: string, reference: string, code: number) => status(number, { id, status: "failed", biz_opaque_callback_data: reference, errors: [{ code }] });

/** A connected store whose buyer already wrote, so there is a chat to answer. */
async function store(options: Readonly<{ phone?: boolean }> = {}) {
  const number = { numberId: digits(), accountId: digits(), phone: `519${randomInt(10_000_000, 100_000_000)}` };
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Tienda Demo", country: "PE" } }); });
  await admin.query(`INSERT INTO "BusinessFeature" ("companyId", "feature") VALUES ($1, 'official_whatsapp')`, [companyId]);
  Object.assign(fake.script, { numberId: number.numberId, accountId: number.accountId, displayPhoneNumber: number.phone });
  const connected = await messagingConnection.connect({ code: "code", externalAccountId: number.accountId, externalNumberId: number.numberId }, { companyId, userId: randomUUID() as UserId });
  expect(connected.success).toBe(true);
  expect(await deliver(incoming(number, { id: `w-${randomUUID()}`, type: "text", text: { body: "quiero el polo" } }, options.phone === false ? null : buyerPhone))).toBe(200);
  const message = await withTenantIsolation(companyId, async () => await prisma.chatMessage.findFirstOrThrow());
  const chatId = message.chatId as ChatId;
  const month = messageMonth(new Date(), "America/Lima");

  const inTenant = <T,>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  const send = (over: Partial<{ replyId: string; message: OutgoingMessage; startedAt: Date; afterLimit: AfterLimit; timeoutMs: number }> = {}) =>
    sender.send({ companyId, chatId, replyId: (over.replyId ?? randomUUID()) as BuyerReplyId, message: over.message ?? { kind: "text", text: "Listo" },
      startedAt: over.startedAt ?? new Date(), afterLimit: over.afterLimit }, AbortSignal.timeout(over.timeoutMs ?? 5000));
  const count = (sent: number, ofMonth = month) => inTenant(() => prisma.providerMessageCount.create({ data: { externalNumberId: number.numberId, month: ofMonth, sent } }));
  const counted = (ofMonth = month) => inTenant(async () => {
    const row = await prisma.providerMessageCount.findFirst({ where: { month: ofMonth } });
    return row && { sent: row.sent, stopped: row.stoppedAt !== null };
  });
  const notices = () => inTenant(async () => (await prisma.teamNotice.findMany({ orderBy: { createdAt: "asc" } })).map((row) => row.kind));
  /** The kinds of the notices published to be sent now, in the order they were. */
  const publishedNotices = async () => {
    const rows = await inTenant(() => prisma.teamNotice.findMany({ select: { id: true, kind: true } }));
    return vi.mocked(bus.applicationEventBus().provider.publish).mock.calls.filter(([name]) => name === "team_notice_due")
      .map(([, payload]) => rows.find((row) => row.id === (payload as { noticeId: string }).noticeId)?.kind);
  };
  /** The reply whose send `send` stands for, as `advanceChatReplies` leaves it. */
  const saveReply = (replyId: string, state: "saved" | "sent" | "in_doubt", over: Partial<{ externalMessageId: string; sendStartedAt: Date }> = {}) =>
    inTenant(() => prisma.buyerReply.create({ data: { id: replyId, messageId: message.id, chatId, text: "Listo", writtenBy: "fixed", state,
      content: { language: "es", changes: [], unavailable: [], stillMissing: [], question: null, complete: null },
      sendStartedAt: over.sendStartedAt ?? new Date(), ...state === "sent" ? { sentAt: new Date(), externalMessageId: over.externalMessageId! } : {} } }));
  const reply = (id: string) => inTenant(() => prisma.buyerReply.findFirstOrThrow({ where: { id } }));
  return { companyId, number, chatId, month, send, count, counted, notices, publishedNotices, saveReply, reply, inTenant };
}

const posted = () => fake.requests.filter((request) => request.path.endsWith("/messages"));
const override = (behavior: ReturnType<FakeMeta["script"]["override"]>) => {
  fake.script.override = (request: FakeMetaRequest) => request.path.endsWith("/messages") ? behavior : null;
};
const refused = (code: number, httpStatus = 400) => ({ kind: "status" as const, status: httpStatus, body: { error: { code, message: "Refused", type: "OAuthException" } } });

test("the account's time zone is kept when connecting", async () => {
  const { inTenant } = await store();
  expect(await inTenant(() => prisma.messagingConnection.findFirstOrThrow())).toMatchObject({ timeZone: "America/Lima" });
});

test.each([["none", null], ["one Yoyos does not know", "999"]])("a zone not read when connecting is asked once when Meta gives %s", async (_, timeZoneId) => {
  const kira = await store();
  await kira.inTenant(() => prisma.messagingConnection.updateMany({ data: { timeZone: null } }));
  fake.script.timeZoneId = timeZoneId;
  const asked = () => fake.requests.filter((request) => request.query.fields === "timezone_id").length;
  const before = asked();
  expect([await kira.send(), await kira.send()]).toMatchObject([{ kind: "sent" }, { kind: "sent" }]);
  expect(asked() - before).toBe(1);
  expect(await kira.inTenant(() => prisma.messagingConnection.findFirstOrThrow())).toMatchObject({ timeZone: "America/Lima" });
  expect(await kira.counted()).toEqual({ sent: 2, stopped: false });
});

test("a text and a list leave with the provider's shape, to a phone and to a person without one", async () => {
  const kira = await store();
  expect(await kira.send({ replyId: "11111111-1111-4111-8111-111111111111" })).toMatchObject({ kind: "sent" });
  const list: OutgoingMessage = { kind: "list", text: "Elige tu agencia", button: "Ver agencias", sectionTitle: "Agencias",
    rows: [{ id: "r:1", title: "Shalom Cayma", description: "S/ 43.00" }, { id: "r:2", title: "Otra agencia", description: null }] };
  expect(await kira.send({ message: list })).toMatchObject({ kind: "sent" });
  expect(posted().map((request) => request.body)).toMatchObject([
    { messaging_product: "whatsapp", recipient_type: "individual", to: `+${buyerPhone}`, type: "text", text: { body: "Listo" },
      biz_opaque_callback_data: "11111111-1111-4111-8111-111111111111" },
    { type: "interactive", interactive: { type: "list", body: { text: "Elige tu agencia" }, action: { button: "Ver agencias",
      sections: [{ title: "Agencias", rows: [{ id: "r:1", title: "Shalom Cayma", description: "S/ 43.00" }, { id: "r:2", title: "Otra agencia" }] }] } } },
  ]);
  const anonymous = await store({ phone: false });
  expect(await anonymous.send()).toMatchObject({ kind: "sent" });
  expect(posted().at(-1)!.body).toMatchObject({ recipient: buyer });
  expect(posted().at(-1)!.body).not.toHaveProperty("to");
  expect([await kira.counted(), await anonymous.counted()]).toEqual([{ sent: 2, stopped: false }, { sent: 1, stopped: false }]);
});

test("a send without answer is in doubt, counted and not repeated, and a later delivery makes it sent", async () => {
  const kira = await store();
  const replyId = randomUUID();
  await kira.saveReply(replyId, "in_doubt");
  override({ kind: "hang" });
  expect(await kira.send({ replyId, timeoutMs: 300 })).toEqual({ kind: "in_doubt" });
  expect(posted()).toHaveLength(1);
  expect(await kira.counted()).toEqual({ sent: 1, stopped: false });
  expect(await deliver(status(kira.number, { id: "wamid.late", status: "delivered", biz_opaque_callback_data: replyId }))).toBe(200);
  expect(await kira.reply(replyId)).toMatchObject({ state: "sent", externalMessageId: "wamid.late", deliveredAt: expect.any(Date) });
  // After it arrived, a failure says nothing new.
  expect(await deliver(failed(kira.number, "wamid.late", replyId, 131047))).toBe(200);
  expect(await kira.reply(replyId)).toMatchObject({ state: "sent" });
  expect(await kira.counted()).toEqual({ sent: 1, stopped: false });
});

test("a notice published after the send's time gives the message back and posts nothing", async () => {
  const kira = await store();
  await kira.count(799);
  vi.mocked(bus.applicationEventBus().provider.publish).mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return ok(undefined);
  });
  const before = posted().length;
  expect(await kira.send({ timeoutMs: 400 })).toEqual({ kind: "not_sent", reason: "other", retryable: true });
  expect(posted()).toHaveLength(before);
  expect(await kira.counted()).toEqual({ sent: 799, stopped: false });
});

test("message 800 records one notice, and two sends at once each count", async () => {
  const kira = await store();
  await kira.count(799);
  expect(await Promise.all([kira.send(), kira.send()])).toMatchObject([{ kind: "sent" }, { kind: "sent" }]);
  expect(await kira.counted()).toEqual({ sent: 801, stopped: false });
  expect(await kira.notices()).toEqual(["free_messages_ending"]);
  expect(await kira.publishedNotices()).toEqual(["free_messages_ending"]);
});

test("at 1,000 without a payment method sending stops, and returns with a new handover or the new month", async () => {
  const kira = await store();
  await kira.count(999);
  override(refused(131042));
  // The thousandth is still free: an ordinary refusal.
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "refused", retryable: false });
  override(null);
  expect(await kira.send()).toMatchObject({ kind: "sent" });
  override(refused(131042));
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "monthly_limit", retryable: false });
  expect(await kira.counted()).toEqual({ sent: 1000, stopped: true });
  const calls = posted().length;
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "monthly_limit", retryable: false });
  expect(posted()).toHaveLength(calls);
  expect(await kira.send({ afterLimit: "try" })).toEqual({ kind: "not_sent", reason: "monthly_limit", retryable: false });
  override(null);
  expect(await kira.send({ afterLimit: "try" })).toMatchObject({ kind: "sent" });
  expect(await kira.counted()).toEqual({ sent: 1001, stopped: false });
  expect(await kira.notices()).toEqual(["free_messages_ending", "free_messages_used", "sending_stopped"]);
  // A later month starts from zero, whatever happened in this one.
  const next = new Date(Date.now() + 40 * 24 * 3_600_000);
  expect(await kira.send({ startedAt: next })).toMatchObject({ kind: "sent" });
  expect(await kira.counted(messageMonth(next, "America/Lima"))).toEqual({ sent: 1, stopped: false });
});

test("a message reserved before the stop and accepted after it does not resume sending", async () => {
  const kira = await store();
  await kira.count(1000);
  let release = () => {};
  override({ kind: "hold", until: new Promise<void>((resolve) => { release = resolve; }) });
  const held = kira.send();
  await vi.waitFor(() => expect(posted()).toHaveLength(1));
  override(refused(131042));
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "monthly_limit", retryable: false });
  expect(await kira.counted()).toEqual({ sent: 1001, stopped: true });
  release();
  expect(await held).toMatchObject({ kind: "sent" });
  expect(await kira.counted()).toEqual({ sent: 1001, stopped: true });
  const calls = posted().length;
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "monthly_limit", retryable: false });
  expect(posted()).toHaveLength(calls);
  expect((await kira.notices()).filter((kind) => kind === "sending_stopped")).toHaveLength(1);
});

test("the same refusal told later gives the message back once and stops the number", async () => {
  const kira = await store();
  const replyId = randomUUID();
  await kira.count(1001);
  await kira.saveReply(replyId, "sent", { externalMessageId: "wamid.f" });
  expect(await deliver(failed(kira.number, "wamid.f", replyId, 131042))).toBe(200);
  expect(await deliver(failed(kira.number, "wamid.f", replyId, 131042))).toBe(200);
  expect(await kira.reply(replyId)).toMatchObject({ state: "not_sent", reason: "monthly_limit", sentAt: null, externalMessageId: "wamid.f" });
  expect(await kira.counted()).toEqual({ sent: 1000, stopped: true });
  expect(await kira.notices()).toEqual(["sending_stopped", "message_not_sent"]);
  expect(await kira.publishedNotices()).toEqual(["sending_stopped", "message_not_sent"]);
});

test("a failure goes back to the month its send started in", async () => {
  const kira = await store();
  const replyId = randomUUID();
  const startedAt = new Date(Date.now() - 40 * 24 * 3_600_000);
  const last = messageMonth(startedAt, "America/Lima");
  await kira.count(5, last);
  await kira.count(3);
  await kira.saveReply(replyId, "sent", { externalMessageId: "wamid.old", sendStartedAt: startedAt });
  // Found by the provider's identifier when the reference is missing.
  expect(await deliver(status(kira.number, { id: "wamid.old", status: "failed", errors: [{ code: 131047 }] }))).toBe(200);
  expect(await kira.reply(replyId)).toMatchObject({ state: "not_sent", reason: "window_closed" });
  expect([await kira.counted(last), await kira.counted()]).toEqual([{ sent: 4, stopped: false }, { sent: 3, stopped: false }]);
});

test("a status of a message still being sent is asked again, and one of an unknown message is ignored", async () => {
  const kira = await store();
  const replyId = randomUUID();
  await kira.saveReply(replyId, "saved");
  expect(await deliver(status(kira.number, { id: "wamid.s", status: "sent", biz_opaque_callback_data: replyId }))).toBe(503);
  expect(await deliver(status(kira.number, { id: "wamid.unknown", status: "read", biz_opaque_callback_data: "not-ours" }))).toBe(200);
});

test("a touched row enters as a text with its option, once although it repeats", async () => {
  const kira = await store();
  const body = incoming(kira.number, { id: "w-choice", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "reply:1", title: "Shalom Cayma" } } });
  expect([await deliver(body), await deliver(body)]).toEqual([200, 200]);
  const chosen = await kira.inTenant(() => prisma.chatMessage.findMany({ where: { chosenOption: { not: null } } }));
  expect(chosen).toMatchObject([{ text: "Shalom Cayma", chosenOption: "reply:1", type: "text", direction: "incoming" }]);
});

test("a certain refusal or a cut connection counts nothing", async () => {
  const kira = await store();
  override(refused(131047));
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "window_closed", retryable: false });
  override(refused(130429));
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "refused", retryable: true });
  override(refused(190, 401));
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "disconnected", retryable: false });
  override(null);
  expect(await kira.counted()).toEqual({ sent: 0, stopped: false });
  await messagingConnection.disconnect({ companyId: kira.companyId, userId: randomUUID() as UserId });
  expect(await sender.connectionState(kira.companyId)).toEqual({ success: true, data: "not_connected" });
  const calls = posted().length;
  expect(await kira.send()).toEqual({ kind: "not_sent", reason: "disconnected", retryable: false });
  expect(posted()).toHaveLength(calls);
});
