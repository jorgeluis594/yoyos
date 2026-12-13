import { expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createCategory, type CreateCategoryDependencies } from "@core/src/features/products/application/create-category";
import { access, stored, transaction, type StoredCategory } from "@core/src/features/products/application/category-fakes";
import { categoryLimits, normalizeCategoryName } from "@core/src/features/products/domain/category";

function fake(existing: StoredCategory[] = [], overrides: Partial<CreateCategoryDependencies> = {}) {
  const rows = [...existing];
  const deps: CreateCategoryDependencies = {
    transaction,
    findByNormalizedName: async (normalized) => { const row = rows.find((other) => other.normalizedName === normalized); return ok(row ? { id: row.id, name: row.name } : null); },
    countCategories: async () => ok(rows.length),
    insertCategory: async (row) => {
      if (rows.some((other) => other.normalizedName === row.normalizedName)) return ok(null);
      rows.push(row);
      return ok({ id: row.id, name: row.name });
    },
    newId: () => "22222222-2222-4222-8222-222222222222" as never,
    clock: () => new Date("2026-12-04T10:00:00Z"),
    ...overrides,
  };
  return { rows, deps };
}

test("creating a name that matches an existing category returns it as existing and creates nothing", async () => {
  const { rows, deps } = fake([stored("a", "Polos", "polos")]);
  const result = await createCategory({ name: "pólos " }, access, deps);
  expect(result).toEqual({ success: true, data: { kind: "existing", category: { id: "a", name: "Polos" } } });
  expect(rows).toHaveLength(1);
});

test("creates a new category with the cleaned name", async () => {
  const { rows, deps } = fake();
  const result = await createCategory({ name: "  Gorras   de lana " }, access, deps);
  expect(result).toEqual({ success: true, data: { kind: "created", category: { id: "22222222-2222-4222-8222-222222222222", name: "Gorras de lana" } } });
  expect(rows[0]?.normalizedName).toBe(normalizeCategoryName("gorras de lana"));
});

test("creating at the company limit is rejected unless the name already exists", async () => {
  const full = Array.from({ length: categoryLimits.perCompany }, (_, index) => stored(`id-${index}`, `Cat ${index}`, `cat ${index}`));
  const { deps } = fake(full);
  expect(await createCategory({ name: "Nueva" }, access, deps)).toMatchObject({ success: false, error: { code: "CATEGORY_LIMIT_REACHED", maximum: 100 } });
  expect(await createCategory({ name: "CAT 5" }, access, deps)).toMatchObject({ success: true, data: { kind: "existing" } });
});

test("rejects an empty name and a name over 40 characters", async () => {
  const { deps } = fake();
  expect(await createCategory({ name: "   " }, access, deps)).toMatchObject({ success: false, error: { code: "INVALID_CATEGORY_NAME", reason: "REQUIRED" } });
  expect(await createCategory({ name: "x".repeat(41) }, access, deps)).toMatchObject({ success: false, error: { code: "INVALID_CATEGORY_NAME", reason: "TOO_LONG" } });
});

test("a conflict on insert reads the winner again and answers it as existing", async () => {
  const winner = stored("w", "Polos", "polos");
  let reads = 0;
  const { deps } = fake([], {
    findByNormalizedName: async () => ok(reads++ === 0 ? null : { id: winner.id, name: winner.name }),
    insertCategory: async () => ok(null),
  });
  expect(await createCategory({ name: "polos" }, access, deps)).toEqual({ success: true, data: { kind: "existing", category: { id: "w", name: "Polos" } } });
});

test("passes a persistence failure through", async () => {
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  const { deps } = fake([], { countCategories: async () => err(failure) });
  expect(await createCategory({ name: "Polos" }, access, deps)).toEqual({ success: false, error: failure });
});

