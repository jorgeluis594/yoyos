import { describe, expect, test } from "vitest";
import { categoryLimits, cleanCategoryName, normalizeCategoryName, parseCategoryName } from "@core/src/features/products/domain/category";

describe("product category names", () => {
  test("cleans surrounding and repeated inner spaces and keeps the seller's spelling", () => {
    expect(cleanCategoryName("  Polos   de\t algodón \n")).toBe("Polos de algodón");
    const parsed = parseCategoryName("  PoLos   Pima ");
    expect(parsed).toEqual({ success: true, data: "PoLos Pima" });
  });

  test("rejects an empty name and a name over 40 characters after cleaning", () => {
    expect(parseCategoryName("   ")).toMatchObject({ success: false, error: { code: "INVALID_CATEGORY_NAME", reason: "REQUIRED" } });
    expect(parseCategoryName("")).toMatchObject({ success: false, error: { reason: "REQUIRED" } });
    expect(parseCategoryName("a".repeat(41))).toMatchObject({ success: false, error: { code: "INVALID_CATEGORY_NAME", reason: "TOO_LONG", maxLength: categoryLimits.nameLength } });
    expect(parseCategoryName(`  ${"a".repeat(20)}     ${"b".repeat(19)}  `).success).toBe(true);
  });

  test("normalizes «Polos», «polos», «Pólos» and «Polos  » to the same key", () => {
    const keys = ["Polos", "polos", "Pólos", "Polos  ", " POLOS"].map(normalizeCategoryName);
    expect(new Set(keys)).toEqual(new Set(["polos"]));
    expect(normalizeCategoryName("Piñas")).toBe(normalizeCategoryName("Pinas"));
    expect(normalizeCategoryName("Ropa   de  niño")).toBe("ropa de nino");
  });

  test("counts a 40-character name with accents and emoji by code points", () => {
    const accented = "é".repeat(40);
    const emoji = "😀".repeat(40);
    expect(parseCategoryName(accented).success).toBe(true);
    expect(parseCategoryName(emoji).success).toBe(true);
    expect(parseCategoryName(`${emoji}😀`)).toMatchObject({ success: false, error: { reason: "TOO_LONG" } });
    // decomposed accents (e + combining mark) count as the composed form the seller sees
    expect(parseCategoryName("é".repeat(40)).success).toBe(true);
  });
});
