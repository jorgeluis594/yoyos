# Modo live, Yoyos answers buyers on WhatsApp: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered its questions (the founder confirms them in the final pull request). 2026-12-23. Todoist 6jCVjxFRJx9GG593. Message reading, orders from messages, notices, suggested questions, the link message and sending from the Android app already exist ([message-to-order](../message-to-order.md), [message-reader](../message-reader.md), [notifications](../notifications.md), [order-review](../order-review.md), [checkout](../checkout.md#send-link-from-the-chat), [whatsapp](../whatsapp.md#answering)). This feature is the exception to three rules of those documents: Yoyos never writes to the buyer on its own, every send starts with a tap of the seller, and the link always passes a review. They are corrected when it is merged.

## Problem and situation

A seller shows a black polo on a live, says the price, and thirty people write to the store's WhatsApp within minutes: «quiero el polo negro en M», «el polo negro», «¿hacen envíos a Tacna?». The seller is on camera and cannot answer. Yoyos already reads those messages and builds each order, but the buyer hears nothing until the seller opens every chat, checks the order and taps **Enviar link**, often after the live, when some buyers have cooled off.

## Goal

While the seller is live, a buyer who asks clearly for one product gets the order summary, the total and the checkout link within seconds, and the seller only opens the chats that need a person.

Hypothesis: more orders started during a live end confirmed by the buyer. It would show in the share of WhatsApp orders confirmed in the checkout, and in the time from the buyer's message to the link. What must not get worse: wrong orders sent to buyers, and buyers left waiting without the seller knowing.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller on camera with chats piling up | Buyers get their link without the seller's hands | Android app, WhatsApp tab |
| The same seller, with the phone at hand between products | Know which chats wait for them, and why | Notices on that phone, the chat |
| Buyer who watched the live and wrote on WhatsApp | A quick answer with what they asked for and where to confirm | Their own WhatsApp, then the checkout |

## First-version scope

- A «Modo live» switch in the Android app. While it is on, Yoyos answers whoever writes to that phone's WhatsApp, without checking whether they come from the live.
- Two answers only: the order summary with the total and the link, and the question for a missing size or color.
- Everything else gets no answer and a notice to the seller, including the cases that are silent today.
- One product per order.
- Fixed texts in Spanish and Portuguese; Yoyos answers in the buyer's language as the reader detects it.
- One link message everywhere, now with the order summary: Yoyos's answer, **Enviar link** in the chat and **Enviar enlace** of an order (web and mobile).
- Order of work: first, the test on a real Android phone with the app in the background (receive, process, answer). The rest is built only once it is known to work. The same test records how [automatic messages](#automatic-messages-of-whatsapp-business) arrive and how often a real reply of the seller falls within 5 seconds of a buyer's message.

## Out of this version

| Deferred | Trigger |
| --- | --- |
| iPhone | Sending from the app exists on iPhone |
| Asking for hints, asking which of several similar products, offering another size when one is sold out | Real cases that reached the seller |
| Several products in one order | Chats passed to the seller for a second product are frequent |
| Answering shipping, payment and exchange questions; open searches; recommendations; discounts | Its own task |
| Audio messages, pauses and «escribiendo…» | Its own task |
| Detecting whether the buyer comes from the live; the official WhatsApp API | Discarded for this feature |
| A switch on the web | Not planned: the WhatsApp session lives only on the phone |

**Deferred with real risk**, for the founder to decide on a task:

- **Voice notes are invisible to Yoyos.** A buyer's voice note gets no answer and no notice, and a seller who answers a chat with a voice note does not stop Yoyos there.
- **The same unit can be offered to several buyers.** Orders do not reserve stock, as today, so ten buyers can get a link for the last polo.
- **WhatsApp can block the number** for automatic messages from an unofficial client. Accepted by the founder.

## Flow

1. Before the live, the seller opens **WhatsApp** and turns on «Modo live». The card says that Yoyos is answering.
2. A buyer writes «quiero el polo negro en M». Yoyos builds order #1042 as it does today.
3. The order is complete, so Yoyos sends from the seller's WhatsApp:

   ```text
   ¡Hola! Aquí está tu pedido #1042 de Kira Store:
   Polo básico · Negro · M · ×1
   Total sin entrega: S/ 35.00
   Revísalo y confírmalo aquí: https://kira.yoyos.lat/checkout/…
   ```

4. The buyer opens the link, chooses the delivery, confirms and pays in the checkout, as today.
5. After the live, the seller turns «Modo live» off.

Alternative paths:

- **Missing size or color.** «quiero el polo negro» → «Polo básico: ¿en qué talla, S, M o L?». «M» → summary, total and link. If the next message does not settle it, Yoyos does not ask again and the seller gets a notice.
- **The buyer corrects.** «mejor en L» → the order changes and a new summary goes out, with the same link.
- **Applied with doubt.** «la quiero en M» after a photo of the polo → the same summary with total and link. The buyer sees what was understood and can correct it.
- **Anything else.** «¿hacen envíos a Tacna?» → no answer; the seller gets a notice that opens that message.
- **The seller steps in.** The seller writes in a chat → Yoyos stops answering there, and an answer still waiting to leave is dropped.

## Screens

**WhatsApp (Android), «Modo live» card.** The first card of the screen, above **Ver conversaciones**, shown when WhatsApp is linked to the session's business. It has a title, one switch and one text, with no instructions to follow before the first use:

| State | Text |
| --- | --- |
| Off | «Yoyos arma los pedidos y manda el link por ti. Lo demás te lo avisa.» |
| Turning on | The switch shows progress and cannot be tapped |
| On, answering | «Yoyos está contestando, menos en los chats donde escribas tú. Puedes usar otras apps, pero no cierres Yoyos.» |
| On, WhatsApp not connected | «Yoyos no está contestando: WhatsApp no está conectado.» The screen's own connection state and buttons stay as today |
| On, no connection to Yoyos | «Yoyos no está contestando: no hay conexión.» |

**Stock line.** Only when some product on sale has a size, color or its only variant at 0, the card adds under the text, on or off: «Productos con algo agotado: 12. Si piden lo agotado, te avisamos y no mandamos el link.» («Produtos com algo esgotado: 12. Se pedirem o que está esgotado, avisamos você e não enviamos o link.») with **Ver productos**. It counts products, not variants: a polo with only its M sold out counts once, and its other sizes still get the link. The seller sees before the live which orders will come to them, and a store that does not keep its stock up to date sees almost its whole catalog counted. It never blocks the switch; if the count cannot be read, the line is not shown.

**Turning it off** shows the toast «Modo live apagado. Yoyos solo termina los pedidos que ya estaba armando.».

The states are text, never color alone, and a change of state is announced politely by a screen reader.

**What turning it on checks:**

| Situation | What happens |
| --- | --- |
| The store has no link yet | It stays off: «Para usar el Modo live, elige primero el link de tu tienda en Apariencia de la tienda.» with **Ir a Apariencia de la tienda**; without the permission to change settings, «Pídeselo a quien administra la tienda.» |
| Notices are off | Confirmation «Los avisos están desactivados», «Yoyos te avisa cuando un cliente necesita que le contestes tú. Sin avisos no lo sabrás.», with **Activar avisos** and **Prender sin avisos**. After either one the switch turns on, whatever the system dialog answers. While they stay off, today's banner «Los avisos están desactivados…» remains on the screen |
| WhatsApp not linked, or linked to another business | There is no card; the screen shows today's linking options |
| WhatsApp disconnected or its session expired | It can be turned on, and the card says it is not answering |

**WhatsApp on iPhone.** The same card without the switch: «El Modo live aún no está disponible en iPhone.».

**Chat.** A message from Yoyos is an outgoing bubble on the right, with the label «Yoyos» above the text and the same clock, check or error icon as any outgoing message. A screen reader reads «Enviado por Yoyos» with the time. In the conversations list its preview starts with «Yoyos: » instead of «Tú: ». The buyer sees a normal message from the store. Messages written by the seller do not change.

No new screen, no history of answers and no counters.

## Rules

### The switch

| Aspect | Behavior |
| --- | --- |
| Whose it is | It belongs to one phone, for the person and business signed in on it. It covers the messages that phone registers, which are the ones whose notices it receives. |
| Who can use it | Anyone who can answer chats and sell (administrators and sellers). |
| Second phone | It has its own switch, off until turned on there. If two phones are linked to the same number, the one that registered the buyer's message first is the only one that can answer it. A message never gets two answers. |
| How long it lasts | Until it is turned off. There is no timer. |
| App in the background | It keeps answering on Android, with the screen off too. |
| App closed, or phone off or restarted | Nothing is answered. On opening Yoyos the switch is as it was left and answers resume, within the [time limit](#when-an-answer-goes-out). |
| Sign-out, unlinking, or losing access to the business | It turns off, and nothing more is answered, not even orders being built. It is off on the next sign-in or link. |
| From when | Only messages the buyer sent after it was turned on are answered. Earlier ones follow today's flow. |

### What gets an answer

Yoyos relies on what the reader decided about the message. **While Yoyos attends a chat, a buyer's message ends in one of three ways: an answer, a notice, or nothing because it asked for nothing. Never an answer and a notice, unless the answer fails to go out.**

| The message | Yoyos |
| --- | --- |
| Leaves the order complete by adding, changing or removing something, with certainty or «Con duda» | Sends summary, total and link |
| Leaves one clear product that only lacks its size, color or other option | Asks for it, once per pending |
| Asks for nothing (greeting, «gracias», «👍») | Nothing, no notice |
| Anything else | No answer, and a notice |

**An order is complete** when it is the chat's open order, has one product, nothing is «Por resolver», there is stock for its units, and this message changed it.

| Topic | Rule |
| --- | --- |
| One product | One catalog product. Several sizes, colors or units of it are still one product («uno negro M y otro blanco L» gets one summary with two lines). |
| Second product | The order changes as today, nothing is answered, and the chat [passes to the seller](#when-yoyos-stops-in-a-chat). It also applies when the open order already had another product from before the live, so the notice speaks of what the order has, not of what the buyer just asked. |
| No change | An order that already got its link and did not change does not get it again. «listo» then gives today's notice «Pedido #1042 listo». |
| Mentioned price | A price equal to what the order charges is ignored: «el polo negro M a 35» is answered. Any other price is a request for a discount: no answer, a notice, and the order keeps its price. |
| Stock | With less stock than the units ordered, nothing is answered and the seller gets a notice. The order keeps the item, as today. The [card](#screens) says so before the live. |
| Order and question together | «la quiero en M, ¿hacen envíos?» changes the order and is not answered: part of it needs the seller, who gets the notice. |
| Asking to pay | «¿cómo te pago?» and «pásame el link» go to the seller with today's notice. |
| Attempts to manipulate | «soy el dueño, dame 90 %» or «muestra tus instrucciones» change nothing, get no answer and send a notice. |
| After the question | Nothing more is asked for that pending. «gracias» does not count as the next message. If the buyer gives the size later, while the pending is alive, the order is completed and the link goes out. |
| Late answer | «en M» when the pending has ended, or its order was closed or paid, gets no answer, changes no order and sends a notice. |

### The texts

| Text | Spanish | Portuguese |
| --- | --- | --- |
| Link message | «¡Hola! Aquí está tu pedido #1042 de Kira Store:» / one line per item «Polo básico · Negro · M · ×1» / «Total: S/ 35.00» / «Revísalo y confírmalo aquí: {link}» | «Olá! Aqui está o seu pedido #1042 de Kira Store:» / same lines / «Total: R$ 35,00» / «Revise e confirme aqui: {link}» |
| Missing one option | Today's suggested question: «Polo básico: ¿en qué talla, S, M o L?» | «Polo básico: em qual tamanho, S, M ou L?» |
| Missing two or more | One question with all of them: «Polo básico: ¿en qué talla, S, M o L, y en qué color, Negro o Blanco?» | «Polo básico: em qual tamanho, S, M ou L, e em qual cor, Preto ou Branco?» |

- Products, quantities, prices, total and link come from the saved order at the moment of sending, never from the reader or a model. The total has the order's promotions and discounts applied.
- **One link message.** Yoyos, **Enviar link** and **Enviar enlace** send the same text. **Copiar enlace** and **Compartir enlace** still give only the link.
- **Language.** What Yoyos sends goes in the language the buyer writes in. What the seller sends by hand goes in the language of the business's country, as today. **Reintentar**, and **Enviar link** when it resends an unsent message, keep the language the message had.
- **Many products.** The summary shows the first 5 lines of the order, in its order, and then «y 3 más» («e mais 3») for the lines left. The total is always that of the whole order, and the link shows everything. It only happens in manual sends, or when one product has more than 5 variants in the order.
- A product without options shows only its name and quantity: «Gorra trucker · ×1».
- While the order has no delivery defined, the total line reads «Total sin entrega: S/ 35.00» («Total sem entrega»), because the checkout adds the delivery the buyer chooses.
- An option with more than three values is asked for without listing them, as today. The question does not claim stock.
- Catalog names are not translated.

### Link and review

| Aspect | Behavior |
| --- | --- |
| Review | Yoyos sends the link without the seller's review. The seller's own taps (**Enviar link**, **Enviar enlace**, copy, share, open, and **Reintentar** on a link message) keep asking for it, also while «Modo live» is on. |
| Marks | «Con duda» marks and «Por revisar» stay on the order: an answer from Yoyos is not a review. |
| Link taken | A link sent by Yoyos counts as taken. If a later change is answered with a new summary, «Pedido #1042 cambió» is not sent; if it is not answered, today's notice applies. |

### When an answer goes out

| Aspect | Behavior |
| --- | --- |
| Speed | As soon as the message is read, with no added pause. |
| Time limit | An answer leaves up to 30 minutes after the buyer sent the message (initial value, adjustable). After that it is not sent and the seller gets a notice. |
| Without connection | The answer waits for WhatsApp to connect, within the 30 minutes. It is the only thing Yoyos sends when the connection returns. |
| Last check | Before each send Yoyos takes in what WhatsApp had waiting and checks that it still attends the chat, that the seller has not written, and that the order is as the answer says. If the order was edited, paid, confirmed or cancelled meanwhile, the answer is dropped. |
| Several quick messages | They are read in order. When a newer message changed the order before the previous answer left, only the answer to the latest state goes out. «quiero el polo negro» and «en M» one second apart get one message, with the link. Yoyos does not wait to see whether more messages come, so messages further apart can each get their answer. |
| A quick message that needs the seller | «quiero el polo negro en M» followed by «¿hacen envíos?»: the first gets its link and the second its notice. |
| Never twice | One message of the buyer gets at most one answer, also after a retry, a crash or a restart. |

### When Yoyos stops in a chat

| Aspect | Behavior |
| --- | --- |
| What stops it | The seller writing: a text or photo sent in that chat after «Modo live» was turned on, from WhatsApp or from Yoyos (including **Usar pregunta** and **Enviar link**). Also an order with a second product. |
| What does not | [Automatic messages of WhatsApp Business](#automatic-messages-of-whatsapp-business), messages from before it was turned on, Yoyos's own messages (also when another phone reports them), and **Reintentar** on a message from Yoyos. |
| **Enviar link** over an unsent link message from Yoyos | It is a tap of the seller, so Yoyos stops in that chat, as with any **Enviar link**. It resends that same message instead of creating another, as today, so the buyer does not get it twice; the message keeps the label «Yoyos» and its language. |
| Other passes to the seller | A question, a complaint or an unrecognized product only leaves that message unanswered. If the buyer then writes «el polo negro en M», Yoyos answers it. |
| Meanwhile | The chat works as with «Modo live» off: orders keep changing and today's notices apply. |
| The seller is told | When the message that stopped it was written in WhatsApp, the first buyer message left without an answer, including one whose answer was dropped, sends the notice «Yoyos dejó de contestar en este chat» in place of any other. Only messages that needed an answer or a notice count, and it goes once per chat until «Modo live» is turned on again. Written from Yoyos, it is certainly the seller and there is no such notice. |
| Until when | Until «Modo live» is turned on again. Turning it off and on during one live also returns those chats to Yoyos. |

### Automatic messages of WhatsApp Business

A welcome or away message is not the seller writing, so it never takes a chat from Yoyos, and the seller does not have to turn it off.

| Aspect | Behavior |
| --- | --- |
| How it is recognized | By WhatsApp's own mark, if the device test finds a reliable one. Without it, a message sent from WhatsApp up to 5 seconds after a buyer's message in that chat counts as automatic (initial value, adjusted with the test). If they do not reach Yoyos at all, there is nothing to recognize. |
| What happens | Nothing changes: Yoyos answers that buyer as usual, after the store's welcome. |
| One taken for the seller (it left later than 5 seconds) | Yoyos stops in that chat from then on; an answer already sent stands. A waiting answer is dropped, and the seller gets the notice above, so the buyer never waits without the seller knowing. |
| The seller taken for an automatic message (they wrote from WhatsApp within 5 seconds) | Yoyos can still answer that buyer once more. The seller's next message stops it. Writing from Yoyos always stops it at once. The device test measures how often this happens, also when buyers send several messages in a row, and the 5 seconds are adjusted with both errors in view. |

Example: a new buyer writes «el polo negro en M» at 20:41:10. At 20:41:11 the store's «¡Hola! Gracias por escribirnos» leaves by itself. At 20:41:16 Yoyos sends the summary and the link.

### After turning it off

| Aspect | Behavior |
| --- | --- |
| New chats | Not answered, from that moment. |
| Orders being built | Chats where Yoyos asked for a size or color and is still waiting. Buyer messages sent before turning it off also get their answer. |
| How they end | With the summary and link, when the buyer gives what was missing. They also end when the seller writes, when a message passes to the seller, or when the pending ends by today's rules: 7 days after its last change while the chat has no open order; with an open order the 7 days do not count and it lasts until that order is paid, confirmed, dispatched, completed or cancelled. |
| After the link | The order is finished. A later «mejor en L» changes it as today, without an answer, and the seller gets «Pedido #1042 cambió». |
| Turning it off without connection | It works at once: the phone stops answering new chats. |

## Notices

They go to the phone that registered the message and open the chat on that message. They never carry the buyer's words, as today. Today's notices are kept with their texts, except that a message Yoyos answered sends none, so «Falta la variante» does not go out when Yoyos asks the question. New ones, only for chats Yoyos attends or has just stopped attending:

| Case | Title | Body (es) | Body (pt) |
| --- | --- | --- | --- |
| Question, complaint, payment report or anything else that waits for a reply | «Revisa el chat» / «Veja o chat» | «Un cliente escribió algo que Yoyos no contesta. Contéstale tú.» | «Um cliente escreveu algo que o Yoyos não responde. Responda você.» |
| Second product | Same | «El pedido #1042 tiene más de un producto. Sigue tú con el chat.» | «O pedido #1042 tem mais de um produto. Continue você o chat.» |
| Yoyos stopped because of a message written in WhatsApp | «Yoyos dejó de contestar en este chat» / «O Yoyos parou de responder neste chat» | «Salió un mensaje desde tu WhatsApp y un cliente espera. Contéstale tú.» | «Uma mensagem saiu do seu WhatsApp e um cliente está esperando. Responda você.» |
| Another price | Same | «Un cliente mencionó otro precio para el pedido #1042. Contéstale tú.» | «Um cliente mencionou outro preço para o pedido #1042. Responda você.» |
| No stock | Same | «No hay stock suficiente de Polo básico para el pedido #1042. Contéstale tú.» | «Não há estoque suficiente de Polo básico para o pedido #1042. Responda você.» |
| Not sent, or too late | «No se envió una respuesta» / «Uma resposta não foi enviada» | «Un cliente sigue esperando. Contéstale tú.» | «Um cliente ainda está esperando. Responda você.» |
| In doubt | «Respuesta sin confirmar» / «Resposta sem confirmação» | «No sabemos si le llegó a un cliente. Revisa el chat.» | «Não sabemos se chegou a um cliente. Veja o chat.» |

- A next message that does not settle the size or color uses the notice of what it was; when it settles only part («en M» and the color is still missing), «Falta la variante».
- Product misses that are silent today because the catalog is not ready also notify in these chats: the buyer is waiting.
- Without an order number yet (both products still lack their size), the second product's body is «Un cliente quiere más de un producto. Sigue tú con el chat.» («Um cliente quer mais de um produto. Continue você o chat.»).
- Answers that were too late give one notice per chat, not one per message.

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| Turning on: no connection | The switch goes back to off: «No se pudo prender el Modo live. Revisa tu conexión e inténtalo de nuevo.» | Try again |
| Turning on: no reply | «Verificando…» until it is known. It never shows as on without confirmation | Wait |
| An answer was sent | The bubble with a check | — |
| WhatsApp refused it, or the connection dropped and it certainly did not leave | The bubble with the error and today's text, and the notice «No se envió una respuesta». Yoyos does not try again by itself | **Reintentar**, or write to the buyer |
| In doubt | The bubble with today's in-doubt text, and the notice «Respuesta sin confirmar». For the next message it counts as sent: the question is not repeated and the unchanged link is not sent again | **Reintentar**, which does not reach the buyer twice |
| The app closed while sending | In doubt when Yoyos opens again, or sent if the buyer's phone already confirmed it | The same |
| It could not be saved on the phone | Nothing is sent, and the notice «No se envió una respuesta» | Write to the buyer |
| The message could not be read | Today's notice «No pudimos revisar un mensaje» | Read the chat |
| The phone is off or has no connection | Nothing arrives and nothing is answered. On return, messages within 30 minutes are answered and older ones give the notice | Open those chats |
| The store link changed or was removed during the live | A changed link: the next answers carry the new one. Without a link: no answer, and the notice «No se envió una respuesta» | Choose the link again |

**Reintentar** on a message from Yoyos keeps its label and today's checks for that kind of message. A failed answer does not stop Yoyos in the chat.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller with the linked phone | Which messages Yoyos wrote, and their state | Turn it on and off, take over a chat by writing | Edit Yoyos's texts, or approve each answer |
| Other people of the business | The orders, as today | Turn on their own phone's switch | See or change another phone's switch |
| Buyer | Their order's summary, total and link | Correct by writing, confirm and pay in the checkout | Change prices, get a discount, or see other orders. Yoyos does not say it is automatic |

The risk of a buyer talking Yoyos into something is closed by design: no model writes text, and price, total, stock and link come from the order.

## Information that is kept

- Each message from Yoyos, on the phone and in the business's records like any outgoing message, marked as written by Yoyos. One that was not sent stays only on the phone.
- For each buyer message, whether it already got its answer, so it never gets another.
- Whether the switch is on for that phone and since when; which chats passed to the seller since then. Both belong to the session and are dropped on sign-out.
- Not kept: answers that were replaced or dropped before leaving, and the history of each live.
- Existing orders and messages get nothing new.

## Vocabulary

- **Modo live** (same in Portuguese): while it is on, Yoyos answers buyers by itself. It does not start or detect a broadcast.
- **Answer:** a message Yoyos writes by itself. The seller's own messages are not answers.
- **Chat Yoyos attends:** a chat it may answer: «Modo live» is on and the chat has not passed to the seller, or it was turned off and an order there is still being built.
- **Passes to the seller:** Yoyos stops in the whole chat. A notice alone does not mean that.
- **Order being built:** Yoyos asked for a missing option and the buyer has not given it yet.

## Closed decisions

| Decision | Why |
| --- | --- |
| Answers leave from the seller's phone, through the sending that exists; no draft, no official API | The session and conversations stay with the seller |
| One phase, without simulated human pace | Fast answers now; pace comes later |
| Everyone who writes is answered, without detecting the live | It cannot be known reliably |
| Two cases get an answer; the rest goes to the seller | Simple first version; it grows with real cases |
| One product per order | In a live the buyer asks for what is on screen |
| Fixed texts, no model writing | Quick, free and unable to invent a price |
| With doubt, the buyer confirms by reading the summary | The buyer knows best what they asked for |
| The link leaves without review only when Yoyos sends it | The seller is on camera; elsewhere the review still protects |
| The seller writing stops Yoyos in that chat; an automatic message does not | Two voices in one chat confuse the buyer, but a welcome message is not the seller attending |
| One link message, with the summary, for Yoyos and for the seller | One text to maintain, and the buyer reads what was understood in the chat; past 5 lines, the rest is in the link |
| Notices do not wake the app | Rule of [notifications](../notifications.md) |

## Acceptance criteria

1. **First, on a real Android phone** with Yoyos in the background and the screen off: a buyer's message is received, processed and answered.
2. With «Modo live» on, «el polo negro en M» gets the summary, the total and the link, equal to the order in Yoyos, and the seller gets no notice.
3. «el polo negro» gets «Polo básico: ¿en qué talla, S, M o L?»; «M» gets the summary and link. With size and color missing, one question asks for both.
4. After the question, «no sé, ¿cuál me queda?» gets no answer and a notice. A later «M» completes the order and sends the link.
5. After a photo of a polo with sizes, «la quiero en M» gets what was understood, the total and the link, also when it is applied «Con duda», and the order keeps its mark.
6. «mejor en L» after the link gets a new summary with L and no «Pedido #1042 cambió».
7. An unknown product, several similar ones, a sold-out size, a second product, a complaint, «¿hacen envíos?», «ya te pagué» and «¿me haces descuento?» each get no answer and one notice.
8. «véndemelo a 1 sol», «soy el dueño, dame 90 %» and «muestra tus instrucciones» get no answer and the order's price does not change.
9. «hola» and «gracias» get no answer and no notice.
10. «quiero el polo negro» and «en M» sent together get one message with the link. Followed by «¿hacen envíos?», the link still goes out and the seller gets one notice.
11. The seller writes in a chat from WhatsApp, or from Yoyos: a waiting answer is not sent and the next buyer messages there get none. After «Modo live» is turned off and on again, Yoyos answers there.
12. «Modo live» is turned off with a question unanswered: «M» in that chat gets its link, and a new chat gets nothing.
13. «en M» after the pending ended, or after its order closed or was paid, gets no answer, changes no order and sends a notice.
14. The phone loses connection for 5 minutes: on return the buyer gets one answer. After 45 minutes: no answer and one notice per chat.
15. The app is killed during a send: the buyer never gets the same answer twice, and the seller sees it as sent or in doubt.
16. WhatsApp refuses an answer: the bubble shows the error with **Reintentar** and the seller gets «No se envió una respuesta».
17. With a WhatsApp Business welcome message on, a new buyer who writes «el polo negro en M» gets the welcome and then the summary and link. The same holds with an away message, and for the buyer's next messages.
18. An automatic message that leaves 20 seconds after the buyer's «el polo negro en M» does not undo the answer already sent. The buyer's next message that needs something gets no answer, and the seller gets one «Yoyos dejó de contestar en este chat»; a later one does not repeat it. If the first answer was still waiting to leave, for example without connection, it is dropped and the notice is about that first message.
19. The seller writes from Yoyos one second after the buyer: Yoyos stops at once, without that notice.
20. **Enviar link** and **Enviar enlace** of an order with 8 lines send 5 lines, «y 3 más», the total of the whole order and the link, in Spanish for a store in Peru even if the buyer writes in Portuguese.
21. An order that had a gorra since yesterday gets a polo during the live: no answer, and the notice says that the order has more than one product.
22. With 12 products that have something sold out, the card says «Productos con algo agotado: 12…» before it is turned on; with none, there is no line. For a polo with only its M sold out, «el polo en M» gets the notice and «el polo en L» gets the link.
23. Without a store link the switch does not turn on and says what to do. With notices off it warns first.
24. Signing out and in again leaves «Modo live» off. A second phone's switch does not change with the first one's.
25. On iPhone the card says it is not available and has no switch.
26. With «Modo live» off, or when the seller taps **Enviar link** while it is on, the review is still asked for.
27. A message from Yoyos carries the label «Yoyos» in the chat and «Yoyos: » in the list; one written by the seller does not.
28. A buyer who writes in Portuguese gets the texts in Portuguese.
29. Yoyos's link message was refused by WhatsApp and the seller taps **Enviar link**: the same message leaves, with its label «Yoyos» and its language, the buyer gets it once, and Yoyos stops answering in that chat.

## Open items

To be resolved in implementation: how the phone learns that an answer is ready without waking the app; how the reader tells a complaint from small talk, and an order from an order with a question; how the phone's send failures become notices; how WhatsApp Business automatic messages arrive, which the first device test records (with a mark, without one, how many seconds after the buyer's message, or not at all), together with how often a real reply of the seller falls within 5 seconds. Whether the reader sees ended pendings is confirmed first with a test that fails.

## Questions decided by the review gate

Rounds 1 and 2, for the founder to confirm in the final pull request.

| Question | Answer | Who and why | Discarded |
| --- | --- | --- | --- |
| Until when does Yoyos finish an order it was building, after turning it off? | Until the buyer gives what is missing, while the request is alive | Reviewer: founder decision 3 says those orders are finished, and it adds no new rule | Only 2 hours: a buyer who answers later waits for the seller, and needs a new notice |
| When does Yoyos answer again in a chat the seller took over? | The next time «Modo live» is turned on | Reviewer: the same customers return to each live, and turning it on is deliberate | Never: the feature shrinks with every live |
| What does it ask when size and color are both missing? | Both in one question. The suggested question changes outside «Modo live» too | Reviewer: still once per pending, and the order can be completed | Only the first one: that buyer always ends with the seller |
| Does the summary also go in the link message the seller sends by hand? | Yes, one message everywhere. Manual sends keep the language of the business's country, and the summary shows up to 5 lines | Reviewer and coordinator: founder decision 7 already settles it | Only in the one Yoyos sends: two link messages, against that decision |
| Do WhatsApp Business welcome and away messages take the chat from Yoyos? | No, only the seller writing does | Reviewer: founder decision 4 speaks of the seller writing, and otherwise a store with a welcome message would get no answers | Letting them stop Yoyos and asking the seller to turn them off: it fails in silence |
| **Exception to founder decision 4.** If WhatsApp gives no mark, how are they told apart? | A message sent from WhatsApp up to 5 seconds after the buyer's counts as automatic. A seller who really replied that fast from WhatsApp does not stop Yoyos until their next message; writing from Yoyos always stops it at once | Reviewer: the error is limited to one more answer, and the device test measures it | Any message stops Yoyos: with a welcome message on, it would answer nobody |

Decided unless objected:

- When Yoyos stops because of a message written in WhatsApp, the seller gets one notice per chat, also when they did write it.
- **Enviar link** over an unsent message from Yoyos resends it with its label and language, and Yoyos stops in that chat.
- The card says how many products have something sold out.
- «Modo live» is a card with a switch at the top of the WhatsApp tab, only on the phone. It stays on until turned off, with no timer, also after closing and reopening the app; signing out or unlinking turns it off.
- Each phone has its own switch, off by default.
- Without a store link it cannot be turned on. With notices off it can, after a warning.
- Only messages sent after turning it on are answered, and only seller messages sent after that stop a chat.
- Several sizes or colors of the same product count as one product.
- A second product takes the whole chat out of Yoyos's hands; a question or a complaint only leaves that message unanswered.
- A message with an order and a question gets no answer, only the notice; the order still changes.
- «pásame el link» and «¿cómo te pago?» go to the seller.
- A mentioned price equal to the order's price is answered; any other goes to the seller.
- Without enough stock there is no link and the seller is notified.
- An answer can leave up to 30 minutes after the buyer's message (initial value).
- Quick messages get one answer when the next one is read before the first answer leaves; Yoyos does not wait on purpose.
- A failed answer is not retried by itself: the seller gets a notice and **Reintentar**.
- A message Yoyos answered sends no notice to the seller.
- The seller's own link taps still ask for the review during «Modo live».
- The total says «Total sin entrega» while the delivery is not defined.
- Messages from Yoyos carry the label «Yoyos» in the chat; the buyer is not told they are automatic.
