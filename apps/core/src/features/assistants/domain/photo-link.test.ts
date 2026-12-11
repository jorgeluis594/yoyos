import { describe, expect, test } from "vitest";
import { parsePhotoLink } from "@core/src/features/assistants/domain/photo-link";

describe("parsePhotoLink", () => {
  test("trims the text and accepts an https link", () => {
    expect(parsePhotoLink("  https://x.test/a.jpg \n")).toEqual({ success: true, data: "https://x.test/a.jpg" });
  });

  test("refuses an http link, text that is not a link and a bare scheme", () => {
    for (const text of ["http://x.test/a.jpg", "x.test/a.jpg", "", "https://"]) expect(parsePhotoLink(text), text).toMatchObject({ success: false, error: { code: "NOT_HTTPS" } });
  });

  test("accepts 2,048 characters and refuses 2,049", () => {
    const link = (length: number) => `https://x.test/${"a".repeat(length - "https://x.test/".length)}`;
    expect(parsePhotoLink(link(2048)).success).toBe(true);
    expect(parsePhotoLink(link(2049))).toMatchObject({ success: false, error: { code: "TOO_LONG" } });
  });
});
