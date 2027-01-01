import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { err, ok } from "@shared/functional";
import { importLinkImage, type ImportLinkImageDependencies } from "@core/src/shared/images/application/link-images";
import type { ImageRepository, ImageStorage } from "@core/src/shared/images/application/images";

const company = "00000000-0000-4000-8000-000000000001";
const farDeadline = () => new Date(Date.now() + 10_000);
const jpeg = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: "#c00" } }).jpeg().toBuffer();

function setup(overrides: Partial<ImportLinkImageDependencies> = {}) {
  const create = vi.fn<ImageRepository["create"]>(async () => ({ success: true, data: { id: "image-1" } }));
  const storage: ImageStorage = {
    upload: vi.fn(async () => ({ success: true as const, data: { key: "stored" } })),
    read: vi.fn(),
    getUrl: vi.fn(async () => ({ success: true as const, data: "https://cdn.test/stored" })),
    getSizedUrl: vi.fn(async () => ({ success: true as const, data: "https://cdn.test/sized" })),
    delete: vi.fn(async () => ({ success: true as const, data: undefined })),
  };
  const repository: ImageRepository = { create, find: vi.fn(), findMany: vi.fn() };
  const deps: ImportLinkImageDependencies = {
    acquireImportSlot: async () => ok(() => undefined),
    withDecodeSlot: async (_deadline, work) => ok(await work()),
    download: async () => ok({ bytes: new Uint8Array(await jpeg()), redirects: 0 }),
    storage, repository, uploadTimeoutMs: 5000, ...overrides,
  };
  return { deps, storage, create };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("importLinkImage", () => {
  test("stores the link as the image source", async () => {
    const { deps, create } = setup();
    const result = await importLinkImage("https://files.test/photos/a%20b.jpg?token=1", company, farDeadline(), deps);
    expect(result).toEqual({ success: true, data: { id: "image-1", url: "https://cdn.test/stored" } });
    expect(create).toHaveBeenCalledWith("stored", { contentHash: expect.any(String), sourceUrl: "https://files.test/photos/a%20b.jpg?token=1" });
    expect(deps.storage.upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: "image/jpeg", filename: "a_b.jpg" }), { signal: expect.any(AbortSignal) });
  });

  test("refuses an HTML page served with an image content type", async () => {
    const { deps } = setup({ download: async () => ok({ bytes: new TextEncoder().encode("<html>hi</html>"), redirects: 0 }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_image" } });
    expect(deps.storage.upload).not.toHaveBeenCalled();
  });

  test("accepts a WebP served as application/octet-stream", async () => {
    const webp = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#0a0" } }).webp().toBuffer();
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(webp), redirects: 0 }) });
    expect(await importLinkImage("https://files.test/a", company, farDeadline(), deps)).toMatchObject({ success: true });
    expect(deps.storage.upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: "image/webp", filename: "a" }), { signal: expect.any(AbortSignal) });
  });

  test("refuses an animated WebP", async () => {
    const frame = (background: string) => sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer();
    const animated = await sharp([await frame("#0a0"), await frame("#a00")], { join: { animated: true } }).webp({ delay: [100, 100], loop: 0 }).toBuffer();
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(animated), redirects: 0 }) });
    expect(await importLinkImage("https://files.test/a.webp", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_image" } });
  });

  test("refuses an image above 24 MP as too many pixels", async () => {
    const big = await jpeg(5000, 5000);
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(big), redirects: 0 }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "too_many_pixels" } });
  });

  test("refuses a link that is not https before downloading", async () => {
    const { deps } = setup();
    expect(await importLinkImage("http://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_https" } });
    expect(await importLinkImage("not a link", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_https" } });
  });

  test("passes the download refusal through and releases the slot", async () => {
    const release = vi.fn();
    const { deps } = setup({ acquireImportSlot: async () => ok(release), download: async () => err({ code: "not_public" as const, message: "private", redirects: 2 }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_public" } });
    expect(release).toHaveBeenCalledTimes(1);
  });

  test("answers an upload cut by the deadline as storage unavailable, not as a link timeout", async () => {
    const { deps, storage } = setup({ uploadTimeoutMs: 50 });
    vi.mocked(storage.upload).mockImplementation((_input, options) => new Promise((resolve) => {
      options!.signal.addEventListener("abort", () => resolve({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE", message: "aborted" } }));
    }));
    const result = await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps);
    expect(result).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
    expect(deps.repository.create).not.toHaveBeenCalled();
  });

  test("releases the slot only after the cancelled upload settles", async () => {
    const events: string[] = [];
    const { deps, storage } = setup({ uploadTimeoutMs: 30, acquireImportSlot: async () => ok(() => { events.push("released"); }) });
    vi.mocked(storage.upload).mockImplementation((_input, options) => new Promise((resolve) => {
      options!.signal.addEventListener("abort", () => setTimeout(() => { events.push("upload settled"); resolve({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE", message: "aborted" } }); }, 20));
    }));
    await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps);
    expect(events).toEqual(["upload settled", "released"]);
  });

  test("does not start the upload once the deadline has passed", async () => {
    const { deps, storage } = setup({ download: async () => { await new Promise((resolve) => setTimeout(resolve, 30)); return ok({ bytes: new Uint8Array(await jpeg()), redirects: 0 }); } });
    const result = await importLinkImage("https://files.test/a.jpg", company, new Date(Date.now() + 20), deps);
    expect(result).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
    expect(storage.upload).not.toHaveBeenCalled();
  });

  test("logs the refusal with its reason and redirects, and never the link or its host", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const { deps } = setup({ download: async () => err({ code: "not_public" as const, message: "private files.secret.test", redirects: 2 }) });
    await importLinkImage("https://files.secret.test/a.jpg?token=xyz", company, farDeadline(), deps);
    expect(info).toHaveBeenCalledWith({ event: "image_link_refused", companyId: company, reason: "not_public", redirects: 2, durationMs: expect.any(Number) }, "image_link_refused");
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/secret|xyz/);
  });

  test("logs the import with the stored image and its measures, and never the link or its host", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const bytes = new Uint8Array(await jpeg(40, 30));
    const { deps } = setup({ download: async () => ok({ bytes, redirects: 1 }) });
    await importLinkImage("https://files.secret.test/a.jpg?token=xyz", company, farDeadline(), deps);
    expect(info).toHaveBeenCalledWith({ event: "image_link_imported", companyId: company, imageId: "image-1", mimeType: "image/jpeg", bytes: bytes.byteLength, width: 40, height: 30, redirects: 1, durationMs: expect.any(Number) }, "image_link_imported");
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/secret|xyz/);
  });

  test("waits for a free import slot within the deadline", async () => {
    let free: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => { free = resolve; });
    const { deps } = setup({ acquireImportSlot: async () => { await gate; return ok(() => undefined); } });
    const pending = importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps);
    free!();
    expect(await pending).toMatchObject({ success: true });
  });

  test("refuses as timeout when no import slot frees before the deadline", async () => {
    const { deps } = setup({ acquireImportSlot: async () => err({ code: "timeout" as const, message: "no slot" }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "timeout" } });
    expect(deps.storage.upload).not.toHaveBeenCalled();
  });

  test("answers a persistence failure of the image record as unavailable", async () => {
    const { deps, create } = setup();
    create.mockResolvedValueOnce({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } } as never);
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  });
});
