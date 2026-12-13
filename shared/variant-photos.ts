import { primaryKey, type FieldPhoto, type PhotoField } from "@shared/product-photos";
import type { EditorRow } from "@shared/product-variants";

/** «foto N de T»: N counts every thumbnail of the field (kept, uploading, failed or marked), T is their total. */
export type PhotoNumber = Readonly<{ number: number; total: number }>;
export type PhotoChoice = PhotoNumber & Readonly<{ imageId: string; url: string; primary: boolean }>;
export type RowPhoto =
  | Readonly<{ kind: "none" }>
  | (PhotoNumber & Readonly<{ kind: "photo"; url: string; marked: "remove" | "discard" | null }>);
export type Preselection = Readonly<{ kind: "photo"; imageId: string }> | Readonly<{ kind: "none" }> | Readonly<{ kind: "nothing" }>;

type KeptPhoto = Extract<FieldPhoto, { kind: "saved" | "uploaded" }>;
const isKept = (photo: FieldPhoto): photo is KeptPhoto => photo.kind === "saved" || photo.kind === "uploaded";

/** Whether rows show a thumbnail: the field has at least one photo of any state. */
export function showsRowPhotos(field: PhotoField): boolean {
  return field.photos.length > 0;
}

/** Offered photos: kept and uploaded, not marked, in field order, with the field's numbering. */
export function photoChoices(field: PhotoField): readonly PhotoChoice[] {
  const primary = primaryKey(field);
  return field.photos.flatMap((photo, index) => isKept(photo) && !photo.marked
    ? [{ number: index + 1, total: field.photos.length, imageId: photo.imageId, url: photo.url, primary: photo.key === primary }]
    : []);
}

/** A row's thumbnail: its choice as the field shows it now (dimmed when marked), or none when it has no choice or the field lacks it. */
export function rowPhoto(field: PhotoField, photoId: string | null): RowPhoto {
  if (photoId === null) return { kind: "none" };
  const index = field.photos.findIndex((photo) => isKept(photo) && photo.imageId === photoId);
  const photo = field.photos[index];
  if (!photo || !isKept(photo)) return { kind: "none" };
  return { kind: "photo", number: index + 1, total: field.photos.length, url: photo.url, marked: photo.marked ? (photo.kind === "saved" ? "remove" : "discard") : null };
}

/** The chooser's initial choice for the selected rows: the shared offered photo, «Sin foto» when all have none, else nothing. */
export function chooserPreselection(rows: readonly EditorRow[], choices: readonly PhotoChoice[]): Preselection {
  if (rows.length === 0) return { kind: "nothing" };
  const first = rows[0].photoId;
  if (rows.some((row) => row.photoId !== first)) return { kind: "nothing" };
  if (first === null) return { kind: "none" };
  return choices.some((choice) => choice.imageId === first) ? { kind: "photo", imageId: first } : { kind: "nothing" };
}
