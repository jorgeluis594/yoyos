import { describe, expect, test } from "vitest";
import { diffProductWrite, noOptionsLabel, type AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";

const product = (overrides: Partial<AuditableProduct> = {}): AuditableProduct => ({
  name: "Blusa lino", description: null, hidden: false, currency: "PEN", categories: ["Blusas"], photoIds: ["p1", "p2"],
  variants: [
    { id: "v1", label: "Rojo / S", active: true, priceCents: 5990 },
    { id: "v2", label: "Rojo / M", active: true, priceCents: 6500 },
    { id: "v3", label: "Azul / S", active: false, priceCents: 5000 },
  ],
  ...overrides,
});

describe("diffProductWrite", () => {
  test("is empty for an edit that changed nothing", () => {
    expect(diffProductWrite(product(), product())).toEqual([]);
  });

  test("records the previous price of each changed variant and the new price", () => {
    const after = product({ variants: product().variants.map((variant) => (variant.active ? { ...variant, priceCents: 6490 } : variant)) });
    expect(diffProductWrite(product(), after)).toEqual([
      { field: "sale_price", before: ["Rojo / S: PEN 59.90", "Rojo / M: PEN 65.00"], after: "PEN 64.90" },
    ]);
  });

  test("leaves out a variant whose price did not change and the inactive ones", () => {
    const after = product({ variants: product().variants.map((variant) => (variant.id === "v1" ? { ...variant, priceCents: 6500 } : variant)) });
    expect(diffProductWrite(product(), after)).toEqual([{ field: "sale_price", before: ["Rojo / S: PEN 59.90"], after: "PEN 65.00" }]);
  });

  test("labels the only variant of a product without options", () => {
    const before = product({ variants: [{ id: "v1", label: noOptionsLabel, active: true, priceCents: 5990 }] });
    const after = product({ variants: [{ id: "v1", label: noOptionsLabel, active: true, priceCents: 6490 }] });
    expect(diffProductWrite(before, after)).toEqual([{ field: "sale_price", before: ["(sin opciones): PEN 59.90"], after: "PEN 64.90" }]);
  });

  test("records name, description, categories, catalog presence and photos with their before and after", () => {
    const after = product({ name: "Blusa de lino", description: "Fresca", categories: ["Blusas", "Liquidación"], hidden: true, photoIds: ["p2", "p3"] });
    expect(diffProductWrite(product(), after)).toEqual([
      { field: "name", before: "Blusa lino", after: "Blusa de lino" },
      { field: "description", before: null, after: "Fresca" },
      { field: "categories", before: ["Blusas"], after: ["Blusas", "Liquidación"] },
      { field: "hidden", before: false, after: true },
      { field: "general_photos", before: ["p1", "p2"], after: ["p2", "p3"] },
    ]);
  });

  test("detects a reorder of the categories and of the photos", () => {
    const after = product({ categories: ["Blusas"], photoIds: ["p2", "p1"] });
    expect(diffProductWrite(product(), after).map((change) => change.field)).toEqual(["general_photos"]);
  });
});
