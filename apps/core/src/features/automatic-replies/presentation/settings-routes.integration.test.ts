import { randomInt, randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { app } from "@core/src/app";
import { privateUserContext } from "@core/app/private-user-context";
import { loader as menu } from "@core/app/routes/private-layout";
import { action, loader as page } from "@core/app/routes/automatic-replies";
import { automaticRepliesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { createReplySettings } from "@core/src/features/automatic-replies/composition";
import { messageMonth } from "@core/src/features/messaging-connection/domain/message-count";
import { permissionsOf } from "@core/src/features/users";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const password = "test-password-123";
const companies: CompanyId[] = [];
const people: string[] = [];
const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

const inTenant = <T>(companyId: CompanyId, work: () => PromiseLike<T>) => withTenantIsolation(companyId, async () => await work());
const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(`${base}${path}`, { method, headers: { origin, cookie, ...body === undefined ? {} : { "content-type": "application/json" } },
    ...body === undefined ? {} : { body: JSON.stringify(body) } });
const settings = "/api/automatic-replies/settings";
const count = "/api/automatic-replies/message-count";
const unconnected = (pauseMinutes: number) =>
  ({ version: 1, mode: "takes_order", modes: { takes_order: "not_connected", attends: "not_connected" }, keyword: null, pauseMinutes });
const change = (cookie: string, value: unknown) => call(settings, cookie, { version: 1, change: value }, "PUT");

async function person(companyId: CompanyId, companyRole: "admin" | "seller") {
  const email = `replies-${randomUUID()}@example.test`;
  await call("/api/auth/sign-up/email", "", { name: "Person", email, password });
  const { id } = await systemPrisma.user.update({ where: { email }, data: { emailVerified: true, companyId, companyRole } });
  people.push(id);
  const login = await call("/api/auth/sign-in/email", "", { email, password });
  return { userId: id as UserId, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function store(withFeature = true) {
  const id = randomUUID() as CompanyId;
  companies.push(id);
  await inTenant(id, () => prisma.company.create({ data: { id, name: "Kira Store", country: "PE" } }));
  if (withFeature) await switches.setFeature(id, automaticRepliesFeature, true);
  return { id, admin: await person(id, "admin") };
}

/** A chat whose buyer message left a turn waiting for the end of a pause. */
async function waitingTurn(companyId: CompanyId, userId: string, dueAt: Date) {
  return inTenant(companyId, async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    const chat = await prisma.chat.create({ data: { contactId: contact.id } });
    const messageId = randomUUID();
    await prisma.chatMessage.create({ data: { id: messageId, chatId: chat.id, externalId: messageId, whatsappMessageId: messageId, direction: "incoming",
      source: "contact", type: "text", text: "hola", uploadedByUserId: userId, sentAt: new Date(), receivedAt: new Date() } });
    await prisma.replyTurn.create({ data: { messageId, chatId: chat.id, reading: {}, state: "waiting", dueAt } });
    return messageId;
  });
}

afterAll(async () => {
  for (const id of companies) await inTenant(id, async () => {
    await prisma.replyTurn.deleteMany(); await prisma.automaticReplySettings.deleteMany(); await prisma.chatMessage.deleteMany();
    await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
    await prisma.providerMessageCount.deleteMany(); await prisma.messagingConnection.deleteMany(); await prisma.messagingNumberMark.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { id: { in: people } } });
  for (const id of companies) {
    await switches.setFeature(id, automaticRepliesFeature, false);
    await inTenant(id, () => prisma.company.delete({ where: { id } }));
  }
  server.close();
});

test("without the connection the switch is refused, the pause is saved and nothing is sent", async () => {
  const kira = await store();
  const refused = await change(kira.admin.cookie, { kind: "mode", mode: "attends" });
  expect([refused.status, (await refused.json()).code]).toEqual([409, "REPLY_CONNECTION_REQUIRED"]);
  const saved = await change(kira.admin.cookie, { kind: "pause", minutes: 45 });
  expect([saved.status, await saved.json()]).toEqual([200, unconnected(45)]);
  expect(await (await call(settings, kira.admin.cookie)).json()).toEqual(unconnected(45));
  expect((await change(kira.admin.cookie, { kind: "pause", minutes: 1441 })).status).toBe(400);
  await inTenant(kira.id, async () => expect([await prisma.replyTurn.count(), await prisma.buyerReply.count()]).toEqual([0, 0]));
});

test("a business without the feature has the entry, page and endpoints, without «Atiende solo»", async () => {
  const plain = await store(false);
  const view = { version: 1, mode: "takes_order", modes: { takes_order: "not_connected" }, keyword: null, pauseMinutes: 30 };
  expect(await (await call(settings, plain.admin.cookie)).json()).toEqual(view);
  expect((await call(count, plain.admin.cookie)).status).toBe(200);
  const refused = await change(plain.admin.cookie, { kind: "mode", mode: "attends" });
  expect([refused.status, (await refused.json()).code]).toEqual([403, "FEATURE_OFF"]);
  await inTenant(plain.id, async () => expect(await prisma.automaticReplySettings.count()).toBe(0));

  const seller = await person((await store()).id, "seller");
  for (const path of [settings, count]) {
    const forbidden = await call(path, seller.cookie);
    expect([forbidden.status, (await forbidden.json()).code]).toEqual([403, "PERMISSION_DENIED"]);
  }

  const context = (role: "admin" | "seller", features: readonly string[]) => ({ get: (key: unknown) => key === privateUserContext
    ? { permissions: permissionsOf(role), features, company: { id: plain.id, name: "Kira Store", country: "PE" }, user: { id: plain.admin.userId, name: "Rosa" } }
    : undefined });
  const request = new Request("http://localhost/es-PE/settings/automatic-replies");
  const entry = (role: "admin" | "seller", features: readonly string[]) =>
    menu({ context: context(role, features), request, params: {} } as never).managesReplies;
  expect([entry("admin", [automaticRepliesFeature]), entry("admin", []), entry("seller", [])]).toEqual([true, true, false]);
  await inTenant(plain.id, async () => expect(await page({ context: context("admin", []), request, params: {} } as never)).toEqual(view));
  const choose = new Request("http://localhost/es-PE/settings/automatic-replies", { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ version: 1, change: { kind: "mode", mode: "attends" } }) });
  await inTenant(plain.id, async () => expect(await action({ context: context("admin", []), request: choose, params: {} } as never))
    .toEqual({ error: "feature_off", current: view }));
});

test("«Atiende solo» saved without the feature shows «Solo toma el pedido», and is back with the feature", async () => {
  const kira = await store();
  await inTenant(kira.id, () => prisma.automaticReplySettings.create({ data: { mode: "attends", switchedOnAt: new Date() } }));
  await switches.setFeature(kira.id, automaticRepliesFeature, false);
  expect(await (await call(settings, kira.admin.cookie)).json()).toMatchObject({ mode: "takes_order", modes: { takes_order: "not_connected" } });
  await switches.setFeature(kira.id, automaticRepliesFeature, true);
  expect(await (await call(settings, kira.admin.cookie)).json()).toMatchObject({ mode: "attends" });
});

test("a number that was disconnected reads as disconnected", async () => {
  const kira = await store();
  await inTenant(kira.id, () => prisma.messagingNumberMark.create({ data: { id: randomUUID(), externalNumberId: randomUUID(), kind: "ended", at: new Date() } }));
  expect(await (await call(settings, kira.admin.cookie)).json()).toMatchObject({ modes: { takes_order: "disconnected", attends: "disconnected" } });
});

test("with a connection «Solo toma el pedido» needs no link and keeps its keyword, and «Atiende solo» asks for one", async () => {
  const kira = await store();
  const connected = createReplySettings({ connectionState: async () => ok("connected") });
  const access = { companyId: kira.id, userId: kira.admin.userId };
  await withTenantIsolation(kira.id, async () => {
    const modes = { takes_order: "available", attends: "store_link_required" };
    expect(await connected.get(access)).toEqual(ok({ mode: "takes_order", modes, keyword: null, pauseMinutes: 30 }));
    expect(await connected.change({ kind: "mode", mode: "attends" }, access)).toMatchObject({ success: false, error: { code: "SUBDOMAIN_REQUIRED" } });
    expect(await connected.change({ kind: "mode", mode: "takes_order", keyword: "asistente" }, access))
      .toMatchObject(ok({ mode: "takes_order", modes, pauseMinutes: 30 }));
    expect(await connected.change({ kind: "keyword", keyword: "asistente" }, access)).toMatchObject({ success: true, data: { keyword: "asistente" } });
    await prisma.company.update({ where: { id: kira.id }, data: { catalogSubdomain: `s${kira.id.replaceAll("-", "").slice(0, 20)}` } });
    expect(await connected.change({ kind: "mode", mode: "attends" }, access)).toMatchObject({ success: true, data: { mode: "attends", keyword: "asistente" } });
    expect(await connected.change({ kind: "mode", mode: "off" }, access)).toMatchObject({ success: true, data: { mode: "off", keyword: "asistente" } });
  });
});

test("an invalid keyword is refused with its own code", async () => {
  const kira = await store();
  const refused = await change(kira.admin.cookie, { kind: "keyword", keyword: "mi asistente" });
  expect([refused.status, (await refused.json()).code]).toEqual([400, "INVALID_KEYWORD"]);
  expect((await change(kira.admin.cookie, { kind: "keyword", keyword: "bot" })).status).toBe(200);
  expect((await (await call(settings, kira.admin.cookie)).json()).keyword).toBe("bot");
});

test("the count is this month's of the connected number, and none without one", async () => {
  const kira = await store();
  const other = await store();
  const read = async (cookie: string) => (await (await call(count, cookie)).json()).count;
  expect(await read(kira.admin.cookie)).toBeNull();
  const month = messageMonth(new Date(), "America/Lima");
  for (const [companyId, sent] of [[kira.id, 312], [other.id, 5]] as const) await inTenant(companyId, async () => {
    const externalNumberId = randomUUID();
    await prisma.messagingConnection.create({ data: { id: randomUUID(), phoneNumber: `+51${randomInt(900_000_000, 999_999_999)}`, externalAccountId: randomUUID(),
      externalNumberId, status: "connected", access: Buffer.from("sealed"), connectedAt: new Date() } });
    await prisma.providerMessageCount.create({ data: { externalNumberId, month, sent } });
  });
  expect(await read(kira.admin.cookie)).toEqual({ sent: 312, free: 1000, stopped: false });
  expect(await read(other.admin.cookie)).toEqual({ sent: 5, free: 1000, stopped: false });
});

test("a shorter pause wakes the chats already waiting", async () => {
  const kira = await store();
  const other = await store();
  const later = new Date(Date.now() + 3_600_000);
  const messageId = await waitingTurn(kira.id, kira.admin.userId, later);
  const otherMessageId = await waitingTurn(other.id, other.admin.userId, later);
  expect((await change(kira.admin.cookie, { kind: "pause", minutes: 1 })).status).toBe(200);
  const dueAt = (companyId: CompanyId, id: string) => inTenant(companyId, () => prisma.replyTurn.findFirstOrThrow({ where: { messageId: id }, select: { dueAt: true } }));
  expect((await dueAt(kira.id, messageId)).dueAt!.getTime()).toBeLessThanOrEqual(Date.now());
  expect((await dueAt(other.id, otherMessageId)).dueAt).toEqual(later);
});
