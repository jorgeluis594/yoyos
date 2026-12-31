import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { fakeMetaCredentials, startFakeMetaServer, type FakeMeta } from "./fake-meta-server";
import { createMetaAccessOperations, createMetaMessagingProvider } from "./meta-messaging-provider";

let fake: FakeMeta;
beforeAll(async () => { fake = await startFakeMetaServer(); });
afterAll(async () => { await fake.close(); });
beforeEach(() => fake.reset());

const provider = (timeoutMs = 2_000) => createMetaMessagingProvider({ apiUrl: fake.url, apiVersion: "v27.0", timeoutMs, appId: fakeMetaCredentials.appId, appSecret: fakeMetaCredentials.appSecret });

async function signedIn(timeoutMs?: number) {
  const adapter = provider(timeoutMs);
  const exchanged = await adapter.exchangeCode("code-1");
  if (!exchanged.success) throw new Error("The fake refused the code");
  return { adapter, accessToken: exchanged.data.accessToken, query: { externalAccountId: fake.script.accountId, externalNumberId: fake.script.numberId, accessToken: exchanged.data.accessToken } };
}

test("the provider adapter exchanges the code, finds the number in its account and subscribes to notices", async () => {
  fake.script.numbersBefore = [];
  const { adapter, accessToken, query } = await signedIn();
  expect(await adapter.readNumber(query)).toEqual(ok({ phoneNumber: "+51900000100", usedInBusinessApp: true }));
  expect(await adapter.subscribeToNotices({ externalAccountId: query.externalAccountId, accessToken })).toEqual(ok(null));
  expect(fake.requests.map((request) => `${request.method} ${request.path}`).sort()).toEqual([
    "GET /v27.0/700800900", "GET /v27.0/900100200/phone_numbers", "GET /v27.0/oauth/access_token", "POST /v27.0/900100200/subscribed_apps",
  ]);
  expect(fake.requests[0].query).toEqual({ client_id: fakeMetaCredentials.appId, client_secret: fakeMetaCredentials.appSecret, code: "code-1" });
});

test("the provider adapter finds a number that is on the second page of its account", async () => {
  const { adapter, query } = await signedIn();
  expect(await adapter.readNumber(query)).toMatchObject({ success: true, data: { phoneNumber: "+51900000100" } });
  expect(fake.requests.filter((request) => request.path.endsWith("/phone_numbers")).map((request) => request.query)).toEqual([
    { fields: "id", limit: "100" }, { fields: "id", limit: "100", after: "1" },
  ]);
});

test("the provider adapter answers null for a number the account does not hold, and reads 10 pages at most", async () => {
  const { adapter, query } = await signedIn();
  fake.script.override = (request) => request.path.endsWith("/phone_numbers") ? { kind: "status", status: 200, body: { data: [{ id: "1" }] } } : null;
  expect(await adapter.readNumber(query)).toEqual(ok(null));
  fake.requests.length = 0;
  fake.script.override = (request) => request.path.endsWith("/phone_numbers") ? { kind: "status", status: 200, body: { data: [], paging: { cursors: { after: "x" }, next: "more" } } } : null;
  expect(await adapter.readNumber(query)).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
  expect(fake.requests.filter((request) => request.path.endsWith("/phone_numbers"))).toHaveLength(10);
});

test("the provider adapter reports an unreadable answer, not a refused number, when Meta omits whether the app uses it", async () => {
  const { adapter, query } = await signedIn();
  fake.script.isOnBizApp = null;
  expect(await adapter.readNumber(query)).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});

test("the provider adapter answers null when the account does not hold the number, even if Meta will not show it, but not for an unreadable answer", async () => {
  const { adapter, query } = await signedIn();
  const notHeld = { ...query, externalNumberId: "111" };
  // The fake rejects a number it does not know, as Meta may for one of another account.
  expect(await adapter.readNumber(notHeld)).toEqual(ok(null));
  fake.script.override = (request) => request.path.endsWith("/111") ? { kind: "status", status: 200, body: { unexpected: true } } : null;
  expect(await adapter.readNumber(notHeld)).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});

test("the provider adapter turns a rejection, a time limit and an unreadable answer into their errors", async () => {
  const { adapter, accessToken, query } = await signedIn(200);
  expect(await adapter.readNumber({ ...query, accessToken: "revoked" })).toMatchObject({ success: false, error: { code: "PROVIDER_REJECTED", providerErrorCode: "190" } });
  fake.script.override = () => ({ kind: "hang" });
  expect(await adapter.exchangeCode("code-2")).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE" } });
  expect(await adapter.readNumber(query)).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE" } });
  fake.script.override = () => ({ kind: "status", status: 200, body: { unexpected: true } });
  expect(await adapter.exchangeCode("code-3")).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
  expect(await adapter.subscribeToNotices({ externalAccountId: query.externalAccountId, accessToken })).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});

const operations = () => createMetaAccessOperations({ apiUrl: fake.url, apiVersion: "v27.0", timeoutMs: 2_000 });
const photo = (accessToken: string) => operations().fetchPhoto({ mediaId: "media1", accessToken, signal: new AbortController().signal });

test("the access operations ask for contacts and history without the app's credentials", async () => {
  const { accessToken } = await signedIn();
  const query = { externalNumberId: fake.script.numberId, accessToken };
  fake.requests.length = 0;
  expect(await operations().requestContacts(query)).toEqual(ok(null));
  expect(await operations().requestHistory(query)).toEqual(ok(null));
  expect(fake.requests.map((request) => [request.method, request.path, request.body])).toEqual([
    ["POST", "/v27.0/700800900/smb_app_data", { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" }],
    ["POST", "/v27.0/700800900/smb_app_data", { messaging_product: "whatsapp", sync_type: "history" }],
  ]);
});

test("a request Meta says was already made succeeds, and one outside its window is still refused", async () => {
  const { accessToken } = await signedIn();
  const query = { externalNumberId: fake.script.numberId, accessToken };
  const refuse = (code: number) => { fake.script.override = () => ({ kind: "status", status: 400, body: { error: { code } } }); };
  refuse(2593107);
  expect(await operations().requestContacts(query)).toEqual(ok(null));
  expect(await operations().requestHistory(query)).toEqual(ok(null));
  refuse(2593108);
  expect(await operations().requestHistory(query)).toMatchObject({ success: false, error: { code: "PROVIDER_REJECTED", providerErrorCode: "2593108" } });
});

test("a photo the provider no longer has is gone, one over the limit is stopped, and the access only goes to the API or https", async () => {
  const { accessToken } = await signedIn();
  fake.script.override = (request) => request.path.endsWith("/media1") ? { kind: "status", status: 404 } : null;
  expect(await photo(accessToken)).toMatchObject({ success: false, error: { code: "PHOTO_GONE" } });

  fake.script.media.media1 = { bytes: new Uint8Array([1]), mimeType: "image/jpeg" };
  fake.script.override = (request) => request.path.startsWith("/media-download/") ? { kind: "status", status: 404 } : null;
  expect(await photo(accessToken)).toMatchObject({ success: false, error: { code: "PHOTO_GONE" } });

  fake.script.override = () => null;
  fake.script.media.media1 = { bytes: new Uint8Array(10 * 1024 * 1024 + 1), mimeType: "image/jpeg" };
  expect(await photo(accessToken)).toMatchObject({ success: false, error: { code: "IMAGE_TOO_LARGE" } });

  fake.script.override = (request) => request.path.endsWith("/media1") ? { kind: "status", status: 200, body: { url: "http://example.invalid/photo", mime_type: "image/jpeg" } } : null;
  expect(await photo(accessToken)).toMatchObject({ success: false, error: { code: "PROVIDER_INVALID_RESPONSE" } });
});
