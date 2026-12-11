import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import { parsePhotoLink } from "@core/src/features/assistants/domain/photo-link";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";

/** A photo the product has now, as the edit resolves entries against it. */
export type KnownPhoto = Readonly<{ imageId: string; url: string | null; sourceUrl: string | null }>;
/** One entry of the list the agent sent, resolved: a photo the product has, or a link to download. */
export type PhotoEntry = Readonly<{ kind: "existing"; imageId: string }> | Readonly<{ kind: "new"; link: PhotoLink }>;
/** Why a link was refused; the same literals as `LinkRefusal` of the write ports (the domain does not import the application). */
export type PhotoProblemReason = "not_https" | "not_public" | "unreachable" | "http_status" | "too_large" | "too_many_pixels" | "not_image" | "timeout" | "repeated";
/** A link that cannot be used as sent; `position` counts from 1 in the list the agent sent. */
export type PhotoEntryProblem = Readonly<{ position: number; link: string; reason: PhotoProblemReason }>;
export type ResolvedPhotoEntries = Readonly<{
  entries: readonly PhotoEntry[];
  /** The links to download, each once, in order, with their position (from 1) in the list the agent sent. */
  newLinks: readonly Readonly<{ link: PhotoLink; position: number }>[];
  issues: readonly WriteIssue[];
  problems: readonly PhotoEntryProblem[];
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same text as an unknown photo whatever the cause (another product's, another store's, not an identifier): the product name is filled by the caller. */
const notFound: WriteIssue = { reason: "PHOTO_NOT_FOUND", product: "" };

/**
 * Resolves the entries of `agregar_fotos` or `fotos`: a UUID of a photo of this product is `existing`; any other UUID or text that is not a link is the same
 * «Esa foto no es de …» issue; an `https://` text equal (trimmed) to a photo's source link or current address is that `existing` photo; any other link is `new`.
 * An image repeated in the list, by identifier or by link, is refused once.
 */
export function resolvePhotoEntries(raw: readonly string[], photos: readonly KnownPhoto[]): ResolvedPhotoEntries {
  const byId = new Map(photos.map((photo) => [photo.imageId, photo] as const));
  const bySource = new Map<string, string>();
  for (const photo of photos) {
    if (photo.sourceUrl !== null) bySource.set(photo.sourceUrl, photo.imageId);
  }
  for (const photo of photos) {
    if (photo.url !== null && !bySource.has(photo.url)) bySource.set(photo.url, photo.imageId);
  }
  const entries: PhotoEntry[] = [];
  const newLinks: { link: PhotoLink; position: number }[] = [];
  const issues: WriteIssue[] = [];
  const problems: PhotoEntryProblem[] = [];
  const seen = new Set<string>();
  let repeatedImage = false;
  raw.forEach((text, index) => {
    const trimmed = text.trim();
    if (uuid.test(trimmed)) {
      const id = trimmed.toLowerCase();
      if (!byId.has(id)) { if (!issues.some((issue) => issue.reason === "PHOTO_NOT_FOUND")) issues.push(notFound); return; }
      if (seen.has(id)) { repeatedImage = true; return; }
      seen.add(id);
      entries.push({ kind: "existing", imageId: id });
      return;
    }
    const parsed = parsePhotoLink(trimmed);
    if (!parsed.success) {
      if (trimmed.startsWith("https://")) problems.push({ position: index + 1, link: trimmed, reason: "unreachable" });
      else if (trimmed.startsWith("http")) problems.push({ position: index + 1, link: trimmed, reason: "not_https" });
      else if (!issues.some((issue) => issue.reason === "PHOTO_NOT_FOUND")) issues.push(notFound);
      return;
    }
    const link = parsed.data;
    const known = bySource.get(link);
    if (known !== undefined) {
      if (seen.has(known)) { repeatedImage = true; return; }
      seen.add(known);
      entries.push({ kind: "existing", imageId: known });
      return;
    }
    if (seen.has(link)) { problems.push({ position: index + 1, link, reason: "repeated" }); return; }
    seen.add(link);
    entries.push({ kind: "new", link });
    newLinks.push({ link, position: index + 1 });
  });
  if (repeatedImage) issues.push({ reason: "DUPLICATE_PHOTO" });
  return { entries, newLinks, issues, problems };
}
