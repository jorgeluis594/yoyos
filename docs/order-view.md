# Order view

The web has two views of an order. «Nueva venta» creates it in one form with the sections «Productos», «Pagos», «Cliente», «Enlace del pedido» and «Entrega». «Pedido #1042», the saved order, is a reading view: the seller sees what the order is, what is owed and what comes next, and acts in one click, with edits in place for the products and the delivery and a dialog for the customer. Both share the product picker, the delivery fields, the payment form and the rules for unsaved changes and leaving. The order rules (items, stock, payments, locks) are in [Orders](orders.md); this document describes what the screens show and how they behave. Mobile has its own screens ([Orders · Mobile sales flow](orders.md#mobile-sales-flow)).

Sources of truth:

- Pure view model (drafts, pinned base, unsaved changes, invalid fields, estimates, request builders): `apps/core/src/features/orders/presentation/order-view-state.ts`.
- Screens: `order-view.tsx` (both views), `order-view-saved.tsx` (the saved header and labels), `order-products-card.tsx`, `saved-delivery-card.tsx`, `saved-customer-card.tsx`, `order-payments-panel.tsx`, `product-picker-dialog.tsx` in the same folder; the new sale's `order-customer-card.tsx` and `order-delivery-card.tsx`; routes `app/routes/order-new.tsx` and `app/routes/order-detail.tsx`. The receipt button and its items come from `features/invoicing/presentation/order-receipt-actions.tsx`.
- Texts: `app/locales.ts` and `order-saved-texts.ts` (the saved view's, `orderSaved.*`), in Spanish and Portuguese.

## Saving model

- **New sale.** **Guardar venta** creates the order in one step, all or nothing: products, draft payments, customer, delivery (or none) and «Marcar como entregado al guardar» ([Orders · Creating an order](orders.md#creating-an-order)). The view then becomes «Pedido #1042» at the order's address, replacing the history entry of «Nueva venta» so the back button goes to Ventas. Focus goes to the heading and «Venta guardada.» is announced; the mark that asks for the announcement travels in `sessionStorage` because the redirect can be the action's own. Reason: back never lands on an empty «Nueva venta».
- **Saved order.** **Guardar cambios** saves the products and the delivery together through [`editOrder`](orders.md#editing-a-saved-order), sending only the parts that differ from the saved order. Payments, fulfillment (**Marcar enviado**, **Marcar entregado**, **Cancelar pedido**), the receipt and **Editar cliente** act at once. Reason: the balance shown equals the saved one, and approving or voiding is work that must not be lost with a discarded edit; the customer has no stock or price effect.
- **Unsaved changes.** The view compares each field with the saved order. Reverting an edit to the saved value removes it: the header returns to its labels and its print and receipt buttons. A saved order is never "empty"; a new sale is empty until something is typed or chosen, and **Descartar** is disabled then.
- **Leaving.** With unsaved changes, following a link, **Ver ventas** (new sale) or the back button asks «¿Descartar los cambios?» (**Descartar cambios** / **Seguir editando**); closing or reloading shows the browser's own warning. **Descartar** (header) or **Descartar cambios** (sticky bar) on a saved order asks the same and returns every field to the saved order. **Descartar** on a new sale asks «¿Descartar esta venta?». Nothing is kept: there is no draft. The guard stays active during a save and an in-doubt check.
- **Pinned base.** For each part (items, customer, delivery) the view keeps the saved state and revision it loaded. A part's base changes only when that part has no unsaved edit, or when its draft already equals the fresh state:
  - After a successful save, a part that was sent takes the result (**Editar cliente** sends only the customer and the billing data, so pending product and delivery edits keep their base); a part with edits that were not sent keeps its base and draft. This is stricter than re-pinning every part. Reason: an edit not sent must still be compared with what it was made against.
  - After **Anular pago**, **Rechazar** or any other action that refreshes the order, parts with edits keep their base, so a change made elsewhere meanwhile is answered as a conflict on save.
  - After **Descartar y recargar**, every part takes the fresh state.
  - A successful save does not revalidate the loader: its result is the new state.
- **Invalid fields.** Save buttons are not disabled by an invalid field (quantity 0, incomplete delivery, half-typed customer, «Marcar como entregado al guardar» without covering payments). Pressing them sends nothing, shows «No se guardó: revisa 1 campo marcado.» and moves focus and scroll to the first invalid field in screen order, which carries its own message. Reason: a disabled button gives no way to find a field that is off-screen.
- **One at a time.** While a save, a payment action or a fulfillment action is in flight or in doubt, every save and every immediate action is disabled.


### Outcomes

Success, in-doubt and check messages show in a status line under the header and are announced politely; a success clears with the next edit. Known rejections show an alert under the header with a link to the marked element, and focus and scroll go to the first marked element. Conflicts and state changes show an alert with its remedy button, and focus goes to the alert.

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| **Guardar venta**: a variant is no longer available | The line marked «L / Azul ya no está disponible.»; everything else intact | Remove or change the line |
| **Guardar venta** with «Marcar como entregado al guardar» and no confirmed payment | The checkbox marked «Para marcarlo entregado, registra al menos un pago. Puede ser un pago parcial.» with focus; nothing saved | Add a payment (a partial one is enough) or uncheck it |
| **Guardar venta** with «Marcar como entregado al guardar» and short stock | «No hay stock suficiente para uno de los productos.»; nothing saved | Uncheck it or lower the quantity |
| Delivery price changed (`TOTAL_CHANGED`) | The rate marked «El precio de la entrega cambió a S/ 12.00. Revísalo y guarda de nuevo.»; the delivery is quoted again at the new price without choosing the district again; nothing saved, every edit intact | Review the price and save again |
| Rate or agency no longer available | The delivery marked «Esa opción de entrega ya no está disponible. Elige otra.»; the delivery is quoted again; nothing saved | Choose another option, or **Por definir** when the order has no delivery |
| **Guardar venta** not sent | «No se pudo guardar la venta. Revisa tu conexión e inténtalo de nuevo.»; form intact | Save again with the same order |
| **Guardar venta** in doubt | «No sabemos si la venta se guardó. Verificando…»; saving and leaving are blocked. The view reads the order by its id: if it exists, the saved view with «Venta guardada.»; if not, the form intact. Never a second order | Wait |
| **Guardar cambios** succeeds | «Cambios guardados.», or «Cambios guardados. El pedido queda esperando stock.» When the stored total differs from the estimate shown when saving: «Cambios guardados. El total quedó en S/ 96.00 con los precios vigentes.» (with the stock wait: «… El pedido queda esperando stock.» after it). The amount is the order total, delivery charge included. It is a polite announcement, never a blocking alert; a lower total with payments above it shows the existing «Exceso recibido» line and nothing else | Continue |
| The sale price or volume prices changed while the seller edited | The edit is stored with the current prices and the confirmation above names the stored total | Settle the difference in the chat |
| The order changed meanwhile in a part being edited (`ORDER_CHANGED`) | «Este pedido cambió mientras lo editabas. Tus cambios siguen aquí; recarga para ver la versión actual.» with **Recargar pedido**, which asks «¿Descartar tus cambios y ver la versión actual?» (**Descartar y recargar** / **Seguir viendo mis cambios**) | Reload and redo the edits |
| Stock was deducted while editing products | Nothing: the save goes through and only the difference is adjusted | None |
| The saved edit of a deducted order adds units that do not fit | «Cambios guardados.» and, in **Productos**, the amber notice «Se guardó el cambio, pero no hay stock suficiente de X. Se descontará cuando haya.» (pt: same meaning) until the units are deducted | Wait for stock, or ship/deliver once it fits |
| The order was shipped or delivered meanwhile (`DELIVERY_LOCKED`), or cancelled | «El pedido ya se envió; no se guardaron los cambios.» (or «ya se entregó» / «está cancelado»), edits kept until reloading. | **Recargar pedido** |
| **Guardar cambios** not sent | «No se pudieron guardar los cambios. Revisa tu conexión e inténtalo de nuevo.»; edits intact | Save again |
| **Guardar cambios** in doubt | «No sabemos si los cambios se guardaron. Verificando…», saving and immediate actions blocked until the check ends. The check re-reads the order and compares each sent part with the draft and with its pinned saved state: all equal to the draft is applied («Cambios guardados.», fresh revisions), all equal to the saved state is not applied (edits intact, saving enabled), any other is changed (the conflict alert). Repeating is harmless because the save sends the same final state | Wait |
| The in-doubt check fails | «No pudimos comprobar si se guardó. Revisa tu conexión y vuelve a comprobar.» with **Comprobar de nuevo**; saving stays blocked. Leaving asks «Puede que no se haya guardado. ¿Salir igualmente?» | **Comprobar de nuevo** |
| **Editar cliente** succeeds | The modal closes, the card shows the new data and the success toast «Cliente guardado.» (or «Pedido asignado a Rosa Díaz.») is announced | Continue |
| **Editar cliente** with an invalid field | The field marked with its message; nothing sent | Correct |
| **Editar cliente** with a changed «Celular» that belongs to another customer | «Este celular ya es de Rosa Díaz.» under the field with **Cambiar a Rosa Díaz**; nothing saved | Correct or switch |
| **Editar cliente** not sent | «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» in the modal; data intact | **Guardar** again |
| **Editar cliente** in doubt | «No sabemos si se guardó. Verificando…» in the modal; the view reads the order again: if it holds what was typed, the modal closes with «Cliente guardado.»; otherwise (or if the check fails) it stays open with the data and «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» | **Guardar** again |
| The customer changed elsewhere meanwhile | «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.»; the modal shows the current data | Edit and save |
| The order was cancelled meanwhile (**Editar cliente**) | «El pedido está cancelado; no se guardaron los cambios.»; the modal closes and the page reloads | None |
| Picker cannot load | «No se pudo cargar el catálogo.» with **Reintentar**; lines already added stay | Retry |

A late response from an earlier attempt does not change the screen.

## Layout and header

- **Columns.** Two columns from 1280 px (Tailwind `xl`). A saved order has «Productos» and «Pago» on the left (the review panel and «Cambios por mensajes» of a WhatsApp order under «Productos») and «Entrega» and «Cliente» on the right. A new sale has «Productos», «Pagos» and «Cliente» on the left and «Enlace del pedido» and «Entrega» on the right. Below 1280 px one column: «Productos», «Pago» (new sale: «Pagos»), «Entrega» and «Cliente» (new sale: «Cliente» before «Enlace del pedido» and «Entrega»). The saved view's receipt button is blocked by unsaved changes like the other immediate actions, because the header replaces it with the save buttons.
- **Touch targets.** On touch screens and narrow windows every control keeps the design system's touch target (48 px); with a mouse on a wide window the inline links and the compact product controls of the saved view can be smaller. Reason: the saved view is dense, and a mouse does not need the size.
- **Sticky bar below 1280 px**, once the header has scrolled out of view: for a new sale with products, the total and **Guardar venta**; for a saved order with unsaved changes, «Cambios sin guardar», the total, **Descartar cambios** and **Guardar cambios**; otherwise only the total. A cancelled order shows only the total. It wraps its actions to a second row instead of overflowing. While the sticky bar is shown with a save, the header does not repeat **Guardar venta** / **Guardar cambios**; it shows it again when the header returns to view and always from 1280 px. Reason: one control per breakpoint, with no duplicate in the Tab order or the accessibility tree.
- The «Esperando stock» / «Descontando stock» notice stays under the header ([Orders · Order detail: waiting for stock](orders.md#order-detail-waiting-for-stock)), with the save and conflict messages.

### New sale header

- Breadcrumb Ventas › «Nueva venta» in the page, chip «Sin guardar», hint «Completa los productos, pagos, cliente y entrega. Todo se puede editar después.», and the actions **Ver ventas**, **Descartar** and **Guardar venta** (disabled until there is a product; «Guardando…» while sending).

### Saved order header

- **Breadcrumb:** one, in the top bar: «Kira Store › Ventas › Pedido #1042». The page has none of its own and no **Ver ventas**.
- **Title line:** «Pedido #1042» with its [state labels](#state-labels).
- **Info line**, one line under the title: the customer's name («Público general» without one, «Cliente del chat de WhatsApp» for a WhatsApp order without a name), date and time («11 dic, 3:05 p. m.»), origin («Desde el catálogo», «Desde WhatsApp», «Registrado por el vendedor»), the receipt number when there is one («Boleta B001-00012», [Electronic invoicing](electronic-invoicing.md#order-view)) and **Copiar enlace**. Separators stay with the item before them, so a wrapped line never starts with «·».
- **Copiar enlace** copies the order link of [Checkout · Link and access](checkout.md#order-link-seller) and says «Enlace copiado.» politely; a refused copy says «No se pudo copiar el enlace.». Without a store subdomain it reads **Elegir link de la tienda** and goes to Apariencia de la tienda. On a cancelled order it is not shown. On a WhatsApp order open for messages with something to review it first asks for the review ([order-review](order-review.md#screens)): the line then also says «Revisa el pedido antes de enviar el enlace.» with the counts of marks and points, and the link is taken only after confirming the review. With unsaved changes the review entry is `aria-disabled` with «Guarda o descarta los cambios primero.». The buyer-confirmation line («Pendiente de confirmación» / «Confirmado por el comprador») is not shown on the saved view. Reason: the link is a small action of the header, not a card that repeats checkout state.
- **Actions:** **Imprimir rótulo**, the receipt button ([Electronic invoicing](electronic-invoicing.md#order-view)) and **Más acciones** (⋯). Below 640 px they read **Rótulo** and **Comprobante** and share one row. The picker, the «/» shortcut and the sticky bar behave as in a new sale.
- **Unsaved changes:** «Cambios sin guardar», **Descartar** and **Guardar cambios** replace **Imprimir rótulo** and the receipt button; **Más acciones** stays. **Descartar** asks «¿Descartar los cambios?». The controls the unsaved changes block (**Registrar pago**, **Aprobar**, **Marcar enviado**, **Marcar entregado**, **Entregar directamente**, **Cancelar pedido**) stay in the Tab order as `aria-disabled` with «Guarda o descarta los cambios primero.» as their reason. Reason: the balance and the requirements must be those of the saved order, and repeating the note beside each control only shifts the layout.
- **Stays enabled while editing:** **Anular pago**, **Rechazar**, **Ver captura** and **Editar cliente**. They act on the saved order at once; afterwards the view refreshes payments, totals, payment status and stock state and keeps every pending edit.
- **Más acciones** (⋯), a menu of the design system: **Cancelar pedido** while the delivery is pending and the order is not cancelled (it opens the confirmation that says the stock returns to the inventory, with the receipt line of [What can change when](#what-can-change-when)); the receipt items **Descargar XML**, **Comprobar en SUNAT** and **Comprobar comprobante** ([Electronic invoicing](electronic-invoicing.md#order-view)). Without items the button is not shown.

### State labels

| Order | Labels |
| --- | --- |
| Completed | «Completado» alone, with a check |
| Cancelled | «Cancelado» alone |
| Active | The payment label and the delivery label: «Pago por revisar» while a report is pending, else «Por cobrar S/ 60.00» (the balance) while there is one, else «Pagado» with a check; «Por entregar», «Enviado» or «Entregado» |

- The accessible name of the list of labels is «Estado del pedido: …» with the labels. Color is never the only signal: pending reports are info, a balance is warning, «Pagado» and «Completado» are muted text with a check, the delivery label is neutral.
- The web sales list has its own shorter texts and icons ([Orders · Web sales list](orders.md#web-sales-list)); the saved view does not repeat them. The «Desde el catálogo» badge of the list is not in the detail.
- Voiding a payment of a completed order returns it to «Por cobrar» with its delivery label.
- The shipped delivery state reads «Enviado» on web and mobile, and the list filter «Enviado desde».

## What can change when

| Order | Products | Customer | Delivery | Payments |
| --- | --- | --- | --- | --- |
| Active, delivery pending, stock not deducted (includes «Esperando stock», «Descontando stock» and «Stock pendiente») | Editable | Editable | Editable | Add, approve, reject, void |
| Active, delivery pending, stock deducted | Editable; only the difference moves stock ([Orders · Stock after an edit](orders.md#stock-after-an-edit)) | Editable | Editable | Same |
| Shipped | Locked: «El pedido ya se envió; los productos ya no se pueden cambiar.» | Editable | Locked: «La entrega ya salió; no se puede cambiar.» | Same |
| Delivered or completed | Locked: «El pedido ya se entregó; los productos ya no se pueden cambiar.» | Editable | Locked: «El pedido ya se entregó; la entrega no se puede cambiar.» | Same; voiding a payment can return a completed sale to active |
| With a live boleta or factura | Editable; **Guardar cambios** asks first when the save changes the products or replaces the delivery (method, district, rate or agency) | Editable | Editable, also to give an order issued without delivery one | Same |
| Cancelled | Read-only | Read-only | Read-only | Only **Anular pago**; pending reports are read-only |

- What is locked is shown as plain text or disabled with one note in its card that names the remedy; nothing the seller expects to find is hidden. A locked delivery explains itself once, without a second note or a repeated summary. Shipped and delivered orders get no remedy: the goods left, and corrections are agreed in the chat. A live boleta or factura locks nothing and adds no note to the cards, nor to a cancelled order that has one.
- A button blocked by a rule (the only line, unsaved changes, fulfillment requirements) stays focusable as `aria-disabled` with its note linked as its description, so keyboard and screen-reader users reach the reason. A state lock (see the table above) uses a real `disabled`.
- **Confirmation before saving an order with a receipt.** A live receipt means «Pendiente», «Emitida» or «Sin confirmar» ([Electronic invoicing](electronic-invoicing.md)). When the seller presses **Guardar cambios** (header or sticky bar), the save changes something the receipt contains (the products, or a delivery replacement: method, district, rate or agency, so the delivery charge) and the order has a live receipt, a small dialog opens first: title «Este pedido ya tiene la boleta B001-124» with the number on one line, never split across two (or «la factura F001-3»; «boleta o factura» when the number is not known, for example when the receipt could not be read), message «Si guardas los cambios, la boleta no cambia.» as one plain sentence, never a bullet list, and the buttons **Guardar de todos modos** and **Volver**. **Volver**, **Escape** and the overlay close it, send nothing, keep the edits and return focus to the save button; **Guardar de todos modos** sends the save as usual and focus goes to the heading when it lands. A customer-only save, a change to the recipient, address, reference or document, an order without a live receipt and a save with no such change do not ask; this holds also when «Igual que el cliente» copies a customer edit into the recipient, because the receipt carries neither. Saving does nothing to the receipt. No other path asks: mobile, review corrections, buyer checkout and chat messages just save. The view reads the real type and number from the receipt the page already loads.
- Cancelling stays allowed: its confirmation adds «Este pedido tiene la boleta B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla.» when «Emitida», and «Este pedido tiene la boleta B001-124 sin confirmar. Cancelarlo no la anula. Si se emitió, escríbenos para anularla.» when «Pendiente» or «Sin confirmar». The number stays on one line (a no-break space before it and a nowrap span around it), as in the save confirmation.
- The screen locks products when the order is shipped, delivered or cancelled, as core does ([Orders · Locks enforced by core](orders.md#locks-enforced-by-core)); a stock deduction in progress never locks anything, because it runs under the order lock and settles by the difference.


## Saved order cards

### Productos

Edited in place, with no **Editar** step; the changes are pending edits of the page.

- **Card header:** «Productos» and the count «2 productos · 4 unidades». The stock state «Stock descontado» / «Stock pendiente» is not shown; the waiting notice and the fulfillment reason tell what matters.
- **Each row (one per variant):** initials (no photo), name, the combination and the unit price («L · S/ 35.00 c/u», «Variante única» without options), a small quantity control, the line total and a remove icon named after the line («Quitar Traje de Príncipe Azul, M»). Below 640 px the control, total and remove go to a second line. The mentioned-price note ([Orders · Mentioned price](orders.md#mentioned-price)) and the line notes stay: stock warning («Disponible: 3. Si lo cobras, el pedido quedará esperando stock.», omitted with the stock unknown), deactivated variant, «Con duda», quantity errors.
- **Last row, «Agregar producto»** with the «/» hint, opens the [picker](#product-picker). It is the only way to add.
- **No totals** in this card: they are in «Pago». The only-line note «Un pedido necesita al menos un producto. Para anularlo, cancela el pedido.» shows only when the seller tries to remove the last line or lower it below 1; the controls stay `aria-disabled`.
- **Locked** (shipped, delivered, cancelled): quantities as plain text («× 3»), no remove, no **Agregar producto**, and one note with the lock text of [What can change when](#what-can-change-when). A cancelled order has no note.
- **Empty or invalid quantity:** same rules as in a new sale ([Typed quantity](#product-lines-both-views)).
- **WhatsApp orders:** items with a «Con duda» change carry the badge and its reason; «Por resolver» points, **Revisar pedido** and **Cambios por mensajes** (with **Deshacer**) appear right under the card; with unsaved changes **Deshacer** and **Revisar pedido** are `aria-disabled` under «Guarda o descarta los cambios primero.» ([order-review](order-review.md)). A live receipt does not close the order to chat messages and the view shows no note about it.
- **Estimate prices:** as in a new sale ([Adding](#product-lines-both-views)).

### Pago

- Title «Pago» with its label: «Falta S/ 162.00» (warning) while there is a balance and no report pending, «Pago por revisar» (info) while a report is pending, «Pagado» with a check (muted) when paid. No label on a cancelled order.
- **Totals:** «Subtotal · 4 unidades», «Entrega» (only with a charge), «Total» and «Exceso recibido: S/ 12.00» on the old orders that have one. While there are unsaved changes they are an estimate and «El total final se calcula al guardar con los precios vigentes.» shows under them (the same note shows on mobile under the totals of «Editando productos»). The label and the rows keep showing the saved order's balance.
- **Rows**, newest first, separated from the totals; the detail of each payment is in [Orders · Web «Pago» card](orders.md#web-pago-card).
- **Registrar pago** ▾ offers one item per method the payment settings enable; each opens the payment form with the method preset and «Importe recibido» prefilled with the balance (the partial stock box follows its [rule](orders.md#payments)). Without configured methods it offers the country's catalog and **Configurar medios de cobro**. It shows only while the order is not cancelled, has a product and has a balance. Payment actions refresh the order afterwards.
- «Pago registrado.», «Pago registrado. El pedido queda esperando stock.» and «Pago actualizado.» show in the card.

### Entrega

- **Summary:** title «Entrega», its state label («Por entregar», «Enviado», «Entregado») and **Editar** while the delivery can change. Rows by method: Domicilio, «Modalidad», «Dirección» (address, district and province), «Indicaciones» (when any), «Recibe» (name, phone with the country code, «+51 987 654 321») and «Costo interno»; Agencia, «Modalidad», «Agencia», «Recibe» (with the document when any) and «Costo interno»; Recojo en tienda, «Modalidad», «Punto de recojo» and «Recibe». Without a delivery: «Entrega por definir». «Elegida por el comprador» shows under «Modalidad» while it applies.
- **Editar** opens the delivery fields of [Entrega in a new sale](#entrega-new-sale) in the card (method tabs, district, rate, address, recipient with «Igual que el cliente»), with **Listo** and **Cancelar**; «Por definir» is disabled on a saved delivery. **Listo** marks the invalid fields and stays open, or closes to the summary with the edited values and the page shows «Cambios sin guardar». **Cancelar** returns the delivery to its saved state. A refused page save opens the card with its marks.
- **Foot**, by state: pending shipping, «Entregar directamente» and **Marcar enviado**; pending store pickup, **Marcar entregado**; shipped, «Enviado el 12 dic, 10:20.» and **Marcar entregado**; delivered, «Entregado a Jorge Luis el 13 dic, 16:40.»; cancelled, «Pedido cancelado el 13 dic, 18:40.» plus «El stock de los productos se devolvió al inventario.» when the order had its stock deducted. There is no undo, back-to-pending or reopen. Delivering with a balance due is allowed; completion waits for the payments to cover the total ([Orders](orders.md)).
- **When the next step is blocked**, its button is `aria-disabled`, «Entregar directamente» is hidden and one short reason shows above: «Se puede enviar cuando haya un pago confirmado.» (or «entregar»), the stock reason («Para enviar falta stock de Camisa (M · Azul).», [Orders · Fulfillment buttons](orders.md#fulfillment-buttons)) or «Guarda o descarta los cambios primero.».

### Cliente

- Name, phone as a `tel:` link and «Facturación»: «RUC 20601234567» over «Comercial Kira S.A.C.», or the link **Agregar datos de facturación** when there are none. No customer: «Público general»; a WhatsApp order without a name: «Cliente del chat de WhatsApp». When the customer's current name or phone differ from the order's copy, a line «Datos actuales del cliente: Carla R. Ríos · +51 988 111 222» («· sin celular» when the customer has no phone) shows under them, as information ([Customers](customers.md#seller-screens)). The page loader reads the order's current customer in parallel with the order.
- **Editar** (and the billing link) opens **Editar cliente**. Not shown on a cancelled order; allowed in every other state, completed sales included.
- **Editar cliente** is a modal (below 640 px **Guardar** above **Cancelar**, full width):
  - On top, the order's customer as a line, not as fields («Carla Ríos · DNI 45678912 · +51 977 909 427») with **Cambiar cliente**; without a customer, the customer search and **Nuevo cliente** instead of the line. Then «Nombre» and «Celular» of this order's buyer (country selector, Peru by default, stored in E.164), opened with the order's copy and typeable in every case, then «Datos de facturación» with «Opcional. Se usan al emitir la boleta o factura de este pedido.»: «Documento» (DNI, RUC, Carné de extranjería, Pasaporte), «Número», «Nombre o razón social» and «Dirección fiscal (opcional)».
  - **Guardar** saves the customer and the billing data at once and closes, with the success toast «Cliente guardado.» when the order stays with the same customer and «Pedido asignado a Rosa Díaz.» when it moved, announced politely. **Cancelar**, Esc and the close icon discard what was typed. It is allowed with unsaved page changes and saves only the customer and billing data: pending product and delivery edits stay pending, and a delivery being edited with «Igual que el cliente» follows the new customer. Reason: the customer has no stock or price effect.
  - Which customer receives what: **Guardar** always writes what the fields show into this order. Into the customer it writes only a field the seller changed (correcting Carla's phone corrects Carla); a save that touches only «Datos de facturación» never changes the customer's name or phone. The customer's document is shown but not edited here; the only document input is the billing one. «Cliente» and «Datos de facturación» are separate headings: the line says who the customer is, the billing data say what the receipt carries (a DNI customer with RUC billing is the normal factura case).
  - Phone conflict: when a changed «Celular» belongs to another customer, **Guardar** is refused under the field («Este celular ya es de Rosa Díaz.») with **Cambiar a Rosa Díaz**; nothing is saved until the seller corrects the field or chooses it. Choosing it moves the order to Rosa and keeps the typed fields as the order's copy; Carla keeps her data and her other orders and Rosa is not changed. Reason: a changed phone never moves the order silently nor leaves a duplicate behind.
  - **Cambiar cliente** opens the same search and **Nuevo cliente** as the new sale; picking moves the order to that customer, replaces «Nombre» and «Celular» with the picked customer's, fills «Datos de facturación» with the customer's last billing data only when the order has none (otherwise keeps what was typed), and changes neither customer. An order without a customer has two valid paths: pick (or **Nuevo cliente**), or type «Nombre» and «Celular» and press **Guardar**, which resolves the customer by phone in the same save. The fields never wait for a pick.
  - Customer rules: name and phone both or neither («Completa nombre y celular, o deja ambos vacíos.»). Emptying both removes the customer (there is no **Quitar cliente** button), except on an order the buyer confirmed ([Checkout](checkout.md#confirmation)), where it is refused under «Nombre» and `CUSTOMER_REQUIRED` refuses it in core. A WhatsApp order keeps its mark: emptying both returns it to «Cliente del chat de WhatsApp».
  - Billing rules ([Billing data](#billing-data)): all or nothing apart from the fiscal address; with a number «Nombre o razón social» is required, and the reverse. Number format: DNI 8 digits, RUC 11 digits starting with 1 or 2, carné de extranjería and pasaporte 1–12 letters or digits. The name and the fiscal address are at most 200 characters. The fields show their errors and nothing is sent.

### Billing data

- The order keeps the buyer's billing data: document type, number, name or razón social and fiscal address (optional); all optional, editable while the order is not cancelled. It lives on the order and never changes the customer's own document or name, the contact or the recipient; the customer only remembers it as its last billing data ([Customers](customers.md#what-updates-a-customer)), and changing it after a receipt was issued does not change the receipt. The contract field is optional (`billing`), validated by `shared/orders-billing.ts`.
- It prefills the issue dialog of the matching receipt type only ([Electronic invoicing · Buyer](electronic-invoicing.md#content-of-the-receipt)). What the seller types in the dialog stays with the receipt: the order's billing data changes only through **Editar cliente**. Reason: one place to correct it, and the receipt keeps its own copy.

## Product lines (both views)

- **Typed quantity:** whole numbers only. Empty or 0 marks the line «Escribe una cantidad de 1 o más.» and saving is refused as an invalid field; leaving the field empty restores the previous quantity. Typing 0 never removes the line: removing is the trash icon. Above 9999: «Máximo 9999 unidades.».
- **At least one product:** the remove icon of the only line and **−** at 1 are disabled; the note is «Un pedido necesita al menos un producto. Para anularlo, cancela el pedido.».
- **Deactivated variant:** a saved line can be lowered or removed, not raised: «Este producto ya no se vende; puedes bajar la cantidad o quitarlo.». The picker never offers it.
- **Adding** a variant already in the order adds to its line. A variant that is in the order both before and after the save keeps its saved price in the on-screen estimate too, unless its quantity changed and its variant has [volume prices](volume-prices.md#rules): then the estimate shows the price resolved for the new quantity (a line whose variant has none, or whose tiers were removed, keeps its stored price). A new line shows the resolved price. The estimate prices come from the picker's tiers for new lines and from `GET /api/orders/variant-prices`, read when editing starts, for kept lines; if that read fails kept lines keep their stored prices, since the estimate note already says core decides. The mentioned-price note follows the stored or estimated unit price, so moving a line across a tier can make it appear or disappear.
- The screen locks products when the order is shipped, delivered or cancelled, as core does ([Orders · Locks enforced by core](orders.md#locks-enforced-by-core)).

### Product picker

- A modal dialog, full screen below 640 px, with the search field «Buscar producto», the filters **Todos** and **Con stock** (toggle buttons with `aria-pressed`) and the counter «3 resultados». Results come from `GET /api/orders/catalog` ([Orders](orders.md#other-operations)); the filter is applied by the server.
- **Each product:** initials and name, its price or «Desde S/ 45.00» when variants differ (each chip then shows its own price). A product without options: «Variante única · 12 en stock» and **Agregar**. A product with options: «4 variantes · elige una para agregar» and one chip per active variant, with the combination and «5 en stock» or «Sin stock», plus «✓ 2» when the order already has 2 units.
- **Adding** one unit per press. A «Sin stock» chip can be added: it is not drawn as disabled, keeps a text contrast of at least 4.5:1 and uses the destructive text color plus the words; its line shows the stock warning. Reason: orders may be saved and charged without stock.
- **Keyboard and screen reader (combobox model).** Focus stays in the search field (`role="combobox"`, `aria-activedescendant` points to the highlighted option). The results are a `listbox`; each product is a `group` labelled by its name, and its chips or its **Agregar** button are `option`s. While nothing is highlighted, ← and → move the caret. ↓ highlights the first product (↑ the last); then ↑ ↓ move between products and ← → between the chips of the highlighted product. Typing, deleting or changing a filter clears the highlight. Enter adds the highlighted chip, or the product itself when it has no options; on a product with options and no chip highlighted it highlights the first chip without adding; with nothing highlighted it adds the only result (the only product with options highlights its first chip, and a second Enter adds it) and does nothing when there are several. Tab reaches the filters, every chip and **Agregar** as normal buttons, then **Listo**. Chip name: «M, 5 en stock, 2 en el pedido» (the last part only if the variant is in the order; a chip with its own price adds it). Every addition is announced politely: «Agregado: Traje de Príncipe Azul, M. 2 en el pedido.».
- **Footer:** «↑ ↓ productos · ← → variantes · Enter agregar · el selector sigue abierto para agregar más» (hidden without a fine pointer) and **Listo · 2 agregados** (or **Listo**). Esc or **Listo** closes the picker, what was added stays and focus returns to **Agregar producto**. The picker stays open after each addition. Reason: the seller adds several products in a row.
- **States:** «Buscando…»; «No encontramos "príncipe"» with «Prueba con otro nombre o crea el producto en otra pestaña.» and «Crear producto en otra pestaña»; «Todavía no hay productos»; «No se pudo cargar el catálogo.» with **Reintentar** keeping the text; «Mostrando los primeros 20. Escribe más para afinar la búsqueda.» shown at exactly 20 results.
- **Requests:** the search is debounced by 250 ms (the first, empty query is not); a new request aborts the previous one and only the latest may set the results; previous results stay visible while loading. The empty-query result is cached per filter value by a hook the view mounts, so it outlives the dialog; a successful save and every revalidation drop it, and the next opening fetches again. A closed picker never sends a request.
- **Shortcut «/»:** opens the picker only when focus is not in a text field, no other dialog is open and products are editable. **Agregar producto** shows it as a visual hint (`<kbd>`) only; it does not declare it with `aria-keyshortcuts`.
- The catalog search matches product names only; products have no categories ([Products](products.md)).


## New sale cards

### Productos (new sale)

- **Card header:** title, the count «3 productos · 3 unidades» and **Agregar producto** with the «/» hint. Each line shows initials, name, the combination in web format («Talla M · S/ 89.00 c/u») or «Variante única», the mentioned-price note, a stepper, the line subtotal and a remove icon.
- **Totals:** «Subtotal», «Entrega» (only with a charge), «Pagado», «Total», and «Saldo pendiente» or «Exceso recibido: S/ 12.00». Until saved they are an estimate: «El total final se calcula al guardar con los precios vigentes.».
- **Empty:** «Aún no hay productos», «Pulsa / o Agregar producto para buscar.». The dashed row «Buscar producto por nombre…» opens the picker.

### Pagos (new sale)

- One button per method the payment settings enable (**Agregar <wallet>** under the configured wallet name, **Transferencia bancaria**); without any method configured, every wallet of the country's catalog and **Transferencia bancaria** with the link **Configurar medios de cobro**. Without products: «Agrega productos para registrar pagos.». Empty: «Aún no hay pagos registrados.».
- Each action adds a draft row prefilled with the balance at that moment and editable, with **Quitar** until **Guardar venta**. A later product change does not touch an amount already typed. An invalid draft amount is marked on its field.

### Cliente (new sale)

- Titled «Cliente · opcional». It replaces typed fields with the customer search of [Customers · Customer search and Nuevo cliente](customers.md#customer-search-and-nuevo-cliente): without a customer, the search field; with one, three lines (name · phone, document, and «Facturación: RUC 20601234567 · Comercial Kira S.A.C.» when it has billing data) with **Cambiar cliente** and **Quitar cliente**; **Nuevo cliente** opens its form inside the card. A name without a phone, or the reverse, marks the missing field «Completa nombre y celular, o deja ambos vacíos.».
- Saving ties the order to the picked customer, copying its name and phone and, when the order has no billing data, its last billing data (the customer is not changed); a typed new customer is created by the save. Reason: one way to choose a customer on web and mobile.
- **Quitar cliente** returns to the empty search. A WhatsApp order keeps its mark and offers no **Quitar cliente**; without a customer it shows «Cliente del chat de WhatsApp. Busca o agrega su cliente si lo conoces.».

### Enlace del pedido (new sale)

Grey, with the input, copy and open buttons disabled and a lock next to «Disponible al guardar». The saved order has no such card: its link is **Copiar enlace** in the header.

### Entrega (new sale)

Its fields are also the saved order's **Editar** fields.

- In a new sale, «Marcar como entregado al guardar» with its requirements.
- **With a live boleta or factura** the delivery is editable like any other; **Guardar cambios** asks first ([What can change when](#what-can-change-when)).
- **Method tabs:** **Por definir**, **Domicilio**, **Agencia** and **Recojo en tienda**, only the enabled methods. A new sale starts at **Por definir** («Entrega por definir. Puedes guardar sin entrega y elegirla después.»). Choosing a method shows its fields open. Choosing **Por definir** again before saving discards the half-filled delivery. On a saved order with a delivery, **Por definir** is disabled with «Una entrega guardada se puede cambiar, pero no quitar.». Reason: core has no operation that clears a delivery; it is replaced.
- **Single rate:** when the quotation offers exactly one rate for the method and none is chosen, it is selected (with its single agency), so saving never asks «Selecciona una tarifa» for a choice of one. With several rates the seller still chooses.
- **Incomplete delivery:** the missing fields are marked (Departamento, Provincia or Distrito: the first empty level, in red like Dirección, Nombre and Teléfono) and saving is refused as an invalid field, with «Completa la entrega o elige Por definir.» (new sale or order without a delivery) or «Completa la entrega o descarta sus cambios.» (order with a delivery).
- **Destinatario:** name, phone and, for agency, the identity document, plus «Igual que el cliente»:
  - New sale: checked by default; while checked the recipient mirrors the customer, and editing a recipient field unchecks it.
  - Saved order: checked only if the saved recipient's name and phone equal the customer's (phones normalized); otherwise unchecked with the saved recipient.
  - Emptying the customer with the box checked unchecks it and the recipient keeps the last mirrored values.
  - Home and agency show the recipient's phone like the customer's, with the country code («PE +51») and the national number («987654321»), and the saved summary's «Recibe» shows it with +51; a store pickup keeps its free-text phone. Reason: one format for the same kind of data, while a pickup only needs a way to reach the person.
  - Once the delivery is locked the recipient is frozen, the box is disabled and changing the customer does not change it.
- **What a save sends:** an untouched delivery is not sent (it keeps its rate, price, recipient and author, including «Elegida por el comprador»). Changing only the recipient, address text, reference or identity document sends an amendment, with no new quote. Changing the method, district, rate or agency sends a replacement, quoted with the price the seller saw. A saved delivery that is a store pickup can only be amended (the recipient); its pickup point stays as saved and cannot be replaced from the screen.
- **Quoted price:** «Costo de entrega (interno)» is read-only and comes from the chosen rate. On a saved order the card records the quoted price when the seller picks a rate, so a replacement carries the price it expects. Changing only the rate within the same district needs the district to be picked again.
- «Elegida por el comprador» shows under the method while the delivery is the buyer's choice. Without an enabled method the card shows «La modalidad de entrega no está disponible. Revisa la configuración para asignarla.» and the link **Configurar modalidades de entrega**.

## Not offered

- Product photos, categories, searching by variant value, search by name in «Cliente», operation number and payer on payment rows, returning a saved delivery to «Por definir», and repricing a kept line are not offered.
- Editing products on mobile is not offered.
