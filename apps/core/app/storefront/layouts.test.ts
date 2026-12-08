import { expect, test } from "vitest";
import { storeThemeIds } from "@shared/store-themes";
import { storefrontLayouts } from "@core/app/storefront/layouts";

test("every store theme has a home and a product layout in the registry", () => {
  expect(Object.keys(storefrontLayouts).sort()).toEqual([...storeThemeIds].sort());
  for (const theme of storeThemeIds) {
    expect(typeof storefrontLayouts[theme].home).toBe("function");
    expect(typeof storefrontLayouts[theme].product).toBe("function");
  }
});
