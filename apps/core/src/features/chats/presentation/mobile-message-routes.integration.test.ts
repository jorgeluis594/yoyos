import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import pg from "pg";
import { expect, test, vi } from "vitest";
import { createEventBusRuntime } from "@core/src/composition/event-bus";
import { registerMobileMessage } from "@core/src/features/chats/register-mobile-message";
import { messagingNumber } from "@core/src/features/messaging-connection/composition";
import { mobileMessageParser, mobileMessageRoutes } from "@core/src/features/chats/presentation/mobile-message-routes";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const events = globalThis as typeof globalThis & { __yoyosEvents?: ReturnType<typeof createEventBusRuntime> };
const nativeId = (protocol: string) => `wa-message:v1:${Buffer.from(JSON.stringify(["123@lid", "456@lid", protocol])).toString("base64url")}`;

test("POST /api/messages stores the registering session and publishes message_created with the chat id", async () => {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Registering session", country: "PE" } }));
  const runtime = createEventBusRuntime();
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const publish = vi.spyOn(runtime.provider, "publish");
  let sessionId = "session-1";
  const app = express();
  app.use((_request, response, next) => { response.locals.auth = { status: "ready", permissions: permissionsOf("admin"), company: { id: companyId }, user: { id: "test-user" }, features: [], sessionId }; next(); });
  app.use("/api/messages", mobileMessageParser, mobileMessageRoutes(registerMobileMessage, messagingNumber.holdsPhoneMessage));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const post = () => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/messages`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, message: { id: nativeId("session"), accountId: "123@lid", chatId: "456@lid", whatsappMessageId: "session",
      direction: "incoming", timestamp: 1791417600123, content: { type: "text", text: "hola" } } }) });
  try {
    const created = await post();
    expect(created.status).toBe(201);
    const { messageId } = await created.json() as { messageId: string };
    const row = await withTenantIsolation(companyId, async () => await prisma.chatMessage.findFirstOrThrow({ where: { companyId } }));
    expect(row).toMatchObject({ id: messageId, registeredBySessionId: "session-1" });
    expect(publish).toHaveBeenCalledWith("message_created", { companyId, chatId: row.chatId, messageId }, expect.objectContaining({ eventId: messageId }));
    sessionId = "session-2";
    expect((await post()).status).toBe(200);
    expect(await withTenantIsolation(companyId, async () => await prisma.chatMessage.findFirstOrThrow({ where: { companyId } })))
      .toMatchObject({ id: messageId, registeredBySessionId: "session-1" });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await runtime.provider.stop();
    delete events.__yoyosEvents;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try { await pool.query("DELETE FROM pgboss.job WHERE data->>'name' = 'message_created' AND data->'payload'->>'companyId' = $1", [companyId]); }
    finally { await pool.end(); }
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
});

test("storing an incoming message sets the chat's first incoming time in the same transaction", async () => {
  const companyId = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "First incoming time", country: "PE" } }));
  const runtime = createEventBusRuntime();
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const app = express();
  app.use((_request, response, next) => { response.locals.auth = { status: "ready", permissions: permissionsOf("admin"), company: { id: companyId }, user: { id: "test-user" }, features: [], sessionId: "session-1" }; next(); });
  app.use("/api/messages", mobileMessageParser, mobileMessageRoutes(registerMobileMessage, messagingNumber.holdsPhoneMessage));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const post = (protocol: string, direction: "incoming" | "outgoing") => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/messages`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, message: { id: nativeId(protocol), accountId: "123@lid", chatId: "456@lid", whatsappMessageId: protocol,
      direction, timestamp: 1791417600123, content: { type: "text", text: "hola" } } }) });
  const chat = () => withTenantIsolation(companyId, async () => await prisma.chat.findFirstOrThrow({ where: { companyId } }));
  try {
    expect((await post("out", "outgoing")).status).toBe(201);
    expect((await chat()).firstIncomingAt).toBeNull();
    expect((await post("in", "incoming")).status).toBe(201);
    expect((await chat()).firstIncomingAt).toEqual(new Date(1791417600123));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await runtime.provider.stop();
    delete events.__yoyosEvents;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try { await pool.query("DELETE FROM pgboss.job WHERE data->>'name' = 'message_created' AND data->'payload'->>'companyId' = $1", [companyId]); }
    finally { await pool.end(); }
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    });
  }
});

test("a message sent from the app stores who sent it, only for a person of the company, and a body without the field is registered as before", async () => {
  const [companyId, otherCompanyId] = [randomUUID(), randomUUID()];
  const [registering, vendedor, stranger] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, userId, role] of [[companyId, registering, "admin"], [companyId, vendedor, "seller"], [otherCompanyId, stranger, "seller"]] as const) {
    await withTenantIsolation(id, async () => await prisma.company.upsert({ where: { id }, update: {}, create: { id, name: "Sent from app", country: "PE" } }));
    await systemPrisma.user.create({ data: { id: userId, name: "Person", email: `${userId}@example.test`, companyId: id, companyRole: role } });
  }
  const runtime = createEventBusRuntime();
  events.__yoyosEvents = runtime;
  await runtime.provider.start();
  const app = express();
  app.use((_request, response, next) => { response.locals.auth = { status: "ready", permissions: permissionsOf("seller"), company: { id: companyId }, user: { id: registering }, features: [], sessionId: "session-1" }; next(); });
  app.use("/api/messages", mobileMessageParser, mobileMessageRoutes(registerMobileMessage, messagingNumber.holdsPhoneMessage));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const post = (protocol: string, sentFromApp?: { userId: string }) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/messages`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: 1, message: { id: nativeId(protocol), accountId: "123@lid", chatId: "456@lid", whatsappMessageId: protocol,
      direction: "outgoing", timestamp: 1791417600123, content: { type: "text", text: "hola" }, ...(sentFromApp ? { sentFromApp } : {}) } }) });
  try {
    for (const [protocol, sentFromApp] of [["colleague", { userId: vendedor }], ["stranger", { userId: stranger }], ["plain", undefined]] as const)
      expect((await post(protocol, sentFromApp)).status).toBe(201);
    const rows = await withTenantIsolation(companyId, async () => await prisma.chatMessage.findMany({ where: { companyId } }));
    expect(Object.fromEntries(rows.map((row) => [row.whatsappMessageId, row.sentFromAppByUserId]))).toEqual({ colleague: vendedor, stranger: null, plain: null });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await runtime.provider.stop();
    delete events.__yoyosEvents;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    try { await pool.query("DELETE FROM pgboss.job WHERE data->>'name' = 'message_created' AND data->'payload'->>'companyId' = $1", [companyId]); }
    finally { await pool.end(); }
    await withTenantIsolation(companyId, async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
    });
    await systemPrisma.user.deleteMany({ where: { id: { in: [registering, vendedor, stranger] } } });
    for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => await prisma.company.delete({ where: { id } }));
  }
});
