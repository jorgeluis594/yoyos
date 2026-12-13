import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import { createPhotoLinkPorts, parsePhotoLinkConfig, type LinkImporter } from "@core/src/composition/assistant-photo-links";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";

const store = new AsyncLocalStorage<string>();
const link = (name: string) => `https://files.test/${name}.jpg` as PhotoLink;
const config = parsePhotoLinkConfig({});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const deadlineIn = (ms: number) => new Date(Date.now() + ms);
const ports = (importLink: LinkImporter, overrides: Partial<typeof config> = {}) => createPhotoLinkPorts({ config: { ...config, ...overrides }, importLink, companyId: () => store.getStore()! });

afterEach(() => { vi.restoreAllMocks(); });

describe("photo link configuration", () => {
  test("starts with the design's values and reads the adjustable ones from the environment", () => {
    expect(config).toEqual({ importDeadlineMs: 19_000, uploadTimeoutMs: 5000, importSlots: 6, importSlotsPerStore: 3, decodeSlots: 2 });
    expect(parsePhotoLinkConfig({ ASSISTANT_LINK_IMPORT_SLOTS: "4", ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE: "2", ASSISTANT_LINK_DECODE_SLOTS: "1", ASSISTANT_LINK_IMPORT_DEADLINE_MS: "10000", ASSISTANT_PHOTO_STORE_TIMEOUT_MS: "3000" }))
      .toEqual({ importDeadlineMs: 10_000, uploadTimeoutMs: 3000, importSlots: 4, importSlotsPerStore: 2, decodeSlots: 1 });
  });
});

describe("importLinks", () => {
  test("answers each link in order as imported, refused or failed", async () => {
    const importLink: LinkImporter = async (text) => {
      if (text.includes("good")) return ok({ id: "image-1", url: "https://cdn.test/1" });
      if (text.includes("private")) return err({ code: "not_public", message: "x" });
      return err({ code: "IMAGE_STORAGE_UNAVAILABLE", message: "down" });
    };
    const outcomes = await store.run("c1", () => ports(importLink).importLinks([link("good"), link("private"), link("broken")], deadlineIn(1000)));
    expect(outcomes).toEqual([
      { kind: "imported", link: link("good"), image: { imageId: "image-1", url: "https://cdn.test/1", sourceUrl: link("good") } },
      { kind: "refused", link: link("private"), reason: "not_public" },
      { kind: "failed", link: link("broken"), error: { code: "IMAGE_STORAGE_UNAVAILABLE", message: expect.any(String) } },
    ]);
  });

  test("never throws: an unexpected failure of one link is a failed outcome and the others still answer", async () => {
    vi.spyOn(log, "error").mockImplementation(() => undefined);
    const importLink: LinkImporter = async (text) => { if (text.includes("boom")) throw new Error("boom"); return ok({ id: "i", url: "https://cdn.test/i" }); };
    const outcomes = await store.run("c1", () => ports(importLink).importLinks([link("boom"), link("fine")], deadlineIn(1000)));
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["failed", "imported"]);
  });

  test("logs a failed import without the link, the host or the error message", async () => {
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const importLink: LinkImporter = async (text) => { throw Object.assign(new Error(`failed for ${text} token=xyz`), { code: "P2000" }); };
    await store.run("c1", () => ports(importLink).importLinks([link("secret-photo")], deadlineIn(1000)));
    expect(error).toHaveBeenCalledWith({ event: "image_link_import_failed", companyId: "c1", errorKind: "Error", errorCode: "P2000" }, "image_link_import_failed");
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/files\.test|secret-photo|xyz/);
  });

  test("stores a valid link while another link of the call is still downloading", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const done: string[] = [];
    const importLink: LinkImporter = async (text) => {
      if (text.includes("slow")) await gate;
      done.push(text);
      return ok({ id: "i", url: "https://cdn.test/i" });
    };
    const pending = store.run("c1", () => ports(importLink).importLinks([link("slow"), link("quick")], deadlineIn(5000)));
    await sleep(30);
    expect(done).toEqual([link("quick")]);
    finish();
    expect((await pending).map((outcome) => outcome.link)).toEqual([link("slow"), link("quick")]);
  });

  test("never holds more than 6 imports or 3 of one store at once, and decodes at most 2 at once", async () => {
    let inFlight = 0; let maxInFlight = 0; let decoding = 0; let maxDecoding = 0;
    const perStore = new Map<string, number>(); let maxPerStore = 0;
    const importLink: LinkImporter = async (_text, companyId, deadline, limits) => {
      const slot = await limits.acquireImportSlot(companyId, deadline);
      if (!slot.success) return err({ code: "timeout", message: "no slot" });
      inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
      perStore.set(companyId, (perStore.get(companyId) ?? 0) + 1); maxPerStore = Math.max(maxPerStore, perStore.get(companyId)!);
      await sleep(15);
      await limits.withDecodeSlot(deadline, async () => { decoding += 1; maxDecoding = Math.max(maxDecoding, decoding); await sleep(10); decoding -= 1; });
      perStore.set(companyId, perStore.get(companyId)! - 1); inFlight -= 1;
      slot.data();
      return ok({ id: "i", url: "https://cdn.test/i" });
    };
    const shared = ports(importLink);
    const calls = ["a", "b", "c", "d"].map((name) => store.run(name, () => shared.importLinks(Array.from({ length: 5 }, (_, index) => link(`${name}${index}`)), deadlineIn(10_000))));
    const outcomes = (await Promise.all(calls)).flat();
    expect(outcomes).toHaveLength(20);
    expect(outcomes.every((outcome) => outcome.kind === "imported")).toBe(true);
    expect(maxInFlight).toBe(6);
    expect(maxPerStore).toBe(3);
    expect(maxDecoding).toBe(2);
  });

  test("refuses as timeout the links that get no slot before the deadline and logs it once per call", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const importLink: LinkImporter = async (_text, companyId, deadline, limits) => {
      const slot = await limits.acquireImportSlot(companyId, deadline);
      if (!slot.success) return err({ code: "timeout", message: slot.error.message });
      await sleep(400);
      slot.data();
      return ok({ id: "i", url: "https://cdn.test/i" });
    };
    const outcomes = await store.run("c1", () => ports(importLink).importLinks(Array.from({ length: 12 }, (_, index) => link(`p${index}`)), deadlineIn(150)));
    expect(outcomes.filter((outcome) => outcome.kind === "imported")).toHaveLength(3);
    expect(outcomes.filter((outcome) => outcome.kind === "refused" && outcome.reason === "timeout")).toHaveLength(9);
    const busy = warn.mock.calls.filter(([entry]) => (entry as { event?: string }).event === "image_link_slots_busy");
    expect(busy).toHaveLength(1);
    expect(busy[0]![0]).toEqual({ event: "image_link_slots_busy", companyId: "c1", slotsInUse: 3, storeSlotsInUse: 3, waitedMs: expect.any(Number) });
  });

  test("a store that waited for nothing frees its slots for the next call", async () => {
    const importLink: LinkImporter = async (_text, companyId, deadline, limits) => {
      const slot = await limits.acquireImportSlot(companyId, deadline);
      if (!slot.success) return err({ code: "timeout", message: "no slot" });
      slot.data();
      return ok({ id: "i", url: "https://cdn.test/i" });
    };
    const shared = ports(importLink);
    for (let round = 0; round < 3; round += 1) {
      const outcomes = await store.run("c1", () => shared.importLinks(Array.from({ length: 6 }, (_, index) => link(`r${index}`)), deadlineIn(500)));
      expect(outcomes.every((outcome) => outcome.kind === "imported")).toBe(true);
    }
  });
});
