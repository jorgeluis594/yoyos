import { z } from "zod";
import { maxCatalogPages, parseCatalogSearch, type CatalogSearch } from "@core/src/features/catalog/domain/catalog";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ProductId } from "@core/src/features/products/domain/product";

export const catalogProductPathSchema = z.object({ productId: z.uuid().transform((value) => value as ProductId) });

/** Malformed query values fall back to the first page without search instead of failing the page; a page past the cap clamps to it. */
export type CatalogCategoryQuery = Readonly<{ kind: "none" }> | Readonly<{ kind: "invalid" }> | Readonly<{ kind: "id"; id: CategoryId }>;

const categoryIdSchema = z.uuid().transform((value) => value as CategoryId);

/** `categoria` is a category id; anything else that is present is `invalid`, which the loader answers by dropping it. `vista` and every other parameter are ignored. */
export function parseCatalogQuery(params: URLSearchParams): Readonly<{ q: string; search: CatalogSearch | null; page: number; category: CatalogCategoryQuery }> {
  const q = params.get("q") ?? "";
  const search = parseCatalogSearch(q);
  const page = z.coerce.number().int().min(1).safeParse(params.get("page") ?? undefined);
  const rawCategory = params.get("categoria");
  const category = rawCategory === null ? { kind: "none" as const } : categoryIdSchema.safeParse(rawCategory);
  return { q: q.trim(), search: search.success ? search.data : null, page: page.success ? Math.min(page.data, maxCatalogPages) : 1,
    category: "kind" in category ? category : category.success ? { kind: "id", id: category.data } : { kind: "invalid" } };
}

/** The address of the listing: `/productos?categoria=<id>&q=<text>&page=<n>`, without the parts that are not set (page 1 carries no `page`). The only writer of listing addresses. */
export function catalogAddress({ q, categoryId, page }: Readonly<{ q: string; categoryId: CategoryId | null; page: number }>): string {
  const params = new URLSearchParams({ ...(categoryId ? { categoria: categoryId } : {}), ...(q ? { q } : {}), ...(page > 1 ? { page: String(page) } : {}) });
  return params.size ? `/productos?${params}` : "/productos";
}

const listingParameters = new Set(["q", "categoria", "page"]);

/** The listing address an old `/?q=…` link goes to: exactly the `q`, `categoria` and `page` parameters, raw values and original order (the listing cleans them); null when none is present. */
export function legacyListingAddress(params: URLSearchParams): string | null {
  const kept = new URLSearchParams([...params].filter(([name]) => listingParameters.has(name)));
  return kept.size ? `/productos?${kept}` : null;
}
