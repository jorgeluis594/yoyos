import { describe, expect, test } from "vitest";
import { MAX_DESCRIPTION_CHARS, parsePhotoDescription } from "@core/src/features/products/domain/photo-search";

describe("parsePhotoDescription", () => {
  test("the description loses every word with a digit or an at sign and is cut at 300 characters", () => {
    expect(parsePhotoDescription("Polo negro\nde ana@correo y @tienda, yape 999888777 por S/35")).toBe("Polo negro de y yape por");
    expect(parsePhotoDescription("polo ".repeat(100))!.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    expect(parsePhotoDescription("a".repeat(400))).toHaveLength(MAX_DESCRIPTION_CHARS);
    expect(parsePhotoDescription("999 @yo")).toBeNull();
  });
});
