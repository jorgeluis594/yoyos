# Delivery paid at destination without a price: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered both questions (the founder confirms them in the pull request). 2026-12-14. Extends the delivery paid at destination (PR #586) and the extra fee per option (PR #589), both in [delivery.md](../delivery.md), [checkout.md](../checkout.md), [orders.md](../orders.md) and [order-view.md](../order-view.md). Changes them when merged. Technical design: [pago-destino-sin-precio-technical.md](pago-destino-sin-precio-technical.md). No Todoist task.

## Problem and situation

A store in Lima sends to provinces through Shalom, and Shalom charges the freight to the receiver when the package is picked up. The amount depends on weight, size and the agency: the store does not know it when the buyer orders. Today the seller has to type a price on every home or agency option, so for this option they type an invented figure (S/ 12.00, «más o menos») or S/ 0.00. With S/ 12.00 the checkout tells the buyer «La entrega cuesta S/ 12.00 y se paga en destino.» and the buyer arrives at the agency expecting S/ 12.00 and pays S/ 18.00. With S/ 0.00 the zone list says «Entrega gratis», and the seller distrusts the screen. Either way the order records an amount nobody agreed.

## Goal

The seller configures a home or agency option paid at destination without typing a price, and the buyer, the seller and every order screen show that the delivery «Se paga en destino» without an amount, adding nothing to the total. Hypothesis: options paid at destination stop carrying invented prices; it would show in the share of at-destination options saved without a price, and in fewer chats where the buyer asks why the courier charged a different amount.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller setting up a courier that charges the receiver | Save the option without inventing a price | Configuración → Entregas → zone editor, web and mobile |
| Buyer who opened the order link from WhatsApp | Choose the delivery knowing it is paid on arrival, with no false amount, and see a total that does not include it | Checkout (web) |
| Seller assigning or reviewing a delivery | See the same «Se paga en destino» on the order and an honest total | Order view and delivery form (web), new order, order delivery and order detail (mobile) |

## First-version scope

- Home and agency options: the price may be left empty when the option's «Pago en destino» is on. A prepaid option still requires a price (S/ 0.00 allowed, meaning free delivery as today).
- Every place that shows a delivery amount shows «Se paga en destino» instead for a delivery without a price: zone list, seller rate lists, checkout rate and agency lists, checkout summary, closing and paid sentences, order view, mobile order screens.
- The order records that its delivery has no agreed price; it charges nothing for it, as any delivery paid at destination.
- The extra fee of the option works unchanged (its own amount and its own «Pago en destino»).
- Web and mobile, same behavior.
- Every new or changed text has its Portuguese version next to the Spanish one, like every zone editor, checkout and order view text; no Spanish-only string. The texts of both languages are in [Texts](#texts).

## Out of this version

- Recording on the order the amount the courier actually charged. The buyer pays the courier directly and the business never receives that money; it is settled in the chat. Trigger: sellers asking to see what their buyers paid at destination.
- A price range or an «approximate» price («desde S/ 10.00»). Trigger: buyers asking in chat before ordering, often enough to be seen.
- Cash on delivery of the products (collecting the order total at destination) stays deferred as today; this feature only touches the delivery price.
- Store pickup: it has no price and no «Pago en destino»; nothing changes.

## Flow

1. The seller opens Configuración → Entregas → **Editar** on a zone and adds or edits an agency option «Shalom».
2. They turn on «Pago en destino»; the price loses its required mark. They leave «Tarifa de la opción (S/)» empty. The hint under the price reads «Ingresa 0 para entrega gratis. Con pago en destino puedes dejarla vacía si el courier la cobra al recibir.»
3. **Guardar zona**. The zone list shows the option with «Se paga en destino» in the amount column.
4. The buyer opens the order link, chooses Arequipa → Arequipa → Cercado and «Envío a agencia». Each agency of «Shalom» shows «Se paga en destino» where the price goes.
5. The summary shows «Subtotal de productos S/ 89.90», «Entrega» with «Se paga en destino» and «Total a pagar S/ 89.90». The buyer confirms and pays S/ 89.90.
6. After sending the receipt, the closing screen says «La entrega se paga en destino.»
7. The seller opens Pedido #1042: «Entrega» shows «Se paga en destino», total S/ 89.90.

Alternative paths:
- The seller turns «Pago en destino» off while the price is empty: **Guardar zona** marks the price with «Escribe la tarifa. Solo puede quedar vacía con pago en destino.», shows the zone-level validation message next to **Guardar zona** and keeps the whole draft.
- The seller gives a price to an option that had none (or empties it) while a buyer has the checkout open: the buyer's confirmation is refused and the checkout re-quotes, as with any price change today.
- The seller assigns the delivery from the order (web delivery form, mobile order delivery): the rate shows «Se paga en destino» and the estimated total adds nothing for it.

## Screens

**Zone editor (web and mobile), option block:**
- «Tarifa de la opción (S/)» may be empty only while the option's «Pago en destino» switch is on. The switch stays where it is, right after the price.
- The price's required mark follows the switch: shown while «Pago en destino» is off, gone while it is on. Reason: a required mark on a field the hint says can stay empty contradicts the hint.
- The switch's hint changes so it no longer says the rate «se muestra en el pedido» (there may be no rate) and does not repeat the price hint: «Tu cliente paga la entrega al courier al recibir su pedido. No se suma al total que te paga.» The price hint speaks about the price, the switch hint about who pays.
- Hint (always visible): «Ingresa 0 para entrega gratis. Con pago en destino puedes dejarla vacía si el courier la cobra al recibir.»
- Error on save, under the price, when it is empty and «Pago en destino» is off: «Escribe la tarifa. Solo puede quedar vacía con pago en destino.» The rest of the draft is kept; the field is marked.
- The zone-level validation message next to **Guardar zona** appears too, so a seller with several options who saves from the bottom of a long editor sees why nothing was saved: on web today's «Revisa el nombre, los distritos y las opciones de la zona.»; on mobile the existing message changes to «Revisa el nombre, los distritos y las tarifas de la zona.» (short, because the field error already names the cause) An invalid amount keeps today's error «Ingresa un importe no negativo con hasta dos decimales.»
- A new option opens with the price empty, as today; it is not prefilled with 0.
- Turning the switch off does not fill or clear the price.

**Zone list (web and mobile):**
- Option with a price: unchanged («Shalom · Agencia · Pago en destino», amount at the right).
- Option without a price: «Shalom · Agencia» with «Se paga en destino» in the amount column (mobile: «Shalom · Agencia · Se paga en destino»). The «· Pago en destino» mark is not repeated on that line. The extra fee line underneath is unchanged.

**Checkout, rate and agency lists:**
- A home rate or an agency entry without a price shows «Se paga en destino» where the price goes. Entries with a price are unchanged.
- Order as in the [Rules](#rules): today's order, with every entry without a price after every entry with one.

**Checkout, «Conservar entrega actual»:**
- For a kept delivery without a price, the notice «Se conserva la entrega y el importe ya asignados.» becomes «Se conserva la entrega ya asignada. Se paga en destino.» (there is no amount to keep). Deliveries with a price keep today's notice.

**Checkout, summary card:**
- «Entrega» with «Se paga en destino» in the amount column, in the secondary text color; no «Pago en destino» mark under the label (it would say the same twice). The total row adds nothing for it.
- Extra fee row unchanged.

**Checkout, closing screen and paid state:**
- Only the delivery at destination, without a price: «La entrega se paga en destino.»
- Delivery without a price and extra fee at destination: two sentences, «La entrega se paga en destino. También se paga en destino: Embalaje S/ 5.00.» Reason: a list «Entrega · Embalaje S/ 5.00» lets the buyer read S/ 5.00 as the amount of both and arrive at the agency expecting to pay S/ 5.00 for everything; the delivery's sentence carries no amount and the fee's amount sits alone in its own sentence.
- Delivery without a price and prepaid extra fee: «La entrega se paga en destino.» (the fee is in the total).
- Deliveries with a price keep today's sentences.

**Order view (web) and order detail (mobile):**
- Delivery summary: «Entrega» row with «Se paga en destino» in the amount column; the total is subtotal plus the fee when it is charged.
- Web «Pago» panel: its own «Entrega» row, which today shows the destination fee with the «Pago en destino» mark under the label, shows «Se paga en destino» in the amount column without the mark; the panel's total and balance add nothing for it.
- The mobile delivery summary line reads «Entrega: Se paga en destino» instead of «Pago en destino: S/ 12.00».

**Seller delivery forms (web rated delivery form, mobile new order and order delivery):**
- The rate shows «Se paga en destino» instead of the amount; the estimated total adds nothing for the delivery.

## Rules

| Aspect | Behavior |
| --- | --- |
| When the price may be empty | Only on a home or agency option with «Pago en destino» on. A prepaid option without a price is refused on save, on web, mobile and core. |
| Empty versus zero | Empty means «no price agreed, the courier charges it at destination». S/ 0.00 is still a price: with prepaid it is free delivery («Entrega gratis»). They are never converted into each other. |
| S/ 0.00 with «Pago en destino» | Accepted as today, a known outcome: the checkout shows «Entrega S/ 0.00» with the «Pago en destino» mark and, after paying, «La entrega cuesta S/ 0.00 y se paga en destino.» It is not refused nor turned into «no price». Reason: it was already possible, refusing it adds a rule for a case the new empty price replaces, and the hint already says what empty is for. |
| Never free | A delivery without a price is never shown as «Gratis» or «Entrega gratis», and never as S/ 0.00. |
| Total | The order total is items plus the extra fee when it is paid in the checkout. A delivery without a price adds nothing, like any delivery paid at destination. Core computes it; the browser and mobile add nothing. |
| One text | Wherever a delivery amount would appear, a delivery without a price shows «Se paga en destino». The «Pago en destino» mark is used only next to an amount. |
| Order of rates | Today's order, with «no price» after every price and today's tie-breaks. Quotation and rate lists: method (home first), price, ID; rates without a price go after every priced rate of the same method, among themselves by ID. Checkout agencies within a level: price, agency name, courier name; agencies without a price go after every priced one, among themselves by agency name, then courier name. |
| Agency in several options | Shown once with the option of lowest price, as today; a priced option always wins over one without a price; between options without a price, today's tie-break: the option whose name sorts first. Confirming stores that option. |
| Price change before confirming | Going from a price to no price, or the reverse, is a change of agreement: the buyer's confirmation is refused, the checkout re-quotes and shows the current delivery, with the form intact. |
| Extra fee | Unchanged and independent: an option without a price may have a fee, prepaid or at destination. |
| Invoices, assistants, sales | Unchanged: they read what the business charges, which for this delivery is nothing. No «Entrega» line on the receipt. |
| Dispatch | Labels and courier exports do not print delivery prices; nothing changes. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Save a zone with a prepaid option without a price | The price field marked with «Escribe la tarifa. Solo puede quedar vacía con pago en destino.» and the zone-level validation message next to **Guardar zona**, draft intact, nothing saved | Type a price or turn «Pago en destino» on |
| Save a zone: success, not sent, in doubt, version conflict | Today's behavior of the zone editor | Today's remedies |
| Buyer confirms after the option gained or lost its price | Today's re-quote notice; the delivery shows its current price or «Se paga en destino» | Confirm again |
| Seller assigns from the order after the same change | Today's «rate no longer available» handling; the rates reload | Choose again |
| Confirm or assign in doubt | Today's behavior; nothing specific to this feature | Today's remedies |

## Information that is kept

- The option keeps its price or no price, and its «Pago en destino», as current configuration.
- The rate and the order copy «no price» as part of what was agreed: an order assigned without a price keeps showing «Se paga en destino» even if the seller later sets a price on the option, and the reverse.
- Orders and options that exist today all have a price; they are unchanged. There are no customers in production, so there is no transition.

## Vocabulary

- **Delivery without a price:** a home or agency delivery paid at destination whose amount the store does not know; shown as «Se paga en destino».
- **«Pago en destino»:** the agreement mark (switch and label). **«Se paga en destino»:** the text shown in place of an amount. One is the agreement, the other replaces the missing number.

## Closed decisions

| Decision | Why |
| --- | --- |
| The price may be empty only with «Pago en destino» | A prepaid delivery without a price would charge the buyer nothing for something the store pays; free delivery is written as S/ 0.00. |
| Empty and S/ 0.00 are different | S/ 0.00 means free; empty means unknown. Mixing them reintroduces «Gratis» for paid deliveries. |
| No price is never shown as an amount | An invented or zero amount is what this feature removes. |
| No new state or step | «No price» is how a delivery is shown, not a state; nobody filters or acts on it. |

## Acceptance criteria

1. The seller saves the zone «Provincias» with an agency option «Shalom», «Pago en destino» on and the price empty: it saves, and the list shows «Shalom · Agencia» with «Se paga en destino» in the amount column, on web and mobile.
2. The seller turns «Pago en destino» off on that option and taps **Guardar zona**: nothing is saved, the price shows «Escribe la tarifa. Solo puede quedar vacía con pago en destino.» and the rest of the draft is intact.
3. A prepaid home option «Motorizado» with S/ 0.00 still shows «Entrega gratis» and the checkout shows it as free.
4. A buyer of Pedido #1042 (items S/ 89.90) in Cercado de Arequipa chooses an agency of «Shalom» without a price: the list shows «Se paga en destino», the summary shows «Entrega» «Se paga en destino» and «Total a pagar S/ 89.90»; after sending the receipt the closing screen says «La entrega se paga en destino.»
5. Same order, the option has a prepaid fee «Embalaje» S/ 5.00: the total is S/ 94.90 and the closing screen says «La entrega se paga en destino.»
6. Same order, the fee is paid at destination: the total is S/ 89.90 and the closing screen says «La entrega se paga en destino. También se paga en destino: Embalaje S/ 5.00.»; no sentence or list puts the delivery next to the S/ 5.00 as if it were one amount.
7. While the buyer has the checkout open, the seller sets S/ 15.00 on the option: the confirmation is refused, the checkout re-quotes and shows S/ 15.00 with the «Pago en destino» mark, with the buyer's data intact.
8. The seller opens Pedido #1042 on web and on mobile: «Entrega» shows «Se paga en destino», the total is S/ 89.90, and no screen shows «Gratis» or S/ 0.00 for the delivery.
9. The seller later sets S/ 15.00 on the option: Pedido #1042 keeps showing «Se paga en destino».
10. Agencia Shalom Cercado is in a priced option «Shalom S/ 12» and in an option without a price: the buyer sees it once, at S/ 12.00 (with the «Pago en destino» mark if that option is at destination), and confirming stores «Shalom S/ 12».
11. In Cercado de Arequipa the home rates are «Reparto Arequipa» without a price and «Olva» S/ 10.00, and two agencies without a price «Shalom Cercado» and «Shalom Arequipa Centro»: «Olva» is listed before «Reparto Arequipa», and «Shalom Arequipa Centro» before «Shalom Cercado», both after any priced agency of the same level.
12. A seller on mobile with three options turns «Pago en destino» off on the second, whose price is empty, and taps **Guardar zona**: the second price is marked with «Escribe la tarifa. Solo puede quedar vacía con pago en destino.», the zone-level message appears next to **Guardar zona**, and nothing is saved.
13. The buyer of an order whose saved delivery has no price opens the checkout: «Conservar entrega actual» shows «Se conserva la entrega ya asignada. Se paga en destino.»
14. An option with «Pago en destino» and S/ 0.00 still saves; the checkout shows «Entrega S/ 0.00» with the mark and the closing screen «La entrega cuesta S/ 0.00 y se paga en destino.»
15. The web order view of Pedido #1042: the «Pago» panel's «Entrega» row shows «Se paga en destino» and its total is S/ 89.90.
16. With the interface in Portuguese, the checkout of Pedido #1042 shows «Paga-se no destino» in the summary and «A entrega é paga no destino.» after paying; no Spanish text appears.
17. The boleta of Pedido #1042 has no «Entrega» line, and the assistants report a delivery charge of S/ 0.00 for it.

## Texts

Spanish and Portuguese (pt-BR) of every new or changed text. The fee name is the seller's text and is not translated.

| Where | Spanish | Portuguese |
| --- | --- | --- |
| Amount text for a delivery without a price | «Se paga en destino» | «Paga-se no destino» |
| Closing and paid, delivery only | «La entrega se paga en destino.» | «A entrega é paga no destino.» |
| Closing and paid, with fee at destination | «La entrega se paga en destino. También se paga en destino: Embalaje S/ 5.00.» | «A entrega é paga no destino. Também se paga no destino: Embalaje S/ 5.00.» |
| «Conservar entrega actual» notice | «Se conserva la entrega ya asignada. Se paga en destino.» | «A entrega já atribuída é mantida. Paga-se no destino.» |
| Price hint | «Ingresa 0 para entrega gratis. Con pago en destino puedes dejarla vacía si el courier la cobra al recibir.» | «Digite 0 para entrega grátis. Com pagamento no destino, pode deixá-la vazia se a transportadora cobrar na entrega.» |
| «Pago en destino» switch hint | «Tu cliente paga la entrega al courier al recibir su pedido. No se suma al total que te paga.» | «Seu cliente paga a entrega à transportadora ao receber o pedido. Ela não entra no total que ele paga a você.» |
| Price error | «Escribe la tarifa. Solo puede quedar vacía con pago en destino.» | «Digite a tarifa. Ela só pode ficar vazia com pagamento no destino.» |
| Mobile zone-level validation message | «Revisa el nombre, los distritos y las tarifas de la zona.» | «Revise o nome, os distritos e as tarifas da zona.» |
| Mobile delivery summary line | «Entrega: Se paga en destino» | «Entrega: Paga-se no destino» |

## Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Can the seller record on the order what the courier actually charged? | No. | Reviewer (product gate, rounds 1 and 2) | The buyer pays the courier directly and the business never receives that money; a field would add a correction rule and a second meaning of the delivery cost for a number nobody in Yoyos reads. | An optional amount on the order's delivery, shown with «Pago en destino». |
| 2. When a rate without a price competes with a priced one, which goes first? | The priced one; «no price» goes after every price, keeping today's tie-breaks. | Reviewer (product gate, rounds 1 and 2) | A delivery without a price must never look like the cheapest or a free choice; it fits today's «lowest price» agency deduplication. | Treating «no price» as S/ 0.00 and listing it first. |

Decided unless objected:
- The text in place of the amount is «Se paga en destino» everywhere (zone list, rate lists, checkout summary, order screens, «Pago» panel); the «Pago en destino» mark is not repeated on the same line.
- Closing and paid sentences: «La entrega se paga en destino.»; with a fee at destination, «La entrega se paga en destino. También se paga en destino: Embalaje S/ 5.00.»
- Price hint, switch hint, price error and mobile zone-level message as in [Texts](#texts); the price's required mark follows the «Pago en destino» switch.
- S/ 0.00 keeps meaning free delivery and is never turned into «no price», nor the reverse; S/ 0.00 with «Pago en destino» stays accepted with today's display.
- Turning «Pago en destino» off does not clear or fill the price; the save explains what is missing at the field and at zone level.
- An order keeps the «no price» it was assigned with, even if the option later gets a price.
- No migration: every existing option and order has a price.
