import { useCallback, useEffect, useRef, useState } from "react";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { failUpload, finishUpload, startUpload, uploadFailure, type PhotoField, type PhotosToSave } from "@shared/product-photos";
import {
  applyWorkingCopy, discardWorkingCopy, emptyValuePhotos, hasAppliedChanges, hasWorkingChanges, loadValuePhotos, markRejectedValuePhotos, openWorkingCopy,
  updatePhotoByKey, updateWorkingField, valuePhotosToSave, workingBlocker, type ValuePhotoBlocker, type ValuePhotoSession,
} from "@shared/product-value-photos";
import type { EditorDraft } from "@shared/product-variants";
import type { FieldStore } from "@core/src/features/products/presentation/product-photos-field";
import type { PhotoUploads } from "@core/src/features/products/presentation/use-photo-uploads";

type Options = ProductDetailResponse["product"]["options"];
type Issues = Parameters<typeof markRejectedValuePhotos>[1];

const emptyField: PhotoField = { loaded: [], photos: [] };

/** The ids of the values the draft still keeps: not marked, in an option not marked. */
function liveValueIds(draft: EditorDraft): ReadonlySet<string> {
  return new Set(draft.options.filter((option) => !option.marked).flatMap((option) => option.values.filter((value) => !value.marked).map((value) => value.id)));
}

/** The value photos of one product form: the editor model of `shared/product-value-photos` plus the answers of the form's upload queue. */
export function useValuePhotos(options: Options | undefined, uploads: PhotoUploads) {
  const [initial] = useState(() => options ? loadValuePhotos(options) : emptyValuePhotos());
  const [session, setSession] = useState<ValuePhotoSession>(initial);
  const ref = useRef<ValuePhotoSession>(initial);
  const commit = useCallback((next: ValuePhotoSession) => { ref.current = next; setSession(next); }, []);

  useEffect(() => uploads.subscribe({
    started: (key, previewUrl) => commit(updatePhotoByKey(ref.current, key, (field) => startUpload(field, key, Date.now(), previewUrl))),
    settled: (key, outcome) => commit(updatePhotoByKey(ref.current, key, (field) =>
      "imageId" in outcome ? finishUpload(field, key, outcome) : failUpload(field, key, uploadFailure(outcome)))),
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = (keys: readonly string[]) => keys.forEach((key) => uploads.release(key));
  const stores = useRef(new Map<string, FieldStore>());

  return {
    session,
    /** The photos of a value as the open option editor shows them; without an editor, as the form holds them. */
    fieldOf: (valueId: string): PhotoField => (session.working ?? session.applied)[valueId] ?? emptyField,
    /** Where one value's «Fotos» box reads and writes: its working copy. */
    storeOf: (valueId: string): FieldStore => {
      const known = stores.current.get(valueId);
      if (known) return known;
      const store: FieldStore = {
        get: () => ref.current.working?.[valueId] ?? emptyField,
        set: (next) => commit(updateWorkingField(ref.current, valueId, () => next)),
      };
      stores.current.set(valueId, store);
      return store;
    },
    open: () => commit(openWorkingCopy(ref.current)),
    apply: () => commit(applyWorkingCopy(ref.current)),
    /** Drops the open option editor's copy and stops the uploads that existed only in it. */
    discard: () => { const result = discardWorkingCopy(ref.current); commit(result.session); cancel(result.cancelled); },
    /** The seller dropped a value that was never part of the form: its photos in the copy go and its uploads stop. */
    dropValue: (valueId: string) => {
      const working = ref.current.working;
      const field = working?.[valueId];
      if (!working || !field) return;
      commit({ ...ref.current, working: Object.fromEntries(Object.entries(working).filter(([id]) => id !== valueId)) });
      cancel(field.photos.filter((photo) => photo.kind === "uploading" || photo.kind === "failed").map((photo) => photo.key));
    },
    blocker: (valueOrder: readonly string[]): ValuePhotoBlocker | null => workingBlocker(session, valueOrder),
    hasWorkingChanges: hasWorkingChanges(session),
    /** Applied changes of values the form still keeps; photos of a value removed with its option are not changes. */
    appliedDirty: (draft: EditorDraft): boolean => {
      const live = liveValueIds(draft);
      return hasAppliedChanges({ ...session, applied: Object.fromEntries(Object.entries(session.applied).filter(([valueId]) => live.has(valueId))) });
    },
    toSave: (draft: EditorDraft): Readonly<Record<string, PhotosToSave>> => valuePhotosToSave(ref.current, draft),
    reject: (issues: Issues) => commit(markRejectedValuePhotos(ref.current, issues)),
    /** Whether the value has photos that stay (not marked, not failed), so a removal line says its photos go too. */
    hasPhotos: (valueId: string): boolean => fieldHasPhotos((session.working ?? session.applied)[valueId]),
  };
}

function fieldHasPhotos(field: PhotoField | undefined): boolean {
  return (field?.photos ?? []).some((photo) => (photo.kind === "saved" || photo.kind === "uploaded") && !photo.marked);
}

export type ValuePhotos = ReturnType<typeof useValuePhotos>;
