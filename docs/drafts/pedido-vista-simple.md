# Saved order view on core web: product definition

**Status:** draft with open questions. Redesign of the saved order view («Pedido #1126», `/orders/:id`) approved by the founder on 2026-12-12 after comparing Shopify, Tiendanube and WooCommerce. Today's behavior is in [Order view](../order-view.md), [Orders](../orders.md) and [Electronic invoicing](../electronic-invoicing.md); this draft replaces the parts of them that describe the saved order screen and changes one invoicing rule (billing data kept on the order). Approved mocks: `~/yoyos-landing-capturas/pedido-vista/mocks-aprobados/` (`1-por-cobrar.png` to `7-oscuro.png`); markup and layout styles in `~/yoyos-landing-capturas/pedido-vista/build.cjs`. The mocks govern layout; this document governs behavior.

## Problem and situation

A seller opens «Pedido #1126» from Ventas while the buyer waits in the chat, to answer «¿ya salió mi pedido?» or to approve the Yape screenshot that just arrived. Today the page is a form that is always open: the state appears three times (header badges, «Estado del pedido», «Pagos»), the header has a second breadcrumb and no hierarchy, product rows are large with two ways to add a product, totals sit inside «Productos», and five cards («Estado del pedido», «Boleta o factura», «Enlace del pedido», plus helper sentences) repeat rules instead of showing the order. The seller scrolls to find what is owed and what to do next.

## Goal

The seller reads in one screen what the order is, what is owed and what comes next, and acts on it in one click, with the same rules as today.

## First-version scope

- The saved order view on core web at desktop, narrow window and 390 px, light and dark themes.
- Billing data (document, number, name or razón social, fiscal address) kept on the order, edited in «Editar cliente» and prefilled when a boleta or factura is issued.
- Everything not listed here keeps today's rules: what can be edited when, the payment forms and their rules, stock notices and rules, receipt rules other than the prefill, the leave guard, the save confirmation with a live receipt, the in-doubt checks.
- «Nueva venta» keeps its current screen ([«Nueva venta»](#nueva-venta)).

## Out of this version

- The mobile app, checkout and the sales list: not touched. The sales list redesign is its own task.
- Nota de venta in the receipt menu: when the founder defines it.
- Billing data on mobile, in checkout or remembered per contact: when sellers ask to reuse it across orders.
- Writing the buyer typed in the issue dialog back to the order: the order's billing data changes only through «Editar cliente».

## Flow

1. The seller opens «Pedido #1126» from Ventas. The header says «Por cobrar S/ 162.00» and «Por entregar».
2. A buyer report arrives: header and «Pago» say «Pago por revisar». The seller presses **Ver captura**, then **Aprobar**; the header changes to «Pagado».
3. In «Entrega» the foot now offers **Marcar enviado**; the seller presses it and the label changes to «Enviado».
4. The buyer asks for a factura: the seller presses **Editar** in «Cliente», fills «Datos de facturación» with RUC 20601234567 «Comercial Kira S.A.C.» and **Guardar**. Then **Emitir comprobante** › **Factura** opens the issue dialog prefilled; after issuing, «Factura F001-00003» shows in the line under the title and the button reads **Imprimir comprobante**.

Alternative paths:
- The seller changes a quantity or presses **Agregar producto**: the header shows «Cambios sin guardar» with **Descartar** and **Guardar cambios** in place of the label and receipt buttons until the change is saved or discarded.
- The seller presses **Editar** in «Entrega», changes the address and presses **Listo**: same pending state; **Cancelar** in the card drops only the delivery edit.

## Screens

**Header** (mocks 1–3, 5):
- One breadcrumb, in the top bar: «Kira Store › Ventas › Pedido #1126». The in-page breadcrumb and **Ver ventas** are removed.
- Title «Pedido #1126» with the payment label and the delivery label on its line ([States](#states)).
- One line under it: customer name (or «Público general»), date and time («11 dic, 3:05 p. m.»), origin («Desde el catálogo», «Desde WhatsApp», «Registrado por el vendedor»), the receipt number once there is one («Boleta B001-00012»), and **Copiar enlace**. Copying says «Enlace copiado.» politely. **Copiar enlace** copies the link the «Enlace del pedido» card copied today (the review entry on a WhatsApp order with something to review). Without a store link it reads **Elegir link de la tienda** and goes to Apariencia de la tienda. On a cancelled order it is not shown.
- Actions: **Imprimir rótulo**, the receipt button ([Receipt button](#receipt-button)) and **Más acciones** (⋯). At 390 px they read **Rótulo** and **Comprobante** and share one row under the title line.
- With unsaved changes: «Cambios sin guardar», **Descartar** and **Guardar cambios** replace **Imprimir rótulo** and the receipt button; **Más acciones** stays. **Descartar** asks «¿Descartar los cambios?» as today.
- The «Esperando stock» / «Descontando stock» notice and the save and conflict messages stay under the header, as today.

**Más acciones** (⋯): **Cancelar pedido** while the delivery is pending and the order is not cancelled (same confirmation as today, receipt line included); **Descargar XML** when a receipt is «Emitida»; **Comprobar en SUNAT** while an issued receipt is «SUNAT: por confirmar»; **Comprobar comprobante** while a receipt is «Sin confirmar». With no item the ⋯ button is not shown. With unsaved changes **Cancelar pedido** is `aria-disabled` with the existing reason.

**Receipt button:**

| Situation | Button | What it offers |
| --- | --- | --- |
| Invoicing off or company outside Peru | Not shown | — |
| No complete fiscal profile | **Emitir comprobante** ▾ | «Completa tus datos de facturación para emitir.» and **Configurar facturación** |
| Nothing issued, or the last attempt «Rechazada» | **Emitir comprobante** ▾ | **Boleta** and **Factura**, each opening today's issue dialog on that tab (with today's «¿Emitir de todos modos?» first when it applies). Total S/ 0.00: both disabled with «Este pedido no tiene importe para emitir.» |
| «Pendiente» | **Emitiendo…**, disabled | — |
| «Sin confirmar» | **Comprobante** ▾ | «No sabemos si se emitió. Lo estamos comprobando; no la emitas de nuevo mientras tanto.» and **Comprobar ahora** |
| «Emitida» | **Imprimir comprobante** | Opens the PDF |
| Receipt state could not be read | **Emitir comprobante** ▾ | «No pudimos cargar la boleta o factura.» and **Reintentar** |

- The number shows in the header line only for «Emitida» and «Sin confirmar» («Boleta B001-00012 · sin confirmar»). «SUNAT: anulada» adds «· anulada en SUNAT». SUNAT pending or accepted adds nothing.
- A «Rechazada» last attempt shows today's rejection text and «Detalle del rechazo» as a warning alert under the header until a new attempt replaces it; **Emitir comprobante** reopens the dialog with the previous type and buyer.
- Issued, rejected and in-doubt changes are announced as today (polite for «Emitida», alert for «Rechazada»); the 10 s refresh while pending or in doubt is kept.

**Productos** (mocks 1, 5): edited in place, no **Editar** step.
- Header: «Productos» and «2 productos · 4 unidades». The stock state «Stock descontado» / «Stock pendiente» is no longer shown.
- Each row: initials, name, combination and unit price («L · S/ 35.00 c/u»), a small quantity control, line total, remove icon. At 390 px the control, total and remove go to a second line. Today's line notes stay: stock warning, deactivated variant, «Con duda», mentioned price, quantity errors.
- Last row **Agregar producto** with the «/» hint opens today's picker. It is the only way to add.
- No totals in this card. The only-line note «Un pedido necesita al menos un producto. Para anularlo, cancela el pedido.» shows only when the seller tries to remove the last line or lower it below 1; the controls stay `aria-disabled` as today.
- Locked (shipped, delivered, cancelled): quantities as plain text («× 3»), no remove, no **Agregar producto**, and one note with today's lock text («El pedido ya se envió; los productos ya no se pueden cambiar.»).
- WhatsApp orders keep «Por resolver», **Revisar pedido** and **Cambios por mensajes** right under this card.

**Pago** (mocks 1–3, 5):
- Title «Pago» with its label: «Falta S/ 162.00» (warning) while there is a balance and no report pending, «Pago por revisar» (info) while a report is pending, «Pagado» with a check (muted) when paid. No label on a cancelled order.
- Totals: «Subtotal · 4 unidades», «Entrega» (only with a charge), «Total», and «Exceso recibido: S/ 12.00» on the old orders that have one. While there are unsaved changes the totals are the estimate and «El total final se calcula al guardar con los precios vigentes.» shows under them.
- Payment rows, newest first, separated from the totals:
  - Reported: «Pago reportado», «Enviado por el comprador · 11 dic, 4:10 p. m.», **Ver captura**, **Rechazar**, **Aprobar**; no amount or method, because the buyer does not declare them. The amount-mismatch notice and **Es este pago** stay under the row.
  - Confirmed: method («Yape», «Transferencia bancaria»), date (or «Confirmado automáticamente · Cód. 482»), **Ver captura** when it came from a report, amount, and a ⋯ menu with **Anular pago** (today's confirmation).
  - Rejected: «Pago rechazado · 11 dic», reason, **Ver captura**. Voided: method, «Pago anulado», amount struck through.
- **Registrar pago** ▾ offers the enabled methods (**Yape**, **Transferencia bancaria**); without configured methods, the country's catalog and **Configurar medios de cobro**. Each opens today's payment form prefilled with the balance. Shown only while the order is not cancelled, has a product and has a balance.
- Results «Pago registrado.», «Pago actualizado.» show in the card as today.

**Entrega** (mocks 1–3, 5; fields open as in `ref-entrega-en-edicion.png`):
- Title «Entrega», state label («Por entregar», «Enviado», «Entregado») and **Editar** while the delivery can change.
- Summary rows by method: Domicilio — «Modalidad», «Dirección» (address, district and province), «Indicaciones» (when any), «Recibe» (name · phone), «Costo interno». Agencia — «Modalidad», «Agencia», «Recibe» (with document when any), «Costo interno». Recojo en tienda — «Modalidad», «Punto de recojo», «Recibe». Without a delivery: «Entrega por definir». «Elegida por el comprador» shows under «Modalidad» while it applies.
- **Editar** opens today's fields in the card (method tabs, district, rate, address, recipient with «Igual que el cliente») with **Listo** and **Cancelar**. **Listo** marks invalid fields and stays open, or closes to the summary with the edited values and the page shows «Cambios sin guardar». **Cancelar** returns the delivery to its saved state.
- Foot, by state: pending shipping — «Entregar directamente» and **Marcar enviado**; pending store pickup — **Marcar entregado**; shipped — «Enviado el 12 dic, 10:20.» and **Marcar entregado**; delivered — «Entregado a Jorge Luis el 13 dic, 16:40.»; cancelled — «Pedido cancelado el 13 dic, 18:40.» plus «El stock de los productos se devolvió al inventario.» when it applies.
- When the next step is blocked, its button is `aria-disabled` and «Entregar directamente» is hidden, with one short reason above: «Se puede enviar cuando haya un pago confirmado.» (or «entregar»), today's stock reason («Para enviar falta stock de Camisa (M · Azul).»), or «Guarda o descarta los cambios primero.».

**Cliente** (mocks 1, 3, 5):
- Name, phone as a `tel:` link, and «Facturación» with «RUC 20601234567» over «Comercial Kira S.A.C.», or the link **Agregar datos de facturación** when there are none. No customer: «Público general»; WhatsApp without a name: «Cliente del chat de WhatsApp».
- **Editar** (and the billing link) opens **Editar cliente**. Not shown on a cancelled order.

**Editar cliente** (mocks 4, 6): modal; at 390 px **Guardar** above **Cancelar**, full width.
- «Nombre», «Celular» (country selector, Peru by default), then «Datos de facturación» with «Opcional. Se usan al emitir la boleta o factura de este pedido.»: «Documento» (DNI, RUC, Carné de extranjería, Pasaporte), «Número», «Nombre o razón social», «Dirección fiscal (opcional)».
- **Guardar** saves the customer and billing data at once and closes; «Cliente guardado.» is announced. **Cancelar**, Esc and the close icon discard what was typed.
- Today's customer rules hold: name and phone both or neither («Completa nombre y celular, o deja ambos vacíos.»); emptying both removes the customer (no **Quitar cliente** button) except on a buyer-confirmed order, where it is refused under «Nombre».
- Billing data is all or nothing apart from the fiscal address: with a number, «Nombre o razón social» is required, and the reverse. Number format: DNI 8 digits, RUC 11 digits, carné de extranjería and pasaporte 1–12 letters or digits; the field shows the error.

### «Nueva venta»

«Nueva venta» keeps today's screen, layout, texts and saving: inline «Cliente», open «Entrega» tabs, draft payments, totals in «Productos», **Guardar venta**. It shares with the saved view the product picker, the delivery fields (shown open in its own card), the payment form and the view's unsaved-changes and leave rules. It does not share the header, the compact product rows, «Pago», the «Entrega» summary or **Editar cliente**. Its E2E specs must keep passing unchanged.

## Rules

| Aspect | Behavior |
| --- | --- |
| Page edits | Products and delivery are pending edits saved together by **Guardar cambios**, as today. Payments, fulfillment, cancelling, the receipt and **Editar cliente** act at once. |
| **Editar cliente** with unsaved changes | Allowed. It saves only the customer and billing data; pending product and delivery edits stay pending. A delivery being edited with «Igual que el cliente» follows the new customer. |
| Blocked by unsaved changes | Unchanged: **Registrar pago**, **Aprobar**, **Marcar enviado**, **Entregar directamente**, **Marcar entregado**, **Cancelar pedido**, label and receipt (these two are replaced by the save buttons). **Anular pago**, **Rechazar** and **Ver captura** stay enabled. |
| Header payment label | Pending report on a non-cancelled order → «Pago por revisar»; else balance above S/ 0.00 → «Por cobrar S/ 60.00» (the balance); else «Pagado». |
| Header delivery label | «Por entregar», «Enviado», «Entregado». A completed order shows «Completado» alone; a cancelled one «Cancelado» alone. |
| Billing data | Kept on the order, copied nowhere else. It never changes the customer, contact or recipient. Changing it after a receipt was issued does not change the receipt. |
| Prefill on issuing | **Boleta** prefills DNI, carné de extranjería or pasaporte data; **Factura** prefills RUC data with its fiscal address. Data of the other kind leaves the dialog empty as today («Clientes Varios» for a boleta). What is typed in the dialog stays with the receipt only. |
| Edit locks | Unchanged ([Order view · What can change when](../order-view.md#what-can-change-when)). Customer and billing stay editable after shipping and delivery; nothing is editable on a cancelled order except **Anular pago**. |

## States

The mocks show an active unpaid, reported and paid order pending delivery. The rest:

| Order | Header labels | Productos | Pago | Entrega | Cliente | Más acciones |
| --- | --- | --- | --- | --- | --- | --- |
| Waiting for stock | As paid or partial | Editable | As usual | Foot button disabled with the stock reason; notice under the header | Editable | Cancelar pedido |
| Shipped | Payment label · «Enviado» | Locked, one note | As usual | No **Editar**; «Enviado el …» and **Marcar entregado** | Editable | Receipt items only |
| Delivered, balance due | «Por cobrar S/ 40.00» · «Entregado» | Locked | **Registrar pago** while balance | No **Editar**; «Entregado a … el …» | Editable | Receipt items only |
| Completed | «Completado» | Locked | «Pagado» | As delivered | Editable | Receipt items only |
| Cancelled | «Cancelado» | Read-only, no note | No label, rows read-only except **Anular pago**; no **Registrar pago** | No **Editar**; «Pedido cancelado el …» | No **Editar** | Receipt items only |

Voiding a payment of a completed order returns it to «Por cobrar» · «Entregado», as today.

## When something fails

Page saves, payment actions, fulfillment, cancelling and issuing keep today's outcomes and texts ([Order view · Outcomes](../order-view.md#outcomes)). New:

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| **Editar cliente** succeeds | Modal closes, card updated, «Cliente guardado.» | Continue |
| Invalid field in the modal | Field marked with its message; nothing sent | Correct |
| Not sent | «No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.» in the modal; data intact | **Guardar** again |
| In doubt | «No sabemos si se guardó. Verificando…» in the modal; it re-reads the order: equal to what was typed → closes with «Cliente guardado.»; otherwise stays open with the data | Wait |
| Customer changed elsewhere meanwhile | «Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.»; the modal shows the current data | Edit and save |
| Order cancelled meanwhile | «El pedido está cancelado; no se guardaron los cambios.»; modal closes, page reloads | None |
| Copy fails | «No se pudo copiar el enlace.» | Retry |

## Information that is kept

- New on the order: billing document type, number, name or razón social and fiscal address, all optional, editable while the order is not cancelled. Existing orders start without it.
- The receipt keeps its own copy of the buyer, as today; the order's billing data is only the prefill.

## Vocabulary

- **comprobante** (header button, «Emitir comprobante» / «Imprimir comprobante» / «Comprobante»): the boleta or factura. Founder decision of 2026-12-12; it replaces the rule that kept bare «comprobante» for the buyer's payment proof. The payment proof is «captura» in the rows (**Ver captura**).
- **datos de facturación** (order): the buyer's document and name for the receipt. Not the company's fiscal profile, which stays «Facturación electrónica» / **Configurar facturación**.

## Closed decisions

| Decision | Why |
| --- | --- |
| One breadcrumb, two state labels on the title line, one info line under it | The state appeared three times and the header had no hierarchy |
| Removed: «Estado del pedido», «Boleta o factura» and «Enlace del pedido» cards, the stepper, **Ver ventas**, helper sentences repeating rules | They repeated what the header and cards already show |
| Products edited in place with one add row; totals in «Pago» | One way to add; money in one place |
| «Entrega» is a summary with **Editar** and the next step at its foot | The open form made the page long; the next step belongs to the delivery |
| **Editar cliente** saves at once, outside the page's pending changes | The customer has no stock or price effect and was already savable alone |
| Billing data kept on the order and prefilled when issuing | The seller typed the same RUC again for each attempt |
| «Nueva venta» keeps today's screen | No regression on the creation flow; it is not part of the approved redesign |

## Acceptance criteria

1. «Pedido #1126» unpaid with home delivery shows «Kira Store › Ventas › Pedido #1126» once, «Por cobrar S/ 162.00» and «Por entregar» on the title line, «Jorge Luis · 11 dic, 3:05 p. m. · Desde el catálogo · Copiar enlace» under it, **Imprimir rótulo**, **Emitir comprobante** and ⋯; no «Estado del pedido», «Boleta o factura» or «Enlace del pedido» card and no **Ver ventas**.
2. The seller raises «Collar cadena de acero» from 3 to 4: the header shows «Cambios sin guardar», **Descartar** and **Guardar cambios** instead of the label and receipt buttons; «Pago» shows the estimate S/ 201.00 with the estimate note; **Guardar cambios** stores it and the header returns to **Imprimir rótulo** and **Emitir comprobante**.
3. Pressing «/» outside a text field opens the picker; «Productos» has no header add button and no dashed search box.
4. With a pending Yape report, header and «Pago» say «Pago por revisar»; **Aprobar** with S/ 162.00 turns both into «Pagado» with a check, hides **Registrar pago** and enables **Marcar enviado** with «Entregar directamente».
5. Unpaid order: **Marcar enviado** is disabled with «Se puede enviar cuando haya un pago confirmado.» and «Entregar directamente» is not shown.
6. A confirmed S/ 20.00 payment's ⋯ › **Anular pago** asks «¿Anular el pago de S/ 20.00?»; **Mantener pago** changes nothing.
7. **Editar** in «Entrega», a new address, **Listo**: the summary shows the new address and the header «Cambios sin guardar»; **Descartar** restores the saved address.
8. With products edited and not saved, **Editar cliente** saves RUC 20601234567 «Comercial Kira S.A.C.»: «Cliente» shows «RUC 20601234567 · Comercial Kira S.A.C.», the product edit is still pending.
9. **Emitir comprobante** › **Factura** opens the dialog with RUC 20601234567, «Comercial Kira S.A.C.» and the fiscal address filled; **Boleta** on the same order opens with the buyer empty.
10. After issuing B001-00012 the header line shows «Boleta B001-00012», the button reads **Imprimir comprobante** and opens the PDF, ⋯ offers **Descargar XML**.
11. A receipt «Sin confirmar» shows «Boleta B001-00012 · sin confirmar» and **Comprobante** ▾ with **Comprobar ahora**; Boleta and Factura are not offered.
12. A company without a complete fiscal profile sees **Emitir comprobante** ▾ with **Configurar facturación**; with invoicing off there is no receipt button.
13. «Editar cliente» with RUC and an empty name marks «Nombre o razón social» and sends nothing; DNI «1234» marks «Número».
14. A shipped order shows «Enviado», products with plain quantities and the lock note, no **Editar** in «Entrega», «Enviado el …» and **Marcar entregado**; **Editar** in «Cliente» still works.
15. A cancelled order shows «Cancelado» alone, no **Registrar pago**, no **Editar** in any card, no **Copiar enlace**, and **Anular pago** still in confirmed rows.
16. At 390 px the cards stack Productos, Pago, Entrega, Cliente; the buttons read **Rótulo** and **Comprobante**; product controls go to a second line; nothing overflows horizontally.
17. In dark theme every label, card and the modal use the theme tokens (mock 7).
18. «Nueva venta» creates an order exactly as today and its E2E specs pass unchanged.

## Open items and questions

Questions (answer with the option number):

1. The «Enlace del pedido» card carried the buyer-confirmation line («Pendiente de confirmación» / «Confirmado por el comprador»), which the approved header line does not include.
   (1) Drop it from the saved order view. Recommended: the founder fixed the header line's contents and catalog orders only exist once confirmed; the line mattered only for manual orders sent by link.
   (2) Add «· Confirmado por el comprador» / «· Pendiente de confirmación» to the header line. Keeps today's information; one more item on a line the founder kept short.

2. With «comprobante» now naming the boleta or factura, the payment-proof texts still say «comprobante» («Comprobante de pago» dialog, «¿Rechazar este comprobante?», «Rechazar comprobante»).
   (1) Keep them as they are. Recommended: decision 11 keeps the payment forms unchanged and the rows already say **Ver captura**.
   (2) Rename them to «captura» on web («¿Rechazar esta captura?»). Removes the double meaning on one screen; touches payment texts outside the approved scope, and mobile and checkout would still say «comprobante».

Decided unless objected:
- **Anular pago** lives in a ⋯ menu on each confirmed payment row.
- **Más acciones** holds **Cancelar pedido**, **Descargar XML**, **Comprobar en SUNAT** and **Comprobar comprobante**; it is hidden when empty.
- A reported payment row shows no amount or method (the mock shows «Yape» and S/ 162.00), because the buyer does not declare them.
- Completed orders show «Completado» alone and cancelled ones «Cancelado» alone, the sales list redesign's words.
- «Stock descontado» / «Stock pendiente» is removed from «Productos»; the waiting notice and the fulfillment reason stay.
- A rejected receipt shows its reason as an alert under the header; the number is shown only for «Emitida» and «Sin confirmar».
- The issue dialog does not write the typed buyer back to the order; billing data prefills only the matching receipt type.
- **Editar cliente** is allowed with unsaved page changes and saves only the customer and billing data; **Quitar cliente** is replaced by emptying both fields.
- Without a store link, **Copiar enlace** reads **Elegir link de la tienda**; on a cancelled order it is hidden.
- «Nueva venta» keeps today's screen entirely; only the picker, delivery fields, payment form and unsaved-changes rules are shared.
- The sales list is not touched.

Documentation step (on merge): [Electronic invoicing](../electronic-invoicing.md) changes «Buyer, typed per receipt … nothing is prefilled from them» and the out-of-scope «remembering buyer data»: billing data is now kept on the order and prefilled; its «Web surfaces» card section is replaced by the receipt button above. [Order view](../order-view.md) and the «Web Pagos card» and «Fulfillment buttons» parts of [Orders](../orders.md) are rewritten to this design.
