import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { createMessagePhotoHandlers, registerProviderMessages, releaseChatMessages, createReleaseHeldMessagesHandler } from "@core/src/features/chats";
import { applicationPublisher } from "@core/src/features/chats/infrastructure/application-publisher";
import { registerMobileMessage } from "@core/src/features/chats/register-mobile-message";
import { parseMobileMessage } from "@core/src/features/chats/presentation/mobile-message-schemas";
import type { MobileMessageInput, RegistrationContext } from "@core/src/features/chats/domain/mobile-message";
import { parseExternalUserId, type ProviderMessage, type ProviderPerson } from "@core/src/features/chats/domain/provider-message";
import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import type { MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { ContactUsername } from "@core/src/features/contacts";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const stored = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock("@core/src/shared/images/infrastructure/r2-image-storage", () => ({
  r2ImageStorageFromEnvironment: () => ({
    upload: async ({ bytes }: { bytes: Uint8Array }) => { const key = `images/${randomUUID()}.jpg`; stored.set(key, bytes); return { success: true, data: { key } }; },
    getUrl: async (key: string) => ({ success: true, data: `https://images.test/${key}` }),
    delete: async (key: string) => { stored.delete(key); return { success: true, data: undefined }; },
  }),
}));

const account = "123@lid";
const storePhone = "+51999000111" as PhoneNumber;
const buyerPhone = "+51988111222" as PhoneNumber;
const carla: ProviderPerson = { externalUserId: parseExternalUserId("carla-1")!, phone: buyerPhone, username: "carla.rios" as ContactUsername };
const sent = new Date("2026-12-31T10:00:00.000Z").getTime();

type Published = { name: string; payload: Record<string, unknown>; delaySeconds?: number };
let published: Published[] = [];
let refused: string[] = [];

beforeEach(() => {
  published = [];
  refused = [];
  vi.spyOn(applicationEventBus().provider, "publish").mockImplementation(async (name, payload, _metadata, options) => {
    if ("messageId" in payload && refused.includes(payload.messageId as string)) return err({ code: "INVALID_EVENT", message: "Invalid event" });
    published.push({ name, payload: payload as Record<string, unknown>, delaySeconds: options?.delaySeconds });
    return ok(undefined);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const read = () => published.filter((event) => event.name === "message_created").map((event) => event.payload.messageId as string);
const photosDue = () => published.filter((event) => event.name === "message_photo_due").map((event) => event.payload as unknown as MessagePhotoDue);

const picture = (red: number) => sharp({ create: { width: 8, height: 8, channels: 3, background: { r: red, g: 0, b: 0 } } }).jpeg().toBuffer();
const serving = (bytes: Uint8Array): FetchPhoto => async () => ok({ bytes, filename: "photo.jpg", declaredContentType: "image/jpeg" });
const bring = (due: MessagePhotoDue, fetchPhoto: FetchPhoto) =>
  createMessagePhotoHandlers(fetchPhoto, applicationPublisher).handler(due, { eventId: due.messageId, occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });

async function fixture(options: Readonly<{ reportsNumber?: boolean }> = {}) {
  const companyId = randomUUID() as RegistrationContext["companyId"];
  const inCompany = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, async () => await work());
  await inCompany(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Kira Store", country: "PE" } });
    if (options.reportsNumber !== false) await prisma.linkedStoreNumber.create({ data: { whatsappAccountId: account, phoneNumber: storePhone, reportedAt: new Date() } });
  });
  const context = { companyId, uploadedByUserId: "test-user", registeredBySessionId: "test-session" };
  return {
    companyId, inCompany,
    messages: () => inCompany(() => prisma.chatMessage.findMany({ orderBy: [{ receivedAt: "asc" }, { id: "asc" }] })),
    contacts: () => inCompany(() => prisma.contact.findMany({ orderBy: { createdAt: "asc" } })),
    provider: (messages: readonly ProviderMessage[], settings: Readonly<{ history?: boolean; person?: ProviderPerson }> = {}) =>
      inCompany(() => registerProviderMessages({ storePhone, person: settings.person ?? carla, history: settings.history ?? false, messages })),
    phone: (protocol: string, content: object, settings: Readonly<{ at?: number; history?: boolean; lid?: string; phone?: PhoneNumber | null }> = {}) => {
      const lid = settings.lid ?? "456@lid";
      const id = `wa-message:v1:${Buffer.from(JSON.stringify([account, lid, protocol])).toString("base64url")}`;
      const parsed = parseMobileMessage({ version: 1, message: { id, accountId: account, chatId: lid, whatsappMessageId: protocol, direction: "incoming", timestamp: sent + (settings.at ?? 0), content } })!;
      const phone = settings.phone === undefined ? buyerPhone : settings.phone;
      return registerMobileMessage({ ...parsed, contact: phone === null ? {} : { phone }, history: settings.history ?? false } as MobileMessageInput, context);
    },
    image: async (bytes: Uint8Array) => {
      const id = randomUUID();
      await inCompany(() => prisma.image.create({ data: { id, storageKey: `images/${id}.jpg`, contentHash: createHash("sha256").update(bytes).digest("hex") } }));
      return id;
    },
    cleanup: () => inCompany(async () => {
      await prisma.chatMessage.deleteMany({ where: { companyId } });
      await prisma.chat.deleteMany({ where: { companyId } });
      await prisma.contact.deleteMany({ where: { companyId } });
      await prisma.linkedStoreNumber.deleteMany({ where: { companyId } });
      await prisma.image.deleteMany({ where: { companyId } });
      await prisma.company.deleteMany({ where: { id: companyId } });
    }),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function using(run: (f: Fixture) => Promise<void>, options?: Parameters<typeof fixture>[0]) {
  const f = await fixture(options);
  try { await run(f); } finally { await f.cleanup(); }
}

const text = (id: string, value: string, at = 0): ProviderMessage => ({ externalMessageId: id as ProviderMessage["externalMessageId"], direction: "incoming", sentAt: new Date(sent + at), content: { type: "text", text: value } });
const photo = (id: string, at = 0): ProviderMessage => ({ externalMessageId: id as ProviderMessage["externalMessageId"], direction: "incoming", sentAt: new Date(sent + at), content: { type: "image", mediaId: `media-${id}`, caption: null } });
const words = (value: string) => ({ type: "text", text: value });
const file = (imageId: string) => ({ type: "image", imageId });

test("a provider person joins the only phone contact with that number", () => using(async (f) => {
  expect(await f.phone("p1", words("hola"))).toMatchObject({ success: true });
  expect(await f.provider([text("w1", "agrega una gorra", 100_000)])).toEqual(ok({ stored: 1, duplicates: 0 }));
  expect(await f.contacts()).toMatchObject([{ whatsappLid: "456@lid", externalUserId: "carla-1", externalStorePhone: storePhone, username: "carla.rios" }]);
  expect(new Set((await f.messages()).map((message) => message.chatId)).size).toBe(1);
}));

test("two contacts with the number, an unreported store number or a different person give a separate contact", async () => {
  await using(async (f) => {
    await f.phone("p1", words("hola"));
    await f.phone("p2", words("hola"), { lid: "789@lid" });
    await f.provider([text("w1", "buenas", 100_000)]);
    expect((await f.contacts()).map((contact) => contact.externalUserId)).toEqual([null, null, "carla-1"]);
  });
  await using(async (f) => {
    await f.phone("p1", words("hola"));
    await f.provider([text("w1", "buenas", 100_000)]);
    expect(await f.contacts()).toHaveLength(2);
  }, { reportsNumber: false });
  await using(async (f) => {
    await f.phone("p1", words("hola"));
    await f.provider([text("w1", "buenas", 100_000)]);
    await f.provider([text("w2", "buenas", 200_000)], { person: { ...carla, externalUserId: parseExternalUserId("carla-2")! } });
    expect((await f.contacts()).map((contact) => contact.externalUserId)).toEqual(["carla-1", "carla-2"]);
  });
});

test("a late phone message enters the chat the provider created", () => using(async (f) => {
  await f.provider([text("w1", "quiero el polo")]);
  expect(await f.phone("p1", words("en M"), { at: 100_000 })).toMatchObject({ success: true });
  expect(await f.contacts()).toMatchObject([{ whatsappLid: "456@lid", externalUserId: "carla-1" }]);
  expect(new Set((await f.messages()).map((message) => message.chatId)).size).toBe(1);
}));

test("both ways storing the same person at once leave one contact", () => using(async (f) => {
  const results = await Promise.all([f.phone("p1", words("quiero 2 gorras")), f.provider([text("w1", "quiero 2 gorras")])]);
  expect(results.every((result) => result.success)).toBe(true);
  expect(await f.contacts()).toHaveLength(1);
  expect(await f.messages()).toHaveLength(1);
}));

test("the option of a list stays whichever way stored the message first", () => using(async (f) => {
  const chosen = (id: string, value: string): ProviderMessage => ({ ...text(id, value), content: { type: "text", text: value, chosenOption: "reply:1" } });
  await f.phone("p1", words("Shalom Cayma"));
  await f.provider([chosen("w1", "Shalom Cayma")]);
  await f.provider([chosen("w2", "Otra agencia")]);
  await f.phone("p2", words("Otra agencia"));
  expect(await f.messages()).toMatchObject([{ whatsappMessageId: "p1", pairedMessageId: "w1", chosenOption: "reply:1" },
    { whatsappMessageId: "w2", pairedMessageId: "p2", chosenOption: "reply:1" }]);
}));

test("a message repeated three times is stored and published once", () => using(async (f) => {
  for (let index = 0; index < 3; index += 1) expect(await f.provider([text("w1", "quiero el polo")])).toMatchObject({ success: true });
  expect(await f.messages()).toHaveLength(1);
  expect(read()).toHaveLength(1);
}));

test("uno más written twice stays two messages", () => using(async (f) => {
  await f.provider([text("w1", "uno más"), text("w2", "uno más", 10_000)]);
  const rows = await f.messages();
  expect(rows).toHaveLength(2);
  expect(rows[1]!.receivedAt.getTime()).toBeGreaterThan(rows[0]!.receivedAt.getTime());
  expect(read()).toEqual(rows.map((row) => row.id));
}));

test("a history copy that arrives as new is published once", () => using(async (f) => {
  await f.phone("p1", words("quiero 2 gorras"));
  expect(await f.provider([text("w1", "quiero 2 gorras", 3000)], { history: true })).toEqual(ok({ stored: 0, duplicates: 1 }));
  expect(await f.messages()).toMatchObject([{ pairedMessageId: "w1", fromHistory: false }]);
  expect(read()).toHaveLength(1);
  await f.provider([text("w2", "y un polo", 100_000)], { history: true });
  expect(read()).toHaveLength(1);
  await f.phone("p2", words("y un polo"), { at: 102_000 });
  expect(await f.messages()).toMatchObject([{ whatsappMessageId: "p1" }, { whatsappMessageId: "w2", pairedMessageId: "p2", fromHistory: false, uploadedByUserId: "test-user" }]);
  expect(read()).toHaveLength(2);
}));

test("a repeated phone upload of a paired message is a duplicate", () => using(async (f) => {
  await f.provider([text("w1", "quiero el polo")]);
  for (let index = 0; index < 2; index += 1) expect(await f.phone("p1", words("quiero el polo"), { at: 2000 })).toMatchObject({ success: true, data: { status: "duplicate" } });
  expect(await f.messages()).toMatchObject([{ whatsappMessageId: "w1", pairedMessageId: "p1" }]);
  expect(read()).toHaveLength(1);
}));

test("a photo that is the phone's file leaves one message", () => using(async (f) => {
  const bytes = await picture(200);
  await f.phone("p1", file(await f.image(bytes)));
  await f.provider([photo("w1", 5000)]);
  expect(await f.messages()).toHaveLength(2);
  expect(await bring(photosDue()[0]!, serving(bytes))).toEqual(ok(undefined));
  expect(await f.messages()).toMatchObject([{ whatsappMessageId: "p1", pairedMessageId: "w1", photoState: null }]);
  expect(await f.inCompany(() => prisma.image.count())).toBe(1);
  expect(read()).toHaveLength(1);
}));

test("two different photos without caption by two ways stay two messages", () => using(async (f) => {
  await f.phone("p1", file(await f.image(await picture(200))));
  await f.provider([photo("w1", 5000)]);
  await bring(photosDue()[0]!, serving(await picture(10)));
  expect((await f.messages()).map((message) => message.photoState)).toEqual([null, null]);
  expect(read()).toHaveLength(2);
}));

test("a phone copy gives its image to the pending photo and the order changes once", () => using(async (f) => {
  const bytes = await picture(200);
  await f.provider([photo("same-id"), text("w2", "en M", 1000)]);
  expect(read()).toEqual([]);
  expect(published.find((event) => event.name === "held_messages_due")?.delaySeconds).toBeGreaterThan(100);
  const imageId = await f.image(bytes);
  expect(await f.phone("same-id", file(imageId))).toMatchObject({ success: true, data: { status: "duplicate" } });
  const rows = await f.messages();
  expect(rows).toMatchObject([{ imageId, photoState: null, pairedMessageId: "same-id" }, { text: "en M" }]);
  expect(read()).toEqual(rows.map((row) => row.id));
  await bring(photosDue()[0]!, serving(bytes));
  expect(read()).toHaveLength(2);
  expect(await f.messages()).toHaveLength(2);
}));

test("a phone copy gives its image to a pending history photo and it is read as new", () => using(async (f) => {
  await f.provider([photo("same-id")], { history: true });
  expect(read()).toEqual([]);
  const imageId = await f.image(await picture(200));
  await f.phone("same-id", file(imageId));
  expect(await f.messages()).toMatchObject([{ imageId, fromHistory: false, uploadedByUserId: "test-user" }]);
  expect(read()).toHaveLength(1);
}));

test("a phone copy of a held text does not go before the photo", () => using(async (f) => {
  await f.provider([photo("w1"), text("w2", "en M", 1000)]);
  expect(await f.phone("p2", words("en M"), { at: 1000 })).toMatchObject({ success: true, data: { status: "duplicate" } });
  expect(read()).toEqual([]);
  expect(await f.messages()).toHaveLength(2);
}));

test("a phone photo with another identifier keeps the place of the pending one", () => using(async (f) => {
  const bytes = await picture(200);
  await f.provider([photo("w1"), text("w2", "en M", 1000)]);
  await f.phone("p1", file(await f.image(bytes)));
  expect(read()).toEqual([]);
  await bring(photosDue()[0]!, serving(bytes));
  const rows = await f.messages();
  expect(rows).toMatchObject([{ whatsappMessageId: "p1", pairedMessageId: "w1" }, { text: "en M" }]);
  expect(read()).toEqual(rows.map((row) => row.id));
}));

test("a worker that finishes after the phone's copy leaves one image and one event", () => using(async (f) => {
  const bytes = await picture(200);
  await f.provider([photo("same-id")]);
  const imageId = await f.image(bytes);
  // The phone's copy arrives while the provider is still serving the bytes.
  await bring(photosDue()[0]!, async (mediaId, signal) => {
    await f.phone("same-id", file(imageId));
    return serving(bytes)(mediaId, signal);
  });
  expect(await f.messages()).toMatchObject([{ imageId }]);
  expect(await f.inCompany(() => prisma.image.count())).toBe(1);
  expect(read()).toHaveLength(1);
}));

test("a phone text waits for a provider photo and is answered as stored", () => using(async (f) => {
  await f.provider([photo("w1")]);
  expect(await f.phone("p1", words("en M"), { at: 1000 })).toMatchObject({ success: true, data: { status: "stored" } });
  expect(read()).toEqual([]);
  expect(published.filter((event) => event.name === "held_messages_due")).toHaveLength(1);
  vi.stubEnv("CHAT_PHOTO_WAIT_SECONDS", "1");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const chatId = (await f.messages())[0]!.chatId;
  await createReleaseHeldMessagesHandler(applicationPublisher)({ companyId: f.companyId, chatId }, { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
  expect(read()).toEqual([(await f.messages())[1]!.id]);
}));

test("a chat without pending photos publishes a phone message at once", () => using(async (f) => {
  await f.phone("p1", words("hola"));
  expect(read()).toHaveLength(1);
  expect(published.filter((event) => event.name === "held_messages_due")).toEqual([]);
}));

test("a message that can never be published does not stop the newer ones of its chat", () => using(async (f) => {
  await f.phone("p1", words("hola"));
  const [first] = await f.messages();
  await f.inCompany(() => prisma.chatMessage.update({ where: { id: first!.id }, data: { eventDispatchedAt: null } }));
  refused = [first!.id];
  published = [];
  expect(await f.phone("p2", words("en M"), { at: 100_000 })).toMatchObject({ success: true, data: { status: "stored" } });
  expect(read()).toHaveLength(1);
  expect(await f.phone("p1", words("hola"))).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
  expect(await f.inCompany(() => releaseChatMessages({ chatId: first!.chatId }))).toEqual(ok({ released: 0 }));
}));

test("a photo that cannot be brought is announced and its text is not read", () => using(async (f) => {
  const gone: FetchPhoto = async () => err({ code: "PHOTO_GONE", message: "Gone" });
  await f.provider([photo("w1"), text("w2", "en M", 1000)]);
  await bring(photosDue()[0]!, gone);
  const rows = await f.messages();
  expect(rows).toMatchObject([{ photoState: "unavailable", imageId: null }, { text: "en M" }]);
  expect(read()).toEqual(rows.map((row) => row.id));
  published = [];
  await f.provider([photo("h1", -100_000)], { history: true });
  await bring(photosDue()[0]!, gone);
  expect(await f.messages()).toHaveLength(2);
  expect(read()).toEqual([]);
}));

test("uno más written twice stays two messages when the phone stored only the second", () => using(async (f) => {
  await f.phone("w2", words("uno más"), { at: 10_000 });
  expect(await f.provider([text("w1", "uno más"), text("w2", "uno más", 10_000)])).toEqual(ok({ stored: 1, duplicates: 1 }));
  const rows = await f.messages();
  expect(rows).toHaveLength(2);
  expect(read().sort()).toEqual(rows.map((row) => row.id).sort());
}));
