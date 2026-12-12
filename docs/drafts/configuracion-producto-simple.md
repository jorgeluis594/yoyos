# Simpler product configuration on core web: product definition

**Status:** draft with open questions, 2026-12-12. The founder approved the redesign on 2026-12-12 after comparing Shopify, Tiendanube, Wix, Square and Etsy, along with four mocks (`~/yoyos-landing-capturas/config-producto/mocks/1-sin-opciones.png`, `2-primera-opcion.png`, `3-una-variante.png`, `4-varias.png`, rendered with the app's real CSS). It changes the web product form described in [Products](../products.md) (Screens, Variant modal (web), Unsaved variant dialog (web), Photo per variant, Volume prices) and one shared rule (base values when the first option is added). Technical design: [configuracion-producto-simple-technical.md](configuracion-producto-simple-technical.md) (to be written). No Todoist task linked.

## Problem and situation

A seller is loading her new tote bag on the web at night: name, photo, price S/ 29.00, 13 units in stock. She adds «Color» with Crudo, Negro and Verde, and the page changes shape. The price and stock fields vanish from the product. A read-only «Stock» field reads «Suma del stock de las variantes activas». A «Variantes» card shows option rows, a «Variantes del producto» subsection with a counter, «Seleccionar» chips, a «Filtrar por valor» dropdown and a table whose rows each copy the 13 units, with a notice explaining why. To change Negro's price she uses the row field. To change its purchase price, SKU or volume prices she opens a modal that saves on its own, while stock stays in the table and saves with **Guardar cambios**. A new row opens a different dialog. A bulk price needs ticking chips, opening the selection bar and filling a dialog. The founder finds the form odd and complex, mostly the variants part: the same four fields (sale price, purchase price, stock, SKU) live in three places depending on whether the product has options, whether the variant is saved and whether one or several variants are being edited. The seller also has to know two save buttons.

## Goal

The seller edits price and stock in one place, the «Precio y stock» card, with the same four fields whether the product has no options, one variant open or several selected, and saves everything with one **Guardar cambios**. Hypothesis: more sellers with options finish setting per-variant stock on the web (fewer products with options whose variants all keep the same stock as the first combination), and the founder stops seeing the form as the hard part of onboarding. It would show in the share of products with options whose variants carry different stock within a week of creation.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating a product at the computer, usually right after taking its photos | Type price and stock once, add sizes or colors, and set each combination's stock without learning a second editor | Core web, `/products/new` |
| Seller correcting a product (a new price for XL, stock after a restock, a photo for Negro) | Find the variant, change one field, save | Core web, `/products/:productId` |

Mobile keeps its screens. It only follows the shared rule for base values when the first option is added (see [Rules](#rules)), because that rule lives in the editor rules web and mobile share.

## First-version scope

- One card titled «Precio y stock» on the create and product pages of core web. It replaces the «Variantes» card, the read-only «Stock» field («Suma del stock de las variantes activas») and the «Precio y variante» section. The rest of the page does not change: the panel, «Datos del producto» (name and description), «Ocultar producto», «Fotos», «Categorías» and the footer.
- Product without options: the four fields and the volume prices link directly in the card.
- Product with options: an option row per option with **Editar** (the existing option editor), a list of variants and one panel that edits whatever is selected (all, one, or the ticked ones).
- The variant photo is chosen in the panel, reusing the existing chooser.
- One save. Everything, variant status and deletion included, stays pending until **Guardar cambios**.
- Removed from web: the variant modal, the unsaved variant dialog, the «Seleccionar» chips, «Filtrar por valor», the selection bar and its bulk dialogs (**Editar precio**, **Editar stock**, **Editar precio de compra**, **Elegir foto** from the bar), and the copied-stock notice.
- The variant QR is hidden in the web form and editor. Web label printing stays, reached from the panel (see [Screens](#screens)).
- The new rule for base values when the first option is added, on web and mobile, since it is shared.

## Out of this version

- Mobile screens: unchanged (inline variant editor, «Variantes» screen, print sheet, QR). Mobile changes only by following the shared base-values rule. Trigger: a mobile redesign task.
- Deprecating the QR: the QR data, mobile printing and [message-to-order](../message-to-order.md) are untouched. Trigger: the QR deprecation task.
- Choosing which option groups the list, or collapsing groups (see question 1). Trigger: sellers with many combinations asking for it.
- Bulk deactivation, bulk deletion and bulk volume prices. Trigger: sellers asking for them; until then each variant is deactivated, deleted or given volume prices on its own.
- Removing every option of a saved product in one step: it still requires deleting variants one by one under the deletion conditions.
- Rare cases that keep today's handling and get no new design: a variant or product deleted from another device while the form is open, a session that expires before saving, and pending edits lost on a browser reload (the browser's own leave warning stays).

## Flow

Creating a product with colors (mock 1, then mock 2):

1. The seller opens **Nuevo producto**, types the name, adds a photo and, in «Precio y stock», types **Precio de venta** S/ 29.00, **Precio de compra** S/ 9.00, **Stock** 13 and **SKU** URB-TOTE.
2. She clicks **Agregar opciones como talla o color**, the option editor opens inside the card, she types «Color» with Crudo, Negro and Verde, and presses **Listo**.
3. The card shows the option row «Color: Crudo, Negro, Verde» with **Editar**, and the list: Crudo S/ 29.00 · 13 en stock with SKU URB-TOTE; Negro S/ 29.00 · Agotado; Verde S/ 29.00 · Agotado, all marked «Nueva». The panel edits all three («Todas las variantes»).
4. She clicks Negro and types **Stock** 8, then clicks Verde and types 3. «Stock total» reads 24.
5. She ticks Negro and Verde, types **Precio de venta** 32.00. Under the field: «Reemplaza S/ 29.00 en Negro y Verde.» with **Deshacer**; both rows show ~~S/ 29.00~~ **S/ 32.00**.
6. **Guardar cambios** creates the product with its three variants and opens its page, as today.

Editing a saved product (mock 3, mock 4):

1. The seller opens the product; nothing is ticked and no row is open, so the panel edits every variant.
2. She clicks Negro: the panel shows Negro alone with its photo, the four fields, the volume prices link, **Imprimir etiqueta**, **Desactivar variante** and **Eliminar variante**.
3. She changes what she needs across any number of variants, all pending, and presses **Guardar cambios** once.

Alternative paths:

- Rejected save: nothing is saved, the form stays as typed, the failing rows are marked and the first one opens in the panel with the field marked (see [When something fails](#when-something-fails)).
- Leaving with pending edits: «¿Descartar cambios?» as today.
- Removing the only option of an unsaved product: «¿Quitar las opciones?» as today; confirming restores the card's four fields and volume prices as they were before adding options.

## Screens

### «Precio y stock» card, product without options (mock 1)

- Header: the title «Precio y stock» on the left and the link **Agregar opciones como talla o color** on the right. When the header is too narrow, the link wraps under the title, aligned left.
- Body: **Precio de venta (PEN) \*** and **Precio de compra (PEN)** on one row, the [volume prices link](../products.md#the-link) under **Precio de venta**, then **Stock** and **SKU**. Two columns from 576 px wide, one column below that.
- The word «variante» appears nowhere on this screen, help texts and errors included.
- The link opens the option editor inside the card, above the fields. While it is open the fields stay visible and editable, and **Guardar cambios** is disabled with today's text «Pulsa «Listo» para aplicar la opción o «Eliminar» para descartarla antes de guardar el producto.».
- Errors appear under their field with the typed text intact, using today's texts (see [Products · Mobile inline variant editor](../products.md#mobile-inline-variant-editor) for the field texts).

### «Precio y stock» card, product with options (mocks 2, 3 and 4)

The card is built from top to bottom as follows:

1. **Header:** «Precio y stock» and the link **Agregar otra opción**. At 3 options the link is replaced by «Llegaste al máximo de 3 opciones.».
2. **Option rows:** one per option, in saved order: the option name in bold, its values as text badges in order, and **Editar**, which opens today's option editor in place of that row (values with drag handle and trash icon, **Eliminar**, **Listo**, the over-100 explanation, and the value existing variants receive for a new option on a saved product). Options are reordered by their handle as today. While any option editor is open, the list rows cannot be opened or ticked, and **Guardar cambios** is disabled with today's «Pulsa «Listo» en la opción…» text.
3. **Split area**, separated from the option rows by a single divider: the list on the left (about 20 rem), the panel on the right, with a vertical rule between them.

**List (left):**

- **Head row:** a checkbox and «Todas las variantes · 3» (the count of selectable variants). With some ticked, the checkbox shows a dash and the text reads «2 seleccionadas»; with all ticked, a check and «Todas las variantes · 3».
- **Variant row:** checkbox; the [chosen photo thumbnail](../products.md#row-thumbnails) (a dashed square without one; no thumbnails when the product has no photos); the combination («M / Negro») on the first line; on the second line, sale price and stock as «S/ 29.00 · 13 en stock» / «S/ 29.00 · Agotado». A row whose price or stock differs from the saved value shows the saved value struck through next to the new one, in bold («~~S/ 29.00~~ **S/ 32.00** · 8 en stock»). A new product has no saved values, so its rows never show struck values. The open row and the ticked rows have the accent background.
- **Marks** are text badges after the combination, never color alone: «Nueva», «Desactivada», «Se desactivará», «Se activará», «Se quitará», «Se eliminará».
- **«Stock total»** closes the list and sums the active variants, counting pending values and leaving out «Se desactivará», «Se quitará» and «Se eliminará» rows. It shows «—» while any of them holds an invalid stock.
- **Uncreated combinations** (saved product only), under «Stock total», keep today's behavior: «1 combinación sin crear: S / Azul» with **Agregar**, or «12 combinaciones sin crear» with **Ver** (50 at a time), each with **Agregar**, disabled at 100 variants. **Agregar** adds the row at the end of the list marked «Nueva», with the prices of the first variant that shares its other values (today's rule), stock 0 and no SKU, and opens it in the panel so the seller can type its stock.
- Rows keep the saved order; new rows of a saved product stay together at the end until saved. There is no counter line («6 de 100 variantes»); the 100 limit is explained by the option editor and **Agregar**, as today.

**Panel (right)**: one panel whose content depends on the selection:

| Selection | How it is reached | Panel title | What the panel shows |
| --- | --- | --- | --- |
| All | On loading the page; after adding the first option; ticking the head checkbox; unticking the last ticked row; clicking the open row again | «Todas las variantes», with «Lo que escribas aquí se aplica a las 3.» | **Foto**, the four fields (SKU disabled with «Uno por variante»), no volume prices link, no variant actions |
| One variant | Clicking a row anywhere except its checkbox. This clears any ticks | The combination («Negro»), with «Desactivada» as text when inactive | **Foto**, the four fields, the volume prices link under **Precio de venta**, then a divider and the actions: **Imprimir etiqueta** (saved variants only), **Desactivar variante** / **Activar variante** (saved variants only) and **Eliminar variante**, or **Quitar variante** for a «Nueva» row |
| Ticked | Ticking one or more row checkboxes. This closes the open row | The ticked combinations joined: «Negro y Verde», «S / Rojo, M / Rojo y L / Rojo»; from 4 on, «4 variantes» | Like «All», with «Lo que escribas aquí se aplica a las 2.» |

What «All» covers: every active variant not marked «Se quitará», «Se eliminará» or «Se desactivará». Inactive variants are never edited through «All» or through ticks.

**Fields with several variants (All or Ticked):**

- A field whose value is the same in every selected variant shows that value. A field whose values differ is empty with the placeholder «Varios», and under it the current values: «13 en Crudo · 0 en Negro · 0 en Verde», «S/ 29.00 en Negro · S/ 31.00 en Verde». From 4 variants on, the values are grouped: «S/ 29.00 en 4 · S/ 31.00 en 2», with at most three groups followed by «y otros valores».
- Only the fields the seller types into change; the others keep each variant's own value. Typing a value applies it to every selected variant at once. When the variants had different values, a note under the field reads «Reemplaza S/ 29.00 en Negro y S/ 31.00 en Verde.» (from 4 variants on, «Reemplaza S/ 29.00 en 4 y S/ 31.00 en 2.») with **Deshacer**, which gives each variant back the value it had before the panel changed it. Each affected row shows the struck value.
- Emptying a field you typed into applies nothing, like **Deshacer**. To clear one variant's purchase price, open that variant.
- **Stock** stays editable: each selected variant gets the count typed. **SKU** is disabled with «Uno por variante». There is no volume prices link, and no deactivate, delete or print.
- A typed sale price that is not above the first volume price of any selected variant marks that row and shows today's text under the field: «Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.». **Guardar cambios** then stops as it does today.

**Photo row** (all three selections): «Foto», a 48 px thumbnail, and **Elegir foto** (no photo) or **Cambiar foto** with **Quitar** (with a photo). Both open today's chooser for the selected variants («Para Negro», «Para 2 variantes»), and **Quitar** sets no photo for all of them. With several variants, the thumbnail shows the shared photo when they all share one, and a note says how they stand: «La misma para las 2.» (same photo or all without one), «Crudo ya tiene una; las otras 2 no.» (from 4 variants on, «3 ya tienen una; las otras 2 no.»), or «Tienen fotos distintas.». A product without photos shows **Elegir foto**, which opens the chooser's existing empty state. An inactive variant shows its photo without **Elegir foto**, with «Actívala para cambiar su foto.» ([Photo per variant](../products.md#chosen-photo-rules) is unchanged).

**Inactive variants:**

- The row stays in its saved place, with its text in the muted color, the mark «Desactivada» and its checkbox disabled. The row's accessible name adds «, desactivada».
- Clicking it opens it alone. The panel shows «Desactivada: no se vende ni aparece en tu tienda.», every field editable (as today), its photo read-only, **Imprimir etiqueta**, **Activar variante** and **Eliminar variante** or its blocking reason.
- The head count, «All» and «Stock total» leave inactive variants out.

**Variant actions in the panel (one variant open):**

- **Desactivar variante** marks the row «Se desactivará» and the button becomes **Deshacer**. When the variant has stock, the panel says «Todavía tiene 13 unidades en stock.» without blocking. **Activar variante** marks «Se activará» in the same way. There is no confirmation dialog: the mark and **Deshacer** replace it, and nothing happens until the save. The last active variant can be deactivated, as today.
- **Eliminar variante** checks the deletion conditions on the saved values when clicked. If the variant can be deleted, the row is marked «Se eliminará», struck through with an inline **Deshacer**, and the panel returns to «All». Otherwise the button is replaced by the first reason, with today's texts: «Tiene pedidos, por eso no se puede eliminar. Puedes desactivarla.», «Tiene 13 unidades en stock, por eso no se puede eliminar. Puedes desactivarla.», «Es la única variante del producto, por eso no se puede eliminar.». The text «Guarda o descarta los cambios del producto para eliminar esta variante.» disappears, because nothing saves on its own any more.
- **Quitar variante** (on a «Nueva» row) marks it «Se quitará» with **Deshacer**, and the panel returns to «All».
- Rows marked «Se quitará» or «Se eliminará» (by themselves, their value or their option) cannot be opened or ticked; their **Deshacer** is in the row.
- **Imprimir etiqueta** prints the saved variant's label through the browser print dialog: the same 50 × 30 mm label with product name, combination, SKU and QR, and the same «El contenido no cabe completo en esta etiqueta.» refusal. It prints the saved values, and while the variant has pending edits the panel says under the button «La etiqueta usa los datos guardados.». A «Nueva» row has no **Imprimir etiqueta** («Nueva» variants have no QR until saved). A product without options still has no web label.

**Removing every option of a saved product:** the option editor's **Eliminar** on an option with several values says why it cannot be removed and what to do: «Para eliminar «Color», deja un solo valor. Elimina una por una las variantes de los otros valores: solo se puede eliminar una variante sin pedidos ni stock.». The last option of a saved product keeps today's rule (the remaining variant must be active: «Activa la variante antes de eliminar la última opción.»).

**Narrow screens (below 576 px, down to 390 px):** the split area becomes one column without horizontal scroll. With «All» or «Ticked», the panel sits under «Stock total» and the uncreated combinations. With one variant open, the panel sits right under that row, the way the mobile app expands a row, and clicking another row moves it there. The four fields stack in one column. Rows, checkboxes and **Editar** keep at least 44 px of click height at this width.

**Keyboard and screen readers:** each row has a separate checkbox («Seleccionar Negro») and a button for the rest of the row («Editar Negro, foto 1 de 3, S/ 29.00, Agotado»), which is pressed with Enter or Space. Opening a row does not move focus. The panel title is a live region that announces «Editando Negro» / «Editando 2 variantes» / «Editando todas las variantes» once per change. Pressing **Deshacer** returns focus to its field.

**Removed from the web form:** the «Variantes» title, «Variantes del producto» and its counter line, «Seleccionar» with its chips and **Todas**, **Filtrar por valor**, the selection bar, the bulk dialogs, the copied-stock notice, the inactive-source notice (rows copied from an inactive variant are «Nueva» rows like any other), the variant modal with its QR, «Guardar variante» and confirmations, and the unsaved variant dialog. The volume prices view inside those dialogs goes away; the volume prices link always opens the side panel described in [Products · «Precios por volumen» panel](../products.md#precios-por-volumen-panel), over the product form.

### Page footer and save

- **Guardar cambios** (create: today's label) saves the whole page, all or nothing: name, description, photos, categories, visibility, options and values, prices, stock, SKU, volume prices, chosen photos, status changes, removals and deletions.
- It sends only what changed since load, as today: a field not edited in a variant is not sent, so a sale that took stock meanwhile is not overwritten by a price edit.
- While saving, the button reads «Guardando…» and the card is disabled.
- «¿Descartar cambios?» counts every pending edit in the card, marks and status changes included.

### Old address

`/products/:productId/variants/:variantId` redirects to the product page and opens nothing, as it does today. A product of another company behaves as non-existent. It no longer serves as the endpoint for any web action.

## Rules

| Aspect | Rule |
| --- | --- |
| One place for price and stock | Sale price, purchase price, stock, SKU and volume prices are edited only in the «Precio y stock» card on web: in the card itself for a product without options, in its panel for a product with options. No other web screen edits them. |
| What the panel edits | All (nothing ticked or every row ticked, no row open), one variant (row clicked) or the ticked ones. Clicking a row clears the ticks; ticking closes the open row. |
| Only touched fields change | In «All» and «Ticked», a field changes the selected variants only once the seller types in it; untouched fields keep each variant's value. **Deshacer** under a field gives each variant back its value from before that panel edit. |
| Several variants | SKU disabled («Uno por variante»), no volume prices, no deactivate, delete or print. Stock and photo apply to each selected variant. |
| Inactive variants | Never ticked and never covered by «All»; edited only by opening them alone. Their photo is changed after activating them, as today. |
| Pending until save | Every edit in the card is pending until **Guardar cambios**: fields, photos, status («Se desactivará», «Se activará»), removals («Se quitará») and deletions («Se eliminará»). Nothing in the card saves on its own. |
| Deletion conditions | Unchanged: no orders, stock 0, not the only variant. They are checked on the saved values when **Eliminar variante** is clicked, and again by core on save. Deleting every value of an option, or every option of a saved product, still means deleting each variant under these conditions. |
| Base values when the first option is added | Also on a product not saved yet: the first combination (the one with the first value) keeps the sale price, volume prices, purchase price, stock and SKU typed before. The other combinations copy the sale price, volume prices and purchase price, and start with stock 0 and no SKU. Example: S/ 29.00, purchase S/ 9.00, stock 13, SKU URB-TOTE, then «Color: Crudo, Negro, Verde» gives Crudo S/ 29.00 · 13 · URB-TOTE, Negro S/ 29.00 · 0 · no SKU, Verde S/ 29.00 · 0 · no SKU. «Stock total» stays 13. On a saved product this was already true: the existing variant receives the first value and keeps everything. |
| Later options and values | Combinations created by adding a second option or a value copy prices and volume prices as today (from the variant they come from, or from the first one that shares their other values), and always start with stock 0 and no SKU, in a new product too. There is no copied-stock notice. |
| Shared with mobile | The base-values rule lives in the editor rules shared with mobile, so mobile follows it: generated combinations no longer copy the typed stock, and mobile's copied-stock notice goes away. Nothing else on mobile changes. |
| Removing the only option before saving | Unchanged: «¿Quitar las opciones?»; confirming restores the four fields and volume prices as they were before adding options. |
| QR on web | Not shown in the product form or anywhere in the variant panel. Labels printed from the web still carry the QR. |
| Labels on web | **Imprimir etiqueta** with one saved variant open; it prints the saved values. No web label for products without options or for «Nueva» rows. |
| Grouping | The list is flat, in saved order, until question 1 is answered. |
| Unchanged rules | Limits (3 options, 30 values, 100 variants), SKU uniqueness, price precision, volume price validation, deletion and deactivation conditions, [Photo per variant](../products.md#photo-per-variant), concurrency (`PRODUCT_CHANGED` for structural changes, last write wins for the rest), and what orders copy. |

## When something fails

**Guardar cambios** is the only action with effect in the card. **Imprimir etiqueta** prints only from the browser and saves nothing.

| Situation | What the seller sees | What she can do |
| --- | --- | --- |
| Save succeeds | Today's «Producto guardado correctamente.»; the card shows the saved values with no struck values or marks; deleted and removed rows are gone; «Se desactivará» rows read «Desactivada» | Keep editing |
| Known rejection (SKU in use, invalid price or stock, price not above a volume price, a variant that now has orders or stock, a chosen photo no longer in the product) | Nothing is saved. The form stays as typed. Today's summary appears at the top of the form. Each failing row shows «Revisa esta variante.» under its line, in the error color, with an icon. The first failing variant opens in the panel with each field's text under it (today's texts), and focus moves to its first marked field. A rejected deletion uses today's text: «No se puede eliminar lo marcado: alguna variante ahora tiene pedidos o stock. Deshaz la eliminación y vuelve a guardar.». A product without options shows the error under the field | Correct and save again |
| Not sent (offline) | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.» with the form intact | Save again |
| In doubt | Today's texts, never presented as success: on create, «No se pudo confirmar si se creó este producto…»; on save, **Recargar producto** | Reload the product before repeating; a retry on create reuses the product id |
| Product changed (`PRODUCT_CHANGED`) | Today's text with **Recargar producto**, form intact | Reload (asks «¿Descartar cambios?») |
| Label does not fit | «El contenido no cabe completo en esta etiqueta.»; nothing prints | Shorten the SKU or name, save, print again |

While a save is in flight, the card is disabled and no second save can start. Leaving midway asks «¿Descartar cambios?». After a browser reload, pending edits are lost, as today.

## Information that is kept

Nothing new is stored. Pending edits, the selection, the open row and the panel notes («Reemplaza…») live only in the open form and are discarded with it. Status changes and deletions, now pending, are saved by the product save instead of their own actions. What orders copy is unchanged.

## Vocabulary

- **Precio y stock:** the card that holds price, stock, SKU, volume prices and, with options, the options, the variant list and the panel.
- **Opción / valor / variante / combinación:** unchanged from [Products](../products.md#model). «Variante» appears only once the product has options.
- **Panel:** the right side of the card, which edits the current selection. It has no visible name for the seller; its title is the selection («Todas las variantes», «Negro», «Negro y Verde»).
- **«Varios»:** placeholder of a field whose values differ across the selected variants.
- **Marks** («Nueva», «Desactivada», «Se desactivará», «Se activará», «Se quitará», «Se eliminará»): text badges for state and unsaved changes, not statuses. Statuses stay active and inactive.
- **Eliminar / quitar:** unchanged. Both now always wait for **Guardar cambios**, with **Deshacer** until then.

## Closed decisions

| Decision | Why |
| --- | --- |
| One «Precio y stock» card replaces «Variantes», the read-only product «Stock» and «Precio y variante» | The four fields lived in three places; the founder approved the comparison with Shopify, Tiendanube, Wix, Square and Etsy (2026-12-12) |
| One panel edits all, one or the ticked variants, changing only touched fields | One editor for one or many; «Varios» and «Reemplaza… Deshacer» show what typing will overwrite |
| One save: variant modal, unsaved variant dialog, chips, filter, selection bar and bulk dialogs removed | Two save buttons and pending versus instant edits confused the seller |
| Status and deletion become pending marks with **Deshacer**, without confirmation dialogs | Consequence of one save; **Deshacer** covers mistakes until saving, as for values and options today |
| QR hidden on web; label printing kept as **Imprimir etiqueta** in the variant panel | The QR will be deprecated; printing a label is still a seller need on web |
| First combination keeps stock and SKU; others start at stock 0 without SKU | Copying 13 units to every color invented stock the seller does not have |
| No bulk deactivate, delete or volume prices | Rare and per-variant by nature; keeps the panel simple |
| Removing every option of a saved product still goes variant by variant, and the message says why | Deletion conditions protect order history and counted stock |
| Mobile screens unchanged | Scope is core web; mobile only follows the shared base-values rule |

## Acceptance criteria

1. New product, no options: the seller types S/ 29.00, S/ 9.00, 13 and URB-TOTE in «Precio y stock» and saves. The product is created with those values, and the page never shows the word «variante».
2. Same form, she adds «Color: Crudo, Negro, Verde» and presses **Listo**. The list shows Crudo S/ 29.00 · 13 en stock, Negro S/ 29.00 · Agotado and Verde S/ 29.00 · Agotado, all «Nueva»; Crudo keeps SKU URB-TOTE, the others have none. «Stock total» reads 13. No notice about copied stock appears.
3. On mobile, adding the first option to an unsaved product with stock 13 gives 13 to the first combination and 0 to the others, with no copied-stock notice.
4. Saved product with Crudo 13, Negro 0, Verde 0, nothing ticked: the panel reads «Todas las variantes» and «Lo que escribas aquí se aplica a las 3.». **Stock** shows «Varios» with «13 en Crudo · 0 en Negro · 0 en Verde», and **SKU** is disabled with «Uno por variante».
5. In that state, the seller types only purchase price 10.00. Every active variant gets 10.00; sale prices, stock and SKUs stay as they were, and only purchase prices are sent on save.
6. Negro S/ 29.00 and Verde S/ 31.00 ticked: the panel reads «Negro y Verde», and **Precio de venta** shows «Varios». She types 32.00: the field shows «Reemplaza S/ 29.00 en Negro y S/ 31.00 en Verde.» with **Deshacer**, and the rows show ~~S/ 29.00~~ **S/ 32.00** and ~~S/ 31.00~~ **S/ 32.00**. **Deshacer** returns both to 29.00 and 31.00 with no struck values.
7. Negro and Verde ticked, stock typed 5: both rows read 5 en stock and «Stock total» updates; Crudo is unchanged.
8. Clicking Negro while Negro and Verde are ticked: the ticks clear and the panel shows Negro alone, with the volume prices link, **Imprimir etiqueta**, **Desactivar variante** and **Eliminar variante**.
9. A variant with an order: **Eliminar variante** is replaced by «Tiene pedidos, por eso no se puede eliminar. Puedes desactivarla.». **Desactivar variante** marks it «Se desactivará» with **Deshacer**; it leaves «Stock total» and cannot be ticked; after **Guardar cambios** it reads «Desactivada».
10. A deletable Verde (no orders, stock 0): **Eliminar variante** marks it «Se eliminará», struck through with **Deshacer**, and the panel returns to «Todas las variantes». The variant is deleted only when **Guardar cambios** succeeds.
11. An inactive variant: its checkbox is disabled and «Todas las variantes · N» does not count it. Clicking it opens it alone with its fields editable and **Activar variante**.
12. Ticking Negro and Verde, **Elegir foto**, choosing photo 2 and applying: both rows show photo 2, and the panel says «La misma para las 2.». Nothing is saved until **Guardar cambios**.
13. Negro has a volume price of S/ 8.00 from 10 units. With Negro and Crudo ticked, typing sale price 7.00 marks Negro with «Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.», and **Guardar cambios** sends nothing.
14. A save rejected because Verde's SKU is in use by another product: nothing is saved, Verde shows «Revisa esta variante.», Verde opens in the panel with «Este SKU ya lo usa otra variante.» under **SKU** and focus there, and every other pending edit is intact.
15. A save sent without connection shows «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.» with every pending edit intact.
16. A saved product with «Color: Crudo, Negro, Verde», all with orders: **Eliminar** on «Color» shows «Para eliminar «Color», deja un solo valor. Elimina una por una las variantes de los otros valores: solo se puede eliminar una variante sin pedidos ni stock.».
17. At 390 px wide: no horizontal scroll; clicking Negro shows its panel right under the Negro row; with nothing open the panel sits under «Stock total».
18. With Negro's price changed but not saved, **Imprimir etiqueta** prints the saved price and SKU, and the panel says «La etiqueta usa los datos guardados.».
19. Opening `/products/:productId/variants/:variantId` lands on the product page with nothing open. The QR of a variant appears nowhere on the web product page.
20. With pending edits in the card, **Cancelar** or leaving asks «¿Descartar cambios?»; **Descartar** drops every pending mark and value.

## Open items and questions

Questions (answer with the option number):

1. With two or more options, is the variant list grouped by the first option? (The removed value chips selected "every Rojo" in one step.)
   (1) Group by the first option. Recommended: each value of the first option becomes a header row with its own checkbox, which ticks that group's active variants, and its stock subtotal. Selecting every «S» stays one click, the list reads well at 12–30 variants, and there is no group-by selector or collapse. "Every Rojo" is one click only when «Color» is the first option; the seller chooses that by reordering options, which also changes the combination text to «Rojo / S».
   (2) Flat list, as in the mocks. Simplest; selecting every Rojo means ticking each Rojo row (3 clicks with S, M, L; 10 with ten sizes).
   (3) Group by an option the seller picks («Agrupar por: Talla / Color»). Covers both cases, but adds a selector and a remembered preference.

Decided unless objected:

- Status changes and deletions become pending marks («Se desactivará», «Se activará», «Se eliminará») with **Deshacer** instead of confirmation dialogs and instant saves; the stock warning on deactivation stays as text.
- Web label printing is **Imprimir etiqueta** in the panel of one saved variant, prints the saved values and says so when edits are pending; no QR is shown.
- On page load and after adding the first option, nothing is ticked and the panel edits all active variants. Mock 2 shows every row ticked instead; both states edit the same variants, and starting unticked avoids a first click that only clears ticks.
- Inactive variants stay in their saved place, muted, marked «Desactivada», cannot be ticked, are left out of «All» and «Stock total», and open alone with fields editable and their photo read-only.
- Below 576 px the card is one column: the one-variant panel opens under its row, and the all/ticked panel sits under the list.
- Uncreated combinations stay under «Stock total» with today's texts. **Agregar** adds a «Nueva» row with copied prices, stock 0 and no SKU, and opens it.
- The «6 de 100 variantes» counter goes away; the limit is still explained by the option editor and **Agregar**.
- With 4 or more variants selected, «Varios» values and «Reemplaza…» are grouped by value («S/ 29.00 en 4 y S/ 31.00 en 2»), and the panel title reads «4 variantes».
- Emptying a field in «All» or «Ticked» applies nothing; clearing one variant's purchase price is done with that variant open.
- Rows show the saved value struck through whenever price or stock differs from it, whichever panel mode made the change.
- After a rejected save, each failing row says «Revisa esta variante.» and the first one opens in the panel with focus on its field.
- The option editor message for an option with several values on a saved product explains the deletion conditions.
- `/products/:productId/variants/:variantId` keeps redirecting to the product page and serves no actions.
- Mobile follows the shared base-values rule (first combination keeps stock and SKU, others stock 0) and loses its copied-stock notice; its screens do not change.
