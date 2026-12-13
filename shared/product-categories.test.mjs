import assert from "node:assert/strict";
import { test } from "node:test";
import { categoriesChanged, categoriesToSend, categoryLimits, chipsOf, cleanCategoryName, normalizeCategoryName, searchCategories } from "./product-categories.ts";

const polos = { id: "c1", name: "Polos" }, casacas = { id: "c2", name: "Casacas" }, polerones = { id: "c3", name: "Polerones" };

test("name cleanup trims, collapses spaces and ignores case and accents for comparison", () => {
  assert.equal(cleanCategoryName("  Polos   de  verano "), "Polos de verano");
  assert.equal(normalizeCategoryName(" PÓLOS  "), "polos");
  assert.deepEqual(categoryLimits, { nameLength: 40, perProduct: 10, perCompany: 100 });
});

test("typing «pol» with «Polos» lists «Polos» first and the create option last", () => {
  assert.deepEqual(searchCategories("pol", [], [polos, casacas, polerones]), { kind: "options", limit: false, options: [
    { kind: "existing", id: "c3", name: "Polerones" }, { kind: "existing", id: "c1", name: "Polos" }, { kind: "create", name: "pol" }] });
});

test("typing «polos» with «Polos» offers only «Polos» and no create option", () => {
  assert.deepEqual(searchCategories(" PÓLOS ", [], [polos]), { kind: "options", limit: false, options: [{ kind: "existing", id: "c1", name: "Polos" }] });
});

test("with no match the create option is the only one", () => {
  assert.deepEqual(searchCategories("Liquidación", [], [polos]), { kind: "options", limit: false, options: [{ kind: "create", name: "Liquidación" }] });
});

test("a name already on the product answers assigned", () => {
  assert.deepEqual(searchCategories("polos", [{ id: "c1", name: "Polos" }], [polos]), { kind: "assigned" });
  assert.deepEqual(searchCategories("polos", [{ id: null, name: "Polos" }], []), { kind: "assigned" });
  const found = searchCategories("pol", [{ id: "c1", name: "Polos" }], [polos, polerones]);
  assert.equal(found.kind, "options");
  assert.deepEqual(found.options.map((option) => option.kind === "existing" ? option.id : "create"), ["c3", "create"]);
});

test("a name over 40 characters and an empty text offer nothing; at 100 categories a new name cannot be created", () => {
  assert.deepEqual(searchCategories("x".repeat(41), [], []), { kind: "invalid", reason: "TOO_LONG" });
  assert.deepEqual(searchCategories("   ", [], []), { kind: "browse", options: [] });
  const many = Array.from({ length: 100 }, (_, n) => ({ id: `k${n}`, name: `Cat ${n}` }));
  assert.deepEqual(searchCategories("nueva", [], many), { kind: "options", options: [], limit: true });
  const exact = searchCategories("cat 7", [], many);
  assert.equal(exact.limit, false);
  assert.ok(exact.options.some((option) => option.kind === "existing" && option.id === "k7"));
});

test("an empty text browses the categories the product lacks, A–Z", () => {
  assert.deepEqual(searchCategories("", [{ id: "c1", name: "Polos" }], [polos, polerones, casacas]), { kind: "browse", options: [
    { kind: "existing", id: "c2", name: "Casacas" }, { kind: "existing", id: "c3", name: "Polerones" }] });
});

test("categoriesToSend omits the list when the chips equal the stored ones and sends the whole list when one is a new name", () => {
  const stored = [{ id: "c1" }, { id: "c2" }];
  assert.equal(categoriesToSend(stored, [{ id: "c1", name: "Polos" }, { id: "c2", name: "Casacas" }]), undefined);
  assert.deepEqual(categoriesToSend(stored, [{ id: "c2", name: "Casacas" }, { id: "c1", name: "Polos" }]), [{ id: "c2" }, { id: "c1" }]);
  assert.deepEqual(categoriesToSend(stored, [{ id: "c1", name: "Polos" }]), [{ id: "c1" }]);
  assert.deepEqual(categoriesToSend(stored, [{ id: "c1", name: "Polos" }, { id: "c2", name: "Casacas" }, { id: null, name: "Nueva" }]), [{ id: "c1" }, { id: "c2" }, { name: "Nueva" }]);
  assert.deepEqual(categoriesToSend([], [{ id: null, name: "Nueva" }]), [{ name: "Nueva" }]);
  assert.equal(categoriesToSend([], []), undefined);
  assert.equal(categoriesChanged(stored, [{ id: "c1", name: "Polos" }, { id: null, name: "x" }]), true);
  assert.deepEqual(chipsOf([polos]), [{ id: "c1", name: "Polos" }]);
});

test("an exact match comes first even when another name sorts before it", () => {
  const mini = { id: "c9", name: "Mini polos" };
  assert.deepEqual(searchCategories("polos", [], [mini, polos]), { kind: "options", limit: false, options: [{ kind: "existing", id: "c1", name: "Polos" }, { kind: "existing", id: "c9", name: "Mini polos" }] });
});
