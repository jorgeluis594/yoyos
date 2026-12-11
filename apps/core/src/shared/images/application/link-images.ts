import { fileTypeFromBuffer } from "file-type";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { uploadImage, validateImage, type ImageRepository, type ImageStorage } from "@core/src/shared/images/application/images";

export type PhotoLinkRefusal = "not_https" | "not_public" | "unreachable" | "http_status" | "too_large" | "too_many_pixels" | "not_image" | "timeout";
export type LinkImportError = Readonly<{ code: PhotoLinkRefusal; message: string }> | Readonly<{ code: "IMAGE_STORAGE_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type DownloadedBytes = Readonly<{ bytes: Uint8Array }>;
export type PublicLinkDownload = (link: URL, signal: AbortSignal) => Promise<Result<DownloadedBytes, Readonly<{ code: PhotoLinkRefusal; message: string }>>>;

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

/** Resolves when `work` does, or with `null` once `ms` have passed (the work keeps running; the caller no longer waits for it). */
async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); });
  try { return await Promise.race([work, expired]); } finally { clearTimeout(timer); }
}

/** Slot, download, validate and store one link; the bytes are released before it returns. */
export async function importLinkImage(link: string, companyId: string, deadline: Date, deps: ImportLinkImageDependencies): Promise<Result<{ id: string; url: string }, LinkImportError>> {
  const url = parseLink(link);
  if (!url) return err({ code: "not_https", message: "Only https links on port 443 without credentials are allowed" });
  const slot = await deps.acquireImportSlot(companyId, deadline);
  if (!slot.success) return err({ code: "timeout", message: slot.error.message });
  try {
    const signal = AbortSignal.timeout(Math.max(0, deadline.getTime() - Date.now()));
    const downloaded = await deps.download(url, signal);
    if (!downloaded.success) return err(downloaded.error);
    const { bytes } = downloaded.data;
    // The server's Content-Type is ignored: the type is sniffed from the bytes.
    const detected = await fileTypeFromBuffer(bytes);
    if (!detected) return err({ code: "not_image", message: "The link is not a JPEG, PNG or WebP image" });
    const checked = await deps.withDecodeSlot(deadline, () => validateImage({ bytes, filename: filenameOf(url), declaredContentType: detected.mime }));
    if (!checked.success) return err({ code: "timeout", message: checked.error.message });
    if (!checked.data.success) {
      return checked.data.error.code === "IMAGE_TOO_LARGE"
        ? err({ code: "too_many_pixels", message: "The image has too many pixels" })
        : err({ code: "not_image", message: "The link is not a JPEG, PNG or WebP image" });
    }
    // An upload cut by either bound is our storage being slow, not the supplier: never a `timeout` refusal.
    const stored = await within(Math.min(deps.uploadTimeoutMs, deadline.getTime() - Date.now()),
      uploadImage({ bytes, filename: filenameOf(url), contentType: checked.data.data.contentType }, deps.storage, deps.repository, { sourceUrl: link }));
    if (!stored) return err(storageUnavailable);
    if (stored.success) return ok(stored.data);
    return stored.error.code === "PERSISTENCE_UNAVAILABLE"
      ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "The image record could not be saved" })
      : err(storageUnavailable);
  } finally {
    slot.data();
  }
}
