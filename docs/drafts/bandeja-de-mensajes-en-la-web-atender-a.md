# Message inbox on the web: product definition

**Status:** definition ready to implement, 02/01/2027. The review gate answered the five questions; the founder confirms them in the final pull request. Receiving through Meta exists ([whatsapp.md](../whatsapp.md#receiving-through-meta)); the single exit to Meta, the message states and the messages Yoyos writes exist on this branch ([automatic-replies.md](../automatic-replies.md), [savings mode draft](modo-ahorro-el-vendedor-conversa-y-yoyos.md)). Only the phone app shows conversations. This document complements those, [checkout.md](../checkout.md#send-link), [orders.md](../orders.md), [order-view.md](../order-view.md), [order-review.md](../order-review.md) and [message-to-order.md](../message-to-order.md). Todoist task: 6jHGxwx9CVcrRgpV. Screens approved by the founder on 30/12/2026: attending, past 24 hours, customer without an order, dark mode.

## Problem and situation

Valeria asks at 17:08 «¿Me lo mandas a Chiclayo?». The seller is at the computer with Yoyos open. To answer, they take the phone, open WhatsApp Business, look for Valeria, go back to Yoyos to see what Order #1006 has, copy its link, and return to WhatsApp to paste it. With eight chats at once they mix up who bought what, and a question stays unanswered because nobody noticed it. Yoyos already receives those messages and knows the order, but on the web it shows neither the chat nor a way to answer.

## Goal

The seller attends customers from one web screen, with the conversation and the order side by side, without going to WhatsApp for what is written within 24 hours.

Hypothesis: businesses connected through Meta answer from the inbox and send the order link from it. It would show in the share of seller messages sent from Yoyos, and in links sent through Meta against links opened in WhatsApp.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller at the computer with several customers waiting | To see who is waiting, answer and have the order in view | Web, «Mensajes» |
| Seller away from the computer, in the phone's browser | The same, one thing at a time | Web on a narrow screen |
| Seller of a business linked by QR | To read the chats next to the orders; they answer on the linked phone | Web, reading |
| Buyer | To receive the answer in the same WhatsApp chat | WhatsApp, no change |

## First-version scope

1. **«Mensajes»**, a web screen with the chat list, the conversation and the customer's orders, for every business. There is no switch.
2. **Sending text and photos** through Meta, with the state of each message.
3. **Order link** from the chat, and **Enviar enlace** of the web order through Meta when it can go that way.
4. **New messages, states and orders appear without reloading.**
5. **Narrow screens:** the same functions, one column at a time.

Spanish and Portuguese, light and dark. Individual chats only. Sending needs the number connected through Meta, and every message leaves through the exit that already exists.

## Out of this version

| Out | Until |
| --- | --- |
| Chats of the server in the app | 6jHGmjCCq339Xhv3, which will use the same chats and the same «read» mark |
| Creating templates, and writing after 24 hours from Yoyos | The founder asks for it |
| Mass messages, sales stages, assigning chats to sellers | The founder decides them |
| Writing to a number that never wrote | It needs templates |
| Choosing the size or product of a [«Por resolver»](../message-to-order.md#pendings) product inside the web chat, and using the suggested question there | Usage shows it is missed. The panel [says what is missing](#products-to-resolve-without-an-order), and the seller adds it in the order |
| **Enviar enlace** of the app through Meta | It spends the month's messages and needs a new version of the app |
| Hearing or seeing in Yoyos the audios, videos and files a buyer sends | Usage shows it is missed. The chat [says that they arrived](#messages-yoyos-does-not-show) |
| Sending audio, video or documents; several photos in one send; editing, deleting, reacting or quoting | Usage shows they are missed |
| Searching inside messages | Usage shows it is missed |
| Browser notices and sounds | Notices stay on the phone ([notifications](../notifications.md#recipient)) |

## Flow

1. The seller opens **Mensajes**. Valeria is at the top, in bold, with «2».
2. They open the chat. It counts as read, and the panel shows Pedido #1006, with «Pago pendiente» and «Por entregar».
3. They write «Claro, a Chiclayo va por Shalom y llega en 2 días.» and press **Enviar**. The message appears at once with a clock, then one check, two checks and «Leído».
4. They press **Enviar link**. The review opens if the order needs it; then the link leaves in the same chat.
5. Valeria answers. Her message appears by itself and the chat goes to the top.

Other paths:

- **Customer without an order:** **Nuevo pedido** opens the new sale with the customer filled in. Saving or discarding it returns to the chat, where the panel shows the order.
- **A photo:** the seller attaches it, sees it above the text box, adds text if they want, and sends.
- **More than 24 hours:** the text box gives way to the notice and **Abrir WhatsApp**.
- **Chat of a number linked by QR:** it is read here and answered on the linked phone.

## Screens

**«Mensajes»** (Portuguese «Mensagens»). Menu entry after «Ventas», for whoever attends chats. The breadcrumb is «Tienda Demo › Mensajes». The address names the open chat, so it can be reloaded, shared with a teammate or reached with the browser's back button.

### Chat list

- **Row:** the customer's name or number, the time of the last message, its text on one line, and the order with its state. The name follows the [contact label](../whatsapp.md#contact-label) and the time the [list of the app](../whatsapp.md#list-and-chat). «Tú: » goes before what the seller wrote and «Yoyos: » before what Yoyos wrote. A photo shows its icon with its text, or «Foto»; a message Yoyos does not show, what it is: «Audio», «Video», «Documento». A last message that did not leave shows «No se envió: …», and one in doubt «Sin confirmar: …».
- **Unread:** name and text in bold, with the number of unread messages («99+» above 99).
- **Order state:** «#1006 · Pago pendiente», only one state, by the [rules](#order-in-view). Without an order the line is absent.
- **Order:** newest message first. Thirty chats, then **Cargar más**.
- **Search:** «Buscar por nombre o teléfono». It finds any part of the name without case or accents, and any part of the number, with or without +51 or spaces. It acts inside the chosen filter.
- **Filter:** «Todos» and «Sin leer 2», where the number is how many chats are unread in total, not in the search. At zero it says «Sin leer».
- A chat opened from «Sin leer» stays in the list until another one is opened or the filter changes, so it does not vanish under the cursor.
- **Free messages:** from 800 on, one line under the title, by the [rules](#free-messages-line).
- If **Cargar más** fails, the chats shown stay and its place says «No se pudieron cargar más chats.», with **Reintentar**.

| State | Text |
| --- | --- |
| Loading | Placeholders of rows |
| No chats, number connected or linked | «Aún no hay mensajes», «Aquí verás los chats cuando tus clientes te escriban por WhatsApp.» |
| No chats and no number | «Aún no hay mensajes», «Conecta tu WhatsApp para ver aquí los chats de tus clientes.», with **Conectar WhatsApp** for whoever can open [that page](../whatsapp.md#states-and-screen). Others read «Vincula tu WhatsApp desde la app de Yoyos o pide a quien administra la tienda que lo conecte.» |
| Nothing unread | «No tienes mensajes sin leer.» |
| No results | «No encontramos chats con “carla”.», with **Borrar búsqueda** |
| Could not load | «No se pudieron cargar los mensajes.», with **Reintentar**. Never shown as empty |
| No chat open, wide screen | In the middle: «Elige un chat para ver la conversación.» |
| The address names a chat that does not exist or belongs to another business | «No encontramos este chat.», with the list available |

### Conversation

- **Header:** name and number, and at the right «Puedes responder hasta mañana 17:08» («hasta las 17:08» on the same day) while it can be answered from Yoyos.
- **Messages:** buyer on the left, store on the right, with the time inside and days separated as «Hoy», «Ayer», «Lunes» or «10 dic». It opens on the newest thirty; **Cargar mensajes anteriores** adds older ones without moving what is being read.
- **Loading and failures:**

| State | What is seen |
| --- | --- |
| Loading the conversation | The name and number, and placeholders of messages. No text box yet, so nobody answers without the context |
| Could not load it | «No se pudo cargar la conversación.», with **Reintentar**. No text box. Never shown as an empty chat. The chat does not become read |
| Loading older messages | The button says «Cargando…» and cannot be pressed again |
| Could not load them | «No se pudieron cargar los mensajes anteriores.» in the place of the button, with **Reintentar**. The messages on screen and the text box stay |
| No older ones | The button disappears |
| A later update fails | What is on screen stays, with the notice of [live updates](#live-updates) |

- **Yoyos's messages** carry the label «Yoyos», with their state and reason as in the [app](../automatic-replies.md#in-the-apps). They have no **Reintentar**.
- **Yoyos at work:** one line above the text box, only while Yoyos can still write in that chat by itself and the chat can be answered from here: «Yoyos está tomando el pedido. Si escribes, sigues tú.», or «Yoyos está atendiendo. Si escribes, se pausa.» The first lasts from the handover until the seller takes the chat back, the option changes or the order is finished, also while a payment is being reviewed. The second disappears during the pause. At any other time there is no line.
- **Order marks** under a buyer's message: «Creó el pedido #1006» and «Cambió el pedido #1006», by the [existing rules](../whatsapp.md#order-marks-and-strip). One click opens the order.
- **Photos** are seen in the bubble and open large with a click. While one is being brought: «Cargando foto…». If it cannot be brought: «No pudimos traer esta foto. Mírala en WhatsApp.»
- **New messages:** if the seller is at the end, the conversation follows them. If they are reading above, nothing moves and **Mensajes nuevos** takes them down.
- **Text box:** «Escribe un mensaje», with **Adjuntar foto** (icon with that name) beside it, and **Enviar**. It grows to five lines. With a mouse and keyboard, Enter sends and Shift + Enter makes a new line; on a touch screen Enter makes a new line. **Enviar** is disabled without text or photo.
- **Attached photo:** a thumbnail above the box with **Quitar foto**; the box says «Agrega un texto (opcional)».
- **What is written is kept** per chat, with its photo, while the browser tab stays open: on changing chats, opening the order and coming back. Reloading or signing out drops it. Leaving «Mensajes» asks for no confirmation because nothing is lost.

What replaces the text box, in this order. What was written is kept and returns with the box.

| Situation | Text | Action |
| --- | --- | --- |
| The chat belongs to a number linked by QR | «Contesta desde el celular vinculado», «Los mensajes de este número se responden desde ese celular.» | — |
| The connected number was cut | «WhatsApp está desconectado», «Un administrador puede volver a conectarlo.» | **Ir a WhatsApp**, for whoever can |
| The chat belongs to another number of the store that is no longer connected | «Este chat es de otro número», «Contesta desde el celular de ese número.» | — |
| More than 24 hours | «Pasaron más de 24 horas», «WhatsApp ya no permite escribirle desde Yoyos hasta que Carmen responda.» Without a name: «hasta que el cliente responda.» | **Abrir WhatsApp** |
| The buyer has not written yet | «Aún no te escribe», «WhatsApp permite contestar desde Yoyos cuando el cliente te escriba.» | **Abrir WhatsApp** |
| The state of the number cannot be read | «No pudimos ver tu conexión con WhatsApp.» | **Reintentar** |

**Abrir WhatsApp** opens the customer's chat in a new tab, with the text that was written already in it. That text then leaves the box, so it is not sent a second time when the buyer answers; an attached photo stays, because it cannot be passed. If the browser blocks the tab, nothing leaves the box. Without a known number the button is absent and the text ends with «Escríbele desde el celular.»

### Order panel

- **With an order:** «Pedido #1006» with a chevron, its payment and delivery labels, each product with photo, variant, quantity and amount, «Envío» («Por definir», «Gratis» or the amount, with «Pago en destino» under the label when it applies), «Descuento» when there is one, «Total», and «Entrega» in one line: agency and place, address and district, pickup, or what is missing, such as «Falta elegir la agencia en Chiclayo». More than five products show «y 3 más».
- The panel only shows. One click on the title opens the full order in the same tab, and going back returns to the same chat, list position, search and filter.
- **Main action:** **Enviar link** while the order is in progress; otherwise **Nuevo pedido** as a secondary button. One case has both: if the order on top is in progress and a product waits without an order, **Nuevo pedido** also appears, as a secondary button inside the block of [products to resolve](#products-to-resolve-without-an-order).
- **Without an order:** «Sin pedidos», «Diego todavía no tiene un pedido.» («Este cliente todavía no tiene un pedido.» without a name), and **Nuevo pedido** as the main button. If the buyer asked for something that is not complete, the block of [products to resolve](#products-to-resolve-without-an-order) takes the place of that text.
- **«Compras anteriores»:** the customer's other orders, newest first, with number, date and total. One still in progress also says its state. Five, then **Ver más**. Each opens its order. Without others the block is absent.
- **Loading:** placeholders. **Could not load:** «No se pudo cargar el pedido.», with **Reintentar**; the conversation keeps working. It is never shown as «Sin pedidos».

### Narrow screens

| Width | Layout |
| --- | --- |
| From 1280 px | Three columns, as approved |
| 768 to 1279 px | List and conversation. Under the chat's header a strip, «Pedido #1006 · Pago pendiente», opens the order panel over the right side. Without an order it says «Sin pedidos». When a [product waits without an order](#products-to-resolve-without-an-order), the strip also says «1 por resolver», here and below 768 px |
| Below 768 px | One thing at a time. The list takes the whole screen; a chat takes the whole screen with **Volver** and, under the name, the time to answer; the same strip opens the panel, with **Cerrar** |

- On a phone the browser's back button goes from the panel to the chat and from the chat to the list, which keeps its position.
- The text box stays visible above the keyboard, and controls keep the 48 px touch target. **Adjuntar foto** offers the camera and the gallery, as the phone does.
- Turning or resizing the window keeps the open chat and what was written.

### Order page

**Enviar enlace** keeps its place, text and conditions ([checkout](../checkout.md#send-link)). When the order's chat [can be answered from Yoyos](#when-it-can-be-sent), it sends the message through Meta and shows a send icon. Otherwise it opens WhatsApp with the message written, as today, and shows the icon of opening outside. An order without a WhatsApp contact still has no **Enviar enlace**.

Through Meta, the seller is not looking at the chat, so the page itself tells each outcome, in one line under **Enviar enlace**:

| Outcome | What the seller sees | What they can do |
| --- | --- | --- |
| Sending | The button says «Enviando…» and does not respond to another press. A second press never sends a second link | Wait |
| Sent: WhatsApp has it | «Link enviado.» in the success toast, and the button returns | Press again only to send it again |
| Not sent, 24 hours passed since the page opened | «No se envió el link: pasaron más de 24 horas.» The button changes to opening WhatsApp | Press it |
| Not sent, number disconnected | «No se envió el link: WhatsApp está desconectado.» The button changes to opening WhatsApp | Press it |
| Not sent, limit of the month without a card | «No se envió el link: ya usaste los 1,000 mensajes gratis del mes.» | **Copiar enlace**, or press again after adding the card |
| Not sent, refused or any other reason | «No se envió el link. Inténtalo de nuevo.» | Press again |
| The page does not get Yoyos's answer | «No sabemos si se envió. Verificando…», and the button stays blocked. Yoyos is asked about that same send, and the line becomes one of the others | Wait, or **Comprobar de nuevo** if the check fails |
| In doubt: WhatsApp did not answer Yoyos | «Sin confirmar. Revisa el chat antes de enviarlo otra vez.», with **Ver chat** | Look in the chat. A new press is a new message, by the seller's decision |
| WhatsApp reports later that it did not arrive | The line of «not sent», on opening or reloading the page, and in the chat at once | Press again |

- The line comes from the order's last link sent through Meta, so it is still there after reloading. It disappears with a later link that leaves, or when WhatsApp confirms the one in doubt.
- **With something to review,** the first press opens the review, as today. **Confirmar revisión** saves it and, when the link goes through Meta, sends it at once, without another click. When the link opens WhatsApp, the review closes and **Enviar enlace** receives the focus, as today, because the browser only opens a tab on a click. If the review is saved and the link does not leave, the review stays confirmed and the line says why. Closing the review sends nothing.
- **When the link counts as taken:** when WhatsApp accepts it or it is in doubt, as [from the app's chat](../order-review.md#after-the-link-was-taken). One that did not leave does not count. If WhatsApp reports later that it did not arrive, it stays as taken: one notice too many costs less than a change nobody sees.
- Unsaved changes of the order, a store without a link and a cancelled order follow today's rules.

## Rules

### When it can be sent

| Aspect | Behavior |
| --- | --- |
| Number | The business's number is connected through Meta and the chat belongs to that number. If a number moved from QR to Meta, its earlier chats can be answered too |
| 24 hours | Counted from the buyer's last message, by either way, also one [Yoyos does not show](#messages-yoyos-does-not-show). If Valeria wrote today at 17:08, the seller can write until tomorrow at 17:08. Each message of hers starts the count again. What the seller or Yoyos writes does not. Yoyos's own messages, in both options, use this same count |
| While the screen is open | The box closes by itself when the time passes and returns by itself when the buyer writes |
| Who decides | Yoyos checks when sending, not only the screen. If WhatsApp answers that the time passed, its answer rules |
| Times | In the store's time zone |

### Sending

| Aspect | Behavior |
| --- | --- |
| Text | Up to 4,000 characters, as in the app. Above it the text stays whole, **Enviar** is disabled and the box says «Máximo 4,000 caracteres.» It is sent as written, without blank space at the ends |
| Photo | One per message, JPG, PNG or WebP, up to 10 MB, the [limits that exist](../images.md). Yoyos adapts it to what WhatsApp accepts. Its text is up to 1,000 characters |
| One at a time | The messages of a chat leave in the order they were sent. One that fails does not stop the next |
| Double press | A message leaves once, also if two people press **Reintentar** on it. Two equal texts sent twice are two messages |
| Several people | All see the same chats and may write in the same one. The message keeps who sent it; the screen does not show it |
| Seen once | A message sent from Yoyos that WhatsApp also reports from the phone appears once |
| The order | Writing does not change it. The message is context for the reader, like one written on the phone |
| The buyer's side | Opening a chat in Yoyos does not show the buyer that it was read |

### With Yoyos writing in the same chat

What the seller sends from the web, the link included, is **the seller writing**, exactly as from WhatsApp.

| Setting | Effect |
| --- | --- |
| «Atiende solo» | It starts the pause of that chat, or starts it again. At its end Yoyos answers what was left, as today |
| «Solo toma el pedido», before a handover | Nothing. If the message has the keyword and passes the chat, Yoyos takes the order: «Te paso con el asistente» works from the web. The text of a photo counts the same |
| «Solo toma el pedido», with Yoyos taking the order | The seller takes the chat back and Yoyos writes nothing more, unless the message passes the chat again |
| «Apagado» | Nothing |

- While a seller's message is leaving, Yoyos sends nothing in that chat. If the message certainly did not leave, it does not count: it starts no pause, takes nothing back and hands nothing over. One in doubt counts. One that WhatsApp accepted and later reports as not delivered also counts: the seller was in the chat, and what Yoyos did or stopped doing is not undone.
- Creating or editing an order is not writing, as today.
- What Yoyos writes never marks the chat as read and never counts as the seller.

### Monthly messages

- Each message sent from the web counts as one in the [monthly count](modo-ahorro-el-vendedor-conversa-y-yoyos.md#monthly-counter), together with Yoyos's: text, photo with or without text, and link. One in doubt counts. One that did not leave, or that WhatsApp later reports as not delivered, is taken off, as with Yoyos's. What is written in WhatsApp Business stays free and does not count.
- The count, its two notices and its limit do not change. They belong to the number, so messages from the web can use up the 1,000 that Yoyos needs to take orders.
- Two texts stop being true when people write too, and change: «Mensajes de Yoyos este mes» becomes «Mensajes enviados desde Yoyos este mes», and «Yoyos ya envió 800 este mes.» becomes «Este mes ya se enviaron 800 desde Yoyos.» An installed app keeps its text until it is updated.
- When Yoyos stopped sending at the limit, the inbox stays open and each **Enviar** is a real attempt, as each handover is: if the business added a card, it leaves and sending returns. If not, the message says why.

#### Free messages line

In the chat list, for everyone who attends chats, only with the number connected.

| Situation | Text |
| --- | --- |
| Fewer than 800 in the month | No line |
| From 800 to 999 | «Quedan 120 mensajes gratis este mes. Desde tu celular no gastas.» With one: «Queda 1 mensaje gratis este mes. Desde tu celular no gastas.» |
| 1,000 or more, with a card in Meta | «Ya se usaron los 1,000 mensajes gratis del mes. Meta te cobra cada mensaje más; desde tu celular no.» |
| 1,000 or more, and Yoyos cannot tell whether there is a card | «Ya se usaron los 1,000 mensajes gratis del mes. Los siguientes solo salen si hay una tarjeta en Meta; desde tu celular no gastas.» |
| Sending stopped, which is what happens at 1,000 without a card | «Se usaron los 1,000 mensajes gratis y Yoyos dejó de enviar. Agrega una tarjeta en Meta o contesta desde tu celular.» |
| The count cannot be read | No line and no number. Sending is not blocked |

It changes with the count and disappears with the new month. The full count stays in «Respuestas automáticas», for administrators.

### Messages Yoyos does not show

A buyer's audio, video, document, sticker, location, contact or any other message that opens the 24 hours appears in the chat as one line with its time, for a number connected through Meta. Today Yoyos drops them.

| What arrived | Line |
| --- | --- |
| Audio | «Envió un audio. Escúchalo en WhatsApp.» |
| Video, sticker | «Envió un video. Míralo en WhatsApp.», «Envió un sticker. Míralo en WhatsApp.» |
| Document, location, contact | «Envió un documento. Ábrelo en WhatsApp.», «Envió una ubicación. Ábrela en WhatsApp.», «Envió un contacto. Ábrelo en WhatsApp.» |
| Any other | «Envió un mensaje que no se ve aquí. Ábrelo en WhatsApp.» |

- It moves the chat to the top, counts as unread and starts the 24 hours again, for the seller and for Yoyos's messages in both options.
- Nothing else happens: it is not read by the order reader, changes no order, gets no answer and gives no notice. Only what kind it was and when it arrived are kept, never its content.
- Reactions, edits, deletions, groups and history add no line. Neither does anything of a number linked by QR, because the phone does not pass it on.
- An audio the store sends from WhatsApp Business is not shown either, as today, so it does not mark the chat as read and does not pause Yoyos.

### Read and unread

| Aspect | Behavior |
| --- | --- |
| Whose | Of the business: when one person opens the chat, it is read for all. Reason: WhatsApp Business works that way, and two sellers do not answer the same person |
| What counts | The buyer's messages after the last time it was read |
| Becomes read | On opening the chat with the tab in view, and when the seller answers from Yoyos or from WhatsApp. Messages that arrive in the open chat are read |
| Does not change it | Yoyos's messages, the app, and a tab in the background |
| History, and everything before this version | Read. The inbox does not start with hundreds of unread chats |

### Order in view

| Aspect | Behavior |
| --- | --- |
| Which orders | Those of the chat and those of its customer, from any origin. Cancelled ones are left out |
| The one on top | The newest in progress, of this chat before the customer's others. If none is in progress, the newest one. «In progress» is neither completed nor cancelled |
| State in the row, the first that applies | «Pago por revisar», «Pago pendiente» or «Pago parcial», «Por entregar», «Enviado», «Entregado» |
| Labels in the panel | Both: payment («Pago por revisar», «Pago pendiente», «Falta S/ 60.00», «Pagado») and delivery («Por entregar», «Enviado», «Entregado»). A completed order shows «Pagado» and «Entregado» |
| **Enviar link** | It goes to the open chat, whatever the origin of the order. The conditions, the text and the [review](../order-review.md#the-review) of the order. With something to review, the review opens over the chat and **Confirmar revisión** sends the link at once. What is written in the box is not touched. The button says «Enviando…» until the message leaves, and a second press sends nothing; the outcome is seen in the message itself |
| When the chat cannot be answered from Yoyos | **Enviar link** opens WhatsApp in a new tab with the message written, as the order does today, and shows the icon of opening outside. It also does so for a number linked by QR: the seller sends it from the WhatsApp of that computer. With something to review, the review closes after confirming and the seller presses **Enviar link** once more. Without a known number it is absent |
| Store without a link | «Elige primero el link de tu tienda.», with **Ir a Apariencia de la tienda**, or «Pídeselo a quien administra la tienda.» |
| Link taken | One that left or is in doubt is recorded as sent, and a later change gives [the notice that exists](../order-review.md#after-the-link-was-taken) |
| **Nuevo pedido** | The normal new sale, with the customer filled in when they have name and phone. Otherwise it shows «Cliente del chat de WhatsApp», as today. What is saved is [an order of the chat](#an-order-made-from-the-chat) |

### An order made from the chat

An order saved from the chat's **Nuevo pedido** is an order of that chat, and every rule of an order Yoyos created there applies to it without change. The only difference is who made it: its seller is the person who saved it, and its branch is the one of the new sale.

| Aspect | Behavior |
| --- | --- |
| Messages | While it is [open for messages](../message-to-order.md#open-order), the buyer's messages add, change and remove products, as in any chat order. If it was saved with a payment or as delivered, it may already be closed, by the same setting |
| Review | What the seller put is not «to review», so the link leaves without a review. If a message changes the order later, or a product is left to resolve, the next link opens the [review](../order-review.md#when-something-is-to-review), as today |
| «Con duda», «Por resolver», «Cambios por mensajes» and **Deshacer** | Shown for what messages did, on web and app. What the seller put has no mark |
| Conflict with the seller's edit | Today's: an undo is refused when the seller changed that product later |
| Link taken, then a message changes it | «Pedido #N cambió», as today |
| «Atiende solo» | Saving it writes nothing to the buyer. From the next message on, Yoyos answers about it as about any order of the chat |
| «Solo toma el pedido» | A handover takes this order: its data, its total and its payment. It starts or not for the same reasons as today |
| In the order and the list | «Desde WhatsApp», as every order of a chat |

It changes the rule «orders created by hand never take messages» only for orders saved from a chat. One created in «Ventas», even for the same customer, still takes none.

### Products to resolve without an order

A buyer who writes «quiero el polo básico», without a size, and has no order that takes the chat's messages leaves the product waiting in the chat up to 7 days ([pendings](../message-to-order.md#pendings)). It happens without any order, and also with one in progress that no longer takes them or never did: paid or confirmed and not delivered, by the [closing setting](../message-to-order.md#open-order), or from the catalog. The panel shows the product, so the request is not hidden:

- Block «Por resolver», with each product and what is missing: «Polo básico: falta talla», «Gorra trucker o Gorra clásica: falta saber cuál». It is only information; the seller asks in the chat. It appears above the order, if there is one on top, whenever a product waits without an order. With an order in progress on top, the block carries **Nuevo pedido** as a secondary button, and **Enviar link** stays the main one, of that order. So the new purchase is made from the chat and not from «Ventas», where the order would not be the chat's and a later «M» would create another with the same product. In every other case the block has no button. A product Yoyos did not recognize is not in it: its message is in the chat.
- **If the buyer answers «M»,** the order is created by itself, as today, and the panel shows it.
- **If the seller uses Nuevo pedido,** each waiting product that is in the saved order stops waiting, as when the seller [adds it from the app's chat](../message-to-order.md#the-choice): the same product, or one of the two or more in doubt, with any variant and quantity. A later «M» adds nothing and gives the seller [the notice that exists](../message-to-order.md#late-answers). Products that are not in the saved order join it as «Por resolver», as today, and the link asks for the review. If the saved order is already closed for messages, for example because it was saved with a payment, they do not join it: they keep waiting in the chat with their same 7 days, and the block still shows them. The new order goes on top, and the earlier one, such as the paid #1006, passes to «Compras anteriores» with its state. If the new one is saved as completed while #1006 is still in progress, #1006 stays on top and the new one goes to «Compras anteriores», by the [rule that exists](#order-in-view): the newest in progress goes first.
- **If Yoyos creates an order in the chat while the seller is filling the sale,** whatever the message that caused it (the missing «M», a complete request such as «quiero la casaca negra M», or an earlier one it finished reading), saving stops once, nothing is saved and the sale stays intact: «Mientras armabas este pedido, Yoyos creó el #1007 con lo que pidió el cliente.», with **Ver pedido #1007** and **Guardar otro pedido**. The second one saves it as a separate order.

### Live updates

New messages, states, counts and the panel update by themselves within 5 seconds (initial value, adjustable). Without connection the screen keeps what it shows and says «Sin conexión. Los mensajes nuevos aparecerán cuando vuelva.» On return it catches up without repeating or losing messages.

## States

| State of a message sent from Yoyos | What the seller sees | Leaves it |
| --- | --- | --- |
| Sending | Clock | To any other |
| Sent: WhatsApp has it | One check | To delivered, read or not sent |
| Delivered: it reached the buyer | Two checks | To read |
| Read | Two checks and «Leído» | Final |
| Not sent: it certainly did not arrive, also when WhatsApp says so later | Error icon, the reason and **Reintentar** | To sending |
| Checking: this browser did not get Yoyos's answer | «No sabemos si se envió. Verificando…», without **Reintentar** | To whatever Yoyos says |
| In doubt: WhatsApp did not answer Yoyos | «Sin confirmar. Revisa en WhatsApp antes de escribirlo otra vez.», without **Reintentar** | To sent, delivered, read or not sent if WhatsApp reports it |

- A late state never goes back: a read message does not return to delivered.
- Each state is also read by screen readers, and none depends on color. A buyer who hides their reading stays at two checks.
- What the seller wrote in WhatsApp shows only its time: WhatsApp does not report its state to Yoyos.

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| The message never left the browser: no connection, or the photo could not be uploaded | «No se envió: revisa tu conexión.» or «No se envió: no se pudo subir la foto.», and below «Solo se ve en esta pestaña.» | **Reintentar**, with text and photo kept |
| The message left the browser and Yoyos's answer was lost | «No sabemos si se envió. Verificando…» | Wait. If the check fails, **Comprobar de nuevo**. [Below](#which-messages-are-kept) |
| WhatsApp refuses it | «No se envió: WhatsApp no lo aceptó.» | **Reintentar**, or write on the phone |
| 24 hours passed meanwhile | «No se envió: pasaron más de 24 horas.», and the box closes | **Abrir WhatsApp**. **Reintentar** returns if the buyer writes |
| The number was cut | «No se envió: WhatsApp está desconectado.» | Connect again |
| The 1,000 free messages ended, without a card in Meta | «No se envió: ya usaste los 1,000 mensajes gratis del mes. Agrega una tarjeta en Meta o contesta desde tu celular.» | **Reintentar** after adding it, or the phone |
| WhatsApp did not answer Yoyos | «Sin confirmar…» | Look in WhatsApp. Yoyos does not repeat it and offers no **Reintentar**, because the buyer could receive it twice |
| The photo is not valid | «Elige una foto JPG, PNG o WebP de hasta 10 MB.», before sending, with the text kept | Choose another |
| The link could not be obtained | «No se pudo obtener el enlace. Inténtalo de nuevo.»; no message is created | Press again |
| The order was cancelled meanwhile | «El pedido #1006 está cancelado.», and the panel updates | — |
| The role changed or the access ended | The [existing texts](../access.md#when-a-change-applies) | — |

- **Reintentar** sends the same message, and it moves to the end of the chat with its new time. One whose link changed takes the current link.

### Which messages are kept

| The message | Who sees it | Until |
| --- | --- | --- |
| Never reached Yoyos | Only whoever wrote it, in that tab, marked «Solo se ve en esta pestaña.» | The tab is closed or reloaded. Before that the browser asks for confirmation. Changing chats or opening an order does not lose it |
| Reached Yoyos, whatever happened next with WhatsApp | Everyone who attends chats | Always, with its state |
| Nobody knows yet whether it reached Yoyos | Only that tab, as «Verificando…» | Yoyos answers |

- **A lost answer is resolved by asking, never by sending again.** The browser asks Yoyos about that same message, by itself and when the connection returns. If Yoyos has it, its real state is shown. If Yoyos does not have it, it says «No se envió» and offers **Reintentar**.
- **Reintentar** always carries the same message. If it had reached Yoyos after all, Yoyos sends nothing and shows its state. So the buyer never receives it twice because of the store's connection.
- Messages written after one that is being checked wait for it, to keep the order.
- If the tab is closed while checking, nothing is lost that Yoyos has: on opening the chat again the message is there, or it never left.
- The only doubt without an answer is between Yoyos and WhatsApp, «Sin confirmar»: there Yoyos saved the message before sending it, and does not repeat it. A message left without a result also becomes that.
- Failures appear in the chat; they give no notice on the phone, because the seller is on the screen.

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator and seller | See every chat of the business, search, write, attach, retry, send the link, create an order | See another business's chats |
| Warehouse keeper | Nothing new | See the menu entry, the chats or the address |
| Buyer | Receive and answer in WhatsApp | See anything of Yoyos |

The screen asks for the permission that attends chats today; the panel, for seeing orders; the link and **Nuevo pedido**, for selling. Accepted effect: with a number linked by QR, each conversation was seen only on the linked phone; on the web all who attend chats see it. Risks closed: one business reading or writing in another's chats, and a person whose access ended still writing. Names, numbers, texts, links and photos never appear in logs.

## Information that is kept

| Information | Kept |
| --- | --- |
| Messages sent from the web that reached Yoyos, with photo, who sent them and state | In the business's chat, like the rest |
| A buyer's message Yoyos does not show | Its kind and time, never its content |
| When the chat was last read | With the chat, one for the business |
| What is written and not sent, a message that never reached Yoyos, search, filter and position | Only in the browser tab |
| Order data in the panel | Not copied: always the current data |

Installed apps do not change: they keep showing the phone's conversations and do not show what is sent from the web.

## Vocabulary

- **Inbox:** the web screen. Interface: «Mensajes».
- **Link:** «Enviar link» in the chat, as in the app, and «Enviar enlace» in the order. They are the same link and message.
- **Order in view:** the order on top of the panel.
- **Linked / connected:** by QR on the phone / through Meta on the web. Interface: «vinculado» and «conectado».

## Closed decisions

| Decision | Why |
| --- | --- |
| Active for every business, without a switch | Founder, 01/01/2027 |
| Sending only through Meta | Founder. The web cannot use the phone's link |
| Chats of a QR number are only read | Founder. Their messages already reach the server |
| The order is not edited in the panel | Founder. One click opens it in full |
| After 24 hours, open WhatsApp | Founder. WhatsApp requires a template, and templates are out |
| The seller's web messages count in the month | They leave through the same exit and Meta counts them |
| The web is the seller writing | A single rule for the phone and the web |
| No repeat of a message in doubt with WhatsApp | Meta does not recognize a repeated message, so the buyer could receive it twice |
| A lost answer of Yoyos is checked, not repeated | Yoyos recognizes the message, so there is always an answer |
| An order saved from the chat follows every rule of a chat order | One rule, and the next message or a handover finds it |
| The app's **Enviar enlace** keeps opening WhatsApp | It spends no messages and installed apps do not change |
| One «read» mark per business | Like WhatsApp Business, and sellers do not duplicate answers |

## Acceptance criteria

1. Valeria wrote at 17:08. The seller opens her chat, writes and presses **Enviar**: the message appears at once, reaches Valeria's WhatsApp, and goes from one check to «Leído» without reloading.
2. The seller sends a photo with «Esta es la negra»: Valeria receives one message with both.
3. The seller attaches a 14 MB photo: it is refused before sending and the text stays.
4. With the screen open, Rosa writes «Ya hice el Yape»: within 5 seconds her chat goes to the top in bold with «1», and «Sin leer» adds one.
5. Ana opens Rosa's chat: for Luis, in another browser, it stops being unread. Yoyos answering Rosa does not mark it.
6. On the day of the launch, a business with 300 chats opens «Mensajes»: none is unread.
7. Carmen's last message was yesterday at 11:02. At 11:03 today, with her chat open, the box changes to «Pasaron más de 24 horas» and keeps what was written. **Abrir WhatsApp** opens with that text and it leaves the box. If Carmen writes, the box returns empty.
8. A business linked by QR sees its chats and orders, and instead of the box «Contesta desde el celular vinculado». A direct attempt to send is refused.
9. In Order #1006 with a «Con duda» change, **Enviar link** opens the review; **Confirmar revisión** sends the link once, and the half-written text stays.
10. In the web order, **Enviar enlace** sends through Meta when Valeria wrote today and opens WhatsApp when she wrote three days ago. Pressed twice quickly, she receives one link.
11. Diego has no orders. **Nuevo pedido** opens the sale with him as customer; on saving, the chat returns and the panel shows the order with **Enviar link**, which leaves without a review. Diego writes «agrégame una gorra»: it goes to that order, and the next link asks for the review.
12. Yoyos is taking Carla's order and the seller writes «yo te ayudo» from the web: Yoyos writes nothing more. With «te paso con el asistente», it continues.
13. With «Atiende solo» and a pause of 30 minutes, the seller answers from the web at 10:00: Yoyos does not write before 10:30.
14. Without connection, **Enviar** shows «No se envió» and «Solo se ve en esta pestaña.»; another seller does not see it, and **Reintentar** sends it once. If Yoyos received it and its answer was lost, «Verificando…» ends in its real state and Valeria receives it once. If WhatsApp did not answer Yoyos: «Sin confirmar», without **Reintentar**, also after reloading and for other sellers.
15. The number used its 1,000 messages and has no card: the message says so. After adding the card, **Reintentar** sends it.
16. A message sent from the web appears once, although WhatsApp Business also reports it.
17. «nunez» finds «Valeria Núñez», and «987 654» finds +51 987 654 321. A search without results is not shown as an empty inbox.
18. At 390 px wide: the list, the chat and the order are each seen whole, back goes one step at a time, and the text box is visible with the keyboard open.
19. A warehouse keeper does not see «Mensajes» and cannot open its address. A chat of another business says «No encontramos este chat.»
20. The installed app works as before for a business that uses the web inbox.
21. The order page was open since yesterday and the 24 hours passed: **Enviar enlace** says «No se envió el link: pasaron más de 24 horas.», the button changes to opening WhatsApp, and the link is not recorded as taken.
22. WhatsApp does not answer a link sent from the order page: «Sin confirmar…» stays after reloading, with **Ver chat**, and disappears if WhatsApp confirms it.
23. In the order page, with something to review, **Confirmar revisión** sends the link through Meta without another click. If it does not leave, the review stays confirmed and the line says why.
24. The conversation does not load: «No se pudo cargar la conversación.» without a text box, and the chat stays unread. Older messages do not load: what was on screen stays and **Reintentar** brings them.
25. Lucía wrote «quiero el polo básico» without a size. The panel says «Polo básico: falta talla». The seller saves a **Nuevo pedido** with the polo in M; Lucía writes «M»: the order still has one polo and there is no second order.
26. Lucía answers «M», or asks for «la casaca negra M» with nothing waiting, while the seller fills the sale: on saving, the screen names the order Yoyos created and does not save a second one unless the seller chooses it.
27. The seller creates an order from the chat and writes «te paso con el asistente»: Yoyos takes that order.
28. Carmen's last text was 30 hours ago and she sends an audio: the chat goes to the top as unread with «Envió un audio. Escúchalo en WhatsApp.», and the box returns until tomorrow at that time. Her reaction to a message changes nothing.
29. Yoyos is taking Carla's order: the line says so. After the seller writes, it disappears. In a chat nobody handed over there is no line.
30. With 880 messages in the month, a seller reads «Quedan 120 mensajes gratis este mes. Desde tu celular no gastas.» With 1,040 and a card, that Meta charges each one. If the count cannot be read, there is no line.
31. Lucía paid Order #1006, not yet delivered, and writes «quiero también el polo básico». The panel shows «Polo básico: falta talla» with **Nuevo pedido**, and #1006 with **Enviar link**. The seller saves the new order with the polo in M; Lucía writes «M»: there is one polo in the new order, #1006 does not change and no third order is created. The same happens if #1006 came from the catalog. With #1006 paid and nothing waiting, there is no **Nuevo pedido**.
32. A polo and a gorra wait in the chat. The seller saves a **Nuevo pedido** with only the polo and its payment, so it is closed for messages: the gorra keeps waiting and the panel still shows it.

## Portuguese texts

The rest use the texts that exist.

| Spanish | Portuguese |
| --- | --- |
| «Mensajes», «Todos», «Sin leer» | «Mensagens», «Todas», «Não lidas» |
| «Buscar por nombre o teléfono», «Cargar más» | «Buscar por nome ou telefone», «Carregar mais» |
| «Aún no hay mensajes», «Aquí verás los chats cuando tus clientes te escriban por WhatsApp.» | «Ainda não há mensagens», «Aqui você verá as conversas quando seus clientes escreverem pelo WhatsApp.» |
| «Conecta tu WhatsApp para ver aquí los chats de tus clientes.», **Conectar WhatsApp** | «Conecte seu WhatsApp para ver aqui as conversas dos seus clientes.», **Conectar WhatsApp** |
| «Vincula tu WhatsApp desde la app de Yoyos o pide a quien administra la tienda que lo conecte.» | «Vincule seu WhatsApp pelo app do Yoyos ou peça a quem administra a loja que o conecte.» |
| «No tienes mensajes sin leer.», «No encontramos chats con “carla”.», **Borrar búsqueda** | «Você não tem mensagens não lidas.», «Não encontramos conversas com “carla”.», **Limpar busca** |
| «No se pudieron cargar los mensajes.», «No se pudieron cargar más chats.» | «Não foi possível carregar as mensagens.», «Não foi possível carregar mais conversas.» |
| «Elige un chat para ver la conversación.», «No encontramos este chat.» | «Escolha uma conversa para vê-la.», «Não encontramos esta conversa.» |
| «No se pudo cargar la conversación.», **Cargar mensajes anteriores**, «No se pudieron cargar los mensajes anteriores.», **Mensajes nuevos** | «Não foi possível carregar a conversa.», **Carregar mensagens anteriores**, «Não foi possível carregar as mensagens anteriores.», **Mensagens novas** |
| «Puedes responder hasta mañana 17:08», «… hasta las 17:08» | «Você pode responder até amanhã 17:08», «… até as 17:08» |
| «Escribe un mensaje», **Adjuntar foto**, **Quitar foto**, «Agrega un texto (opcional)», **Enviar** | «Escreva uma mensagem», **Anexar foto**, **Remover foto**, «Adicione um texto (opcional)», **Enviar** |
| «Cargando foto…», «No pudimos traer esta foto. Mírala en WhatsApp.» | «Carregando foto…», «Não conseguimos trazer esta foto. Veja no WhatsApp.» |
| «Yoyos está tomando el pedido. Si escribes, sigues tú.», «Yoyos está atendiendo. Si escribes, se pausa.» | «O Yoyos está anotando o pedido. Se você escrever, você continua.», «O Yoyos está atendendo. Se você escrever, ele pausa.» |
| «Contesta desde el celular vinculado», «Los mensajes de este número se responden desde ese celular.» | «Responda pelo celular vinculado», «As mensagens deste número são respondidas por esse celular.» |
| «WhatsApp está desconectado», «Un administrador puede volver a conectarlo.», **Ir a WhatsApp** | «O WhatsApp está desconectado», «Um administrador pode conectá-lo de novo.», **Ir para WhatsApp** |
| «Este chat es de otro número», «Contesta desde el celular de ese número.» | «Esta conversa é de outro número», «Responda pelo celular desse número.» |
| «Pasaron más de 24 horas», «WhatsApp ya no permite escribirle desde Yoyos hasta que Carmen responda.», **Abrir WhatsApp** | «Passaram mais de 24 horas», «O WhatsApp não permite mais escrever pelo Yoyos até que Carmen responda.», **Abrir WhatsApp** |
| «Aún no te escribe», «WhatsApp permite contestar desde Yoyos cuando el cliente te escriba.», «Escríbele desde el celular.» | «Ainda não escreveu para você», «O WhatsApp permite responder pelo Yoyos quando o cliente escrever.», «Escreva pelo celular.» |
| «Sin pedidos», «Diego todavía no tiene un pedido.», **Nuevo pedido**, «Compras anteriores», **Ver más** | «Sem pedidos», «Diego ainda não tem um pedido.», **Novo pedido**, «Compras anteriores», **Ver mais** |
| «Por resolver», «1 por resolver», «Polo básico: falta talla», «… falta saber cuál» | «A resolver», «1 a resolver», «Polo básico: falta tamanho», «… falta saber qual» |
| «Mientras armabas este pedido, Yoyos creó el #1007 con lo que pidió el cliente.», **Ver pedido #1007**, **Guardar otro pedido** | «Enquanto você montava este pedido, o Yoyos criou o #1007 com o que o cliente pediu.», **Ver pedido #1007**, **Salvar outro pedido** |
| «No se pudo cargar el pedido.» | «Não foi possível carregar o pedido.» |
| **Enviar link**, «Enviando…», «Link enviado.» | **Enviar link**, «Enviando…», «Link enviado.» |
| «No se envió: …», «No se envió el link: …» | «Não enviada: …», «O link não foi enviado: …» |
| «… revisa tu conexión», «… no se pudo subir la foto», «… WhatsApp no lo aceptó», «… pasaron más de 24 horas», «… WhatsApp está desconectado» | «… verifique sua conexão», «… não foi possível subir a foto», «… o WhatsApp não aceitou», «… passaram mais de 24 horas», «… o WhatsApp está desconectado» |
| «… ya usaste los 1,000 mensajes gratis del mes. Agrega una tarjeta en Meta o contesta desde tu celular.» | «… você já usou as 1.000 mensagens grátis do mês. Adicione um cartão na Meta ou responda pelo celular.» |
| «Solo se ve en esta pestaña.», «No sabemos si se envió. Verificando…», **Comprobar de nuevo** | «Visível só nesta aba.», «Não sabemos se foi enviada. Verificando…», **Verificar de novo** |
| «Sin confirmar. Revisa en WhatsApp antes de escribirlo otra vez.», «Sin confirmar. Revisa el chat antes de enviarlo otra vez.», **Ver chat**, «Leído» | «Sem confirmação. Confira no WhatsApp antes de escrever de novo.», «Sem confirmação. Confira a conversa antes de enviar de novo.», **Ver conversa**, «Lida» |
| «Máximo 4,000 caracteres.», «Elige una foto JPG, PNG o WebP de hasta 10 MB.» | «Máximo de 4.000 caracteres.», «Escolha uma foto JPG, PNG ou WebP de até 10 MB.» |
| «Sin conexión. Los mensajes nuevos aparecerán cuando vuelva.» | «Sem conexão. As mensagens novas aparecerão quando ela voltar.» |
| «Quedan 120 mensajes gratis este mes. Desde tu celular no gastas.», «Queda 1 mensaje gratis…» | «Restam 120 mensagens grátis este mês. Pelo celular você não gasta.», «Resta 1 mensagem grátis…» |
| «Ya se usaron los 1,000 mensajes gratis del mes. Meta te cobra cada mensaje más; desde tu celular no.» | «As 1.000 mensagens grátis do mês já foram usadas. A Meta cobra cada mensagem a mais; pelo celular, não.» |
| «… Los siguientes solo salen si hay una tarjeta en Meta; desde tu celular no gastas.» | «… As próximas só saem se houver um cartão na Meta; pelo celular você não gasta.» |
| «Se usaron los 1,000 mensajes gratis y Yoyos dejó de enviar. Agrega una tarjeta en Meta o contesta desde tu celular.» | «As 1.000 mensagens grátis foram usadas e o Yoyos parou de enviar. Adicione um cartão na Meta ou responda pelo celular.» |
| «Mensajes enviados desde Yoyos este mes», «Este mes ya se enviaron 800 desde Yoyos.» | «Mensagens enviadas pelo Yoyos este mês», «Este mês já foram enviadas 800 pelo Yoyos.» |
| «Envió un audio. Escúchalo en WhatsApp.», «… un video. Míralo…», «… un sticker. Míralo…» | «Enviou um áudio. Ouça no WhatsApp.», «… um vídeo. Veja…», «… uma figurinha. Veja…» |
| «… un documento. Ábrelo…», «… una ubicación. Ábrela…», «… un contacto. Ábrelo…», «Envió un mensaje que no se ve aquí. Ábrelo en WhatsApp.» | «… um documento. Abra…», «… uma localização. Abra…», «… um contato. Abra…», «Enviou uma mensagem que não aparece aqui. Abra no WhatsApp.» |

## Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Does an order created with **Nuevo pedido** from the chat keep taking the buyer's messages? | Yes, it is an order of the chat, with every rule of one Yoyos created | Product reviewer, approved by the coordinator | Otherwise the next message opens a second order and a handover does not find the first | Only showing it in the panel |
| 2. What is shown when the buyer sends something that is neither text nor photo? | One line, unread, that renews the 24 hours. It covers everything that opens them, stickers and contacts included, not reactions. Yoyos's messages use the same 24 hours | Product reviewer, approved by the coordinator | The seller would believe nobody wrote, and the box would close while WhatsApp still accepts an answer | Dropping them, as today |
| 3. Does the chat say that Yoyos is attending or taking the order? | Yes, one line, only in that case | Product reviewer, approved by the coordinator | One «gracias» from the web stops Yoyos, and the seller has to know | The screens exactly as approved |
| 4. Does the seller see in the inbox how many free messages are left? | From 800 on, in one line, with its text at 1,000 and when sending stopped | Product reviewer, approved by the coordinator | Whoever spends them can go back to the phone in time | Only the existing notices; a part reserved for Yoyos, which is a second limit to explain |
| 5. Does the app's **Enviar enlace** also go through Meta? | No, only the web's | Product reviewer, approved by the coordinator | Installed apps do not change and the phone spends no messages | Also in the app |

**Departures the founder has to see:**

- **From the approved screens:** the line of Yoyos at work above the text box, the line of free messages in the list, and the block «Por resolver» in the panel, with **Nuevo pedido** inside when there is an order in progress. They appear only in their case; otherwise the screens are as approved.
- **From recorded decisions:** the savings mode says that the seller does not see the states of the order taking, nor the monthly count. Here the seller sees one line of each. Also, «orders created by hand never take messages» no longer covers those saved from a chat.
- **Chats of a number linked by QR:** that number may be a person's own, and its chats, with their history if the business has it, become visible to everyone who attends chats in the business.

**Decided unless objected:**

- A chat is read for the whole business when one person opens it, and the buyer does not see it as read because of that.
- On the first day everything received before is read.
- The screen does not say which person of the team wrote; Yoyos keeps it.
- One photo per message, up to 10 MB; text up to 4,000 characters and 1,000 with a photo.
- Enter sends on a computer and makes a new line on a phone.
- A message in doubt with WhatsApp has no **Reintentar**: the seller looks in WhatsApp first.
- A message that never reached Yoyos lives only in that tab, which warns before closing.
- At the monthly limit without a card, the inbox does not block: each **Enviar** tries, and says why it did not leave.
- The order link sent by the seller counts as the seller writing: it pauses Yoyos or takes the chat back.
- After 24 hours, **Enviar link** opens WhatsApp with the message written; with a review pending it takes one more click.
- The text passed to WhatsApp with **Abrir WhatsApp** leaves the box.
- The panel shows the newest order in progress, or else the last one, and «Compras anteriores» includes the customer's purchases from any origin, without cancelled ones.
- While the order on top is in progress, the panel offers **Enviar link** and not **Nuevo pedido**, as in the approved screens. The exception is a product waiting without an order, also when the one on top is paid, confirmed or from the catalog: then **Nuevo pedido** is in its block, so the purchase is made from the chat. With nothing waiting, the buyer's next complete request creates the order by itself, as today.
- «Nuevo pedido» returns to the chat after saving.
- A product that waits in the chat stops waiting when the seller saves it in an order made from that chat.
- New messages appear within 5 seconds.
- On a phone: list, chat and order are three steps, and between 768 and 1279 px the order opens over the chat.
- Assumption to verify in implementation: WhatsApp accepts 1,000 characters with a photo, and photos after Yoyos adapts them.
