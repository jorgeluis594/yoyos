# Product categories: technical design

**Status:** design closed, pending implementation (approved by the architecture review gate in round 2, 2026-12-04; its answers are in [Questions decided by the review gate](#questions-decided-by-the-review-gate) and are confirmed by the founder in the final pull request). Based on [categorias-producto.md](categorias-producto.md) (product definition, closed) and the approved mockups in [categorias-producto/README.md](categorias-producto/README.md). Base: branch `jorgeluis594/categorias-de-producto-varias-por-produc` at `05fbfb85`.

## 1. Technical goal

Core stores flat, company-owned product categories and an ordered assignment of up to 10 categories per product. The web product form creates and assigns categories inside the product save transaction. A new web screen creates, renames and deletes them. The panel product list shows and filters them. The public catalog index reads category counts and filters by one category with at most one extra statement per page. The catalog product page shows the main category. The MCP products module filters by category, shows each product's categories and lists the store's categories. The mobile app and every response contract it parses stay as they are.

```text
ProductCategory (companyId, id, name, normalizedName)
        │ 1
        │ n
ProductCategoryAssignment (companyId, productId, categoryId, position 0..9)
        │ n
        │ 1
Product (companyId, id, …)

web form ──save──▶ productEditing.save / create ──▶ assignment replace (same transaction)
Productos › Categorías ──▶ productCategories.create / rename / delete / list
catalog index ──▶ products.listCatalogCategories (1 statement) + products.listForCatalog (category filter)
catalog product ──▶ products.findForCatalog (+ main category)
MCP ──▶ products.searchForAssistant (categoria) · findForAssistant · listCategoriesForAssistant
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core only: web panel, public catalog and MCP. `apps/mobile` is not changed (founder). |
| Tables | Two new tenant tables: `ProductCategory` and `ProductCategoryAssignment`. No column on `Product`. |
| Uniqueness | A stored `normalizedName` column with a unique index on `(companyId, normalizedName)`. Normalization is a pure TypeScript function: trim, collapse inner whitespace, Unicode NFD, drop combining marks, lowercase. No expression index (see [7.3](#73-normalized-name)). |
| Duplicate create | `INSERT … ON CONFLICT ("companyId", "normalizedName") DO NOTHING RETURNING`, then a read of the existing row. Two tabs creating the same name end with one category and both get it. |
| Limits | 1–40 characters per name, 10 categories per product, 100 per company. Initial values, adjustable: constants in `features/products/domain/category.ts`, not environment variables, because the web bundle validates with them too. |
| Company limit under concurrency | Checked by a count inside the write transaction, without a lock. Two simultaneous creates at 99 can end at 101. Accepted as a rare concurrent case (product rule «Rare concurrent cases»). |
| Main category | The assignment with the lowest `position`. Deleting a category leaves a gap; the next one becomes main without renumbering. A product save renumbers from 0. |
| Product save | The web form sends `categories` only when the chips differ from the loaded ones. Omitted means untouched. Present means the whole ordered list, which replaces the stored assignment. Writing categories never changes `structureVersion` or the `Product` row, so it never causes `PRODUCT_CHANGED`. The edit form remounts after any save whose stored categories differ, because its React key includes the stored category ids (see [5.2](#52-product-create-and-save)). |
| Mobile compatibility | Request schemas gain one optional field. No response schema changes: categories are not added to `/api/products` responses. Installed builds never send `categories`, so their saves never touch categories. See [8](#8-contracts-between-applications). |
| Catalog address | `/?categoria=<categoryId>&q=<text>&page=<n>`. The id survives a rename. A malformed or unknown id redirects to the same search without category, page 1. |
| Panel list address | `/products?category=<categoryId>&search=<text>&page=<n>`, following the list's English parameters. An unknown id redirects without `category`. |
| Catalog statements | The index adds one statement: the category counts. The product filter is an `EXISTS` inside the existing page statement. The product page adds one statement: the main category. |
| Categories screen | Web route `products/categories` (public and localized), with React Router actions. Its loader also serves the form's category search through a fetcher. No new `/api` endpoint. |
| MCP | `buscar_productos` gains `categoria`, `ver_producto` shows the categories, and a new read-only tool `ver_categorias` makes ten. No new scope; the consent text is not changed. `assistantReadBudget` (12 statements × 330 ms) is not changed: every path stays at 12 or fewer statements (see [5.5](#55-ai-assistants)). |
| i18n | Every new text has es and pt-BR keys in `app/locales.ts` (namespaces `productCategories` and `catalogCategories`), with plural keys for counts. Server rejections are codes. |
| `tenant-classification.ts` | Not created (review gate). The file does not exist in the repository; the database-migrations skill and memory say new tenant tables add no table-specific registry or isolation test. Isolation is the forced RLS policies and composite FKs of the migration; AC 13 is covered by two-company behavior tests. |
| Catalog link | Category UUID (review gate): no slug column. |
| Data | No production data: one additive Prisma migration, no backfill. Existing products start without categories. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `Product`, `ProductPhoto` | `apps/core/prisma/schema.prisma` | Tenant tables with `companyId` defaulted from `app.company_id`, RLS enabled and forced, composite FKs. `ProductPhoto` is the ordered-assignment precedent: PK `(companyId, productId, position)`, unique `(companyId, productId, imageId)`, cascade on product. |
| Tenant migration precedent | `prisma/migrations/20261201194054_add_social_publications/migration.sql` | `BEGIN; SET LOCAL lock_timeout = '3s'`, tables, composite FKs, `ENABLE`/`FORCE ROW LEVEL SECURITY` and a `<table>_company_isolation` policy in one transaction. |
| Tenant isolation tests | `src/shared/infrastructure/tenant-isolation.test.mjs` | Tests the mechanism only. There is no `tenant-classification.ts` anywhere in the repository. |
| Product save | `src/features/products/application/save-product.ts` | `lockProduct` (`FOR UPDATE`), `structureVersion` check, `planProductSave`, issues collected together, `applyStructureChange`, stock, `reload`. Photos follow «omitted = untouched». |
| Product create | `src/features/products/application/create.ts` | One transaction, at most six statements (memory). |
| Editing wiring | `src/features/products/product-editing.ts` | `productTransaction` with write timeouts; `productSaveDependencies`, `productCreateDependencies`; `productEditing.list` used by the web list loader. |
| Shared product contracts | `shared/contracts/products.ts` | Requests are `z.strictObject`. Detail, list and save responses are `z.object` (extra fields ignored). Issue reasons are `z.string` in `productApiIssueSchema`, which is `.loose()`. |
| Mobile consumers | `apps/mobile/src/features/products/infrastructure/product-api.ts` | Parses detail, list and save responses with the shared schemas; builds create and save requests. |
| Web product routes | `app/routes/product-new.tsx`, `product-detail.tsx`, `product-list.tsx` | Actions parse the shared request schemas with `parseRequestJson`; loaders call `productEditing` and `toProductDetailResponse`. |
| Catalog index | `app/routes/catalog.tsx`, `features/catalog/application/browse-catalog.ts`, `features/catalog/presentation/browse-schemas.ts` | Query `q`, `page`; one list statement per page (`catalog-products-repository.ts`, `list`); a page past the last redirects to page 1. |
| Catalog product | `app/routes/catalog-product.tsx`, `catalogProductRepository.find` | `withinReadSnapshot`, product + options + variant order + attributes. «Volver al catálogo» link over the photo. |
| Catalog strings | `app/components/catalog-sections.tsx`, `app/routes/catalog.tsx` | Hardcoded Spanish; the brand host has no locale. |
| MCP products tools | `features/assistants/presentation/tools/products-tools.ts`, `products-texts.ts` | Nine tools in total; texts say Yoyos has no categories. Read budget `assistantReadBudget` = 12 statements × 330 ms + 1000 ms ≤ 5000 ms. |
| Tool count tests | `src/composition/assistant-tools.test.ts`, `src/composition/sales-tools.integration.test.ts` | Assert nine tools. |
| Locales | `app/locales.ts` | `es` and `pt` objects, i18next plurals with `_one` / `_other`. |

## 4. Gaps this design closes

1. No category table, assignment table or uniqueness by normalized name ([7](#7-persistence)).
2. No use case to create, rename, delete or list categories ([5.1](#51-category-management)).
3. Product create and save cannot write categories ([5.2](#52-product-create-and-save)).
4. The panel list neither shows nor filters categories ([5.3](#53-panel-product-list)).
5. The catalog index has no counts, filter or address parameter; the product page has no breadcrumb ([5.4](#54-public-catalog)).
6. The MCP tools have no category input, output or listing ([5.5](#55-ai-assistants)).
7. No i18n keys for any of the new texts ([12.3](#123-i18n-keys)).

## 5. Use cases

All use cases follow `(input, access, deps)`. `access` is `{ companyId }` from the session (seller), the resolved storefront (buyer) or the assistant connection (owner). Every dependency returns `Result`.

### 5.1 Category management

Owner: `features/products`. Wiring module: `features/products/product-categories.ts`, a feature-root module like `product-editing.ts`.

**`listCategories`** — `application/list-categories.ts`
- Input: none. Access: `{ companyId }`.
- Deps: `readCategories: () => Promise<Result<readonly CategoryWithCount[], ProductReadError>>`.
- Output: every category of the company ordered A–Z (`localeCompare` with `sensitivity: "base"`, locale `es`), each with `productCount` over all its products (hidden and inactive included).
- Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.

**`createCategory`** — `application/create-category.ts`
- Input: `{ name: string }`. Deps: `transaction`, `findByNormalizedName`, `countCategories`, `insertCategory` (returns the inserted row or `null` on conflict), `newId`, `clock`.
- Output: `{ kind: "created"; category } | { kind: "existing"; category }`.
- Errors: `{ code: "INVALID_CATEGORY_NAME"; reason: "REQUIRED" | "TOO_LONG" }`, `CATEGORY_LIMIT_REACHED`, `PERSISTENCE_UNAVAILABLE`.
- Flow: (1) `parseCategoryName`; (2) in the transaction, find by normalized name; found → `existing`; (3) count; at 100 → `CATEGORY_LIMIT_REACHED`; (4) insert with `ON CONFLICT DO NOTHING`; `null` → find again → `existing`; (5) return `created`.

**`renameCategory`** — `application/rename-category.ts`
- Input: `{ categoryId, name }`. Deps: `transaction`, `findOtherByNormalizedName(normalizedName, exceptId)`, `updateCategoryName` (zero rows → `null`; a unique violation → `CATEGORY_NAME_TAKEN` without a name).
- Flow: (1) `parseCategoryName`; (2) in the transaction, read the other category with the same normalized name, excluding this one; found → `CATEGORY_NAME_TAKEN` with its stored name; (3) `UPDATE` name and `normalizedName`; zero rows → `CATEGORY_NOT_FOUND`. Two statements. The pre-read is needed because a unique violation aborts the PostgreSQL transaction, so the other name cannot be read after it. The violation stays only as the concurrent fallback (another tab created the name between both statements); the screen then shows the taken message with the name the seller typed.
- Output: the renamed category.
- Errors: `INVALID_CATEGORY_NAME`, `CATEGORY_NAME_TAKEN` (carries the other category's stored name, for «Ya tienes otra categoría llamada «Polos».»), `CATEGORY_NOT_FOUND`, `PERSISTENCE_UNAVAILABLE`.
- A rename that only changes case or accents of the same category updates its own row and never conflicts with itself.

**`deleteCategory`** — `application/delete-category.ts`
- Input: `{ categoryId }`. Deps: `transaction`, `deleteCategory` (returns the number of assignments removed, or `null` when the row did not exist). Two statements in one short transaction: `WITH d AS (DELETE FROM "ProductCategoryAssignment" … WHERE "categoryId" = $id RETURNING 1) SELECT count(*)::int FROM d` (one row back, whatever the number of assignments), then `DELETE FROM "ProductCategory" … RETURNING id`. The cascade stays in the schema for any other path.
- Output: `{ removedAssignments: number; existed: boolean }`. A missing category is success (`existed: false`): repeating an in-doubt delete succeeds.
- The foreign key cascades the assignments. No product row is touched.

### 5.2 Product create and save

**`resolveCategoryDraft`** — new `application/assign-categories.ts`, used by `createProduct` and `saveProduct` inside their transaction.
- Input: `CategoryDraft` (the parsed request list). Deps:
  - `findCategoriesForAssignment(ids, normalizedNames) → Result<{ byId; byNormalizedName; companyCount }, ProductReadError>`: one statement. `FOR KEY SHARE` cannot sit in a `SELECT` with an aggregate. So the statement is a CTE whose driving row is the count, so `companyCount` comes back even when none of the requested categories exists yet (a save whose entries are all new names): `WITH locked AS (SELECT id, name, "normalizedName" FROM "ProductCategory" WHERE "companyId" = $c AND (id = ANY($ids) OR "normalizedName" = ANY($names)) FOR KEY SHARE) SELECT (SELECT count(*)::int FROM "ProductCategory" WHERE "companyId" = $c) AS "companyCount", coalesce((SELECT json_agg(locked) FROM locked), '[]') AS categories`. Always one row; the rows are parsed with Zod. A concurrent delete waits for this save instead of breaking the insert.
  - `insertCategories(rows) → Result<readonly Category[], …>`: one `INSERT … ON CONFLICT DO NOTHING RETURNING`; names that conflicted are read once more by normalized name.
- Output: `{ categoryIds: readonly CategoryId[]; created: number }` or issues.
- Rules: an id that does not exist for the company (deleted meanwhile, or another company's) is skipped without an issue (rare concurrent case; nothing reveals another company). A new name that matches an existing category resolves to it. Repeats resolve once, keeping the first position. More than 10 resolved → issue `TOO_MANY_CATEGORIES` (`maximum: 10`). Existing count plus new names above 100 → issue `CATEGORY_LIMIT_REACHED` (`maximum: 100`). A name failing `parseCategoryName` → issue `REQUIRED` or `TOO_LONG` (`maxLength: 40`) with the entry `index`. All issues use `scope: "product"`, `field: "categories"`.

**`saveProduct`** changes (`application/save-product.ts`)
- `SaveProductInput` gains `categories?: CategoryDraft`.
- After the existing issue collection: when `categories` is present, `resolveCategoryDraft`; its issues join the existing `VALIDATION_ERROR` list (nothing is written if any issue exists).
- After the structure and stock writes: when present, `replaceProductCategories(productId, categoryIds)` (delete the product's rows, insert the new ones with positions 0…n−1). It runs under the existing `FOR UPDATE` on the product row, so two saves of the same product serialize and the last one wins.
- `reload` returns `Detail` with `categories`. `observe.saved` fires when the structure changed or categories were written.
- New deps: `findCategoriesForAssignment`, `insertCategories`, `replaceProductCategories`.

**`createProduct`** changes (`application/create.ts`): `CreateInput` gains `categories?: CategoryDraft` (omitted = none). Same resolution, issues joined to the existing ones, assignments inserted after the product.

**`getProduct`** changes (`application/get.ts`): `Detail` gains `categories: readonly Category[]` in position order, read by a new dep `readProductCategories(productId)` in the existing snapshot. The web loaders pass it next to `product`; `toProductDetailResponse` does not include it.

Statements added to a save or create: none on the write path when `categories` is omitted, but every detail read, including the reload of a save and of the variant actions, now runs one statement more (`readProductCategories`, +1); up to five more when `categories` is present (find, insert, re-read on conflict, delete, insert).

**Web request body.** `shared/product-variants.ts` (`buildSaveProductBody`, shared with mobile) is not changed. The web form adds `categories` to the body it builds in `app/routes/product-detail.tsx` and `app/routes/product-new.tsx`, only when the chips differ from the loaded list (compared as the ordered list of ids, a new name counting as a difference).

**Form reset after a save.** `app/routes/product-detail.tsx` mounts `ProductForm` with `key={`${product.updatedAt}:${product.structureVersion}:${reloads}`}`, and a categories-only save changes neither value. The key gains the stored category ids in order: `${product.updatedAt}:${product.structureVersion}:${categories.map((c) => c.id).join(",")}:${reloads}`. A save whose stored categories differ from the loaded ones (the only case in which the form sends them) changes the key after the `?saved=1` revalidation, so the form remounts from loader data: the chips show the stored names («Polos», not the typed «polos»), the «changed since load» baseline becomes the stored list, the form is no longer dirty, and the next save omits `categories`. The product row is not written. A rename on the Categorías screen while a form is open does not remount it; the form shows the new name after its next load.

**Form fetcher.** The category search loads the list from the `products/categories` route loader (`useFetcher().load`) once, the first time the search opens in that form, and again only on **Reintentar** or after a successful save. Matching filters that list on the client with `normalizeCategoryName`; typing never fires a request. The loader returns `productCount` too; that count reads every assignment of the company (at most 100 categories × products in them), an index-only scan accepted at this size, so no names-only read is added.

### 5.3 Panel product list

`listProducts` (`application/list.ts`): `ListInput` gains `categoryId?: CategoryId`. `ProductSummary` gains `categories: readonly string[]` (names in position order). The repository adds `EXISTS (SELECT 1 FROM "ProductCategoryAssignment" a WHERE a."companyId" = p."companyId" AND a."productId" = p.id AND a."categoryId" = $category)` to `listPredicates`, so the `matching` CTE applies it to the page ids and to `total` alike. The names go in `summarySql` as a scalar subquery in the select list, `(SELECT coalesce(array_agg(c.name ORDER BY a.position), '{}') FROM "ProductCategoryAssignment" a JOIN "ProductCategory" c ON c."companyId" = a."companyId" AND c.id = a."categoryId" WHERE a."companyId" = p."companyId" AND a."productId" = p.id)`, which runs once per output group (at most the page size). Not a join or a `LATERAL` in its `FROM`: that would run per variant row and fan out `count(v.id)` and `sum(s.quantity)`. No statement is added. The API presenter keeps building only the shared list fields.

The loader of `app/routes/product-list.tsx` reads `category`; it loads the select options with `productCategories.list` (one statement). A failed read (`Result` error) throws today's list load error (503 «No se pudo cargar el catálogo.»), never a list without its select. An id not in that list redirects to the same address without `category`.

### 5.4 Public catalog

**`listCatalogCategories`** — new in `features/products/application/catalog-products.ts`, exposed as `products.listCatalogCategories`.
- Input: `{ currency; requestedId: CategoryId | null }`. Output: `{ total: number; categories: readonly { id; name; count }[]; requested: { id; name; count } | null }`. `categories` holds only counts above 0; `requested` is filled when that id exists for the company, whatever its count.
- One statement:

```sql
WITH offered AS (
  SELECT p.id FROM "Product" p
  WHERE p."companyId" = $company AND p.status = 'active' AND NOT p.hidden AND p.currency = $currency
    AND EXISTS (SELECT 1 FROM "ProductVariant" v
                WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active'))
SELECT NULL::uuid AS id, NULL::text AS name, count(*)::int AS count FROM offered
WHERE EXISTS (SELECT 1 FROM "ProductCategory" WHERE "companyId" = $company)
UNION ALL
SELECT c.id, c.name, count(o.id)::int
FROM "ProductCategory" c
LEFT JOIN "ProductCategoryAssignment" a ON a."companyId" = c."companyId" AND a."categoryId" = c.id
LEFT JOIN offered o ON o.id = a."productId"
WHERE c."companyId" = $company
GROUP BY c.id, c.name
HAVING count(o.id) > 0 OR c.id = $requested
```

`offered` is the predicate the page statement already uses, so each count equals what the filter returns. The scan is driven by `Product(companyId)`, the variant unique index `(companyId, productId, id)` and the assignment index `(companyId, categoryId, productId)`; categories are at most 100 per company. The uncorrelated `EXISTS` on `ProductCategory` is evaluated once (an InitPlan): for a store without categories it is false, the total branch reads nothing and the category branch returns no row, so stores that do not use the feature pay one cheap index probe instead of a second scan of their catalog. `offered` is referenced twice, so PostgreSQL materializes it once and hash-joins it; the performance test measures that ([14.3](#143-public-catalog-t3)). The total branch is an aggregate without `GROUP BY`, so it always returns one row: `total` is 0 when the store has no category. The use case never relies on a missing row; «no row in the catalog» is decided by the empty `categories` list (AC 12). If the performance test shows the category branch still scanning `offered` for a store without categories (a hash join probing `offered`), that branch carries the same uncorrelated `EXISTS`.

**`listCatalogProducts`** changes: `CatalogCriteria` gains `categoryId: CategoryId | null`, applied as the same `EXISTS` on the assignment inside the existing page statement.

**`browseCatalog`** changes (`features/catalog/application/browse-catalog.ts`):
- Input gains `categoryId: CategoryId | null`. Deps gain `listCatalogCategories`.
- Flow: (1) published store; (2) `listCatalogCategories`; (3) `categoryId` given and `requested` null → `ok({ kind: "unknown_category" })`; (4) list the page with the filter; (5) return `{ kind: "page"; items; hasMore; storeName; categories; total; active: requested }`.
- A failure of either read fails the whole page (`PERSISTENCE_UNAVAILABLE` → today's load error). Never a row without its filter.

**Loader** (`app/routes/catalog.tsx`): `parseCatalogQuery` adds `categoria` (a UUID or `invalid`). `invalid` and `unknown_category` redirect to `/?q=…` (page 1, same search). A page past the last inside a category redirects to `/?categoria=…&q=…`. An existing category with 0 offered products and no search renders «Todavía no hay productos en …». Chips link to `?categoria=<id>` keeping `q` and dropping `page`; «Todos» drops `categoria`.

**Row layout** — pure function `catalogCategoryRow(categories, activeId)` in `features/catalog/presentation/category-row.ts`: order by count descending, ties by name A–Z (`localeCompare`, `es`, `sensitivity: "base"`); 7 or fewer → all; otherwise the top 5 with the active one in the fifth place when it is outside them, plus `overflow = categories.length`; chip labels cut at 20 characters with «…».

**Product page**: `StoredCatalogProduct` gains `mainCategory: { id; name } | null`, read in the existing snapshot of `catalogProductRepository.find` by one statement (`ORDER BY position LIMIT 1`). The breadcrumb links «Catálogo» with today's back behavior and the category to `/?categoria=<id>`.

The store appearance preview (`previewCatalogCards`) does not call `listCatalogCategories`, so it shows no row; it builds a `CatalogCriteria` and passes `categoryId: null`.

**Catalog language.** The app-wide `I18nextProvider` (`app/entry.server.tsx`, `getInstance(routerContext)`) follows the request language, so a pt-BR browser would otherwise get Portuguese chips beside the Spanish hardcoded catalog strings. The catalog components never call `useTranslation().t`: they use one hook, `useCatalogText()` in `app/components/catalog-categories.tsx`, which returns `i18n.getFixedT("es")` from the same instance. When the catalog gets a locale, only that hook changes.

### 5.5 AI assistants

Statement counts are measured the way `product-search-repository.integration.test.ts` counts them today (every statement except transaction control, plus the storefront read the composition adds to the same snapshot): the worst-case search is 7, the detail by id 11, the detail by SKU of a 100-variant product 12 = `assistantReadBudget.maxStatements`. The budget is not changed and `loadRows` is not changed, so the web `getProduct` and the other callers of `readProducts` pay nothing.

- **`searchForAssistant`**: `AssistantProductSearch` gains `category?: string`. When present, one statement reads every category of the company (`id`, `name`, `normalizedName`; at most 100 rows) and the use case resolves `normalizeCategoryName(category)` in TypeScript. Not found → the output is `{ kind: "unknown_category"; categories: readonly string[] }` (names A–Z from the same rows) and the search does not run. Found → `pageSql` adds the assignment `EXISTS` with the resolved id. Each result row carries `categories: readonly string[]` from a scalar subquery in `summariesSql` (the one-page statement), never in `pageSql`, which scans every matching product of the store.
- **`findForAssistant`**: categories are not read by `loadRows` (Prisma ORM, seven `findMany` calls, no raw SQL to carry an aggregate).
  - By SKU: `skuOwnerSql` already returns `variantId` and `productId` of the owner; it gains a scalar subquery with the product's category names in position order. Same statement, so the path stays at 12.
  - By id: one new statement, `readAssistantProductCategories(productId)` (`ORDER BY position`, primary key prefix), after the product read and only when the product exists. The path goes from 11 to 12.
  - `FindForAssistantDependencies` gains `readCategories`; `FoundProduct` gains `categories: readonly string[]`.
- **`listCategoriesForAssistant`** — new `application/list-categories-for-assistant.ts`: one statement returning every category A–Z with `productCount` (all products) and `catalogCount` (offered in the store currency, the predicate of [5.4](#54-public-catalog)). The currency comes from the storefront read the capability already does.
- Resulting counts (with the storefront read):

| Path | Statements |
| --- | --- |
| `buscar_productos`, plain or with values (worst case today) | 7 (unchanged; names ride in `summariesSql`) |
| `buscar_productos` with a known `categoria` | 8 |
| `buscar_productos` with an unknown `categoria` | fewer than 7: the category statement replaces the vocabulary, page and summaries statements |
| `ver_producto` by id | 12 |
| `ver_producto` by SKU | 12 |
| `ver_categorias` | fewer than 7: the snapshot set-up, the storefront read and the one category statement |

- **Read slots and failures.** `ver_categorias` goes through `createProductToolsDependencies` like the other product tools: a new port `listCategories` in `ProductCapabilityPorts` (`src/composition/assistant-product-capabilities.ts`), behind the same `createReadSlots` (3 reads per process, 300 ms wait, `READS_BUSY`) and the same `guarded` snapshot, with a new `AssistantReadOperation` value `"categories"` for `product_search_failed`. A failed category read in `ver_categorias` or in the `categoria` lookup answers the products module's reading-failure text (`productReadFailureMessage`), as every product read does today.
- Presentation: `buscar_productos` input `categoria: z.string().trim().min(1).max(40).optional()`; outputs and texts per the product definition; new tool `ver_categorias` (title «Ver categorías», `inputSchema` `z.strictObject({})`, read-only) in the products module, scope `products:read`; server instructions, «Not supported» list and descriptions stop saying categories do not exist.
- `assistantReadBudget` stays `{ maxStatements: 12, statementTimeoutMs: 330 }`. A path measured above 12 is a defect of the implementation, not a reason to change the shared budget; the existing statement-count test is extended to the new paths.

## 6. Domain and typing

`features/products/domain/category.ts` (new, pure):

```ts
export const categoryLimits = { nameLength: 40, perProduct: 10, perCompany: 100 } as const;
export type CategoryId = string & { readonly __brand: "CategoryId" };
/** Trimmed, inner whitespace collapsed, 1–40 code points. Why: the stored spelling with the product's cleanup. */
export type CategoryName = string & { readonly __brand: "CategoryName" };
/** Lowercase, without combining marks. Why: the uniqueness key; never shown. */
export type NormalizedCategoryName = string & { readonly __brand: "NormalizedCategoryName" };
export type Category = Readonly<{ id: CategoryId; name: CategoryName }>;
export type CategoryWithCount = Category & Readonly<{ productCount: number }>;
/** One entry of a save: an existing category or a name to create or reuse. */
export type CategoryDraftEntry = Readonly<{ kind: "existing"; id: CategoryId }> | Readonly<{ kind: "named"; name: CategoryName }>;
export type CategoryDraft = readonly CategoryDraftEntry[];
export type CategoryNameError = Readonly<{ code: "INVALID_CATEGORY_NAME"; reason: "REQUIRED" | "TOO_LONG"; maxLength?: number }>;

export function cleanCategoryName(raw: string): string;                       // trim + collapse
export function parseCategoryName(raw: string): Result<CategoryName, CategoryNameError>;
export function normalizeCategoryName(name: string): NormalizedCategoryName;  // clean → NFD → strip \p{M} → toLowerCase
```

`CategoryDraftEntry` exists because the request distinguishes an id from a name and the resolution treats them differently. `CategoryWithCount` exists because the panel count is a read projection the `Category` value does not carry.

`normalizeCategoryName` also serves the web search («contains» ignoring case, accents and repeated spaces) and the exact-match rule, so the form and the server compare the same way. «ñ» normalizes to «n»; «Piñas» and «Pinas» are one category (accents are ignored by the product rule).

| Layer | Types and authority |
| --- | --- |
| Domain | `CategoryName`, `NormalizedCategoryName`, limits, parsers: the only place the name rules live. |
| Application | `CategoryDraft` resolution, limit checks, error unions with literal `code`. |
| Infrastructure | Rows parsed with Zod (`id` UUID, `name` 1–40, counts non-negative integers); invalid rows → `INVALID_STORED_DATA`. |
| Presentation | Request parsing (shared and web schemas), code → i18n key, HTTP/redirect decisions. |

## 7. Persistence

### 7.1 Schema

```prisma
model ProductCategory {
  id             String   @id @db.Uuid
  companyId      String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company        Company  @relation(fields: [companyId], references: [id])
  name           String   @db.VarChar(40)
  normalizedName String   @db.VarChar(80)
  createdAt      DateTime @default(now()) @db.Timestamptz(3)
  updatedAt      DateTime @updatedAt @db.Timestamptz(3)
  assignments    ProductCategoryAssignment[]

  @@unique([companyId, id])
  @@unique([companyId, normalizedName])
}

model ProductCategoryAssignment {
  companyId  String          @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company    Company         @relation(fields: [companyId], references: [id])
  productId  String          @db.Uuid
  product    Product         @relation(fields: [companyId, productId], references: [companyId, id], onDelete: Cascade)
  categoryId String          @db.Uuid
  category   ProductCategory @relation(fields: [companyId, categoryId], references: [companyId, id], onDelete: Cascade)
  position   Int

  @@id([companyId, productId, position])
  @@unique([companyId, productId, categoryId])
  @@index([companyId, categoryId, productId])
}
```

`Company` and `Product` gain the back-relation fields. `normalizedName` is `VARCHAR(80)` because lowercasing can lengthen a few characters.

### 7.2 Migration

Name: `add_product_categories`, generated with `pnpm exec prisma migrate dev --create-only --name add_product_categories` (database-migrations skill), then edited following `20261201194054_add_social_publications`:

- `BEGIN; SET LOCAL lock_timeout = '3s';` The composite FKs take `SHARE ROW EXCLUSIVE` on `Company` and `Product`; the bounded wait fails cleanly and the migration is re-run.
- Both tables with the `companyId` default, `CHECK (char_length("name") BETWEEN 1 AND 40)`, `CHECK ("normalizedName" <> '')`, `CHECK ("position" BETWEEN 0 AND 9)`.
- Composite FKs: assignment → `Product("companyId", id)` `ON DELETE CASCADE`; assignment → `ProductCategory("companyId", id)` `ON DELETE CASCADE`; both tables → `Company(id)` `ON DELETE RESTRICT`.
- Unique `(companyId, normalizedName)`, unique `(companyId, id)`, unique `(companyId, productId, categoryId)`, index `(companyId, categoryId, productId)`.
- `ENABLE` and `FORCE ROW LEVEL SECURITY` on both, policies `product_category_company_isolation` and `product_category_assignment_company_isolation` with `USING` and `WITH CHECK` on `"companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid`.
- `COMMIT;` New empty tables: no `CONCURRENTLY`, no backfill. `provision-role.sql` default privileges cover the grants; nothing is added to the isolation module.

### 7.3 Normalized name

The uniqueness key is a stored column computed in TypeScript, not `unique (companyId, lower(unaccent(name)))`. Reason (memory, SKU lookup): under RLS an expression with non-leakproof functions is not used as an index condition ahead of the policy, so lookups would scan the company's rows; a plain `text =` on a stored column is leakproof and uses the unique index. Renames write `name` and `normalizedName` together.

### 7.4 Reads parsed

`categoryRowSchema = z.object({ id: z.uuid(), name: z.string().min(1).max(40) })`, with `productCount` / `count` / `catalogCount` as `z.number().int().nonnegative()` where present. A row that fails parsing makes the read fail with `INVALID_STORED_DATA` and logs once.

## 8. Contracts between applications

Only `shared/contracts/products.ts` changes, in place (no customers, no versioned contract):

```ts
// Web only. Omitted on create = none; omitted on save = untouched; present = the whole ordered list.
// Boundary bounds only cap the work of a forged body: 50 entries (above 10, so repeats still reach the typed TOO_MANY_CATEGORIES issue)
// and 200 characters per raw name (above 40, so a long name still reaches the typed TOO_LONG issue with its index).
const categoryEntrySchema = z.union([z.strictObject({ id: uuidSchema }), z.strictObject({ name: z.string().max(200) })]);
createProductRequestSchema: … categories: z.array(categoryEntrySchema).max(50).optional()
saveProductRequestSchema:   … categories: z.array(categoryEntrySchema).max(50).optional()
productIssueReasonSchema:   + "TOO_MANY_CATEGORIES", "CATEGORY_LIMIT_REACHED"
```

`request-input.ts` maps `{ id }` to `{ kind: "existing" }` and `{ name }` to `{ kind: "named" }` after `parseCategoryName`; a name failing it becomes an issue in the same `VALIDATION_ERROR`.

| Contract | Change | Installed mobile builds |
| --- | --- | --- |
| Create and save requests (`strictObject`) | One optional field | Their bodies omit it and stay valid. Core treats the omission as «untouched» (save) or «none» (create). |
| Detail, list and save responses | None | Parse exactly as today. Categories travel to the web through loaders, not through these schemas. |
| Product error response | Two new issue reasons | `reason` is `z.string()` inside a `.loose()` schema; mobile never sends categories, so it never receives them. |
| `productListQuerySchema` (`.strict()`) | None | `/api/products` does not accept `category`; the panel list filters through its own loader. |
| Order, checkout and sale-catalog schemas (`strictObject`) | None | Categories never reach orders, checkouts or the sale catalog. |

Web-only schemas (`features/products/presentation/category-schemas.ts`) for the Categorías actions: `z.discriminatedUnion("intent", [{ intent: "create", name }, { intent: "rename", categoryId, name }, { intent: "delete", categoryId }])`, each a `strictObject`. Responses are action data with a stable `code`; the client translates.

| Code | Where | Response |
| --- | --- | --- |
| `INVALID_CATEGORY_NAME` (`REQUIRED`, `TOO_LONG`) | create, rename | action data 400 |
| `CATEGORY_LIMIT_REACHED` | create | action data 409 |
| `CATEGORY_NAME_TAKEN` (with `name`) | rename | action data 409 |
| `CATEGORY_NOT_FOUND` | rename | action data 404; the screen reloads the list |
| `PERSISTENCE_UNAVAILABLE` | any | action data 503; the client shows the in-doubt text |

## 9. Events and cross-feature integration

No events. Catalog reaches categories only through `features/products/composition.ts` (`listCatalogCategories`, extended `listForCatalog` and `findForCatalog`). Assistants reach them through the same composition (`searchForAssistant`, `findForAssistant`, `listCategoriesForAssistant`). The web routes import `product-categories.ts` and `product-editing.ts`. No feature reads another feature's repository.

## 10. Mobile

Not changed. `pnpm --dir apps/mobile typecheck` and `pnpm --dir apps/mobile test` stay green after the shared contract change (the request types gain an optional field the app never sets).

## 11. Transactions and concurrency

**Product save with categories** (inside `productTransaction`, existing timeouts):
1. Tenant scope from the session; `lockProduct` takes `FOR UPDATE` on the product.
2. Existing checks and plan; `findCategoriesForAssignment` locks referenced categories `FOR KEY SHARE`.
3. Issues from the plan, SKUs, photos and categories are returned together; nothing is written.
4. Structure and stock writes; `insertCategories` (`ON CONFLICT DO NOTHING`); `replaceProductCategories`.
5. Commit; `product_saved` after commit.

| Situation | Decision |
| --- | --- |
| Two forms save the same product | Serialized by the product row lock; the last save's list wins. |
| Two tabs create the same new name | The unique index makes one insert win; the other re-reads and assigns the same category. |
| A category is deleted while a save references it | The save's `FOR KEY SHARE` makes the delete wait; the delete then removes the new assignment. If the delete committed first, the id is skipped. |
| A category is renamed while a save references it | An `UPDATE` of `normalizedName`, a column of a unique index, takes `FOR UPDATE` on the row, which conflicts with `FOR KEY SHARE`. The rename waits for the in-flight save (and a save waits for an in-flight rename), at most the product write transaction timeout. Accepted: both transactions are short. |
| Repeated in-doubt save | Same list replaces the same list; a new name resolves to the category created by the first attempt. |
| Company at 99 with two simultaneous creates | Both may pass the count (101). Accepted rare case. |
| Rename to a name taken concurrently | The unique index rejects the second; it answers `CATEGORY_NAME_TAKEN`. |

**Category create, rename and delete**: short tenant transactions through the existing `withinTransaction` with the product write timeouts; no row lock beyond what each statement takes.

**Catalog index**: two reads without a snapshot transaction (counts, then page). A product hidden between them can make one count differ from its grid once; the next load agrees. Not worth a repeatable-read transaction on a public page.

## 12. Code organization

### 12.1 Files

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma`, new migration | Tables of [7](#7-persistence). |
| `features/products/domain/category.ts` (+ test) | Types, limits, parsers, normalization. |
| `shared/contracts/products.ts` | [8](#8-contracts-between-applications). |
| `features/products/application/{list-categories,create-category,rename-category,delete-category}.ts` (+ tests) | [5.1](#51-category-management). |
| `features/products/infrastructure/category-repository.ts` (+ integration test) | Category reads and writes for management and for `insertCategories`. |
| `features/products/product-categories.ts` | Wiring of the management use cases and their logs. |
| `features/products/presentation/category-schemas.ts`, `categories-screen.tsx` | Actions schema and the screen. |
| `app/routes/product-categories.tsx`, `app/routes.ts` | The route, public and localized. |
| `features/products/application/assign-categories.ts` (+ test) | `resolveCategoryDraft`. |
| `features/products/infrastructure/product-category-assignments.ts` (+ integration test) | `findCategoriesForAssignment`, `replaceProductCategories`, `readProductCategories`. |
| `features/products/application/{save-product,create,get}.ts`, `product-editing.ts`, `presentation/request-input.ts`, `presentation/messages.ts` | [5.2](#52-product-create-and-save). |
| `features/products/presentation/product-categories-card.tsx`, `product-form.tsx`, `product-editor-model.ts`, `app/routes/product-new.tsx`, `app/routes/product-detail.tsx` | Form card and draft. |
| `features/products/application/list.ts`, `application/repository.ts` (port types), `infrastructure/repository.ts` (`listPredicates`, `summarySql`), `app/routes/product-list.tsx` | [5.3](#53-panel-product-list). |
| `features/products/application/catalog-products.ts`, `infrastructure/catalog-products-repository.ts`, `domain/catalog-product.ts`, `composition.ts` | [5.4](#54-public-catalog) products side. |
| `features/catalog/application/browse-catalog.ts`, `application/preview-catalog-cards.ts`, `browse-composition.ts`, `presentation/browse-schemas.ts`, `presentation/category-row.ts` | [5.4](#54-public-catalog) catalog side. |
| `app/routes/catalog.tsx`, `app/routes/catalog-product.tsx`, `app/components/catalog-categories.tsx` | Row, panel, empty texts, breadcrumb. |
| `features/products/application/{search-for-assistant,find-for-assistant,list-categories-for-assistant}.ts`, `infrastructure/{product-search-repository,assistant-categories}.ts`, `src/composition/assistant-product-capabilities.ts`, `features/assistants/presentation/tools/{products-tools,products-texts}.ts`, `features/assistants/domain/product-projection.ts`, `src/composition/assistant-tools.test.ts`, `src/composition/sales-tools.integration.test.ts` | [5.5](#55-ai-assistants). |
| `app/locales.ts` | Every key of [12.3](#123-i18n-keys). |

### 12.2 Capabilities exposed

- `productCategories` (`product-categories.ts`): `list`, `create`, `rename`, `delete`, for the web routes.
- `products` (`composition.ts`): `listCatalogCategories`, `listCategoriesForAssistant`; extended `listForCatalog`, `findForCatalog`, `searchForAssistant`, `findForAssistant`.
- `productEditing` (`product-editing.ts`): `create` and `save` accept categories; `get` returns them.

### 12.3 i18n keys

Added to both `es` and `pt` in `app/locales.ts`. Plurals use `_one` / `_other`.

| Key | es | pt-BR |
| --- | --- | --- |
| `productCategories.cardTitle` | Categorías | Categorias |
| `productCategories.cardCaption` | Agrupan tus productos en el catálogo. | Agrupam seus produtos no catálogo. |
| `productCategories.add` | Agregar categoría | Adicionar categoria |
| `productCategories.remove` | Quitar {{name}} | Remover {{name}} |
| `productCategories.searchPlaceholder` | Buscar o crear categoría | Buscar ou criar categoria |
| `productCategories.createOption` | Crear «{{name}}» | Criar «{{name}}» |
| `productCategories.alreadyAssigned` | Ya está en este producto. | Já está neste produto. |
| `productCategories.firstCategory` | Escribe el nombre de tu primera categoría. | Escreva o nome da sua primeira categoria. |
| `productCategories.loading` | Cargando categorías… | Carregando categorias… |
| `productCategories.loadError` | No pudimos cargar tus categorías. | Não conseguimos carregar suas categorias. |
| `productCategories.retry` | Reintentar | Tentar de novo |
| `productCategories.productLimit` | Llegaste al máximo de {{max}} categorías. | Você chegou ao máximo de {{max}} categorias. |
| `productCategories.companyLimit` | Llegaste al máximo de {{max}} categorías. Para crear otra, elimina alguna en Productos › Categorías. | Você chegou ao máximo de {{max}} categorias. Para criar outra, exclua alguma em Produtos › Categorias. |
| `productCategories.companyLimitShort` | Llegaste al máximo de {{max}} categorías. | Você chegou ao máximo de {{max}} categorias. |
| `productCategories.nameTooLong` | Usa hasta {{max}} caracteres. | Use até {{max}} caracteres. |
| `productCategories.nameRequired` | Escribe un nombre. | Escreva um nome. |
| `productCategories.nameTaken` | Ya tienes otra categoría llamada «{{name}}». | Você já tem outra categoria chamada «{{name}}». |
| `productCategories.existing` | Ya tenías la categoría «{{name}}». | Você já tinha a categoria «{{name}}». |
| `productCategories.screenButton` | Categorías | Categorias |
| `productCategories.screenTitle` | Categorías | Categorias |
| `productCategories.breadcrumbProducts` | Productos | Produtos |
| `productCategories.newCategory` | Nueva categoría | Nova categoria |
| `productCategories.nameLabel` | Nombre | Nome |
| `productCategories.save` | Guardar | Salvar |
| `productCategories.cancel` | Cancelar | Cancelar |
| `productCategories.rename` | Renombrar | Renomear |
| `productCategories.renameLabel` | Renombrar {{name}} | Renomear {{name}} |
| `productCategories.delete` | Eliminar | Excluir |
| `productCategories.deleteLabel` | Eliminar {{name}} | Excluir {{name}} |
| `productCategories.productCount_one` / `_other` | {{count}} producto / {{count}} productos | {{count}} produto / {{count}} produtos |
| `productCategories.noProducts` | Sin productos | Sem produtos |
| `productCategories.deleteTitle` | ¿Eliminar la categoría «{{name}}»? | Excluir a categoria «{{name}}»? |
| `productCategories.deleteBody_one` / `_other` | Se quitará de {{count}} producto. Los productos no se eliminan. / Se quitará de {{count}} productos. Los productos no se eliminan. | Será removida de {{count}} produto. Os produtos não são excluídos. / Será removida de {{count}} produtos. Os produtos não são excluídos. |
| `productCategories.deleteBodyEmpty` | No tiene productos. | Não tem produtos. |
| `productCategories.deleteConfirm` | Eliminar categoría | Excluir categoria |
| `productCategories.deleteKeep` | Conservar categoría | Manter categoria |
| `productCategories.empty` | Todavía no tienes categorías. Créalas aquí o desde un producto. | Você ainda não tem categorias. Crie aqui ou a partir de um produto. |
| `productCategories.created` | Categoría creada. | Categoria criada. |
| `productCategories.renamed` | Categoría renombrada. | Categoria renomeada. |
| `productCategories.deleted` | Categoría eliminada. | Categoria excluída. |
| `productCategories.notSent` | No pudimos guardar el cambio. Revisa tu conexión. | Não conseguimos salvar a alteração. Verifique sua conexão. |
| `productCategories.inDoubt` | No sabemos si se guardó. Revisa la lista. | Não sabemos se foi salvo. Confira a lista. |
| `productCategories.listColumn` | Categorías | Categorias |
| `productCategories.filterLabel` | Categoría | Categoria |
| `productCategories.filterAll` | Todas las categorías | Todas as categorias |
| `productCategories.listEmpty` | No hay productos en {{name}}. | Não há produtos em {{name}}. |
| `productCategories.listEmptySearch` | No hay productos con «{{search}}» en {{name}}. | Não há produtos com «{{search}}» em {{name}}. |
| `catalogCategories.rowLabel` | Categorías | Categorias |
| `catalogCategories.all` | Todos | Todos |
| `catalogCategories.allLabel_one` / `_other` | Todos, {{count}} producto / Todos, {{count}} productos | Todos, {{count}} produto / Todos, {{count}} produtos |
| `catalogCategories.chipLabel_one` / `_other` | {{name}}, {{count}} producto / {{name}}, {{count}} productos | {{name}}, {{count}} produto / {{name}}, {{count}} produtos |
| `catalogCategories.seeAll` | Ver todas | Ver todas |
| `catalogCategories.seeAllLabel` | Ver todas las categorías, {{count}} | Ver todas as categorias, {{count}} |
| `catalogCategories.panelTitle` | Categorías | Categorias |
| `catalogCategories.close` | Cerrar | Fechar |
| `catalogCategories.panelSearch` | Buscar categoría | Buscar categoria |
| `catalogCategories.panelNoMatches` | No hay categorías con «{{search}}» | Não há categorias com «{{search}}» |
| `catalogCategories.emptyCategory` | Todavía no hay productos en {{name}}. | Ainda não há produtos em {{name}}. |
| `catalogCategories.seeAllProducts` | Ver todos los productos | Ver todos os produtos |
| `catalogCategories.emptySearch` | No encontramos productos con "{{search}}" en {{name}} | Não encontramos produtos com "{{search}}" em {{name}} |
| `catalogCategories.breadcrumbLabel` | Ruta del producto | Caminho do produto |
| `catalogCategories.breadcrumbCatalog` | Catálogo | Catálogo |

The catalog renders these keys with the fixed `es` translator of `useCatalogText()` ([5.4](#54-public-catalog)), as the brand host has no locale. The «+» of «+ Agregar categoría» is the icon, not part of the text. The MCP texts are Spanish agent-facing strings in `products-texts.ts`, as today; they are not UI translations.

## 13. Observability

Fields never include category names, product names, search text or buyer data.

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `product_category_created` | info | `product-categories.ts`, after commit | `["companyId", "categoryId", "outcome", "durationMs"]` (`outcome`: `created` or `existing`) |
| `product_category_renamed` | info | same | `["companyId", "categoryId", "durationMs"]` |
| `product_category_deleted` | info | same | `["companyId", "categoryId", "existed", "removedAssignments", "durationMs"]` |
| `product_category_rejected` | info | same | `["companyId", "operation", "errorCode", "categoryId?"]` |
| `product_category_failed` | error | same | `["companyId", "operation", "stage", "errorCode", "durationMs", "err"]` |
| `product_saved` | info | `product-editing.ts` (existing) | adds `["categoriesChanged", "categoryCount", "createdCategories"]` |
| `product_created` | info | same (existing) | adds `["categoryCount", "createdCategories"]` |
| `product_save_rejected` | info | same (existing) | unchanged; new `reasons` values appear |
| `unable_to_read_catalog` | error | `catalog-products-repository.ts` (existing) | new `operation` value `list_catalog_categories` |
| request operation `browse_catalog` | — | `app/routes/catalog.tsx` (existing `bindRequestOperation`) | adds `categoryFilter` (boolean) and outcome `unknown_category` |

## 14. Tests

Titles group by task and level; the AC number in brackets refers to the product definition's acceptance criteria. Integration tests use `core_test` with isolated companies.

### 14.1 Schema and domain (T1)

Unit (`domain/category.test.ts`):
- `test("cleans surrounding and repeated inner spaces and keeps the seller's spelling")`
- `test("rejects an empty name and a name over 40 characters after cleaning")`
- `test("normalizes «Polos», «polos», «Pólos» and «Polos  » to the same key")` [2]
- `test("counts a 40-character name with accents and emoji by code points")`

Integration (`infrastructure/category-schema.integration.test.ts`):
- `test("rejects a second category with the same normalized name in one company and accepts it in another")`
- `test("rejects an assignment that links a product of one company with a category of another")` [13]
- `test("deleting a category removes its assignments and keeps the products")` [4]
- `test("a product cannot hold the same category twice or more than ten positions")`

### 14.2 Categorías screen (T2)

Unit (fakes):
- `test("creating a name that matches an existing category returns it as existing and creates nothing")` [2]
- `test("creating at the company limit is rejected unless the name already exists")`
- `test("renaming to another category's normalized name is rejected with that category's name")`
- `test("renaming a category to a different case of its own name is allowed")`
- `test("deleting a category that no longer exists succeeds")`
- `test("renaming to a name taken between the check and the update answers CATEGORY_NAME_TAKEN")`

Integration:
- `test("two simultaneous creates of «Polos» and «polos» end with one category returned to both")`
- `test("the list orders categories A–Z with counts over every product, hidden and inactive included")`
- `test("deleting «Liquidación» with 8 products reports 8 removed assignments and leaves the 8 products in their other categories")` [4]
- `test("renaming to another category's name answers that category's stored name and leaves both unchanged")`
- `test("renaming keeps the category id and its assignments")` [14]
- `test("the categories route rejects an unknown intent and a body with extra fields")`

E2E (`tests/e2e/product-categories.spec.ts`):
- `test("the seller creates, renames and deletes a category from Productos › Categorías")`

### 14.3 Public catalog (T3)

Unit:
- `test("shows every category when there are seven or fewer and the top five plus «Ver todas» above seven")` [7]
- `test("puts the active category in the fifth place when it ranks outside the top five")` [10]
- `test("orders by count descending and breaks ties A–Z ignoring accents")`
- `test("cuts a row label at 20 characters and keeps the full name for the accessible name")`
- `test("parses a malformed categoria as invalid and a valid UUID as a category")`
- `test("browse answers unknown_category when the requested id has no row and does not list products")` [9]
- `test("catalog category texts render in Spanish when the request language is pt-BR")`
- `test("the «Todos» chip's accessible name includes its count")`

Integration:
- `test("each category count equals the number of products its filter returns and a hidden product is not counted")` [7]
- `test("a category whose only product is hidden is not listed but its link shows the empty category")` [8]
- `test("filtering «Polos» with «casaca» returns no product outside «Polos»")` [6]
- `test("a store without assigned categories returns no categories and the same page as before")` [12]
- `test("a store without categories gets an empty category list and shows no row")`
- `test("company A's «Polos» never counts or returns a product of company B's «Polos»")` [13]
- `test("an address with a deleted or another company's category redirects to the same search on page 1")` [9]
- `test("an old «Polos» page 3 link with one page left redirects to «Polos» page 1")` [9]
- `test("a link copied before a rename filters the same products and shows the new name")` [14]
- `test("the product page shows the first assigned category and the next one after the first is deleted")` [1, 4]
- `test("the catalog index runs one statement more than before with a category filter")`

Opt-in performance (`catalog-categories-performance.integration.test.ts`, `CATALOG_CATEGORY_PERFORMANCE=1`). It runs as `core_app` with `app.company_id` set (plans differ under RLS), on a store with 5,000 offered products, 100 categories and 3 assignments per product, and records each timing and plan in the pull request:
- `test("counts 5,000 offered products in 100 categories within the initial 100 ms budget")`
- `test("the filtered page statement stays within 100 ms for the largest and for a 5-product category")` (the small one must use `(companyId, categoryId, productId)`)
- `test("the ver_categorias statement stays below the 330 ms assistant statement timeout")`
- `test("the counts statement reads no Product rows for a 5,000-product store without categories")` (plan check on both branches)

E2E (`tests/e2e/public-catalog-categories.spec.ts`):
- `test("a buyer filters by a category, pages inside it, opens a product and returns through the breadcrumb")` [5, 11]

### 14.4 AI assistants (T4)

Unit:
- `test("buscar_productos accepts categoria and rejects one over 40 characters")`
- `test("an unknown categoria answers the store's categories A–Z, or that there are none")` [18]
- `test("ver_categorias lists each category with all products and those in the catalog")` [18]
- `test("no tool text, instruction or example says Yoyos has no categories")` [18]
- `test("lists exactly the ten tools, all read only, for a connection with both scopes")`

Integration:
- `test("«polos» filters the products of the category «Polos» combined with stock filters")` [18]
- `test("ver_producto lists the categories with the main one first")`
- `test("company A's assistant never sees company B's categories or their products")` [13]
- `test("issues the measured statements for a search with categoria, ver_producto by id and by SKU of a 100-variant product and ver_categorias, all within maxStatements 12")`
- `test("buscar_productos puts category names only in the summaries statement")`
- `test("a failed category read answers the products reading-failure text in ver_categorias and in buscar_productos with categoria")`
- `test("ver_categorias waits for a read slot and answers the reading-failure text when none frees up")`
- `test("an existing connection sees ten tools without a new scope")`

### 14.5 Product form and save (T5)

Unit (domain, application with fakes, components):
- `test("typing «pol» with «Polos» highlights «Polos» first and Enter assigns it without creating «pol»")` [3]
- `test("typing «polos» with «Polos» shows only «Polos» and no create option")` [2]
- `test("with no match the create option is first and highlighted")`
- `test("a name already on the product shows «Ya está en este producto.» and no options")`
- `test("at ten chips the add link is replaced by the limit text")`
- `test("removing or adding a chip marks the form as changed and discarding restores the stored chips")`
- `test("the form sends categories only when they differ from the loaded ones")` [16]
- `test("after a save that only changes categories the form remounts with the stored names and is no longer dirty")`
- `test("resolving a draft reuses an existing category for a new name and keeps the first position of repeats")`
- `test("resolving a draft skips an id that does not exist for the company")`
- `test("category issues are returned together with the other issues and nothing is written")`

Integration:
- `test("creating a product with two new categories creates them and assigns them in order")` [1]
- `test("a save without categories keeps the stored categories and does not change structureVersion")` [15, 16]
- `test("a mobile save through PUT /api/products/:id keeps the categories and its response parses with the shared schema")` [15]
- `test("a save that only changes categories never answers PRODUCT_CHANGED to another open form")`
- `test("a rejected save creates no category")`
- `test("a save above ten categories, or one whose entries are all new names at the company limit, is rejected with the typed issue")`
- `test("two saves creating the same new name in two products end with one category")`
- `test("a body with more than 50 category entries or a 201-character name is rejected as INVALID_INPUT before any read")`
- `test("editing only the categories of an existing product shows «Polos» for a typed «polos» and saves nothing on a second click")` (route test of `product-detail.tsx`)

E2E (`tests/e2e/products-categories.spec.ts`):
- `test("the seller creates a product in two new categories and the catalog shows it under both with its breadcrumb")` [1]

### 14.6 Panel product list (T6)

Unit:
- `test("the Categorías column joins names in assignment order and shows «—» without categories")` [17]
- `test("changing the select submits the text in the search field and goes to page 1")`

Integration:
- `test("the list filtered by «Casacas» and «jean» returns only jean products in «Casacas» with the same total")` [17]
- `test("the list never returns a product of another company for a category id of that company")` [13]
- `test("an address with an unknown category redirects to the list without the category")`
- `test("a failed read of the category options shows today's list load error")`
- `test("the category filter applies to both the page and the total, and the names do not change the variant counts or stock")`
- `test("the API list response is unchanged and still parses with the shared schema")`

### 14.7 Pending manual checks

- Catalog row on a 390 px phone: one line, sideways scroll, last chip cut at the edge, active chip scrolled into view, every store theme.
- «Ver todas» as a bottom sheet on a phone and a 380 px panel on desktop; focus returns to «Ver todas».
- Screen reader: row landmark «Categorías», `aria-current` on the active chip, chip names with counts.
- MCP from a real agent: «¿Qué categorías tengo?» and «¿qué polos tengo con stock?».

## 15. Limits and checks during implementation

- Verify `INSERT … ON CONFLICT DO NOTHING` under RLS and the default `READ COMMITTED` of `withinTransaction`: the re-read after a conflict must see the other transaction's committed row.
- Verify that `FOR KEY SHARE` on category rows under RLS works with `core_app` and does not conflict with the product `FOR UPDATE`.
- Verify the plans of the counts statement, the filtered page statement and the `ver_categorias` statement as `core_app` under RLS on the seeded store of [14.3](#143-public-catalog-t3), and record the timings in the pull request. Initial budget 100 ms for the catalog statements, adjustable.
- Measure the assistant statement counts per path of [5.5](#55-ai-assistants) with the existing counting test; the budget is not changed.
- Verify React Router ranks `products/categories` above `products/:productId` in both route trees.
- The catalog's existing hardcoded strings are not migrated (product definition).
- Left out: category merge, bulk assignment, «Sin categoría» filter, mobile, hierarchy (product definition, «Out of this version»).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 schema, domain, contract, locales
Wave 2:  T2 Categorías screen      ‖  T3 public catalog            (after T1)
Wave 3:  T4 AI assistants  ‖  T5 product form and save  ‖  T6 panel list   (after T2; T4 also after T3)
```

T4 has no logic dependency on T2 or T3; it waits for wave 3 only because it edits `features/products/composition.ts`, which T3 owns in wave 2. Shared files have one owner: `schema.prisma`, the migration, `shared/contracts/products.ts` and `app/locales.ts` → T1; `app/routes.ts` → T2; `features/products/composition.ts` → T3 in wave 2 and T4 in wave 3; `product-editing.ts` → T5; `infrastructure/repository.ts` and `application/repository.ts` → T6; `preview-catalog-cards.ts` → T3; `src/composition/assistant-product-capabilities.ts` → T4; `app/routes/product-detail.tsx` and `product-new.tsx` → T5; `shared/product-variants.ts` → nobody (unchanged); `app/routes/product-list.tsx` → T2 (header button) then T6.

### T1. Schema, domain, contract and translations

**Scope:** `schema.prisma` and the `add_product_categories` migration ([7](#7-persistence)); `features/products/domain/category.ts` with its tests; `shared/contracts/products.ts` ([8](#8-contracts-between-applications)); every key of [12.3](#123-i18n-keys) in `app/locales.ts` (es and pt-BR); the schema integration test.
**Owns:** `apps/core/prisma/schema.prisma`, `apps/core/prisma/migrations/<generated>_add_product_categories/`, `features/products/domain/category.ts`, `features/products/domain/category.test.ts`, `features/products/infrastructure/category-schema.integration.test.ts`, `shared/contracts/products.ts`, `app/locales.ts`.
**Out of scope:** use cases, repositories, routes, UI; any change to `apps/mobile`; any isolation-module or per-table registry change.
**Acceptance criteria:**
1. In `core_test`, inserting «Polos» and then «pólos » for the same company fails on the unique index; inserting «Polos» for another company succeeds.
2. An assignment linking company A's product with company B's category is rejected by the composite foreign key.
3. `relrowsecurity` and `relforcerowsecurity` are true for both tables and each has its company policy.
4. A save body from an installed mobile build (no `categories`) parses with `saveProductRequestSchema`; a body with `categories: [{ id }, { name: "Polos" }]` parses; `{ id, name }` in one entry is rejected.
5. `pnpm --dir apps/mobile typecheck` and `pnpm --dir apps/mobile test` pass.
**Tests:** [14.1](#141-schema-and-domain-t1); existing `locales.test.ts` parity.
**Depends on:** nothing.

### T2. Categorías screen

**Scope:** list, create, rename, delete use cases; `category-repository.ts`; `product-categories.ts` wiring and logs; route `products/categories` (public and localized) whose loader returns `{ categories: [{ id, name, productCount }] }` for the screen and for the form's fetcher; screen with dialogs, states and confirmations; **Categorías** button in the product list header; `insertCategories` exported from the repository for T5.
**Owns:** `features/products/application/{list-categories,create-category,rename-category,delete-category}.ts` (+ tests), `features/products/infrastructure/category-repository.ts` (+ integration test), `features/products/product-categories.ts`, `features/products/presentation/category-schemas.ts`, `features/products/presentation/categories-screen.tsx` (+ test), `app/routes/product-categories.tsx`, `app/routes.ts`, `app/routes/product-list.tsx` (header button only), `tests/e2e/product-categories.spec.ts`.
**Out of scope:** product form, product save, list column and filter, catalog, MCP.
**Acceptance criteria:**
1. «Nueva categoría» with «pólos » when «Polos» exists closes the dialog with «Ya tenías la categoría «Polos».» and the company keeps one category.
2. Renaming «Casacas» to «polos» shows «Ya tienes otra categoría llamada «Polos».» under the field with the text intact; renaming «polos» to «Polos» succeeds.
3. Deleting «Liquidación» with 8 products shows «Se quitará de 8 productos. Los productos no se eliminan.» and leaves the 8 products.
4. The 101st create shows «Llegaste al máximo de 100 categorías.».
5. Every text comes from `productCategories.*` keys; the pt-BR route shows the Portuguese texts.
**Tests:** [14.2](#142-categorías-screen-t2).
**Depends on:** T1.

### T3. Public catalog

**Scope:** `listCatalogCategories`, category filter in `listCatalogProducts`, main category in `findCatalogProduct`, `browseCatalog` changes, `categoria` parsing and redirects, row, «Ver todas» panel, empty texts and breadcrumb with i18n keys and store theme parts, the opt-in performance test and the catalog E2E. Test data seeds categories and assignments directly in SQL.
**Owns:** `features/products/application/catalog-products.ts`, `features/products/infrastructure/catalog-products-repository.ts`, `features/products/domain/catalog-product.ts`, `features/products/composition.ts`, `features/catalog/application/preview-catalog-cards.ts` (passes `categoryId: null`), `features/catalog/application/browse-catalog.ts` (+ test), `features/catalog/browse-composition.ts`, `features/catalog/presentation/browse-schemas.ts`, `features/catalog/presentation/category-row.ts` (+ test), `app/routes/catalog.tsx`, `app/routes/catalog-product.tsx`, `app/components/catalog-categories.tsx`, `features/catalog/browse-catalog.integration.test.ts`, `features/products/infrastructure/catalog-categories-performance.integration.test.ts`, `tests/e2e/public-catalog-categories.spec.ts`.
**Out of scope:** the store appearance preview (stays without row), migrating existing hardcoded catalog strings, panel screens, MCP.
**Acceptance criteria:**
1. A store with 14 categories with offered products shows «Todos 48», five chips and «Ver todas 14»; each chip count equals what its filter returns. [7]
2. `/?categoria=<deleted id>&q=polo` redirects to `/?q=polo`; `/?categoria=<Polos>&page=3` with one page redirects to `/?categoria=<Polos>`. [9]
3. A store without categories renders the same markup as before around the grid (no row element). [12]
4. The product page of a product in «Polos» and «Liquidación» shows «Catálogo › Polos»; «Polos» links to `/?categoria=<Polos id>`. [1]
5. The index with a category runs exactly one statement more than without categories.
**Tests:** [14.3](#143-public-catalog-t3).
**Depends on:** T1.

### T4. AI assistants

**Scope:** `categoria` in `buscar_productos`, categories in search results and `ver_producto`, new `ver_categorias`, texts and server instructions, tool count tests to ten.
**Owns:** `features/products/application/{search-for-assistant,find-for-assistant,list-categories-for-assistant}.ts` (+ tests), `features/products/infrastructure/{product-search-repository,assistant-categories}.ts` (+ integration tests, including the statement-count test), `features/products/infrastructure/assistant-read.ts` (only the new `AssistantReadOperation` value; the budget stays), `src/composition/assistant-product-capabilities.ts` (+ test), `features/products/composition.ts`, `features/assistants/presentation/tools/{products-tools,products-texts}.ts` (+ tests), `features/assistants/domain/product-projection.ts` (+ test), `features/assistants/presentation/products-tools.integration.test.ts`, `src/composition/assistant-tools.test.ts`, `src/composition/sales-tools.integration.test.ts`.
**Out of scope:** write tools, new scopes, consent screen text, `docs/assistants.md` (promoted at merge).
**Acceptance criteria:**
1. `ver_categorias` on a store with «Polos» (14 products, 12 offered) answers «Polos: 14 productos, 12 en el catálogo». [18]
2. `buscar_productos` with `categoria: "poleras"` answers «Tu tienda no tiene la categoría "Poleras". Categorías de tu tienda: Casacas, Gorras, Polos.» [18]
3. `buscar_productos` with `categoria: "polos"` and a stock filter returns only polos with stock, each with «Categorías: …». [18]
4. A connection lists ten tools without a new scope and no text says categories do not exist.
5. `ver_producto` by SKU of a 100-variant product issues 12 statements with categories; `assistantReadBudget` is unchanged.
**Tests:** [14.4](#144-ai-assistants-t4).
**Depends on:** T1; T3 (shared file `composition.ts` only).

### T5. Product form and save

**Scope:** `resolveCategoryDraft`, assignment adapter, create/save/get changes, request mapping and issue messages, the «Categorías» card with its search (loading the list from T2's route through a fetcher), draft and discard rules, web loaders and actions, the form E2E.
**Owns:** `features/products/application/assign-categories.ts` (+ test), `features/products/infrastructure/product-category-assignments.ts` (+ integration test), `features/products/application/{save-product,create,get}.ts` (+ tests), `features/products/product-editing.ts`, `features/products/presentation/{request-input,messages}.ts` (+ tests), `features/products/presentation/product-categories-card.tsx` (+ test), `features/products/presentation/{product-form.tsx,product-editor-model.ts}` (+ tests), `features/products/infrastructure/save-product.integration.test.ts`, `features/products/infrastructure/create-product.integration.test.ts`, `features/products/presentation/api-routes.integration.test.ts`, `app/routes/product-new.tsx`, `app/routes/product-detail.tsx` (request body and form key), `tests/e2e/products-categories.spec.ts`.
**Out of scope:** the Categorías screen, the list, the catalog, MCP, mobile, `shared/product-variants.ts` (`buildSaveProductBody` stays as it is; the routes add `categories`).
**Acceptance criteria:**
1. A new product saved with «Polos» and «Liquidación» created from the card has both, in that order; the catalog shows it under both and its page shows «Catálogo › Polos». [1]
2. «pol» + Enter with «Polos» existing assigns «Polos»; no «pol» exists afterwards. [3]
3. A `PUT /api/products/:id` body without `categories` changes the price and keeps the categories; its response parses with `saveProductResponseSchema`. [15]
4. A form loaded before another save removed «Polos» saves a description change without restoring «Polos». [16]
5. An 11th chip is impossible in the UI, and a forged body with 11 is rejected with `TOO_MANY_CATEGORIES` and creates nothing.
6. On an existing product, adding «polos» (with «Polos» existing) and saving shows the chip «Polos», leaves no «¿Descartar cambios?» on leaving, and `updatedAt` and `structureVersion` are unchanged.
**Tests:** [14.5](#145-product-form-and-save-t5).
**Depends on:** T1, T2 (route loader and `insertCategories`).

### T6. Panel product list

**Scope:** `categoryId` filter and `categories` names in `listProducts` and the repository list statement, the «Categorías» column, the «Categoría» select inside the search form, empty texts, unknown-category redirect.
**Owns:** `features/products/application/list.ts` (+ test), `features/products/application/repository.ts` (`Criteria` and `ProductRepository` port types), `features/products/infrastructure/repository.ts` (`listPredicates`, `summarySql`; `loadRows` is not changed), `features/products/infrastructure/list.integration.test.ts`, `app/routes/product-list.tsx`, `app/routes/product-list.test.tsx`.
**Out of scope:** «Sin categoría» option, bulk assignment, `/api/products` query or response changes.
**Acceptance criteria:**
1. `/products?category=<Casacas>&search=jean` shows only jean products in «Casacas»; reloading keeps both; the column shows «Casacas, Liquidación» for a product in both. [17]
2. `/products?category=<another company's id>` redirects to `/products` with «Todas las categorías». [13]
3. The `/api/products` response for the same company is byte-for-byte the shape it was before.
**Tests:** [14.6](#146-panel-product-list-t6).
**Depends on:** T1, T2 (`productCategories.list` for the select).

### Final verification

The manual checks of [14.7](#147-pending-manual-checks), screenshots of the four approved mockup surfaces, the counts timing of [15](#15-limits-and-checks-during-implementation), and `scripts/ci.sh` on the integration branch go in the pull request description. On merge, the drafts are promoted into `docs/products.md`, `docs/public-catalog.md` and `docs/assistants.md` (Documentation skill).

## Questions decided by the review gate

These were decided by the implement-task architecture review gate (design and performance reviewers, rounds 1 and 2, 2026-12-04), not by the founder, and are to be confirmed in the final pull request.

| Question | Answer | Who decided and why | Discarded |
| --- | --- | --- | --- |
| The brief asks to register the new tables in `tenant-classification.ts`, which does not exist in the repository. Create it? | No. Isolation is the forced RLS policies, the company policies and the composite foreign keys of the migration; AC 13 is covered by two-company behavior tests in T1, T3, T4 and T6. | Both reviewers: the database-migrations skill says «Do not add table-specific logic to the isolation module or require isolation tests for each new table», and memory records that new tenant tables add no registry; a registry has no runtime cost or benefit. | Creating a tenant classification registry in T1: more files and a convention every later table would need, contradicting the recorded decision. |
| How does a shared catalog link identify the category? | `?categoria=<category UUID>`. | Both reviewers: the product rule only asks that the link identify the category and survive a rename; the lookup is the `(companyId, id)` unique index; an unknown id already degrades to the unfiltered catalog (keep scope simple). | A readable slug plus a short id (`?categoria=polos-3f2a9c`): needs a slug column, its uniqueness and its update on rename, which nobody asked for. |

## Deferred items

None with a real risk of loss, duplication or blocking. Left out as accepted or out of scope: the company limit can be exceeded by one under two simultaneous creates (accepted rare case); category merge, bulk assignment, a «Sin categoría» filter and mobile categories stay out per the product definition.

## Decided unless objected

- Two new tables, `ProductCategory` and `ProductCategoryAssignment`; the main category is the lowest position.
- Uniqueness by a stored `normalizedName` (trim, collapse, strip accents, lowercase); «Piñas» and «Pinas» are one category.
- A duplicate create uses `ON CONFLICT DO NOTHING` and returns the existing category; a rename reads the other category's name before its `UPDATE`.
- The company limit of 100 is checked without a lock; two simultaneous creates can exceed it by one.
- A save that only changes categories does not touch the product row, `updatedAt` or `structureVersion`; the edit form remounts through a key that includes the stored category ids.
- An unknown category id in a save is skipped without an issue; the request caps entries at 50 and raw names at 200 characters.
- Categories are not added to any `/api/products` response; the web gets them through loaders; `buildSaveProductBody` is unchanged.
- The panel list carries `category=<id>`; the catalog carries `categoria=<id>`.
- The catalog reads counts and the page without a shared snapshot transaction; stores without categories skip the scan of their catalog in the counts statement.
- The catalog renders the new keys with a fixed `es` translator.
- `ver_categorias` is the tenth tool, in the products module, scope `products:read`, behind the existing read slots.
- `assistantReadBudget` is unchanged: `ver_producto` by SKU gets the names in the SKU-owner statement and by id in one new statement (both 12).
- The form fetcher and the panel select reuse the categories list with counts; no names-only read.
- A rename waits for in-flight saves that reference the category, and the reverse.
- Limits stay as code constants (web and server share them), not environment variables.
- Initial catalog budget: 100 ms at 5,000 offered products and 100 categories, measured as `core_app` under RLS.
