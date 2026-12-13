import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { createTikTokSocialNetwork } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-social-network";
import { createPacer } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-pacer";
import { fakeCredentials, scriptedVideos, startFakeTikTokServer, type FakeTikTok } from "@core/src/features/social-publications/infrastructure/tiktok/fake-tiktok-server";
import type { SocialNetwork, VideoPage } from "@core/src/features/social-publications/application/social-network";

let fake: FakeTikTok;
const redirectUri = "https://app.yoyos.test/tiktok/callback";
const config = (overrides: Partial<Parameters<typeof createTikTokSocialNetwork>[0]> = {}) => ({
  clientKey: fakeCredentials.clientKey, clientSecret: fakeCredentials.clientSecret,
  redirectUri, authUrl: fake.authUrl, apiUrl: fake.url, timeoutMs: 2_000, minCallIntervalMs: 1, ...overrides,
});
const network = (overrides: Partial<Parameters<typeof createTikTokSocialNetwork>[0]> = {}, pacerInterval = 1): SocialNetwork =>
  createTikTokSocialNetwork(config(overrides), { pacer: createPacer(pacerInterval) });
const signal = () => new AbortController().signal;

beforeAll(async () => { fake = await startFakeTikTokServer(); });
afterAll(async () => { await fake.close(); });
afterEach(() => { fake.reset(); });

async function allPages(tiktok: SocialNetwork, accessToken: string): Promise<VideoPage[]> {
  const pages: VideoPage[] = [];
  let cursor: number | null = null;
  for (;;) {
    const page = await tiktok.listVideos(accessToken, cursor, signal());
    if (!page.success) throw new Error(page.error.code);
    pages.push(page.data);
    if (!page.data.hasMore) return pages;
    cursor = page.data.cursor;
  }
}

test("the TikTok adapter exchanges a code, reads the profile, lists videos with cursor and has_more, refreshes and revokes against the fake server", async () => {
  fake.videos.push(...scriptedVideos(47));
  const tiktok = network();
  const granted = await tiktok.exchangeCode("ok-code");
  if (!granted.success) throw new Error(granted.error.code);
  expect(granted.data).toMatchObject({ accountId: "fake-open-id", scopes: ["user.info.basic", "video.list"] });
  expect(granted.data.accessExpiresAt.getTime()).toBeGreaterThan(Date.now());

  const profile = await tiktok.readProfile(granted.data.accessToken);
  expect(profile).toEqual({ success: true, data: { accountId: "fake-open-id", displayName: "Tienda Fake" } });

  const pages = await allPages(tiktok, granted.data.accessToken);
  expect(pages.map((page) => page.videos.length)).toEqual([20, 20, 7]);
  expect(pages.map((page) => page.hasMore)).toEqual([true, true, false]);
  expect(pages[0]!.videos[0]).toEqual({ externalId: "video-0001", publishedAt: new Date(1_764_000_000 * 1000), durationSeconds: 15, viewCount: 1000, shareCount: 0 });
  expect(new Set(pages.flatMap((page) => page.videos.map((video) => video.externalId))).size).toBe(47);

  const listCalls = fake.requests.filter((request) => request.path === "/v2/video/list/");
  expect(listCalls[0]!.query).toEqual({ fields: "id,create_time,duration,view_count,share_count" });
  expect(listCalls[0]!.body).toEqual({ max_count: 20 });
  expect(listCalls[1]!.body).toMatchObject({ max_count: 20, cursor: pages[0]!.cursor });

  const refreshed = await tiktok.refreshAccess(granted.data.refreshToken, signal());
  if (!refreshed.success) throw new Error(refreshed.error.code);
  expect(refreshed.data.refreshToken).not.toBe(granted.data.refreshToken);
  const reused = await tiktok.refreshAccess(granted.data.refreshToken, signal());
  expect(reused).toMatchObject({ success: false, error: { code: "ACCESS_REJECTED", reason: "expired" } });

  expect(await tiktok.revokeAccess(refreshed.data.accessToken)).toEqual({ success: true, data: undefined });
  const revoke = fake.requests.find((request) => request.path === "/v2/oauth/revoke/");
  expect(revoke?.body).toEqual({ client_key: fakeCredentials.clientKey, client_secret: fakeCredentials.clientSecret, token: refreshed.data.accessToken });
  expect(await tiktok.readProfile(refreshed.data.accessToken)).toMatchObject({ success: false, error: { code: "ACCESS_REJECTED", reason: "revoked" } });
});

test("an exchange with a code the fake does not know is an expired rejection and a partial grant reports its scopes", async () => {
  expect(await network().exchangeCode("wrong")).toMatchObject({ success: false, error: { code: "ACCESS_REJECTED", reason: "expired" } });
  expect(await network().exchangeCode("partial-code")).toMatchObject({ success: true, data: { scopes: ["user.info.basic"] } });
});

test("a wrong client secret is not leaked and is an invalid response", async () => {
  const result = await network({ clientSecret: "bad-secret" }).exchangeCode("ok-code");
  expect(result).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE" } });
  expect(JSON.stringify(result)).not.toContain("bad-secret");
});

test("the TikTok adapter sends redirect_uri unchanged in the authorize URL and the token exchange", async () => {
  const tiktok = network();
  const url = tiktok.authorizationUrl("the-state");
  if (!url.success) throw new Error("unexpected");
  expect(Object.fromEntries(url.data.searchParams)).toEqual({
    client_key: fakeCredentials.clientKey, scope: "user.info.basic,video.list", response_type: "code", redirect_uri: redirectUri, state: "the-state",
  });
  await tiktok.exchangeCode("ok-code");
  expect(fake.requests.find((request) => request.path === "/v2/oauth/token/")?.body).toMatchObject({ redirect_uri: redirectUri, grant_type: "authorization_code", code: "ok-code" });
  const redirected = await fetch(url.data, { redirect: "manual" });
  expect(redirected.headers.get("location")).toBe(`${redirectUri}?code=ok-code&scopes=user.info.basic%2Cvideo.list&state=the-state`);
});

test("the fake's answers map to the neutral errors: 401 rejected, 429 with Retry-After, 5xx and timeouts unavailable, a bad body invalid", async () => {
  const granted = await network().exchangeCode("ok-code");
  if (!granted.success) throw new Error("unexpected");
  const token = granted.data.accessToken;

  fake.script.override = (request) => request.path === "/v2/video/list/" ? { kind: "status", status: 401, body: { error: { code: "access_token_invalid", message: "x", log_id: "l" } } } : null;
  expect(await network().listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "ACCESS_REJECTED", reason: "revoked" } });

  fake.script.override = () => ({ kind: "status", status: 429, body: { error: { code: "rate_limit_exceeded" } }, headers: { "retry-after": "5" } });
  expect(await network().listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_RATE_LIMITED", retryAfterSeconds: 5 } });

  fake.script.override = () => ({ kind: "status", status: 500, body: { error: { code: "internal_error" } } });
  expect(await network().listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE" } });

  fake.script.override = () => ({ kind: "hang" });
  expect(await network({ timeoutMs: 100 }).listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE" } });

  fake.script.override = () => ({ kind: "cut" });
  expect(await network().listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE" } });

  fake.script.override = () => ({ kind: "status", status: 200, body: { data: { videos: "nope" } } });
  expect(await network().listVideos(token, null, signal())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_INVALID_RESPONSE" } });
});

test("a 429 moves the pacer's next slot so the next call waits for the requested time", async () => {
  const granted = await network().exchangeCode("ok-code");
  if (!granted.success) throw new Error("unexpected");
  const tiktok = network({}, 1);
  let limited = true;
  fake.script.override = () => { if (!limited) return null; limited = false; return { kind: "status", status: 429, body: {}, headers: { "retry-after": "1" } }; };
  const first = await tiktok.listVideos(granted.data.accessToken, null, signal());
  expect(first).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_RATE_LIMITED", retryAfterSeconds: 1 } });
  const limitedAt = fake.requests.at(-1)!.at;
  expect(await tiktok.listVideos(granted.data.accessToken, null, signal())).toMatchObject({ success: true });
  expect(fake.requests.at(-1)!.at - limitedAt).toBeGreaterThanOrEqual(950);
});

test("an aborted signal fails the call as unavailable without reaching the fake", async () => {
  const before = fake.requests.length;
  expect(await network().listVideos("token", null, AbortSignal.abort())).toMatchObject({ success: false, error: { code: "SOCIAL_NETWORK_UNAVAILABLE" } });
  expect(fake.requests.length).toBe(before);
});

test("an account with zero videos lists an empty last page, against the fake", async () => {
  const tiktok = network();
  const granted = await tiktok.exchangeCode("ok-code");
  if (!granted.success) throw new Error("unexpected");
  expect(await tiktok.listVideos(granted.data.accessToken, null, signal())).toEqual({ success: true, data: { videos: [], cursor: 0, hasMore: false } });
});

test("the TikTok adapter keeps 47 pages of calls from one process at no more than one per interval against the fake server", async () => {
  fake.videos.push(...scriptedVideos(20));
  // The pacer's grants are when calls start; the fake's arrival times also carry the host's load, so the gaps are measured at the grant.
  const inner = createPacer(250);
  const grants: number[] = [];
  const pacer = { ...inner, acquire: async (signal: AbortSignal) => { const granted = await inner.acquire(signal); if (granted) grants.push(Date.now()); return granted; } };
  const tiktok = createTikTokSocialNetwork(config({ minCallIntervalMs: 250 }), { pacer });
  const granted = await tiktok.exchangeCode("ok-code");
  if (!granted.success) throw new Error("unexpected");
  const loop = async (count: number) => { for (let i = 0; i < count; i += 1) await tiktok.listVideos(granted.data.accessToken, null, signal()); };
  await Promise.all([loop(24), loop(23)]);
  expect(fake.requests.filter((request) => request.path === "/v2/video/list/")).toHaveLength(47);
  expect(grants).toHaveLength(48);
  // A few ms of slack: the pacer stamps its slot and this wrapper stamps the grant a moment later, on a millisecond clock. A broken pacer is hundreds of ms off.
  grants.slice(1).forEach((at, index) => expect(at - grants[index]!).toBeGreaterThanOrEqual(245));
}, 40_000);
