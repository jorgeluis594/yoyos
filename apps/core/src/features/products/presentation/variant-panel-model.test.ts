import { expect, test } from "vitest";
import { createInstance } from "i18next";
import resources from "@core/app/locales";
import { addOption, createDraft, removeRow, setRow, type EditorDraft } from "@shared/product-variants";
import { rowViews } from "@core/src/features/products/presentation/product-editor-model";
import { allSelection, currentSelection, groupValues, panelTargets, photoNote, replacesText, tickedTitle, toggleTick, valuesText } from "@core/src/features/products/presentation/variant-panel-model";

const i18n = createInstance();
await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
const t = i18n.t.bind(i18n);
let counter = 0;
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const must = (result: { success: boolean; data?: EditorDraft }) => result.data!;
const colors = (names: readonly string[]): EditorDraft =>
  must(addOption(createDraft({ sku: null, salePrice: 29, purchasePrice: null, stock: 13, volumePrices: [] }), { id: id(), name: "Color", values: names.map((name) => ({ id: id(), name })) }));
const sole = (value: number | string | null) => String(value);

test("All covers the selectable rows; an opened row stands alone; ticks never cover a removed row", () => {
  const draft = colors(["Crudo", "Negro", "Verde"]);
  const views = rowViews(draft);
  expect(panelTargets(views, allSelection).map((view) => view.label)).toEqual(["Crudo", "Negro", "Verde"]);
  const negro = views[1].row.ref;
  expect(panelTargets(views, { kind: "one", ref: negro }).map((view) => view.label)).toEqual(["Negro"]);
  const removed = rowViews(must(removeRow(draft, negro)));
  expect(panelTargets(removed, { kind: "ticked", refs: [views[0].row.ref, negro] }).map((view) => view.label)).toEqual(["Crudo"]);
  expect(currentSelection(removed, { kind: "one", ref: negro })).toEqual(allSelection);
  expect(currentSelection(removed, { kind: "ticked", refs: [negro] })).toEqual(allSelection);
});

test("unticking the last ticked row goes back to All", () => {
  const ticked = toggleTick(allSelection, "a", true);
  expect(ticked).toEqual({ kind: "ticked", refs: ["a"] });
  expect(toggleTick(toggleTick(ticked, "b", true), "b", false)).toEqual(ticked);
  expect(toggleTick(ticked, "a", false)).toEqual(allSelection);
  expect(toggleTick({ kind: "one", ref: "b" }, "a", true)).toEqual({ kind: "ticked", refs: ["a"] });
});

test("differing values are named under 4 variants and counted from 4 on, with at most three groups", () => {
  const draft = colors(["Crudo", "Negro", "Verde"]);
  const views = rowViews(draft);
  expect(valuesText(t, groupValues(views, (row) => row.stock), sole)).toBe("13 en Crudo · 0 en Negro · 0 en Verde");
  expect(replacesText(t, "es", groupValues(views, (row) => row.stock), sole)).toBe("Reemplaza 13 en Crudo, 0 en Negro y 0 en Verde.");
  const many = colors(["A", "B", "C", "D", "E"]);
  const priced = ["A", "B", "C", "D", "E"].reduce((draftNow, _, index) => setRow(draftNow, draftNow.rows[index].ref, { salePrice: [29, 29, 31, 32, 33][index] }), many);
  expect(valuesText(t, groupValues(rowViews(priced), (row) => row.salePrice), sole)).toBe("29 en 2 variantes · 31 en 1 variante · 32 en 1 variante · y otros valores");
});

test("ticked titles join the combinations and count them from 4 on", () => {
  expect(tickedTitle(t, "es", ["Negro", "Verde"])).toBe("Negro y Verde");
  expect(tickedTitle(t, "es", ["S / Rojo", "M / Rojo", "L / Rojo"])).toBe("S / Rojo, M / Rojo y L / Rojo");
  expect(tickedTitle(t, "es", ["A", "B", "C", "D"])).toBe("4 variantes");
});

test("the photo note says whether several variants share a photo, some lack one, or they differ", () => {
  const draft = colors(["Crudo", "Negro", "Verde"]);
  expect(photoNote(t, "es", rowViews(draft))).toBe("La misma para las 3.");
  const one = setRow(draft, draft.rows[0].ref, { photoId: "p1" });
  expect(photoNote(t, "es", rowViews(one))).toBe("Crudo ya tiene una; las otras 2 no.");
  const two = setRow(one, draft.rows[1].ref, { photoId: "p2" });
  expect(photoNote(t, "es", rowViews(two))).toBe("Tienen fotos distintas.");
});
