import assert from "node:assert/strict";
import { test } from "node:test";
import { addSelection, failUpload, finishUpload, loadPhotoField, markForRemoval, startUpload } from "./product-photos.ts";
import { chooserPreselection, photoChoices, rowPhoto, showsRowPhotos } from "./variant-photos.ts";

const saved = (...ids) => ids.map((id) => ({ id, url: `https://img/${id}` }));
const row = (photoId) => ({ photoId });
/** A: saved, B: saved, then three new photos: one uploaded (C), one uploading, one failed. */
function mixed() {
  let field = addSelection(loadPhotoField(saved("A", "B")), ["c", "u", "f"]).field;
  field = finishUpload(startUpload(field, "c", 1), "c", { imageId: "C", url: "https://img/C" });
  field = startUpload(field, "u", 1);
  return failUpload(startUpload(field, "f", 1), "f", { failure: "connection", retryable: true });
}

test("numbers photos counting uploading, failed and marked thumbnails", () => {
  const field = markForRemoval(mixed(), "A");
  assert.deepEqual(photoChoices(field).map((choice) => [choice.imageId, choice.number, choice.total]), [["B", 2, 5], ["C", 3, 5]]);
  assert.equal(showsRowPhotos(field), true);
  assert.equal(showsRowPhotos(loadPhotoField([])), false);
});

test("offers only kept and uploaded unmarked photos with the primary flagged", () => {
  assert.deepEqual(photoChoices(mixed()).map((choice) => [choice.imageId, choice.primary]), [["A", true], ["B", false], ["C", false]]);
  assert.deepEqual(photoChoices(markForRemoval(mixed(), "A")).map((choice) => [choice.imageId, choice.primary]), [["B", true], ["C", false]]);
  assert.deepEqual(photoChoices(loadPhotoField([])), []);
});

test("shows a row's chosen photo dimmed when it is marked for removal", () => {
  const field = markForRemoval(mixed(), "A");
  assert.deepEqual(rowPhoto(field, "B"), { kind: "photo", number: 2, total: 5, url: "https://img/B", marked: null });
  assert.deepEqual(rowPhoto(field, "A"), { kind: "photo", number: 1, total: 5, url: "https://img/A", marked: "remove" });
  assert.equal(rowPhoto(markForRemoval(mixed(), "c"), "C").marked, "discard");
  assert.deepEqual(rowPhoto(field, null), { kind: "none" });
  assert.deepEqual(rowPhoto(field, "Z"), { kind: "none" });
});

test("preselects the photo all selected rows share", () => {
  const choices = photoChoices(mixed());
  assert.deepEqual(chooserPreselection([row("B"), row("B")], choices), { kind: "photo", imageId: "B" });
});

test("preselects Sin foto when no selected row has a photo", () => {
  assert.deepEqual(chooserPreselection([row(null), row(null)], photoChoices(mixed())), { kind: "none" });
});

test("preselects nothing when selected rows differ or share a marked photo", () => {
  const choices = photoChoices(markForRemoval(mixed(), "A"));
  assert.deepEqual(chooserPreselection([row("B"), row("C")], choices), { kind: "nothing" });
  assert.deepEqual(chooserPreselection([row("B"), row(null)], choices), { kind: "nothing" });
  assert.deepEqual(chooserPreselection([row("A"), row("A")], choices), { kind: "nothing" });
  assert.deepEqual(chooserPreselection([], choices), { kind: "nothing" });
});
