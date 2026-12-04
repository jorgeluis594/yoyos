# Product categories v2: catalog category line, «Gestionar categorías» and mobile form

**Status:** design closed, pending implementation (review gate approved in round 2; see [Review gate](#review-gate)), no open questions for the founder. Delta over the product categories already implemented on branch `jorgeluis594/categorias-de-producto-varias-por-produc` (T1–T6 merged, PR #471, CI green) and documented in [Products · Categories](../products.md#categories), [Public catalog · Categories](../public-catalog.md#categories) and [AI assistants](../assistants.md#buscar-productos). It applies the founder's four closed decisions of 2026-12-04 and the updated approved mockups in [categorias-producto/README.md](categorias-producto/README.md) (`ficha-producto.png`, `ficha-categorias-temas.png`, founder commits `b0915111` and `070852ac`). Todoist task `6j73Fq2Cp8Qm2VvV`. Part A is the behavior (Product skill); part B is the technical design and the implementation plan T7–T10 (Architecture skill). Everything the permanent docs say that this delta does not change stays as it is.

The four decisions, not reopened here:

1. Catalog product page: no breadcrumb. The product's categories are one line under the name, «Polos · Liquidación», each linking to the index filtered by it; one category shows alone; none, no line. «Volver al catálogo» stays over the photo. It works in the five themes.
2. Management: assigning stays in the product form (done), and Productos gets an entry **Gestionar categorías** to the create, rename and delete screen (today the button reads **Categorías**).
3. Catalog index: unchanged (done).
4. Mobile in scope: the app's product form (create and edit) gets the same categories card, and the mobile API accepts the field. The mobile product list does not change.

---

# Part A. Product definition

## Problem and situation

A seller with 80 products answers chats from her phone between sales. A buyer writes «¿tienes polos en oferta?»; she opens the app, creates «Polo oversize negro» with its photo and price, and wants it in «Polos» and «Liquidación» before sending the link. Today the app has no categories: she has to open the web on a computer later, or the product sits outside every category and the filtered link «mira los polos» does not show it. On the buyer side, the product page shows only «Catálogo › Polos»: a buyer who arrived from the «Liquidación» link does not see that the polo is also on sale, and the breadcrumb displaced the familiar «Volver al catálogo». On the web panel, the screen where categories are renamed and deleted hides behind a button that only says **Categorías**, which reads as a filter, not as the place to manage them.

## Goal

The seller assigns and creates categories from the app's product form exactly as on the web; the buyer sees every category of a product as one quiet line under its name and jumps to any of them; the seller finds category management under a button that says what it does. Hypothesis: products created from the phone get categories at the same rate as those created on the web; it would show in the share of products created from mobile that have at least one category in the first week after release.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating or editing a product from the phone, with a chat open | Put the product in «Polos» and «Liquidación» without opening the web | Mobile app, product form (create and edit), «Categorías» card and category sheet |
| Seller tidying up her categories at the computer | Find where to rename or delete a category | Web panel, Productos → **Gestionar categorías** |
| Buyer on a product page who came from a story, a chat or a filtered link | See which groups the product belongs to and open one | Public catalog product page, every theme |

## First-version scope

- Public catalog product page: the categories line replaces the breadcrumb; «Volver al catálogo» returns over the photo with its previous behavior.
- Web panel: the product list button becomes **Gestionar categorías**; the screen it opens does not change. The web form's category search gains the «all assigned» text the mobile sheet defines, so both platforms say the same when nothing is left to offer.
- Mobile app: the «Categorías» card in the product form, create and edit, with the category sheet (search, assign, create). Saves from the app send categories under the same rules as the web form.
- Core: what the app needs to show the card (the company's category list and each product's categories) through `/api/products`.
- Meeting point kept: the catalog index, its filter row and panel, the panel product list, the web form card, the Categorías screen and the AI assistants keep their behavior.

## Out of this version

- Managing categories from the app (create from a dedicated screen, rename, delete). Trigger: sellers asking to rename or delete from the phone. The app's company-limit message sends the seller to the web.
- Categories in the mobile product list (column, filter, search by category). Closed by decision 4.
- Reordering chips (web and mobile). Order is the assignment order; to change it the seller removes and re-adds. Trigger: sellers asking for a different order in the catalog line.
- Bulk assignment, «Sin categoría» filter, merge, hierarchy, several categories at once in the catalog filter: unchanged from the first version.

## Flow

**Seller creates a product in two categories from the app (usual path)**

1. Productos tab → **Agregar producto**. The form shows, after the «Inventario» card, the card «Categorías» with «Agrupan tus productos en el catálogo.» and **+ Agregar categoría**.
2. **+ Agregar categoría** opens the category sheet from the bottom: title «Agregar categoría», **Cerrar**, the field «Buscar o crear categoría» focused with the keyboard open, and the company's categories A–Z.
3. She types «liqui». «Liquidación» exists: it appears first and highlighted, then «Crear «liqui»» last. She taps «Liquidación» (or presses the keyboard's return key, which picks the highlighted option). The sheet closes and the chip «Liquidación» appears in the card.
4. She opens the sheet again and types «polos». Nothing matches: «Crear «polos»» is the only option, highlighted. She taps it; the chip «polos» is added at the end.
5. **Guardar** creates the product with both categories, all or nothing. The app opens the new product's page with «Producto guardado.» and the chips «Liquidación» and «polos».
6. In the public catalog the product appears under «Todos», «Liquidación» and «polos»; its page shows «Liquidación · polos» under the name.

**Seller edits only the categories of an existing product from the app**

1. Opens the product; the card shows its chips in order, «Polos» and «Liquidación».
2. Taps the «×» of «Liquidación» (no confirmation); the form now counts as changed.
3. **Guardar**: the product keeps everything else; the card shows «Polos»; leaving asks nothing.

**Buyer on a product page**

1. From «Liquidación» page 2 she opens «Polo oversize negro». Over the photo, «Volver al catálogo»; under the name, «Polos · Liquidación» in small muted text; then the price.
2. Taps «Polos»: the index filtered by «Polos», page 1, no search, «Polos» active in the row.
3. Or taps «Volver al catálogo»: back to «Liquidación» page 2 exactly as she left it.

**Alternative paths**

- The sheet cannot load the list (no connection or server failure): «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.» with **Reintentar**; typing still offers «Crear «texto»», and the save resolves the name to the existing category if there is one.
- Every category of the company is already on the product: the sheet says «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.» and typing a new name offers «Crear «texto»».
- The seller leaves the form after changing chips: «¿Descartar cambios?» as for any other change.
- The company has 100 categories: the sheet offers no «Crear» option and shows the limit text in its place; existing ones can still be assigned.
- The seller looks for where to rename «polos» to «Polos»: web panel, Productos → **Gestionar categorías** → **Renombrar**.

## Screens

**Public catalog product page (categories line)**

- One line in the information column, directly under the product name and above the price, as in `ficha-producto.png`: the product's categories in assignment order, separated by « · » (a middle dot with a space on each side). Muted tone of the store theme, regular weight, at the size the mockup shows: slightly smaller than the description under the button (14 px against its 16 px), not the 12 px of the old breadcrumb. Each name is a link to the index filtered by that category (`/?categoria=<id>`), page 1, without search; links are underlined on hover and focus, with the theme's focus ring. Without hover (phones) the links carry no other visual cue, as in the approved mockup: the whole line is links, so there is no surrounding text to tell them apart from, and the look is the founder's choice. Each link has vertical padding so its tap area is at least 24 px high.
- Each dot belongs to the name before it, so a wrapped line never starts with « · ».
- The muted text reaches a 4.5:1 contrast against the page background in every theme; it is measured in the five themes during implementation, and a theme that does not reach it is reported to the founder instead of changing the theme.
- One category: the name alone, no dot. No category: the line does not exist and there is no gap between the name and the price.
- Every category of the product is shown, up to 10. When the names do not fit the column width the line wraps; a name is never cut and never ends in «…». Each category on the line is offered to buyers (the product itself is offered), so a link never lands on an empty category.
- No chips, no buttons, no «Catálogo ›», no chevrons: on this page the category is metadata of the product, not a filter.
- «Volver al catálogo» is back over the photo, as before categories: a ghost button above the gallery, left-aligned. When the buyer came from the index it returns to it exactly as she left it (category, search, page and scroll); otherwise it opens `/`. Its text goes through the catalog's fixed Spanish translator; its pt-BR value exists only for the day the catalog gets a locale and never renders today, which is expected.
- «Este producto ya no está disponible» keeps its **Volver al catálogo** button.
- Themes: the line follows the theme's typography and muted color in Clásico, Boutique, Antojo, Suave and Noche, as `ficha-categorias-temas.png` shows; sizes do not change between themes.
- Accessibility: the links are read in order after the product name («Polos, enlace», «Liquidación, enlace»); the middle dots are hidden from screen readers.

**Productos (web panel), header**

- The secondary button next to **Nuevo producto** reads **Gestionar categorías** (pt-BR «Gerenciar categorias») and opens the existing screen, whose breadcrumb stays «Productos › Categorías» and title «Categorías».
- The form card's company-limit text names the entry the seller sees: «Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna en Productos › Gestionar categorías.».
- The form card's search gains the state the mobile sheet defines for a product that already has every category of the company: nothing typed and nothing left to offer shows «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.» instead of an empty list.

**Mobile product form, «Categorías» card (create and edit)**

- Position: after the «Inventario» card, as the last card of the form, before **Volver al catálogo** / **Recargar producto** when those show. Reason: on the web the card sits with «Fotos» in the side column, which comes last on narrow widths; on mobile the photos are at the top, so the card follows the fields the seller fills on every product (name, price, stock).
- Same card style as «Precio» and «Inventario»: the heading «Categorías», the caption «Agrupan tus productos en el catálogo.» in secondary text, the chips in assignment order and the link **+ Agregar categoría**. The link follows the form's existing grey link under «Precio de venta» («Precios por volumen»): secondary small text, underlined, at least 48 pt high (the app's touch target token), with a «+» icon before the text; it is announced as a button named «Agregar categoría». No label and no bordered field inside the card. Empty: heading, caption and link.
- Chips: the full name, wrapping inside the chip when it does not fit (a 40-character name takes two lines), and an «×» whose accessible name is «Quitar Polos». Only the «×» is interactive; its tap area is 48 pt (the chip stays compact and the area extends beyond the icon). Removing needs no confirmation; it is part of the draft. After a removal, focus moves to **+ Agregar categoría**.
- At 10 chips the link is replaced by «Llegaste al máximo de 10 categorías.».
- A save rejected for the categories shows its text under the chips, announced as an alert like the form's other messages (see [When something fails](#when-something-fails)).
- Disabled while the form reads «Guardando…» or while a save is in doubt, like the rest of the form.

**Mobile category sheet**

- Opens from **+ Agregar categoría** as a bottom sheet over the form, like the product picker of «Nueva venta»: grab handle, title «Agregar categoría», **Cerrar**, then the field «Buscar o crear categoría» focused with the keyboard open, then the options. Back, **Cerrar** and tapping outside close it without changes.
- Options and default highlight, the same rules as the web search:
  - Nothing typed: the company's categories not yet on this product, A–Z, none highlighted; the return key does nothing.
  - Partial matches and no exact match («pol» with «Polos»): the matches first, the first highlighted, then «Crear «pol»» last. The return key picks the highlighted match; creating requires tapping «Crear». Reason: a seller typing the start of a name never creates a near-duplicate by pressing return.
  - Exact normalized match («polos» with «Polos»): only the matches, the exact one first and highlighted; no «Crear».
  - No match: «Crear «texto»» is the first and only option, highlighted.
  - Matching ignores case, accents and repeated spaces («pólos» finds «Polos»).
  - A typed name already on this product: no options and «Ya está en este producto.».
- Each option is a full-width row with the app's list row height (56 pt), like the rows of the «Nueva venta» product picker; the highlighted one has the accent background. Tapping an option (or return on the highlighted one) adds the chip at the end, closes the sheet and returns focus to **+ Agregar categoría**, right after the new chip, so a screen reader finds it by moving back one element.
- States:
  - Loading «Cargando categorías…». While loading, typed text shows no options and return does nothing (as on the web), so a name that exists but has not loaded yet is never offered as a new one.
  - No categories in the company and nothing typed: «Escribe el nombre de tu primera categoría.».
  - Every category of the company already on this product and nothing typed: «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.».
  - Load failure, offline included: «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.» with **Reintentar**, the wording the app uses for every connection failure; typed text still offers «Crear «texto»».
  - Company at 100 categories: no «Crear» option; the text «Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna desde la web en Productos › Gestionar categorías.» shows in its place, plain text without a link, so the form draft is never left. Matches can still be chosen.
  - A name over 40 characters: no options and «Usa hasta 40 caracteres.».
- Every state text is announced to screen readers when it appears (polite live region), like the picker it is modeled on.
- The list is loaded once per form, the first time the sheet opens, and again on **Reintentar** or after a successful save. Typing never sends a request. Up to 100 categories in one scrolling list, no pages.

## Rules

| Aspect | Behavior |
| --- | --- |
| Catalog line content | Every category of the product, in assignment order, up to 10, separated by « · ». A product without categories has no line. |
| Main category | No longer exists. The order of the chips is only the display order of the line, the panel list column and the assistants' answers; no surface picks one category. |
| Rename and delete in the line | A rename shows the new name on the next page load; a deleted category disappears from the line and the others keep their order. |
| Parity of the card | The mobile card follows the web card's rules: chips are part of the draft, the same search order and highlight, the same limits (10 per product, 100 per company, 40 characters), creating an existing name assigns it, and new names are created only when the product is saved. |
| What a mobile save writes | The app sends the categories only when the chips differ from the ones the form loaded (compared as the ordered list; a new name counts as a difference), like the web form. Otherwise the stored ones are kept. Two devices changing them: the last save wins. A categories change never causes «El producto cambió…». |
| Create from mobile | The product is created with its chips in one step, all or nothing. A retry after a creation in doubt never creates a second category. |
| Installed app builds | A build released before this change never shows or sends categories; its saves keep the product's categories as they are. |
| Management | Create from the form (web and mobile) and from the Categorías screen (web); rename and delete only from the Categorías screen (web). |
| Languages | Every new text in the app has es and pt-BR translations; every changed web text keeps its pt-BR pair. Rejections arrive as codes and are translated on the device. The catalog line has no text of its own; «Volver al catálogo» goes through the catalog's fixed Spanish translator like the other category texts. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Mobile save with categories succeeds | «Producto guardado.»; the card shows the stored chips with their stored names (a typed «polos» that matched «Polos» shows «Polos») | Continue |
| Mobile save rejected (any field) | Today's rejection; the chips stay as she left them and nothing is created | Correct and save again |
| Mobile save rejected because the company reached 100 categories from another device | «Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna desde la web en Productos › Gestionar categorías.» under the chips; chips intact | Remove the new chips or delete a category on the web |
| Mobile save rejected for more than 10 categories (not reachable from the app; a stale or forged body) | «Llegaste al máximo de 10 categorías.» under the chips | Remove chips |
| Mobile save not sent (no connection) | Today's «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.»; chips intact | Retry |
| Mobile save or create in doubt | Today's in-doubt texts and **Recargar producto**; repeating never creates a second category | Reload or retry as today |
| Category list cannot be loaded in the sheet | «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.» with **Reintentar**; the form is untouched; «Crear «texto»» still works | Retry, or create by name |
| Catalog product page cannot read the categories | Today's product page load error with **Reintentar**; never a page without its line | Retry |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller in the app | Every category of her company in the sheet; the product's chips | Assign, create by name, remove from the product | Rename or delete (web only); see another company's categories |
| Buyer on a product page | The product's categories (all offered, because the product is) | Open the index filtered by one | See categories of hidden products or of other companies |

The app reads categories with the seller's session and active company, like every product request; no new access is added.

## Information that is kept

Nothing new. The app keeps the category list only in memory while the form is open; nothing is stored on the phone. Existing products keep their categories; there is no data conversion (no businesses operate in production yet).

## Vocabulary

- categories line: the «Polos · Liquidación» line of the public product page. Not named in the interface.
- category sheet: the mobile bottom sheet titled «Agregar categoría».
- **Gestionar categorías**: the web entry to the screen titled «Categorías».

## Closed decisions

| Decision | Why |
| --- | --- |
| The product page lists every category in one line under the name, without breadcrumb (founder, 2026-12-04) | The buyer sees all the groups of the product; a breadcrumb showed one and displaced «Volver al catálogo». |
| «Volver al catálogo» stays over the photo (founder, 2026-12-04) | Familiar way back; the line is metadata, not navigation. |
| Productos has **Gestionar categorías** (founder, 2026-12-04) | The button says what the screen does. |
| The app's product form gets the categories card; the mobile list does not change (founder, 2026-12-04) | The seller classifies from the phone while creating; browsing by category stays on the web. |
| No main category | Nothing shows a single category any more. |
| No category management in the app | Decision 4 covers the form only. |

## Acceptance criteria

1. A product in «Polos» and «Liquidación» (in that order) shows «Polos · Liquidación» under its name and above its price, no «Catálogo ›», and «Volver al catálogo» over the photo. When the line wraps, no line starts with « · ».
2. Tapping «Liquidación» on that line opens the index with «Liquidación» active, page 1, no search, showing the product.
3. A product with only «Polos» shows «Polos» with no dot; a product without categories shows the name followed directly by the price.
4. From «Liquidación» page 2 the buyer opens a product and taps «Volver al catálogo»: back to «Liquidación» page 2 at the same scroll. The same product opened from a shared link returns to `/`.
5. In each of the five themes (Clásico, Boutique, Antojo, Suave, Noche) the line matches `ficha-categorias-temas.png` and its text measures at least 4.5:1 against the background; each link's tap area is at least 24 px high.
6. After renaming «Polos» to «Polos y camisetas» the line shows «Polos y camisetas · Liquidación»; after deleting «Polos» it shows «Liquidación».
7. A product with three categories of 40 characters wraps the line on a 390 px phone with no name cut and no horizontal scroll.
8. The web product list shows **Gestionar categorías** next to **Nuevo producto**, which opens «Productos › Categorías»; with a pt-BR browser it reads «Gerenciar categorias».
9. In the app, a new product with «Liquidación» (existing) and «polos» (created from the sheet) saves with both in that order; the product page shows both chips and the catalog lists it under both.
10. In the app, typing «pol» with «Polos» existing and pressing return assigns «Polos»; no «pol» category exists afterwards. Typing «polos» shows only «Polos» and no «Crear».
11. In the app, adding «polos» to an existing product when «Polos» exists and saving shows the chip «Polos»; leaving the product afterwards asks nothing.
12. Editing only the price of a product from the app keeps its categories; editing only its categories keeps its price, stock and structure, and a web form open on it can still save without «El producto cambió…».
13. In the app, removing «Liquidación» and going back asks «¿Descartar cambios?»; **Descartar** leaves the product with both categories; **Seguir editando** keeps the chip removed.
14. With 10 chips the app shows «Llegaste al máximo de 10 categorías.» instead of **+ Agregar categoría**; with 100 categories in the company the sheet offers no «Crear» and shows the limit text, and an existing category can still be assigned.
15. With no connection, the sheet shows «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.» with **Reintentar**; typing «Gorras» offers «Crear «Gorras»»; saving offline shows «No se pudo guardar…» with the chips intact.
16. A mobile save in doubt that is repeated ends with one «polos» category, assigned once.
17. A phone set to Portuguese shows «Categorias», «Adicionar categoria» and the other card and sheet texts in Portuguese.
18. An app build released before this change opens, saves and lists products as before, and its saves keep the product's categories.
19. The mobile product list shows the same rows, search and filters as before.
20. A company with «Polos», «Casacas» and «Gorras» and a product that has all three: opening the sheet (app) or the search (web) shows «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.»; typing «Medias» offers «Crear «Medias»».
21. In the app, typing «Polos» while the list is still loading shows «Cargando categorías…» and no option; once loaded, «Polos» is offered as the existing category.

---

# Part B. Technical design

**Status:** design closed, pending implementation. Based on part A. Base: branch `jorgeluis594/categorias-de-producto-varias-por-produc` at `070852ac`.

## 1. Technical goal

Core exposes the company's categories and each product's categories over `/api/products`, so the mobile app shows the same card as the web and sends `categories` through the request field that already exists. The pure category rules the web card uses (normalization, search order, change detection) move to `shared/` so both apps apply one implementation. The public product page reads every category of the product instead of the first one and renders a line instead of the breadcrumb. The web product list button changes its text.

```text
mobile form ──GET /api/products/categories──▶ productCategories.list (existing, 1 statement)
mobile form ──GET /api/products/:id─────────▶ productEditing.get (already reads categories) ──▶ detail + categories
mobile form ──POST / PUT /api/products──────▶ create / save (already accept categories)
shared/product-categories.ts ◀── web card (core) and mobile card use the same search and change rules
catalog product ──▶ catalogProductRepository.find (every category, ordered) ──▶ categories line
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core (`/api/products`, catalog product page, product list button, one assistant text), `shared/`, and `apps/mobile` product form. No schema change, no migration. |
| Category list for mobile | `GET /api/products/categories`, registered in `createProductRoutes` before `/:productId`, like `/search-readiness`. It reuses `productCategories.list` (one statement) and answers `{ categories: [{ id, name }] }` A–Z, without counts. No new use case. |
| Product categories in responses | The detail response gains `product.categories: [{ id, name }]` in position order, `.max(10)`. It is required in the shared schema: core always sends it, and core is deployed before any app build that reads it. The save response and the variant action responses carry it too, because they are built by the same presenter. The list response does not change. |
| Installed builds | Response schemas stay non-strict `z.object`, so a build without `categories` in its schema ignores the new field; the request field is already optional, so their bodies stay valid and their saves leave categories untouched. Tested in [14](#14-tests). |
| Request | No change: `categoryEntrySchema` and `categories` in the create and save requests already exist; only the comment «Web only» goes. Core's API routes already map it through `toCreateInput` / `toSaveInput`. |
| Shared rules | New `shared/product-categories.ts` with `categoryLimits`, `cleanCategoryName`, `normalizeCategoryName`, `CategoryChip`, `CategoryOption`, `CategorySearch`, `chipsOf`, `categoriesChanged`, `categoriesToSend` and `searchCategories`, moved unchanged from core (`domain/category.ts` and the categories part of `presentation/product-editor-model.ts`). Core's `domain/category.ts` re-exports the three rule symbols and `presentation/product-editor-model.ts` re-exports the moved card symbols (`CategoryChip`, `CategoryOption`, `CategorySearch`, `chipsOf`, `categoriesChanged`, `categoriesToSend`, `searchCategories`), so none of their importers (`product-form.tsx`, `product-categories-card.tsx`, its test, and the 25 importers of `domain/category.ts`) changes in T7; `parseCategoryName`, brands and errors stay in core. |
| Mobile card | Presentation-only: chips are screen state next to `values`; the sheet is a `Modal` like `product-picker-sheet.tsx`; the list comes from a small hook over `products.loadCategories`. The editor context (`useProductEditor`) is not extended: categories never reach the options, variants or volume price screens. |
| Mobile save body | `createProductOperations` adds `categories` next to `buildCreateProductBody` / `buildSaveProductBody`, as the web routes do; `shared/product-variants.ts` does not change. Create sends the chips when there is at least one; save sends `categoriesToSend(current.categories, chips)`. |
| Catalog line | `CatalogProduct.mainCategory` becomes `categories: readonly CatalogProductCategory[]`, read by the same statement without `LIMIT 1`. `CatalogBreadcrumb` is replaced by `CatalogProductCategories`; `BackToCatalog` returns to `catalog-product.tsx` as it was at `05fbfb85`, with its text from the fixed `es` translator. Statement count unchanged. |
| Main category | Removed: no type, field, text, comment or test title names it. The assistants' product texts say «en el orden del producto» instead of «la principal primero»; the comments in `get.ts`, `search-for-assistant.ts` and `browse-catalog.integration.test.ts` and the test titles in `product-projection.test.ts` and `products-tools.integration.test.ts` drop «main». |
| Web texts | `productCategories.screenButton` becomes «Gestionar categorías» / «Gerenciar categorias»; `productCategories.companyLimit` names «Productos › Gestionar categorías»; new `productCategories.allAssigned` for the search state «every category already on the product» (a gap of the web card that the mobile sheet would otherwise copy). The screen title and its breadcrumb do not change. |
| i18n | Mobile: new `category-translations.ts` (es and pt-BR) spread into the products translations; `retry` and `close` reuse the common keys. Core: `catalogCategories.breadcrumbLabel` and `breadcrumbCatalog` are removed, `catalogCategories.backToCatalog` is added. |
| Contracts in place | No customers yet: the contract changes in place, no `/v2`, no versioned schema (memory). |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Category request field | `shared/contracts/products.ts` | `categories` optional in `createProductRequestSchema` and `saveProductRequestSchema`; issue reasons include `TOO_MANY_CATEGORIES` and `CATEGORY_LIMIT_REACHED`. |
| Product API routes | `apps/core/src/features/products/presentation/api-routes.ts` | `POST /` and `PUT /:productId` parse the shared schemas and call `toCreateInput` / `toSaveInput`, which already map `categories`. `GET /search-readiness` is registered before `GET /:productId`. |
| Detail presenter | `presentation/product-presenter.ts` | `toProductDetailResponse(detail)` ignores `detail.categories`; `toSaveProductResponse` extends it. Used by the API routes, `variant-api-routes.ts` and the web loaders. |
| Detail read | `application/get.ts` | `Detail.categories` in position order, read in the existing snapshot. |
| Category list | `features/products/product-categories.ts` | `productCategories.list()` → `CategoryWithCount[]` A–Z, one statement. Used by the Categorías route loader, the form fetcher and the panel list select. |
| Web card rules | `presentation/product-editor-model.ts` (lines 132–178) | `CategoryChip`, `CategoryOption`, `CategorySearch`, `chipsOf`, `categoriesChanged`, `categoriesToSend`, `searchCategories`; pure, depending on `categoryLimits`, `normalizeCategoryName`, `parseCategoryName`. |
| Name rules | `domain/category.ts` | `categoryLimits`, `cleanCategoryName`, `parseCategoryName`, `normalizeCategoryName`, brands. |
| Breadcrumb | `app/components/catalog-categories.tsx` (`CatalogBreadcrumb`), `app/routes/catalog-product.tsx` line 90 | «Catálogo › <main>» above the name; the back link over the photo was removed. |
| Main category read | `infrastructure/catalog-products-repository.ts` `find` | `SELECT c.id, c.name … ORDER BY a.position LIMIT 1` inside `withinReadSnapshot`; `domain/catalog-product.ts` has `mainCategory`. |
| Back link before categories | `app/routes/catalog-product.tsx` at `05fbfb85` | `BackToCatalog`: ghost button above the article; `navigate(-1)` when `location.state.fromCatalog`, otherwise `Link to="/"`. |
| Product list button | `app/routes/product-list.tsx` line 119 | `t("productCategories.screenButton")` = «Categorías». |
| Assistant texts | `features/assistants/presentation/tools/products-texts.ts` lines 25 and 29 | «sus categorías (la principal primero)», «categorías (la principal primero)». |
| Mobile product model and API | `apps/mobile/src/features/products/domain/product.ts`, `infrastructure/product-api.ts` | `Product` has no categories; `productDetail` maps the detail; no category list call. |
| Mobile save | `application/product-operations.ts` | `buildCreateProductBody` / `buildSaveProductBody` from `@shared/product-variants`; no `categories`. |
| Mobile form | `presentation/product-form.tsx`, `create-product-screen.tsx`, `product-management-screen.tsx`, `product-form-state.ts` | Form state in each screen; dirty and discard via `useProductNavigationGuard` and `useProductDraft`; `productErrors` maps unknown issue fields to «Revisa los datos del producto»; `isOnline` before sending. |
| Mobile sheet precedent | `apps/mobile/src/features/orders/presentation/product-picker-sheet.tsx` | `Modal` + `KeyboardAvoidingView`, scrim, grab, title, close, search `Input`, `ScrollView` with `ListRow`s. |
| Mobile i18n | `apps/mobile/src/i18n.ts`, `features/products/presentation/translations.ts` | One flat namespace; products spreads its sub-modules (`photoStripTranslations`, …). Common `retry`, `close`, `discardChanges`. |

## 4. Gaps this design closes

1. Mobile cannot list the company's categories ([5.1](#51-category-list-for-mobile)).
2. Mobile cannot read a product's categories ([5.2](#52-product-detail-with-categories)).
3. The category search and change rules live only in core ([6](#6-domain-and-typing)).
4. The mobile form has no card, sheet, draft handling or rejection mapping for categories ([10](#10-mobile)).
5. The catalog product page shows one category in a breadcrumb and lost «Volver al catálogo» ([5.3](#53-catalog-product-page)).
6. The web entry reads «Categorías» ([5.4](#54-gestionar-categorías)).

## 5. Use cases

No new use case. Existing ones are reused or change their output.

### 5.1 Category list for mobile

- Route: `GET /api/products/categories` in `createProductRoutes`, registered before `GET /:productId` (otherwise «categories» would be parsed as a product id and answer 400).
- Calls `productCategories.list()` (access from the session; `requireApiCompany` already ran). `ok` → `toProductCategoryListResponse(categories)` (new, `product-presenter.ts`): `productCategoryListResponseSchema.parse({ categories: categories.map(({ id, name }) => ({ id, name })) })`, A–Z as the use case orders them. Error `PERSISTENCE_UNAVAILABLE` → 503 `SERVICE_UNAVAILABLE`; `INVALID_STORED_DATA` → `sendOperationError` as the other routes. The repository already logs its read failure.
- Counts are read and dropped. The existing statement LEFT JOINs every assignment of the company (up to 10 per product), so its cost grows with the catalog, not with the 100 categories; it reads through the `(companyId, categoryId, productId)` index and runs once per form (first sheet open, **Reintentar**, after a save), so it is reused as is and no names-only read is added (same decision as the web fetcher).

### 5.2 Product detail with categories

- `toProductDetailResponse` adds `categories: detail.categories.map(({ id, name }) => ({ id, name }))`. Every caller gets it: `GET /api/products/:id`, `PUT /api/products/:id` (through `toSaveProductResponse`), every variant action response and the web loaders (which keep passing `categories` separately; not changed here).
- `productEditing.save` already reloads the detail with categories after a write, so the PUT response carries the stored names («Polos» for a typed «polos»). No statement is added.

### 5.3 Catalog product page

- `catalogProductRepository.find`: the category statement drops `LIMIT 1` and keeps `ORDER BY a.position` (at most 10 rows, primary-key prefix `(companyId, productId, position)`). `storedSchema` parses `categories: z.array(z.object({ id, name })).max(10)`; invalid rows → `INVALID_STORED_DATA` as today.
- `StoredCatalogProduct.categories` and `CatalogProduct.categories` replace `mainCategory`; `toCatalogProduct` copies them.
- `CatalogProductCategories({ categories })` in `app/components/catalog-categories.tsx` replaces `CatalogBreadcrumb`: `null` for an empty list; otherwise `<p data-store-part="catalog-product-categories" className="text-sm text-muted-foreground">` (the size of `ficha-producto.png`: below the 16 px description, above the 12 px breadcrumb it replaces) with one `Link to={`/?${new URLSearchParams({ categoria: id })}`}` per category, each `inline-block py-1` so its tap area is at least 24 px; the padding adds about 8 px between wrapped lines compared with the mockup's plain text, which the screenshot comparison accepts. Each item is the link followed, except the last, by `<span aria-hidden="true">&nbsp;·</span>` inside the same non-wrapping group and then a normal space, so a wrapped line never starts with a dot; names wrap inside themselves (`[overflow-wrap:anywhere]`), never truncated. Rendered between the `h1` and the price.
- `BackToCatalog` returns to `catalog-product.tsx` exactly as at `05fbfb85`, its text from `useCatalogText()("catalogCategories.backToCatalog")`.

### 5.4 Gestionar categorías

Locale text only (`productCategories.screenButton`, `productCategories.companyLimit`); `product-list.tsx` keeps the same key and link.

## 6. Domain and typing

`shared/product-categories.ts` (new, pure; moved without behavior change):

```ts
export const categoryLimits = { nameLength: 40, perProduct: 10, perCompany: 100 } as const;
export function cleanCategoryName(raw: string): string;          // trim + collapse inner whitespace
export function normalizeCategoryName(name: string): string;     // clean → NFD → strip \p{M} → lowercase
/** One chip: a stored category (`id`) or a name the save will create or reuse (`id` null). */
export type CategoryChip = Readonly<{ id: string | null; name: string }>;
export type CategoryOption = Readonly<{ kind: "existing"; id: string; name: string }> | Readonly<{ kind: "create"; name: string }>;
export type CategorySearch =
  | Readonly<{ kind: "browse"; options: readonly CategoryOption[] }>
  | Readonly<{ kind: "invalid"; reason: "TOO_LONG" }>
  | Readonly<{ kind: "assigned" }>
  | Readonly<{ kind: "options"; options: readonly CategoryOption[]; limit: boolean }>;
export function chipsOf(stored: readonly Readonly<{ id: string; name: string }>[]): readonly CategoryChip[];
export function categoriesChanged(stored: readonly Readonly<{ id: string }>[], chips: readonly CategoryChip[]): boolean;
export function categoriesToSend(stored: readonly Readonly<{ id: string }>[], chips: readonly CategoryChip[]): readonly ({ id: string } | { name: string })[] | undefined;
export function searchCategories(text: string, chips: readonly CategoryChip[], categories: readonly Readonly<{ id: string; name: string }>[]): CategorySearch;
```

- `searchCategories` today calls core's `parseCategoryName` (Result + brand). In shared it applies the same rule inline: `cleanCategoryName(text).normalize("NFC")`, empty → browse, more than 40 code points → `invalid`. Core keeps `parseCategoryName` (now built on the shared `cleanCategoryName` and `categoryLimits`) for the server.
- `normalizeCategoryName` returns `string` in shared; core's `domain/category.ts` keeps its `NormalizedCategoryName` brand with a one-line wrapper (`(name) => normalize(name) as NormalizedCategoryName`) and re-exports `categoryLimits` and `cleanCategoryName`, so its importers are untouched. Why the move: both apps must order, highlight and compare exactly the same way, and `shared/` is for what two applications consume.
- Mobile domain (`apps/mobile/src/features/products/domain/product.ts`): `CategoryId` brand and `ProductCategory = Readonly<{ id: CategoryId; name: string }>`; `Product` gains `categories: readonly ProductCategory[]`. Why: the screens need the stored list to build chips and compare changes; core's names are kept.
- Core catalog domain: `CatalogMainCategory` is renamed `CatalogProductCategory` (same shape); why: it is no longer «main».

## 7. Persistence

No change. No migration.

## 8. Contracts between applications

`shared/contracts/products.ts`, in place:

```ts
// Both apps send it. Omitted on create = none; omitted on save = untouched; present = the whole ordered list.
const categoryEntrySchema = …;                                   // unchanged
const productCategoryResponseSchema = z.object({ id: uuidSchema, name: z.string().min(1).max(categoryLimits.nameLength) });
// productDetailBaseSchema.product gains:
categories: z.array(productCategoryResponseSchema).max(categoryLimits.perProduct),
export const productCategoryListResponseSchema = z.object({ categories: z.array(productCategoryResponseSchema).max(categoryLimits.perCompany) });
export type ProductCategoryListResponse = z.infer<typeof productCategoryListResponseSchema>;
```

`categoryLimits` is imported from `@shared/product-categories`.

| Contract | Change | Installed mobile builds | New mobile builds |
| --- | --- | --- | --- |
| Detail, save and variant action responses | `product.categories` (required) | Non-strict `z.object`: the field is ignored; parsing is unchanged | Parsed and mapped into `Product.categories` |
| `GET /api/products/categories` | New: `{ categories: [{ id, name }] }`, `Cache-Control: no-store` (the `/api/products` middleware) | Never called | Called by the sheet |
| Create and save requests | Comment only | Bodies without `categories`: create = none, save = untouched | Send `categories` per [Rules](#rules) |
| List response, list query | None | — | — |
| Error responses | None: `TOO_MANY_CATEGORIES` and `CATEGORY_LIMIT_REACHED` already exist as issue reasons; `reason` is `z.string()` inside a `.loose()` schema | Never receive them (never send categories) | Mapped to the card |

| `GET /api/products/categories` outcome | HTTP | Code |
| --- | --- | --- |
| Success | 200 | — |
| No session / no company | 401 / 409 | `UNAUTHENTICATED` / `COMPANY_REQUIRED` (existing middleware) |
| Read failed | 503 | `SERVICE_UNAVAILABLE` |
| Stored row fails parsing | 500 | `INTERNAL_ERROR` (existing mapping of `INVALID_STORED_DATA`) |

## 9. Events and cross-feature integration

None. Mobile reaches categories only through `/api/products`; the catalog through `features/products/composition.ts` as today.

## 10. Mobile

| File | Change |
| --- | --- |
| `domain/product.ts` | `CategoryId`, `ProductCategory`; `Product.categories`. |
| `infrastructure/product-api.ts` | `productDetail` maps `dto.product.categories`; new `listCategories(): Promise<Result<readonly ProductCategory[], ListCategoriesError>>` (`GET /api/products/categories`, parsed with `productCategoryListResponseSchema`, allowed codes `UNAUTHENTICATED`, `COMPANY_REQUIRED`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`; `ListCategoriesError = ProductTransportFailure`). |
| `application/product-operations.ts` | `loadCategories: api.listCategories`. `CreateProductCommand` and `SaveProductCommand` gain `categories: readonly CategoryChip[]`. Create adds `categories: chips.map(…)` when non-empty; save adds `categoriesToSend(command.current.categories, command.categories)` when defined. |
| `presentation/use-category-source.ts` (new) | `{ status: "idle" \| "loading" \| "ready" \| "error"; categories; load }`; the sheet shows no options while `loading`; loads on the first `load()`, on **Reintentar** and when the screen calls `load()` after a successful save; a late answer from an earlier load is ignored (guide 6.7). Offline (`isOnline()` false) goes straight to `error` without a request. |
| `presentation/product-categories-card.tsx` (new) | Card, chips with «×» (48 pt hit area via `hitSlop`), the add link built like `volume-prices-link.tsx` (`Pressable`, `minHeight: tokens.sizing.touchTargetMinSize`, `accessibilityRole="button"`, `accessibilityLabel` «Agregar categoría», a `SymbolView` plus icon), 10-chip limit text, rejection text with `accessibilityRole="alert"`; opens the sheet; after the sheet closes with a choice or a chip is removed, focus goes to the add link (`AccessibilityInfo.setAccessibilityFocus`, as `product-form.tsx` does for its message). Props: `chips`, `onChange`, `source`, `error`, `disabled`. |
| `presentation/category-picker-sheet.tsx` (new) | `Modal` sheet modeled on `product-picker-sheet.tsx`; options are `ListRow`s (`listRowMobileMinHeight`); `searchCategories` drives options and highlight; `onSubmitEditing` picks the highlighted option; the «all assigned» state is `browse` with no options, a ready non-empty list and nothing typed; state texts in a polite live region; states of part A. |
| `presentation/category-translations.ts` (new), `presentation/translations.ts` | New keys ([12.3](#123-i18n-keys)); spread into the products translations like `photoStripTranslations`. |
| `presentation/product-form.tsx` | `ProductFormField` gains `"categories"`; new props `categories`, `setCategories`, `categorySource`; renders the card after «Inventario». |
| `presentation/product-form-state.ts` | `productErrors` maps issues with `field === "categories"` (any scope): `TOO_MANY_CATEGORIES` → `categoryProductLimit`, `CATEGORY_LIMIT_REACHED` → `categoryCompanyLimit`, anything else → `categoriesRefused`, all under `errors.categories`, never «Revisa los datos del producto». |
| `presentation/create-product-screen.tsx` | `chips` state (`[]`); dirty includes `chips.length > 0`; discard resets to `[]`; `createProduct({ …, categories: chips })`. |
| `presentation/product-management-screen.tsx` | `chips` state from `chipsOf(product.categories)` on load, save (from the response), reload and discard; dirty includes `categoriesChanged(product.categories, chips)`; `saveProduct({ …, categories: chips })`; after a successful save `categorySource.load()`. A variant action's published detail updates `product` but not the chips. |
| Test fixtures (`product-printing.test.ts`, `product-label.test.ts`, `product-editor.test.ts`, `product-print-sheet.test.tsx`, `variants-screen.test.tsx`, `product-management-screen.test.tsx`, `product-operations.test.ts`) | `categories: []` in `Product` fixtures. |

No local storage, no SQLite, no sync queue. `apps/mobile/src/features/products/presentation/catalog-screen.tsx` (the list) is not touched.

| Situation | Decision |
| --- | --- |
| Sheet opened offline | `error` without a request; **Reintentar** checks again. |
| Category list answer arrives after the sheet closed | Kept in the hook for the next open; it never changes chips. |
| Save not sent, in doubt, rejected | Existing screen flows; chips stay as typed; `errors.categories` shows the mapped text. |
| Save succeeded | Chips from the response (stored names); the source reloads so a created category appears in the sheet. |

## 11. Transactions and concurrency

No change: mobile saves go through the existing product save transaction (product `FOR UPDATE`, categories `FOR KEY SHARE`, replace in the same transaction). A categories-only save from the app writes no product row, so a web form or another phone open on the product never gets `PRODUCT_CHANGED` from it; last save wins. A repeated in-doubt save resolves a new name to the category the first attempt created.

## 12. Code organization

### 12.1 Files

| File | Change |
| --- | --- |
| `shared/product-categories.ts` (+ `product-categories.test.mjs`) | New, rules of [6](#6-domain-and-typing). |
| `shared/contracts/products.ts` (+ `products.test.mjs`) | [8](#8-contracts-between-applications). |
| `apps/core/src/features/products/domain/category.ts` | Imports and re-exports `categoryLimits`, `cleanCategoryName`; wraps `normalizeCategoryName`. |
| `apps/core/src/features/products/presentation/product-editor-model.ts` (+ test) | Categories section imported from shared and re-exported; its tests move to the shared test, the model test keeps one re-export check. |
| Core test files with typed `ProductDetailResponse` fixtures: `app/routes/product-detail.test.tsx`, `app/routes/product-detail.test.ts`, `app/routes/product-new.test.tsx`, `app/routes/product-variant-navigation.test.tsx`, `src/features/products/presentation/product-form.test.tsx`, `variant-detail.test.tsx`, `variant-detail-model.test.ts`, `product-photos-field.test.tsx`, `src/features/products/infrastructure/product-options.integration.test.ts` | `categories: []` (or the product's categories) in each fixture that the required field breaks. |
| `apps/core/src/features/products/application/get.ts`, `application/search-for-assistant.ts`, `assistants/domain/product-projection.test.ts`, `assistants/presentation/products-tools.integration.test.ts` | Comments and test titles without «main». |
| `apps/core/src/features/products/presentation/product-categories-card.tsx` (+ test), `apps/core/app/locales.test.ts` | «All assigned» state; pt-BR limit text assertion. |
| `apps/core/src/features/products/presentation/product-presenter.ts` | `categories` in the detail; `toProductCategoryListResponse`. |
| `apps/core/src/features/products/presentation/api-routes.ts` (+ integration test) | `GET /categories`. |
| `apps/core/src/features/products/domain/catalog-product.ts` (+ test), `infrastructure/catalog-products-repository.ts`, `application/catalog-products.test.ts` | `categories` instead of `mainCategory`. |
| `apps/core/app/components/catalog-categories.tsx`, `app/routes/catalog-product.tsx`, `app/routes/catalog-page.test.tsx` | Line and back link. |
| `apps/core/src/features/catalog/browse-catalog.integration.test.ts`, `src/features/catalog/presentation/variant-selection.test.ts`, `tests/e2e/public-catalog-categories.spec.ts`, `tests/e2e/public-catalog.spec.ts`, `tests/e2e/products-categories.spec.ts` | Assertions on the line and the back link. |
| `apps/core/src/features/assistants/presentation/tools/products-texts.ts` and `products-tools.test.ts` | «en el orden del producto». |
| `apps/core/app/locales.ts` | [12.3](#123-i18n-keys). |
| `apps/core/app/routes/product-list.test.tsx`, `tests/e2e/product-categories.spec.ts` | Button name. |
| `apps/mobile/src/features/products/**` | [10](#10-mobile). |

### 12.2 Capabilities exposed

- `GET /api/products/categories` for authenticated sellers of the active company.
- `shared/product-categories.ts` for both apps.
- `products.loadCategories` in mobile `composition.ts` (through `createProductOperations`; `composition.ts` itself does not change).

### 12.3 i18n keys

Core `app/locales.ts` (es / pt-BR):

| Key | es | pt-BR |
| --- | --- | --- |
| `productCategories.screenButton` (changed) | Gestionar categorías | Gerenciar categorias |
| `productCategories.companyLimit` (changed) | Llegaste al máximo de {{max}} categorías. Para crear otra, elimina alguna en Productos › Gestionar categorías. | Você chegou ao máximo de {{max}} categorias. Para criar outra, exclua alguma em Produtos › Gerenciar categorias. |
| `productCategories.allAssigned` (new) | Ya agregaste todas tus categorías. Escribe un nombre para crear otra. | Você já adicionou todas as suas categorias. Escreva um nome para criar outra. |
| `catalogCategories.backToCatalog` (new) | Volver al catálogo | Voltar ao catálogo |
| `catalogCategories.breadcrumbLabel`, `catalogCategories.breadcrumbCatalog` | removed | removed |

Mobile `category-translations.ts` (flat keys; `retry` and `close` are the common ones):

| Key | es | pt-BR |
| --- | --- | --- |
| `categoriesTitle` | Categorías | Categorias |
| `categoriesCaption` | Agrupan tus productos en el catálogo. | Agrupam seus produtos no catálogo. |
| `addCategory` | Agregar categoría | Adicionar categoria |
| `removeCategory` | Quitar {{name}} | Remover {{name}} |
| `categorySearchPlaceholder` | Buscar o crear categoría | Buscar ou criar categoria |
| `createCategoryOption` | Crear «{{name}}» | Criar «{{name}}» |
| `categoryAlreadyAssigned` | Ya está en este producto. | Já está neste produto. |
| `firstCategory` | Escribe el nombre de tu primera categoría. | Escreva o nome da sua primeira categoria. |
| `loadingCategories` | Cargando categorías… | Carregando categorias… |
| `allCategoriesAssigned` | Ya agregaste todas tus categorías. Escribe un nombre para crear otra. | Você já adicionou todas as suas categorias. Escreva um nome para criar outra. |
| `categoriesLoadError` | No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez. | Não conseguimos carregar suas categorias. Verifique sua conexão e tente novamente. |
| `categoryProductLimit` | Llegaste al máximo de {{max}} categorías. | Você chegou ao máximo de {{max}} categorias. |
| `categoryCompanyLimit` | Llegaste al máximo de {{max}} categorías. Para crear otra, elimina alguna desde la web en Productos › Gestionar categorías. | Você chegou ao máximo de {{max}} categorias. Para criar outra, exclua alguma pela web em Produtos › Gerenciar categorias. |
| `categoryNameTooLong` | Usa hasta {{max}} caracteres. | Use até {{max}} caracteres. |
| `categoriesRefused` | Revisa las categorías del producto. | Revise as categorias do produto. |

The sheet title uses `addCategory`. The «+» of **+ Agregar categoría** is an icon. No hardcoded user-facing string in any new or changed component.

## 13. Observability

No new event. `GET /api/products/categories` is covered by `http_request_completed`; a read failure is logged once by the existing category repository read. `product_saved` and `product_created` already carry `categoriesChanged`, `categoryCount` and `createdCategories`, now also for mobile saves. Logs never carry category names.

## 14. Tests

Titles by task; [n] refers to part A's acceptance criteria.

### 14.1 Shared rules, contract and API (T7)

Shared (`shared/product-categories.test.mjs`, moved from the core model test plus):
- `test("typing «pol» with «Polos» lists «Polos» first and the create option last")` [10]
- `test("typing «polos» with «Polos» offers only «Polos» and no create option")` [10]
- `test("a name already on the product answers assigned")`
- `test("categoriesToSend omits the list when the chips equal the stored ones and sends the whole list when one is a new name")` [12]

Shared contract (`shared/contracts/products.test.mjs`):
- `test("a detail response with categories parses and keeps them in order")`
- `test("the product detail object stays non-strict, so a schema without categories ignores the field")` [18]

Core integration (`api-routes.integration.test.ts`):
- `test("GET /api/products/categories answers the company's categories A–Z with id and name only")`
- `test("GET /api/products/categories never returns another company's categories")`
- `test("GET /api/products/categories without a session answers 401 and is not taken as a product id")`
- `test("GET /api/products/:id and the PUT response carry the product's categories in assignment order")` [12]
- `test("a PUT body from an installed build without categories keeps them and its response parses")` [18]
- `test("a POST with categories by name from the API creates and assigns them in order")` [9]

Core integration (same file):
- `test("repeating an in-doubt save with the same new name on the same product ends with one category assigned once")` [16]

Core unit: `test("the web card search behaves as before after moving its rules to shared")` (existing card tests stay green). `pnpm --dir apps/core typecheck` and `test:unit` pass with the fixtures updated.

### 14.2 Catalog line (T8)

Unit (`app/routes/catalog-page.test.tsx`, `domain/catalog-product.test.ts`, `products-tools.test.ts`):
- `test("the product page lists «Polos · Liquidación» under the name and above the price")` [1]
- `test("one category shows alone and no category renders no line")` [3]
- `test("each category links to the index filtered by it without search or page")` [2]
- `test("the middle dots are hidden from screen readers")`
- `test("«Volver al catálogo» goes back when the buyer came from the index and links to / otherwise")` [4]
- `test("the catalog product keeps every category in assignment order")`
- `test("the assistant product texts no longer mention a main category")`
- `test("a search item and the detail list the categories in assignment order and leave the field out without categories")` (renamed in `product-projection.test.ts`)
- `test("ver_producto lists the categories in assignment order, by identifier and by SKU")` (renamed in `products-tools.integration.test.ts`)
- `test("a wrapped categories line never starts with a middle dot")`

Integration (`browse-catalog.integration.test.ts`):
- `test("the product page reads every category in position order in the same statement count")` [1]
- `test("after renaming and deleting a category the product page shows the new name and the remaining ones")` [6]

E2E:
- `test("a buyer filters by a category, pages inside it, opens a product, sees its categories line and returns with «Volver al catálogo»")` [2, 4] (`public-catalog-categories.spec.ts`, replacing the breadcrumb test)
- `test("the seller creates a product in two new categories and the catalog shows it under both with its categories line")` [1] (`products-categories.spec.ts`, assertions only)

### 14.3 Gestionar categorías and web search state (T9)

- `test("the product list header links «Gestionar categorías» to the categories screen")` [8]
- `test("the product list header reads «Gerenciar categorias» in pt-BR")` [8]
- `test("the form's company-limit text names Productos › Gestionar categorías")` (and `locales.test.ts` asserts the new pt-BR text)
- `test("the search says every category is already on the product when nothing is left to offer, and typing offers Crear")` [20]
- E2E: `test("the seller creates, renames and deletes a category from Productos › Gestionar categorías")` (`product-categories.spec.ts`, renamed)

### 14.4 Mobile form (T10)

Infrastructure (`product-api.test.ts`):
- `test("maps the detail's categories in order")`
- `test("lists the company's categories and rejects an invalid list as INVALID_RESPONSE")`
- `test("a failed category list answers the transport failure")`
- `test("the category list response rejects more than 100 categories and a name over 40 characters")`

Application (`product-operations.test.ts`):
- `test("create sends the chips as ids and names in order and omits categories when there are none")` [9]
- `test("save omits categories when the chips equal the loaded ones")` [12]
- `test("save sends the whole list when a chip was removed or a name added")` [12]

Hook (`use-category-source.test.ts`):
- `test("loads the list once per form and not again when the sheet reopens")`
- `test("typing never sends a request")`
- `test("offline goes to the error state without a request")` [15]
- `test("a late answer from an earlier load is ignored and never changes the chips")`
- `test("reloads after a successful save so a created category appears")`

Sheet (`category-picker-sheet.test.tsx`):
- `test("the sheet highlights «Polos» for «pol» and the return key assigns it without creating «pol»")` [10]
- `test("the sheet offers «Crear «polos»» first and alone when nothing matches")` [9]
- `test("the sheet shows «Ya está en este producto.» for a name already assigned")`
- `test("the sheet shows the loading text, then the load error with Reintentar, and still offers to create")` [15]
- `test("while the list loads, typed text shows no option and return does nothing")` [21]
- `test("the sheet says every category is already on the product when nothing is left to offer")` [20]
- `test("at 100 company categories the sheet shows the limit text instead of «Crear»")` [14]
- `test("at 100 company categories a new name offers no create option and an existing one can still be chosen")` [14]
- `test("a name over 40 characters shows no option and «Usa hasta 40 caracteres.»")`

Card (`product-categories-card.test.tsx`):
- `test("after choosing an option or removing a chip, focus goes to «Agregar categoría»")`
- `test("a rejection under the chips is announced as an alert")`
- `test("at ten chips the card replaces the link with the limit text")` [14]
- `test("removing a chip names it «Quitar Polos» and marks the form as changed")` [13]
- `test("card and sheet texts render in Portuguese on a pt-BR device")` [17]

Edit screen (`product-management-screen.test.tsx`):
- `test("discarding restores the stored chips and keeping editing keeps the removal")` [13]
- `test("a successful save shows the stored names and the form is no longer changed")` [11]
- `test("a save rejected for the company limit shows the text under the chips with the chips intact")`
- `test("a save offline keeps the chips and shows the not-sent text")` [15]

Create screen (`create-product-screen.test.tsx`):
- `test("a new product saves its chips and opens its page with them")` [9]

List (`catalog-screen.test.tsx`):
- `test("the product list renders the same rows and filters as before")` [19] (existing test stays green, no change)

### 14.5 Pending manual checks

- Public product page in the five themes at 390 px and desktop: line under the name, size against the mockup, wrapping without a leading dot, «Volver al catálogo» over the photo; contrast of the muted text measured per theme (≥ 4.5:1) and recorded in the pull request; screenshots against `ficha-producto.png` and `ficha-categorias-temas.png` [5, 7].
- Web form search on a product with every company category: the «all assigned» text [20].
- Android device: the sheet with the keyboard open (field and highlighted option visible), return key, TalkBack reading chips, options, state texts and the alert under the chips, focus back on «Agregar categoría», 48 pt «×» and link, 56 pt option rows, pt-BR [9–17, 20, 21].
- A release APK built from `main` before this change, against the new core: open, edit price, save; categories kept [18].
- A mobile save in doubt (cut the network after sending), repeated: one category [16].

## 15. Limits and checks during implementation

- Verify Express ranks `GET /categories` before `GET /:productId` (register it right after `/search-readiness`).
- Verify every core caller of `toProductDetailResponse` passes a `Detail` that already has `categories` (variant actions reload with `get`).
- Verify no remaining reference to `mainCategory`, `CatalogBreadcrumb`, `breadcrumbLabel`, `breadcrumbCatalog`, «main one», «main category» or «principal» about categories (knip and `grep -rniE "main (one|category)|principal"` over `apps/core/src` and `apps/core/app`).
- Verify `knip` accepts the re-exports in `domain/category.ts` and `product-editor-model.ts`.
- The existing hardcoded catalog strings are still not migrated; only the restored back link uses a key.
- Left out: mobile management screen, mobile list categories, chip reordering.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T7 shared rules, contract and /api   ‖  T8 catalog categories line
Wave 2:  T9 Gestionar categorías (after T8)    ‖  T10 mobile form (after T7)
```

Shared files have one owner per wave: `shared/contracts/products.ts`, `shared/product-categories.ts`, `api-routes.ts`, `product-presenter.ts`, `domain/category.ts`, `product-editor-model.ts` and the nine core test files with typed detail fixtures → T7. `app/locales.ts` → T8 in wave 1 and T9 in wave 2. `catalog-categories.tsx`, `catalog-product.tsx`, `catalog-product.ts`, `catalog-products-repository.ts`, `products-texts.ts`, `get.ts`, `search-for-assistant.ts`, `product-projection.test.ts`, `products-tools.integration.test.ts`, `tests/e2e/products-categories.spec.ts` → T8. `product-categories-card.tsx` (+ test) and `locales.test.ts` → T9 (wave 2; T7 does not edit the card because the model re-exports). `apps/mobile/src/features/products/infrastructure/product-api.test.ts` → T7 (only `categories: []` in raw detail fixtures) in wave 1 and T10 in wave 2. Everything else under `apps/mobile` → T10. Nobody edits `shared/product-variants.ts`, `apps/mobile/src/features/products/presentation/catalog-screen.tsx` or the schema.

### T7. Shared category rules, product contract and category list API

**Scope:** `shared/product-categories.ts` with the moved rules and its test; core `domain/category.ts` and `product-editor-model.ts` importing them; `shared/contracts/products.ts` (`categories` in the detail, `productCategoryListResponseSchema`, comment); `toProductDetailResponse` with categories and `toProductCategoryListResponse`; `GET /api/products/categories`; `categories: []` in the raw detail fixtures of the mobile API test and in the typed detail fixtures of core tests, so both apps typecheck.
**Owns:** `shared/product-categories.ts`, `shared/product-categories.test.mjs`, `shared/contracts/products.ts`, `shared/contracts/products.test.mjs`, `apps/core/src/features/products/domain/category.ts`, `apps/core/src/features/products/presentation/product-editor-model.ts` (+ test), `apps/core/src/features/products/presentation/product-presenter.ts`, `apps/core/src/features/products/presentation/api-routes.ts`, `apps/core/src/features/products/presentation/api-routes.integration.test.ts`, `apps/mobile/src/features/products/infrastructure/product-api.test.ts` (fixtures only), and the fixtures only of `apps/core/app/routes/product-detail.test.tsx`, `app/routes/product-detail.test.ts`, `app/routes/product-new.test.tsx`, `app/routes/product-variant-navigation.test.tsx`, `src/features/products/presentation/product-form.test.tsx`, `variant-detail.test.tsx`, `variant-detail-model.test.ts`, `product-photos-field.test.tsx`, `src/features/products/infrastructure/product-options.integration.test.ts`.
**Out of scope:** any mobile source file, the catalog, locales, the web form UI (`product-form.tsx`, `product-categories-card.tsx` keep importing from the model, which re-exports).
**Acceptance criteria:**
1. `GET /api/products/categories` for a company with «Polos» and «Casacas» answers `{ categories: [{ id, name: "Casacas" }, { id, name: "Polos" }] }`; company B never sees them. [9]
2. `GET /api/products/:id` of a product in «Polos» and «Liquidación» carries both in that order; the PUT response of a categories-only save carries the stored names. [11, 12]
3. A body without `categories` from an installed build changes the price and keeps the categories; its response parses with the shared schema and with a copy of the schema without `categories`. [18]
4. The web card tests pass unchanged with the rules imported from shared; `pnpm --dir apps/core typecheck`, `lint` and `test:unit`, and `pnpm --dir apps/mobile typecheck` and `test` pass.
5. Two PUTs of the same body with the new name «polos» on one product (an in-doubt retry) leave one «polos» category assigned once. [16]
**Tests:** [14.1](#141-shared-rules-contract-and-api-t7).
**Depends on:** nothing.

### T8. Catalog categories line

**Scope:** `categories` instead of `mainCategory` in the catalog product read and types; `CatalogProductCategories` replacing `CatalogBreadcrumb`; `BackToCatalog` restored with `catalogCategories.backToCatalog`; locale keys removed and added; assistant texts without «principal»; tests and E2E updated; screenshots in the five themes.
**Owns:** `apps/core/src/features/products/domain/catalog-product.ts` (+ test), `apps/core/src/features/products/infrastructure/catalog-products-repository.ts`, `apps/core/src/features/products/application/catalog-products.test.ts`, `apps/core/app/components/catalog-categories.tsx`, `apps/core/app/routes/catalog-product.tsx`, `apps/core/app/routes/catalog-page.test.tsx`, `apps/core/src/features/catalog/browse-catalog.integration.test.ts`, `apps/core/src/features/catalog/presentation/variant-selection.test.ts`, `apps/core/src/features/assistants/presentation/tools/products-texts.ts` and `products-tools.test.ts`, `apps/core/src/features/products/application/get.ts` and `search-for-assistant.ts` (comments only), `apps/core/src/features/assistants/domain/product-projection.test.ts` and `apps/core/src/features/assistants/presentation/products-tools.integration.test.ts` (titles only), `apps/core/app/locales.ts` (wave 1), `apps/core/tests/e2e/public-catalog-categories.spec.ts`, `apps/core/tests/e2e/public-catalog.spec.ts`, `apps/core/tests/e2e/products-categories.spec.ts`.
**Out of scope:** the index row and panel, the panel list, the form card, `UnavailableProduct` and other hardcoded catalog strings.
**Acceptance criteria:**
1. A product in «Polos» and «Liquidación» shows «Polos · Liquidación» between its name and price, each a link to `/?categoria=<id>`, and «Volver al catálogo» above the photo. [1, 2]
2. One category shows without a dot; none renders no element between name and price. [3]
3. From «Liquidación» page 2, «Volver al catálogo» returns to page 2 with the same scroll; from a direct link it opens `/`. [4]
4. The product page issues the same number of statements as before.
5. Screenshots of the five themes at 390 px and desktop in the pull request match `ficha-categorias-temas.png` (a wrapped line may sit about 8 px further from the next because of the links' 24 px tap area), with the measured contrast of the line per theme (≥ 4.5:1; a theme below it is reported, not changed). [5, 7]
6. A product with three 40-character categories wraps on a 390 px phone without a line starting with « · ». [1, 7]
7. The grep of [15](#15-limits-and-checks-during-implementation) finds no «main category» left; `pnpm --dir apps/core typecheck` and `lint` pass.
**Tests:** [14.2](#142-catalog-line-t8).
**Depends on:** nothing.

### T9. Gestionar categorías and the web search «all assigned» state

**Scope:** the two changed locale texts and the new `productCategories.allAssigned` (es and pt-BR); the «all assigned» message in the web card search; the product list route test, `locales.test.ts` and the categories E2E with the new texts.
**Owns:** `apps/core/app/locales.ts` (wave 2), `apps/core/app/locales.test.ts`, `apps/core/app/routes/product-list.test.tsx`, `apps/core/tests/e2e/product-categories.spec.ts`, `apps/core/src/features/products/presentation/product-categories-card.tsx` (+ test).
**Out of scope:** the Categorías screen, its title and breadcrumb, the list column and filter.
**Acceptance criteria:**
1. The product list shows **Gestionar categorías** next to **Nuevo producto** and it opens «Productos › Categorías»; pt-BR shows «Gerenciar categorias». [8]
2. The web card's company-limit text reads «… elimina alguna en Productos › Gestionar categorías.».
3. On a product with every company category, opening the search shows «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.»; typing «Medias» offers «Crear «Medias»». [20]
4. `pnpm --dir apps/core typecheck`, `lint` and `test:unit` pass.
**Tests:** [14.3](#143-gestionar-categorías-and-web-search-state-t9).
**Depends on:** T8 (shared file `app/locales.ts` only).

### T10. Mobile categories card

**Scope:** everything in [10](#10-mobile): domain, API (`listCategories`, detail mapping), operations, source hook, card, sheet, translations, form, both screens, error mapping, fixtures.
**Owns:** `apps/mobile/src/features/products/domain/product.ts`, `infrastructure/product-api.ts` (+ test, wave 2), `application/product-operations.ts` (+ test), `presentation/use-category-source.ts` (+ `use-category-source.test.ts`), `presentation/product-categories-card.tsx` (+ test), `presentation/category-picker-sheet.tsx` (+ test), `presentation/category-translations.ts`, `presentation/translations.ts`, `presentation/product-form.tsx`, `presentation/product-form-state.ts` (+ test), `presentation/create-product-screen.tsx` (+ test), `presentation/product-management-screen.tsx` (+ test), and the `Product` fixtures of `application/product-printing.test.ts`, `domain/product-label.test.ts`, `domain/product-editor.test.ts`, `presentation/product-print-sheet.test.tsx`, `presentation/variants-screen.test.tsx`.
**Out of scope:** the mobile product list, category management in the app, the options, variants and volume price screens, `shared/` (T7).
**Acceptance criteria:**
1. A new product with «Liquidación» (existing) and «polos» (created in the sheet) is saved with both in that order and its page shows both chips. [9]
2. «pol» + return with «Polos» existing assigns «Polos»; no «pol» exists afterwards. [10]
3. On an existing product, adding «polos» when «Polos» exists and saving shows «Polos» and leaving asks nothing; editing only the price sends no `categories`. [11, 12]
4. Removing a chip and going back asks «¿Descartar cambios?»; **Descartar** keeps both stored categories. [13]
5. Ten chips show the limit text; at 100 company categories the sheet shows the company-limit text and no «Crear». [14]
6. Offline the sheet shows «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.» with **Reintentar** and still offers «Crear «Gorras»»; saving offline keeps the chips. [15]
7. A product with every company category opens the sheet on «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.»; while the list loads, typing shows no option. [20, 21]
8. A pt-BR device shows the card and sheet in Portuguese. [17]
9. `pnpm --dir apps/mobile lint`, `typecheck` and `test` pass; the product list tests are unchanged. [19]
**Tests:** [14.4](#144-mobile-form-t10).
**Depends on:** T7.

### Final verification

`scripts/ci.sh` on the integration branch; the manual checks of [14.5](#145-pending-manual-checks) with screenshots of the product page in five themes, the web button and the mobile card and sheet in the pull request. On merge this draft is promoted into `docs/products.md` (categories: mobile card and sheet, the «all assigned» search state, **Gestionar categorías**, no main category: replace the «Main category» rule row; `/api` list and detail field; remove «managed on web only», «no `/api` endpoint» and «A save from mobile never touches them» in «What a product save writes»; «breadcrumb» in the Ownership and Rename rows becomes «product page line»), `docs/public-catalog.md` (replace the «Product page breadcrumb» section with the line and the back link, the «Product page» item of the page list that links to `#product-page-breadcrumb` and names the breadcrumb, replace «in the breadcrumb the category name wraps» in the row chips paragraph, the closed-decision row «The product page shows only the main category, as a breadcrumb» and the Rules row «except the main one of a product») and `docs/assistants.md` («in the product's order» instead of «main first»), and deleted (Documentation skill).

## 17. Open items and questions

None for the founder: the four decisions close scope; everything else is routine and listed below.

## Review gate

| Round | Reviewer | Verdict | Findings | Outcome |
|---|---|---|---|---|
| 1 | UX/UI | Rejected | 1 blocker (no sheet state when every company category is already assigned), 7 suggestions | All applied: «all assigned» state in the mobile sheet and the web search [20], plus the suggestions in proportion to the four decisions. |
| 1 | Design | Rejected | 1 blocker (the required `product.categories` breaks core test fixtures with no owner), 9 suggestions | All applied: T7 owns the nine core fixture files and its acceptance includes core typecheck; suggestions applied in proportion. |
| 2 | UX/UI | Approved | 0 blockers, 2 suggestions | Applied: the 8 px wrap spacing of the links' tap area is accepted in the T8 screenshot comparison; the 14.4 test titles are grouped under the files they test. |
| 2 | Design | Approved | 0 blockers, 2 suggestions | Applied: the same 14.4 regrouping; the `docs/public-catalog.md` «Product page» item that links to the breadcrumb joins the promotion list. Noted: the repository memory about the assistants' «main first» order goes stale when T8 merges and is updated then. |

## Decided unless objected

- Mobile card position: after «Inventario», the last card of the form (web keeps it with «Fotos», which is also last on narrow widths).
- The mobile sheet follows the web search rules exactly; the keyboard's return key acts as Enter (picks the highlighted option, never creates while a match exists).
- The mobile company-limit text sends the seller to the web: «… elimina alguna desde la web en Productos › Gestionar categorías.»; the web text also names «Productos › Gestionar categorías». The screen title and breadcrumb stay «Categorías».
- The catalog line lists every category (up to 10), wraps on long names, never truncates, and a wrapped line never starts with a dot; links go to page 1 without search.
- The catalog line is 14 px, taken from `ficha-producto.png`, not the 12 px of the old breadcrumb; links have no underline until hover or focus, as in the approved mockup, and a tap area of at least 24 px; a theme whose muted text measures below 4.5:1 is reported to the founder, not changed by the task.
- A product that already has every company category shows «Ya agregaste todas tus categorías. Escribe un nombre para crear otra.» in the mobile sheet and in the web search (the web card had no text for it).
- The mobile load failure, offline included, reads «No pudimos cargar tus categorías. Revisa tu conexión e inténtalo otra vez.», the app's wording for connection failures; while the list loads, typing offers nothing.
- Mobile sizes follow the app tokens: 48 pt for the «×» and the add link (built like the «Precios por volumen» link), 56 pt option rows; focus returns to «Agregar categoría» after choosing or removing.
- «Volver al catálogo» returns exactly as it was before categories, now through a translation key whose pt-BR value only renders when the catalog gets a locale.
- The «main category» concept is removed everywhere, including the assistants' «la principal primero».
- `GET /api/products/categories` (not a new top-level path), names only, A–Z, reusing the existing list read with counts, whose cost grows with the catalog's assignments and is paid once per form.
- `product.categories` is required in the detail response schema; installed builds ignore it because response objects are non-strict.
- The search, change and limit rules move to `shared/product-categories.ts`; core's `domain/category.ts` and `product-editor-model.ts` re-export them so their importers do not change.
- T7 owns the `categories: []` updates of the nine core test files with typed detail fixtures, and its acceptance includes core typecheck, lint and unit tests.
- The mobile category list lives only in memory while the form is open; offline goes straight to the error state.
