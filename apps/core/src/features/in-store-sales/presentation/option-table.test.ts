import { expect, test } from "vitest";
import { optionTable } from "@core/src/features/in-store-sales/presentation/option-table";

const variant = (variantId: string, variantAttributes: Record<string, string>, available = 5) => ({ variantId, productId: "p", productName: "Polo", variantAttributes, sku: null,
  unitPrice: { amount: 10, currency: "PEN" as const }, available, volumePrices: [], imageUrl: null });

test("sizes go across and colors go down, whatever their saved order", () => {
  const size = { name: "Talla", values: ["S", "M"] };
  const color = { name: "Color", values: ["Negro", "Blanco"] };
  const variants = [variant("a", { Talla: "S", Color: "Negro" }), variant("b", { Talla: "M", Color: "Blanco" })];
  for (const options of [[size, color], [color, size]])
    expect(optionTable({ options, variants })).toMatchObject({ columns: { name: "Talla" }, rows: { name: "Color" } });
});

test("a combination that does not exist is not a sold-out one", () => {
  const table = optionTable({ options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Negro", "Blanco"] }],
    variants: [variant("a", { Talla: "S", Color: "Negro" }, 0), variant("b", { Talla: "M", Color: "Blanco" })] })!;
  expect(table.variantAt("Negro", "S")?.available).toBe(0);
  expect(table.variantAt("Negro", "M")).toBeNull();
});

test("one option is a row, without the values nothing is sold in", () => {
  const table = optionTable({ options: [{ name: "Talla", values: ["S", "M", "L"] }], variants: [variant("a", { Talla: "S" }), variant("b", { Talla: "L" })] })!;
  expect(table).toMatchObject({ steps: [], columns: null, rows: { values: ["S", "L"] } });
  expect(table.variantAt("L", null)?.variantId).toBe("b");
});

test("with three options the first is chosen before and offers only what exists with it", () => {
  const product = { options: [{ name: "Tela", values: ["Lino", "Algodón"] }, { name: "Color", values: ["Negro", "Blanco"] }, { name: "Talla", values: ["S", "M"] }],
    variants: [variant("a", { Tela: "Lino", Color: "Negro", Talla: "S" }), variant("b", { Tela: "Algodón", Color: "Blanco", Talla: "M" })] };
  expect(optionTable(product)).toMatchObject({ steps: [{ name: "Tela", chosen: "Lino" }], rows: { values: ["Negro"] }, columns: { values: ["S"] } });
  expect(optionTable(product, { Tela: "Algodón" })!.variantAt("Blanco", "M")?.variantId).toBe("b");
});
