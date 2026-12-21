# WhatsApp conversations on mobile: product definition

**Status:** definition ready to implement, approved by the review gate in round 2 on 2026-12-21 (question 1 decided by the gate, see [Questions decided by the review gate](#questions-decided-by-the-review-gate)). Redesign of the conversations list and the chat of the mobile app (`apps/mobile/src/features/whatsapp`), delivered in one release. The founder approved the mocks and rules on 2026-12-21 (`.impeccable/mocks/whatsapp-conversaciones/decisiones.md`, `resumen.png` without customer in light and dark, `resumen-pedidos.png` with customer and orders); this document completes what they leave undefined. Complements [whatsapp](../whatsapp.md), [message-to-order](../message-to-order.md), [order-review](../order-review.md) and [customers](../customers.md). Technical design: `docs/drafts/chats-whatsapp-movil-technical.md`.

## Problem and situation

A buyer writes «Me separas la talla M porfa» at 12:52 and the seller opens **WhatsApp → Conversaciones** in Yoyos to see what Yoyos did with it. Today every chat is called «…0228» (the last digits of an internal identifier), so the seller cannot tell Lucía from Rosa; the list is ordered by when messages reached the phone, so a history batch can push an old chat to the top; the chat shows the newest message at the top with «Recibido · 21/12/26 12:52» on each bubble, unlike any messaging app; and nothing says that this message created order #1048. To know whether the order exists, what it costs and whether it is paid, the seller leaves the chat, goes to **Ventas** and searches it by buyer, while the buyer waits for an answer.

## Goal

The seller recognizes each conversation by the customer's name or number, reads the chat as in WhatsApp, and from the chat sees and opens the order each message created or changed, and the chat's order in progress with its payment status and total.

Hypothesis: if it works, the seller opens orders from the chat instead of searching them in **Ventas**; it would show in the founder's own use and in sellers' feedback: the seller answers «¿ya está mi pedido?» from the chat without opening **Ventas**. No measurement is added in this version.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller answering a buyer from the phone, the buyer waiting | Know who wrote, what they asked, and what Yoyos did with the order | Mobile: **WhatsApp → Conversaciones** and the chat |
| Seller reviewing at night which chats left orders unpaid | See the chat's order in progress, its payment and total, and open it | Mobile: the chat's order strip |

Mobile only: the conversations and the WhatsApp session live only on the linked phone ([whatsapp](../whatsapp.md)); the web has no conversations screen. This is the device-capability exception of the guide, not a web gap.

## First-version scope

- **Conversations list:** contact shown by customer name, otherwise number, otherwise `@username`, otherwise the abbreviated identifier of today; with a name, the number (or the username) small beside it; preview of the latest message with «Tú:» for the seller's own and an image icon for images; time of the latest message; «Sin sincronizar»; ordered by the most recent message.
- **Chat:** header with the contact and, under a name, the number (or username); newest message at the bottom; incoming on the left, outgoing on the right; day separators; time inside each bubble.
- **Order marks:** under a buyer message that created or changed an order, «Creó el pedido #N» or «Cambió el pedido #N», opening that order.
- **Order strip:** at the top of the chat, the chat's order in progress: «Pedido #N», payment status and total, opening that order, until the order is completed or cancelled.
- Kept as they are today: the «Aviso» highlight and its search when a chat opens from a notice, the «Pregúntale al cliente:» box with **Copiar pregunta**, **Ver imagen**, «Sin sincronizar», **Cargar mensajes anteriores**, the light and dark themes.
- Without connection the list and the chat work from the phone, with the last known names and without marks or strip.
- Meeting points left for other features: composing or sending (the chat bottom stays free for a future input bar), unread counts (the row keeps room on the right of the preview, where «Sin sincronizar» sits), search (the list title stays as the header of a future search).

## Out of this version

- Composing or sending messages: when Yoyos sends through WhatsApp (the library is receive-only today).
- Search of conversations: when sellers report more chats than they can scroll.
- Unread counts and read marks: when the phone tracks what the seller opened.
- Avatars or profile photos: the library provides none.
- The web conversations screen: when conversations are available outside the phone.
- A link from the order detail back to its chat (today chat orders show the WhatsApp icon without a link): when sellers ask to jump from an order to the conversation, for example to answer the buyer after reviewing the order.
- Editing the delivery of an order opened from the chat inside **WhatsApp**: its delivery form still opens in **Ventas**, as it does for orders opened from stock movements. It is the one exception to criterion 33. When sellers report losing their place in **Ventas** after editing a delivery from a chat.
- Orders created manually (without the chat) as marks or strip: they are not tied to a chat.
- Marks for messages that only touched a «Por resolver» point without changing items: the point already shows in the order and the question box already shows in the chat.

## Flow

1. The seller taps **WhatsApp** in the tab bar and then **Ver conversaciones** (as today); the list opens with the most recent conversation first.
2. The seller sees «Lucía Paredes +51 987 000 114 · 12:52 · Me separas la talla M porfa» and taps it.
3. The chat opens at the bottom, on the newest message. If the chat has an order in progress, the strip «Pedido #1048 · Pago pendiente · S/ 124.00» shows under the header.
4. Under «Me separas esta en M porfa» the seller sees «Creó el pedido #1048», and under «Y agrégame la gorra negra», «Cambió el pedido #1048».
5. The seller taps the strip or a mark; the order detail of #1048 opens on top of the chat, with **WhatsApp** still the selected tab. Going back returns to the chat at the same position. The **Ventas** tab is left as the seller had it (its list, filters or open sale are not touched).
6. Going back from the chat returns to the list at the same scroll position.

Alternative paths:

- **Opened from a notice:** the chat scrolls to the notice's message and marks it «Aviso», as today; marks and strip load the same way.
- **Without connection:** steps 1–3 work from the phone, with the last known names; the chat shows no marks and no strip.
- **Message still being read by Yoyos:** its mark appears once Yoyos finishes reading it, without leaving the chat ([Rules](#rules)).
- **Older messages:** at the top of the chat, **Cargar mensajes anteriores** loads the previous page; their marks load with them.

## Screens

**Conversaciones** (WhatsApp → **Ver conversaciones**):

- Title «Conversaciones». One row per conversation, the whole row is the touch target (at least 48 dp).
- Row, first line: the contact (see [Contact label](#contact-label)) and, at the right, the time of the latest message. Second line: the preview and, at the right, «Sin sincronizar» when the chat has messages not yet sent to Yoyos.
- Screen reader: the row is one element read as contact, number or username, time, preview, unsynced: «Lucía Paredes, +51 987 000 114, 12:52, Me separas la talla M porfa, sin sincronizar»; an outgoing preview «Tú: Listo, te lo mando el jueves»; an image «Imagen: ¿La tienes en negro?». The number is read as written, grouped, never as one large figure.
- Preview: the latest message's text in one line, ending in «…» when it does not fit. An outgoing latest message starts with «Tú: ». An image shows an image icon followed by its caption, or «Imagen» without caption.
- Time: today «12:52»; yesterday «Ayer»; within the last 7 days the weekday («Sábado»); before, the day and month («10 dic»), with the year when it is another year («10 dic 2025»). The time comes from the latest dated message; only a conversation where every message lacks a date shows «Fecha desconocida».
- States: loading (spinner with «Conversaciones»); no conversations «Aún no hay conversaciones» with «Los mensajes que lleguen a tu WhatsApp vinculado aparecerán aquí.» (today's texts); read error «No se pudieron leer los mensajes.» with **Reintentar**. A business with 500 conversations scrolls them all; no pagination in the list (as today).
- The notice «Este chat ya no está en este teléfono» when a notice's chat is gone stays as today.
- The list updates in place when messages arrive or sync, without moving the scroll position the seller is at.

**Chat** (Conversaciones → a conversation):

- Header: back arrow, the contact on the first line and, under a name, the number (or the username) in smaller text. A contact without name shows its number with the username under it when it has one; with only a username, just «@carla.rios». Screen reader: the header is one heading read «Lucía Paredes, +51 987 000 114».
- Order strip under the header when there is an order in progress ([Order strip](#order-strip)).
- Messages from oldest (top) to newest (bottom); the chat opens at the bottom. Incoming bubbles on the left, outgoing on the right in the accent surface, each with its time «12:45» inside, bottom right. «Recibido» / «Enviado» are no longer printed; the screen reader still reads them with the time («Recibido, 12:45»).
- Day separators centered between messages: «Hoy», «Ayer», then «14 dic» (with the year when it is another year: «14 dic 2025»). Messages without a date sit at the end of the conversation in their arrival order under the separator «Fecha desconocida», each with «Fecha desconocida» instead of the time. Screen reader: a separator is read as a heading with its text expanded, «Hoy», «Ayer», «14 de diciembre», «14 de diciembre de 2025».
- Marks and strip while they load: nothing is shown in their place (no placeholder, no spinner); the messages show at once from the phone, and marks and strip appear when they arrive. Their arrival never moves the message the seller is reading: a chat opened at the bottom keeps the newest message visible at the bottom; a chat opened on a notice's message keeps that message where it was placed; a seller reading older messages keeps the message at the top of the screen in place. The added height goes above or below that message, never under the seller's eyes. The same holds for each later refresh.
- Under a buyer message: first its order mark when it has one, then its «Pregúntale al cliente:» boxes, as today.
- At the top, **Cargar mensajes anteriores** when there are older messages; loading older keeps the message the seller was reading in place.
- A new message arriving while the seller is at the bottom scrolls to show it; while the seller is reading older messages, the position stays and nothing jumps.
- States: loading (spinner with the contact as title); no messages «No hay mensajes en esta conversación.»; read error «No se pudieron leer los mensajes.» with **Reintentar**; notice states as today («Buscando el mensaje del aviso…», «No se pudo cargar el mensaje del aviso» with **Reintentar**, «Ese mensaje ya no está en este teléfono», «Este chat ya no está en este teléfono»).
- Back returns to the list with its position; coming back from an order detail returns to the chat at the same position and refreshes marks and strip.

### Contact label

| Case | List row | Chat header |
| --- | --- | --- |
| Customer with name and number | «Lucía Paredes» + small «+51 987 000 114» | «Lucía Paredes» / «+51 987 000 114» |
| Customer with name, no number, username | «Milagros Quispe» + small «@mili_store.aqp» | «Milagros Quispe» / «@mili_store.aqp» |
| Customer with name, no number, no username | «Milagros Quispe» | «Milagros Quispe» |
| No name, number and username | «+51 987 000 114» | «+51 987 000 114» / «@lucia.pt» |
| No name, number only | «+51 912 000 256» | «+51 912 000 256» |
| No name, no number, username | «@carla.rios» | «@carla.rios» |
| Nothing known | «…0228» (today's abbreviated identifier) | «…0228» |

- Long names: the name takes one line and ends in «…»; the number or username beside it is never cut. In the list, the time keeps its place at the right. The number is shown complete or not at all.
- Numbers use the same format as the order views, for every country: the dial code and the national part grouped in threes, «+51 987 000 114», «+55 119 876 543 21». The same contact looks the same in the chat and in the order opened from it. A number that format does not recognize is shown as received.

### Order mark

- A line under the buyer message, aligned with its bubble, with a bag icon, the text and a chevron: «Creó el pedido #1048 ›» or «Cambió el pedido #1048 ›». Tapping it opens that order's detail. Touch target at least 44 dp; screen reader: «Creó el pedido 1048, abrir pedido».
- The order number is never truncated.

### Order strip

- A full-width band under the header: «Pedido #1048» on the first line and the payment status under it on the left; the total «S/ 124.00» and a chevron on the right. Tapping anywhere opens the order's detail. Screen reader: «Pedido 1048, Pago pendiente, total S/ 124.00, abrir pedido».
- Payment status, same meaning as the order list: «Pago pendiente» (nothing confirmed), «Pago parcial · falta S/ 60.00», «Pagado».
- It stays fixed while the messages scroll.

## Rules

| Aspect | Behavior |
| --- | --- |
| Customer of a conversation | The customer the conversation's contact is linked to in Yoyos. Never found by comparing numbers: two contacts with the same number stay two contacts. |
| Name | The customer's current name. A customer without a name (the empty customer every WhatsApp contact starts with) shows as without name. When the seller corrects the name in **Clientes**, the next time the list or chat loads with connection shows the new one. |
| Number and username | The contact's number and username already on the phone ([whatsapp](../whatsapp.md#identities)). They are display data; the conversation is still identified by WhatsApp's identifier. |
| Last known name | The phone keeps the last name it received for each conversation and shows it without connection. It is replaced by the next one received; a customer whose name was removed stops showing it the next time it loads with connection. |
| List order | By the send time of each conversation's latest message, newest first. A message without a date never sets the row: the row shows the time of the latest dated message and takes its position from it; a conversation whose messages all lack a date shows «Fecha desconocida» and goes last. Two conversations with the same time keep the order in which they reached the phone. |
| Chat order | By send time, oldest at the top and newest at the bottom; messages without a date at the end in arrival order. Messages are also paged by send time: the chat opens with the page of the newest messages, and **Cargar mensajes anteriores** only adds older ones above, never a message newer than one already shown. Example: a history batch that reaches the phone after today's messages, with messages of 9 dic, never appears in the first page above «Hoy»; it shows when the seller loads older messages. |
| Days and times | In the phone's time, which for Peruvian businesses is the business time (America/Lima). «Hoy» and «Ayer» follow the phone's calendar day. |
| Which messages get a mark | Only buyer messages Yoyos read that created an order or changed the products of an order: «Creó el pedido #N» on the message that created it, «Cambió el pedido #N» on each message that added, removed or changed items. One order per message. Seller messages, manual orders and messages that only touched a «Por resolver» point get none. |
| Undone message | When the seller undoes what a message did (**Deshacer**), that message stops showing its mark: the change no longer exists. Example: «Y agrégame la gorra negra» loses «Cambió el pedido #1048» after **Deshacer**. |
| Mark after the order moved on | A mark stays while the order exists, whatever its state: «Creó el pedido #1042» still opens #1042 when it is completed or cancelled. |
| Order in progress | A chat order (created from this chat) that is neither completed nor cancelled, also when it is already paid and messages can no longer change it. |
| More than one order in progress | The strip shows only the most recently created one; the others are reached through their marks and **Ventas**. Example: #1042 paid and not delivered, #1048 created later: the strip shows #1048. |
| Strip contents | Current data of the order each time it loads: number, payment status and total. |
| When marks and strip refresh | On opening the chat, on returning to it (from an order, another tab or the background) and on each new message of the chat; while the chat stays open, a mark or a strip change appears at most 30 s after Yoyos records it (initial value, adjustable). |
| Without connection | Marks and strip are not shown, and nothing says they are missing. What was loaded while there was connection stays on screen until the seller leaves the chat; a failed refresh never removes what is shown. |
| Unsynced or unread messages | A message not yet sent to Yoyos, or still being read, has no mark yet; its mark appears with the next refresh after Yoyos records the change. |
| Existing data | Applies to all existing conversations and orders from the release: orders already created by messages show their marks. No conversion or transition (there are no production businesses with history to preserve). |

## When something fails

The redesign adds no action with effect: every new element reads and opens. Failures are reads.

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| Local read of the list or chat fails | «No se pudieron leer los mensajes.» | **Reintentar** |
| Names, marks or strip cannot be loaded (no connection, server error, expired session) | The list and chat with the last known names, without marks or strip; no error message | Nothing needed; they appear on the next refresh with connection |
| A refresh fails after marks were shown | The marks and strip already shown stay | — |
| A late answer from an earlier load arrives | It is ignored; only the answer to the current load updates the screen | — |
| Tapping a mark or the strip opens an order that cannot load | The order detail's own error state with **Reintentar** (existing) | Retry, or go back to the chat at the same position |
| The order of a mark was deleted or is no longer visible | The order detail's «not found» state (existing) | Go back |
| Older messages fail to load | «No se pudieron leer los mensajes.» with **Reintentar** (existing) | Retry; the messages already shown stay |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller signed in on the linked phone, same company as the link | The conversations of the link's company with customer names, numbers, usernames, marks and strip | Open chats, open orders from marks and strip, copy questions, view images | Send messages; see another company's conversations |
| Seller signed in with another company on the same phone | Nothing of the first company: names, marks and strip are read only for the session's company, as messages already are | Unlink, as today | See the other company's names or orders |
| Signed out | Nothing: the screens require a session | — | — |

- Customer names, numbers and usernames never leave the company: they are read only with the company's session and are never logged on the phone or in Yoyos.
- After signing out, the last known names stay on the phone in the same encrypted store as the messages, tied to their company, and are shown again only when a session of that company signs in. Risk closed: another company signing in on the same phone sees nothing. Deleting them at sign-out would not protect more, because the messages already stay ([whatsapp](../whatsapp.md#links-and-company-isolation)).

## Information that is kept

| Information | Whose | Kept | Until |
| --- | --- | --- | --- |
| Last known customer name per conversation | Company account | On the phone, encrypted, tied to its company | Until replaced by the next one received or the app is uninstalled; signing out and unlinking delete nothing local today |
| Number and username | Company account | On the phone, as today (PR #639) | As today |
| Marks and strip | Company account | Not kept: read with connection, shown while the chat is open | Leaving the chat |
| Scroll position of list and chat | Session on screen | In memory while navigating | Leaving the WhatsApp tab's stack |

The strip and marks always show the order's current data (number, payment status, total); nothing is copied into the conversation.

## Vocabulary

- **Conversation:** one individual WhatsApp chat with a buyer, as on the phone. Interface: «Conversaciones».
- **Contact label:** how a conversation is named: customer name, number, `@username`, or the abbreviated identifier.
- **Order mark:** the line under a buyer message saying which order it created or changed: «Creó el pedido #N», «Cambió el pedido #N».
- **Order in progress:** the chat's order that is neither completed nor cancelled. Different from the **open order** of [message-to-order](../message-to-order.md#open-order), which messages can still change: a paid order is no longer open but is still in progress.
- **Order strip:** the band under the chat header with the order in progress.

## Closed decisions

| Decision | Why |
| --- | --- |
| Contact by customer name, otherwise number, otherwise `@username`, otherwise today's abbreviated identifier | Founder, 2026-12-21: the seller recognizes the buyer by name, and with a number by number. |
| With a name, the number is always visible (beside it in the list, under it in the chat); without a number, the username | Founder, 2026-12-21: names repeat and the seller also knows buyers by number. |
| The customer comes from the contact's stored link to its customer, never from comparing numbers | Founder, 2026-12-21; numbers do not identify ([whatsapp](../whatsapp.md#decisions)). |
| List by most recent message; chat with the newest at the bottom, incoming left, outgoing right, day separators | Founder, 2026-12-21: same reading as WhatsApp. |
| «Creó el pedido #N» / «Cambió el pedido #N» under the message, opening the order, from what Yoyos recorded the message did | Founder, 2026-12-21. |
| The strip shows «Pedido #N», payment status and total until the order is completed or cancelled, also when paid | Founder, 2026-12-21: a paid order still has to be delivered. |
| Without connection the chat shows no marks and no strip | Founder, 2026-12-21: the chat must work offline; marks are an extra. |
| One release for list, chat, marks and strip | Founder task, 2026-12-21. |
| No sending, search, unread counts, avatars or web | Out of the task. |

## Acceptance criteria

1. Lucía's contact is linked to customer «Lucía Paredes» and has number +51987000114: the list row shows «Lucía Paredes» with «+51 987 000 114» beside it, and the chat header shows «Lucía Paredes» over «+51 987 000 114».
2. A contact linked to an empty customer, with number +51912000256 and no username: the row shows «+51 912 000 256» alone.
3. A contact with customer «Milagros Quispe», no number and username mili_store.aqp: the row shows «Milagros Quispe» with «@mili_store.aqp» beside it.
4. A contact with no name, no number and no username, identifier ending in 0228: the row and header show «…0228».
5. Customer «María Fernanda de los Ángeles Huamán Quispe» with number +51955000381 on a narrow screen: the name ends in «…», «+51 955 000 381» and the time are shown complete.
6. Another contact with the same number +51987000114 but not linked to Lucía's customer: it shows the number, never «Lucía Paredes».
7. Conversation A's latest message was sent at 12:52 today and arrived on the phone at 12:52; conversation B's latest message was sent on 9 dic and arrived from history at 13:00: A is above B, and B shows «9 dic».
8. The latest message of a conversation is the seller's «Listo, te lo mando el jueves» from yesterday: the row shows «Tú: Listo, te lo mando el jueves» and «Ayer».
9. A chat with messages yesterday at 18:04 and today at 12:45: it opens at the bottom showing the 12:45 message, with «Ayer» above the 18:04 message and «Hoy» above the 12:45 one; buyer bubbles are on the left, seller bubbles on the right.
10. «Me separas esta en M porfa» created order #1048 and «Y agrégame la gorra negra» changed it: the first shows «Creó el pedido #1048», the second «Cambió el pedido #1048»; tapping either opens the detail of #1048, and back returns to the chat at the same position.
11. The seller undoes what «Y agrégame la gorra negra» did and returns to the chat: that message no longer shows «Cambió el pedido #1048»; «Creó el pedido #1048» stays.
12. Order #1048 is active with nothing paid and a total of S/ 124.00: the strip shows «Pedido #1048», «Pago pendiente» and «S/ 124.00»; after a confirmed payment of S/ 64.00 and returning to the chat, «Pago parcial · falta S/ 60.00».
13. Order #1048 is fully paid and not delivered: the strip shows «Pagado». After it is delivered (completed), returning to the chat shows no strip, and «Creó el pedido #1048» still opens it.
14. Order #1048 is cancelled: no strip; its marks stay and open the cancelled order.
15. Order #1042 (paid, not delivered) and order #1048 (created later, nothing paid) are both in progress in Lucía's chat: the strip shows #1048; the mark under the message that created #1042 opens #1042.
16. A manual sale #1050 tied to Lucía's customer and created from **Ventas**: no mark and no strip for it in Lucía's chat.
17. The phone has no connection and the seller opens Lucía's chat, whose name was loaded yesterday: the list and header show «Lucía Paredes», the messages show, no marks, no strip and no error.
18. The chat is open with marks loaded and the connection drops; a new message arrives: the marks already shown stay.
19. With the chat open, the buyer sends «Separame la polera en M» and Yoyos creates order #1051 from it: within 30 seconds, without leaving the chat, the message shows «Creó el pedido #1051» and the strip shows #1051.
20. The seller signs out and a seller of another company signs in on the same phone: the conversations list shows none of the first company's conversations or names.
21. The seller signs out and signs in again with the same company without connection: the list shows the last known names.
22. A chat opened from a notice: it scrolls to the notice's message with «Aviso», the «Pregúntale al cliente:» box under it keeps **Copiar pregunta**, and marks and strip show as in any chat.
23. A conversation with a message not yet sent to Yoyos: the row shows «Sin sincronizar»; the message has no mark until Yoyos reads it.
24. The seller opens Lucía's chat with connection: the messages show at once, with the newest «Gracias!» at the bottom; when the strip «Pedido #1048» and the marks arrive, «Gracias!» is still visible at the bottom.
25. The seller opens a chat from a notice on «¿La tienes en negro?», which is placed on screen with «Aviso»; the strip and two marks above it arrive afterwards: «¿La tienes en negro?» stays at the same place on screen, still marked «Aviso».
26. The seller is reading messages from 14 dic, scrolled up, when a 30-second refresh adds «Cambió el pedido #1042» under a message above: the message at the top of the screen does not move.
27. The seller scrolls the list to «+51 961 000 605», opens it and goes back: the list is at the same position.
28. The seller taps **Cargar mensajes anteriores** while reading «Hola, buenas tardes»: the previous 30 messages appear above, «Hola, buenas tardes» stays in place, and «Quiero el polo a rayas en S» among them shows «Creó el pedido #1042».
29. The latest message of a conversation is an image without caption: the row shows the image icon and «Imagen»; with caption «¿La tienes en negro?», the icon and «¿La tienes en negro?».
30. A chat with a message sent on 14/12/2025 and others in 2026: its separator reads «14 dic 2025»; the 2026 ones «14 dic» without year.
31. A chat whose last message arrived without a date, after a dated message of 12:45 today: in the chat it sits last under «Fecha desconocida» with «Fecha desconocida» instead of the time; in the list the row shows «12:45» and keeps the position of 12:45.
32. From Lucía's strip «Pedido #1048 · Pago pendiente · S/ 124.00» the seller opens the order, registers a payment of S/ 124.00 and goes back: the chat shows «Pagado» in the strip at the same scroll position, with **WhatsApp** still the selected tab.
33. The seller had **Ventas** open on order #1001 and then opens #1048 from a chat mark: the detail of #1048 opens over the chat with **WhatsApp** selected; tapping **Ventas** shows #1001 as it was.
34. Lucía's contact has a Brazilian number +5511987654321: the chat shows «+55 119 876 543 21», the same text as the order detail opened from its mark.
35. With TalkBack, the row of Lucía is read in one stop «Lucía Paredes, +51 987 000 114, 12:52, Me separas la talla M porfa, sin sincronizar», and the separator «Ayer» is read as a heading.
36. Lucía's chat has 45 messages, 40 of today and 5 of 9 dic that reached the phone last, from a history batch: the chat opens with the newest messages of today at the bottom and no 9 dic message above «Hoy»; **Cargar mensajes anteriores** adds the older ones above, the 9 dic messages under their «9 dic» separator, without moving the message being read.

## Routine decisions

Accepted by the review gate on 2026-12-21 together with the rest of the document.


- Marks only on buyer messages that created an order or changed its items; messages that only touched a «Por resolver» point and manual orders get none.
- An undone message loses its mark; nothing says it was undone (the order's «Cambios por mensajes» keeps that).
- Marks stay on completed and cancelled orders and keep opening them.
- Strip payment status uses the order list's terms: «Pago pendiente», «Pago parcial · falta S/ 60.00», «Pagado» (no «Pago por revisar» in the strip).
- Last known customer name shown offline; kept encrypted on the phone tied to its company, also after sign-out, never shown to another company's session.
- Customer without a name shows as without customer (number, then username, then «…0228»).
- Long names end in «…»; the number, the username and the order number are never cut.
- List ordered by send time of the latest dated message (not arrival); only a conversation where every message lacks a date goes last, with «Fecha desconocida».
- List times: «12:52», «Ayer», weekday within 7 days, «10 dic», with year when another year; chat separators «Hoy», «Ayer», «14 dic».
- Outgoing latest message prefixed «Tú: »; images with an icon and caption or «Imagen».
- «Recibido» / «Enviado» are dropped from the bubble and kept for the screen reader.
- **Cargar mensajes anteriores** stays a button at the top of the chat (no automatic loading on scroll).
- While the chat is open, marks and strip catch up at most 30 s after Yoyos records a change (initial value, adjustable).
- Without connection nothing announces the missing marks or strip; a failed refresh keeps what is shown.
- Numbers use the order views' format for every country («+51 987 000 114», «+55 119 876 543 21»).
- Marks and strip have no placeholder while loading; their arrival never moves the message being read (bottom, notice's message or older message).
- The order detail opens over the chat with **WhatsApp** selected; **Ventas** is left untouched.
- A dateless message never sets the list row's time or position; the latest dated message does.
- Screen reader: list row read in one stop, header as one heading, separators as headings with the full date.

## Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded alternatives |
| --- | --- | --- | --- | --- |
| A chat can have two orders in progress at once (#1042 paid and not delivered, #1048 created later). Which does the strip show? | Only the most recently created order in progress (#1048). | Review gate (product reviewer), 2026-12-21 | It matches the approved mock (one strip line, the older order reached through its mark) and the other order stays reachable from its mark and from **Ventas**. | The most recent with «+1 pedido» opening a list of the chat's orders in progress (adds a sheet with its own states); one strip per order in progress, stacked (takes chat height for a case that is not the daily one). |
