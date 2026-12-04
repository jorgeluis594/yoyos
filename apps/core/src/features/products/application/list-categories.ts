import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CategoryWithCount } from "@core/src/features/products/domain/category";
import type { ProductReadError } from "@core/src/features/products/application/repository";

export type ListCategoriesDependencies = Readonly<{
  readCategories: () => Promise<Result<readonly CategoryWithCount[], ProductReadError>>;
}>;

/** Every category of the company A–Z, each with the number of products it holds (hidden and inactive included). */
export async function listCategories(deps: ListCategoriesDependencies): Promise<Result<readonly CategoryWithCount[], ProductReadError>> {
  const read = await deps.readCategories();
  if (!read.success) return read;
  return ok([...read.data].sort((a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" })));
}
