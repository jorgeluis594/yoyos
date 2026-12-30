# In-store sale and cash register

Whoever stands at the counter taps, scans or searches the products, charges and hands over the ticket on one full screen. The cash register of each [branch](branches.md) records the opening money and the expenses, and closing it says how much cash is missing or left over. Both are on the web, which also works in the phone's browser, and in the Yoyos app. The rules below hold for both; [In the app](#in-the-app) says what the app does differently. Several people can work in the same register at once, some on the web and some in the app.

They are one business feature, `in_store_sales` («Venta en tienda»), off by default ([Access](access.md#business-features)). Reason: neither is useful alone. Every text is in Spanish and Portuguese.

Sources of truth:

- Core, under `apps/core/`: `src/features/in-store-sales/` (charge, scan, ticket), `src/features/cash-register/` (shift, expenses, summary), the web routes in `app/routes/{in-store-sale,cash-register}*` and `app/routes/order-ticket.ts`, and `CashRegister`, `RegisterShift` and `RegisterExpense` in `prisma/schema.prisma`.
- App, under `apps/mobile/src/features/`: `in-store-sales/`, `cash-register/` and `tickets/`.
- Shared by both: the sale logic in `shared/in-store-*.ts` and the bodies in `shared/contracts/{in-store-sales,cash-register,order-ticket,order-in-store}.ts`.

## Vocabulary

| Term | Meaning |
| --- | --- |
| In-store sale («Venta en tienda», «Venda na loja») | An order paid and handed over at the counter through this screen. «POS» is not shown |
| Register («Caja», «Caixa») | The drawer of a branch |
| Shift («turno») | From opening the register to closing it |
| Expected cash («Efectivo esperado») | What the drawer should hold |
| Counted («Contado») | What was found when closing |
| Received («Recibido»), change («Vuelto», «Troco») | The money handed over, and what is given back |
| Expense («Gasto») | Any cash taken out of the register during the shift |

## In-store sale

| Aspect | Rule |
| --- | --- |
| What it is | A normal [order](orders.md), paid in full and delivered on the spot, without a delivery. It gets the next order number, its customer when there is one and its stock movements, and counts in reports like any order. Reason: stock, customers, reports and vouchers stay the same (rejected: another entity) |
| All or nothing | Order, payments, stock and its place in the open shift are recorded together or not at all |
| Prices | Sale price and [volume prices](volume-prices.md), resolved by core when charging. The seller cannot type a price. [Promotions, manual discounts and free delivery](discounts.md#reusing-the-calculation) do not apply in the in-store sale, so its ticket shows no line or order discount |
| Total | If it differs from the one on screen, nothing is recorded, the sale takes the new prices and is charged again from one payment row. The voucher and its data are kept. Reason: the customer already heard an amount, and with two rows Yoyos cannot know which one takes the difference |
| Branch | That of the register's shift; the request never names it. Charging needs a person who [sells there](branches.md#rules), and «Vendedor» offers only people who do («{{name}} no vende en esta sucursal. Elige otro vendedor.») |
| Stock | The warehouse of that branch. If any product is short, nothing is recorded and every short line says what there is. An in-store sale never waits for stock, because the goods are handed over at once |
| Payments | The rows add up exactly to the total, at most 20 rows. Methods are the business's current [payment methods](checkout.md#payment-methods), hidden ones included. The catalog of Yape, Plin and transfer offered elsewhere with an empty list is not used, because a shift's totals need named methods |
| Cash received | At least the amount of its row; empty counts as the exact amount. The payment is the amount of the row, not the money handed over: the change is not income. Neither the received amount nor the change is stored |
| Who sold, who charged | Both are kept. «Vendedor» is the person charging unless another active person of the team is chosen; who charges is whoever is signed in |
| Correcting | As any delivered order: products and delivery are locked, the customer can be edited, only an administrator voids a payment, and it cannot be cancelled. Reason: no exception for one origin before a store asks for it |
| Charged by mistake or returned | An administrator voids the payment and returns the stock with an [adjustment](products.md#stock-movements-and-adjustments). The order stays «Por cobrar» and as a sale in reports, and an issued voucher stays issued, because Yoyos cannot void it |

An unfinished sale is not kept: leaving with products asks «¿Descartar esta venta?», and while a charge is unanswered it says «No sabemos si la venta se registró», «Si sales, revísalo en Ventas.».

### Sale screen

The web's screen; the app's is in [Sale in the app](#sale-in-the-app).

- **Menu:** «Venta en tienda» and «Caja», after «Ventas», for administrators and sellers while the feature is on.
- **Full screen:** without the menu or the header of Yoyos, because at the counter every centimeter goes to the products and the sale. The top bar has **Salir**, the search, the state of the register («Caja abierta»), which leads to «Caja», and the seller, followed by the branch when [branches are on](branches.md#choosing-the-branch-of-a-sale).
- **Layout:** the catalog on the left and the sale always visible on the right, with its total and **Cobrar** fixed at the bottom; only the list of products scrolls. On a phone, the catalog takes the screen and a bar at the bottom has the number of products, **Ver venta**, which opens the sale from below, and **Cobrar S/ 89.00**. It is used by touch, with the keyboard and with a reader.
- **Catalog:** a card per product with photo (its initial without one), name, price («Desde S/ 45.00» when its variants differ) and stock («14 en stock», «99+ en stock» from 99), by name and in parts as it scrolls. It holds every product that can be sold, hidden ones included. A sold-out one stays, dimmed as «Agotado», and cannot be added by touch. A product in the sale shows its number of units. Photos, on cards and sale lines, are the 400 px size, with the original as fallback ([Images · Product photo sizes](images.md#product-photo-sizes)).
- **Categories:** «Todos» and the business's [categories](products.md#categories) that have something to sell; without any, the row is absent.
- **Search** («Escanea o busca por nombre o código»): filters the catalog to the products whose name or SKU contains the text, within the chosen category. It is focused on opening and after each product, dialog and sale, but not on a touch screen, where the keyboard would cover the products.
- **Size and color:** a product with one variant is added with one tap. One with several opens a box beside its card, from below on a phone, with the units of each combination; one tap adds one and closes it. One option is a row of buttons and two are a table, which slides sideways when it does not fit, with a faded edge and an arrow on the side with more columns; with more, the first ones are chosen above the table of the last two. A sold-out combination is dimmed with its 0, and one that does not exist is a dash without a button, so they are never confused.
- **Lines:** the last product added goes on top and is highlighted for a moment, because it is the one being checked. Quantity typed or with **−** and **+**, with the limits of any order; with one unit, **−** becomes the remove button. A line above the known stock says «Solo hay 3 disponibles.».
- **Customer:** «Público general» and **Agregar cliente**, with the [customer search and Nuevo cliente](customers.md#customer-search-and-nuevo-cliente).
- **Seller and customer** return to the person charging and «Público general» after each sale.
- **Register closed:** «La caja está cerrada» with the opening form in place of the sale; with a sale already on screen, the same form opens over it and the sale is kept. A register that cannot be read shows «No pudimos revisar la caja.» with **Reintentar**, never as closed.
- **No payment methods:** a notice before anything is scanned, «Agrega tus medios de cobro para vender en tienda.», and **Cobrar** is disabled. An administrator has **Configurar medios de cobro**, in another tab so the sale is not lost; a seller reads «Pídeselo a quien administra la tienda.». The list is read again on returning.
- **After a sale:** in place of the sale, «Venta #1042 cobrada», the change in large figures, **Imprimir ticket**, **Nueva venta** and **Ver pedido**. **Nueva venta** or scanning the next product starts another sale.

### Scanning

With a reader on the web; the app uses [the camera](#scanning-with-the-camera).

A reader types like a keyboard. A burst of 3 or more characters less than 50 ms apart, ended by Enter, is a scan; no reader needs configuring (initial values, adjustable).

| Situation | Behavior |
| --- | --- |
| A code | Adds one unit of the variant whose SKU is exactly that, ignoring case and surrounding spaces. A partial match never adds, because a wrong product charged in silence is worse than a notice |
| Focus elsewhere | The scan still adds its product and the focused field keeps what it had. A scan never writes in a quantity or an amount, which would charge a wrong figure in silence |
| Charging, or with a dialog open: the customer, opening the register or leaving | Adds nothing, changes no field and says to go back to the sale or close the dialog. Enter never confirms a charge |
| With the box of sizes and colors open, or the sale opened from below on a phone | Adds its product as usual, because the person sees it: the box closes, and the units change in the sale or, on a phone, in the bar at the bottom; the sale opened from below stays open with the product on top, highlighted. A scan that adds nothing closes either one, so its message is seen |
| Several scans in a row | Each counts, in order. **Cobrar** waits until all are resolved, and does not open if one added nothing |
| Unknown code, deactivated variant, failed lookup, order limit reached | Nothing is added and the screen says which. A hidden product can be sold |
| Enter typed by hand in the search | Looks the text up as a code, which covers slow readers and codes shorter than a burst |

The web's scanner reads the SKU. A variant without SKU is found only by name, and the QR of the labels Yoyos prints is not the SKU, so the web does not read it. The [app's camera](#scanning-with-the-camera) reads both.

### Charging

**Cobrar** puts the voucher and the payments in place of the catalog; the sale stays on the right and cannot be changed (on a phone, it opens with **Ver venta**). **Volver a la venta** returns to it with nothing lost: the payments are still there on charging again. They start clean when the sale ends or is emptied.

- A new sale opens with one payment for the whole total: the first cash method, or the first of the list without cash. Each method is a button. **Agregar otro medio** adds a payment with what is left. While they do not add up, it says «Faltan …» or «Sobran …», and while one is empty because the others already cover the total, «Escribe el monto de cada pago.»; until then **Confirmar cobro** is disabled.
- When the total changed since the payments were typed, what the seller typed stays and the payment nobody typed takes the difference. Without one, it says what is missing or over.
- A cash payment adds «Recibido», typed or with one tap, and shows «Vuelto» in large figures. The buttons are **Exacto** and up to three amounts above it that a customer would hand over, from the bills of the business's currency.
- Without a cash method, a notice beside the methods says «Para cobrar en efectivo, agrega Efectivo en Medios de cobro.», with the same way to configure them as when there are none. It appears here and not in the sale, because a store that does not take cash would see it all day.

«Comprobante» depends on what the business can issue ([Electronic invoicing](electronic-invoicing.md)):

| Business | Choices |
| --- | --- |
| Invoicing off, or outside Peru | The field is not shown; every sale is without voucher |
| Invoicing on, fiscal data incomplete | **Nota de venta** and **Sin comprobante**, saying how to get boleta and factura (**Configurar facturación** for an administrator, in another tab) |
| Invoicing on, fiscal data complete | **Nota de venta**, **Boleta**, **Factura**, **Sin comprobante** |
| The same, without the connection to the invoicing provider | The same four. Charging with boleta or factura records nothing and says why; the other choices work |

- At most one voucher per sale, chosen before charging. Its buyer data is checked before anything is recorded, with the same checks as issuing; the fields start with the chosen customer's billing data when it matches. A nota de venta asks nothing and carries the customer's name or «Público general».
- The voucher proposed is the last one used in that browser (in the app, on that phone) among nota de venta, boleta and none; the first time, nota de venta. Factura is chosen each time, because it asks for a RUC.
- The voucher is issued after the sale is recorded, by a second request with an id created before charging. Reason: issuing is idempotent by that id, so a lost answer still gives one voucher, and the sale does not wait on it (rejected: issuing inside the charge, which makes the customer wait for both and can leave a partial result).
- A voucher that fails or is unknown does not undo the sale, because the money was already received. Nothing prints by itself; the screen says «No se pudo emitir la boleta.» or «No sabemos si se emitió la boleta.», «Revísala en el pedido.». A page closed between the charge and the voucher leaves the sale without one, and it is issued from the order.

### When a charge fails

| Situation | What happens |
| --- | --- |
| Not enough stock | It goes back to the sale with the short lines marked; nothing recorded |
| Product no longer sold | The line is marked as no longer available |
| Total changed | «El total cambió a S/ 95.00. Revisa y cobra de nuevo.», with the new prices |
| Invalid buyer data | The fields are marked; nothing recorded |
| Register closed meanwhile | The opening form appears over the intact sale |
| Payment method deleted meanwhile | «Ese medio de cobro ya no existe. Elige otro.» |
| Chosen seller lost access | Nothing recorded; the person is told and chooses another |
| Not sent, or refused by role or feature | The sale and its payments stay, so it can be charged again without risk |
| No answer | «No sabemos si la venta se registró. Verificando…»: the sale is read by its order id until 10 s after the charge was sent (initial value, adjustable). Recorded, it ends as a normal sale; not recorded, «La venta no se registró. Cobra de nuevo.». If it cannot be verified, **Verificar de nuevo**, and no other sale starts until it is known |

The order id is created by the browser or the app and kept until a sale is recorded or discarded, so a repeated charge can never create a second sale. If an earlier attempt was recorded after all, what counts is that sale: the screen shows its number, and no change when its total differs.

## Ticket

An 80 mm PDF, drawn from what is stored each time and never kept.

| Sale | Content |
| --- | --- |
| With boleta or factura not rejected, otherwise with nota de venta | The same content as its A4, legal texts included. The QR and hash appear only once the provider has answered, which is usually not yet the case right after charging; printed again later from the order, it has them |
| Without voucher | Business name, «Venta #1042», date, lines, total and «Este documento no es un comprobante de pago.» |

With branches and warehouses on, the branch's name, address and phone follow the business name, omitting what is empty; with boleta or factura the fiscal address stays. They are the current ones, also on a reprint.

Every ticket adds the payments by method and «Atendido por» with the seller, never the received amount or the change. Names wrap and are never cut. An order that has a voucher is never printed as a plain ticket: with invoicing off, its ticket is refused.

On the web, after charging, the browser's print dialog opens with it; on a touch device, which cannot print a hidden frame, it opens from the **Imprimir ticket** tap. Yoyos never says «impreso», because it cannot know. The order also prints it ([Order view](order-view.md#saved-order-header)), for anyone who can see orders and also with the feature off. The app [prints or shares it](#ticket-in-the-app).

## Cash register

| Aspect | Rule |
| --- | --- |
| One register per branch, one open shift each | A register belongs to its branch, never to a person, and everyone who sells there charges in it. Reason: several people charge in the same drawer, and each store counts its own. Several branches can have their shift open at once. Without the feature there is only the main branch's |
| Who may use it | Opening, reading, expenses, their voiding and closing need a person who sells in the shift's branch |
| Which branch | «Caja» shows the [chosen branch](branches.md#choosing-the-branch-of-a-sale), titled «Caja · Miraflores» |
| States | A shift is open or closed, and only goes from open to closed. The register is closed when it has no open shift |
| Which sales are in a shift | The in-store sales charged while it is open. Orders of any other origin are never in it, even paid in cash, because online orders do not depend on the counter |
| Amount sold | The confirmed payments of those sales, so methods, sellers and sales add up to the same figure. A sale left without confirmed payments is not counted |
| Expected cash | Opening amount + cash of the shift's sales − expenses not voided. Only methods of type cash count, the only money in the drawer |
| Voided payment, shift open | Leaves the amount sold and, if it was cash, the expected cash |
| Closed shift | Its summary is fixed at closing, names included, and nothing changes it: no payment, void, expense, rename or deactivation. The only exception is a [deleted account](access.md#account-deletion), whose name is emptied; amounts stay. It is not reopened, because it is what was counted that day |
| Later payment of an in-store sale | Counts in its sale's shift while that shift is open; afterwards it stays in the order only and enters no shift. Reason: it usually corrects the method of money that came in that day, and today's shift would look short (rejected: entering the shift open at that moment) |
| Money returned after closing | Recorded as an expense of the open shift |
| Expenses | Greater than S/ 0.00, with a motive of up to 100 characters. They may exceed the expected cash, which then shows negative, because money already taken out must be recorded |
| Mistaken expense | An administrator voids it while the shift is open and it is recorded again. Voiding is final; the expense stays listed as «Anulado» and is not added |
| Mistaken opening amount | Not edited. The shift is closed, which records the difference, and another is opened with what the drawer holds then; the first keeps that false difference |
| Difference | Counted − expected. It never blocks closing and asks for no explanation |
| Long shifts | Open until someone closes it, even for days. Nothing closes by itself |
| Cash from other orders | An order paid in cash outside the counter screen is not expected; counted with the drawer it shows as left over, and the closing dialog says not to count it |

### «Caja»

- **Closed:** «Monto inicial» (S/ 0.00 is valid) and **Abrir caja**.
- **Open:** who opened it and when, the summary, **Registrar gasto** and **Cerrar caja**.
- **Summary:** number of in-store sales and amount sold; one line per payment method; opening amount, cash received, expenses and expected cash, plus counted and difference once closed; each expense with time, motive, amount and who recorded or voided it; and number of sales and amount by seller.
- **Closing:** shows the expected cash and, as «Efectivo contado» is typed, «Cuadra», «Faltan …» or «Sobran …», and warns that nothing of the shift can change afterwards. The final summary stays on screen with **Abrir caja**.
- **Turnos anteriores** (administrators): closed shifts, newest first, 20 per page, with who opened and closed, sold and difference; each opens its summary. With branches on, each row names its branch and a filter «Sucursal» starts in «Todas las sucursales».
- A failed load is never shown as a closed register. When reading it again after a change fails, the screen says what it shows may be old.

| Situation | What happens |
| --- | --- |
| Someone else opened first | It says who opened it, when and with how much; the second amount is not saved |
| Someone else closed first | It says who and shows the closed state |
| Expected cash changed while counting | Not closed: the new figure is shown and the counted amount stays. A card sale meanwhile does not stop the closing |
| A sale charged at the moment of closing | It is in the shift or refused, never outside every shift. The same for an expense or its void |
| Expense voided after the shift closed | Refused. One already voided by someone else counts as done |
| Opening, expense, void or closing not sent | What was typed stays, to repeat without risk |
| Opening, expense, void or closing without an answer | The register is read again. Repeating never creates a second shift or expense; a closing that did close shows the final summary |
| An unanswered expense that may be in a shift closed meanwhile | It says to check that shift before recording it again |

## Who can do what

| Action | Permission ([Access](access.md#roles-and-permissions)) | Feature on |
| --- | --- | --- |
| Sell in store, open, record expenses, close, see the open shift with every seller's sales | `orders.sell` (administrator and seller) | Required |
| See the summary of a closed shift one closed, until another is opened | `orders.sell` | Required |
| Void an expense, see earlier shifts | `payments.void` (administrator) | Required |
| Print or share the ticket of an order | `orders.view` | Not required |
| Issue the voucher of an in-store sale | `sale_documents.issue` (administrator and seller) | Required |
| Add a «Tarjeta» payment method | `settings.manage` | Required |

Sellers see the expected cash before counting, since they see the shift's summary. Buyers see nothing of the register, the seller or the cashier. AI assistants read in-store sales as orders and cannot use the register. A business never sees or charges in another's register. A shift goes on when a person is deactivated or changes role: anyone else closes it, and their sales keep their name.

When a person deletes their account, the shifts, expenses, sales by seller and «Atendido por» of a reprinted ticket say «Cuenta eliminada» / «Conta excluída», with the same amounts, and a shift they left open is closed by someone else. Their name is stored empty: an open shift resolves names on each read, and the deletion empties the copies in closed summaries in its own transaction.

With the feature off, there are no menu entries, origin filter or «Tarjeta» to add, and core refuses selling in store and using the register. Existing in-store sales stay as orders with their origin, seller, cashier and ticket, and an open shift returns when the feature is switched on again.

## In the app

The app has «Venta en tienda» and «Caja» with the same rules, permissions, messages and feature switch as the web. Reason: stock, the register and reports must not depend on where a sale was charged. They are two rows of the «Ventas» section of Inicio, not tabs, because the tab bar is full; without the feature or the permission the rows are absent. «Nueva venta» stays apart: it is for orders with delivery or payment pending.

### Sale in the app

- **Full screen:** above the tabs, vertical, with back, the search («Nombre o código») and the scan button at the top. With branches on, the line «Sucursal: Miraflores» is under it, with **Cambiar** when the person has several.
- **Catalog:** the web's catalog in two columns, with categories in a row that slides sideways. It loads more as it scrolls, and pulling down reads it again. A part that fails to load leaves the products already on screen.
- **Search:** the keyboard does not open by itself, and its search key only closes it: typing a code never adds a product. The text and the category stay after tapping a product and are cleared on a new sale.
- **Size and color:** a sheet from the bottom; with two options it lists, under each value of the first, one button per value of the second, so nothing slides sideways.
- **Bottom bar:** number of products, **Ver venta** and **Cobrar S/ 94.00**. **Ver venta** is a sheet with the register's state (which opens «Caja» over the sale), the seller, the customer, the lines, the total and **Cobrar**.
- **Charge:** its own screen with **Volver a la venta** and, fixed at the bottom, **Confirmar cobro** with the reason it is disabled right above it. With branches on, its title is «Cobrar en Miraflores».
- **After a sale:** «Venta #1042 cobrada», the change, **Nueva venta**, [**Imprimir o compartir**](#ticket-in-the-app) and **Ver pedido**. A voucher adds one line («Boleta emitida.»).
- **Register closed:** the opening form takes the place of the catalog, and a sale already on screen is kept under it.
- **Configured on the web:** the app has no screen for payment methods or invoicing, so it says where they are («Configúralos en la web, en Medios de cobro.», or «Pídeselo a quien administra la tienda.» to a seller) instead of offering a button.
- **Cards** are offered in «Venta en tienda» only; «Nueva venta» in the app keeps its own list.
- **Leaving:** back, the gesture and tapping a notice ask «¿Descartar esta venta?» while the sale has products. With a charge unanswered they ask the unconfirmed-charge question, «La revisaremos cuando vuelvas a Venta en tienda.».
- **Background:** the sale stays as it was. On returning, the register, the payment methods, the voucher choices and the units on screen are read again.
- **Never queued:** a sale, an opening, an expense or a closing is never kept to be sent later, unlike «Nueva venta». Reason: the goods or the cash leave at once, so the register and the stock must answer then.

### Scanning with the camera

The scan button opens the camera over the sale and is the only way to it. It is disabled while the register is not open, the branch is unknown, **Cobrar** is waiting or an earlier code is still being looked up. **Listo** and back return to the sale with what was added.

| Aspect | Rule |
| --- | --- |
| What adds | The variant whose SKU is exactly the code read, ignoring case and surrounding spaces; a partial match never adds. The QR of a label Yoyos prints also adds its variant. The sizes sheet does not open |
| Codes read | Common barcodes and QR. UPC-A and EAN-13 are one number with or without a leading zero, so the other form is looked up only when the one read has no product |
| In the frame | A code counts when its center is inside the frame on screen (an iPhone does not report where a Code 39 is, so it counts anywhere). Two different codes read at the same moment add neither and show «Apunta a un solo código.»; when the phone reads only one of two labels in view, that one is added |
| First read of a product in a sale | Adds one unit, also when tapping had already added it |
| Same code still in view | Still seen more than 2.5 s after its read (adjustable), it asks «¿Cuántas unidades?»; if the phone misses it for more than 1 s it may ask a little earlier |
| The same product read again | Shown again after more than about 1 s out of view (adjustable), and also after closing and opening the camera, it never adds by itself: it asks the same question. A second unit passed less than about 1 s after the first is not noticed. The product is the variant, so its SKU and its label's QR are the same one. A new sale starts clean; a sale recovered after the app was closed does not remember what the camera read |
| «¿Cuántas unidades?» | The phone vibrates and a sheet shows the product, size and color, price and the quantity in the sale, 0 when its line was removed. **Confirmar** sets that quantity, and 0 leaves the product out; **Cancelar**, back or a tap outside keep it as it was. Stock and limits work as in the sale's lines |
| While it asks | The camera adds nothing and what it sees is ignored; reads made before still count. A label that never left the view does not ask again when the sheet closes, however long the phone missed it while the sheet was open; afterwards it asks again only if the phone misses it for more than 2.5 s |
| Confirming a read | The phone vibrates and a card shows the product, size and color, price and quantity with **−** and **+**; **−** at one unit removes it. No sound |
| A read that adds nothing | A different vibration and the reason: unknown code, deactivated, sold out, order limit reached or failed lookup. Nothing is kept to look up later, and its code does not ask the question when it stays; read again after that time out of view, it is looked up again |
| Several in a row | Each counts, in order, also while the previous one is looked up. **Cobrar** waits for all of them; after the camera is closed, one that adds nothing is said by the sale and **Cobrar** does not open. That includes a product read again, which changes nothing and says «Revisa la cantidad de {{name}}.» |
| Camera permission | Asked only on tapping the scan button. Denied, **Permitir cámara** asks again; denied for good, **Abrir ajustes** opens the phone's settings. A camera that does not start offers **Reintentar**. The sale is intact in every case |

A read adds at most the first unit of a product, and more are chosen with the question or with **+**. Reason: the phone's detector can stop reporting a label that does not move (gaps of up to 4.4 s were measured on an Android emulator), so it cannot be told apart from a label shown again (rejected: counting it again after 2.5 s out of view, which charged units nobody passed; and leaving repeats to **+** alone, which does nothing when the label is shown again).

### A charge in the app

The charge behaves as [When a charge fails](#when-a-charge-fails) says. The app adds what a phone needs, because the system can close it at any moment.

- **Kept on the phone:** before a charge is sent, the phone stores it (products, customer, seller, payments, amount received and voucher data), protected, for that person in that business. If it cannot, «No pudimos preparar el cobro en este teléfono. Inténtalo de nuevo.» and nothing is sent. Reason: otherwise a customer could be charged twice and the stock taken twice. Without connection nothing is kept or sent.
- **One in flight:** only one charge is kept. Charging another sale first looks for the kept one; if it was recorded, «La venta anterior sí se registró: #1041.», and if it cannot be read, the new one is not sent.
- **Verification:** an unanswered charge is read by its order id for 10 s after the sending ends (longer than on the web, so a request cut by its time limit is still looked for), starting over when the app returns from the background. Only «not found» means not recorded; otherwise **Verificar de nuevo**.
- **On returning:** while a charge is kept, Inicio says «Tienes un cobro por revisar.» under «Venta en tienda». Opening it verifies before anything is sold: recorded, its voucher is requested if it had not ended and the charged sale appears with its change; not recorded, the charge comes back as it was, to confirm again or discard.
- **When it ends:** what was kept is deleted when the sale is recorded and its voucher request ended (issued, failed or unknown), when Yoyos refuses the charge (the sale stays on screen with the same ids), or when the seller discards a sale that was not recorded. Discarding reads the sale once more first: recorded, it is shown as charged; unreadable, it stays to be reviewed. Signing out keeps it, and another account does not see it. The app never charges it by itself.
- **Voucher:** one request, and core previews and issues it. Reason: after the app is closed the web's preview is lost, and repeating with the same id must answer the same document. A lost answer is repeated once. A voucher that failed or is unknown is resolved on the web, from the order («Emítela desde la web, en el pedido.»).

### Ticket in the app

The same [80 mm ticket](#ticket), drawn by core each time, on the charged sale and on the [order detail](orders.md#mobile-order-detail) of an in-store sale, wherever it was charged and also with the feature off.

- **Imprimir o compartir** opens a small sheet: **Imprimir** opens the phone's print screen and **Compartir** its share sheet with the PDF «ticket-1042.pdf». Reason: phones do not all offer both in one place. There is no direct connection to ticket printers, and Yoyos does not choose the recipient.
- While it says «Preparando ticket…», leaving, **Nueva venta** or sending the app to the background cancels it, so nothing opens over the next sale.
- Yoyos never says «impreso» or «enviado», because it cannot know.
- No connection, or no answer within 15 s: «No se pudo preparar el ticket. Revisa tu conexión e inténtalo de nuevo.». A ticket with a voucher while invoicing is off says so and does not invite to try again.
- The file stays private to the app until the next ticket or the next start, because the print screen or the receiving app may still be reading it.

### «Caja» in the app

All of the web's [«Caja»](#caja), with the same refusals. Opened from Inicio it offers **Cambiar** when the person has several branches; opened from a sale it shows that sale's branch and cannot change it, so a sale never moves to another register unseen. **Cerrar caja** is a full screen, so a stray touch cannot close it. **Turnos anteriores** loads 20 more with **Cargar más**. **Registrar gasto** and **Cerrar caja** ask «¿Descartar cambios?» before losing something typed.

### Installed mobile apps

Versions without these screens show neither «Venta en tienda» nor «Caja»; the business sells on the web. So that they keep parsing what core sends:

- An in-store sale reaches them as a `manual` order; in stock movements it goes out as `in_store`, which they show as «Venta».
- The order says it was sold in store only to a client that asks for it (header `x-order-in-store`), because their order schema is strict. The app uses the mark to offer the ticket.
- A card payment goes out as a `digital_wallet` payment without provider; where the app reads method names it shows «Tarjeta».
- The method list leaves cards out unless asked with `?include=card` (the web and the app's in-store sale), because an installed app rejects the whole list if it holds a type it does not know and then cannot record any payment. A business whose only method is a card looks to them like one with no methods.

### Accepted limits

- A sale not charged, or one whose charge was refused, is lost if the person or the phone closes the app.
- Only one charge in flight is kept and verified.
- A person who loses the role or the feature keeps a pending charge unverified on the phone until the access returns.
- A sale that core records after the whole verification, or after the read before discarding, is seen only in the list of orders.
- An expense or a closing cut by closing the app is not remembered: «Caja» shows the register as it is, and the list is checked before recording the expense again.
- A failed or unknown voucher is resolved only on the web.

## Design

- **A sale is an `Order` with `registerShiftId` and `cashierId`**, both or neither; `sellerId` keeps who sold. The origin `in_store` is derived from having a shift, so there is no origin column.
- **The open shift's summary is computed on each read** from its orders, payments and expenses, so payments and voids need nothing extra. **A closed one is stored whole**, as one versioned JSON snapshot.
- **Sale against closing:** a charge, an expense and a void take the shift's row shared, and closing takes it alone, then reads sales and expenses. The shift is always the first lock. Payments and voids of an order do not wait for a closing: what commits before it reads is in the summary.
- **Idempotency:** the browser or the app creates the ids of the shift, the expense and the order before the first attempt; no separate idempotency table exists.
- **The charge** reuses the order creation with immediate delivery, comparing the total inside its transaction, so the prices compared are the ones recorded.
- **Isolation:** the three register tables are tenant data under [RLS](rls-with-prisma.md), with composite foreign keys that include `companyId`.

The app uses the same core use cases through Bearer-session `/api` routes (`/api/in-store-sales`, `/api/cash-register`, `/api/orders/:id/ticket`).

Logs: `in_store_sale_charged`, `in_store_sale_refused` and `register_closed` say whether they came from the web or the app (`surface`), which the order does not store. `in_store_sale_charged`, `in_store_sale_refused`, `in_store_voucher_refused`, `register_opened`, `register_closed`, `register_close_refused`, `register_expense_recorded`, `register_expense_voided`, `stored_shift_invalid` and `order_ticket_failed`. Amounts, differences, motives, names, buyer data and scanned codes are never logged.

## Not offered

Several registers in one branch, counting by denomination, accounting, discounts, seller codes, commissions, sale by weight, tables or kitchen, card terminals (a card payment is only a record), printing without a dialog, offline sale, returns and exchanges, reading the Yoyos label QR with a reader on the web, cash of other orders in the shift, adding cash during a shift, printing or exporting the shift summary, closing notes, notices of open shifts, automatic closing and register tools for AI assistants. In the app also: direct connection to Bluetooth ticket printers, special support for Bluetooth readers, flashlight and sounds when scanning, the A4 of a voucher, seeing or issuing vouchers from an order, and configuring payment methods or invoicing. Each needs the founder's request.
