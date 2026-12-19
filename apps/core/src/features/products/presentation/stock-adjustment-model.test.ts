import { expect, test } from "vitest";
import { addRow, applyRejection, buildRequest, groupRows, removeRow, rowFromSearch, rowView, setQuantity, stepQuantity, touchRows, type AdjustmentRow } from "@core/src/features/products/presentation/stock-adjustment-model";

const row = (variantId: string, productId: string, label: string[], stock: number, quantity = "", extra: Partial<AdjustmentRow> = {}): AdjustmentRow =>
  ({ variantId, productId, productName: productId === "p1" ? "Polo básico" : "Gorra", optionValues: label, hasOptions: label.length > 0, stock, status: "active", hidden: false, quantity, touched: false, ...extra });
const id = "6f1b1b7e-2b9a-4a8e-9a53-7c7d1b6c0a11";

test("typing 12 on stock 8 shows the stock after as 20 and −5 on stock 3 blocks the row", () => {
  expect(rowView(row("v1", "p1", ["M", "Azul"], 8, "12")).result).toBe(20);
  expect(rowView(row("v2", "p1", ["L", "Azul"], 3, "−5"))).toMatchObject({ issue: "BELOW_STOCK", shownIssue: "BELOW_STOCK", result: null });
});

test("an empty quantity blocks the row but shows its reason only after the field was left or a save was tried", () => {
  const blank = row("v1", "p1", ["M"], 8);
  expect(rowView(blank)).toMatchObject({ issue: "REQUIRED", shownIssue: null });
  expect(rowView(touchRows([blank])[0]!).shownIssue).toBe("REQUIRED");
});

test("the stepper moves the typed quantity by one and empties the field when it lands on 0", () => {
  expect(stepQuantity("", 1)).toBe("1");
  expect(stepQuantity("", -1)).toBe("-1");
  expect(stepQuantity("-1", 1)).toBe("");
  expect(stepQuantity("+12", 1)).toBe("13");
  expect(stepQuantity("abc", 1)).toBe("1");
});

test("rows group under their product in the order the products were added, and a variant is added once", () => {
  const polo = rowFromSearch({ id: "p1", name: "Polo básico", hidden: false, hasOptions: true, variants: [] }, { id: "v1", optionValues: ["M", "Azul"], sku: null, stock: 8, status: "active" });
  const rows = addRow(addRow(addRow([], polo), row("v3", "p2", [], 5)), polo);
  expect(rows).toHaveLength(2);
  const more = addRow(rows, row("v2", "p1", ["L", "Azul"], 3));
  expect(groupRows(more).map((group) => [group.productName, group.rows.map((entry) => entry.variantId)])).toEqual([["Polo básico", ["v1", "v2"]], ["Gorra", ["v3"]]]);
  expect(groupRows(removeRow(more, "v3")).map((group) => group.productId)).toEqual(["p1"]);
});

test("the request carries the typed quantities as signed numbers and a trimmed note, null when empty", () => {
  const rows = [row("v1", "p1", ["M"], 8, "12"), row("v2", "p1", ["L"], 3, "−2")];
  expect(buildRequest(id, rows, "  Llegó pedido  ")).toEqual({ id, lines: [{ variantId: "v1", quantity: 12 }, { variantId: "v2", quantity: -2 }], note: "Llegó pedido" });
  expect(buildRequest(id, rows, "   ")?.note).toBeNull();
  expect(buildRequest(id, setQuantity(rows, "v2", "0"), "")).toBeNull();
  expect(buildRequest(id, [], "")).toBeNull();
});

test("a short line marks the row, shows the current stock and keeps everything typed", () => {
  const rows = [row("v1", "p1", ["M", "Azul"], 8, "-5"), row("v2", "p1", ["L", "Azul"], 3, "2")];
  const rejection = applyRejection(rows, { code: "INSUFFICIENT_STOCK", error: "x", lines: [{ variantId: "v1", reason: "INSUFFICIENT_STOCK", available: 3 }] });
  expect(rejection.marks).toEqual({ v1: { kind: "short", available: 3 } });
  expect(rejection.rows.map((entry) => [entry.stock, entry.quantity])).toEqual([[3, "-5"], [3, "2"]]);
  expect(rejection.summary).toMatchObject({ kind: "short", quantities: { v1: -5 } });
  expect(rejection.summary?.lines.map((entry) => entry.variantId)).toEqual(["v1"]);
});

test("a deleted variant and an out-of-range total mark their rows", () => {
  const rows = [row("v1", "p1", ["M"], 8, "1")];
  expect(applyRejection(rows, { code: "VARIANT_NOT_FOUND", error: "x", lines: [{ variantId: "v1", reason: "VARIANT_NOT_FOUND" }] }).marks).toEqual({ v1: { kind: "missing" } });
  expect(applyRejection(rows, { code: "INVALID_TOTAL_STOCK", error: "x", lines: [{ variantId: "v1", reason: "INVALID_TOTAL_STOCK" }] }).marks).toEqual({ v1: { kind: "total" } });
  expect(applyRejection(rows, { code: "SERVICE_UNAVAILABLE", error: "x" }).summary).toBeNull();
});
