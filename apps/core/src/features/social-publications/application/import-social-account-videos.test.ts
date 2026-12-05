import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId, SealedAccess, StoredAccess, GrantedAccess } from "@core/src/features/social-publications/domain/social-account-connection";
import type { NetworkVideo } from "@core/src/features/social-publications/domain/imported-video";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";
import type { SocialNetworkError, VideoPage } from "@core/src/features/social-publications/application/social-network";
import { importSocialAccountVideos, type ConnectionForImport, type ImportDependencies } from "@core/src/features/social-publications/application/import-social-account-videos";

const companyId = "11111111-1111-4111-8111-111111111111" as CompanyId;
const connectionId = "22222222-2222-4222-8222-222222222222" as SocialAccountConnectionId;
const payload = { companyId, connectionId };
const now = new Date("2026-12-04T11:00:00Z");
const metadata = { eventId: "e1", occurredAt: "2026-12-04T10:59:00.000Z" };
const sealed = new Uint8Array([1, 2, 3]) as SealedAccess;
const storedAccess: StoredAccess = { accessToken: "access-1", accessExpiresAt: new Date("2026-12-04T13:00:00Z"), refreshToken: "refresh-1" };
const connection: ConnectionForImport = { id: connectionId, channel: "tiktok", status: "connected", access: sealed, lastImportSucceededAt: null };
const video = (id: string, overrides: Partial<NetworkVideo> = {}): NetworkVideo => ({ externalId: id, publishedAt: new Date("2025-11-24T00:00:00Z"), durationSeconds: 15, viewCount: 4600, shareCount: 12, ...overrides });
const page = (ids: string[], cursor: number | null, hasMore: boolean): VideoPage => ({ videos: ids.map((id) => video(id)), cursor, hasMore });
const networkError = (code: SocialNetworkError["code"], extra: Partial<SocialNetworkError> = {}): SocialNetworkError => ({ code, message: code, ...extra });
const context = { signal: new AbortController().signal, attempt: 1 };

function fakes(overrides: Partial<ImportDependencies> = {}) {
  let ids = 0;
  const deps: ImportDependencies = {
    clock: () => now,
    wait: vi.fn(async () => undefined),
    deadlineMs: 840_000,
    findConnectionForImport: vi.fn(async () => ok(connection)),
    openAccess: vi.fn(() => ok(storedAccess)),
    sealAccess: vi.fn(() => ok(new Uint8Array([9]) as SealedAccess)),
    refreshAccess: vi.fn(async () => err(networkError("SOCIAL_NETWORK_UNAVAILABLE"))),
    saveRefreshedAccess: vi.fn(async () => ok(null)),
    listVideos: vi.fn(async () => ok(page(["1"], null, false))),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}` as SocialPublicationId,
    upsertImportedPublications: vi.fn(async (rows) => ok({ inserted: rows.length, updated: 0 })),
    markImportSucceeded: vi.fn(async () => ok(null)),
    markAccessEnded: vi.fn(async () => ok(null)),
    log: vi.fn(),
    ...overrides,
  };
  return deps;
}

const run = (deps: ImportDependencies, event = metadata) => importSocialAccountVideos(payload, event, context, deps);
const logged = (deps: ImportDependencies, event: string) => vi.mocked(deps.log).mock.calls.filter(([, name]) => name === event);

test("importing marks the first import completed and the last success on the last page", async () => {
  const pages = [page(["1", "2"], 200, true), page(["3"], 100, false)];
  const deps = fakes({ listVideos: vi.fn(async () => ok(pages.shift()!)) });
  const result = await run(deps);
  expect(result).toEqual({ success: true, data: { kind: "completed", summary: expect.objectContaining({ pages: 2, videos: 3, inserted: 3, updated: 0, unchanged: 0, skipped: 0 }) } });
  expect(deps.listVideos).toHaveBeenNthCalledWith(1, "access-1", null, context.signal);
  expect(deps.listVideos).toHaveBeenNthCalledWith(2, "access-1", 200, context.signal);
  expect(deps.upsertImportedPublications).toHaveBeenCalledTimes(2);
  expect(deps.markImportSucceeded).toHaveBeenCalledWith(connectionId, now);
  expect(logged(deps, "social_account_import_completed")).toHaveLength(1);
});

test("importing counts rows whose counts did not change as unchanged", async () => {
  const deps = fakes({ listVideos: vi.fn(async () => ok(page(["1", "2", "3"], null, false))), upsertImportedPublications: vi.fn(async () => ok({ inserted: 0, updated: 1 })) });
  const result = await run(deps);
  expect(result).toMatchObject({ success: true, data: { summary: { inserted: 0, updated: 1, unchanged: 2 } } });
});

test("importing skips a connection that no longer exists or is in reconnect", async () => {
  for (const [found, reason] of [[null, "not_found"], [{ ...connection, status: "reconnect" as const, access: null }, "reconnect"]] as const) {
    const deps = fakes({ findConnectionForImport: vi.fn(async () => ok(found)) });
    expect(await run(deps)).toEqual({ success: true, data: { kind: "skipped", reason } });
    expect(deps.listVideos).not.toHaveBeenCalled();
    expect(logged(deps, "social_account_import_skipped")[0][2]).toMatchObject({ reason });
  }
});

test("importing skips an event older than the connection's last successful import", async () => {
  const deps = fakes({ findConnectionForImport: vi.fn(async () => ok({ ...connection, lastImportSucceededAt: new Date("2026-12-04T11:00:00Z") })) });
  expect(await run(deps)).toEqual({ success: true, data: { kind: "skipped", reason: "already_imported" } });
  expect(deps.listVideos).not.toHaveBeenCalled();
  expect(deps.refreshAccess).not.toHaveBeenCalled();
});

test("importing marks reconnect when the stored access cannot be opened with a configured key", async () => {
  const deps = fakes({ openAccess: vi.fn(() => err({ code: "TOKEN_UNREADABLE" as const, message: "x" })) });
  expect(await run(deps)).toEqual({ success: true, data: { kind: "access_ended", reason: "unreadable" } });
  expect(deps.markAccessEnded).toHaveBeenCalledWith(connectionId);
  expect(deps.listVideos).not.toHaveBeenCalled();
});

test("importing fails retryably when the token key is missing", async () => {
  const deps = fakes({ openAccess: vi.fn(() => err({ code: "TOKEN_KEY_MISSING" as const, message: "x" })) });
  expect(await run(deps)).toMatchObject({ success: false, error: { code: "TOKEN_KEY_MISSING", retryable: true } });
  expect(deps.markAccessEnded).not.toHaveBeenCalled();
});

test("importing refreshes an access that expires within ten minutes and saves the rotated access before listing", async () => {
  const granted: GrantedAccess = { accessToken: "access-2", accessExpiresAt: new Date("2026-12-04T13:00:00Z"), refreshToken: "refresh-2", accountId: "a", scopes: [] };
  const soon = { ...storedAccess, accessExpiresAt: new Date("2026-12-04T11:09:00Z") };
  const deps = fakes({ openAccess: vi.fn(() => ok(soon)), refreshAccess: vi.fn(async () => ok(granted)) });
  const result = await run(deps);
  expect(result).toMatchObject({ success: true, data: { kind: "completed", summary: { refreshed: true } } });
  expect(deps.refreshAccess).toHaveBeenCalledWith("refresh-1", context.signal);
  expect(deps.sealAccess).toHaveBeenCalledWith({ accessToken: "access-2", accessExpiresAt: granted.accessExpiresAt, refreshToken: "refresh-2" });
  expect(deps.saveRefreshedAccess).toHaveBeenCalledTimes(1);
  expect(deps.listVideos).toHaveBeenCalledWith("access-2", null, context.signal);
});

test("importing marks reconnect when the refresh is rejected and fails retryably on another refresh failure", async () => {
  const soon = { ...storedAccess, accessExpiresAt: new Date("2026-12-04T11:05:00Z") };
  const rejected = fakes({ openAccess: vi.fn(() => ok(soon)), refreshAccess: vi.fn(async () => err(networkError("ACCESS_REJECTED", { reason: "expired" }))) });
  expect(await run(rejected)).toEqual({ success: true, data: { kind: "access_ended", reason: "expired" } });
  expect(rejected.markAccessEnded).toHaveBeenCalledWith(connectionId);
  const down = fakes({ openAccess: vi.fn(() => ok(soon)), refreshAccess: vi.fn(async () => err(networkError("SOCIAL_NETWORK_UNAVAILABLE"))) });
  expect(await run(down)).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE", retryable: true } });
  expect(down.markAccessEnded).not.toHaveBeenCalled();
});

test("importing refreshes once and asks again when the access is rejected mid-list, then marks reconnect when it is rejected again", async () => {
  const granted: GrantedAccess = { accessToken: "access-2", accessExpiresAt: new Date("2026-12-04T13:00:00Z"), refreshToken: "refresh-2", accountId: "a", scopes: [] };
  const list = vi.fn()
    .mockResolvedValueOnce(err(networkError("ACCESS_REJECTED", { reason: "revoked" })))
    .mockResolvedValueOnce(ok(page(["1"], null, false)));
  const deps = fakes({ listVideos: list, refreshAccess: vi.fn(async () => ok(granted)) });
  expect(await run(deps)).toMatchObject({ success: true, data: { kind: "completed" } });
  expect(list).toHaveBeenNthCalledWith(2, "access-2", null, context.signal);
  const again = fakes({ listVideos: vi.fn(async () => err(networkError("ACCESS_REJECTED", { reason: "revoked" }))), refreshAccess: vi.fn(async () => ok(granted)) });
  expect(await run(again)).toEqual({ success: true, data: { kind: "access_ended", reason: "revoked" } });
  expect(again.refreshAccess).toHaveBeenCalledTimes(1);
});

test("importing marks reconnect when the videos permission was removed", async () => {
  const deps = fakes({ listVideos: vi.fn(async () => err(networkError("ACCESS_REJECTED", { reason: "permission_missing" }))) });
  expect(await run(deps)).toEqual({ success: true, data: { kind: "access_ended", reason: "permission_missing" } });
  expect(deps.refreshAccess).not.toHaveBeenCalled();
  expect(deps.markAccessEnded).toHaveBeenCalledWith(connectionId);
  expect(logged(deps, "social_account_access_ended")[0][2]).toMatchObject({ reason: "permission_missing" });
});

test("importing waits as long as the network asks after a rate limit and requests the same page again", async () => {
  const list = vi.fn()
    .mockResolvedValueOnce(err(networkError("SOCIAL_NETWORK_RATE_LIMITED", { retryAfterSeconds: 5 })))
    .mockResolvedValueOnce(ok(page(["1"], null, false)));
  const deps = fakes({ listVideos: list });
  expect(await run(deps)).toMatchObject({ success: true, data: { summary: { rateLimitWaits: 1 } } });
  expect(deps.wait).toHaveBeenCalledWith(5, context.signal);
  expect(list).toHaveBeenNthCalledWith(2, "access-1", null, context.signal);
});

test("importing fails retryably on the third rate limit of one attempt, keeping the pages already saved", async () => {
  const limited = err(networkError("SOCIAL_NETWORK_RATE_LIMITED", { retryAfterSeconds: 5 }));
  const list = vi.fn().mockResolvedValueOnce(ok(page(["1"], 100, true))).mockResolvedValue(limited);
  const deps = fakes({ listVideos: list });
  expect(await run(deps)).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_RATE_LIMITED", retryable: true } });
  expect(deps.wait).toHaveBeenCalledTimes(2);
  expect(deps.upsertImportedPublications).toHaveBeenCalledTimes(1);
  expect(logged(deps, "social_account_import_attempt_failed")[0][2]).toMatchObject({ stage: "list", savedPages: 1, rateLimitWaits: 2 });
});

test("importing fails at once with rate limited when the requested wait does not fit before the attempt deadline", async () => {
  const deps = fakes({ deadlineMs: 4_000, listVideos: vi.fn(async () => err(networkError("SOCIAL_NETWORK_RATE_LIMITED", { retryAfterSeconds: 5 }))) });
  expect(await run(deps)).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_RATE_LIMITED", retryable: true } });
  expect(deps.wait).not.toHaveBeenCalled();
});

test.each(["SOCIAL_NETWORK_UNAVAILABLE", "SOCIAL_NETWORK_INVALID_RESPONSE", "SOCIAL_NETWORK_UNCONFIGURED"] as const)(
  "importing fails retryably on %s, keeping the pages already saved", async (code) => {
    const list = vi.fn().mockResolvedValueOnce(ok(page(["1"], 100, true))).mockResolvedValue(err(networkError(code)));
    const deps = fakes({ listVideos: list });
    expect(await run(deps)).toMatchObject({ success: false, error: { code, retryable: true } });
    expect(deps.upsertImportedPublications).toHaveBeenCalledTimes(1);
    expect(deps.markImportSucceeded).not.toHaveBeenCalled();
  });

test("importing stops starting calls at the attempt deadline and fails retryably with ATTEMPT_DEADLINE", async () => {
  let current = now.getTime();
  let cursor = 1000;
  const deps = fakes({ clock: () => new Date(current), deadlineMs: 840_000,
    listVideos: vi.fn(async () => { current += 500_000; cursor -= 1; return ok(page(["1"], cursor, true)); }) });
  expect(await run(deps)).toMatchObject({ success: false, error: { code: "ATTEMPT_DEADLINE", retryable: true } });
  expect(deps.listVideos).toHaveBeenCalledTimes(2);
  expect(logged(deps, "social_account_import_attempt_failed")[0][2]).toMatchObject({ stage: "deadline", errorCode: "ATTEMPT_DEADLINE", savedPages: 2 });
});

test("importing a page whose items are all invalid writes nothing and continues", async () => {
  const bad = { videos: [video("", {}), video("2", { publishedAt: null })], cursor: 100, hasMore: true };
  const list = vi.fn().mockResolvedValueOnce(ok(bad)).mockResolvedValueOnce(ok(page(["3"], 50, false)));
  const deps = fakes({ listVideos: list });
  const result = await run(deps);
  expect(result).toMatchObject({ success: true, data: { summary: { pages: 2, videos: 3, inserted: 1, skipped: 2 } } });
  expect(deps.upsertImportedPublications).toHaveBeenCalledTimes(1);
  expect(logged(deps, "social_video_skipped").map(([, , fields]) => (fields as { issue: string }).issue)).toEqual(["MISSING_ID", "INVALID_PUBLISHED_AT"]);
});

test("importing fails retryably when the cursor does not move", async () => {
  const list = vi.fn().mockResolvedValueOnce(ok(page(["1"], 100, true))).mockResolvedValueOnce(ok(page(["2"], 100, true)));
  const deps = fakes({ listVideos: list });
  expect(await run(deps)).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE", retryable: true } });
  expect(list).toHaveBeenCalledTimes(2);
});

test("importing fails retryably when a page cannot be saved or the success cannot be marked", async () => {
  const save = fakes({ upsertImportedPublications: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
  expect(await run(save)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", retryable: true } });
  const mark = fakes({ markImportSucceeded: vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" })) });
  expect(await run(mark)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", retryable: true } });
});

test("importing never logs tokens, video ids or counts", async () => {
  const deps = fakes();
  await run(deps);
  expect(JSON.stringify(vi.mocked(deps.log).mock.calls)).not.toMatch(/access-1|refresh-1|4600/);
});
