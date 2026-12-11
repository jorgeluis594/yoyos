import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import i18n from "@mobile/i18n";
import { productPhotoLimits, type ProductApiError } from "@shared/contracts/products";
import {
  addSelection, cancelUpload, counter, freePlaces, hasUnsavedPhotos, loadPhotoField, makePrimary, markForRemoval,
  markRejected, photosToSave, primaryKey, retryUpload, saveBlocker, undoRemoval, type PhotoField,
} from "@shared/product-photos";
import {
  applyWorkingCopy, discardWorkingCopy, emptyValuePhotos, hasAppliedChanges, hasWorkingChanges, loadValuePhotos, markRejectedValuePhotos, openWorkingCopy,
  updatePhotoByKey, updateWorkingField, valuePhotosToSave, workingBlocker, type ValuePhotoSession,
} from "@shared/product-value-photos";
import type { EditorDraft } from "@shared/product-variants";
import { prepareJpeg, usePhotoUploads, type PhotoAsset, type Prepare, type Upload } from "./use-photo-uploads";

export type { PhotoAsset };
export type SavedPhoto = Readonly<{ id: string; url: string }>;
/** The options of a saved product, as far as their value photos go. */
export type SavedOptions = readonly Readonly<{ id: string; name: string; values: readonly Readonly<{ id: string; name: string; photos: readonly SavedPhoto[] }>[] }>[];
/** The strip moves accessibility focus (and the form scrolls) to a thumbnail, the add tile or the line under the strip. */
export type PhotoFocus = Readonly<{ target: string; nonce: number; reveal: boolean }>;
export const addTileTarget = "add";
export const lineTarget = "line";
/** The form-level message above the strip, which the form itself focuses. */
export const messageTarget = "message";

const announce = (message: string) => { void AccessibilityInfo.announceForAccessibility(message); };
const generalSlot = "general";
const emptyField: PhotoField = { loaded: [], photos: [] };
type Store = Readonly<{ general: PhotoField; values: ValuePhotoSession }>;
type Ui = Readonly<{ notice: Readonly<{ selected: number; added: number }> | null; focus: PhotoFocus | null }>;
const noUi: Ui = { notice: null, focus: null };
type ProductApiIssue = NonNullable<ProductApiError["issues"]>[number];

const storeOf = (saved: readonly SavedPhoto[], options: SavedOptions): Store => ({
  general: loadPhotoField(saved as Parameters<typeof loadPhotoField>[0]),
  values: options.length === 0 ? emptyValuePhotos() : loadValuePhotos(options as unknown as Parameters<typeof loadValuePhotos>[0]),
});
const hasKey = (field: PhotoField, key: string) => field.photos.some((photo) => photo.key === key);

/**
 * The photos of a product form: the product's own field and the working copy of one option value, as a strip needs them.
 * `slot` names the field (the general one, or a value id). Every controller shares the form's queue.
 */
function makeController(slot: string, form: FormInternals) {
  const { store, ui, queue, focusOn, setUi, update, fieldOf, onAction } = form;
  const field = slot === generalSlot ? store.general : store.values.working?.[slot] ?? emptyField;
  const state = ui[slot] ?? noUi;
  const apply = (change: (current: PhotoField) => PhotoField) => {
    update((current) => slot === generalSlot ? { ...current, general: change(current.general) } : { ...current, values: updateWorkingField(current.values, slot, change) });
    return fieldOf(slot);
  };
  const focus = (target: string, reveal = false) => focusOn(slot, target, reveal);
  const positionOf = (key: string) => fieldOf(slot).photos.findIndex((photo) => photo.key === key) + 1;
  const clearNotice = () => setUi(slot, { notice: null });

  const add = (picked: readonly PhotoAsset[]) => {
    onAction();
    const keys = picked.map((asset) => { const key = form.nextKey(); queue.register(key, asset); return key; });
    const selection = addSelection(fieldOf(slot), keys);
    apply(() => selection.field);
    for (const key of keys.slice(selection.added)) queue.forget(key);
    setUi(slot, { notice: selection.skipped > 0 ? { selected: keys.length, added: selection.added } : null });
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
    const before = fieldOf(slot);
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
    const before = primaryKey(fieldOf(slot));
    const next = apply((current) => undoRemoval(current, key));
    const message = i18n.t("photoKept", { position: positionOf(key), total: next.photos.length });
    announce(primaryKey(next) === key && before !== key ? `${message} ${i18n.t("photoPrimaryAgain")}` : message);
    focus(key);
  };
  /** Cancel an upload or drop a failed photo: it leaves the field at once and its place is freed. */
  const drop = (key: string) => {
    clearNotice();
    onAction();
    const index = fieldOf(slot).photos.findIndex((photo) => photo.key === key);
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
    const photo = fieldOf(slot).photos.find((candidate) => candidate.key === key);
    if (photo?.kind !== "failed" || !photo.retryable) return;
    apply((current) => retryUpload(current, key));
    focus(key);
    queue.pump();
  };

  return {
    field, notice: state.notice, focus: state.focus, previewOf: queue.previewOf,
    toSave: () => photosToSave(fieldOf(slot)),
    blocker: () => saveBlocker(fieldOf(slot)),
    unsaved: hasUnsavedPhotos(field),
    summary: counter(field), free: freePlaces(field), primary: primaryKey(field),
    max: productPhotoLimits.maxPhotos,
    add, retry, makePrimary: makePrimaryPhoto, mark, undo, drop,
    reject: (indexes: readonly number[]) => { apply((current) => markRejected(current, indexes)); },
    reveal: (key: string) => focus(key, true), focusOn: focus, clearNotice,
  };
}

type FormInternals = Readonly<{
  store: Store;
  ui: Readonly<Record<string, Ui>>;
  queue: ReturnType<typeof usePhotoUploads>;
  nextKey: () => string;
  focusOn: (slot: string, target: string, reveal: boolean) => void;
  setUi: (slot: string, patch: Partial<Ui>) => void;
  update: (change: (current: Store) => Store) => Store;
  fieldOf: (slot: string) => PhotoField;
  onAction: () => void;
}>;

/**
 * The photos of one product form: the product's own field and the photos of every option value, one upload queue for all of them
 * (two jobs, two minutes), and the device side (previews, announcements). The pure rules are the shared ones.
 */
export function useFormPhotos({ upload, prepare = prepareJpeg, saved = [], options = [] }: { upload: Upload; prepare?: Prepare; saved?: readonly SavedPhoto[]; options?: SavedOptions }) {
  const [store, setStore] = useState<Store>(() => storeOf(saved, options));
  const [ui, setUiState] = useState<Readonly<Record<string, Ui>>>({});
  const storeRef = useRef(store);
  const sequence = useRef(0);
  const nonce = useRef(0);
  const mounted = useRef(true);
  const actionRef = useRef<(() => void) | undefined>(undefined);

  const update = useCallback((change: (current: Store) => Store) => {
    const next = change(storeRef.current);
    storeRef.current = next;
    if (mounted.current) setStore(next);
    return next;
  }, []);
  const queue = usePhotoUploads({
    upload, prepare,
    apply: (key, change) => { update((current) => ({ general: hasKey(current.general, key) ? change(current.general) : current.general, values: updatePhotoByKey(current.values, key, change) })); },
    waiting: () => {
      const { general, values } = storeRef.current;
      const fields = [general, ...Object.values(values.applied), ...Object.values(values.working ?? {})];
      const keys = fields.flatMap((field) => field.photos.filter((photo) => photo.kind === "uploading" && photo.startedAt === null).map((photo) => photo.key));
      return [...new Set(keys)];
    },
  });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const setUi = useCallback((slot: string, patch: Partial<Ui>) => setUiState((current) => ({ ...current, [slot]: { ...(current[slot] ?? noUi), ...patch } })), []);
  const focusOn = useCallback((slot: string, target: string, reveal: boolean) => { nonce.current += 1; setUi(slot, { focus: { target, nonce: nonce.current, reveal } }); }, [setUi]);
  const fieldOf = useCallback((slot: string): PhotoField => slot === generalSlot ? storeRef.current.general : storeRef.current.values.working?.[slot] ?? emptyField, []);
  const nextKey = useCallback(() => { sequence.current += 1; return `upload-${sequence.current}`; }, []);
  const onAction = useCallback(() => actionRef.current?.(), []);
  const internals: FormInternals = { store, ui, queue, nextKey, focusOn, setUi, update, fieldOf, onAction };

  // The controllers read the refs only inside their handlers, never while rendering.
  // eslint-disable-next-line react-hooks/refs
  const general = makeController(generalSlot, internals);
  const value = (valueId: string) => makeController(valueId, internals);

  /** A new form state: the saved product's photos (none for a new product). Running uploads are cancelled. */
  const reset = useCallback((nextSaved: readonly SavedPhoto[], nextOptions: SavedOptions = []) => {
    queue.clear();
    const next = storeOf(nextSaved, nextOptions);
    storeRef.current = next;
    setStore(next);
    setUiState({});
  }, [queue]);

  const openWorking = useCallback(() => { update((current) => current.values.working ? current : { ...current, values: openWorkingCopy(current.values) }); }, [update]);
  const applyWorking = useCallback(() => { update((current) => ({ ...current, values: applyWorkingCopy(current.values) })); }, [update]);
  /** Drops the option editor's copy: the photos added only there leave, and their uploads are cancelled. */
  const discardWorking = useCallback(() => {
    if (!storeRef.current.values.working) return;
    const { session, cancelled } = discardWorkingCopy(storeRef.current.values);
    update((current) => ({ ...current, values: session }));
    for (const key of cancelled) { queue.stop(key); queue.forget(key); }
    queue.pump();
  }, [update, queue]);
  /** The values left the option editor (a new option or value was removed): their photos leave the copy and the uploads only it holds are cancelled. */
  const dropWorkingValues = useCallback((valueIds: readonly string[]) => {
    const { working } = storeRef.current.values;
    if (!working) return;
    const leaving = Object.fromEntries(valueIds.flatMap((valueId) => working[valueId] ? [[valueId, working[valueId]] as const] : []));
    const { cancelled } = discardWorkingCopy({ ...storeRef.current.values, working: leaving });
    update((current) => ({ ...current, values: valueIds.reduce((values, valueId) => updateWorkingField(values, valueId, () => emptyField), current.values) }));
    for (const key of cancelled) { queue.stop(key); queue.forget(key); }
    queue.pump();
  }, [update, queue]);

  const session = store.values;
  return {
    general, value, reset, session,
    openWorking, applyWorking, discardWorking, dropWorkingValues,
    hasWorkingChanges: hasWorkingChanges(session),
    hasAppliedChanges: hasAppliedChanges(session),
    /** Where Guardar looks for a value photo that is still uploading or failed, in the order of the form. */
    workingBlocker: (valueOrder: readonly string[]) => workingBlocker(session, valueOrder),
    valuePhotosToSave: (draft: EditorDraft) => valuePhotosToSave(storeRef.current.values, draft),
    rejectValues: (issues: readonly ProductApiIssue[]) => { update((current) => ({ ...current, values: markRejectedValuePhotos(current.values, issues) })); },
    setOnAction: useCallback((action: (() => void) | undefined) => { actionRef.current = action; }, []),
  };
}

export type FormPhotos = ReturnType<typeof useFormPhotos>;
export type PhotoFieldController = ReturnType<typeof makeController>;

/** The product's own photo field alone, with its own queue (a form with value photos uses `useFormPhotos`). */
export function usePhotoField({ upload, prepare, saved = [], onAction }: { upload: Upload; prepare?: Prepare; saved?: readonly SavedPhoto[]; onAction?: () => void }) {
  const form = useFormPhotos({ upload, ...prepare ? { prepare } : {}, saved });
  const { setOnAction } = form;
  useEffect(() => { setOnAction(onAction); }, [setOnAction, onAction]);
  return { ...form.general, reset: (next: readonly SavedPhoto[]) => form.reset(next) };
}
