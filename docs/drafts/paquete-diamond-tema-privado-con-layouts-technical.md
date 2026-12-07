# Private store theme with home content and WhatsApp (Diamond package): technical design

**Status:** design closed, pending implementation of T7 (T7 architecture gate rounds 1 and 2 applied, see «Questions decided by the review gate»). T0a–T6 are merged (HEAD includes PR #511). During implementation the founder moved the product listing to `/productos` for every store and made `/` the store home (product draft commit cc74247e); §5.9 designs that move and T7 implements it, removing `vista=todos`. The palette question (§17) was answered by the founder on 2026-12-07: option B; T6 applies it after T0b. Architecture gate rounds 1 and 2 applied (see «Questions decided by the review gate»). Based on `docs/drafts/paquete-diamond-tema-privado-con-layouts.md` (closed product definition, commit 7b924cf1). Base: branch `jorgeluis594/paquete-diamond-tema-privado-con-layouts` at 7b924cf1, which contains the storefront layout registry of PR #491 ([Public catalog · Storefront layouts](../public-catalog.md#storefront-layouts)). Todoist task 6j7hXQpC7CcGMX7V.

"Diamond" names the package in documents and tasks only. Code, data, logs and public HTML use the neutral private theme id `rosa`.

## 1. Technical goal

A company can carry a private theme id next to its saved public theme. When the id exists in the private registry of `apps/core`, the store appearance read resolves it as the rendered theme, so the catalog, the checkout and the editor preview paint its tokens and the catalog routes mount its own home and product layouts from the same layout registry. Operations assign the id and load the home content (announcement, hero image, sections switch, chat number) with two scripts under the company's tenant context. The catalog loaders read the home content in parallel with the appearance. Every store's product listing lives at `/productos`; `/` is the store home, which only a layout with a store home (`rosa`) renders. On `/`, once the content shows the switch on, the store home browse reads the category counts and, when at least 2 categories qualify, reads in parallel the 8 newest offered cards («Nuevo ingreso») and the sections (the 4 newest offered products per qualifying category, with one new LATERAL query). When the layout has no store home or the home has nothing to show, `/` redirects temporarily to `/productos`; `/` with a listing filter redirects permanently to `/productos` with the same filters. Any other read failure, and a hero image that fails to load in the browser, renders the page without the failed piece.

```text
ops scripts ──► CompanyCheckoutAppearance.customThemeId          (assign-store-design.ts)
            └─► CompanyStorefrontContent (1:1, RLS)                (storefront-content.ts)

brand host request
  /?q|categoria|page ──► 301 /productos?<same filters>
  / (store home)  ── storeAppearance.getPublic ──► theme = private id if registered, else public theme
                     no storeHome layout ──► 302 /productos   (no content read, no browse)
                  ── storefrontContent.read ──► none | failed | switch off ──► 302 /productos   (no browse)
                  ── catalogBrowse.storeHome ──► counts ──► plan (<2 categories) ──► 302 /productos   (no card read)
                                                         └─► 8 newest cards ∥ LATERAL «4 newest per category» ──► home
  /productos (listing) ──► appearance + content (chrome only) + catalogBrowse.browse (never sections)
  route ──► storefrontLayouts[theme].storeHome | home (listing) | product  (rosa: announcement, hero, sections, chat, payment line)
checkout loader ──► storeAppearance.getPublic (same resolution; never reads the content)
editor ──► storeAppearance.get ──► { appearance, privateTheme } ──► «Diseño a medida» notice + rosa preview
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Private theme storage | `CompanyCheckoutAppearance.customThemeId TEXT NULL` (founder decision). `storeThemeIds`, the `CheckoutTheme` enum, `shared/contracts/store-appearance.ts` and mobile do not change. |
| Private registry | `apps/core/src/features/store-appearance/domain/private-store-themes.ts` lists the private ids (`["rosa"]`) and maps each to a `StoreThemeDefinition`. Tokens of `rosa` are split: `private-themes/rosa.ts` (fonts, styles, logo, thumbnail) and `private-themes/rosa-palette.ts` (colors and gradient stops only). Reason: the approved palette lands as a change of one file. |
| Rendered theme | `StorefrontThemeId = StoreThemeId \| PrivateStoreThemeId`; `storefrontThemes` merges both registries. Every buyer-side lookup (`StoreTheme`, `storeThemeCss`, the layout registry, the preview label) goes through `storefrontThemes`; `storeThemes` stays the public list mobile and the seller API use. |
| Override rule | A stored id in the private registry wins over the saved public theme in catalog, checkout and editor preview. A null or unregistered id renders the saved public theme with today's fallbacks; an unregistered id logs `invalid_stored_store_appearance` at `error` with `errorCode: "UNKNOWN_PRIVATE_THEME"` on each read, the same event and level as the unknown public theme (`store-appearance-repository.ts`, invalid stored data is `error` in `docs/logging.md`). |
| Public appearance projection | `publicStoreAppearanceSchema.theme` becomes `z.enum(storefrontThemeIds)`. It is the loader and preview wire, so the preview iframe's `storePreviewMessageSchema` (a `strictObject` built on it) accepts `rosa` without its own change. |
| Seller API | `PUT /api/store-appearance` and the web save keep `parseStoreAppearance` with `z.enum(storeThemeIds)`: `rosa` is rejected as `INVALID_STORE_APPEARANCE` (400, the existing status for an invalid appearance; amended during T1 review). The seller save writes `logoImageId` and `theme` only and never touches `customThemeId`. |
| Home content storage | New table `CompanyStorefrontContent`, 1:1 with `Company`, same RLS pattern as `CompanyCheckoutAppearance` (founder decision). Columns `announcementText`, `heroImageId` (composite FK to `Image` like the logo), `heroAlt`, `homeSections` (`NOT NULL DEFAULT false`), `chatPhone` (see «Questions decided by the review gate»). Owned by the `catalog` feature. |
| Who renders content | The layout registry entry declares `modules: { homeContent: boolean; paymentMethods: boolean }`; `true` only for `rosa`. Loaders pass content and payment method names to the page data only when the rendered theme's entry declares them, so a public theme's page data and HTML stay identical. |
| Content read | Always started in parallel with the appearance in the listing and product loaders and in the brand-host «No encontramos esta página» path (founder decision: parallel read). The store home at `/` reads it after the appearance and only for a layout with a store home, because a public store's `/` only redirects (§5.8). One statement reads the row joined to the hero's `Image` row; the hero URL is computed locally from its storage key (`publicImageUrl`, no second query, no network). The composition answers `loaded`, `none` or `failed`; `failed` is logged once and the page renders without announcement, hero, sections or chat. Its result is dropped when the layout does not render content. |
| Sections query | New repository method `listNewestPerCategory({ currency, categoryIds, perCategory })`: `unnest(categoryIds) WITH ORDINALITY` + `CROSS JOIN LATERAL` over the same «offered» predicate as `list` and `listCategories`, extracted into one SQL fragment in `catalog-products-repository.ts`. Which categories qualify comes from the counts `listCategories` already returns (pure `planHomeSections`); «Nuevo ingreso» is the first 8 cards of the page-1 listing. No new index unless the opt-in plan test exceeds its budget; if it does, the index is `Product (companyId, createdAt DESC, id)`. |
| Sections timing | Sections belong to the store home only: `browseStoreHome` (new, beside `browseCatalog`) reads the counts, plans, and only with a plan reads the 8 newest cards and the sections in parallel. `browseCatalog` serves the listing and reads no sections; the injected `wantsHomeSections` capability is removed, because after T7 the only caller that wants sections always wants them and has already checked the content. Each read resolves its own card images with one `findMany`, in parallel. |
| Sections fallback | Fewer than 2 categories with 4 or more offered products (an empty store included): `browseStoreHome` answers `no_sections` without reading cards. A section that comes back with fewer than 4 cards (a product hidden between statements) is dropped by `completeHomeSections`, and `no_sections` follows only when fewer than 2 complete sections remain. A failed sections read or a failed «Nuevo ingreso» read (both already logged by the products repository) also answers `no_sections`. Every `no_sections` makes `/` redirect temporarily to `/productos` (product row «The sections cannot be read»). |
| Addresses | Every store: the listing at `/productos` with `q`, `categoria` and `page` (today's parameters, combinable), products at `/productos/<id>`, the store home at `/`. `catalogAddress` is the only writer of listing addresses (`/productos?categoria=<id>&q=<text>&page=<n>`, bare `/productos`). There is no `vista` parameter; on `/productos` it is ignored like any unknown parameter. |
| Store home route | `/` is its own route module (`app/routes/catalog-home.tsx`); the listing keeps `app/routes/catalog.tsx`, now mounted at `productos`. The layout registry entry gains an optional `storeHome` layout, present only for `rosa`; `home` keeps rendering the listing for every theme (key and files keep their name, so no public layout changes). |
| Redirects on `/` | Before any read: `q`, `categoria` or `page` present → `301` to `/productos` with exactly those parameters, raw values and original order (pure `legacyListingAddress`); the listing then cleans malformed values as today. After the appearance read: no `storeHome` → `302` to `/productos` without query; the content read and the browse never start. After the content read: no row, a failed read or the switch off → `302`; the browse never starts. After the counts: no plan → `302` without reading cards. After the sections read: fewer than 2 complete sections or a failed read → `302`. Other parameters (`fbclid`) are ignored. Every redirect carries `catalogHeaders`; neither status sets a cache header (a `302` is not cached, a `301` is the intended permanent answer). Internal links never rely on the `301`: every link to the listing writes a `/productos` address (§5.9). |
| Home search | The store home's search field reuses `CatalogSearchField` (same texts, now catalog text keys) with `useHomeSearch` (text state, the listing's 300 ms debounce and 2-character rule); applying a term pushes `catalogAddress({ q })` with `state: { focusSearch: true }`, so Back returns to the home. The listing focuses its field (caret at the end, `preventScroll`) only on mount when the navigation type is `PUSH` and the state carries `focusSearch`; a Back, Forward, «Volver al catálogo» (`navigate(-1)`) or reload restores that entry with navigation type `POP`, so the field is never focused and the scroll position is restored. |
| Payment methods line | Started only when the layout declares `paymentMethods`, after the appearance resolves and in parallel with the product read, and used only for a found product (the unavailable page never waits for it); inside `withTenantIsolation(companyId)` (the payment settings table forces RLS). The «wallet only when its QR URL resolves» rule moves into one companies capability, `companyPaymentSettings.offeredToBuyers(companyId)` (offered settings with resolved image URLs, wallets without a URL dropped), whose pure part is `buyerPaymentMethods` in `companies/domain/payment-settings.ts`. The catalog uses it; pure `paymentMethodNames` keeps the first wallet and the first transfer, names only. Failure: no line. |
| Chat link | `https://wa.me/<chatPhone>?text=<message>` built by the pure `chatLink` in `app/storefront/chat-link.ts`, the only place that names the provider. Messages come from catalog i18n templates; the product link is `storeUrl` + `productos/<id>` with `storeUrl` from `storeUrl(subdomain)` in the loader. |
| Floating chat button visibility | Hidden by CSS while any open dialog exists (`body:has([role=dialog][data-state=open])`): the cart sheet, the «Ver todas» panel and the lightbox are dialogs. No open-state wiring between blocks. |
| Hero | `<img loading="eager" fetchPriority="high" width="1600" height="1200">` in a 4:3 box, `max-width: 640px` from `md`, `object-contain`; never cropped, space reserved before load. Shown only on the store home `/`, never on `/productos`; the listing receives the chrome (announcement, chat) without the hero. |
| Hero load failure | `CatalogHero` keeps a `failed` state: the image's `error` event sets it, and on mount it also checks `img.complete && img.naturalWidth === 0`, because an image that failed during server-rendered loading fires its `error` before hydration attaches the handler. When `failed`, the block renders nothing, so the reserved box disappears (product rule «no hero and no gap»). The page shifts once, which is accepted on a failure. No retry. |
| Operations scripts | `scripts/assign-store-design.ts` and `scripts/storefront-content.ts` (subcommands `upload-image` and `set`), run by hand inside the core container with `pnpm exec tsx`, each inside `withTenantIsolation(companyId)` and one short transaction. No `package.json` entries. Re-running with the same values writes nothing and logs `unchanged`. `upload-image` logs the file's bytes, type, width and height, and warns (`storefront_hero_over_budget`) above 150 KB or 1600 px wide; it never refuses the upload. |
| Texts | Every new catalog and editor text lives in `app/storefront/storefront-texts.ts` (`es` and `pt`), merged into `app/locales.ts` once, following the `invoicing-texts.ts` pattern. Catalog texts go through `useCatalogText` (pinned `es`); editor texts through the request-language `t`. |
| Palette | `rosa-palette.ts` starts with option A of the product draft as a placeholder and is replaced by the approved option (A or B) in the last task (T6), which changes only color values. Every test is written against tokens and contrast floors, never against literal HEX values, so both options pass the same suite. |
| Registry weight | `rosa` layouts and the new blocks ship to every buyer through the registry (accepted in PR #491 for thin layouts). Budget: gzip growth of the catalog route's and the product route's preload sets of at most 10 KB each (initial value, adjustable). T4 measures it; above the budget, the `rosa` registry entry is moved behind a lazy import in the same task and the PR reports both measurements. |
| Private designs in public bundles | Because the registry ships every private definition and layout to every store, a buyer can learn from the JavaScript that `rosa` exists and how it looks, but not which store uses it. The product says a buyer cannot «learn which private designs exist … beyond the one she is on» and also that the design «is not secret … it is exclusive». This design keeps the exclusivity (only the script assigns) and accepts the visibility; it is listed for the founder to confirm (§17). The alternative is per-theme lazy loading with the private entries served only to their store. |
| Connection pool | A home request now holds up to 3 pool connections at once (appearance, content, browse) and a Diamond product page up to 4 (appearance, content, product snapshot, payment names). The web server's pool is the driver default of 10 (`DATABASE_POOL_MAX` unset, `src/shared/infrastructure/persistance.ts`). T5 checks the production `max_connections` and the web pool against this and records in the PR either that the default is enough or the new `DATABASE_POOL_MAX`. |
| Mobile | No change. The mobile theme list keeps saving the public theme; operations tell the client (product decision). |
| No production data | No transition: existing rows get `customThemeId = NULL`; the new table starts empty (repository memory: no businesses operating). |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Public theme list and tokens | `shared/store-themes.ts` | `storeThemeIds` (5), `StoreThemeDefinition` with `id: StoreThemeId`, `backgroundImage` with `stops` (Suave's gradient), fonts include `outfit`. Used by core and mobile. |
| Appearance row | `apps/core/prisma/schema.prisma:347-354` `CompanyCheckoutAppearance` | `companyId` PK with tenant default, `logoImageId` composite FK to `Image`, `theme CheckoutTheme`, RLS policy `company_checkout_appearance_isolation` (migration `20261010142043`). |
| Appearance use cases | `apps/core/src/features/store-appearance/application/store-appearance.ts` | `getStoreAppearance` (seller: `readable` \| `unknown_theme`), `saveStoreAppearance`, `getPublicStoreAppearance` (`default` \| `custom` \| `fallback`), `getStorePreview`. |
| Appearance repository | `.../store-appearance/infrastructure/store-appearance-repository.ts` | `loadStoreAppearance` selects `logoImageId, theme`, logs `invalid_stored_store_appearance` for an unknown theme; `persistStoreAppearance` upserts `{ logoImageId, theme }`. |
| Public projection | `.../store-appearance/presentation/store-appearance-schemas.ts` | `publicStoreAppearanceSchema = strictObject({ logoUrl, theme: z.enum(storeThemeIds) })`; reused by the catalog composition, the checkout loader and the preview message schema. |
| Theme painting | `.../presentation/store-theme.tsx`, `store-theme-style.ts`, `store-theme.css` | `StoreTheme` looks up `storeThemes[id]`; `storeThemeCss(id, scope)` writes scoped variables and `background-image` when the theme has one. |
| Layout registry | `apps/core/app/storefront/layouts.ts`, `layout-types.ts`, `layouts/<theme>/{home,product}.tsx` | `storefrontLayouts: Record<StoreThemeId, { home, product }>`; dependency-cruiser rules `storefront-imports-adapter`, `storefront-layout-outside-registry`, `storefront-layout-imports-other-theme`. |
| Page data | `apps/core/app/storefront/storefront-data.ts` | `HomeData = { store, catalog }`, `ProductData = { store, product }`, pure `homeData`/`productData` reusing loader objects by reference. |
| Catalog loaders | `apps/core/app/routes/catalog.tsx`, `catalog-product.tsx` | Appearance started before browse/product and awaited after; `bindRequestOperation({ storeAppearance, storeTheme })`. |
| Themed 404 | `apps/core/app/middleware/storefront.ts`, `app/storefront-error.ts`, `app/root.tsx`, `StoreNotFound` in `app/components/catalog-sections.tsx` | The middleware reads the appearance and throws `store_not_found` with `{ storeName, appearance }`. |
| Catalog browse | `apps/core/src/features/catalog/application/browse-catalog.ts`, `browse-composition.ts` | `browseCatalog` reads category counts then one page (24, `createdAt DESC, id ASC`); `storeAppearanceOf` never fails (Clásico on any failure). |
| Offered predicate | `apps/core/src/features/products/infrastructure/catalog-products-repository.ts` | Written twice in SQL (`list`, `listCategories`) and once in Prisma (`find`): `status = 'active' AND NOT hidden AND currency = … AND EXISTS active variant`. |
| Category ordering | `apps/core/src/features/catalog/presentation/category-row.ts` | `byCountThenName`: count desc, then `localeCompare(…, "es", { sensitivity: "base" })`. |
| Category indexes | `schema.prisma:441-453` `ProductCategoryAssignment` | PK `(companyId, productId, position)`, unique `(companyId, productId, categoryId)`, index `(companyId, categoryId, productId)`. `Product` has `@@index([companyId])` and unique `(companyId, id)`; no `createdAt` index. |
| Category plan test | `.../products/infrastructure/catalog-categories-performance.integration.test.ts` | Opt-in (`CATALOG_CATEGORY_PERFORMANCE=1`), seeds 5,000 products, 100 categories as `core_app`, `ANALYZE`, budget 100 ms, prints plans. |
| Offered payment methods | `apps/core/src/features/companies/composition.ts` `companyPaymentSettings.get`; type `OfferedPaymentSetting` in `companies/domain/payment-settings.ts` | Returns offered settings. The «drop a wallet whose QR URL does not resolve» rule is written twice: `orders/composition.ts` (buyer payment view, inside `withTenantIsolation`) and `store-appearance/composition.ts` `paymentMethods` (editor preview, module-private). |
| `CatalogCategory`, `CatalogCard` | `products/application/catalog-products.ts:12`; `products/domain/catalog-product.ts` | `CatalogCategory` is an application type, so no domain file may import it (`domain-imports-outer-layer` in `.dependency-cruiser.cjs`); `CatalogCard` is a domain type. |
| Web database pool | `apps/core/src/shared/infrastructure/persistance.ts` | `DATABASE_POOL_MAX` unset on the web server: driver default 10; worker 24. Each read outside a transaction is its own `BEGIN`/`set_config`/query/`COMMIT`. |
| Image URLs | `shared/images/infrastructure/r2-image-storage.ts` `getUrl` | Computed locally from the storage key (no network); `getImage` costs one `Image` query. |
| Store URL | `.../catalog/infrastructure/storefront-config.ts` `storeUrl(subdomain, path?)` | Builds `https://<sub>.yoyos.lat/`. |
| Images | `apps/core/src/shared/images/index.ts`, `application/images.ts` | `resolvePublicImage`, `findAvailablePublicImage`; `validateImage` and `uploadImage` exist in the application but are not exported for server-side callers. |
| Editor | `apps/core/app/routes/store-appearance-settings.tsx`, `presentation/editor-draft.ts`, `app/components/store-preview/store-preview-frame.tsx` | Theme section with `ThemePicker`, `unknownThemeNotice`, `resetDraft` (Clásico without logo), preview label `storeThemes[theme].name`. |
| Texts | `apps/core/app/locales.ts`, `app/locales.test.ts` | One resource file; feature text modules merged in (`invoicing-texts.ts`); both locales required. |
| Theme tests | `.../store-appearance/domain/store-themes.test.ts`, `presentation/store-theme-style.test.ts`, `store-theme.test.tsx`, `app/storefront/layouts.test.ts`, `app/components/catalog-gallery.test.tsx`, `checkout-sections.test.tsx`, `app/routes/store-appearance-preview.test.tsx` | All iterate `storeThemeIds`. |
| Ops scripts | `apps/core/scripts/load-catalog.ts`, `index-product-images.ts` | Run by hand; `index-product-images.ts` uses `withTenantIsolation`. |
| Catalog routes (T7 base, HEAD after PR #511) | `apps/core/app/routes.ts`, `app/routes/catalog.tsx` | Under `catalog-layout.tsx`: `index("routes/catalog.tsx")`, `productos/:productId`, `carrito`. `catalog.tsx` serves the listing and the sections front on `/`, with `vista=todos` (`parseCatalogQuery`, `catalogAddress`, `BrowseCatalogInput.all`, `CatalogListing.all`, `HomeFront.sectionsHome`, `CatalogHomeCategories.allTarget`, `useCatalogSearch.pageLink`). |
| Brand-host paths | `app/middleware/storefront.ts` `isStorefrontPath` | Closed list `/`, `/carrito`, `/productos/<id>`; anything else is the themed «No encontramos esta página». `documentPath` maps `/_root.data` and `<path>.data`. On the app host, `catalog-layout.tsx` redirects `/` to `/es-PE/` and answers 404 on the other catalog paths. |
| Links to `/` | `CatalogShell` header link, `CatalogBackLink` without `fromCatalog` state, the unavailable product page and `StoreNotFound` (`Link to="/"`), the floating chat message (`storeUrl`), the seller's catalog link and `legacy-catalog-redirect.ts` (308 to `/` with the query kept) | All keep `/`; it is the store home or redirects to `/productos`. A card link sets `state: { fromCatalog: true }`, and «Volver al catálogo» then calls `navigate(-1)`. |
| Scroll and indexing | `app/root.tsx` `<ScrollRestoration />`; `catalogMeta` | Scroll restored per history entry for every route. Every catalog page sends `robots: noindex, nofollow`, the brand host answers `/robots.txt` with `Disallow: /`; no sitemap and no canonical link exist. |

## 4. Gaps this design closes

1. No private theme storage, registry or resolution; every lookup is keyed by `StoreThemeId` (§5.1, §5.2, §6.1, §7.1).
2. The public projection and the preview iframe schema reject any id outside the five public ones (§6.1, §8).
3. The layout registry has no entry beyond the five public themes and no way to say a layout renders content (§12).
4. No per-company home content and no write path for operations (§5.4, §5.5, §7.2).
5. No query for «N newest offered per category» and no rule for which categories become sections (§5.6, §6.3).
6. The listing and the store home share `/`; no address lists every product apart from the home (§5.9, T7).
7. No catalog-side read of payment method names (§5.7).
8. The editor has no private design notice and the preview label assumes a public theme (§10).
9. Theme tests walk only the public list (§14).
10. No server-side way for a script to store a company image (§5.5).
11. Nothing removes a hero whose URL resolves but whose image fails to load in the browser (§2 «Hero load failure», §12).
12. The buyer-facing payment rule has no single owner (§5.7).

## 5. Use cases

### 5.1 `getPublicStoreAppearance` (modified, `store-appearance`)

- **Change:** `deps.load` returns `StoredStoreAppearance` (§6.1). The rendered `theme` is `privateTheme ?? appearance.theme`.
- **Flow:**
  1. Load the row. Failure → `{ kind: "fallback" }`. No row → `{ kind: "default" }`.
  2. Public part `known` → `logoUrl` resolved as today; `theme = privateTheme ?? appearance.theme`; `{ kind: "custom" }`.
  3. Public part `unknown_theme` with a private theme → `{ kind: "custom", appearance: { logoUrl: null, theme: privateTheme } }`. Without one → `{ kind: "fallback" }` (today).
- **Output:** `PublicAppearanceResult` with `PublicAppearance.theme: StorefrontThemeId`.

### 5.2 `getStoreAppearance` (modified, `store-appearance`)

- **Change:** both variants carry `privateTheme: PrivateStoreThemeId | null`.

```ts
export type SellerStoreAppearance =
  | Readonly<{ kind: "readable"; appearance: StoreAppearance; logoUrl: string | null; privateTheme: PrivateStoreThemeId | null }>
  | Readonly<{ kind: "unknown_theme"; privateTheme: PrivateStoreThemeId | null }>;
```

- The mobile `GET /api/store-appearance` keeps mapping only `appearance` and `logoUrl`; its contract test stays green unchanged.

### 5.3 `assignPrivateStoreTheme` (new, `store-appearance/application/assign-private-store-theme.ts`)

```ts
export type AssignPrivateStoreThemeInput = Readonly<{ privateTheme: PrivateStoreThemeId | null }>;
export type OperationsAccess = Readonly<{ companyId: CompanyId }>;
export type AssignPrivateStoreThemeError = Readonly<{ code: "COMPANY_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type AssignPrivateStoreThemeDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, AssignPrivateStoreThemeError>>) => Promise<Result<T, AssignPrivateStoreThemeError>>;
  companyExists: (companyId: CompanyId) => Promise<Result<boolean, AssignPrivateStoreThemeError>>;
  /** Row locked FOR UPDATE when it exists; `ok(null)` when the company has no appearance row. */
  findPrivateThemeForUpdate: (companyId: CompanyId) => Promise<Result<Readonly<{ customThemeId: string | null }> | null, AssignPrivateStoreThemeError>>;
  /** Upsert of `customThemeId` only; a created row takes the column defaults (Clásico, no logo). */
  savePrivateTheme: (companyId: CompanyId, privateTheme: PrivateStoreThemeId | null) => Promise<Result<null, AssignPrivateStoreThemeError>>;
}>;
export type AssignPrivateStoreThemeResult = Readonly<{ change: "assigned" | "removed" | "unchanged" }>;
export async function assignPrivateStoreTheme(input, access, deps): Promise<Result<AssignPrivateStoreThemeResult, AssignPrivateStoreThemeError>>
```

- **Input parsing (script):** `parsePrivateStoreThemeId(value)` returns `Result<PrivateStoreThemeId, { code: "UNKNOWN_PRIVATE_THEME" }>`; an empty `--theme ""` means remove (`null`). The script stops before the use case on a parse failure.
- **Flow:** in the tenant transaction: company exists (else `COMPANY_NOT_FOUND`); read the row for update; same value → `unchanged`, no write; else upsert → `assigned` or `removed`.

### 5.4 `readStorefrontContent` (new, `catalog/application/storefront-content.ts`)

```ts
// Types from catalog/domain/storefront-content.ts (§6.2).
export type ReadStorefrontContentError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReadStorefrontContentDependencies = Readonly<{
  /** One statement: the row joined to its hero `Image` row; `heroStorageKey` is null without a hero. */
  load: (companyId: CompanyId) => Promise<Result<Readonly<{ content: StoredStorefrontContent; heroStorageKey: string | null }> | null, ReadStorefrontContentError>>;
  /** Local computation from the storage key (no query, no network); `null` when storage is not configured. */
  publicImageUrl: (storageKey: string) => string | null;
}>;
export async function readStorefrontContent(access: CatalogAccess, deps): Promise<Result<StorefrontContent | null, ReadStorefrontContentError>>
```

- **Flow:** load (no row → `ok(null)`); build the hero URL from the joined storage key (no key or no URL → `hero: null`); return.
- **Composition (`catalog/content-composition.ts`):** `storefrontContent.read(companyId): Promise<StorefrontContentRead>` runs it inside `withTenantIsolation`, never throws, and answers `{ kind: "loaded"; content } | { kind: "none" } | { kind: "failed" }`; `failed` logs `unable_to_read_catalog` (`operation: "read_storefront_content"`) once. The public projection is validated with `publicStorefrontContentSchema` (strict) before it reaches a loader.
- `src/shared/images/index.ts` exports `publicImageUrl(storageKey)` (the storage adapter's `getUrl`, already local), so the content read needs no second `Image` query (performance gate finding 2).

### 5.5 `setStorefrontContent` (new, `catalog/application/storefront-content.ts`) and `storeCompanyImage`

```ts
// `StorefrontContentChange` (the partial input) is a domain type (§6.2); the use case takes it as its input.
export type SetStorefrontContentError = StorefrontContentError
  | Readonly<{ code: "COMPANY_NOT_FOUND" | "INVALID_IMAGE" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type SetStorefrontContentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, SetStorefrontContentError>>) => Promise<Result<T, SetStorefrontContentError>>;
  companyExists: (companyId: CompanyId) => Promise<Result<boolean, SetStorefrontContentError>>;
  findForUpdate: (companyId: CompanyId) => Promise<Result<StoredStorefrontContent | null, SetStorefrontContentError>>;
  /** A database read only, under the tenant context: whether the image is an available image of this company. */
  imageOwned: (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, SetStorefrontContentError>>;
  save: (companyId: CompanyId, content: StoredStorefrontContent) => Promise<Result<null, SetStorefrontContentError>>;
}>;
export type SetStorefrontContentResult = Readonly<{ change: "created" | "updated" | "unchanged"; changedFields: readonly StorefrontContentField[] }>;
export async function setStorefrontContent(input: StorefrontContentChange, access: OperationsAccess, deps): Promise<Result<SetStorefrontContentResult, SetStorefrontContentError>>
```

- **Flow:** company exists; image owned when a hero is given (else `INVALID_IMAGE`; the composite FK is the second guard, mapped from `P2003`); read for update; `mergeStorefrontContent(stored, input)` (domain) merges the partial change over the stored row (or the empty content), validates the whole result (hero alt with its image) and returns the changed field names; nothing changed → `unchanged`, no write; else upsert.
- **Image upload:** `src/shared/images/index.ts` exports `storeCompanyImage(file: DownloadedImage)` = `validateImage` + `uploadImage` with the module's storage and repository, called under the tenant context; it returns the id with the validated `contentType`, `width` and `height`. The script's `upload-image` subcommand prints the new image id and logs bytes, type and dimensions, warning above 150 KB or 1600 px wide; `set --hero-image <id>` uses the id. Uploading is separate so that repeating `set` with the same values writes nothing.

### 5.6 Home sections: `browseStoreHome` (new, `catalog/application/browse-catalog.ts`); `browseCatalog` serves the listing

```ts
export type BrowseCatalogDependencies = StoreDependencies & Readonly<{
  listCatalogProducts: …; listCatalogCategories: …;                    // unchanged
  listNewestPerCategory: (criteria: NewestPerCategoryCriteria) => Promise<Result<ReadonlyMap<CategoryId, readonly CatalogCard[]>, BrowseCatalogError>>;
}>;
export type NewestPerCategoryCriteria = Readonly<{ currency: Currency; categoryIds: readonly CategoryId[]; perCategory: number }>;
// BrowseCatalogInput: `{ search, page, categoryId }` (T7 removes `all`). BrowseCatalogResult "page" variant: no `sections` (T7 removes it).
export type StoreHomeResult =
  | Readonly<{ kind: "home"; storeName: string; newest: readonly CatalogCard[]; sections: readonly HomeSection[] }>
  | Readonly<{ kind: "no_sections" }>;
export async function browseStoreHome(access: CatalogAccess, deps: BrowseCatalogDependencies): Promise<Result<StoreHomeResult, BrowseCatalogError>>
```

- **`browseStoreHome` flow:** read the store (`CATALOG_UNAVAILABLE` as today) and the counts; `planHomeSections(counts.categories)` (pure, §6.3) `null` → `no_sections`, no card read. Else `listCatalogProducts({ search: null, categoryId: null, offset: 0, limit: homeSectionLimits.newest })` and `listNewestPerCategory({ perCategory: 4 })` in parallel. A failed «Nuevo ingreso» read or a failed sections read (each already logged by the products repository) or `completeHomeSections` giving `null` → `no_sections`, because on the home «Nuevo ingreso» is the first section and the product sends `/` to `/productos` when the sections cannot be read. Only a failed store or counts read fails the browse (404 or 503, as the listing). Else `home` with the 8 newest cards and the sections.
- **`browseCatalog` flow (listing):** store, counts, one page of 24 as before T3; no plan, no sections read and no `wantsHomeSections` dependency (T7 removes them).
- **Products side:** `products.listNewestPerCategory(criteria)` in `products/composition.ts`, implemented by `listNewestPerCategory` in `products/application/catalog-products.ts` (repository read + the same image resolution as `listCatalogProducts`, one `findMany`, running in parallel with the newest cards' own). `listCatalogProducts` already takes `limit`, so reading 8 cards needs no new query.
- **Composition:** `catalogBrowse.browse(input, storefront)` and `catalogBrowse.storeHome(storefront)` in `browse-composition.ts`.

### 5.7 Buyer payment methods (new capability in `companies`, used by `catalog/content-composition.ts`)

- `companyPaymentSettings.offeredToBuyers(companyId): Promise<Result<readonly BuyerPaymentMethod[], …>>` in `companies/composition.ts`: offered settings, one `resolvePublicImages` over their image ids, then the pure `buyerPaymentMethods(settings, urls)` in `companies/domain/payment-settings.ts` (a wallet without a resolved QR URL is dropped; a transfer keeps a null image URL). It is the single owner of the rule «the buyer sees exactly what the checkout offers». The two existing copies (`orders/composition.ts` buyer payment view, `store-appearance/composition.ts` `paymentMethods`) are left as they are in this feature: the editor-preview one lives in `store-appearance/composition.ts`, which T1 owns for other changes, and the orders one resolves the payment images in the same lookup as the order's receipts, so it would need that lookup split; no task of this feature touches `orders/composition.ts`; replacing them with the capability is a follow-up improvement listed in §15.
- `storefrontContent.paymentMethodNames(companyId): Promise<readonly PaymentMethodName[] | null>` runs inside `withTenantIsolation(companyId)` (the settings table forces RLS; without it the read returns no rows and the line silently disappears), calls `offeredToBuyers`, then the pure `paymentMethodNames(methods)` (§6.2). Failure or no method → `null`; the payment settings repository already logs its own failures, and a failed image lookup logs `unable_to_read_catalog` (`operation: "read_payment_methods"`).

### 5.8 Loaders (modified)

- **Store home (`app/routes/catalog-home.tsx`, new, mounted at `/`):**
  1. `bindRequestOperation({ operation: "show_store_home" })`; a store that is not published answers 404 as the listing does.
  2. `legacyListingAddress(searchParams)` (pure, `browse-schemas.ts`): when `q`, `categoria` or `page` is present, `throw redirect(address, { status: 301, headers: catalogHeaders })` with `homeView: "legacy_address"`. No read starts.
  3. Await `catalogBrowse.storeAppearance`. `storefrontLayouts[theme].storeHome` absent → `302` to `/productos` with `homeView: "no_home"`; nothing else is read (no content read is wasted on the public themes' most common entry).
  4. Await `storefrontContent.read`. `none` or `failed` → `302` with `homeView: "no_content"`; switch off → `homeView: "sections_off"`; the browse never starts.
  5. Await `catalogBrowse.storeHome(storefront)`. Failure → 404 or 503 as the listing; `no_sections` → `302` with `homeView: "no_sections"`. Each `302` goes to `/productos` without query.
  6. Otherwise returns `{ storeName, appearance, companyId, content: contentData(read.content, storeUrl), sections: { newest, sections } }` with `homeView: "sections"` and `storefrontContent: "loaded"`. `meta` emits `catalogMeta(storeName)` plus the hero preload link (`rel="preload" as="image" fetchPriority="high"`) when the content has a hero; `headers` and `handle.colorScheme` are the listing's; the error boundary is one shared `CatalogRouteError` in `catalog-sections.tsx`, whose «Catálogo no disponible» title becomes a catalog text key instead of the literal `catalog.tsx` declares today.
  7. The reads are sequential on purpose: each answer can end the request with a redirect, and only a `rosa` store reaches steps 4 and 5. The cost against the listing is two one-row reads on the critical path (the appearance and the content are both awaited before the browse's store read, while on `/productos` they overlap with it), about a millisecond each against a database on the same host. If it ever matters, the content read can start together with the browse once the appearance shows a store home, at the cost of one wasted store read on a `rosa` `/` with the switch off.
  8. `storefrontContent` bound per answer of `/`: `legacy_address` and `no_home` → `unused` (the content is never read); `no_content` → `none` or `failed` (the only way to tell a missing row from a failed read); `sections_off`, `no_sections` and `sections` → `loaded`.
  9. The component renders `storefrontLayouts[theme].storeHome` with `storeHomeData(page)`, the `companyId` and `useHomeSearch()`.
- **Listing (`app/routes/catalog.tsx`, mounted at `productos`):** today's loader without `vista`, `bare`, `front` and the hero preload: start `storeAppearance` and `storefrontContent.read`, then `browse({ search, page, categoryId }, storefront)` (never sections); a malformed or unknown category and a page past the last redirect through `catalogAddress`, which now writes `/productos…`. When the layout declares `homeContent`, `content` is the read content's chrome (announcement and chat, no hero), else `null`. Binds `storefrontContent` as before; `homeView` is no longer bound here.
- **Product (`app/routes/catalog-product.tsx`):** start appearance, content and product together; after the appearance, when `modules.paymentMethods`, start `paymentMethodNames` (overlapping the product read), and use it only for a found product; «Este producto ya no está disponible» gets `paymentMethods: null` and never waits for it. The read still starts before the product resolves, to overlap with it; it is kept because it adds no latency, and T5's pool check (§2) decides whether to start it only after the product is found (performance gate r2 finding 3). Returns `content`, `paymentMethods` and `storeUrl`.
- **Themed 404 (`app/middleware/storefront.ts`):** reads appearance and content in parallel; `store_not_found.header` carries `chrome` (§6.4) when the layout renders content.

### 5.9 Addresses and navigation (T7)

| Piece | Design |
| --- | --- |
| Route table (`app/routes.ts`) | Under `catalog-layout.tsx`: `index("routes/catalog-home.tsx")`, `route("productos", "routes/catalog.tsx")`, `route("productos/:productId", …)`, `route("carrito", …)`. |
| Brand-host paths (`app/middleware/storefront.ts`) | `isStorefrontPath` adds `/productos` (and so `/productos.data`). The app host keeps answering 404 on it through `catalog-layout.tsx` and its `/` redirect to `/es-PE/`. |
| Listing addresses | `catalogAddress({ q, categoryId, page })` → `/productos` plus the set parameters, and every internal link to the listing goes through it or resolves under `/productos`; no internal link relies on the `301` of `/`. `useCatalogSearch` keeps its relative `?…` page and category links, which resolve on `/productos`; «Todos» is `categoryLink(null)` and is current when no category is applied (today's rule, without `allTarget`). |
| Product page categories line | `CatalogProductCategories` (`catalog-categories.tsx`) writes `catalogAddress({ q: "", categoryId: id, page: 1 })` (`/productos?categoria=<id>`) instead of building `/?categoria=<id>`; its test and `public-catalog-categories.spec.ts` follow. The promotion into `docs/public-catalog.md` updates the «Product page categories line» sentence to that address. |
| Store home links | **Ver más** on a category → `catalogAddress({ q: "", categoryId, page: 1 })`; on «Nuevo ingreso» → `catalogAddress({ q: "", categoryId: null, page: 1 })` (`/productos`). Both are plain links without state. The home's product cards keep `state: { fromCatalog: true }`, so «Volver al catálogo» returns to the home. |
| Header link and «Volver al catálogo» | Unchanged: the header links to `/` in every layout (the way back to the rosa home; product text: «the header's logo and store name stay one link to `/` in every theme»). On a public theme a client-side tap on it costs two loader round trips (`/_root.data`, its `302`, then `/productos.data`), and the same holds for «Volver al catálogo» from a shared link and the 404 pages' link; accepted to keep the product's single target (the alternative, linking public layouts to `/productos` from the registry, is listed in §17). «Volver al catálogo» keeps `navigate(-1)` after a card and `/` otherwise. |
| Empty cart «Ver productos» (added in T7 review) | `CatalogCartButton` passes `catalogPath = catalogAddress({ q: "", categoryId: null, page: 1 })` (`/productos`). On `/productos?…` the sheet only closes and keeps the filters, as today; on a product page it links to the listing in one request; on the rosa home it opens the listing. |
| Scroll and return | `<ScrollRestoration />` already keys by history entry, so the home and the listing each restore their position on Back. The home search pushes a new entry; the listing's own search keeps `replace: true` with `preventScrollReset`. The listing's focus on arrival runs only for a `PUSH` with `focusSearch` (§2 «Home search») and uses `focus({ preventScroll: true })`, so a restored entry is never scrolled by it. |
| Editor preview | Unchanged in behavior: `previewHome` builds the listing data (no `front`, no `all`) and the preview mounts the theme's `home` (listing) layout, so the rosa preview shows the listing without announcement, hero or sections. |
| Legacy links | `/catalogo/<companyId>` keeps its 308 to `/` with the query, which then applies §5.8's redirects (one more hop for an old filtered link). |
| Indexing | Nothing to change: catalog pages are `noindex, nofollow`, `/robots.txt` disallows all, there is no sitemap and no canonical link. |

## 6. Domain and typing

### 6.1 Store appearance

```ts
// store-appearance/domain/private-store-themes.ts
export const privateStoreThemeIds = ["rosa"] as const;
export type PrivateStoreThemeId = (typeof privateStoreThemeIds)[number];
export type StorefrontThemeId = StoreThemeId | PrivateStoreThemeId;
export const storefrontThemeIds = [...storeThemeIds, ...privateStoreThemeIds] as const;
export const privateStoreThemes: Readonly<Record<PrivateStoreThemeId, StoreThemeDefinition<PrivateStoreThemeId>>>;
export const storefrontThemes: Readonly<Record<StorefrontThemeId, StoreThemeDefinition<StorefrontThemeId>>>;
export function isPrivateStoreTheme(id: StorefrontThemeId): id is PrivateStoreThemeId;
export function parsePrivateStoreThemeId(value: unknown): Result<PrivateStoreThemeId, Readonly<{ code: "UNKNOWN_PRIVATE_THEME"; message: string }>>;

// store-appearance/domain/store-appearance.ts
export type StoredStoreAppearance = Readonly<{
  publicPart: Readonly<{ kind: "known"; appearance: StoreAppearance }> | Readonly<{ kind: "unknown_theme" }>;
  privateTheme: PrivateStoreThemeId | null;
}>;
```

- `StoreThemeDefinition<Id extends string = StoreThemeId>` in `shared/store-themes.ts`: the only shared change, so a private definition can carry its own id. Mobile code is unaffected (default parameter).
- `StorefrontThemeId` exists because the rendered theme is a different set from the choosable one; `StoreThemeId` keeps meaning "a theme a seller can choose".
- `StoredStoreAppearance` replaces the `UNKNOWN_STORED_THEME` error of `load`, because the private theme must survive an unknown public theme (product rule: the private notice wins). The repository logs both invalid cases; `getStoreAppearance` maps `unknown_theme` as today.
- `name` of a private definition is internal and never rendered: the preview label of a private theme comes from i18n.

### 6.2 Catalog: content and payment names

```ts
// catalog/domain/storefront-content.ts (created by T2) — each parser returns Result<_, StorefrontContentError>
export type AnnouncementText = string & { readonly __brand: "AnnouncementText" }; // trimmed, 1–90 code points, no line breaks
export type HeroAlt = string & { readonly __brand: "HeroAlt" };                   // trimmed, 1–160 code points
export type ChatPhone = string & { readonly __brand: "ChatPhone" };               // /^[0-9]{8,15}$/
export type StoredStorefrontContent = Readonly<{
  announcement: AnnouncementText | null;
  hero: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections: boolean;
  chatPhone: ChatPhone | null;
}>;
/** What a buyer read returns: the stored content with the hero's public URL instead of its id. */
export type StorefrontContent = Omit<StoredStorefrontContent, "hero"> & Readonly<{ hero: Readonly<{ url: string; alt: HeroAlt }> | null }>;
/** A partial change: `undefined` keeps the stored value, `null` clears it. It is the input of `setStorefrontContent`. */
export type StorefrontContentChange = Readonly<{
  announcement?: AnnouncementText | null;
  hero?: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections?: boolean;
  chatPhone?: ChatPhone | null;
}>;
export type StorefrontContentField = "announcement" | "hero" | "homeSections" | "chatPhone";
export type StorefrontContentError = Readonly<{ code: "INVALID_STOREFRONT_CONTENT"; message: string; invalidFields: readonly StorefrontContentField[] }>;
export const storefrontContentLimits = { announcementLength: 90, heroAltLength: 160, chatPhoneMin: 8, chatPhoneMax: 15 } as const;
export function mergeStorefrontContent(stored: StoredStorefrontContent | null, change: StorefrontContentChange):
  Readonly<{ content: StoredStorefrontContent; changedFields: readonly StorefrontContentField[] }>;

// catalog/domain/payment-method-names.ts (type created by T0c; the function added by T2)
export type PaymentMethodName = Readonly<{ kind: "wallet"; provider: string }> | Readonly<{ kind: "transfer"; bank: string }>;
/** The first wallet, then the first transfer; at most 2. `BuyerPaymentMethod` is a companies domain type (§5.7). */
export function paymentMethodNames(methods: readonly BuyerPaymentMethod[]): readonly PaymentMethodName[];

// companies/domain/payment-settings.ts (added by T2)
export type BuyerPaymentMethod =
  | Readonly<{ method: "digital_wallet"; provider: string; holder: string; imageUrl: string }>
  | Readonly<{ method: "bank_transfer"; bank: string; holder: string; accountNumber: string | null; cci: string | null; imageUrl: string | null }>;
/** A wallet whose QR image URL did not resolve is not offered to buyers. */
export function buyerPaymentMethods(settings: readonly OfferedPaymentSetting[], urls: ReadonlyMap<string, string>): readonly BuyerPaymentMethod[];
```

- The hero is one variant (`imageId` with `alt`, or `null`), never two nullable fields, matching the database `CHECK`.
- `ChatPhone` is named by role (rule 5.8): the store's public chat number. The provider appears only in `chat-link.ts` and in user-facing text.
- The number has no country rule in the domain: digits with country code, 8 to 15 (E.164 length), country-agnostic.
- Every type a domain function takes or returns is declared in a domain file: `StorefrontContentChange` (not an application input type), `BuyerPaymentMethod` (companies domain, imported domain-to-domain with `import type` only, because `feature-imports-other-feature-internals` exempts only type-only imports; `domain-imports-outer-layer` does not apply).

### 6.3 Catalog: home sections plan

```ts
// catalog/domain/home-sections.ts — types and limits created by T0c; the two functions added by T3
/** Structural: `products/application`'s `CatalogCategory` satisfies it, and the domain never imports that application type. */
export type RankedCategory = Readonly<{ id: CategoryId; name: string; count: number }>;
export type HomeSection<Card = CatalogCard> = Readonly<{ category: RankedCategory; items: readonly Card[] }>;
export const homeSectionLimits = { newest: 8, perCategory: 4, maxSections: 8, minSections: 2 } as const;
/** Categories with at least `perCategory` offered products, by count desc then name (es, base), first `maxSections`; null below `minSections`. */
export function planHomeSections(categories: readonly RankedCategory[]): readonly RankedCategory[] | null;
export function completeHomeSections(plan: readonly RankedCategory[], cards: ReadonlyMap<CategoryId, readonly CatalogCard[]>): readonly HomeSection[] | null;

// catalog/domain/category-order.ts (T3)
export function byCountThenName(a: RankedCategory, b: RankedCategory): number;
```

- `CategoryId` comes from `products/domain/category.ts` and `CatalogCard` from `products/domain/catalog-product.ts` as `import type` only: `feature-imports-other-feature-internals` exempts only type-only imports (`dependencyTypesNot: ["type-only"]`), and `domain-imports-outer-layer` does not forbid a domain-to-domain import. A value the catalog domain needs from another feature (a parser, a limit) comes through that feature's `index.ts` or is a catalog constant of its own.
- The ordering function moves from `category-row.ts` to `catalog/domain/category-order.ts` and both the row and the plan import it, so the row and the sections never disagree.

### 6.4 Page data (presentation, `app/storefront/storefront-data.ts`, types created by T0c)

```ts
export type ChatTarget = Readonly<{ phone: string; storeUrl: string }>;
/** What every themed page of a content-rendering layout shows around its content. */
export type StorefrontChrome = Readonly<{ announcement: string | null; chat: ChatTarget | null }>;
export type StorefrontContentData = StorefrontChrome & Readonly<{ hero: Readonly<{ url: string; alt: string }> | null }>;
/** The listing page at `/productos`: the catalog page with the chrome of a content-rendering layout (never the hero). */
export type HomeData = Readonly<{ store: StoreProfile; catalog: CatalogListing; content: StorefrontChrome | null }>;
export type HomeSectionsData = Readonly<{ newest: readonly StorefrontCard[]; sections: readonly HomeSection<StorefrontCard>[] }>;
/** The store home at `/`: it exists only with loaded content and sections, so neither is nullable. */
export type StoreHomeData = Readonly<{ store: StoreProfile; content: StorefrontContentData; sections: HomeSectionsData }>;
export type ProductData = Readonly<{ store: StoreProfile; product: CatalogProduct; content: StorefrontContentData | null;
  paymentMethods: readonly PaymentMethodName[] | null }>;
// CatalogListing: items, hasMore, page, q, categories, total, active, categoryId (no `all`). `HomeFront` no longer exists.

// app/storefront/layout-types.ts
export type HomeSearchControl = Readonly<{ typed: string; type: (value: string) => void }>;
export type StoreHomeLayoutProps = Readonly<{ data: StoreHomeData; companyId: string; search: HomeSearchControl }>;
export type StorefrontLayouts = Readonly<{ home: ComponentType<HomeLayoutProps>; product: ComponentType<ProductLayoutProps>;
  /** The store home at `/`; absent for a layout without one, which makes `/` redirect to `/productos`. */
  storeHome?: ComponentType<StoreHomeLayoutProps>; modules: StorefrontModules }>;
```

- The product link of the WhatsApp message is built by `chatLink` from `content.chat.storeUrl` and the product id, so `ProductData` carries no URL of its own.
- `HomeSection` and `PaymentMethodName` come from the two catalog domain files T0c creates, so T2, T3, T4 and T5 only import them.
- `previewHome` builds the listing data with `content: null`, so the editor preview shows no announcement, hero or sections (product rule).
- `storeHome` is optional rather than a module flag because a layout either has a home component or not; `modules.homeContent` still governs whether the listing, product page and themed 404 read the content.
- `content` is `null` for every public theme, so the five public layouts receive the same values as today.

| Layer | Types and authority |
| --- | --- |
| `shared/store-themes.ts` | Choosable themes, token lists, `StoreThemeDefinition<Id>` |
| `store-appearance/domain` | Private registry, `StorefrontThemeId`, `StoredStoreAppearance`, parsers |
| `companies/domain` | `BuyerPaymentMethod`, `buyerPaymentMethods` (the buyer-facing payment rule) |
| `catalog/domain` | Content brands, change and merge; `RankedCategory`, `HomeSection`, sections plan; payment names; category order |
| `catalog/presentation` | `publicStorefrontContentSchema`, `parseCatalogQuery`, `catalogAddress` (`/productos` addresses), `legacyListingAddress` |
| `app/storefront` | Page data modules, `chatLink`, layout `modules` |

## 7. Persistence

One migration, generated with `pnpm exec prisma migrate dev --create-only --name add_private_store_theme_and_storefront_content` and edited per the database-migrations skill (`SET lock_timeout = '5s'`).

### 7.1 `CompanyCheckoutAppearance`

```prisma
customThemeId String?
```

```sql
ALTER TABLE "CompanyCheckoutAppearance" ADD COLUMN "customThemeId" TEXT;
ALTER TABLE "CompanyCheckoutAppearance" ADD CONSTRAINT "CompanyCheckoutAppearance_customThemeId_check"
  CHECK ("customThemeId" IS NULL OR char_length("customThemeId") BETWEEN 1 AND 40);
```

- Nullable column without default: a metadata-only change. No `CHECK` on the values: the registry lives in code and an id it no longer has must fall back, not fail the row.
- The `CHECK` is added directly, not as `NOT VALID` + `VALIDATE`: it scans a table of one row per company under `ACCESS EXCLUSIVE`, which is negligible, and `lock_timeout` bounds the wait for the lock.
- The seller upsert (`persistStoreAppearance`) keeps writing only `logoImageId` and `theme`.

### 7.2 `CompanyStorefrontContent`

```prisma
/// Home content of a company's storefront, loaded by operations; rendered only by layouts that declare it.
model CompanyStorefrontContent {
  companyId        String   @id @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company          Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  announcementText String?  @db.VarChar(90)
  heroImageId      String?  @db.Uuid
  heroImage        Image?   @relation(fields: [companyId, heroImageId], references: [companyId, id], onDelete: Restrict)
  heroAlt          String?  @db.VarChar(160)
  homeSections     Boolean  @default(false)
  chatPhone        String?  @db.VarChar(15)
  updatedAt        DateTime @updatedAt
}
```

```sql
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_hero_check" CHECK (("heroImageId" IS NULL) = ("heroAlt" IS NULL));
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_announcementText_check" CHECK ("announcementText" IS NULL OR btrim("announcementText") <> '');
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_heroAlt_check" CHECK ("heroAlt" IS NULL OR btrim("heroAlt") <> '');
ALTER TABLE "CompanyStorefrontContent" ADD CONSTRAINT "CompanyStorefrontContent_chatPhone_check" CHECK ("chatPhone" IS NULL OR "chatPhone" ~ '^[0-9]{8,15}$');
ALTER TABLE "CompanyStorefrontContent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CompanyStorefrontContent" FORCE ROW LEVEL SECURITY;
CREATE POLICY company_storefront_content_isolation ON "CompanyStorefrontContent"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
```

- `VARCHAR(n)` counts characters (code points) in PostgreSQL, matching the domain parsers; an emoji in the announcement counts as one.
- `Image` and `Company` gain the back relations Prisma requires. Replacing the hero leaves the old image as an orphan, as with the logo.
- Grants: `core_app` receives the table through `scripts/provision-role.sql`'s default privileges; the implementer verifies the integration test runs as `core_app`.
- Rows read are parsed with a strict Zod schema in `storefront-content-repository.ts`; a row that fails is `INVALID_STORED_DATA` (logged), which the composition turns into "no content".

### 7.3 Sections query

```sql
SELECT s."categoryId", p.id, p.name, pp."imageId", p.currency, a."minPrice", a."maxPrice", COALESCE(a."inStock", false) = false AS "soldOut"
FROM unnest(${categoryIds}::uuid[]) WITH ORDINALITY AS s("categoryId", ord)
CROSS JOIN LATERAL (
  SELECT p.id, p.name, p.currency, p."companyId", p."createdAt"
  FROM "ProductCategoryAssignment" ca
  JOIN "Product" p ON p."companyId" = ca."companyId" AND p.id = ca."productId"
  WHERE ca."companyId" = ${companyId}::uuid AND ca."categoryId" = s."categoryId" AND ${offered(p, currency)}
  ORDER BY p."createdAt" DESC, p.id ASC LIMIT ${perCategory}) p
LEFT JOIN "ProductPhoto" pp ON pp."companyId" = p."companyId" AND pp."productId" = p.id AND pp.position = 0
CROSS JOIN LATERAL (SELECT min(v."salePrice") AS "minPrice", max(v."salePrice") AS "maxPrice", bool_or(st.quantity > 0) AS "inStock"
  FROM "ProductVariant" v LEFT JOIN "ProductStock" st ON st."companyId" = v."companyId" AND st."variantId" = v.id
  WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active') a
ORDER BY s.ord, p."createdAt" DESC, p.id ASC
```

- `offered(p, currency)` is one `Prisma.sql` fragment (`status = 'active' AND NOT hidden AND currency = … AND EXISTS active variant`) used by `list`, `listCategories` and this method, so the three reads share one definition of «offered».
- The inner LATERAL walks `(companyId, categoryId, productId)` and sorts one category's offered products; the card aggregates run for at most 32 products. Expected cost with hundreds of products: a few index scans. The opt-in plan test (§14) measures it at 5,000 products, 100 categories, budget 100 ms as `core_app` after `ANALYZE`; the seeding puts all 5,000 products in category 1, so it measures the worst case (each category walks all its assignments before the top-4 sort). An index is added in that task only if the measured median exceeds the budget, with both plans in the PR; the preferred one is `Product (companyId, createdAt DESC, id)`, which lets the planner walk newest-first and stop after 4 hits per category and also serves today's page-1 sort.
- The composite FK `(companyId, heroImageId) → Image` has no index on the referencing side: the table has at most one row per company, so an `Image` delete checks it in negligible time.

## 8. Contracts between applications

No shared contract changes. `shared/contracts/store-appearance.ts` keeps `theme: z.enum(storeThemeIds)`; mobile reads and saves its public theme as today, and the API answers `rosa` with `400 INVALID_STORE_APPEARANCE`. Web-only schemas that change:

| Schema | File | Change |
| --- | --- | --- |
| `publicStoreAppearanceSchema` | `store-appearance/presentation/store-appearance-schemas.ts` | `theme: z.enum(storefrontThemeIds)` |
| `storePreviewMessageSchema` | `app/components/store-preview/store-preview-schemas.ts` | None in the file; accepts `rosa` through the projection. Covered by a test. |
| `publicStorefrontContentSchema` (new) | `catalog/presentation/storefront-content-schemas.ts` | `strictObject({ announcement: string \| null, hero: strictObject({ url, alt }) \| null, homeSections: boolean, chatPhone: string \| null })` |
| `parseCatalogQuery` / `catalogAddress` / `legacyListingAddress` | `catalog/presentation/browse-schemas.ts` | No `vista`; addresses under `/productos`; `legacyListingAddress(params): string \| null` keeps only `q`, `categoria` and `page` |

## 9. Events and cross-feature integration

No events. Capabilities:

| Consumer | Capability | From |
| --- | --- | --- |
| `catalog` content composition | `companyPaymentSettings.offeredToBuyers` (new) | `companies/index.ts` |
| `catalog` content repository | `publicImageUrl` (new) | `shared/images` |
| `catalog` browse composition | `products.listNewestPerCategory` | `products/composition.ts` |
| Ops script (content) | `storeCompanyImage` (new) | `shared/images` |
| Ops script (design) | `storeAppearance.assignPrivateTheme` | `store-appearance/composition.ts` |
| Routes and middleware | `storeAppearance.getPublic`, `storefrontContent.read`, `storefrontContent.paymentMethodNames`, `catalogBrowse.browse`, `catalogBrowse.storeHome` | compositions above |

The checkout loader does not import the content composition (product rule: the checkout never reads the content). A unit test of `app/routes/checkout.tsx` pins it (§14), and the buyer E2E's checkout step shows no announcement bar.

## 10. Mobile

No change. Web editor changes (presentation of `apps/core`):

| File | Change |
| --- | --- |
| `app/components/store-appearance-editor-actions.ts` | `AppearancePart` (`readable` \| `unknown_theme` \| `failed`, the type of the editor loader's appearance part) carries `privateTheme` on its first two variants, so the route can show the «Diseño a medida» notice. |
| `store-appearance/presentation/editor-draft.ts` | `EditorSource` variants carry `privateTheme` (mirroring `AppearancePart`); `resetDraftOf(source)` keeps the published public theme when there is a private theme (reset removes only the logo), else `resetDraft`. |
| `app/routes/store-appearance-settings.tsx` | With `privateTheme`: the theme section is replaced by the «Diseño a medida» section (title + notice, no picker, no call to action); the unknown-theme notice is not shown; the preview receives `theme: privateTheme`; save sends `{ logoImageId, theme: draft.appearance.theme }`, which is the published public theme because nothing can change it. |
| `app/components/store-preview/store-preview-frame.tsx` | Label `storePreview.privateLabel` («Diseño a medida · {{origin}}») when `isPrivateStoreTheme(theme)`, else today's. |

Contradiction with a product rule, kept visible for the founder (§17): the product says **Guardar cambios** on a store with a private design «never changes the stored public theme». In the unknown-stored-theme state with a private theme, the editor's draft starts from Clásico (it cannot rebuild a theme it does not know), so a logo save stores Clásico as the public theme. The state is reachable only if the code list and the `CheckoutTheme` enum diverge, which the database prevents, so it cannot happen in a running system; buyers keep seeing the private theme either way.

## 11. Transactions and concurrency

**Assign private theme** (`assign-store-design.ts`):
1. `withTenantIsolation(companyId)` + one transaction.
2. Company exists (`Company` under RLS).
3. `SELECT "customThemeId" … FOR UPDATE` of the appearance row, when it exists.
4. Same value → commit with no write. Else `INSERT … ON CONFLICT ("companyId") DO UPDATE SET "customThemeId" = …`.
5. Two runs at once: the row lock serializes them when the row exists; the primary key settles the first creation. A seller saving the logo at the same moment touches other columns of the same row; the row lock orders the two writes and neither overwrites the other's columns.

**Set content** (`storefront-content.ts set`):
1. `withTenantIsolation(companyId)` + one transaction.
2. Company exists; hero image owned (read under the tenant).
3. Row `FOR UPDATE` when it exists; merge and validate; no change → no write.
4. Upsert of the full merged row; `P2003` → `INVALID_IMAGE`; `23514` (check) cannot happen after validation and is reported as `PERSISTENCE_UNAVAILABLE` if it does.
5. Single operator; the lock keeps a partial update from losing another's fields.

**Upload image:** one `uploadImage` call (object stored, then the `Image` row); not part of the content transaction, so a later `set` failure leaves an orphan image, as an abandoned logo upload does.

Reads (loaders) take no locks. The sections query and the category counts are separate statements; a product hidden in between can leave a section with 3 cards, which `completeHomeSections` drops.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma`, `prisma/migrations/<ts>_add_private_store_theme_and_storefront_content/` | §7 |
| `shared/store-themes.ts` | `StoreThemeDefinition<Id extends string = StoreThemeId>` |
| `store-appearance/domain/private-store-themes.ts` (new) | Registry, `StorefrontThemeId`, `storefrontThemes`, parsers |
| `store-appearance/domain/private-themes/rosa.ts`, `rosa-palette.ts` (new) | `rosa` definition; palette only in `rosa-palette.ts` |
| `store-appearance/domain/store-appearance.ts` | `StoredStoreAppearance` |
| `store-appearance/application/store-appearance.ts` | §5.1, §5.2 |
| `store-appearance/application/assign-private-store-theme.ts` (new) | §5.3 |
| `store-appearance/infrastructure/store-appearance-repository.ts` | `loadStoreAppearance` returns `StoredStoreAppearance`; `findPrivateThemeForUpdate`, `savePrivateTheme` |
| `store-appearance/composition.ts` | `assignPrivateTheme` |
| `store-appearance/presentation/store-appearance-schemas.ts`, `store-theme.tsx`, `store-theme-style.ts` | Lookups through `storefrontThemes` |
| `store-appearance/presentation/store-theme.css` | New `data-store-part` hooks: `announcement`, `hero`, `home-section`, `chat-float`, `chat-order`, `payment-methods`; floating button hidden under an open dialog |
| `catalog/domain/home-sections.ts`, `payment-method-names.ts` (new) | Types and limits (T0c); `planHomeSections`/`completeHomeSections` (T3); `paymentMethodNames` (T2) |
| `catalog/domain/storefront-content.ts`, `category-order.ts` (new) | §6.2 (T2); §6.3 ordering (T3) |
| `catalog/application/storefront-content.ts` (new), `browse-catalog.ts` | §5.4, §5.5; §5.6 (`browseStoreHome` added and sections removed from `browseCatalog` by T7) |
| `catalog/infrastructure/storefront-content-repository.ts` (new) | Load with the hero join, find for update, save, image owned |
| `catalog/content-composition.ts` (new) | `storefrontContent.read`, `.set`, `.paymentMethodNames` |
| `catalog/browse-composition.ts` | `browse(input, storefront)`, `storeHome(storefront)` (T7), `listNewestPerCategory` dependency |
| `companies/domain/payment-settings.ts`, `companies/composition.ts` | `BuyerPaymentMethod`, `buyerPaymentMethods`; `companyPaymentSettings.offeredToBuyers` |
| `catalog/presentation/browse-schemas.ts`, `category-row.ts`, `storefront-content-schemas.ts` (new) | `/productos` addresses and `legacyListingAddress` (T7); ordering import; public projection |
| `products/infrastructure/catalog-products-repository.ts`, `application/catalog-products.ts`, `composition.ts` | `offered` fragment, `listNewestPerCategory` |
| `src/shared/images/index.ts` | `storeCompanyImage`, `publicImageUrl` |
| `apps/core/scripts/assign-store-design.ts`, `storefront-content.ts` (new) | Ops scripts |
| `app/storefront/layout-types.ts`, `layouts.ts` | `StorefrontLayouts.modules`; `Record<StorefrontThemeId, …>` with `rosa`; optional `storeHome` (T7, `rosa` only) |
| `app/storefront/layouts/rosa/home.tsx`, `product.tsx`, `store-home.tsx` (T7) | Diamond structure: listing (bar, header, search, row, grid), product page, store home (bar, header, hero, search, sections) |
| `app/storefront/storefront-data.ts`, `preview-home.ts`, `use-catalog-search.ts`, `use-home-search.ts` (T7) | §6.4; listing links; the home's search |
| `app/storefront/chat-link.ts`, `storefront-texts.ts` (new) | Chat link and messages; texts |
| `app/components/catalog-storefront-blocks.tsx` (new) | `CatalogAnnouncementBar` (with its accessible name), `CatalogHero` (drops itself when the image fails to load, §2), `CatalogHomeSections` (**Ver más** with a tappable area at least 44 px high), `CatalogFloatingChat`, `CatalogChatOrder`, `CatalogUnitPriceCaption`, `CatalogPaymentMethods` |
| `app/components/catalog-sections.tsx`, `catalog-home-blocks.tsx`, `catalog-product-blocks.tsx`, `catalog-categories.tsx` | `CatalogShell` takes `chrome` (announcement above the header, floating chat, 88 px bottom space when the button shows); `CatalogHomeShell` passes it; `CatalogProductSummary` takes a `priceCaption` slot; `CatalogHomeSearch` takes focus on a `PUSH` arrival with `focusSearch` state; `CatalogStoreHomeSearch` (T7) is the home's field, built on `CatalogSearchField`, whose placeholder and accessible name become catalog text keys (T7); `CatalogProductCategories` links through `catalogAddress` (T7); `CatalogHomeCategories` has no `allTarget` (T7 removes it) |
| `app/routes.ts`, `app/routes/catalog-home.tsx` (T7), `catalog.tsx`, `catalog-product.tsx`, `app/middleware/storefront.ts`, `app/storefront-error.ts`, `app/root.tsx` | §5.8, §5.9 |
| `app/routes/store-appearance-settings.tsx`, `app/components/store-appearance-editor-actions.ts`, `editor-draft.ts`, `store-preview-frame.tsx` | §10 |
| `app/locales.ts` | Merge `storefront-texts.ts` |

- Layout rules stay: `rosa` layouts import only shared blocks and their own folder; blocks receive data by props; `app/storefront` and `app/components/catalog-*` never import a composition or an adapter (`chat-link.ts` is pure).
- Structural style of `rosa` (uppercase section titles, the section grid, the frameless card composition) lives in the `rosa` layout classes; no structural token is added to the shared menu (founder decision).

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `invalid_stored_store_appearance` | error | `store-appearance-repository.ts` | `["companyId", "errorCode: UNKNOWN_PRIVATE_THEME", "invalidFields: [customThemeId]"]` |
| `unable_to_read_catalog` | error | content repository, products repository, content composition | `["companyId", "operation: read_storefront_content \| list_catalog_sections \| read_payment_methods", "errorCode", "err"]` |
| `http_request_completed` (bound) | info | `catalog-home.tsx`, `catalog.tsx`, `catalog-product.tsx` | adds `["storefrontContent: loaded \| none \| failed \| unused"]` (`failed` comes from the composition's discriminated answer, §5.4); `storeTheme` already carries `rosa`. The store home binds `operation: "show_store_home"` and `homeView: sections \| legacy_address \| no_home \| no_content \| sections_off \| no_sections`, so every redirect of `/` says why |
| `store_design_assigned` | info | `assign-store-design.ts` | `["companyId", "privateTheme", "change: assigned \| removed \| unchanged"]` |
| `store_design_assignment_failed` | error | `assign-store-design.ts` | `["companyId", "errorCode"]` |
| `storefront_content_saved` | info | `storefront-content.ts set` | `["companyId", "change", "changedFields", "hasAnnouncement", "hasHero", "homeSections", "hasChatPhone"]` |
| `storefront_content_rejected` | warn | `storefront-content.ts` | `["companyId", "errorCode", "invalidFields"]` |
| `storefront_image_uploaded` | info | `storefront-content.ts upload-image` | `["companyId", "imageId", "bytes", "contentType", "width", "height"]` |
| `storefront_hero_over_budget` | warn | `storefront-content.ts upload-image` | `["companyId", "imageId", "bytes", "width", "budgetBytes: 153600", "budgetWidth: 1600"]` |

Never logged: the announcement text, the hero description, the chat number, prefilled messages, the store URL or subdomain (existing rule), and the client's or reference store's name (no identifier carries it).

## 14. Tests

### Core unit

`store-appearance/domain/private-store-themes.test.ts` (and `store-themes.test.ts` walking `storefrontThemeIds`)
- `test("keeps the public list at the five themes and lists rosa only as private")`
- `test("defines every color and style token in every public and private theme")`
- `test("meets 4.5:1 for every text pair of every theme, including each stop of every gradient")`
- `test("meets 3:1 for field, control, selected and focus boundaries against card and every background stop in every theme")`
- `test("meets 4.5:1 for the floating chat glyph on its fill and 3:1 for its edge against every background stop and the card in themes that render content")`
- `test("shows an 8:1 logo at least 24 px tall on a 390 px phone and leaves the store name 96 px beside it in every theme")`
- `test("writes only opaque HEX colors in every theme")`
- `test("makes rosa light, with Outfit for body, headings, product names and buttons")`
- `test("rejects an id outside the private registry, a public theme id included")`

`store-appearance/presentation/store-theme-style.test.ts`, `store-theme.test.tsx`
- `test("scopes every value of the chosen theme to its subtree, private themes included")`
- `test("paints the rosa gradient over its background")`
- `test("paints rosa light whatever the system preference")`

`store-appearance/application/store-appearance.test.ts`
- `test("renders the private theme instead of the saved public theme when the id is registered")`
- `test("renders the saved public theme when the private id is null")`
- `test("renders the private theme without logo when the stored public theme is unknown")`
- `test("falls back to Clásico without logo when the stored public theme is unknown and there is no private theme")`
- `test("returns the private theme next to the seller's readable appearance")`
- `test("returns the private theme with the unknown stored theme state")`
- `test("rejects saving rosa as the public theme and changes nothing")`

`store-appearance/application/assign-private-store-theme.test.ts`
- `test("assigns a private theme to a company without an appearance row")`
- `test("reports unchanged and writes nothing when the same theme is assigned again")`
- `test("removes the private theme with null")`
- `test("stops with COMPANY_NOT_FOUND for an unknown company")`

`catalog/domain/storefront-content.test.ts`
- `test("accepts an announcement of 90 characters counting an emoji as one")`
- `test("rejects an announcement of 91 characters or with a line break")`
- `test("rejects a hero without description and a description longer than 160 characters")`
- `test("accepts 51987654321 and rejects +51 987 654 321, 7 digits and 16 digits")`
- `test("keeps every stored field the input leaves undefined and clears the ones set to null")`
- `test("reports no changed field when the input repeats the stored values")`

`catalog/application/storefront-content.test.ts`
- `test("reads no content for a company without a row")`
- `test("drops the hero when its storage URL cannot be built and keeps the rest")`
- `test("rejects an image of another company as hero and writes nothing")`
- `test("rejects an unknown company and writes nothing")`

`catalog/application/browse-catalog.test.ts`
- `test("reads the 8 newest cards and the sections in parallel for the store home when at least 2 categories qualify")` (T7)
- `test("reads no card and no section for the store home when fewer than 2 categories qualify")` (T7)
- `test("answers no_sections for the store home when the sections read fails or leaves fewer than 2 complete sections")` (T7)
- `test("answers no_sections for the store home when the Nuevo ingreso read fails")` (T7)
- `test("never reads sections for a listing page")` (T7)

`catalog/domain/home-sections.test.ts`
- `test("plans Vestidos, Blusas and Faldas and leaves out Accesorios with 2 offered products")`
- `test("plans no sections when only one category has 4 or more offered products")`
- `test("orders sections by offered count and breaks ties A–Z ignoring accents")`
- `test("plans at most 8 categories")`
- `test("drops a section that came back with fewer than 4 cards and falls back below 2 sections")`

`catalog/domain/payment-method-names.test.ts`
- `test("lists the wallet first and then the transfer with its bank")`
- `test("returns no names when the store offers no method")`

`companies/domain/payment-settings.test.ts`
- `test("offers buyers a wallet only when its QR image URL resolved")`
- `test("offers buyers a transfer with or without its image")`

`catalog/presentation/browse-schemas.test.ts` (T7)
- `test("writes /productos?categoria=<id>&q=<text>&page=<n> without the parts that are not set")`
- `test("writes /productos for the listing without filters")`
- `test("finds q, categoria and page on / and keeps their values and order for the permanent redirect")`
- `test("finds no listing filter on / with only fbclid or vista")`
- `test("reads /productos?vista=todos as the first page of every product")`

`app/storefront/use-catalog-search.test.tsx`, `use-home-search.test.tsx` (T7)
- `test("keeps search and category on page links of /productos")`
- `test("opens /productos?q=vestido 300 ms after vestido is typed on the home, pushing a history entry")`
- `test("stays on the home while fewer than 2 characters are typed")`
- `test("focuses the listing's field with the caret at the end on a push from the home's search")` (T7)
- `test("does not focus the listing's field when its entry is restored by Back or Volver al catálogo after a search from the home")` (T7)
- `test("does not focus the listing's field on a push without focusSearch")` (T7)

`app/storefront/chat-link.test.ts`
- `test("prefills the product, its combination and its link for Pedir por WhatsApp")`
- `test("prefills the product and its link when nothing is chosen")`
- `test("prefills the store link for the floating button")`
- `test("never writes price, stock or quantity in a message")`

`app/storefront/layouts.test.ts`, `app/components/catalog-gallery.test.tsx`, `checkout-sections.test.tsx`
- `test("gives every public and private theme a listing and a product layout")`
- `test("gives a store home layout only to rosa")`
- `test("declares home content and payment methods only for rosa")`
- `test("mounts each theme's product layout from the registry, rosa included")`
- `test.each(storefrontThemeIds)("keeps the same sections, fields and texts in the %s theme")`

`app/components/catalog-storefront-blocks.test.tsx`
- `test("shows the announcement on the primary color and no bar without text")`
- `test("renders the hero eagerly with high priority, its description as alternative text and a reserved 4:3 box")`
- `test("renders no hero without an image")`
- `test("gives the announcement bar its accessible name")`
- `test("removes the hero and its space when the image fails to load")`
- `test("removes the hero and its space when the image had already failed before hydration")`
- `test("shows Nuevo ingreso first and one titled section per category with Ver más to /productos?categoria=<id>")`
- `test("gives Ver más a tappable area at least 44 px high")`
- `test("links Ver más on Nuevo ingreso to /productos")`
- `test("renders the rosa store home as bar, header, hero, search and sections with no category row and no grid")`
- `test("renders the rosa listing with bar, search, row and grid and without hero or sections")`
- `test("links Todos to /productos and marks it current without a category")`
- `test("shows the floating WhatsApp button on the rosa listing when the store has a number")` (T7)
- `test("links each category of the product page categories line to /productos?categoria=<id>")` (T7)
- `test("reads the search field's placeholder and accessible name from the catalog texts")` (T7)
- `test("names the floating button Escribir por WhatsApp (se abre en una pestaña nueva) and opens a new tab")`
- `test("renders no chat control without a chat number")`
- `test("shows Medios de pago: Yape · Transferencia BCP and no line without methods")`
- `test("shows Precio unitario directly above the price")`

`app/routes/checkout.test.tsx`
- `test("never reads the storefront content for the checkout")`

`app/routes/catalog-home.test.ts` (T7; registry and compositions mocked)
- `test("redirects / temporarily to /productos without query for a public theme and never reads the content or starts the browse")`
- `test("redirects / with q, categoria or page permanently to /productos with the same filters before any read")`
- `test("shows the home at /?fbclid=abc and ignores the parameter")`
- `test("redirects / temporarily to /productos when the store has no content, the content read fails or the sections switch is off, without starting the browse")`
- `test("redirects / temporarily to /productos when the store home browse answers no_sections")`
- `test("passes the content, the hero, the 8 Nuevo ingreso cards and the sections to the rosa store home")`
- `test("preloads the hero image with high priority only when the home has a hero")`
- `test("answers Catálogo no disponible for an unpublished store and the load error when the browse fails")`
- `test("logs the homeView and the storefrontContent value of every answer of /")`

`app/routes/catalog.test.ts`, `catalog-page.test.tsx`, `catalog-product.test.tsx` (registry and compositions mocked)
- `test("lists /productos?q=polo&page=2 with the search and page given to the browse and no sections asked")`
- `test("redirects a malformed or unknown category to /productos with the same search")`
- `test("redirects a page past the last to the first page of /productos")`
- `test("passes the announcement and the chat but no hero to the rosa listing")`
- `test("passes no content to a public theme's layout even when the store has content")`
- `test("renders the listing without announcement or chat when the content read fails")`
- `test("shows payment method names only on a found product of a layout that shows them")`
- `test("reports storefrontContent failed when the content read fails and none when the store has no content")`
- `test("shows the announcement and the floating button on Este producto ya no está disponible for a layout that renders content")`

`app/middleware/storefront.test.ts`, `app/root.test.tsx`
- `test("carries the content chrome in the store-not-found header for a layout that renders content")`
- `test("serves /productos and /productos.data on a brand host")` (T7)
- `test("answers 404 for /productos on the app host")` (T7)
- `test("shows the announcement and the floating button on No encontramos esta página")`

`app/routes/store-appearance-settings.test.tsx`, `store-appearance-preview.test.tsx`
- `test("replaces the theme section with the Diseño a medida notice for a store with a private theme")`
- `test("shows only the private design notice when the stored public theme is unknown")`
- `test("removes only the logo on Restablecer apariencia with a private theme")`
- `test("saves the logo with the published public theme unchanged")`
- `test("labels the preview Diseño a medida · Tus productos")`
- `test("accepts the private theme in the preview message and mounts its listing layout without announcement, hero or sections")`

`app/locales.test.ts` covers the new keys in both locales (existing test).

### Core integration

`store-appearance-repository.integration.test.ts`
- `test("reads the private theme next to the saved public theme")`
- `test("reads an unregistered private id as no private theme and logs it as invalid stored data")`
- `test("keeps the private theme when the seller saves the logo and the public theme")`

`assign-private-store-theme.integration.test.ts`
- `test("assigns and removes a private theme under the company context without touching the logo or public theme")`

`storefront-content-repository.integration.test.ts`
- `test("creates the content row under the company context and reads it back with the hero storage key in one statement")`
- `test("rejects another company's image as hero through the composite key")`
- `test("rejects a hero without description and a malformed chat number at the database")`
- `test("never reads another company's content")`

`catalog-products-repository` (in `browse-catalog.integration.test.ts`)
- `test("lists the 4 newest offered products of each requested category in the requested order")`
- `test("leaves hidden, inactive, other-currency and variant-less products out of the sections")`
- `test("lists a product in two categories in both sections")`

`catalog-sections-performance.integration.test.ts` (opt-in, `CATALOG_SECTIONS_PERFORMANCE=1`, same seeding as the categories plan test)
- `test("reads 8 sections of 4 products within budget at 5,000 products and prints the plan")`

`content-composition.integration.test.ts`
- `test("reads the payment method names under the company context")`

`store-appearance/presentation/api-routes.integration.test.ts`
- `test("answers 400 when a seller sends rosa as the theme and leaves the private theme unchanged")`
- `test("returns the saved public theme to mobile for a store with a private theme")`

### Web E2E (happy path)

- `tests/e2e/store-appearance-private.spec.ts`: `test("a seller with a private design sees the Diseño a medida notice, changes the logo and previews the private look")`
- `tests/e2e/public-catalog-private-design.spec.ts` (rewritten by T7): `test("a buyer browses the sections home, opens a category with Ver más at /productos, returns home with the store name, searches from the home, opens a product with payment methods and WhatsApp, adds it to the cart and continues to a checkout in the private look")`; it also opens `/?categoria=<Vestidos>` and lands on `/productos?categoria=<Vestidos>`.
- `tests/e2e/public-catalog.spec.ts`, `public-catalog-categories.spec.ts` (updated by T7): every listing address waited for is under `/productos`; the first visit of a public store's `/` lands on `/productos`; `/?q=polo` lands on `/productos?q=polo`; «Volver al catálogo» from «No encontramos esta página» lands on `/productos`; a product opened from a shared link has «Volver al catálogo», which lands on `/productos` (product criterion 5a); the product page categories line opens `/productos?categoria=<id>` in one navigation.
- Specs that open a store at `/` or wait for listing addresses and that T7 must check and adjust where needed: `hide-product.spec.ts`, `products-categories.spec.ts` (waits for `?categoria=`), `checkout.spec.ts`, `buyer-payment.spec.ts`, `checkout-location-a11y.spec.ts`, `mobile-checkout.spec.ts`, `store-appearance-buyer.spec.ts`, `public-catalog-theme.spec.ts`.

### Pending manual checks

- On a 390 px phone and a 1366×768 laptop: the hero, search, row and first section within the first screen of the laptop; the floating button never covers the cart button, the last card row or the page steps; opening the cart sheet hides it.
- WhatsApp on a phone opens the store's chat with the prefilled text; on a computer, WhatsApp Web opens with the same text.
- LCP of the home with the real optimized hero (WebP, 1600 px, under 150 KB) on a throttled phone profile.
- The registry weight measurement (gzip of each route's preload set) before and after, against the 10 KB budget.
- A hero whose object is missing from storage: the home shows no hero and no empty box.
- A 90-character announcement takes at most 2 lines on a 390 px phone and 1 line on a laptop, and scrolls away with the page (not fixed).
- The open cart sheet shows no announcement bar and no floating button.
- LCP with and without the hero preload link; the link is kept only if it does not make LCP worse.
- (T7) On a phone: typing in the rosa home's field opens `/productos?q=…` with the text kept and the field focused. Expected on Android Chrome: the keyboard stays up. Expected on iOS Safari: the field is focused but the keyboard closes, because iOS raises it only on a user gesture; this is accepted (the product promises the text and the focus, not the keyboard). Back returns to the home at the position left; a product opened from the listing reached by that search returns to it with «Volver al catálogo» at the position left, with the field not focused.
- (T7) Registry weight: gzip of the preload sets of `/`, `/productos` and `/productos/<id>` against the T4 baseline, each within the 10 KB budget.

## 15. Limits and checks during implementation

- `rosa-palette.ts` holds option A as a placeholder until the founder confirms the client's approval; nothing is published to a store before T6 (operations assign `rosa` only after T6 merges).
- No seller editor for content, no mobile notice, no content in public themes, no product-page preview, no per-screen hero (product out of scope).
- Verify that `VARCHAR(90)` and the domain parser agree on an emoji with a variation selector (two code points): the parser counts code points like the database.
- Verify that `fetchPriority` renders as `fetchpriority` in React 19 SSR.
- Verify the dialog selector hides the floating button for the cart sheet, the «Ver todas» panel and the lightbox (all three must render `role="dialog"` with `data-state="open"`).
- Verify `core_app` can read and write the new table under forced RLS (default privileges).
- The sections plan test decides whether an index is needed; no index is added on assumption.
- `StoreThemeDefinition<Id>` must not change any mobile type check (`pnpm --dir apps/mobile typecheck`).
- On `/` of a `rosa` store, the store home browse starts only after the content read answers with the switch on, and reads cards only with a plan of at least 2 categories (§5.8). The listing's browse never reads sections.
- (T7) A public store's `/` (the usual entry from Instagram) now costs the middleware's store lookup, one appearance read and one HTTP round trip (the `302`) before the listing request starts, which repeats the store lookup and the appearance read. No content read and no browse run on that `/`. On a client-side tap of the header link (or «Volver al catálogo» from a shared link) on a public theme, the cost is two loader round trips (`/_root.data` answering the `302`, then `/productos.data`). The seller's catalog link stays `/` because the product keeps `/` as the store's address.
- (T7) A `rosa` home reads appearance, content, store, counts, then 8 cards and the sections in parallel: two one-row reads more on the critical path than a listing page (§5.8 step 7), in exchange for never running a browse that a redirect throws away.
- (T7) Text typed on the home in the instant between the search firing and the listing loading is replaced by the applied term when the listing mounts (its field starts from `q`). Accepted: the window is one loader round trip, and the listing's own debounce resumes from there.
- (T7) `CatalogSearchField` and the catalog route's «Catálogo no disponible» carry Spanish literals today; T7 moves the two it reuses (field placeholder and accessible name, the unavailable title) into catalog text keys in `storefront-texts.ts` (`es` and `pt`), read through `useCatalogText`, so the new route adds no literal. Other pre-existing catalog literals (`StoreNotFound`'s «Volver al catálogo») are out of scope.
- Follow-up improvement (not in this feature, no risk): make `orders/composition.ts` (buyer payment view) and `store-appearance/composition.ts` (`paymentMethods`) use `companyPaymentSettings.offeredToBuyers`, so the buyer payment rule has one implementation everywhere. Until then the three paths implement the same rule and the companies unit test pins it.

## 16. Implementation plan

### Order and parallelism

```text
Wave 0:  T0a schema        T0b theme registry and theme tests        T0c page contracts, shared catalog types, texts, vista
Wave 1:  T1 private theme mechanism (T0a, T0b, T0c)   T2 content, buyer payment methods and scripts (T0a, T0c)
         T3 sections query inside browse (T0c)        T4 rosa blocks and layouts (T0b, T0c)
Wave 2:  T5 loader wiring and buyer journey (T1, T2, T3, T4)
Gate:    T6 approved palette (T0b + founder confirms A or B): touches only rosa-palette.ts; merges whenever the confirmation arrives, last by default
Wave 3:  T7 listing at /productos and store home at / (T0a–T6, all merged)
```

T0a–T6 are merged; their sections below record what each delivered. T7 is alone in its wave and is the only task that removes `vista=todos` (`all` in the query, the browse input and the listing data, `HomeFront`, `allTarget`).

Two rules hold for every wave: no two tasks of one wave edit the same file, and no task needs a type that another task of its own wave creates. Every type more than one task uses is created in Wave 0, or in an earlier wave than every task that uses it:

| Shared type or contract | File | Created by | Imported by |
| --- | --- | --- | --- |
| `PrivateStoreThemeId`, `StorefrontThemeId`, `storefrontThemes`, `isPrivateStoreTheme` | `store-appearance/domain/private-store-themes.ts` | T0b | T1, T4, T5, T6 |
| `StorefrontLayouts.modules` | `app/storefront/layout-types.ts` | T0b | T4, T5 |
| `RankedCategory`, `HomeSection`, `homeSectionLimits` | `catalog/domain/home-sections.ts` | T0c | T3 (adds the functions), T4, T5 |
| `PaymentMethodName` | `catalog/domain/payment-method-names.ts` | T0c | T2 (adds the function), T4, T5 |
| `HomeData`, `ProductData`, `HomeFront`, `StorefrontChrome`, `StorefrontContentData`, `ChatTarget`, `CatalogListing.all` | `app/storefront/storefront-data.ts` | T0c | T4, T5 |
| `parseCatalogQuery`/`catalogAddress` with `all`, `CatalogSearchControl` links | `browse-schemas.ts`, `use-catalog-search.ts` | T0c | T4, T5 |
| Catalog and editor text keys | `app/storefront/storefront-texts.ts`, `app/locales.ts` | T0c | T1, T4 |
| `BrowseCatalogInput.all` (optional) | `catalog/application/browse-catalog.ts` | T3 | T5 |
| Column and table | `schema.prisma` + migration | T0a | T1, T2 |

File owners per wave:

| File | W0 | W1 | W2 | Gate |
| --- | --- | --- | --- | --- |
| `schema.prisma`, migration | T0a | | | |
| `shared/store-themes.ts`, `private-store-themes.ts`, `private-themes/rosa.ts`, theme tests, `store-appearance-schemas.ts`, `store-theme.tsx`, `store-theme-style.ts`, `layouts.ts`, `layout-types.ts`, `layouts.test.ts`, `catalog-gallery.test.tsx`, `checkout-sections.test.tsx`, `store-appearance-preview.test.tsx` | T0b | | | |
| `private-themes/rosa-palette.ts` | T0b | | | T6 |
| `store-preview-frame.tsx` | T0b | T1 | | |
| `layouts/rosa/*` | T0b | T4 | | |
| `storefront-data.ts`, `catalog.tsx` | T0c | | T5 | |
| `preview-home.ts`, `browse-schemas.ts`, `use-catalog-search.ts`, `storefront-texts.ts`, `locales.ts` | T0c | | | |
| `catalog/domain/home-sections.ts` | T0c | T3 | | |
| `catalog/domain/payment-method-names.ts` | T0c | T2 | | |
| store-appearance application, repository, composition, `editor-draft.ts`, `store-appearance-editor-actions.ts`, `store-appearance-settings.tsx`, `assign-store-design.ts`, the editor E2E | | T1 | | |
| `catalog/domain/storefront-content.ts`, content application, repository, `content-composition.ts`, `storefront-content-schemas.ts`, `companies/domain/payment-settings.ts`, `companies/composition.ts`, `shared/images/index.ts`, `storefront-content.ts` script | | T2 | | |
| products repository, application, composition; `browse-catalog.ts`, `browse-composition.ts`, `category-order.ts`, `category-row.ts`, plan test | | T3 | | |
| `catalog-storefront-blocks.tsx`, `chat-link.ts`, `catalog-home-blocks.tsx`, `catalog-product-blocks.tsx`, `catalog-categories.tsx`, `store-theme.css` | | T4 | | |
| `catalog-sections.tsx` | | T4 | T5 | |
| `catalog-product.tsx`, `middleware/storefront.ts`, `storefront-error.ts`, `root.tsx`, the buyer E2E | | | T5 | |

### T0a. Schema: private theme column and content table

**Scope:** §7.1 and §7.2 in `schema.prisma` and one generated migration with RLS, checks and back relations; `pnpm exec prisma generate`.
**Out of scope:** any code reading or writing the new column or table.
**Acceptance criteria:**
1. After `migrate deploy` on a database with appearance rows, every row has `customThemeId = NULL` and the catalog renders as before.
2. Inserting content with `heroImageId` and no `heroAlt`, a `chatPhone` of `+51987`, or an announcement of 91 characters fails at the database.
3. Under company A's context, selecting `CompanyStorefrontContent` never returns company B's row; inserting with B's `companyId` fails.
**Tests:** the content repository integration tests run in T2 against this schema; this task runs the existing migration suite.
**Depends on:** nothing.

### T0b. Theme registry and theme tests

**Scope:** `StoreThemeDefinition<Id>`; `private-store-themes.ts` with `rosa` (`rosa.ts`: styles from Suave with Outfit, light, frameless cards, pill buttons, price weight 600; `rosa-palette.ts`: option A as placeholder and every remaining token chosen to meet the floor); `storefrontThemes` used by `publicStoreAppearanceSchema`, `StoreTheme`, `storeThemeCss` and the preview label lookup in `store-preview-frame.tsx` (still the definition name; T1 replaces it with the private label); `StorefrontLayouts.modules` and the `rosa` registry entry with `home`/`product` as copies of Suave's layouts (`modules: { homeContent: true, paymentMethods: true }`, the five public entries `false`); every theme test walking `storefrontThemeIds`, including the chat-glyph and edge pairs.
**Out of scope:** reading `customThemeId`, page data, rendering content, the editor notice, final palette values.
**Acceptance criteria:**
1. `pnpm --dir apps/core typecheck`, `lint`, `deps:check`, `test:unit` and `pnpm --dir apps/mobile typecheck` pass.
2. The theme tests fail if a `rosa` text pair drops below 4.5:1 (checked by breaking a value locally) and pass with option A.
3. Every public theme renders the same catalog, product page and checkout as before (existing tests unchanged in meaning).
**Tests:** §14 unit titles for the registry, theme style, layouts registry, gallery, checkout sections and preview message.
**Depends on:** nothing.

### T0c. Page contracts, shared catalog types, texts and `vista`

**Scope:** `catalog/domain/home-sections.ts` with `RankedCategory`, `HomeSection`, `homeSectionLimits` (no functions); `catalog/domain/payment-method-names.ts` with `PaymentMethodName` (no function); the page data types of §6.4 in `storefront-data.ts`, with `homeData`/`productData` filling `front: { kind: "listing" }`, `content: null`, `paymentMethods: null`; `previewHome` updated; `vista=todos` in `browse-schemas.ts`, `use-catalog-search.ts` and the home loader's `all` (one field in `catalog.tsx`); `storefront-texts.ts` with every catalog and editor text of the product draft in `es` and `pt`, merged into `locales.ts`.
**Out of scope:** any function over the shared types, any read, any rendering of the new fields.
**Acceptance criteria:**
1. `typecheck`, `lint`, `deps:check` (the two domain files import only domain types) and `test:unit` pass.
2. `/?vista=todos&page=2` on any store lists page 2 of every product; searching or choosing a category from it drops `vista`.
3. `app/locales.test.ts` passes with the new keys in both locales.
**Tests:** §14 titles for `vista` and the locales test.
**Depends on:** nothing.

### T1. Private theme mechanism: resolution, editor and assignment script

**Scope:** §5.1–§5.3, repository changes of §12, `assignPrivateTheme` in the composition, `scripts/assign-store-design.ts` (`--company <uuid> --theme <id|"">`), editor changes of §10 including the private preview label, observability rows for assignment and `UNKNOWN_PRIVATE_THEME`, E2E `store-appearance-private.spec.ts`.
**Out of scope:** content, sections, rosa structure (the `rosa` layouts are still Suave's copies), final palette.
**Acceptance criteria:**
1. Store A assigned `rosa`: its catalog home, product page and checkout render with `data-store-theme-id="rosa"` (Outfit, gradient); its web editor shows «Diseño a medida» with the notice, no «Tema» title, and both preview views labelled «Diseño a medida · …».
2. Store B sends `rosa` through `PUT /api/store-appearance`: 400, nothing changes; mobile reads B's appearance as before.
3. A's seller saves «Boutique» from the API: success, buyers still see `rosa`; the script with `--theme ""` makes A render Boutique.
4. Running the script twice with `rosa` logs `assigned` then `unchanged`; an unknown id or company stops with its reason and writes nothing.
5. A row with `customThemeId = 'gone'` renders the saved public theme and logs `invalid_stored_store_appearance` at `error` with `UNKNOWN_PRIVATE_THEME`.
6. The editor in Portuguese shows the notice and labels in Portuguese.
**Tests:** §14 titles for `store-appearance` application, assignment, repository and API integration, editor and preview routes, and the editor E2E.
**Depends on:** T0a, T0b, T0c (texts).

### T2. Home content, buyer payment methods and the content script

**Scope:** §5.4, §5.5, §5.7; content domain (brands, `StorefrontContentChange`, merge), application, repository (row joined to the hero `Image`), `content-composition.ts` with the discriminated read answer, `publicStorefrontContentSchema`, `storeCompanyImage` and `publicImageUrl` in `shared/images`, `BuyerPaymentMethod`/`buyerPaymentMethods` and `companyPaymentSettings.offeredToBuyers` in `companies`, `paymentMethodNames` added to the T0c file, `scripts/storefront-content.ts` (`upload-image --company --file`, `set --company [--announcement] [--hero-image --hero-alt | --no-hero] [--sections on|off] [--chat-phone | --no-chat-phone]`), observability rows for content, uploads and payment names.
**Out of scope:** loaders and rendering (T5, T4); moving the orders and editor-preview payment paths to the new capability (§15 follow-up).
**Acceptance criteria:**
1. `set` with «Envíos a todo el Perú 🚚», a hero image of the company and its description, sections on and 51987654321 creates the row; repeating it logs `unchanged` and writes nothing.
2. `set` with a hero image of another company, a 91-character announcement, a hero without description or `+51 987` stops with the reason and leaves the row unchanged.
3. `storefrontContent.read` answers `loaded` with the hero URL built from the joined storage key (one statement, checked in the integration test); with no row, `none`; with the database failing, `failed` and one `read_storefront_content` log.
4. `upload-image` of a 400 KB, 2400 px JPEG uploads it, prints its id and logs `storefront_hero_over_budget`.
5. `paymentMethodNames` for a store with Yape (QR resolving) and BCP returns wallet then transfer; with the QR not resolving, only the transfer; read through the composition, it returns the names under the company context (integration test).
**Tests:** §14 content, companies and payment names unit titles, content repository and composition integration titles.
**Depends on:** T0a, T0c.

### T3. Sections query inside browse

**Scope:** §5.6, §6.3, §7.3: `offered` SQL fragment shared by the three statements, `listNewestPerCategory` (repository, application, products composition), `planHomeSections`/`completeHomeSections` added to the T0c file, `category-order.ts` with `category-row.ts` importing it, `browseCatalog` with the optional `all` input, `wantsHomeSections` and parallel page and sections reads, `catalogBrowse.browse` taking the optional capability (default `false`), `list_catalog_sections` logging, opt-in plan test.
**Out of scope:** building `wantsHomeSections` in the loader (T5); rendering (T4).
**Acceptance criteria:**
1. With offered products Vestidos 12, Blusas 9, Faldas 4, Accesorios 2 and `wantsHomeSections` true (and with `all: true`, no sections and no call to `wantsHomeSections`): the browse returns Vestidos, Blusas, Faldas with their 4 newest each, in that order, and the page read and the sections read start together (unit test with deferred fakes).
2. With Faldas and Blusas at 3: `sections: null` without calling `wantsHomeSections` or the per-category query.
3. Hidden, inactive and other-currency products never appear in a section; the existing grid and counts tests stay green after the fragment refactor; `catalog.tsx` compiles unchanged.
4. The opt-in plan test at 5,000 products and 100 categories reports a median within 100 ms as `core_app`; its plan output is pasted in the PR. Above the budget, the task adds `Product (companyId, createdAt DESC, id)` with the database-migrations skill and reports both plans.
**Tests:** §14 browse and home sections unit titles, sections repository integration titles, plan test.
**Depends on:** T0c.

### T4. Rosa blocks and layouts

**Scope:** `catalog-storefront-blocks.tsx` (announcement bar with its accessible name, hero with the load-failure behavior of §2, sections with **Ver más** at least 44 px high, floating chat, chat order button, unit price caption, payment methods line), `chat-link.ts`, `CatalogShell` `chrome`, `CatalogHomeShell` pass-through, `CatalogProductSummary` `priceCaption`, `CatalogHomeCategories` `allTarget`, store-part hooks and the dialog rule in `store-theme.css`, `rosa/home.tsx` and `rosa/product.tsx` with the product draft's order and structure (uppercase section titles, section grid), stories with fixture data, registry weight measurement against its budget.
**Out of scope:** data reads (blocks receive props; tests use fixtures); palette values.
**Acceptance criteria:**
1. With fixture data, the rosa home renders bar, header, hero, search, row, «Nuevo ingreso» (8) and three sections with «Ver más» links to `/?categoria=<id>`; «Todos» links to `/?vista=todos` and no chip is current; with `all: true`, «Todos» is current.
2. With `front: { kind: "listing" }`, it renders bar, header, search, row and grid, no hero; with `content: null`, it renders like Suave's home in the rosa look; an empty store shows «Esta tienda todavía no tiene productos publicados» under the hero.
3. When the hero image fires `error`, or is already `complete` with `naturalWidth` 0 at mount, the hero and its 4:3 box are gone from the DOM.
4. The rosa product page shows «Precio unitario» above the price, «Medios de pago: Yape · Transferencia BCP», **Pedir por WhatsApp** as an outlined button opening `https://wa.me/51987654321?text=…` in a new tab, and no floating button.
5. The floating button has the accessible name of the product draft, the focus ring, and is hidden while the cart sheet is open (component test with the dialog open).
6. The five public layouts render unchanged (their tests pass untouched). The gzip growth of the catalog and product routes' preload sets is at most 10 KB each; above it, the `rosa` registry entry is moved behind a lazy import in this task, and the PR reports both measurements.
**Tests:** §14 block, chat link and layout titles.
**Depends on:** T0b, T0c.

### T5. Loader wiring and buyer journey

**Scope:** §5.8: both catalog loaders and the themed 404 read content (and payment names for a found product, and sections through `wantsHomeSections` with its appearance short-circuit, passing `all` to the browse); the hero preload link; and pass them through the builders of `storefront-data.ts`; card trimming when sections render; `storefront-error.ts`, `root.tsx` and `StoreNotFound` carry the chrome; request log fields; the pool check of §2; route and middleware tests; buyer E2E `public-catalog-private-design.spec.ts`.
**Out of scope:** new blocks or queries.
**Acceptance criteria:**
1. Product draft acceptance criteria 1–11 and 16–18 hold on a store assigned `rosa` with content, using the option A placeholder palette.
2. Store C on Suave with content loaded: home, product page, checkout and editor are identical to today (loader JSON carries `content: null`, `paymentMethods: null`).
3. With the content table read failing, store A's home renders the grid in the rosa look, the buyer adds to the cart and continues, `read_storefront_content` is logged and the request log says `storefrontContent: "failed"`.
4. «No encontramos esta página» and «Este producto ya no está disponible» on store A show the announcement and the floating button; the latter never waits for payment names and shows no payment line.
5. With the sections rendered, the home's hydration data carries 8 page-1 cards, not 24; `/?vista=todos` on store A shows the grid with «Todos» current; a public store's home starts page 1 without waiting for the content read (route test).
6. The PR records the production `max_connections`, the web pool size and whether `DATABASE_POOL_MAX` changes.
7. The home's HTML head carries the hero preload link only on the front with a hero; the PR reports LCP with and without it.
**Tests:** §14 route and middleware titles and the buyer E2E; full `scripts/ci.sh` green.
**Depends on:** T1, T2, T3, T4.

### T6. Approved Diamond palette

**Scope:** replace the color values of `rosa-palette.ts` with the option the founder confirms the client approved (A or B of the product draft); for B, also the three primary rows (`#BE4D91`, `#FFFFFF`, `#B24287`/`#A6377C`). Nothing else changes.
**Out of scope:** any token other than colors and gradient stops; any test change (tests check floors, not HEX values).
**Acceptance criteria:**
1. The theme tests pass with the approved values, including the chat glyph (4.5:1) and edge (3:1) pairs.
2. The rosa home and checkout screenshots in the PR show the approved colors next to the client's approval reference.
**Tests:** existing theme tests.
**Depends on:** T0b and the founder's confirmation of the client's approval (§17, question 1). It can merge in any wave after T0b because no other task edits `rosa-palette.ts`; by default it lands last.

### T7. Listing at `/productos` and store home at `/`

**Scope:** §5.6, §5.8 and §5.9:
- Routes: the route table (`index` → `catalog-home.tsx`, `productos` → `catalog.tsx`); `isStorefrontPath` accepting `/productos`.
- Store home: the new route with its sequential reads and redirects (§5.8 steps 2–5), `homeView` logging, hero preload and the shared `CatalogRouteError`; `browseStoreHome` and `catalogBrowse.storeHome` (8 newest cards and sections, no card read without a plan); `StoreHomeData`, `storeHomeData`, `HomeSearchControl`, `StoreHomeLayoutProps` and the optional `storeHome` registry entry; `layouts/rosa/store-home.tsx` (bar, header, hero, search, sections; no row, no grid); `useHomeSearch` and `CatalogStoreHomeSearch` on `CatalogSearchField`.
- Listing: `catalog.tsx` without `vista`, `bare`, `front`, sections and hero preload; `browseCatalog` without sections and without `wantsHomeSections`; `layouts/rosa/home.tsx` as the rosa listing (bar, header, search, row, grid, floating button; no hero, no sections); `HomeData.content` narrowed to the chrome; the listing field's focus only on a `PUSH` arrival with `focusSearch`.
- Addresses: `catalogAddress` writing `/productos…`; the new `legacyListingAddress`; `CatalogHomeSections` and `CatalogProductCategories` linking through `catalogAddress`; removal of `all` from `parseCatalogQuery`, `BrowseCatalogInput`, `CatalogListing`, `useCatalogSearch`, `previewHome` and the fixtures, and of `HomeFront`, `sectionsHome` and `allTarget`.
- Texts: the search field's placeholder and accessible name and «Catálogo no disponible» as catalog text keys (`es`, `pt`).
- Tests: the unit, route, middleware and E2E updates of §14, including the listed E2E specs checked for addresses.
- Registry weight: gzip of the preload sets of `/`, `/productos` and `/productos/<id>` against the T4 baseline, reported in the PR.
**Out of scope:** the content, sections and payment queries (unchanged SQL); the product page and the themed 404 other than the categories line (their `/` links stay); the public layouts' markup; the header link target; the legacy `/catalogo/<id>` redirect target; the seller's catalog link; any sitemap, canonical or robots change; other pre-existing catalog literals; promoting the drafts into `docs/public-catalog.md` (Final verification, which must also update the «Product page categories line» sentence to `/productos?categoria=<id>`).
**Acceptance criteria:**
1. Product draft acceptance criteria 1–5, 5a, 9, 11, 16 and 18 hold, using its addresses.
2. A Clásico store: `/` answers `302` to `/productos` without reading the content or starting the browse (route test); `/?q=polo` answers `301` to `/productos?q=polo`; `/productos` is today's catalog with «Todos» current; `/productos?vista=todos` is the same first page.
3. Store A on `rosa` with content and qualifying sections: `/` and `/?fbclid=abc` show the home without category row or grid, with the 8 «Nuevo ingreso» cards and the section cards, read with `limit` 8 (use case test). With the switch off or a failed content read, `/` answers `302` without starting the browse; with fewer than 2 qualifying categories, `302` without reading cards; with a failed sections or «Nuevo ingreso» read, `302`. Each request log carries the matching `homeView` and the `storefrontContent` value of §5.8 step 8.
4. Typing «vestido» in A's home field opens `/productos?q=vestido` with the text kept and the field focused; opening a product there and coming back with «Volver al catálogo» or Back restores the listing at the position left with the field not focused; Back again returns to the home at the position left.
5. **Ver más** on «Nuevo ingreso» opens `/productos` and on a category `/productos?categoria=<id>`; the product page categories line opens `/productos?categoria=<id>` in one navigation (no `301`); the header's store name on the listing opens `/` with the sections; «Volver al catálogo» after a card returns to the home or the listing exactly as left.
6. `rg "vista=todos|sectionsHome|allTarget|HomeFront|wantsHomeSections" apps/core/app apps/core/src apps/core/tests` finds only the browse-schemas test that pins `/productos?vista=todos` as an ignored parameter; `rg '"/\?|`/\?' apps/core/app apps/core/src` finds no link outside tests; `BrowseCatalogInput`, `CatalogListing` and `parseCatalogQuery`'s answer have no `all`.
7. On the app host `/productos` answers 404 and `/` still redirects to `/es-PE/`; the editor preview of `rosa` shows its listing layout.
8. The gzip growth of each preload set of `/`, `/productos` and `/productos/<id>` over the T4 baseline is at most 10 KB; above it, the `rosa` registry entry moves behind a lazy import in this task and the PR reports both measurements.
9. The new store home route and the home search add no user-facing literal: their texts come from catalog text keys present in `es` and `pt` (`app/locales.test.ts`).
**Tests:** §14 titles marked T7 (browse use case, browse schemas, search hooks and focus, blocks, layouts registry, store home and listing routes, middleware), the rewritten `public-catalog-private-design.spec.ts`, the updated `public-catalog.spec.ts` and `public-catalog-categories.spec.ts`, and the other listed specs checked; full `scripts/ci.sh` green.
**Depends on:** T0a, T0b, T0c, T1, T2, T3, T4, T5, T6 (all merged).

### Final verification

On the integration branch after T7: the manual checks of §14 on a phone and a laptop, the LCP check with the real hero, and the founder's confirmation of the review-gate answers. Then the draft is promoted into `docs/public-catalog.md` and `docs/checkout.md` (the sentences listed in the product draft) and both drafts are deleted, following the Documentation skill.

## 17. Open items and questions

```
Questions (answer with the option number):

1. Which palette did the client approve for the Diamond design (product draft, «Diamond palette proposal»)?
   (1) Option A, pink #F17BBF button with dark #383847 text. Recommended by the product review gate; T6 keeps the placeholder values and only confirms them.
   (2) Option B, magenta #BE4D91 with white text. T6 changes the primary, its text and its pointed/pressed colors.
   T6 waits for this answer; T0–T5 do not.
   ANSWERED 2026-12-07 by the founder: option (2), B (magenta #BE4D91 with white text). T6 applies option B and may start once T0b is merged.

Decided unless objected:
- Private designs in every buyer bundle (founder to confirm): the registry ships every private definition and layout to every store, so a buyer can learn from the JavaScript that `rosa` exists and how it looks, though not which store uses it. The product says a buyer cannot «learn which private designs exist … beyond the one she is on», and also that the design «is not secret … it is exclusive». The design keeps the exclusivity (only the script assigns) and accepts the visibility. The alternative is per-theme lazy loading, with private entries served only to their store, which also lifts the bundle weight; it is designed only if the founder objects or the 10 KB budget is exceeded.
- Contradiction with the product rule «Guardar cambios … never changes the stored public theme»: in the unknown-stored-theme state with a private theme, a logo save from the web editor stores Clásico as the public theme, because the editor cannot rebuild a theme it does not know. The state is unreachable while the database enum and the code list agree, so it is accepted instead of designing a logo-only save.
- The private id `rosa` is stored as TEXT with a 1–40 character check and no value check; an id the registry no longer has falls back to the saved public theme and logs `invalid_stored_store_appearance` at `error` with `UNKNOWN_PRIVATE_THEME` on each read, like the unknown public theme.
- `StoreThemeDefinition` gains a type parameter for its id; it is the only change in shared/, and mobile is untouched.
- The rendered theme set (`StorefrontThemeId`) is separate from the choosable set (`StoreThemeId`); the seller and mobile API keep rejecting `rosa`.
- A private theme wins over an unknown stored public theme (renders without logo); the editor then shows only the private notice.
- The layout registry entry declares `modules` (home content, payment methods); loaders pass content only to layouts that declare it, so public themes' data and HTML do not change.
- The content read starts in parallel with the appearance on every rendered catalog page (on `/` only after the appearance shows a store home) and joins the hero image in the same statement; payment names start after the appearance, only for layouts that show them, and are shown only on a found product.
- The buyer-facing payment rule gets one owner, `companyPaymentSettings.offeredToBuyers`; moving the orders and editor-preview paths onto it is a follow-up.
- The sections read runs in `browseStoreHome`, in parallel with the read of the 8 newest cards («Nuevo ingreso»), after the counts and only with a plan; the listing's `browseCatalog` reads no sections, and the injected `wantsHomeSections` is removed (T7).
- (T7) `/` reads in sequence, each step able to end with a redirect: appearance (no store home → `302`, nothing else read), content (no row, failed read or switch off → `302`, no browse), store home browse (no plan → `302` without reading cards; failed or incomplete sections → `302`).
- The store home preloads the hero image from its `meta` when the content has a hero; kept only if the manual LCP check confirms it helps.
- (T7) `/` is a new route module, `catalog-home.tsx`; the listing keeps `catalog.tsx` and moves to `productos`, so its tests and code move with it.
- (T7) The registry gains an optional `storeHome` layout (only `rosa`); the `home` key keeps rendering the listing for every theme, so no public layout file changes.
- (T7) `/` with `q`, `categoria` or `page` answers `301` before any read, keeping exactly those parameters; every internal link to the listing (category sections, «Nuevo ingreso», «Todos», pages, the product page categories line) writes a `/productos` address, so only old shared links hit the `301` and `homeView: legacy_address` counts only them.
- (T7) The listing receives the chrome only (announcement and chat), never the hero.
- (T7) The home's search pushes `/productos?q=…` (Back returns to the home); the listing focuses its field (caret at the end, no scroll) only on a `PUSH` arrival carrying `focusSearch`, never when Back, Forward, «Volver al catálogo» or a reload restores the entry; text typed during that one round trip is replaced by the applied term. On iOS Safari the keyboard closes on arrival (no user gesture); accepted.
- (T7) The store home reads only what it shows: 8 newest cards and the sections, through a new `browseStoreHome`; a failed read of either redirects `/` to `/productos` like missing sections; `browseCatalog` goes back to listing-only.
- (T7) The home's search field reuses `CatalogSearchField`; its placeholder and accessible name, and the «Catálogo no disponible» title shared by both catalog routes, move to catalog text keys.
- (T7) The header link stays `/` in every layout (product text), so on a public theme a client-side tap costs two loader round trips; the alternative is linking the public layouts' header to `/productos` from the registry (same landing, one request), not designed unless the founder prefers it.
- (T7) The 10 KB registry weight budget now covers the preload sets of `/`, `/productos` and `/productos/<id>`, measured in T7's PR with the lazy-import fallback.
- (T7) Old `/catalogo/<id>` links keep their 308 to `/`, which then redirects (two hops for an old filtered link); the seller's catalog link stays `/`.
- (T7) No sitemap, canonical or robots change: catalog pages stay `noindex` and the brand host disallows all.
- No new index for the sections query unless the opt-in plan test at 5,000 products exceeds 100 ms; then `Product (companyId, createdAt DESC, id)`.
- A hero that fails to load in the browser removes itself and its box (one layout shift on failure), with no retry.
- The hero image is uploaded by a separate `upload-image` subcommand, which logs size and dimensions and warns above 150 KB or 1600 px without refusing; repeating `set` writes nothing.
- The scripts run with `pnpm exec tsx` inside the core container, without package.json entries.
- The floating chat button hides under any open dialog through CSS, not through shared open state.
- The chat provider's URL lives only in `app/storefront/chat-link.ts`.
- All new texts live in `app/storefront/storefront-texts.ts`, merged into `app/locales.ts` once in T0c.
- Registry weight budget: at most 10 KB gzip growth per route preload set; above it, `rosa` moves behind a lazy import.
- The web pool stays at the driver default unless T5's check against `max_connections` says otherwise.
- Deferred with real risk (from the product draft): a seller editor for the home content and a mobile notice for stores with a private design; the founder decides whether to create their Todoist tasks.
```

## Questions decided by the review gate

| Question | Answer | Who decided | Reason | Discarded |
| --- | --- | --- | --- | --- |
| The Todoist decision lists the content columns as `whatsappPhone` and «todos nullable»; should the number be `chatPhone` and `homeSections` `NOT NULL DEFAULT false`? | Yes: `chatPhone`, and `homeSections NOT NULL DEFAULT false`. | Architecture gate round 1: design reviewer and performance reviewer, in agreement; confirmed by the coordinator. | The closed decision's substance holds (1:1 table, same RLS, the five pieces of data, every field optional for operations, the switch off by default). The founder's rule 5.8 and «Naming External Parties» reject a column named after a provider, and a nullable boolean adds a third state meaning the same as `false` (guide 3.5). No behavior, kept data or contract changes; no performance difference. | `whatsappPhone` and a nullable `homeSections`, exactly as written: same behavior, but the column breaks the naming rule and every reader maps `null` to off. |

Review rounds:
- Architecture gate round 1 (draft f5441f09): design reviewer **rejected** with 3 blockers (domain files importing application types; wave file ownership for shared types; hero load failure not designed) and 8 suggestions; performance reviewer **approved** with 6 suggestions. All were applied in ee0d132a: shared types moved to Wave 0 domain and page-data files, Wave 0 split into T0a/T0b/T0c, the hero failure designed and tested, and the suggestions verified against the code (sections read moved inside the browse; one image lookup per read kept instead of a merged one, see §2 «Sections timing»).
- Architecture gate round 2 (draft ee0d132a): design reviewer and performance reviewer both **approved** with no blockers. Their 7 + 4 suggestions were verified against the code and applied in this version: `all` reaches `browseCatalog` (optional input, T3 adds it, T5 passes it); cross-feature domain imports are type-only (checked in `.dependency-cruiser.cjs`); `AppearancePart` in `store-appearance-editor-actions.ts` added to T1; T1's dependency on T0c shown in the diagram; checkout and announcement checks added to tests and manual checks; the reason for leaving the orders payment path corrected; `wantsHomeSections` short-circuits on the appearance by design; the hero preload link added to T5; the stock alias in the sections SQL renamed. One performance suggestion (finding 3, payment names read before the product resolves) was kept as designed, with the reason in §5.8.

- T7 architecture gate round 1 (draft 487fca5e): design reviewer **rejected** with 2 blockers (the product page categories line wrote `/?categoria=` outside `catalogAddress` and relied on the `301`; the listing's `focusSearch` focus re-ran when Back or «Volver al catálogo» restored the entry) and 4 suggestions; performance reviewer **approved** with 4 suggestions. All were verified against the code and applied in this version: every listing link writes `/productos` (the categories line joins T7); focus only on a `PUSH` arrival, without scroll; the iOS keyboard expectation settled as a manual check; no content read on a public store's `/`; the content and switch redirects decided before the browse and no card read without a plan (`browseStoreHome`); the home reads 8 cards, not 24; the real redirect cost and the header link's two round trips stated in §15 and §5.9; the bundle budget re-measured for `/`; missing tests (rosa listing floating button, product criterion 5a, the other E2E specs) and the search field's texts added. The header link stays `/`, as the product text says; linking public layouts to `/productos` is offered in §17.
- T7 architecture gate round 2 (draft 9866b476): design reviewer and performance reviewer both **approved** with no blockers. Their suggestions were verified against the code and applied in this version: a failed «Nuevo ingreso» read answers `no_sections` and redirects like a failed sections read (product row «The sections cannot be read») instead of 503; the `storefrontContent` value of every answer of `/` is named in §5.8 and asserted in the route test; the §2 «Sections fallback» row says an incomplete section is dropped and only fewer than 2 complete sections redirect; the `rosa` home's latency cost is stated as two one-row reads on the critical path, not one.

| Gate question | Answer | Who decided | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Round 2: does the draft have another open question for the gate besides the palette? | No: the only open question is the palette (§17), which is the founder's. | Design and performance reviewers, round 2 | Q1 of round 1 is decided above; nothing else is open. | — |
