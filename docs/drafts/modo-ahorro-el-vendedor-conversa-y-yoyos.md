# Orders taken in the chat after a handover: product definition

**Status:** definition ready to implement, 31/12/2026. The review gate answered the seven questions; the founder confirms them in the final pull request. Automatic replies up to the checkout link exist and are not connected to any sender ([automatic-replies.md](../automatic-replies.md)). The official connection exists ([whatsapp.md](../whatsapp.md#official-connection)); receiving through it is being built ([its draft](whatsapp-oficial-de-meta-recibir-mensaje.md)) and this version needs it. This document complements both, [message-to-order.md](../message-to-order.md), [checkout.md](../checkout.md), [delivery.md](../delivery.md) and [payment-reader.md](../payment-reader.md). Todoist task: 6jHHhJvH2xcJRGG3, design approved by the founder on 31/12/2026.

## Problem and situation

A seller answers Carla's five questions about a polo from WhatsApp Business. Carla says «lo quiero», and the slow part starts: size, name, address, district, shipping cost, agency, DNI, Yape number, capture, and later «ya salió tu pedido». The seller does it by hand between other chats, forgets a datum or answers late, and copies everything into the order. If Yoyos attended the whole chat it would answer everything, but each message Yoyos sends through Meta counts: 1,000 a month are free per number and the rest are paid, while what the seller writes on the phone is free. A small store wants to keep talking and hand over only the repetitive end.

## Goal

The seller talks; when the buyer has decided, the seller hands the chat over in their own words, and Yoyos takes the data, says the total and how to pay, registers the capture and confirms the sale, in the same chat and in at most 4 messages.

Hypothesis: sellers stop typing delivery data and payment instructions. It would show in orders handed over that end paid with 3 Yoyos messages and without the seller writing in between.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller talking with a buyer who already decided | To leave the closing without leaving WhatsApp | WhatsApp Business; order and notices in Yoyos, as today |
| Buyer who decided | To give their data and pay without opening a link | WhatsApp |
| Administrator | To choose who answers and see how many free messages are left | Web and app, «Respuestas automáticas» |
| Yoyos's team | To know how many orders were taken and paid, to define a price later | No screen |

## First-version scope

1. **Third option** of «Respuestas automáticas»: «Solo toma el pedido», with its keyword.
2. **Handover** by the seller's phrase, and **order taking** in the chat: data, total, agency, payment, closing.
3. **Outgoing Meta messages:** text and list of options, with the state of each send. The web inbox (6jHGxwx9CVcrRgpV) reuses them.
4. **Photo reading** with OCR before AI, as a single piece that the checkout will use later (6jHHpRq5rGfxppH3).
5. **Monthly counter** of messages, with two notices, and the internal count of orders.

Only numbers on the official connection, individual chats, and stores whose country has [delivery](../delivery.md#country-support). Buyers' messages count as today: texts and photos. «Solo toma el pedido» is for every business, with no feature to switch on, and it is the option a business has until it chooses another one. Only «Atiende solo» depends on the feature `automatic_replies`. Decided by the founder on 02/01/2027 ([rules](#which-option-is-in-force)).

## Out of this version

| Out | Until |
| --- | --- |
| The web inbox | 6jHGxwx9CVcrRgpV |
| Seeing Meta's chats, and Yoyos's messages in them, in the app | 6jHGmjCCq339Xhv3. Meanwhile they are seen in WhatsApp Business, where Meta mirrors what is sent through it |
| How a payment is recognized or confirmed, the Yape code included | 6jHHpRq5rGfxppH3 |
| Plan prices, billing, prepaid balance, paying Meta for customers | The founder defines them with the internal count |
| Templates and any message after 24 hours without the buyer writing | A task asks for them |
| Reminders to a buyer who stops answering | Rejected: they spend messages |
| Sending the wallet's QR image | Sending photos exists (web inbox) |

## Flow

| Who | Message | Yoyos messages |
| --- | --- | --- |
| Carla and the seller | Five questions and answers; «quiero el polo básico negro» | 0 |
| Seller | «Te paso con el asistente para que tome tus datos y la captura de Yape» | 0 |
| Yoyos | «¡Perfecto! Llevas 1 Polo básico negro, subtotal S/ 35.00. Para enviártelo dime la talla (S, M o L), tu nombre y apellido y si lo quieres a domicilio (con tu dirección y distrito) o por agencia (con tu distrito y el DNI de quien recoge).» | 1 |
| Carla | «M», «Carla Ríos», «agencia, en Cayma, DNI 45678912» | 1 |
| Yoyos | «Listo, Carla: 1 Polo básico negro en M, subtotal S/ 35.00. Elige tu agencia y verás el total con el envío. Puedes pagar por Yape al 987 654 321, a nombre de Rosa Díaz. Envíame la captura por aquí.» with the list **Elegir agencia** | 2 |
| Carla | Touches «Shalom Cayma», pays, sends the capture | 2 |
| Yoyos | Nothing. The capture is in Pedido #1042 as a reported payment | 2 |
| Yoyos, when the payment is confirmed | «¡Todo listo! Confirmamos tu pago. Te enviamos 1 × Polo básico · Negro · M a la agencia Shalom Cayma, Av. Cayma 412. Sale el mar 5 ene y llega aproximadamente el jue 7 ene.» | 3 |

- **Nothing missing at the handover:** the first message is not sent.
- **The total is already known** (pickup in store; or variants, method and district given, whatever else is missing): the first two messages go in one, which asks for what is missing and says how to pay.
- **Something still missing after the answer:** one more message asks for it, once. If it is still missing, the seller is notified.
- **The seller writes:** the seller takes the chat back.

## Screens

**«Respuestas automáticas» (web and app).** The same entry, permission (`settings.manage`) and saving rules as [today](../automatic-replies.md#setting).

- The entry is there for every business. The switch becomes one choice with «Apagado», «Solo toma el pedido» and, only with the feature `automatic_replies`, «Atiende solo»: without it the option does not appear, on web or app. It applies when touched. A business that had it on is on «Atiende solo»; every other business, existing ones included, is on «Solo toma el pedido».
- With «Solo toma el pedido»: «Palabra clave», a field with «asistente» at the start («assistente» with the interface in Portuguese), saved with **Guardar**. With «Atiende solo»: «Pausa si escribes en el chat», as today. With «Apagado», neither. No explanatory text on the screen.
- Keyword errors, under the field and with what was typed kept: «Escribe una palabra.», «Usa una sola palabra, de 3 a 30 letras o números.».
- Each option that cannot be chosen shows its own reason under its name and stays disabled; the others work. Both modes: «Aún no disponible» without a connected number that can send. «Solo toma el pedido» in force on a business that never connected a number shows «Aún no disponible» too. Only «Atiende solo»: «Elige primero el link de tu tienda», with **Ir a Apariencia de la tienda**. «Solo toma el pedido» needs no link, because it sends none. The option in use with the number disconnected shows «WhatsApp desconectado», and «Apagado» can always be chosen.
- **Counter,** when the number is connected, whichever option is chosen: «Mensajes de Yoyos este mes», «312 de 1,000 gratis», «Te quedan 688». Above the limit: «1,040 este mes», «Ya usaste los 1,000 gratis». When sending stopped: «Yoyos dejó de enviar: agrega una tarjeta en Meta». While it loads, the usual indicator. If it cannot be read: «No se pudo cargar.» with **Reintentar**, never zero.
- Failure, unknown result and discard confirmation: the texts that exist.

**Order (web and app):** no new screen. The buyer, the delivery and the reported payment appear where they are today, and the payment is approved or rejected as today.

Portuguese: «Só anota o pedido», «Atende sozinho», «Desligado», «Palavra-chave», «Escreva uma palavra.», «Use uma só palavra, de 3 a 30 letras ou números.», «Mensagens do Yoyos este mês», «312 de 1.000 grátis», «Restam 688», «1.040 este mês», «Você já usou as 1.000 grátis», «O Yoyos parou de enviar: adicione um cartão na Meta».

## Rules

### Which option is in force

Decided by the founder on 02/01/2027.

| Saved | Feature `automatic_replies` | In force |
| --- | --- | --- |
| Nothing | With or without | «Solo toma el pedido», with the default keyword and pause |
| «Apagado» | With or without | «Apagado» |
| «Solo toma el pedido» | With or without | «Solo toma el pedido» |
| «Atiende solo» | With | «Atiende solo» |
| «Atiende solo» | Without | «Solo toma el pedido». With the feature again, the business is back on «Atiende solo» |

- Without the feature «Atiende solo» cannot be chosen: the server rejects it.
- «Solo toma el pedido» acts only with the number connected through Meta (`official_whatsapp`, off for every business). Without a connected number nothing happens: the keyword starts no taking, gives no notice, costs no AI and sends nothing; a taking already in progress is still taken back when the seller writes.
- **Default keyword** (decided by the coordinator on 02/01/2027): while no keyword is saved, both «asistente» and «assistente» hand a chat over, whatever the language of the interface, and each screen keeps showing the word of its language. Once a keyword is saved, only that one does.

### Handover

| Aspect | Behavior |
| --- | --- |
| Who | Only a message the seller wrote, from WhatsApp or Yoyos. The buyer writing the keyword does nothing. History does nothing |
| Keyword | Compared as a whole word, without case or accents. Without it, the seller's message costs no AI |
| Meaning | With it, the same reader of sales tells whether the seller passes the chat. «¿Ya te atendió el asistente?» does not. When it cannot tell, it is not a handover and the seller is notified |
| Effect | It opens the taking of the chat's current **purchase**. It never changes the order: «te paso con el asistente, son 2 polos» adds nothing |
| Once | A repeated delivery of the same message opens nothing new |
| What is read | The buyer's messages keep being read as today, before, during and after |

**The purchase** is the chat's open order together with the products still [«Por resolver»](../message-to-order.md#pendings). A product without its size is not in an order yet, so a purchase may have no order at the handover, as in the example of the [flow](#flow). The limit and the data belong to the purchase from the handover. When the first product is completed the order is created as today and takes them. If no order is ever created, they are deleted when the pending products expire. A capture never waits with the purchase: see [a capture before its time](#a-capture-before-its-time).

**It starts** when at least one product is clear: it is in the order, or it lacks only its options. An order the buyer already confirmed through the link and has not paid also starts, with the message of the total. What happens with the other products:

| Product | Behavior |
| --- | --- |
| Lacks options | Asked in the first message |
| Doubtful between several | Asked in the first message with the [numbered list](../automatic-replies.md#what-it-answers) that exists. Only one; a second one is treated as the next row |
| Not recognized | Not asked. Yoyos continues with the rest, whose messages list exactly what the order has, and the seller is told that something was left out. If the seller adds it, the order changed. It holds back neither the total nor the capture. Reason: the seller cannot always resolve it in Yoyos, and the buyer pays only for what they read |

**It does not start,** nothing goes to the buyer and the seller gets a [notice with the reason](#seller-notices), when:

- no product is clear;
- the order already has a payment, confirmed or under review, or is closed, unless Yoyos was already taking it;
- a product has no stock for what was asked;
- the store has no payment method that can be written, or no delivery method on;
- 24 hours passed since the buyer's last message, or sending is stopped by the monthly limit.

After solving it, the seller hands the chat over again.

**The seller takes the chat back** by writing anything after the handover, unless that message hands it over again. Yoyos's own messages, which come back through the phone, never count as the seller's. From then on:

- Yoyos writes nothing, the closing included. There is no pause that ends by itself.
- It keeps saving the data and the capture the buyer sends for that purchase, without writing to the buyer. The notices of [a capture before its time](#a-capture-before-its-time) still go to the seller.
- If the seller wrote before Yoyos's first message, for example «gracias» right after the phrase, they are notified, because they believe the chat is being attended.
- Handing over again continues where it was: it repeats no message, does not renew the limit, and lets the closing go out if a payment is still under review.

### Messages and limit

| Aspect | Behavior |
| --- | --- |
| Limit | 4 per purchase, counting every handover. The last is reserved for the closing, so at most 3 go before it. At most two ask for data |
| First | What the buyer takes, the subtotal and everything missing, together. The subtotal is left out while a missing option can change it |
| Second | The total with delivery, how to pay and the request for the capture; with agencies to choose, the list |
| Waiting | The buyer may answer in several messages. If everything is complete, Yoyos continues at once. If something is missing, it waits until the buyer spends 2 minutes without writing (initial value, adjustable) before spending the extra message |
| Still missing | The seller is notified once with what is missing. Yoyos asks no more; if the buyer gives it later and the seller has not written, it continues |
| Order changed after the total | The new total is sent only if one of the 3 is left; otherwise the seller is notified. After a capture neither happens: see below |
| What Yoyos does not do | It answers no questions, greetings or thanks. A question, a complaint or another matter gives the seller their notice, and the data in the same message is kept. A message with a complaint, a lower price or instructions for Yoyos holds the reply to it, [as today](../automatic-replies.md#what-it-answers) |
| Setting changed to another option | Everything not yet sent is cancelled, closings included, and the takings in progress stop. If the option returns, a new handover continues them with the messages already used. A payment confirmed later gives the seller the notice of [the closing](#closing) that did not go out |

**After a capture,** registered or not, Yoyos never says a total to the buyer, never asks to pay and never says to anyone what is left to collect. Reason: only the seller, looking at the capture, knows how much was paid. It asks only for the name, the delivery or the agency that is missing, with the data that delivery needs, such as the DNI or the address, with the messages left of the same limit; while there is no order, also for the product's options. If no message is left, the seller is notified.

### Who writes

- The AI writes the first two messages and the extra one, following the conversation and in the buyer's language. Code gives the data and checks it; if something does not match, the AI fails or takes too long, the fixed text goes out. The checks and limits are [those that exist](../automatic-replies.md#what-it-says), extended to the subtotal, the delivery, the payment data and the list.
- Prices, delivery cost, totals, stock, payment data, agencies and days always come from code. Offered options are only those with stock.
- The closing uses no AI. It is a normal message, not a Meta template.

| Fixed text | Spanish | Portuguese |
| --- | --- | --- |
| Data | «Tu pedido: {productos}. Subtotal: S/ 35.00. Para continuar, envíame: {datos}.» | «Seu pedido: {produtos}. Subtotal: S/ 35.00. Para continuar, envie: {dados}.» |
| Still missing | «Para terminar tu pedido falta: {datos}.» | «Para terminar seu pedido falta: {dados}.» |
| Total | «Tu pedido: {productos}. {entrega} {cargo} Total a pagar ahora: S/ 43.00. Paga por {medio} y envíame la captura por aquí.» | «Seu pedido: {produtos}. {entrega} {taxa} Total a pagar agora: S/ 43.00. Pague por {meio} e envie o comprovante por aqui.» |
| Total with agencies | «Tu pedido: {productos}. Subtotal: S/ 35.00. Elige tu agencia: ahí ves el total con el envío. Paga por {medio} y envíame la captura por aquí.» | «Seu pedido: {produtos}. Subtotal: S/ 35.00. Escolha sua agência: ali você vê o total com a entrega. Pague por {meio} e envie o comprovante por aqui.» |
| Agencies of the province or department, before the list | «No hay agencias en San Isidro; estas son las de la provincia de Lima.» | «Não há agências em San Isidro; estas são as da província de Lima.» |

**Delivery and extra fee.** The total is always the order's, what is paid now; what is paid on receiving is said apart and never added. The [extra fee](../delivery.md#zones-and-options) carries the store's name for it. An order discount goes before the delivery as «Descuento: S/ 5.00.». The text of the AI is checked against the same parts.

| Case | In the total | In the closing |
| --- | --- | --- |
| Delivery paid now | «Envío: S/ 8.00.» | Nothing |
| Free delivery | «Envío: gratis.» | Nothing |
| Pickup in store | «Recojo en tienda: gratis.» | Nothing |
| Delivery paid at destination, with price | «El envío cuesta S/ 8.00 y lo pagas al recibir.» | «Al recibir pagas S/ 8.00 del envío.» |
| Delivery paid at destination, without price | «El envío lo pagas al recibir.» | «Al recibir pagas el envío.» |
| Extra fee paid now | «Embalaje: S/ 5.00.» | Nothing |
| Extra fee at destination | «Embalaje: S/ 5.00, lo pagas al recibir.» | «Al recibir pagas S/ 5.00 de Embalaje.» |

In Portuguese: «Entrega: S/ 8.00.», «Entrega: grátis.», «Retirada na loja: grátis.», «A entrega custa S/ 8.00 e você paga ao receber.», «A entrega você paga ao receber.», «Embalagem: S/ 5.00.», «Embalagem: S/ 5.00, você paga ao receber.»; in the closing, «Ao receber, você paga S/ 8.00 da entrega.», «Ao receber, você paga a entrega.», «Ao receber, você paga S/ 5.00 de Embalagem.»

### Data

| Datum | Rule |
| --- | --- |
| Where it comes from | What the buyer wrote in this chat about this purchase, before or after the handover, up to 48 hours back (initial value, adjustable), and what the order already has. Only the buyer's words. Nothing already given is asked |
| Name | Asked as «nombre y apellido». One word is accepted and not asked again, but [a one-word name](../payment-reader.md#matching) is never confirmed automatically: the seller reviews that payment |
| Who receives | The buyer. If they name another person, that person's name and phone are needed, as in the checkout, and the buyer's name stays as the buyer's, because the payment is matched with it |
| Phone | The one of the chat. It is asked only when WhatsApp does not give it |
| Delivery method | Those the [checkout](../checkout.md#delivery-choice) would offer. With only one, it is not asked |
| Home | Address and district, recognized in the catalog and covered by the store |
| Agency | District, DNI of who collects, and the agency |
| Pickup in store | Only the name |
| Doubtful district, address or agency | Never guessed. A name shared by several covered districts is asked with its province, within the limit. A district the store does not cover goes to the seller |
| Several home options for the district | The buyer chooses with the same list, each with its total. With one, it is taken |
| Dispatch day | The first available, without asking |
| Effect | Saved in the order with the checkout's rules, as given by the buyer. With all the data and the capture registered, the order counts as confirmed by the buyer, and its link shows the same as after paying there |

### Agency list

- It offers the agencies the checkout offers for that district, in the same order. Up to 10, all. With more, the first 9 and «Otra agencia»; the message says to write which one. With only one, there is no list: the message names it with its total or, after a capture, only with its address and what is paid at the agency, if anything.
- Each option: the agency in the title (24 characters), and in the description (72) the short address and the total, for example «Av. Cayma 412 · Total S/ 43.00». What does not fit is cut from the address, never from the total. Two options never read the same; the courier is added when it tells them apart.
- The total is what is paid now, the extra fee included when it is paid now. What is paid at the agency goes after it: «Total S/ 35.00 + S/ 8.00 al recoger» (delivery and fee together when both are paid there), «Total S/ 35.00 + envío al recoger» without a price, «Total S/ 35.00 + envío y S/ 5.00 al recoger» with a fee too.
- When the district has no agency, the message says so before listing those of the province or department, as the checkout does.
- Writing the agency counts as touching it, also one that was not among the 9 if the checkout offers it. If the words fit several, it is a missing datum.
- Choosing sends no message. The last choice before the capture counts.
- Touching an option of an old list whose price or agency changed saves nothing at another price: it follows «Order changed after the total». Exception: after a capture, also in a chat the seller took back, what the buyer already paid does not change when the business later changes its delivery price: the delivery chosen is saved with the cost, the way of paying it and the extra fee of the row as they saw it, free delivery included: one that showed free stays free when the promotion ended, and one that showed a charge keeps it when a promotion started. Nobody is told of a difference. If the list they chose from said no amounts, there is no promised price and the current one is saved. If the agency or option is no longer offered, also in a chat the seller took back without a capture, no delivery is saved and the seller is told.
- Which delivery a buyer who already paid means, and the same in a chat the seller took back:
  1. If what they wrote fits exactly one agency, that one. A full name wins over part of one.
  2. If it fits several, the one they touched if it is among them. Otherwise it is not clear.
  3. If it fits none: the one they touched in a list of their district. With no touch it is not clear, and the order keeps what it had.
     If they wrote nothing: the one they touched, else the one already in the order, else the only one Yoyos had told them.
  4. It is saved only while the store still offers it, at the price they saw, or at the current one if they saw none.
  5. The only option or agency left is taken without asking only if they were never given a choice and the order has none. It never takes the place of another.
- When what they chose is not clear or no longer offered, nothing is saved and the seller is told, once for each choice of the buyer. If a message is left and the seller has not taken the chat back, Yoyos also asks the buyer again with the list, even when it has one row.
- A buyer who paid and has chosen nothing is asked first, and the seller is told only if they do not answer or nobody will ask. What else is missing, such as the DNI, is still told.
- If the district stops being covered after the payment, or in a chat taken back, nothing is saved and the seller is told.
- Paying without choosing: the payment is registered and the agency is asked once, with the list, if the extra message is left; otherwise the seller is notified. That list carries no total: only the address and what is paid at the agency, if anything. See [a capture before its time](#a-capture-before-its-time).

### How to pay

The store's [visible methods](../checkout.md#what-buyers-see) that can be written: wallets with a phone number and bank transfers, in the store's order, up to 3 (initial value, adjustable). A wallet with only its QR is not offered here. They are always the current ones.

### Photos

They apply from the handover to the closing. Outside it, photos follow today's path.

1. The text of the photo is read with OCR on Yoyos's servers, without AI. If it is a payment, it continues as a payment.
2. Only if not, the AI says whether it is a payment, a product or not known.
3. A payment is saved in the order as **reported**, with the photo and what was read, and the event of a reported payment is emitted. Yoyos answers nothing. Confirming is the job of [what exists](../payment-reader.md), by name and amount or by hand.
4. A product follows today's path. Not known: nothing is registered and the seller is notified.

- Neither OCR nor AI ever confirms a payment, and what was read changes no amount or balance.
- The same capture sent again, the same image or the same operation number, creates no second payment.
- A different capture while one is under review is another reported payment, and the seller decides each.

#### A capture before its time

A capture is never held. When it arrives it is registered in the order, or the seller is notified at once that it is outside. Nothing that happens later, such as a changed setting, a cancelled order, expired products or the seller writing, can leave it forgotten.

| When it arrives | Behavior | Reason |
| --- | --- | --- |
| There is an order, and a product still lacks its option or is doubtful | It is a reported payment at once. As today, that closes the order for messages and ends what was «Por resolver», so the seller is notified at once of what was left out and adds it to the order if it applies. Yoyos no longer asks for it | The money is in the order, and the seller can complete an order under review |
| There is no order yet, or it no longer admits payments because it was cancelled | It cannot be registered. The seller is notified at once and records the payment by hand when there is an order. When the buyer completes the product and the order is created, the notice «Pedido nuevo #N» that exists tells the seller, with its own text, and opens the order. The capture stays in the chat, and Yoyos does not register it later | Registering it later too could count one payment twice |
| Only the delivery, the agency or the name is missing | It is a reported payment at once. It is not confirmed automatically until the order has its delivery and the buyer's name; then it is compared as today, with the final total. If the delivery is missing, the seller is notified at once to wait for it before approving | Otherwise S/ 35.00 would be confirmed as the whole payment of an order of S/ 43.00, and without a name the payment would never match |
| Only the DNI of who collects at the agency is missing | The same as when the delivery is missing: it is a reported payment at once, it is not compared until the DNI is given, and the seller is notified to wait before approving. Yoyos asks for the DNI | The order cannot hold an agency delivery without it, so its total still lacks the delivery |

- **The seller approved before the delivery was chosen.** Carla paid S/ 43.00, the order was still S/ 35.00, and the seller could approve only S/ 35.00. When the agency raises the total to S/ 43.00, the notice says that the delivery was added and asks to check the capture. If it already includes the delivery, the seller records the difference as another payment, as today, and the closing goes out. The order shows its balance as always, which is what is not recorded yet. Yoyos says no amount left to collect.
- These rules hold from the handover until the order is fully paid, also after the seller took the chat back. With another option chosen, a new capture follows that option's path, as today.
- **It changes a rule of the payment reader:** today a report is compared only when it is created or a payment is read ([no re-evaluation](../payment-reader.md#matching)). One of these orders is also compared when it gets its delivery and name. That document is updated when this is merged.
- A payment that has waited more than one hour is reviewed by hand, as [today](../payment-reader.md#read-payments).
- A product asked for after the payment is registered opens a new order with «Pedido nuevo #N», as today. That order was not handed over, so Yoyos says nothing about it until it is.

### Closing

- It goes out once per order, when it is **fully paid**, whoever confirmed the payment: automatic, the seller, or a way added later. After a partial payment nothing goes out: the seller, who has just approved it, talks about the balance. If the rest is confirmed later, it goes out then.
- It needs the stock. If the paid order is [waiting for stock](../orders.md#stock-deduction), nothing goes to the buyer, not even later, and the seller is notified to talk to them. Reason: it cannot be shipped, so no day can be promised.
- It says what is sent, how it is received and the day. It asks nothing.

| Part | Spanish | Portuguese |
| --- | --- | --- |
| Start | «¡Todo listo! Confirmamos tu pago.» | «Tudo pronto! Confirmamos seu pagamento.» |
| Home | «Te enviamos {productos} a {dirección}, {distrito}.» | «Enviamos {produtos} para {endereço}, {distrito}.» |
| Agency | «Te enviamos {productos} a la agencia {agencia}, {dirección}.» | «Enviamos {produtos} para a agência {agência}, {endereço}.» |
| Pickup | «Recoge {productos} en {tienda}, {dirección}. {indicaciones}» | «Retire {produtos} em {loja}, {endereço}. {instruções}» |
| Paid on receiving | The sentences of [Delivery and extra fee](#who-writes), one for each | The same |
| With dispatch days | «Sale el mar 5 ene y llega aproximadamente el jue 7 ene.» | «Sai na ter 5 jan e chega aproximadamente na qui 7 jan.» |
| Without them | «Ya lo estamos preparando.» | «Já estamos preparando.» |

- If the saved day has already come when the payment is confirmed, Yoyos takes the next available one and saves it. A day the seller set is respected; if it has passed, no date is promised.
- If the order already left (its delivery is no longer pending), the closing says neither a dispatch day nor «Ya lo estamos preparando.» («Já estamos preparando.»); the rest of the text stays, and the order's day is not moved.
- If the agency or another delivery datum is missing, the closing waits until the order has it.
- A rejected payment writes nothing: the seller talks. A new capture is registered like the first.
- More than 24 hours since the buyer's last message: it is not sent.
- **Whenever the order ends fully paid and the closing does not go out, the seller is notified that the buyer does not know,** whatever the reason: 24 hours, the seller took the chat back, the setting changed, the limit, the connection, stock or a failed send. The exception is a seller who took the chat back and approves the payment by hand: they already know.
- With the closing the chat returns to the seller. «Gracias» gets no answer, and a new purchase needs a new handover.

### Sending

The rules of [saving and sending](../automatic-replies.md#saving-and-sending) apply: saved before leaving, a last look at current data, never twice, and a send without an answer is in doubt and not repeated.

| State | Meaning |
| --- | --- |
| Sent | Meta accepted it |
| Delivered, read | WhatsApp says so |
| Not sent | It certainly did not arrive, also when Meta says so after accepting it. The seller is notified |
| In doubt | It may have arrived. The seller is notified |

### Monthly counter

| Aspect | Behavior |
| --- | --- |
| Counts | Every message Yoyos sends through Meta from that number, in any option and from the web inbox. A list counts one. One in doubt counts. What the seller writes in WhatsApp Business does not |
| Month | Calendar month in the time zone of the store's Meta account, when Meta restarts its count |
| Notices | One at 800 and one at 1,000, once a month each |
| At 1,000 with a card in Meta | Yoyos continues |
| At 1,000 without a card | Yoyos stops sending and the seller continues from the phone. It returns with the new month or with a card |
| When Yoyos cannot tell whether there is a card | It continues, and stops at the first message Meta refuses for that reason. Each new handover checks again. Reason: without a card Meta does not deliver and does not charge |
| Difference with Meta | Meta counts what it delivered and may leave out chats that came from an ad, so Yoyos can be a little ahead |

**Orders, internal.** Per business and month: orders taken (Yoyos sent at least one message for them, each once; a purchase that never became an order does not count) and how many of those ended paid, in the month they were taken. The store does not see it and it limits nothing.

## States

| State of the taking | Meaning | Leaves it |
| --- | --- | --- |
| Taking | Handed over; Yoyos asks for data and payment | To under review, returned or finished |
| Payment under review | The capture is registered; Yoyos only asks for what is missing | To finished when fully paid; to partly paid; back to taking if rejected, without asking to pay again; returned |
| Partly paid | Part of the payment was confirmed; Yoyos writes nothing | To finished when fully paid |
| Returned | The seller wrote. Data and capture are saved without writing to the buyer | To where it was, with a new handover; finished when fully paid |
| Stopped | Another option was chosen. Yoyos writes nothing for the purchase and saves nothing for it | To where it was, with a new handover once «Solo toma el pedido» is chosen again, counting the messages already sent; finished when fully paid, with notice to the seller |
| Finished | The closing went out or could not, or the order was cancelled or closed otherwise | Final for that purchase |

The seller does not see these states. Chats from before this version were never handed over.

## Seller notices

A notice says «el pedido» without a number while there is no order. They go to whoever receives [notices of Meta's messages](whatsapp-oficial-de-meta-recibir-mensaje.md#receiving), open the chat or the order as today and never carry the buyer's text or data. What Yoyos handled gives none. Before a handover, notices are those of «Apagado».

| Situation | Title and body |
| --- | --- |
| The handover did not start: no clear product | «Yoyos no tomó el pedido»: «No hay un producto claro. Pídele al cliente el nombre y vuelve a pasar el chat.» |
| — it has a payment, confirmed or under review | «Yoyos no tomó el pedido»: «El pedido #1042 ya tiene un pago.» |
| — it is closed | «Yoyos no tomó el pedido»: «El pedido #1042 ya está cerrado.» |
| — no stock | «Yoyos no tomó el pedido»: «El pedido #1042 no tiene stock suficiente de Polo básico.» |
| — no payment method that can be written | «Yoyos no tomó el pedido»: «Agrega en la web un medio de cobro con número o cuenta.» |
| — no delivery method | «Yoyos no tomó el pedido»: «Activa una forma de entrega.» |
| — 24 hours | «Yoyos no tomó el pedido»: «Pasaron más de 24 horas desde el último mensaje del cliente.» |
| — monthly limit | «Yoyos no tomó el pedido»: «Usaste los 1,000 mensajes gratis del mes. Agrega una tarjeta en Meta o sigue tú.» |
| — the phrase was not clear | «Yoyos no tomó el pedido»: «No quedó claro si le pasabas el chat. Pásalo otra vez si quieres que siga.» |
| — the seller wrote before Yoyos's first message | «Yoyos no tomó el pedido»: «Escribiste después de pasar el chat. Pásalo otra vez si quieres que siga.» |
| It started without a product | «Revisa el pedido #1042»: «Yoyos lo está tomando sin un producto que no reconoció. Agrégalo si corresponde.» |
| Data still missing | «Faltan datos del pedido #1042»: «Falta: distrito. Escríbele tú al cliente.» |
| A capture with a product still to complete | «Revisa el pedido #1042»: «El cliente mandó su captura y quedó fuera Polo básico, sin completar. Agrégalo si corresponde.» |
| A capture without an order | «Un cliente mandó una captura»: «Aún no hay un pedido donde registrarla. Cuando lo haya, registra tú el pago.» With a cancelled one: «El pedido #1042 está cancelado. Revisa el chat.» |
| The buyer completes the product and the order of that capture is created. If the seller completes it in the app there is no notice: they already have the one above | «Pedido nuevo #1042»: «El cliente ya mandó su captura. Registra el pago.» It opens the order |
| A capture without the delivery | «Pago por revisar en el pedido #1042»: «Aún falta la entrega y el total puede cambiar. Espera a que esté antes de aprobarlo.» If a product was left out too, both go in one notice |
| The delivery raised the total after an approved payment | «Pedido #1042 cambió»: «Se agregó el envío después de aprobar el pago. Mira en la captura si el cliente ya lo pagó y registra la diferencia.» |
| District not covered | «Faltan datos del pedido #1042»: «No haces envíos a ese distrito. Escríbele tú al cliente.» |
| The total changed before any capture and no message is left | «Pedido #1042 cambió»: «Dile al cliente el nuevo total.» |
| Photo not known | «Revisa el chat»: «Un cliente mandó una foto que no pudimos reconocer.» |
| Question, complaint, lower price, a payment told without a capture | The [existing ones](../automatic-replies.md#seller-notices) |
| Fully paid and the closing did not go out | «Avísale al cliente del pedido #1042»: «Ya está pagado y Yoyos no le escribió.» |
| Fully paid and waiting for stock | «Avísale al cliente del pedido #1042»: «Ya está pagado, pero falta stock de Polo básico.» |
| Another message did not go out or is in doubt | «No pudimos responderle a un cliente», as today |
| 800 messages | «Te quedan 200 mensajes gratis»: «Yoyos ya envió 800 este mes.» |
| 1,000, and Yoyos continues | «Usaste los 1,000 mensajes gratis»: «Desde ahora Meta te cobra los mensajes de Yoyos.» When Yoyos cannot tell whether there is a card: «Yoyos seguirá enviando solo si tienes una tarjeta en Meta.» |
| 1,000, and Yoyos stops | «Yoyos dejó de enviar mensajes»: «Usaste los 1,000 gratis del mes. Agrega una tarjeta en Meta o sigue desde tu celular.» |

Portuguese versions follow the same table.

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| The seller's phrase cannot be read after the retries | «No pudimos revisar un mensaje» | No handover; they can write it again |
| The AI does not write | Nothing | The fixed text goes out |
| OCR fails | Nothing | The AI looks at the photo |
| OCR and AI fail | «Revisa el chat» | Nothing is registered; the photo stays in the chat |
| The payment cannot be saved | «No pudimos revisar un mensaje» after the retries | Never treated as registered |
| Meta refuses or does not answer | The notice above | Never repeated in doubt |
| Stock runs out before the total | The stock notice | Nothing goes to the buyer |
| Stock is short when the payment is confirmed | «Avísale al cliente…», with the product | No closing; the order waits for stock as today |
| The connection is cut | «Desconectado» on the web | Nothing is sent; pending messages are «not sent», with notice |
| The buyer leaves midway | Nothing | No reminder. If they return while the purchase is open, Yoyos continues |

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator | Choose the option and the keyword, see the counter; everything a seller can | See the internal count |
| Seller | Hand over, take back, approve payments | Change the setting or see the counter |
| Warehouse keeper | Nothing new | See chats or notices |
| Buyer | Give data and pay | Start a handover, change prices or confirm a payment |

Risks closed: a buyer starting the assistant (only the seller's messages count), a false capture (it never confirms), one store reading or spending another's (each business has its own chats, number and counter). Names, addresses, phones, documents, what the capture says and message texts never appear in logs.

## Information that is kept

| Information | Kept |
| --- | --- |
| Buyer, delivery, day | In the order, as from the checkout. The buyer's customer record is not rewritten |
| Capture and what was read from it | With the reported payment. The seller sees the capture; what was read is for the confirmation and is not shown |
| Messages sent and their state | Like [replies](../automatic-replies.md#data-and-privacy): what was said does not change if the order does |
| Handover | Which message opened it and for which purchase. Data that came before the order exist only with it, and pass to the order or are deleted when the pending products expire |
| Option and keyword | With the business; the keyword returns if the option is chosen again |
| Counts | Per number and month, and per business and month. They are numbers, without buyers' data |

## Vocabulary

- **Handover:** the seller's message that passes the chat to Yoyos. In the interface, «pasar el chat».
- **Purchase:** the chat's open order and the products still to complete. Not visible.
- **Order taking:** what Yoyos does from the handover to the closing.
- **Closing:** the message after the payment is confirmed.
- **Keyword:** the word without which a seller's message is not read as a handover. Interface: «Palabra clave».
- **Capture:** the buyer's payment screenshot. In the order it is a reported payment, never a confirmed one.

## Closed decisions

| Decision | Why |
| --- | --- |
| The seller starts it; Yoyos never enters by itself | Whoever only asks must cost nothing |
| Data and capture by chat, not by link | The buyer does not leave the conversation |
| Keyword first, then the same reader | Other seller messages cost no AI, and there is no second reading |
| Agencies and payment in one message | One message less |
| No answer to the capture | It is not a confirmation, and it would cost a message |
| The closing listens to the confirmed payment | It does not depend on how it was confirmed |
| The closing only with the order fully paid and with stock | Yoyos does not promise what the store has not agreed or cannot ship |
| A product not recognized does not stop the rest | The seller is told, and the buyer pays only for what they read |
| Fixed closing, without AI or template | It only states data of the order |
| OCR before AI | Cheaper, and most photos here are captures |
| After the extra message Yoyos does not insist | Limit of cost, and the seller solves it |
| The internal count limits nothing | It only serves to define a price |

## To prove with Yoyos's own number

Meta's pages were read on 31/12/2026: [pricing][price], [lists][list] and [WhatsApp Business app numbers][app]. They state the 1,000 free service messages per number and month, that without a payment method the rest are not delivered, the limits of the list, and that messages sent through Meta are mirrored in the app. These points are not stated and need people; no agent can do them. The official connection and the feature `automatic_replies` are given to no business until they pass.

| Point | If it fails |
| --- | --- |
| The list is seen and answered well on a number also used in WhatsApp Business | The agencies go as a numbered text, which costs the same |
| Yoyos's messages come back recognized as its own | Yoyos would silence itself: the official connection stays off |
| The greeting and away messages of WhatsApp Business do not count as the seller writing | The store turns them off, or the official connection stays off |
| The conditions of [automatic replies](../automatic-replies.md#setting): stock counts kept in Yoyos, and the greeting messages of the row above. Both modes need them | The official connection and the feature stay off |
| The reading with real AI: what is a handover and what only names the assistant, and names, addresses and districts. It is a paid run that the founder approves first | The instructions are corrected before any business |
| Yoyos can know whether there is a card, or at least recognize that refusal | It stops at the first refusal, whatever its reason |

## Acceptance criteria

1. The seller answers five questions, the buyer asks for a polo without size, and the seller hands the chat over. With complete answers, the order ends paid with 3 Yoyos messages.
2. «¿Ya te atendió el asistente?» from the seller, and «quiero hablar con el asistente» from the buyer, send nothing and start nothing.
3. The seller writes without the keyword. No AI reads that message.
4. Everything is known at the handover. The first message is the total, and the order ends with 2.
5. Pickup in store and only the name is missing. One message asks for it and says the total and how to pay.
6. The buyer writes name, address and district in three messages within one minute. Yoyos does not ask between them.
7. The buyer gives everything but the DNI. One message asks for it. They do not answer it: no fourth message goes out and the seller is notified once.
8. The buyer wrote their address before the handover. It is not asked.
9. The district has 14 agencies. The list shows 9 and «Otra agencia»; writing the name of the twelfth saves it.
10. The buyer pays S/ 43.00 without choosing an agency. The payment is reported, is not confirmed yet, and the agency is asked once. They choose it, the total is S/ 43.00 and the payment is confirmed as today.
11. The capture arrives. Pedido #1042 shows a payment under review and the buyer receives nothing. The same image again adds no payment.
12. The payment is confirmed automatically, or approved by the seller. In both cases one closing goes out, with the day; a repeated event sends no other.
13. A store without dispatch days: the closing says «Ya lo estamos preparando.» and no date.
14. The seller rejects the payment. The buyer receives nothing.
15. The payment is approved 30 hours after the buyer's last message. Nothing is sent and the seller is notified.
16. OCR recognizes a capture: the AI is not called. A photo of a gorra is added as today. A blurred photo registers nothing and notifies.
17. The seller writes after the handover. Yoyos sends nothing more until a new handover, which repeats no message.
18. The handover arrives twice. One first message goes out.
19. The only product is not recognized. Nothing goes to the buyer and the seller reads why. With a clear polo and an unrecognized product, Yoyos takes the polo and the seller is told what was left out.
20. A conversation that ends without a purchase spends no message.
21. Message 800 gives one notice. At 1,000 without a card nothing more is sent, the seller is notified, and the screen says so. With a card, message 1,001 goes out.
22. With «Apagado», the same conversation gives the same result as before this version. With «Atiende solo», what Yoyos decides and writes is the same; what changes is that it can now be sent.
23. The AI writes another total. The buyer receives the fixed text with the right one.
24. No log contains the buyer's name, address, phone, DNI or what the capture says.
25. The only product is a polo without size and there is no order. The handover starts; «M» creates Pedido #1042 with the name and address already given, and the limit counts the first message.
26. The order has a polo in M and a gorra without color, and the capture arrives. It is a reported payment in the order at once, and the seller reads that the gorra was left out. Cancelling the order or changing the setting afterwards loses nothing.
27. The only product is a polo without size, there is no order, and the capture arrives. The seller is notified at once. Then «M» creates Pedido #1042; Yoyos does not ask to pay, and the seller gets «Pedido nuevo #1042», opens it and records the payment.
28. Delivery S/ 8.00 at destination and «Embalaje» S/ 5.00 paid now, on a polo of S/ 35.00. The total to pay now is S/ 40.00, and the closing says that S/ 8.00 of the delivery is paid on receiving. Without a price, no amount of delivery is said.
29. The payment is confirmed and the polo has no stock. The buyer receives nothing and the seller is notified.
30. S/ 20.00 of S/ 43.00 is approved. No closing. When the other S/ 23.00 is confirmed, one goes out.
31. The seller writes, then the capture arrives and is confirmed automatically. The capture is in the order, the buyer receives nothing and the seller is told that the buyer does not know.
32. An order confirmed by link and not paid is handed over. Yoyos sends the total and how to pay.
33. The seller writes the phrase and «gracias» at once. Yoyos sends nothing and the seller is told.
34. The district is not covered, or its name fits two covered ones. In the first case the seller is notified; in the second the buyer is asked for the province.
35. The seller adds a gorra after the total was sent and one message is left. The new total goes out; with none left, the seller is notified.
36. The keyword is saved empty or with two words. The error shows under the field with what was typed. Without a connection, both modes are disabled and «Apagado» works; without the feature `automatic_replies`, «Atiende solo» is not there at all.
37. The buyer writes in Portuguese. The messages and the closing are in Portuguese.
38. The seller took the chat back and a capture arrives without an order. The seller is notified; the buyer receives nothing.
39. After a capture, the district given has one agency. The message names it with its address and no total.
40. Carla pays S/ 43.00 without choosing an agency. The seller is told to wait for the delivery before approving. They approve S/ 35.00 anyway, and then Carla chooses. The notice asks to check the capture and says no amount to collect; the seller records the other S/ 8.00 and the closing goes out.
41. A business that never saved anything opens «Respuestas automáticas»: «Solo toma el pedido» is chosen and «Atiende solo» is not there. Its seller writes the phrase without a connected number: nothing happens.
42. A business on «Atiende solo» loses the feature `automatic_replies`: it is on «Solo toma el pedido», and a handover opens a taking. With the feature again it is on «Atiende solo».
43. With no keyword saved, «asistente» and «assistente» both hand the chat over. With «bot» saved, neither does.

They are checked with simulated answers, without evaluations with real AI, which are a condition [before the first business](#to-prove-with-yoyoss-own-number).

## Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Does the closing go out after a partial payment? | No, only when the order is fully paid. What is paid on receiving is the delivery and the extra fee at destination | Product reviewer, approved by the coordinator | Cash on delivery is not offered to buyers, and the seller who approved the payment knows the balance | Also with a partial one, saying what is left to pay on receiving: promises what the store did not agree |
| 2. What happens with a capture that arrives after the seller wrote? | It is saved in silence and Yoyos writes nothing until a new handover. If the payment is then confirmed automatically, the seller learns that the buyer was not told | Product reviewer, approved by the coordinator | Respects that the seller took the chat back, without losing the payment | Doing nothing: the capture stays only in the chat. Sending the closing too: Yoyos would write in the seller's chat |
| 3. Can «Atiende solo» be switched on once sending exists? | Yes, with the number connected and the feature `automatic_replies`, which opens only «Atiende solo» (founder, 02/01/2027). Its own conditions must also be met before the first business | Product reviewer, approved by the coordinator | Its rule already says so | Leaving it unavailable: a block to remove later |
| 4. The option was changed with an order being taken, it is chosen again, and the seller hands that chat over again. Does Yoyos continue? | Yes, with the messages already used | Design reviewer, approved by the coordinator | The seller asks for it, a refusal would have no explanation, and the limit is not renewed | Treating the purchase as finished, with a new notice |
| 5. The buyer never answers the first message. Does Yoyos write again or tell the seller? | No second message and no notice | Design reviewer, approved by the coordinator | The notice to the seller follows the extra request, and a buyer who leaves midway gets no reminder. Whoever answers in part and stops does reach the notice | A notice for each buyer who left |
| 6. A capture arrives and only the DNI of who collects at the agency is missing. Is the payment compared at once? | No, it waits like one without delivery | Design reviewer, approved by the coordinator | The order cannot hold the agency delivery without the DNI, so its total lacks it | Comparing it at once |
| 7. Is what was saved of a purchase whose products expired deleted? | The buyer's data is; the messages Yoyos sent stay | Design reviewer, approved by the coordinator | They follow the rules of any reply and serve to recognize Yoyos's own copies | Deleting the messages too |
| 8. The buyer already sent the capture, or the seller took the chat back, and then touches an option whose price changed. Is the delivery saved at the current price? | No: it is saved at the price and conditions the buyer saw, without saying any amount; at the current one only when the list they chose from said none | Founder | What the buyer already paid does not change when the business later changes its delivery price | Saving it at the current price (the coordinator's earlier answer). Asking again: spends a message and cannot say the price. Telling the seller and saving nothing: leaves the order without delivery |
| 9. The order already left when it is fully paid. What does the closing say about the dispatch? | Nothing: no dispatch day and not «Ya lo estamos preparando.»; the rest of the closing stays | Coordinator, for the founder to confirm | Both sentences would be false for an order that is on its way | Saying it is being prepared. A new text about the shipment |

**Decided unless objected,** accepted by the review gate:

- Of the 4 messages, one is always reserved for the closing. A new handover of the same order does not renew the limit.
- Yoyos waits 2 minutes without new messages before asking again for what is missing.
- If the total changes after it was sent and no message is left, the seller says the new one.
- With one clear product, Yoyos starts. A doubtful one is asked; an unrecognized one is left out and the seller is told.
- A capture is never held: it is registered in the order at once, or the seller is notified at once that there is no order for it. If a product still lacked its size, it is left out and the seller is told.
- A payment that arrives before the agency or the name is compared for automatic confirmation only when both are there, and the seller is told to wait for the delivery before approving.
- After a capture Yoyos says no total and no amount left to collect. Accepted effect: the order keeps showing its balance, which is what is not recorded yet.
- If the paid order lacks stock, the buyer receives nothing and the seller talks to them.
- If the seller writes before Yoyos's first message, Yoyos stays quiet and says so to the seller.
- Every handover that does not start gives the seller a notice with the reason.
- Several home options in a district use the same list as the agencies.
- Up to 3 payment methods are written. A wallet that only has a QR is not offered, because this version sends no images: that store has to add the phone number.
- The total comes from the order. If the seller agreed another price in the chat, they change it in the order before handing over.
- If the dispatch day has already come when the payment is confirmed, the next one is taken.
- The seller sees the capture, not the text that was read from it.
- **Declared risk:** a capture registered in a complete order and not confirmed by itself gives no push, as today; the seller sees it when opening the order, and the buyer waits meanwhile. Bank transfers, one-word names, stores without the Android payment reader and payments that waited more than an hour are never confirmed by themselves, and after 24 hours the closing cannot go out either.
- The counter is in «Respuestas automáticas», for administrators. Its two notices go to administrators and sellers.
- «Orders taken» counts orders for which Yoyos sent at least one message; «paid» is counted in the month the order was taken.
- If Yoyos cannot know whether there is a card, it keeps sending until Meta refuses.

[price]: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
[list]: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages.md
[app]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
