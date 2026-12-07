import { z } from "zod";
import { maxCatalogPages, parseCatalogSearch, type CatalogSearch } from "@core/src/features/catalog/domain/catalog";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";

export const catalogProductPathSchema = z.object({ productId: z.uuid().transform((value) => value as ProductId) });

/** Malformed query values fall back to the first page without search instead of failing the page; a page past the cap clamps to it. */
export type CatalogCategoryQuery = Readonly<{ kind: "none" }> | Readonly<{ kind: "invalid" }> | Readonly<{ kind: "id"; id: CategoryId }>;

const categoryIdSchema = z.uuid().transform((value) => value as CategoryId);

/** `categoria` is a category id; `vista=todos` asks for every product (any other `vista` is ignored); anything else that is present is `invalid`, which the loader answers by dropping it. */
export function parseCatalogQuery(params: URLSearchParams): Readonly<{ q: string; search: CatalogSearch | null; page: number; category: CatalogCategoryQuery; all: boolean }> {
  const q = params.get("q") ?? "";
  const search = parseCatalogSearch(q);
  const page = z.coerce.number().int().min(1).safeParse(params.get("page") ?? undefined);
  const rawCategory = params.get("categoria");
  const category = rawCategory === null ? { kind: "none" as const } : categoryIdSchema.safeParse(rawCategory);
  return { q: q.trim(), search: search.success ? search.data : null, page: page.success ? Math.min(page.data, maxCatalogPages) : 1, all: params.get("vista") === "todos",
    category: "kind" in category ? category : category.success ? { kind: "id", id: category.data } : { kind: "invalid" } };
}

/** The address of a catalog page: `/?categoria=<id>&q=<text>&vista=todos&page=<n>`, without the parts that are not set (page 1 carries no `page`); a search or a category drops `vista`. */
export function catalogAddress({ q, categoryId, page, all = false }: Readonly<{ q: string; categoryId: CategoryId | null; page: number; all?: boolean }>): string {
  const params = new URLSearchParams({ ...(categoryId ? { categoria: categoryId } : {}), ...(q ? { q } : {}), ...(all && !categoryId && !q ? { vista: "todos" } : {}), ...(page > 1 ? { page: String(page) } : {}) });
  return params.size ? `/?${params}` : "/";
}
