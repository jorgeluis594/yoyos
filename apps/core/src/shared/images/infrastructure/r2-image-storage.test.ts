import { log } from "@core/src/shared/infrastructure/logger";
import { afterEach, expect, it, vi } from "vitest";
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { createR2ImageStorage } from "@core/src/shared/images/infrastructure/r2-image-storage";

const send = vi.hoisted(() => vi.fn());
const construct = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/client-s3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@aws-sdk/client-s3")>();
  return { ...actual, S3Client: class { constructor() { construct(); } send = send; } };
});

const config = {
  endpoint: "https://account.r2.cloudflarestorage.com",
  bucket: "images",
  accessKeyId: "access",
  secretAccessKey: "secret",
  publicBaseUrl: "https://images.example.test/",
};

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); send.mockReset(); construct.mockClear(); });

it("uploads bytes with content type, returns an opaque key and builds the public URL", async () => {
  send.mockResolvedValueOnce({});
  const storage = createR2ImageStorage(config);
  const bytes = new Uint8Array([1, 2]);
  const uploaded = await storage.upload({ bytes, filename: "original.png", contentType: "image/png" });
  expect(uploaded.success).toBe(true);
  if (!uploaded.success) return;
  expect(uploaded.data.key).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
  expect(send).toHaveBeenCalledWith(expect.any(PutObjectCommand));
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: "images", Key: uploaded.data.key, Body: bytes, ContentType: "image/png" });
  expect(await storage.getUrl(uploaded.data.key)).toEqual({ success: true, data: `https://images.example.test/${uploaded.data.key}` });
  send.mockResolvedValueOnce({});
  expect(await storage.delete(uploaded.data.key)).toEqual({ success: true, data: undefined });
  expect(send.mock.calls[1][0]).toBeInstanceOf(DeleteObjectCommand);
  expect(send.mock.calls[1][0].input).toEqual({ Bucket: "images", Key: uploaded.data.key });
});

it("translates R2 upload and delete failures", async () => {
  const logged = vi.spyOn(log, "error").mockImplementation(() => {});
  const storage = createR2ImageStorage(config);
  send.mockRejectedValueOnce(new Error("R2 unavailable"));
  expect(await storage.upload({ bytes: new Uint8Array([1]), filename: "a.png", contentType: "image/png" })).toEqual({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE", message: "Image upload failed" } });
  send.mockRejectedValueOnce(new Error("R2 unavailable"));
  expect(await storage.delete("key")).toEqual({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE", message: "Image deletion failed" } });
  expect(logged).toHaveBeenCalledTimes(2);
});

it("logs the R2 error code when the provider rejects an upload", async () => {
  const logged = vi.spyOn(log, "error").mockImplementation(() => {});
  send.mockRejectedValueOnce(new S3ServiceException({ name: "AccessDenied", $fault: "client", $metadata: { httpStatusCode: 403 }, message: "Access Denied" }));
  await createR2ImageStorage(config).upload({ bytes: new Uint8Array([1]), filename: "a.png", contentType: "image/png" });
  expect(logged.mock.calls[0][0]).toMatchObject({ event: "r2_image_upload_failed", providerErrorCode: "AccessDenied", providerStatusCode: 403 });
});

it.each([
  ["https://images.example.test", "https://images.example.test/a%2Fb%20c"],
  ["https://images.example.test/", "https://images.example.test/a%2Fb%20c"],
  ["https://images.example.test/prefix", "https://images.example.test/prefix/a%2Fb%20c"],
  ["https://images.example.test/prefix/", "https://images.example.test/prefix/a%2Fb%20c"],
])("builds a public URL from %s", async (publicBaseUrl, expected) => {
  const storage = createR2ImageStorage({ ...config, publicBaseUrl });
  expect(await storage.getUrl("a/b c")).toEqual({ success: true, data: expected });
});

it.each([
  "ftp://images.example.test", "https://user:pass@images.example.test",
  "https://images.example.test?version=1", "https://images.example.test#fragment",
  "https://images.example.test?", "https://images.example.test#", "not a URL",
])("rejects an invalid public base: %s", async (publicBaseUrl) => {
  const storage = createR2ImageStorage({ ...config, publicBaseUrl });
  expect(await storage.getUrl("key")).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
});

it.each([
  "ftp://account.example.test", "https://user:pass@account.example.test",
  "https://account.example.test/path", "https://account.example.test?version=1",
  "https://account.example.test#fragment", "not a URL",
])("rejects an invalid write endpoint: %s", async (endpoint) => {
  const storage = createR2ImageStorage({ ...config, endpoint });
  expect(construct).not.toHaveBeenCalled();
  expect(await storage.getUrl("key")).toEqual({ success: true, data: "https://images.example.test/key" });
  expect(await storage.upload({ bytes: new Uint8Array([1]), filename: "a.png", contentType: "image/png" })).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
  expect(await storage.delete("key")).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
  expect(send).not.toHaveBeenCalled();
});

it.each(["bucket", "accessKeyId", "secretAccessKey"] as const)("builds public URLs without %s", async (field) => {
  const storage = createR2ImageStorage({ ...config, [field]: "" });
  expect(construct).not.toHaveBeenCalled();
  expect(await storage.getUrl("key")).toEqual({ success: true, data: "https://images.example.test/key" });
  expect(await storage.upload({ bytes: new Uint8Array([1]), filename: "a.png", contentType: "image/png" })).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
  expect(await storage.delete("key")).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
});

it("requires HTTPS for both URLs in production and permits HTTP in development", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const http = createR2ImageStorage({ ...config, endpoint: "http://localhost:9000", publicBaseUrl: "http://localhost:9001/images" });
  expect(await http.getUrl("key")).toEqual({ success: true, data: "http://localhost:9001/images/key" });
  expect(construct).toHaveBeenCalledTimes(1);

  construct.mockClear();
  vi.stubEnv("NODE_ENV", "production");
  const insecure = createR2ImageStorage({ ...config, endpoint: "http://localhost:9000", publicBaseUrl: "http://localhost:9001/images" });
  expect(construct).not.toHaveBeenCalled();
  expect(await insecure.getUrl("key")).toEqual({ success: false, error: { code: "IMAGE_STORAGE_CONFIG_ERROR", message: "Image storage is not configured" } });
  const secureBase = createR2ImageStorage({ ...config, endpoint: "http://localhost:9000" });
  expect(construct).not.toHaveBeenCalled();
  expect(await secureBase.getUrl("key")).toEqual({ success: true, data: "https://images.example.test/key" });
});

it("read gets the object from the public bucket with its bytes and content type", async () => {
  const storage = createR2ImageStorage(config);
  const bytes = new Uint8Array([4, 5]);
  send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => bytes }, ContentType: "image/webp" });
  expect(await storage.read("key")).toEqual({ success: true, data: { bytes, contentType: "image/webp" } });
  expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
  expect(send.mock.calls[0][0].input).toEqual({ Bucket: "images", Key: "key" });
});

it("read reports a missing key as not found and network failures as unavailable", async () => {
  vi.spyOn(log, "error").mockImplementation(() => {});
  const storage = createR2ImageStorage(config);
  send.mockRejectedValueOnce(new NoSuchKey({ message: "missing", $metadata: {} }));
  expect(await storage.read("key")).toMatchObject({ success: false, error: { code: "IMAGE_NOT_FOUND" } });
  send.mockRejectedValueOnce(new Error("network down"));
  expect(await storage.read("key")).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
});

it("read passes the abort signal to the request", async () => {
  const storage = createR2ImageStorage(config);
  const controller = new AbortController();
  send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => new Uint8Array([1]) }, ContentType: "image/png" });
  await storage.read("key", { signal: controller.signal });
  expect(send.mock.calls[0][1]).toEqual({ abortSignal: controller.signal });
});

it("does not log r2_image_read_failed for an aborted read", async () => {
  const logged = vi.spyOn(log, "error").mockImplementation(() => {});
  const storage = createR2ImageStorage(config);
  const controller = new AbortController();
  send.mockImplementationOnce(async () => {
    controller.abort();
    throw Object.assign(new Error("aborted"), { code: "ECONNRESET" });
  });
  expect(await storage.read("key", { signal: controller.signal })).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
  expect(logged).not.toHaveBeenCalled();
});

it("upload passes the abort signal to the request and does not log an aborted upload as a storage failure", async () => {
  const logged = vi.spyOn(log, "error").mockImplementation(() => {});
  const controller = new AbortController();
  send.mockImplementationOnce(async () => { controller.abort(); throw new Error("aborted"); });
  const result = await createR2ImageStorage(config).upload({ bytes: new Uint8Array([1]), filename: "a.png", contentType: "image/png" }, { signal: controller.signal });
  expect(result).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
  expect(send.mock.calls[0][1]).toEqual({ abortSignal: controller.signal });
  expect(logged).not.toHaveBeenCalled();
});

const resized = (width: number) => `https://img.example.test/cdn-cgi/image/width=${width},fit=scale-down,format=auto,onerror=redirect/key`;

it("in production, small and large are the exact resize addresses of the key and the original stays plain", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const storage = createR2ImageStorage({ ...config, publicBaseUrl: "https://img.example.test" });
  expect(await storage.getSizedUrl("key", "small")).toEqual({ success: true, data: resized(400) });
  expect(await storage.getSizedUrl("key", "large")).toEqual({ success: true, data: resized(1200) });
  expect(await storage.getUrl("key")).toEqual({ success: true, data: "https://img.example.test/key" });
});

it.each(["development", "test"])("outside production, small and large are the original address (%s)", async (environment) => {
  vi.stubEnv("NODE_ENV", environment);
  const storage = createR2ImageStorage(config);
  for (const size of ["small", "large"] as const) expect(await storage.getSizedUrl("key", size)).toEqual({ success: true, data: "https://images.example.test/key" });
});

it("without a public base, a sized address answers the same configuration error as the original", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.spyOn(log, "error").mockImplementation(() => {});
  const storage = createR2ImageStorage({ ...config, publicBaseUrl: "" });
  expect(await storage.getSizedUrl("key", "small")).toEqual(await storage.getUrl("key"));
});
