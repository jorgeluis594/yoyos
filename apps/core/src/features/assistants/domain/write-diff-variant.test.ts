import { describe, expect, test } from "vitest";
import { diffVariantWrite, type AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";

const variant: AuditableVariant = { id: "v1", label: "Rojo / M", sku: "BL-RM", currency: "PEN", salePriceCents: 5990, purchasePriceCents: 3000, stock: 2, active: true };

describe("diffVariantWrite", () => {
  test("is empty when nothing changed", () => {
    expect(diffVariantWrite(variant, { ...variant })).toEqual([]);
  });

  test("records only the changed fields with their before and after", () => {
    expect(diffVariantWrite(variant, { ...variant, stock: 5 })).toEqual([{ field: "stock", before: 2, after: 5 }]);
  });

  test("records prices as decimal strings with the currency", () => {
    expect(diffVariantWrite(variant, { ...variant, salePriceCents: 6490, purchasePriceCents: null })).toEqual([
      { field: "sale_price", before: "PEN 59.90", after: "PEN 64.90" },
      { field: "purchase_price", before: "PEN 30.00", after: null },
    ]);
  });

  test("records a cleared and a new SKU and the status", () => {
    expect(diffVariantWrite(variant, { ...variant, sku: null, active: false })).toEqual([
      { field: "sku", before: "BL-RM", after: null },
      { field: "active", before: true, after: false },
    ]);
  });
});
