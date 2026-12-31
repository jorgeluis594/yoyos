# Automatic boleta on delivery, and dispatch and delivery read from the chat: product definition

**Status:** draft with open questions, 31/12/2026. Manual issuing from the web, the message reader, the order closing setting and the shipping and delivery rules exist. Sending through Meta does not: it is being built in «Modo ahorro» (6jHHhJvH2xcJRGG3). This document complements [electronic-invoicing.md](../electronic-invoicing.md), [message-to-order.md](../message-to-order.md), [orders.md](../orders.md), [delivery.md](../delivery.md) and [notifications.md](../notifications.md). Todoist task: 6jHG2wcWrpmJ3w4V, with rules decided by the founder on 31/12/2026.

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

Parts 1 to 4 work without part 5. Until sending through Meta exists, every boleta is sent with the button.

Automatic issue exists where [electronic invoicing](../electronic-invoicing.md) exists: Peru, with invoicing switched on in the deployment. The voucher is Shalom's only. The buyer's confirmation is read in every country, in Spanish and Portuguese.

**Meeting points with other tasks**

| Task | What it provides | What this one adds |
| --- | --- | --- |
| «Modo ahorro» (6jHHhJvH2xcJRGG3), sending | The only exit to Meta, the state of each send and the monthly counter | One more kind of message on that exit: a PDF with its text. No other exit |
| The same, photo text | Reading the text of a photo without AI, as a single piece | Its use on the seller's photos. It is not built twice |
| The same, notices to the team | Notices that do not come from a message | The ones of [this document](#seller-notices) |
| Receiving through Meta (6jHGvrV6J374xpVV) | Messages and photos of both sides, with the app closed | Nothing: they are read the same as the phone's |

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

**The document.** The web keeps its [info line](../electronic-invoicing.md#order-view) with the number and the state. The app adds the same line under the buyer and date: «Boleta B001-124», «· enviando a SUNAT», «· sin confirmar» or «· rechazada».

**The send to the buyer,** one line under the header, on web and app:

| Situation | Line | Action |
| --- | --- | --- |
| Yoyos sent it | «Enviada al cliente · 11 dic, 4:10 p. m.» | **Enviar boleta** stays, to send it again |
| More than 24 hours without a message from the buyer | «No se la enviamos: el cliente no escribe hace más de 24 horas.» | **Enviar boleta** |
| The business has no number connected that can send, or the order has no chat | «Envíale la boleta a tu cliente.» | **Enviar boleta** |
| The month's messages ran out | «No se la enviamos: ya usaste los mensajes gratis del mes.» | **Enviar boleta** |
| Meta refused it | «No pudimos enviársela.» | **Enviar boleta** |
| In doubt | «No sabemos si le llegó. Revisa el chat.» | **Enviar boleta** |

When the seller touches **Enviar boleta** and WhatsApp opens, the line goes away and the button stays. Yoyos does not say that it was sent, because it cannot know.

**The document that did not go out,** one line in the same place, until the order has its boleta or factura:

| Reason | Line |
| --- | --- |
| Above S/ 700 without the buyer's document | «No se emitió la boleta: el pedido pasa de S/ 700 y falta el documento del cliente.» |
| The buyer asked for a factura and the RUC or razón social is missing | «No se emitió la factura: falta el RUC o la razón social.» |
| Invoicing is not available for the business | «No se emitió la boleta: revisa tu facturación electrónica.» |
| Yoyos could not issue it | «No se pudo emitir la boleta.» |

- On the web it is followed by **Emitir comprobante**, the button that already exists. In the app it ends with «Emítela en la web.».
- Whoever cannot see boletas (warehouse keeper) sees neither line.

**Enviar boleta** (**Enviar factura** for a factura):

- It opens the buyer's WhatsApp chat with the message written, and the seller only presses send, like [**Enviar enlace**](../checkout.md#send-link): «¡Hola! Aquí está la boleta B001-124 de tu pedido #1042 de Kira Store: {enlace}». The link opens the PDF.
- It goes to the number of the order's chat; without a chat, to the buyer's «Celular» in the order. Without any number there is no button, and the line says «El pedido no tiene el celular del cliente.»; the PDF is printed or downloaded on the web, as today.
- It shows with a boleta or factura «Enviando a SUNAT», «Sin confirmar» or «Emitida», also one issued by hand. A rejected, voided or cancelled order's document has no button.
- It is for whoever can see boletas, in a business with «Emitir al entregar» on, or on a boleta that Yoyos issued by itself. With the setting off, the order looks as it does today.
- The PDF that does not open for the buyer says «No pudimos abrir el comprobante. Inténtalo de nuevo.».

**Who marked it.** In «Entrega», on web and app, a mark made by Yoyos says where it came from: «Enviado el 12 dic, 6:20 p. m. · por el voucher de Shalom», «Entregado el 14 dic, 10:05 a. m. · por un mensaje del cliente».

The buyer's order page does not change.

## Rules

### When it is issued

| Aspect | Behavior |
| --- | --- |
| Moment | The first time the order is both delivered and fully paid, whichever comes last. Who did it does not matter: seller, warehouse keeper, Yoyos by a message, automatic payment |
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
- Content, series, number, date, discounts and delivery are those of [manual issuing](../electronic-invoicing.md#content-of-the-tax-document). The date is the day it is issued.

### Never two

- An order has at most one boleta or factura, the rule that [exists](../electronic-invoicing.md#one-document-per-order). It holds when the delivery and the payment arrive at once, when «Entregado» is repeated and when the seller issues by hand in the same second: one goes out, and the other attempt finds it.
- If the seller has the dialog open and Yoyos issues first, the dialog says «Este pedido ya tiene una boleta o factura.», as today.
- Issuing happens after the delivery or the payment is saved, and never delays or undoes them.

### Sending the PDF by itself

| Aspect | Behavior |
| --- | --- |
| Which | Only the boletas and facturas Yoyos issues by itself. One issued by hand is sent by the seller |
| When | As soon as it is «Emitida». Reason: a rejected boleta never reaches the buyer. If that takes so long that the 24 hours pass, it is not sent |
| 24 hours | Counted from the buyer's last message in the order's chat |
| Message | The PDF with «Aquí está la boleta B001-124 de tu pedido #1042. ¡Gracias por tu compra!». Fixed text, without AI |
| Needs | The number connected through Meta and able to send. It does not depend on the option chosen in «Respuestas automáticas», nor on the seller having written in the chat |
| Count | One of the month's messages. It does not spend the limit of messages per purchase of «Modo ahorro» |
| Once | One send in doubt is not repeated by Yoyos |
| Language | Spanish: it exists only in Peru |

### Dispatch from the Shalom voucher

Only photos **the seller sends** in the chat, new ones, never history. The text of the photo is read without AI, and only when the chat has an order for a Shalom agency that is not yet sent.

**It is marked «Enviado»** when all of these hold:

1. The photo is a Shalom shipping voucher.
2. The chat has exactly one order, not cancelled and not sent, for a Shalom agency, that matches it.
3. The document of who collects is the same on the voucher and in the order. If the voucher does not show it, their name (at least two words) **and** the destination agency are the same.
4. Nothing that can be read contradicts the order: document, name, agency, or a date earlier than the order.
5. The voucher's number can be read and was not used for another order.
6. The order can be sent under the [rules that exist](../orders.md#lifecycle): one confirmed payment, partial or full, and stock.

| Case | Result |
| --- | --- |
| A photo that is not a Shalom voucher, or whose text cannot be read | Nothing, without notice. The order stays as today. Reason: most photos a seller sends are products, and a notice for each would be noise |
| It is a Shalom voucher and any of the others fails | Nothing is marked and the seller is notified |
| The same voucher again on its own order | Nothing, without notice |
| Order already sent, delivered or cancelled | Nothing, without notice |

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

- **An order at home or by agency that is not «Enviado»** is not marked and the seller is notified. Reason: the buyer may be speaking of an earlier purchase, and the boleta would go out for a package that is still in the store.
- **A closed order is found too.** Once sent, an order is closed to products under both choices of [«Cierre de pedidos»](../message-to-order.md#order-closing-setting). The confirmation looks at the chat's orders that are not delivered, open or closed, and changes nothing else in them.
- «Ya me llegó, y quiero una gorra» marks the order as delivered and adds the gorra where it goes today: a new order, if there is none open.
- An order that does not have a chat is marked only by hand.
- Two readings of the same message, or the same message again, mark once.
- Marking has the effects of **Marcar entregado**. If the order has a balance, it stays «Entregado» and owing.
- Confirmations get no automatic reply.

In chats without an order that waits for delivery, messages are read exactly as today, at the same cost.

### In doubt

Doubt always marks nothing and tells the seller, at most once per order and reason. There is no «Con duda» mark here. Reason: a dispatch or a delivery cannot be undone, and a wrong delivery issues a wrong boleta.

## Seller notices

They open the order, or the chat when several orders fit. They never carry the buyer's name, document or text.

| Situation | Title and body |
| --- | --- |
| Above S/ 700 without document | «No se emitió la boleta del pedido #1042»: «Pasa de S/ 700 y falta el documento del cliente. Emítela en la web.» |
| Factura without data | «No se emitió la factura del pedido #1042»: «Falta el RUC o la razón social. Emítela en la web.» |
| Invoicing not available | «No se emitió la boleta del pedido #1042»: «Revisa tu facturación electrónica en la web.» |
| It could not be issued | «No se emitió la boleta del pedido #1042»: «Algo falló. Emítela en la web.» |
| SUNAT rejected it, before or after | «SUNAT rechazó la boleta B001-124»: «Es del pedido #1042. Escríbenos para corregirla.» |
| Issued without the seller acting on the order, and Yoyos did not send it | «Envía la boleta B001-124»: «El pedido #1042 ya está entregado y pagado.» |
| The voucher does not match | «Revisa el voucher de Shalom»: «No coincide con el pedido #1042. Si es de ese pedido, márcalo como enviado.» With several: «No sabemos de qué pedido es.» |
| The voucher matches, without a confirmed payment | «No marcamos el pedido #1042 como enviado»: «No tiene un pago confirmado.» |
| The voucher matches, without stock | «No marcamos el pedido #1042 como enviado»: «Falta stock de Polo básico.» |
| Reception not clear, or with a problem | «Revisa si llegó el pedido #1042»: «Un cliente escribió sobre su entrega.» |
| Reception with several orders | «Revisa qué pedido llegó»: «Un cliente dice que recibió su pedido y tiene más de uno.» |
| Reception of an order not sent | «Revisa si llegó el pedido #1042»: «Un cliente dice que lo recibió y no está marcado como enviado.» |

- **Who gets them.** About the boleta: everyone in the business who can issue boletas and is signed in to Yoyos on their phone. About a message: whoever gets the [notices of that message](../notifications.md#recipient) today.
- **«Envía la boleta»** is not sent when the seller has just delivered the order or approved the payment on a screen: that screen shows the button. It is sent when Yoyos did it alone, by a message or an automatic payment.
- Marks without doubt send no notice, as any change without doubt. The order says who made them.
- One message still gives one notice at most. When the same message has a problem of the order too, that one wins and its body ends with «También escribió sobre su entrega.».
- **The founder's [alert](../electronic-invoicing.md#failed-documents-alerts-and-commands)** by email continues. A document that is late, in doubt or whose sending stopped notifies only the founder, as today.
- **Change of a recorded decision:** since 18/12/2026 a rejected boleta gives the seller no notice. Rule 4 of 31/12/2026 asks for one. It applies to businesses with the setting on; for the rest nothing changes, and the order view keeps showing only «· rechazada».

Notices, texts of the screens and buttons have their Portuguese version, following the language of the app or the web. In Portuguese: «Revise o voucher da Shalom», «Veja se o pedido #1042 chegou», «Um cliente escreveu sobre a entrega.», «Envie a boleta B001-124».

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| Yoyos cannot create the boleta for a moment | Nothing yet | It is retried for about 10 minutes (initial value, adjustable). Then the line in the order and the notice |
| Yoyos restarts between the delivery and the boleta | Nothing | It is issued when it returns, once |
| It is not known whether the boleta was created | Nothing | Yoyos looks before trying again; there is never a second one |
| SUNAT or its provider is slow or down | «Boleta B001-124 · enviando a SUNAT» | As today: retries with the same number. The buyer gets it once it is «Emitida», within the 24 hours |
| The PDF did not leave, or it is in doubt | The line of the order, and the notice if applicable | It is not repeated by itself. The boleta stays issued |
| The voucher photo cannot be read for now | Nothing | The reader's [retries](../message-to-order.md#order-of-processing-and-failures). It never delays the buyer's messages beyond them |
| The buyer's message cannot be read | «No pudimos revisar un mensaje», as today | The order stays as it was |
| The order was marked by hand at the same time | The order's current state | The second mark does nothing |

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator | Switch the setting on and off; everything a seller can | |
| Seller | See the boleta and its send, send it, get the notices | Change the setting |
| Warehouse keeper | Mark deliveries, as today; the boleta goes out just the same | See boletas or get their notices |
| Buyer | Receive the PDF and open its link | See other documents, or issue by saying that they received the order while it is unpaid |

| Risk | What closes it |
| --- | --- |
| Someone opens another person's boleta | The link of the PDF cannot be guessed, belongs to one document and never appears in logs. Like the order's link, it does not expire |
| A buyer sends a false voucher | Only the seller's photos count |
| A buyer says «ya lo recibí» to get a boleta without paying | It is issued only with the order fully paid |
| A voucher of another customer in the wrong chat | The document or the name and agency must be the order's |

What the voucher says (names, documents, numbers) and the buyer's words never appear in logs.

## Information that is kept

| Information | Kept |
| --- | --- |
| Setting, and since when it is on | With the business |
| Boleta or factura | As one issued by hand, plus that Yoyos issued it |
| Why it was not issued | With the order, until it has a document |
| Send of the PDF: state, time and reason | With the document |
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
| One exit to Meta and one reader of photo text | They are built in «Modo ahorro» |
| Voucher read without AI | It is printed text, and the seller sends many photos: each would cost |
| The switch lives with the fiscal data | It needs them, and whoever issues already goes there |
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
12. The seller sends the voucher of Pedido #1042, with the same DNI and agency: «Enviado», with «por el voucher de Shalom».
13. The voucher has another DNI: nothing is marked and the seller is notified. A photo of a polo: nothing and no notice.
14. Two orders of Carla for the same agency wait to be sent: the voucher marks neither and the seller is notified. If one was sent with that voucher, sending it again does not mark the other.
15. The voucher matches and the order has no confirmed payment: it is not marked and the notice says so.
16. The buyer sends a photo of the voucher: nothing is marked.
17. «ya lo recogí, gracias» on an order «Enviado» and paid: «Entregado», «Completado» and one boleta. It happens with both choices of «Cierre de pedidos».
18. «ya llegó a la agencia» and «mañana lo recojo»: nothing and no notice.
19. «me llegó, pero en otra talla»: not marked, with notice.
20. «ya lo recibí», with an order paid today and not sent: not marked, with notice. With two paid orders not delivered: the same.
21. «Ya me llegó, y quiero una gorra negra»: the order is delivered and the gorra goes to a new order.
22. The buyer wrote 2 hours ago and the number can send: the PDF arrives once, the order says «Enviada al cliente» and the monthly counter adds one.
23. The buyer wrote 30 hours ago: the boleta is issued, no message goes out, and the order says why.
24. Without sending through Meta, everything else works. The seller touches **Enviar boleta** and the buyer's chat opens with the text and the link; the link opens the PDF without signing in.
25. SUNAT rejects the boleta before it is sent: the buyer receives nothing and the seller is notified.
26. Without complete fiscal data the switch is disabled and says why.
27. A warehouse keeper delivers a paid order: the boleta goes out and they see nothing of it.
28. No log has the buyer's name, document, the voucher's text or the PDF's link.

No test issues to SUNAT or writes to a real customer.

**Evaluations with real AI,** only for the new cases: receptions, doubts and requests for a factura. About 60 cases, 3 runs, near US$0.30 at the reader's cost of US$0.0015 per message. It is spent only with the founder's yes. No wrong «Entregado» is accepted. The voucher uses no AI and is tested with photos.

## Open items and questions

**Real vouchers are missing.** Assumption: Shalom's voucher prints the number, the date, the destination agency, and the name and document of who collects. No voucher was found in the repository. The founder or a store provides about 10 real photos before the voucher part is built; if the document is not printed or is cut, the name with the agency decides, and if neither can be read, that part waits.

**Questions**

1. Does the reader mark «Enviado» and «Entregado» for every business, or only with «Emitir al entregar» on?
   1. For every business. Recommended: it helps also those who do not issue boletas, and «sin configurar, todo sigue como hoy» is read as speaking of the boleta. Consequence: orders of businesses that chose nothing begin to change state.
   2. Only with the setting on. Nobody changes without choosing, but a business without electronic invoicing, or outside Peru, gets nothing of the reader.
2. How does Yoyos know that the buyer asked for a factura?
   1. By the order's RUC and by what the buyer asks in the chat. Recommended: in the checkout the RUC is already mandatory, so the case «le falta algo» happens in the chat; without reading it, a boleta would go out to someone who asked for a factura. Consequence: the reader learns one more thing.
   2. Only by the order's RUC. Less to build, but whoever asked by chat gets a boleta that then has to be voided.
3. What does **Enviar boleta** send?
   1. A WhatsApp message with a link that opens the PDF. Recommended: one touch, the buyer's chat opens by itself, the same on web and app. Consequence: whoever has the link sees the buyer's name and document, without expiry, like the order's link today.
   2. The PDF file. There is no link, but WhatsApp does not let Yoyos attach it: in the app the seller looks for the chat in the share menu, and on the web downloads and attaches it.

**Decided unless objected**

- The setting is only on the web, in «Facturación electrónica», and applies when touched.
- In-store sales are left out: the seller already chose the voucher when charging.
- A nota de venta does not stop the boleta.
- The boleta uses only the order's billing data, not the DNI of who collects at the agency.
- Yoyos tries once per order. After a notice, the seller issues on the web.
- The buyer gets the PDF when the boleta is «Emitida», not before, so that a rejected one is never sent.
- **Enviar boleta** also serves the ones issued by hand, with the setting on. Without a chat it uses the buyer's «Celular».
- The seller is notified of a rejected boleta only with the setting on. It changes the decision of 18/12/2026, by rule 4.
- The push «Envía la boleta» goes out only when nobody was acting on the order.
- Only the seller's voucher photo counts, and only the buyer's words confirm the reception.
- A home or agency order that is not «Enviado» is never marked «Entregado» by a message: the seller is notified.
- A photo that is not recognized as a voucher gives no notice, so a very blurry voucher passes in silence.
- «Sí» after «¿ya lo recogiste?» counts as reception.
- Marks without doubt give no notice; the order says «por el voucher de Shalom» or «por un mensaje del cliente».
