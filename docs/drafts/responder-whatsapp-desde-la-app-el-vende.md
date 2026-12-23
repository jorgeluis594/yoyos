# Answering WhatsApp from the app: product definition

**Status:** definition ready to implement; Android in this delivery and iPhone in a second one (founder). The mobile chat exists and only receives ([WhatsApp](../whatsapp.md)); the payment-link message exists ([Checkout · Send link](../checkout.md#send-link)). Todoist task `6jFWvXV8WrQ7rPHV`. 23/12/2026.

## Problem and situation

Carla writes «¿lo tienes en M?» at 8 pm. The seller sees it in the Yoyos chat, with the order strip and the question Yoyos suggests, but cannot answer there: they copy the question, leave for WhatsApp, look for Carla among thirty chats, paste and send. To charge, they open the order, tap **Enviar enlace**, land in WhatsApp and tap send again. With several buyers waiting, each answer costs two app changes and a search, and some chats go unanswered.

## Goal

The seller answers a buyer and sends the order's payment link from the Yoyos chat, and the message leaves from their own WhatsApp. Hypothesis: sellers stop leaving the app to answer; it would show in the share of outgoing messages of linked chats that were sent from Yoyos.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller with a buyer waiting in the chat | Answer without leaving or searching for the chat again | Mobile chat |
| Seller whose buyer has not said the size or color | Send the suggested question, adjusted to their own words | Mobile chat |
| Seller with an order ready to charge | Send its link with one tap | Mobile chat |
| Buyer | Receive a normal WhatsApp message from the store's number, once | Their WhatsApp |

Mobile only, on Android in this delivery ([iPhone](#iphone)): the WhatsApp session lives on the linked phone. The web has no conversations screen.

## First-version scope

1. Text messages, written by the seller, to individual chats that already exist in Yoyos.
2. A visible state per message (sending, sent, failed) and **Reintentar**.
3. The suggested question placed in the text box.
4. **Enviar link** for the chat's order.
5. A clear notice in the chat when WhatsApp is not linked or not connected.

**Proof on a real phone, before building the rest.** The sender is the connected Android phone with the Yoyos business number. The only recipient is a chat the founder names; nothing is sent to any other chat. It answers three things:

1. A text sent from the app reaches the buyer.
2. The same message sent again with the same identity, after the first one arrived, is accepted by WhatsApp and the buyer still sees one message. The whole «never twice» promise rests on this. If the buyer sees two, work stops and what to offer for a message in doubt is defined again.
3. Whether the buyer's phone reliably signals that it received the message. If it does, it is used as evidence ([Message in doubt](#message-in-doubt)); if not, that evidence is left out and nothing else changes.

**Meeting point with Modo live** (`6jCVjxFRJx9GG593`): it reuses this send, its states and its «never twice» rule, and adds its own author mark. Nothing of the bot is built here.

## Out of this version

| Deferred | What unblocks it |
| --- | --- |
| Answering from iPhone | The second delivery, which first updates the iPhone module ([iPhone](#iphone)) |
| Photos, audio, documents | A definition of sending media |
| Writing to a new number | A need to start conversations from Yoyos |
| Answering from the notification; quoting a message; «entregado» and «leído» | Sellers asking for it after using this version |
| Automatic answers | Modo live |
| Answering from the web | A way to send that does not take the session off the phone |
| Deleting a failed message | Sellers asking for it; meanwhile it stays in the chat and is sent only if they tap **Reintentar** |
| **Enviar enlace** of the order detail sending through Yoyos | It keeps opening WhatsApp, on web and mobile |

**Accepted risks**

- The library is not official and WhatsApp may block the number. Nothing is sent in bulk or automatically.
- A failed message stays in the chat with **Reintentar**. A seller who already answered from WhatsApp and later taps it sends that answer a second time, as a different message. It takes a deliberate tap, and the message shows its text and that it failed.

## Flow

**Answer.** The seller opens the chat, writes in the box and taps **Enviar**. The box empties and the message appears at the bottom as sending. When WhatsApp accepts it, it shows as sent.

**Suggested question.** Under the buyer's message, **Usar pregunta** puts the question in the box and opens the keyboard. The seller edits it if they want and taps **Enviar**.

**Send the link.** With an order in progress, the seller taps **Enviar link** in the order strip. With nothing to review, the message with the link goes out at once. With something to review, the order review opens over the chat; **Confirmar revisión** saves it and sends the link. The box is never touched.

**It fails.** The message stays in the chat with its reason and **Reintentar**. Retrying moves it to the end of the chat, with the new time. Nothing is resent alone.

## Screens

### Chat

**Text box:** fixed at the bottom, placeholder «Escribe un mensaje», with **Enviar**.

- It grows up to five lines (initial value, adjustable) and then scrolls inside.
- It appears whenever the chat shows messages, not while the chat loads, fails to load or is empty.
- **Enviar** is disabled while the box is empty or has only spaces.
- Up to 4000 characters (initial value, adjustable, well under what Yoyos accepts). A longer text stays whole in the box, **Enviar** is disabled and «El mensaje es muy largo. Máximo 4000 caracteres.» shows above it.
- The keyboard never covers the box or the latest messages. Opening it while the seller is at the bottom keeps the latest message visible; while reading older messages, the position is kept.
- Sending or retrying brings the chat to its last message.
- Text not sent is kept for each chat while the app stays open, also when going to the order, to the list or to another chat. It is lost when the app closes or the seller signs out.

**Message sent from Yoyos:** the same bubble as any outgoing message, with its state beside the time:

| State | What the seller sees | Screen reader |
| --- | --- | --- |
| Sending | Clock icon | «Enviando» |
| Sent | One check | «Enviado, 12:45» |
| Failed | Error icon and, under the bubble, the reason and **Reintentar** | The reason, as an alert |

The check is also shown on outgoing messages written in WhatsApp: WhatsApp accepted them too, so all outgoing messages read the same.

**Reasons under a failed message:**

| What happened | Text |
| --- | --- |
| There was no connection with WhatsApp | «No se envió: WhatsApp no está conectado.» |
| WhatsApp refused it | «No se envió: WhatsApp no aceptó el mensaje.» |
| It left, but no answer arrived | «No pudimos confirmar si se envió. Si reintentas, no le llegará dos veces.» |

**Connection notice:** a band above the box. The chat stays readable in every case. «Blocked» means that **Enviar**, **Enviar link** and **Reintentar** are disabled and what was written stays in the box.

| Situation | Text and action | Sending |
| --- | --- | --- |
| Connecting or reconnecting | «Conectando con WhatsApp…» | Allowed; a message sent now fails at once and can be retried |
| Disconnected | «WhatsApp está desconectado.» and **Reintentar conexión** | Same |
| Session expired | «La sesión de WhatsApp venció.» and **Volver a vincular**, to the link screen | Blocked |
| Not linked, or linked to another company | «Vincula WhatsApp en este teléfono para responder.» and **Ir a WhatsApp**, to the link screen | Blocked |
| The chat belongs to a WhatsApp number other than the linked one | «Este chat es de otro número de WhatsApp. Vincula ese número para responder aquí.» | Blocked |

The linked number is the one WhatsApp reports on connecting, not the one learned from the first message received. Linking the same number again lets the seller answer its chats at once. Until the number is known, Yoyos treats WhatsApp as connecting, so nothing leaves from the wrong number.

**Suggested question box:** «Pregúntale al cliente:» stays and its button becomes **Usar pregunta** (accessible name «Usar pregunta sobre Polo básico»).

- Empty box: the question is placed in it.
- Box with text: the question is added on a new line below; nothing is erased.
- The box already contains that question: it is not added again; the box only gets the focus.
- In the order detail and the order review the button is still **Copiar pregunta**: there is no text box there.
- When the box disappears follows today's rules; sending the question does not close it.

**Enviar link:** a button on its own row under the order's line, inside the strip. The number, payment status, total and chevron keep the space they have today, also on a narrow phone or with large text, and a tap meant to open the order does not send. It appears when the strip shows an order and refers to that order. Without an order it does not appear.

| Moment | What the seller sees |
| --- | --- |
| Tapped | The button is disabled and shows progress until its message is sent or fails |
| Sent | «Link enviado» for 3 seconds (initial value, adjustable), then **Enviar link** again |
| Something to review | The order review, with «Antes de enviar el enlace» |
| The review changed the total, or a message arrived meanwhile | The review's existing texts, under the strip, until the seller leaves the chat |
| The store has no link | «Para compartir este pedido, elige primero el link de tu tienda en Apariencia de la tienda.» with **Ir a Apariencia de la tienda**; a Vendedor reads «Pídeselo a quien administra la tienda.» instead of the button |
| The order was cancelled meanwhile | «El pedido #1042 está cancelado.» and the strip updates |
| The order could not be read | «No se pudo obtener el enlace. Inténtalo de nuevo.» No message is created |
| The message could not be saved on the phone | «No se pudo guardar el mensaje. Inténtalo de nuevo.» No message is created and the box is not touched |

These notices go under the strip and are replaced by the next tap. When the tap was **Reintentar** on a link message, they go under that message instead: its order may not be the one on the strip, or there may be no strip.

### Conversations list

An outgoing message sent from Yoyos moves its chat and shows «Tú: …» as today. If the latest message failed, the preview has the error icon and says only what is known: «No se envió: …» when it certainly did not leave, «Sin confirmar: …» when it is in doubt. A sending or failed message never counts as «Sin sincronizar».

### Accessibility

- The connection band, «Link enviado» and the notices of **Enviar link** are announced politely; failures and rejections, as alerts.
- **Enviar link** reads «Enviar link del pedido 1042» and, while it works, as busy. Each **Reintentar** reads the start of its message.
- Blocked buttons stay focusable as disabled, with the band's text as their reason.
- Touch targets are at least 44 pt. States are never told by color alone, and their icons and texts have the contrast of the design system.

### Portuguese

Every text has its Brazilian Portuguese version: **Usar pregunta** is «Usar pergunta», **Enviar link** is «Enviar link», «Link enviado» is «Link enviado».

## Rules

| Aspect | Behavior |
| --- | --- |
| Who starts a send | Always the seller, with **Enviar**, **Reintentar** or **Enviar link**. Nothing is sent alone, not even when the connection returns. |
| Where it leaves from | The linked phone, with the seller's WhatsApp. Yoyos's server never sends it and never holds the session or its keys. |
| To whom | Only the individual chat on screen. Groups, statuses and any other kind of message stay closed in the library. |
| Never twice | One tap creates one message. A double tap, a retry or an app crash never makes the buyer receive it twice. |
| Retrying | Resends the same message, with the same identity: the chat never shows two bubbles for it and, if an earlier attempt had arrived, the buyer sees nothing new. |
| Time and position | Those of its last attempt. Retrying moves the message to the end of the chat, under today's day separator, and moves its chat up in the list. Once sent, it keeps the time WhatsApp gave when accepting it. Example: failed at 10:00 and sent at 18:00, it shows 18:00, after everything said meanwhile. |
| What the order reader sees | Only sent messages, once, with the time the chat shows. |
| Two equal texts | «Hola» written and sent twice by the seller is two messages. |
| Text | Sent as written, without the blank space at its start and end. Links are tappable, without a preview card. |
| Several in a row | They leave in the order they were sent; one failing does not stop the next. |
| Time limit | Without an answer from WhatsApp in 30 seconds (initial value, adjustable), the message is in doubt. |
| Effect on the order | None. It is context for the reader, like any outgoing message, and never changes the order. |
| Yoyos unreachable, WhatsApp connected | Text still goes out; the message is registered in Yoyos later, as today. |

### Message in doubt

A message is in doubt when it left and WhatsApp's answer never arrived, or when the app closed while sending it. It is shown as failed, with «No pudimos confirmar si se envió…». WhatsApp does not return to this phone what this phone sent, so Yoyos does not wait for that.

| Aspect | Behavior |
| --- | --- |
| What settles it | WhatsApp accepting its retry. Also, if the real-phone proof shows it is reliable, the signal that the buyer's phone received it: the message becomes sent, never «entregado», and keeps the time of its last attempt. |
| Without evidence | It stays in doubt, with **Reintentar**. Nothing is assumed and nothing is resent alone. |
| A retry that fails | It stays in doubt, also when that retry certainly did not leave: an earlier attempt may have arrived. |
| History and order reader | They do not have it until it is sent. |
| A link in doubt | Counts as taken: if the buyer has it, the seller must learn that the order changed. If it never arrived, the cost is one «Pedido #N cambió» too many. |

Accepted: a message that arrived at 10:00 and is settled by a retry at 18:00 shows 18:00.

### Link message

| Aspect | Behavior |
| --- | --- |
| Text | The existing one, in the language of the business's country: «¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: {enlace}». |
| Order | The one on the strip: in progress and, with two, the most recent. |
| Conditions | Today's: not cancelled, with a store link and with the review done when it is due. A paid order in progress also keeps its link, as in the order detail. |
| Buyer's number | Not needed: the message goes to the open chat, so the button also works when Yoyos does not know the number. |
| Current data | The conditions are checked at each tap, and also on **Reintentar** of a link message. |
| Text of a retry that certainly never left | The one the order has now, with its current link, in the same bubble. |
| Text of a retry in doubt | The same text and identity as before: the buyer may already have it. |
| In doubt, and its link no longer opens the order because the store changed its link | **Reintentar** sends nothing and says under the message «El link de este mensaje ya no funciona. Envía el link actual desde el pedido #1042.» The message stays in doubt, and **Enviar link** creates a new message with the current link. |
| Failed link message of the same order | **Enviar link** retries that one instead of creating another, however old it is, except one in doubt whose link no longer works; like any retry, it moves to the end of the chat with the new time. |
| Sending it again later | Allowed once the previous one was sent: it is a new message. |
| Link taken | Counted when WhatsApp accepts the message or when it is in doubt, and it arms «Pedido #N cambió» as today. A message that certainly did not leave does not count. |
| Yoyos unreachable at that moment, or the app closed right after | The taken link is recorded as soon as Yoyos can be reached, also after reopening the app. Accepted: a change Yoyos reads before that sends no notice. |

## States

| State | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Sending | The attempt is under way | **Enviar**, **Enviar link** or **Reintentar** | Wait |
| Sent | WhatsApp has it. It does not mean delivered or read | WhatsApp's answer, or the evidence that settles a message in doubt | Nothing; final |
| Failed | It did not leave, or it is in doubt. One state with two texts | No connection or refusal; in doubt, 30 seconds without an answer or the app closed midway | **Reintentar** |

Transitions: sending → sent; sending → failed; failed → sending (**Reintentar**); failed → sent (only in doubt, by the buyer's phone signal). Messages from before this feature have no state of their own and read as sent.

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| Success | The check | Go on |
| Not sent: no connection | Failed, «WhatsApp no está conectado» | Retry when connected |
| Known rejection by WhatsApp | Failed, «WhatsApp no aceptó el mensaje» | Retry |
| In doubt: no answer, or the app closed while sending | Failed, «No pudimos confirmar si se envió…» | Retry; the buyer never gets it twice |
| The message cannot be saved on the phone | «No se pudo guardar el mensaje. Inténtalo de nuevo.» and nothing is sent. **Enviar**: the text returns to the box. **Enviar link**: no message is created. **Reintentar**: the message stays failed as it was | Try again |
| The review fails or is in doubt | The review's existing texts; no link is sent | As in the review |
| Leaves the chat while sending | The send goes on; the state is there on return | — |

A message in doubt does not block writing others.

## iPhone

**Founder decision:** Android goes in this delivery. iPhone goes in a second delivery that first updates its WhatsApp module, because that module does not deliver messages to the current app and there are no chats to answer. The task's criterion of testing on a real iPhone stays **unmet in this delivery** and belongs to the second one.

- **Until then,** the iPhone chat has neither box nor **Enviar link**, shows «Responder desde Yoyos aún no está disponible en iPhone. Contesta desde WhatsApp.», and the question keeps **Copiar pregunta**.
- **In the second delivery,** this same definition applies. WhatsApp works there only while Yoyos is open: on leaving, the connection closes, and on return it reconnects by itself with «Conectando con WhatsApp…». A message caught midway is in doubt.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Person who can attend chats (`chats.attend`: Administrador and Vendedor) | The chats of their company on the linked phone | Answer, retry, use the question, send the link | Send from another company's WhatsApp |
| Buyer | A normal message from the store's number | Answer | Know it was sent from Yoyos |

The company and the person come from the session. No new permission: sending is attending chats.

## Information that is kept

- **In Yoyos, once sent:** the message in the chat's history as outgoing, marked as sent from Yoyos, with who sent it. The mark is not shown in the bubble; it serves to measure use and to tell it apart from the bot later.
- **Only on the phone:** messages sending or failed, and a taken link not yet recorded in Yoyos. They survive closing the app and stay with their company's chats.
- **Not kept:** text in the box once the app closes.
- The text, the number and the link are never written to logs.
- Installed app versions keep receiving and registering messages as today.

## Closed decisions

| Decision | Why |
| --- | --- |
| Android first; iPhone in a second delivery that first updates its module (founder) | The iPhone module does not receive messages with the current app |
| The library sends text to an individual chat and nothing else | The seller needs to answer; the rest adds risk to the number |
| No official API; it leaves from the phone | The session and conversations stay in the seller's custody |
| The seller always taps | Automatic sending belongs to Modo live |
| A message without connection fails; it is not queued | A late answer can arrive when it no longer applies |
| A message in doubt is shown as failed with its own text, not as sent | «Sent» only with evidence that WhatsApp has it |
| A retried message takes the time and place of the retry | That is when the buyer reads it, and the chat, the list and the reader go by send time |
| A link in doubt counts as taken | A notice too many costs less than missing a change |
| The link does not go through the text box | It must not erase what the seller was writing, and it is one tap |

## Documents that stop being true

Corrected in the change that builds this: [whatsapp](../whatsapp.md) (receive-only decision, conversations out of scope, **Copiar pregunta**), [checkout](../checkout.md#send-link) («Yoyos never sends messages»), [order-review](../order-review.md) («Yoyos never writes to the buyer», when the link counts as taken), [message-to-order](../message-to-order.md) (suggested question), [access](../access.md) (what `chats.attend` covers), the library's [architecture](../whatsapp-go-library-architecture.md) and [README](../../apps/mobile/modules/whatsapp/README.md), and the test that forbids sending.

The landing also promises it, in the FAQ and in the copy of its text in the structured-data fixture (`landing/src/lib/json-ld.fixture.json`): the FAQ «¿Me pueden bloquear el número de WhatsApp?» says Yoyos «solo lee los mensajes que te llegan: no envía mensajes». It becomes: «Yoyos se conecta a tu WhatsApp como un dispositivo vinculado, igual que WhatsApp Web. Lee los mensajes que te llegan y envía solo los que tú escribes o confirmas con un toque: no hace envíos masivos ni escribe en grupos.» The rest of the answer stays.

## Acceptance criteria

In this delivery they are met on Android.

1. On a real phone, the seller sends «Sí, tenemos en M» from the chat: the buyer receives it once, and it appears once in Yoyos and once in the seller's WhatsApp.
2. On a real phone, a message that already arrived is sent again with the same identity: the buyer still sees one.
3. Without connection, the message becomes failed with «No se envió: WhatsApp no está conectado.»; when the connection returns nothing is sent alone; **Reintentar** delivers it once.
4. The app is closed while a message is sending: on reopening it says «No pudimos confirmar si se envió…», not «sending». **Reintentar** leaves it sent, in one bubble, and the buyer has it once.
5. A message in doubt is retried without connection: it still says «No pudimos confirmar…», not «No se envió».
6. A message fails at 10:00, the buyer writes at 12:00 and the seller retries at 18:00: it shows 18:00 below the buyer's message, its chat goes up in the list, and the order reader finds it after the 12:00 message.
7. In the list, a latest message without connection reads «No se envió: …» and one in doubt «Sin confirmar: …».
8. Two quick taps on **Enviar** or **Reintentar** send one message.
9. With «Hola Carla» in the box, **Usar pregunta** leaves «Hola Carla» and the question below; the seller edits it and sends it. A second tap does not repeat the question.
10. With order #1042 and nothing to review, two quick taps on **Enviar link** send one message with the link of #1042, and the box keeps its text. A minute later, another tap sends it again.
11. The link of #1042 failed yesterday: **Enviar link** sends that same message, which appears at the end of the chat with today's time, and there is no second bubble.
12. The store changed its link after the link of #1042 failed. If it certainly did not leave, retrying sends the current link in the same bubble. If it is in doubt, **Reintentar** sends nothing and says so under the message, and **Enviar link** sends a new message with the current link.
13. **Reintentar** on the link of a cancelled order sends nothing and says «El pedido #1042 está cancelado.» under that message, also when the strip shows another order or there is no strip.
14. With something to review, **Enviar link** opens the review; closing it sends nothing; confirming it sends the link once.
15. Without a store link, the chat says what is missing. Without an order in progress, there is no button.
16. The link certainly did not leave: a change to the order does not send «Pedido #1042 cambió». The link was sent or is in doubt: the first change sends it.
17. WhatsApp accepts the link while Yoyos is unreachable: once Yoyos is reachable the link is recorded as taken, and the next change sends the notice.
18. With WhatsApp unlinked, disconnected or expired, the chat shows its text and what to do, and what was written is not lost.
19. A chat of number A with number B linked: the chat says so, and **Enviar**, **Enviar link** and **Reintentar** are blocked. After linking A again, the seller can answer once connected, before any new message arrives.
20. A pasted text of 5000 characters stays whole in the box and cannot be sent until it is shortened.
21. With the keyboard open, the box and the latest message are visible.
22. On a narrow phone with large text and «Pago parcial · falta S/ 60.00», the order number is whole and **Enviar link** has its own row.
23. A message sent from Yoyos does not change the chat's order.
24. A Vendedor can answer and send the link. A phone linked by another company cannot send.
25. An installed earlier version keeps receiving and registering messages.

**Unmet in this delivery, for the second one:** on a real iPhone, a message sent from Yoyos reaches the buyer once and appears once in Yoyos and in the seller's WhatsApp, and the keyboard covers neither the box nor the latest messages.

## Questions decided by the review gate

| Question | Answer | Who decided | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Does answering from iPhone go in this delivery? | Android now; iPhone in a second delivery that first updates its module | Founder, 23/12/2026; the reviewer recommended the same | The iPhone module does not receive messages with the current app, so there is no chat to answer, and waiting for it would hold back Android sellers | Both in this delivery: it meets the task as written, but adds updating the whole iPhone module and makes Android wait |
| Where does a failed condition of **Reintentar** on a link message show? | Under that message | Suggested by the reviewer, accepted by the coordinator | Its order may not be the one on the strip | Under the strip: it reads as being about another order, or has nowhere to show |
| What does a retried link message send if the order's link changed? | The current text if it certainly never left; the same text if in doubt, and nothing if that link no longer works | Suggested by the reviewer, accepted by the coordinator | The buyer must not get a dead link shown as sent, and a message in doubt must keep its identity to never arrive twice | Always the original text: it can send a dead link. Always the current text: a message in doubt would no longer be the same message |

## Routine decisions confirmed by the review gate

- A message in doubt is shown as failed, with a text saying so; there is no fourth state.
- Retrying resends the same message and moves it to the end of the chat with the new time.
- A failed message cannot be deleted or edited; the risk of retrying it after answering from WhatsApp is accepted.
- While WhatsApp is connecting, a message fails at once and can be retried; it does not wait.
- A link in doubt counts as taken.
- Messages have up to 4000 characters.
- In the chat, **Copiar pregunta** is now called **Usar pregunta**; with text in the box, the question is added below.
- The chat button is **Enviar link**, as the task names it, on its own row in the strip; the order detail keeps **Enviar enlace**, which still opens WhatsApp.
- **Enviar link** also shows for a paid order in progress and for a buyer without a known number.
- **Enviar link** retries a failed link message of the same order instead of creating another.
- Unsent text is kept while the app is open and lost when it closes.
- «Sent from Yoyos» is kept but not shown in the bubble.
- The landing FAQ that says Yoyos sends no messages is corrected with this change.
