import { describe, expect, test } from "vitest";
import { resolvePhotoEntries, type KnownPhoto } from "@core/src/features/assistants/domain/photo-entries";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";

const idOf = (n: number) => `0123abcd-0000-4000-8000-00000000000${n}`;
const photos: readonly KnownPhoto[] = [
  { imageId: idOf(1), url: "https://img.yoyos.lat/a.jpg", sourceUrl: "https://proveedor.pe/a.jpg" },
  { imageId: idOf(2), url: "https://img.yoyos.lat/b.jpg", sourceUrl: null },
  { imageId: idOf(3), url: null, sourceUrl: null },
];

describe("resolvePhotoEntries", () => {
  test("resolves a link that is the source of a current photo to that photo", () => {
    const resolved = resolvePhotoEntries(["https://proveedor.pe/a.jpg"], photos);
    expect(resolved).toEqual({ entries: [{ kind: "existing", imageId: idOf(1) }], newLinks: [], issues: [], problems: [] });
  });

  test("resolves a photo's own Yoyos address to that photo", () => {
    const resolved = resolvePhotoEntries(["  https://img.yoyos.lat/b.jpg "], photos);
    expect(resolved.entries).toEqual([{ kind: "existing", imageId: idOf(2) }]);
    expect(resolved.newLinks).toEqual([]);
  });

  test("downloads again a link whose photo was removed", () => {
    const resolved = resolvePhotoEntries(["https://proveedor.pe/removed.jpg"], photos);
    expect(resolved.entries).toEqual([{ kind: "new", link: "https://proveedor.pe/removed.jpg" as PhotoLink }]);
    expect(resolved.newLinks).toEqual([{ link: "https://proveedor.pe/removed.jpg", position: 1 }]);
  });

  test("keeps the order of identifiers and links as sent", () => {
    const resolved = resolvePhotoEntries([idOf(3), "https://x.pe/n.jpg", idOf(1).toUpperCase()], photos);
    expect(resolved.entries.map((entry) => entry.kind)).toEqual(["existing", "new", "existing"]);
    expect(resolved.entries[2]).toEqual({ kind: "existing", imageId: idOf(1) });
  });

  test("refuses an identifier of another product with the same text as an unknown one", () => {
    const other = resolvePhotoEntries([idOf(9)], photos);
    const unknown = resolvePhotoEntries(["no es una foto"], photos);
    expect(other.issues).toEqual([{ reason: "PHOTO_NOT_FOUND", product: "" }]);
    expect(unknown.issues).toEqual(other.issues);
  });

  test("refuses a repeated identifier, a repeated link and a link repeating a photo", () => {
    expect(resolvePhotoEntries([idOf(1), idOf(1)], photos).issues).toEqual([{ reason: "DUPLICATE_PHOTO" }]);
    expect(resolvePhotoEntries([idOf(1), "https://proveedor.pe/a.jpg"], photos).issues).toEqual([{ reason: "DUPLICATE_PHOTO" }]);
    const links = resolvePhotoEntries(["https://x.pe/n.jpg", " https://x.pe/n.jpg"], photos);
    expect(links.problems).toEqual([{ position: 2, link: "https://x.pe/n.jpg", reason: "repeated" }]);
    expect(links.newLinks).toEqual([{ link: "https://x.pe/n.jpg", position: 1 }]);
  });

  test("reports a link that is not https with its position", () => {
    const resolved = resolvePhotoEntries([idOf(1), "http://x.pe/n.jpg"], photos);
    expect(resolved.problems).toEqual([{ position: 2, link: "http://x.pe/n.jpg", reason: "not_https" }]);
  });
});
