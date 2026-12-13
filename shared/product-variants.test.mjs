import assert from "node:assert/strict";
import { test } from "node:test";
import { createProductRequestSchema, saveProductRequestSchema } from "./contracts/products.ts";
import { visibilityToSave } from "./product-visibility.ts";
import {
  adoptVariant, removeSavedVariant, addCombination, addOption, addValue, applyBulk, buildCreateProductBody, buildSaveProductBody, combinationLabel, createDraft,
  draftFromProduct, hiddenSelectedCount, setValueForExistingVariants, inactiveSourceCount, isChipActive, moveOption, moveValue, orderedRows, removalOf, removeOption, removeRow,
  removeValue, renameOption, renameValue, rowLabel, setRow, toggleAll, toggleChip, uncreatedCombinations, uncreatedCount, undoRemoveRow,
  undoRemoveValue, variantCounter, salePriceConflicts, clearOptions,
} from "./product-variants.ts";

const options = [
  { id: "o-color", name: "Color", values: [{ id: "v-negro", name: "Negro" }, { id: "v-azul", name: "Azul" }] },
  { id: "o-talla", name: "Talla", values: [{ id: "v-l", name: "L" }, { id: "v-m", name: "M" }] },
];

test("combinationLabel joins values in saved option order with ' / '", () => {
  assert.equal(combinationLabel(options, [{ optionId: "o-talla", valueId: "v-l" }, { optionId: "o-color", valueId: "v-azul" }]), "Azul / L");
  assert.equal(combinationLabel(options, { "o-talla": "v-m", "o-color": "v-negro" }), "Negro / M");
  assert.equal(combinationLabel([...options].reverse(), { "o-talla": "v-m", "o-color": "v-negro" }), "M / Negro");
});

test("combinationLabel is empty for a product without options and skips unknown values", () => {
  assert.equal(combinationLabel([], []), "");
  assert.equal(combinationLabel(options, [{ optionId: "o-color", valueId: "v-azul" }, { optionId: "o-talla", valueId: "missing" }]), "Azul");
});

// Fixtures. Ids are real UUIDs because the bodies are parsed with the request schemas.
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const base = { sku: null, salePrice: 39.9, purchasePrice: 20, stock: 4, volumePrices: [] };
const optionSpec = (n, name, values) => ({ id: uuid(n * 100), name, values: values.map((valueName, index) => ({ id: uuid(n * 100 + index + 1), name: valueName })) });
const must = (edit) => {
  assert.equal(edit.success, true, JSON.stringify(edit));
  return edit.data;
};
const dropRow = (draft, ref) => must(removeRow(draft, ref));
const labels = (draft) => orderedRows(draft).map((row) => rowLabel(draft, row));
const rowOf = (draft, label) => {
  const row = orderedRows(draft).find((candidate) => rowLabel(draft, candidate) === label);
  assert.ok(row, `row ${label}`);
  return row;
};
const money = (amount) => ({ amount, currency: "PEN" });

/** A saved product: `variants` lists the combinations by value name; the rest of the fields are overridable. */
function savedProduct(optionList, variants, overrides = {}) {
  const valueId = (optionName, valueName) => optionList.find((option) => option.name === optionName).values.find((value) => value.name === valueName).id;
  return {
    id: uuid(1), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: uuid(2), createdAt: "2026-10-26T10:00:00.000Z",
    updatedAt: "2026-10-26T10:00:00.000Z", structureVersion: 3, options: optionList,
    variants: variants.map((entry, index) => ({
      id: uuid(5000 + index),
      combination: optionList.map((option) => ({ optionId: option.id, valueId: valueId(option.name, entry.values[optionList.indexOf(option)]) })),
      sku: null, salePrice: money(entry.price ?? 30), purchasePrice: money(15), qrCode: uuid(6000 + index), status: entry.status ?? "active",
      stock: entry.stock ?? 0, hasOrders: entry.hasOrders ?? false, photoId: entry.photoId ?? null,
      volumePrices: (entry.tiers ?? []).map(([minQuantity, amount]) => ({ minQuantity, unitPrice: money(amount) })),
    })),
    ...overrides,
  };
}
const polo = () => {
  const talla = optionSpec(1, "Talla", ["S", "M"]);
  const color = optionSpec(2, "Color", ["Negro", "Azul"]);
  return { talla, color };
};
const fullPolo = (customize = {}) => {
  const { talla, color } = polo();
  return savedProduct([talla, color], [
    { values: ["S", "Negro"], ...customize["S / Negro"] }, { values: ["S", "Azul"], ...customize["S / Azul"] },
    { values: ["M", "Negro"], ...customize["M / Negro"] }, { values: ["M", "Azul"], ...customize["M / Azul"] },
  ]);
};
/** Talla S/M/L × Color Negro/Azul on a new product. */
function newPolo() {
  let draft = createDraft(base);
  draft = must(addOption(draft, optionSpec(1, "Talla", ["S", "M", "L"])));
  return must(addOption(draft, optionSpec(2, "Color", ["Negro", "Azul"])));
}

test("generates combinations in option and value order", () => {
  const draft = newPolo();
  assert.deepEqual(labels(draft), ["S / Negro", "S / Azul", "M / Negro", "M / Azul", "L / Negro", "L / Azul"]);
  for (const row of orderedRows(draft)) {
    assert.deepEqual([row.salePrice, row.purchasePrice, row.id, row.status], [39.9, 20, null, "active"]);
  }
  // Only the first combination keeps the typed stock; the others start at 0, also those a second option generates.
  assert.deepEqual(orderedRows(draft).map((row) => row.stock), [4, 0, 0, 0, 0, 0]);
});

test("the first option's first combination keeps the typed stock and SKU; the others copy only prices", () => {
  const draft = must(addOption(createDraft({ ...base, sku: "URB-TOTE", stock: 13 }), optionSpec(1, "Color", ["Crudo", "Negro", "Verde"])));
  assert.deepEqual(orderedRows(draft).map((row) => [row.salePrice, row.purchasePrice, row.stock, row.sku]),
    [[39.9, 20, 13, "URB-TOTE"], [39.9, 20, 0, null], [39.9, 20, 0, null]]);
  const added = must(addValue(draft, uuid(100), { id: uuid(900), name: "Azul" }));
  assert.equal(rowOf(added, "Azul").stock, 0);
});

test("adding a value creates only the combinations that contain it and skips removed ones", () => {
  let draft = newPolo();
  draft = must(removeValue(draft, uuid(202)));
  draft = must(addValue(draft, uuid(100), { id: uuid(900), name: "XL" }));
  const added = orderedRows(draft).filter((row) => !labels(draft).slice(0, 6).includes(rowLabel(draft, row)));
  assert.deepEqual(added.map((row) => rowLabel(draft, row)), ["XL / Negro"]);
  assert.equal(orderedRows(draft).length, 7);
  assert.equal(removalOf(draft, rowOf(draft, "S / Azul")), "value");
});

test("adding an option gives its first value to existing combinations and copies prices to the new ones", () => {
  let draft = createDraft(base);
  draft = must(addOption(draft, optionSpec(1, "Talla", ["S", "M"])));
  const small = rowOf(draft, "S");
  draft = setRow(draft, small.ref, { sku: "POLO-S", salePrice: 50, purchasePrice: 25 });
  draft = must(addOption(draft, optionSpec(2, "Color", ["Negro", "Azul"])));
  assert.deepEqual(labels(draft), ["S / Negro", "S / Azul", "M / Negro", "M / Azul"]);
  assert.deepEqual(
    [rowOf(draft, "S / Negro").ref, rowOf(draft, "S / Negro").sku, rowOf(draft, "S / Negro").salePrice],
    [small.ref, "POLO-S", 50],
  );
  const copy = rowOf(draft, "S / Azul");
  assert.deepEqual([copy.sku, copy.salePrice, copy.purchasePrice, copy.stock], [null, 50, 25, 0]);
});

test("a new combination of a saved product copies prices from the first variant sharing the other values, preferring an active one", () => {
  const { talla, color } = polo();
  const product = savedProduct([talla, color], [
    { values: ["S", "Negro"], status: "inactive", price: 10 }, { values: ["S", "Azul"], price: 30 },
    { values: ["M", "Negro"], price: 20 }, { values: ["M", "Azul"], status: "inactive", price: 40 },
  ]);
  let draft = must(addValue(draftFromProduct(product), talla.id, { id: uuid(900), name: "XL" }));
  assert.deepEqual([rowOf(draft, "XL / Negro").salePrice, rowOf(draft, "XL / Negro").stock, rowOf(draft, "XL / Negro").id], [20, 0, null]);
  assert.equal(rowOf(draft, "XL / Azul").salePrice, 30);
  assert.equal(inactiveSourceCount(draft), 0);

  const allInactive = savedProduct([talla, color], [
    { values: ["S", "Negro"], status: "inactive", price: 10 }, { values: ["M", "Negro"], status: "inactive", price: 20 },
  ]);
  draft = must(addValue(draftFromProduct(allInactive), talla.id, { id: uuid(900), name: "XL" }));
  assert.equal(rowOf(draft, "XL / Negro").salePrice, 10);
  assert.equal(rowOf(draft, "XL / Negro").status, "active");
});

test("marking a value marks its rows and undoing it restores rows marked by themselves", () => {
  let draft = createDraft(base);
  draft = must(addOption(draft, optionSpec(1, "Talla", ["S", "M", "L"])));
  const small = rowOf(draft, "S").ref;
  draft = dropRow(draft, small);
  assert.equal(removalOf(draft, rowOf(draft, "S")), "self");
  draft = must(removeValue(draft, uuid(101)));
  assert.equal(removalOf(draft, rowOf(draft, "S")), "value");
  draft = undoRemoveValue(draft, uuid(101));
  assert.equal(removalOf(draft, rowOf(draft, "S")), "self");
  draft = must(removeValue(draft, uuid(102)));
  assert.equal(removalOf(draft, rowOf(draft, "M")), "value");
  draft = undoRemoveValue(draft, uuid(102));
  assert.equal(removalOf(draft, rowOf(draft, "M")), null);
  const restored = undoRemoveRow(draft, small);
  assert.equal(removalOf(restored, rowOf(restored, "S")), null);
});

test("the counter excludes marked rows and the limit check reports current plus new", () => {
  let draft = newPolo();
  draft = setRow(draft, rowOf(draft, "S / Azul").ref, { salePrice: 1 });
  draft = dropRow(draft, rowOf(draft, "M / Azul").ref);
  assert.deepEqual(variantCounter(draft), { count: 5, inactive: 0, maximum: 100 });

  const third = addOption(draft, optionSpec(3, "Manga", ["Corta", "Larga", "Sin", "Con"]));
  assert.equal(third.success, true);
  // 5 × 6 × 4 = 120 from scratch.
  let wide = createDraft(base);
  wide = must(addOption(wide, optionSpec(1, "A", ["1", "2", "3", "4", "5"])));
  wide = must(addOption(wide, optionSpec(2, "B", ["1", "2", "3", "4", "5", "6"])));
  const over = addOption(wide, optionSpec(3, "C", ["1", "2", "3", "4"]));
  assert.deepEqual([over.success, over.error.code, over.error.projected, over.error.maximum], [false, "TOO_MANY_VARIANTS", 120, 100]);

  // 98 saved plus 6 new.
  const a = optionSpec(1, "A", Array.from({ length: 17 }, (_, index) => `a${index}`));
  const b = optionSpec(2, "B", ["b0", "b1", "b2", "b3", "b4", "b5"]);
  const combos = a.values.flatMap((av) => b.values.map((bv) => [av.name, bv.name])).slice(0, 98);
  const saved = draftFromProduct(savedProduct([a, b], combos.map((values) => ({ values }))));
  assert.equal(variantCounter(saved).count, 98);
  const tooMany = addValue(saved, b.id, { id: uuid(900), name: "b6" });
  assert.deepEqual([tooMany.success, tooMany.error.code, tooMany.error.projected], [false, "TOO_MANY_VARIANTS", 115]);
  const sixNew = addValue(saved, a.id, { id: uuid(901), name: "a17" });
  assert.deepEqual([sixNew.success, sixNew.error.code, sixNew.error.projected, sixNew.error.maximum], [false, "TOO_MANY_VARIANTS", 104, 100]);
});

test("the option and value limits are checked", () => {
  let draft = newPolo();
  draft = must(addOption(draft, optionSpec(3, "Manga", ["Corta"])));
  assert.equal(addOption(draft, optionSpec(4, "Cuello", ["Redondo"])).error.code, "TOO_MANY_OPTIONS");
  let many = createDraft(base);
  many = must(addOption(many, optionSpec(1, "Talla", Array.from({ length: 30 }, (_, index) => `t${index}`))));
  assert.equal(addValue(many, uuid(100), { id: uuid(900), name: "t30" }).error.code, "TOO_MANY_VALUES");
  assert.equal(addOption(createDraft(base), optionSpec(1, "Talla", [])).error.code, "OPTION_WITHOUT_VALUES");
});

test("renaming and moving options and values keeps what was edited", () => {
  let draft = newPolo();
  const target = rowOf(draft, "L / Negro");
  draft = setRow(draft, target.ref, { salePrice: 42.9, sku: "POLO-L-N" });
  draft = renameValue(draft, uuid(201), "Negro carbón");
  draft = moveOption(draft, uuid(200), 0);
  draft = moveValue(draft, uuid(100), uuid(103), 0);
  assert.deepEqual(labels(draft).slice(0, 3), ["Negro carbón / L", "Negro carbón / S", "Negro carbón / M"]);
  const kept = rowOf(draft, "Negro carbón / L");
  assert.deepEqual([kept.ref, kept.salePrice, kept.sku], [target.ref, 42.9, "POLO-L-N"]);
  assert.equal(renameOption(draft, uuid(200), "Tono").options[0].name, "Tono");
});

test("adding Manga and then deleting it leaves the Corta combinations with their edits", () => {
  const product = fullPolo();
  let draft = draftFromProduct(product);
  const edited = rowOf(draft, "S / Negro");
  draft = setRow(draft, edited.ref, { salePrice: 45, sku: "S-N" });
  draft = must(addOption(draft, optionSpec(3, "Manga", ["Corta", "Larga"])));
  assert.equal(orderedRows(draft).length, 8);
  draft = must(removeOption(draft, uuid(300)));
  assert.equal(variantCounter(draft).count, 4);
  assert.deepEqual(labels(draft).filter((label) => removalOf(draft, rowOf(draft, label)) === null), ["S / Negro / Corta", "S / Azul / Corta", "M / Negro / Corta", "M / Azul / Corta"]);
  const body = buildSaveProductBody(draft, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } });
  const parsed = saveProductRequestSchema.parse(body);
  assert.deepEqual(parsed.options.map((option) => option.name), ["Talla", "Color"]);
  assert.deepEqual([parsed.newVariants.length, parsed.deletedVariantIds.length], [0, 0]);
  assert.deepEqual(parsed.variants, [{ id: edited.id, sku: "S-N", salePrice: 45, purchasePrice: 15 }]);
});

test("the body for a saved product that adds Manga carries valueForExistingVariants", () => {
  const draft = must(addOption(draftFromProduct(fullPolo({ "S / Azul": { status: "inactive" } })), optionSpec(3, "Manga", ["Corta", "Larga"])));
  const body = saveProductRequestSchema.parse(buildSaveProductBody(draft, { structureVersion: 3, name: "Polo", description: "x", photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  const manga = body.options[2];
  assert.deepEqual([manga.name, manga.valueForExistingVariants, manga.values.map((value) => value.name)], ["Manga", uuid(301), ["Corta", "Larga"]]);
  assert.equal(body.options[0].valueForExistingVariants, undefined);
  assert.equal(body.newVariants.length, 4);
  assert.ok(body.newVariants.every((variant) => variant.values.length === 3 && variant.initialStock === 0));
  assert.equal(body.structureVersion, 3);
});

test("a new combination copied from an inactive variant is flagged so the table warns it will go on sale", () => {
  const draft = must(addOption(draftFromProduct(fullPolo({ "S / Azul": { status: "inactive" } })), optionSpec(3, "Manga", ["Corta", "Larga"])));
  assert.equal(inactiveSourceCount(draft), 1);
  assert.equal(rowOf(draft, "S / Azul / Larga").copiedFromInactive, true);
  assert.equal(rowOf(draft, "S / Azul / Larga").status, "active");
  assert.equal(rowOf(draft, "S / Negro / Larga").copiedFromInactive, false);
  assert.equal(inactiveSourceCount(dropRow(draft, rowOf(draft, "S / Azul / Larga").ref)), 0);
  assert.deepEqual(variantCounter(draft), { count: 8, inactive: 1, maximum: 100 });
});

test("with the Azul filter active the L chip selects only L / Azul", () => {
  let draft = newPolo();
  draft = setRow(draft, rowOf(draft, "M / Negro").ref, { stock: 1 });
  const azul = uuid(202);
  const lChip = uuid(103);
  const selected = toggleChip(draft, [], lChip, azul);
  assert.deepEqual(selected, [rowOf(draft, "L / Azul").ref]);
  assert.equal(isChipActive(draft, selected, lChip, azul), true);
  assert.deepEqual(toggleChip(draft, selected, lChip, azul), []);
  assert.equal(toggleChip(draft, [], lChip, null).length, 2);
  assert.equal(toggleAll(draft, [], azul).length, 3);
  assert.equal(toggleAll(draft, toggleAll(draft, [], azul), azul).length, 0);
  assert.equal(hiddenSelectedCount(draft, toggleAll(draft, [], null), azul), 3);
});

test("chips and Todas never select inactive or marked rows", () => {
  const draft = draftFromProduct(fullPolo({ "S / Negro": { status: "inactive" } }));
  const marked = must(addValue(draft, uuid(100), { id: uuid(900), name: "XL" }));
  const withMarked = dropRow(marked, rowOf(marked, "XL / Negro").ref);
  const all = toggleAll(withMarked, [], null);
  assert.equal(all.length, 4);
  assert.ok(!all.includes(rowOf(withMarked, "S / Negro").ref) && !all.includes(rowOf(withMarked, "XL / Negro").ref));
});

test("bulk edits reach the selection, saved rows' stock included", () => {
  let draft = must(addValue(draftFromProduct(fullPolo()), uuid(100), { id: uuid(900), name: "XL" }));
  const selected = orderedRows(draft).map((row) => row.ref);
  const priced = applyBulk(draft, selected, { salePrice: 42.9 });
  assert.equal(priced.applied, 6);
  assert.ok(orderedRows(priced.draft).every((row) => row.salePrice === 42.9));
  const stocked = applyBulk(draft, selected, { stock: 7 });
  assert.equal(stocked.applied, 6);
  assert.deepEqual(orderedRows(stocked.draft).map((row) => row.stock), [7, 7, 7, 7, 7, 7]);
});

test("lists combinations not created in saved order and adding one respects the limit", () => {
  const { talla, color } = polo();
  const product = savedProduct([talla, color], [{ values: ["S", "Negro"], price: 11 }, { values: ["M", "Azul"], price: 22 }]);
  let draft = draftFromProduct(product);
  assert.equal(uncreatedCount(draft), 2);
  const listed = uncreatedCombinations(draft);
  assert.deepEqual(listed.items.map((item) => item.label), ["S / Azul", "M / Negro"]);
  assert.equal(listed.hasMore, false);
  draft = must(addCombination(draft, listed.items[0].combination));
  assert.equal(uncreatedCount(draft), 1);
  assert.deepEqual([rowOf(draft, "S / Azul").salePrice, rowOf(draft, "S / Azul").stock, rowOf(draft, "S / Azul").id], [11, 0, null]);
  assert.equal(addCombination(draft, listed.items[0].combination).success, false);

  const a = optionSpec(1, "A", Array.from({ length: 10 }, (_, index) => `a${index}`));
  const b = optionSpec(2, "B", Array.from({ length: 11 }, (_, index) => `b${index}`));
  const full = draftFromProduct(savedProduct([a, b], a.values.flatMap((av) => b.values.map((bv) => ({ values: [av.name, bv.name] }))).slice(0, 100)));
  const atLimit = addCombination(full, uncreatedCombinations(full).items[0].combination);
  assert.deepEqual([atLimit.success, atLimit.error.code, atLimit.error.projected], [false, "TOO_MANY_VARIANTS", 101]);
});

test("with 30 × 30 × 30 values and 100 saved variants the counter and limit check use arithmetic and the uncreated list is paged", () => {
  const names = (prefix) => Array.from({ length: 30 }, (_, index) => `${prefix}${index}`);
  const [a, b, c] = [optionSpec(1, "A", names("a")), optionSpec(2, "B", names("b")), optionSpec(3, "C", names("c"))];
  const saved = Array.from({ length: 100 }, (_, index) => ({ values: [`a${Math.floor(index / 30)}`, `b${index % 30}`, "c0"] }));
  const draft = draftFromProduct(savedProduct([a, b, c], saved));
  const started = Date.now();
  assert.equal(variantCounter(draft).count, 100);
  assert.equal(uncreatedCount(draft), 27000 - 100);
  const first = uncreatedCombinations(draft);
  assert.equal(first.items.length, 50);
  assert.equal(first.hasMore, true);
  const second = uncreatedCombinations(draft, { offset: 50 });
  assert.notEqual(second.items[0].label, first.items[0].label);
  assert.equal(addValue(draft, a.id, { id: uuid(900), name: "a30" }).error.code, "TOO_MANY_VALUES");
  assert.equal(addCombination(draft, first.items[0].combination).error.projected, 101);
  assert.ok(Date.now() - started < 500);
});

test("marking a value and deleting its option in the same draft builds a valid save body", () => {
  const draft = draftFromProduct(fullPolo());
  assert.equal(removeOption(draft, uuid(200)).error.code, "OPTION_HAS_SEVERAL_VALUES");
  const marked = must(removeValue(draft, uuid(202)));
  const removed = must(removeOption(marked, uuid(200)));
  const body = saveProductRequestSchema.parse(buildSaveProductBody(removed, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual(body.options.map((option) => option.name), ["Talla"]);
  assert.deepEqual(body.deletedVariantIds, [uuid(5001), uuid(5003)]);
  assert.deepEqual([body.variants, body.newVariants], [[], []]);
});

test("a value whose variants have orders or stock cannot be marked, and the last option needs an active variant", () => {
  const draft = draftFromProduct(fullPolo({ "M / Azul": { hasOrders: true }, "S / Azul": { stock: 2 } }));
  const blocked = removeValue(draft, uuid(202));
  assert.deepEqual([blocked.success, blocked.error.code, blocked.error.blocked], [false, "VARIANT_HAS_ORDERS_OR_STOCK", 2]);

  const talla = optionSpec(1, "Talla", ["S"]);
  const single = draftFromProduct(savedProduct([talla], [{ values: ["S"], status: "inactive" }]));
  assert.equal(removeOption(single, talla.id).error.code, "LAST_OPTION_VARIANT_INACTIVE");
  const active = must(removeOption(draftFromProduct(savedProduct([talla], [{ values: ["S"], price: 33 }])), talla.id));
  const body = saveProductRequestSchema.parse(buildSaveProductBody(active, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual([body.options, body.variants, body.deletedVariantIds], [[], [], []]);
});

test("a draft from a product treats every status other than active as inactive", () => {
  const draft = draftFromProduct(fullPolo({ "S / Negro": { status: "archived" } }));
  assert.equal(rowOf(draft, "S / Negro").status, "inactive");
  assert.equal(variantCounter(draft).inactive, 1);
});

test("the photo list goes to the create body and the save body omits it when untouched", () => {
  const draft = newPolo();
  const meta = { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, currency: "PEN", hidden: false };
  assert.deepEqual(buildCreateProductBody(draft, { ...meta, photos: { kind: "untouched" } }).photoIds, []);
  assert.deepEqual(buildCreateProductBody(draft, { ...meta, photos: { kind: "set", photoIds: [uuid(900), uuid(901)] } }).photoIds, [uuid(900), uuid(901)]);
  const saved = draftFromProduct(fullPolo());
  const untouched = buildSaveProductBody(saved, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } });
  assert.equal("photoIds" in untouched, false);
  assert.deepEqual(buildSaveProductBody(saved, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "set", photoIds: [] }, savedPhotoIds: [], visibility: { kind: "unchanged" } }).photoIds, []);
});

test("builds the create body from the draft without the removed rows", () => {
  let draft = newPolo();
  draft = dropRow(draft, rowOf(draft, "S / Azul").ref);
  draft = setRow(draft, rowOf(draft, "L / Azul").ref, { salePrice: 42.9, sku: " L-A " });
  const body = createProductRequestSchema.parse(buildCreateProductBody(draft, { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "untouched" }, currency: "PEN", hidden: false }));
  assert.equal(body.variants.length, 5);
  assert.deepEqual(body.variants[4], { values: [uuid(103), uuid(202)], sku: "L-A", salePrice: 42.9, purchasePrice: 20, initialStock: 0 });
  assert.deepEqual(body.options.map((option) => option.valueForExistingVariants), [undefined, undefined]);

  const plain = createProductRequestSchema.parse(buildCreateProductBody(createDraft({ ...base, sku: "POLO" }), { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "untouched" }, currency: "PEN", hidden: false }));
  assert.deepEqual([plain.options, plain.variants], [[], [{ values: [], sku: "POLO", salePrice: 39.9, purchasePrice: 20, initialStock: 4 }]]);
});

const withManga = (customize = {}) => must(addOption(draftFromProduct(fullPolo(customize)), optionSpec(3, "Manga", ["Corta", "Larga"])));

test("changing the value for existing variants keeps saved variants and swaps which combinations are new", () => {
  const draft = withManga({ "S / Azul": { status: "inactive" } });
  const savedRefs = orderedRows(draft).filter((row) => row.id !== null).map((row) => [row.ref, row.id]);
  const edited = setRow(draft, rowOf(draft, "S / Negro / Corta").ref, { sku: "S-N" });
  const swapped = must(setValueForExistingVariants(edited, uuid(300), uuid(302)));
  assert.deepEqual(orderedRows(swapped).filter((row) => row.id !== null).map((row) => [row.ref, row.id]), savedRefs);
  assert.deepEqual(orderedRows(swapped).filter((row) => row.id !== null).map((row) => rowLabel(swapped, row)), ["S / Negro / Larga", "S / Azul / Larga", "M / Negro / Larga", "M / Azul / Larga"]);
  assert.equal(rowOf(swapped, "S / Negro / Larga").sku, "S-N");
  assert.equal(rowOf(swapped, "S / Azul / Corta").copiedFromInactive, true);
  assert.equal(swapped.options.length, 3);
  const body = saveProductRequestSchema.parse(buildSaveProductBody(swapped, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual([body.options[2].valueForExistingVariants, body.deletedVariantIds, body.newVariants.length], [uuid(302), [], 4]);
  assert.equal(setValueForExistingVariants(draft, uuid(100), uuid(101)).error.code, "OPTION_NOT_NEW");
  assert.equal(setValueForExistingVariants(draft, uuid(999), uuid(101)).error.code, "OPTION_NOT_FOUND");
  assert.equal(setValueForExistingVariants(draft, uuid(300), uuid(999)).error.code, "VALUE_NOT_FOUND");
});

test("a row removed before the value for existing variants changes is not removed afterwards in its place", () => {
  const draft = withManga();
  const marked = must(removeRow(draft, rowOf(draft, "S / Negro / Larga").ref));
  const swapped = must(setValueForExistingVariants(marked, uuid(300), uuid(302)));
  assert.deepEqual(swapped.rows.filter((row) => row.marked), []);
  const body = saveProductRequestSchema.parse(buildSaveProductBody(swapped, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual([body.deletedVariantIds, body.newVariants.length], [[], 4]);
});

test("a removal mark follows its combination when two new rows trade values", () => {
  const talla = optionSpec(1, "Talla", ["S", "M"]);
  const saved = savedProduct([talla], [{ values: ["S"] }, { values: ["M"] }]);
  let draft = must(addOption(draftFromProduct(saved), optionSpec(3, "Manga", ["Corta", "Larga"])));
  draft = must(addValue(draft, uuid(100), { id: uuid(199), name: "L" }));
  draft = must(removeRow(draft, rowOf(draft, "L / Corta").ref));
  const swapped = must(setValueForExistingVariants(draft, uuid(300), uuid(302)));
  assert.deepEqual(swapped.rows.filter((row) => removalOf(swapped, row) !== null).map((row) => rowLabel(swapped, row)), ["L / Corta"]);
  const body = saveProductRequestSchema.parse(buildSaveProductBody(swapped, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual([body.deletedVariantIds, body.newVariants.length], [[], 3]);
});

test("an id cannot be an option in the draft and a value in the input, or the other way round", () => {
  const draft = must(addOption(createDraft(base), optionSpec(1, "Talla", ["S", "M"])));
  assert.equal(addOption(draft, { id: uuid(101), name: "Color", values: [{ id: uuid(250), name: "Negro" }] }).error.code, "DUPLICATE_ID");
  assert.equal(addOption(draft, { id: uuid(200), name: "Color", values: [{ id: uuid(100), name: "Negro" }] }).error.code, "DUPLICATE_ID");
  assert.equal(addValue(draft, uuid(100), { id: uuid(100), name: "L" }).error.code, "DUPLICATE_ID");
});

test("the editor tells a missing option, value and row apart", () => {
  const draft = withManga();
  assert.equal(removeOption(draft, uuid(999)).error.code, "OPTION_NOT_FOUND");
  assert.equal(addValue(draft, uuid(999), { id: uuid(998), name: "X" }).error.code, "OPTION_NOT_FOUND");
  assert.equal(removeValue(draft, uuid(999)).error.code, "VALUE_NOT_FOUND");
  assert.equal(removeRow(draft, "missing").error.code, "ROW_NOT_FOUND");
});

test("an option cannot repeat an id inside its own input", () => {
  const draft = createDraft(base);
  const repeatedValue = { id: uuid(100), name: "Talla", values: [{ id: uuid(101), name: "S" }, { id: uuid(101), name: "M" }] };
  assert.equal(addOption(draft, repeatedValue).error.code, "DUPLICATE_ID");
  const optionAsValue = { id: uuid(100), name: "Talla", values: [{ id: uuid(100), name: "S" }] };
  assert.equal(addOption(draft, optionAsValue).error.code, "DUPLICATE_ID");
});

test("an option or value id already in the draft cannot be added again", () => {
  const draft = must(removeOption(withManga(), uuid(300)));
  assert.equal(addOption(draft, optionSpec(3, "Manga", ["Corta", "Larga"])).error.code, "DUPLICATE_ID");
  assert.equal(addValue(draft, uuid(100), { id: uuid(101), name: "Otra" }).error.code, "DUPLICATE_ID");
});

test("the value given to existing variants cannot be removed, so saved variants are never deleted through it", () => {
  const draft = withManga({ "M / Azul": { stock: 3 } });
  assert.equal(removeValue(draft, uuid(301)).error.code, "VALUE_FOR_EXISTING_VARIANTS");
  const swapped = must(setValueForExistingVariants(draft, uuid(300), uuid(302)));
  const marked = must(removeValue(swapped, uuid(301)));
  const body = saveProductRequestSchema.parse(buildSaveProductBody(marked, { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [], visibility: { kind: "unchanged" } }));
  assert.deepEqual([body.deletedVariantIds, body.newVariants.length, body.options[2].values.map((value) => value.name)], [[], 0, ["Larga"]]);
});

test("an option left without live values is not sent, and neither are its values in the new variants", () => {
  let draft = createDraft(base);
  draft = must(addOption(draft, optionSpec(1, "Talla", ["S", "M"])));
  draft = must(addOption(draft, optionSpec(2, "Color", ["Negro"])));
  draft = must(removeValue(draft, uuid(201)));
  const meta = { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "untouched" }, currency: "PEN", hidden: false };
  const body = buildCreateProductBody(draft, meta);
  assert.deepEqual(body.options.map((option) => option.name), ["Talla"]);
  assert.deepEqual(body.variants, []);
});

test("removing a saved row is refused and hidden selected rows ignore marked rows", () => {
  const saved = draftFromProduct(fullPolo());
  assert.equal(removeRow(saved, rowOf(saved, "S / Negro").ref).error.code, "SAVED_VARIANT");
  let draft = newPolo();
  const selected = toggleAll(draft, [], null);
  draft = dropRow(draft, rowOf(draft, "S / Negro").ref);
  assert.equal(hiddenSelectedCount(draft, selected, uuid(202)), 2);
  assert.equal(hiddenSelectedCount(draft, selected, uuid(201)), 3);
});

test("visibility toggled and toggled back is unchanged", () => {
  assert.deepEqual(visibilityToSave(false, false), { kind: "unchanged" });
  assert.deepEqual(visibilityToSave(false, true), { kind: "set", hidden: true });
  assert.deepEqual(visibilityToSave(true, false), { kind: "set", hidden: false });
  assert.deepEqual(visibilityToSave(true, true), { kind: "unchanged" });
});

test("the save body omits hidden when unchanged and sends it when set", () => {
  const saved = draftFromProduct(fullPolo());
  const meta = { structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" } };
  assert.equal("hidden" in buildSaveProductBody(saved, { ...meta, savedPhotoIds: [], visibility: { kind: "unchanged" } }), false);
  const hiding = saveProductRequestSchema.parse(buildSaveProductBody(saved, { ...meta, savedPhotoIds: [], visibility: { kind: "set", hidden: true } }));
  assert.equal(hiding.hidden, true);
  assert.equal(saveProductRequestSchema.parse(buildSaveProductBody(saved, { ...meta, savedPhotoIds: [], visibility: { kind: "set", hidden: false } })).hidden, false);
});

test("the create body always sends hidden", () => {
  const meta = { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "untouched" }, currency: "PEN" };
  assert.equal(createProductRequestSchema.parse(buildCreateProductBody(newPolo(), { ...meta, hidden: false })).hidden, false);
  assert.equal(createProductRequestSchema.parse(buildCreateProductBody(newPolo(), { ...meta, hidden: true })).hidden, true);
});

test("adopting a variant answer updates only that row's values and original", () => {
  const product = fullPolo();
  let draft = draftFromProduct(product);
  const [first, second] = draft.rows;
  draft = setRow(setRow(draft, first.ref, { salePrice: 50, stock: 3 }), second.ref, { salePrice: 60 });
  const answered = { ...product, variants: product.variants.map((variant, index) => index === 1 ? { ...variant, salePrice: money(45), stock: 7, sku: "X" } : variant) };
  const next = adoptVariant(draft, answered, second.id);
  const [a, b] = next.rows;
  assert.deepEqual([a.salePrice, a.stock, a.original.salePrice], [50, 3, 30]);
  assert.deepEqual([b.salePrice, b.stock, b.sku, b.original.salePrice, b.original.stock, b.original.sku], [45, 7, "X", 45, 7, "X"]);
  assert.equal(next.rows[2], draft.rows[2]);
});

test("removing a saved variant keeps the other rows' pending values", () => {
  const product = fullPolo();
  let draft = draftFromProduct(product);
  draft = setRow(draft, draft.rows[2].ref, { salePrice: 50 });
  const next = removeSavedVariant(draft, draft.rows[0].id);
  assert.equal(next.rows.length, 3);
  assert.equal(next.rows[1].salePrice, 50);
  assert.equal(next.options[0].values.length, 2);
});

test("removing the last variant of a value drops that saved value", () => {
  const { talla, color } = polo();
  const product = savedProduct([talla, color], [{ values: ["S", "Negro"] }, { values: ["M", "Negro"] }, { values: ["M", "Azul"] }]);
  const draft = draftFromProduct(product);
  const next = removeSavedVariant(draft, draft.rows[0].id);
  assert.deepEqual(next.options[0].values.map((value) => value.name), ["M"]);
});

// Volume prices
const tier = (minQuantity, unitPrice) => ({ minQuantity, unitPrice });
const tiered = { sku: null, salePrice: 10, purchasePrice: 5, stock: 0, volumePrices: [tier(10, 8)] };

test("combinations generated on create copy the base volume prices with the sale price", () => {
  let draft = must(addOption(createDraft(tiered), optionSpec(1, "Talla", ["S", "M", "L"])));
  assert.deepEqual(draft.rows.map((row) => row.volumePrices), [[tier(10, 8)], [tier(10, 8)], [tier(10, 8)]]);
  draft = must(addOption(draft, optionSpec(2, "Color", ["Negro", "Azul"])));
  assert.equal(draft.rows.length, 6);
  assert.ok(draft.rows.every((row) => row.volumePrices.length === 1 && row.volumePrices[0].unitPrice === 8));
  const body = buildCreateProductBody(draft, { id: uuid(9), name: "Polo", description: null, photos: { kind: "unchanged" }, currency: "PEN", hidden: false });
  assert.ok(body.variants.every((variant) => variant.volumePrices?.[0].unitPrice === 8));
  assert.equal(createProductRequestSchema.safeParse(body).success, true);
});

test("a combination created by adding a value copies the volume prices of the variant it takes its prices from", () => {
  const { talla, color } = polo();
  const product = savedProduct([talla, color], [
    { values: ["S", "Negro"], price: 10, tiers: [[10, 8]] }, { values: ["S", "Azul"], price: 12, tiers: [[5, 9], [20, 7]] },
    { values: ["M", "Negro"], price: 10, tiers: [[10, 8]] }, { values: ["M", "Azul"], price: 12, tiers: [[5, 9], [20, 7]] },
  ]);
  let draft = draftFromProduct(product);
  const xl = { id: uuid(777), name: "XL" };
  draft = must(addValue(draft, talla.id, xl));
  assert.deepEqual(rowOf(draft, "XL / Negro").volumePrices, [tier(10, 8)]);
  assert.deepEqual(rowOf(draft, "XL / Azul").volumePrices, [tier(5, 9), tier(20, 7)]);
  assert.equal(rowOf(draft, "XL / Azul").salePrice, 12);
  const body = buildSaveProductBody(draft, { name: "Polo", description: null, photos: { kind: "unchanged" }, structureVersion: 3, savedPhotoIds: [], visibility: visibilityToSave({ hidden: false }, false) });
  assert.deepEqual(body.newVariants.map((variant) => variant.volumePrices), [[tier(10, 8)], [tier(5, 9), tier(20, 7)]]);
});

test("Quitar opciones restores the volume prices typed before adding options", () => {
  const draft = must(addOption(createDraft(tiered), optionSpec(1, "Talla", ["S", "M"])));
  const back = clearOptions(setRow(draft, draft.rows[0].ref, { volumePrices: [] }));
  assert.deepEqual(back.base.volumePrices, [tier(10, 8)]);
  assert.equal(back.rows.length, 0);
});

test("existing variants keep their volume prices when an option is added, renamed or reordered", () => {
  const { talla } = polo();
  const product = savedProduct([talla], [{ values: ["S"], price: 10, tiers: [[10, 8]] }, { values: ["M"], price: 10, tiers: [[3, 9]] }]);
  let draft = draftFromProduct(product);
  draft = must(addOption(draft, optionSpec(5, "Color", ["Negro", "Azul"])));
  draft = renameOption(draft, talla.id, "Tamaño");
  draft = moveOption(draft, talla.id, 1);
  const saved = draft.rows.filter((row) => row.id !== null);
  assert.deepEqual(saved.map((row) => row.volumePrices), [[tier(10, 8)], [tier(3, 9)]]);
  assert.deepEqual(draft.rows.filter((row) => row.id === null).map((row) => row.volumePrices), [[tier(10, 8)], [tier(3, 9)]]);
});

test("the save request sends volumePrices only for rows whose tiers changed", () => {
  const product = fullPolo({ "S / Negro": { price: 10, tiers: [[10, 8]] }, "S / Azul": { price: 10, tiers: [[10, 8]] } });
  let draft = draftFromProduct(product);
  const meta = { name: "Polo", description: null, photos: { kind: "unchanged" }, structureVersion: 3, visibility: visibilityToSave({ hidden: false }, false) };
  assert.deepEqual(buildSaveProductBody(draft, meta).variants, []);
  const [first, second] = draft.rows;
  draft = setRow(draft, first.ref, { salePrice: 11 });
  draft = setRow(draft, second.ref, { volumePrices: [tier(10, 8), tier(50, 6)] });
  const body = buildSaveProductBody(draft, meta);
  assert.equal("volumePrices" in body.variants[0], false);
  assert.deepEqual(body.variants[1].volumePrices, [tier(10, 8), tier(50, 6)]);
  draft = setRow(draft, second.ref, { volumePrices: [] });
  assert.deepEqual(buildSaveProductBody(draft, meta).variants[0].volumePrices, undefined);
  assert.deepEqual(buildSaveProductBody(draft, meta).variants[1].volumePrices, []);
  assert.equal(saveProductRequestSchema.safeParse(buildSaveProductBody(draft, meta)).success, true);
});

test("adopting a variant answer keeps the answered tiers as original", () => {
  const product = fullPolo({ "S / Negro": { price: 10, tiers: [[10, 8]] } });
  let draft = draftFromProduct(product);
  draft = setRow(draft, draft.rows[0].ref, { volumePrices: [tier(10, 7)] });
  const answered = { ...product, variants: product.variants.map((variant, index) => index === 0 ? { ...variant, volumePrices: [tier(10, 7)].map((entry) => ({ minQuantity: entry.minQuantity, unitPrice: money(entry.unitPrice) })) } : variant) };
  const next = adoptVariant(draft, answered, draft.rows[0].id);
  assert.deepEqual(next.rows[0].original.volumePrices, [tier(10, 7)]);
  assert.deepEqual(buildSaveProductBody(next, { name: "P", description: null, photos: { kind: "unchanged" }, structureVersion: 3, savedPhotoIds: [], visibility: visibilityToSave({ hidden: false }, false) }).variants, []);
});

test("salePriceConflicts lists the rows whose pending sale price is not above their first tier", () => {
  let draft = must(addOption(createDraft(tiered), optionSpec(1, "Talla", ["S", "M", "L"])));
  draft = setRow(draft, draft.rows[0].ref, { salePrice: 8 });
  draft = setRow(draft, draft.rows[1].ref, { salePrice: 7 });
  draft = dropRow(draft, draft.rows[1].ref);
  assert.deepEqual(salePriceConflicts(draft).map((row) => row.ref), [draft.rows[0].ref]);
  assert.deepEqual(salePriceConflicts(createDraft({ ...tiered, salePrice: 8 })), []);
});

const photo = (n) => uuid(900 + n);
const saveMeta = (extra = {}) => ({ structureVersion: 3, name: "Polo", description: null, photos: { kind: "untouched" }, savedPhotoIds: [photo(1), photo(2), photo(3)], visibility: { kind: "unchanged" }, ...extra });
const photoPolo = (customize = {}) => draftFromProduct(fullPolo({ ...customize }));
const setPhoto = (draft, label, photoId) => setRow(draft, rowOf(draft, label).ref, { photoId });
const sentVariants = (draft, meta) => saveProductRequestSchema.parse(buildSaveProductBody(draft, meta)).variants;

test("loads each variant's chosen photo as the row's pending and original choice", () => {
  const draft = photoPolo({ "S / Negro": { photoId: photo(2) } });
  const row = rowOf(draft, "S / Negro");
  assert.equal(row.photoId, photo(2));
  assert.equal(row.original.photoId, photo(2));
  assert.equal(rowOf(draft, "S / Azul").photoId, null);
  assert.equal(rowOf(draft, "S / Azul").original.photoId, null);
});

test("sends photoId only for saved rows whose choice changed", () => {
  let draft = photoPolo({ "S / Azul": { photoId: photo(1) } });
  assert.deepEqual(sentVariants(draft, saveMeta()), []);
  draft = setPhoto(draft, "S / Negro", photo(2));
  draft = setPhoto(draft, "S / Azul", null);
  const sent = sentVariants(draft, saveMeta());
  assert.deepEqual(sent.map((variant) => [variant.id, variant.photoId]), [[rowOf(draft, "S / Azul").id, null], [rowOf(draft, "S / Negro").id, photo(2)]].sort((a, b) => sent.findIndex((v) => v.id === a[0]) - sent.findIndex((v) => v.id === b[0])));
  assert.equal(sent.every((variant) => "photoId" in variant), true);
});

test("sends photoId null for a row whose newly chosen photo the same save removes", () => {
  let draft = photoPolo({ "S / Negro": { photoId: photo(1) } });
  draft = setPhoto(draft, "S / Negro", photo(2));
  const sent = sentVariants(draft, saveMeta({ photos: { kind: "set", photoIds: [photo(1), photo(3)] } }));
  assert.deepEqual(sent.map((variant) => variant.photoId), [null]);
});

test("does not send a saved row whose unchanged saved photo the same save removes", () => {
  const draft = photoPolo({ "S / Negro": { photoId: photo(2) } });
  assert.deepEqual(sentVariants(draft, saveMeta({ photos: { kind: "set", photoIds: [photo(1), photo(3)] } })), []);
});

test("does not send a row whose new choice was removed in the form and that had no saved photo", () => {
  const draft = setPhoto(photoPolo(), "S / Negro", photo(2));
  assert.deepEqual(sentVariants(draft, saveMeta({ photos: { kind: "set", photoIds: [photo(1)] } })), []);
  const created = createProductRequestSchema.parse(buildCreateProductBody(setPhoto(newPolo(), "S / Negro", photo(2)), { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "set", photoIds: [photo(1)] }, currency: "PEN", hidden: false }));
  assert.equal(created.variants.every((variant) => !("photoId" in variant)), true);
});

test("derives the kept photos from the sent photo list, else from the saved photo ids", () => {
  const draft = setPhoto(photoPolo(), "S / Negro", photo(2));
  assert.equal(sentVariants(draft, saveMeta({ savedPhotoIds: [photo(2)] }))[0].photoId, photo(2));
  assert.deepEqual(sentVariants(draft, saveMeta({ savedPhotoIds: [photo(1)] })), []);
  assert.equal(sentVariants(draft, saveMeta({ photos: { kind: "set", photoIds: [photo(2)] }, savedPhotoIds: [photo(1)] }))[0].photoId, photo(2));
  const created = createProductRequestSchema.parse(buildCreateProductBody(setPhoto(newPolo(), "S / Negro", photo(2)), { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photos: { kind: "set", photoIds: [photo(1), photo(2)] }, currency: "PEN", hidden: false }));
  assert.deepEqual(created.variants.filter((variant) => variant.photoId).map((variant) => variant.photoId), [photo(2)]);
});

test("never copies a chosen photo into generated combinations", () => {
  let draft = photoPolo({ "S / Negro": { photoId: photo(1) }, "S / Azul": { photoId: photo(1) }, "M / Negro": { photoId: photo(1) }, "M / Azul": { photoId: photo(1) } });
  draft = must(addValue(draft, draft.options[0].id, { id: uuid(777), name: "L" }));
  draft = must(addOption(draft, optionSpec(3, "Manga", ["Corta", "Larga"])));
  assert.equal(draft.rows.filter((row) => row.id === null).every((row) => row.photoId === null && row.original === null), true);
  const copied = photoPolo({ "S / Negro": { photoId: photo(1), status: "inactive" } });
  const next = must(addValue(copied, copied.options[1].id, { id: uuid(778), name: "Rojo" }));
  assert.equal(next.rows.filter((row) => row.id === null).every((row) => row.photoId === null), true);
});

test("keeps a pending chosen photo when a variant modal answer is adopted", () => {
  let draft = photoPolo({ "S / Negro": { photoId: photo(1) } });
  draft = setPhoto(draft, "S / Negro", photo(2));
  draft = setPhoto(draft, "S / Azul", photo(3));
  const answered = fullPolo({ "S / Negro": { photoId: photo(1), price: 50 }, "S / Azul": { price: 30 } });
  const next = adoptVariant(draft, answered, rowOf(draft, "S / Negro").id);
  const negro = rowOf(next, "S / Negro");
  assert.deepEqual([negro.photoId, negro.original.photoId, negro.salePrice], [photo(2), photo(1), 50]);
  assert.equal(rowOf(next, "S / Azul").photoId, photo(3));
});

test("choosing a photo and then the original one again leaves the draft unchanged", () => {
  const draft = photoPolo({ "S / Negro": { photoId: photo(1) } });
  const changed = setPhoto(setPhoto(draft, "S / Negro", photo(2)), "S / Negro", photo(1));
  assert.deepEqual(changed, draft);
  assert.deepEqual(sentVariants(changed, saveMeta()), []);
  const bulk = applyBulk(draft, [rowOf(draft, "S / Azul").ref], { photoId: photo(3) });
  assert.equal(rowOf(bulk.draft, "S / Azul").photoId, photo(3));
});

test("adopting a modal answer keeps a saved row's null photo even when another device chose one", () => {
  const draft = photoPolo();
  const answered = fullPolo({ "S / Negro": { photoId: photo(1), price: 50 } });
  const next = adoptVariant(draft, answered, rowOf(draft, "S / Negro").id);
  const negro = rowOf(next, "S / Negro");
  assert.deepEqual([negro.photoId, negro.original.photoId, negro.salePrice], [null, null, 50]);
  assert.deepEqual(sentVariants(next, saveMeta({ savedPhotoIds: [photo(1), photo(2), photo(3)] })), []);
});
