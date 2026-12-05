import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { socialPublications } from "@core/src/features/social-publications/composition";
import type { RecordSocialPublicationInput } from "@core/src/features/social-publications/application/record-social-publication";
import * as repository from "@core/src/features/social-publications/infrastructure/social-publication-repository";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T14:15:00Z") }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function fixture(productNames: readonly string[] = ["Casaca", "Blusa"]) {
  const companyId = randomUUID() as CompanyId;
  const access = { companyId, userId: randomUUID() as UserId };
  const productIds: string[] = [];
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Publications", country: "PE" } });
    for (const name of productNames) {
      const id = randomUUID();
      productIds.push(id);
      await prisma.product.create({ data: { id, name, currency: "PEN", qrCode: randomUUID(), status: "active", createdAt: new Date(), updatedAt: new Date() } });
    }
  });
  return { companyId, access, productIds, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.socialPublication.deleteMany();
      await prisma.product.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

const live = (id: string, overrides: Partial<RecordSocialPublicationInput> = {}): RecordSocialPublicationInput => ({
  id, channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120,
  viewCount: null, saveCount: null, shareCount: null, productIds: [], ...overrides,
});

async function inFixture(f: Fixture, body: () => Promise<void>) {
  try { await body(); } finally { await f.cleanup(); }
}

test("stores a start as the instant, with null counts and no products, and reads it back", async () => {
  const f = await fixture();
  const info = vi.spyOn(log, "info");
  await inFixture(f, async () => {
    const id = randomUUID();
    expect(await socialPublications.record(live(id), f.access)).toMatchObject({ success: true });
    await withTenantIsolation(f.companyId, async () => {
      const row = await prisma.socialPublication.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ startedAt: new Date("2026-12-01T01:00:00.000Z"), durationSeconds: 7200, viewCount: null, saveCount: null, shareCount: null, externalId: null });
      expect(await prisma.socialPublicationProduct.count()).toBe(0);
    });
    const events = info.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "social_publication_changed");
    expect(events).toHaveLength(1);
    expect(events[0][0]).toMatchObject({ companyId: f.companyId, userId: f.access.userId, publicationId: id, operation: "record", channel: "tiktok", contentType: "live", productCount: 0, metricCount: 0 });
    const read = await socialPublications.get({ id }, f.access);
    expect(read).toMatchObject({ success: true, data: { id, startedAt: new Date("2026-12-01T01:00:00.000Z"), format: { channel: "tiktok", contentType: "live", durationSeconds: 7200 }, products: [] } });
  });
});

test("stores a start with millisecond precision", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { startedOn: "2026-11-30", startedTime: "20:07" }), f.access);
    const read = await socialPublications.get({ id }, f.access);
    if (!read.success || !read.data) throw new Error("expected a publication");
    expect(read.data.startedAt.toISOString()).toBe("2026-12-01T01:07:00.000Z");
  });
});

test("an edit to no products removes every product row", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { productIds: f.productIds }), f.access);
    expect(await socialPublications.edit(live(id), f.access)).toEqual({ success: true, data: null });
    expect(await socialPublications.get({ id }, f.access)).toMatchObject({ success: true, data: { products: [] } });
  });
});

test("an edit and a delete log social_publication_changed once each, after commit", async () => {
  const f = await fixture();
  const info = vi.spyOn(log, "info");
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { productIds: [f.productIds[0]] }), f.access);
    await socialPublications.edit(live(id, { viewCount: 3, productIds: f.productIds }), f.access);
    await socialPublications.edit(live(randomUUID()), f.access); // not found: no log
    await socialPublications.delete({ id }, f.access);
    await socialPublications.delete({ id }, f.access); // missing: no log
    const events = info.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => fields.event === "social_publication_changed");
    expect(events.map((fields) => fields.operation)).toEqual(["record", "edit", "delete"]);
    expect(events[1]).toMatchObject({ publicationId: id, channel: "tiktok", contentType: "live", productCount: 2, metricCount: 1 });
    expect(events[2]).not.toHaveProperty("channel");
  });
});

test("stores a typed zero apart from not entered", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { channel: "instagram", contentType: "video", durationMinutes: null, viewCount: 0 }), f.access);
    expect(await socialPublications.get({ id }, f.access)).toMatchObject({ success: true, data: { metrics: { viewCount: 0, saveCount: null, shareCount: null } } });
  });
});

test("accepts the current minute and rejects the next one", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    vi.setSystemTime(new Date("2026-12-01T14:15:40Z"));
    expect(await socialPublications.record(live(randomUUID(), { startedOn: "2026-12-01", startedTime: "09:16" }), f.access)).toMatchObject({ success: false, error: { code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START" } });
    const id = randomUUID();
    expect(await socialPublications.record(live(id, { startedOn: "2026-12-01", startedTime: "09:15" }), f.access)).toMatchObject({ success: true });
    expect(await withTenantIsolation(f.companyId, async () => await prisma.socialPublication.count())).toBe(1);
  });
});

test("recording the same id twice in sequence answers already exists the second time and leaves one row", async () => {
  const f = await fixture();
  const info = vi.spyOn(log, "info");
  await inFixture(f, async () => {
    const id = randomUUID();
    expect(await socialPublications.record(live(id), f.access)).toMatchObject({ success: true });
    expect(await socialPublications.record(live(id), f.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId: id } });
    expect(await withTenantIsolation(f.companyId, async () => await prisma.socialPublication.count())).toBe(1);
    expect(info.mock.calls.filter(([fields]) => (fields as { event?: string }).event === "social_publication_changed")).toHaveLength(1);
  });
});

test("recording the same id twice concurrently commits one and answers already exists to the other, leaving one row", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const id = randomUUID();
    const results = await Promise.all([socialPublications.record(live(id), f.access), socialPublications.record(live(id), f.access)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.filter((result) => !result.success)).toMatchObject([{ error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId: id } }]);
    expect(await withTenantIsolation(f.companyId, async () => await prisma.socialPublication.count())).toBe(1);
  });
});

test("recording with another company's publication id answers id conflict and stores nothing", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    const id = randomUUID();
    expect(await socialPublications.record(live(id), b.access)).toMatchObject({ success: true });
    expect(await socialPublications.record(live(id), a.access)).toMatchObject({ success: false, error: { code: "ID_CONFLICT" } });
    expect(await withTenantIsolation(a.companyId, async () => await prisma.socialPublication.count())).toBe(0);
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("recording with another company's product answers product not found and stores nothing", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    const id = randomUUID();
    expect(await socialPublications.record(live(id, { productIds: [a.productIds[0], b.productIds[0]] }), a.access)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
    await withTenantIsolation(a.companyId, async () => {
      expect(await prisma.socialPublication.count()).toBe(0);
      expect(await prisma.socialPublicationProduct.count()).toBe(0);
    });
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("an edit replaces the product set and clears metrics sent as null", async () => {
  const f = await fixture(["Casaca", "Blusa", "Falda"]);
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { channel: "instagram", contentType: "video", durationMinutes: null, viewCount: 100, saveCount: 5, productIds: [f.productIds[0], f.productIds[1]] }), f.access);
    const before = await socialPublications.get({ id }, f.access);
    vi.setSystemTime(new Date("2026-12-01T14:20:00Z"));
    const edited = await socialPublications.edit({ ...live(id, { channel: "instagram", contentType: "video", durationMinutes: null, viewCount: 7, saveCount: null, productIds: [f.productIds[1], f.productIds[2]] }) }, f.access);
    expect(edited).toEqual({ success: true, data: null });
    const after = await socialPublications.get({ id }, f.access);
    expect(after).toMatchObject({ success: true, data: { metrics: { viewCount: 7, saveCount: null, shareCount: null }, products: [{ name: "Blusa" }, { name: "Falda" }] } });
    if (!before.success || !before.data || !after.success || !after.data) throw new Error("expected a publication");
    expect(after.data.updatedAt.getTime()).toBeGreaterThan(before.data.updatedAt.getTime());
  });
});

test("an edit of another company's or an unknown publication answers not found and a failed product leaves the product set intact", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    const id = randomUUID();
    await socialPublications.record(live(id, { productIds: [a.productIds[0]] }), a.access);
    expect(await socialPublications.edit(live(id), b.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
    expect(await socialPublications.edit(live(randomUUID()), a.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
    expect(await socialPublications.edit(live(id, { productIds: [a.productIds[1], b.productIds[0]], durationMinutes: 30 }), a.access)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
    expect(await socialPublications.get({ id }, a.access)).toMatchObject({ success: true, data: { format: { durationSeconds: 7200 }, products: [{ id: a.productIds[0] }] } });
  } finally { await a.cleanup(); await b.cleanup(); }
});

test("deleting a publication removes its product rows, and deleting it again answers not found", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const id = randomUUID();
    await socialPublications.record(live(id, { productIds: f.productIds }), f.access);
    expect(await socialPublications.delete({ id }, f.access)).toEqual({ success: true, data: null });
    await withTenantIsolation(f.companyId, async () => {
      expect(await prisma.socialPublication.count()).toBe(0);
      expect(await prisma.socialPublicationProduct.count()).toBe(0);
    });
    expect(await socialPublications.delete({ id }, f.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
  });
});

/** 25 rows: three share one start so the id decides their order. */
async function seedMany(f: Fixture) {
  const ids = Array.from({ length: 25 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  await withTenantIsolation(f.companyId, async () => await prisma.socialPublication.createMany({
    data: ids.map((id, index) => ({ id, companyId: f.companyId, channel: "whatsapp", contentType: "story",
      startedAt: new Date(Date.UTC(2026, 10, 1, 12, 0) + (index < 3 ? 0 : index) * 3_600_000) })),
  }));
  return ids as SocialPublicationId[];
}

test("lists newest start first and keeps rows with the same start in a stable order across pages", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const ids = await seedMany(f);
    const first = await socialPublications.list({}, f.access);
    const second = await socialPublications.list({ page: 2 }, f.access);
    if (!first.success || !second.success) throw new Error("expected pages");
    expect(first.data).toMatchObject({ page: 1, pageSize: 20, total: 25, lastPage: 2 });
    expect(first.data.items).toHaveLength(20);
    expect(second.data.items).toHaveLength(5);
    const listed = [...first.data.items, ...second.data.items].map((item) => item.id);
    expect(listed.slice(0, 22)).toEqual(ids.slice(3).reverse());
    expect(listed.slice(22)).toEqual(ids.slice(0, 3)); // same start: id ascending
    expect(await socialPublications.list({ page: 3 }, f.access)).toMatchObject({ success: true, data: { items: [], lastPage: 2 } });
  });
});

test("counts the rows before a publication, including same-start rows with a smaller id, to place it on its page", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    const ids = await seedMany(f);
    const startedAt = new Date(Date.UTC(2026, 10, 1, 12, 0));
    expect(await socialPublications.pageOf({ id: ids[0], startedAt }, f.access)).toEqual({ success: true, data: 2 }); // 22 rows before it
    expect(await socialPublications.pageOf({ id: ids[2], startedAt }, f.access)).toEqual({ success: true, data: 2 }); // 24 rows before it
    expect(await socialPublications.pageOf({ id: ids[24], startedAt: new Date(Date.UTC(2026, 10, 1, 12, 0) + 24 * 3_600_000) }, f.access)).toEqual({ success: true, data: 1 });
  });
});

test("lists the two alphabetical product names and the product count, with current product names", async () => {
  const f = await fixture(["Casaca", "Blusa", "Falda"]);
  await inFixture(f, async () => {
    const id = randomUUID();
    const bare = randomUUID();
    await socialPublications.record(live(id, { productIds: f.productIds }), f.access);
    vi.setSystemTime(new Date("2026-12-01T14:16:00Z"));
    await socialPublications.record(live(bare, { startedOn: "2026-11-29" }), f.access);
    await withTenantIsolation(f.companyId, async () => await prisma.product.update({ where: { companyId_id: { companyId: f.companyId, id: f.productIds[1] }, }, data: { name: "Zapato" } }));
    const page = await socialPublications.list({}, f.access);
    if (!page.success) throw new Error("expected a page");
    expect(page.data.items.map((item) => [item.id, item.shownProducts])).toEqual([
      [id, { count: 3, firstNames: ["Casaca", "Falda"] }],
      [bare, { count: 0, firstNames: [] }],
    ]);
    expect(await socialPublications.get({ id }, f.access)).toMatchObject({ success: true, data: { products: [{ name: "Casaca" }, { name: "Falda" }, { name: "Zapato" }] } });
  });
});

test("with publications of two companies, each company's list, detail, edit and delete see and change only its own", async () => {
  const [a, b] = [await fixture(), await fixture()];
  try {
    const mine = randomUUID();
    const theirs = randomUUID();
    await socialPublications.record(live(mine, { productIds: [a.productIds[0]] }), a.access);
    await socialPublications.record(live(theirs, { productIds: [b.productIds[0]] }), b.access);
    expect(await socialPublications.list({}, a.access)).toMatchObject({ success: true, data: { total: 1, items: [{ id: mine }] } });
    expect(await socialPublications.get({ id: theirs }, a.access)).toEqual({ success: true, data: null });
    expect(await socialPublications.edit(live(theirs, { durationMinutes: 5 }), a.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
    expect(await socialPublications.delete({ id: theirs }, a.access)).toMatchObject({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND" } });
    expect(await socialPublications.pageOf({ id: theirs as SocialPublicationId, startedAt: new Date("2026-12-01T01:00:00Z") }, a.access)).toEqual({ success: true, data: 1 });
    expect(await socialPublications.get({ id: theirs }, b.access)).toMatchObject({ success: true, data: { format: { durationSeconds: 7200 }, products: [{ id: b.productIds[0] }] } });
  } finally { await a.cleanup(); await b.cleanup(); }
});

type Row = { channel: string; contentType: string; startedAt: string; viewCount?: number | null };
async function seed(companyId: CompanyId, rows: readonly Row[]) {
  await withTenantIsolation(companyId, async () => {
    for (const row of rows) await prisma.socialPublication.create({ data: { id: randomUUID(), companyId, channel: row.channel, contentType: row.contentType, startedAt: new Date(row.startedAt), viewCount: row.viewCount ?? null } });
  });
}

test("reads the first publication start and the publications between two boundaries", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    await seed(f.companyId, [
      { channel: "tiktok", contentType: "video", startedAt: "2026-11-02T14:00:00Z", viewCount: 10 },
      { channel: "whatsapp", contentType: "story", startedAt: "2026-11-09T05:00:00Z" },       // exactly the first boundary: included
      { channel: "instagram", contentType: "story", startedAt: "2026-11-16T04:59:59.999Z" },  // last millisecond: included
      { channel: "tiktok", contentType: "photo", startedAt: "2026-11-16T05:00:00Z", viewCount: 5 }, // exactly the last boundary: excluded
    ]);
    const first = await withTenantIsolation(f.companyId, () => repository.firstPublicationStart());
    expect(first).toEqual({ success: true, data: new Date("2026-11-02T14:00:00Z") });
    const between = await withTenantIsolation(f.companyId, () => repository.publicationsStartedBetween(new Date("2026-11-09T05:00:00Z"), new Date("2026-11-16T05:00:00Z")));
    expect(between).toMatchObject({ success: true, data: expect.arrayContaining([
      { startedAt: new Date("2026-11-09T05:00:00Z"), format: { channel: "whatsapp", contentType: "story" }, viewCount: null },
      { startedAt: new Date("2026-11-16T04:59:59.999Z"), format: { channel: "instagram", contentType: "story" }, viewCount: null },
    ]) });
    expect(between.success && between.data).toHaveLength(2);
  });
});

test("answers a null first start for a store without publications and fails the read with the id of a stored publication that breaks the rules", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    expect(await withTenantIsolation(f.companyId, () => repository.firstPublicationStart())).toEqual({ success: true, data: null });
    await seed(f.companyId, [{ channel: "tiktok", contentType: "story", startedAt: "2026-11-10T10:00:00Z" }]);
    const result = await withTenantIsolation(f.companyId, () => repository.publicationsStartedBetween(new Date("2026-11-09T05:00:00Z"), new Date("2026-11-16T05:00:00Z")));
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  });
});

test("never returns another company's publications", async () => {
  const mine = await fixture(), other = await fixture();
  try {
    await seed(other.companyId, [{ channel: "tiktok", contentType: "video", startedAt: "2026-11-10T10:00:00Z" }]);
    expect(await withTenantIsolation(mine.companyId, () => repository.firstPublicationStart())).toEqual({ success: true, data: null });
    const between = await withTenantIsolation(mine.companyId, () => repository.publicationsStartedBetween(new Date("2026-11-09T05:00:00Z"), new Date("2026-11-16T05:00:00Z")));
    expect(between).toEqual({ success: true, data: [] });
  } finally { await mine.cleanup(); await other.cleanup(); }
});

test("the weekly read reads publications after the duration rename", async () => {
  const f = await fixture();
  await inFixture(f, async () => {
    await withTenantIsolation(f.companyId, async () => {
      await prisma.socialPublication.create({ data: { id: randomUUID(), companyId: f.companyId, channel: "tiktok", contentType: "live", startedAt: new Date("2026-11-10T10:00:00Z"), durationSeconds: 5400 } });
      await prisma.socialPublication.create({ data: { id: randomUUID(), companyId: f.companyId, channel: "tiktok", contentType: "video", startedAt: new Date("2026-11-11T10:00:00Z"), durationSeconds: 15, externalId: "7301", viewCount: 4600 } });
    });
    const between = await withTenantIsolation(f.companyId, () => repository.publicationsStartedBetween(new Date("2026-11-09T05:00:00Z"), new Date("2026-11-16T05:00:00Z")));
    expect(between).toMatchObject({ success: true, data: expect.arrayContaining([
      { startedAt: new Date("2026-11-10T10:00:00Z"), format: { channel: "tiktok", contentType: "live", durationSeconds: 5400 }, viewCount: null },
      { startedAt: new Date("2026-11-11T10:00:00Z"), format: { channel: "tiktok", contentType: "video", durationSeconds: 15 }, viewCount: 4600 },
    ]) });
  });
});
