# Volume pricing per variant: product definition

**Status:** definition ready to implement; the three questions were decided by the review gate and await the founder's confirmation in the final pull request. Today every line of an order is charged the variant's sale price whatever the quantity; the buyer's chat price is only a note ([Orders · Mentioned price](../orders.md#mentioned-price)). Complements [Products](../products.md), [Orders](../orders.md), [Order view](../order-view.md), [Public catalog](../public-catalog.md) and [Message to order](../message-to-order.md). Todoist task 6j6GwJx3Gcxc2QMV, 2026-12-01. Reference mockups (web): [product without options](precio-por-volumen/volumen-sin-variantes.png) and [variant detail](precio-por-volumen/volumen-con-variantes.png); the link sits right under **Precio de venta** (on the variant detail, between **Precio de venta** and **Precio de compra**), never under **Precio de compra**.

## Problem and situation

A shop that sells polos at S/ 10.00 also sells to a buyer who takes 50 to resell. In the chat they agree «a 6 soles si llevas 50». Today the seller either duplicates the product as «Polo básico (mayor)» with another price, which splits its stock and its photos, or records the sale at S/ 10.00 and fixes the difference by hand outside Yoyos. The catalog cart charges S/ 500.00 for 50 polos, so a reseller who orders from the link sees the retail total and asks in the chat. The seller charges the same for 1 unit as for 50, or keeps the wholesale prices in their head.

## Goal

Each variant can have volume prices: «desde 10 unidades, S/ 8.00 cada una; desde 50, S/ 6.00». When the quantity of a line reaches a tier, the line's unit price is the tier's, whether the line comes from the seller's sale, an order edit, a chat message or the catalog cart. Hypothesis: shops that sell wholesale stop duplicating products to hold a second price; it would show as variants with volume prices and fewer products whose names repeat with «mayor» or «por mayor».

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller setting up a product they also sell wholesale | Write the wholesale prices once, per variant | Web: product form (product without options), variant detail, unsaved variant dialog. Mobile: product form (product without options), inline variant editor («Nueva» and saved rows) |
| Seller recording a sale of 20 units with the buyer in the chat | The sale charges the tier price without typing it | Web «Nueva venta»; mobile «Nueva venta» |
| Seller correcting the quantity of a saved order | Sees, before saving, what the new quantity will cost | Web order view; mobile order detail («Editar productos») |
| Seller checking a WhatsApp order before sending the link, correcting a quantity a message set | Sees the total the buyer will be asked to pay | Order review «Revisa el pedido» (web dialog, mobile full screen) |
| Buyer who opened the store link and adds 12 units to the cart | The cart total is what will be charged | Public catalog cart (web, also on phones) |
| Buyer writing «ponme 10» in WhatsApp | The order created from the chat charges the same as the seller's sale | Message to order (no screen of its own) |

## First-version scope

- Volume prices on any variant, active or inactive, of any product, on web and mobile.
- One price resolution for every place that creates a line or changes its quantity: the seller's sale (web and mobile «Nueva venta»), editing a saved order (web, and mobile quantity changes), chat messages (message to order) and the catalog cart with its order.
- The charged unit price is stored in the order line when the line is created or its quantity changes, and never recalculated when reading an order.
- Configuration from a single grey text link under **Precio de venta**, opening a side panel (web) or a screen (mobile).

## Current rules this feature changes

When the draft is promoted, these sentences of the permanent docs change; everything else in them stays.

| Document | Current rule | Becomes |
| --- | --- | --- |
| [orders.md · Rules per part, Items](../orders.md#rules-per-part) | A kept variant keeps its unit price «also when its quantity changes». «Repricing a kept line is not possible.» A new variant takes the current catalog price. | A kept line keeps its unit price, except when its quantity changes and its variant has volume prices at that moment: then it takes the resolved price. A new variant takes the resolved price. The seller still cannot type a unit price. |
| [orders.md · Amounts and historical data](../orders.md#amounts-and-historical-data) | Core reads current catalog prices. | Core reads the current sale price and volume prices and resolves the price per line. |
| [message-to-order.md · Rules, Price](../message-to-order.md#rules) | «New items use the current catalog price; existing items keep theirs.» | New items use the resolved price; existing items keep theirs unless the message changes their quantity and the variant has volume prices. A mentioned price still never changes the unit price. |
| [order-view.md · Productos, Adding](../order-view.md#productos) | A kept variant «keeps its saved price in the on-screen estimate too». | It keeps it unless its quantity changed and its variant has volume prices; then the estimate shows the resolved price. |
| [order-review.md · The review](../order-review.md#the-review) | The review's «Total» uses each line's stored unit price × its quantity, also for corrected quantities; after **Confirmar revisión** the seller is told the confirmed total only in the «Mientras revisabas…» case. | A corrected line of a variant with volume prices shows the resolved price in the review's estimate, and the seller is told the stored total whenever it differs from the total shown. |
| [products.md · Data copied into orders, Base values on create, Adding a value, Option changes before saving, Removing the only option](../products.md#rules) | Prices are copied to generated combinations and restored by **Quitar opciones**. | Volume prices travel with the sale price in each of those rules. |
| [public-catalog.md · Cart](../public-catalog.md#buyer) | A line shows its price. | A line shows the resolved unit price for its quantity. |

## Out of this version

- A discounts module, discount types, conditions, validity dates, campaigns, coupons, promotions, prices per category or per customer, separate wholesale price lists. Trigger: a second pricing rule the founder asks for; it would enter the same price resolution.
- Bulk editing of volume prices from the variants table selection bar. Trigger: shops with many variants asking for it.
- Showing volume prices, a «precio mayorista» label, a struck-through price or «antes S/ 10.00» anywhere in the catalog, the cart or the checkout.
- A unit price the seller agrees by hand for a line. Trigger: sellers who regularly settle in the chat a price different from the catalog and the tiers and fix it outside Yoyos; it would then win over the tier.
- Recalculating existing orders when volume prices or sale prices change.
- Volume prices in the AI assistant's product answers (**Buscar productos**, **Ver producto**). Trigger: owners asking the assistant for wholesale prices to paste into a chat. Nothing is charged through the assistant, and Yoyos still records no discounts.
- Message to order keeps reading «2 en 70» against the variant's sale price when deciding per unit or for the lot; it does not compare against the tier price.

## Flow

### Configure (web, product without options)

1. Products → product (or **Nuevo producto**). Under **Precio de venta** the grey link «+ Precios por volumen».
2. Clicking it opens the side panel «Precios por volumen» with one empty tier row (**Desde** quantity, **Precio por unidad**) and the reference line «Precio de venta: S/ 10.00 por unidad».
3. The seller types 10 and 8.00, **Agregar tramo**, 50 and 6.00, then **Listo**. The panel closes and the link reads «Precios por volumen · 2 tramos».
4. **Guardar producto** / **Guardar cambios** saves the volume prices with the rest of the form, all or nothing.

### Configure (web, product with options)

1. Products → product → variant «S / Azul» (variant detail). The link sits under **Precio de venta**.
2. Same panel; **Listo**, then **Guardar cambios** saves that variant's prices, SKU and volume prices.
3. An unsaved variant («Nueva» row) edits them from its dialog: the link switches the dialog to the volume prices view (see Screens); they are saved with the product.
4. Combinations generated when options or values are added copy the volume prices of the variant they take their prices from; each row's detail or dialog shows them.

### Configure (mobile)

1. Product form of a product without options, or the expanded row of a variant in «Variantes»: the link under **Precio de venta**.
2. Tapping it opens the full screen «Precios por volumen» (no tab bar), same rows and texts, with **X** and **Listo** in the header, as the «Opciones» screen.
3. **Listo** returns to the form or to the same expanded row, with its typed values and the list's scroll position, and the link updated. The product form saves with **Guardar**; a saved variant row with **Guardar variante**; a «Nueva» row with **Aplicar** and then the product's **Guardar**.

### Sell

1. The seller adds «Polo básico · M» ×12 in «Nueva venta»: the line shows S/ 8.00 and S/ 96.00. Changing it to 9 shows S/ 10.00 and S/ 90.00. No mark or label is shown on the line.
2. **Guardar venta** / **Guardar**: core resolves the price again with the current values and stores it. If it differs from what the screen showed, the existing behavior applies (web shows the stored amounts; mobile shows «Revisa el importe cobrado»).
3. The order shows S/ 8.00 × 12 = S/ 96.00 forever, also after the seller edits the volume prices.

### Edit a saved order

1. The seller changes the quantity of a line. If its variant has volume prices now, the line's unit price and amount in the screen change at once to the resolved price for the new quantity; otherwise they stay as stored. The totals carry the existing estimate note.
2. A line whose quantity does not change keeps its stored unit price.
3. A new line takes the resolved price.
4. After saving, the screen shows the stored amounts. If the stored total differs from the estimate the seller saw, the confirmation names it (see Screens).

### Buyer (catalog)

1. The product page shows the variant's sale price, as today.
2. In the cart, raising a line from 9 to 10 changes its unit price from S/ 10.00 to S/ 8.00 c/u, its amount from S/ 90.00 to S/ 80.00 and the «Subtotal de productos», at once, without a request.
3. **Continuar** creates the order with the prices current at that moment, resolved by core; the checkout shows the stored total.

## Screens

**Price link (web and mobile, product form without options, variant detail, unsaved variant dialog, mobile inline variant editor):**
- A single grey text link right under **Precio de venta**, aligned with the field, at helper-text size as in the mockups, no icon, no card, no switch, no section title. It is the only volume pricing element on the screen.
- Text contrast of at least 4.5:1 in light and dark; underlined on hover and on focus, with the visible focus ring of the other controls. Touch target of at least 44 pt on mobile; on web, padding gives a click area of at least 24 px high without moving the field.
- Text: «+ Precios por volumen» without volume prices; «Precios por volumen · 1 tramo» / «Precios por volumen · 2 tramos» with them. Unsaved changes made in the panel are already counted.
- Accessible name: «Agregar precios por volumen» or «Precios por volumen, 2 tramos».
- A product with options does not show the link in the product form, because the form shows no prices; it shows it per variant.
- When the sale price of the form is lowered to or below a tier, or core refused a tier, the link turns into the error text color and reads «Precios por volumen · revisa 1 tramo», with «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).» under **Precio de venta**. The error state is exposed to assistive technology: the link's accessible name becomes «Precios por volumen, revisa 1 tramo» and the price field is marked invalid with its text as description.
- Changing the volume prices makes the form dirty, like any field: on the web variant detail and the mobile inline row, **Guardar cambios** / **Guardar variante** become enabled by a change in volume prices alone, and leaving with it asks «¿Descartar cambios?».

**«Precios por volumen» panel (web side panel over the product form or variant detail; mobile full screen):**
- Title «Precios por volumen», subtitle with the combination on a product with options («S / Azul»).
- Amounts use the shop's currency and money format, as **Precio de venta** does («S/» for PEN); the examples here are in soles.
- Help line: «Si la cantidad de una línea llega a un tramo, cada unidad se cobra a ese precio en tus ventas, en los pedidos por chat y en el carrito de tu catálogo. Tus clientes no ven esta lista.»
- Reference: «Precio de venta: S/ 10.00 por unidad», taken from the form as typed, also unsaved. With the sale price empty or invalid: «Escribe el precio de venta para compararlos.»
- Opening with no saved volume prices shows one empty row. Removing the last row shows «Sin precios por volumen. Todas las unidades se cobran al precio de venta.» and **Agregar tramo**.
- Rows sorted by **Desde** when the panel opens and after **Listo**; while typing they keep the seller's order. Each row: **Desde** (whole number, suffix «unidades»), **Precio por unidad** (currency prefix «S/»), and a trash icon (44 pt touch target on mobile) that removes the row at once, announces «Tramo 2 quitado» and moves focus to the next row's **Desde** (or to **Agregar tramo** after the last row). Accessible names carry the row number: «Desde, tramo 2», «Precio por unidad, tramo 2», «Quitar tramo 2».
- A **Desde** above 99 shows, without blocking, «En el catálogo y en los pedidos por chat se piden hasta 99 unidades: este tramo solo se aplica en las ventas y pedidos que registras o editas tú.»
- **Agregar tramo** adds an empty row and focuses its **Desde**. At 5 rows it is replaced by «Llegaste al máximo de 5 tramos.» (initial value, adjustable), announced once; focus stays on the new row's **Desde**.
- **Listo** validates and, when everything is valid, applies the rows to the form (not to the server) and closes. A row with both fields empty is ignored; **Listo** with only empty rows leaves no volume prices and the link reads «+ Precios por volumen». With the sale price empty or invalid, **Listo** applies the rows checking everything except «below the sale price», which the form checks when saving.
- Errors show under the field with the typed text intact; focus goes to the first one; each is announced once; **Listo** keeps the panel open.
- **Cancelar** (web) or **X** (mobile), Esc, the scrim (web) or back (mobile) with changes asks «¿Descartar cambios?» («Se perderán los cambios que no guardaste.», **Descartar** / **Seguir editando**); without changes it closes.
- Opening moves focus to the first **Desde**; closing, in any way, returns it to the link.
- Nothing is sent to Yoyos from the panel; there is no loading or load-error state of its own. The form's save is what saves.

**Volume prices view of the unsaved variant dialog (web):**
- In the dialog of a «Nueva» row, the link does not stack a side panel on the dialog: it switches the dialog's content to the same tier rows, texts and validations as the panel, under the title «Precios por volumen · S / Azul».
- Its footer has **Confirmar** and **Volver**, not a second «Listo», so only one «Listo» is ever on screen (products.md precedent). **Confirmar** validates and returns to the variant view with the link updated; **Volver** returns without applying.
- Esc and the scrim act on the current view only: in the volume prices view they act as **Volver** (asking «¿Descartar cambios?» when rows changed); in the variant view they keep today's behavior of the dialog's **Cancelar**.
- Returning to the variant view moves focus to the link. The dialog's **Listo** applies prices, stock, SKU and the confirmed volume prices to the row; its **Cancelar** discards all of them.

**Web product page with options (variants table):**
- No volume price controls in the table or the bulk bar.
- When a sale price in the table (typed in the row or set by **Editar precio**) is not above the price of that variant's first tier (the one with the lowest **Desde**, which has the highest price), the price cell is marked with «Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.», as an invalid field. **Guardar cambios** sends nothing, shows «No se guardó: revisa 1 campo marcado.» and moves focus to the first marked cell. Nothing typed is lost.
- Recovery: the seller restores or raises that row's price (or removes the row from the bulk edit by typing its price back) and saves the rest; then changes that variant's price and volume prices together in its detail. For a «Nueva» row the dialog edits both without leaving the page.
- A refusal from core for the same reason (volume prices changed from another session) marks the same cell with the same text, with the form intact.
- The bulk **Editar precio** dialog applies as today; the marks appear on the rows when it closes.

**Mobile product with options («Variantes» list):**
- No volume price controls in the list or the bulk bar. **Editar precio** (in the **⋮** menu) applies as today and stays pending.
- Pressing the product's **Guardar** checks each pending sale price against that variant's first tier, as on web. A conflicting row is marked in its collapsed state, under its price, with «Precio por debajo de un precio por volumen (S/ 8.00 desde 10 unidades)»; nothing is sent; «No se guardó: revisa 1 variante marcada.» shows above **Guardar** and is announced, and the list scrolls to the first marked row. A refusal from core for the same reason marks the same row.
- Recovery: expanding the marked row shows the pending price with «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).» and the link «Precios por volumen · revisa 1 tramo»; the seller changes the price, the volume prices or both. On a saved row **Guardar variante** saves them; the other pending product edits stay pending, as products.md already guarantees. Then the product's **Guardar** saves the rest.
- A «Nueva» row's **Aplicar** checks its price against its volume prices like any other value and does not apply with a conflict. A bulk price on a «Nueva» row is caught by the product's **Guardar** as above.

**Seller sale:** no new element. Lines show the unit price and amount that the resolution gives for their quantity, with today's format.

**Order edit (web order view, mobile «Editar productos»):**
- While editing, each line whose quantity changed and whose variant has volume prices, and each new line, shows the resolved unit price («S/ 8.00 c/u») and amount for the new quantity; other lines keep their stored unit price. The totals show the existing estimate note «El total final se calcula al guardar con los precios vigentes.». On mobile the line card's unit price and amount follow the same rule, and this note is new: it shows under the totals of «Editando productos» while there are unsaved changes.
- After saving, both platforms show the stored amounts. When the stored total differs from the estimate shown when saving, the confirmation reads «Cambios guardados. El total quedó en S/ 96.00 con los precios vigentes.» instead of «Cambios guardados.» (web: the order's save notice; mobile: the existing saved notice, as a new text). The amount is the order total, delivery charge included. When the order also ends waiting for stock, both are said: «Cambios guardados. El total quedó en S/ 96.00 con los precios vigentes. El pedido queda esperando stock.» It is a polite announcement like «Cambios guardados.», never a blocking alert. A lower total with payments above it shows the existing «Exceso recibido» line; nothing else is added.
- The mentioned-price note follows the stored or estimated unit price: moving a line across a tier can make «El cliente mencionó S/ 8.00 por unidad» appear or disappear. That is the current rule, not a bug.

**Order review («Revisa el pedido», web and mobile):**
- A marked item whose quantity the seller corrects follows the order edit rule: if its variant has volume prices, its unit price and amount show the resolved price for the corrected quantity; otherwise the stored ones. The review's «Total» (on mobile, in the fixed bottom bar) is computed from those prices, and while there are corrections it carries «El total final se calcula al guardar con los precios vigentes.» under it.
- After **Confirmar revisión**, when the stored total differs from the total shown, the seller is told «El total quedó en S/ 96.00 con los precios vigentes.» where the review's confirmation is shown today (web: the order view's notice; mobile: the link card), before or with the link action, so the amount sent to the buyer is known. In the «Mientras revisabas…» case the existing summary already ends with the stored total («Total: S/ 120.00.»), and nothing else is added.
- A refused, not sent or in-doubt confirmation keeps today's texts; the estimate stays as it was.

**Catalog cart:** each line's unit price («c/u») and amount are the resolved ones for its quantity; no other price is shown.

## Rules

| Aspect | Behavior |
| --- | --- |
| Where volume prices live | On the variant. Each variant has its own, also when the product has several sizes at the same sale price. A product without options has them on its only variant, edited from the product form. |
| A tier | A minimum quantity («Desde») and a unit price. Applies to lines whose quantity is at least its minimum. |
| Resolution | The line's unit price is the price of the tier with the highest minimum the quantity reaches; below the lowest tier, the variant's sale price. Example with sale price S/ 10.00, tiers 10 → S/ 8.00 and 50 → S/ 6.00: 9 units S/ 10.00 (S/ 90.00); 10 S/ 8.00 (S/ 80.00); 49 S/ 8.00 (S/ 392.00); 50 S/ 6.00 (S/ 300.00); 200 S/ 6.00 (S/ 1,200.00). |
| Whole line | The tier price applies to every unit of the line, not only to the units above the minimum. 12 units at the 10 tier are 12 × S/ 8.00 = S/ 96.00. |
| Per line | Only the line's own quantity counts. 6 «M / Azul» and 6 «L / Azul» are two lines of 6; neither reaches a tier of 10. |
| Same everywhere | Seller sale (web and mobile), order edit and order review (web and mobile), chat messages (up to 99 units) and the catalog cart (up to 99 units) use the same resolution with the variant's current sale price and volume prices. The same variant and quantity cost the same in all of them at the same moment. |
| Who decides the price | Core resolves it when the line is created or its quantity changes. What a client shows is an estimate; the amounts core stores are the ones that count, as for every price today. |
| Stored, not recalculated | The resolved price is stored as the line's unit price, with its subtotal. Reading an order (detail, list, checkout, totals) never resolves again. No reference to the tier and no separate discount is stored: the charged price is the line's unit price. |
| Existing line | A line whose quantity does not change keeps its stored unit price, whatever happened to the variant's prices since. A quantity change resolves again only when the variant has volume prices at that moment; then it also takes the current sale price. A variant without volume prices keeps the stored price, as today. Undoing a chat message restores the line with the unit price it had, as today. |
| Accepted costs of the existing-line rule | A line sold at S/ 8.00 by a tier that was later removed keeps S/ 8.00 when its quantity is lowered to 5. A line of 3 at S/ 10.00 of a variant with tiers whose sale price is now S/ 11.00 takes S/ 11.00 for all units when changed to 4. The edit screen shows both before saving. |
| Mentioned price | The buyer's mentioned price remains a note and never changes the unit price; the tier does not change the mentioned price. The note shows when the mentioned amount differs from the stored unit price times its units, so «El cliente mencionó S/ 8.00 por unidad» disappears when the tier already charges S/ 8.00. |
| Money | A tier price is an exact unit price with two decimals; there are no percentages. The line amount is unit price × quantity, so nothing is rounded and the cart, the order and the checkout show the same totals. |
| 99-unit limit | A catalog line and a chat item go up to 99 units (message to order reports `quantity_above_limit` above that, unchanged), so tiers above 99 apply only to sales and order edits the seller makes. The chat limit is not lifted. |
| Lists and catalog prices | The seller's product list («Desde» the minimum), «Nueva venta» search results, the picker, the catalog and the AI assistant's product tools (**Buscar productos**, **Ver producto**) keep showing the sale price; a tier price never enters them. |
| Validation: quantity | **Desde** is a whole number from 2 to 9,999. «Desde 1» is refused: «Desde 2 unidades. Para 1 unidad se cobra el precio de venta.» |
| Validation: duplicate | Two tiers of a variant cannot start at the same quantity: «Ya hay un tramo desde 10 unidades.» on the second. |
| Validation: below sale price | Each tier price is greater than zero, has at most two decimals and is strictly lower than the variant's sale price: «Debe ser menor que el precio de venta (S/ 10.00).» |
| Validation: decreasing | Prices go strictly down as **Desde** goes up: «Debe ser menor que el precio desde 10 unidades (S/ 8.00).» on the higher tier. A tier that charges the same or more for buying more is a data-entry mistake. |
| Texts and currency | Every amount follows the shop's currency and money format. The pt-BR texts are written in implementation next to the existing translations, with the same meaning. |
| Validation: amount | Same limits as the sale price: up to 999,999,999.99, excess decimals refused, never rounded: «Usa como máximo 2 decimales.» Empty price or quantity in a row with the other filled: «Completa la cantidad y el precio.» |
| Where it is validated | The panel on **Listo**; the form again when saving (the sale price may have changed after **Listo**), marking the field as in every client-checkable error; core again on every save. Core is the source of truth; a refusal names the variant and the tier. |
| Changing the sale price | Lowering the sale price to or below a tier price marks it in the form and refuses the save, also from the bulk **Editar precio**. Nothing is adjusted automatically. |
| Removing volume prices | Removing every row and saving leaves the variant without them; the link reads «+ Precios por volumen» again. Orders already created do not change. |
| Variant without volume prices | Behaves exactly as today in every surface. |
| Inactive variant | Keeps its volume prices and they can be edited. No new line can be created with it, as today, so its tiers reach only kept lines: lowering a kept line of it in an edit or a review resolves with its tiers, by the existing-line rule (12 × S/ 8.00 lowered to 5 becomes S/ 10.00 when its tier starts at 10). |
| Generated variants | Volume prices travel with the sale price: combinations generated on create copy the base volume prices typed before adding options; combinations created by adding a value or an option copy them from the variant they take their prices from. **Quitar opciones** on an unsaved product restores the volume prices typed before adding options, with the prices. Variants that already exist keep their volume prices when options are added, renamed, reordered or a combination changes. |
| Parity | Web and mobile apply the same rules, limits and texts; core validates. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| **Listo** with an invalid row | The panel stays open, each wrong field with its text, typed values intact, focus on the first | Correct and press **Listo** again |
| Save with a sale price not above a tier (form check) | Nothing is sent; «No se guardó: revisa 1 campo marcado.»; the price field, the web table cell or the mobile collapsed row marked; on forms with the link, «Precios por volumen · revisa 1 tramo» | Change the price or the volume prices (see the web product page recovery) |
| Save succeeds | The form's usual confirmation («Producto guardado.», «Variante guardada.»); the link shows the saved count | Keep editing |
| Save refused by core for a volume price (changed from another session) | Nothing is saved; the form keeps every edit; the same marks as the form check | Same as above |
| Save not sent (no connection) | The form's existing message; volume prices stay as typed | Save again |
| Save in doubt | The form's existing in-doubt message, never «Guardado»; volume prices stay as typed | Save again: the values replace the stored ones, nothing duplicates |
| Leaving the form or the variant with unsaved volume prices | «¿Descartar cambios?», like any other field | **Descartar** / **Seguir editando** |
| Volume prices changed between the cart and **Continuar** | The order is created with the current prices; the checkout shows the stored total, as with any price change today | Review the total before confirming |
| Volume prices changed while the seller built a sale | The sale is stored with the current prices; web shows the stored amounts, mobile shows «Revisa el importe cobrado» when the total differs | Settle the difference in the chat |
| Volume prices or sale price changed while the seller edited an order | The edit is stored with the current prices; «Cambios guardados. El total quedó en S/ 96.00 con los precios vigentes.» | Settle the difference in the chat |
| Order edit not sent or in doubt | The existing edit messages; the estimate stays as it was | Save again or check, as today |
| An order from before the change | Shows its stored prices and total | — |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller (any user of the company) | Volume prices of the company's variants; resolved prices in sales and orders | Create, edit and remove volume prices; sell with them | See or use another company's volume prices: another company's variant behaves as non-existent, as today |
| Buyer in the catalog | The variant's sale price and the amounts of their own cart | Change quantities and see the total change | See a list of tiers, a wholesale label or an alternative price on any catalog screen |
| Buyer in the checkout | Stored unit prices and total of their order | Confirm | Change prices |

The volume prices are not secret: any buyer discovers them by raising a quantity, so the store may send them to the buyer's browser so the cart can compute its total. The rule is only that no catalog screen lists them.

## Information that is kept

- Per variant, its volume prices (minimum quantity and unit price) as the business's current configuration; editing replaces them. No history of earlier tiers is kept.
- In the order line, the unit price resolved when the line was created or its quantity last changed, with its subtotal (an agreement: it stays fixed). Nothing tells that it came from a tier.
- The catalog cart in the buyer's browser keeps what it keeps today; whatever price it shows is resolved again against the current sale price and volume prices when it refreshes and when the quantity changes, and core decides the price at **Continuar**. A price shown by the cart is never charged as such.
- Existing orders and variants need no conversion: variants start without volume prices.

## Vocabulary

- **Precios por volumen** (volume prices): the set of tiers of a variant. Interface: «Precios por volumen».
- **Tramo** (tier): one minimum quantity with its unit price. Interface: «tramo», «Agregar tramo», «Desde», «Precio por unidad».
- **Precio de venta**: the variant's normal unit price, charged below the lowest tier. Volume prices are also sale prices, never purchase prices.
- **Mentioned price**: what the buyer wrote in the chat; a note, not a price.

## Closed decisions

| Decision | Why |
| --- | --- |
| Only a price resolution, not a discounts module | The need is wholesale prices; any future pricing rule enters the same resolution |
| Volume prices hang from the variant | The price lives on the variant; a product-level tier would apply one size's wholesale price to another |
| One resolution for every entry point | The same product charged differently depending on where the line came from is a bug |
| Not shown in the catalog | The catalog shows the variant's price as today; the buyer only sees the cart total go down |
| Resolved once and stored as the line's unit price | A sale from yesterday must not change price when the shop edits its tiers today; the stored totals check keeps holding |
| Configured from a single grey link under **Precio de venta**, opening a panel | Most shops do not sell wholesale; it must add no visual weight. Tiers are sale prices, so the link belongs to the sale price |
| The tier applies to the whole line, by the line's own quantity | It is the common wholesale rule and keeps one price per line |
| Four data-entry errors refused (minimum 1, duplicate minimum, price not below sale price, prices not going down) | Each one is a data-entry mistake, not a decision |
| The chat price stays a note and the tier sets the unit price (decided by the review gate as the reading of founder decision 4, «manda el precio pactado por el vendedor»; pending founder confirmation, question 1) | There is no seller-agreed price in Yoyos for the tier to overwrite; the catalog stays the only price authority |
| A quantity change resolves again only for variants with volume prices (decided by the review gate, pending founder confirmation, question 2) | A variant without volume prices behaves exactly as today |
| Volume prices travel with the sale price when combinations are generated (decided by the review gate, pending founder confirmation, question 3) | The seller does not type the same thing for every size; tiers typed before adding options are not lost |

## Acceptance criteria

1. Variant «Polo básico · M» at S/ 10.00 with tiers 10 → S/ 8.00 and 50 → S/ 6.00: a seller's sale of 9 stores S/ 10.00 and S/ 90.00; of 10, S/ 8.00 and S/ 80.00; of 49, S/ 8.00; of 50 and of 200, S/ 6.00.
2. The same variant at 12 units gives S/ 8.00 and S/ 96.00 when created from web «Nueva venta», mobile «Nueva venta», the catalog cart with **Continuar**, a chat message «ponme 12 polos M», and when an existing line of 3 is changed to 12 in an order edit.
3. In the catalog cart, raising the line from 9 to 10 changes its unit price to S/ 8.00 c/u, its amount from S/ 90.00 to S/ 80.00 and the «Subtotal de productos» accordingly; the product page still shows S/ 10.00 and no catalog screen shows «tramo», «por volumen» or another price.
4. An order sold at 12 × S/ 8.00; the seller then changes the tier to S/ 7.00 and the sale price to S/ 11.00. The order still shows S/ 8.00, S/ 96.00 and its total in web, mobile and the checkout, and the stored totals check passes.
5. In that order the seller edits only the customer: the line keeps S/ 8.00. The seller changes the quantity to 20: before saving the line shows S/ 7.00 c/u and S/ 140.00 with «El total final se calcula al guardar con los precios vigentes.»; after saving it stores S/ 7.00.
6. Order with a line of 3 × S/ 10.00 of a variant without volume prices whose sale price is now S/ 11.00: changing the quantity to 4 shows and stores S/ 10.00 c/u and S/ 40.00, as today.
7. Order with a line of 12 × S/ 8.00 whose variant's tiers were removed afterwards: lowering it to 5 keeps S/ 8.00 c/u (S/ 40.00).
8. A WhatsApp order whose buyer wrote «a 7 soles» for a line of 12 charged S/ 8.00 by the tier: the line stays S/ 8.00, the note «El cliente mencionó S/ 7.00 por unidad» stays visible, and no price the seller set is overwritten because the chat price never sets the unit price. With «a 8 soles» the note is not shown.
9. Web order edit: the seller changes a line from 10 to 9 of a variant with a 10 tier; the screen shows S/ 10.00 c/u and S/ 90.00 before saving. If the tier was changed meanwhile to S/ 7.00 and the seller saves 12, the confirmation reads «Cambios guardados. El total quedó en S/ 84.00 con los precios vigentes.» (with no other lines or delivery charge). Mobile «Editar productos» shows the same estimate, the new estimate note and the same confirmation. If the order also ends waiting for stock, the confirmation adds «El pedido queda esperando stock.».
10. WhatsApp order with a «Con duda» line «Polo básico · M» ×3 at S/ 10.00 (tiers 10 → S/ 8.00): in «Revisa el pedido» the seller corrects it to 12; the line shows S/ 8.00 c/u and S/ 96.00, the «Total» shows S/ 96.00 (no delivery) with the estimate note, on web and on mobile's bottom bar. If the tier changed to S/ 7.00 before **Confirmar revisión**, the seller is told «El total quedó en S/ 84.00 con los precios vigentes.» and the link action runs; with a message arriving meanwhile that only added another item, the «Mientras revisabas…» summary names the stored total instead.
11. A kept line 12 × S/ 8.00 of a variant deactivated afterwards, still with its tier from 10: lowering it to 5 in an edit shows and stores S/ 10.00 c/u.
12. Web product form without options: only the grey link «+ Precios por volumen» under **Precio de venta** is visible; nothing else about volume prices appears until it is clicked. With two tiers it reads «Precios por volumen · 2 tramos». The same on the web variant detail, the mobile product form and the mobile variant row.
13. In the panel, tiers «10 → S/ 8.00» and «10 → S/ 7.00» are refused on **Listo** with «Ya hay un tramo desde 10 unidades.» on the second; «10 → S/ 10.00» with sale price S/ 10.00 with «Debe ser menor que el precio de venta (S/ 10.00).»; «10 → S/ 8.00» and «50 → S/ 8.00» with «Debe ser menor que el precio desde 10 unidades (S/ 8.00).» on the 50 row; «Desde 1» with «Desde 2 unidades. Para 1 unidad se cobra el precio de venta.». The typed values remain.
14. A request that bypasses the clients with any of those four errors is refused by core on save with the variant and the tier marked; nothing of the product is saved.
15. New product: the seller opens the panel before typing a sale price, adds «10 → S/ 8.00» and presses **Listo**: it applies, the reference reads «Escribe el precio de venta para compararlos.». Typing S/ 7.00 as sale price and saving sends nothing, marks **Precio de venta** with «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).» and the link with «Precios por volumen · revisa 1 tramo».
16. Web product with options, saved «S / Azul» has a tier at S/ 8.00. The seller bulk-edits the price of «S / Azul» and «M / Azul» (no tiers) to S/ 7.00 and edits the product name: **Guardar cambios** sends nothing, the «S / Azul» price cell is marked with its text and focused. The seller types S/ 10.00 back in that cell and saves: the name and «M / Azul» at S/ 7.00 are saved. Then, in the «S / Azul» detail, setting the price to S/ 7.00 and the tier to S/ 6.00 saves both.
17. Web «Nueva» row dialog: **+ Precios por volumen** switches the dialog to the volume prices view with **Confirmar** and **Volver** and no second «Listo»; Esc with typed rows asks «¿Descartar cambios?» and **Descartar** returns to the variant view with focus on the link; Esc there cancels the dialog as today.
18. Mobile product with options: saved «S / Azul» has a tier at S/ 8.00. The seller selects «S / Azul» and «M / Azul» (no tiers), applies **Editar precio** S/ 7.00 and presses **Guardar**: nothing is sent, «No se guardó: revisa 1 variante marcada.» is announced, the collapsed «S / Azul» row shows «Precio por debajo de un precio por volumen (S/ 8.00 desde 10 unidades)» and the list scrolls to it. Expanding it, setting the tier to S/ 6.00 and pressing **Guardar variante** saves that row; **Guardar** then saves «M / Azul» at S/ 7.00.
19. A variant with a tier «Desde 100 → S/ 5.00»: the panel shows the non-blocking 99-unit hint; a web sale of 100 stores S/ 5.00; a chat message asking for 100 of it changes nothing and reports the existing quantity limit; the catalog cannot go above 99.
20. Mobile saved variant row: changing only its volume prices enables **Guardar variante**, and collapsing the row asks «¿Descartar cambios?». Returning from the «Precios por volumen» screen leaves the same row expanded with its typed price and the list at the same position.
21. New product with sale price S/ 10.00 and tiers «10 → S/ 8.00»: adding the option Talla with S, M, L gives the three combinations the same tier; **Quitar opciones** brings back the sale price and the tier. On a saved product, adding the value XL copies the price and tiers of the variant it takes its prices from.
22. A variant without volume prices sells, edits and appears in the catalog exactly as before, with the same amounts.
23. Company A's variant tiers are neither readable nor applied for company B: B cannot read or save them through A's variant id (it answers as non-existent), and B's sales of its own variant ignore A's tiers.
24. Closing the panel with typed rows asks «¿Descartar cambios?»; **Seguir editando** keeps them; **Descartar** leaves the link as it was and returns focus to it.
25. Saving the product in doubt shows the existing in-doubt message, never «Producto guardado.»; saving again leaves exactly the typed tiers, not duplicated.

## Questions decided by the review gate

Decided by both reviewers (UX/UI gate, approved in round 3; product gate, approved in round 4), acting as the founder's answers; the founder confirms them in the final pull request.

| Question | Answer | Reason | Discarded alternatives |
| --- | --- | --- | --- |
| 1. How decision 4 («manda el precio pactado por el vendedor») applies, given that the chat price is only a note and no seller-set line price exists | The tier always sets the unit price of lines built from the catalog price, in every entry point including chat; the mentioned price stays a note, never touched by the tier, shown when it differs from the charged price | Memory and docs record that chat prices never change prices and the catalog is the only price authority; the tier overwrites nothing the seller set, because nothing is set | A line with a mentioned price ignores the tiers (charges the buyer more than both the tier and what they said); a seller-set unit price now (new feature on four screens, against decision 1 and keeping scope small; listed in Out of this version) |
| 2. What a quantity change does to an existing line | Resolves again only when the variant has volume prices at that moment; otherwise keeps the stored price | Honors decision 6 and the founder's criterion that a variant without tiers behaves exactly as today | Always resolve again (a sale price changed since the sale would enter any quantity edit, also for shops that never use volume prices) |
| 3. Whether generated combinations copy volume prices | Yes, wherever the sale price is copied, and **Quitar opciones** restores them | The seller does not type the same tiers for every size, and tiers typed before adding options are not lost out of sight | Start without tiers (12 combinations need 12 configurations; tiers typed before options would be discarded) |

## Decided unless objected

- The tier price applies to every unit of the line once the minimum is reached, and only the line's own quantity counts (different sizes are not added up).
- Up to 5 tiers per variant (initial value, adjustable); **Desde** from 2 to 9,999.
- Web opens a side panel; mobile opens a full screen «Precios por volumen» with the same rows and texts; the web unsaved variant dialog switches its own content instead of stacking a panel. **Listo** / **Confirmar** apply to the form; the form's save is what saves.
- No mark on sale or order lines saying a volume price applied; the line just shows its unit price.
- The cart shows the resolved unit price and amount with no struck-through or alternative price; the product page keeps the sale price.
- Volume prices may reach the buyer's browser so the cart computes its total locally; they are not secret, only not listed.
- Chat messages (message to order) are an entry point and use the same resolution; undoing a message restores the line's previous price.
- Lowering the sale price to or below a tier is marked in the form and refuses the save; nothing is adjusted automatically. On the web product page with options the conflicting price cell is marked, on the mobile «Variantes» list the collapsed row is marked, and the seller fixes price and tiers together in the variant (web detail or dialog, mobile expanded row).
- Order edits and the order review, on web and mobile, show the estimated resolved price before saving and name the stored total after saving when it differs.
- A cart whose tiers changed since the buyer left it shows the new prices on refresh with no notice, as any price change today.
- No volume price controls in the variants table or its bulk bar.
- Technical, to be resolved in implementation: how the cart and the seller's clients (product page, sale, order edit) get the tiers, and where they are stored.
