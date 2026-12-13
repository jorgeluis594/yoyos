import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { normalizeCategoryName, type Category, type CategoryDraft, type CategoryId, type CategoryName } from "@core/src/features/products/domain/category";
import { resolveCategoryDraft, type AssignCategoriesDependencies } from "@core/src/features/products/application/assign-categories";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as CategoryId;
const cat = (n: number, name: string): Category => ({ id: id(n), name: name as CategoryName });
const named = (name: string) => ({ kind: "named", name: name as CategoryName }) as const;
const existing = (n: number) => ({ kind: "existing", id: id(n) }) as const;

function deps(stored: readonly Category[], extra: Partial<AssignCategoriesDependencies> = {}, inserts: string[][] = []): AssignCategoriesDependencies {
  let next = 100;
  return {
    findCategoriesForAssignment: async (ids, names) => ok({
      byId: new Map(stored.filter((category) => ids.includes(category.id)).map((category) => [category.id, category])),
      byNormalizedName: new Map(stored.filter((category) => names.includes(normalizeCategoryName(category.name))).map((category) => [normalizeCategoryName(category.name), category])),
      companyCount: stored.length,
    }),
    insertCategories: async (rows) => { inserts.push(rows.map((row) => row.name)); return ok(rows.map((row) => ({ id: row.id, name: row.name }))); },
    newId: () => id(next++), clock: () => new Date(), ...extra,
  };
}

test("resolving a draft reuses an existing category for a new name and keeps the first position of repeats", async () => {
  const inserts: string[][] = [];
  const draft: CategoryDraft = [named("polos"), existing(2), named("Liquidación"), existing(1), named("liquidacion")];
  const result = await resolveCategoryDraft(draft, deps([cat(1, "Polos"), cat(2, "Casacas")], {}, inserts));
  expect(result.success && result.data.resolved).toEqual({ categoryIds: [id(1), id(2), id(100)], created: 1 });
  expect(inserts).toEqual([["Liquidación"]]);
});

test("resolving a draft skips an id that does not exist for the company", async () => {
  const result = await resolveCategoryDraft([existing(9), existing(1)], deps([cat(1, "Polos")]));
  expect(result.success && result.data).toEqual({ issues: [], resolved: { categoryIds: [id(1)], created: 0 } });
});

test("category issues are returned together and nothing is written", async () => {
  const inserts: string[][] = [];
  const draft: CategoryDraft = [...Array.from({ length: 11 }, (_, n) => named(`Nueva ${n}`)), { kind: "invalid", reason: "TOO_LONG" }];
  const result = await resolveCategoryDraft(draft, deps(Array.from({ length: 95 }, (_, n) => cat(n + 1, `C${n}`)), {}, inserts));
  expect(result.success && result.data.resolved).toBeNull();
  expect(result.success && result.data.issues.map((entry) => entry.reason)).toEqual(["TOO_LONG", "TOO_MANY_CATEGORIES", "CATEGORY_LIMIT_REACHED"]);
  expect(inserts).toEqual([]);
});

test("a name another save created first resolves to that category", async () => {
  const winner = cat(7, "Polos");
  const result = await resolveCategoryDraft([named("Polos")], deps([], { insertCategories: async () => ok([winner]) }));
  expect(result.success && result.data.resolved).toEqual({ categoryIds: [id(7)], created: 0 });
});
