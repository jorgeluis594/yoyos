import { describe, expect, test } from "vitest";
import { storeThemeIds, storeThemes } from "@shared/store-themes";
import {
  isPrivateStoreTheme, parsePrivateStoreThemeId, privateStoreThemeIds, privateStoreThemes, storefrontThemeIds, storefrontThemes,
} from "@core/src/features/store-appearance/domain/private-store-themes";

describe("private store themes", () => {
  test("keeps the public list at the five themes and lists rosa only as private", () => {
    expect(storeThemeIds).toEqual(["classic", "boutique", "antojo", "suave", "noche"]);
    expect(Object.keys(storeThemes)).toEqual([...storeThemeIds]);
    expect(privateStoreThemeIds).toEqual(["rosa"]);
    expect(Object.keys(privateStoreThemes)).toEqual(["rosa"]);
    expect(storefrontThemeIds).toEqual([...storeThemeIds, "rosa"]);
    expect(Object.keys(storefrontThemes).sort()).toEqual([...storefrontThemeIds].sort());
    for (const id of storefrontThemeIds) expect(storefrontThemes[id].id).toBe(id);
    expect(storeThemeIds as readonly string[]).not.toContain("rosa");
  });

  test("tells a private theme from a public one", () => {
    expect(isPrivateStoreTheme("rosa")).toBe(true);
    for (const id of storeThemeIds) expect(isPrivateStoreTheme(id), id).toBe(false);
  });

  test("makes rosa light, with Outfit for body, headings, product names and buttons", () => {
    const { mode, fonts } = privateStoreThemes.rosa;
    expect(mode).toBe("light");
    expect(fonts).toEqual({ body: "outfit", heading: "outfit", productName: "outfit", button: "outfit" });
  });

  test("gives rosa a page gradient, frameless cards, pill buttons and a price at weight 600", () => {
    const { backgroundImage, style } = privateStoreThemes.rosa;
    expect(backgroundImage?.stops.length).toBeGreaterThanOrEqual(2);
    expect(style["card-border"]).toBe("none");
    expect(style["card-border-top"]).toBe("none");
    expect(style["radius-button"]).toBe("999px");
    expect(style["weight-price"]).toBe("600");
  });

  test("keeps rosa's cart thumbnail a square with a card radius, not Suave's pill, and unstretched", () => {
    const { thumbnail } = privateStoreThemes.rosa;
    expect(thumbnail.ratio).toBe("1 / 1");
    expect(thumbnail.radius).not.toBe(storeThemes.suave.thumbnail.radius);
    expect(thumbnail.radius).not.toBe("999px");
    expect(thumbnail.align).toBe("flex-start");
    for (const id of storeThemeIds) expect(storeThemes[id].thumbnail.align, id).toBeUndefined();
  });

  test("rejects an id outside the private registry, a public theme id included", () => {
    expect(parsePrivateStoreThemeId("rosa")).toEqual({ success: true, data: "rosa" });
    for (const value of ["classic", "suave", "Rosa", "", null, undefined, 3]) {
      const result = parsePrivateStoreThemeId(value);
      expect(result.success, String(value)).toBe(false);
      if (!result.success) expect(result.error.code).toBe("UNKNOWN_PRIVATE_THEME");
    }
  });
});
