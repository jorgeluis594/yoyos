import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { wallTimeToInstant } from "@shared/store-time";
import { err } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storeOnce } from "@core/src/features/chats/store-mobile-message";
import type { NewMobileMessage } from "@core/src/features/chats/domain/mobile-message";
import { publicationWeeksPathStatements } from "@core/src/features/social-publications/infrastructure/publication-weeks-read";
import { createPublicationWeeks, readCompanyWeeks } from "@core/src/composition/publication-weeks";
import { createSalesStore, type SalesStore } from "../../tests/support/sales-summary-seed";

const lima = (day: string, time = "00:00") => wallTimeToInstant({ day, time }, "America/Lima");
const stores: SalesStore[] = [];
let setNow: (now: Date) => void;
let orderNumber = 1001;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: lima("2026-12-02", "10:00") }); setNow = (now) => vi.setSystemTime(now); });
afterEach(async () => {
  vi.useRealTimers(); vi.restoreAllMocks();
  for (const store of stores.splice(0)) {
    await withTenantIsolation(store.companyId, async () => {
      await prisma.socialPublication.deleteMany(); await prisma.chatMessage.deleteMany(); await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
    });
    await store.dispose();
  }
});

async function store(name: string) { const created = await createSalesStore(name); stores.push(created); return created; }
const access = (shop: SalesStore) => ({ companyId: shop.companyId as CompanyId, userId: shop.sellerId });
const read = (shop: SalesStore) => createPublicationWeeks({ read: readCompanyWeeks, cacheSeconds: 0, clock: () => new Date(), timeZone: "America/Lima" }).read(access(shop));

type Format = { channel: string; contentType: string };
const live: Format = { channel: "tiktok", contentType: "live" }, video: Format = { channel: "tiktok", contentType: "video" }, status: Format = { channel: "whatsapp", contentType: "story" };

async function publish(shop: SalesStore, at: Date, format: Format, viewCount: number | null = null) {
  await withTenantIsolation(shop.companyId, async () => { await prisma.socialPublication.create({ data: { id: randomUUID(), companyId: shop.companyId, ...format, startedAt: at, viewCount } }); });
}
/** A chat created at `createdAt` (its first stored message) whose contact first wrote at `firstIncomingAt`. */
async function chat(shop: SalesStore, createdAt: Date, firstIncomingAt: Date | null = createdAt) {
  await withTenantIsolation(shop.companyId, async () => {
    const contact = await prisma.contact.create({ data: { whatsappAccountId: `${randomUUID()}@lid`, whatsappLid: `${randomUUID()}@lid` } });
    await prisma.chat.create({ data: { contactId: contact.id, createdAt, firstIncomingAt } });
  });
}
const sell = (shop: SalesStore, at: Date) => shop.sell({ number: orderNumber++, createdAt: at, items: 50 });

/** Stores at the reception time the test states: core takes it from its clock, under the contact lock. */
async function storeAt(input: NewMobileMessage & Readonly<{ receivedAt?: Date }>) {
  // The file already fakes the date: only the time moves, and it goes back.
  const previous = Date.now();
  vi.setSystemTime(input.receivedAt!);
  try { return await storeOnce(input); }
  finally { vi.setSystemTime(previous); }
}
const message = (companyId: string, contact: string, key: string, sentAt: Date | null, receivedAt: Date, direction: "incoming" | "outgoing" = "incoming") => ({
  id: randomUUID(), companyId, uploadedByUserId: "uploader", registeredBySessionId: "session", externalId: `wa-message:v1:${Buffer.from(JSON.stringify(["999@lid", `${contact}@lid`, key])).toString("base64url")}`, accountId: "999@lid", remoteChatId: `${contact}@lid`,
  whatsappMessageId: key, direction, sentAt, receivedAt, contact: {}, history: false, content: { type: "text", text: key },
}) as unknown as NewMobileMessage & { receivedAt: Date };

type WeekRow = { label: { week: string; withYear: boolean }; publications: { total: number; byKind: Record<string, number> }; views: number | null; newChats: number; sales: number; salesPerChat: number | null };
async function weeksOf(shop: SalesStore) {
  const json = await read(shop);
  if (json.state !== "weeks") throw new Error(`expected weeks, got ${json.state}`);
  return json as typeof json & { weeks: WeekRow[] };
}

/** A store linked on 1 sep with publications and one chat per week, from which the other scenarios take their rows. */
async function historyStore(name: string) {
  const shop = await store(name);
  await chat(shop, lima("2026-09-01", "09:00"));
  await publish(shop, lima("2026-09-02", "09:00"), video, 10);
  return shop;
}

describe("the weekly read", () => {
  test("on 2 dic 2026 a store with history since September shows the 8 weeks from 5 oct to 23 nov", async () => {
    const shop = await historyStore("History");
    const json = await weeksOf(shop);
    expect(json.weeks.map((row) => row.label.week)).toEqual(["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"]);
    expect(json.weeks.every((row) => !row.label.withYear)).toBe(true);
    expect(json.linkNoticeShown).toBe(false);
  });

  test("builds the week of 9 nov as 5 (1 live · 1 video · 3 estados), 4 600 views, 19 new chats, 9 sales, 47 %", async () => {
    const shop = await historyStore("Example week");
    await publish(shop, lima("2026-11-09", "10:00"), live, 800);
    await publish(shop, lima("2026-11-10", "10:00"), video, 4600);
    for (const day of ["2026-11-11", "2026-11-12", "2026-11-13"]) await publish(shop, lima(day, "10:00"), status);
    for (let i = 0; i < 19; i++) await chat(shop, lima("2026-11-09", "00:00"));
    for (let i = 0; i < 9; i++) await sell(shop, lima("2026-11-12", "12:00"));
    const row = (await weeksOf(shop)).weeks.find((week) => week.label.week === "2026-11-09")!;
    expect(row).toMatchObject({ publications: { total: 5, byKind: { live: 1, video: 1, photo: 0, story: 0, status: 3 } }, views: 4600, newChats: 19, sales: 9, salesPerChat: 47 });
  });

  test("counts a returning contact only in the week of its first message", async () => {
    const shop = await historyStore("Returning");
    const first = message(shop.companyId, "2001", "r1", lima("2026-11-03", "10:00"), lima("2026-11-03", "10:00"));
    expect(await storeAt(first)).toMatchObject({ success: true });
    for (const [key, day] of [["r2", "2026-11-10"], ["r3", "2026-11-17"]] as const) await storeAt(message(shop.companyId, "2001", key, lima(day, "10:00"), lima(day, "10:00")));
    expect((await weeksOf(shop)).weeks.map((row) => row.newChats)).toEqual([0, 0, 0, 0, 1, 0, 0, 0]);
  });

  test("counts a contact the store wrote first on Sunday 8 nov in the week of 9 nov when it replies on Monday", async () => {
    const shop = await historyStore("Seller first");
    await storeAt(message(shop.companyId, "2002", "out", lima("2026-11-08", "15:00"), lima("2026-11-08", "15:00"), "outgoing"));
    await storeAt(message(shop.companyId, "2002", "reply", lima("2026-11-09", "09:00"), lima("2026-11-09", "09:00")));
    const weeks = (await weeksOf(shop)).weeks;
    expect(weeks.find((row) => row.label.week === "2026-11-02")!.newChats).toBe(0);
    expect(weeks.find((row) => row.label.week === "2026-11-09")!.newChats).toBe(1);
  });

  test("counts a message sent Sunday 8 nov 23:50 Lima and stored Monday 00:20 in the week of 2 nov", async () => {
    const shop = await historyStore("Sent vs stored");
    await storeAt(message(shop.companyId, "2003", "late", lima("2026-11-08", "23:50"), lima("2026-11-09", "00:20")));
    const weeks = (await weeksOf(shop)).weeks;
    expect(weeks.find((row) => row.label.week === "2026-11-02")!.newChats).toBe(1);
    expect(weeks.find((row) => row.label.week === "2026-11-09")!.newChats).toBe(0);
  });

  test("a store linked on Wednesday 4 nov with older publications starts at the week of 9 nov and shows the link notice", async () => {
    const shop = await store("Linked late");
    await publish(shop, lima("2026-09-02", "09:00"), video);
    await chat(shop, lima("2026-11-04", "11:00"));
    const json = await weeksOf(shop);
    expect(json.weeks.map((row) => row.label.week)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23"]);
    expect(json.linkNoticeShown).toBe(true);
  });

  test("a store with publications and no stored message reads no_messages", async () => {
    const shop = await store("No messages");
    await publish(shop, lima("2026-09-02", "09:00"), video);
    expect(await read(shop)).toEqual({ state: "no_messages" });
  });

  test("a store with no publication reads no_publications even with chats", async () => {
    const shop = await store("No publications");
    await chat(shop, lima("2026-09-01"));
    expect(await read(shop)).toEqual({ state: "no_publications" });
  });

  test("a store whose first shown week is 30 nov reads not_enough_weeks until 13 dic and two weeks on 14 dic", async () => {
    const shop = await store("Not enough");
    await chat(shop, lima("2026-09-01"));
    await publish(shop, lima("2026-11-30", "09:00"), video);
    expect(await read(shop)).toEqual({ state: "not_enough_weeks", availableFrom: { week: "2026-12-14", withYear: false } });
    setNow(lima("2026-12-13", "23:00"));
    expect((await read(shop)).state).toBe("not_enough_weeks");
    setNow(lima("2026-12-14", "00:30"));
    expect((await weeksOf(shop)).weeks.map((row) => row.label.week)).toEqual(["2026-11-30", "2026-12-07"]);
  });

  test("a stored publication that breaks the rules makes the read fail and logs the stored data event once", async () => {
    const shop = await historyStore("Invalid row");
    await publish(shop, lima("2026-11-10", "09:00"), { channel: "tiktok", contentType: "story" });
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    expect(await read(shop)).toEqual({ state: "failed" });
    expect(error.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "social_publication_invalid_stored_data")).toHaveLength(1);
    expect(error.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "publication_weeks_read_failed")).toHaveLength(1);
  });

  test("issues exactly the publicationWeeksPathStatements count for the weeks state", async () => {
    const shop = await historyStore("Statements");
    const pg = await import("pg");
    const original = pg.Client.prototype.query;
    const issued: string[] = [];
    const spy = vi.spyOn(pg.Client.prototype, "query").mockImplementation(function (this: unknown, ...args: unknown[]) {
      const first = args[0];
      issued.push(typeof first === "string" ? first : (first as { text?: string } | undefined)?.text ?? "");
      return (original as (...rest: unknown[]) => unknown).apply(this, args);
    } as never);
    try { await weeksOf(shop); } finally { spy.mockRestore(); }
    const start = issued.findIndex((text) => /REPEATABLE READ/i.test(text));
    const end = issued.findIndex((text, index) => index > start && /^\s*COMMIT/i.test(text));
    const statements = issued.slice(start + 1, end).filter((text) => !/^\s*(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/i.test(text));
    expect(statements).toHaveLength(publicationWeeksPathStatements.weeks);
  });

  test("two companies each read only their own weeks", async () => {
    const mine = await historyStore("Mine"), other = await historyStore("Other");
    for (let i = 0; i < 3; i++) await chat(other, lima("2026-11-10", "10:00"));
    await sell(other, lima("2026-11-10", "12:00"));
    await publish(other, lima("2026-11-10", "12:00"), status);
    const mineWeek = (await weeksOf(mine)).weeks.find((row) => row.label.week === "2026-11-09")!;
    const otherWeek = (await weeksOf(other)).weeks.find((row) => row.label.week === "2026-11-09")!;
    expect(mineWeek).toMatchObject({ newChats: 0, sales: 0, publications: { total: 0 } });
    expect(otherWeek).toMatchObject({ newChats: 3, sales: 1, publications: { total: 1 } });
  });

  test("serves a second read within the TTL from the cache and reads again in a new week", async () => {
    const shop = await historyStore("Cache");
    const service = createPublicationWeeks({ read: readCompanyWeeks, cacheSeconds: 60, clock: () => new Date(), timeZone: "America/Lima" });
    const first = await service.read(access(shop));
    await chat(shop, lima("2026-11-10", "10:00")); // written after the first read, invisible while cached
    expect(await service.read(access(shop))).toEqual(first);
    setNow(lima("2026-12-07", "00:00"));  // next Monday: new key, fresh read
    const next = await service.read(access(shop));
    expect(next.state === "weeks" && next.weeks.at(-1)?.label.week).toBe("2026-11-30");
    expect(next.state === "weeks" && next.weeks.find((row) => row.label.week === "2026-11-09")?.newChats).toBe(1);
  });

  test("does not cache a failed read", async () => {
    const shop = await historyStore("Failed");
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    let failing = true;
    const service = createPublicationWeeks({
      read: (who) => (failing ? Promise.resolve(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down", step: "new_chats" } as const)) : readCompanyWeeks(who)),
      cacheSeconds: 60, clock: () => new Date(), timeZone: "America/Lima",
    });
    expect(await service.read(access(shop))).toEqual({ state: "failed" });
    failing = false;
    expect((await service.read(access(shop))).state).toBe("weeks");
  });
});
