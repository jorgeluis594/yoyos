import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import i18n from "@mobile/i18n";
import { productPhotoLimits } from "@shared/contracts/products";
import {
  addSelection, cancelUpload, counter, freePlaces, hasUnsavedPhotos, loadPhotoField, makePrimary, markForRemoval,
  markRejected, photosToSave, primaryKey, retryUpload, saveBlocker, undoRemoval, type PhotoField,
} from "@shared/product-photos";
import { prepareJpeg, usePhotoUploads, type PhotoAsset, type Prepare, type Upload } from "./use-photo-uploads";

export type { PhotoAsset };
export type SavedPhoto = Readonly<{ id: string; url: string }>;
/** The strip moves accessibility focus (and the form scrolls) to a thumbnail, the add tile or the line under the strip. */
export type PhotoFocus = Readonly<{ target: string; nonce: number; reveal: boolean }>;
export const addTileTarget = "add";
export const lineTarget = "line";
/** The form-level message above the strip, which the form itself focuses. */
export const messageTarget = "message";

const announce = (message: string) => { void AccessibilityInfo.announceForAccessibility(message); };
type Ui = Readonly<{ notice: Readonly<{ selected: number; added: number }> | null; focus: PhotoFocus | null }>;
const noUi: Ui = { notice: null, focus: null };

/** The product's photo field as a strip needs it. The controller shares the form's queue. */
function makeController(form: FormInternals) {
  const { field, ui, queue, focusOn, setUi, update, fieldOf, onAction } = form;
  const apply = (change: (current: PhotoField) => PhotoField) => update(change);
  const focus = (target: string, reveal = false) => focusOn(target, reveal);
  const positionOf = (key: string) => fieldOf().photos.findIndex((photo) => photo.key === key) + 1;
  const clearNotice = () => setUi({ notice: null });

  const add = (picked: readonly PhotoAsset[]) => {
    onAction();
    const keys = picked.map((asset) => { const key = form.nextKey(); queue.register(key, asset); return key; });
    const selection = addSelection(fieldOf(), keys);
    apply(() => selection.field);
    for (const key of keys.slice(selection.added)) queue.forget(key);
    setUi({ notice: selection.skipped > 0 ? { selected: keys.length, added: selection.added } : null });
    if (selection.added > 0) announce(i18n.t("photosAdded", { count: selection.added }));
    if (freePlaces(selection.field) === 0 && selection.added > 0) focus(lineTarget);
    queue.pump();
    return selection;
  };
  const makePrimaryPhoto = (key: string) => {
    clearNotice();
    onAction();
    const next = apply((current) => makePrimary(current, key));
    announce(i18n.t("photoNowPrimary", { total: next.photos.length }));
    focus(key);
  };
  const mark = (key: string) => {
    clearNotice();
    onAction();
    const before = fieldOf();
    const wasPrimary = primaryKey(before) === key;
    const photo = before.photos.find((candidate) => candidate.key === key);
    const next = apply((current) => markForRemoval(current, key));
    const message = i18n.t(photo?.kind === "saved" ? "photoWillDelete" : "photoWillRemove", { position: positionOf(key), total: next.photos.length });
    const nextPrimary = primaryKey(next);
    announce(wasPrimary && nextPrimary ? `${message} ${i18n.t("photoNextPrimary", { position: next.photos.findIndex((candidate) => candidate.key === nextPrimary) + 1 })}` : message);
    focus(key);
  };
  const undo = (key: string) => {
    clearNotice();
    onAction();
    const before = primaryKey(fieldOf());
    const next = apply((current) => undoRemoval(current, key));
    const message = i18n.t("photoKept", { position: positionOf(key), total: next.photos.length });
    announce(primaryKey(next) === key && before !== key ? `${message} ${i18n.t("photoPrimaryAgain")}` : message);
    focus(key);
  };
  /** Cancel an upload or drop a failed photo: it leaves the field at once and its place is freed. */
  const drop = (key: string) => {
    clearNotice();
    onAction();
    const index = fieldOf().photos.findIndex((photo) => photo.key === key);
    queue.stop(key);
    queue.forget(key);
    const next = apply((current) => cancelUpload(current, key));
    announce(next.photos.length === 0 ? i18n.t("photoRemovedNone") : i18n.t("photoRemovedLeft", { count: next.photos.length }));
    focus(next.photos[index]?.key ?? next.photos[index - 1]?.key ?? addTileTarget);
    queue.pump();
  };
  const retry = (key: string) => {
    clearNotice();
    onAction();
    const photo = fieldOf().photos.find((candidate) => candidate.key === key);
    if (photo?.kind !== "failed" || !photo.retryable) return;
    apply((current) => retryUpload(current, key));
    focus(key);
    queue.pump();
  };

  return {
    field, notice: state.notice, focus: state.focus, previewOf: queue.previewOf,
    toSave: () => photosToSave(fieldOf()),
    blocker: () => saveBlocker(fieldOf()),
    unsaved: hasUnsavedPhotos(field),
    summary: counter(field), free: freePlaces(field), primary: primaryKey(field),
    max: productPhotoLimits.maxPhotos,
    add, retry, makePrimary: makePrimaryPhoto, mark, undo, drop,
    reject: (indexes: readonly number[]) => { apply((current) => markRejected(current, indexes)); },
    reveal: (key: string) => focus(key, true), focusOn: focus, clearNotice,
  };
}

type FormInternals = Readonly<{
  field: PhotoField;
  ui: Ui;
  queue: ReturnType<typeof usePhotoUploads>;
  nextKey: () => string;
  focusOn: (target: string, reveal: boolean) => void;
  setUi: (patch: Partial<Ui>) => void;
  update: (change: (current: PhotoField) => PhotoField) => PhotoField;
  fieldOf: () => PhotoField;
  onAction: () => void;
}>;

/**
 * The product's photo field of the form: one upload queue (two jobs, two minutes) and the device side (previews, announcements).
 * The pure rules are the shared ones. The product editor provider owns it so the «Variantes» screen can read it.
 */
export function useFormPhotos({ upload, prepare = prepareJpeg, saved = [] }: { upload: Upload; prepare?: Prepare; saved?: readonly SavedPhoto[] }) {
  const [field, setField] = useState<PhotoField>(() => loadPhotoField(saved));
  const [ui, setUiState] = useState<Ui>(noUi);
  const fieldRef = useRef(field);
  const sequence = useRef(0);
  const nonce = useRef(0);
  const mounted = useRef(true);
  const actionRef = useRef<(() => void) | undefined>(undefined);

  const update = useCallback((change: (current: PhotoField) => PhotoField) => {
    const next = change(fieldRef.current);
    fieldRef.current = next;
    if (mounted.current) setField(next);
    return next;
  }, []);
  const queue = usePhotoUploads({
    upload, prepare,
    apply: (key, change) => { if (fieldRef.current.photos.some((photo) => photo.key === key)) update(change); },
    waiting: () => fieldRef.current.photos.filter((photo) => photo.kind === "uploading" && photo.startedAt === null).map((photo) => photo.key),
  });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const setUi = useCallback((patch: Partial<Ui>) => setUiState((current) => ({ ...current, ...patch })), []);
  const focusOn = useCallback((target: string, reveal: boolean) => { nonce.current += 1; setUi({ focus: { target, nonce: nonce.current, reveal } }); }, [setUi]);
  const fieldOf = useCallback(() => fieldRef.current, []);
  const nextKey = useCallback(() => { sequence.current += 1; return `upload-${sequence.current}`; }, []);
  const onAction = useCallback(() => actionRef.current?.(), []);

  // The controller reads the refs only inside its handlers, never while rendering.
  // eslint-disable-next-line react-hooks/refs
  const general = makeController({ field, ui, queue, nextKey, focusOn, setUi, update, fieldOf, onAction });

  /** A new form state: the saved product's photos (none for a new product). Running uploads are cancelled. */
  const reset = useCallback((nextSaved: readonly SavedPhoto[]) => {
    queue.clear();
    const next = loadPhotoField(nextSaved);
    fieldRef.current = next;
    setField(next);
    setUiState(noUi);
  }, [queue]);

  return {
    general, reset,
    setOnAction: useCallback((action: (() => void) | undefined) => { actionRef.current = action; }, []),
  };
}

export type FormPhotos = ReturnType<typeof useFormPhotos>;
export type PhotoFieldController = ReturnType<typeof makeController>;

/** The product's own photo field alone, with its own queue. */
export function usePhotoField({ upload, prepare, saved = [], onAction }: { upload: Upload; prepare?: Prepare; saved?: readonly SavedPhoto[]; onAction?: () => void }) {
  const form = useFormPhotos({ upload, ...prepare ? { prepare } : {}, saved });
  const { setOnAction } = form;
  useEffect(() => { setOnAction(onAction); }, [setOnAction, onAction]);
  return { ...form.general, reset: (next: readonly SavedPhoto[]) => form.reset(next) };
}
