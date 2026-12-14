# Extra fee on delivery options: product definition

**Status:** definition ready to implement. Product gate approved in round 2 (2026-12-14); mocks in `~/yoyos-landing-capturas/cargo-adicional/`. 2026-12-14. Extends [Delivery](../delivery.md) (zones, options, «Pago en destino») and [Checkout](../checkout.md#amounts). Source: a seller's message to her team, «para el envío Shalom estamos cobrando 5 soles por concepto de embalaje a todos los pedidos», and the founder's answers of 2026-12-14. No Todoist task yet.

## Problem and situation

A clothing store ships most orders through Shalom and charges S/ 5.00 of packaging (bags, tape, labels) on every Shalom order. The owner tells the team in a WhatsApp group, and each seller has to remember to ask for the S/ 5.00 in the chat. In Yoyos the only amount of an option is its price, so the seller either adds the S/ 5.00 to the price, and the buyer sees S/ 17.00 «Entrega» instead of what the courier charges and the receipt has no packaging line, or forgets it. Some stores collect such an amount when the buyer pays the order; others have it collected at destination together with the freight.

## Goal

The seller configures once, on each delivery option, an extra fee with the name the business uses («Embalaje», «Gestión»…) and its own way of payment: paid in the checkout, so it is added to the total and to the receipt, or paid at destination, so it is shown but not added. Every order with that option carries it without anyone typing it.

Hypothesis: if it works, the seller stops asking for the packaging amount in the chat and the order is paid in one transfer; it would show in fewer orders with a second small payment.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller setting up how the store ships | Say once that Shalom carries S/ 5.00 of «Embalaje» and how it is paid | Configuración → Entregas → zone editor, web and mobile |
| Buyer who opened the order link from the chat | Know what they pay the store now and what they pay at destination | Checkout |
| Seller recording or editing an order | See the fee applied without typing it, and issue a receipt that matches what was collected | Web order view, «Nueva venta» and receipt dialog; mobile new order, delivery assignment and detail |

## First-version scope

- An extra fee on each home and agency option, next to its price: a name written by the seller, an amount and its own «Pago en destino» switch, independent from the price's switch. Empty or S/ 0.00 means no fee.
- The fee applies to every order assigned to that option, by the buyer in the checkout or by the seller.
- Paid in the checkout: the fee is added to the order total and is a line of the boleta or factura.
- Paid at destination: the fee is shown with the «Pago en destino» mark, is not added to the total and is not in the boleta or factura.
- The checkout summary, the web order view and the mobile order screens show the fee in its own row, apart from «Entrega».
- Store pickup has no fee.

## Out of this version

- Waiving the fee on a single order. Trigger: a seller asks to skip it for a specific customer.
- A fee on store pickup. Trigger: a store asks to charge packaging for pickups.
- A fee that depends on the products (per unit, weight or size). Trigger: a store whose packaging cost changes with the order.
- Several fees on one option, or a fee shared by every option. Trigger: a store with a second fixed charge.

## Flow

1. The seller opens Configuración → Entregas, edits the zone «Lima y provincias» and, in the option «Shalom» (agency, S/ 12.00, price «Pago en destino» on), types «Embalaje» in «Nombre del cargo» and «5» in «Monto del cargo (S/)», and leaves the fee's «Pago en destino» off. Saving the zone saves it.
2. The buyer opens the order link, chooses «Envío a agencia», their district and a Shalom agency. The summary shows «Subtotal de productos» S/ 89.00, «Entrega» S/ 12.00 with «Pago en destino» under the label, «Embalaje» S/ 5.00 and «Total a pagar» S/ 94.00.
3. The buyer confirms and pays S/ 94.00. The closing and paid screens keep «La entrega cuesta S/ 12.00 y se paga en destino.»
4. The seller opens the order: «Pago» shows «Subtotal», «Entrega» S/ 12.00 with «Pago en destino» under the label, «Embalaje» S/ 5.00 and «Total» S/ 94.00; the «Entrega» card keeps «Costo interno» S/ 12.00.
5. The seller issues a boleta: products plus a line «Embalaje» S/ 5.00, total S/ 94.00, no «Entrega» line.

Same option with the fee's «Pago en destino» on: the summary shows «Embalaje» S/ 5.00 with «Pago en destino» under the label, «Total a pagar» S/ 89.00; the closing and paid screens say «Se paga en destino: Entrega S/ 12.00 · Embalaje S/ 5.00.»; the boleta has only the products.

Alternative paths:
- The seller changes the fee's amount or its way of payment while a buyer has the checkout open: the rate is no longer available, the checkout quotes again and shows the new rates with the new total, and nothing is recorded until the buyer confirms again (founder, 2026-12-14).

- The seller assigns Shalom to an order from «Nueva venta»: the fee is added without the seller typing it.
- An order already assigned keeps its fee while its delivery is kept; replacing the delivery applies the option's current fee.

## Screens

**Zone editor, option row (web and mobile):**
- After the price and its «Pago en destino» switch, a group «Cargo adicional (opcional)» with the hint «Se agrega a cada pedido con esta opción, por ejemplo embalaje.»: «Nombre del cargo» (placeholder «Embalaje») and «Monto del cargo (S/)» side by side, like «Nombre que ve el cliente» and «Tarifa de la opción (S/)», and under them its own «Pago en destino» switch with «Tu cliente paga este cargo al recibir su pedido. Se muestra en el pedido, pero no se suma al total que te paga.». The switch is off by default and always enabled; without an amount it saves nothing. Its accessible name is «Pago en destino del cargo adicional», so a screen reader tells it apart from the price's switch. The group is closed by a divider before «Opción activada», which belongs to the whole option.
- The amount accepts comma or period, two decimals, S/ 0.00 or more; empty or S/ 0.00 is saved as no fee. The name is required when the amount is above zero, up to 40 characters, trimmed. A name with an empty or zero amount is refused, so nothing typed is dropped silently. Errors next to each field: «Ingresa un monto válido, por ejemplo 5.00.», «Escribe el nombre que verá tu cliente, por ejemplo Embalaje.» and, on the amount, «Ingresa el monto del cargo o borra el nombre.». The rest of the zone draft is kept.
- The option summary in the zone list adds a second line under the option's line: the fee's name on the left, followed by «· Pago en destino» when it applies («Embalaje · Pago en destino»), and its amount alone in the right column under the price («S/ 5.00»). Mobile shows the same second line as text: «Embalaje · S/ 5.00» or «Embalaje · S/ 5.00 · Pago en destino».
- Saving follows the existing zone save: one lane, conflict with **Recargar configuración**, nothing written on rejection.

**Checkout, summary card:** «Subtotal de productos», «Entrega», the fee row with its name, «Embalaje» in the example (only when above zero) and the total row. Amounts stay alone in the right column; each «Pago en destino» mark goes under its own label. The rate and agency entries show the option price as today, without the fee; the total for the chosen rate comes from core.

**Checkout, closing and paid screens:** one plain sentence for what is paid at destination. Only the delivery: «La entrega cuesta S/ 12.00 y se paga en destino.» (unchanged). When the fee is paid at destination, with or without the delivery: «Se paga en destino: Entrega S/ 12.00 · Embalaje S/ 5.00.» or «Se paga en destino: Embalaje S/ 5.00.», with the fee's name as written. Reason: a name typed by the seller has no known gender, so it is never put after an article.

In the screens below, «Embalaje» stands for the fee's name as the seller wrote it.

**Web order view and «Nueva venta», «Pago» totals:** «Subtotal · 4 unidades»; «Entrega» as today (with a charge, or the cost with «Pago en destino» under the label when the price is paid at destination); «Embalaje» with its amount, only when above zero, with «Pago en destino» under the label when the fee is paid at destination; «Total». With both at destination the two rows each carry their own mark and the total is the subtotal. The unsaved-changes estimate includes the fee of the rate being chosen when it is paid in the checkout. The «Entrega» card keeps «Costo interno» and does not show the fee.

**Mobile delivery assignment footer and new-order review:** they are text lines. Under the existing «Entrega: S/ 12.00» or «Entrega: S/ 12.00 · Pago en destino», one more line «Embalaje: S/ 5.00» or «Embalaje: S/ 5.00 · Pago en destino». The estimated total on the phone includes the fee paid in the checkout.

**Mobile order detail:** after the existing delivery row («Envío al cliente», or the cost with «Pago en destino»), a row with the fee's name and amount, with «Pago en destino» the same way as the delivery row when it applies, then the total.

**Assistants, «Ver pedido»:** besides «entrega cobrada», a fee paid in the checkout appears with its name and amount («Embalaje: S/ 5.00»), so products + delivery charge + fee add up to the total. A fee paid at destination is not shown, like a delivery paid at destination.

**Texts:** every new interface text is written in Spanish and Portuguese, like the rest of the app. The fee's name is the seller's text and is never translated.

**Receipt dialog «Emitir boleta o factura»:** «Detalle» shows a line «Embalaje» only when the fee is paid in the checkout.

## Rules

| Aspect | Behavior |
| --- | --- |
| Where it is set | On each home or agency option, by the seller: name, amount and its own «Pago en destino». Two Shalom options in two zones each carry their own fee. |
| Independent from the price | The price and the fee each have their own «Pago en destino». The four combinations are allowed. |
| Total | Products + price (when paid in the checkout) + fee (when paid in the checkout). Products S/ 89.00, Shalom S/ 12.00 at destination, fee S/ 5.00 in the checkout: S/ 94.00. Both at destination: S/ 89.00. Both in the checkout: S/ 106.00. |
| Name | Written by the seller per option, required with an amount above zero, up to 40 characters. The buyer, the order and the receipt show it as written. |
| Receipt | A line with the fee's name («Embalaje») when it is paid in the checkout, taxed like «Entrega». A fee paid at destination never appears. |
| Sales summary and assistants | Count only the fee paid in the checkout, as money the store collects; never in a product. In the sales summary it counts in «Envíos», with the delivery charge (founder, 2026-12-14). «Ver pedido» lists it apart with its name. |
| Applied by | Yoyos, when the option is assigned. Neither the seller nor the buyer types or removes it on an order. |
| Amount | S/ 0.00 or more, two decimals, in soles. S/ 0.00 shows no row anywhere. |
| Change after quoting | A change of amount or of its way of payment makes the rate unavailable and the client quotes again, as for the price's «Pago en destino» (founder, 2026-12-14). A change of name alone refuses nothing: the order records the name as quoted. |
| Store pickup | No fee and no field. |
| Labels and courier exports | Unchanged: they carry no money. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Zone saved with the fee | The option shows the fee on its second line («Embalaje» with S/ 5.00) and the zone saves as today | — |
| Fee invalid (negative, text, three decimals) | «Ingresa un monto válido, por ejemplo 5.00.» under the field, draft intact | Correct and save |
| Name without an amount | «Ingresa el monto del cargo o borra el nombre.» under the amount, draft intact | Type the amount or clear the name |
| Amount without a name | «Escribe el nombre que verá tu cliente, por ejemplo Embalaje.» under the name, draft intact | Type the name and save |
| Zone save not sent or in doubt | Existing zone-save notices and **Reintentar**; the version check prevents a double apply | Retry |
| Settings changed on another device | Existing conflict notice with **Recargar configuración** | Reload and keep the draft |
| Buyer confirms after the fee changed (amount or way of payment) | Existing rate-unavailable behavior: the checkout quotes again with the new rates and total, the buyer's data intact | Choose and confirm |
| Seller saves an order after the fee changed | Existing rate-unavailable rejection in the order view or mobile, with the edits intact and the delivery to choose again | Choose the rate again and save |

## Information that is kept

- The fee's name, amount and way of payment are part of what was agreed: they are copied into the order when the option is assigned and do not change if the seller edits or disables the option later. Keeping the delivery keeps its fee; replacing it uses the current fee.
- Orders assigned before this feature have no fee. There are no businesses in production, so no conversion is designed.
- The fee on the option is account data, like the price.

## Vocabulary

- **Cargo adicional (extra fee):** a fixed amount, with a name the seller writes («Embalaje» in the examples), added to every order shipped with an option. It is not the delivery price. «Cargo adicional» is the name of the group in the zone editor; buyers and receipts only ever see the fee's own name.
- **Pago en destino:** said of the price or of the fee, each on its own: the buyer pays it on delivery or pickup, so it is not in the total nor in the receipt.

## Closed decisions

| Decision | Why |
| --- | --- |
| The fee lives on the option, next to the price | The case is per courier (Shalom), and Shalom and Olva are both agency options (founder, 2026-12-14) |
| The fee has its own «Pago en destino», independent from the price's | A store may have the freight paid at destination and collect packaging in the checkout, or the other way round (founder, 2026-12-14) |
| A fee paid in the checkout adds to the total and is a receipt line; one paid at destination does neither | The receipt and the total show only what the store collects (founder, 2026-12-14) |
| The fee is shown in its own row, never added to «Entrega» | The buyer sees the courier price and the fee apart (founder, 2026-12-14) |
| The seller names the fee per option | Each business calls it differently (founder, 2026-12-14) |
| A fee paid in the checkout counts in «Envíos» of the sales summary and assistants | No new figure (founder, 2026-12-14) |
| No per-order waiver | The seller charges it «a todos los pedidos» |

## Acceptance criteria

1. The seller sets «Embalaje» S/ 5.00, fee paid in the checkout, on the Shalom option (S/ 12.00, price «Pago en destino») on mobile; the web zone list shows the second line «Embalaje» with S/ 5.00 in the right column after reloading.
2. A buyer with S/ 89.00 of products chooses a Shalom agency: «Entrega» S/ 12.00 with «Pago en destino», «Embalaje» S/ 5.00, «Total a pagar» S/ 94.00; after confirming, the payment box asks for S/ 94.00.
3. Same with the fee's «Pago en destino» on: «Embalaje» S/ 5.00 with «Pago en destino», «Total a pagar» S/ 89.00; after the receipt is sent the closing screen says «Se paga en destino: Entrega S/ 12.00 · Embalaje S/ 5.00.»
4. A prepaid Olva option at S/ 10.00 with fee S/ 5.00 paid in the checkout and S/ 89.00 of products: total S/ 104.00.
5. A home option without fee: no «Embalaje» row; total is products plus price.
6. The boleta of the order in criterion 2 has a line «Embalaje» S/ 5.00 and no «Entrega» line; the boleta of the order in criterion 3 has only the products.
7. The seller changes the Shalom fee to S/ 6.00 while the buyer has the checkout open with S/ 94.00: confirming records nothing, the checkout quotes again and shows «Total a pagar» S/ 95.00 with «Embalaje» S/ 6.00, and the buyer's data is kept.
8. The seller assigns Shalom to an order from «Nueva venta» on web: «Pago» shows «Embalaje» S/ 5.00 before and after saving.
9. An order with Shalom and fee S/ 5.00 keeps S/ 5.00 after the seller changes the option's fee to S/ 7.00 and edits the recipient's phone.
10. A business names its fee «Gestión» on an Olva option: checkout, order and boleta show «Gestión», never «Embalaje».
11. The seller types «S/ 3» of amount with an empty name: «Escribe el nombre que verá tu cliente, por ejemplo Embalaje.» shows under the name and the zone is not saved.
12. Web «Pago» of an order with Shalom S/ 12.00 and «Embalaje» S/ 5.00 both at destination and S/ 89.00 of products: «Entrega» S/ 12.00 and «Embalaje» S/ 5.00, each with «Pago en destino» under its label, and «Total» S/ 89.00.
13. The mobile delivery assignment with the Shalom option of criterion 1 shows «Entrega: S/ 12.00 · Pago en destino» and «Embalaje: S/ 5.00», and the order detail shows the «Embalaje» row with S/ 5.00 and total S/ 94.00.
14. The day's sales summary with the orders of criteria 2 and 3 counts S/ 5.00 in «Envíos» (only the fee paid in the checkout); «Ver pedido» of the first lists «Embalaje: S/ 5.00» and of the second lists no fee.
15. The seller edits an order with Shalom on web after the fee went from S/ 5.00 to S/ 6.00 and saves keeping the delivery: the order keeps S/ 5.00. Replacing the delivery with a home option without fee removes the «Embalaje» row and the total drops by S/ 5.00.
16. The seller types «Embalaje» as name with an empty amount: «Ingresa el monto del cargo o borra el nombre.» shows and the zone is not saved.
17. The seller types «-2» in «Monto del cargo (S/)»: the error shows under the field, the zone is not saved and the other fields keep what was typed.

## Decided unless objected

- The fee's «Pago en destino» is off by default.
- Rate and agency entries in the checkout show the price without the fee; the summary row and the total from core include it.
- The «Entrega» card of the order keeps «Costo interno»; the fee is in «Pago».
- The receipt line is taxed like «Entrega» (IGV 18 %).

- No per-order waiver and no fee for store pickup.
- Orders assigned before the feature have no fee; no data conversion.
