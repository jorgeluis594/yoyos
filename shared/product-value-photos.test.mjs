import assert from "node:assert/strict";
import { test } from "node:test";
import { addSelection, finishUpload, markForRemoval, startUpload, failUpload } from "./product-photos.ts";
import { createDraft, draftFromProduct, removeValue } from "./product-variants.ts";
import {
  applyWorkingCopy, discardWorkingCopy, emptyValuePhotos, hasAppliedChanges, hasWorkingChanges, loadValuePhotos, markRejectedValuePhotos, openWorkingCopy,
  updatePhotoByKey, updateWorkingField, valuePhotosToSave, workingBlocker,
} from "./product-value-photos.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const shot = (n) => ({ id: id(n), url: `https://img/${n}.jpg` });
const options = () => [{ id: id(10), name: "Color", values: [{ id: id(11), name: "Rojo", photos: [shot(1), shot(2)] }, { id: id(12), name: "Azul", photos: [] }] }];
const ROJO = id(11);
const AZUL = id(12);
const upload = (field, key, imageId) => finishUpload(startUpload(field, key, 1), key, { imageId, url: `https://img/${imageId}` });
const money = (amount) => ({ amount, currency: "PEN" });
const product = () => ({
  id: id(1), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(2), createdAt: "2026-12-10T10:00:00.000Z", updatedAt: "2026-12-10T10:00:00.000Z",
  structureVersion: 1, categories: [], options: options(),
  variants: [ROJO, AZUL].map((valueId, index) => ({ id: id(20 + index), combination: [{ optionId: id(10), valueId }], sku: null, salePrice: money(10), purchasePrice: null, volumePrices: [], qrCode: id(30 + index), status: "active", stock: 0, hasOrders: false })),
});

test("loads the saved photos of every value as applied fields", () => {
  const session = loadValuePhotos(options());
  assert.deepEqual(session.loaded, { [ROJO]: [id(1), id(2)], [AZUL]: [] });
  assert.deepEqual(session.applied[ROJO].photos.map((photo) => photo.key), [id(1), id(2)]);
  assert.equal(session.working, null);
  assert.deepEqual(emptyValuePhotos(), { loaded: {}, applied: {}, working: null });
});

test("opens a working copy with the applied photos of every value", () => {
  const session = openWorkingCopy(loadValuePhotos(options()));
  assert.deepEqual(Object.keys(session.working).sort(), [ROJO, AZUL].sort());
  assert.deepEqual(session.working[ROJO], session.applied[ROJO]);
  assert.equal(hasWorkingChanges(session), false);
  // A value without an entry gets an empty field when the copy first touches it.
  const touched = updateWorkingField(openWorkingCopy(emptyValuePhotos()), "new", (field) => addSelection(field, ["k"]).field);
  assert.deepEqual(touched.working.new.photos.map((photo) => photo.key), ["k"]);
});

test("working edits leave the applied state alone until Listo applies them to the form state", () => {
  let session = openWorkingCopy(loadValuePhotos(options()));
  session = updateWorkingField(session, AZUL, (field) => upload(addSelection(field, ["k1"]).field, "k1", id(3)));
  assert.equal(hasWorkingChanges(session), true);
  assert.equal(hasAppliedChanges(session), false);
  assert.deepEqual(session.applied[AZUL].photos, []);
  session = applyWorkingCopy(session);
  assert.equal(session.working, null);
  assert.deepEqual(session.applied[AZUL].photos.map((photo) => photo.key), ["k1"]);
  assert.equal(hasAppliedChanges(session), true);
});

test("discarding returns the keys of uploads that exist only in the working copy", () => {
  let session = loadValuePhotos(options());
  session = openWorkingCopy(session);
  session = updateWorkingField(session, AZUL, (field) => addSelection(field, ["u1", "u2"]).field);
  session = updateWorkingField(session, AZUL, (field) => upload(field, "u2", id(5)));
  const result = discardWorkingCopy(session);
  assert.deepEqual(result.cancelled, ["u1"]);
  assert.equal(result.session.working, null);
  assert.deepEqual(result.session.applied[AZUL].photos, []);
  // An upload already applied stays and is not cancelled by discarding a later copy.
  let applied = applyWorkingCopy(updateWorkingField(openWorkingCopy(loadValuePhotos(options())), AZUL, (field) => addSelection(field, ["a"]).field));
  applied = openWorkingCopy(applied);
  assert.deepEqual(discardWorkingCopy(applied).cancelled, []);
});

test("names the failed value before an uploading one in the blocker", () => {
  let session = openWorkingCopy(loadValuePhotos(options()));
  session = updateWorkingField(session, ROJO, (field) => addSelection(field, ["up"]).field);
  session = updateWorkingField(session, AZUL, (field) => failUpload(startUpload(addSelection(field, ["bad"]).field, "bad", 1), "bad", { failure: "connection", retryable: true }));
  assert.deepEqual(workingBlocker(session, [ROJO, AZUL]), { valueId: AZUL, kind: "failed", key: "bad" });
  session = updateWorkingField(session, AZUL, (field) => ({ ...field, photos: [] }));
  assert.deepEqual(workingBlocker(session, [ROJO, AZUL]), { valueId: ROJO, kind: "uploading", key: "up" });
  assert.equal(workingBlocker(loadValuePhotos(options()), [ROJO, AZUL]), null);
});

test("an upload answer reaches the photo wherever it is, and an unknown key changes nothing", () => {
  let session = openWorkingCopy(loadValuePhotos(options()));
  session = updateWorkingField(session, AZUL, (field) => addSelection(field, ["k"]).field);
  session = applyWorkingCopy(session);
  session = openWorkingCopy(session);
  session = updatePhotoByKey(session, "k", (field) => upload(field, "k", id(7)));
  assert.equal(session.applied[AZUL].photos[0].kind, "uploaded");
  assert.equal(session.working[AZUL].photos[0].kind, "uploaded");
  assert.equal(updatePhotoByKey(session, "missing", (field) => addSelection(field, ["x"]).field), session);
});

test("sends only the values whose list differs from the loaded one", () => {
  let session = loadValuePhotos(options());
  session = applyWorkingCopy(updateWorkingField(openWorkingCopy(session), AZUL, (field) => upload(addSelection(field, ["k"]).field, "k", id(8))));
  const draft = draftFromProduct(product());
  assert.deepEqual(valuePhotosToSave(session, draft), { [ROJO]: { kind: "untouched" }, [AZUL]: { kind: "set", photoIds: [id(8)] } });
});

test("skips values marked for removal when building what to save", () => {
  let session = loadValuePhotos(options());
  session = applyWorkingCopy(updateWorkingField(openWorkingCopy(session), ROJO, (field) => markForRemoval(field, id(1))));
  const draft = draftFromProduct(product());
  assert.deepEqual(valuePhotosToSave(session, draft)[ROJO], { kind: "set", photoIds: [id(2)] });
  const removed = removeValue(draft, ROJO);
  assert.equal(removed.success, true);
  assert.equal(ROJO in valuePhotosToSave(session, removed.data), false);
  assert.equal(AZUL in valuePhotosToSave(session, removed.data), true);
  // Values the draft does not have are skipped too.
  assert.deepEqual(valuePhotosToSave(session, createDraft({ sku: null, salePrice: 1, purchasePrice: null, stock: 0, volumePrices: [] })), {});
});

test("marks the rejected thumbnail of the value named by the issue", () => {
  const session = loadValuePhotos(options());
  const rejected = markRejectedValuePhotos(session, [
    { scope: "value", field: "photoIds", valueId: ROJO, index: 1, reason: "PHOTO_NOT_FOUND" },
    { scope: "value", field: "photoIds", valueId: AZUL, reason: "TOO_MANY_PHOTOS", maximum: 8 },
    { scope: "photo", field: "photoIds", index: 0, reason: "DUPLICATE_PHOTO" },
  ]);
  assert.deepEqual(rejected.applied[ROJO].photos.map((photo) => photo.rejected), [false, true]);
  assert.deepEqual(markRejectedValuePhotos(rejected, []).applied[ROJO].photos.map((photo) => photo.rejected), [false, false]);
});
