import { expect, test } from "vitest";
import { storeThemeIds } from "@shared/store-themes";
import { checkoutAsksInvoice } from "@core/src/features/store-appearance/domain/private-checkout-invoice";

test("only the rosa design's checkout does not ask for an invoice", () => {
  expect(checkoutAsksInvoice("rosa")).toBe(false);
  for (const theme of [...storeThemeIds, null, undefined]) expect(checkoutAsksInvoice(theme)).toBe(true);
});
