# Public catalog with one layout per theme: technical design

**Status:** design closed, pending implementation. The review gate's answer to question 1 (section 17) awaits the founder's confirmation in the final pull request. Based on the Todoist task «Refactor del catálogo: un layout por tema sobre data estándar» (`6j7hXQgwCq7pQq8V`), whose closed decisions act as the product definition; there is no product draft. Base: `main` at `5795bb76`, integration branch `jorgeluis594/refactor-del-catalogo-un-layout-por-tema`.

## 1. Technical goal

Today one component tree in `app/routes/catalog.tsx` and `app/routes/catalog-product.tsx` renders the public catalog for the five store themes, and the editor preview draws a separate inert copy in `CatalogPreview`. When done, each theme owns a home layout and a product layout, chosen only by a registry keyed by `StoreThemeId`. Routes keep loaders, meta, headers, validation and the system states; they turn loader data into the standard page data (`HomeData`, `ProductData`), run the stateful hooks (`useCatalogSearch`, `useProductPurchase`) and hand everything to the layout by props. The editor preview mounts the same home layout of the draft theme in an inert view. The rendered DOM of every theme is byte-identical before and after (same elements, classes, `data-store-part`, texts), proved by DOM captures taken on the unmodified code.

```text
loader (wire unchanged) ──► route ──► homeData()/productData() ──► storefrontLayouts[theme].home|product
                              │                                          │ composes shared blocks
                              ├─ useCatalogSearch / useProductPurchase ──┘ (props, no imports of state)
                              └─ ErrorBoundary: «Catálogo no disponible» / load error (common, unthemed)

store-appearance-preview ──► previewHome(draft) → { data, view {kind:"preview"} } ──► storefrontLayouts[draft theme].home (inside the inert wrapper)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | `apps/core` web only. No change to loaders' JSON, shared contracts, CSS, tokens, mobile or database. The public catalog is rendered only by core (mobile has no storefront). |
| Layout registry | `app/storefront/layouts.ts` exports `storefrontLayouts: Readonly<Record<StoreThemeId, StorefrontLayouts>>` with `{ home, product }` per theme. A `Record` over `StoreThemeId` makes a theme without layouts a type error. It is the only importer of the layout files (enforced by `deps:check`). The founder's `{ home, product }` shape is kept, so the home route statically imports the five product layouts, `catalog-product-blocks.tsx`, `CatalogGallery` and the Radix `Dialog` chunk: about 13 KB gzip more preloaded on the buyer's entry page (measured 2026-12-06: `Dialog` chunk 9.5 KB gzip, product route chunk 4.0 KB gzip). Accepted: the buyer usually opens a product next. T1 measures the catalog, product and preview chunks before and after. If the founder wants the home chunk unchanged, the cheap fix is two page-keyed records (`homeLayouts`, `productLayouts`, each `Record<StoreThemeId, …>`) in separate modules. A static registry ships every theme's layouts to every buyer; that is fine for thin files, and heavy custom layouts (Diamond) would need per-theme lazy loading in their own design. |
| Layout files | One folder per theme under `app/storefront/layouts/<theme>/` with `home.tsx` and `product.tsx` (`classic`, `boutique`, `antojo`, `suave`, `noche`, the ids of `shared/store-themes.ts`). Each file is thin: it composes shared blocks and owns only order and page-level structural classes. Today the five are equal in content; that duplication is the point of the decision. |
| Shared blocks | Existing blocks stay where they are and are not duplicated: `CatalogShell`, `CatalogGrid`, `CatalogProductCard`, `CatalogSearchField`, `ProductGridSkeleton`, `CatalogCategoryRow`, `CatalogProductCategories`, `CatalogGallery`, `CatalogCartButton`, `CatalogCartButtonFace`. Markup now inlined in the routes moves to two new block files by page: `app/components/catalog-home-blocks.tsx` and `app/components/catalog-product-blocks.tsx`. |
| Stateful logic | `useCatalogSearch` (debounce, Back/Forward resync, pending states, links) in `app/storefront/use-catalog-search.ts`; `useProductPurchase` (variant selection, quantity, add to cart, notice) in `app/storefront/use-product-purchase.ts`. Named by capability, never by theme. They are called by the route, not by layouts. |
| Standard page data | `HomeData` and `ProductData` in `app/storefront/storefront-data.ts`, composed of the storefront modules store profile, catalog listing and product. Types only plus two pure builders (`homeData`, `productData`) from the existing loader data. The wire does not change. |
| Payment methods module | Not declared now: neither the home nor the product page shows payment methods. The first page that needs them adds a `StorefrontPaymentMethods` module to its data type; the checkout preview keeps `PreviewPaymentMethod`. |
| Editor preview | `store-appearance-preview.tsx` mounts `storefrontLayouts[draft.appearance.theme].home` with `view: { kind: "preview", … }` inside the existing inert wrapper. `CatalogPreview` is deleted. The preview stays inert: `linkHome={false}`, cards without links, read-only search, `CatalogCartButtonFace` (no cart read or write), no navigation and no router submit. `previewHome` in `app/storefront/preview-home.ts` is the single owner of the preview's data and view values. |
| Preview theme switch | Each theme's home is its own component type, so switching the theme in the editor remounts the preview subtree (cards' `<img>` included); drafts within one theme only reconcile. Accepted: a theme switch is a discrete click. A manual check confirms no visible image flash. |
| Cart sheet | The cart sheet (`CatalogCartButton` + `CatalogCartPanel`, and `app/routes/catalog-cart.tsx`) stays a common island outside the registry; layouts only place the button. |
| System states | `ErrorBoundary` of both routes keeps rendering «Catálogo no disponible» (`CatalogMessage`) and the load error (`CatalogLoadError`), unthemed and outside the registry. |
| Themed store states | «Este producto ya no está disponible» (`CatalogUnavailableProduct`) and `StoreNotFound` stay common blocks inside `CatalogShell`, rendered by the route and `root.tsx` without the registry, the same for every theme. |
| Moved texts | Every literal in the moved markup goes through `useCatalogText` (pinned `es`) with new catalog keys whose Spanish text is exactly today's, so the DOM does not change and no hardcoded user-facing string is added. Exhaustive list: home — the pagination aria-label «Páginas del catálogo», «Anterior», «Siguiente», «Página {page}», «Cargando…», `No encontramos productos con "{search}"`, «Borrar búsqueda», «Esta tienda todavía no tiene productos publicados»; product — «Agotado» (product), «· Agotado» (option), «Cantidad», the aria-labels «Quitar uno» and «Agregar uno», «Agregar al carrito», «Tu carrito ya tiene {count} productos distintos», «Ya tienes el máximo disponible en tu carrito», «Agregado al carrito», «Agregado al carrito. Ya tienes el máximo disponible», «Este producto ya no está disponible», «Volver al catálogo» (unavailable product). Texts that already have keys (`catalogCategories.*`, `storePreview.loading`) keep them. The same keys are added in `pt`, as `app/locales.test.ts` requires; the catalog never shows them. Texts already translated keep their current function: `storePreview.loading` is an editor string, not a catalog one, and keeps the request-language `t` (`useTranslation`), so a Portuguese editor still sees Portuguese. |
| Visual equivalence | A DOM capture test (T0) renders 19 scenarios of the home, the product page and the preview in each of the five themes (95 captures), under a Portuguese request language with production escaping, and stores one formatted HTML file per theme and scenario. The test file and the capture directory are committed on the unmodified code before any refactor commit and are frozen: T1 and T2 must leave `git diff --exit-code <T0 commit> --` on both empty. They are deleted in their own final commit of T2, only after the T2 reviewer has verified them green and unchanged on the commit with the T2 code. CSS files are not touched. |
| Layer boundary | Layouts, blocks (every `app/components/catalog-*` file), hooks and data types import no `infrastructure/` module (feature or `src/shared`) and no `composition.ts`; three dependency-cruiser entries enforce it and the registry-only access to layouts (section 12). |
| Observability | No new logs. Route operations (`browse_catalog`, `get_catalog_product`, `get_store_preview`) and their fields stay as they are. |
| Out of scope | Private themes and the Diamond design (next task, built on this one), any voluntary visual change, new modules (legal, reviews), a product-page preview in the editor. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Theme ids | `shared/store-themes.ts` (`storeThemeIds`, `StoreThemeId`, `storeThemes`) | Five themes; tokens per theme. Not modified. |
| Catalog home route | `apps/core/app/routes/catalog.tsx` | Loader returns `BrowseCatalogResult` page + `companyId`, `appearance`, `q`, `page`, `categoryId`. Component mixes search state (lines 59–84: debounce, `POP` resync, `searching`, `turning`, `pageLink`, `categoryLink`) with the markup (search form, category row, grid, pagination `PageLink`, three empty states). `ErrorBoundary` renders the two system states. |
| Product route | `apps/core/app/routes/catalog-product.tsx` | Loader returns `found` (`product`) or `unavailable` (status 404, themed). `FoundProduct` mixes purchase state (lines 75–94: `useCatalogCart`, notice, selection, quantity, `add`) with markup (back link, gallery, name, categories, price, variant fieldsets, quantity group, add button, status notice, description). `UnavailableProduct` and `BackToCatalog` are local. |
| Shared blocks | `apps/core/app/components/catalog-sections.tsx` | `CatalogShell` (sets `StoreTheme` with `surface="catalog"`, header, `linkHome`), `CatalogSearchField`, `CatalogGrid`, `ProductGridSkeleton`, `CatalogProductCard` (inert without `to`), `CatalogProductImage`, `headingFont`, `StoreNotFound`, `CatalogMessage`, `CatalogLoadError`, formatters. |
| Category blocks | `apps/core/app/components/catalog-categories.tsx` | `useCatalogText` (pins `es`), `CatalogCategoryRow` (renders nothing without categories), `CatalogProductCategories`. |
| Cart islands | `apps/core/app/components/catalog-cart.tsx`, `app/lib/catalog-cart-storage.ts` | `CatalogCartButton` (reads cart by `companyId`), `CatalogCartButtonFace` (pure face), `addToCart`, `maxCartLines`, `useCatalogCart`. |
| Gallery island | `apps/core/app/components/catalog-gallery.tsx` | Autonomous; unchanged. |
| Variant rules | `apps/core/src/features/catalog/presentation/variant-selection.ts` | Pure `optionState`, `selectedVariant`. Reused by `useProductPurchase`. |
| Catalog types | `src/features/products/domain/catalog-product.ts` (`CatalogProduct`, `CatalogCard`, `CatalogVariant`), `src/features/products/application/catalog-products.ts` (`CatalogCategory`), `src/features/catalog/application/browse-catalog.ts` (`BrowseCatalogResult`, `CatalogProductResult`) | Reused as module building blocks. |
| Appearance type | `src/features/store-appearance/presentation/store-appearance-schemas.ts` (`PublicStoreAppearance`) | Reused in the store profile. |
| Editor preview route | `apps/core/app/routes/store-appearance-preview.tsx` | Loader returns `StorePreview` (`companyName`, `paymentMethods`). Paints `CatalogPreview` or `CheckoutPreviewPage` from the editor's draft message. |
| Catalog preview | `apps/core/app/components/catalog-preview.tsx` + test | Inert wrapper `div[aria-hidden][inert][data-slot=catalog-preview]`, `CatalogShell linkHome={false}`, `CatalogCartButtonFace` with units of the first card not sold out, read-only search in a `div`, inert cards (real, samples) or `ProductGridSkeleton count={previewCardCount}` + `storePreview.loading` text. No category row, no pagination. |
| Preview protocol | `apps/core/app/components/store-preview/` | Message schema (`StorePreviewMessage`, `catalog` kinds `products`/`samples`/`loading`), `listenForPreviewUpdates`. Unchanged. |
| Theme-looping tests | `src/features/store-appearance/domain/store-themes.test.ts` (pure tokens), `app/components/catalog-gallery.test.tsx` (mounts `CatalogShell` + `CatalogGallery` per theme), `app/components/checkout-sections.test.tsx` (checkout per theme) | Must stay green. Only the gallery test touches a catalog page. |
| Other guards | `store-theme-style.test.ts`, `app/routes/catalog-page.test.tsx`, `catalog-preview.test.tsx`, E2E `public-catalog*.spec.ts`, `store-appearance-preview.spec.ts` | Must stay green; `catalog-preview.test.tsx` moves with the preview (T2). |
| Dependency rules | `apps/core/.dependency-cruiser.cjs` | `web-imports-feature-infrastructure` forbids `app/` → feature infrastructure. No rule for layouts yet. |
| Snapshots | none in `apps/core` | Testing conventions discourage large snapshots; the captures exist only to prove the founder's acceptance criterion and are deleted at the end of T2 (question 1). |
| i18n setup | `app/entry.client.tsx`, `app/middleware/i18next.ts`, `app/locales.ts`, `app/locales.test.ts` | Production uses `interpolation.escapeValue: false`; `es` and `pt` resources; `locales.test.ts` requires the same keys in both. `catalog-page.test.tsx` renders with `lng: "pt"`, fallback `es`. |
| Cart limits | `app/lib/catalog-cart-storage.ts` | `maxCartLines = 30`; `addToCart` returns `line_limit`, `at_limit` or `added` (`clamped`). |

## 4. Gaps this design closes

1. Search and purchase state are mixed with the markup, so a second structure would copy them (section 5, hooks).
2. No registry selects a layout by theme; the routes render one tree for all (section 12).
3. No standard data per page: the markup reads loader shapes directly (section 6).
4. The editor preview draws its own copy of the home instead of the theme's layout (section 5, preview).
5. Nothing proves the DOM is unchanged per theme (section 14, T0).
6. Nothing stops a layout from importing infrastructure or another theme's file (section 12).

## 5. Use cases

There is no new business use case: the refactor only changes web presentation. The units below are presentation operations named by capability.

### `useCatalogSearch` (catalog browsing)

File `app/storefront/use-catalog-search.ts`. Moved verbatim from `catalog.tsx` lines 59–84 plus the link builders.

```ts
export type CatalogSearchControl = Readonly<{
  /** Text in the field; resynced to the address's `q` on Back/Forward (POP). */
  typed: string;
  type: (value: string) => void;
  clear: () => void;
  /** The applied search term (2+ trimmed characters, else ""). */
  active: string;
  /** A navigation of this route is loading a different `q`: the grid shows the skeleton. */
  searching: boolean;
  /** A navigation is loading the same `q` (a page change): pagination is busy. */
  turning: boolean;
  pageLink: (page: number) => string;
  categoryLink: (categoryId: CategoryId | null) => string;
}>;
export function useCatalogSearch(listing: Pick<CatalogListing, "q" | "categoryId">): CatalogSearchControl;
```

Flow: keep `typed` state seeded with `q`; on `location.key` change with `POP`, reset to `q`; debounce 300 ms and `submit` with `replace` and `preventScrollReset` when the term differs from `active`; derive `searching`/`turning` from `useNavigation`; build links keeping category and search as today. `CatalogSearch` is already a domain type in `browse-catalog.ts`, hence the `Control` suffix.

### `useProductPurchase` (product purchase)

File `app/storefront/use-product-purchase.ts`. Moved verbatim from `catalog-product.tsx` lines 75–94.

```ts
export type PurchaseNotice = Readonly<{ text: string; id: number }>;
export type ProductPurchase = Readonly<{
  selection: VariantSelection;
  select: (attribute: string, value: string) => void;   // also clears the notice
  variant: CatalogVariant | null;
  quantity: number;                                       // clamped to [1, max]
  max: number;
  setQuantity: (quantity: number) => void;
  add: () => void;                                        // writes the cart through useCatalogCart
  notice: PurchaseNotice;
}>;
export function useProductPurchase(companyId: string, product: CatalogProduct): ProductPurchase;
```

Outcomes of `add` keep today's texts and order: no variant → nothing; `line_limit` → «Tu carrito ya tiene {maxCartLines} productos distintos»; `at_limit` → «Ya tienes el máximo disponible en tu carrito»; added → cart written, quantity back to 1, «Agregado al carrito» or «Agregado al carrito. Ya tienes el máximo disponible» when clamped. Texts come from `useCatalogText` keys.

### Home page (`app/routes/catalog.tsx`)

1. Loader, `headers`, `handle`, `meta` unchanged.
2. Component: `const page = useLoaderData()`, `const data = homeData(page)`, `const search = useCatalogSearch(data.catalog)`, `const { home: Home } = storefrontLayouts[data.store.appearance.theme]`, render `<Home data={data} view={{ kind: "live", companyId: page.companyId, search }} />`.
3. `ErrorBoundary` unchanged.

### Product page (`app/routes/catalog-product.tsx`)

1. Loader, `headers`, `handle`, `meta` unchanged.
2. `found`: a `FoundProduct` wrapper in the route calls `useProductPurchase(page.companyId, page.product)` and renders `storefrontLayouts[theme].product` with `{ data: productData(page), companyId, purchase }`. The wrapper exists so the hook runs only for a found product.
3. `unavailable`: `<CatalogShell appearance storeName><CatalogUnavailableProduct /></CatalogShell>`, common to all themes.
4. `ErrorBoundary` unchanged.

### Editor preview (`app/routes/store-appearance-preview.tsx`)

1. Loader, message protocol and checkout branch unchanged.
2. Catalog surface: `const { data, view } = previewHome(companyName, draft)`; render `<div aria-hidden="true" inert data-slot="catalog-preview"><Home data={data} view={view} /></div>` with `Home = storefrontLayouts[draft.appearance.theme].home`.
3. `previewHome` (pure, `app/storefront/preview-home.ts`) is the only owner of the preview values. Data: store profile `{ name: companyName, appearance: draft.appearance }`; listing with `items` = real cards (`products`), `sampleCatalogCards` (`samples`) or `[]` (`loading`), `categories: []`, `total: 0`, `active: null`, `categoryId: null`, `q: ""`, `page: 1`, `hasMore: false`. View: `{ kind: "preview", loading: draft.catalog.kind === "loading", cartUnits }`, where `cartUnits` is 1 when some card is not sold out, else 0 (today's rule, moved from `CatalogPreview`). It lives in its own module so the editor fixtures (`sampleCatalogCards` from `preview-fixtures.ts`) never reach the public routes' chunks.
4. Inertness: the route never calls `useCatalogSearch`, `useCatalogCart` or `useProductPurchase`; preview-view blocks render no `Link`, no `form`, no `CatalogCartButton`; the wrapper keeps `inert` and `aria-hidden`.
5. A theme switch in the draft changes the layout component type and remounts the preview subtree (accepted, section 2). Within one theme, each draft message runs `previewHome` and reconciles the same tree: the repaint cost is today's plus one pure call over at most three cards. The layout is never keyed by the draft, which would turn every color or font change into a remount.

## 6. Domain and typing

All in `app/storefront/storefront-data.ts` (web presentation; no `shared/` because only the web consumes it).

```ts
/** Store profile module: who the store is and how it looks. */
export type StoreProfile = Readonly<{ name: string; appearance: PublicStoreAppearance }>;

/** A grid card: the buyer catalog card, or a preview/sample card whose id is not a product id. */
export type StorefrontCard = Omit<CatalogCard, "id"> & Readonly<{ id: string }>;

/** Catalog listing module: one page of the catalog with its filter row. */
export type CatalogListing = Readonly<{
  items: readonly StorefrontCard[];
  hasMore: boolean;
  page: number;
  q: string;
  categories: readonly CatalogCategory[];
  total: number;
  active: CatalogCategory | null;
  categoryId: CategoryId | null;
}>;

export type HomeData = Readonly<{ store: StoreProfile; catalog: CatalogListing }>;
/** Product module is the existing `CatalogProduct`. */
export type ProductData = Readonly<{ store: StoreProfile; product: CatalogProduct }>;

export function homeData(page: CatalogLoaderPage): HomeData;          // pure, from the home loader data
export function productData(page: FoundProductPage): ProductData;      // pure, from the product loader data
```

In `app/storefront/preview-home.ts`, separate from the public data module:

```ts
export type PreviewHome = Readonly<{ data: HomeData; view: Extract<HomeView, { kind: "preview" }> }>;
export function previewHome(storeName: string, draft: StorePreviewMessage): PreviewHome; // pure
```

`CatalogLoaderPage` and `FoundProductPage` are the loader return types inferred by React Router (`SerializeFrom`), not new declarations. The builders only reshape fields: they parse nothing in render (the home re-renders on every keystroke), and they reuse the loader's `items`, `categories`, `active` and `product` by reference, with no `map`, spread or copy. `CatalogCategoryRow` memoizes on `categories` and runs its scroll-into-view effect on `[activeId, categories]`, and `CategoriesPanel` memoizes its sort on `categories`; a new array per keystroke would recompute them and snap a sideways-scrolled chip row back to the active chip at each letter, which the DOM captures cannot see. The `homeData` test asserts the identity. `StorefrontCard.id` is a plain `string`, so cards need no brand; category and product ids arrive typed from the loader. Justification per new type:

| Type | Why an existing one does not work |
| --- | --- |
| `StoreProfile` | The loader spreads `storeName` and `appearance` at the top level; the preview has `companyName`. One name joins both. |
| `StorefrontCard` | `CatalogCard.id` is a `ProductId`; preview and sample cards have plain string ids. `CatalogProductCard` already takes `Omit<CatalogCard, "id">`. |
| `CatalogListing` | `BrowseCatalogResult` lacks `q`, `page`, `categoryId` (added by the loader) and carries `kind`. |
| `HomeData`, `ProductData` | The page contracts the founder asked for; layouts read nothing else. |
| `HomeView` | The home renders live (router, cart) or inert (preview); a discriminated union avoids boolean flags spread across blocks. |
| `PreviewHome` | One return for the preview's data and view, so a single function owns both. |
| `CatalogSearchControl`, `ProductPurchase`, `PurchaseNotice` | Return types of the hooks; nothing equivalent exists. |
| `StorefrontLayouts`, layout props | The registry contract. |

Layout contract in `app/storefront/layouts.ts`:

```ts
export type HomeView =
  | Readonly<{ kind: "live"; companyId: string; search: CatalogSearchControl }>
  | Readonly<{ kind: "preview"; loading: boolean; cartUnits: number }>;
export type HomeLayoutProps = Readonly<{ data: HomeData; view: HomeView }>;
export type ProductLayoutProps = Readonly<{ data: ProductData; companyId: string; purchase: ProductPurchase }>;
export type StorefrontLayouts = Readonly<{ home: ComponentType<HomeLayoutProps>; product: ComponentType<ProductLayoutProps> }>;
export const storefrontLayouts: Readonly<Record<StoreThemeId, StorefrontLayouts>>;
```

`companyId` is a live-only concern (the cart key), so it lives in the live view and the product props, not in `StoreProfile`; the preview loader does not need to return it.

| Layer | Types and authority |
| --- | --- |
| Feature domain/application (`src/features/*`) | `CatalogProduct`, `CatalogCard`, `CatalogCategory`, `CatalogVariant`; imported as types only. |
| Feature presentation | `PublicStoreAppearance`, `variant-selection` rules. |
| Web storefront (`app/storefront/`) | Page data, hooks, registry, layouts. |
| Web components (`app/components/`) | Blocks; they receive data and callbacks by props. |

## 12. Code organization

| File | Change |
| --- | --- |
| `app/storefront/storefront-data.ts` | New: module and page types, `homeData`, `productData`. |
| `app/storefront/preview-home.ts` | New: `PreviewHome`, `previewHome` (T2). |
| `app/storefront/use-catalog-search.ts` | New hook, logic moved from `catalog.tsx`. |
| `app/storefront/use-product-purchase.ts` | New hook, logic moved from `catalog-product.tsx`. |
| `app/storefront/layouts.ts` | New registry and layout prop types. |
| `app/storefront/layouts/<theme>/home.tsx`, `product.tsx` (×5) | New thin layouts. |
| `app/components/catalog-home-blocks.tsx` | New: `CatalogHomeShell` (`CatalogShell` with live `CatalogCartButton` + `linkHome`, or preview `CatalogCartButtonFace` + `linkHome={false}`), `CatalogHomeSearch` (live `form[role=search]` bound to the control, or a `div` with a read-only field and `tabIndex={-1}`), `CatalogHomeCategories` (live `CatalogCategoryRow`; preview nothing), `CatalogHomeResults` (live skeleton, grid with linked cards, pagination with `PageLink`, the three empty states; preview inert cards or `ProductGridSkeleton count={previewCardCount}` + the `storePreview.loading` text through the request-language `t`). |
| `app/components/catalog-product-blocks.tsx` | New: `CatalogBackLink`, `CatalogProductSummary` (name, categories, price, «Agotado»), `CatalogVariantPicker`, `CatalogQuantityPicker`, `CatalogAddToCart`, `CatalogPurchaseNotice`, `CatalogProductDescription`, `CatalogUnavailableProduct`. Each takes `ProductPurchase`/`ProductData` parts by props. |
| `app/routes/catalog.tsx`, `app/routes/catalog-product.tsx` | Keep loader/meta/headers/handle/ErrorBoundary; render through the registry. |
| `app/routes/store-appearance-preview.tsx` | Catalog surface mounts the registry home in preview view. |
| `app/components/catalog-preview.tsx` + test | Deleted; its tests move to the preview route test. |
| Catalog locale resources (`app/locales.ts`, `es` and `pt`) | New catalog keys for the moved strings: `es` with today's exact text, `pt` translated (required by `locales.test.ts`, never shown by the catalog). |
| `app/routes/catalog-cart.tsx`, `app/components/catalog-cart.tsx` | Unchanged: the cart sheet stays a common island outside the registry. |
| `apps/core/.dependency-cruiser.cjs` | Two rules (below). |
| `shared/store-themes.ts` | Unchanged. |

A classic layout, to fix the shape (the other four are equal today):

```tsx
export function ClassicHome({ data, view }: HomeLayoutProps) {
  return <CatalogHomeShell store={data.store} view={view}>
    <CatalogHomeSearch view={view} />
    <CatalogHomeCategories catalog={data.catalog} view={view} />
    <CatalogHomeResults catalog={data.catalog} view={view} />
  </CatalogHomeShell>;
}
```

The product layout owns the `article` grid (`grid gap-6 md:grid-cols-2 md:gap-10`) and the column (`flex flex-col gap-5`, inner `flex flex-col gap-1`), because structural styling lives in the layout; blocks keep their own classes. No layout brings a stylesheet; `store-theme.css` and the tokens are untouched.

Dependency rules added to `.dependency-cruiser.cjs`: three `forbidden` entries (the layout rule needs two, because dependency-cruiser's `$1` back-reference needs a capture group in `from.path`, which the general case has not):

- `storefront-imports-adapter`: from `^app/storefront/` and `^app/components/catalog-` (not tests) to `/infrastructure/` (feature or `src/shared`) or `^src/features/[^/]+/[a-z-]*composition\.ts$` is an error. Presentation receives data; it never reaches adapters. Widening to every `catalog-` component covers the existing blocks layouts compose (`catalog-sections`, `catalog-categories`, `catalog-cart`, `catalog-gallery`); none of them violates it today, so the known-violations baseline does not grow. The pattern also matches `catalog-publication-card.tsx`, a seller-panel component: it imports no adapter and the constraint is right for it too, so it stays covered on purpose; the rule's comment says it covers every `catalog-` component, not only the storefront.
- `storefront-layout-outside-registry`: from any file that is not `^app/storefront/layouts\.ts$`, not under `^app/storefront/layouts/` and not a test, to `^app/storefront/layouts/` is an error.
- `storefront-layout-imports-other-theme`: from `^app/storefront/layouts/([^/]+)/` to `^app/storefront/layouts/` with `pathNot: ^app/storefront/layouts/$1/` is an error. This entry has no test exemption: tests under a theme folder obey it too (no planned test needs another theme's layout; the gallery loop goes through the registry). Layouts are chosen only by the registry, and one theme's layout never imports another theme's (no shared structure between themes; shared parts are blocks in `app/components/`).

## 13. Observability

No new events. The existing request operations stay byte-identical:

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| request summary of `browse_catalog` | as today | `catalog.tsx` loader | `["operation", "categoryFilter", "outcome", "storeAppearance", "storeTheme"]` |
| request summary of `get_catalog_product` | as today | `catalog-product.tsx` loader | `["operation", "outcome", "storeAppearance", "storeTheme"]` |
| request summary of `get_store_preview` | as today | `store-appearance-preview.tsx` loader | `["operation", "outcome"]` |

Layouts, blocks and hooks log nothing (they run in the browser). Never logged: buyer search text, cart contents, product names.

## 14. Tests

### DOM equivalence (core unit, jsdom) — `app/routes/storefront-dom-equivalence.test.tsx`

Setup, fixed by T0 and frozen with the captures:

- **Seams:** the routes' default exports through `createRoutesStub` with stubbed loaders, and the preview route with its loader stubbed and each draft delivered as a `MessageEvent` from `window` with the page origin. These seams survive the refactor.
- **i18n:** the production resources (`app/locales.ts`) on an instance with `lng: "pt"`, `fallbackLng: "es"` and `interpolation: { escapeValue: false }`, as in `entry.client.tsx` and `middleware/i18next.ts`. A moved catalog string read through the request-language `t` then shows Portuguese and fails; `storePreview.loading` moved to `useCatalogText` shows Spanish and fails; an interpolated text (`No encontramos productos con "…"`, `{name}` in the category texts) is compared with the escaping buyers get. Fixture search text and names include a quote and an accent (`polo "rojo" ñandú`).
- **Fixtures:** fixed ids, no random UUIDs, no image URLs except the product gallery fixture (two photos). The listing has a «Desde» card, a sold-out card and a normal card; categories with one active chip where the scenario needs it. The full product has two attributes, one option sold out, categories and a multi-line description.
- **Determinism and isolation:** `localStorage` is cleared before every test and seeded only by the scenarios that need a cart; fake timers are enabled only in the scenarios that type into the search, faking only `setTimeout`/`clearTimeout` (`toFake`) and restored in the same test, so React Router, React's scheduler and `waitFor` keep real timers and a failure reads as a DOM diff, not a timeout; "a new search loads" may instead navigate to `?q=` with the held loader and no debounce; pending navigations use a held loader promise that the test resolves at teardown; each test unmounts its root. Order-independent: the suite passes with `--sequence.shuffle`.
- **Format:** the container formatted one element per line (tag, attributes in source order, trimmed text). React `useId` tokens are renumbered by first appearance (`id-1`, `id-2`, …) wherever they occur, in attributes and in text, including the inline `<style>` that `StoreTheme` writes with its scope (`[data-store-theme="<scope>"]`, `html:has(...)`). Under `createRoot`, `useId` is a global counter, so the raw value depends on mount order and on what earlier tests consumed; renumbering removes that while a reference (`aria-labelledby`, `aria-controls`, the `StoreTheme` scope) that points at the wrong element still fails. Inline `<style>` is otherwise kept verbatim.
- **Self-contained:** fixtures, i18n setup, formatter, renumbering and every helper the suite owns live in the frozen test file; it imports only production code, test libraries and the locale resources. No helper module that a later task could change outside the freeze.
- **Not captured:** portaled content outside the container (cart sheet, category panel, gallery lightbox). Their code does not change in this refactor.
- **Storage:** `toMatchFileSnapshot` in `app/routes/__storefront-dom__/<theme>/<scenario>.html`.

Home (8 scenarios):

- `test.each(storeThemeIds)("the %s home first page with categories, a «Desde» card, a sold-out card and a next page renders the captured DOM")`
- `test.each(storeThemeIds)("the %s home middle page with both pagination steps renders the captured DOM")`
- `test.each(storeThemeIds)("the %s home while the next page loads shows «Cargando…», aria-busy and both steps disabled in the captured DOM")`
- `test.each(storeThemeIds)("the %s home while a new search loads shows the skeleton in the captured DOM")`
- `test.each(storeThemeIds)("the %s home with a search without results outside a category renders the captured DOM")`
- `test.each(storeThemeIds)("the %s home with a search without results inside a category renders the captured DOM")`
- `test.each(storeThemeIds)("the %s home with an empty category renders the captured DOM")`
- `test.each(storeThemeIds)("the %s home of a store without products renders the captured DOM")`

Product (8 scenarios):

- `test.each(storeThemeIds)("the %s product page opened directly, with variants, a sold-out option, categories, two photos and a description renders the captured DOM")`
- `test.each(storeThemeIds)("the %s product page opened from the catalog renders the back control as a button in the captured DOM")`
- `test.each(storeThemeIds)("the %s product page after adding a selected variant shows «Agregado al carrito» in the captured DOM")`
- `test.each(storeThemeIds)("the %s product page adding past the available stock shows the clamped notice in the captured DOM")`
- `test.each(storeThemeIds)("the %s product page with a cart of 30 distinct lines shows the line-limit notice in the captured DOM")`
- `test.each(storeThemeIds)("the %s product page with the variant's maximum already in the cart shows the at-limit notice in the captured DOM")`
- `test.each(storeThemeIds)("the %s sold-out product with one variant and no description renders the captured DOM")`
- `test.each(storeThemeIds)("the %s unavailable product page renders the captured DOM")`

Editor preview (3 scenarios):

- `test.each(storeThemeIds)("the %s editor preview with real cards, the first sold out, renders the captured DOM")`
- `test.each(storeThemeIds)("the %s editor preview with sample cards renders the captured DOM")`
- `test.each(storeThemeIds)("the %s editor preview while cards load renders the captured DOM")`

### Registry and routes (core unit)

- `test("every store theme has a home and a product layout in the registry")`
- `test("the catalog route renders the home layout the registry returns for the store theme, with the standard home data")` (registry module mocked with a stub layout)
- `test("the product route renders the product layout the registry returns for the store theme, with the standard product data")`
- `test("the unavailable product page renders the common block in the store theme without asking the registry")`
- `test("the catalog routes keep «Catálogo no disponible» for a 404 and the load error otherwise, without the store theme")`
- `test("the editor preview mounts the home layout of the draft theme and switches when the draft theme changes")`

### Hooks (core unit)

- `test("useCatalogSearch submits the search 300 ms after typing two or more characters, keeping the category")`
- `test("useCatalogSearch resets the field to the address search after Back and does not resubmit the old text")`
- `test("useCatalogSearch page and category links keep the search and drop the page when changing category")`
- `test("useProductPurchase adds the selected variant with the clamped quantity and resets the quantity to one")`
- `test("useProductPurchase reports the line limit and the max-in-cart cases without writing the cart")`
- `test("useProductPurchase clears the notice when an option is selected")`

### Standard data (core unit)

- `test("homeData builds the store profile and the listing from the home loader data")`
- `test("homeData reuses the loader's items, categories and active category by reference")` (`toBe`, not `toEqual`)
- `test("productData reuses the loader's product by reference")`
- `test("previewHome draws real cards, sample cards or no cards with a loading view, and one cart unit only when a card is not sold out")`

### Preview inertness (core unit, moved from `catalog-preview.test.tsx`)

- `test("the preview home has no link, form or live cart button and keeps the inert hidden wrapper")`
- `test("the preview cart face stands for the first product that is not sold out and shows no units when all are")`
- `test("the preview writes nothing to the buyer cart storage")`

### Theme-looping tests

- `catalog-gallery.test.tsx`: `test("the gallery and lightbox apply no photo filter in any of the five themes")` mounts the product layout of each theme from the registry instead of `CatalogShell` + `CatalogGallery`.
- `checkout-sections.test.tsx` and `store-themes.test.ts`: unchanged (checkout and tokens are not in the registry) and green.

### Existing suites that must stay green

`catalog-page.test.tsx`, `catalog-sections.test.tsx`, `catalog-cart.test.tsx`, `store-theme-style.test.ts`, `store-appearance-editor.test.tsx`, preview protocol tests; E2E `public-catalog.spec.ts`, `public-catalog-theme.spec.ts`, `public-catalog-categories.spec.ts`, `store-appearance-preview.spec.ts`, `store-appearance.spec.ts`.

### Pending manual checks

- In the Apariencia editor, switch across the five themes and confirm the catalog preview paints each one and cannot be clicked, typed into or navigated.
- With real product cards with photos in the preview, switch themes and confirm the photos do not visibly flash (the accepted remount).
- On a brand host, open home, search, paginate, filter, open a product, add to cart in one theme, and Back/Forward between searches.

## 15. Limits and checks during implementation

- The captures must be produced from the unmodified code: T0 lands before any other commit of this refactor. The proof is frozen as two paths, and T1 and T2 must leave both unchanged, verifiable by the reviewer with:
  `git diff --exit-code <T0 commit> -- apps/core/app/routes/storefront-dom-equivalence.test.tsx apps/core/app/routes/__storefront-dom__`
  Running Vitest with `-u` in T1/T2 is forbidden; a capture mismatch is a refactor bug, not a capture to refresh, and editing a fixture, the i18n setup, the normalization or the scenario list is equally forbidden.
- The deletion of the test and its captures is the last commit of T2, alone, made only after the T2 reviewer has run the suite green and the `git diff --exit-code` above empty on the commit with the T2 code. The history then shows they passed unchanged before removal.
- Verify that `toMatchFileSnapshot` fails on a missing file in CI mode, so a deleted capture cannot pass silently.
- The `useId` renumbering touches only React-generated id values; any other attribute difference fails.
- React Router's serialized loader types must flow into `homeData`/`productData` without `as` and without parsing in render. If a branded id loses its brand through serialization, typecheck shows it; the fix is in the type (the field is a plain `string` where only used as a key or link), never a Zod parse per render.
- T1 measures, before and after, the gzip sum of every JS file each route preloads (the route's `module` plus its `imports` in React Router's client manifest `build/client/assets/manifest-<hash>.js`, `window.__reactRouterManifest.routes["routes/catalog"]`, `["routes/catalog-product"]`, `["routes/store-appearance-preview"]`), for the catalog, product and preview routes. `build/client/.vite/manifest.json` does not survive the React Router build and the Vite config is not changed to keep it. The entry and parent-route imports (`root`, `routes/catalog-layout`) are left out: they are equal before and after. Sizing only the `catalog-*.js` file would miss the growth, because Rollup moves the blocks and layouts shared with the product route into shared chunks. The expected growth of the catalog route's preload set is about 13 KB gzip (section 2); a larger growth is reported in the pull request.
- `CatalogHomeResults` in preview view receives `previewCardCount` from `src/features/catalog/application/preview-catalog-cards` (an application constant, allowed by the layer rules).
- `deps:check` runs with `--ignore-known`; the new rules must not add entries to the known-violations baseline.
- Diamond builds on the registry and the blocks: nothing here anticipates it (no private-theme field, no extra registry key).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T0 (DOM captures on unmodified code)
Wave 2: T1 (registry, data, hooks, blocks, five layouts, public routes)   ← depends on T0
Wave 3: T2 (editor preview mounts the home layout)                          ← depends on T1
```

The waves are sequential because each task edits the files the next one builds on (T1 creates the registry and home blocks that T2 mounts). Every task leaves `pnpm --dir apps/core test:unit`, `typecheck`, `lint`, `deps:check` and `pnpm --dir apps/mobile test`, `typecheck` green. Until the final commit of T2, `git diff --exit-code <T0 commit> -- apps/core/app/routes/storefront-dom-equivalence.test.tsx apps/core/app/routes/__storefront-dom__` is empty.

### T0. DOM captures per theme before the refactor

**Scope:** `app/routes/storefront-dom-equivalence.test.tsx` and its capture files `app/routes/__storefront-dom__/<theme>/<scenario>.html`, written against the current `catalog.tsx`, `catalog-product.tsx` and `store-appearance-preview.tsx` default exports (the seams that survive the refactor), with the i18n setup, fixtures, isolation, formatter and `useId` renumbering of section 14. Commit the test and the 95 captures generated from unmodified code; the commit hash is the `<T0 commit>` of T1 and T2.
**Out of scope:** any change to production code, CSS or other tests.
**Acceptance criteria:**
1. The suite runs 19 scenarios × 5 themes = 95 tests, all green, and each writes or compares one HTML file.
2. Changing one class in `CatalogProductCard` locally makes every capture that renders product cards fail with a readable line diff: the home first page and middle page, the home while the next page loads, and the preview with real cards and with sample cards (checked and reverted, not committed).
3. Locally reading `catalogCategories.seeAllProducts` (a key that already exists in `es` and `pt`) through the request-language `t` makes the empty-category captures fail with Portuguese text, and reading `storePreview.loading` through `useCatalogText` makes the preview-loading captures fail with Spanish text (checked and reverted).
4. Running the suite twice, and once with `--sequence.shuffle`, produces no change in the captures; `localStorage` is empty after each test and no timer or pending loader is left.
**Tests:** the nineteen `test.each(storeThemeIds)` titles of "DOM equivalence".
**Depends on:** nothing.

### T1. One layout per theme for the public home and product page

**Scope:** `app/storefront/storefront-data.ts`, `use-catalog-search.ts`, `use-product-purchase.ts`, `layouts.ts`, `layouts/<theme>/home.tsx` and `product.tsx` for the five themes; `app/components/catalog-home-blocks.tsx` (live and preview views; the preview view is exercised in T2) and `catalog-product-blocks.tsx`; `catalog.tsx` and `catalog-product.tsx` rendering through the registry; new `es` and `pt` catalog locale keys for moved strings; the three dependency-cruiser entries; `catalog-gallery.test.tsx` mounting each theme's product layout; the registry, routes, hooks and `homeData`/`productData` tests; the before/after chunk-size check of section 15.
**Out of scope:** the editor preview and `catalog-preview.tsx`; `preview-home.ts`; any CSS, token, loader, contract or visible text change; the cart sheet; `StoreNotFound` in `root.tsx`; the test file and captures of T0.
**Acceptance criteria:**
1. All 80 home and product captures of T0 pass, and `git diff --exit-code <T0 commit> -- apps/core/app/routes/storefront-dom-equivalence.test.tsx apps/core/app/routes/__storefront-dom__` exits 0.
2. With the store theme set to `noche`, the catalog route renders `storefrontLayouts.noche.home` (registry-mocked test), and the product route `storefrontLayouts.noche.product`.
3. `grep` finds one `CatalogProductCard` and one `CatalogCartButton` definition; no layout file defines a component other than its page.
4. A layout importing `@core/src/features/catalog/browse-composition` or a file under `infrastructure/` fails `deps:check`; a route importing `app/storefront/layouts/classic/home.tsx` directly fails `deps:check`.
5. Typing «polo» on the home submits once after 300 ms; Back restores the previous search text; adding a product with 3 units left and quantity 5 shows «Agregado al carrito. Ya tienes el máximo disponible».
6. A 404 from the loader shows «Catálogo no disponible» and a 503 the load error, both without `data-store-theme-id`.
7. `app/locales.test.ts` passes with the new keys present in `es` and `pt`.
8. The pull request reports the gzip sum of each route's full preload set (catalog, product, preview) before and after, measured as in section 15; the catalog route grows by about 13 KB gzip or the difference is explained.
9. A layout or a test file under `app/storefront/layouts/boutique/` (the cross-theme entry has no test exemption) importing `app/storefront/layouts/classic/home.tsx` fails `deps:check`.
**Tests:** "Registry and routes" (except the editor preview title), "Hooks", `homeData` from "Standard data", the gallery theme loop; existing suites listed in section 14.
**Depends on:** T0.

### T2. The editor preview mounts the active theme's home layout

**Scope:** `store-appearance-preview.tsx` catalog surface through `storefrontLayouts[draft.appearance.theme].home` with the view and data from `previewHome`; `app/storefront/preview-home.ts`; delete `catalog-preview.tsx` and move its tests into `app/routes/store-appearance-preview.test.tsx` (new) as the "Preview inertness" titles plus the editor preview registry title and the `previewHome` test. As its last commit, alone, after the reviewer's verification: delete `app/routes/storefront-dom-equivalence.test.tsx` and `app/routes/__storefront-dom__/`.
**Out of scope:** the checkout preview, the preview protocol and schemas, the editor (`store-appearance-settings.tsx`), a product-page preview, avoiding the remount on theme switch.
**Acceptance criteria:**
1. On the commit with the T2 code (before the deletion commit), all 95 captures of T0 pass and `git diff --exit-code <T0 commit> -- apps/core/app/routes/storefront-dom-equivalence.test.tsx apps/core/app/routes/__storefront-dom__` exits 0; the T2 reviewer verifies both before the deletion commit is made.
2. A draft with theme `antojo` then `suave` repaints the preview with each theme's home layout without reload.
3. The preview HTML contains no `<a `, no `<form`, `tabindex="-1"` on the search and cart face, and the `inert` hidden wrapper; `localStorage` stays empty after rendering the preview with cards.
4. With the editor in Portuguese, the preview while cards load shows the Portuguese `storePreview.loading` text.
5. No JS file in the catalog or product route's preload set contains the fixture literal «Producto de ejemplo», while the preview route's set does (checked through `build/client/assets/manifest-<hash>.js` as in section 15; minified identifiers make a search for `sampleCatalogCards` meaningless).
6. `store-appearance-preview.spec.ts` stays green.
7. The final commit removes only the capture test and its directory.
**Tests:** "Preview inertness", "the editor preview mounts the home layout of the draft theme and switches when the draft theme changes", `previewHome`.
**Depends on:** T1.

### Final verification

The pending manual checks of section 14 in the Apariencia editor and on a brand host, with screenshots of the five themes' home and product page attached to the pull request. On merge, the draft is promoted into `docs/public-catalog.md` (layouts, registry, page data, preview) following the Documentation skill, and deleted.

## 17. Questions decided by the review gate

Pending the founder's confirmation in the final pull request. The round-1 reviewers disagreed (design: keep; performance: delete); the coordinator decided, and both reviewers of rounds 2 and 3 confirmed the answer.

```
1. What happens to the DOM capture test after this refactor merges?
   Answer: (1) The test and its 95 captures prove this refactor and are deleted in their own final commit of T2,
   only after the T2 reviewer has verified them green and unchanged since T0 on the commit with the T2 code.
   Decided by: the coordinator, confirmed by the design and performance reviewers in rounds 2 and 3.
   Reason: docs/testing-conventions.md discourages large snapshots; the Diamond task, which deliberately changes
   visuals, can add its own guard in its design.
   Discarded: (2) keep them as a permanent guard; every intended visual change would need a refresh of ~95 HTML files.

Decided unless objected:
- Registry in `app/storefront/layouts.ts` with the founder's `{ home, product }` shape, layouts in
  `app/storefront/layouts/<theme>/{home,product}.tsx`, hooks and page data in `app/storefront/`, preview values in
  `app/storefront/preview-home.ts`; new blocks in `app/components/catalog-home-blocks.tsx` and `catalog-product-blocks.tsx`.
- The home route preloads about 13 KB gzip more (product layouts, gallery, dialog) because of the `{ home, product }`
  registry; accepted and measured in T1 as the gzip sum of the route's full preload set. The fix if unwanted: two page-keyed records in separate modules.
- The home layout takes a `HomeView` union (`live` | `preview`) so the editor preview mounts the same layout; inertness
  is decided in the shared blocks and the route's inert wrapper, not per theme. `previewHome` is its single owner.
- A theme switch in the editor remounts the preview subtree; accepted, with a manual check for image flash. Repaints
  within one theme cost the same as today; the layout is never keyed by the draft.
- `homeData`/`productData` reuse the loader's arrays and objects by reference (asserted with `toBe`), so the category
  row's memos and scroll effect do not re-run on each search keystroke.
- `companyId` (cart key) lives in the live view and product props, not in `StoreProfile`, so the preview loader is unchanged.
- No payment-methods module is declared until a page shows payment methods.
- «Este producto ya no está disponible», `StoreNotFound` and the cart sheet stay common in the store theme, outside the
  registry; only «Catálogo no disponible» and the load error stay unthemed.
- Every literal in the moved markup (exhaustive list in section 2) goes through `useCatalogText` with today's exact
  Spanish text, with `pt` keys added;
  `storePreview.loading` keeps the request-language `t`.
- The DOM captures render under `pt` with production escaping, cover 19 scenarios per theme, renumber `useId` tokens
  also inside the theme's style text, keep every helper inside the test file, fake only `setTimeout`/`clearTimeout`
  in the typing scenarios, and are frozen (test file and captures) by `git diff --exit-code` against the T0 commit in T1 and T2.
- Three dependency-cruiser entries: no `app/storefront/` or `app/components/catalog-` file (seller-side
  `catalog-publication-card.tsx` included on purpose) imports infrastructure or a composition; only the registry imports
  layout files (one entry), and a theme's layout or test imports only its own folder (one entry, without test exemption).
- Three sequential tasks (captures, public pages, preview); no parallel wave, because each builds on the files of the previous one.
```

## 18. Deferred items

- Per-theme lazy loading of layouts: not needed for thin files; the Diamond design decides it if its layouts are heavy (section 2).
- Splitting the registry into page-keyed records to keep product code out of the home's preload set: only if the founder rejects the accepted ~13 KB gzip (section 2).
- A permanent DOM guard for the five public themes: the Diamond design decides it (section 17).
- A `StorefrontPaymentMethods` module: added by the first page that shows payment methods.

None of these risks loss, duplication or blocking; no Todoist task is proposed.
