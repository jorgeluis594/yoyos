import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { getCompanyId, prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createPgBossProvider } from "@core/src/shared/events/infrastructure/pg-boss-provider";
import type { AppEvents } from "@core/src/shared/events/application/app-events";
import type { NetworkVideo } from "@core/src/features/social-publications/domain/imported-video";
import type { SocialNetworkError, VideoPage } from "@core/src/features/social-publications/application/social-network";

// The network and the event bus are fakes; the handler, tenant isolation, seal, repositories, the SQL function and the queue are real.
const { network, publishEvent } = vi.hoisted(() => ({
  network: { list: vi.fn(), refresh: vi.fn() },
  publishEvent: vi.fn(),
}));
vi.mock("@core/src/features/social-publications/infrastructure/social-network", () => ({
  configuredSocialNetwork: () => ({ listVideos: network.list, refreshAccess: network.refresh }),
}));
vi.mock("@core/src/composition/event-bus", () => ({ applicationEventBus: () => ({ publishEvent, provider: { publish: vi.fn() } }) }));

import { importSocialAccountVideos } from "@core/src/composition/event-handlers";
import { importSocialAccountVideosHandler, requestSocialAccountImportsJob } from "@core/src/features/social-publications/import-composition";
import { sealStoredAccess } from "@core/src/features/social-publications/infrastructure/access-seal";
import { socialAccountEnv } from "@core/src/features/social-publications/infrastructure/social-account-env";
import * as imports from "@core/src/features/social-publications/infrastructure/social-import-repository";
import type { SealedAccess, SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";
import type { ImportedPublication } from "@core/src/features/social-publications/domain/imported-video";
import type { ExternalPublicationId, SocialPublicationId, TypedCount } from "@core/src/features/social-publications/domain/social-publication";

const context = { signal: new AbortController().signal, attempt: 1 };
const baseTime = new Date("2025-11-30T00:00:00Z").getTime();

/** Newest first, like the network: video `n` is published `n` days before the base. */
const catalog = (count: number, overrides: (n: number) => Partial<NetworkVideo> = () => ({})): NetworkVideo[] =>
  Array.from({ length: count }, (_, n) => ({ externalId: `video-${n}`, publishedAt: new Date(baseTime - n * 86_400_000), durationSeconds: 15, viewCount: 4600, shareCount: 12, ...overrides(n) }));

/** Serves the catalog in pages of 20 by cursor (the last item's time in ms), the way the video list does. */
function serve(videos: NetworkVideo[], pageSize = 20) {
  network.list.mockImplementation(async (_token: string, cursor: number | null): Promise<ReturnType<typeof ok<VideoPage>>> => {
    const rest = videos.filter((video) => cursor === null || video.publishedAt!.getTime() < cursor);
    const items = rest.slice(0, pageSize);
    return ok({ videos: items, cursor: items.length > 0 ? items[items.length - 1].publishedAt!.getTime() : null, hasMore: rest.length > pageSize });
  });
}
const failing = (code: SocialNetworkError["code"], extra: Partial<SocialNetworkError> = {}) => err({ code, message: code, ...extra });

async function company(name = "Import") {
  const companyId = randomUUID() as CompanyId;
  const connectionId = randomUUID() as SocialAccountConnectionId;
  const sealed = sealStoredAccess({ accessToken: "access-1", accessExpiresAt: new Date(Date.now() + 3_600_000), refreshToken: "refresh-1" }, socialAccountEnv.tokenKey!);
  if (!sealed.success) throw new Error("seal failed");
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name, country: "PE" } });
    await prisma.socialAccountConnection.create({ data: { id: connectionId, channel: "tiktok", accountId: "open-id", displayName: "Kira Store", status: "connected",
      access: sealed.data, connectedByUserId: "user-1", connectedAt: new Date() } });
  });
  return { companyId, connectionId, sealed: sealed.data, payload: { companyId, connectionId },
    run: (occurredAt = new Date()) => importSocialAccountVideosHandler({ companyId, connectionId }, { eventId: randomUUID(), occurredAt: occurredAt.toISOString() }, context),
    publications: () => withTenantIsolation(companyId, async () => await prisma.socialPublication.findMany({ orderBy: { startedAt: "desc" } })),
    connection: () => withTenantIsolation(companyId, async () => await prisma.socialAccountConnection.findFirstOrThrow()),
    async cleanup() {
      await withTenantIsolation(companyId, async () => {
        await prisma.socialPublication.deleteMany();
        await prisma.socialAccountConnection.deleteMany();
        await prisma.company.delete({ where: { id: companyId } });
      });
    } };
}

const companies: Array<Awaited<ReturnType<typeof company>>> = [];
const fresh = async (name?: string) => { const created = await company(name); companies.push(created); return created; };
beforeEach(() => { network.list.mockReset(); network.refresh.mockReset(); publishEvent.mockReset(); });
afterEach(async () => { await Promise.all(companies.splice(0).map((created) => created.cleanup())); });

describe("importing videos", () => {
  it("imports 47 videos, and a second run with changed views updates the row and keeps start, duration and format", async () => {
    const f = await fresh();
    serve(catalog(47));
    expect(await f.run()).toEqual(ok(undefined));
    const first = await f.publications();
    expect(first).toHaveLength(47);
    expect(first[0]).toMatchObject({ channel: "tiktok", contentType: "video", durationSeconds: 15, viewCount: 4600, shareCount: 12, saveCount: null, externalId: "video-0" });
    const connection = await f.connection();
    expect(connection.firstImportCompletedAt).toBeInstanceOf(Date);
    expect(connection.lastImportSucceededAt).toBeInstanceOf(Date);
    expect(network.list).toHaveBeenCalledTimes(3);

    serve(catalog(47, (n) => n === 0 ? { viewCount: 5200, durationSeconds: 99, publishedAt: new Date(baseTime + 1000) } : {}));
    await f.run(new Date(Date.now() + 1000));
    const second = await f.publications();
    expect(second).toHaveLength(47);
    const changed = second.find((row) => row.externalId === "video-0")!;
    expect(changed).toMatchObject({ viewCount: 5200, durationSeconds: 15, contentType: "video", startedAt: first[0].startedAt });
  });

  it("writes no row for a page whose counts did not change and reports them unchanged", async () => {
    const f = await fresh();
    const rows = (counts: Partial<Pick<ImportedPublication, "viewCount" | "shareCount">> = {}): ImportedPublication[] => catalog(3).map((video) => ({
      id: randomUUID() as SocialPublicationId, channel: "tiktok", contentType: "video", externalId: video.externalId as ExternalPublicationId, startedAt: video.publishedAt!, durationSeconds: null,
      viewCount: (counts.viewCount ?? 10) as TypedCount, shareCount: (counts.shareCount ?? 1) as TypedCount }));
    await withTenantIsolation(f.companyId, async () => {
      expect(await imports.upsertImportedPublications(rows())).toEqual(ok({ inserted: 3, updated: 0 }));
      const versions = async () => (await prisma.$queryRaw<{ xmin: string }[]>`SELECT xmin::text FROM "SocialPublication" ORDER BY "externalId"`).map((row) => row.xmin);
      const before = await versions();
      expect(await imports.upsertImportedPublications(rows())).toEqual(ok({ inserted: 0, updated: 0 }));
      expect(await versions()).toEqual(before);
    });
  });

  it("a refresh that does not return a count keeps the stored one and a returned zero stores zero", async () => {
    const f = await fresh();
    serve(catalog(2));
    await f.run();
    serve(catalog(2, (n) => n === 0 ? { viewCount: null, shareCount: 0 } : { viewCount: null, shareCount: null }));
    await f.run(new Date(Date.now() + 1000));
    const rows = await f.publications();
    expect(rows.find((row) => row.externalId === "video-0")).toMatchObject({ viewCount: 4600, shareCount: 0 });
    expect(rows.find((row) => row.externalId === "video-1")).toMatchObject({ viewCount: 4600, shareCount: 12 });
  });

  it("a manual publication without external id never collides with an imported one", async () => {
    const f = await fresh();
    await withTenantIsolation(f.companyId, async () => await prisma.socialPublication.createMany({ data: [
      { id: randomUUID(), channel: "tiktok", contentType: "video", startedAt: new Date(baseTime), externalId: null },
      { id: randomUUID(), channel: "tiktok", contentType: "video", startedAt: new Date(baseTime - 1000), externalId: null },
    ] }));
    serve(catalog(3));
    await f.run();
    expect(await f.publications()).toHaveLength(5);
  });

  it("writes a page under the company's isolation and another company's video with the same id is a separate row", async () => {
    const a = await fresh("Import A");
    const b = await fresh("Import B");
    serve(catalog(2));
    await a.run();
    await b.run();
    expect((await a.publications()).map((row) => row.externalId).sort()).toEqual(["video-0", "video-1"]);
    expect((await b.publications()).map((row) => row.externalId).sort()).toEqual(["video-0", "video-1"]);
    expect(new Set([...(await a.publications()), ...(await b.publications())].map((row) => row.id)).size).toBe(4);
    await withTenantIsolation(randomUUID(), async () => expect(await prisma.socialPublication.count()).toBe(0));
  });

  it("a failed attempt keeps the pages already saved and the retry adds the rest without duplicates", async () => {
    const f = await fresh();
    const all = catalog(47);
    serve(all);
    const serving = network.list.getMockImplementation()!;
    network.list.mockImplementationOnce(serving).mockImplementationOnce(async () => failing("SOCIAL_NETWORK_UNAVAILABLE"));
    expect(await f.run()).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE", retryable: true } });
    expect(await f.publications()).toHaveLength(20);
    expect((await f.connection()).lastImportSucceededAt).toBeNull();
    network.list.mockImplementation(serving);
    expect(await f.run()).toEqual(ok(undefined));
    expect(await f.publications()).toHaveLength(47);
  });

  it("an access rejected on refresh turns the connection to reconnect without access, keeps every publication and the next daily run skips it", async () => {
    const f = await fresh();
    serve(catalog(3));
    await f.run();
    await withTenantIsolation(f.companyId, async () => await prisma.socialAccountConnection.updateMany({ data: { access: f.sealed as never } }));
    network.list.mockImplementation(async () => failing("ACCESS_REJECTED", { reason: "revoked" }));
    network.refresh.mockImplementation(async () => failing("ACCESS_REJECTED", { reason: "expired" }));
    expect(await f.run(new Date(Date.now() + 1000))).toEqual(ok(undefined));
    expect(await f.connection()).toMatchObject({ status: "reconnect", access: null });
    expect(await f.publications()).toHaveLength(3);
    const listed = await imports.listConnectedAccounts(new Date(Date.now() + 86_400_000));
    expect(listed.success && listed.data.filter((account) => account.connectionId === f.connectionId)).toEqual([]);
    network.list.mockClear();
    expect(await f.run(new Date(Date.now() + 2000))).toEqual(ok(undefined));
    expect(network.list).not.toHaveBeenCalled();
  });

  it("refreshes an access that is about to expire and saves the rotated one", async () => {
    const f = await fresh();
    const soon = sealStoredAccess({ accessToken: "old", accessExpiresAt: new Date(Date.now() + 60_000), refreshToken: "refresh-old" }, socialAccountEnv.tokenKey!);
    if (!soon.success) throw new Error("seal");
    await withTenantIsolation(f.companyId, async () => await prisma.socialAccountConnection.updateMany({ data: { access: soon.data as never } }));
    network.refresh.mockImplementation(async () => ok({ accessToken: "new", accessExpiresAt: new Date(Date.now() + 7_200_000), refreshToken: "refresh-new", accountId: "open-id", scopes: [] }));
    serve(catalog(1));
    expect(await f.run()).toEqual(ok(undefined));
    expect(network.refresh.mock.calls[0][0]).toBe("refresh-old");
    expect(network.list.mock.calls[0][0]).toBe("new");
    const stored = (await f.connection()).access as unknown as SealedAccess;
    expect(Buffer.from(stored).equals(Buffer.from(soon.data))).toBe(false);
  });
});

describe("the daily run", () => {
  it("publishes one event per connected account not imported since 00:00 Lima, each inside that company's context, and none for reconnect or already imported accounts", async () => {
    const pending = await fresh("Daily pending");
    const reconnect = await fresh("Daily reconnect");
    const done = await fresh("Daily done");
    await withTenantIsolation(reconnect.companyId, async () => await prisma.socialAccountConnection.updateMany({ data: { status: "reconnect", access: null } }));
    await withTenantIsolation(done.companyId, async () => await prisma.socialAccountConnection.updateMany({ data: { lastImportSucceededAt: new Date() } }));
    const seen: Array<{ context: string; payload: unknown }> = [];
    publishEvent.mockImplementation(async (_name: string, payload: unknown) => { seen.push({ context: getCompanyId(), payload }); return ok(undefined); });
    expect(await requestSocialAccountImportsJob(publishEvent)(context)).toEqual(ok(undefined));
    const mine = seen.filter(({ payload }) => [pending, reconnect, done].some((f) => (payload as { companyId: string }).companyId === f.companyId));
    expect(mine).toEqual([{ context: pending.companyId, payload: { companyId: pending.companyId, connectionId: pending.connectionId } }]);
    expect(publishEvent).toHaveBeenCalledWith("social_account_import_requested", expect.anything());
  });

  it("fails retryably when a publication fails and republishes only for the stores not yet imported on the retry", async () => {
    const f = await fresh("Daily retry");
    publishEvent.mockImplementation(async () => err({ code: "EVENT_BUS_UNAVAILABLE", message: "down" }));
    expect(await requestSocialAccountImportsJob(publishEvent)(context)).toMatchObject({ success: false, error: { retryable: true } });
    await withTenantIsolation(f.companyId, async () => await prisma.socialAccountConnection.updateMany({ data: { lastImportSucceededAt: new Date() } }));
    publishEvent.mockClear();
    publishEvent.mockImplementation(async () => ok(undefined));
    await requestSocialAccountImportsJob(publishEvent)(context);
    expect(publishEvent.mock.calls.filter(([, payload]) => (payload as { companyId: string }).companyId === f.companyId)).toEqual([]);
  });
});

describe("the import queue", () => {
  it("retries a failing import four times and the dead letter marks the failure, then the next run adds the rest and clears it", async () => {
    const f = await fresh();
    const suffix = randomUUID().slice(0, 8);
    const { deadLetter } = importSocialAccountVideos.policy;
    const definition = { ...importSocialAccountVideos, id: `import-social-account-videos-${suffix}`,
      policy: { ...importSocialAccountVideos.policy, retryDelaySeconds: 0, deadLetter: { ...deadLetter!, id: `record-social-account-import-failure-${suffix}`, policy: { ...deadLetter!.policy, retryDelaySeconds: 1 } } } };
    const all = catalog(47);
    serve(all);
    const serving = network.list.getMockImplementation()!;
    network.list.mockImplementation(async (token: string, cursor: number | null, signal: AbortSignal) =>
      cursor === null ? serving(token, cursor, signal) : failing("SOCIAL_NETWORK_UNAVAILABLE"));
    const connectionString = process.env.DATABASE_URL!;
    const producer = createPgBossProvider<AppEvents>({ connectionString, subscriptions: [definition] });
    const worker = createPgBossProvider<AppEvents>({ connectionString, subscriptions: [definition], consume: true });
    const pool = new pg.Pool({ connectionString });
    const queues = [definition.id, definition.policy.deadLetter!.id];
    try {
      await producer.start();
      await worker.start();
      expect((await worker.subscribe(definition)).success).toBe(true);
      const eventId = randomUUID();
      expect(await withTenantIsolation(f.companyId, () => producer.publish("social_account_import_requested", f.payload, { eventId, occurredAt: new Date().toISOString() }))).toEqual(ok(undefined));
      await vi.waitFor(async () => expect((await f.connection()).lastImportFailedAt).toBeInstanceOf(Date), { timeout: 30_000, interval: 200 });
      expect(network.list.mock.calls.filter(([, cursor]) => cursor === null)).toHaveLength(4);
      expect(await f.publications()).toHaveLength(20);
      await vi.waitFor(async () => expect((await pool.query("SELECT 1 FROM pgboss.job WHERE name = $1 AND data->'metadata'->>'eventId' = $2 AND state = 'failed'", [definition.id, eventId])).rowCount).toBe(0), { timeout: 15_000, interval: 200 });
    } finally {
      await worker.stop();
      await producer.stop();
      await pool.query("DELETE FROM pgboss.job WHERE name = ANY($1)", [queues]);
      await pool.query("DELETE FROM pgboss.queue WHERE name = ANY($1)", [queues]);
      await pool.end();
    }
    network.list.mockImplementation(serving);
    expect(await f.run()).toEqual(ok(undefined));
    expect(await f.publications()).toHaveLength(47);
    expect(await f.connection()).toMatchObject({ lastImportFailedAt: null });
  });
});
