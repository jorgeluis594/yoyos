import { expect, test } from "vitest";
import { addOption, createDraft, removeRow, removeValue, type EditorDraft } from "@shared/product-variants";
import { categoriesChanged, categoriesToSend, checkTierRows, searchCategories, feedbackTargets, newRowsInRequestOrder, rowViews, salePriceOf, stockTotal, tierConflict, tierRowsOf, withWarehouseStock } from "@core/src/features/products/presentation/product-editor-model";
import type { FeedbackIssue } from "@core/src/features/products/presentation/messages";

let counter = 0;
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const must = <T>(result: { success: true; data: T } | { success: false; error: { code: string } }): T => {
  if (!result.success) throw new Error(result.error.code);
  return result.data;
};
const poloDraft = (): EditorDraft => {
  const talla = { id: id(), name: "Talla", values: ["S", "M"].map((name) => ({ id: id(), name })) };
  const color = { id: id(), name: "Color", values: ["Negro", "Azul"].map((name) => ({ id: id(), name })) };
  return must(addOption(must(addOption(createDraft({ sku: null, salePrice: 39.9, purchasePrice: null, stock: 4, volumePrices: [] }), talla)), color));
};

test("marks the new rows and totals the stock of the rows that remain", () => {
  const draft = poloDraft();
  expect(rowViews(draft).map((view) => [view.label, view.tag])).toEqual([["S / Negro", "new"], ["S / Azul", "new"], ["M / Negro", "new"], ["M / Azul", "new"]]);
  expect(stockTotal(draft)).toBe(4);
  const negro = rowViews(draft).find((view) => view.label === "S / Negro")!;
  const removed = must(removeRow(draft, negro.row.ref));
  expect(rowViews(removed).find((view) => view.label === "S / Negro")).toMatchObject({ removal: "self", tag: "removed" });
  expect(stockTotal(removed)).toBe(0);
});

test("lists the new rows in the order the request sends them, skipping removed ones", () => {
  const draft = poloDraft();
  const [first, ...rest] = rowViews(draft);
  const removed = must(removeRow(draft, first.row.ref));
  expect(newRowsInRequestOrder(removed).map((row) => row.ref)).toEqual(rest.map((view) => view.row.ref));
});

test("places rejected rows by request index and a refused deletion on its value", () => {
  const draft = poloDraft();
  const issue = (partial: Partial<FeedbackIssue>): FeedbackIssue => ({ scope: "newVariant", field: "sku", reason: "DUPLICATE_SKU", message: "SKU en uso por otra variante", ...partial });
  const targets = feedbackTargets(draft, [issue({ index: 1 }), issue({ scope: "option", optionId: draft.options[0].id, message: "Máximo 100 variantes" }), issue({ scope: "value", valueId: draft.options[1].values[0].id, message: "x" })]);
  expect(targets.rows).toEqual({ [newRowsInRequestOrder(draft)[1].ref]: "SKU en uso por otra variante" });
  expect(targets.options).toEqual({ [draft.options[0].id]: "Máximo 100 variantes" });
  expect(targets.values).toEqual({ [draft.options[1].values[0].id]: "x" });
});

test("a refused chosen photo marks its row and asks to reload", () => {
  const saved: EditorDraft = { ...poloDraft(), saved: true };
  const withIds: EditorDraft = { ...saved, rows: saved.rows.map((row, index) => ({ ...row, id: `00000000-0000-4000-8000-9999000000${index}` })) };
  const targets = feedbackTargets(withIds, [{ scope: "variant", variantId: withIds.rows[1].id as string, field: "photoId", reason: "PHOTO_NOT_FOUND", message: "gone" }]);
  expect(targets.rows).toEqual({ [withIds.rows[1].ref]: "gone" });
  expect([...targets.photoGone]).toEqual([withIds.rows[1].ref]);
});

test("a saved variant refused for orders blocks the value that was marked", () => {
  const saved: EditorDraft = { ...poloDraft(), saved: true };
  const withIds: EditorDraft = { ...saved, rows: saved.rows.map((row, index) => ({ ...row, id: `00000000-0000-4000-8000-9999000000${index}`, hasOrders: index === 3 })) };
  const azul = withIds.options[1].values[1];
  const marked = must(removeValue({ ...withIds, rows: withIds.rows.map((row) => ({ ...row, hasOrders: false, stock: 0 })) }, azul.id));
  const targets = feedbackTargets(marked, [{ scope: "variant", variantId: withIds.rows[3].id as string, field: "id", reason: "VARIANT_HAS_ORDERS", message: "Tiene pedidos" }]);
  expect([...targets.blockedValues]).toEqual([azul.id]);
  expect(targets.rows).toEqual({});
});

test("a rejection on a product without options has no row to mark", () => {
  const draft = createDraft({ sku: null, salePrice: 10, purchasePrice: null, stock: 0, volumePrices: [] });
  const saved: EditorDraft = { ...draft, saved: true, rows: [{ ref: "v", id: id(), combination: {}, sku: "A", salePrice: 10, purchasePrice: null, stock: 0, volumePrices: [], status: "active", hasOrders: false, marked: false, copiedFromInactive: false, photoId: null, original: null }] };
  const targets = feedbackTargets(saved, [{ scope: "variant", variantId: saved.rows[0].id as string, field: "sku", reason: "DUPLICATE_SKU", message: "SKU en uso por otra variante" }]);
  expect(targets.rows).toEqual({});
});

test("a rejected sku and purchase price of a saved variant land in the cells of that row", () => {
  const saved: EditorDraft = { ...poloDraft(), saved: true };
  const withIds: EditorDraft = { ...saved, rows: saved.rows.map((row, index) => ({ ...row, id: `00000000-0000-4000-8000-9999000000${index}` })) };
  const ref = withIds.rows[1].ref;
  const targets = feedbackTargets(withIds, [
    { scope: "variant", variantId: withIds.rows[1].id as string, field: "sku", reason: "DUPLICATE_SKU", message: "SKU en uso" },
    { scope: "variant", variantId: withIds.rows[1].id as string, field: "purchasePrice", reason: "INVALID_PRICE", message: "Compra no válida" },
  ]);
  expect(targets.cells[ref]).toEqual({ sku: "SKU en uso", purchasePrice: "Compra no válida" });
});

test("opens a panel with one empty row when there are no tiers and sorted text rows otherwise", () => {
  expect(tierRowsOf([])).toEqual([{ minQuantity: "", unitPrice: "" }]);
  expect(tierRowsOf([{ minQuantity: 50, unitPrice: 6 }, { minQuantity: 10, unitPrice: 8 }])).toEqual([{ minQuantity: "10", unitPrice: "8" }, { minQuantity: "50", unitPrice: "6" }]);
});

test("checks typed rows with the shared rule, ignoring empty rows, and returns the sorted tiers when they are valid", () => {
  expect(checkTierRows([{ minQuantity: "50", unitPrice: "6" }, { minQuantity: "10", unitPrice: "8" }, { minQuantity: "", unitPrice: "" }], 10))
    .toEqual({ issues: [], tiers: [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }] });
  expect(checkTierRows([{ minQuantity: "", unitPrice: "" }], 10)).toEqual({ issues: [], tiers: [] });
  const duplicate = checkTierRows([{ minQuantity: "10", unitPrice: "8" }, { minQuantity: "10", unitPrice: "7" }], 10);
  expect(duplicate.tiers).toBeNull();
  expect(duplicate.issues).toEqual([{ tierIndex: 1, field: "minQuantity", reason: "DUPLICATE_MIN_QUANTITY" }]);
  expect(checkTierRows([{ minQuantity: "10", unitPrice: "10" }], 10).issues).toEqual([{ tierIndex: 0, field: "unitPrice", reason: "NOT_BELOW_SALE_PRICE", reference: { minQuantity: null, unitPrice: 10 } }]);
  expect(checkTierRows([{ minQuantity: "10", unitPrice: "10" }], null).tiers).toEqual([{ minQuantity: 10, unitPrice: 10 }]);
  expect(checkTierRows([{ minQuantity: "10", unitPrice: "" }], 10).issues).toEqual([{ tierIndex: 0, field: "unitPrice", reason: "REQUIRED" }]);
  expect(checkTierRows([{ minQuantity: "abc", unitPrice: "8" }], 10).issues).toEqual([{ tierIndex: 0, field: "minQuantity", reason: "INVALID_MIN_QUANTITY" }]);
});

test("reads the form's sale price text as a number only when it is a positive amount", () => {
  expect(salePriceOf("10.50")).toBe(10.5);
  expect([salePriceOf(""), salePriceOf("0"), salePriceOf("abc"), salePriceOf("-1")]).toEqual([null, null, null, null]);
});

test("finds the first tier a sale price is not above, as core does", () => {
  const tiers = [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }];
  expect(tierConflict(7, tiers)).toEqual({ minQuantity: 10, minimum: 8 });
  expect(tierConflict(8, tiers)).toEqual({ minQuantity: 10, minimum: 8 });
  expect(tierConflict(8.01, tiers)).toBeNull();
  expect(tierConflict(7, [])).toBeNull();
});

test("the web card search behaves as before after moving its rules to shared", () => {
  const polos = { id: "c1", name: "Polos" };
  expect(searchCategories("pol", [], [polos])).toEqual({ kind: "options", limit: false, options: [{ kind: "existing", id: "c1", name: "Polos" }, { kind: "create", name: "pol" }] });
  expect(categoriesToSend([{ id: "c1" }], [{ id: "c1", name: "Polos" }])).toBeUndefined();
  expect(categoriesChanged([], [{ id: null, name: "Nueva" }])).toBe(true);
});

test("showing another warehouse changes the saved counts and drops the initial stock typed for new rows", () => {
  const row = (id: string | null, stock: number) => ({ id, stock, original: id === null ? null : { stock } });
  const draft = { rows: [row("m", 5), row(null, 2), row("l", 1)] } as unknown as EditorDraft;
  const shown = withWarehouseStock(draft, (variantId) => variantId === "m" ? 30 : 0);
  expect(shown.rows.map((entry) => [entry.stock, entry.original?.stock])).toEqual([[30, 30], [0, undefined], [0, 0]]);
});
