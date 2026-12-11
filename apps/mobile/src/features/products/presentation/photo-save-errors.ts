import i18n from "@mobile/i18n";
import { productPhotoLimits } from "@shared/contracts/products";
import type { EditorDraft } from "@shared/product-variants";
import type { PhotoFieldController } from "./use-photo-field";

type Issue = Readonly<{ scope?: string; field?: string; reason: string; index?: number; valueId?: string }>;
type SaveError = Readonly<{ code?: string; issues?: readonly Issue[] }>;
/** The issues a failed save carries; transport failures carry none. */
export const issuesOf = (error: object): readonly Issue[] => "issues" in error && Array.isArray(error.issues) ? error.issues as readonly Issue[] : [];
const photoIssues = (error: SaveError) => (error.issues ?? []).filter((issue) => issue.scope === "photo");
const valueIssues = (error: SaveError) => (error.issues ?? []).filter((issue) => issue.scope === "value" && issue.field === "photoIds");
const unusable = (issue: Issue) => issue.reason === "PHOTO_NOT_FOUND" || issue.reason === "DUPLICATE_PHOTO";

/** Why Guardar sends nothing while photos are uploading or failed; the strip shows and focuses the first such thumbnail. */
export function photoSaveBlocker(photos: PhotoFieldController): string | null {
  const blocker = photos.blocker();
  if (!blocker) return null;
  photos.reveal(blocker.key);
  return i18n.t(blocker.kind === "uploading" ? "saveWhileUploading" : "saveWithFailedPhotos");
}

/** Indexes into the sent photo list that core could not use. */
export function rejectedPhotoIndexes(error: SaveError): number[] {
  return photoIssues(error).flatMap((issue) => issue.index !== undefined && unusable(issue) ? [issue.index] : []);
}

/** The name a value goes by in a message: what the seller typed, or «este valor» while it is empty. */
export function valueNameOf(draft: EditorDraft, valueId: string): string {
  const name = draft.options.flatMap((option) => option.values).find((value) => value.id === valueId)?.name.trim();
  return name || i18n.t("thisValue");
}

/** The form-level text of a photo rejection that no thumbnail can carry, or one that names a value. */
export function photoFormError(error: SaveError, rejected: readonly number[], draft?: EditorDraft): string | null {
  const values = valueIssues(error);
  const tooMany = values.find((issue) => issue.reason === "TOO_MANY_PHOTOS");
  if (tooMany) return tooMany.valueId && draft ? i18n.t("valuePhotosTooMany", { name: valueNameOf(draft, tooMany.valueId), max: productPhotoLimits.maxPhotos }) : i18n.t("photoRejectedField");
  const bad = values.find(unusable);
  if (bad) return bad.valueId && draft ? i18n.t("valuePhotoRejected", { name: valueNameOf(draft, bad.valueId) }) : i18n.t("photoRejectedField");
  if ((error.issues ?? []).some((issue) => issue.reason === "TOO_MANY_PHOTOS")) return i18n.t("photosTooMany", { max: productPhotoLimits.maxPhotos });
  const unlocated = photoIssues(error).some((issue) => unusable(issue) && issue.index === undefined);
  return unlocated || (error.code === "IMAGE_NOT_FOUND" && rejected.length === 0) ? i18n.t("photoRejectedField") : null;
}
