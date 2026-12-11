import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { importPublicLinkImage, type LinkImportError } from "@core/src/shared/images";
import type { ImportLinkImageDependencies } from "@core/src/shared/images/application/link-images";
import { createReadSlots } from "@core/src/composition/assistant-read-slots";
import type { LinkImportOutcome, LinkRefusal, PhotoLinkPorts } from "@core/src/features/assistants/application/product-write-ports";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";

// Initial values from the technical design (section 2); every one is adjustable through the environment.
const photoLinkEnvSchema = z.object({
  ASSISTANT_LINK_IMPORT_DEADLINE_MS: z.coerce.number().int().positive().default(19_000),
  ASSISTANT_PHOTO_STORE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  ASSISTANT_LINK_IMPORT_SLOTS: z.coerce.number().int().positive().default(6),
  ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE: z.coerce.number().int().positive().default(3),
  ASSISTANT_LINK_DECODE_SLOTS: z.coerce.number().int().positive().default(2),
});

export type PhotoLinkConfig = Readonly<{
  /** Every link import (slot wait, download, decode and upload) ends this long after the call started. */
  importDeadlineMs: number;
  uploadTimeoutMs: number;
  /** At most this many imports per process and per store hold bytes at once (6 × 10 MB = 60 MB). */
  importSlots: number;
  importSlotsPerStore: number;
  decodeSlots: number;
}>;

export function parsePhotoLinkConfig(env: Readonly<Record<string, string | undefined>>): PhotoLinkConfig {
  const parsed = photoLinkEnvSchema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== "")));
  return {
    importDeadlineMs: parsed.ASSISTANT_LINK_IMPORT_DEADLINE_MS,
    uploadTimeoutMs: parsed.ASSISTANT_PHOTO_STORE_TIMEOUT_MS,
    importSlots: parsed.ASSISTANT_LINK_IMPORT_SLOTS,
    importSlotsPerStore: parsed.ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE,
    decodeSlots: parsed.ASSISTANT_LINK_DECODE_SLOTS,
  };
}

export const photoLinkConfig: PhotoLinkConfig = parsePhotoLinkConfig(process.env);

type Limits = Pick<ImportLinkImageDependencies, "acquireImportSlot" | "withDecodeSlot" | "uploadTimeoutMs">;
export type LinkImporter = (link: string, companyId: string, deadline: Date, limits: Limits) => Promise<Result<{ id: string; url: string }, LinkImportError>>;

type Options = Readonly<{ config: PhotoLinkConfig; importLink: LinkImporter; companyId: () => string }>;

const refusals: ReadonlySet<string> = new Set<LinkRefusal>(["not_https", "not_public", "unreachable", "http_status", "too_large", "too_many_pixels", "not_image", "timeout"]);
const remaining = (deadline: Date) => Math.max(0, deadline.getTime() - Date.now());

/** Process-wide import slots and decode slots shared by every call; each store holds at most `importSlotsPerStore` of the import slots. */
export function createPhotoLinkPorts({ config, importLink, companyId }: Options): PhotoLinkPorts {
  const processSlots = createReadSlots(config.importSlots, 0);
  const decodeSlots = createReadSlots(config.decodeSlots, 0);
  const stores = new Map<string, { slots: ReturnType<typeof createReadSlots>; references: number; held: number }>();
  let held = 0;

  async function acquireImportSlot(store: string, deadline: Date, onBusy: (waitedMs: number) => void): ReturnType<ImportLinkImageDependencies["acquireImportSlot"]> {
    const started = Date.now();
    let entry = stores.get(store);
    if (!entry) { entry = { slots: createReadSlots(config.importSlotsPerStore, 0), references: 0, held: 0 }; stores.set(store, entry); }
    const own = entry;
    own.references += 1;
    const forget = () => { own.references -= 1; if (own.references === 0) stores.delete(store); };
    // The store's slot first, so a store that is over its share waits alone instead of queueing for the process pool.
    const storeSlot = await own.slots.acquire(remaining(deadline));
    const processSlot = storeSlot ? await processSlots.acquire(remaining(deadline)) : null;
    if (!storeSlot || !processSlot) {
      storeSlot?.release();
      onBusy(Date.now() - started);
      forget();
      return err({ code: "timeout", message: "No import slot was free before the deadline" });
    }
    own.held += 1; held += 1;
    return ok(() => { own.held -= 1; held -= 1; processSlot.release(); storeSlot.release(); forget(); });
  }

  async function withDecodeSlot<T>(deadline: Date, work: () => Promise<T>) {
    const slot = await decodeSlots.acquire(remaining(deadline));
    if (!slot) return err({ code: "timeout" as const, message: "No decode slot was free before the deadline" });
    try { return ok(await work()); } finally { slot.release(); }
  }

  async function importOne(text: PhotoLink, store: string, deadline: Date, onBusy: (waitedMs: number) => void): Promise<LinkImportOutcome> {
    try {
      const imported = await importLink(text, store, deadline, {
        acquireImportSlot: (companyId, limit) => acquireImportSlot(companyId, limit, onBusy), withDecodeSlot, uploadTimeoutMs: config.uploadTimeoutMs,
      });
      if (imported.success) return { kind: "imported", link: text, image: { imageId: imported.data.id, url: imported.data.url, sourceUrl: text } };
      const { code, message } = imported.error;
      if (refusals.has(code)) return { kind: "refused", link: text, reason: code as LinkRefusal };
      return { kind: "failed", link: text, error: { code: code === "IMAGE_STORAGE_UNAVAILABLE" ? "IMAGE_STORAGE_UNAVAILABLE" : "PERSISTENCE_UNAVAILABLE", message } };
    } catch (cause) {
      // Only the error class and code: a full error can carry the link or its host in its message or call arguments.
      log.error({ event: "image_link_import_failed", companyId: store, errorKind: cause instanceof Error ? cause.name : typeof cause, errorCode: typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string" ? cause.code : undefined }, "image_link_import_failed");
      return { kind: "failed", link: text, error: { code: "PERSISTENCE_UNAVAILABLE", message: "The image could not be imported" } };
    }
  }

  return {
    async importLinks(links, deadline) {
      const store = companyId();
      let reported = false;
      const onBusy = (waitedMs: number) => {
        if (reported) return;
        reported = true;
        log.warn({ event: "image_link_slots_busy", companyId: store, slotsInUse: held, storeSlotsInUse: stores.get(store)?.held ?? 0, waitedMs }, "image_link_slots_busy");
      };
      return Promise.all(links.map((text) => importOne(text, store, deadline, onBusy)));
    },
  };
}

export const photoLinkPorts: PhotoLinkPorts = createPhotoLinkPorts({ config: photoLinkConfig, importLink: importPublicLinkImage, companyId: getCompanyId });
