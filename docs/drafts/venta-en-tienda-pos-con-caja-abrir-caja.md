# In-store sale with cash register: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered its three questions (the founder confirms them in the pull request). 2026-12-22. Todoist task `6jFQCR52rFgCjfv3`, whose description fixes the scope and most rules. Today a sale is a manual order meant for delivery; there is no cash register, change, card method, scanner entry or narrow ticket. Builds on "Features per business and user roles" (Todoist `6jFQ7xmPcXpvvCcV`, its draft `funcionalidades-activables-por-negocio-y.md` on its own branch), and extends [orders.md](../orders.md), [checkout.md](../checkout.md#payment-methods) and [electronic-invoicing.md](../electronic-invoicing.md).

## Problem and situation

Rosa has a clothing store. A customer puts a polo and a cap on the counter with a S/ 100.00 note. In «Nueva venta» Ana searches each product by name inside a dialog, adds the payment, ticks that it is delivered, saves, opens the order, issues the nota de venta and downloads an A4 sheet; the change she works out in her head. With three people waiting she writes the sale in a notebook instead. At night Rosa counts the drawer and cannot tell whether the cash matches what was sold, because nobody recorded the opening money nor the S/ 15.00 taken for the taxi.

## Goal

The person at the counter scans or searches, charges and hands over the ticket on one screen, ready for the next customer. At closing, the store knows how much cash is missing or left over.

Hypothesis: a store records its counter sales when they happen. It would show in the share of a business's orders that are in-store sales, and in shifts closed with a counted amount.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Person charging with the customer in front | Add fast, know the change, hand over the ticket | Web |
| Person opening or closing the store | Record the opening money, count, see the difference | Web |
| Administrator reviewing at night or days later | See each shift and who sold what | Web |
| Seller or administrator with the mobile app | Keep reading orders and payments | Installed mobile app, no new screen |

The web screens also work in the phone's browser.

## First-version scope

- One feature per business, «Venta en tienda», that includes the register. Off by default.
- The «Venta en tienda» screen: scan, search, optional customer, seller, voucher, one or several payments, change, ticket.
- The «Caja» screen: open, expenses, summary, close, and earlier shifts for the administrator.
- «Tarjeta» as a type of payment method.
- An 80 mm ticket for in-store sales.
- «Venta en tienda» as an origin of orders.
- Spanish and Portuguese for every new text.

Order of the slices: (1) open the register, sell with one cash payment and close; (2) several payments, change and card; (3) voucher and ticket; (4) expenses, sellers and earlier shifts. They reach `main` in one pull request, after the roles feature.

Meeting points: a shift belongs to a register and never to a person, so branches only add registers. Discounts will change the total before charging. Neither is anticipated on screen.

## Out of this version

Decided in the task: several registers, branches, counting by denomination, accounting, mobile screens, discounts, seller code or PIN, commissions, sale by weight, tables, kitchen, card terminals, printing without a dialog and offline sale. Also out:

- **Returns and exchanges.** Trigger: stores asking for them. **Real risk:** the order of a returned sale stays as a debt and as a sale; see [Risks the founder must know](#risks-the-founder-must-know).
- **Reading the Yoyos QR label with the scanner.** The scanner adds by SKU, and the labels Yoyos prints carry the SKU as text and a QR that is not the SKU. **Real risk:** see the same section. Trigger: a store that needs to scan them.
- **Cash collected for other orders,** such as an online order paid in cash at pickup. The task leaves it out of the expected cash. **Real risk:** see the same section.
- **Adding cash during the shift.** Trigger: stores that refill change. Taking cash out is recorded as an expense.
- **Printing or exporting the shift summary,** a closing note, notices of open shifts and automatic closing. Trigger: administrators asking for them.
- **Register tools for AI assistants.** Their sales tools count in-store sales like any order.

### Risks the founder must know

1. **Invoicing is switched off in production.** While it is off, no business can issue a nota de venta, boleta or factura: every in-store sale ends «sin comprobante», with a plain ticket. Switching it on is a decision apart from this feature, and the voucher part cannot be used or checked in production before it.
2. **The ticket of a boleta or factura usually prints without QR nor hash.** They exist only after the provider answers, and here the ticket prints right after charging. The A4 accepts it as an exception; in the store it is the usual case. Printed again later from the order, the ticket carries them. Whether the first paper is a valid printed representation is not confirmed; it should be checked with an accountant or SUNAT before a store relies on it.
3. **Most variants may have no code to scan.** The scanner reads the SKU, and combinations created from options such as size and color start without one. A clothing store types a SKU for each variant before it can scan them. The labels Yoyos prints do not solve it: their QR is not the SKU. Meanwhile it searches by name.
4. **Cash from other orders in the same drawer shows as left over.** An online order paid in cash at pickup does not enter the expected cash. The closing tells the person not to count it.
5. **A sale charged by mistake or returned leaves a trace.** After voiding the payment and adjusting the stock, the order stays in «Por cobrar» and counts as a sale in reports, and its voucher stays issued.

## Flow

**A shift**

1. Ana opens **Venta en tienda**. The register is closed, so the screen asks to open it. She types S/ 50.00 and taps **Abrir caja**.
2. She scans the polo (S/ 59.00) and the cap (S/ 30.00). The total is S/ 89.00.
3. She taps **Cobrar S/ 89.00**. «Efectivo» and the voucher used last, a nota de venta, are already chosen.
4. She types 100 in «Recibido» and reads «Vuelto: S/ 11.00». She taps **Confirmar cobro**.
5. The browser's print dialog opens with the ticket. Behind it the screen is empty, with the last sale's number and change still visible.
6. At midday she records an expense of S/ 15.00, «Taxi».
7. At night Rosa opens **Caja**, taps **Cerrar caja**, counts and types 120.00. Expected is 50.00 + 89.00 − 15.00 = S/ 124.00, so she reads «Faltan S/ 4.00» and confirms.

**Alternative paths**

- **Several methods:** the customer pays S/ 50.00 by card and the rest in cash. Ana adds «Tarjeta» with 50.00; the cash row takes S/ 39.00.
- **Someone else sold it:** Ana charges and chooses Luis in «Vendedor».
- **Missing stock, price changed, register closed meanwhile, voucher failed, lost answer:** see [When something fails](#when-something-fails).
- **Leaving with products in the sale:** asks «¿Descartar esta venta?» with **Descartar venta** and **Seguir vendiendo**. An unfinished sale is not kept.

## Screens

**Menu:** «Venta en tienda» and «Caja», after «Ventas», for both roles while the feature is on.

**Venta en tienda:**

- Two columns: search and its results on one side; the sale's lines, total and **Cobrar S/ 89.00** on the other. On a narrow window, one column with the search on top and the total with **Cobrar** fixed at the bottom.
- **Search:** field «Escanea o busca por nombre o código», focused on opening and again after each product added, each dialog closed and each sale finished. On a touch screen it is not focused by itself, because the on-screen keyboard would cover the total and **Cobrar**. Results show name, combination, SKU, price and stock, one button per variant. Up to 20, with «Mostrando los primeros 20. Escribe más para afinar la búsqueda.».
- **Scanning:** works wherever the focus is on this screen; see [Rules](#sale).
- **Lines:** product, combination, unit price, quantity (typed, **−**, **+**), amount and remove. Same quantity limits as any order. A line above the stock shown says «Solo hay 3 disponibles.».
- **Customer:** «Público general» and **Agregar cliente**, which opens the customer search and **Nuevo cliente** of [customers.md](../customers.md#customer-search-and-nuevo-cliente).
- **Seller:** «Vendedor: Ana Pérez», a select with the active people of the team. It returns to the person charging after each sale.
- **Empty:** «Escanea un producto o búscalo para empezar.». **Cobrar** appears with the first product.
- **Payment methods missing:** a notice above the search, before anything is scanned. With an empty list: «Agrega tus medios de cobro para vender en tienda.»; without a cash method: «Para cobrar en efectivo, agrega Efectivo en Medios de cobro.». The administrator has **Configurar medios de cobro**, which opens in another tab so the sale is not lost; the list is read again on returning. A seller reads «Pídeselo a quien administra la tienda.».
- **After a sale:** «Venta #1042 cobrada. Vuelto: S/ 11.00» with **Imprimir ticket** and **Ver pedido**. It stays until the first product of the next sale. Without cash it omits the change.
- **Register closed:** «La caja está cerrada» with «Monto inicial» and **Abrir caja**, in place of the sale. A sale already on screen is not lost: the same form opens over it.
- **Other states:** loading placeholder; «No pudimos revisar la caja.» with **Reintentar**, never shown as closed; search «Buscando…», «No encontramos productos con «polo».», «No pudimos buscar. Revisa tu conexión.» with **Reintentar**.

**Cobrar (dialog):** «Cobrar S/ 89.00».

- «Comprobante», according to what the business can issue:

  | Business | What it shows |
  | --- | --- |
  | Invoicing switched off, or outside Peru | The field is not shown; every sale is without voucher |
  | Invoicing on, fiscal data incomplete | **Nota de venta** and **Sin comprobante**, with «Para emitir boleta o factura, completa tus datos de facturación.» and **Configurar facturación**, in another tab. A seller reads «Pídeselo a quien administra la tienda.» instead. The choices are read again on returning |
  | Invoicing on, fiscal data complete | **Nota de venta**, **Boleta**, **Factura** and **Sin comprobante** |
  | The same, but the business is not connected to the invoicing provider yet | The same four, as in the order view today. **Confirmar cobro** with a boleta or factura records nothing, the dialog stays open and says «La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.», without a configure button. The person charges with another choice |

- Under it, only the fields the choice needs: for a boleta, the optional document and name, required above S/ 700.00; for a factura, RUC, razón social and optional fiscal address. They start with the chosen customer's billing data when it matches. A nota de venta asks nothing: it carries the name of the sale's customer, or «Público general».
- «Pago»: one row with the first cash method, or the first method of the list without cash, for the whole total. **Agregar otro medio** adds a row with what is left. Each row has method and amount. The dialog always opens this way, with the current total.
- A cash row adds «Recibido» and shows «Vuelto: S/ 11.00». Left empty, it counts as the exact amount.
- While the rows do not add up to the total: «Faltan S/ 39.00» or «Sobran S/ 5.00», and **Confirmar cobro** is disabled.
- **Confirmar cobro** shows «Cobrando…» and accepts no second tap; the dialog cannot be closed meanwhile. Closing it before charging keeps the sale.
- **Payment methods:** loading and failure as in any sale. With an empty list **Cobrar** is disabled, and the notice of the screen says why.
- **Field errors**, next to each one and keeping what was typed: «Escribe un importe mayor a 0 con hasta 2 decimales.»; for «Recibido» below its row, «Lo recibido no cubre S/ 39.00.».

**Caja:**

- **Loading and failure:** a placeholder, and «No pudimos cargar la caja.» with **Reintentar**, never shown as closed.
- **Closed:** «La caja está cerrada», «Monto inicial» (empty; S/ 0.00 is valid) and **Abrir caja**. Error: «Escribe un importe de 0 o más, con hasta 2 decimales.».
- **Open:** «Abierta por Ana Pérez hoy a las 9:02 a. m.» (with the date when it was another day), the [summary](#the-shift-summary), **Registrar gasto** and **Cerrar caja**.
- **Registrar gasto (dialog):** «Monto» and «Motivo», both required, and **Registrar gasto**. The motive has up to 100 characters, initial value. Errors: «Escribe un importe mayor a 0 con hasta 2 decimales.» and «Escribe el motivo.». Toast «Gasto registrado.».
- **Anular gasto**, administrator only, on each expense of the open shift: asks «¿Anular el gasto de S/ 150.00?» with «Taxi. El monto vuelve al efectivo esperado.» and the buttons **Anular gasto** and **Mantener gasto**. Toast «Gasto anulado.». A seller reads under the expenses «Si un gasto tiene un error, pide a quien administra la tienda que lo anule.».
- **Cerrar caja (dialog):** the expected cash, «Efectivo contado», and as it is typed «Cuadra», «Faltan S/ 4.00» or «Sobran S/ 2.00». Text: «Cuenta todo el efectivo de la caja, también el monto inicial. Si guardaste ahí efectivo de otros pedidos, no lo cuentes. Después de cerrar no podrás cambiar nada de este turno.». Error: «Escribe un importe de 0 o más, con hasta 2 decimales.». Buttons **Cerrar caja** and **Seguir vendiendo**. After closing, the final summary stays on screen with **Abrir caja**.
- **Turnos anteriores**, administrator only: 20 per page, newest first, with opening, closing, who did each, sold and difference. Each opens its summary. Empty: «Aún no hay turnos cerrados.». Failure: «No pudimos cargar los turnos.» with **Reintentar**.

### The shift summary

| Block | Content |
| --- | --- |
| Sales | Number of in-store sales and amount sold |
| By payment method | One line per method, by name: «Efectivo S/ 480.00», «Yape Rosa S/ 210.00», «Tarjeta S/ 150.00» |
| Cash | «Monto inicial», «Cobros en efectivo», «Gastos», «Efectivo esperado»; once closed, «Contado» and the difference |
| Expenses | Time, motive, amount and who recorded it. A voided one stays listed as «Anulado», with who voided it and when, and is not added |
| By seller | Name, number of sales and amount sold |

**Changes in existing screens**

- **Medios de cobro:** the type «Tarjeta», with a name only, prefilled «Tarjeta». Like cash, it reads «Solo para registrar pagos» and buyers never see it. It is offered to add only while the feature is on. Installed mobile apps do not receive it: see [Who sees and does what](#who-sees-and-does-what).
- **Order of an in-store sale:** origin «Venta en tienda», «Vendido por» and «Cobrado por», and **Imprimir ticket** in **Más acciones**. **Imprimir comprobante** keeps giving the A4. Its delivery reads «Entregado en tienda», never «Entrega por definir», and issuing a voucher from there does not ask about the delivery. All of this stays when the feature is switched off.
- **Ventas:** «Venta en tienda» as an option of the «Origen» filter while the feature is on.

**Ticket (80 mm):**

- With boleta, factura or nota de venta: the same content as its A4, legal texts included, arranged for the width. The QR and the hash appear only when the provider has already answered, which is usually not yet the case right after charging.
- Without voucher: business name, «Venta #1042», date, lines, total, and «Este documento no es un comprobante de pago.».
- All add the payments by method and «Atendido por» with the seller. They do not carry the amount received nor the change.
- Names wrap and are never cut; the number is always complete.

## Rules

### Sale

| Aspect | Behavior |
| --- | --- |
| What it is | A normal order, paid in full and delivered on the spot, without a delivery. It gets the next order number, its customer when there is one, and its stock movements, and counts in reports like any order |
| All or nothing | Order, payments, stock and its place in the shift are recorded together or not at all |
| Scanning | A code followed by Enter adds one unit of the variant whose SKU is exactly that, ignoring case and surrounding spaces. Scanning it again adds one more. A partial match never adds by itself. Reason: a wrong product charged in silence is worse than a notice |
| Scanning with the focus elsewhere | A scan is recognized wherever the focus is: it adds its product and the field keeps what it had. Example: Ana types 3 in «Cantidad» and scans the cap; the polo stays at 3 and the cap is added. To be resolved in implementation: telling a reader from a person typing |
| Scanning while charging | With «Cobrar» open, a scan adds nothing and changes no field: «Cierra el cobro para agregar productos.». Enter never confirms a charge in that dialog; only **Confirmar cobro** does |
| Scanning with another dialog on top | With the customer search, **Nuevo cliente** or the form to open the register, a scan adds nothing and writes in no field: «Cierra esta ventana para agregar productos.» |
| Several scans in a row | Each one counts, in order, even if the previous one is still being looked up. **Cobrar** waits until all are resolved. One that could not be looked up says «No pudimos buscar el código 7501234. Escanéalo de nuevo.» |
| Choosing from results | A click, or the arrows and Enter |
| Unknown code | «No existe un producto con el código 7501234.». The sale does not change, and the next scan replaces the text |
| Deactivated variant | Not added: «Polo · M está desactivado y no se vende.». A hidden product can be sold, as in «Nueva venta» |
| Prices | Sale price and volume prices, resolved by Yoyos when charging. The seller cannot type a price |
| Total | If it differs from the one on screen, nothing is recorded, the dialog closes, the sale takes the new prices and it is charged again from one payment row with the new total. The voucher and its data are kept. Reason: the customer already heard an amount, and with two rows Yoyos cannot know which one takes the difference |
| Stock | The Principal warehouse. If any product is short, nothing is recorded. An in-store sale never waits for stock |
| Payments | The rows add up exactly to the total. Methods are the business's own, hidden ones included. The catalog of Yape, Plin and transfer that other sales offer with an empty list is not used here. Reason: a shift's totals need named methods, and that catalog has no cash |
| Cash received | At least the amount of its row. The payment is the amount of the row: with S/ 89.00 and a S/ 100.00 note, S/ 89.00 is recorded |
| Card | Only a record; nothing is charged by Yoyos. Once added, the method is available wherever a payment is recorded on the web |
| Voucher | At most one, chosen before charging. Its buyer data is checked before anything is recorded |
| Voucher proposed | The last one used in that browser among nota de venta, boleta and none; the first time, nota de venta when the business can issue it. Factura is chosen each time, because it asks for a RUC |
| Who sold, who charged | Both are kept. «Vendedor» is the person charging unless another active person is chosen. The one charging is whoever is signed in, and cannot be chosen |
| Correcting | As in any delivered order: products and delivery are locked, the customer can be edited, and only the administrator voids a payment. It cannot be cancelled |
| Charged by mistake or returned | The administrator voids the payment and returns the stock with an adjustment. The order stays «Por cobrar» and as a sale in reports. A voucher already issued stays issued, because Yoyos cannot void it |

### Register

| Aspect | Behavior |
| --- | --- |
| One register, one open shift | Belongs to the store. Everyone who sells in store charges in it |
| Which sales are in a shift | The in-store sales charged while it is open. Orders of any other origin are never in it, even paid in cash |
| Amount sold | The confirmed payments of the shift's sales. So the methods, the sellers and the sales always add up to the same figure. A sale left without confirmed payments is not counted |
| Expected cash | Opening amount + cash of the shift's sales − expenses not voided. All methods of type cash count; wallets, transfers and cards never do |
| Voided payment, shift open | Leaves the amount sold and, if it was cash, the expected cash. Example: a payment of S/ 89.00 recorded as card was cash. Rosa voids it and Ana records it as cash in the order: expected cash rises S/ 89.00 |
| Shift closed | Its summary is fixed when closing, names included, and nothing changes it: no payment, void, expense, rename or deactivation. It is not reopened |
| Later payment of an in-store sale | Counts in its sale's shift while that shift is open. After closing, it stays in the order only and enters no shift. Reason: it usually corrects the method of money that came in that day, and today's shift would look short. If the cash really arrives today, the closing shows it as left over |
| Money returned after closing | Recorded as an expense of the open shift, with its motive |
| Expenses | Greater than S/ 0.00. They may exceed the expected cash, which then shows negative. Reason: money already taken out must be recorded |
| Mistaken expense | The administrator voids it while the shift is open and it is recorded again. It asks for the same permission as voiding a payment. Voiding is final. Example: S/ 150.00 typed instead of S/ 15.00; voided, the expected cash rises S/ 150.00 |
| Mistaken opening amount | It is not edited. The shift is closed, which records the difference, and another is opened with the cash the drawer holds at that moment. The first shift keeps that false difference. Example: S/ 500.00 typed instead of S/ 50.00, then a cash sale of S/ 89.00. The first shift closes with S/ 139.00 counted, and the second opens with S/ 139.00, not S/ 50.00 |
| Difference | Counted − expected. It never blocks closing and asks for no explanation |
| Long shifts | A shift stays open until someone closes it, even for days. Nothing is closed by itself |
| Closing against a sale | A sale charged at the moment of closing is either in the shift or refused |
| Closing with an old figure | Only if the expected cash changed since the dialog showed it, the shift is not closed; the new figure is shown and the counted amount stays. A card sale made meanwhile does not stop it |

### Feature and roles

| Aspect | Behavior |
| --- | --- |
| Feature off | Neither menu entry, nor the origin filter, nor adding «Tarjeta». The server refuses to sell in store and to use the register. Existing in-store sales stay as orders, with their origin, seller, cashier and **Imprimir ticket** |
| Switched off with an open shift | The shift stays as it is and returns when switched on |
| Both roles | Sell in store, open, record expenses, close, see the open shift and the summary of the one they just closed |
| Administrator only | Void payments and expenses, see earlier shifts |
| Person deactivated or changed of role | The shift goes on; anyone else closes it. Their sales keep their name |

## States

| Shift | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Open | Sales are charged in it | **Abrir caja** | Sell, record expenses, close |
| Closed | Counted and fixed | **Cerrar caja** | See it (administrator) |

The only transition is from open to closed. The register is «closed» when it has no open shift. Orders made before this version are not in-store sales and belong to no shift.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Sale charged | «Venta #1042 cobrada. Vuelto: S/ 11.00» and the print dialog | Next sale |
| Not enough stock | The dialog closes, the line is marked «Solo hay 2 disponibles.» and the sale is intact | Lower or remove it |
| Product no longer sold | Line marked «Polo · M ya no está disponible.» | Remove it |
| Total changed | «El total cambió a S/ 95.00. Revisa y cobra de nuevo.», new prices, sale intact | Charge again |
| Invalid buyer data | Field marked, nothing recorded | Correct |
| Register closed meanwhile | «La caja se cerró. Ábrela para cobrar esta venta.», sale intact | **Abrir caja** |
| Method deleted meanwhile | «Ese medio de cobro ya no existe. Elige otro.» | Choose another |
| Chosen seller lost access meanwhile | «Luis Soto ya no está activo. Elige otro vendedor.», nothing recorded, sale intact | Choose another |
| Charge not sent | «No se pudo cobrar. Revisa tu conexión e inténtalo de nuevo.» | Repeat without risk |
| Charge without an answer | «No sabemos si la venta se registró. Verificando…». If it was, it ends as a normal sale; if not, «La venta no se registró. Cobra de nuevo.» | If it cannot be verified, **Verificar de nuevo**. No other sale starts until it is known |
| Sale recorded, voucher failed or unknown | «Venta #1042 cobrada. No se pudo emitir la boleta.», or «No sabemos si se emitió la boleta.», with «Revísala en el pedido.». Nothing prints by itself | **Ver pedido** and issue it there; charge the next customer |
| Print dialog cancelled, or paper ran out | Nothing changes. Yoyos does not say «impreso», because it cannot know | **Imprimir ticket**, there or in the order |
| Someone else opened the register first | «Ana Pérez ya abrió la caja a las 9:02 a. m. con S/ 50.00.». The second amount is not saved | Sell |
| Someone else closed it first | «Rosa ya cerró la caja.» and the closed state | Open it |
| Expected cash changed while counting | «El efectivo esperado cambió mientras contabas. Ahora es S/ 213.00.», counted amount kept | Review and close |
| Opening, expense or closing not sent | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», with what was typed | Repeat without risk |
| Opening, expense or closing without an answer | «No sabemos si se guardó. Verificando…» and the register is read again | Repeating never creates a second shift or expense |
| Closing without an answer that did close | The final summary, as after any closing | — |
| Expense voided, but the shift closed first | «La caja ya se cerró. Este gasto no se puede anular.» | — |
| Expense already voided by someone else | The list shows it «Anulado» | — |
| Voiding an expense not sent, or without an answer | The two notices of the rows above; the list is read again | Repeat; it is voided once |
| Role or feature changed meanwhile | The notices of the roles feature: «Tu rol ya no permite esta acción.», «Esta función no está activada en tu negocio.» | Ask the administrator |

Accepted limit: closing or reloading the page while a charge is unanswered loses that verification. The browser warns first, and the sale, if recorded, is in «Ventas».

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrator | Everything, earlier shifts included | Everything here | Change or reopen a closed shift |
| Seller | The open shift with its expected cash and every seller's sales; the one they just closed | Sell, open, record expenses, close | Void payments or expenses, see earlier shifts, change prices |
| Buyer | Their order link, as today | The same | See register, seller or cash data |
| AI assistant | In-store sales as orders | The same as today | Use the register |

A business never sees another's shifts.

Installed mobile apps, without updating:

- Open in-store sales like any order. A card payment shows its method's name, «Tarjeta», where the app shows names, and «Billetera digital» where it cannot, as cash does today.
- Keep recording payments with Yape, transfers and cash after the business adds «Tarjeta». Their list of methods does not include cards; a card payment is recorded on the web. Reason: an installed app rejects the whole list if it finds a type it does not know, and then it cannot record any payment.
- In a business whose only method is a card, the app finds an empty list and offers Yape, Plin and transfer, as it does today with an empty list. Accepted.

## Information that is kept

- **Sale:** origin, who sold and who charged, besides what every order keeps.
- **Shift:** opening amount, who opened and when, expenses with who and when, also who voided one and when, and, on closing, who, when, the counted amount, the expected cash, the difference and the whole summary.
- **In the browser:** the last voucher type used. Nothing else.
- **Not kept:** the amount received and the change, unfinished sales, and tickets, which are drawn each time.

## Vocabulary

- **In-store sale** («Venta en tienda», «Venda na loja»): an order paid and handed over at the counter through this screen. «POS» is not shown.
- **Register** («Caja», «Caixa»): the store's drawer. **Shift** («turno»): from opening to closing it.
- **Expected cash** («Efectivo esperado»): what the drawer should hold. **Counted** («Contado»): what was found.
- **Received** («Recibido»): the money handed over. **Change** («Vuelto», «Troco»): what is given back.
- **Expense** («Gasto»): any cash taken out of the register during the shift.

## Closed decisions

| Decision | Why |
| --- | --- |
| An in-store sale is an order, not another entity | Stock, customers, reports and vouchers stay the same |
| Sale and register are one feature, off by default | Neither is useful alone; each business gets it when it needs it |
| The register belongs to the store and the shift to the register | Several people charge in it, and branches will each have one |
| Only in-store sales require and enter the register | Online orders do not depend on the counter |
| Only cash enters the expected amount | It is the only money in the drawer |
| A closed shift never changes | It is what was counted that day |
| Seller, cashier, opener and closer are separate data | They are often different people |
| A scan adds only by exact SKU | A partial match could charge another product |
| Short stock refuses the sale | The goods are handed over at once |
| A failed voucher does not undo the sale | The money was already received |
| The payment is the amount charged, not the amount received | The change is not income |
| A mistaken in-store sale is corrected like any delivered order | No exception for one origin before a store asks for it |
| A payment recorded after its shift closed enters no shift | A shift holds only what was charged while it was open |
| A mistaken expense is voided and recorded again, only while the shift is open | Same rule as payments; a closed shift never changes |
| A scan never writes in a quantity or an amount | It would charge a wrong figure in silence |

## Acceptance criteria

Criteria 2, 12, 13 and 14 are checked with invoicing switched on; boleta and factura also with complete fiscal data.

1. Opening with S/ 50.00, a sale of S/ 89.00 in cash with S/ 100.00 received (change S/ 11.00), one of S/ 150.00 by card and an expense of S/ 15.00: expected cash is S/ 124.00 and card shows S/ 150.00 apart. Counting S/ 120.00 saves a difference of −S/ 4.00.
2. A sale scanned with a reader, paid in cash and with nota de venta finishes without leaving the screen: the 80 mm ticket opens for printing and the screen is empty for the next one.
3. Scanning `POLO-M` twice leaves one line with 2 units. Scanning `POLO` when only `POLO-M` exists adds nothing and says the code does not exist.
4. A sale of S/ 89.00 is paid with S/ 50.00 by card and S/ 39.00 in cash. With rows adding up to S/ 80.00 it cannot be charged.
5. With 2 units left, charging 3 records no order, payment, voucher or stock movement; the line is marked and the sale stays.
6. The polo goes from S/ 59.00 to S/ 65.00 after being scanned: charging records nothing, shows the new total and works the second time.
7. Two openings at the same moment, by one person or two, leave one open shift; the second person sees who opened it and with how much.
8. Ana and Luis charge S/ 89.00 and S/ 30.00 in cash in the same shift: the expected cash adds both. Ana charges one more choosing Luis as seller: the order says «Vendido por Luis» and «Cobrado por Ana», and the summary counts it for Luis.
9. A sale charged while the register is being closed is in the closed shift's summary or is refused; never recorded outside any shift.
10. A cash sale enters while Rosa counts: closing is refused with the new expected amount and her counted amount stays.
11. Rosa voids a cash payment of S/ 89.00 with the shift open: the expected cash falls S/ 89.00. Voiding one of a closed shift leaves that summary identical.
12. The connection drops after **Confirmar cobro** and the sale had been recorded: verifying shows it; there is one order, one payment and one voucher.
13. The boleta cannot be issued: the sale is in «Ventas», paid and delivered, and the boleta is issued from the order.
14. A boleta of S/ 750.00 without buyer data, or a factura without RUC, is not charged and marks the fields.
15. An order from the catalog paid in cash while the shift is open does not change the shift, and is recorded also with the register closed.
16. Ana, seller, sells, opens, records an expense and closes. She does not see earlier shifts nor **Anular pago**; the server refuses both.
17. With the feature off, neither entry appears and the server refuses selling in store, opening, expenses and closing. «Nueva venta» and the payments work as before.
18. A business cannot read another's shifts nor charge in its register.
19. The in-store sale appears in «Ventas», in the sales reports and in «Movimientos de stock» as a sale from Principal.
20. An installed mobile app opens an in-store sale paid by card, and its list with it, without errors.
21. A business without cash among its methods reads how to add it; Ana, seller, reads whom to ask.
22. Ana types 3 in «Cantidad» of the polo and, without leaving the field, scans the cap: the polo stays at 3 and the cap is added with 1.
23. Ana scans with «Recibido» focused: the amount and the change stay as they were, nothing is charged and nothing is added.
24. Three products are scanned faster than they are looked up and **Cobrar** is tapped at once: the dialog opens with the three in the total.
25. A business adds «Tarjeta»: a mobile app installed before this version still records a Yape and a cash payment, and opens the methods of an order paid by card.
26. With invoicing off, «Comprobante» is not shown and the sale prints the plain ticket. With invoicing on and incomplete fiscal data, nota de venta is offered and the dialog says why boleta and factura are not.
27. Rosa voids an expense of S/ 150.00 with the shift open: the expected cash rises S/ 150.00 and the expense stays as «Anulado» with her name. Ana has no such action and the server refuses it. With the shift closed it is refused for Rosa too.
28. Rosa voids an expense on another device while Ana counts: Ana's closing is refused with the new expected amount. A card sale in the same moment does not refuse it.
29. Rosa voids yesterday's card payment and Ana records it as cash today: neither yesterday's summary nor today's expected cash changes.
30. The payment of an in-store sale with nota de venta is voided: the nota de venta stays issued, and the order shows «Por cobrar».
31. The boleta of an in-store sale is issued from its order: no question about the delivery appears, and the order reads «Entregado en tienda».
32. Rosa opens with S/ 500.00 by mistake instead of S/ 50.00 and sells S/ 89.00 in cash. She closes counting S/ 139.00 and opens again with S/ 139.00: the second shift expects S/ 139.00.
33. With **Nuevo cliente** open over a sale, a scan leaves its fields and the sale as they were.
34. Rosa completes the fiscal data in the tab opened from «Cobrar» and returns: boleta and factura are offered without losing the sale.
35. With complete fiscal data and no connection to the provider, charging with boleta records nothing and says why; charging with nota de venta works.

## Questions decided by the review gate

The founder confirms them in the final pull request. The product reviewer decided all three in round 1, choosing the recommended option of each, and confirmed them in round 2.

1. **How is an in-store sale charged by mistake, or returned the same day, undone?** As any delivered order today: the administrator voids the payment and returns the stock with an adjustment. Reason: a delivered order is not cancelled, and an exception for one origin adds a rule before any store has asked for it. The order stays in «Por cobrar» and as a sale in reports, and an issued nota de venta, boleta or factura stays issued, as it also would with the alternative. Trigger to revisit: stores returning goods at the counter. Discarded: letting the administrator cancel it while its shift is open, which leaves sales and reports clean.
2. **Does a payment recorded after its sale's shift closed enter a shift?** No, it stays in the order only. Reason: the usual case corrects the method of money that came in another day, and today's shift would show a false shortage. Discarded: entering the shift open at that moment, which puts every payment in some shift.
3. **How is a mistaken expense corrected?** The administrator voids it while the shift is open. Reason: a closed shift cannot be corrected, so a slip must be correctable before closing, with the same rule as payments. Discarded: not correcting it, which leaves a false figure forever.

Decided unless objected (the product reviewer had no objections):

- A sale «Sin comprobante» also opens the print dialog, with a ticket that says it is not a comprobante de pago.
- The ticket and the order do not keep the amount received nor the change; the change stays on screen until the next sale.
- «Recibido» left empty counts as the exact amount.
- The voucher proposed is the last one used in that browser, except factura.
- «Vendedor» returns to the person charging after each sale.
- If the total changed while selling, nothing is charged until it is reviewed.
- Closing is refused only if the expected cash changed while counting; the counted amount is kept.
- Sellers see the expected cash before counting, because the task lets them see the shift's summary.
- The amount sold, by method and by seller is what was collected and not voided, so all three match.
- An expense may exceed the expected cash; a shift may stay open for days.
- Selling in store needs at least one payment method in «Medios de cobro», and charging in cash needs one of type cash.
- «Tarjeta» can be added only with the feature on; once added it also works in the other orders on the web, not in installed mobile apps.
- If the voucher fails, no ticket prints by itself.
- «Venta en tienda» and «Caja» are two menu entries.
- A mistaken opening amount is corrected by closing the shift and opening another with the cash the drawer holds then.
- A scan while charging, or with any other dialog open, adds nothing; the dialog is closed first.
- A nota de venta takes the name of the sale's customer without asking.

To be resolved in implementation: how installed mobile apps read a card payment, its method name and the new origin without failing, how they are kept from receiving card methods, how a scan is told apart from typing, and how the search finds a product by its code.
