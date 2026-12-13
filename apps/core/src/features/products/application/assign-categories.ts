import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { categoryLimits, normalizeCategoryName, type Category, type CategoryDraft, type CategoryId, type CategoryName, type NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ValidationIssue } from "@core/src/features/products/domain/errors";
import type { NewCategory } from "@core/src/features/products/application/create-category";
import type { ProductReadError } from "@core/src/features/products/application/repository";

/** What one statement answers about the categories a draft mentions: the ones that exist (locked against a concurrent delete) and how many the company has. */
export type CategoriesForAssignment = Readonly<{
  byId: ReadonlyMap<CategoryId, Category>;
  byNormalizedName: ReadonlyMap<NormalizedCategoryName, Category>;
  companyCount: number;
}>;

export type AssignCategoriesDependencies = Readonly<{
  /** One statement: `FOR KEY SHARE` on the matching rows and the company's category count, even when none matches. */
  findCategoriesForAssignment: (ids: readonly CategoryId[], normalizedNames: readonly NormalizedCategoryName[]) => Promise<Result<CategoriesForAssignment, ProductReadError>>;
  /** One `INSERT … ON CONFLICT DO NOTHING RETURNING`; a name that conflicted answers the category that already holds it. */
  insertCategories: (categories: readonly NewCategory[]) => Promise<Result<readonly Category[], ProductReadError>>;
  newId: () => string;
  clock: () => Date;
}>;

type PlannedEntry = Readonly<{ kind: "id"; id: CategoryId }> | Readonly<{ kind: "new"; name: CategoryName; normalizedName: NormalizedCategoryName }>;
/** The resolved list in position order; new names are not written yet. */
export type CategoryPlan = Readonly<{ entries: readonly PlannedEntry[]; newCount: number }>;
export type CategoryPlanResult = Readonly<{ plan: CategoryPlan; issues: readonly [] }> | Readonly<{ plan: null; issues: readonly ValidationIssue[] }>;
export type ResolvedCategories = Readonly<{ categoryIds: readonly CategoryId[]; created: number }>;

const issue = (reason: "TOO_MANY_CATEGORIES" | "CATEGORY_LIMIT_REACHED", maximum: number): ValidationIssue =>
  ({ scope: "product", field: "categories", reason, maximum, message: reason === "TOO_MANY_CATEGORIES" ? "Too many categories" : "Category limit reached" });

/**
 * Resolves a draft against the company's categories without writing: an id that does not exist is skipped, a name that matches a category resolves to it,
 * repeats keep their first position. Its issues join the other issues of the save, so nothing is written when any exists.
 */
export async function planCategoryDraft(draft: CategoryDraft, deps: Pick<AssignCategoriesDependencies, "findCategoriesForAssignment">): Promise<Result<CategoryPlanResult, ProductReadError>> {
  const issues: ValidationIssue[] = [];
  const named = draft.flatMap((entry, index) => entry.kind === "named" ? [{ name: entry.name, normalizedName: normalizeCategoryName(entry.name), index }] : []);
  draft.forEach((entry, index) => {
    if (entry.kind === "invalid") issues.push({ scope: "product", field: "categories", index, reason: entry.reason, ...entry.reason === "TOO_LONG" ? { maxLength: categoryLimits.nameLength } : {}, message: "Invalid category name" } as ValidationIssue);
  });
  const ids = draft.flatMap((entry) => entry.kind === "existing" ? [entry.id] : []);
  const found = await deps.findCategoriesForAssignment(ids, named.map((entry) => entry.normalizedName));
  if (!found.success) return found;
  const entries: PlannedEntry[] = [];
  const seen = new Set<string>();
  const add = (key: string, entry: PlannedEntry) => { if (!seen.has(key)) { seen.add(key); entries.push(entry); } };
  for (const entry of draft) {
    if (entry.kind === "existing") {
      if (found.data.byId.has(entry.id)) add(`id:${entry.id}`, { kind: "id", id: entry.id });
    } else if (entry.kind === "named") {
      const normalizedName = normalizeCategoryName(entry.name);
      const existing = found.data.byNormalizedName.get(normalizedName);
      if (existing) add(`id:${existing.id}`, { kind: "id", id: existing.id });
      else add(`name:${normalizedName}`, { kind: "new", name: entry.name, normalizedName });
    }
  }
  const newCount = entries.filter((entry) => entry.kind === "new").length;
  if (entries.length > categoryLimits.perProduct) issues.push(issue("TOO_MANY_CATEGORIES", categoryLimits.perProduct));
  if (found.data.companyCount + newCount > categoryLimits.perCompany) issues.push(issue("CATEGORY_LIMIT_REACHED", categoryLimits.perCompany));
  return ok(issues.length ? { plan: null, issues } : { plan: { entries, newCount }, issues: [] });
}

/** Writes the names the plan creates (or reuses what a concurrent save created first) and answers the ids in position order. */
export async function applyCategoryPlan(plan: CategoryPlan, deps: Pick<AssignCategoriesDependencies, "insertCategories" | "newId" | "clock">): Promise<Result<ResolvedCategories, ProductReadError>> {
  const fresh = plan.entries.flatMap((entry) => entry.kind === "new" ? [{ id: deps.newId() as CategoryId, name: entry.name, normalizedName: entry.normalizedName, now: deps.clock() }] : []);
  const inserted = await deps.insertCategories(fresh);
  if (!inserted.success) return inserted;
  const byName = new Map(inserted.data.map((category) => [normalizeCategoryName(category.name), category.id] as const));
  const created = new Set(fresh.map((category) => category.id));
  const categoryIds: CategoryId[] = [];
  for (const entry of plan.entries) {
    const id = entry.kind === "id" ? entry.id : byName.get(entry.normalizedName);
    if (id !== undefined && !categoryIds.includes(id)) categoryIds.push(id);
  }
  return ok({ categoryIds, created: inserted.data.filter((category) => created.has(category.id)).length });
}

/** The two steps for callers that have no other issue to wait for. */
export async function resolveCategoryDraft(draft: CategoryDraft, deps: AssignCategoriesDependencies): Promise<Result<Readonly<{ issues: readonly ValidationIssue[]; resolved: ResolvedCategories | null }>, ProductReadError>> {
  const planned = await planCategoryDraft(draft, deps);
  if (!planned.success) return planned;
  if (!planned.data.plan) return ok({ issues: planned.data.issues, resolved: null });
  const applied = await applyCategoryPlan(planned.data.plan, deps);
  return applied.success ? ok({ issues: [], resolved: applied.data }) : applied;
}
