# Product categories: product definition

**Status:** definition ready for architecture (review gate approved in round 2, 2026-12-04); the questions were decided by the review gate (see [Questions decided by the review gate](#questions-decided-by-the-review-gate)) and are confirmed by the founder in the final pull request. Today a product has no category ([Products](../products.md#model)), the public catalog only pages and searches by name ([Public catalog](../public-catalog.md#buyer)) and the AI assistants say categories do not exist ([AI assistants](../assistants.md#buscar-productos)). The approved visual proposal is [categorias-producto/README.md](categorias-producto/README.md) with its four mockups (founder, 2026-12-04). Todoist task `6j73Fq2Cp8Qm2VvV` («Categorías de producto: varias por producto y filtro en el catálogo»), 2026-12-04. The technical design is [categorias-producto-technical.md](categorias-producto-technical.md).

## Problem and situation

A clothing store with 80 products shares its catalog link in an Instagram story. A buyer writes «¿tienes polos?»; the seller can only answer «entra al link y busca "polo"», and the buyer scrolls through caps, jackets and socks or types a word that does not match how the seller named the product («polera» against «Polo oversize»). The seller cannot send «mira los polos» as one link, and cannot group a «Liquidación» of items from several types. In the panel, the seller looking for her jackets to update prices also depends on the name she typed. The AI assistant answers «¿qué categorías tengo?» with «Yoyos no tiene categorías».

## Goal

The seller groups her products into her own categories, a product can be in several, and the buyer filters the catalog by one of them from a link that keeps the filter. Hypothesis: sellers with more than 20 products create categories and share filtered links («mira los polos»); it would show in the share of companies with categories assigned to most of their offered products and in catalog visits that arrive with a category filter.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating or editing a product at the computer | Put the product in «Polos» and «Liquidación» without leaving the form | Web panel, product form, «Categorías» card |
| Seller tidying up her categories | Rename a misspelled category, delete one she no longer uses | Web panel, Productos → **Categorías** |
| Seller looking for a group of her products | See and filter her product list by category | Web panel, product list |
| Buyer who opened the store link from a story or chat | See only the polos, with a link that keeps the filter | Public catalog index (phone and desktop) |
| Buyer on a product page | Know which group the product belongs to and go back to it | Public catalog product page |
| Owner asking an AI assistant | «¿Qué categorías tengo?», «¿qué polos tengo con stock?» | MCP connector |

## First-version scope

- Flat, owner-defined categories per company, several per product.
- Create and assign from the product form (create and edit) on web; create, rename and delete from Productos → **Categorías** on web.
- Public catalog: category row with counts, «Ver todas» panel, one category at a time combined with text search and pages, reflected in the address; breadcrumb on the product page.
- Panel product list: category column and category filter.
- AI assistants: filter products by category, show each product's categories, list the store's categories, and correct every text that says Yoyos has no categories.
- Mobile app: not touched. Its product screens neither show nor change categories, and a save from mobile keeps the product's categories as they were (see [Rules](#rules)). Meeting point: a later mobile task only adds the card and the list filter over the same rules.

## Out of this version

- Subcategories or any hierarchy, and reordering categories by hand. Trigger: a store whose category list no longer fits in the «Ver todas» panel. Adding a parent later is additive.
- A category image, cover or its own catalog page. Trigger: founder request for collection pages.
- External taxonomies (Shopify, Google, MercadoLibre) and feed sync. Trigger: a marketplace or ads feed integration.
- Categories in the mobile app (product form, list filter). Trigger: sellers asking to classify from the phone.
- Assigning categories to several products at once from the list, and a «Sin categoría» option in the panel list filter (unclassified products already show «—» in the «Categorías» column). Trigger: sellers reporting that classifying an existing catalog one product at a time is slow.
- Merging two categories. Renaming to an existing name is rejected; the seller moves products and deletes the old one. Trigger: repeated requests.
- Filtering the catalog by several categories at once. Closed by the approved UI.
- Checkout, orders, prices and stock: categories never reach them.

## Flow

**Seller creates a product in two new categories (usual path)**

1. Productos → **Nuevo producto**. The «Categorías» card in the right column, under «Fotos», shows «Categorías», «Agrupan tus productos en el catálogo.» and **+ Agregar categoría**.
2. **+ Agregar categoría** opens the category search. She types «polos»; no category matches, so the only option is «Crear «polos»», highlighted. Enter or a click adds the chip «polos» to the card and closes the search.
3. She repeats with «Liquidación». The card shows the chips in the order she added them; the first one is the main category (see [Rules](#rules)).
4. **Guardar producto** (on edit, **Guardar cambios**) saves the product with its categories, all or nothing. The new categories are created in the same save.
5. The product appears in the catalog under «Todos», «polos» and «Liquidación».

**Seller assigns an existing category**

1. **+ Agregar categoría**, types «pol». The list shows the existing «Polos» (match ignoring case and accents), highlighted; «Crear «pol»» comes after the matches. Enter picks «Polos», never creates «pol».
2. Typing «polos» when «Polos» exists shows «Polos» and no «Crear» option: the duplicate cannot be created.

**Buyer filters the catalog**

1. Opens `https://rosa.yoyos.lat/`. Under the search field: «Todos 48» active, then the categories by product count.
2. Taps «Polos 12». The grid shows the 12 offered polos, the chip becomes active with a check and the address carries the category. Page 1.
3. Types «azul»: results are polos whose name contains «azul». Clearing the search keeps «Polos».
4. Opens a polo. The product page shows «Catálogo › Polos» above the name.
5. Taps «Polos» in the breadcrumb: the index filtered by Polos, page 1, no search. Or taps «Catálogo»: back to the index exactly as left (category, search, page and scroll) when she came from it, otherwise the unfiltered index.

**Alternative paths**

- Many categories (more than 7 with offered products): the row shows the top 5 and «Ver todas 14»; the panel lists all with counts; choosing one closes the panel and filters.
- A copied filtered link opened in another tab or after a reload shows the same products.
- The category of a copied link was deleted: the catalog opens unfiltered (see [Rules](#rules)).
- Seller deletes a category with products from Productos → **Categorías**: the products stay, in «Todos».

## Screens

**Product form, «Categorías» card (web, create and edit)**

- Position and style as approved: right column, under «Fotos», same card style as «Variantes»; title «Categorías», caption «Agrupan tus productos en el catálogo.», the assigned chips in assignment order and the link **+ Agregar categoría**. No label and no bordered field inside the card. Below `lg` it follows the stacked right column order.
- Empty: title, caption and **+ Agregar categoría**.
- Each chip shows the full name, wrapping inside the chip when it does not fit the card width (a 40-character name takes two lines), and an «×» whose accessible name is «Quitar Polos». Removing a chip needs no confirmation; it is part of the draft.
- **Category search** (opens from the link, anchored to it): a text field with the placeholder «Buscar o crear categoría» and the list of the company's categories not yet assigned to this product, ordered A–Z, filtered by «contains» ignoring case, accents and repeated spaces. Option order and default highlight:
  - Nothing typed: the categories A–Z, none highlighted; Enter does nothing.
  - Typed text with partial matches and no exact match («pol» with «Polos»): the matches first, the first match highlighted, then «Crear «pol»» last. Enter picks the highlighted match; creating requires choosing «Crear» explicitly (arrows or click). Reason: a seller typing the start of a name must never create a near-duplicate by pressing Enter.
  - Typed text with an exact normalized match («polos» with «Polos»): only the matches, the exact one first and highlighted; no «Crear» option.
  - Typed text with no match: «Crear «texto»» is the first and only option, highlighted (README: first option when nothing matches).
  - A typed name that matches a category already assigned to this product shows no options and «Ya está en este producto.».
  - Esc closes without changes. Choosing adds the chip at the end and closes the search.
- States of the search: no categories yet and nothing typed: «Escribe el nombre de tu primera categoría.»; loading: «Cargando categorías…»; load failure: «No pudimos cargar tus categorías.» with **Reintentar** (typing «Crear «texto»» still works, because the save resolves names); nothing matches: only «Crear «texto»».
- At 10 assigned categories the link is replaced by «Llegaste al máximo de 10 categorías.».
- At the company limit of 100 categories, «Crear «texto»» is disabled with «Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna en Productos › Categorías.» as plain text, without a link, so the form draft is never left; existing ones can still be assigned.
- A name over 40 characters cannot be created: the option reads «Usa hasta 40 caracteres.» and is disabled.
- The card is part of the form draft: it counts as a change for «¿Descartar cambios?» («Se perderán los cambios que no guardaste.», **Descartar** / **Seguir editando**) and the browser's leave warning; **Cancelar** or **Recargar producto** with **Descartar** confirmed returns the chips to the stored ones; it is disabled while the form reads «Guardando…».

**Productos → Categorías (web)**

- Reached from the product list header, a secondary button **Categorías** next to **Nuevo producto**. Breadcrumb: Productos › Categorías.
- Page title «Categorías» with the count. Main action **Nueva categoría**.
- List ordered A–Z: name and «12 productos» («1 producto», «Sin productos»), counting every product of the company in it, hidden or without active variants included. Each row has **Renombrar** and **Eliminar**; the count links to the product list filtered by that category.
- **Nueva categoría** and **Renombrar** open a dialog with the field «Nombre» and **Guardar** / **Cancelar**. Errors appear under the field with the text intact: «Escribe un nombre.», «Usa hasta 40 caracteres.», «Llegaste al máximo de 100 categorías.».
- **Nueva categoría** with a name that matches an existing category (normalized) creates nothing and is not an error: the dialog closes, the existing row is highlighted and the notice reads «Ya tenías la categoría «Polos».». The same happens when the seller repeats a create that already went through.
- **Renombrar** to another category's normalized name is rejected under the field: «Ya tienes otra categoría llamada «Polos».». A rename that only changes case or accents of the same category («polos» → «Polos») is allowed.
- Long names wrap in the row; nothing is cut.
- **Eliminar** asks «¿Eliminar la categoría «Polos»?» with «Se quitará de 12 productos. Los productos no se eliminan.» (without products: «No tiene productos.»), **Eliminar categoría** (destructive style) / **Conservar categoría**.
- States: none yet: «Todavía no tienes categorías. Créalas aquí o desde un producto.» with **Nueva categoría**; loading; load failure: «No pudimos cargar tus categorías.» with **Reintentar**. Up to 100 rows, no pages.
- Confirmations: «Categoría creada.», «Categoría renombrada.», «Categoría eliminada.».

**Product list (web panel)**

- A «Categorías» column after the name: the product's category names in assignment order separated by «, », wrapped, never cut; «—» without categories. On narrow widths it joins the row's description line.
- A «Categoría» select next to the search, inside the same search form: «Todas las categorías» (default) and the company's categories A–Z, each with its full name (the list wraps or widens; a long name is never cut in the options). Changing it reloads page 1 with the category and whatever text is in the search field at that moment, submitted or not, so the field and the list always agree. The address carries search, category and page, so a reload or back keeps them.
- No results with a category: «No hay productos en Polos.»; with search and category: «No hay productos con «casaca» en Polos.». The existing empty catalog and load error states stay.
- An address naming a category that no longer exists, or another company's category, shows the unfiltered list with «Todas las categorías» selected.

**Public catalog index (filter row)**

- As approved: the row sits between the search field and the grid, aligned with both; 32 px controls, radius 6, field border, name 14/500 and count 12 in muted foreground with tabular figures; only the active one has the accent and a check. «Todos» comes first with the count of every offered product and is the default.
- Which categories appear: only those with at least one offered product (count above 0). Ordered by count, descending; ties A–Z.
- With 7 or fewer such categories, all are shown. With more, the top 5 and «Ver todas 14» (text without border, where 14 is the number of categories with offered products). When the active category is not among the top 5, it takes the fifth place so it is always visible.
- On phones the row stays one line and scrolls sideways within itself; the active chip is scrolled into view on load. The overflow is signalled by the last visible chip being cut at the screen edge (the row has no right padding to hide it), so the buyer sees there is more and finds «Ver todas» at the end. Chips keep at least 8 px between them so a tap does not hit the neighbour. The page itself never scrolls sideways.
- Long names: a row chip shows up to 20 characters followed by «…»; the full name is in its accessible name, in a native tooltip (title) for pointer users and in the «Ver todas» panel. Reason: the row is a single line and one 40-character chip would push every other one off the screen. In the panel the name wraps to as many lines as needed with the count aligned to the first line; in the breadcrumb the category name wraps, never cut.
- A store with no category holding an offered product shows no row and no gap: the catalog looks exactly as today.
- Counts are of the whole catalog and do not change with the search text. With «Polos 12» active and «azul» typed, the grid may show 3.
- Choosing a category goes to page 1 and keeps the search text; changing the search keeps the category and goes to page 1; pages keep both. A page past the last one inside a category (an old link to «Polos» page 3 after products were hidden) goes to page 1 of the same search and category.
- **«Ver todas» panel:** as approved, 380 px from the right on desktop and a bottom sheet on phones; title «Categorías», **×** to close (also Esc and tapping outside), a search field «Buscar categoría» only above 12 categories, and every category with offered products with its count on the right, in the row's order, the active one with the accent and check. Choosing one applies it and closes the panel; focus returns to «Ver todas». Panel search without matches: «No hay categorías con «medias»».
- Empty results: category active and no search, reachable only from an old link after products were hidden: «Todavía no hay productos en Polos.» with **Ver todos los productos**. The row shows the other categories with offered products and none is active, «Todos» included, because the empty category has no chip (a store left with no category holding offered products shows no row); category and search: «No encontramos productos con "casaca" en Polos». The store-level empty state «Esta tienda todavía no tiene productos publicados» stays.
- Accessibility: the row is a navigation landmark named «Categorías» whose chips are links (choosing one changes the address); the active one carries the current-page mark (`aria-current`), not a pressed or selected state. Each chip's accessible name includes the count («Polos, 12 productos»). «Ver todas N» is a button that opens the panel, with the accessible name «Ver todas las categorías, 14». The panel rows are links with the same current-page mark.
- Every control is themed as the rest of the catalog ([Public catalog · Theme](../public-catalog.md#theme)); sizes do not change between themes.

**Public catalog product page (breadcrumb)**

- As approved: «Catálogo › Polos» in the information column above the name, caption size, muted gray; it replaces the «Volver al catálogo» link over the photo. The product name is not repeated in the breadcrumb.
- It shows only the main category; other categories do not appear on the page, and there are no category chips or buttons.
- A product without categories shows only «Catálogo».
- «Catálogo» returns to the index as the buyer left it when she came from it (today's back behavior), otherwise opens `/`. «Polos» opens the index filtered by Polos, page 1, without search.
- «Este producto ya no está disponible» keeps its **Volver al catálogo** button.

## Rules

| Aspect | Behavior |
| --- | --- |
| Ownership | Categories belong to one company. Another company's categories and products never appear in any list, filter, count, breadcrumb or assistant answer. |
| Name | Required, 1 to 40 characters after trimming surrounding spaces and collapsing repeated inner spaces. Stored as the seller typed it, with that cleanup. |
| Uniqueness | One category per normalized name in a company: case, accents and repeated spaces are ignored. «Polos», «polos», «Pólos» and «Polos  » are the same category. Creating a duplicate never creates a second category and never fails: in the form the existing one is assigned, and in **Nueva categoría** the dialog closes with «Ya tenías la categoría «Polos».». Its spelling is the first one saved. Renaming to another category's name is the only rejection. |
| Limits | Up to 10 categories per product and 100 per company. Initial values, adjustable. Reason: 10 covers type, collection and promotion with room; 100 keeps the panel and the select usable. |
| Assignment | A product has 0 to 10 categories, each once. The order is the order of assignment; a newly added one goes last. |
| Main category | The first category in the product's order. To change it, the seller removes the chips before it and adds them again; chips cannot be reordered. It is the one the breadcrumb shows. Removing it makes the next one the main category. |
| No category | Allowed and the default. A product without categories stays in «Todos», in search and everywhere else; categories never hide a product. |
| Which products count in the catalog | A category's catalog count is the number of offered products in it (active, not hidden, with an active variant, priced in the store currency; [Products · Hiding a product](../products.md#hiding-a-product)), exactly the set its filter returns. «Todos» counts every offered product. Counts are read on each page load. |
| Which products count in the panel | Every product of the company in the category, hidden or without active variants included. |
| Empty categories | A category without offered products does not appear in the catalog row or panel; it stays in the panel's **Categorías**, the form search and the product list select. |
| Filter | One category at a time. A product in X, Y and Z appears when filtering by any of them. Combined with the text search (AND) and kept across pages. |
| Address | The catalog and the panel list carry the category in the address together with the search and the page, so a copied link, a new tab, a reload or the back button show the same products. The link identifies the category, not its name: a link copied before a rename keeps working. Format to be resolved in implementation. |
| Unknown category in the address | A category that does not exist, was deleted or belongs to another company: the catalog opens the same search without category («Todos»), page 1, replacing the address, as a page past the last one does today. No explanation is shown, on purpose: the name of a deleted category is no longer known, a message about another company's category would reveal that it exists, and «Todos» active with no category highlighted shows honestly what the grid contains. The same applies to the panel product list. An existing category of this company without offered products shows its empty message. |
| Rename | Changes the name everywhere at once: form chips, list, catalog row, breadcrumb and assistant. Renaming to another existing category's normalized name is rejected. |
| Delete | Removes the category from every product in one step and deletes no product. Those products stay in «Todos» and, if they had other categories, in those; a product whose main category is deleted gets the next one as main. Shared links to it open the unfiltered catalog. |
| What a product save writes | The web form writes the categories only when the seller changed them since the form loaded, as with photos and «Ocultar producto»; otherwise the stored ones are kept. A save from mobile, which has no categories, never changes them. Writing categories never causes «PRODUCT_CHANGED». Two devices changing them: last save wins. |
| Rare concurrent cases | A category deleted or renamed in another tab while a form or dialog holds it, two tabs creating the same name at once, deleting an already deleted category: no dedicated message, flow or test. Whatever the save naturally does applies, as long as uniqueness, company isolation and the products themselves are preserved. |
| Orders, checkout, prices, stock | Categories are not copied into orders or checkouts and change nothing in prices, stock, variants, hiding, «Nueva venta», message-to-order or social publications. |
| Store appearance preview | The «Catálogo» view of «Apariencia de la tienda» shows no category row. |
| Parity | Web only for the seller in this version (closed by the task); the mobile app is not changed and keeps every product rule. |
| Languages | Every new user-facing text goes through the app's translations (i18next keys, es and pt-BR), with no hardcoded strings: the panel card, search, **Categorías** screen, dialogs, list column and select, and also every new public catalog text (the row, «Todos», «Ver todas N», the panel, its search and empty text, the empty messages, the breadcrumb and every accessible name). Counts use plural keys («1 producto» / «12 productos», «Sin productos»). Server rejections shown in the panel arrive as codes and are translated on the client; the server never sends Spanish text for them. Dialog messages are plain text, never lists. The buyer sees the catalog in the language it uses today: the brand host has no locale in its address, so the catalog renders in Spanish and the pt-BR keys are ready for when the catalog gets a locale. The existing hardcoded catalog strings («Borrar búsqueda», «Este producto ya no está disponible», **Volver al catálogo**) are not migrated by this task; the mix of translated new texts and those literal strings is known and accepted, not a regression of this task. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Product save with categories succeeds | Today's «Producto guardado correctamente.»; the card shows the stored chips with their stored names (a new «polos» that matched an existing «Polos» shows «Polos») | Continue |
| Product save rejected (validation, any field) | Today's rejection; the form keeps the chips as she left them, none created | Correct and save again |
| Product save rejected: over 10 categories or company limit reached by another device | «Llegaste al máximo de 10 categorías.» / «Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna en Productos › Categorías.» (plain text, no link) next to the card; chips intact | Remove chips |
| Product save not sent or in doubt | Today's product save outcomes ([Products · When something fails](../products.md#when-something-fails)); categories follow the product: all or nothing, and a repeated save never creates a second category | Retry or reload as today |
| Create or rename in **Categorías** succeeds | «Categoría creada.» / «Categoría renombrada.»; the list updates | — |
| Create with an existing name | The dialog closes, the existing row highlighted, «Ya tenías la categoría «Polos».» | — |
| Create or rename rejected (empty, too long, limit; rename to another category's name) | The reason under the field, the dialog open with the text intact | Correct |
| Create, rename or delete not sent | «No pudimos guardar el cambio. Revisa tu conexión.» with **Reintentar**; the dialog keeps the text | Retry; nothing changed |
| Create, rename or delete in doubt | «No sabemos si se guardó. Revisa la lista.»; the list reloads. Repeating a create ends as «Create with an existing name» when the first one went through; repeating a delete of a deleted category succeeds. This covers the same seller retrying her own in-doubt action; it is not a cross-device case and needs no dedicated cross-device test | Check the list and repeat if needed |
| Catalog index: categories or counts cannot be read | The whole page shows today's load error with **Reintentar**, never a row with wrong counts or a grid without its filter | Retry |
| Panel list: categories for the select cannot be read | Today's list load error | Retry |
| Assistant: category read fails | The products module's reading-failure text, as today | Ask again |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller (any authenticated user of the company) | Every category of her company, with counts over all her products | Create, assign, rename, delete | See or match another company's categories; the company comes from the session |
| Buyer without an account | Categories with at least one offered product, their catalog counts, and the main category of an offered product | Filter, combine with search, open filtered links | Learn the name of a category whose products are all hidden by browsing; it appears only to someone who already has its link, which shows «Todavía no hay productos en …» |
| Owner through an AI assistant | Every category of the store, as the seller | Search products by category, list categories | Create, rename, delete or assign categories |

Assistants: categories are product data covered by the existing products scope, so no new scope is added and no connection is ended. The consent screen's line «Tus productos: …» stays exactly as it is; this task does not edit the consent screen.

## AI assistants

- **Buscar productos** gains the optional input `categoria`: one category name, matched as a whole name ignoring case, accents and repeated spaces («polos» matches «Polos»), combinable with every other input. Each product in the answer adds «Categorías: Polos, Liquidación» (omitted when it has none). Empty answers repeat it among the filters applied («No hay productos con esos filtros: categoría Polos, stock bajo.»).
- An unknown category answers the store's categories so the agent can retry: «Tu tienda no tiene la categoría "Poleras". Categorías de tu tienda: Casacas, Gorras, Polos.», or «Tu tienda todavía no tiene categorías. Busca con texto.».
- A new read-only tool, **Ver categorías**, lists every category A–Z with its number of products (all products, as the panel counts) and how many are in the catalog («Polos: 14 productos, 12 en el catálogo»), or «Tu tienda todavía no tiene categorías.». The tool count goes from nine to ten.
- **Ver producto** adds the categories in the product's order, the main one first.
- Product types: the description tells the agent to use `categoria` when the store has a category for what the owner asks and the text search otherwise, with the current short-stem advice for text.
- The server instructions, the «Not supported» list and the example «¿Qué categorías tengo?» stop saying Yoyos has no categories; the example's expected answer becomes the store's categories with their counts.

## Information that is kept

- Per company: its categories, each with its name. Only the current name is kept; no rename history.
- Per product: which categories it has and in what order. Only the current assignment is kept.
- Nothing about categories is copied into orders, checkouts, labels or publications; every surface shows the current categories.
- A category is recognized by its identity, not by its name: renaming keeps assignments and shared links.
- Existing products start without categories and existing companies without any; no conversion of previous data. There are no businesses operating in production yet, so no transition is designed.

## Vocabulary

- category: a group the seller names for her products; «Categoría» / «Categorías» in the interface. Not to be confused with option values («Talla», «Color»), which describe variants.
- main category: the first category of a product; the only one its catalog product page shows. Not named in the interface.
- catalog count: offered products in a category, shown to buyers. Panel count: all the company's products in it, shown to the seller.

## Closed decisions

| Decision | Why |
| --- | --- |
| Several categories per product (founder, 2026-12-02) | A product belongs to «Polos» and «Liquidación» at once. |
| The business's own categories, no external taxonomy | Buyers only need to find; global taxonomies serve taxes and marketplace feeds. |
| A category never hides a product | An unclassified product stays in «Todos» and search. |
| Flat list, no hierarchy (approved with the visual proposal, 2026-12-04) | Enough for v1; adding a parent later is additive. |
| The approved UI of [categorias-producto/README.md](categorias-producto/README.md) | Founder approval, 2026-12-04; not changed by own criteria. |
| One category at a time in the catalog, combinable with search, in the address | Approved UI; a shared link must show the same products. |
| Mobile app not touched | The mobile app only manages the catalog link; seller categories are web-only in this version. |
| Duplicate names reuse the existing category instead of failing | The seller never ends with «Polos» and «polos». |

## Acceptance criteria

1. In a new product the seller adds «Polos» and «Liquidación» with «Crear», saves, and the product appears in the public catalog under «Todos», under «Polos 1» and under «Liquidación 1»; its product page shows «Catálogo › Polos».
2. With «Polos» existing, typing «polos» in the category search shows «Polos» and no «Crear «polos»»; typing «pólos » in **Nueva categoría** closes the dialog with «Ya tenías la categoría «Polos».» and the company still has one.
3. Typing «pol» with «Polos» existing and pressing Enter assigns «Polos»; no «pol» category is created.
4. Deleting «Liquidación», which has 8 products, after «¿Eliminar la categoría «Liquidación»?» leaves the 8 products in «Todos» and in their other categories; a product whose main category was «Liquidación» now shows its second one in the breadcrumb, or only «Catálogo».
5. The buyer filters «Polos» and goes to page 2; copying the address into another tab shows the same products on page 2 with «Polos» active, and **Siguiente**/**Anterior** keep the filter.
6. With «Polos» active, searching «casaca» returns no product outside «Polos» even though «Casacas» has a «Casaca de jean»; the message is «No encontramos productos con "casaca" en Polos».
7. A store with 14 categories with offered products shows «Todos 48», the 5 categories with most products and «Ver todas 14»; the panel lists the 14, and each chip's count equals the number of products its filter returns. A hidden product in «Polos» is not counted.
8. A category whose only product is hidden does not appear in the row; its old link shows «Todavía no hay productos en Gorras.» with **Ver todos los productos**.
9. An address with a deleted category, or with a category of another company, opens the unfiltered catalog on page 1 with the same search text and no message; an old «Polos» page 3 link with only one page left opens «Polos» page 1.
10. Choosing «Medias» (ranked 9th) in the panel shows it active in the row in the fifth place.
11. From the index filtered by «Polos» page 2 the buyer opens a polo and taps «Catálogo»: back to «Polos» page 2 with the same scroll. Tapping «Polos» instead opens «Polos» page 1.
12. A store whose products have no categories shows the catalog exactly as before: no row, no gap.
13. A product of company B in its own «Polos» never appears in company A's «Polos», counts, panel list or assistant answers (two companies in the test database).
14. Renaming «Polos» to «Polos y camisetas» keeps the filter link copied before the rename working and shows the new name in the row, the breadcrumb and the form.
15. Editing a product's price from the mobile app leaves its web categories unchanged.
16. A web form opened before another device removed «Polos» from the product saves a description change without restoring «Polos».
17. The panel product list filtered by «Casacas» with the search «jean» shows only jean products in «Casacas»; reloading keeps both; the «Categorías» column shows «Casacas, Liquidación» for a product in both.
18. The assistant answers «¿Qué categorías tengo?» with the store's categories and counts, «¿qué polos tengo con stock?» through `categoria`, and never says categories do not exist; «Poleras» answers the store's categories.

## Questions decided by the review gate

These were decided by the implement-task review gate, not by the founder, and are to be confirmed in the final pull request.

| Question | Answer | Who decided and why | Discarded |
| --- | --- | --- | --- |
| Which category is the main one the catalog breadcrumb shows when a product is in several? | The first the seller assigned (the first chip in the card). | Both reviewers (UX/UI and product): predictable, the seller controls it by the order she adds them, and the approved card needs no new control; to change it she removes and re-adds chips. | The one with most offered products (changes by itself); the one the buyer filtered by (different breadcrumb for the same product, departs from «one main category»). |
| Does the panel product list filter offer «Sin categoría»? | No. | Coordinator, after the reviewers disagreed (UX/UI yes, product no): the founder's keep-scope-simple rule (gates do not add features the task does not ask), the «—» in the «Categorías» column already shows unclassified products, and it is deferred with a trigger in [Out of this version](#out-of-this-version). | Yes, as the last option of the select. |

## Decided unless objected

- Categories are renamed and deleted in a new screen Productos → **Categorías** (button next to **Nuevo producto**), which also creates them; the form only creates and assigns.
- Limits: names of 1 to 40 characters, 10 categories per product, 100 per company (initial values).
- Catalog counts and the filter use only offered products in the store currency; hidden products and products without active variants are not counted. The panel counts every product.
- Categories without offered products are not shown in the catalog row or panel; their link shows «Todavía no hay productos en …».
- A deleted, unknown or other company's category in the address opens the unfiltered catalog (same search, page 1) with no message, on purpose; a page past the last one inside a category opens page 1 of the same category and search.
- The row shows 5 categories plus «Ver todas N» above 7, as the README says; the mockup's 3 chips are illustrative. Row and panel share one order: count descending, ties A–Z. The active category takes the fifth place when it is not in the top 5.
- Counts do not change with the search text.
- On phones the row scrolls sideways within itself on one line, with the last visible chip cut at the edge as the overflow cue; row chips cut names at 20 characters with «…», the full name stays in the accessible name and the panel.
- Category search: matches first and the first match highlighted; «Crear «texto»» is first only when nothing matches; Enter never creates while a match exists.
- Creating an existing name never fails: the form assigns the existing one and **Nueva categoría** closes with «Ya tenías la categoría «Polos».»; only renaming to another category's name is rejected; there is no merge.
- Categories chosen or created in the form are part of the draft and are created when the product is saved; nothing is created if the seller discards.
- The form writes categories only when changed since load; mobile saves never touch them; rare concurrent cases get no dedicated handling.
- The company-limit message in the form is plain text without a link, so the draft is never lost.
- Changing the panel list's category select applies the text in the search field, submitted or not.
- A product without categories shows only «Catálogo» in the breadcrumb.
- Every new text, catalog included, goes through i18n (es and pt-BR) with plural keys; panel rejections arrive as codes.
- The AI assistant gets a tenth read-only tool, **Ver categorías**, plus the `categoria` input and categories in each product; no new consent scope and the consent line text stays unchanged.
- Shared category links identify the category, so they survive a rename.
- The «Apariencia de la tienda» preview shows no category row.
