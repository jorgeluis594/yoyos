# Stock adjustments and movement history: product definition

**Status:** definition ready to implement. Today a variant's stock lives in the company's main warehouse and the seller can only replace its count («Precio y stock» card on web, product form or variant row on mobile, the assistant's `editar_variante`); orders deduct it and cancellations or order edits return it, and none of this leaves a trace ([Products](../products.md#rules), [Orders · Stock deduction](../orders.md#stock-deduction)). This draft adds stock adjustments and a movement history on web and mobile and complements those two documents. Todoist 6jCVFFGvmRFcXFP3. UI reference: the mockups approved by the founder on 18/12/2026, described in the task. 19/12/2026; questions answered by the review gate on 19/12/2026 (see [Questions decided by the review gate](#questions-decided-by-the-review-gate)).

## Problem and situation

A seller of «Polo básico» receives 12 more «M / Azul» from her supplier on a Tuesday afternoon. To record them she opens the product, reads that it has 8, adds 12 in her head and types 20; if a catalog sale took one unit while she was doing the math, the count is now wrong and nobody knows. When two shirts arrive stained she types 18 again with no place to say why. A week later the count does not match the shelf and she cannot tell whether a sale, a cancellation, her own edit or her partner's moved it. And her manual increase does not serve the order that was «Esperando stock» for that same variant: the order waits for the recovery job, and a newer sale can take the units first.

## Goal

The seller records an adjustment (add or subtract units on one or several variants, with an optional note) from web or mobile, and sees, for each variant, every stock movement since the feature is deployed: sales with their origin, cancellations, order edits, adjustments, manual count edits and initial stock, with the quantity, the resulting stock, the note, who and when.

Hypothesis: if it works, sellers stop retyping totals to record arrivals and losses; it would show as adjustments outnumbering manual count edits within four weeks, and as waiting orders being deducted at the moment of an addition instead of by the recovery job.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller receiving goods from a supplier, in the store or at home | Add the units that arrived to several variants at once, without doing the math | «Nuevo ajuste», web and mobile |
| Seller who found broken, lost or gifted units | Subtract them and say why | «Nuevo ajuste», web and mobile |
| Seller whose count does not match the shelf | See what moved one variant's stock, when and by whom | «Movimientos de stock» filtered by the variant, web and mobile |
| Seller answering a customer in the chat | Nothing new: sales keep working as today | — |

## First-version scope

- **Adjustment:** add or subtract a positive number of units on one or several variants of the company, with one optional note, saved all or nothing, from the web panel and the mobile app. One adjustment logic in core; web and mobile are two screens over it.
- **History:** «Movimientos de stock» inside Productos on web and mobile, one row per movement and variant, newest first, filtered by variant and by type.
- **Every stock change becomes a movement:** sales (with their origin), cancellations, order edits, adjustments, manual count edits and initial stock. Order deduction rules do not change; only the record is added.
- **Adding units serves waiting orders:** an adjustment that adds units serves the orders «Esperando stock» for those variants in the same step, as cancellations already do.
- **Entry points:** **Movimientos de stock** from the product list (web) and the Productos tab (mobile); **Ver movimientos** from the variant's stock in the product form.
- **Meeting points with other features:**
  - Making the manual count edit serve waiting orders belongs to Todoist 6hwgCJh37mMQ3fRV; this feature records that edit as a movement and leaves its serving behavior as it is today, so that task only adds the serving.
  - Assistant (MCP) tools for adjustments are another task; the assistant's existing stock writes (`editar_variante`, product creation) are recorded as movements here, so that task only adds a tool.

## Out of this version

- Assistant (MCP) tools to record adjustments or read movements. Trigger: a seller asking the assistant for them.
- Export to Excel, average cost, reconstructing movements from before the deployment. Trigger: a seller asking for stock reports.
- Warehouse management, transfers, physical count («fijar al conteo»). Trigger: the warehouses feature.
- Manual count edits serving waiting orders: Todoist 6hwgCJh37mMQ3fRV.
- Filtering the history by date, by sale origin, by product (all its variants) or by user. Trigger: a seller with too many movements to find one by variant and type.
- Editing or voiding an adjustment; an error is corrected with another adjustment.
- A catalog of reasons; the note is free text.
- Showing the customer's name on catalog and WhatsApp sales; the order link leads to it.

## Flow

### Recording an arrival (usual path, web)

1. Productos → **Movimientos de stock** → **Nuevo ajuste**.
2. The seller types «polo» or a SKU in **Agregar variante**; the results list products with their variants, each with its current stock. She picks «Polo básico · M / Azul» and «Polo básico · L / Azul»: the form shows «Polo básico» as a header with the two variants as rows, each with «Stock actual 8», a signed quantity starting empty and the resulting stock.
3. She types 12 in «M / Azul» and 6 in «L / Azul»; each row shows «8 → 20» and «3 → 9». She types the note «Llegó pedido del proveedor».
4. **Guardar ajuste**. The toast reads «Ajuste guardado: 2 variantes actualizadas.» and the screen returns to «Movimientos de stock» without filters, which shows the two new rows on top. An order «Esperando stock» for 2 «M / Azul» is deducted in the same step.

### Recording a loss (mobile)

1. Productos tab → **Movimientos de stock** → **Nuevo ajuste**.
2. **Agregar variante** opens a search sheet; she picks «Polo básico · M / Azul».
3. She taps **−** twice: the quantity reads «−2» and the row «20 → 18». Note «Manchados en la vitrina».
4. **Guardar ajuste**; the history opens without filters, the toast «Ajuste guardado: 1 variante actualizada.» confirms and the top row shows «−2».

### From a variant

1. In the product form, next to the variant's stock (web: the «Precio y stock» card of a product without options, or its panel with one variant open; mobile: the product form of a product without options or the variant's inline editor), **Ver movimientos** opens «Movimientos de stock» filtered by that variant.
2. **Nuevo ajuste** from that filtered history opens the form with that variant already added.

### Alternative paths

- **A subtraction would leave stock below zero:** nothing is saved; the toast names the problem and the row is marked with the current stock; every typed value stays.
- **Stock changed while she typed:** the adjustment adds or subtracts on the stock at the moment of saving, not on the stock shown when the row was added; the history shows the real resulting stock.
- **No response:** the form locks with everything typed and a notice on the form offers **Reintentar**, which resends that same adjustment; it never saves twice (see [In doubt](#in-doubt)).
- **Leaving with rows added:** «¿Descartar ajuste?» asks before losing the work.

## Screens

### «Movimientos de stock» (web)

- Route inside Productos, reached from the product list header by the secondary button **Movimientos de stock** next to **Gestionar categorías**, and from **Ver movimientos** of a variant. Breadcrumb Productos › Movimientos de stock; title «Movimientos de stock»; main action **Nuevo ajuste**.
- Filters: **Variante** (a design-system combobox that searches by product name or SKU and lists «Producto · combinación», or the product name alone for a product without options; inactive variants included and marked «Desactivada») and **Tipo** (a design-system select: «Todos los tipos», «Ventas», «Cancelaciones», «Ediciones de pedido», «Ajustes», «Ediciones de stock», «Stock inicial»). «Ventas» is one type whatever the origin. Filters live in the address, so going back to the page and reloading keep them; **Quitar filtros** clears both.
- One row per movement and variant, never grouped by adjustment or order, newest first, 20 per page with numbered pages. Columns:

| Column | Content | Example |
| --- | --- | --- |
| Fecha | Day and time in the business time zone | «18/12/2026 16:42» |
| Producto | Product name and combination, wrapping, never cut | «Polo básico · M / Azul» |
| Tipo | Type, and the origin for a sale | «Venta · WhatsApp», «Ajuste» |
| Cantidad | Signed units, green text for additions and plain for subtractions, never color alone | «+12», «−2» |
| Stock | Stock of the variant right after the movement | «20» |
| Nota | The adjustment's note, complete, wrapping; «—» when empty or not an adjustment | «Llegó pedido del proveedor» |
| Usuario | Who moved it (see [Rules](#rules)) | «Rosa Quispe», «Cliente» |
| Referencia | For a sale, cancellation or order edit, a link «Pedido #1001» that opens the order; empty otherwise | «Pedido #1001» |

- States: loading (table skeleton); no movements yet «Todavía no hay movimientos de stock. Aparecen cuando vendes, cancelas una venta o ajustas el stock.» with **Nuevo ajuste**; no results for the filters «No hay movimientos con estos filtros.» with **Quitar filtros**; a variant filter with no movements «Esta variante todavía no tiene movimientos.» with **Nuevo ajuste**; load failure «No pudimos cargar los movimientos.» with **Reintentar**, never an empty table.

### «Nuevo ajuste» (web)

- Page Productos › Movimientos de stock › Nuevo ajuste. Main action **Guardar ajuste**, disabled until there is at least one row; **Cancelar** returns to the history.
- **Agregar variante**: a design-system combobox searching by product name or SKU, listing each variant with its current stock («M / Azul · 8 en stock»); inactive variants and hidden products appear and can be adjusted, marked «Desactivada» / «Oculto». A variant already in the adjustment appears disabled with «Ya está en el ajuste». Search states: loading «Buscando…»; no results «No encontramos productos con «polo».»; load failure «No pudimos buscar. Revisa tu conexión.» with **Reintentar**, never an empty list.
- Rows grouped by product: the product name is a header; each added variant is an editable row with the combination (a product without options has no header: its single row shows the product name instead of the combination), «Stock actual 8», the signed quantity (a number field with **−** and **+** buttons that accepts typed values such as «12» or «-2»), the resulting stock «8 → 20» and a trash icon **Quitar**. Removing the last variant of a product removes its header.
- **Nota** (optional, up to 500 characters, initial value adjustable) below the rows, one note for the whole adjustment.
- Validation before sending, shown in the row: an empty or zero quantity «Escribe cuántas unidades sumar o restar.»; a non-whole number «Usa un número entero.»; a subtraction larger than the stock shown «Quedan 3. No puedes restar 5.».
- Up to 50 variants per adjustment (initial value adjustable); at the limit **Agregar variante** is disabled with «Llegaste al máximo de 50 variantes por ajuste.».
- Every notice, error or success, is a toast; the affected rows are marked in place with their reason, and the reason is announced to screen readers together with the toast. The success toast shows on the history, since the form closes on save. The in-doubt state also has a notice on the form itself (see [In doubt](#in-doubt)).
- Accessibility: each row's quantity field and **−** / **+** buttons name their variant («Cantidad para M / Azul», «Restar 1 a M / Azul», «Sumar 1 a M / Azul»; the product name for a product without options). The green of «+12» in the history has a contrast of at least 4.5:1 in light and dark, like the existing marks, and the sign carries the meaning, never the color alone.
- Leaving or **Cancelar** with rows added asks «¿Descartar ajuste?» («Se perderán las variantes y cantidades que agregaste.», **Descartar** / **Seguir editando**); closing or reloading the tab shows the browser's warning. Nothing is kept as a draft.

### «Movimientos de stock» (mobile)

- Reached from the Productos tab header by an icon button with the accessible name «Movimientos de stock», immediately left of **+** (on Android the printer button stays left of it; on iOS, where there is no printer button, it is the only icon left of **+**), and from **Ver movimientos** of a variant. Full screen without the tab bar; title «Movimientos de stock»; main action **Nuevo ajuste** in the header.
- Filters as chips under the title: «Variante» opens a search sheet with the same search as web; «Tipo» opens a sheet with the same seven options. An applied filter shows its value in the chip with a clear icon.
- Compact rows: product and combination, type (with origin for a sale), signed quantity, resulting stock and date. Tapping a row opens a bottom sheet with the full detail: date and time, note, user and, when there is one, **Ver pedido #1001**, which opens the order.
- 20 per page with **Cargar más**. If the next page fails, the loaded rows stay and the foot of the list shows «No pudimos cargar más movimientos.» with **Reintentar**. The same states and texts as web; pull to refresh. Going back from an order or the sheet keeps filters, loaded rows and position.

### «Nuevo ajuste» (mobile)

- Full screen without the tab bar. **Agregar variante** opens a search sheet (product name or SKU) listing variants with their stock, with the same search states and texts as web; tapping one adds it and closes the sheet.
- Rows grouped by product, each with the combination, «Stock actual 8», the signed quantity control **−** / **+** with keyboard entry, reusing the design-system `quantity-stepper` (the value reads «−2» or «+12»; the same accessible names as web), «8 → 20» and **Quitar**. **Nota** below. **Guardar ajuste** at the bottom, disabled until there is a row. Controls at least 44 px tall.
- The same validation, limits, texts, discard confirmation and in-doubt behavior as web.
- Notices use a new toast of the mobile design system (`components/ui`), announced to screen readers; not `ToastAndroid` nor `Alert`. Any action that must stay reachable, like **Reintentar** in doubt, lives on the screen, never only in the toast.

### Changes to existing screens

- Web product list header: secondary button **Movimientos de stock** next to **Gestionar categorías**.
- Mobile Productos tab header: icon button «Movimientos de stock».
- Web «Precio y stock» card (product without options) and its panel with one saved variant open; mobile product form of a product without options and inline editor of a saved variant: a text link **Ver movimientos** next to the stock field. «Nueva» rows and unsaved products have no link. On web, if the form has unsaved changes, the usual «¿Descartar cambios?» asks first because the page is left; on mobile the history opens over the form, which keeps its unsaved changes, so nothing is asked.
- The manual stock field, its validation and its texts do not change.

## Rules

| Aspect | Behavior |
| --- | --- |
| What a movement is | One change of one variant's stock: signed quantity, resulting stock, type (and origin for a sale), reference to the order or the adjustment, user when there is one, and the moment. Every stock change creates exactly one movement per variant; there is no stock change without a movement and no movement without a change. |
| Types | **Venta**: units an order deducts (its first deduction, shipping, delivering, immediate sale, a waiting order served by a restock or by the recovery job, and later deduction of units an edit left pending), with the order's origin as the orders list names it: «Catálogo», «WhatsApp» or «Registrada por el vendedor». **Cancelación**: units a cancellation returns. **Edición de pedido**: the difference an edit of an already deducted order returns or takes when it is saved. **Ajuste**: an addition or subtraction recorded in «Nuevo ajuste», with its note. **Edición de stock**: the difference when the seller (or the assistant through `editar_variante`) replaces the count. **Stock inicial**: the stock a variant is created with, and each variant's count at deployment. |
| One sale, one movement | An order that deducts 2 units of «M / Azul» creates one movement of −2, not two of −1. An order with 3 variants creates 3 movements. |
| Quantity in an adjustment | Whole number other than 0. A positive value adds, a negative one subtracts. Example: «M / Azul» at 8, +12 → 20; «L / Azul» at 3, −2 → 1. There is no «set to count». |
| On which stock | The stock at the moment of saving, not the one shown when the row was added. Example: the form showed 8, a sale took 1, the seller adds 12: the result is 19 and the history shows «+12 · 19». |
| All or nothing | An adjustment with several rows saves every row or none. A variant appears at most once in an adjustment. |
| Never negative | A subtraction that would leave a variant below 0 rejects the whole adjustment and no stock changes. |
| Additions serve waiting orders | Saving an adjustment that adds units serves, in the same step, the orders «Esperando stock» that contain those variants, oldest first, as a cancellation does ([Orders · Stock deduction](../orders.md#stock-deduction)). The deductions appear as «Venta» movements right after the «Ajuste». Subtractions never touch orders already deducted. |
| Manual count edit | Unchanged: it replaces the count, publishes no restock and serves no waiting order in the same step (Todoist 6hwgCJh37mMQ3fRV). It now records an «Edición de stock» movement with the difference against the stock at the moment of saving. Example: the field showed 10, a sale took 1, the seller saves 12: the movement is +3 · 12. Saving without changing the count records nothing. |
| Initial stock | Creating a variant with stock above 0 records «Stock inicial» with that quantity. A variant created with 0 records nothing. |
| History start | The history starts on deployment day; movements before it are not reconstructed. On deployment, each variant with stock above 0 gets one «Stock inicial» movement with that count, dated the moment of deployment and without a user. Example: «M / Azul» at 7 shows «Stock inicial +7 · 7», user «—». |
| Note | Optional, free text up to 500 characters, one per adjustment, shown on each of its rows. Only adjustments have a note. |
| Date | The moment of saving; it is not asked. Shown in the business time zone (`America/Lima`). |
| User shown | Ajuste, Edición de stock and Stock inicial: the user who saved. Venta with origin «Registrada por el vendedor»: the order's seller. Venta with origin «Catálogo» or «WhatsApp»: «Cliente», without the customer's name. Cancelación and Edición de pedido: the user who cancelled or edited. A write by the assistant shows the user who connected it. A movement without a user (the deployment load) shows «—». |
| Immutable | A movement and an adjustment are never edited or voided. A mistake is corrected with another adjustment. |
| Inactive and hidden | Inactive variants and variants of hidden products can be adjusted and appear in the history with their marks. |
| Deleting a variant | The deletion conditions do not change (never in an order, stock 0, not the only variant). A deleted variant's movements are deleted with it: by those conditions they hold no sale (only initial stock, adjustments or count edits that net to 0), and it is no longer offered in the variant filter. |
| Order rules | Deduction, restoration, all-or-nothing, oldest first and the recovery job do not change; only the movement is added. |
| Consistency | For each variant, the sum of its movements equals its current stock. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Adjustment saved | Toast «Ajuste guardado: 2 variantes actualizadas.» («1 variante actualizada.»); back to «Movimientos de stock» with the new rows on top | Keep working |
| A subtraction would leave stock below 0 (also because a sale took units meanwhile) | Nothing saved. Toast «No se guardó el ajuste: «Polo básico · M / Azul» tiene 3 y no puedes restar 5.»; with several rows «No se guardó el ajuste: 2 variantes quedarían con stock negativo. Revisa las filas marcadas.» The rows are marked «Quedan 3» and their «Stock actual» shows the current value; everything typed stays | Change the quantity or remove the row and save again |
| A variant was deleted, or belongs to another company | Nothing saved. Toast «No se guardó el ajuste: una variante ya no existe. Quítala y guarda otra vez.»; the row is marked «Ya no existe» | **Quitar** and save again |
| Total stock out of range | Nothing saved. Toast «El stock total del producto supera el máximo permitido. Revisa las cantidades.»; the row is marked | Lower the quantity |
| Not sent (offline) | Toast «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.»; form intact | **Reintentar** |
| In doubt (sent, no response) | See [In doubt](#in-doubt): the form locks and shows a persistent notice with **Reintentar** | **Reintentar** or **Cancelar** |
| Additions saved but serving waiting orders failed | The adjustment is saved and the success toast shows; the waiting orders show «Descontando stock» and the recovery job deducts them within about a minute | Nothing |
| History fails to load | «No pudimos cargar los movimientos.» with **Reintentar**, never an empty list | **Reintentar** |
| Leaving the form midway | «¿Descartar ajuste?»; nothing is kept as a draft | **Descartar** / **Seguir editando** |
| A stock change cannot record its movement | The change is not saved either: the sale, cancellation, edit or count edit fails or retries exactly as when its stock write fails today | As today |

A late response from an earlier attempt never changes the screen; only the response to the visible attempt does.

### In doubt

The same on web and mobile. It is the only state where the form cannot be edited, so a retry always sends exactly what was first sent.

1. The adjustment was sent and no response arrived (timeout, connection lost after sending). The toast reads «No sabemos si el ajuste se guardó.».
2. The form locks: quantities, note, **Agregar variante** and **Quitar** are read-only, and **Guardar ajuste** is replaced by **Reintentar**. A notice on top of the form (design-system alert, not a toast, so it does not close by itself) reads «No sabemos si el ajuste se guardó. Toca «Reintentar»: si ya se guardó, no se registra dos veces.». The notice is announced to screen readers and receives focus when it appears.
3. **Reintentar** resends the same adjustment, recognized as the same attempt:
   - It had been saved: toast «Este ajuste ya estaba guardado.» and the screen returns to the history without filters. Stock changed once.
   - It had not been saved and now saves: the usual success.
   - It is now rejected (for example a sale took the units meanwhile): the usual known rejection; the form unlocks with the rows marked and everything typed.
   - Still no response: the form stays locked with the notice.
4. **Cancelar** (or leaving) asks «¿Descartar ajuste?» with «Puede que ya se haya guardado. Revisa «Movimientos de stock» antes de registrarlo otra vez.», **Descartar** / **Seguir editando**. After discarding, the history shows whether it was saved.

Not sent (offline, never left the device) is not in doubt: the form stays editable and **Reintentar** sends what is on screen.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Any user of the company | All of the company's movements | Record adjustments, filter the history | Edit or void a movement or adjustment; see another company's data |
| Buyer | Nothing new | — | See stock movements, notes or who moved stock |
| AI assistant | Nothing new | Its existing stock writes are recorded as movements | Record adjustments or read movements (out of scope) |

The company and the user come from the session, never from the request; a variant of another company behaves as non-existent. Movements are company data under the same isolation as stock.

## Information that is kept

- Each movement is kept as long as its variant exists, with its variant, signed quantity, resulting stock, type, origin for a sale, order or adjustment reference, user and moment. It describes what happened and never changes; renaming the product or the combination shows the current name.
- The adjustment keeps its note, user and moment; it is shown only through its movements.
- The user shown is the current name of that user; «Cliente» is not a user.
- Nothing is copied into orders. Nothing is stored on the phone; the form is not a draft.
- Existing data: nothing before deployment is reconstructed; each variant with stock gets its count at deployment as a «Stock inicial» movement without a user. There are no businesses in production, so there is no transition period.

## Vocabulary

- **Movimiento de stock**: any change of a variant's stock, with its type. Interface: «Movimientos de stock».
- **Ajuste**: an addition or subtraction of units recorded in «Nuevo ajuste», with an optional note. Never «recuento» or «inventario».
- **Edición de stock**: the seller replacing a variant's count in the product form. It is not an adjustment: it does not ask for an amount, has no note and does not serve waiting orders.
- **Stock resultante**: the variant's stock right after the movement. Column «Stock».
- **Origen**: for a sale, «Catálogo», «WhatsApp» or «Registrada por el vendedor», derived from the order and named as in the orders list «Origen» filter («Registrada», feminine, agrees with «Venta»).

## Closed decisions

| Decision | Why |
| --- | --- |
| Only add and subtract positive quantities; no set-to-count or physical count | Founder decision in the task; keeps one meaning per movement |
| Adjustments act on the main warehouse, never shown or chosen | There is one warehouse per company and no warehouse feature |
| All or nothing; a variant once per adjustment | Founder decision; a half-saved arrival is worse than none |
| Never negative stock; a subtraction that would go below 0 rejects the whole adjustment | Founder decision; same rule as orders |
| Free optional note, no reason catalog; date is the moment of saving | Founder decision; keeps the form short |
| Adjustments are never edited or voided; corrected with another adjustment | Founder decision; the history describes what happened |
| Adding stock publishes the restock event and serves waiting orders at once | Founder decision; docs/orders.md asks for it |
| No stock change without a movement, through one operation with no exceptions | Founder decision; the sum of movements must match the stock |
| Order deduction rules do not change | Founder decision; only the record is added |
| Company and user from the session | Founder decision; tenant isolation |
| Manual count edit keeps its current behavior | Its serving of waiting orders is Todoist 6hwgCJh37mMQ3fRV |
| History one row per movement and variant; one sale of N units of a variant is one movement | Approved mockups |
| «Ventas» is one type in the filter; catalog and WhatsApp sales show «Cliente» | Approved mockups |
| Published mobile keeps working; contract changes are additive | Founder rule |

## Acceptance criteria

1. «Polo básico · M / Azul» has 8 and «L / Azul» 3. The seller saves +12 and +6 with the note «Llegó pedido del proveedor»: stock is 20 and 9, the toast reads «Ajuste guardado: 2 variantes actualizadas.» and the history shows two «Ajuste» rows «+12 · 20» and «+6 · 9» with the note and her name.
2. «M / Azul» has 3 and «L / Azul» 9. An adjustment of −5 and +2 is rejected: neither stock changes, the toast names «M / Azul», that row is marked «Quedan 3» and both quantities and the note stay typed.
3. The form shows «M / Azul» at 4; a catalog sale takes 2 before she saves −3: the adjustment is rejected with «Quedan 2» and nothing changes.
4. Order #1010 waits for 2 «M / Azul», stock 0. An adjustment of +5 deducts #1010 in the same step: the order is no longer «Esperando stock» when the seller opens it, and the history shows «Ajuste +5 · 5» followed by «Venta · Registrada por el vendedor −2 · 3 · Pedido #1010».
5. A catalog order of 2 «M / Azul», a WhatsApp order of 1 and a manual order of 3 are paid: the history shows «Venta · Catálogo −2», «Venta · WhatsApp −1» and «Venta · Registrada por el vendedor −3», the first two with user «Cliente» and the third with the order's seller. Cancelling each one shows a «Cancelación» with +2, +1 and +3 and the user who cancelled.
6. A deducted order with 3 «M / Azul» is edited to 1: the history shows «Edición de pedido +2» with the order reference.
7. The seller types 12 in the stock field of a variant at 10 and saves: the history shows «Edición de stock +2 · 12», and a waiting order for that variant is still served by the recovery job, as today.
8. A product is created with «S / Negro» at 5 and «M / Negro» at 0: the history shows one «Stock inicial +5 · 5» and nothing for «M / Negro».
9. For every variant, the sum of its movements equals its current stock after a mix of sales, cancellations, order edits, adjustments and count edits.
10. A test fails if any code outside the movement operation writes the stock.
11. From the variant «M / Azul» in the product form, **Ver movimientos** opens the history filtered by that variant; **Nuevo ajuste** from there opens the form with «M / Azul» added.
12. Filtering by «Ventas» shows catalog, WhatsApp and manual sales together and nothing else; a filter with no matches shows «No hay movimientos con estos filtros.» with **Quitar filtros**.
13. The seller saves an adjustment and the response is lost: the form locks with the notice «No sabemos si el ajuste se guardó…» and **Reintentar**, still there after the toast closes. She taps **Reintentar**: stock changes once and the toast reads «Este ajuste ya estaba guardado.».
14. With two variants added, she taps **Cancelar**: «¿Descartar ajuste?» asks; **Seguir editando** keeps the rows and quantities.
15. On mobile, tapping a «Venta · WhatsApp» row opens the sheet with date, user «Cliente» and **Ver pedido #1001**; going back keeps the filters and the scroll position.
16. A user of another company cannot see these movements nor adjust these variants; the variant behaves as non-existent.
17. A mobile build published before this feature keeps listing, creating and editing products and orders.
18. docs/products.md documents adjustments and movements, and docs/assistants.md no longer says that stock cannot be added by hand.
19. At deployment «M / Azul» has 7: its history starts with «Stock inicial +7 · 7», user «—», dated the deployment; a variant at 0 gets nothing.
20. On mobile, a rejected adjustment shows the error in the new design-system toast, read by the screen reader together with the marked row's reason; a saved one shows «Ajuste guardado…» as a toast over the history.

## Questions decided by the review gate

Answered by the product and UX/UI review gate (reviewer), 19/12/2026, acting for the founder, and approved in round 2; the founder confirms them in the final pull request.

1. **How a variant's stock at deployment appears in its history.** Answer: option 1, each variant with stock above 0 gets one «Stock inicial» movement with that count, dated the deployment, user «—». Reason: every history starts from a known count, «sum of movements = current stock» is one testable invariant, and with no production businesses the load costs nothing. Discarded: no opening movement (a variant with stock and an empty history, the confusion the feature removes).
2. **Where mobile shows the adjustment's notices.** Answer: option 1, a toast, as on web and in the approved mockups, built as a new accessible design-system toast in mobile `components/ui` (not `ToastAndroid` nor `Alert`); an action that must stay reachable, such as **Reintentar** in doubt, lives on the screen, not only in the toast. Reason: the success notice must show on the history because the form closes on save, and an inline error at the top of a long form is not seen. Discarded: inline notice on top of the form as mobile product saves do.

Objections of the gate to the decided list, resolved:
- «Venta · Manual» clashed with the orders list origin «Registrado por el vendedor»: the label is now «Venta · Registrada por el vendedor» (feminine to agree with «Venta»; same origin as the orders list wording). Approved by the gate in round 2.
- «Kept forever» contradicted deleted variants losing their movements: movements are kept as long as their variant exists, and a variant that meets the deletion conditions loses them.

Decided by the agent after the gate (visible for the founder):
- In doubt the form locks and a persistent alert on the form, announced to screen readers and focused when it appears, offers **Reintentar**, which resends the same attempt; it is the only locked state, so a retry can never save a different or second adjustment.
- After saving, the history opens without filters so the new rows are on top.
- On mobile, **Ver movimientos** asks nothing: the form stays underneath with its changes. Web still asks «¿Descartar cambios?».
- On mobile the history icon sits immediately left of **+**; on Android the printer stays left of it.
- Type labels: «Venta · Catálogo», «Venta · WhatsApp», «Venta · Registrada por el vendedor», «Cancelación», «Edición de pedido», «Ajuste», «Edición de stock», «Stock inicial»; filter options in plural with «Todos los tipos».
- Units an edit left pending and deducted later are «Venta»; «Edición de pedido» is only what the edit moves when saved.
- User shown: the order's seller on sales «Registrada por el vendedor»; «Cliente» on catalog and WhatsApp sales; the user who cancelled or edited; the connecting user on assistant writes; «—» on the deployment load.
- A variant created with 0 and a count edit that does not change the count record no movement; inactive variants and hidden products can be adjusted.
- Limits (initial values, adjustable): 50 variants per adjustment, note up to 500 characters, 20 movements per page. Filters by variant and type only.
- The adjustment applies to the stock at save time.

Deferred items with real risk: none. Deleted variants losing their movements loses no sale or order record.
