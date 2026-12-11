import { describe, expect, test } from "vitest";
import type { AssistantWriteIssue } from "@core/src/features/products/application/assistant-write-issues";
import { display } from "@core/src/features/assistants/presentation/display";
import { toWriteIssues, type WriteIssueContext } from "@core/src/composition/assistant-write-issues";

const labels = ["S / Rojo", "M / Azul"];
const context = (overrides: Partial<WriteIssueContext> = {}): WriteIssueContext => ({
  currency: "PEN", display, variantLabelOf: (index) => (index === undefined ? null : labels[index] ?? null), rawAmountOf: () => "39.999",
  skuOf: (issue) => (issue.variantIndex === 1 ? "BL-2" : undefined), variantCount: 120, ...overrides,
});
const map = (issue: AssistantWriteIssue, overrides: Partial<WriteIssueContext> = {}) => toWriteIssues([issue], context(overrides))[0];

describe("toWriteIssues", () => {
  test("words a price with excess precision with the store currency and the variant", () => {
    expect(map({ reason: "INVALID_PRECISION", field: "salePrice", variantIndex: 1, limit: 2 })).toEqual({ reason: "INVALID_PRECISION", variant: "M / Azul", amount: "S/ 39.999", maxDecimals: 2 });
  });

  test("words an invalid price with the stored range, the purchase price starting at zero", () => {
    expect(map({ reason: "INVALID_PRICE", field: "salePrice", variantIndex: 0 }, { rawAmountOf: () => "abc" })).toMatchObject({ reason: "INVALID_PRICE", variant: "S / Rojo", amount: "S/ abc", minimum: "S/ 0.01", maximum: "S/ 999,999,999.99" });
    expect(map({ reason: "INVALID_PRICE", field: "purchasePrice", variantIndex: 0 })).toMatchObject({ minimum: "S/ 0.00" });
  });

  test("converts the cents of a volume-price issue", () => {
    expect(map({ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", field: "salePrice", variantIndex: 0, amountCents: 2500 }, { rawAmountOf: () => "20" }))
      .toEqual({ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", variant: "S / Rojo", salePrice: "S/ 20", volumePrice: "S/ 25.00" });
  });

  test("maps the duplicated SKU, combination and unused value, naming what the lines need", () => {
    expect(map({ reason: "DUPLICATE_SKU", field: "sku", variantIndex: 1 })).toEqual({ reason: "DUPLICATE_SKU", sku: "BL-2" });
    expect(map({ reason: "DUPLICATE_COMBINATION", field: "values", variantIndex: 1 })).toEqual({ reason: "DUPLICATE_COMBINATION", variant: "M / Azul" });
    expect(map({ reason: "UNUSED_OPTION_VALUE", field: "options", optionName: "Talla", valueName: "XL" })).toEqual({ reason: "UNUSED_OPTION_VALUE", option: "Talla", value: "XL" });
  });

  test("maps categories and variant counts", () => {
    expect(map({ reason: "UNKNOWN_CATEGORY", field: "categories", categoryName: "Blusas", storeCategories: ["Polos"] })).toEqual({ reason: "UNKNOWN_CATEGORY", category: "Blusas", storeCategories: ["Polos"] });
    expect(map({ reason: "TOO_MANY_VARIANTS", field: "variants", limit: 100 })).toEqual({ reason: "TOO_MANY_VARIANTS", count: 120, limit: 100 });
  });

  test("names a field with the tool's own input name when the context overrides it", () => {
    expect(map({ reason: "CATEGORY_LIMIT_REACHED", field: "sku" }, { fieldNames: { sku: "nuevo_sku" } })).toEqual({ reason: "OTHER", field: "nuevo_sku", variant: null });
  });

  test("answers a rule without a line of its own naming the field in Spanish", () => {
    expect(map({ reason: "CATEGORY_LIMIT_REACHED", field: "categories", limit: 100 })).toEqual({ reason: "OTHER", field: "categorias", variant: null });
    expect(map({ reason: "DUPLICATE_SKU", field: "sku" }, { skuOf: undefined })).toEqual({ reason: "OTHER", field: "sku", variant: null });
  });

  test("names the field of an option or value that is too long", () => {
    expect(map({ reason: "TOO_LONG", field: "name", optionName: "Talla", valueName: "Extra extra grande", limit: 30 })).toEqual({ reason: "TOO_LONG", field: "valor Extra extra grande de Talla", limit: 30 });
    expect(map({ reason: "TOO_LONG", field: "name", limit: 200 })).toEqual({ reason: "TOO_LONG", field: "nombre", limit: 200 });
  });

  test("keeps the order and the count of the issues", () => {
    expect(toWriteIssues([{ reason: "REQUIRED", field: "name" }, { reason: "DUPLICATE_PHOTO", field: "photoIds" }], context())).toEqual([{ reason: "REQUIRED", field: "nombre" }, { reason: "DUPLICATE_PHOTO" }]);
  });
});
