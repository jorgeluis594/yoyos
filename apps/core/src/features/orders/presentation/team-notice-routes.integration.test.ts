import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import type { TeamNotice } from "@core/src/features/orders/domain/team-notice";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Team notice server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const json = { origin, "content-type": "application/json" };
const password = "test-password-123";
const fixtures: { companyId: string; userId: string }[] = [];

async function member(role: "admin" | "warehouse_keeper" = "admin") {
  const companyId = randomUUID();
  const email = `team-notice-${randomUUID()}@example.test`;
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Team notices", country: "PE" } }); await seedMainPlaces(); });
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: json, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: role } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: json, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const orderWithNumber = (number: number) => withTenantIsolation(companyId, async () => {
    const id = randomUUID();
    await prisma.order.create({ data: { branchId: getCompanyId(), id, number: BigInt(number), sellerId: userId, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date() } });
    return id;
  });
  const buyerMessage = () => withTenantIsolation(companyId, async () => {
    const contactId = randomUUID();
    const chatId = randomUUID();
    const id = randomUUID();
    await prisma.contact.create({ data: { id: contactId, externalStorePhone: "+51900000000", externalUserId: randomUUID(), phone: "+51987654321" } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
    await prisma.chatMessage.create({ data: { id, chatId, externalId: randomUUID(), whatsappMessageId: randomUUID(), direction: "incoming", source: "contact", type: "text", text: "Hola", sentAt: new Date(), receivedAt: new Date() } });
    return id;
  });
  const sellerMessage = (afterMessageId: string | null) => withTenantIsolation(companyId, async () => {
    let chatId = afterMessageId ? (await prisma.chatMessage.findFirstOrThrow({ where: { id: afterMessageId } })).chatId : null;
    if (!chatId) {
      const contactId = randomUUID();
      chatId = randomUUID();
      await prisma.contact.create({ data: { id: contactId, externalStorePhone: "+51900000000", externalUserId: randomUUID(), phone: "+51987654322" } });
      await prisma.chat.create({ data: { id: chatId, contactId } });
    }
    const id = randomUUID();
    await prisma.chatMessage.create({ data: { id, chatId, externalId: randomUUID(), whatsappMessageId: randomUUID(), direction: "outgoing", source: "seller",
      type: "text", text: "Te lo separo", sentAt: new Date(), receivedAt: new Date() } });
    return id;
  });
  const notice = (content: Readonly<{ kind: string; data: object }>, orderId: string | null, messageId: string | null = null) => withTenantIsolation(companyId, async () => {
    const recorded = await recordTeamNotice({ ...content, orderId, messageId, dedupeKey: randomUUID() } as TeamNotice);
    if (!recorded.success || !recorded.data) throw new Error("notice not recorded");
    return recorded.data;
  });
  return { companyId, userId, cookie, notice, orderWithNumber, buyerMessage, sellerMessage };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) {
    await withTenantIsolation(companyId, async () => {
      await prisma.teamNotice.deleteMany();
      await prisma.order.deleteMany();
      await prisma.chatMessage.deleteMany(); await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    });
    await systemPrisma.user.delete({ where: { id: userId } });
    await withTenantIsolation(companyId, async () => await prisma.company.delete({ where: { id: companyId } }));
  }
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const target = (noticeId: string, cookie: string) => fetch(`${base}/api/team-notices/${noticeId}/target`, { headers: { cookie } });
const notIssued = { kind: "document_not_issued", data: { kind: "consumer", reason: "failed" } } as const;

test("a team notice opens its order", async () => {
  const mine = await member();
  const orderId = await mine.orderWithNumber(1042);
  const response = await target(await mine.notice(notIssued, orderId), mine.cookie);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ version: 1, target: { kind: "order", orderId } });
});

test("a team notice of another business answers 404", async () => {
  const [mine, other] = [await member(), await member()];
  const noticeId = await other.notice(notIssued, await other.orderWithNumber(1043));
  const response = await target(noticeId, mine.cookie);
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: "NOTICE_NOT_FOUND" });
});

test("without an order it opens the customer's message, and without either the settings", async () => {
  const mine = await member();
  const messageId = await mine.buyerMessage();
  const unclear = await target(await mine.notice({ kind: "handover_unclear", data: {} }, null, messageId), mine.cookie);
  expect(await unclear.json()).toEqual({ version: 1, target: { kind: "customer_message", messageId } });
  const counted = await target(await mine.notice({ kind: "free_messages_ending", data: {} }, null), mine.cookie);
  expect(await counted.json()).toEqual({ version: 1, target: { kind: "automatic_replies" } });
});

test("a notice on the seller's message opens the buyer's earlier one, and the settings without one", async () => {
  const mine = await member();
  const buyers = await mine.buyerMessage();
  const refused = { kind: "handover_unclear", data: {} };
  const after = await target(await mine.notice(refused, null, await mine.sellerMessage(buyers)), mine.cookie);
  expect(await after.json()).toEqual({ version: 1, target: { kind: "customer_message", messageId: buyers } });
  const alone = await target(await mine.notice(refused, null, await mine.sellerMessage(null)), mine.cookie);
  expect(await alone.json()).toEqual({ version: 1, target: { kind: "automatic_replies" } });
});

test("refuses an id that is not one, a warehouse keeper and a request without session", async () => {
  const mine = await member();
  expect((await target("nope", mine.cookie)).status).toBe(400);
  const keeper = await member("warehouse_keeper");
  expect((await target(randomUUID(), keeper.cookie)).status).toBe(403);
  expect((await target(randomUUID(), "")).status).toBe(401);
});
