import assert from "node:assert/strict";
import test from "node:test";
import { optionTable } from "./in-store-option-table.ts";

const variant = (variantId, variantAttributes, available = 5) => ({ variantId, productId: "p", productName: "Polo", variantAttributes, sku: null,
  unitPrice: { amount: 10, currency: "PEN" }, available, volumePrices: [], imageUrl: null });

test("sizes go across and colors go down, whatever their saved order", () => {
  const size = { name: "Talla", values: ["S", "M"] };
  const color = { name: "Color", values: ["Negro", "Blanco"] };
  const variants = [variant("a", { Talla: "S", Color: "Negro" }), variant("b", { Talla: "M", Color: "Blanco" })];
  for (const options of [[size, color], [color, size]]) {
    const table = optionTable({ options, variants });
    assert.deepEqual([table.columns.name, table.rows.name], ["Talla", "Color"]);
  }
});

test("a combination that does not exist is not a sold-out one", () => {
  const table = optionTable({ options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Negro", "Blanco"] }],
    variants: [variant("a", { Talla: "S", Color: "Negro" }, 0), variant("b", { Talla: "M", Color: "Blanco" })] });
  assert.equal(table.variantAt("Negro", "S")?.available, 0);
  assert.equal(table.variantAt("Negro", "M"), null);
});

test("one option is a row, without the values nothing is sold in", () => {
  const table = optionTable({ options: [{ name: "Talla", values: ["S", "M", "L"] }], variants: [variant("a", { Talla: "S" }), variant("b", { Talla: "L" })] });
  assert.deepEqual([table.steps, table.columns, table.rows.values], [[], null, ["S", "L"]]);
  assert.equal(table.variantAt("L", null)?.variantId, "b");
});

test("with three options the first is chosen before and offers only what exists with it", () => {
  const product = { options: [{ name: "Tela", values: ["Lino", "Algodón"] }, { name: "Color", values: ["Negro", "Blanco"] }, { name: "Talla", values: ["S", "M"] }],
    variants: [variant("a", { Tela: "Lino", Color: "Negro", Talla: "S" }), variant("b", { Tela: "Algodón", Color: "Blanco", Talla: "M" })] };
  const table = optionTable(product);
  assert.deepEqual([table.steps.map(({ name, chosen }) => [name, chosen]), table.rows.values, table.columns.values], [[["Tela", "Lino"]], ["Negro"], ["S"]]);
  assert.equal(optionTable(product, { Tela: "Algodón" }).variantAt("Blanco", "M")?.variantId, "b");
});
