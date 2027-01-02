# Automatic boleta on delivery, and dispatch and delivery read from the chat: product definition

**Status:** definition ready to implement, 31/12/2026. The review gate answered the three questions; the founder confirms them in the final pull request. Manual issuing from the web, the message reader, the order closing setting and the shipping and delivery rules exist. Sending through Meta does not: it is being built in «Modo ahorro» (6jHHhJvH2xcJRGG3), and only the automatic send of the PDF waits for it. This document complements [electronic-invoicing.md](../electronic-invoicing.md), [message-to-order.md](../message-to-order.md), [orders.md](../orders.md), [delivery.md](../delivery.md) and [notifications.md](../notifications.md). Todoist task: 6jHG2wcWrpmJ3w4V, with rules decided by the founder on 31/12/2026.

## Problem and situation

A seller leaves Carla's package at Shalom at 6 pm, sends her a photo of the voucher by WhatsApp and goes on to the next one. Two days later Carla writes «ya lo recogí, gracias». In Yoyos, Pedido #1042 still says «Por entregar», because nobody opened it to press **Marcar enviado** and then **Marcar entregado**. The boleta needs a third moment: at night, on the web, order by order, the seller issues it, downloads the PDF and looks for Carla's chat to attach it. Some are forgotten, and the seller finds out when the buyer asks for it.

The chat already says that the package left and that it arrived. Today the seller writes it again in Yoyos.

## Goal

When an order is delivered and paid, its boleta or factura goes out without anyone issuing it, and the buyer receives it. The seller marks less by hand, because Yoyos takes the dispatch from the Shalom voucher and the reception from the buyer's words, only when there is no doubt.

Hypothesis: businesses with the setting on stop issuing by hand. It would show in the share of delivered and paid orders that have a boleta or factura the same day, and in fewer orders left in «Por entregar» or «Enviado».

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator who already issues boletas | To stop issuing them one by one | Web, «Facturación electrónica» |
| Seller who leaves packages at Shalom and sends the voucher | Not to mark each order again | WhatsApp; order on web and app |
| Seller with a boleta that did not go out or was not sent | To know which, why and what to do | Notice on the phone; order on web and app |
| Buyer who received the order | To have the boleta without asking for it | WhatsApp |

## First-version scope

1. **Automatic issue.** A setting per business, off at the start, that issues the boleta or factura when the order is delivered and fully paid.
2. **Dispatch from the Shalom voucher** the seller sends in the buyer's chat.
3. **Delivery from the buyer's messages** that confirm the reception.
4. **Enviar boleta**, a button for the seller on web and app.
5. **Automatic send of the PDF** through Meta, when the buyer wrote in the last 24 hours.

Parts 1 to 4 are complete in this task, with all their [notices](#seller-notices), for a business whose WhatsApp is linked by QR: they wait neither for «Modo ahorro» nor for receiving through Meta. Automatic issue reaches no business without its notices. Only part 5 waits. Until it exists, every boleta is sent with the button.

Automatic issue exists where [electronic invoicing](../electronic-invoicing.md) exists: Peru, with invoicing switched on in the deployment. The voucher is Shalom's only. The buyer's confirmation is read in every country, in Spanish and Portuguese.

**Shared with other tasks**

| Piece | Who builds it | Use here |
| --- | --- | --- |
| Reading the text of a photo | A single piece, shared with «Modo ahorro». Whichever task arrives first builds it and the other reuses it. If it is not there, this task builds it | The seller's voucher photos |
| Notices that do not come from a chat message | The same rule | The notices about the boleta |
| Sending through Meta, its states and the monthly counter | «Modo ahorro». This task waits for it | One more kind of message on that single exit: a PDF with its text |
| Receiving through Meta (6jHGvrV6J374xpVV) | Its own task. Nothing here waits for it | Its messages and photos are read the same as the phone's |

## Out of this version

| Out | Until |
| --- | --- |
| Credit notes, voiding and daily summary | Their own task. **Real risk:** a boleta issued by mistake is voided by writing to Yoyos, as today |
| Issuing a replacement after a rejection | Same |
| Issuing for orders delivered before the setting was switched on | Not planned (founder) |
| Meta templates, and any automatic message after 24 hours | Not planned (founder) |
| Vouchers of other couriers | A store asks for Olva or another |
| Vouchers sent as PDF, or by the buyer | Documents are read from the chat |
| Asking Shalom whether the package arrived | Shalom offers an official way |
| Undoing «Enviado» or «Entregado» | Its own task. **Real risk:** it does not exist today, so a wrong mark stays. This is why any doubt marks nothing |
| Issuing by hand from the app | As today: on the web |
| **Enviar boleta** for documents issued by hand | Sellers ask for it. They are downloaded and sent as today |
| A list of orders without boleta | Sellers ask for it |
| Taking the RUC written in the chat to the order | Sellers ask for it |

## Flow

1. The administrator switches on «Emitir al entregar» in **Configuración → Facturación electrónica**.
2. Carla buys a polo for S/ 43.00, pays it, and chooses the agency Shalom Cayma with her DNI.
3. The seller leaves the package and sends the photo of the voucher to Carla's chat. Its DNI and agency are those of Pedido #1042. The order passes to «Enviado».
4. Carla writes «ya lo recogí, gracias». The order passes to «Entregado» and, as it is paid, to «Completado».
5. Yoyos issues Boleta B001-124 with Carla's DNI and sends it to SUNAT.
6. Carla wrote a moment ago, so Yoyos sends her the PDF. Without sending through Meta, the seller gets «Envía la boleta B001-124», opens the order and touches **Enviar boleta**.

**Other paths**

- **The seller marks «Entregado» by hand,** on web or app: steps 5 and 6 are the same.
- **Delivered with a balance:** nothing is issued. When the payment that covers the total is confirmed, by anyone, step 5 follows.
- **Something prevents the issue:** the delivery and the payment stay, and the seller is told why.

## Screens

### «Facturación electrónica» (web)

A card «Emisión automática», above «Datos del negocio», for whoever has `settings.manage`, like the rest of the page:

- A switch «Emitir al entregar», with the text «Cuando un pedido esté entregado y pagado, Yoyos emite su boleta, o su factura si el cliente la pidió. Vale para los pedidos que entregues desde que lo actives.»
- It applies when touched, apart from the page's **Guardar**, with the notice «Emisión automática activada.» or «Emisión automática desactivada.».
- **Not available:** without complete fiscal data or while invoicing is not active for the business, the switch is off and disabled, with «Completa y guarda tus datos para activarla.» or «Se podrá activar cuando tu facturación electrónica esté activa.».
- **On, and invoicing stops being available:** it stays on and can be switched off. The orders affected give their notice.
- **Not saved:** «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», and the switch returns to the saved value. **Unknown result:** «No sabemos si se guardó. Verificando…», with the switch blocked until it is read.
- Loading and load error are the page's.

How the business finds it: it is in the page where it completed its data to be able to issue, which every business that issues already knows. The app has no entry, as for the rest of the fiscal data.

### Order (web and app)

**The document.** The web keeps its [info line](../electronic-invoicing.md#order-view) with the number and the state. For a document Yoyos issued by itself, the app adds a block under the two buttons of the header, with the same number and state («Boleta B001-124», «· enviando a SUNAT», «· sin confirmar» or «· rechazada»), the line of the send and **Enviar boleta** as a secondary button. The two header buttons and the fixed bar do not change: a delivered and paid order has no bar, so the button competes with no other action.

**The send to the buyer,** one line, under the header on the web and in that block in the app, only for a document Yoyos issued by itself:

| Situation | Line | Action |
| --- | --- | --- |
| Yoyos sent it | «Enviada al cliente · 11 dic, 4:10 p. m.» | **Enviar boleta** stays, to send it again |
| More than 24 hours without a message from the buyer | «No se la enviamos: el cliente no escribe hace más de 24 horas.» | **Enviar boleta** |
| The business has no number connected that can send, or the order has no chat | «Envíale la boleta a tu cliente.» | **Enviar boleta** |
| It did not leave for any other reason | «No pudimos enviársela.» | **Enviar boleta** |
| In doubt | «No sabemos si le llegó. Revisa el chat.» | **Enviar boleta** |

When a seller touches **Enviar boleta** and WhatsApp opens, the line goes away for good, for everyone in the business and on every device, and the button stays. Yoyos does not say that it was sent, because it cannot know.

**The document that did not go out,** one line until the order has its boleta or factura. On the web it goes under the header; in the app, under the two buttons of the header, where the block of the boleta would be. That block does not exist yet, so the line stands alone, without **Enviar boleta**:

| Reason | Line |
| --- | --- |
| Above S/ 700 without the buyer's document | «No se emitió la boleta: el pedido pasa de S/ 700 y falta el documento del cliente.» |
| The buyer asked for a factura and the RUC or razón social is missing | «No se emitió la factura: falta el RUC o la razón social.» |
| Invoicing is not available for the business | «No se emitió la boleta: revisa tu facturación electrónica.» |
| Yoyos could not issue it | «No se pudo emitir la boleta.» |

- On the web it is followed by **Emitir comprobante**, the button that already exists. In the app it ends with «Emítela en la web.».

**Enviar boleta** (**Enviar factura** for a factura), next to the document's number on the web and in the block described above in the app:

- It opens the buyer's WhatsApp chat with the message written, and the seller only presses send, like [**Enviar enlace**](../checkout.md#send-link): «¡Hola! Aquí está la boleta B001-124 de tu pedido #1042 de Kira Store: {enlace}». The link opens the PDF.
- It goes to the number of the order's chat; without a chat, to the buyer's «Celular» in the order. Without any number there is no button, and the line says «El pedido no tiene el celular del cliente.»; the PDF is printed or downloaded on the web, as today.
- It shows with a boleta or factura «Enviando a SUNAT», «Sin confirmar» or «Emitida» that Yoyos issued by itself. A rejected one, or one voided in SUNAT, has no button.
- It is for whoever can see boletas. It stays on those documents if the setting is switched off later. Every other order looks as it does today.
- What the buyer reads if the link does not open: «No pudimos abrir tu boleta. Inténtalo de nuevo.» («tu factura»). Once the document is rejected or voided, the link no longer gives the PDF: «Esta boleta ya no es válida. Escríbele a la tienda.» («Esta factura»).

**Who marked it.** In «Entrega», on web and app, a mark made by Yoyos says where it came from: «Enviado el 12 dic, 6:20 p. m. · por el voucher de Shalom», «Entregado el 14 dic, 10:05 a. m. · por un mensaje del cliente».

The buyer's order page does not change.

## Rules

### When it is issued

| Aspect | Behavior |
| --- | --- |
| Moment | The first time the order is both delivered and fully paid, whichever comes last. Who did it does not matter: seller, administrator, Yoyos by a message, automatic payment |
| Setting | On when the order was delivered **and** when it is completed. Switching it off stops at once whatever has no number yet |
| Delivered before switching on | Nothing is issued, not even when its balance is paid later. The same for one delivered while the setting was off, after switching it on again |
| Balance pending | Nothing is issued on delivering and nobody is notified, because the order already says what is owed |
| Once per order | Yoyos evaluates each order once. After a notice it does not try again by itself: the seller corrects and issues on the web |
| Boleta or factura already issued, by hand or by Yoyos | None is issued, without notice. If it is «Rechazada», the seller is notified |
| Nota de venta | It does not count, as today: the boleta goes out |
| [In-store sale](../cash-register.md) | Left out. The seller already chose boleta, factura, nota de venta or none in front of the customer |
| Sale saved already delivered and paid (not in store) | Included |
| Total S/ 0.00 | Nothing is issued, without notice: there is nothing to invoice |
| Payment voided after issuing | The boleta stays, as today. If the order is paid again, no other is issued |

### Which document

| Order | What goes out |
| --- | --- |
| Billing data with RUC and razón social | Factura with them |
| The buyer asked for a factura and there is no RUC with razón social | Nothing. The seller is notified. A boleta never takes its place |
| Billing data with DNI, carné de extranjería or pasaporte | Boleta in that name, of any amount |
| No billing data, up to S/ 700.00 | Boleta to «Clientes Varios» |
| No billing data, above S/ 700.00 | Nothing. The seller is notified |

- The buyer's data is only the order's [billing data](../order-view.md#billing-data), the same that prefills the dialog today. The DNI of who collects at the agency is not used: it may be another person's.
- **The buyer asked for a factura** when they chose «Necesito factura» in the checkout, when the order has a RUC, or when they asked for it in the chat about this order: «¿me das factura?», «a nombre de mi empresa». The request in the chat is read by the message reader, only with the setting on. In doubt it counts as asked: nothing goes out and the seller decides. Yoyos never takes the RUC from the chat.
- **Accepted risk:** a factura asked for in the chat before switching the setting on is not known, because those messages were read without that question. If the order has no RUC, its boleta goes out. The seller avoids it by adding the RUC to the order before delivering it; afterwards it is voided by writing to Yoyos.
- Content, series, number, date, discounts and delivery are those of [manual issuing](../electronic-invoicing.md#content-of-the-tax-document). The date is the day it is issued.

### Never two

- An order has at most one boleta or factura, the rule that [exists](../electronic-invoicing.md#one-document-per-order). It holds when the delivery and the payment arrive at once, when «Entregado» is repeated and when the seller issues by hand in the same second: one goes out, and the other attempt finds it.
- If the seller has the dialog open and Yoyos issues first, the dialog says «Este pedido ya tiene una boleta o factura.», as today.
- Issuing happens after the delivery or the payment is saved, and never delays or undoes them.

### Sending the PDF by itself

| Aspect | Behavior |
| --- | --- |
| Which | Only the boletas and facturas Yoyos issues by itself. One issued by hand is sent by the seller |
| When | As soon as it is «Emitida». Reason: one refused on issuing is not sent. SUNAT can still reject an «Emitida» one later: the buyer may already have its PDF, so the seller is [notified](#seller-notices) and the link stops giving it. If «Emitida» takes so long that the 24 hours pass, it is not sent |
| 24 hours | Counted from the buyer's last message in the order's chat |
| Message | The PDF with «Aquí está la boleta B001-124 de tu pedido #1042. ¡Gracias por tu compra!». Fixed text, without AI |
| Needs | The number connected through Meta and able to send. It does not depend on the option chosen in «Respuestas automáticas», nor on the seller having written in the chat |
| Count | One of the month's messages. It does not spend the limit of messages per purchase of «Modo ahorro» |
| Once | One send in doubt is not repeated by Yoyos |
| Language | Spanish: it exists only in Peru |

### Dispatch from the Shalom voucher

**Pending, decided by the founder on 2027-01-01.** There are no real vouchers to write Shalom's reading from, so Yoyos reads none yet: a photo the seller sends changes nothing, and the seller marks **Marcar enviado** by hand. Criteria 12 to 16 stay pending on that one reading; everything else this section describes is built. It goes in once the reading is written from real vouchers.

Only photos **the seller sends** in the chat, new ones, never history. The photo is read only when the chat has an order for a Shalom agency that is not yet sent.

**It is marked «Enviado»** when all of these hold:

1. The photo is a Shalom shipping voucher, and its number and date can be read.
2. **It can only belong to that order.** Among the buyer's orders, it is the only one the voucher could be from (below).
3. The document of who collects is the same on the voucher and in the order. If the voucher does not show it, their name (at least two words) **and** the destination agency are the same.
4. Nothing that can be read contradicts the order: document, name, agency, or a date earlier than the order.
5. The voucher's number was not used for another order.
6. The order can be sent under the [rules that exist](../orders.md#lifecycle): one confirmed payment, partial or full, and stock.

**Which orders the voucher could be from.** The buyer's orders are those of the chat, those of the same customer and those with the same document of who collects. Of them, in-store sales aside, not cancelled, for a Shalom agency or without a delivery chosen, and leaving out those created on a day after the voucher's date and those whose document or agency is another than the voucher's, the voucher could be from:

- each one not yet sent;
- each one marked «Enviado» or «Entregado» **without a voucher**, if it was sent, or delivered without being sent, from 7 days before the voucher's date onward (initial value, adjustable).

With more than one, nothing is marked and the seller is notified. Reason: an order marked by hand does not say which voucher was its own. Example: Pedido #1042 was marked «Enviado» by hand yesterday; Pedido #1050, of Carla too, was created two days ago, is paid and waits for the same agency. The seller sends the voucher of #1042, dated yesterday. It could be from either, so #1050 is not marked and the seller is notified. If #1050 had been created today, the voucher could only be from #1042, and nothing happens. If #1042 had been sent a month before, today's voucher could only be from #1050.

| Case | Result |
| --- | --- |
| A photo that is not a Shalom voucher, or whose text cannot be read | Nothing, without notice. The order stays as today. Reason: most photos a seller sends are products, and a notice for each would be noise |
| A Shalom voucher whose number or date cannot be read, or dated after today | Nothing is marked and the seller is notified |
| The same voucher again, already used for its order | Nothing, without notice |
| It could only be from an order already marked by hand | Nothing, without notice: that order is already sent |
| It could be from several orders, one marked by hand included | Nothing is marked and the seller is notified |
| It could be from none, or any other condition fails | Nothing is marked and the seller is notified |

Marking has the effects of **Marcar enviado**: stock is deducted, products and delivery are locked, and the order closes to new products.

### Delivery from the buyer's messages

Only what **the buyer writes**, in new messages.

| The buyer says | Result |
| --- | --- |
| «ya lo recogí, gracias», «me llegó todo bien», «já recebi» | «Entregado» |
| «sí» right after the seller's «¿ya lo recogiste?» | «Entregado» |
| «ya llegó a la agencia», «mañana lo recojo», «¿ya llegó?», «gracias» | Nothing, without notice: they do not say that they have it |
| «me llegó, pero en otra talla», «vino roto», «falta una gorra» | Nothing is marked and the seller is notified |
| It could be a confirmation, but is not clear («ya está», «mi hermana fue ayer») | Nothing is marked and the seller is notified |

**It is marked** when all of these hold:

1. The message says without doubt that the buyer, or someone for them, has the order. Two readings must agree, as for any [high-risk change](../message-to-order.md#decision).
2. The chat has exactly one order with a confirmed payment that is not delivered or cancelled.
3. That order is «Enviado», or is a store pickup, which has no sending.
4. No other order of the buyer, of the chat or of the same customer, was delivered in the last 7 days (initial value, adjustable), in-store sales aside. With one, nothing is marked and the seller is notified. Reason: «ya lo recogí» may speak of that one. If the order that waits is for home or agency and is not «Enviado», a clear reception without a problem can only speak of the delivered one: nothing is marked and there is no notice.
5. There is stock, if it was not deducted yet. A store pickup can be paid and waiting for stock: it is not marked and the seller is notified.

**Declared risk:** a buyer who confirms an earlier order more than 7 days after it was delivered, while another one is «Enviado», marks the other one, and its boleta goes out.

- **An order at home or by agency that is not «Enviado»** is not marked and the seller is notified, except in the case of condition 4. Reason: the buyer may be speaking of an earlier purchase, and the boleta would go out for a package that is still in the store.
- **A closed order is found too.** Once sent, an order is closed to products under both choices of [«Cierre de pedidos»](../message-to-order.md#order-closing-setting). The confirmation looks at the chat's orders that are not delivered, open or closed, and changes nothing else in them.
- «Ya me llegó, y quiero una gorra» marks the order as delivered and adds the gorra where it goes today: a new order, if there is none open.
- An order that does not have a chat is marked only by hand.
- Two readings of the same message, or the same message again, mark once.
- Marking has the effects of **Marcar entregado**. If the order has a balance, it stays «Entregado» and owing.
- Confirmations get no automatic reply.

In chats without an order that waits for delivery, messages are read exactly as today, at the same cost.

### In doubt

Doubt always marks nothing and tells the seller, at most once per order and reason. These notices count as urgent in the goal of at most [10 % of the messages read](../message-to-order.md#notices): they exist only in chats with an order that waits to be sent or delivered. If real use goes above it, what counts as doubt is corrected. The ones about the boleta do not come from messages and are not counted. There is no «Con duda» mark here. Reason: a dispatch or a delivery cannot be undone, and a wrong delivery issues a wrong boleta.

## Seller notices

They open the order; «Revisa una entrega» opens the chat on the message. They never carry the buyer's name, document or text.

| Situation | Title and body |
| --- | --- |
| Above S/ 700 without document | «No se emitió la boleta del pedido #1042»: «Pasa de S/ 700 y falta el documento del cliente. Emítela en la web.» |
| Factura without data | «No se emitió la factura del pedido #1042»: «Falta el RUC o la razón social. Emítela en la web.» |
| Invoicing not available | «No se emitió la boleta del pedido #1042»: «Revisa tu facturación electrónica en la web.» |
| It could not be issued | «No se emitió la boleta del pedido #1042»: «Algo falló. Emítela en la web.» |
| SUNAT rejected it, before or after | «SUNAT rechazó la boleta B001-124»: «Es del pedido #1042. Escríbenos para corregirla y, si tu cliente ya la tiene, avísale.» |
| Issued without the seller acting on the order, and Yoyos did not send it | «Envía la boleta B001-124»: «El pedido #1042 ya está entregado y pagado.» |
| The voucher does not match, or could be from several orders | «Revisa el voucher de Shalom»: «No sabemos si es del pedido #1042. Si lo es, márcalo como enviado.» |
| The voucher matches, without a confirmed payment | «No marcamos el pedido #1042 como enviado»: «No tiene un pago confirmado.» |
| The voucher matches, without stock | «No marcamos el pedido #1042 como enviado»: «Falta stock de Polo básico.» |
| A reception that is not marked: not clear, with a problem, of an order not sent, or that could be of several | «Revisa una entrega»: «Un cliente escribió sobre la entrega de su pedido. Si ya lo tiene, márcalo como entregado.» |
| The reception is clear, without stock | «No marcamos el pedido #1042 como entregado»: «Falta stock de Polo básico.» |

- **Who gets them.** About the boleta: administrators and sellers of the business signed in to Yoyos on their phone, once per phone, whether or not that phone has WhatsApp linked. About a message: whoever gets the [notices of that message](../notifications.md#recipient) today.
- **«Envía la boleta»** is not sent when the seller has just delivered the order or approved the payment on a screen: that screen shows the button. It is sent when Yoyos did it alone, by a message or an automatic payment.
- Marks without doubt send no notice, as any change without doubt. The order says who made them.
- One message still gives one notice at most. When the same message has a problem of the order too, that one wins: it opens the same chat. A message that cannot be understood, and that leaves the delivery in doubt, sends «Revisa una entrega».
- **The founder's [alert](../electronic-invoicing.md#failed-documents-alerts-and-commands)** by email continues. A document that is late, in doubt or whose sending stopped notifies only the founder, as today.

**Recorded decisions this changes,** all by the founder's rules of 31/12/2026 and only with the setting on. For the other businesses nothing changes.

| Recorded | With the setting on |
| --- | --- |
| Issuing starts from the seller, never by itself on payment (18/12/2026; [electronic-invoicing.md](../electronic-invoicing.md#scope) lists automatic issue as out) | It starts by itself with the order delivered and paid |
| A rejection gives the seller no notice (18/12/2026) | The seller gets the notice. The order view keeps showing only «· rechazada» |
| Only the founder is told of a failed document (26/12/2026) | The seller is told of a rejected one too. The rest still goes only to the founder |

Notices, texts of the screens and buttons have their Portuguese version, following the language of the app or the web. In Portuguese: «Revise o voucher da Shalom», «Confira uma entrega», «Um cliente escreveu sobre a entrega do pedido. Se já recebeu, marque como entregue.», «Envie a boleta B001-124».

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| Yoyos cannot create the boleta for a moment | Nothing yet | It is retried for about 10 minutes (initial value, adjustable). Then the line in the order and the notice |
| Yoyos restarts between the delivery and the boleta | Nothing | It is issued when it returns, once |
| It is not known whether the boleta was created | Nothing | Yoyos looks before trying again; there is never a second one |
| SUNAT or its provider is slow or down | «Boleta B001-124 · enviando a SUNAT» | As today: retries with the same number. The buyer gets it once it is «Emitida», within the 24 hours |
| The PDF did not leave, or it is in doubt | The line of the order, and the notice if applicable | It is not repeated by itself. The boleta stays issued |
| The voucher photo cannot be read for now | Nothing | It is read once, without retries, so that it does not delay the buyer's messages. The seller marks **Marcar enviado** as today |
| The buyer's message cannot be read | «No pudimos revisar un mensaje», as today | The order stays as it was |
| The order was marked by hand at the same time | The order's current state | The second mark does nothing |

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator | Switch the setting on and off; everything a seller can | |
| Seller | See the boleta and its send, send it, get the notices | Change the setting |
| Warehouse keeper | Nothing new. No permission changes | See orders, boletas or these notices, as today |
| Buyer | Receive the PDF and open its link | See other documents, or issue by saying that they received the order while it is unpaid |

| Risk | What closes it |
| --- | --- |
| Someone opens another person's boleta | The link of the PDF cannot be guessed, belongs to one document and never appears in logs. Like the order's link, it does not expire |
| A buyer sends a false voucher | Only the seller's photos count |
| A buyer says «ya lo recibí» to get a boleta without paying | It is issued only with the order fully paid |
| A voucher of another customer, or of another order of the same one | The document, or the name and agency, must be the order's, and it must be the only order the voucher could be from |

What the voucher says (names, documents, numbers) and the buyer's words never appear in logs.

## Information that is kept

| Information | Kept |
| --- | --- |
| Setting, and since when it is on | With the business |
| Boleta or factura | As one issued by hand, plus that Yoyos issued it |
| Why it was not issued | With the order, until it has a document |
| Send of the PDF: state, time and reason, and that someone opened WhatsApp with **Enviar boleta** | With the document |
| What marked «Enviado» or «Entregado» | With the order, and which message it was |
| Voucher number | With the order, only so that it does not mark another. The rest of its text is not kept; the photo stays in the chat |
| That the buyer asked for a factura | With the order, or with the chat until its order exists |

Orders from before this version have none of it, and nothing is filled in.

## Vocabulary

- **Automatic issue:** the boleta or factura Yoyos creates without the seller. Interface: «Emisión automática», «Emitir al entregar».
- **Voucher:** the paper Shalom gives when it receives a package. Interface: «voucher de Shalom». It is not the «comprobante», which is the boleta, factura or nota de venta, nor the «captura» of a payment.
- **Enviar boleta:** gives it to the buyer. «Enviando a SUNAT» is something else and keeps its name.
- **Despachado:** the task's word for the state the interface shows as «Enviado».
- **Reception:** the buyer has the product. That it reached the agency is not reception.

## Closed decisions

| Decision | Why |
| --- | --- |
| Off at the start, per business | Without it, issuing stays as today (founder) |
| «Clientes Varios» without document; nothing above S/ 700 | Founder; the limit is SUNAT's |
| Never a boleta in place of a factura | Founder: undoing it needs a credit note |
| With a balance it waits for the payment | Founder |
| It never issues a second one, not even after a rejection | Founder; one document per order |
| PDF by itself only within 24 hours, without templates; otherwise a button | Founder; WhatsApp's rule |
| Nothing for orders delivered before | Founder |
| Doubt marks nothing | Founder; it cannot be undone |
| One exit to Meta, one reader of photo text and one way of giving notices without a message | Two would have to be maintained and joined later. Whoever arrives first builds the last two |
| The switch lives with the fiscal data | It needs them, and whoever issues already goes there |
| The voucher must be able to belong to one order only | Founder: it must be that order's, not only look like it |
| Without a period to regret before issuing | One more state; the protection is not marking in doubt |

## Acceptance criteria

1. Setting off. The seller delivers a paid order: no boleta, notice or new button. The order looks as today.
2. Setting on. A paid order of S/ 43.00 with DNI is marked «Entregado» from the app: Boleta B001-124 goes out with that DNI.
3. The same without billing data: «Clientes Varios». Of S/ 700.00 it goes out; of S/ 700.10 it does not, and the order and the notice say why. With DNI, the one of S/ 700.10 goes out.
4. Delivered with S/ 20.00 of S/ 43.00 paid: nothing. On approving S/ 23.00, one boleta goes out.
5. The order has RUC and razón social: factura. The buyer wrote «¿me das factura?» and there is no RUC: nothing goes out, the seller is notified, and a boleta is not issued.
6. An order delivered the day before switching on is paid today: nothing goes out.
7. The last payment and the delivery arrive at the same time, and «Entregado» is sent twice: one boleta, one number.
8. The seller issues by hand while Yoyos issues: one document.
9. The order has a rejected boleta when it is delivered: no other goes out and the seller is notified. With one «Emitida», nothing and no notice.
10. Issuing fails for all its retries: the order is still «Completado», shows «No se pudo emitir la boleta.» and the seller is notified.
11. An in-store sale charged with «Sin comprobante» issues nothing.

Criteria 12 to 16 are pending on the reading of Shalom's vouchers (founder, 2027-01-01): until then **Marcar enviado** stays manual.

12. The seller sends the voucher of Pedido #1042, with the same DNI and agency: «Enviado», with «por el voucher de Shalom».
13. The voucher has another DNI: nothing is marked and the seller is notified. A photo of a polo: nothing and no notice.
14. Two orders of Carla for the same agency wait to be sent: the voucher marks neither and the seller is notified. If one was sent with that voucher, sending it again does not mark the other. If one was marked «Enviado» by hand yesterday, its voucher does not mark the other either, and the seller is notified; if the other was created after the voucher's date, there is no notice. A voucher whose number or date cannot be read marks nothing and the seller is notified.
15. The voucher matches and the order has no confirmed payment: it is not marked and the notice says so.
16. The buyer sends a photo of the voucher: nothing is marked.
17. «ya lo recogí, gracias» on an order «Enviado» and paid: «Entregado», «Completado» and one boleta. It happens with both choices of «Cierre de pedidos».
18. «ya llegó a la agencia» and «mañana lo recojo»: nothing and no notice.
19. «me llegó, pero en otra talla»: not marked, with notice.
20. «ya lo recibí», with an order paid today and not sent: not marked, with notice. With two paid orders not delivered, or with one «Enviado» and another delivered 3 days ago: the same. With one delivered yesterday and another paid and not sent, «todo llegó bien» marks nothing and gives no notice. A store pickup, paid and without stock: not marked, and the notice says what is missing.
21. «Ya me llegó, y quiero una gorra negra»: the order is delivered and the gorra goes to a new order.
22. The buyer wrote 2 hours ago and the number can send: the PDF arrives once, the order says «Enviada al cliente» and the monthly counter adds one.
23. The buyer wrote 30 hours ago: the boleta is issued, no message goes out, and the order says why.
24. With WhatsApp linked by QR and nothing of Meta, everything but the automatic send works, notices included. The seller touches **Enviar boleta** and the buyer's chat opens with the text and the link; the link opens the PDF without signing in. The line «Envíale la boleta a tu cliente.» does not return on reloading, nor for another seller. A boleta issued by hand has no such button.
25. SUNAT rejects the boleta before it is sent: the buyer receives nothing and the seller is notified. If SUNAT rejects it after it was sent, the seller is notified, the button goes away and the link says that it is no longer valid.
26. Without complete fiscal data the switch is disabled and says why.
27. A warehouse keeper gets none of these notices and still cannot see or deliver orders.
28. No log has the buyer's name, document, the voucher's text or the PDF's link.

No test issues to SUNAT or writes to a real customer.

**Evaluations with real AI,** only for the new cases: receptions, doubts, a second message about an order already delivered while another waits, and requests for a factura. About 60 cases, 3 runs, near US$0.30 at the reader's cost of US$0.0015 per message. It is spent only with the founder's yes. No wrong «Entregado» is accepted. How the voucher photo is read is decided in the architecture; if it uses AI, the founder is told the running cost per photo, since every photo a seller sends in those chats would pay it, together with the cost of its evaluation.

## Open items

**Real vouchers are missing.** Assumption: Shalom's voucher prints the number, the date, the destination agency, and the name and document of who collects. No voucher was found in the repository. The founder or a store provides about 10 real photos before the voucher part is built; if the document is not printed or is cut, the name with the agency decides, and if neither can be read, that part waits. The founder decided on 2027-01-01 that the rest goes ahead without the photos and without Yoyos reading any voucher.

## Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Does the reader mark «Enviado» and «Entregado» for every business? | Yes, whatever the setting of the boleta | Product reviewer, approved by the coordinator | «Sin configurar, todo sigue como hoy» speaks of the boleta; it also helps those who do not issue, and only cases without doubt are marked | Only with the setting on: a business without electronic invoicing would get nothing |
| 2. How does Yoyos know that the buyer asked for a factura? | By the order's RUC and by what the buyer asks in the chat | Product reviewer, approved by the coordinator | The checkout already requires RUC and razón social, so the missing datum appears in the chat | Only the RUC: whoever asked in the chat would get a boleta |
| 3. What does **Enviar boleta** send? | A WhatsApp message with a link that opens the PDF | Product reviewer, approved by the coordinator | One touch, the right chat, and the same pattern as **Enviar enlace** | The file: the seller would have to look for the chat |

**Decided unless objected,** accepted by the review gate:

- The setting is only on the web, in «Facturación electrónica», and applies when touched.
- In-store sales are left out: the seller already chose the voucher when charging.
- A nota de venta does not stop the boleta.
- The boleta uses only the order's billing data, not the DNI of who collects at the agency.
- Yoyos tries once per order. After a notice, the seller issues on the web.
- The buyer gets the PDF when the boleta is «Emitida», not before, so that one refused on issuing is not sent.
- **Enviar boleta** is only for the documents Yoyos issues by itself. Without a chat it uses the buyer's «Celular».
- The link stops giving the PDF once the document is rejected or voided.
- The seller is notified of a rejected boleta only with the setting on.
- The push «Envía la boleta» goes out only when nobody was acting on the order.
- Only the seller's voucher photo counts, and only the buyer's words confirm the reception.
- A home or agency order that is not «Enviado» is never marked «Entregado» by a message: the seller is notified.
- A photo that is not recognized as a voucher gives no notice, so a very blurry voucher passes in silence.
- A voucher that could also be from an order marked by hand up to 7 days before its date marks nothing. The same for a reception when another order was delivered in the last 7 days; there is no notice if the one that waits was not sent.
- An order created on a day after the voucher's date is never its owner.
- «Sí» after «¿ya lo recogiste?» counts as reception.
- Marks without doubt give no notice; the order says «por el voucher de Shalom» or «por un mensaje del cliente».
