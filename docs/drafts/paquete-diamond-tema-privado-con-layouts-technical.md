# Private store theme with home content and WhatsApp (Diamond package): technical design

**Status:** draft with open questions. Based on `docs/drafts/paquete-diamond-tema-privado-con-layouts.md` (closed product definition, commit 7b924cf1). Base: branch `jorgeluis594/paquete-diamond-tema-privado-con-layouts` at 7b924cf1, which contains the storefront layout registry of PR #491 ([Public catalog · Storefront layouts](../public-catalog.md#storefront-layouts)). Todoist task 6j7hXQpC7CcGMX7V.

"Diamond" names the package in documents and tasks only. Code, data, logs and public HTML use the neutral private theme id `rosa`.

## 1. Technical goal

A company can carry a private theme id next to its saved public theme. When the id exists in the private registry of `apps/core`, the store appearance read resolves it as the rendered theme, so the catalog, the checkout and the editor preview paint its tokens and the catalog routes mount its own home and product layouts from the same layout registry. Operations assign the id and load the home content (announcement, hero image, sections switch, chat number) with two scripts under the company's tenant context. The catalog loaders read the home content in parallel with the appearance, and the home loader reads the sections (the 8 newest offered products plus the 4 newest per qualifying category) with one new LATERAL query only when the rendered layout renders content, the switch is on and the address is the bare `/`. Any read failure renders the store without the failed piece.

```text
ops scripts ──► CompanyCheckoutAppearance.customThemeId          (assign-store-design.ts)
            └─► CompanyStorefrontContent (1:1, RLS)                (storefront-content.ts)

brand host request
  loader ─┬─ storeAppearance.getPublic ──► theme = private id if registered, else public theme
          ├─ storefrontContent.read     ──► announcement, hero URL, sections switch, chat number | null
          ├─ catalogBrowse.browse       ──► categories with counts + page (unchanged)
          └─ (home, bare "/", layout renders content, switch on)
               catalogBrowse.homeSections(categories) ──► LATERAL «N newest per category»
  route ──► storefrontLayouts[theme].home|product  (rosa: announcement, hero, sections, chat, payment line)
checkout loader ──► storeAppearance.getPublic (same resolution; never reads the content)
editor ──► storeAppearance.get ──► { appearance, privateTheme } ──► «Diseño a medida» notice + rosa preview
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Private theme storage | `CompanyCheckoutAppearance.customThemeId TEXT NULL` (founder decision). `storeThemeIds`, the `CheckoutTheme` enum, `shared/contracts/store-appearance.ts` and mobile do not change. |
| Private registry | `apps/core/src/features/store-appearance/domain/private-store-themes.ts` lists the private ids (`["rosa"]`) and maps each to a `StoreThemeDefinition`. Tokens of `rosa` are split: `private-themes/rosa.ts` (fonts, styles, logo, thumbnail) and `private-themes/rosa-palette.ts` (colors and gradient stops only). Reason: the approved palette lands as a change of one file. |
| Rendered theme | `StorefrontThemeId = StoreThemeId \| PrivateStoreThemeId`; `storefrontThemes` merges both registries. Every buyer-side lookup (`StoreTheme`, `storeThemeCss`, the layout registry, the preview label) goes through `storefrontThemes`; `storeThemes` stays the public list mobile and the seller API use. |
| Override rule | A stored id in the private registry wins over the saved public theme in catalog, checkout and editor preview. A null or unregistered id renders the saved public theme with today's fallbacks; an unregistered id logs `invalid_stored_store_appearance` (warn, `UNKNOWN_PRIVATE_THEME`) on each read, like the unknown public theme. |
| Public appearance projection | `publicStoreAppearanceSchema.theme` becomes `z.enum(storefrontThemeIds)`. It is the loader and preview wire, so the preview iframe's `storePreviewMessageSchema` (a `strictObject` built on it) accepts `rosa` without its own change. |
| Seller API | `PUT /api/store-appearance` and the web save keep `parseStoreAppearance` with `z.enum(storeThemeIds)`: `rosa` is rejected as `INVALID_STORE_APPEARANCE` (422). The seller save writes `logoImageId` and `theme` only and never touches `customThemeId`. |
| Home content storage | New table `CompanyStorefrontContent`, 1:1 with `Company`, same RLS pattern as `CompanyCheckoutAppearance` (founder decision). Columns `announcementText`, `heroImageId` (composite FK to `Image` like the logo), `heroAlt`, `homeSections`, `chatPhone`. Owned by the `catalog` feature. |
| Who renders content | The layout registry entry declares `modules: { homeContent: boolean; paymentMethods: boolean }`; `true` only for `rosa`. Loaders pass content and payment method names to the page data only when the rendered theme's entry declares them, so a public theme's page data and HTML stay identical. |
| Content read | Always started in parallel with the appearance in both catalog loaders and in the brand-host «No encontramos esta página» path (founder decision: parallel read). Its result is dropped when the layout does not render content. A failure gives `null`, is logged once, and the page renders without announcement, hero, sections or chat. |
| Sections query | New repository method `listNewestPerCategory({ currency, categoryIds, perCategory })`: `unnest(categoryIds) WITH ORDINALITY` + `CROSS JOIN LATERAL` over the same «offered» predicate as `list` and `listCategories`, extracted into one SQL fragment in `catalog-products-repository.ts`. Which categories qualify comes from the counts `listCategories` already returns (pure `planHomeSections`); «Nuevo ingreso» is the first 8 cards of the page-1 listing the loader already reads. No new index unless the opt-in plan test exceeds its budget. |
| Sections fallback | Fewer than 2 categories with 4 or more offered products, a section that comes back with fewer than 4 cards (a product hidden between statements), or a failed query: the home renders the grid. |
| `vista=todos` | `parseCatalogQuery` reads `vista=todos` as `all: true`; any other `vista` value is ignored. `catalogAddress` writes it (`/?vista=todos&page=2`); page links keep it; search and category links drop it. Public layouts render it as today's unfiltered grid. |
| Payment methods line | Read only when the layout declares `paymentMethods`, after the appearance resolves and in parallel with the product read: `companyPaymentSettings.get` (offered methods) plus the wallet QR URL check of the checkout. Pure `paymentMethodNames` keeps the first wallet and the first transfer, wallet first, names only. Failure: no line. |
| Chat link | `https://wa.me/<chatPhone>?text=<message>` built by the pure `chatLink` in `app/storefront/chat-link.ts`, the only place that names the provider. Messages come from catalog i18n templates; the product link is `storeUrl` + `productos/<id>` with `storeUrl` from `storeUrl(subdomain)` in the loader. |
| Floating chat button visibility | Hidden by CSS while any open dialog exists (`body:has([role=dialog][data-state=open])`): the cart sheet, the «Ver todas» panel and the lightbox are dialogs. No open-state wiring between blocks. |
| Hero | `<img loading="eager" fetchPriority="high" width="1600" height="1200">` in a 4:3 box, `max-width: 640px` from `md`, `object-contain`; never cropped, space reserved before load. Shown only on the bare `/` (sections or grid), never on search, category, page or `vista`. |
| Operations scripts | `scripts/assign-store-design.ts` and `scripts/storefront-content.ts` (subcommands `upload-image` and `set`), run by hand inside the core container with `pnpm exec tsx`, each inside `withTenantIsolation(companyId)` and one short transaction. No `package.json` entries. Re-running with the same values writes nothing and logs `unchanged`. |
| Texts | Every new catalog and editor text lives in `app/storefront/storefront-texts.ts` (`es` and `pt`), merged into `app/locales.ts` once, following the `invoicing-texts.ts` pattern. Catalog texts go through `useCatalogText` (pinned `es`); editor texts through the request-language `t`. |
| Palette | `rosa-palette.ts` starts with option A of the product draft as a placeholder and is replaced by the approved option (A or B) in the last task (T6), which changes only color values. Every test is written against tokens and contrast floors, never against literal HEX values, so both options pass the same suite. |
| Registry weight | `rosa` layouts and the new blocks ship to every buyer through the registry (accepted in PR #491 for thin layouts). The implementer measures the gzip growth of the catalog and product routes' preload sets and reports it in the PR; per-theme lazy loading is not designed now. |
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
| Offered payment methods | `apps/core/src/features/companies/composition.ts` `companyPaymentSettings.get` | Returns offered settings; the checkout and the editor preview drop a wallet whose QR URL does not resolve. |
| Store URL | `.../catalog/infrastructure/storefront-config.ts` `storeUrl(subdomain, path?)` | Builds `https://<sub>.yoyos.lat/`. |
| Images | `apps/core/src/shared/images/index.ts`, `application/images.ts` | `resolvePublicImage`, `findAvailablePublicImage`; `validateImage` and `uploadImage` exist in the application but are not exported for server-side callers. |
| Editor | `apps/core/app/routes/store-appearance-settings.tsx`, `presentation/editor-draft.ts`, `app/components/store-preview/store-preview-frame.tsx` | Theme section with `ThemePicker`, `unknownThemeNotice`, `resetDraft` (Clásico without logo), preview label `storeThemes[theme].name`. |
| Texts | `apps/core/app/locales.ts`, `app/locales.test.ts` | One resource file; feature text modules merged in (`invoicing-texts.ts`); both locales required. |
| Theme tests | `.../store-appearance/domain/store-themes.test.ts`, `presentation/store-theme-style.test.ts`, `store-theme.test.tsx`, `app/storefront/layouts.test.ts`, `app/components/catalog-gallery.test.tsx`, `checkout-sections.test.tsx`, `app/routes/store-appearance-preview.test.tsx` | All iterate `storeThemeIds`. |
| Ops scripts | `apps/core/scripts/load-catalog.ts`, `index-product-images.ts` | Run by hand; `index-product-images.ts` uses `withTenantIsolation`. |

## 4. Gaps this design closes

1. No private theme storage, registry or resolution; every lookup is keyed by `StoreThemeId` (§5.1, §5.2, §6.1, §7.1).
2. The public projection and the preview iframe schema reject any id outside the five public ones (§6.1, §8).
3. The layout registry has no entry beyond the five public themes and no way to say a layout renders content (§12).
4. No per-company home content and no write path for operations (§5.4, §5.5, §7.2).
5. No query for «N newest offered per category» and no rule for which categories become sections (§5.6, §6.3).
6. No `vista=todos` address (§6.4).
7. No catalog-side read of payment method names (§5.7).
8. The editor has no private design notice and the preview label assumes a public theme (§10).
9. Theme tests walk only the public list (§14).
10. No server-side way for a script to store a company image (§5.5).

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
export type StorefrontContent = Readonly<{
  announcement: AnnouncementText | null;
  hero: Readonly<{ url: string; alt: HeroAlt }> | null;
  homeSections: boolean;
  chatPhone: ChatPhone | null;
}>;
export type ReadStorefrontContentError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReadStorefrontContentDependencies = Readonly<{
  load: (companyId: CompanyId) => Promise<Result<StoredStorefrontContent | null, ReadStorefrontContentError>>;
  /** Never fails: a missing image or a storage failure gives `null` and is logged by the adapter. */
  heroUrl: (imageId: ImageId) => Promise<string | null>;
}>;
export async function readStorefrontContent(access: CatalogAccess, deps): Promise<Result<StorefrontContent | null, ReadStorefrontContentError>>
```

- **Flow:** load (no row → `ok(null)`); resolve the hero URL when there is an image (unresolvable → `hero: null`); return.
- **Composition (`catalog/content-composition.ts`):** `storefrontContent.read(companyId)` runs it inside `withTenantIsolation`, never throws, logs `unable_to_read_catalog` (`operation: "read_storefront_content"`) and returns `null` on any failure. The public projection is validated with `publicStorefrontContentSchema` (strict) before it reaches a loader.

### 5.5 `setStorefrontContent` (new, `catalog/application/storefront-content.ts`) and `storeCompanyImage`

```ts
/** `undefined` keeps the stored value, `null` clears it. */
export type SetStorefrontContentInput = Readonly<{
  announcement?: AnnouncementText | null;
  hero?: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections?: boolean;
  chatPhone?: ChatPhone | null;
}>;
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
```

- **Flow:** company exists; image owned when a hero is given (else `INVALID_IMAGE`; the composite FK is the second guard, mapped from `P2003`); read for update; merge the partial input over the stored row (or the empty content); `mergeStorefrontContent` validates the whole result (hero alt with its image) and returns the changed field names; nothing changed → `unchanged`, no write; else upsert.
- **Image upload:** `src/shared/images/index.ts` exports `storeCompanyImage(file: DownloadedImage)` = `validateImage` + `uploadImage` with the module's storage and repository, called under the tenant context. The script's `upload-image` subcommand prints the new image id; `set --hero-image <id>` uses it. Uploading is separate so that repeating `set` with the same values writes nothing.

### 5.6 `listHomeSections` (new, `catalog/application/list-home-sections.ts`)

```ts
export type HomeSectionsInput = Readonly<{ categories: readonly CatalogCategory[] }>;
export type HomeSection = Readonly<{ category: CatalogCategory; items: readonly CatalogCard[] }>;
export type ListHomeSectionsDependencies = Readonly<{
  readStore: StoreDependencies["readStore"];
  listNewestPerCategory: (criteria: NewestPerCategoryCriteria) => Promise<Result<ReadonlyMap<CategoryId, readonly CatalogCard[]>, BrowseCatalogError>>;
}>;
/** `null`: fewer than 2 categories qualify, before or after the read. */
export async function listHomeSections(input, access, deps): Promise<Result<readonly HomeSection[] | null, BrowseCatalogError>>
```

- **Flow:** `planHomeSections(categories)` (pure, §6.3) → `null` ends with `ok(null)` and no query; read `perCategory: 4` cards for the planned ids; `completeHomeSections(plan, cards)` drops sections with fewer than 4 cards and returns `null` when fewer than 2 remain.
- **Products side:** `products.listNewestPerCategory(criteria)` in `products/composition.ts`, implemented by `listNewestPerCategory` in `products/application/catalog-products.ts` (repository read + the same image resolution as `listCatalogProducts`).
- **Composition:** `catalogBrowse.homeSections(categories, storefront)` in `browse-composition.ts` with `readStore` from the resolved storefront, inside `withTenantIsolation`.

### 5.7 `readPaymentMethodNames` (new, `catalog/content-composition.ts`)

- `storefrontContent.paymentMethodNames(companyId): Promise<readonly PaymentMethodName[] | null>`: `companyPaymentSettings.get`, resolve the wallet QR image ids with `resolvePublicImages`, then the pure `paymentMethodNames(settings, resolvedImageIds)` (§6.2). Failure or no method → `null`; the payment settings repository already logs its own failures, so a failed image resolution logs `unable_to_read_catalog` (`operation: "read_payment_methods"`) and nothing else does.

### 5.8 Loaders (modified)

- **Home (`app/routes/catalog.tsx`):** start `storeAppearance`, `storefrontContent.read` and `browse` together. After they resolve, `modules = storefrontLayouts[appearance.theme].modules`. When `modules.homeContent`, `content` is the read content, else `null`. When the address is the bare `/` (no `q`, `categoria`, `page`, `vista`), `modules.homeContent`, `content?.homeSections`, the home asks `catalogBrowse.homeSections(result.categories, storefront)`; a failure renders the grid. The loader returns `content` (the public projection without `homeSections`), `front` (§6.4) and `storeUrl`, and binds `homeView: "sections" | "grid" | "listing"`.
- **Product (`app/routes/catalog-product.tsx`):** start appearance, content and product together; after the appearance, when `modules.paymentMethods`, start `paymentMethodNames` (overlapping the product read). Returns `content`, `paymentMethods` and `storeUrl`, also for «Este producto ya no está disponible».
- **Themed 404 (`app/middleware/storefront.ts`):** reads appearance and content in parallel; `store_not_found.header` carries `chrome` (§6.4) when the layout renders content.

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
// catalog/domain/storefront-content.ts — each parser returns Result<_, StorefrontContentError>
export type AnnouncementText = string & { readonly __brand: "AnnouncementText" }; // trimmed, 1–90 code points, no line breaks
export type HeroAlt = string & { readonly __brand: "HeroAlt" };                   // trimmed, 1–160 code points
export type ChatPhone = string & { readonly __brand: "ChatPhone" };               // /^[0-9]{8,15}$/
export type StoredStorefrontContent = Readonly<{
  announcement: AnnouncementText | null;
  hero: Readonly<{ imageId: ImageId; alt: HeroAlt }> | null;
  homeSections: boolean;
  chatPhone: ChatPhone | null;
}>;
export type StorefrontContentField = "announcement" | "hero" | "homeSections" | "chatPhone";
export type StorefrontContentError = Readonly<{ code: "INVALID_STOREFRONT_CONTENT"; message: string; invalidFields: readonly StorefrontContentField[] }>;
export const storefrontContentLimits = { announcementLength: 90, heroAltLength: 160, chatPhoneMin: 8, chatPhoneMax: 15 } as const;
export function mergeStorefrontContent(stored: StoredStorefrontContent | null, input: SetStorefrontContentInput):
  Readonly<{ content: StoredStorefrontContent; changedFields: readonly StorefrontContentField[] }>;

// catalog/domain/payment-method-names.ts
export type PaymentMethodName = Readonly<{ kind: "wallet"; provider: string }> | Readonly<{ kind: "transfer"; bank: string }>;
/** The first wallet whose QR image resolved, then the first transfer; at most 2. */
export function paymentMethodNames(settings: readonly OfferedPaymentSetting[], resolvedImageIds: ReadonlySet<string>): readonly PaymentMethodName[];
```

- The hero is one variant (`imageId` with `alt`, or `null`), never two nullable fields, matching the database `CHECK`.
- `ChatPhone` is named by role (rule 5.8): the store's public chat number. The provider appears only in `chat-link.ts` and in user-facing text.
- The number has no country rule in the domain: digits with country code, 8 to 15 (E.164 length), country-agnostic.

### 6.3 Catalog: home sections plan

```ts
// catalog/domain/home-sections.ts
export const homeSectionLimits = { newest: 8, perCategory: 4, maxSections: 8, minSections: 2 } as const;
/** Categories with at least `perCategory` offered products, by count desc then name (es, base), first `maxSections`; null below `minSections`. */
export function planHomeSections(categories: readonly CatalogCategory[]): readonly CatalogCategory[] | null;
export function completeHomeSections(plan: readonly CatalogCategory[], cards: ReadonlyMap<CategoryId, readonly CatalogCard[]>): readonly HomeSection[] | null;
```

- The ordering function moves from `category-row.ts` to `catalog/domain/category-order.ts` (`byCountThenName`) and both the row and the plan import it, so the row and the sections never disagree.

### 6.4 Page data (presentation, `app/storefront/storefront-data.ts`)

```ts
export type ChatTarget = Readonly<{ phone: string; storeUrl: string }>;
/** What every themed page of a content-rendering layout shows around its content. */
export type StorefrontChrome = Readonly<{ announcement: string | null; chat: ChatTarget | null }>;
export type StorefrontContentData = StorefrontChrome & Readonly<{ hero: Readonly<{ url: string; alt: string }> | null }>;
/** The bare "/" (hero shown; sections or grid) versus a search, category, page or `vista` listing (no hero). */
export type HomeFront =
  | Readonly<{ kind: "front"; sections: Readonly<{ newest: readonly StorefrontCard[]; sections: readonly HomeSection[] }> | null }>
  | Readonly<{ kind: "listing" }>;
export type HomeData = Readonly<{ store: StoreProfile; catalog: CatalogListing; front: HomeFront; content: StorefrontContentData | null }>;
export type ProductData = Readonly<{ store: StoreProfile; product: CatalogProduct; content: StorefrontContentData | null;
  paymentMethods: readonly PaymentMethodName[] | null; productUrl: string }>;
// CatalogListing gains `all: boolean` (`vista=todos`).
```

- `previewHome` builds `front: { kind: "listing" }` and `content: null`, so the editor preview shows no announcement, hero or sections (product rule).
- `content` is `null` for every public theme, so the five public layouts receive the same values as today.

| Layer | Types and authority |
| --- | --- |
| `shared/store-themes.ts` | Choosable themes, token lists, `StoreThemeDefinition<Id>` |
| `store-appearance/domain` | Private registry, `StorefrontThemeId`, `StoredStoreAppearance`, parsers |
| `catalog/domain` | Content brands and merge, home sections plan, payment names, category order |
| `catalog/presentation` | `publicStorefrontContentSchema`, `parseCatalogQuery`/`catalogAddress` with `all` |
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
CROSS JOIN LATERAL (SELECT min(v."salePrice") AS "minPrice", max(v."salePrice") AS "maxPrice", bool_or(s.quantity > 0) AS "inStock"
  FROM "ProductVariant" v LEFT JOIN "ProductStock" s ON s."companyId" = v."companyId" AND s."variantId" = v.id
  WHERE v."companyId" = p."companyId" AND v."productId" = p.id AND v.status = 'active') a
ORDER BY s.ord, p."createdAt" DESC, p.id ASC
```

- `offered(p, currency)` is one `Prisma.sql` fragment (`status = 'active' AND NOT hidden AND currency = … AND EXISTS active variant`) used by `list`, `listCategories` and this method, so the three reads share one definition of «offered».
- The inner LATERAL walks `(companyId, categoryId, productId)` and sorts one category's offered products; the card aggregates run for at most 32 products. Expected cost with hundreds of products: a few index scans. The opt-in plan test (§14) measures it at 5,000 products, 100 categories, budget 100 ms as `core_app` after `ANALYZE`; an index (`Product(companyId, createdAt DESC)` or an `INCLUDE` on the assignment index) is added in that task only if the measured median exceeds the budget, with the plan in the PR.

## 8. Contracts between applications

No shared contract changes. `shared/contracts/store-appearance.ts` keeps `theme: z.enum(storeThemeIds)`; mobile reads and saves its public theme as today, and the API answers `rosa` with `422 INVALID_STORE_APPEARANCE`. Web-only schemas that change:

| Schema | File | Change |
| --- | --- | --- |
| `publicStoreAppearanceSchema` | `store-appearance/presentation/store-appearance-schemas.ts` | `theme: z.enum(storefrontThemeIds)` |
| `storePreviewMessageSchema` | `app/components/store-preview/store-preview-schemas.ts` | None in the file; accepts `rosa` through the projection. Covered by a test. |
| `publicStorefrontContentSchema` (new) | `catalog/presentation/storefront-content-schemas.ts` | `strictObject({ announcement: string \| null, hero: strictObject({ url, alt }) \| null, homeSections: boolean, chatPhone: string \| null })` |
| `parseCatalogQuery` / `catalogAddress` | `catalog/presentation/browse-schemas.ts` | `all: boolean` from `vista=todos` |

## 9. Events and cross-feature integration

No events. Capabilities:

| Consumer | Capability | From |
| --- | --- | --- |
| `catalog` content composition | `companyPaymentSettings.get` | `companies/index.ts` |
| `catalog` content composition | `resolvePublicImage(s)` | `shared/images` |
| `catalog` browse composition | `products.listNewestPerCategory` | `products/composition.ts` |
| Ops script (content) | `storeCompanyImage` | `shared/images` |
| Ops script (design) | `storeAppearance.assignPrivateTheme` | `store-appearance/composition.ts` |
| Routes and middleware | `storeAppearance.getPublic`, `storefrontContent.read`, `storefrontContent.paymentMethodNames`, `catalogBrowse.homeSections` | compositions above |

The checkout loader does not import the content composition (product rule: the checkout never reads the content).

## 10. Mobile

No change. Web editor changes (presentation of `apps/core`):

| File | Change |
| --- | --- |
| `store-appearance/presentation/editor-draft.ts` | `EditorSource` variants carry `privateTheme`; `resetDraftOf(source)` keeps the published public theme when there is a private theme (reset removes only the logo), else `resetDraft`. |
| `app/routes/store-appearance-settings.tsx` | With `privateTheme`: the theme section is replaced by the «Diseño a medida» section (title + notice, no picker, no call to action); the unknown-theme notice is not shown; the preview receives `theme: privateTheme`; save sends `{ logoImageId, theme: draft.appearance.theme }`, which is the published public theme because nothing can change it. |
| `app/components/store-preview/store-preview-frame.tsx` | Label `storePreview.privateLabel` («Diseño a medida · {{origin}}») when `isPrivateStoreTheme(theme)`, else today's. |

Assumption: in the unknown-stored-theme state with a private theme (reachable only if the code list and the database enum diverge), a logo save stores Clásico as the public theme, as today's save does from that state; buyers keep seeing the private theme.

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
| `catalog/domain/storefront-content.ts`, `home-sections.ts`, `payment-method-names.ts`, `category-order.ts` (new) | §6.2, §6.3 |
| `catalog/application/storefront-content.ts`, `list-home-sections.ts` (new) | §5.4–§5.6 |
| `catalog/infrastructure/storefront-content-repository.ts` (new) | Load, find for update, save, image owned |
| `catalog/content-composition.ts` (new) | `storefrontContent.read`, `.set`, `.paymentMethodNames` |
| `catalog/browse-composition.ts` | `homeSections` |
| `catalog/presentation/browse-schemas.ts`, `category-row.ts`, `storefront-content-schemas.ts` (new) | `vista`; ordering import; public projection |
| `products/infrastructure/catalog-products-repository.ts`, `application/catalog-products.ts`, `composition.ts` | `offered` fragment, `listNewestPerCategory` |
| `src/shared/images/index.ts` | `storeCompanyImage` |
| `apps/core/scripts/assign-store-design.ts`, `storefront-content.ts` (new) | Ops scripts |
| `app/storefront/layout-types.ts`, `layouts.ts` | `StorefrontLayouts.modules`; `Record<StorefrontThemeId, …>` with `rosa` |
| `app/storefront/layouts/rosa/home.tsx`, `product.tsx` (new) | Diamond structure |
| `app/storefront/storefront-data.ts`, `preview-home.ts`, `use-catalog-search.ts` | §6.4; `vista` links |
| `app/storefront/chat-link.ts`, `storefront-texts.ts` (new) | Chat link and messages; texts |
| `app/components/catalog-storefront-blocks.tsx` (new) | `CatalogAnnouncementBar`, `CatalogHero`, `CatalogHomeSections`, `CatalogFloatingChat`, `CatalogChatOrder`, `CatalogUnitPriceCaption`, `CatalogPaymentMethods` |
| `app/components/catalog-sections.tsx`, `catalog-home-blocks.tsx`, `catalog-product-blocks.tsx`, `catalog-categories.tsx` | `CatalogShell` takes `chrome` (announcement above the header, floating chat, 88 px bottom space when the button shows); `CatalogHomeShell` passes it; `CatalogProductSummary` takes a `priceCaption` slot; `CatalogHomeCategories` takes `allTarget: "filter" \| "sections"` (sections: «Todos» → `/?vista=todos`, no chip current) |
| `app/routes/catalog.tsx`, `catalog-product.tsx`, `app/middleware/storefront.ts`, `app/storefront-error.ts`, `app/root.tsx` | §5.8 |
| `app/routes/store-appearance-settings.tsx`, `editor-draft.ts`, `store-preview-frame.tsx` | §10 |
| `app/locales.ts` | Merge `storefront-texts.ts` |

- Layout rules stay: `rosa` layouts import only shared blocks and their own folder; blocks receive data by props; `app/storefront` and `app/components/catalog-*` never import a composition or an adapter (`chat-link.ts` is pure).
- Structural style of `rosa` (uppercase section titles, the section grid, the frameless card composition) lives in the `rosa` layout classes; no structural token is added to the shared menu (founder decision).

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `invalid_stored_store_appearance` | warn | `store-appearance-repository.ts` | `["companyId", "errorCode: UNKNOWN_PRIVATE_THEME", "invalidFields: [customThemeId]"]` |
| `unable_to_read_catalog` | error | content repository, products repository, content composition | `["companyId", "operation: read_storefront_content \| list_catalog_sections \| read_payment_methods \| resolve_hero_image", "errorCode", "err"]` |
| `http_request_completed` (bound) | info | `catalog.tsx`, `catalog-product.tsx` | adds `["homeView", "storefrontContent: loaded \| none \| failed \| unused"]`; `storeTheme` already carries `rosa` |
| `store_design_assigned` | info | `assign-store-design.ts` | `["companyId", "privateTheme", "change: assigned \| removed \| unchanged"]` |
| `store_design_assignment_failed` | error | `assign-store-design.ts` | `["companyId", "errorCode"]` |
| `storefront_content_saved` | info | `storefront-content.ts set` | `["companyId", "change", "changedFields", "hasAnnouncement", "hasHero", "homeSections", "hasChatPhone"]` |
| `storefront_content_rejected` | warn | `storefront-content.ts` | `["companyId", "errorCode", "invalidFields"]` |
| `storefront_image_uploaded` | info | `storefront-content.ts upload-image` | `["companyId", "imageId", "width", "height"]` |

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
- `test("drops the hero when its image cannot be resolved and keeps the rest")`
- `test("rejects an image of another company as hero and writes nothing")`
- `test("rejects an unknown company and writes nothing")`

`catalog/domain/home-sections.test.ts`
- `test("plans Vestidos, Blusas and Faldas and leaves out Accesorios with 2 offered products")`
- `test("plans no sections when only one category has 4 or more offered products")`
- `test("orders sections by offered count and breaks ties A–Z ignoring accents")`
- `test("plans at most 8 categories")`
- `test("drops a section that came back with fewer than 4 cards and falls back below 2 sections")`

`catalog/domain/payment-method-names.test.ts`
- `test("lists the wallet first and then the transfer with its bank")`
- `test("leaves out a wallet whose QR image did not resolve")`
- `test("returns no names when the store offers no method")`

`catalog/presentation/browse-schemas.test.ts`, `app/storefront/use-catalog-search.test.tsx`
- `test("reads vista=todos as every product and ignores any other vista value")`
- `test("writes /?vista=todos&page=2 and keeps vista on page links")`
- `test("drops vista when the buyer searches or chooses a category")`

`app/storefront/chat-link.test.ts`
- `test("prefills the product, its combination and its link for Pedir por WhatsApp")`
- `test("prefills the product and its link when nothing is chosen")`
- `test("prefills the store link for the floating button")`
- `test("never writes price, stock or quantity in a message")`

`app/storefront/layouts.test.ts`, `app/components/catalog-gallery.test.tsx`, `checkout-sections.test.tsx`
- `test("gives every public and private theme a home and a product layout")`
- `test("declares home content and payment methods only for rosa")`
- `test("mounts each theme's product layout from the registry, rosa included")`
- `test.each(storefrontThemeIds)("keeps the same sections, fields and texts in the %s theme")`

`app/components/catalog-storefront-blocks.test.tsx`
- `test("shows the announcement on the primary color and no bar without text")`
- `test("renders the hero eagerly with high priority, its description as alternative text and a reserved 4:3 box")`
- `test("renders no hero without an image")`
- `test("shows Nuevo ingreso first and one titled section per category with Ver más to its filtered address")`
- `test("links Ver más on Nuevo ingreso to every product")`
- `test("names the floating button Escribir por WhatsApp (se abre en una pestaña nueva) and opens a new tab")`
- `test("renders no chat control without a chat number")`
- `test("shows Medios de pago: Yape · Transferencia BCP and no line without methods")`
- `test("shows Precio unitario directly above the price")`

`app/routes/catalog.test.tsx`, `catalog-product.test.tsx` (registry and compositions mocked)
- `test("passes content and sections to a layout that renders content on the bare address")`
- `test("passes no content to a public theme's layout even when the store has content")`
- `test("asks for no sections on a search, a category, a page or vista=todos")`
- `test("renders the grid when the sections read fails")`
- `test("renders the store without announcement, hero, sections or chat when the content read fails")`
- `test("reads payment method names only for a layout that shows them")`

`app/routes/store-appearance-settings.test.tsx`, `store-appearance-preview.test.tsx`
- `test("replaces the theme section with the Diseño a medida notice for a store with a private theme")`
- `test("shows only the private design notice when the stored public theme is unknown")`
- `test("removes only the logo on Restablecer apariencia with a private theme")`
- `test("saves the logo with the published public theme unchanged")`
- `test("labels the preview Diseño a medida · Tus productos")`
- `test("accepts the private theme in the preview message and mounts its home layout")`

`app/locales.test.ts` covers the new keys in both locales (existing test).

### Core integration

`store-appearance-repository.integration.test.ts`
- `test("reads the private theme next to the saved public theme")`
- `test("reads an unregistered private id as no private theme and logs it")`
- `test("keeps the private theme when the seller saves the logo and the public theme")`

`assign-private-store-theme.integration.test.ts`
- `test("assigns and removes a private theme under the company context without touching the logo or public theme")`

`storefront-content-repository.integration.test.ts`
- `test("creates the content row under the company context and reads it back")`
- `test("rejects another company's image as hero through the composite key")`
- `test("rejects a hero without description and a malformed chat number at the database")`
- `test("never reads another company's content")`

`catalog-products-repository` (in `browse-catalog.integration.test.ts`)
- `test("lists the 4 newest offered products of each requested category in the requested order")`
- `test("leaves hidden, inactive, other-currency and variant-less products out of the sections")`
- `test("lists a product in two categories in both sections")`

`catalog-sections-performance.integration.test.ts` (opt-in, `CATALOG_SECTIONS_PERFORMANCE=1`, same seeding as the categories plan test)
- `test("reads 8 sections of 4 products within budget at 5,000 products and prints the plan")`

`store-appearance/presentation/api-routes.integration.test.ts`
- `test("answers 422 when a seller sends rosa as the theme and leaves the private theme unchanged")`
- `test("returns the saved public theme to mobile for a store with a private theme")`

### Web E2E (happy path)

- `tests/e2e/store-appearance-private.spec.ts`: `test("a seller with a private design sees the Diseño a medida notice, changes the logo and previews the private look")`
- `tests/e2e/public-catalog-private-design.spec.ts`: `test("a buyer browses the sections home, opens a category with Ver más, opens a product with payment methods and WhatsApp, adds it to the cart and continues to a checkout in the private look")`

### Pending manual checks

- On a 390 px phone and a 1366×768 laptop: the hero, search, row and first section within the first screen of the laptop; the floating button never covers the cart button, the last card row or the page steps; opening the cart sheet hides it.
- WhatsApp on a phone opens the store's chat with the prefilled text; on a computer, WhatsApp Web opens with the same text.
- LCP of the home with the real optimized hero (WebP, 1600 px, under 150 KB) on a throttled phone profile.
- The registry weight measurement (gzip of each route's preload set) before and after.

## 15. Limits and checks during implementation

- `rosa-palette.ts` holds option A as a placeholder until the founder confirms the client's approval; nothing is published to a store before T6 (operations assign `rosa` only after T6 merges).
- No seller editor for content, no mobile notice, no content in public themes, no product-page preview, no per-screen hero (product out of scope).
- Verify that `VARCHAR(90)` and the domain parser agree on an emoji with a variation selector (two code points): the parser counts code points like the database.
- Verify that `fetchPriority` renders as `fetchpriority` in React 19 SSR.
- Verify the dialog selector hides the floating button for the cart sheet, the «Ver todas» panel and the lightbox (all three must render `role="dialog"` with `data-state="open"`).
- Verify `core_app` can read and write the new table under forced RLS (default privileges).
- The sections plan test decides whether an index is needed; no index is added on assumption.
- `StoreThemeDefinition<Id>` must not change any mobile type check (`pnpm --dir apps/mobile typecheck`).

## 16. Implementation plan

### Order and parallelism

```text
Wave 0:  T0a schema ─────────────┐      T0b theme registry, page contracts, texts, vista ─┐
                                  │                                                         │
Wave 1:  T1 private theme mechanism (T0a, T0b)   T2 content and payment names (T0a, T0b)
         T3 sections query (T0b)                 T4 rosa blocks and layouts (T0b)
                                  │
Wave 2:  T5 loader wiring and buyer E2E (T1, T2, T3, T4)
Gate:    T6 approved palette (T0b + founder confirms A or B) — touches only rosa-palette.ts; merges whenever the confirmation arrives, last by default
```

Tasks in one wave share no file. Shared files and their single owner per wave: `schema.prisma` (T0a), `app/locales.ts` (T0b), `storefront-data.ts` (T0b, then T5), `catalog.tsx` (T0b, then T5), `layouts/rosa/*` (T0b, then T4), `rosa-palette.ts` (T0b, then T6).

### T0a. Schema: private theme column and content table

**Scope:** §7.1 and §7.2 in `schema.prisma` and one generated migration with RLS, checks and back relations; `pnpm exec prisma generate`.
**Out of scope:** any code reading or writing the new column or table.
**Acceptance criteria:**
1. After `migrate deploy` on a database with appearance rows, every row has `customThemeId = NULL` and the catalog renders as before.
2. Inserting content with `heroImageId` and no `heroAlt`, a `chatPhone` of `+51987`, or an announcement of 91 characters fails at the database.
3. Under company A's context, selecting `CompanyStorefrontContent` never returns company B's row; inserting with B's `companyId` fails.
**Tests:** the storefront content repository integration tests run in T2; this task adds a migration test case in the existing migration suite if the repository has one for RLS tables.
**Depends on:** nothing.

### T0b. Theme registry, page contracts, texts and `vista`

**Scope:** `StoreThemeDefinition<Id>`; `private-store-themes.ts` with `rosa` (`rosa.ts` styles from Suave with Outfit, light, frameless cards, pill buttons, price weight 600; `rosa-palette.ts` with option A as placeholder and every remaining token chosen to meet the floor); `storefrontThemes` used by `publicStoreAppearanceSchema`, `StoreTheme`, `storeThemeCss`; `StorefrontLayouts.modules` and the `rosa` registry entry with `home`/`product` as copies of Suave's layouts (`modules: { homeContent: true, paymentMethods: true }`); page data types of §6.4 with builders filling `front: { kind: "listing" }`, `content: null`, `paymentMethods: null`; `previewHome` updated; `vista=todos` in `browse-schemas.ts`, `use-catalog-search.ts` and the home loader's `all`; `storefront-texts.ts` with every catalog and editor text of the product draft in `es` and `pt`, merged into `locales.ts`; every theme test walking `storefrontThemeIds`, including the chat-glyph and edge pairs.
**Out of scope:** reading `customThemeId`, any rendering of content, the editor notice, final palette values.
**Acceptance criteria:**
1. `pnpm --dir apps/core typecheck`, `lint`, `deps:check`, `test:unit` and `pnpm --dir apps/mobile typecheck` pass.
2. The theme tests fail if a `rosa` text pair drops below 4.5:1 (checked by temporarily breaking a value locally) and pass with option A.
3. `/?vista=todos&page=2` on any store lists page 2 of every product; searching from it drops `vista`.
4. Every public theme renders the same catalog, product page and checkout as before (existing tests unchanged in meaning).
**Tests:** §14 unit titles for the registry, theme style, layouts registry, gallery, checkout sections, `vista`, locales.
**Depends on:** nothing.

### T1. Private theme mechanism: resolution, editor and assignment script

**Scope:** §5.1–§5.3, repository changes of §12, `assignPrivateTheme` in the composition, `scripts/assign-store-design.ts` (`--company <uuid> --theme <id|"">`), editor changes of §10, observability rows for assignment and `UNKNOWN_PRIVATE_THEME`, E2E `store-appearance-private.spec.ts`.
**Out of scope:** content, sections, rosa structure (the `rosa` layouts are still Suave's copies), final palette.
**Acceptance criteria:**
1. Store A assigned `rosa`: its catalog home, product page and checkout render with `data-store-theme-id="rosa"` (Outfit, gradient); its web editor shows «Diseño a medida» with the notice, no «Tema» title, and both preview views labelled «Diseño a medida · …».
2. Store B sends `rosa` through `PUT /api/store-appearance`: 422, nothing changes; mobile reads B's appearance as before.
3. A's seller saves «Boutique» from the API: success, buyers still see `rosa`; the script with `--theme ""` makes A render Boutique.
4. Running the script twice with `rosa` logs `assigned` then `unchanged`; an unknown id or company stops with its reason and writes nothing.
5. A row with `customThemeId = 'gone'` renders the saved public theme and logs `UNKNOWN_PRIVATE_THEME`.
6. The editor in Portuguese shows the notice and labels in Portuguese.
**Tests:** §14 titles for `store-appearance` application, assignment, repository and API integration, editor and preview routes, and the editor E2E.
**Depends on:** T0a, T0b.

### T2. Home content and payment method names: storage, script and reads

**Scope:** §5.4, §5.5, §5.7; content domain, repository, `content-composition.ts`, `publicStorefrontContentSchema`, `storeCompanyImage` in `shared/images`, `scripts/storefront-content.ts` (`upload-image --company --file`, `set --company [--announcement] [--hero-image --hero-alt | --no-hero] [--sections on|off] [--chat-phone | --no-chat-phone]`), payment names domain, observability rows for content and payment names.
**Out of scope:** loaders and rendering (T5, T4).
**Acceptance criteria:**
1. `set` with «Envíos a todo el Perú 🚚», a hero image of the company and its description, sections on and 51987654321 creates the row; repeating it logs `unchanged` and writes nothing.
2. `set` with a hero image of another company, a 91-character announcement, a hero without description or `+51 987` stops with the reason and leaves the row unchanged.
3. `storefrontContent.read` returns the content with the hero URL; with the image storage failing it returns the content without hero; with the database failing it returns `null` and logs `read_storefront_content`.
4. `paymentMethodNames` for a store with Yape (QR resolving) and BCP returns wallet then transfer; with the QR not resolving, only the transfer.
**Tests:** §14 content and payment names unit titles and content repository integration titles.
**Depends on:** T0a, T0b.

### T3. Sections query and plan

**Scope:** §5.6, §6.3, §7.3: `offered` SQL fragment shared by the three statements, `listNewestPerCategory` (repository, application, products composition), `category-order.ts` with `category-row.ts` importing it, `home-sections.ts`, `list-home-sections.ts`, `catalogBrowse.homeSections`, `list_catalog_sections` logging, opt-in plan test.
**Out of scope:** calling it from the loader (T5); rendering (T4).
**Acceptance criteria:**
1. With offered products Vestidos 12, Blusas 9, Faldas 4, Accesorios 2: `homeSections` returns Vestidos, Blusas, Faldas with their 4 newest each, in that order.
2. With Faldas and Blusas at 3: returns `null` without running the per-category query.
3. Hidden, inactive and other-currency products never appear in a section; the existing grid and counts tests stay green after the fragment refactor.
4. The opt-in plan test at 5,000 products and 100 categories reports a median within 100 ms as `core_app`; its plan output is pasted in the PR. If it exceeds the budget, the task adds the minimal index with the database-migrations skill and reports both plans.
**Tests:** §14 home sections unit titles, sections repository integration titles, plan test.
**Depends on:** T0b (page data and `HomeSection` naming).

### T4. Rosa blocks and layouts

**Scope:** `catalog-storefront-blocks.tsx` (announcement bar, hero, sections, floating chat, chat order button, unit price caption, payment methods line), `chat-link.ts`, `CatalogShell` `chrome`, `CatalogHomeShell` pass-through, `CatalogProductSummary` `priceCaption`, `CatalogHomeCategories` `allTarget`, store-part hooks and the dialog rule in `store-theme.css`, `rosa/home.tsx` and `rosa/product.tsx` with the product draft's order and structure (uppercase section titles, section grid), stories with fixture data, registry weight measurement.
**Out of scope:** data reads (blocks receive props; tests use fixtures); palette values.
**Acceptance criteria:**
1. With fixture data, the rosa home renders bar, header, hero, search, row, «Nuevo ingreso» (8) and three sections with «Ver más» links to `/?categoria=<id>`; «Todos» links to `/?vista=todos` and no chip is current.
2. With `front: { kind: "listing" }`, it renders bar, header, search, row and grid, no hero; with `content: null`, it renders like Suave's home in the rosa look.
3. The rosa product page shows «Precio unitario» above the price, «Medios de pago: Yape · Transferencia BCP», **Pedir por WhatsApp** as an outlined button opening `https://wa.me/51987654321?text=…` in a new tab, and no floating button.
4. The floating button has the accessible name of the product draft, the focus ring, and is hidden while the cart sheet is open (component test with the dialog open).
5. The five public layouts render unchanged (their tests pass untouched); the measured preload growth is in the PR.
**Tests:** §14 block, chat link and layout titles.
**Depends on:** T0b.

### T5. Loader wiring and buyer journey

**Scope:** §5.8: both catalog loaders and the themed 404 read content (and payment names, sections) and pass them through the builders of `storefront-data.ts`; `storefront-error.ts` and `root.tsx` carry the chrome; request log fields; route tests; buyer E2E `public-catalog-private-design.spec.ts`.
**Out of scope:** new blocks or queries.
**Acceptance criteria:**
1. Product draft acceptance criteria 1–11 and 16–18 hold on a store assigned `rosa` with content, using the option A placeholder palette.
2. Store C on Suave with content loaded: home, product page, checkout and editor are identical to today (loader JSON carries `content: null`, `paymentMethods: null`).
3. With the content table read failing, store A's home renders the grid in the rosa look, the buyer adds to the cart and continues, and `read_storefront_content` is logged.
4. «No encontramos esta página» and «Este producto ya no está disponible» on store A show the announcement and the floating button.
**Tests:** §14 route titles and the buyer E2E; full `scripts/ci.sh` green.
**Depends on:** T1, T2, T3, T4.

### T6. Approved Diamond palette

**Scope:** replace the color values of `rosa-palette.ts` with the option the founder confirms the client approved (A or B of the product draft); for B, also the three primary rows (`#BE4D91`, `#FFFFFF`, `#B24287`/`#A6377C`). Nothing else changes.
**Out of scope:** any token other than colors and gradient stops; any test change beyond what the new values require (none expected: tests check floors, not HEX values).
**Acceptance criteria:**
1. The theme tests pass with the approved values, including the chat glyph (4.5:1) and edge (3:1) pairs.
2. The rosa home and checkout screenshots in the PR show the approved colors next to the client's approval reference.
**Tests:** existing theme tests.
**Depends on:** T0b and the founder's confirmation of the client's approval. It can merge in any wave after T0b because no other task edits `rosa-palette.ts`; by default it lands last.

### Final verification

On the integration branch after T5 and T6: the manual checks of §14 on a phone and a laptop, the LCP check with the real hero, and the founder's confirmation of the review-gate answers. Then the draft is promoted into `docs/public-catalog.md` and `docs/checkout.md` (the sentences listed in the product draft) and both drafts are deleted, following the Documentation skill.

## 17. Open items and questions

```
Questions (answer with the option number):

1. The Todoist decision lists the content columns as whatsappPhone and «todos nullable». The design names the number chatPhone and stores homeSections as NOT NULL DEFAULT false.
   (1) chatPhone and homeSections NOT NULL DEFAULT false. Recommended: the repository rule names external platforms by role in columns (architecture guide 5.8), and a nullable boolean would add a third state with the same meaning as false; both stay optional for operations.
   (2) whatsappPhone and homeSections nullable, exactly as written. Same behavior; the column breaks the naming rule and readers treat null as off.

2. Which palette did the client approve for the Diamond design (product draft, «Diamond palette proposal»)?
   (1) Option A, pink #F17BBF button with dark #383847 text. Recommended by the review gate; T6 keeps the placeholder values and only confirms them.
   (2) Option B, magenta #BE4D91 with white text. T6 changes the primary, its text and its pointed/pressed colors.
   T6 waits for this answer; T0–T5 do not.

Decided unless objected:
- The private id `rosa` is stored as TEXT with a 1–40 character check and no value check; an id the registry no longer has falls back to the saved public theme and logs a warning on each read.
- `StoreThemeDefinition` gains a type parameter for its id; it is the only change in shared/, and mobile is untouched.
- The rendered theme set (`StorefrontThemeId`) is separate from the choosable set (`StoreThemeId`); the seller and mobile API keep rejecting `rosa`.
- A private theme wins over an unknown stored public theme (renders without logo); the editor then shows only the private notice.
- The layout registry entry declares `modules` (home content, payment methods); loaders pass content only to layouts that declare it, so public themes' data and HTML do not change.
- The content read always starts in parallel; the payment names read starts only after the appearance resolves and only for layouts that show them.
- «Nuevo ingreso» reuses the first 8 cards of the page-1 listing; qualifying categories come from the existing counts; only the per-category cards need the new LATERAL query.
- No new index for the sections query unless the opt-in plan test at 5,000 products exceeds 100 ms.
- The hero image is uploaded by a separate `upload-image` subcommand, so repeating `set` writes nothing.
- The scripts run with `pnpm exec tsx` inside the core container, without package.json entries.
- The floating chat button hides under any open dialog through CSS, not through shared open state.
- The chat provider's URL lives only in `app/storefront/chat-link.ts`.
- All new texts live in `app/storefront/storefront-texts.ts`, merged into `app/locales.ts` once in T0b.
- `rosa` ships in every buyer bundle through the registry; the growth is measured and reported, lazy loading is not designed.
- In the unreachable unknown-public-theme state, a logo save from the editor stores Clásico as the public theme, as today.
- Deferred with real risk (from the product draft): a seller editor for the home content and a mobile notice for stores with a private design; the founder decides whether to create their Todoist tasks.
```
