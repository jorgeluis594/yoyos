import sharp from "sharp";
import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { importLinkImage, type ImportLinkImageDependencies } from "@core/src/shared/images/application/link-images";
import type { ImageRepository, ImageStorage } from "@core/src/shared/images/application/images";

const company = "00000000-0000-4000-8000-000000000001";
const farDeadline = () => new Date(Date.now() + 10_000);
const jpeg = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: "#c00" } }).jpeg().toBuffer();

function setup(overrides: Partial<ImportLinkImageDependencies> = {}) {
  const create = vi.fn(async (_key: string, _options?: Readonly<{ sourceUrl: string }>) => ({ success: true as const, data: { id: "image-1" } }));
  const storage: ImageStorage = {
    upload: vi.fn(async () => ({ success: true as const, data: { key: "stored" } })),
    read: vi.fn(),
    getUrl: vi.fn(async () => ({ success: true as const, data: "https://cdn.test/stored" })),
    delete: vi.fn(async () => ({ success: true as const, data: undefined })),
  };
  const repository: ImageRepository = { create, find: vi.fn(), findMany: vi.fn() };
  const deps: ImportLinkImageDependencies = {
    acquireImportSlot: async () => ok(() => undefined),
    withDecodeSlot: async (_deadline, work) => ok(await work()),
    download: async () => ok({ bytes: new Uint8Array(await jpeg()) }),
    storage, repository, uploadTimeoutMs: 5000, ...overrides,
  };
  return { deps, storage, create };
}

describe("importLinkImage", () => {
  test("stores the link as the image source", async () => {
    const { deps, create } = setup();
    const result = await importLinkImage("https://files.test/photos/a%20b.jpg?token=1", company, farDeadline(), deps);
    expect(result).toEqual({ success: true, data: { id: "image-1", url: "https://cdn.test/stored" } });
    expect(create).toHaveBeenCalledWith("stored", { sourceUrl: "https://files.test/photos/a%20b.jpg?token=1" });
    expect(deps.storage.upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: "image/jpeg", filename: "a_b.jpg" }));
  });

  test("refuses an HTML page served with an image content type", async () => {
    const { deps } = setup({ download: async () => ok({ bytes: new TextEncoder().encode("<html>hi</html>") }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_image" } });
    expect(deps.storage.upload).not.toHaveBeenCalled();
  });

  test("accepts a WebP served as application/octet-stream", async () => {
    const webp = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#0a0" } }).webp().toBuffer();
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(webp) }) });
    expect(await importLinkImage("https://files.test/a", company, farDeadline(), deps)).toMatchObject({ success: true });
    expect(deps.storage.upload).toHaveBeenCalledWith(expect.objectContaining({ contentType: "image/webp", filename: "a" }));
  });

  test("refuses an animated WebP", async () => {
    const frame = (background: string) => sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer();
    const animated = await sharp([await frame("#0a0"), await frame("#a00")], { join: { animated: true } }).webp({ delay: [100, 100], loop: 0 }).toBuffer();
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(animated) }) });
    expect(await importLinkImage("https://files.test/a.webp", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_image" } });
  });

  test("refuses an image above 24 MP as too many pixels", async () => {
    const big = await jpeg(5000, 5000);
    const { deps } = setup({ download: async () => ok({ bytes: new Uint8Array(big) }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "too_many_pixels" } });
  });

  test("refuses a link that is not https before downloading", async () => {
    const { deps } = setup();
    expect(await importLinkImage("http://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_https" } });
    expect(await importLinkImage("not a link", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_https" } });
  });

  test("passes the download refusal through and releases the slot", async () => {
    const release = vi.fn();
    const { deps } = setup({ acquireImportSlot: async () => ok(release), download: async () => err({ code: "not_public" as const, message: "private" }) });
    expect(await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps)).toMatchObject({ success: false, error: { code: "not_public" } });
    expect(release).toHaveBeenCalledTimes(1);
  });

  test("answers an upload cut by the deadline as storage unavailable, not as a link timeout", async () => {
    const { deps, storage } = setup({ uploadTimeoutMs: 50 });
    vi.mocked(storage.upload).mockImplementation(() => new Promise(() => undefined));
    const result = await importLinkImage("https://files.test/a.jpg", company, farDeadline(), deps);
    expect(result).toMatchObject({ success: false, error: { code: "IMAGE_STORAGE_UNAVAILABLE" } });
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
