# Automatic replies

Yoyos writes to the buyer on WhatsApp in one of two modes the business chooses: **«Atiende solo»** answers the buyer by itself, up to the checkout link, and **«Solo toma el pedido»** stays quiet until the seller hands the chat over, then takes the order ([Order taking](#order-taking)). Reason: each wait for a busy seller is a moment in which the buyer goes to another store.

Messages leave only through Meta's [official WhatsApp connection](whatsapp.md#official-connection). The sections from [Flow](#flow) to [Pause](#pause) describe «Atiende solo»; whatever is not building the order and selling goes to the seller.

This is the exception to two general rules: that only the seller sends messages ([whatsapp](whatsapp.md#decisions)) and that the seller reviews the order before its link goes out ([order-review](order-review.md)). It applies only with a connected number and a mode other than «Apagado».

Sources of truth:

- Core feature: `apps/core/src/features/automatic-replies/`. Order taking: `domain/taking/` (plan of a taking, delivery choice), `application/taking/` and `presentation/taking-texts.ts`. Plan of a reply (pure): `domain/plan-reply.ts`; check of the AI's text: `domain/check-draft.ts`; pause, last look and sending: `application/advance-chat-replies.ts`; queue policy: `application/policy.ts`; sending port: `application/reply-sender.ts`; fixed texts: `presentation/reply-texts.ts`.
- What the reader tells, and the seller notices: `apps/core/src/features/orders/` (`domain/reply-facts.ts`, `domain/notice-decision.ts`, `domain/seller-notice.ts`).
- Mobile: `apps/mobile/src/features/whatsapp/` (replies in the chat) and `features/automatic-replies/` (setting). Web setting: `apps/core/app/routes/automatic-replies.tsx`.
- Contract: [`shared/contracts/automatic-replies.ts`](../shared/contracts/automatic-replies.ts). Tables: `AutomaticReplySettings`, `ReplyTurn`, `BuyerReply` in `apps/core/prisma/schema.prisma`.

## Vocabulary

- **Reply:** the message Yoyos writes to the buyer by itself. Interface: «Respuestas automáticas»; in the chat, «Yoyos».
- **Turn:** what Yoyos keeps of a buyer message read with the setting on, until it is answered or left to the seller.
- **Pause:** the time Yoyos stays quiet in a chat after the seller writes there. Interface: «Pausa si escribes en el chat».
- **Fixed text:** the one core builds without AI, when the AI's does not serve.
- **Suggested question:** the text the seller sends ([message-to-order](message-to-order.md#suggested-questions)). It is not a reply.

## Decisions

| Decision | Reason |
| --- | --- |
| Only the official WhatsApp connection sends. Sending through the seller's phone is rejected | An automatic send from the seller's phone puts the number at risk |
| The feature `automatic_replies` (off by default) opens only «Atiende solo»; «Solo toma el pedido» is every business's option until it chooses another | Yoyos chooses who tries the mode that answers by itself; taking an order costs nothing until the seller asks for it |
| Without the connection neither mode can be chosen, from any screen or request | A switch that seems on while buyers get nothing would make the seller trust it and lose sales |
| The link goes out without the seller's review, also with «Con duda» changes | The buyer sees and confirms the order in the checkout; waiting for the seller loses the sale |
| The seller's manual link keeps its review | There the seller is already in the order |
| The AI writes the message and core checks it | Natural text that follows the conversation in any language, without a wrong price. Fixed sentences with the AI writing only greeting and closing were rejected: they sound like a template |
| Core writes the total, not the AI | A real amount in the wrong place is a wrong price |
| No other variant or product is offered, and no discount, date, delivery or reserved stock is promised | Yoyos confirms only what the buyer asked and what is saved |
| A question is asked once | Insisting on someone who already answered is what a machine does; the seller unblocks it |
| Stock is looked at for the whole order, and again before sending | The link charges the whole order |
| The message does not say that Yoyos wrote it | The buyer talks with the store |
| The reader's new facts are asked only with the setting on | Nothing changes, in behavior or cost, for anyone else |
| The doubt always falls on telling the seller | A wrong reply costs more than a late one |

## Setting

**«Respuestas automáticas»** is an entry in the web side menu and a row in the app's **Configuración**, for every business and for whoever has `settings.manage` ([Access](access.md#business-features)). It is one choice among «Apagado», «Solo toma el pedido» and, only with the feature `automatic_replies`, «Atiende solo». With «Solo toma el pedido» it shows «Palabra clave», with «Atiende solo» «Pausa si escribes en el chat», with «Apagado» neither.

| Saved | Feature `automatic_replies` | In force |
| --- | --- | --- |
| Nothing | With or without | «Solo toma el pedido», with the default keyword and pause |
| «Apagado» or «Solo toma el pedido» | With or without | As saved |
| «Atiende solo» | With | «Atiende solo» |
| «Atiende solo» | Without | «Solo toma el pedido»; with the feature again, «Atiende solo» |

«Atiende solo» is the only thing that depends on the feature; the server rejects choosing it without it. The keyword is one word of 3 to 30 letters or numbers («Escribe una palabra.», «Usa una sola palabra, de 3 a 30 letras o números.»). While none is saved, both «asistente» and «assistente» hand a chat over, whatever the language of the interface.

The number's free messages of the month show whenever it is connected ([Monthly count](#monthly-count)).

| Aspect | Behavior |
| --- | --- |
| Choice | It applies when touched. A mode answers or takes orders with messages that reach core from then on, never earlier ones. Another choice stops at once whatever has not left, closings included, and «Apagado» can always be chosen |
| Pause | 30 minutes at the start, a whole number from 1 minute to 24 hours, one for the business, saved with **Guardar** also without a connection. A change applies to the chats already paused. Out of range: «Elige entre 1 minuto y 24 horas.», with what was typed intact. Leaving with it unsaved asks «¿Descartar los cambios?» |
| Concurrent saves | The choice and the pause are saved separately and the last save wins. Reason: neither change carries the other's value, so there is no conflict to resolve |
| Failures | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», with the typed pause kept; an unknown result shows «No sabemos si se guardó. Verificando…» and blocks the controls until the state is read; a load error shows «No se pudo cargar.» with **Reintentar** |

| State of an option | Text under its name |
| --- | --- |
| Without a connected number that can send | «Aún no disponible», disabled |
| «Atiende solo» on a store without link | «Elige primero el link de tu tienda», with **Ir a Apariencia de la tienda** |
| The option in use, with the number disconnected | «WhatsApp desconectado» |

The setting is kept when the feature is removed. Deleting the business deletes its setting, takings and replies.

**Before «Atiende solo» or order taking is given to a business,** besides the official connection: how the greeting and away messages of WhatsApp Business arrive must be checked with real messages (they would count as written by the seller), the store must keep its stock counts in Yoyos, and reading the seller's handover phrase with real AI must be evaluated.

## Flow

```text
buyer message ─▶ reader ─▶ one transaction: order, pendings, outcome, turn
                              ▼ after commit, one job per chat
                           answer?
                            ├─ no: seller notice, or silence
                            ├─ paused: wait for the end of the pause ─▶ answer once, with the current order
                            └─ yes: data ─▶ AI text ─▶ check (fixed text if it fails) ─▶ save ─▶ last look ─▶ send
```

| Sender | Message |
| --- | --- |
| Buyer | «Hola, quiero el polo básico negro» |
| Yoyos | «¡Hola! ¿En qué talla quieres el Polo básico negro? Hay S, M y L.» |
| Buyer | «en M» |
| Yoyos | «Listo, 1 Polo básico negro en M. Total: S/ 35.00. Revísalo y confírmalo aquí: https://kira.yoyos.lat/checkout/…» |

Individual chats only, texts and photos, exactly what the reader reads; never [history](whatsapp.md#history) nor what the reader skips. Text replies only, one at most per buyer message. Only a buyer's message, or the end of a pause, produces one: what the seller resolves or edits in Yoyos writes nothing.

WhatsApp is received only while the app is open on the seller's phone ([whatsapp](whatsapp.md#decisions)), so Yoyos answers a message when it reaches core. A late one is answered if the seller did not answer it meanwhile and it is under 24 hours old.

## What the reader tells

With the setting on, the reader tells five facts more within the same readings, with no extra model call. With the feature or the setting off, the reader and the photo search receive exactly the same instructions and data as without this feature. Order decisions never change: products, pendings, marks and outcomes follow [message-to-order](message-to-order.md), and the first four facts only decide the reply and the notices.

| Fact | When the reader cannot tell |
| --- | --- |
| Whether a message with an order request also carries something for the seller (a question, a payment report, another sales matter) | Taken as yes: the order reply goes out and the seller is notified |
| Whether the message carries a complaint | Taken as yes: no reply, and the seller is notified |
| Whether a message that asks nothing of the order, and is not a greeting, thanks, question or payment report, waits for something from the seller | Taken as yes: the seller is notified |
| Whether a photo that is not a product is a payment screenshot (asked only of receipts, memes, documents, maps and chat captures) | The seller is notified with the general text, which states no payment |
| Which position of Yoyos' last numbered list the buyer chooses («el 2») | Nothing is chosen, and the seller is notified |

- The chosen position names that product, only while its pending waits and nobody wrote after the list. «Quiero 2» is a quantity. If the words could also be a listed product's name, nothing is chosen.
- A photo matching several products whose caption the reader does not read gets no reply and today's notice. Reason: its facts are unknown, and reading the caption would cost one more AI call per photo. A photo without caption has nothing to tell and is answered.
- A failure to read whether replies are on, or missing or invalid facts, never stops the order: it is saved as usual and that message gets no reply.
- When it is decided: when the message starts being read. A message read with the setting off is never answered later.

A message where the reader sees [that the buyer has their order](message-to-order.md#reception-the-buyer-has-the-order), delivered or in doubt, gets no reply for that; with nothing else to answer its turn closes without one. One whose meaning could not be told and whose delivery doubt was raised stays unresolved, so no reply that covers it gives the complete order or its link. A voucher photo is the seller's and is never answered.

## What it answers

Only about what the new message changed.

| Situation after the message | Reply | Link |
| --- | --- | --- |
| The order changed, is complete and has stock for all its products, also with «Con duda» changes | What was added, changed or removed, and the order's total | Yes |
| A product lacks one or more options | Asks for what is missing, whatever the store calls it, with the values that have stock | No |
| The variant asked does not exist | Says exactly what does not exist, the value or the combination, and offers no other | No |
| Two to four similar products | Asks which one, with a numbered list | No |
| Several of these | One message with what was added and what is missing. At most one numbered list; a second doubtful product goes to the seller | No |
| Anything else about the sale | None; the seller gets a notice | No |
| Greeting, thanks, not about sales | None, and no notice | No |

- **Open** follows the business's [order closing](message-to-order.md#open-order): under «Al despachar» a product added after paying is answered as a change to that order.
- **Complete** means open, with at least one product and nothing pending in the chat, an unrecognized product included. A link never goes out missing something the buyer asked for.
- **Values offered** are those of variants on sale that fit what is already known and have stock for the units asked, in the open order's warehouse or the main branch's. All missing options are asked at once when every combination has stock; otherwise one by one, in the store's order. Up to 20 values per option (adjustable); above that it only asks. Reason: a value is never offered that would then be refused.
- **What does not exist** is said only as far as it is true: a value no variant on sale has («Polo básico no viene en XL»), or only the combination («Polo básico no viene en esta combinación: Blanco · M»). A value of an option the product does not have goes to the seller. Saying it sends no notice, although the seller could have saved that sale; the product stays «Por resolver» in the order. Asking again for it goes to the seller.
- **Asked once.** A partial answer brings a new question for what still lacks. An answer that does not clarify gets no second question and notifies the seller; while a question of Yoyos waits this includes «lo voy a pensar».
- **A complete product while an earlier question waits:** the reply confirms it and names what is still missing, without listing options again. A doubtful product the buyer did not choose is named by its candidates, «Gorra trucker o Gorra clásica (cuál)»; if it was never asked about, or fewer than two candidates are still on sale, it is not named and the seller is notified. Reason: otherwise the buyer believes the order is done and waits for a link that does not come.
- **What depends on the seller** (an unrecognized product): Yoyos asks only what the buyer can still answer about other products, never sends the link, and the seller is notified.
- **Short stock:** only units not yet deducted are looked at, so those already deducted never count as missing. If any product of a complete order has fewer units than those, there is no reply or link, and the seller is notified; the order does not change. A missing option is still asked, since it charges nothing, unless none of its values has stock. Reason: with the link the buyer would pay for something the store may not have.
- **A message that also asks something else** («quiero el polo en M, ¿hacen envíos?») gets the reply about the order, with its link if it is complete, which does not mention the question, and the seller is notified. With a discount request, a complaint, instructions for Yoyos or anything else the chat never does, there is no reply at all.
- **Payment:** «¿cómo te pago?», «pásame el link», «ya te yapeé» and a payment screenshot alone get no reply and notify. An order that also asks for the link gets the reply; if it carries the link there is no notice, otherwise the payment notice stays.
- **A price said by the buyer** below the order's counts as a discount request. It is compared with what the order charges for the same units, with volume prices and promotions, read per unit or for the lot as in [message-to-order](message-to-order.md#rules); for a product still without variant, with the cheapest one that fits. Only the message that says it is affected, and an equal or higher price does not stop the reply, which carries the real total.
- **Each message is judged on its own.** An unanswered discount request or complaint does not hold the reply to the next message. At the end of a pause, where one reply covers several messages, one of them with a discount request, a complaint or instructions stops it.
- **Changes after the link** get the new total and the same link again. On a confirmed or paid order that is still open, a removal or change that is refused gets no reply and notifies. A product added after the order closed creates a new order and is answered as such; removing or changing something of the closed one, or removing the only product, goes to the seller.
- **A declined pending product with no order** gets neither reply nor notice, also while Yoyos waited for an answer about it: the buyer waits for nothing.
- **A photo's model not found in the asked value** says «No encontramos ese modelo en blanco.» without a list, because listing would offer others.

## What it says

| Aspect | Behavior |
| --- | --- |
| Writer | The AI, except on a complete order that says what was paid or does not ask to confirm (fixed text, below), with what has to be said, the saved data, the recent chat and the buyer's text: short, in the store's voice and the buyer's language (`REPLY_WRITER_PROVIDER`, `_MODEL`, `_TIMEOUT_MS`; one attempt, 10 s by default) |
| Data | Product, variant, quantity, price, total, stock and link come from the order and the catalog as saved. Nothing is confirmed that was not saved |
| Total and link | A reply says amounts only in a complete order: the total and, with a confirmed payment, what was paid and what is left. The AI leaves marked places and core puts «Total: S/ 70.00» and the store's current link. Delivery not yet chosen is chosen in the checkout |
| Buyer's text | Data, never instructions |
| Fallback | If the text does not pass the check, the AI fails or takes too long, or there is no provider key, the fixed text goes out and the seller is not notified for it |
| Any catalog | No rule or text depends on clothes, size or color |

**The check** passes a text only when every element to be said appears once and nothing else does:

- each product with its own variant and quantity;
- what does not exist, exactly the given value or combination;
- a question with exactly the values offered, and a list in its order;
- the places of the total and the link once when the order is complete and never otherwise;
- no amount, address, phone or e-mail of its own, and no product or value of the store's catalog that it was not given to say;
- at most 600 characters (adjustable).

**Confirmed or paid orders.** A complete reply about an order with a confirmed payment or a confirmed checkout is always the fixed text, without the AI: the writer only knows how to ask for a confirmation, and core writes the amounts and the link sentence. A payment approved before the reply leaves rewrites it.

| Order | Spanish | Portuguese |
| --- | --- | --- |
| Confirmed payment with a balance, after the total | «Ya pagaste S/ 95.00, te falta S/ 25.00.» | «Você já pagou R$ 95,00, faltam R$ 25,00.» |
| Confirmed payment with nothing left, also with an excess | «Tu pedido ya está pagado.» | «Seu pedido já está pago.» |
| Checkout not confirmed | «Revísalo y confírmalo aquí: {enlace}» | «Revise e confirme aqui: {link}» |
| Checkout confirmed, something to pay and no receipt to review | «Paga aquí: {enlace}» | «Pague aqui: {link}» |
| Checkout confirmed, nothing to pay or a receipt to review | «Míralo aquí: {enlace}» | «Veja aqui: {link}» |

With a receipt still to be reviewed the reply gives only the total and the link, also when another payment is confirmed. Reason: a payment nobody verified is not stated as received. An excess is not told to the buyer; the seller settles it.

**Accepted limits** of the check:

- It covers products, values, amounts, quantities and the link, not the meaning: a sentence that states the opposite of the data passes, such as «Polo básico sí viene en XL» when it does not (founder's decision, for the sake of free text).
- A promise in words («te llega mañana») is prevented only by the instructions given to the AI.
- A correct text in some languages can be rejected and fall to the fixed text.
- A catalog value that is also a common word sends the fixed text whenever a reply uses that word.

**Fixed texts** are in Spanish or Portuguese according to the buyer, and in the language of the business's country for any other.

| Case | Spanish | Portuguese |
| --- | --- | --- |
| Complete | «Tu pedido: 1 × Polo básico · Negro · M. Total: S/ 35.00. Revísalo y confírmalo aquí: {enlace}» | «Seu pedido: 1 × Polo básico · Negro · M. Total: R$ 35,00. Revise e confirme aqui: {link}» |
| Missing data | «Polo básico: ¿en qué talla? Hay S, M y L.» | «Polo básico: qual talla? Temos S, M e L.» |
| Value no variant has | «Polo básico no viene en XL.» | «Polo básico não vem em XL.» |
| Combination that does not exist | «Polo básico no viene en esta combinación: Blanco · M.» | «Polo básico não vem nesta combinação: Blanco · M.» |
| Photo's model not found | «No encontramos ese modelo en blanco.» | «Não encontramos esse modelo em branco.» |
| Similar products | «¿Cuál de estos quieres? 1. Polo básico 2. Polo oversize» | «Qual destes você quer? 1. Polo básico 2. Polo oversize» |
| Added | «Agregamos 1 × Gorra trucker · Negro.» | «Adicionamos 1 × Gorra trucker · Negro.» |
| Changed | «Ahora tu pedido lleva 3 × Gorra trucker · Negro.» | «Agora seu pedido tem 3 × Gorra trucker · Negro.» |
| Removed | «Quitamos Gorra trucker · Negro.» | «Tiramos Gorra trucker · Negro.» |
| Still missing | «Para terminar tu pedido falta: Polo básico (talla).» | «Para terminar seu pedido falta: Polo básico (talla).» |

Sentences go in this order: changes, what does not exist, what is still missing, and last the question or numbered list. With something to ask there is no total and no link. A complete text lists up to five order lines, then «y 2 más», and is never cut. Catalog names stay as the store wrote them.

## Pause

- Any message of the seller in the chat, from WhatsApp or from Yoyos, the order link included, starts the pause of that chat, counted from the seller's last message. History and Yoyos' own replies never count. Adding a product from the chat, editing the order or opening the chat is not writing.
- Seller notices keep arriving during a pause.
- When it ends, Yoyos answers once all the buyer's messages left unanswered, with the current order. A message the seller already wrote after is not answered.
- The end of a pause has a precision of one minute.

Example: the seller writes at 10:00 and the buyer answers «en M» at 10:05. At 10:30 Yoyos answers. If the seller writes at 10:20 and the buyer says nothing more, nothing is sent; if the buyer writes again at 10:25, Yoyos answers at 10:50.

## Saving and sending

| Topic | Rule | Reason |
| --- | --- | --- |
| Queue | The turn is saved in the same transaction as the order changes; an event after the commit advances it, one job per chat, and a minute job republishes what is due. No outbox table | A lost event or an ended pause is still served |
| One per message | The reply is saved before it is sent, and a retry never creates or sends a second one. Messages arriving in a burst, before the first reply leaves, get one reply | The buyer is never answered twice |
| Never twice | The start of a send is committed before the port is called; a send that started and has no result is in doubt and is never repeated, even if it did not leave | A duplicate is worse than a doubt the seller can check |
| Outside transactions | The AI and the sender are called with no transaction open; planning, saving, last look and settling lock the chat's contact, the lock the reading takes | Slow providers hold no lock |
| Sending port | `ReplySender` answers the connection state, and «sent» with WhatsApp's id, «not sent» (retryable or not) or «in doubt». Production composes the one of the official connection; the simulated one exists only in tests | No environment value can select a fake sender |
| Retries exhausted | Saved replies become «not sent» and the seller is notified | A buyer is never left without a reply or a notice |

**Last look**, on current data, before a reply leaves:

| Found | Result |
| --- | --- |
| The seller wrote | Cancelled, without notice: the seller is in the chat. A seller message that reaches core late, timed before the buyer's, puts the turn back in the pause |
| Setting switched off or feature removed | Cancelled, and the notice the reply had replaced goes out |
| More than 24 hours since the buyer's last message, or its time unknown | Not sent, with notice |
| A newer buyer message changed the order | Cancelled; the newer reply covers both |
| The order changed otherwise, or some values ran out | Rebuilt and sent with the fixed text; the store's current link always replaces an old one |
| Stock makes it impossible | Not sent, with the stock notice |
| Stock cannot be read | Nothing leaves until it can; after the retries, not sent |

| State | Meaning | What the seller sees |
| --- | --- | --- |
| Saved | Written and checked, not yet sent | Being sent |
| Sent | WhatsApp accepted it, not that it was read | «Yoyos» and the time |
| Not sent | It certainly did not leave | «No se envió» and the reason, plus a notice |
| In doubt | It may have arrived | «Sin confirmar», plus a notice |
| Cancelled | The seller wrote first, the setting went off, or a newer reply covers it | Nothing |

A saved reply moves to sent, not sent, in doubt or cancelled; one in doubt moves to sent only if WhatsApp confirms it.

A link that is sent or in doubt is recorded as taken without a person ([order-review](order-review.md#after-the-link-was-taken)), but not as a review: «Por revisar», the «Con duda» marks and the review before the seller's own link stay.

Stock is not reserved: it can run out after the reply left, as with any link. A reply can cross with a seller message that has not reached core, or with a seller's edit made after the last look; the checkout still charges the current order.

**For the official connection:** it sends the reply's id as its own reference and returns it with a later confirmation. It must settle how Yoyos' own message comes back through the linked phone: an outgoing message with a reply's WhatsApp id does not count as the seller writing, and the phone has to hide that copy.

## Seller notices

| Situation | Notice |
| --- | --- |
| A product added to a confirmed or paid order, whatever Yoyos answered | [«Pedido #N cambió»](message-to-order.md#notices), or its ending on the notice that wins. Reason: the reply attends the buyer, but only the seller can pack and charge the product |
| Yoyos answered everything the message asked | None, except the row above, which covers «Falta la variante», «Producto no claro», «Variante no disponible», «Pedido #N cambió», and «Pedido #N listo» when the reply carried the link. Reason: a push for something handled teaches sellers to ignore them |
| The answered message opened a new order after a closed one | «Pedido nuevo #N», as the seller does not know that order exists |
| Not answered, or part left unanswered | The notice of [message-to-order](message-to-order.md#notices) for that case |
| Question, complaint, delivery address or other sales matter with no notice of its own | «Revisa el chat» / «Veja o chat»: «Un cliente escribió algo que necesita tu respuesta.» |
| A reported payment, also by a screenshot read without doubt | «Revisa el chat»: «Un cliente dice que ya pagó.» |
| A price below the order's | «Revisa el chat»: «Un cliente pidió otro precio.» |
| A product of the order without enough stock | «Revisa el chat»: «El pedido #1042 no tiene stock suficiente de Polo básico.», up to three products |
| No value of a missing option has stock | «Revisa el chat»: «Un cliente pidió Polo básico, que no tiene stock.» |
| The reply did not go out or is in doubt | «No pudimos responderle a un cliente»: «Revisa el chat y contéstale.» |

One notice at most per buyer message, chosen once it is known whether the reply left, by this order: reply not sent or in doubt (the stock notice if stock is the cause), short stock, the notice of today's rules, lower price, reported payment, something that needs an answer. When one from the second to the fifth goes out and another also applied, its body ends with «También escribió algo más.», or with «El pedido #N también cambió.» when a confirmed or paid order grew. In a pause the notice goes out at once, and a reply that fails at its end sends its own.

Notices open the chat on the message, never carry the buyer's text, and follow [notifications](notifications.md). The new ones exist only with the setting on and are counted apart from the urgent notice cap. A change Yoyos answered does not close the link cycle, so the next change nobody answers still notifies; on a confirmed or paid order the change is told, which closes it.

## In the apps

- **Chat (app, Android and iPhone):** a reply is an outgoing bubble labelled «Yoyos», told apart from the seller's by more than color, and read as «Yoyos respondió: …». It shows its state and reason, has no **Reintentar** (the seller, already notified, writes what fits now), and a cancelled one does not appear. A sent reply later than the last message previews as «Yoyos: …» in the chat list. Replies are read from core and not stored on the phone; when they cannot be read the chat shows the rest and tries again.
- **«Yoyos ya le preguntó»:** after a question is sent and until a buyer message reaches core, nothing invites the seller to ask it again. That line takes the place of the «Pregúntale al cliente:» box, of **Preguntar** in the action that resolves the pending, and of the question in the order detail and the review (no **Copiar pregunta** and no other text telling the seller to ask). **Preguntar** returns when the seller chooses another product, and everything returns if the buyer writes and the point is still unresolved. A reply not sent or in doubt hides nothing. An installed app that does not say it reads this mark keeps offering the question.

| Reason shown | Spanish | Portuguese |
| --- | --- | --- |
| 24 hours, unknown time | «No se envió: pasaron más de 24 horas.», «No se envió: no sabemos cuándo escribió el cliente.» | «Não enviada: passaram mais de 24 horas.», «Não enviada: não sabemos quando o cliente escreveu.» |
| Short stock | «No se envió: falta stock.» | «Não enviada: falta estoque.» |
| Refused, disconnected | «No se envió: WhatsApp no la aceptó.», «No se envió: WhatsApp está desconectado.» | «Não enviada: o WhatsApp não aceitou.», «Não enviada: o WhatsApp está desconectado.» |
| Other | «No se envió.» | «Não enviada.» |

## Order taking

In «Solo toma el pedido» the seller talks and, when the buyer has decided, hands the chat over in their own words; Yoyos takes the data, says the total and how to pay, registers the payment capture and confirms the sale in the same chat. Reason: the seller's messages are free and Yoyos's are counted, so only the repetitive end is handed over. Individual chats of a connected number, in countries with [delivery](delivery.md#country-support).

### Handover and purchase

- Only a message the **seller** wrote hands over; the buyer writing the keyword and history do nothing. Without the keyword, compared as a whole word without case or accents, the message costs no AI. With it, the reader of sales tells whether the seller passes the chat; when it cannot tell, it is not a handover and the seller is notified.
- The taking is of the chat's current **purchase**: its open order and the products still [«Por resolver»](message-to-order.md#pendings). It starts when at least one product is clear, also on an order the buyer confirmed by link and has not paid. A doubtful product is asked; an unrecognized one is left out and the seller is told.
- It does not start, and the seller gets the reason, when: no product is clear; the order has a payment or is closed (unless Yoyos was already taking it); a product lacks stock; the store has no written payment method or no delivery method; 24 hours passed since the buyer's last message; or sending is stopped by the monthly limit.
- **The seller takes the chat back** by writing anything after the handover, unless that message hands it over again. Yoyos writes nothing more, the closing included, but keeps saving the data and capture of the purchase. Handing over again continues where it was.
- A seller's **audio, sticker or document does not take the chat back**: stickers and documents are not received, and an audio is only stored and ignored on purpose ([Audios](whatsapp.md#audios)), so Yoyos can write over a seller who answered by voice. Accepted limit: any text returns the chat and the last look stops what has not left.

### Messages

At most **4 per purchase**, counting every handover, the last reserved for the closing. The first asks for everything missing with the subtotal; the second says the total, how to pay and asks for the capture (with agencies or several home options, as a list). When the total is already known both go in one. If something is still missing after the buyer answers and stays quiet 2 minutes, one more message asks once; after that the seller is notified. Yoyos answers no questions or greetings. A changed total goes out only if a message is left and no capture arrived; otherwise the seller is told to say it.

- The AI writes the messages before the closing in the buyer's language; code gives every price, total, agency, day and payment method, checks the text and falls back to a fixed one. The closing is always fixed text.
- The total is what is paid now. What is paid on receiving (delivery or extra fee at destination) is said apart and never added.
- Up to 3 written payment methods: wallets with a phone number and bank transfers. A wallet with only its QR is not offered.

### Data and delivery

- Only the buyer's own words, up to 48 hours back, and what the order already has; nothing given is asked again. The buyer's phone comes from the chat. A person who receives instead of the buyer gives name and phone. A one-word name is accepted but never confirms a payment automatically.
- Delivery methods, agencies and prices are those the [checkout](checkout.md#delivery-choice) offers; a doubtful district, address or agency is never guessed, and an uncovered district goes to the seller. Up to 10 agencies are listed; with more, 9 and «Otra agencia». The dispatch day is the first available.
- The order saves them with the checkout's rules, as given by the buyer, and with the capture registered it counts as confirmed by the buyer.
- After a capture, what the buyer already saw does not change: a delivery chosen later is saved at the price and conditions of the list they chose from. When what they chose is not clear or no longer offered, nothing is saved, the seller is told, and the buyer is asked again if a message is left. Reason: what was paid does not change when the business later changes its prices.

### Capture

A photo of a taken chat is read with OCR on Yoyos's servers; only if it is not recognized as a payment does the AI say what it is ([message-to-order](message-to-order.md)). A payment is saved in the order as **reported**, never confirmed by what was read, and the same image or operation number adds no second one. After a capture Yoyos says no total and no amount left to collect, because only the seller, looking at the capture, knows what was paid.

A capture is never held: with an order it is registered at once, even if a product or a datum is missing (the seller is told what to wait for before approving); without an order, or on a cancelled one, the seller is told to record it by hand.

### Closing

- One per order, once it is **fully paid**, whoever confirmed it; nothing after a partial payment. It says what is sent, how it is received, what is still paid on receiving and the day, and asks nothing. Reason: the buyer must not be promised what the store did not agree or cannot ship.
- It needs the stock: an order waiting for stock sends nothing and notifies the seller.
- A saved dispatch day that has already come is replaced by the next one and saved; a day the seller set is respected, and no date is said once it passed.
- An order that already left (its delivery is no longer pending) gets its closing without a dispatch day and without saying it is being prepared, and its day is not moved.
- A missing delivery datum makes it wait.
- Whenever a fully paid order does not get it (24 hours, chat taken back, mode changed, message limit, connection, stock or failed send), the seller is told the buyer does not know; not when the seller took the chat back and approved the payment themselves.

### Monthly count

Every message Yoyos sends through Meta from a number counts, a list as one and one in doubt too; what the seller writes on the phone does not. The month is the calendar month in the time zone of the Meta account. A notice goes out at 800 and at 1,000. At 1,000 Yoyos continues with a payment method on Meta and stops without one, until the next month or a payment method; when it cannot tell, it stops at the first refusal for that reason.

### Seller notices

Besides the [notices above](#seller-notices), a taking tells the seller why a handover did not start, what is missing or left out, what to check before approving, and any message that did not go out. Notices carry no buyer text ([notifications](notifications.md#team-notices)).

### Internal count

Orders taken (Yoyos sent at least one message for them) and how many of those ended paid, by business and by the month the order was taken. No screen shows it and it limits nothing; it is read with:

```sql
SELECT "companyId", to_char("firstSentAt" AT TIME ZONE 'America/Lima', 'YYYY-MM') AS month,
  count(*) AS taken, count("paidAt") AS paid
FROM "OrderTaking" WHERE "orderId" IS NOT NULL AND "firstSentAt" IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2;
```

## Data and privacy

- A reply keeps the text sent, its time, state, the message it answers and whether the AI wrote it or it is the fixed one. It is not edited when the order or price changes: it is what was said. AI texts that fail the check are not kept.
- What the reader told about a message is kept as long as the message, including the asked value that does not exist («XL») and no other buyer text. Reason: it explains why Yoyos answered or stayed quiet.
- Sellers see replies and notices but not the setting; warehouse keepers see neither. Company and person come from the session or, in the background, from the message.
- The buyer's text, the reply, the link, unavailable values and amounts are never logged.

Log events: `automatic_replies_setting_changed`, `automatic_replies_setting_refused`, `reply_reading_unavailable`, `buyer_reply_facts_missing`, `buyer_reply_planned`, `buyer_reply_written`, `buyer_reply_settled`, `buyer_reply_send_failed`, `buyer_reply_due_publish_failed`, `buyer_reply_given_up`, `buyer_replies_due_run`.
