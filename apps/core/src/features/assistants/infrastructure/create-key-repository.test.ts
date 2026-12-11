import { expect, test } from "vitest";
import { createInputFingerprint } from "@core/src/features/assistants/infrastructure/create-key-repository";
import type { CreateProductInput } from "@core/src/features/assistants/application/create-product-by-assistant";

const input = (overrides: Partial<CreateProductInput> = {}): CreateProductInput => ({
  key: "k-1", name: "Blusa lino", description: null, hidden: false, categoryNames: ["Blusas"], photoLinks: ["https://a.test/1.jpg"],
  options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ values: ["S"], price: "59.90", stock: 2 }, { values: ["M"], price: 59.9, stock: 2, sku: "BL-M" }], ...overrides,
});

test("fingerprints the same inputs the same way whatever the key and the surrounding spaces", () => {
  expect(createInputFingerprint(input())).toMatch(/^[0-9a-f]{64}$/);
  expect(createInputFingerprint(input({ key: "other", name: " Blusa lino " }))).toBe(createInputFingerprint(input()));
});

test("fingerprints other prices, stock, order or photos differently", () => {
  const base = createInputFingerprint(input());
  expect(createInputFingerprint(input({ variants: [{ values: ["S"], price: "60", stock: 2 }, { values: ["M"], price: 59.9, stock: 2, sku: "BL-M" }] }))).not.toBe(base);
  expect(createInputFingerprint(input({ options: [{ name: "Talla", values: ["M", "S"] }] }))).not.toBe(base);
  expect(createInputFingerprint(input({ photoLinks: [] }))).not.toBe(base);
  expect(createInputFingerprint(input({ hidden: true }))).not.toBe(base);
});
