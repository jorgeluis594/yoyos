import { describe, expect, test } from "vitest";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";
import { toAssistantWriteIssues } from "@core/src/features/products/application/assistant-write-issues";

const context = {
  options: [{ name: "Talla", values: ["S", "M"] }],
  variants: [{ values: ["S"] }, { values: ["M"] }],
  variantIndexById: new Map([["variant-2", 1]]),
};

describe("toAssistantWriteIssues", () => {
  test("projects a product issue with its field and limit", () => {
    const issues: ValidationIssue[] = [{ scope: "product", field: "name", reason: "TOO_LONG", maxLength: 200, message: "x" }];
    expect(toAssistantWriteIssues(issues)).toEqual([{ reason: "TOO_LONG", field: "name", limit: 200 }]);
  });

  test("names the option, the value and the variant the issue belongs to", () => {
    const issues: ValidationIssue[] = [
      { scope: "value", optionIndex: 0, valueIndex: 1, field: "name", reason: "DUPLICATE_VALUE", message: "x" },
      { scope: "newVariant", index: 0, field: "salePrice", reason: "INVALID_PRICE", minimum: 1, maximum: 99999999, message: "x" },
      { scope: "variant", variantId: "variant-2", field: "sku", reason: "DUPLICATE_SKU", message: "x" },
    ];
    expect(toAssistantWriteIssues(issues, context)).toEqual([
      { reason: "DUPLICATE_VALUE", field: "name", optionName: "Talla", valueName: "M" },
      { reason: "INVALID_PRICE", field: "salePrice", variantIndex: 0, variantValues: ["S"], limit: 99999999, amountCents: 100 },
      { reason: "DUPLICATE_SKU", field: "sku", variantIndex: 1, variantValues: ["M"] },
    ]);
  });

  test("quotes the volume tier price, stored in soles, as integer cents", () => {
    const issues: ValidationIssue[] = [{ scope: "variant", variantId: "unknown", field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 45.5, minQuantity: 6, message: "x" }];
    expect(toAssistantWriteIssues(issues, context)).toEqual([{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", field: "salePrice", amountCents: 4550 }]);
  });
  test("names the photo position and the category entry of an issue", () => {
    const issues: ValidationIssue[] = [
      { scope: "photo", index: 2, field: "photoIds", reason: "PHOTO_NOT_FOUND", message: "x" },
      { scope: "product", field: "categories", index: 1, reason: "REQUIRED", message: "x" },
    ];
    expect(toAssistantWriteIssues(issues, { categories: ["Blusas", "Faldas"] })).toEqual([
      { reason: "PHOTO_NOT_FOUND", field: "photoIds", photoIndex: 2 },
      { reason: "REQUIRED", field: "categories", categoryName: "Faldas" },
    ]);
  });

  test("gives the minimum price of an invalid price in cents", () => {
    const issues: ValidationIssue[] = [{ scope: "product", field: "variants", reason: "INVALID_PRICE", minimum: 0.01, maximum: 99999999, message: "x" }];
    expect(toAssistantWriteIssues(issues)).toEqual([{ reason: "INVALID_PRICE", field: "variants", limit: 99999999, amountCents: 1 }]);
  });
});
