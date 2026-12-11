import type { ProductApiError, ProductDetailResponse } from "@shared/contracts/products";
import { loadPhotoField, markRejected, photosToSave, hasUnsavedPhotos, type PhotoField, type PhotosToSave } from "@shared/product-photos";
import type { EditorDraft } from "@shared/product-variants";

type ProductApiIssue = NonNullable<ProductApiError["issues"]>[number];

/** One `PhotoField` per option value, by value id. */
export type ValuePhotoFields = Readonly<Record<string, PhotoField>>;
/**
 * The photos of every value while a form is open, in two layers: `applied` is what the form holds as pending, `working` is the open option editor's copy (null when closed).
 * Uploads started in the option editor live only in `working` until **Listo** applies them.
 */
export type ValuePhotoSession = Readonly<{ loaded: Readonly<Record<string, readonly string[]>>; applied: ValuePhotoFields; working: ValuePhotoFields | null }>;
export type ValuePhotoBlocker = Readonly<{ valueId: string; kind: "uploading" | "failed"; key: string }>;

const emptyField: PhotoField = { loaded: [], photos: [] };

export function loadValuePhotos(options: ProductDetailResponse["product"]["options"]): ValuePhotoSession {
  const values = options.flatMap((option) => option.values);
  return {
    loaded: Object.fromEntries(values.map((value) => [value.id, value.photos.map((photo) => photo.id)])),
    applied: Object.fromEntries(values.map((value) => [value.id, loadPhotoField(value.photos)])),
    working: null,
  };
}

export const emptyValuePhotos = (): ValuePhotoSession => ({ loaded: {}, applied: {}, working: null });

/** Starts the option editor's copy from the applied state; a value without an entry gets an empty field when the copy first touches it. */
export const openWorkingCopy = (session: ValuePhotoSession): ValuePhotoSession => ({ ...session, working: { ...session.applied } });

export function updateWorkingField(session: ValuePhotoSession, valueId: string, change: (field: PhotoField) => PhotoField): ValuePhotoSession {
  if (!session.working) return session;
  return { ...session, working: { ...session.working, [valueId]: change(session.working[valueId] ?? emptyField) } };
}

const hasKey = (field: PhotoField, key: string) => field.photos.some((photo) => photo.key === key);

function changeByKey(fields: ValuePhotoFields, key: string, change: (field: PhotoField) => PhotoField): ValuePhotoFields {
  return Object.fromEntries(Object.entries(fields).map(([valueId, field]) => [valueId, hasKey(field, key) ? change(field) : field]));
}

/** Applies the change to the photo of `key` wherever it is (an upload answer); a key not found changes nothing. */
export function updatePhotoByKey(session: ValuePhotoSession, key: string, change: (field: PhotoField) => PhotoField): ValuePhotoSession {
  const found = Object.values(session.applied).some((field) => hasKey(field, key)) || Object.values(session.working ?? {}).some((field) => hasKey(field, key));
  if (!found) return session;
  return { ...session, applied: changeByKey(session.applied, key, change), working: session.working && changeByKey(session.working, key, change) };
}

/** The first value (in the given order) with a failed photo, else with an uploading one; failed wins. */
export function workingBlocker(session: ValuePhotoSession, valueOrder: readonly string[]): ValuePhotoBlocker | null {
  if (!session.working) return null;
  for (const kind of ["failed", "uploading"] as const) {
    for (const valueId of valueOrder) {
      const photo = session.working[valueId]?.photos.find((candidate) => candidate.kind === kind);
      if (photo) return { valueId, kind, key: photo.key };
    }
  }
  return null;
}

const signature = (field: PhotoField | undefined) => (field?.photos ?? []).map((photo) => `${photo.key}:${photo.kind}:${"marked" in photo && photo.marked}`).join("|");

export function hasWorkingChanges(session: ValuePhotoSession): boolean {
  const { working } = session;
  if (!working) return false;
  return [...new Set([...Object.keys(working), ...Object.keys(session.applied)])].some((valueId) => signature(working[valueId]) !== signature(session.applied[valueId]));
}

export const applyWorkingCopy = (session: ValuePhotoSession): ValuePhotoSession => ({ ...session, applied: { ...session.applied, ...session.working }, working: null });

/** Drops the copy; `cancelled` are the keys of uploading photos only in it, which the queue aborts. */
export function discardWorkingCopy(session: ValuePhotoSession): Readonly<{ session: ValuePhotoSession; cancelled: readonly string[] }> {
  const kept = new Set(Object.values(session.applied).flatMap((field) => field.photos.map((photo) => photo.key)));
  const cancelled = Object.values(session.working ?? {}).flatMap((field) => field.photos.filter((photo) => photo.kind === "uploading" && !kept.has(photo.key)).map((photo) => photo.key));
  return { session: { ...session, working: null }, cancelled };
}

export const hasAppliedChanges = (session: ValuePhotoSession): boolean => Object.values(session.applied).some(hasUnsavedPhotos);

/** Per value of the draft not marked for removal: `untouched` or the whole list; values absent from the draft are skipped. */
export function valuePhotosToSave(session: ValuePhotoSession, draft: EditorDraft): Readonly<Record<string, PhotosToSave>> {
  const values = draft.options.filter((option) => !option.marked).flatMap((option) => option.values.filter((value) => !value.marked));
  return Object.fromEntries(values.map((value) => {
    const field = session.applied[value.id];
    return [value.id, field ? photosToSave(field) : { kind: "untouched" } as const];
  }));
}

/** Marks the rejected thumbnails of each value from the `photoIds` issues of a save; clears earlier marks. */
export function markRejectedValuePhotos(session: ValuePhotoSession, issues: readonly ProductApiIssue[]): ValuePhotoSession {
  const sent = (valueId: string) => issues.flatMap((issue) => issue.scope === "value" && issue.field === "photoIds" && issue.valueId === valueId && issue.index !== undefined ? [issue.index] : []);
  return { ...session, applied: Object.fromEntries(Object.entries(session.applied).map(([valueId, field]) => [valueId, markRejected(field, sent(valueId))])) };
}
