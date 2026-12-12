# Simpler product configuration on core web: product definition

**Status:** definition ready to implement (2026-12-12), approved by the review gate in round 2; the founder confirms the gate's answers in the final pull request. The founder approved the redesign on 2026-12-12 after comparing Shopify, Tiendanube, Wix, Square and Etsy, along with four mocks (`~/yoyos-landing-capturas/config-producto/mocks/1-sin-opciones.png`, `2-primera-opcion.png`, `3-una-variante.png`, `4-varias.png`, rendered with the app's real CSS). It changes the web product form described in [Products](../products.md) (Screens, Variant modal (web), Unsaved variant dialog (web), Photo per variant, Volume prices) and one shared rule (base values when the first option is added). Technical design: [configuracion-producto-simple-technical.md](configuracion-producto-simple-technical.md) (to be written). No Todoist task linked.

## Problem and situation

A seller is loading her new tote bag on the web at night: name, photo, price S/ 29.00, 13 units in stock. She adds «Color» with Crudo, Negro and Verde, and the page changes shape. The price and stock fields vanish from the product. A read-only «Stock» field reads «Suma del stock de las variantes activas». A «Variantes» card shows option rows, a «Variantes del producto» subsection with a counter, «Seleccionar» chips, a «Filtrar por valor» dropdown and a table whose rows each copy the 13 units, with a notice explaining why. To change Negro's price she uses the row field. To change its purchase price, SKU or volume prices she opens a modal that saves on its own, while stock stays in the table and saves with **Guardar cambios**. A new row opens a different dialog. A bulk price needs ticking chips, opening the selection bar and filling a dialog. The founder finds the form odd and complex, mostly the variants part: the same four fields (sale price, purchase price, stock, SKU) live in three places depending on whether the product has options, whether the variant is saved and whether one or several variants are being edited. The seller also has to know two save buttons.

## Goal

The seller edits price and stock in one place, the «Precio y stock» card, with the same four fields whether the product has no options, one variant open or several selected, and saves everything with one **Guardar cambios**. Hypothesis: more sellers with options finish setting per-variant stock on the web (fewer products with options whose variants all keep the same stock as the first combination), and the founder stops seeing the form as the hard part of onboarding. It would show in the share of products with options whose variants carry different stock within a week of creation.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller creating a product at the computer, usually right after taking its photos | Type price and stock once, add sizes or colors, and set each combination's stock without learning a second editor | Core web, `/products/new` |
| Seller correcting a product (a new price for XL, stock after a restock, a photo for Negro) | Find the variant, change one field, save | Core web, `/products/:productId` |

Mobile keeps its screens. It only follows the shared rule for base values of generated combinations (see [Rules](#rules)), because that rule lives in the editor rules web and mobile share.

## First-version scope

- One card titled «Precio y stock» on the create and product pages of core web. It replaces the «Variantes» card, the read-only «Stock» field («Suma del stock de las variantes activas») and the «Precio y variante» section. The rest of the page does not change: the panel, «Datos del producto» (name and description), «Ocultar producto», «Fotos», «Categorías» and the footer.
- Product without options: the four fields and the volume prices link directly in the card.
- Product with options: an option row per option with **Editar** (the existing option editor), a list of variants and one panel that edits whatever is selected (all, one, or the ticked ones).
- The variant photo is chosen in the panel, reusing the existing chooser.
- One save. Everything, variant status and deletion included, stays pending until **Guardar cambios**.
- Removed from web: the variant modal, the unsaved variant dialog, the «Seleccionar» chips, «Filtrar por valor», the selection bar and its bulk dialogs (**Editar precio**, **Editar stock**, **Editar precio de compra**, **Elegir foto** from the bar), and the copied-stock notice.
- The variant QR is hidden in the web form and editor. Web label printing stays, reached from the panel (see [Screens](#screens)).
- The new rule for base values of generated combinations, on web and mobile, since it is shared.

## Out of this version

- Mobile screens: unchanged (inline variant editor, «Variantes» screen, print sheet, QR). Mobile changes only by following the shared base-values rule. Trigger: a mobile redesign task.
- Deprecating the QR: the QR data, mobile printing and [message-to-order](../message-to-order.md) are untouched. Trigger: the QR deprecation task.
- Grouping the list by the first option (header rows with their own checkbox and stock subtotal), choosing which option groups it, and range selection with Shift-click. Trigger: sellers with many combinations asking for a faster way to select every variant of a value.
- Undo for **Quitar** on the photo of several variants: today it is undone only by choosing again or by discarding the form. Trigger: sellers losing photo choices this way.
- Where the «All» / «Ticked» panel sits on a narrow screen with many rows: in this version it is under the list, screens below the rows ticked at the top. Trigger: sellers editing from narrow windows with 12 or more variants.
- Rewording «like **Editar precio** with all active variants selected» in [Products · Writes by AI assistants](../products.md#writes-by-ai-assistants), because **Editar precio** goes away. This is done when the draft is promoted, together with two other sentences of docs/products.md: the reason of the [last-visible notice](../products.md#last-visible-notice) («the product save cannot deactivate variants»; the notice stays tied to hiding), and «never the SKU» in Screens › Create.
- Bulk deactivation, bulk deletion and bulk volume prices. Trigger: sellers asking for them; until then each variant is deactivated, deleted or given volume prices on its own.
- Removing every option of a saved product in one step: it still requires deleting variants one by one under the deletion conditions.
- Rare cases that keep today's handling and get no new design: a variant or product deleted from another device while the form is open, a session that expires before saving, and pending edits lost on a browser reload (the browser's own leave warning stays).

## Flow

Creating a product with colors (mock 1, then mock 2):

1. The seller opens **Nuevo producto**, types the name, adds a photo and, in «Precio y stock», types **Precio de venta** S/ 29.00, **Precio de compra** S/ 9.00, **Stock** 13 and **SKU** URB-TOTE.
2. She clicks **Agregar opciones como talla o color**, the option editor opens inside the card, she types «Color» with Crudo, Negro and Verde, and presses **Listo**.
3. The card shows the option row «Color: Crudo, Negro, Verde» with **Editar**, and the list: Crudo S/ 29.00 · 13 en stock with SKU URB-TOTE; Negro S/ 29.00 · Agotado; Verde S/ 29.00 · Agotado. No row carries «Nueva»: on a product being created every row is new, so the mark would say nothing. The panel edits all three («Todas las variantes»).
4. She clicks Negro and types **Stock** 8, then clicks Verde and types 3. «Stock total» reads 24.
5. She ticks Negro and Verde and types **Precio de venta** 32.00. Both had S/ 29.00, so the field showed 29.00, no «Reemplaza…» note appears, and both rows now read S/ 32.00 with no struck value (a product being created has no saved values). Without a note there is no **Deshacer**: typing 29.00 back undoes it.
6. **Guardar producto** creates the product with its three variants and opens its page, as today.

Mocks: mock 1 shows a product without options (create or edit look the same). Mock 2 shows the «All» panel after adding the first option. It matches a product being created, which carries no «Nueva» marks, and its layout also holds for a saved product. Mock 3 shows one saved variant open; on a product being created the same row offers **Quitar variante** instead of **Desactivar variante** and **Eliminar variante**. Mock 4 shows two saved variants ticked, with a price that differed between them. The mocks are the authority for layout only; the texts and rules are in this document.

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
- Errors appear under their field with the typed text intact. They use today's texts of the web form without options, never the variant texts: for example, a duplicate SKU reads «Este SKU ya está en uso.».

### «Precio y stock» card, product with options (mocks 2, 3 and 4)

The card is built from top to bottom as follows:

1. **Header:** «Precio y stock» and the link **Agregar otra opción**. At 3 options the link is replaced by «Llegaste al máximo de 3 opciones.».
2. **Option rows:** one per option, in saved order: the option name in bold, its values as text badges in order, and **Editar**, which opens today's option editor in place of that row (values with drag handle and trash icon, **Eliminar**, **Listo**, the over-100 explanation, and the value existing variants receive for a new option on a saved product). Options are reordered by their handle as today. While any option editor is open, the list rows cannot be opened or ticked, and **Guardar cambios** is disabled with today's «Pulsa «Listo» en la opción…» text.
3. **Split area**, separated from the option rows by a single divider: the list on the left (about 15 rem, as in mock 3), the panel on the right, with a vertical rule between them. The switch to one column below 576 px depends on the card's own width, not the window's.

**List (left):**

- **Head row:** a checkbox and «Todas las variantes · 3» (the count of selectable variants). With some ticked, the checkbox shows a dash and the text reads «2 seleccionadas»; with all ticked, a check and «Todas las variantes · 3».
- **Variant row:** checkbox; the [chosen photo thumbnail](../products.md#row-thumbnails) (a dashed square without one; no thumbnails when the product has no photos); the combination («M / Negro») on the first line; on the second line, sale price and stock as «S/ 29.00 · 13 en stock» / «S/ 29.00 · Agotado». A row whose sale price differs from the saved value shows the saved price struck through next to the new one, in bold («~~S/ 29.00~~ **S/ 32.00** · 8 en stock»); a changed stock shows only the new count, as in mock 4. A new product has no saved values, so its rows never show struck values. The open row and the ticked rows have the accent background.
- **Marks** are text badges after the combination, never color alone: «Nueva», «Desactivada», «Se desactivará», «Se activará», «Se quitará», «Se eliminará». «Nueva» appears only on a saved product, on rows not yet saved. On a product being created no row carries it.
- A row marked «Se activará» is treated as it will be after the save, like «Se desactivará»: it counts in «Stock total» and in the head count, it can be ticked and is covered by «All», and its photo can be chosen.
- **«Stock total»** closes the list and sums the active variants, counting pending values and leaving out «Se desactivará», «Se quitará» and «Se eliminará» rows. It shows «—» while any of them holds an invalid stock.
- **Uncreated combinations** (saved product only), under «Stock total», keep today's behavior: «1 combinación sin crear: S / Azul» with **Agregar**, or «12 combinaciones sin crear» with **Ver** (50 at a time), each with **Agregar**, disabled at 100 variants. **Agregar** adds the row at the end of the list marked «Nueva», with the prices of the first variant that shares its other values (today's rule), stock 0 and no SKU, and opens it in the panel so the seller can type its stock.
- Rows keep the saved order; new rows of a saved product stay together at the end until saved. There is no counter line («6 de 100 variantes»); the 100 limit is explained by the option editor and **Agregar**, as today.

**Panel (right)**: one panel whose content depends on the selection:

| Selection | How it is reached | Panel title | What the panel shows |
| --- | --- | --- | --- |
| All | On loading the page; after adding the first option; ticking the head checkbox; unticking the last ticked row; clicking the open row again | «Todas las variantes», with «Lo que escribas aquí se aplica a las 3.» | **Foto**, the four fields (SKU disabled with «Uno por variante»), no volume prices link, no variant actions |
| One variant | Clicking a row anywhere except its checkbox. This clears any ticks. A selection that covers exactly one variant (one checkbox ticked, or «All» with one active variant) also shows this panel, so singular copy is never needed | The combination («Negro»), with «Desactivada» as text when inactive | **Foto**, the four fields, the volume prices link under **Precio de venta**, then a divider and the actions. A saved variant gets **Imprimir etiqueta**, **Desactivar variante** / **Activar variante** and **Eliminar variante**. A variant not yet saved («Nueva» on a saved product, or any row of a product being created) gets **Quitar variante** only |
| Ticked | Ticking one or more row checkboxes. This closes the open row | The ticked combinations joined: «Negro y Verde», «S / Rojo, M / Rojo y L / Rojo»; from 4 on, «4 variantes» | Like «All», with «Lo que escribas aquí se aplica a las 2.» |

What «All» covers: every active variant not marked «Se quitará», «Se eliminará» or «Se desactivará». Inactive variants are never edited through «All» or through ticks. When «All» covers no variant (every variant inactive), the panel shows today's «Ninguna variante está a la venta. Activa una para volver a venderla en tu tienda y en «Nueva venta».» without fields, and the seller opens a row.

**Fields with several variants (All or Ticked):**

- A field whose value is the same in every selected variant shows that value. A field whose values differ is empty with the placeholder «Varios», and under it the current values: «13 en Crudo · 0 en Negro · 0 en Verde», «S/ 29.00 en Negro · S/ 31.00 en Verde». From 4 variants on, the values are grouped: «S/ 29.00 en 4 variantes · S/ 31.00 en 2 variantes», with at most three groups followed by «y otros valores».
- Only the fields the seller types into change; the others keep each variant's own value. Typing a value applies it to every selected variant at once. When the variants had different values, a note under the field reads «Reemplaza S/ 29.00 en Negro y S/ 31.00 en Verde.» (from 4 variants on, «Reemplaza S/ 29.00 en 4 variantes y S/ 31.00 en 2 variantes.») with **Deshacer**, which gives each variant back the value it had before the panel changed it. When the values were equal there is no note and no **Deshacer**: typing the old value back undoes it. On a saved product, each affected row shows the struck saved value.
- The note and its **Deshacer** last while the selection stays the same. Changing the selection removes them, and the values typed stay applied (the struck values on the rows keep showing what changed). After that, a value is undone by typing it back or by discarding the form.
- A value that is not valid (a price that is not a number, or a negative stock) is not applied to any row. Its error shows under the panel field with the field's usual text once the seller leaves it. **Guardar cambios** then sends nothing, says «No se guardó: revisa 1 campo marcado.» and focuses that field. Changing the selection drops the invalid value, which was never applied.
- Emptying a field you typed into applies nothing, like **Deshacer**. To clear one variant's purchase price, open that variant.
- **Stock** stays editable: each selected variant gets the count typed. **SKU** is disabled with «Uno por variante». There is no volume prices link, and no deactivate, delete or print.
- A typed sale price that is not above the first volume price of any selected variant marks that row and shows today's text under the field: «Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.». **Guardar cambios** then stops as it does today.

**Photo row** (all three selections): «Foto», a 48 px thumbnail, and **Elegir foto** (no photo) or **Cambiar foto** with **Quitar** (with a photo). Both open today's chooser for the selected variants («Para Negro», «Para 2 variantes»), and **Quitar** sets no photo for all of them. With several variants, the thumbnail shows the shared photo when they all share one, and a note says how they stand: «La misma para las 2.» (same photo or all without one), «Crudo ya tiene una; las otras 2 no.» (from 4 variants on, «3 ya tienen una; las otras 2 no.»), or «Tienen fotos distintas.». A product without photos shows **Elegir foto**, which opens the chooser's existing empty state. An inactive variant shows its photo without **Elegir foto**, with «Actívala para cambiar su foto.» ([Photo per variant](../products.md#chosen-photo-rules) is unchanged). A row marked «Se activará» opened alone shows the active photo row, with **Elegir foto**.

**Inactive variants:**

- The row stays in its saved place, with its text in the muted color, the mark «Desactivada» and its checkbox disabled. The row's accessible name adds «, desactivada». The muted text, the «Varios» placeholder and the values listed under a field keep a contrast of at least 4.5:1 in light and dark, like the «Oculto» mark.
- Clicking it opens it alone. The panel shows «Desactivada: no se vende ni aparece en tu tienda.», every field editable (as today), its photo read-only, **Imprimir etiqueta**, **Activar variante** and **Eliminar variante** or its blocking reason.
- The head count, «All» and «Stock total» leave inactive variants out.

**Variant actions in the panel (one variant open):**

- **Desactivar variante** marks the row «Se desactivará» and the button becomes **Deshacer**. There is no confirmation dialog: the mark and **Deshacer** replace it, and nothing happens until the save. Under the button, as plain text, the panel shows what today's dialog said. When the variant has stock: «Todavía tiene 13 unidades en stock.». When it is the last active variant: «Es la última variante a la venta: el producto dejará de verse en tu tienda.». Neither blocks; the last active variant can be deactivated, as today. **Activar variante** marks «Se activará» in the same way, with no text.
- **Eliminar variante** checks the deletion conditions on the saved values when clicked. If the variant can be deleted, the row is marked «Se eliminará» and struck through with an inline **Deshacer**. The panel stays on that variant with its fields read-only, **Deshacer**, and as plain text what today's dialog said: «Se borra con su QR. Las etiquetas impresas dejarán de reconocerse.». When it is the last variant of a value, it adds ««Negro» se quitará de Color porque no le quedan variantes.» (the rule [Values without variants](../products.md#rules) is unchanged). Otherwise the button is replaced by the first reason, with today's texts: «Tiene pedidos, por eso no se puede eliminar. Puedes desactivarla.», «Tiene 13 unidades en stock, por eso no se puede eliminar. Puedes desactivarla.», «Es la única variante del producto, por eso no se puede eliminar.». When the row already shows a pending stock of 0 but the saved stock is not 0, the stock reason says so: «Tiene 13 unidades en stock guardadas, por eso no se puede eliminar. Guarda el stock en 0 para eliminarla, o desactívala.». The text «Guarda o descarta los cambios del producto para eliminar esta variante.» disappears, because nothing saves on its own any more.
- **Quitar variante** marks the row «Se quitará» with **Deshacer**. The panel stays on it, read-only, with ««Negro» se quitará de Color porque no le quedan variantes.» when it is the last row of a value.
- Once the seller selects something else, rows marked «Se quitará» or «Se eliminará» (by themselves, their value or their option) cannot be opened or ticked; their **Deshacer** is in the row.
- **Imprimir etiqueta** prints the saved variant's label through the browser print dialog: the same 50 × 30 mm label with product name, combination, SKU and QR, and the same «El contenido no cabe completo en esta etiqueta.» refusal. It prints the saved values, and while the variant has pending edits the panel says under the button «La etiqueta usa los datos guardados.». A «Nueva» row has no **Imprimir etiqueta** («Nueva» variants have no QR until saved). A product without options still has no web label.

**Removing every option of a saved product:** the option editor's **Eliminar** on an option with several values says why it cannot be removed and what to do: «Para eliminar «Color», deja un solo valor. Elimina una por una las variantes de los otros valores: solo se puede eliminar una variante sin pedidos ni stock.». The last option of a saved product keeps today's rule (the remaining variant must be active: «Activa la variante antes de eliminar la última opción.»).

**Narrow screens (card below 576 px wide, down to a 390 px window):** the split area becomes one column without horizontal scroll. With «All» or «Ticked», the panel sits under «Stock total» and the uncreated combinations. With one variant open, the panel sits right under that row, the way the mobile app expands a row, and clicking another row moves it there. The four fields stack in one column. Rows, checkboxes and **Editar** keep at least 44 px of click height at this width.

**Keyboard and screen readers:**
- Each row has a separate checkbox («Seleccionar Negro») and a button for the rest of the row, which is pressed with Enter or Space.
- The row button's name carries everything the row shows: the combination, the photo («foto 1 de 3» or «sin foto elegida», adding «, se eliminará al guardar» or «, se quitará al guardar» when that photo is marked in «Fotos», as [Row thumbnails](../products.md#row-thumbnails) requires), price and stock with a pending change spoken as «S/ 32.00, antes S/ 29.00», and the marks («nueva», «desactivada», «se desactivará», «se activará»). For example: «Editar Negro, foto 1 de 3, S/ 32.00, antes S/ 29.00, 8 en stock».
- Opening a row moves focus to the panel title, so the fields are the next stops. Ticking keeps focus on the checkbox, and the panel title is a live region that announces «Editando 2 variantes» / «Editando todas las variantes» once per change.
- Pressing **Deshacer** returns focus to its field.

**Removed from the web form:** the «Variantes» title, «Variantes del producto» and its counter line, «Seleccionar» with its chips and **Todas**, **Filtrar por valor**, the selection bar, the bulk dialogs, the copied-stock notice, the inactive-source notice (rows copied from an inactive variant are «Nueva» rows like any other), the variant modal with its QR, «Guardar variante» and confirmations, and the unsaved variant dialog. The volume prices view inside those dialogs goes away; the volume prices link always opens the side panel described in [Products · «Precios por volumen» panel](../products.md#precios-por-volumen-panel), over the product form.

### Page footer and save

- **Guardar cambios** (on create, today's **Guardar producto**) saves the whole page, all or nothing: name, description, photos, categories, visibility, options and values, prices, stock, SKU, volume prices, chosen photos, status changes, removals and deletions.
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
| Base values when the first option is added | Also on a product not saved yet: the first combination (the one with the first value) keeps the sale price, volume prices, purchase price, stock and SKU typed before. The other combinations copy the sale price, volume prices and purchase price, and start with stock 0 and no SKU. Example: S/ 29.00, purchase S/ 9.00, stock 13, SKU URB-TOTE, then «Color: Crudo, Negro, Verde» gives Crudo S/ 29.00 · 13 · URB-TOTE, Negro S/ 29.00 · 0 · no SKU, Verde S/ 29.00 · 0 · no SKU. «Stock total» stays 13. On a saved product this was already true: the existing variant receives the value the seller chooses in the option editor (the first by default) and keeps everything. |
| Later options and values | Combinations created by adding a second option or a value copy prices and volume prices as today (from the variant they come from, or from the first one that shares their other values), and always start with stock 0 and no SKU, in a new product too. There is no copied-stock notice. |
| Shared with mobile | The base-values rule lives in the editor rules shared with mobile, so mobile follows it. On an unsaved product, the combinations generated by the first option, by a second option or by a new value no longer copy the typed stock and start at 0, and mobile's copied-stock notice goes away. Nothing else on mobile changes. |
| Removing the only option before saving | Unchanged: «¿Quitar las opciones?»; confirming restores the four fields and volume prices as they were before adding options. |
| QR on web | Not shown in the product form or anywhere in the variant panel. Labels printed from the web still carry the QR. |
| Labels on web | **Imprimir etiqueta** with one saved variant open; it prints the saved values. No web label for products without options or for «Nueva» rows. |
| Grouping | The list is flat, in saved order, with no group headers. Rows of the same first value are already next to each other, because combinations are generated with the first option varying slowest. |
| Marks before saving | Each pending mark shows, as plain text in the panel, what today's confirmation said: stock left and last variant on sale for «Se desactivará»; QR and printed labels, and the value leaving its option, for «Se eliminará»; the value leaving its option for «Se quitará». |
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

1. New product, no options: the seller types S/ 29.00, S/ 9.00, 13 and URB-TOTE in «Precio y stock» and saves. The product is created with those values, and the page never shows the word «variante». A duplicate SKU reads «Este SKU ya está en uso.».
2. Same form, she adds «Color: Crudo, Negro, Verde» and presses **Listo**. The list shows Crudo S/ 29.00 · 13 en stock, Negro S/ 29.00 · Agotado and Verde S/ 29.00 · Agotado, with no «Nueva» mark; Crudo keeps SKU URB-TOTE, the others have none. «Stock total» reads 13. No notice about copied stock appears. Clicking Negro offers **Quitar variante** and no **Desactivar variante**, **Eliminar variante** or **Imprimir etiqueta**.
3. On mobile, adding the first option to an unsaved product with stock 13 gives 13 to the first combination and 0 to the others, with no copied-stock notice. Adding then «Talla: S, M» gives 13 to Crudo / S and 0 to every other combination; adding the value «Azul» to «Color» gives its new combinations 0.
4. On the same create form on web, ticking Negro and Verde (both S/ 29.00) and typing 32.00 shows no «Reemplaza…» note and no **Deshacer**, and both rows read S/ 32.00 without a struck value.
5. Saved product with Crudo 13, Negro 0, Verde 0, nothing ticked: the panel reads «Todas las variantes» and «Lo que escribas aquí se aplica a las 3.». **Stock** shows «Varios» with «13 en Crudo · 0 en Negro · 0 en Verde», and **SKU** is disabled with «Uno por variante».
6. In that state, the seller types only purchase price 10.00. Every active variant gets 10.00; sale prices, stock and SKUs stay as they were, and the save sends, for each variant, its sale price, purchase price and SKU, but never its stock, photo or volume prices, so a sale's stock is never overwritten.
7. Negro S/ 29.00 and Verde S/ 31.00 ticked: the panel reads «Negro y Verde», and **Precio de venta** shows «Varios». She types 32.00: the field shows «Reemplaza S/ 29.00 en Negro y S/ 31.00 en Verde.» with **Deshacer**, and the rows show ~~S/ 29.00~~ **S/ 32.00** and ~~S/ 31.00~~ **S/ 32.00**. **Deshacer** returns both to 29.00 and 31.00 with no struck values.
8. Negro and Verde ticked, stock typed 5: both rows read 5 en stock and «Stock total» updates; Crudo is unchanged.
9. Clicking Negro while Negro and Verde are ticked: the ticks clear and the panel shows Negro alone, with the volume prices link, **Imprimir etiqueta**, **Desactivar variante** and **Eliminar variante**.
10. A variant with an order: **Eliminar variante** is replaced by «Tiene pedidos, por eso no se puede eliminar. Puedes desactivarla.». **Desactivar variante** marks it «Se desactivará» with **Deshacer**; it leaves «Stock total» and cannot be ticked; after **Guardar cambios** it reads «Desactivada».
11. A deletable Verde (no orders, stock 0), the only variant with «Verde»: **Eliminar variante** marks it «Se eliminará», struck through with **Deshacer**. The panel stays on Verde and says «Se borra con su QR. Las etiquetas impresas dejarán de reconocerse.» and ««Verde» se quitará de Color porque no le quedan variantes.». The variant is deleted only when **Guardar cambios** succeeds.
12. Deactivating Crudo when Negro and Verde are already inactive: the row reads «Se desactivará», and the panel says «Todavía tiene 13 unidades en stock.» and «Es la última variante a la venta: el producto dejará de verse en tu tienda.». Nothing is saved until **Guardar cambios**.
13. Negro saved with 13 units, its stock typed 0 and not saved: **Eliminar variante** reads «Tiene 13 unidades en stock guardadas, por eso no se puede eliminar. Guarda el stock en 0 para eliminarla, o desactívala.».
14. A saved product whose only active variant is Crudo: ticking Crudo, or leaving nothing ticked, shows Crudo's full panel with SKU, volume prices and actions.
15. With Negro and Verde ticked, typing «abc» as the price shows the price error under the field once the seller leaves it, changes no row, and **Guardar cambios** answers «No se guardó: revisa 1 campo marcado.».
16. Opening Negro with the keyboard moves focus to the panel title «Negro»; the next Tab reaches **Elegir foto**.
17. An inactive variant: its checkbox is disabled and «Todas las variantes · N» does not count it. Clicking it opens it alone with its fields editable and **Activar variante**.
18. Ticking Negro and Verde, **Elegir foto**, choosing photo 2 and applying: both rows show photo 2, and the panel says «La misma para las 2.». Nothing is saved until **Guardar cambios**.
19. Negro has a volume price of S/ 8.00 from 10 units. With Negro and Crudo ticked, typing sale price 7.00 marks Negro with «Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.», and **Guardar cambios** sends nothing.
20. A save rejected because Verde's SKU is in use by another product: nothing is saved, Verde shows «Revisa esta variante.», Verde opens in the panel with «Este SKU ya lo usa otra variante.» under **SKU** and focus there, and every other pending edit is intact.
21. A save sent without connection shows «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.» with every pending edit intact.
22. A saved product with «Color: Crudo, Negro, Verde», all with orders: **Eliminar** on «Color» shows «Para eliminar «Color», deja un solo valor. Elimina una por una las variantes de los otros valores: solo se puede eliminar una variante sin pedidos ni stock.».
23. At 390 px wide: no horizontal scroll; clicking Negro shows its panel right under the Negro row; with nothing open the panel sits under «Stock total».
24. With Negro's price changed but not saved, **Imprimir etiqueta** prints the saved price and SKU, and the panel says «La etiqueta usa los datos guardados.».
25. Opening `/products/:productId/variants/:variantId` lands on the product page with nothing open. The QR of a variant appears nowhere on the web product page.
26. With pending edits in the card, **Cancelar** or leaving asks «¿Descartar cambios?»; **Descartar** drops every pending mark and value.

## Questions decided by the review gate

These answers come from the implement-task review gate, not from the founder, who confirms them in the final pull request.

1. With two or more options, is the variant list grouped by the first option? (The removed value chips selected "every Rojo" in one step.)
   - Answer: flat list, as in the mocks. Decided by the coordinator (2026-12-12), because the two reviewers disagreed.
   - Product reviewer: group by the first option, so selecting every «S» stays one click at 12–30 variants, as the value chips allowed.
   - UX/UI reviewer: flat list. The founder approved the flat mocks, and grouping adds header rows, subtotals and their interplay with inactive and removed rows.
   - Reason: it is the more conservative answer and the one the founder saw.
   - Discarded: grouping by the first option, and grouping by an option the seller picks. Both are deferred with range selection by Shift-click (see [Out of this version](#out-of-this-version)).

## Decided unless objected

- Status changes and deletions become pending marks («Se desactivará», «Se activará», «Se eliminará», «Se quitará») with **Deshacer** instead of confirmation dialogs and instant saves. What the dialogs said shows as plain text in the panel: stock left, last variant on sale, QR and printed labels, and the value leaving its option.
- On a product being created, rows carry no «Nueva» mark and the open row offers **Quitar variante**. On a saved product, a row not yet saved keeps «Nueva» and **Quitar variante**.
- A selection of exactly one variant (one checkbox ticked, or «All» with one active variant) shows that variant's full panel. «All» with no active variant shows today's «Ninguna variante está a la venta…» without fields.
- A «Se activará» row is treated as active before the save: it counts in totals, can be ticked and its photo can be chosen.
- The «Reemplaza…» note and its **Deshacer** last until the selection changes. With equal values there is no note and no **Deshacer**.
- An invalid value typed in the panel is not applied to any row; **Guardar cambios** stops and focuses it.
- Web label printing is **Imprimir etiqueta** in the panel of one saved variant, prints the saved values and says so when edits are pending; no QR is shown.
- On page load and after adding the first option, nothing is ticked and the panel edits all active variants. Mock 2 shows every row ticked instead; both states edit the same variants, and starting unticked avoids a first click that only clears ticks.
- Inactive variants stay in their saved place, muted, marked «Desactivada», cannot be ticked, are left out of «All» and «Stock total», and open alone with fields editable and their photo read-only.
- Below 576 px the card is one column: the one-variant panel opens under its row, and the all/ticked panel sits under the list.
- Uncreated combinations stay under «Stock total» with today's texts. **Agregar** adds a «Nueva» row with copied prices, stock 0 and no SKU, and opens it.
- The «6 de 100 variantes» counter goes away; the limit is still explained by the option editor and **Agregar**.
- With 4 or more variants selected, «Varios» values and «Reemplaza…» are grouped by value («S/ 29.00 en 4 variantes y S/ 31.00 en 2 variantes»), and the panel title reads «4 variantes».
- Emptying a field in «All» or «Ticked» applies nothing; clearing one variant's purchase price is done with that variant open.
- Rows of a saved product show the saved sale price struck through whenever it differs, whichever panel mode made the change; a changed stock shows only the new count, as in mock 4.
- After a rejected save, each failing row says «Revisa esta variante.» and the first one opens in the panel with focus on its field.
- Opening a row moves focus to the panel title. Row names carry the pending change, the marks and the photo suffix.
- The delete-blocked stock reason says it refers to the saved stock when the row shows a pending 0.
- The option editor message for an option with several values on a saved product explains the deletion conditions.
- `/products/:productId/variants/:variantId` keeps redirecting to the product page and serves no actions.
- Mobile follows the shared base-values rule (the first combination keeps stock and SKU; other generated combinations, including those from a second option or a new value, start at 0) and loses its copied-stock notice; its screens do not change.
