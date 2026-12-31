# When an order closes for WhatsApp products: product definition

**Status:** definition ready to implement, 31/12/2026; the review gate approved it in round 2 and answered the three questions, which the founder confirms in the final pull request ([Questions decided by the review gate](#questions-decided-by-the-review-gate)). Today one fixed rule closes the orders of every business ([message-to-order](../message-to-order.md#open-order)). Changes, when merged, that document and [orders](../orders.md), [order-review](../order-review.md), [automatic-replies](../automatic-replies.md) and [notifications](../notifications.md). Todoist task: `6jHG3WV6F2Mjv4mV`.

## Problem and situation

Rosa buys from a clothing store on WhatsApp. On Monday she asks for a polo, pays S/ 95.00 by Yape and writes «guárdamelo, sigo viendo». On Thursday she sends the photo of a cap, and the next week she asks for a skirt; the store sends everything together about two weeks later. Yoyos closes order #1023 on Monday, as soon as Rosa pays, so the cap opens order #1031 and the skirt, after she pays the cap, order #1038. The seller ends with three orders, three links and three labels for one package, and either adds the products by hand to #1023 and cancels the others, or keeps the real order in a notebook.

Other stores dispatch the same day, and for them a new order after the payment is right. The moment an order stops accepting products depends on how each business sells.

## Goal

Each business chooses when an order closes. While it is open, what the buyer asks for by WhatsApp is added to it, also after paying; once closed, the next request creates a new order.

Hypothesis: in businesses that choose to close on dispatch, buyers who add products over several days end with one order per package. It would show in fewer «Pedido nuevo #N» orders, and fewer cancelled orders, per buyer in those businesses.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator deciding how the store works | Choose once when orders close | Configuración on the app; side menu on web |
| Seller who already charged an order the buyer keeps growing | Know that it changed, what is left to charge and whether there is stock | Notice, chat, order detail on web and mobile |
| Buyer who already paid and asks for one more product | Have it in the same order and pay only the difference | WhatsApp and the same order link |

## First-version scope

- One setting per business with two options: on confirmation or payment (today's rule, the default) and on dispatch.
- Adding to an order that is confirmed, reported as paid, paid or with its stock deducted, from a buyer's message and from the seller's action in the chat.
- What was paid is kept and the difference is left to charge; stock is settled for what was added.
- A notice when an order that already has a payment or confirmation grows.
- Automatic replies follow the same setting.
- Setting on web and mobile, texts in Spanish and Portuguese.

Meeting point with later tasks: the automatic boleta and the reading of the Shalom voucher act on delivery and dispatch. Neither needs anything from this setting; an order they mark as sent or that gets a boleta closes by the rules below.

## Out of this version

- **Closing on delivery («Al entregar»).** It was an example in the founder's request; see [Closed decisions](#closed-decisions). Trigger: Yoyos can send one order in more than one package.
- **A time limit** («close after 15 days»). The two weeks are a reference of how long some buyers take, not a rule. Trigger: businesses reporting orders that stay open by mistake.
- **A button to close one order by hand.** Marking it as sent, or cancelling it, closes it. Trigger: the founder asks for it.
- **Choosing the rule per order, customer or branch.** One rule per business.
- **Removing or changing products by message on an order already paid or confirmed.** The seller does it from the order.
- **Joining orders that were already created apart.** The seller adds the product to one and cancels the other, as today.
- **Automatic confirmation of the payment of the difference.** The payment reader already leaves every order with an earlier confirmed payment for manual review; that stays.

## Flow

1. The administrator opens «Cierre de pedidos», chooses «Al despachar» and presses **Guardar**.
2. Rosa asks for a polo. Order #1023, S/ 95.00. She confirms in the checkout and pays; the seller approves the payment. The order shows «Pagado» and its stock is deducted.
3. On Thursday Rosa writes «agrégame una gorra negra». The cap, S/ 25.00, enters #1023: total S/ 120.00, paid S/ 95.00, «Falta S/ 25.00». The stock of the cap is deducted if there is any.
4. The seller gets «Pedido #1023 cambió», also if Yoyos already answered Rosa, opens the order, reviews the change and sends the same link.
5. Rosa sees in her link the polo and the cap, «Total del pedido S/ 120.00», «Pagado S/ 95.00», «Saldo pendiente S/ 25.00», pays the difference and sends the receipt. The seller approves it and the order is «Pagado» again.
6. The seller marks the order as sent. It closes. Rosa asks for a skirt: order #1031 is created and the seller gets «Pedido nuevo #1031».

Alternative paths:

- **The product cannot be identified or lacks a size:** it stays «Por resolver» in #1023, as in any open order, and ends when the order closes.
- **Rosa asks to remove or change something already paid:** the order does not change and the seller gets «Revisa el chat».
- **The order has a boleta:** the cap creates a new order.
- **Rosa asks for the cap before the seller reviews her receipt:** the cap is added and the approval asks the seller to type what arrived.
- **The order is sent while the message is being read:** the message finds it closed and creates a new order.

## Screens

**Cierre de pedidos** (new). App: Configuración → «Cierre de pedidos». Web: an entry in the side menu next to the other settings, «Cierre de pedidos». Same content on both:

- Title «Cierre de pedidos». Description: «Mientras un pedido está abierto, lo que el cliente pide por WhatsApp se agrega a ese pedido. Cuando se cierra, lo siguiente que pida crea un pedido nuevo.»
- «¿Cuándo se cierra un pedido?», one choice of two, with the saved one marked:

| Option | Text under it |
| --- | --- |
| «Al confirmar o pagar» (default) | «Se cierra apenas el cliente confirma su pedido o paga.» |
| «Al despachar» | «El cliente puede seguir sumando productos después de pagar, hasta que marques el pedido como enviado o entregado, o emitas su boleta o factura. Lo que agregue queda por cobrar.» |

- With «Al despachar» chosen, a note under the options: «Registra el pago y marca tus pedidos como enviados: los que no marques seguirán recibiendo productos.» It names the payment because an order without a confirmed payment cannot be marked as sent or delivered.
- Main action **Guardar**, disabled without changes. Success: the notice «Cierre de pedidos guardado.».
- Loading: the usual loading state of the settings screens. Load error: «No se pudo cargar.» with **Reintentar**; no option appears marked.
- Leaving with an unsaved choice asks «¿Descartar los cambios?».
- Existing components of the design system: on web `RadioGroup` inside `Field`, `Button`, `ErrorState` and the toast; on the app `OptionSelector`, `Button`, `ScreenState`, the toast and the discard confirmation.
- Accessibility: the question «¿Cuándo se cierra un pedido?» is the name of the group and each option is read with its text; the chosen one is told apart by more than color. The saved notice and «Verificando…» are announced politely and errors as alerts, next to **Guardar**; after an error the focus stays on **Guardar**. Touch targets of at least 44 pt.
- There is no empty state: a business that never chose sees «Al confirmar o pagar» marked.

**Order detail (web and mobile), existing.** No new control. A paid order that grew shows what an order edited by hand already shows: «Falta S/ 25.00» instead of «Pagado», the recorded payment intact, the added product under **Cambios por mensajes**, and «Esperando stock» when what was added does not fit. **Deshacer** is available while the order is open.

What the seller sees before marking as sent is that same information, with no new block or confirmation: the balance, and at the foot of **Productos** the latest change with its time. If the package was already packed, marking the order as sent includes the added product, so the seller puts it in the package or removes it first. Reason: Yoyos does not know when a package was packed, and the notice of the change always goes out.

**Approving a receipt (web and mobile), existing.** When products came in from the chat after the receipt was sent, by a message or by the seller adding a «Por resolver» one, «Importe recibido» opens empty instead of with the balance, with this line above it: «Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.» The approval stays disabled until an amount is typed. Everything else is today's form.

**Order review, existing.** While the order is open, its new changes ask for the review before the link goes out, also when it was already paid.

**Chat on the phone, existing.** The strip keeps «Pedido #1023» with its payment status, which goes from «Pagado» to «Pago parcial · falta S/ 25.00». A product «Por resolver» can be added from the chat to that order while it is open. On a closed order the answer stays «El pedido #1048 ya no acepta productos desde el chat.».

**Checkout, existing.** The confirmation is kept: the buyer is not asked to confirm again and sees the current products, the total, what was paid and the balance.

### Portuguese texts

| Spanish | Portuguese |
| --- | --- |
| «Cierre de pedidos» | «Fechamento de pedidos» |
| «Mientras un pedido está abierto, lo que el cliente pide por WhatsApp se agrega a ese pedido. Cuando se cierra, lo siguiente que pida crea un pedido nuevo.» | «Enquanto um pedido está aberto, o que o cliente pede pelo WhatsApp é adicionado a esse pedido. Quando fecha, o próximo item que ele pedir cria um pedido novo.» |
| «¿Cuándo se cierra un pedido?» | «Quando um pedido fecha?» |
| «Al confirmar o pagar» | «Ao confirmar ou pagar» |
| «Se cierra apenas el cliente confirma su pedido o paga.» | «Fecha assim que o cliente confirma o pedido ou paga.» |
| «Al despachar» | «Ao despachar» |
| «El cliente puede seguir sumando productos después de pagar, hasta que marques el pedido como enviado o entregado, o emitas su boleta o factura. Lo que agregue queda por cobrar.» | «O cliente pode continuar adicionando produtos depois de pagar, até você marcar o pedido como enviado ou entregue, ou emitir a boleta ou fatura dele. O que ele adicionar fica a cobrar.» |
| «Registra el pago y marca tus pedidos como enviados: los que no marques seguirán recibiendo productos.» | «Registre o pagamento e marque seus pedidos como enviados: os que você não marcar continuarão recebendo produtos.» |
| «Cierre de pedidos guardado.» | «Fechamento de pedidos salvo.» |
| «Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.» | «Produtos foram adicionados pelo chat depois deste comprovante. Escreva o valor que chegou.» |

## Rules

### When an order closes

| What happens to the order | «Al confirmar o pagar» | «Al despachar» |
| --- | --- | --- |
| The buyer confirms in the checkout | Closes | Stays open |
| Payment reported or confirmed, partial or full | Closes | Stays open |
| Stock deducted | Closes | Stays open |
| Boleta or factura issued, being sent or unconfirmed | As today: it does not close by itself | Closes |
| Marked as sent, or delivered directly (store pickup included) | Closes | Closes |
| Cancelled | Closes | Closes |

- An order is closed while any row that closes it is true today; it is read from the order's current state and the current setting.
- A rejected boleta or factura, and a nota de venta, close nothing. An order whose document ends up rejected is open again, and a product still unresolved in it is «Por resolver» again. As a consequence, when the buyer already has a newer order, that unresolved product ends instead, like the pendings of any order that is not the most recent.
- Dispatched or delivered orders are always closed. Reason: the package left, and products of a sent order are locked in every edit.
- Voiding a payment behaves as today under «Al confirmar o pagar» and has no effect on closing under «Al despachar».

### What a message does

| Aspect | Behavior |
| --- | --- |
| Which order | The most recent open order of that chat, as today, also if a newer one is already closed. Example under «Al despachar»: #1031 was sent and the older #1023 was paid but never marked as sent; the next product enters #1023. This is why the screen asks to mark orders as sent. Orders created by hand or from the catalog never receive messages. |
| Before confirmation or payment | Everything as today: add, remove, change quantity or variant. An order is in this case while none of the first three rows of the table above is true, so voiding the only payment of an order without confirmation or deducted stock returns it here; rejecting a receipt does not. |
| Open, but already confirmed, with a payment, or with stock deducted | Messages only add: a new product, or more units of one already there. Removing, lowering or changing the variant leaves the order as it is and sends today's «Revisa el chat» for a change to a closed order. Example: «agrégame una gorra y quita el polo» adds the cap and notifies about the polo, with the ending of [Seller notice](#seller-notice). |
| Closed | As today: an addition creates a new order with «Pedido nuevo #N» (without notice when the last one was cancelled); a removal or change goes to the seller. |
| Seller adding from the chat | The same open order as a message. |
| Doubts and pendings | The same marks «Con duda» and «Por resolver». They live while the order is open under the business's setting. |

### Money

| Aspect | Behavior |
| --- | --- |
| What was paid | Never changes. The payment returns to pending for the difference: paid S/ 95.00, new total S/ 120.00, balance S/ 25.00. |
| Charging the difference | One more payment of the same order, by receipt or recorded by the seller, never above the balance. |
| Prices | The rules of any message: a new product takes the current price; a line already in the order keeps its own, also when it grows, unless its variant has [volume prices](../volume-prices.md): then the whole line takes the price of its new quantity. The order can win free delivery. |
| Total after adding | It can end equal to or below what was paid. The addition stays, nothing is left to charge and the order is «Pagado»; above the total, it shows today's «Exceso recibido». Example: products S/ 95.00 and delivery S/ 15.00, paid S/ 110.00, free delivery from S/ 100.00. A product of S/ 8.00 leaves the total at S/ 103.00: «Pagado», «Exceso recibido: S/ 7.00». |
| Payment still to be reviewed | The product is added and the receipt stays to be reviewed. A receipt carries no amount, so after any addition from the chat, by a message or by the seller, its approval opens without one and the seller types what arrived: S/ 95.00, and S/ 25.00 is left. If the payment reader already left the received amount in its notice, the form opens with that amount, as today. Reason: opening with the S/ 120.00 of the balance, one tap would record S/ 25.00 that never arrived. Until it is reviewed the buyer keeps seeing «Recibimos tu comprobante», and can pay the difference after. |
| Total below what was paid (the seller undoes or edits) | As in any edit today: «Exceso recibido», settled with the buyer outside Yoyos. |

### Stock

| Order before adding | What happens with the added units |
| --- | --- |
| Stock not deducted | Nothing is deducted by adding. The order is deducted when it is paid in full, as today. An order paid in full that was «Esperando stock» leaves that wait when it grows, and its stock is not deducted until the difference is paid (the app shows «Stock pendiente»; web only stops showing the waiting notice); an unpaid cap can therefore delay the stock of a polo already paid. The seller can charge the difference, remove the cap, or mark as sent when there is stock, which deducts it. |
| Stock deducted, and the added units fit | They are deducted at once, although their difference is still unpaid. What was deducted is not touched. |
| Stock deducted, and they do not fit | The product is added all the same, the order shows «Esperando stock» and cannot be sent until they fit; they are deducted when stock arrives. |

This is what editing a saved order by hand already does. **Deshacer** on an order with its stock deducted returns the units it removes.

### Seller notice

| Situation | Notice |
| --- | --- |
| Added to an order with a confirmed payment, with a balance | «Pedido #1023 cambió»: «Un cliente agregó productos al pedido #1023, que ya tiene un pago. Falta cobrar S/ 25.00.» |
| Added to an order with a confirmed payment, without a balance or with an excess | «Pedido #1023 cambió»: «Un cliente agregó productos al pedido #1023, que ya tiene un pago. No falta cobrar nada.» |
| Added to an order with a payment to be reviewed | «Pedido #1023 cambió»: «Un cliente agregó productos al pedido #1023, que tiene un pago por revisar. El total ahora es S/ 120.00.» |
| Added to a confirmed order without payment | Today's «Pedido #1023 cambió» |

- Portuguese: «Pedido #1023 mudou», with «Um cliente adicionou produtos ao pedido #1023, que já tem um pagamento. Falta cobrar R$ 25,00.», «Um cliente adicionou produtos ao pedido #1023, que já tem um pagamento. Não falta cobrar nada.» and «Um cliente adicionou produtos ao pedido #1023, que tem um pagamento para revisar. O total agora é R$ 120,00.».
- One notice until the seller reviews the order, as today. A confirmation or a payment starts the count again, so the first addition after paying always notifies, whether or not the link was taken.
- **It also goes out when Yoyos answered the buyer.** On an order already confirmed or with a payment, an automatic reply does not replace «Pedido #N cambió». This is an exception to the rule that an answered message sends no notice. Reason: the reply attends the buyer, but only the seller can put the product in the package and charge it.
- One notice per message, as today. When another one wins (a problem of the same message, short stock or a reply that did not go out), its body ends with «El pedido #1023 también cambió.» / «O pedido #1023 também mudou.» and it counts as the notice of the change. A notice carries one ending at most: on an order already confirmed or with a payment, this one takes the place of «También escribió algo más.» and of «El pedido cambió después de enviar el enlace.». Reason: the change is what the seller has to act on, and the notice opens the chat, where the rest is read.
- With a payment confirmed and another receipt to be reviewed, the notice is that of the payment to be reviewed.
- A payment request on an open order names it as open, also when it already has a payment.

### Automatic replies

- They use the same open order: under «Al despachar», a product added after paying is answered as a change to that order and not as a new one.
- With a confirmed payment and a balance, the reply of a complete order adds what was paid and what is left after the total: «Total: S/ 120.00. Ya pagaste S/ 95.00, te falta S/ 25.00.» / «Total: R$ 120,00. Você já pagou R$ 95,00, faltam R$ 25,00.». Yoyos writes these amounts, never the AI. Reason: with the total alone the buyer understands that they have to pay everything again.
- With a confirmed payment and nothing left to pay, also with an excess: «Total: S/ 103.00. Tu pedido ya está pagado.» / «Total: R$ 103,00. Seu pedido já está pago.». The excess is not told to the buyer; the seller settles it.
- **Stock.** On an order with its stock deducted, only the units not yet deducted are looked at; the ones already deducted never count as missing. If any of the added ones does not fit, there is no reply or link, and the seller gets today's «El pedido #1023 no tiene stock suficiente de Gorra.», like any complete order with short stock.
- **How the link is presented.** On an unconfirmed order, as today. On a confirmed one the buyer is not asked to confirm: «Paga aquí: {enlace}» / «Pague aqui: {link}» when there is something to pay, and «Míralo aquí: {enlace}» / «Veja aqui: {link}» when nothing is left or a receipt is to be reviewed, because the page then asks for no payment.
- With a payment still to be reviewed, the reply gives only the total and the link, also when another payment is confirmed. Reason: a payment nobody verified is not stated as received.
- A removal or change refused because the order is already confirmed or paid gets no reply and notifies the seller.
- As today, no reply leaves for any business until the official WhatsApp connection exists.

### Applying the setting

- It applies from the next message, to every order of the business, also those created before. An order paid last week and not yet sent accepts products again after choosing «Al despachar»; choosing «Al confirmar o pagar» again closes it.
- Changing the setting does not alter the products, payments or stock of any order, and sends nothing. An order that opens again behaves as any open one: if it had changes never reviewed or products still unresolved, it shows «Por revisar» or «Por resolver» again and asks for the review before its link goes out, also when it is paid.
- A message uses the setting in force when it is applied to the order.

## When something fails

| Situation | What is seen | What can be done |
| --- | --- | --- |
| Setting saved | «Cierre de pedidos guardado.» | — |
| Setting not sent | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», with the choice kept | **Guardar** again |
| Setting in doubt | «No sabemos si se guardó. Verificando…», controls blocked until the saved one is read | Wait; then the saved option shows |
| The role changed meanwhile | Today's «Tu rol ya no permite esta acción.» | Ask an administrator |
| Two administrators save at once | The last save wins | — |
| The setting cannot be read when a message arrives | The message is not applied with a guessed rule: it is retried like any failure of the reading, and ends in today's notice if it never succeeds | Seller adds it by hand |
| The same message arrives twice | It is added once, as today | — |
| The order closes between the message and its reading | The rules of a closed order apply | — |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Whoever has `settings.manage` | The setting | Change it | — |
| Seller | Orders, notices and what is left to charge | Review, undo, charge | See or change the setting |
| Buyer | Their order with total, paid and balance | Add by WhatsApp and pay the difference | Know the setting or see internal data |

## Information that is kept

- The business: the option chosen. Without a choice, «Al confirmar o pagar».
- The order: nothing new. What each message changed is kept as today. Whether an order is open is always decided with the current setting, never copied into the order.

## Vocabulary

- **Open order:** it accepts products from the chat.
- **Closed order:** it no longer does; the next request creates another. It does not mean paid, completed or cancelled.
- **«Al despachar»:** the moment the order is marked as sent, or delivered directly. The option's text also names the delivery and the boleta or factura, which close the order too.

## Closed decisions

| Decision | Why |
| --- | --- |
| Without choosing anything, each business continues as today | Nobody's sales change without asking for it |
| Cancelled always closes | A cancelled order is not revived by a message |
| A paid order that grows keeps what was paid and returns to pending for the difference | Founder, 30/12/2026; an order already accepts several payments |
| «Al entregar» is not offered. **This departs from the founder's request, which named it as an example; the founder confirms it in the final pull request** | It would differ only between sent and delivered, when the package already left: the added product would be charged and marked as delivered without travelling, or its missing stock would block the delivery. Products of a sent order are locked in every edit. A store that delivers without marking «enviado» is covered: its orders stay open until the delivery |
| Under «Al despachar», a live boleta or factura closes the order | The document keeps matching its order and the new product can have its own. It narrows, only for this option, the decision of 03/12/2026 that a document blocks no change; the seller can still add by hand |
| On an order already confirmed or paid, messages only add | Removing something paid leaves money to return, which is agreed in the chat; a misread message must not lower a paid order |
| The seller types the amount of a receipt older than an addition from the chat | No one but the seller knows what arrived, and the balance is no longer that amount |
| «Pedido #N cambió» goes out on a confirmed or paid order even if Yoyos answered | Otherwise a paid order grows and nobody in the store knows |
| No time limit | Two weeks is a reference; a date would split orders of slower buyers |
| Added units are deducted at once on an order already deducted | The same as editing by hand; one stock rule for the order |
| Automatic replies follow the same setting | Two ideas of «closed» would answer about the wrong order |

## Acceptance criteria

1. A business that never opened the setting: Rosa pays #1023 and asks for a cap. A new order is created with «Pedido nuevo #N», and #1023 does not change.
2. With «Al despachar», #1023 is paid with S/ 95.00 and its stock deducted. «agrégame una gorra negra» (S/ 25.00, stock 4) leaves total S/ 120.00, paid S/ 95.00, balance S/ 25.00 and cap stock 3; no order is created.
3. In the same case with cap stock 0, the cap is added, the order shows «Esperando stock» and cannot be sent; the polo's stock does not change.
4. The seller tries to record S/ 30.00 with a balance of S/ 25.00: it is refused. With S/ 25.00 the order is «Pagado».
5. With a receipt still to be reviewed for S/ 95.00, adding the cap keeps the receipt. The approval opens, on web and mobile, with «Importe recibido» empty, the line that explains why and the button disabled; with S/ 95.00 typed, S/ 95.00 is recorded and the balance is S/ 25.00. The same happens when the cap was left «Por resolver» and the seller adds it from the chat after the receipt. Without an addition from the chat after the receipt, the form opens with the balance, as today.
6. With the checkout confirmed and nothing paid, the cap enters the same order, the confirmation is kept and the buyer's link shows S/ 120.00.
7. On a paid open order, «quita el polo» changes nothing and the seller gets «Revisa el chat». «agrégame una gorra y quita el polo» adds the cap and sends that notice, ending with «El pedido #1023 también cambió.».
8. The order is marked as sent and Rosa asks for a skirt: a new order is created with «Pedido nuevo #N». The same happens with an order delivered directly at the store.
9. With «Al despachar» and a boleta issued for #1023, the cap creates a new order and #1023 and its boleta do not change.
10. A cancelled order never receives products under either option.
11. The first addition after the payment sends «Pedido #1023 cambió» with the balance; a second addition before the review sends no other.
12. A product without size asked for after paying stays «Por resolver» in #1023, and «M» completes it in that order.
13. With automatic replies on, the reply to the cap says «Total: S/ 120.00. Ya pagaste S/ 95.00, te falta S/ 25.00.» with the same link.
14. The administrator changes to «Al despachar»: an order paid yesterday and not sent receives the next product. Changing back, the next product creates a new order.
15. Saving without connection keeps the choice and says it was not saved; without an answer, it is verified before allowing another save.
16. A seller without `settings.manage` does not see the entry and cannot save the setting.
17. **Deshacer** on the cap returns #1023 to S/ 95.00, «Pagado», and returns its unit to stock.
18. With automatic replies on and cap stock 0, on #1023 paid and deducted: no reply or link goes out and the seller gets «El pedido #1023 no tiene stock suficiente de Gorra. El pedido #1023 también cambió.». With cap stock 1 and polo stock 0 (its unit is already deducted), the reply goes out.
19. With automatic replies on, the reply to the cap goes out and the seller also gets «Pedido #1023 cambió» with «Falta cobrar S/ 25.00.».
20. #1023 has products for S/ 95.00 and delivery for S/ 15.00, paid S/ 110.00, with free delivery from S/ 100.00. Adding S/ 8.00 leaves total S/ 103.00, «Pagado» and «Exceso recibido: S/ 7.00»; the notice says «No falta cobrar nada.» and the reply «Total: S/ 103.00. Tu pedido ya está pagado.».
21. Raising a line from 2 to 3 units, of a variant with a volume price of S/ 30.00 from 3 units, prices its three units at S/ 30.00; the other lines keep their price. Raising a line without volume prices keeps its unit price, also if the catalog price changed after the payment.
22. The option «Al despachar» names sending, delivery and the boleta or factura, in Spanish and Portuguese.
23. #1031 is sent and the older #1023 is paid and not sent: the next product enters #1023. After marking #1023 as sent, it creates a new order.
24. A paid order «Esperando stock» for a polo receives a cap: the waiting notice disappears on web and mobile, the app shows «Stock pendiente», and nothing is deducted until the difference is paid or it is marked as sent with stock.
25. The document of #1023 is rejected: under «Al despachar» the next product enters #1023.
26. With a screen reader, the group of options is read with its question, and saving, its error and its verification are announced.

## Questions decided by the review gate

The founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded alternative |
| --- | --- | --- | --- | --- |
| Is «Al entregar» offered as a third option? | No: only «Al confirmar o pagar» and «Al despachar». **It departs from the founder's example «al entregar».** | Product reviewer | It would act only when the package already left: a product would be charged and marked as delivered without having travelled. Stores that deliver without marking «enviado» have their orders open until the delivery. | Offering it: the lock on sent orders would open for messages, and a second dispatch would have to be defined |
| Under «Al despachar», what happens with an order that already has a boleta or factura? | The document closes it and the product goes to a new order. The default option does not change. | Product reviewer | The order does not change silently and the new product can have its own document. | Adding it and notifying: the product would be left without a boleta |
| Can the buyer remove or change products by message on an order already confirmed or paid? | No, only add; the rest goes to the seller as «Revisa el chat». | Product reviewer | Removing something paid means returning money, which is agreed in the chat. | Allowing everything: a misread message could lower a paid order |
| When a rejected document reopens an order and the buyer already has a newer one, what happens with its unresolved product? | It ends, like the pendings of any order that is not the most recent. | Coordinator, during implementation | Items always go to the most recent open order, and that is today's rule for other orders. | Reviving it on an order that no longer receives messages |

Routine decisions, accepted by the reviewer without objection:

- The setting is called «Cierre de pedidos», has its own entry on web and in the app's Configuración, and only whoever manages settings sees it.
- The change applies at once to every order, also earlier ones: with «Al despachar», an old paid order never marked as sent receives the buyer's next product. The screen asks to mark orders as sent.
- What is added to an order with its stock already deducted takes its stock at once, before the difference is paid, as when editing by hand.
- The buyer does not confirm the checkout again; the same link shows the total, what was paid and the balance.
- The approval of a receipt sent before an addition from the chat, by a message or by the seller, opens without an amount.
- The first addition after a confirmation or payment always notifies the seller, also when Yoyos answered; the next ones wait for the review.
- The automatic reply says what was paid and what is left only with a confirmed payment and no receipt to be reviewed.
- The difference is reviewed by hand: the payment reader does not confirm it automatically, as today with any second payment.
