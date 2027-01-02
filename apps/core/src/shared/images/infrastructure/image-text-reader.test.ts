import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { createImageTextReader } from "@core/src/shared/images/infrastructure/image-text-reader";

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "image-text-fixtures/fake-process.mjs");
const failingEngine = path.join(path.dirname(fake), "failing-engine-process.mjs");
const photo = (width: number) => sharp({ create: { width, height: 10, channels: 3, background: "#fff" } }).png().toBuffer();
const reader = createImageTextReader({ processPath: fake, timeoutMs: 4_000 });
afterEach(() => vi.unstubAllEnvs());
afterAll(() => reader.close());

test("an unreadable image answers an error and the next photo is read", async () => {
  expect(await reader.read(new TextEncoder().encode("not an image"))).toMatchObject({ error: { code: "UNREADABLE_IMAGE" } });
  expect((await reader.read(await photo(10))).success).toBe(true);
});

test("an OCR process that dies or hangs answers an error, leaves the caller alive and the next photo is read", async () => {
  expect(await reader.read(await photo(20))).toMatchObject({ error: { code: "IMAGE_TEXT_UNAVAILABLE" } });
  expect((await reader.read(await photo(10))).success).toBe(true);
  const started = Date.now();
  expect(await reader.read(await photo(30))).toMatchObject({ error: { code: "IMAGE_TEXT_TIMEOUT" } });
  expect(Date.now() - started).toBeLessThan(8_000);
  expect((await reader.read(await photo(10))).success).toBe(true);
});

test("a photo that waits for its turn past its time gives up without ending the one being read", async () => {
  const [hanging, quick] = await Promise.all([photo(30), photo(10)]);
  const { signal } = new AbortController();
  // The reader listens to the signal once the photo has its turn.
  const holding = new Promise<void>((resolve) => vi.spyOn(signal, "addEventListener").mockImplementationOnce(() => resolve()));
  const requestedAt = Date.now();
  const hung = reader.read(hanging, signal);
  await holding;
  // Asked as if 2 s before the hung one, so its time ends first, however slow the machine is.
  const clock = vi.spyOn(Date, "now").mockReturnValueOnce(requestedAt - 2_000);
  const waiting = reader.read(quick);
  clock.mockRestore();
  expect(await waiting).toMatchObject({ error: { code: "IMAGE_TEXT_TIMEOUT" } });
  expect(await hung).toMatchObject({ error: { code: "IMAGE_TEXT_TIMEOUT" } });
  expect((await reader.read(await photo(10))).success).toBe(true);
});

test("the OCR process receives no variable of the worker", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://secret@localhost/db");
  reader.close();
  const read = await reader.read(await photo(10));
  if (!read.success) throw new Error(read.error.code);
  // Node adds the variables of the channel it talks through.
  expect((JSON.parse(read.data) as string[]).filter((name) => !name.startsWith("NODE_CHANNEL"))).toEqual([]);
});

test("an OCR engine that cannot start ends its process, so the next photo starts another", async () => {
  const broken = createImageTextReader({ processPath: failingEngine, timeoutMs: 4_000 });
  for (const width of [10, 10]) expect(await broken.read(await photo(width))).toMatchObject({ error: { code: "IMAGE_TEXT_UNAVAILABLE" } });
  broken.close();
});
