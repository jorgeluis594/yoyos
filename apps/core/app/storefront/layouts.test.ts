import { describe, expect, test } from "vitest";
import { storeThemeIds } from "@shared/store-themes";
import { storefrontThemeIds } from "@core/src/features/store-appearance/domain/private-store-themes";
import { storefrontLayouts } from "@core/app/storefront/layouts";

describe("storefront layouts registry", () => {
  test("gives every public and private theme a home and a product layout", () => {
    expect(Object.keys(storefrontLayouts).sort()).toEqual([...storefrontThemeIds].sort());
    for (const theme of storefrontThemeIds) {
      expect(typeof storefrontLayouts[theme].home, theme).toBe("function");
      expect(typeof storefrontLayouts[theme].product, theme).toBe("function");
    }
  });

  test("gives a store home only to rosa, so every public theme's / redirects to the listing", () => {
    expect(typeof storefrontLayouts.rosa.storeHome).toBe("function");
    for (const theme of storeThemeIds) expect(storefrontLayouts[theme].storeHome, theme).toBeUndefined();
  });

  test("declares home content and payment methods only for rosa", () => {
    expect(storefrontLayouts.rosa.modules).toEqual({ homeContent: true, paymentMethods: true });
    for (const theme of storeThemeIds) expect(storefrontLayouts[theme].modules, theme).toEqual({ homeContent: false, paymentMethods: false });
  });
});
