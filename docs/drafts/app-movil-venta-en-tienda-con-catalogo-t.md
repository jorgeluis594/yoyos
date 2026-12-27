# In-store sale and register on the mobile app: product definition

**Status:** definition ready to implement, 2026-12-26. The product review gate approved it and answered three questions, and the design review gate three more; the founder confirms them in the pull request. Todoist task `6jGGQwvQFCw37cm3`, with the scope the founder decided that day. The web already has «Venta en tienda» (PR #732) and «Caja». This document complements [In-store sale and cash register](../cash-register.md), which stays the source of every rule of the register, stock, prices, payments, vouchers, permissions and unconfirmed sales. Only what the app does differently, or what its platform adds, is written here: what this document does not mention works as that one says.

## Problem and situation

A seller has a customer at the counter with a polo in hand and only a phone nearby. The app has «Nueva venta», made for chat orders: it searches by name, asks about delivery and does not count in the register. To charge in the register, the seller opens Yoyos in the phone's browser, signs in again and works between browser bars. At night they go back to the browser to note the S/ 20.00 of the taxi and count the drawer. The web already solves both; the app has no screen for them, and the browser cannot read the product's code with the camera.

## Goal

The seller opens the register, sells, records expenses and closes the day without leaving the app. Hypothesis: businesses with the feature on stop opening «Venta en tienda» and «Caja» in the phone's browser; it would show in the share of in-store sales and closings made from the app.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller or administrator with the customer in front | Tap or scan products, charge, say the change | App |
| The same person during the day | Open the register, record what is taken out | App |
| The same person when the customer asks for the ticket | Print the ticket or send it by chat | App |
| The same person closing the day | Count the drawer and see whether something is missing | App |
| Administrator reviewing other days | See earlier shifts, void a mistaken expense | App |

The web keeps all of it. Several people can work at once, some in the app and some on the web, in the same register.

## First-version scope

- One full-screen «Venta en tienda»: catalog, sizes and colors, the sale, charge and charged sale.
- Scanning the product's code with the phone's camera.
- «Caja» complete: opening, summary, expenses, voiding, closing and, for administrators, «Turnos anteriores». Nothing of the web's «Caja» is left out, because the founder asked for the same rules and permissions.
- The 80 mm ticket the web already generates, to print or share from the phone, after charging and from the order.
- Seller, customer, branch and voucher of the sale, as on the web's phone layout.
- Recovery of a charge whose answer was lost, also when the app was closed in the middle.
- Light and dark, Spanish and Portuguese, with the app's components.
- Only for businesses with `in_store_sales` on, with the web's permissions: `orders.sell` sells and uses the register; `payments.void` also voids expenses and sees earlier shifts. There is no other switch.

## Out of this version

| Left out | Trigger |
| --- | --- |
| Direct connection to Bluetooth ticket printers | The founder asks for it. The phone prints with the printers it recognizes |
| The A4 of a voucher in the app | Sellers asking for it; today it is on the web. The ticket carries the voucher's content |
| Special support for Bluetooth readers | The founder asks for it |
| Offline sale | A definition of how the register and stock reconcile later |
| Discounts, held sales | Their own task, web first |
| Seeing or issuing vouchers from an order in the app | Sellers asking for it; today it is done on the web |
| Configuring payment methods or invoicing in the app | Sellers asking for it; today it is done on the web |
| Any change to the web, or to «Nueva venta» in the app | None: they stay as they are |

## Flow

1. Inicio → **Venta en tienda**.
2. With the register closed, the seller types «Monto inicial» and taps **Abrir caja**. With it open, the catalog appears at once.
3. The seller taps «Bolso tote»: it is added. They tap «Polo oversize básico»: the sizes and colors rise from the bottom and one tap on «Negro · M» adds it and closes them. Or they tap the scan button and point at the label of each product.
4. The bottom bar shows «2 productos», **Ver venta** and **Cobrar S/ 94.00**.
5. **Cobrar** opens the charge with «Efectivo» chosen for the whole total. The customer gives S/ 100.00: one tap on **S/ 100** shows «Vuelto S/ 6.00».
6. **Confirmar cobro** records it: «Venta #1042 cobrada» and the change in large figures.
7. If the customer wants the ticket, **Imprimir o compartir** prints it or sends it by WhatsApp.
8. **Nueva venta** returns to the catalog for the next customer.
9. At the end of the day, Inicio → **Caja** → **Cerrar caja**, the counted cash and the final summary.

Alternative paths:

- **Refused** (short stock, total changed, register closed): the seller returns to the sale or the charge with everything intact and the reason beside what must change.
- **No answer:** the app verifies before anything of the same kind can be repeated.
- **App closed in the middle of a charge:** on returning, the app finds out whether that sale was recorded.

## Screens

The visual starting point is the web's phone layout, with the type, colors, buttons, fields, sheets and confirmations of the app's other screens. The web's texts are reused unless a text is given here.

**Inicio:** the «Ventas» section has **Nueva venta**, **Venta en tienda**, **Caja** and **Ver pedidos**. The two new ones are not tabs, because the tab bar is already full with five. While the phone keeps a charge of that person ([Information that is kept](#information-that-is-kept)), «Venta en tienda» adds «Tienes un cobro por revisar.». Without the feature or the permission both rows are absent.

**Sale:** full screen, above the tabs, so the tab bar does not take space from the products.

- Top bar: back and the search, «Nombre o código» (read by screen readers as «Busca por nombre o código»), with the scan button at its end («Escanear código» for screen readers). Under it, with branches on, the app's existing line «Sucursal: Miraflores» with **Cambiar** when the person has several.
- Categories in a row that slides sideways, and the products in two columns. More products load as the list scrolls; pulling down reads them again.
- The keyboard does not open by itself. The search text and category stay after tapping a product, so several of the same search can be tapped, and are cleared on a new sale. The keyboard's search key only closes the keyboard: typing a code never adds a product.
- Bottom bar: number of products, **Ver venta** and **Cobrar S/ 94.00**. With an empty sale, **Cobrar** is disabled.
- States: loading «Cargando productos…»; nothing to sell «No hay productos para vender.»; no results «No encontramos productos con «polo».»; failed «No pudimos cargar los productos. Revisa tu conexión.» with **Reintentar**. If a later part fails, the products already loaded stay and the message goes under them.

**Sizes and colors:** a sheet from the bottom with the product, its price and the units of each combination. Closing it adds nothing.

**Scanning:** full screen over the sale, with the camera, a frame in the center and «Apunta al código del producto.». Below, a card with the last product read, and at the bottom the number of products, the total and **Listo**, which returns to the sale. Its behavior is in [Scanning with the camera](#scanning-with-the-camera).

**Ver venta:** a sheet from the bottom with the state of the register, the seller, the customer, the products, the total and **Cobrar**. The customer uses the app's existing customer sheet. «Caja abierta» opens «Caja» over the sale; going back returns to the sale intact. An empty sale reads «Toca o escanea un producto para agregarlo.».

**Register closed, in the sale:** «La caja está cerrada», «Monto inicial» and **Abrir caja**. With branches on, it opens the register of the branch shown.

**Charge:** the same screen as the web's phone layout, with **Volver a la venta** at the top and **Confirmar cobro** fixed at the bottom; the reason why it is disabled is shown right above it, always in view. Amount fields open the numeric keyboard, which never covers the field being typed or the button. With branches on, its title is «Cobrar en Miraflores».

**Charged:** «Venta #1042 cobrada», «Vuelto» in large figures, **Nueva venta** as the main action, **Imprimir o compartir** and **Ver pedido**. With a voucher, one line says «Boleta emitida.», with the name of the voucher; the ticket carries it. **Ver pedido** opens the app's order detail; going back returns to this screen.

**Order detail of an in-store sale:** of its two buttons at the top, the first is **Imprimir o compartir**. The second is **Enviar enlace** when the buyer has a [sendable contact](../checkout.md#send-link) and **Copiar enlace** when not, which is the usual sale to «Público general». The link actions that are not on screen are in the ⋮ menu. It is the rule the app already follows when there is a label to print ([Mobile order detail](../orders.md#mobile-order-detail)). An order of any other origin does not change.

**Caja:** a screen with a fixed bar at the bottom.

- **Title:** «Caja», or «Caja · Miraflores» with branches on. Opened from Inicio it has **Cambiar** when the person has several branches; opened from a sale it shows that sale's branch and cannot change it, so a sale never moves to another register unseen.
- **Closed:** «Monto inicial» and **Abrir caja**.
- **Open:** who opened it and when; the expected cash first, in large figures, with the opening amount, cash received and expenses that make it up; then the sales by payment method, the expenses and the sales by seller. The bar has **Registrar gasto** and **Cerrar caja**.
- **Registrar gasto:** a sheet with «Monto» and «Motivo». Recorded, it closes and a brief notice says «Gasto registrado.».
- **Anular gasto:** in the row of each expense, for an administrator while the shift is open. It asks «¿Anular el gasto de S/ 20.00?» with **Anular gasto** and **Mantener gasto**. A seller reads «Si un gasto tiene un error, pide a quien administra la tienda que lo anule.».
- **Cerrar caja:** a full screen, because counting takes time and must not close with a stray touch: the expected cash, «Efectivo contado», «Cuadra», «Faltan S/ 5.00» or «Sobran S/ 5.00», the same warning as the web and **Cerrar caja**. **Seguir vendiendo** leaves without closing.
- **Closed just now:** «Turno cerrado», the final summary and **Abrir caja**. It stays until the person leaves the screen.
- **Turnos anteriores** (administrators): from the top of «Caja», the closed shifts, newest first, 20 at a time with **Cargar más**, with who opened and closed, sold and difference; with branches on, each names its branch and there is a «Sucursal» filter. Each opens its summary. States: «Aún no hay turnos cerrados.», «No pudimos cargar los turnos.» with **Reintentar**.
- Pulling down reads the register again. A register that cannot be read is never shown as closed.

**What the app cannot configure:** the app has no screen for payment methods or invoicing, so it says where they are instead of offering a button. On returning to the app these are read again, without losing the sale.

| Situation | Administrator | Seller |
| --- | --- | --- |
| No payment methods | «Agrega tus medios de cobro para vender en tienda.» and «Configúralos en la web, en Medios de cobro.» | The first sentence and «Pídeselo a quien administra la tienda.» |
| No cash method, in the charge | «Para cobrar en efectivo, agrega Efectivo en Medios de cobro.» and «Hazlo desde la web.» | The first sentence and «Pídeselo a quien administra la tienda.» |
| Incomplete fiscal data | «Para emitir boleta o factura, completa tus datos de facturación en la web.» | «Para emitir boleta o factura, pídele a quien administra la tienda que complete los datos de facturación.» |

## Scanning with the camera

It follows [Scanning](../cash-register.md#scanning): the product added is the one whose SKU is exactly the code read, ignoring case and surrounding spaces, and a partial match never adds. The code already names the size and color, so the sizes sheet does not open. It reads common barcodes and QR codes. The QR of a label printed by Yoyos also adds its variant, only in the app; the web's readers keep leaving it out.

| Aspect | Behavior |
| --- | --- |
| Opening | Only with the scan button of the sale, with the register open. The camera is off everywhere else: there is no way to scan in the charge, in «Caja» or with a sheet open |
| Leaving | **Listo**, the back button or the gesture. All return to the sale with what was added; none discards it |
| What is read | The camera adds the code it reads inside the frame, one at a time, and always shows it on the card, where **−** removes it. If it reads two different codes in the frame at the same moment, it adds neither and says «Apunta a un solo código.» until it reads only one. With two labels in view the phone may read only one of them; that one is added and shown on the card |
| Confirming a read | The phone vibrates briefly and the card shows the photo or initial, name, size and color, price and units of that product in the sale, with **−** and **+**. A wrong read is corrected there, without closing the camera |
| Several products in a row | The camera stays open. Each read counts, in order, also while the previous one is being looked up |
| The same code still in view | Counts once. It counts again after being out of the frame for 2.5 s (initial value, adjustable): the phone can stop reporting a motionless label for about 2 s, and a unit too few is seen and added with **+** while one too many can be charged. For five equal units, **+** is faster |
| A read that adds nothing | A different vibration, and the reason in place of the card until the next read. It is never repeated while the code stays in view |
| Sounds | None: only vibration, text and the screen reader, which says the product or the reason |
| **Cobrar** after scanning | Waits until every read is resolved. If one added nothing after the camera was closed, the charge does not open and the sale says which one |
| App in the background | The camera turns off, and on returning it is still open where it was |

| Read | What the screen says |
| --- | --- |
| Unknown code | «No existe un producto con el código 7501234.» |
| Deactivated combination | «Polo oversize básico está desactivado y no se vende.» |
| Sold out | «Bolso tote está agotado.» Nothing is added, as when tapping it |
| More units than the known stock | It is added, and the card says «Solo hay 2 disponibles.», as in the sale |
| Limit of products or units of a sale | The web's text, with the product's name |
| No connection or failed lookup | «No pudimos buscar el código 7501234. Escanéalo de nuevo.» Nothing is kept to look up later |

Camera permission is asked only on tapping the scan button, never on opening the app or the sale:

| Permission | Behavior |
| --- | --- |
| Not asked yet | The phone's own question. Allowed, the camera starts |
| Denied, and the phone can ask again | «Para escanear, permite que Yoyos use la cámara.» with **Permitir cámara**, which asks again |
| Denied for good | The same sentence with **Abrir ajustes**, which opens Yoyos in the phone's settings. On returning with it allowed, the camera starts by itself |
| Camera that does not start | «No pudimos abrir la cámara.» with **Reintentar** |

In all of them the sale is intact and going back leads to the catalog, where every product can be searched and tapped.

## Ticket

It is the ticket of [Ticket](../cash-register.md#ticket): same content, 80 mm wide, drawn at that moment from what is stored. The app adds only how it leaves the phone.

| Aspect | Behavior |
| --- | --- |
| Which orders | In-store sales only, charged in the app or on the web, today or before |
| Who | Whoever sees orders (`orders.view`), also with «Venta en tienda» off |
| Where | The charged sale and the order detail, on Android and iPhone |
| **Imprimir o compartir** | Opens a small sheet with **Imprimir** and **Compartir**. Reason: phones do not all offer both in one place, and a store must not depend on which phone it has |
| **Imprimir** | Opens the phone's print screen with the ticket and the printers it recognizes. Paper, copies and printer are chosen there |
| **Compartir** | Opens the phone's share sheet with the ticket as the PDF «ticket-1042.pdf». The seller picks WhatsApp and the chat there; Yoyos does not choose the recipient |
| Loading | The button says «Preparando ticket…» and does not accept another tap. The rest of the screen keeps working. Leaving the screen or **Nueva venta** meanwhile cancels it: nothing opens over the next sale |
| Coming back | Printed, sent or closed without doing anything, the screen is as it was and says nothing. Yoyos never says «impreso» or «enviado», because it cannot know. It can be repeated as often as needed |
| Right after issuing a voucher | The charged sale appears once the voucher is resolved, so the ticket already has the boleta, factura or nota de venta. The provider's QR and hash usually arrive later: the ticket opened then from the order has them |
| Voucher that failed or is unknown | The ticket is available and carries what is stored: with the voucher if it was issued, otherwise as a sale without one, with «Este documento no es un comprobante de pago.» |
| Language | That of the app |

The label printing the app already has does not fit: it speaks directly to one brand of label printers. Sharing uses the same phone sheet the app already opens for the order's link.

## Rules

| Aspect | Behavior |
| --- | --- |
| Back button and gesture | Closes the open sheet or the camera first; from the charge, returns to the sale with nothing lost; from the sale, leaves. The arrow of the top bar does the same, on Android and iPhone |
| Leaving with products | «¿Descartar esta venta?», «Los productos de esta venta no se guardan.», **Descartar venta** and **Seguir vendiendo**. An empty sale and a charged one leave without asking |
| Leaving **Registrar gasto** or **Cerrar caja** with something typed | The app's existing question, «¿Descartar cambios?», with **Descartar** and **Seguir editando**; also on tapping a notice. With nothing typed it leaves without asking |
| Tapping a notice during a sale | The same question before opening the chat or order. While a charge is unanswered, the question of an unconfirmed charge |
| App in the background | The sale stays as it was, and so does what was typed in «Caja». On returning, the register, the branches and the payment methods are read again, and the units in view too |
| App closed without charging, or after a refused charge | The sale is lost, as in «Nueva venta»: there are no recoverable drafts. The phone itself may close an app left in the background when it needs memory, and it counts the same: accepted limit |
| Connection | Needed for the catalog, scanning, charging and everything in «Caja», and preparing a ticket. A sale already built stays on screen and can be edited without it |
| Never queued | A sale, an expense or a closing is not kept to be sent later, unlike «Nueva venta». Reason: the goods or the cash leave at once, so the register and the stock must answer then |
| One at a time | A double tap sends one. Repeating a charge, an opening or an expense uses the same identity, so it is never recorded twice |
| Branch | The one remembered on that phone for that account, shared with «Nueva venta». It cannot be changed during a charge |
| Closing with a sale on screen | Allowed. On returning to the sale, the opening form appears over it and its products stay |
| Closing with a charge unanswered | «Caja» cannot be opened from that sale until it is known. From another phone or the web, the sale is in the shift or refused, never outside |
| Payment methods | All the business's current ones, cards included, only in this feature. The rest of the app keeps its list |
| Voucher proposed | The last one used on that phone among nota de venta, boleta and none; the first time, nota de venta. Factura is chosen each time |
| Large or small phones | The app stays vertical. Large text sizes wrap; prices, sizes, stock and order numbers are never cut |
| Theme and language | Those of the phone, as in the rest of the app |

## When something fails

Every refusal of [When a charge fails](../cash-register.md#when-a-charge-fails) and of [«Caja»](../cash-register.md#caja) shows the same message and leaves the same things intact. The app adds:

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Known to have no connection on confirming | «No se pudo cobrar. Revisa tu conexión e inténtalo de nuevo.» Nothing was sent; the sale and payments stay | **Confirmar cobro** again |
| No connection on opening, recording, voiding or closing | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», with what was typed kept | The same button again, without risk |
| The register cannot be read | «No pudimos revisar la caja.» in the sale, «No pudimos cargar la caja.» in «Caja» | **Reintentar** |
| Charge without an answer | «No sabemos si la venta se registró. Verificando…», up to 10 s. Recorded, it ends as a normal sale. Not recorded: «La venta no se registró. Cobra de nuevo.» | Wait; if it cannot be verified, **Verificar de nuevo** |
| Leaving while it is unknown | «No sabemos si la venta se registró», «La revisaremos cuando vuelvas a Venta en tienda.», **Salir** and **Quedarme** | On returning, it is verified before another sale starts |
| Discarding a sale whose charge had no answer | Yoyos looks for it once more. Not recorded: it is discarded. Recorded: «Venta #1042 cobrada», with its change. It cannot be known: it leaves the screen and Inicio says «Tienes un cobro por revisar.» | Continue with the charged sale, or open «Venta en tienda» to review it |
| Charging another sale after one left to be reviewed turned out recorded | «La venta anterior sí se registró: #1041.», and the new sale is charged | Check that sale if it was thought thrown away |
| App in the background during a charge | On returning, the result, or the verification, which starts its 10 s again | The same |
| App closed during a charge | Inicio says «Tienes un cobro por revisar.»; «Venta en tienda» opens verifying it | Recorded: its voucher is requested if the app was closed before that request ended, and «Venta #1042 cobrada» appears with its change. Not recorded: the charge comes back as it was, to confirm again or discard |
| The phone cannot keep the sale before charging | «No pudimos preparar el cobro en este teléfono. Inténtalo de nuevo.» Nothing is sent | Try again |
| Expense without an answer | The sheet stays with «No sabemos si se guardó. Verificando…» and the register is read. Recorded: «Gasto registrado.». Not recorded: it can be sent again. If the register cannot be read, **Verificar de nuevo** | If the person leaves, the next **Registrar gasto** checks it first and says «El gasto anterior sí se registró. Revisa la lista antes de anotarlo de nuevo.» when it was |
| Closing without an answer | The same message; the shift is read. Closed: the final summary. Still open: the counted amount stays, to close again | **Verificar de nuevo** if it cannot be read |
| App in the background during an expense or a closing | On returning, the result or the verification | The same |
| App closed during an expense or a closing | «Caja» opens reading the register: a recorded expense is in the list, and a register that did close shows as closed. Nothing is repeated by itself | Look at the list before recording the expense again. The summary of a shift closed this way is seen by an administrator in «Turnos anteriores», as on the web when the page is closed |
| Ticket without connection | «No se pudo preparar el ticket. Revisa tu conexión e inténtalo de nuevo.» under the button. The sale stays charged | The same button again |
| Ticket of a sale with a voucher, with electronic invoicing switched off later | «No se puede preparar el ticket porque la facturación electrónica está desactivada.» Yoyos refuses it always, so it does not invite to try again | Leave |
| Ticket that fails, or a phone that cannot open its print or share screen | «No se pudo preparar el ticket. Inténtalo de nuevo.» | The same |
| App in the background while the ticket is prepared | On returning, the phone's sheet does not open by itself; the button is ready again | The same |
| Voucher not issued | The sale stays charged. «No se pudo emitir la boleta. Emítela desde la web, en el pedido.» The app does not try again | **Nueva venta** |
| Voucher unknown | «No sabemos si se emitió la boleta. Revísala desde la web, en el pedido.» The app does not try again | **Nueva venta** |
| Role or feature lost during use | The action is refused and nothing is recorded; the app's notice says so. The rows leave Inicio. A charge kept on the phone stays there, unseen and never charged by itself, and is verified if the access returns; meanwhile, if it was recorded, the business sees it in its orders. Accepted limit, without a screen of its own | Leave the screen |

## Who sees and does what

The table [Who can do what](../cash-register.md#who-can-do-what) applies unchanged.

| Actor | In the app |
| --- | --- |
| Seller | Sells, scans, prints or shares tickets, opens the register, records expenses, sees the open shift with every seller's sales, closes and sees the summary of what they just closed |
| Administrator | The same, and voids expenses and sees «Turnos anteriores» |
| «Almacenero» | Nothing of this feature, tickets included, since they see no orders |
| Seller or administrator with the feature off | Only the ticket, in the orders that were in-store sales |

## Phones with an older app

| Situation | What happens |
| --- | --- |
| The installed app does not have this change | It shows neither «Venta en tienda» nor «Caja», and everything else works as before. The business keeps selling on the web, also in the phone's browser |
| The change needs a new installation | Yoyos gives it to the business as with any new version of the app. Until it is installed, that phone stays as in the row above |
| Sale, camera, «Caja» and ticket | They arrive together. A phone never shows a scan or ticket button that cannot work |
| Phones with and without it in one store | They share the register: what one charges or records, the others see |
| A sale charged in the app, seen in an older one | As any in-store sale today: a normal order, without the ticket button |

## Information that is kept

- **On the phone, only until a charge ends:** what is needed to verify it and show it again, that is, products, customer, seller, payments, amount received and voucher data. It is kept protected, for that person in that business; another account on the same phone does not see it. The app never charges it by itself.
- **When that charge ends, and what was kept is deleted:** the sale is recorded and the request of its voucher ended, whether issued, failed or unknown; or the sale was recorded without voucher; or Yoyos refuses the charge; or the seller discards a sale that was not recorded. From then on Inicio says nothing, the next sale can start and the voucher is never requested again: a failed or unknown one is resolved on the web. It is the same with the app open or after closing it. After a refusal the sale stays on screen with its payments and the same identity while the app is open.
- **What stays kept:** a charge without an answer, or found not recorded after a lost answer, until it ends in one of those ways. Discarding that sale looks for it once more: if it was recorded, «Venta #1042 cobrada» appears instead of discarding it; if it cannot be known, the sale leaves the screen and Inicio says «Tienes un cobro por revisar.».
- **The voucher is requested once per sale,** always with the identity created before charging. It is repeated only when its answer was lost or the app was closed before it ended, and with that identity Yoyos answers the same voucher instead of issuing a second one.
- **On the phone, as a preference:** the branch and the last voucher used.
- **On the phone, for a moment:** the ticket's file, private to the app and deleted when it is no longer needed. It is not saved to the gallery. The copy printed or sent belongs to whoever received it.
- **Not kept:** images from the camera, codes read, and expenses or closings without an answer once the app is closed.
- **In Yoyos:** the same as from the web. Nothing new. Nothing says it was done from the app.

## Vocabulary

The terms are those of [Vocabulary](../cash-register.md#vocabulary). The app calls its list of orders «Pedidos», the web «Ventas»; app texts say «Pedidos».

New texts of the app; the others already exist on the web or in the app, in both languages:

| Spanish | Portuguese |
| --- | --- |
| «Nombre o código», read as «Busca por nombre o código» | «Nome ou código», read as «Busque por nome ou código» |
| «Escanear código» | «Escanear código» |
| «Apunta al código del producto.» | «Aponte para o código do produto.» |
| «Apunta a un solo código.» | «Aponte para um só código.» |
| «Bolso tote está agotado.» | «Bolso tote está esgotado.» |
| «Listo» | «Pronto» |
| «Para escanear, permite que Yoyos use la cámara.» | «Para escanear, permita que o Yoyos use a câmera.» |
| «Permitir cámara» | «Permitir câmera» |
| «Abrir ajustes» | «Abrir configurações» |
| «No pudimos abrir la cámara.» | «Não foi possível abrir a câmera.» |
| «Toca o escanea un producto para agregarlo.» | «Toque ou escaneie um produto para adicioná-lo.» |
| «Tienes un cobro por revisar.» | «Você tem uma cobrança para revisar.» |
| «Boleta emitida.» | «Boleta emitida.» |
| «Imprimir o compartir» | «Imprimir ou compartilhar» |
| «Imprimir» | «Imprimir» |
| «Compartir» | «Compartilhar» |
| «Preparando ticket…» | «Preparando ticket…» |
| «No se puede preparar el ticket porque la facturación electrónica está desactivada.» | «Não é possível preparar o ticket porque o faturamento eletrônico está desativado.» |
| «No se pudo preparar el ticket. Revisa tu conexión e inténtalo de nuevo.» | «Não foi possível preparar o ticket. Verifique sua conexão e tente novamente.» |
| «No se pudo emitir la boleta. Emítela desde la web, en el pedido.» | «Não foi possível emitir a boleta. Emita pela web, no pedido.» |
| «No sabemos si se emitió la boleta. Revísala desde la web, en el pedido.» | «Não sabemos se a boleta foi emitida. Confira pela web, no pedido.» |
| «La revisaremos cuando vuelvas a Venta en tienda.» | «Vamos verificá-la quando você voltar a Venda na loja.» |
| «No pudimos preparar el cobro en este teléfono. Inténtalo de nuevo.» | «Não foi possível preparar a cobrança neste telefone. Tente novamente.» |
| «Configúralos en la web, en Medios de cobro.» | «Configure-os na web, em Meios de cobrança.» |
| «Hazlo desde la web.» | «Faça isso pela web.» |
| «Para emitir boleta o factura, completa tus datos de facturación en la web.» | «Para emitir boleta ou fatura, complete seus dados de faturamento na web.» |
| «Para emitir boleta o factura, pídele a quien administra la tienda que complete los datos de facturación.» | «Para emitir boleta ou fatura, peça a quem administra a loja que complete os dados de faturamento.» |

The voucher texts exist for nota de venta, boleta and factura.

## Closed decisions

| Decision | Why |
| --- | --- |
| Camera scanning and the complete «Caja» are in the app | Founder, 2026-12-26 |
| The ticket is printed or shared through the phone, without direct connection to Bluetooth ticket printers | Founder, 2026-12-26 |
| No special support for Bluetooth readers | Founder, 2026-12-26 |
| Same rules as the web | Stock, register and reports must not depend on where the sale was charged |
| Nothing of this feature is queued offline | It would hand over goods or cash that the register or the stock may refuse later |
| Rows in Inicio, not tabs | The five tabs are the maximum the bar holds |
| «Nueva venta» stays apart | It is for orders with delivery or payment pending |

## Acceptance criteria

**Sale**

1. In a business without the feature, Inicio shows neither «Venta en tienda» nor «Caja». With it, an administrator and a seller see both; an «Almacenero» sees none.
2. With the register closed, typing 100.00 and **Abrir caja** opens it and shows the catalog; the web shows the same open shift with S/ 100.00.
3. A sale of «Bolso tote» S/ 49.00 and «Polo oversize básico» Negro M S/ 45.00, paid with S/ 100.00 in cash, ends with «Vuelto S/ 6.00», one order paid and delivered for S/ 94.00, its stock taken from the branch and S/ 94.00 more expected cash in «Caja», in the app and on the web.
4. Products without photo show their initial; a business without categories shows no category row; a product with one variant is added with one tap.
5. With 300 products, scrolling reaches the last one, and searching by name or code finds one not loaded yet.
6. A sold-out product or combination cannot be added, and a combination that does not exist shows a dash.
7. A total of S/ 94.00 split into S/ 50.00 in cash and S/ 44.00 by card is recorded as two payments; with S/ 40.00 in the second, **Confirmar cobro** is disabled and «Faltan S/ 4.00» is in view.
8. With 3 units asked and 2 left on confirming, nothing is recorded and the line says «Solo hay 2 disponibles.».
9. If the price rises during the sale, nothing is recorded, «El total cambió a S/ 99.00. Revisa y cobra de nuevo.» appears and confirming again charges S/ 99.00.
10. If the register is closed from another device during a sale, confirming records nothing and shows the opening form; after opening it, the sale is still there.
11. Without connection, **Confirmar cobro** records nothing, keeps the sale and payments and leaves nothing waiting to be sent; with the connection back, confirming creates one order.
12. If the answer is lost after the sale was recorded, the app ends with its number and there is one order. If it was not recorded, confirming again creates one order.
13. If the app is closed right after **Confirmar cobro** and opened again, Inicio says «Tienes un cobro por revisar.»; opening «Venta en tienda» shows the charged sale when it was recorded, or the same charge when it was not, and there is never more than one order or voucher. Afterwards Inicio no longer says it.
14. Going to WhatsApp and back with three products keeps them, unless the phone closed the app meanwhile. Closed before charging or after a refused charge, by the person or by the phone, the sale starts empty and Inicio says nothing.
15. The back gesture closes the sizes sheet and the camera, returns from the charge to the sale with its payments, and asks before leaving a sale with products.
16. Tapping a notice with products in the sale asks before leaving; **Seguir vendiendo** keeps everything.
17. With branches on, a seller of Miraflores and Surco sees and changes the branch; the charge says «Cobrar en Miraflores» and uses that register and stock.
18. A boleta chosen in the charge is issued once and the charged sale says «Boleta emitida.». If issuing fails or stays unknown, the sale stays charged, the message sends the seller to the web, **Nueva venta** works, Inicio says nothing and reopening the app does not request it again.
19. A business without payment methods sees the notice before choosing products and cannot charge; after adding one on the web and returning to the app, it can.

**Scanning**

20. Reading the code of «Polo oversize básico» Negro M adds exactly that combination, vibrates and shows its card, without opening the sizes.
21. Holding the camera on one code for 10 s adds one unit. Moving away for more than 3 s and pointing again adds the second.
22. Reading three different products in a row adds the three, and **Listo** returns to a sale with three products.
23. With the code «ABC-10» read and only «ABC-100» existing, nothing is added and «No existe un producto con el código ABC-10.» is shown. A deactivated and a sold-out one add nothing and say why.
24. With two codes inside the frame, no product is added without showing it on the card. When the phone reads both at the same moment, neither is added and «Apunta a un solo código.» appears.
25. Without connection, reading a code adds nothing and says it could not be looked up; nothing appears later by itself.
26. The first tap on the scan button asks for the permission. Denied, the screen explains it and offers to ask again; denied for good, it offers the phone's settings; returning with it allowed starts the camera. The sale is intact in every case.
27. In the charge and in «Caja» there is no way to scan, and a code read before **Cobrar** never changes a total already shown in the charge.

**Caja**

28. An expense of S/ 20.00 «Taxi» recorded by a seller lowers the expected cash by S/ 20.00 and shows its motive, time and author, in the app and on the web. The seller cannot void it; an administrator can, it stays as «Anulado» and the expected cash returns.
29. With S/ 174.00 expected, typing 169.00 shows «Faltan S/ 5.00», and **Cerrar caja** ends with the final summary, the same as on the web.
30. If a cash sale is charged while counting, the register is not closed, the new expected cash is shown and the counted amount stays.
31. If the answer to an expense is lost, the list ends with one expense, whether the person repeats it or not. If the answer to a closing is lost, the app ends in the final summary or in the shift still open with the counted amount.
32. Going back with «169.00» typed in **Cerrar caja**, or with a motive typed in **Registrar gasto**, asks before discarding it; **Seguir editando** keeps it.
33. If the app is closed during an expense or a closing, opening «Caja» shows the register as it really is.
34. Opening «Caja» from **Ver venta** and going back keeps the sale; closing the register there and going back shows the opening form over the same sale.
35. An administrator sees «Turnos anteriores» with 20 shifts and **Cargar más**; a seller does not see it.
36. «Caja» without connection says it could not be loaded, never that it is closed.

**Ticket**

37. After charging Venta #1042, **Imprimir o compartir** → **Imprimir** opens the phone's print screen with the 80 mm ticket of that sale, with the same content as on the web.
38. **Compartir** opens the phone's share sheet with «ticket-1042.pdf»; sent by WhatsApp, the chat receives that PDF.
39. Closing the phone's print screen or share sheet without doing anything returns to the same screen without a message, and the button works again. No text ever says «impreso» or «enviado».
40. With a boleta just issued, the ticket has its number and legal texts. If issuing failed, it says «Este documento no es un comprobante de pago.».
41. In «Pedidos», an in-store sale has **Imprimir o compartir**, also one charged on the web and also with the feature off; an order from WhatsApp does not. An «Almacenero» has no way to it. The button beside it is **Copiar enlace** in a sale to «Público general» and **Enviar enlace** only when the order has a [WhatsApp contact with a number](../checkout.md#send-link).
42. Without connection it says «No se pudo preparar el ticket. Revisa tu conexión e inténtalo de nuevo.» and the sale stays charged; with the connection back, it opens.
43. Tapping **Nueva venta** while the ticket is being prepared opens nothing over the new sale.
44. The ticket of a sale with a boleta, once electronic invoicing is switched off, opens nothing and says «No se puede preparar el ticket porque la facturación electrónica está desactivada.», without inviting to try again. A ticket that fails for another reason says «No se pudo preparar el ticket. Inténtalo de nuevo.».

**Everything**

45. Every screen and state is readable and complete in light and dark, in Spanish and Portuguese.
46. The web screens and an installed app without this change work as before.
47. A sale charged in the app opens from «Pedidos» as «Completado».

## Permanent documents this delivery updates

| Document | What stops being true |
| --- | --- |
| [In-store sale and cash register](../cash-register.md) | That both are web only, that the app has no screen for them, and that the QR of Yoyos labels is never read: the app's camera reads it |
| [Electronic invoicing](../electronic-invoicing.md) | That nothing is issued or seen on mobile: the app issues the voucher of an in-store sale when charging, and its ticket carries it. Issuing from a saved order stays on the web |
| [Orders](../orders.md) | The two buttons of the mobile order detail, for in-store sales |

## To be resolved in implementation

- How the app reaches the web's register, sale and voucher operations.
- How the camera reads each kind of code so that it matches the SKU as it was typed.
- How the app tells an in-store sale from another order, since today it receives both as the same kind, without breaking the installed apps.
- To check on a device: that the phone's share sheet does not reliably offer printing, which is the reason for the two options of **Imprimir o compartir**.
- Whether a new installation is needed, which the pull request states.

## Questions decided by the review gate

The founder confirms them in the pull request. No question remains open.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| The app is closed in the middle of a charge | The phone keeps that one sale until the charge ends, and verifies it on returning | Product reviewer | Otherwise a customer can be charged twice and the stock taken twice. Keeping one sale only until it is resolved is the minimum | Keeping nothing, as on the web, and looking in Pedidos |
| Vouchers offered when charging | The same as the web: nota de venta, boleta, factura and none | Product reviewer | The customer is at the counter; sending them to another device for a boleta defeats the goal | Only nota de venta and none |
| The camera and the QR of Yoyos labels | It reads it, only in the app | Product reviewer | It is the only code on those labels and names one exact variant, so it adds no ambiguity | Only codes equal to the SKU |
| Two labels in view of the camera | It adds the code it reads, always shown on the card with **−**. Read at the same moment, two different codes add neither | Design reviewer | On Android the camera component reports one code per image. Every read is seen and can be removed, so no product enters in silence | Adding nothing whenever two labels are in view, which needs a permanent patch of that component, compiled from source and checked on every upgrade |
| A charge refused by Yoyos | It ends: what was kept is deleted, and the sale stays on screen with its payments and the same identity while the app is open | Design reviewer | The answer is known and nothing was recorded, so there is nothing to review. The sale that came back would be the one sent, not the one corrected afterwards | Keeping it until it is charged or discarded |
| Discarding a sale whose charge had no answer | It looks for the sale once more. Recorded, it shows «Venta #1042 cobrada»; if it cannot be known, the charge stays to be reviewed | Design reviewer | One more look prevents discarding a sale that was recorded, with its stock and its cash | Discarding it at once |

## Decided unless objected

- «Venta en tienda» and «Caja» are rows in Inicio, not tabs. «Caja abierta», inside a sale, also opens «Caja» and returns to the sale intact.
- «Turnos anteriores» is included for administrators, as on the web, with «Cargar más» instead of pages.
- «Venta en tienda» takes the full screen, without the tab bar, in two columns and always vertical.
- The camera stays open to read several products; the same code counts once until it leaves the frame for 2.5 s, since the detector can stop reporting a motionless label for about 2 s.
- Each read vibrates and shows the product with − and +. There is no sound and no flashlight button.
- The camera adds the code it reads and always shows it on the card. With two codes read at the same moment it adds neither; with two labels in view the phone may read only one, and that one is added.
- A sold-out product is not added by the camera, as when tapping it. On the web a reader does add it and marks the line, although it cannot be charged either.
- Without connection nothing is charged, scanned or recorded for later, unlike «Nueva venta».
- Closing the app before charging loses the sale; sending it to the background does not, unless the phone closes it. An expense or closing cut by closing the app is seen by opening «Caja».
- The search and category stay after tapping a product and are cleared on a new sale. Typing a code never adds a product.
- The charged sale says when a voucher was issued; the ticket carries it.
- **Imprimir o compartir** asks which of the two in a small sheet, and then opens the phone's own print screen or share sheet. Not every phone offers both in one place.
- In the order of an in-store sale, that button is the first of the two at the top; the second is **Enviar enlace**, or **Copiar enlace** without a contact to send to.
- After printing or sharing, the app says nothing. Nothing opens by itself after charging.
- What is configured on the web (payment methods, fiscal data) is explained in a sentence, without a button.
- Cards are offered in «Venta en tienda» only; «Nueva venta» in the app keeps its list.
- Tapping a notice with a sale in progress asks before leaving it.
- Discarding a sale whose charge had no answer looks for it once more: it can end in «Venta #1042 cobrada», or leave the charge to be reviewed.
- A phone with an older app shows nothing new, and sale, camera, «Caja» and ticket arrive together.
