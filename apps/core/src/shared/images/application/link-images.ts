import { fileTypeFromBuffer } from "file-type";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import { uploadImage, validateImage, type ImageRepository, type ImageStorage } from "@core/src/shared/images/application/images";

export type PhotoLinkRefusal = "not_https" | "not_public" | "unreachable" | "http_status" | "too_large" | "too_many_pixels" | "not_image" | "timeout";
export type LinkImportError = Readonly<{ code: PhotoLinkRefusal; message: string }> | Readonly<{ code: "IMAGE_STORAGE_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** `redirects` is how many redirects were followed, for the log. */
export type DownloadedBytes = Readonly<{ bytes: Uint8Array; redirects: number }>;
export type PublicLinkDownload = (link: URL, signal: AbortSignal) => Promise<Result<DownloadedBytes, Readonly<{ code: PhotoLinkRefusal; message: string; redirects: number }>>>;

export type ImportLinkImageDependencies = Readonly<{
  /** Process-wide and per-store import slots; resolves when a slot is free or fails at the deadline. */
  acquireImportSlot: (companyId: string, deadline: Date) => Promise<Result<() => void, Readonly<{ code: "timeout"; message: string }>>>;
  /** The decode pool around `validateImage`. */
  withDecodeSlot: <T>(deadline: Date, work: () => Promise<T>) => Promise<Result<T, Readonly<{ code: "timeout"; message: string }>>>;
  download: PublicLinkDownload;
  storage: ImageStorage;
  repository: ImageRepository;
  uploadTimeoutMs: number;
}>;

const storageUnavailable = { code: "IMAGE_STORAGE_UNAVAILABLE", message: "The image could not be stored" } as const;

/** The last path segment as a storage filename: only letters, digits, dots, dashes and underscores; `photo` when nothing is left. */
function filenameOf(link: URL): string {
  const segment = link.pathname.split("/").filter(Boolean).pop() ?? "";
  let decoded = segment;
  try { decoded = decodeURIComponent(segment); } catch { /* keep the raw segment */ }
  return decoded.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 100) || "photo";
}

function parseLink(text: string): URL | null {
  try {
    const link = new URL(text);
    const port = link.port === "" || link.port === "443";
    return link.protocol === "https:" && !link.username && !link.password && port ? link : null;
  } catch { return null; }
}

/** Slot, download, validate and store one link; the bytes are released before it returns. Logs `image_link_refused` or `image_link_imported`, never the link or its host. */
export async function importLinkImage(link: string, companyId: string, deadline: Date, deps: ImportLinkImageDependencies): Promise<Result<{ id: string; url: string }, LinkImportError>> {
  const started = Date.now();
  const refused = (code: PhotoLinkRefusal, message: string, redirects = 0) => {
    log.info({ event: "image_link_refused", companyId, reason: code, redirects, durationMs: Date.now() - started }, "image_link_refused");
    return err<LinkImportError>({ code, message });
  };
  const url = parseLink(link);
  if (!url) return refused("not_https", "Only https links on port 443 without credentials are allowed");
  const slot = await deps.acquireImportSlot(companyId, deadline);
  if (!slot.success) return refused("timeout", slot.error.message);
  try {
    const signal = AbortSignal.timeout(Math.max(0, deadline.getTime() - Date.now()));
    const downloaded = await deps.download(url, signal);
    if (!downloaded.success) return refused(downloaded.error.code, downloaded.error.message, downloaded.error.redirects);
    const { bytes, redirects } = downloaded.data;
    // The server's Content-Type is ignored: the type is sniffed from the bytes.
    const detected = await fileTypeFromBuffer(bytes);
    if (!detected) return refused("not_image", "The link is not a JPEG, PNG or WebP image", redirects);
    const checked = await deps.withDecodeSlot(deadline, () => validateImage({ bytes, filename: filenameOf(url), declaredContentType: detected.mime }));
    if (!checked.success) return refused("timeout", checked.error.message, redirects);
    if (!checked.data.success) {
      return checked.data.error.code === "IMAGE_TOO_LARGE"
        ? refused("too_many_pixels", "The image has too many pixels", redirects)
        : refused("not_image", "The link is not a JPEG, PNG or WebP image", redirects);
    }
    // The upload is cancelled at its bound, so the slot is released only once the bytes are freed. An upload that already finished on the storage side when it was cut can still leave an object that no row points to; that is an orphan like an abandoned form upload.
    // A cut upload is our storage being slow, not the supplier: never a `timeout` refusal.
    const uploadMs = Math.min(deps.uploadTimeoutMs, deadline.getTime() - Date.now());
    if (uploadMs <= 0) return err(storageUnavailable);
    const stored = await uploadImage({ bytes, filename: filenameOf(url), contentType: checked.data.data.contentType }, deps.storage, deps.repository, { sourceUrl: link, signal: AbortSignal.timeout(uploadMs) });
    if (stored.success) {
      const { contentType, width, height } = checked.data.data;
      log.info({ event: "image_link_imported", companyId, imageId: stored.data.id, mimeType: contentType, bytes: bytes.byteLength, width, height, redirects, durationMs: Date.now() - started }, "image_link_imported");
      return ok(stored.data);
    }
    return stored.error.code === "PERSISTENCE_UNAVAILABLE"
      ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "The image record could not be saved" })
      : err(storageUnavailable);
  } finally {
    slot.data();
  }
}
