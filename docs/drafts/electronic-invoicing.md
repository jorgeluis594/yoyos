# Electronic invoicing on web: product definition

**Status:** definition ready to implement (approved by the product review gate in round 3, 30/11/2026; the founder confirms the gate's answers in the final pull request). Today Yoyos stores no fiscal data: orders, the order view («Pedido #1042», [order-view](../order-view.md)), payments and the per-company settings pages exist; boletas and facturas do not. Todoist task 6j6GmpVmPmVF6CP3, 30/11/2026. The technical design is [electronic-invoicing-technical.md](electronic-invoicing-technical.md) in this folder.

## Problem and situation

A seller closes a sale of S/ 89.00 on WhatsApp. The buyer, a small shop, writes «¿me das factura con mi RUC?». Today the seller opens the Factpro panel in another tab, retypes the products, the prices and the buyer's RUC, works out the base and the IGV by hand, downloads the PDF and sends it in the chat. A retyped price or a cent of IGV off makes SUNAT reject it, and the buyer waits in the chat while the seller fixes it. Nothing in Yoyos records that the order has a receipt, so opening the order later does not tell whether it was already invoiced.

## Goal

The seller configures their business's fiscal data and Factpro token once, and from a paid order issues a boleta or a factura in one step, with the order's products and total, and always sees on the order whether it was issued, rejected (and why) or is still in doubt, with the PDF and XML to send in the chat.

Hypothesis: if it works, sellers stop retyping orders in the Factpro panel. It would show as businesses with a complete fiscal profile that keep issuing from Yoyos week after week after their first month; a business whose issues drop to zero went back to the panel, and is asked why.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller setting up the business to invoice, once, with their Factpro data at hand | Enter RUC, razón social, address, series and the Factpro token, and know whether they are ready to issue | Core web, Configuración → Facturación electrónica |
| Seller who just got paid and the buyer asks for a boleta or factura in the chat | Issue it from the order and download the PDF to send it | Core web, order view «Pedido #1042» |
| Seller reviewing an order later | See whether it has a boleta or factura, its number, its state, the rejection reason, and download it | Core web, order view |
| Seller editing or cancelling an invoiced order from the phone | See up front that products and delivery charge are frozen, and be warned when cancelling that the receipt stays valid | Mobile order detail and delivery screen: lock note, disabled controls and one line in the cancel confirmation |
| Buyer reviewing an invoiced order on its link | Understand why the delivery can no longer change | Checkout: only the refusal message |
| Buyer | Receives the PDF through the chat; sees nothing else new in Yoyos | None |

Mobile neither issues, shows nor downloads boletas and facturas (task scope: the receipt is the business's, and this version is web only). A seller who works from the phone opens the web in the phone's browser to issue or download: the card and the dialog work at phone width, and **Descargar PDF** hands the file to the browser (open or share), so it can be sent in the chat. Trigger to revisit: sellers asking to issue or download from the phone. Mobile only learns, from the order it already loads, whether the order has a live boleta or factura (a yes/no with its type, not a receipt view), and uses it to lock and warn; this amends the task's "no mobile change" line (gate decision, see «Questions decided by the review gate»).

## First-version scope

1. **Fiscal profile per company** (only companies whose country is Peru): RUC, razón social, nombre comercial, dirección fiscal, ubigeo, código de establecimiento, one boleta series and one factura series with the next number of each, and the Factpro token. The token is saved and never shown again, to anyone.
2. **Issuing one boleta or factura per order** from the core web order view, once confirmed payments cover the order's total and its delivery is defined (not «Entrega por definir»): one line per order item plus a line «Entrega» when the order charges delivery, all taxed at IGV 18 %, in soles, paid in cash («Contado»), dated today in Lima time.
3. **Buyer data** typed in the issue dialog: for a factura, RUC and razón social (required) and dirección fiscal (optional); for a boleta, a document and name (optional up to S/ 700.00, required above), «Clientes Varios» when left empty.
4. **Visible state** on the order: «Pendiente», «Emitida», «Rechazada», «Sin confirmar», with SUNAT's confirmation shown on an issued one, Factpro's rejection reason, and **Descargar PDF** / **Descargar XML** when issued.
5. **The order freezes** its products and delivery charge once it has a live boleta or factura, on every path that writes them (web, mobile, checkout, chat messages and their undo). Cancelling stays allowed and does not void it; web and mobile say so in the cancel confirmation.
6. **Company isolation**: a business never sees, uses or reaches another's fiscal profile, token or receipts.

Meeting points left for other features: credit notes and voiding hang from the same boleta or factura on the same card; a sales-list filter or column reads the same state. Nothing here is undone for them.

## Out of this version

- **Credit notes and voiding** (task scope). Until then a mistaken receipt, or one of a cancelled order, is voided in the Factpro panel, and Yoyos keeps showing it as issued. ⚠ Real risk: a cancelled order keeps an issued boleta or factura in Yoyos with no way to record the voiding; flagged for a Todoist task.
- **Daily summary of boletas** (task scope). Open with the provider whether Factpro sends it itself. ⚠ Real risk: if Factpro requires it and nobody sends it, boletas are never confirmed by SUNAT and stay «SUNAT: por confirmar»; flagged for a Todoist task if Factpro says it is required.
- **Retenciones and percepciones; invoicing per payment instead of per order** (task scope).
- **Any issuing, viewing or downloading on mobile** (task scope). Mobile only shows the freeze and the cancel warning. Trigger: sellers asking to issue from the phone.
- **Businesses exonerated from IGV (Amazonía), IGV rates other than 18 % and Nuevo RUS restrictions.** Trigger: a business in one of those regimes signs up.
- **Free-transfer lines («gratuitas») for gifts at S/ 0.00.** They are left out of the receipt. Trigger: a business that needs gifts listed on its receipts.
- **Currencies other than soles and credit sales («Crédito»).** Trigger: a business that sells in dollars or on credit.
- **Sending the receipt by email from Factpro.** The seller sends the PDF in the chat.
- **Looking up the buyer's razón social from the RUC.** Typed by hand, as addresses are.
- **Remembering a buyer's fiscal data for the next order.** Trigger: repeat business buyers who complain about retyping.
- **A receipts list or report, and a sales-list column or filter «Sin boleta ni factura».** Trigger: sellers asking which paid orders still lack one.
- **Checking the token against Factpro when saving the profile.** A wrong token is caught on the first issue with its own message, and nothing is issued.
- **Deleting the fiscal profile.** Its fields are edited; a business that stops invoicing simply stops issuing.

## Flow

1. The seller opens Configuración → Facturación electrónica, types the fiscal data, picks the department, province and district of the fiscal address, types the series and next numbers, pastes the Factpro token and presses **Guardar**. The page shows «Listo para emitir boletas y facturas.».
2. In «Pedido #1042», paid and with its delivery chosen, the card «Boleta o factura» shows **Emitir boleta o factura**.
3. The dialog opens on **Boleta**, with «Clientes Varios», the lines, «Op. gravada», «IGV (18 %)» and «Total» equal to the order's total.
4. The seller presses **Emitir boleta** («Emitiendo…»). Factpro answers in a few seconds; the dialog closes and the card shows «Boleta B001-124 · Emitida» with **Descargar PDF** and **Descargar XML**, and «SUNAT: aceptada» or «SUNAT: por confirmar».
5. The seller downloads the PDF and sends it in the chat. From now on the order's products and delivery charge are frozen.

Alternative paths:

- **Factura:** in step 3 the seller chooses **Factura** and types RUC and razón social (and the address if they have it); the button reads **Emitir factura**.
- **The order changed while the dialog was open:** nothing is issued; the dialog refreshes its detail and asks to review and issue again.
- **Rejected:** the card shows «Rechazada» with the reason and **Emitir de nuevo**, which reopens the dialog with the previous type and buyer data.
- **Wrong token:** nothing is issued; the dialog says Factpro did not accept the token, with **Configurar facturación**.
- **In doubt:** the card shows «Sin confirmar»; Yoyos checks by itself and the seller can press **Comprobar ahora**. Issuing again is blocked until it resolves.
- **SUNAT rejects an issued one later:** the card turns «Rechazada» with an alert to tell the buyer, and **Emitir de nuevo**.
- **No delivery yet:** the button is disabled with **Elegir entrega**; the seller chooses the delivery (or the buyer does in checkout), records the payment that covers the new total and issues.
- **Cancelling the order** (web or mobile): allowed; the confirmation says the boleta or factura is not voided, and the web card keeps showing it.
- **Abandoning:** closing the dialog before **Emitir** issues and keeps nothing. Closing the tab after **Emitir** leaves the receipt in its state; reopening the order shows it.

## Screens

**Configuración → Facturación electrónica** (`settings/invoicing`, web only, shown only to companies in Peru, next to «Medios de cobro»):

- Description: «Emite boletas y facturas desde tus pedidos con tu cuenta de Factpro.»
- Card «Datos del negocio»: «RUC», «Razón social», «Nombre comercial (opcional)», «Dirección fiscal», «Departamento», «Provincia», «Distrito» (the same pickers as delivery addresses; the district gives the ubigeo, never typed), «Código de establecimiento» (prefilled «0000», hint «Lo ves en Factpro o en tu ficha RUC. Si tienes un solo local, suele ser 0000.»).
- Card «Series»: «Serie de boletas» (placeholder «B001») with «Próximo número» (placeholder «1»), «Serie de facturas» («F001») with its «Próximo número». Hint: «Usa series que solo emitas desde Yoyos. Si ya emitiste con ellas en Factpro, escribe el número que sigue.»
- Card «Conexión con Factpro»: before a token is saved, a password field «Token de Factpro» with the hint «Lo encuentras en Factpro, en la configuración de tu empresa.»; the browser does not autofill it. After saving: «Token guardado» with **Cambiar token**, which opens an empty field and **Cancelar**. Saving with that field left empty keeps the saved token; an opened field with text counts as an unsaved change. The token is never shown, not even partially.
- Main action **Guardar** at the end («Guardando…» while sending). A form, not autosave: the data only makes sense complete.
- Field errors next to each field, keeping what was typed: «El RUC tiene 11 dígitos y empieza con 1 o 2.», «La serie de boletas empieza con B y tiene 4 caracteres, por ejemplo B001.» (F for facturas), «Escribe un número de 1 o más.», «Debe ser mayor que 123, el último que emitiste con B001.», «El código de establecimiento tiene 4 dígitos.», «Completa este campo.». Pressing **Guardar** with errors sends nothing, shows «No se guardó: revisa 2 campos marcados.» and moves focus to the first one.
- States: loading («Cargando…»); never configured (empty form and «Aún no puedes emitir boletas ni facturas. Completa tus datos y guarda.»); complete («Listo para emitir boletas y facturas.» with the hint «La conexión con Factpro se comprueba al emitir la primera vez.»); load error («No pudimos cargar tus datos de facturación.» with **Reintentar**); saved («Datos guardados.», announced politely); save failed («No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.», form intact).
- Leaving with unsaved changes asks «¿Descartar los cambios?» (**Descartar cambios** / **Seguir editando**).
- A company outside Peru that opens `settings/invoicing` directly gets the app's usual not-found page, as for any page it does not have.

**Card «Boleta o factura» in «Pedido #1042»** (saved orders only; right column after «Pagos»; in the one-column layout right after «Pagos», before «Cliente»):

- Each state shows a badge with icon and text («Pendiente» clock, «Emitida» check, «Rechazada» cross, «Sin confirmar» question mark); colour is never the only signal.
- **No complete fiscal profile:** only «Para emitir boletas y facturas, completa tus datos de facturación.» with the link **Configurar facturación**. No issue button. On a cancelled order without a boleta or factura, «Pedido cancelado» wins and there is no link.
- **Profile complete, nothing issued:** «Este pedido no tiene boleta ni factura.» and **Emitir boleta o factura**.
  - Not covered by confirmed payments: the button is `aria-disabled` and an amber note says «Para emitir, registra los pagos hasta cubrir el total.» with **Agregar pago**, which scrolls to and focuses «Pagos» (the «Estado del pedido» pattern).
  - Covered by payments but with «Entrega por definir»: the button is `aria-disabled` and an amber note says «Para emitir, elige primero la entrega: el total debe ser el final.» with **Elegir entrega**, which scrolls to and focuses «Entrega». If both payment and delivery are missing, the payment note shows first.
  - Unsaved changes in the view: `aria-disabled` under «Tienes cambios sin guardar. Guarda o descarta los cambios primero.», like the other immediate actions.
  - Cancelled order: «Pedido cancelado» and no button.
- **«Pendiente»:** «Boleta B001-124 · Pendiente» and «Enviando la boleta a Factpro…». No actions. It lasts only while Yoyos waits for Factpro's answer (initial limit: 30 seconds, adjustable); then it becomes «Emitida», «Rechazada» or «Sin confirmar».
- **«Emitida»:** «Boleta B001-124 · Emitida el 30 nov, 10:15», the buyer («Clientes Varios», «DNI 45678912 · Rosa Quispe» or «RUC 20601234567 · Bodega Rosita S.A.C.»), «Op. gravada S/ 75.42 · IGV S/ 13.58 · Total S/ 89.00», **Descargar PDF** and **Descargar XML**, and one SUNAT line:
  - «SUNAT: aceptada», with SUNAT's text when Factpro gives one («La Factura numero F001-12, ha sido aceptada»);
  - «SUNAT: por confirmar. Puedes enviarla al comprador; te avisaremos aquí si SUNAT la rechaza.», with **Comprobar ahora**.
- **«Rechazada»:** «Boleta B001-124 · Rechazada», a plain reason with its remedy and, below, «Detalle de Factpro: <Factpro's text, verbatim>». Main action **Emitir de nuevo**. Reasons:
  - Factpro or SUNAT refused the data: «Factpro rechazó la boleta. Corrige los datos y emítela de nuevo.»
  - The number was already used in Factpro: «Ese número ya se usó en Factpro. Sube el próximo número en Configurar facturación y emítela de nuevo.» with **Configurar facturación**.
  - SUNAT rejected one that was «Emitida»: alert «SUNAT rechazó la boleta B001-124 después de emitida. No es válida: avísale al comprador y emite una nueva.»
  - A check found Factpro never registered it: «Factpro no registró esta boleta. Puedes emitirla de nuevo.»
  - The reason and the SUNAT alert text stay on the card until a new attempt replaces it, so a seller who was not looking when it changed still reads it.
  - On a cancelled order there is no **Emitir de nuevo**: the card shows the rejection and «Pedido cancelado».
  - A rejected one does not freeze the order; the freeze returns with the next live one.
- **«Sin confirmar»:** «Boleta B001-124 · Sin confirmar» and «No sabemos si Factpro la emitió. Lo estamos comprobando; no la emitas en Factpro mientras tanto.», with **Comprobar ahora** («Comprobando…» while it runs). After Yoyos stops checking by itself: «Ya no lo comprobamos solos. Pulsa Comprobar ahora o revísala en Factpro. Mientras tanto, los productos del pedido siguen bloqueados.»
- **Cancelled order with a live one:** the card keeps showing it with its downloads and adds «El pedido se canceló; esta boleta sigue vigente. Anúlala en Factpro si corresponde.»
- **Refresh:** while the order view is open, the card reads its state again every 10 seconds while «Pendiente» or «Sin confirmar» or «SUNAT: por confirmar» (initial value, adjustable), and on opening the order. A change made by itself, by **Comprobar ahora** or by another tab is announced: politely for «Emitida» and SUNAT acceptance, as an alert for «Rechazada».
- The number is always shown complete («B001-124»), never truncated. Card actions (**Emitir boleta o factura**, **Descargar PDF**, **Descargar XML**, **Comprobar ahora**, **Emitir de nuevo**) have touch targets of at least 44 px.
- If only this card cannot be read: «No pudimos cargar la boleta o factura.» with **Reintentar**, never «Este pedido no tiene boleta ni factura.».

**Dialog «Emitir boleta o factura»** (modal; full screen below 640 px):

- Tabs **Boleta** (default) and **Factura**, with tab semantics and 44 px touch targets.
- Boleta, block «Comprador»: «Tipo de documento» (preselected «DNI»; also «Carné de extranjería» and «Pasaporte»), «Número de documento» and «Nombre»; hint «Déjalo vacío para emitirla a Clientes Varios.». Empty number and name issue to «Clientes Varios» whatever the type. Only one of number or name: «Completa documento y nombre, o deja ambos vacíos.». Total above S/ 700.00: the block is required and the hint reads «Para boletas de más de S/ 700.00 se necesita el documento y el nombre del comprador.». Formats: «El DNI tiene 8 dígitos.», «El carné de extranjería tiene hasta 12 letras o números.», «El pasaporte tiene hasta 12 letras o números.».
- Factura, block «Comprador»: «RUC» and «Razón social» required («El RUC tiene 11 dígitos y empieza con 1 o 2.»), «Dirección fiscal (opcional)».
- Switching tabs keeps what was typed in each one until the dialog closes.
- Block «Detalle»: one row per order line («Traje de Príncipe Azul · Talla M», «2 × S/ 89.00», «S/ 178.00») and «Entrega» with its charge when the order has one; then «Op. gravada», «IGV (18 %)» and «Total», read-only. «Se emitirá con la serie B001.» and «Fecha de emisión: 30/11/2026».
- Opening the dialog puts focus on the **Boleta** tab; **Cancelar**, Esc or the close icon return focus to **Emitir boleta o factura**.
- Main action **Emitir boleta** or **Emitir factura**; secondary **Cancelar**. «Emitiendo…» while sending; meanwhile **Cancelar**, Esc and the close icon are disabled, because closing would not stop the issue (the wait lasts at most 30 seconds, then the card shows the result or «Sin confirmar»). Invalid fields: nothing is sent; focus goes to the first marked field.
- After issuing, the dialog closes and focus goes to the card's heading; «Boleta emitida.» is announced politely, a rejection as an alert.
- Closing the dialog with typed data asks nothing: nothing was issued and the data is not kept.

**Lock notes on the order** (web, while the order has a live boleta or factura; «boleta B001-124» stands for the real type and number):

- «Productos»: the stepper, remove icons and **Agregar producto** are disabled with the card note «Este pedido tiene la boleta B001-124; los productos ya no se pueden cambiar.». If the order is also shipped, delivered or cancelled, that state's note wins (one note per card).
- «Entrega»: the method tabs, district, rate and agency are disabled with «Este pedido tiene la boleta B001-124; la entrega solo admite cambios de destinatario y dirección.». Recipient, address text, reference and identity document stay editable while delivery is pending.
- «Estado del pedido» → **Cancelar pedido**: its confirmation adds «Este pedido tiene la boleta B001-124. Cancelarlo no la anula: anúlala en Factpro.» when it is «Emitida», and «Este pedido tiene la boleta B001-124 sin confirmar. Cancelarlo no la anula: revísala en Factpro y anúlala si se emitió.» when it is «Pendiente» or «Sin confirmar».
- WhatsApp orders: a live boleta or factura closes the order to chat messages, like a payment does today. **Cambios por mensajes** shows the reason instead of **Deshacer**, and the review opens read-only (no quantity, **Quitar** or **Deshacer mensaje**), as on a shipped order, with the «Productos» lock text.

**Mobile** (no new screens), from the order it already loads:
- Order detail: **Editar productos** is not offered and the products show the note «Este pedido tiene boleta o factura; los productos ya no se pueden cambiar.», as a shipped order shows its own.
- Delivery screen: method, district, rate and agency are disabled with «Este pedido tiene boleta o factura; la entrega solo admite cambios de destinatario y dirección.»; recipient and address stay editable.
- **Cancelar pedido**: the confirmation adds «Este pedido tiene boleta o factura. Cancelarlo no la anula: anúlala en Factpro.» (for «Pendiente» or «Sin confirmar»: «… revísala en Factpro y anúlala si se emitió.»).
- Fallback for a screen loaded before the issue: the save is refused with the same texts, the order reloads and the edit is discarded.

**Checkout** (buyer): on an order with a live one, the delivery choice is not offered and the current delivery is shown read-only. A replacement sent from a page loaded before the issue is refused with «La entrega de este pedido ya no se puede cambiar. Si necesitas otra, escríbele a la tienda.», and the page refreshes.

## Rules

| Aspect | Behavior |
| --- | --- |
| Who issues | Every user of the company, from core web (Yoyos has no user roles), who can also edit the profile and replace the token. Each company issues with its own Factpro account and token; Yoyos does not issue on anyone's behalf. |
| Profile complete | RUC, razón social, dirección fiscal, ubigeo, código de establecimiento, both series with their next numbers and a saved token. Nombre comercial is optional. Without a complete profile nothing can be issued, from the screen or by calling the API directly. |
| When it can be issued | Only when confirmed payments cover the total («Pagado» or «Venta completada») and the order has a delivery (home, agency or store pickup; not «Entrega por definir»), and never on a cancelled order. Reported payments do not count. Example: a paid order of S/ 89.00 without delivery cannot be issued until the seller or the buyer chooses one, because its charge would change the total. |
| Live boleta or factura | One that is «Pendiente», «Emitida» or «Sin confirmar». An order has at most one, of either type: deliberately stricter than the task's "no two live of the same type", following its closed decision «una orden, un comprobante». A «Rechazada» one is not live: the seller can issue again, with the same or the other type. |
| Boleta or factura | The seller chooses. Factura requires buyer RUC and razón social; the address is optional. Boleta to «Clientes Varios» when no document is given; with a total above S/ 700.00 (S/ 700.00 exactly does not) the buyer's document and name are required (SUNAT rule). Assumption: Factpro accepts a factura without buyer address, as SUNAT does; if implementation finds it does not, the field becomes required. |
| Lines | One per order item: product name and combination, quantity, unit price with IGV, line total. A delivery charge above S/ 0.00 adds the line «Entrega». No discounts (orders have none). An item at S/ 0.00 (a gift) is left out of the receipt: it does not change the total, and a taxed line at S/ 0.00 would be rejected (SUNAT uses free-transfer lines, out of this version). An order whose total is S/ 0.00 cannot be issued: the button is `aria-disabled` with «Este pedido no tiene importe para emitir.». |
| Amounts | The order's stored amounts are the only authority; issuing never changes them. Every price includes IGV 18 %. The total equals the order total to the cent, and base plus IGV equal each line's total and the overall total to the cent. Example: S/ 89.00 → Op. gravada S/ 75.42, IGV S/ 13.58. The split follows SUNAT's and Factpro's rounding to the cent, not the repository's generic money truncation; the exact method is resolved in architecture. |
| What the seller saw | Issuing uses exactly the lines and total the dialog showed. If the order's items, delivery charge or total changed meanwhile, or it stopped being covered by payments, nothing is issued and the dialog refreshes (see «When something fails»). |
| Freeze | While the order has a live boleta or factura, its items and delivery charge do not change on any path: web, mobile item edit, a delivery replacement from web, mobile or checkout. Recipient, address text, reference and identity document of the delivery stay editable while delivery is pending. The district is locked deliberately even when the rate would not change: a buyer who moves district is served after voiding in Factpro, which keeps the issued receipt fixed. A live one closes a WhatsApp order to chat messages even if its payments are voided later, and **Deshacer mensaje** and the review's corrections are refused like any item edit. |
| Cancelling | Allowed as today (delivery pending), restoring stock. It does not void the boleta or factura: it stays «Emitida», visible and downloadable on the cancelled order, and is voided in Factpro. |
| Payments after issuing | Payments are their own process: approving, rejecting or voiding a payment never touches the boleta or factura, even if the order stops being covered. |
| Token fixed mid-dialog | **Configurar facturación** opens in a new tab; after fixing the token there, pressing **Emitir** again in the dialog works without reloading, because each issue reads the current token. |
| Numbering | Each series numbers on its own from the «Próximo número» the seller set. Two simultaneous issues never get the same number: B001-124 and B001-125. |
| Numbers after a rejection | Every attempt that reached Factpro keeps its own number on its record, rejected or not, and **Emitir de nuevo** always takes the next free number (B001-125 after a rejected B001-124). A number is never shown on two attempts. A gap left by a rejection is normal and is not filled. A wrong token or a failure before reaching Factpro uses no number. Whether SUNAT allows reusing the rejected number does not change this. |
| Never two valid | An order never ends with two valid boletas or facturas. A «Sin confirmar» one turns «Rechazada» only on Factpro's definitive answer that it does not have it and will not register it; while that is not certain it stays «Sin confirmar» and issuing again stays blocked. How that answer is obtained is resolved in architecture. |
| Next number edit | It can be raised at any time, and never set at or below the last number Yoyos used in that series. Changing the series starts from the number the seller types. |
| Series shared with Factpro | The seller is told to use series only Yoyos issues with. If they also issue with it in Factpro, Factpro rejects the duplicate and the seller raises «Próximo número». |
| Date | Today, in Lima time (America/Lima), at the moment of issuing. |
| SUNAT confirmation | Factpro's success makes it «Emitida» at once, with number, PDF and XML; the seller can send it. SUNAT's confirmation is a line on it, not a state. Yoyos checks it by itself (initial: every hour for 3 days, adjustable); after that the line reads «SUNAT: por confirmar. Revísala en Factpro.» and **Comprobar ahora** still works. |
| Checks of «Sin confirmar» | Yoyos checks by itself every 5 minutes for the first hour, then every hour until 24 hours (initial values, adjustable); then only **Comprobar ahora**. |
| Token | Write only. After saving, no screen, API response, log, mobile app, assistant or MCP response contains it, not even partially. **Cambiar token** replaces it. |
| Buyer data | Typed for each receipt and kept with it. It does not change the order's «Cliente», the contact or the delivery recipient, and nothing is prefilled from them. |
| Companies outside Peru | Do not see the settings page or the card. |

## States

| State | Meaning | What triggers it | What can be done | What the seller sees |
| --- | --- | --- | --- | --- |
| Pendiente | Sent to Factpro; waiting for its answer (up to 30 seconds) | **Emitir** | Wait; the card refreshes by itself | «Enviando la boleta a Factpro…» |
| Emitida | Factpro issued it, with number, PDF and XML | Factpro's success, or a check that finds it | Download and send; **Comprobar ahora** while SUNAT has not confirmed | Number, date, buyer, amounts, SUNAT line |
| Rechazada | Factpro or SUNAT refused it, or Factpro definitively never registered it; it is not valid | Factpro's error, SUNAT's later rejection, or a definitive check | **Emitir de nuevo** | Plain reason with remedy, plus Factpro's detail |
| Sin confirmar | It reached Factpro (or may have) and no answer arrived | Timeout, cut connection, unreadable answer | **Comprobar ahora**; issuing again is blocked | The in-doubt text |

Transitions: Pendiente → Emitida | Rechazada | Sin confirmar; Sin confirmar → Emitida | Rechazada; Emitida → Rechazada only when SUNAT rejects it. Rechazada is final for that attempt. A new attempt after a rejection is a new record with the next number; the card shows the latest, and rejected ones are kept with their reason.

Existing orders have no boleta or factura and show «Este pedido no tiene boleta ni factura.»; there are no production businesses, so nothing is converted.

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| **Guardar** profile succeeds | «Datos guardados.» and, if complete, «Listo para emitir boletas y facturas.» | Issue from an order |
| **Guardar** profile with invalid fields | Fields marked with their message; nothing saved; form intact | Correct and save |
| **Guardar** profile not sent | «No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.»; form intact | Save again (same data, harmless) |
| **Guardar** profile in doubt | «No sabemos si se guardaron tus datos. Verificando…»; the page reads the profile again and shows «Datos guardados.» or keeps the form for saving again | Wait |
| **Emitir** succeeds | Dialog closes; card «Boleta B001-124 · Emitida…»; «Boleta emitida.» announced | Download and send in the chat |
| **Emitir** with invalid buyer data | Field marked in the dialog; nothing sent | Correct and issue |
| **Emitir**: the order changed since the dialog opened (items, delivery charge or total) | Nothing issued; the dialog stays open with the buyer data intact, its «Detalle» refreshed and the alert «El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.». If the new total crosses S/ 700.00, the buyer block is marked as required | Review and issue again |
| **Emitir**: the order is no longer covered by payments, its delivery was removed, or it was cancelled | Nothing issued; dialog open with its data and «No se emitió: el pedido ya no está pagado.» (or «el pedido ya no tiene entrega», «el pedido se canceló») | Close and fix the order |
| **Emitir**: the order already has a live one (another tab or user) | Dialog closes; «Este pedido ya tiene una boleta o factura.»; the card refreshes and shows it | None |
| **Emitir**: Factpro does not accept the token | Nothing issued, no number used; dialog open with its data and the alert «Factpro no aceptó tu token de conexión. Revísalo en Configurar facturación y vuelve a emitir.» with **Configurar facturación** (opens in a new tab) | Fix the token and issue again |
| **Emitir** rejected by Factpro or SUNAT | Dialog closes; card «Rechazada» with its reason, announced as an alert | **Emitir de nuevo** with the data intact |
| **Emitir** never left the browser | «No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.»; dialog intact | Issue again; it never creates two |
| **Emitir** in doubt (Yoyos sent it and Factpro did not answer) | Card «Sin confirmar»; no issue button | **Comprobar ahora**, or wait for Yoyos's checks |
| The browser lost Yoyos's answer | The card reads the order again and shows whatever state it has; never a second one | Wait |
| **Comprobar ahora** finds it in Factpro | «Emitida», announced | Download |
| **Comprobar ahora** gets Factpro's definitive "not registered" | «Rechazada» with «Factpro no registró esta boleta. Puedes emitirla de nuevo.» | **Emitir de nuevo** |
| **Comprobar ahora** cannot reach Factpro, or the answer is not definitive | «No pudimos comprobarlo. Inténtalo en unos minutos.»; stays «Sin confirmar» | Try again later |
| SUNAT rejects one that was «Emitida» | «Rechazada» with the SUNAT alert, announced; the order unfreezes | Tell the buyer in the chat, **Emitir de nuevo** |
| **Descargar PDF/XML** fails | «No se pudo descargar el PDF. Inténtalo de nuevo.» (or «el XML») | Download again |
| Item edit, delivery replacement or chat undo on a frozen order from a screen loaded before the issue (web, mobile, checkout) | The lock message of that surface; nothing changed; the screen reloads with the controls locked | Change only what is allowed |

- A receipt in doubt is never shown as issued, and issuing again is not offered until a check resolves it.
- Only the answer to the visible attempt changes the dialog; a late answer only refreshes the card.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| User of the company (web) | Their company's fiscal profile without the token, and their orders' boletas and facturas | Edit the profile, replace the token, issue, check, download | See the token after saving; see or use another company's profile, token or receipts |
| User of the company (mobile) | Whether the order has a live boleta or factura (lock notes and cancel warning), not the receipt itself | Edit what the freeze allows; cancel | Issue, see or download boletas and facturas |
| Buyer (order link, catalog) | The lock message when a delivery change is refused | Nothing new | See the boleta or factura, the business's fiscal data or the token |
| AI assistants and MCP server | Nothing new: **Ver pedido** and the sales tools keep omitting boletas and facturas | Nothing | Read receipts, buyer documents or the token |

- The token is write-only because it lets anyone issue in the business's name; the risk is a leak through a screen, an API response or a log.
- Buyer RUC, DNI and address are personal data: they are not written to logs and do not reach the assistants.
- A receipt or profile of another company responds as if it did not exist.

## Information that is kept

- **Fiscal profile:** current company data; each edit replaces the previous one. Issued receipts keep the issuer data, series and number they were issued with.
- **Token:** kept encrypted, replaced on **Cambiar token**, never returned.
- **Each attempt:** type, series and number, issue date, the buyer data typed, the lines and amounts (base, IGV, total), state, SUNAT confirmation, Factpro's reason or SUNAT text, hash, QR, the XML, access to the PDF, Factpro's answer and its external reference. What was issued stays fixed; later edits to the order or the profile do not change it. Rejected attempts are kept with their reason.
- **Not kept:** what was typed in a dialog closed without issuing, and a token refused by Factpro is not recorded on any attempt.

## Vocabulary

- **boleta o factura:** the electronic receipt issued from an order. UI card title «Boleta o factura»; copy names the type («la boleta B001-124») whenever it is known. When a generic noun is unavoidable, «comprobante electrónico». Bare «comprobante» is not used: on the same screen it names the buyer's payment proof («Revisar comprobante» in «Pagos», «Tu comprobante fue rechazado» in checkout).
- **datos de facturación:** the company's fiscal profile. UI page «Facturación electrónica»; link **Configurar facturación**.
- **live:** «Pendiente», «Emitida» or «Sin confirmar»; it freezes the order. Internal term, not shown.
- **«Sin confirmar»:** the in-doubt state; Yoyos does not know whether Factpro issued it, which is not a failure.
- **«SUNAT: por confirmar»:** an issued one SUNAT has not confirmed yet; it can be sent to the buyer.
- **«Clientes Varios»:** the buyer of a boleta issued without a document.

## Closed decisions

| Decision | Why |
| --- | --- |
| Each business issues with its own Factpro account and token | Yoyos is not a PSE and does not issue on anyone's behalf (founder, 30/11/2026) |
| Stored prices include IGV; base and IGV are computed when issuing and the order's amounts never change | The catalog price is what the buyer agreed (founder, 30/11/2026) |
| One order, one live boleta or factura | Invoicing per payment is out of scope (founder, 30/11/2026) |
| Issuing and viewing are web only | The receipt is the business's (task scope) |
| The token is never returned to any client | It lets anyone issue in the business's name |
| Buyer fiscal data is typed per receipt and does not modify the order's customer | What is typed for one agreement stays in it |

## Acceptance criteria

1. A company without a complete fiscal profile opens «Pedido #1042»: the card shows «Para emitir boletas y facturas, completa tus datos de facturación.» and no issue button; a direct API request to issue is refused and nothing is created.
2. A company whose country is not Peru sees neither Configuración → Facturación electrónica nor the card.
3. The seller saves RUC 20601234567, razón social, an address in Miraflores (Lima), B001 next 124, F001 next 1 and a token: the page shows «Listo para emitir boletas y facturas.»; reloading shows «Token guardado» and the token appears in no response.
4. The seller opens **Cambiar token**, leaves it empty and saves: the saved token is kept.
5. An order of S/ 89.00 with S/ 50.00 confirmed: the button is disabled with «Para emitir, registra los pagos hasta cubrir el total.» and **Agregar pago** focuses «Pagos»; the API refuses an issue for it.
6. A paid order of S/ 89.00 is issued as a boleta to «Clientes Varios»: the card shows «Boleta B001-124 · Emitida», Op. gravada S/ 75.42, IGV S/ 13.58, Total S/ 89.00, **Descargar PDF**; series, number, base, IGV, total, hash, QR, XML and Factpro's answer are kept; the order's amounts are unchanged.
7. Factpro issues a boleta and SUNAT has not confirmed it: the card shows «Emitida» with «SUNAT: por confirmar…» and the PDF downloads.
8. A paid order of 3 × S/ 29.90 plus a delivery charge of S/ 10.00 is issued: two lines («… 3 × S/ 29.90» and «Entrega»), total S/ 99.70, bases plus IGV add up to S/ 99.70 exactly.
9. A factura with RUC 20601234567 and razón social «Bodega Rosita S.A.C.» and no address is issued: the card and the XML carry that RUC and razón social.
10. A factura with a 10-digit RUC: the field is marked «El RUC tiene 11 dígitos y empieza con 1 o 2.» and nothing is sent.
11. A boleta for an order of S/ 700.00 without document is issued to «Clientes Varios»; one of S/ 700.01 without document has the buyer block marked and nothing is sent.
12. A pasaporte number of 13 characters is marked «El pasaporte tiene hasta 12 letras o números.».
13. The seller opens the dialog on an order of S/ 89.00; meanwhile the order's total changes to S/ 99.00 from another tab; **Emitir boleta** issues nothing, the dialog shows S/ 99.00 with «El pedido cambió mientras emitías…» and the buyer data intact.
14. Factpro rejects a factura with «El RUC del cliente no existe»: the card shows «Rechazada», «Factpro rechazó la factura. Corrige los datos y emítela de nuevo.» and that detail; **Emitir de nuevo** opens the dialog on **Factura** with the previous data and issues with F001-2, while F001-1 stays rejected.
15. Factpro refuses the token: the dialog stays open with «Factpro no aceptó tu token de conexión…» and **Configurar facturación**; no attempt is recorded and the next issue uses B001-124.
16. After sending B001-125, Factpro's answer is lost: the card shows «Sin confirmar» and no issue button; **Comprobar ahora** finds it issued and shows «Emitida»; the order ends with one valid receipt.
17. With B001-125 «Sin confirmar», **Comprobar ahora** cannot reach Factpro: «No pudimos comprobarlo. Inténtalo en unos minutos.» and it stays «Sin confirmar».
18. SUNAT rejects a factura that was «Emitida»: the card turns «Rechazada» with the SUNAT alert, products become editable again, and **Emitir de nuevo** is offered.
19. Two tabs press **Emitir boleta** on the same order: one is created; the other shows «Este pedido ya tiene una boleta o factura.».
20. Two different orders are issued at the same moment with B001: they get two different consecutive numbers.
21. «Próximo número» of B001 is set to 100 after Yoyos used B001-125: «Debe ser mayor que 125, el último que emitiste con B001.» and nothing is saved.
22. An order with an issued boleta: on web, «Productos» shows «Este pedido tiene la boleta B001-124; los productos ya no se pueden cambiar.» and changing the delivery method is disabled while the recipient can still be changed; on mobile, the order detail offers no **Editar productos** and shows «Este pedido tiene boleta o factura; los productos ya no se pueden cambiar.», and the delivery screen disables the method; a mobile screen loaded before the issue that saves a quantity change is refused with the same text and reloads; in checkout the delivery choice is not offered, and a replacement sent from an older page is refused with «La entrega de este pedido ya no se puede cambiar…».
23. The seller cancels an order with an issued boleta, on web or on mobile: the confirmation says «Cancelarlo no la anula: anúlala en Factpro.»; after cancelling, stock returns, and the web card still shows «Emitida» with **Descargar PDF** and the cancelled-order note. With the boleta «Sin confirmar», the confirmation reads «… revísala en Factpro y anúlala si se emitió.».
24. With unsaved changes in the order view, the issue button is disabled under «Tienes cambios sin guardar…».
25. A profile save gets no answer: «No sabemos si se guardaron tus datos. Verificando…», then «Datos guardados.» if it was saved.
26. **Descargar PDF** fails: «No se pudo descargar el PDF. Inténtalo de nuevo.» and the card is unchanged.
27. No API response and no log line contains the Factpro token, checked in CI.
28. A user of company A requests company B's fiscal profile or a receipt of B: it responds as if it did not exist, and A cannot issue with B's profile.
29. A paid order of S/ 89.00 with «Entrega por definir»: the button is disabled with «Para emitir, elige primero la entrega: el total debe ser el final.» and **Elegir entrega** focuses «Entrega»; the API refuses an issue for it. After choosing home delivery of S/ 10.00 and recording S/ 10.00 more, it can be issued for S/ 99.00.
30. A cancelled order without a live boleta or factura: the card shows «Pedido cancelado» and no button.
31. SUNAT rejects the boleta of an order already cancelled: the card shows «Rechazada» with the SUNAT text and «Pedido cancelado», and no **Emitir de nuevo**.
32. A WhatsApp order with an issued boleta whose payment is then voided: a new chat message does not change its items, and **Deshacer** on a message row shows the lock reason instead of acting.
33. A paid order with a product at S/ 89.00 and a gift at S/ 0.00 is issued: the receipt has one line of S/ 89.00 and total S/ 89.00. An order of total S/ 0.00 shows the button disabled with «Este pedido no tiene importe para emitir.».
34. A cancelled order of a company without a complete profile shows «Pedido cancelado» and no **Configurar facturación** link.
35. The seller closes the dialog after typing a RUC without pressing **Emitir**: nothing is issued and the card still shows «Este pedido no tiene boleta ni factura.».

## Questions decided by the review gate

The founder confirms these in the final pull request.

| # | Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- | --- |
| 1 | When can a boleta or factura be issued from an order? | Only when confirmed payments cover the total | Product and UX reviewers, rounds 1–3 | The amount is final, it matches when sellers already issue, and a paid order is closed to chat messages | Any active order with products: receipts on orders still being edited |
| 2 | What happens to the order once it has a live one, without credit notes or voiding? | Products and delivery charge freeze on every path (web, mobile item edit, checkout delivery replacement, chat messages and their undo); cancelling stays allowed, its confirmation says the receipt is not voided and must be voided in Factpro, and the receipt stays visible on the cancelled order | Product and UX reviewers, rounds 1–3 | The receipt is the executed agreement (guide 4.3); blocking cancellation would leave stock and the sale stuck behind a voiding Yoyos cannot see (guide 4.2) | Freeze plus blocked cancellation (permanent dead end); no freeze with a "changed after issuing" warning (receipt and order disagree) |
| 3 | Where does each series' numbering start? | The seller sets «Próximo número» per series | Product and UX reviewers, rounds 1–3 | A business that already issued with its series in Factpro does not collide on its first receipt | Always from 1 with new series: first receipts rejected for businesses that reuse their series |
| 4 | Naming of the new concept | Card «Boleta o factura»; generic noun «comprobante electrónico»; bare «comprobante» not used | Coordinator, on the product reviewer's round-1 blocker | «Comprobante» already names the buyer's payment proof in «Pagos» and checkout, with its own «Rechazado» | «Comprobante» as card title |
| 5 | What about a paid order with «Entrega por definir»? | Issuing requires a defined delivery; the card points to «Entrega» with **Elegir entrega** | Coordinator, on the product reviewer's round-2 blocker | The receipt total must be final; otherwise the frozen order could never get a delivery and checkout could not be confirmed | Allowing a first delivery on a frozen order (its charge would change the issued total) |
| 6 | Does mobile change? | Mobile learns whether the order has a live boleta or factura (yes/no and type) and shows the freeze up front plus the cancel line; no receipt view. Amends the task's "no mobile change" line | Review gate, round 2 (UX blocker, product suggestion) | Without it mobile would show a wrong lock text («El pedido ya se entregó…») on a pending order, lose the seller's edit after the fact, and cancel without warning that the receipt stays valid, on the surface most sellers use | Refusal-only on mobile |

## Routine decisions accepted by the review gate

- Settings page Configuración → Facturación electrónica, web only, only for companies in Peru; a form with **Guardar**, not autosave.
- The fiscal address's ubigeo comes from the delivery address pickers, never typed.
- One boleta series and one factura series per company; «Código de establecimiento» prefilled «0000».
- The token is not checked when saving; a refused token is caught on issue with its own message and **Configurar facturación**, and uses no number.
- **Cambiar token** left empty keeps the saved token; the field is not autofilled.
- Without a complete profile the card shows only **Configurar facturación**, never the issue button; on a cancelled order «Pedido cancelado» wins.
- The dialog opens on **Boleta** with «Clientes Varios» and «DNI» preselected; nothing is prefilled from the order's customer, contact or recipient, and buyer data is not remembered.
- Boletas above S/ 700.00 (not at exactly S/ 700.00) require document and name; CE and Pasaporte up to 12 letters or numbers; RUC 11 digits starting with 1 or 2.
- The factura buyer address is optional (assumption to verify with Factpro).
- The delivery line on the receipt is «Entrega», the order's word; items at S/ 0.00 are left out and an order of S/ 0.00 cannot be issued.
- Every line at IGV 18 %, in soles, «Contado», dated today in Lima time; rounding follows SUNAT/Factpro.
- Factpro's success is «Emitida» at once and can be sent; SUNAT's confirmation is a line, and a later SUNAT rejection turns it «Rechazada» with an alert.
- «Pendiente» only covers the wait for Factpro (30 seconds); then «Sin confirmar». The dialog cannot be closed while «Emitiendo…».
- Check cadence: «Sin confirmar» every 5 minutes for an hour, then hourly to 24 hours; SUNAT confirmation hourly for 3 days; the open card refreshes every 10 seconds while something is unresolved. All initial and adjustable.
- Every attempt that reached Factpro keeps its number; a new attempt takes the next one; gaps are not filled.
- Common rejections get a plain reason and remedy (data, duplicated number, SUNAT later, never registered) above Factpro's verbatim detail.
- After a rejection the card shows only the latest attempt; rejected ones are kept, not listed.
- Frozen order: delivery recipient, address text, reference and document stay editable; method, district, rate and agency do not (district deliberately). If the order is also shipped, delivered or cancelled, that state's note wins.
- At most one live boleta or factura per order of either type (deliberately stricter than "per type").
- Mobile shows the freeze up front (no **Editar productos**, delivery method disabled, lock notes) and the cancel line, with the refusal as fallback; checkout hides the delivery choice on a frozen order.
- Cancel confirmation has a variant for «Pendiente» and «Sin confirmar» («revísala en Factpro y anúlala si se emitió»).
- A live one closes a WhatsApp order to chat messages; **Deshacer** and review corrections are refused like a shipped order's.
- A rejected one on a cancelled order offers no **Emitir de nuevo**; rejection texts stay on the card until a new attempt.
- «Listo para emitir» carries the hint that the Factpro connection is checked on the first issue.
- A direct visit to `settings/invoicing` outside Peru shows the usual not-found page.
- Every company user edits the profile and token (no roles exist).
- The seller sends the PDF in the chat; Factpro does not email the buyer; the card and dialog work at phone width.
- The card goes after «Pagos» in both layouts; the sales list does not change.
- Issuing is blocked while the order view has unsaved changes.

## Pending for implementation

Deferred with real risk, for the founder to decide on Todoist tasks: credit notes and voiding (a cancelled order keeps an issued boleta or factura in Yoyos), and the daily summary of boletas if Factpro does not send it.

To be resolved in architecture: the IGV rounding method (following SUNAT/Factpro), how Factpro's definitive "not registered" answer is obtained, how a receipt in doubt and SUNAT confirmation are checked, how a refused token is told apart from a fiscal rejection, and whether PDF and XML are stored or fetched from Factpro.

On merge:
- `docs/orders.md` gains the freeze as a core-enforced lock (items and delivery replacement refused while a live boleta or factura exists), the issuing condition, and the order field mobile reads.
- `docs/order-review.md` and `docs/message-to-order.md` gain the live receipt as a reason that closes an order to messages.
- `docs/order-view.md` gains the card in its layout order, the lock notes in «What can change when» (a column condition "with a live boleta or factura": products locked, delivery amend-only, cancel allowed with the extra line) and in «Productos».
- `docs/checkout.md` gains the hidden delivery choice.
