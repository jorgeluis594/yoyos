import { describe, expect, test } from "vitest";
import { productPhotoLimits as sharedLimits } from "@shared/contracts/products";
import type { ImageId, ProductPhotos } from "@core/src/features/products/domain/product";
import { checkProductImages, parseListPhotos, parseProductPhotos, primaryPhoto, productPhotoLimits, samePhotos, unavailablePhotoIssues, type PhotoList } from "@core/src/features/products/domain/photos";

const image = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as ImageId;
const images = (count: number) => Array.from({ length: count }, (_, index) => image(index + 1));

describe("product photos", () => {
  test("the domain limit equals the shared contract limit", () => {
    expect(productPhotoLimits).toEqual(sharedLimits);
  });

  test("parseProductPhotos accepts up to 8 distinct photos in order", () => {
    const list = images(productPhotoLimits.maxPhotos);
    const parsed = parseProductPhotos(list);
    expect(parsed).toEqual({ success: true, data: list });
    expect(parseProductPhotos([])).toEqual({ success: true, data: [] });
  });

  test("parseProductPhotos rejects a ninth photo with TOO_MANY_PHOTOS and the maximum", () => {
    const parsed = parseProductPhotos([...images(8), image(9)]);
    expect(parsed).toMatchObject({ success: false, error: { issues: [{ scope: "product", field: "photoIds", reason: "TOO_MANY_PHOTOS", maximum: 8 }] } });
    // The limit is checked before scanning for repeats.
    expect(parseProductPhotos(Array.from({ length: 500 }, () => image(1)))).toMatchObject({ success: false, error: { issues: [{ reason: "TOO_MANY_PHOTOS" }] } });
  });

  test("parseProductPhotos reports each repeated photo with its index", () => {
    const parsed = parseProductPhotos([image(1), image(2), image(1), image(2), image(1)]);
    expect(parsed).toMatchObject({ success: false, error: { issues: [
      { scope: "photo", field: "photoIds", index: 2, reason: "DUPLICATE_PHOTO" },
      { scope: "photo", field: "photoIds", index: 3, reason: "DUPLICATE_PHOTO" },
      { scope: "photo", field: "photoIds", index: 4, reason: "DUPLICATE_PHOTO" },
    ] } });
  });

  test("the primary is the first photo and two lists are the same only in the same order", () => {
    const [a, b] = images(2);
    const first = parseProductPhotos([a, b]);
    const second = parseProductPhotos([b, a]);
    if (!first.success || !second.success) throw new Error("unexpected");
    expect(primaryPhoto(first.data)).toBe(a);
    expect(primaryPhoto(second.data)).toBe(b);
    expect(primaryPhoto([] as unknown as typeof first.data)).toBeNull();
    expect(samePhotos(first.data, first.data)).toBe(true);
    expect(samePhotos(first.data, second.data)).toBe(false);
  });
});

describe("photos per option value", () => {
  const photos = (ids: readonly ImageId[]) => ids as unknown as ProductPhotos;
  const rojo = { kind: "value", optionIndex: 0, valueIndex: 0, valueId: "v-rojo" } as const;
  const azul = { kind: "value", optionIndex: 0, valueIndex: 1, valueId: "v-azul" } as const;
  const list = (ref: PhotoList["ref"], ids: readonly ImageId[], sent = true): PhotoList => ({ ref, ids: photos(ids), sent });

  test("rejects a value list longer than 8 photos with TOO_MANY_PHOTOS on that value", () => {
    const parsed = parseListPhotos(rojo, images(9));
    expect(parsed).toMatchObject({ success: false, error: { issues: [{ scope: "value", field: "photoIds", optionIndex: 0, valueIndex: 0, valueId: "v-rojo", reason: "TOO_MANY_PHOTOS", maximum: 8 }] } });
    expect(parseListPhotos(rojo, images(8)).success).toBe(true);
  });

  test("a repeat inside a value list is a DUPLICATE_PHOTO on the later index of that value", () => {
    const parsed = parseListPhotos(azul, [image(1), image(2), image(1)]);
    expect(parsed).toMatchObject({ success: false, error: { issues: [{ scope: "value", valueId: "v-azul", valueIndex: 1, index: 2, reason: "DUPLICATE_PHOTO" }] } });
  });

  test("the general list keeps its own scope", () => {
    expect(parseListPhotos({ kind: "product" }, images(9))).toMatchObject({ success: false, error: { issues: [{ scope: "product", reason: "TOO_MANY_PHOTOS" }] } });
  });

  test("reports an image listed in the general photos and in a value on the value entry when both lists were sent", () => {
    const issues = checkProductImages([list({ kind: "product" }, [image(1), image(2)]), list(rojo, [image(3), image(2)])]);
    expect(issues).toEqual([expect.objectContaining({ scope: "value", valueId: "v-rojo", field: "photoIds", index: 1, reason: "DUPLICATE_PHOTO" })]);
  });

  test("reports an image repeated in two values on the later value in option order", () => {
    const issues = checkProductImages([list({ kind: "product" }, []), list(rojo, [image(1)]), list(azul, [image(2), image(1)])]);
    expect(issues).toEqual([expect.objectContaining({ scope: "value", valueId: "v-azul", index: 1, reason: "DUPLICATE_PHOTO" })]);
  });

  test("reports a repeat against an untouched stored list on the sent list", () => {
    const general = checkProductImages([list({ kind: "product" }, [image(1)], false), list(rojo, [image(1)])]);
    expect(general).toEqual([expect.objectContaining({ scope: "value", valueId: "v-rojo", index: 0 })]);
    const earlierSent = checkProductImages([list({ kind: "product" }, [image(5), image(1)]), list(rojo, [image(1)], false)]);
    expect(earlierSent).toEqual([{ scope: "photo", field: "photoIds", index: 1, reason: "DUPLICATE_PHOTO", message: expect.any(String) }]);
    expect(checkProductImages([list({ kind: "product" }, [image(1)], false), list(rojo, [image(1)], false)])).toEqual([]);
  });

  test("lists without repeats have no issue", () => {
    expect(checkProductImages([list({ kind: "product" }, [image(1)]), list(rojo, [image(2)]), list(azul, [image(3)])])).toEqual([]);
  });

  test("an id that is neither stored nor found is PHOTO_NOT_FOUND on its list and index", () => {
    const lists = [list({ kind: "product" }, [image(1)]), list(rojo, [image(2), image(3)]), list(azul, [image(4)], false)];
    const issues = unavailablePhotoIssues(lists, new Set([image(1), image(2)]));
    expect(issues).toEqual([expect.objectContaining({ scope: "value", valueId: "v-rojo", index: 1, reason: "PHOTO_NOT_FOUND" })]);
  });
});
