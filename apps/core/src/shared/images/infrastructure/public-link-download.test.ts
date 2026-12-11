import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { createPublicLinkDownload } from "@core/src/shared/images/infrastructure/public-link-download";

const cert = readFileSync(new URL("./link-fixtures/test-only-cert.pem", import.meta.url));
const key = readFileSync(new URL("./link-fixtures/test-only-key.pem", import.meta.url));
const publicAddress = "93.184.216.34";

type Handler = Parameters<typeof createServer>[1];
let server: Server;
let handler: NonNullable<Handler>;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = createServer({ key, cert }, (request, response) => { hits += 1; handler(request, response); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
afterEach(() => { hits = 0; });

/** Resolves every test host to a public address and routes the checked connection to the local server. */
function download(overrides: Partial<Parameters<typeof createPublicLinkDownload>[0]> = {}) {
  return createPublicLinkDownload({ resolve: async () => [publicAddress], connectOptions: { ca: cert }, connectTarget: { address: "127.0.0.1", port }, ...overrides });
}
const signal = (ms = 5000) => AbortSignal.timeout(ms);

test("imports a public https image from a local test server through the guarded agent", async () => {
  handler = (_request, response) => { response.writeHead(200, { "content-type": "image/jpeg" }); response.end(Buffer.from([1, 2, 3])); };
  const resolve = vi.fn(async () => [publicAddress]);
  const result = await download({ resolve })(new URL("https://files.test/a.jpg"), signal());
  expect(result).toEqual({ success: true, data: { bytes: new Uint8Array([1, 2, 3]), redirects: 0 } });
  expect(resolve).toHaveBeenCalledWith("files.test");
});

test("refuses an http link without connecting", async () => {
  const result = await download()(new URL("http://files.test/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "not_https" } });
  expect(hits).toBe(0);
});

test("refuses a link with credentials or a non-443 port", async () => {
  expect(await download()(new URL("https://user:pass@files.test/a.jpg"), signal())).toMatchObject({ success: false, error: { code: "not_https" } });
  expect(await download()(new URL("https://files.test:8443/a.jpg"), signal())).toMatchObject({ success: false, error: { code: "not_https" } });
  expect(hits).toBe(0);
});

test("refuses a private IPv4 literal host", async () => {
  const resolve = vi.fn(async () => [publicAddress]);
  const result = await download({ resolve })(new URL("https://192.168.1.10/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "not_public" } });
  expect(resolve).not.toHaveBeenCalled();
  expect(hits).toBe(0);
});

test("refuses an IPv4-mapped IPv6 loopback", async () => {
  const result = await download()(new URL("https://[::ffff:127.0.0.1]/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "not_public" } });
  expect(hits).toBe(0);
});

test("refuses a host that resolves to any private address", async () => {
  const result = await download({ resolve: async () => [publicAddress, "10.0.0.5"] })(new URL("https://private.test/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "not_public" } });
  expect(hits).toBe(0);
});

test("answers unreachable when the host does not resolve", async () => {
  const result = await download({ resolve: async () => [] })(new URL("https://files.test/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "unreachable" } });
});

test("refuses a redirect to a private address", async () => {
  handler = (_request, response) => { response.writeHead(302, { location: "https://127.0.0.1/secret.jpg" }); response.end(); };
  const result = await download()(new URL("https://files.test/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "not_public", redirects: 1 } });
  expect(hits).toBe(1);
});

test("follows a redirect to another public host and re-checks it", async () => {
  handler = (request, response) => {
    if (request.url === "/a.jpg") { response.writeHead(301, { location: "https://files.test/b.jpg" }); response.end(); return; }
    response.writeHead(200); response.end(Buffer.from([9]));
  };
  expect(await download()(new URL("https://files.test/a.jpg"), signal())).toEqual({ success: true, data: { bytes: new Uint8Array([9]), redirects: 1 } });
});

test("refuses a fourth redirect", async () => {
  handler = (request, response) => { response.writeHead(302, { location: `https://files.test/${request.url}x` }); response.end(); };
  const result = await download()(new URL("https://files.test/a"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "unreachable", redirects: 3 } });
  expect(hits).toBe(4);
});

test("answers http_status for a non-2xx answer", async () => {
  handler = (_request, response) => { response.writeHead(404); response.end(); };
  expect(await download()(new URL("https://files.test/a.jpg"), signal())).toMatchObject({ success: false, error: { code: "http_status" } });
});

test("stops reading a body past 10 MB", async () => {
  handler = (_request, response) => {
    response.writeHead(200);
    const chunk = Buffer.alloc(1_000_000);
    for (let index = 0; index < 12; index += 1) response.write(chunk);
    response.end();
  };
  expect(await download()(new URL("https://files.test/a.jpg"), signal())).toMatchObject({ success: false, error: { code: "too_large" } });
});

test("refuses a declared length above 10 MB before reading", async () => {
  handler = (_request, response) => { response.writeHead(200, { "content-length": "20000000" }); response.write(Buffer.alloc(10)); };
  expect(await download()(new URL("https://files.test/a.jpg"), signal())).toMatchObject({ success: false, error: { code: "too_large" } });
});

test("answers timeout when the download passes its deadline", async () => {
  handler = (_request, response) => { response.writeHead(200); response.write(Buffer.alloc(10)); };
  const started = Date.now();
  const result = await download()(new URL("https://slow.test/a.jpg"), signal(300));
  expect(result).toMatchObject({ success: false, error: { code: "timeout" } });
  expect(Date.now() - started).toBeLessThan(2000);
});

test("does not trust an unknown certificate authority", async () => {
  handler = (_request, response) => { response.writeHead(200); response.end(); };
  const result = await createPublicLinkDownload({ resolve: async () => [publicAddress], connectTarget: { address: "127.0.0.1", port } })(new URL("https://files.test/a.jpg"), signal());
  expect(result).toMatchObject({ success: false, error: { code: "unreachable" } });
});

test("resolves hosts with the c-ares resolver, not the threadpool lookup", async () => {
  const { default: dns } = await import("node:dns");
  const resolve4 = vi.spyOn(dns.promises, "resolve4").mockResolvedValue([publicAddress]);
  const resolve6 = vi.spyOn(dns.promises, "resolve6").mockRejectedValue(Object.assign(new Error("none"), { code: "ENODATA" }));
  const lookup = vi.spyOn(dns, "lookup");
  handler = (_request, response) => { response.writeHead(200); response.end(Buffer.from([1])); };
  const result = await createPublicLinkDownload({ connectOptions: { ca: cert }, connectTarget: { address: "127.0.0.1", port } })(new URL("https://files.test/a.jpg"), signal());
  expect(result.success).toBe(true);
  expect(resolve4).toHaveBeenCalledWith("files.test");
  expect(resolve6).toHaveBeenCalledWith("files.test");
  expect(lookup).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});
