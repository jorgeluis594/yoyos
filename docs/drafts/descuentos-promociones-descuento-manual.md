# Discounts (product promotions, free delivery and manual discount): product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered the four questions (the founder confirms them in the pull request). 2026-12-23. Yoyos has no discounts today; the only price rule is the price by quantity of [volume-prices.md](../volume-prices.md). This document extends that rule and changes, when merged, [orders.md](../orders.md), [order-view.md](../order-view.md), [order-review.md](../order-review.md), [checkout.md](../checkout.md), [delivery.md](../delivery.md), [public-catalog.md](../public-catalog.md), [message-to-order.md](../message-to-order.md), [electronic-invoicing.md](../electronic-invoicing.md), [assistants.md](../assistants.md), [products.md](../products.md), [volume-prices.md](../volume-prices.md) (it says there is no discounts module and that buyers see no struck-through price) and `docs/access.md` (which arrives with PR #661). Todoist task: 6jFQV5RM82rPVRJ3; where this document and the explanatory artifact linked there differ, the task prevails (the artifact's content could not be read: without a session it returns an empty page).

## Problem and situation

A clothing store wants its polos 20 % off until Sunday. Today the owner edits the price of each variant on Friday and must remember to restore it on Monday; the catalog shows S/ 40.00 with no sign that it was S/ 50.00, so the buyer does not know it is an offer. On Saturday a regular customer asks in the chat for «una rebajita»: the seller agrees on S/ 72.00, but the order says S/ 80.00, so the link, the balance and the boleta do not match what was agreed and the order never reads as paid. The store also announces «envío gratis desde S/ 100» in its stories and then the checkout charges the delivery anyway. In the three cases the amount agreed and the amount in Yoyos differ, and the seller explains the difference by hand.

## Goal

The administrator creates promotions that apply by themselves, whoever sells gives a discount inside an order, and the buyer sees the reduction before buying. Catalog, cart, chat orders, sale, checkout, order, receipts and reports show the same total.

Hypothesis: sellers stop editing prices for a few days and stop charging an amount different from the order's. It would show in orders that carry a discount instead of ending with an unexplained balance, and in fewer sale price edits that are reverted days later.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator preparing a weekend offer | Lower some products for some days without touching their prices | «Descuentos», web |
| Administrator who wants larger orders | Give the delivery from a minimum purchase, only where it is worth it | «Descuentos», web |
| Administrator with sellers | Decide how much a seller can lower without asking | «Descuentos», web |
| Whoever sells, with the customer waiting in the chat | Record the discount just agreed | «Nueva venta» and the order, web and mobile |
| Buyer who opened the catalog or an order link | See the reduction, what is missing for free delivery and one honest total | Catalog, cart and checkout, web |

## First-version scope

- One calculation for every place that charges, next to the price by quantity. Core decides; what the seller's screens and the catalog cart show before saving is an estimate made with the same calculation. The buyer's checkout never estimates: every amount and total comes from core, as today.
- Automatic product promotion: percentage or amount per unit, chosen products, start and end dates, switch-off.
- Automatic free delivery: minimum purchase, optional zones, dates, switch-off.
- Manual discount: percentage or amount, on a product or on the order, on web and mobile, with who gave it and an optional reason; a cap in percentage for sellers.
- What was applied is kept in the order and shown in catalog, cart, checkout, order, order review, receipts, assistants' order tools and sales figures.
- Spanish and Portuguese texts everywhere, as in the rest of the product.

Everything ships as one feature in one final pull request to `main`, after PR #661 is in `main`. Work order: calculation and order; promotions with catalog and cart; free delivery with checkout; manual discount with permissions and cap; receipts and figures.

**Meeting points with other tasks**

| Task | Meeting point |
| --- | --- |
| Roles and permissions (PR #661, 6jFQ7xmPcXpvvCcV) | Discounts only add permissions to its two roles, «Administrador» and «Vendedor». No other role system exists |
| In-store sale, POS (6jFQCR52rFgCjfv3) | It applies no discount, automatic ones included, until its own task adds them. It must be able to use this calculation without copying it |
| Live mode (does not exist) | Whether a promotion is active is decided in one single place, so a live can become another reason to activate it |

## Out of this version

| Left out | Trigger to revisit |
| --- | --- |
| Discount codes, 2x1, activation by live mode, a maximum to reduce from the delivery, giving the delivery by hand, promotions by category or customer, price lists, points, free rules, discounts in the in-store sale, a report of results per promotion | Closed by the founder in the task; each returns only as its own task |
| A promotion for «the whole store» in one tap | Administrators choosing more than a few dozen products each time |
| Hours in the dates | A store asking for flash offers |
| Deleting or duplicating a promotion | A list hard to read because of old promotions |
| Promotional prices in the assistants' product tools | Owners asking their assistant for the price of the day. The tools keep showing the sale price |
| Reading a buyer's «2 en 80» against the promotional price | Chat reading errors caused by it. It keeps comparing with the sale price |

None of these has a risk of loss, duplication or blocking. Free orders (gifts, replacements) are also out, because every order must charge something for its products; they return as their own task if a store asks for them.

## Flow

**Product promotion**

1. The administrator opens Descuentos → **Nuevo descuento** → **Promoción de producto**.
2. Types the name, chooses percentage or amount per unit, the products and the dates (today is the default start), and presses **Crear promoción**.
3. From 00:00 of the first day the catalog shows the previous price struck through and the reduced one, and every new order takes it.
4. It ends by itself at 23:59 of the last day, or before if the administrator switches it off. Existing orders do not change.

**Free delivery**

1. The administrator creates it with the minimum purchase, all zones or some, and the dates.
2. The buyer's cart says how much is missing. In the checkout, the options it covers show the delivery struck through and «Gratis».

**Manual discount**

1. While selling or in a saved order, the seller taps **Descuento** on a product or **Agregar descuento** in the totals.
2. Types the value (percentage is the default) and, if they want, the reason. The form shows at once how much it takes off and what remains.
3. **Aplicar descuento** puts it in the sale; it is saved with **Guardar venta** or **Guardar cambios**.

**Paths that matter**

- A discount above the seller's cap is not applied; the form says the maximum and keeps what was typed.
- An edit that loses the free delivery asks before saving.
- A change that would leave nothing to charge for the products, or a seller's edit that puts a discount above their cap, is not saved; the notice offers to remove the discounts.
- The buyer's total changed before confirming: the checkout shows the new one and asks to confirm again.

## Screens

### «Descuentos» (web)

Menu entry after «Ventas», only for who can manage discounts. One list and one card.

- **List:** name, type («Promoción» or «Entrega gratis»), value («20 %», «S/ 10.00 por unidad», «Desde S/ 100.00»), dates («20 dic – 27 dic», or «Desde 20 dic · Sin fecha de fin»), state and, on each row, **Editar** and **Apagar** or **Encender**. Active first, then scheduled, switched off and ended; within each, the newest first. Twenty per page. An amount promotion that some price does not reach adds «No se aplica a 1 producto» under its name.
- **Main action:** **Nuevo descuento**, with **Promoción de producto** and **Entrega gratis**.
- **States:** empty «Aún no tienes descuentos. Crea una promoción o regala la entrega desde cierto monto.» with **Nuevo descuento**; loading, the list skeleton; error «No se pudieron cargar los descuentos.» with **Reintentar**.
- **Switching off** always asks, and says what happens to existing orders:

| Type | Title and message | Buttons | Toast |
| --- | --- | --- | --- |
| Promotion | «¿Apagar Semana del polo?» «Los pedidos nuevos ya no tendrán esta rebaja. Los que ya existen no cambian.» | **Apagar promoción** / **Mantener activa** | «Promoción apagada.» |
| Free delivery | «¿Apagar Entrega gratis Lima?» «Los pedidos que aún no tienen entrega elegida pagarán la entrega, aunque ya hayas compartido su enlace. Los que ya tienen entrega gratis no cambian.» | **Apagar entrega gratis** / **Mantener activa** | «Entrega gratis apagada.» |

- **Switching on** is offered while the last day has not passed, or always without an end date. It needs no confirmation: «Promoción encendida.» or «Entrega gratis encendida.».
- **Card «Descuento de los vendedores»:** field «Máximo por pedido» in %, hint «Déjalo vacío para que los vendedores no puedan dar descuentos.», **Guardar** and toast «Máximo guardado.». Error «Escribe un porcentaje entero de 1 a 100.». It loads and fails apart from the list («No se pudo cargar el máximo.» with **Reintentar**), and saving it follows the same failures as a promotion, another administrator's change included.

### Promotion form (web)

- Fields: «Nombre» (up to 60 characters, «Solo lo ve tu equipo.»), «Rebaja» («Porcentaje» or «Monto por unidad») with its value, «Productos», «Desde» and «Hasta».
- **Elegir productos** opens a dialog with search by name and multiple selection, and stays open until **Listo · 3 elegidos**. It lists the active products, hidden ones included because the seller sells them, marked «Oculto». The form lists the chosen ones with their price before and after («S/ 50.00 → S/ 40.00», «Desde …» when variants differ) and **Quitar**. Up to 200 products per promotion (initial value, adjustable).
- Field errors, next to the field: «Escribe un nombre.», «Escribe un porcentaje entero de 1 a 99.», «Escribe un monto mayor que cero, con hasta 2 decimales.», «Debe ser menor que el precio de Llavero (S/ 8.00).», «Elige al menos un producto.», «La fecha final no puede ser anterior a la inicial.».
- **Crear promoción** / **Guardar cambios**. Leaving with changes asks «¿Descartar los cambios?». Toasts «Promoción creada.» and «Promoción guardada.». Editing an active one carries the note «El cambio vale para los pedidos nuevos.».
- A chosen product whose price the amount reaches later is marked «No se aplica: la rebaja llega al precio (S/ 8.00).», with the variant or the quantity when only that one is affected.
- An ended promotion opens read-only.

### Free delivery form (web)

- Fields: «Nombre», «Compra mínima», «Zonas» («Todas las zonas», the default, or «Solo algunas zonas» with the store's delivery zones), «Desde» and «Hasta (opcional)», with «Sin fecha de fin, vale hasta que la apagues.».
- Permanent hint: «No aplica a envíos que se pagan en destino. El cargo adicional se sigue cobrando.».
- Errors: «Escribe una compra mínima mayor que cero.», «Elige al menos una zona.». Without delivery zones the form says «Primero crea tus zonas de entrega.» with **Ir a Entregas**.
- **Crear entrega gratis**; toasts «Entrega gratis creada.» and «Entrega gratis guardada.». Editing an active one carries «El cambio vale también para los pedidos que aún no tienen entrega elegida.».

### «Nueva venta» and the order (web and mobile)

- **Product picker:** a product in promotion shows its price struck through and the reduced one.
- **Product line:** the unit price before the discount struck through, the reduced one and the line total. Under them, one mark: «Promoción Semana del polo · 20 %» or «Descuento 10 % · Rosa Díaz», with the reason when there is one («Cliente frecuente»).
- **Descuento** on a line and **Agregar descuento** in «Pago», under «Subtotal», open the same form: a dialog on web, a sheet on mobile. It has «Porcentaje» or «Monto», the value, «Motivo (opcional)» up to 200 characters with «Solo lo ve tu equipo.», and the result: «Rebaja S/ 8.00. Quedan S/ 72.00.». On a product the amount is per unit and its label says so: «Monto por unidad».
- A seller with a cap reads «Tu máximo para este pedido: S/ 10.00 en total.» and, when the order has other manual discounts, «Ya hay S/ 4.00 en otros descuentos.». The maximum is always the order's whole maximum, never what is left. The same two sentences appear when a value is refused, after «Supera tu máximo.».
- With a discount, the action reads **Editar descuento** and the form adds **Quitar descuento**.
- **Totals**, amounts alone in the right column and marks under the label:

```text
Subtotal · 2 unidades              S/ 80.00
Descuento                         −S/ 8.00
  10 % · Rosa Díaz · Cliente frecuente
Entrega                            S/ 10.00
Total                              S/ 82.00
```

- **Seller's delivery options** (web and mobile): an option covered by free delivery shows its price struck through and «Gratis», with the products and discounts on screen.
- With free delivery, «Entrega» shows in the right column the cost struck through and «Gratis», and under the label «Entrega gratis desde S/ 100.00».
- «Subtotal» is the sum of the lines after their product discounts. Orders without a discount show exactly today's rows.
- On a saved order the discount is a pending change like a quantity: it is edited where and when products are (web in place; mobile inside **Editar**) and goes with the same save, discard and leave rules.
- A seller without a cap defined does not see **Descuento** or **Agregar descuento**. On a manual discount the order already has, they see **Editar descuento**, and its form says «Solo puedes bajar o quitar este descuento.», also as the error when the value typed is higher.
- **Losing the free delivery:** saving opens «Este pedido pierde la entrega gratis» with **Guardar y cobrar entrega** / **Volver**, and the real reason:

| Reason | Message |
| --- | --- |
| The products no longer reach the minimum | «Con S/ 96.00 en productos no llega al mínimo de S/ 100.00. Se cobrará la entrega de S/ 12.00 y el total será S/ 108.00.» |
| The new district, zone or option is not covered | «La opción de entrega elegida no tiene entrega gratis. Se cobrará la entrega de S/ 12.00 y el total será S/ 132.00.» |
| The new option is paid at destination | «La opción de entrega elegida se paga en destino: el cliente pagará la entrega al recibir.», with **Guardar cambios** / **Volver** |

  If the minimum and the option both fail, the minimum is named. Changing to store pickup shows no notice. When the order also has a live document, its sentence («Si guardas los cambios, la boleta no cambia.») goes in the same dialog; there are never two in a row. The order review uses the same notice.
- **Change refused because of the discounts:** nothing is saved, the edit stays, and the dialog offers **Quitar descuentos** / **Volver**:

| Reason | Title and message |
| --- | --- |
| Nothing would be left to charge for the products (anyone) | «Los descuentos cubren todo el pedido» «Quita todos los descuentos dados a mano o cambia los productos.» |
| A seller's product change puts the discounts above the cap | «Los descuentos superan tu máximo» «Con este cambio, los descuentos de S/ 30.00 superan tu máximo para este pedido: S/ 6.00 en total. Quita todos los descuentos dados a mano o pide a quien administra la tienda que haga el cambio.» |
| The same, for a seller without a cap defined | «No puedes guardar este cambio con los descuentos» «Con este cambio, los descuentos de S/ 30.00 pesan más en el pedido. Quita todos los descuentos dados a mano o pide a quien administra la tienda que haga el cambio.» |

  **Quitar descuentos** takes every manual discount out of the edit, without saving: the screen shows the new total and the seller saves as usual. Promotions stay. To keep some of them, the seller presses **Volver** and lowers or removes one by one.

### Catalog and cart (buyer)

- **Product list and product page**, in every theme and private design: the normal price struck through and the reduced price. With variants of different prices, «Desde» shows the lowest reduced price and strikes through that variant's normal price. Screen readers hear «Antes S/ 50.00, ahora S/ 40.00».
- The buyer never sees the promotion's name or its end date.
- **Cart line:** the price that quantity would have without the promotion struck through, the reduced price and the amount. The `rosa` design's «Precio por cantidad» shows each row reduced the same way.
- **Free delivery line**, one, above **Continuar**, only when a free delivery is active and the store charges some delivery:

| Situation | Text |
| --- | --- |
| Minimum not reached, all zones | «Te faltan S/ 20.00 para la entrega gratis.» |
| Minimum not reached, some zones | «Te faltan S/ 20.00 para la entrega gratis en algunas zonas.» |
| Reached, all zones | «Tienes entrega gratis.» |
| Reached, some zones | «Tienes entrega gratis en algunas zonas. Lo verás al elegir tu distrito.» |
| Reached for some zones, a higher minimum left for all | «Tienes entrega gratis en algunas zonas. Te faltan S/ 80.00 para las demás.» |

  With several minimums not reached, the lowest is the one named. If the store also has delivery paid at destination, the line adds «No aplica a envíos que se pagan en destino.». Zone names are not shown, because buyers never see them.
- **Continuar** compares what the cart shows with what will be charged, so the checkout always opens with the cart's amounts:
  - A discount started, changed or ended since the cart was shown: no order is created, the cart updates and says «Los precios cambiaron. Tu subtotal ahora es S/ 100.00.»; the next **Continuar** goes on.
  - The cart already created an unconfirmed order: it is reopened only if its products cost what the cart shows. If a promotion started or ended in between, **Continuar** creates a new order with the cart's current prices. The earlier order keeps its own, its link still works, and it is deleted after 7 days as any unconfirmed one.
  - A product of that earlier order was hidden or removed afterwards: as today, the cart marks it «Ya no está disponible» and keeps its last price shown. If the cart's amounts still equal the order's, **Continuar** reopens it. If another product's price changed, a new order is needed and the unavailable product must be removed first, with today's notice.

### Checkout (buyer)

- Each product shows its struck-through and reduced price. The summary shows «Subtotal de productos», «Descuento» when the order has one, «Entrega», the additional charge and the total. The reason and who gave the discount are never shown.
- A rate or agency covered by free delivery shows its price struck through and «Gratis»; so does the «Entrega» row. One paid at destination keeps «Pago en destino» and never says «Gratis».
- **Total changed before confirming** (a free delivery ended, the seller changed the discount): nothing is recorded, the form keeps its data and the existing new-total notice asks to confirm again.

## Rules

### Calculation

| Aspect | Behavior |
| --- | --- |
| Order of the steps | Normal or by-quantity price → product discount → order discount → delivery. It cannot be configured |
| Same product | Discounts do not add up. The one that takes off the most applies, promotion or manual. With 20 % of promotion and 10 % manual, 20 % is taken off. If they are equal, the promotion applies and uses nothing of the cap |
| Several promotions on a product | The same rule: the one that takes off the most for that line |
| By-quantity price | The discount applies to the price the quantity gives. From 10 units at S/ 8.00, 20 % leaves S/ 6.40 each |
| Product discount | Applies to the unit price, which is rounded to cents, half up, and then multiplied. S/ 29.90 with 15 % is S/ 25.42; three are S/ 76.26. Reason: price × quantity always gives the amount shown |
| Order discount | One per order, manual, over the products after their discounts. It never touches the delivery or the additional charge |
| Rounding | Every amount is rounded to cents, half up |
| Limit | The products of an order always add up to more than S/ 0.00 after the discounts, measured without the delivery. See [When discounts reach everything](#when-discounts-reach-everything) |
| Who decides | Core, when saving. No client sends a reduced price or a total to be stored |

Reference case: 2 polos at S/ 50.00 with 20 % of promotion are S/ 80.00; 10 % on the order takes off S/ 8.00; with S/ 10.00 of delivery the total is S/ 82.00.

### When discounts reach everything

| How it is reached | Behavior |
| --- | --- |
| A person gives a discount that leaves the products at S/ 0.00 | Refused in the form: «Deja al menos S/ 0.01 por cobrar en productos.» |
| A person removes or lowers products, in the order or in its review, and a discount now covers the rest | The change is refused with **Quitar descuentos** |
| A buyer's message does it | The message is applied. The order discount is removed; if the products are still at S/ 0.00, the product discounts given by hand are removed too. The change is marked «Con duda» with «Se quitaron los descuentos porque cubrían todo el pedido.», so the seller sees it in the review; a link already taken has today's «Pedido #1023 cambió» |
| Undoing a message would do it | It is not offered: «Los descuentos cubrirían todo el pedido.» |
| The buyer chooses store pickup or gets free delivery | Cannot reach it: the limit does not count the delivery, so the products still charge something |
| A promotion | Cannot reach it: it never leaves a price at S/ 0.00 |
| One product at S/ 0.00 while others still charge | Allowed, only when a person set it so (100 % or its whole price) |
| An amount given by hand on a product reaches its price later, because the quantity gives a lower one | Same as above: a person's change is refused with **Quitar descuentos**; a message's change removes that discount and marks it «Con duda» |

Every order therefore keeps a total above zero, and payments, shipping and receipts follow today's rules.

### Product promotion

| Aspect | Behavior |
| --- | --- |
| Value | A whole percentage from 1 to 99, or an amount per unit lower than the lowest price, by quantity included, of the chosen products |
| Reach | The product with all its variants |
| Where it applies | Catalog, seller's sale, order edit and chat orders. Not in the in-store sale |
| Dates | Whole days in America/Lima, both included. 20/12 to 27/12 goes from 00:00 of the 20th to 23:59 of the 27th |
| Price changed later | A promotion follows the current sale price. Where an amount reaches the price (a lower price, a cheaper new variant, a new price by quantity) or a percentage would round it to S/ 0.00, the promotion does not apply to that price and the normal one is charged, without a struck-through price. The other variants and quantities keep it. «Descuentos» marks the promotion and the product, so the administrator can correct it |

### Free delivery

| Aspect | Behavior |
| --- | --- |
| Minimum | Measured on the products after every discount, the order's included. Exactly the minimum counts |
| Reach | Home and agency options that Yoyos charges, inside the chosen zones: the zone of the chosen delivery option decides. Zones created later enter only with «Todas las zonas» |
| Paid at destination | It does not apply, because Yoyos does not charge that delivery |
| Additional charge | Still charged |
| Several active | Any whose conditions are met gives the delivery; the order keeps the one with the lowest minimum |
| What is kept apart | What the delivery costs, what was taken off and what is charged. S/ 12.00, S/ 12.00 and S/ 0.00 |
| When it is decided | When the order gets its delivery and whenever its products, discounts or delivery change. An order without delivery has none yet, so a link opened after the last day, or after switching it off, charges the delivery |
| Exception it makes | Until now an assigned delivery was always charged in full, except when paid at destination. Free delivery is the second exception, and the only one where the store absorbs the cost |

With S/ 120.00 in products, S/ 12.00 of delivery and a minimum of S/ 100.00: with 10 % on the order the total is S/ 108.00; with 20 %, S/ 96.00 plus S/ 12.00, also S/ 108.00.

### Manual discount and cap

| Aspect | Behavior |
| --- | --- |
| Value | On a product, a whole percentage from 1 to 100 or an amount per unit up to its price. On the order, a whole percentage from 1 to 99 or an amount lower than the products. Always within the limit above |
| How many | One per product line and one on the order; both can be in the same order |
| Not larger than the promotion | The form refuses it: «La promoción de este producto ya rebaja lo mismo o más.». If the promotion wins only when saving, the promotion stays and the manual one is not kept |
| Who gave it | The person who last set or changed its value |
| Without cap | The administrator |
| Cap | One percentage per business for all its sellers, whole from 1 to 100. Empty means sellers cannot give discounts. A change applies from the next save |
| What counts | The sum of what every manual discount takes off in the order, percentages and amounts, on products and on the order, whoever gave them. Promotions and free delivery do not count |
| Measured against | The products at their normal or by-quantity price, before any discount. With 2 polos at S/ 50.00 and a cap of 10 %, the most is S/ 10.00, with or without a promotion |
| Rounding | Rounding to cents never makes a percentage equal to the cap fail |
| When it is checked | On every save by a seller, whatever screen, app or direct call it comes from. The order may not end above the cap. If it already was above, the save passes unless it adds or raises a manual discount, or removes or lowers products so that an order amount or a product discount weighs more than before. An unchanged percentage on the order never blocks |
| Way out | While the products can change, lowering or removing a manual discount is always allowed to whoever sells, also without a cap defined and whoever gave it, because it only raises what is charged. The notice of a refused change offers removing them all |
| Buyers' messages | A chat message is never refused because of the cap |

### Orders

| Aspect | Behavior |
| --- | --- |
| Reading | Never recalculates. A promotion changed, switched off or ended does not touch existing orders |
| Kept product | Keeps the promotion it entered with, or none, also when its quantity changes; the price by quantity follows its current rule and the promotion applies on top |
| New product | Enters with what is active at that moment |
| Another variant of a product already in the order | Counts as a product that was already there. Changing size M for L does not lose the promotion, on web or by chat |
| Removing a manual discount | The product returns to the promotion it entered with, if any |
| Order discount after an edit | A percentage is applied to the new products; an amount stays the same |
| Kept free delivery | An order that has it keeps its conditions after the last day. If an edit no longer meets them, the delivery is charged. An order without it gets it if an edit meets one active at that moment |
| When discounts can change | While products can: active and delivery pending. Shipped, delivered and cancelled orders are locked with today's texts |
| Payments | Never changed. The payment state is derived again on every save, a discount alone included |
| Discount that reaches what was received | With S/ 72.00 received on S/ 80.00, a discount of S/ 8.00 leaves the order «Pagado». Its stock is deducted in that same save, exactly as when a payment covers the total; if it does not fit, the order waits: «Cambios guardados. El pedido queda esperando stock.». It can be shipped or delivered as any paid order |
| Discount below what was received | The same, plus today's «Exceso recibido» |
| Discount removed or lowered on a paid order | It returns to «Por cobrar S/ 8.00». Stock already deducted stays deducted; an order that was waiting for stock stops waiting, as today when a total rises |
| Live document | Changing a discount changes what the document contains, so saving asks as it does today |
| Buyer-confirmed order | Keeps its confirmation, as with any product change today |

### Chat

| Aspect | Behavior |
| --- | --- |
| Order from messages | Takes the active promotions, as any order |
| Buyer asks for a discount | The bot gives none. It is handled as today: the price mentioned stays as a note and the seller decides |
| Mentioned price note | Compared with the reduced unit price, so it disappears when the promotion already gives what the buyer said |
| Later messages | Keep the order's manual discounts, except when they would cover everything ([limit](#when-discounts-reach-everything)). If a message loses the free delivery, the delivery is charged and today's notice «Pedido #1023 cambió» covers a link already taken |
| Undoing a message | Restores each line, and any discount the message removed, as they were |

### Receipts and figures

| Aspect | Behavior |
| --- | --- |
| Boleta, factura and nota de venta | Each product shows its price, what was taken off and its amount; the order discount has its own row; the total equals the order total to the cent. The issue dialog's «Detalle» shows the same |
| Free delivery | The document has no «Entrega» line, as any delivery not charged today |
| Product at S/ 0.00 | Left out of the document, as today |
| Issued documents | Do not change if the order changes later |
| Sales figures | Count what was charged, already reduced. «Productos» excludes the discounts and «Envíos» excludes the delivery given |
| Amount per product | The order discount is spread over the products in proportion to their amount, so that the products add up to the order |
| Assistants | **Ver pedido** shows each discount, its value and what it took off, and the delivery given |

## States

A promotion and a free delivery share these states. They derive from the dates and the switch, and one single place decides them. A free delivery without an end date never reaches «Terminada».

| State | Meaning | What can be done |
| --- | --- | --- |
| «Programada» | Its first day has not arrived | Edit, switch off |
| «Activa» | Applies to new orders | Edit, switch off |
| «Apagada» | Someone switched it off before its last day | Edit, switch on |
| «Terminada» | Its last day passed | Only view |

Transitions: Programada → Activa → Terminada by date; Programada or Activa → Apagada by a person; Apagada → Programada or Activa when switched on, or Terminada by date. Nothing leaves Terminada.

Orders that exist before this feature have no discount and are shown as today.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Promotion or free delivery not saved, no connection | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.», form intact | Save again |
| No answer after saving it | «No sabemos si se guardó. Verificando…», saving blocked; then the result, or the form intact | Wait; repeating never creates two |
| Another administrator changed it meanwhile | «Este descuento cambió mientras lo editabas.» with **Recargar** | Reload and redo |
| A chosen product no longer exists | The product marked «Ya no está disponible.» | Remove it |
| Switching off or on fails | The state returns to what it was, with «No pudimos guardar el cambio.» | **Reintentar** |
| No answer after switching off or on, or after saving the cap | «No sabemos si se guardó. Verificando…», then the state core has | Wait; repeating is harmless |
| Seller gives more than the cap | «Supera tu máximo. Tu máximo para este pedido: S/ 10.00 en total.» next to the discount, plus «Ya hay S/ 4.00 en otros descuentos.» when there are; nothing saved, the sale intact | Lower it, or ask who administers the store |
| Seller changes products and a discount goes above the cap | The notice of the refused change | **Quitar descuentos**, or **Volver** and ask who administers the store |
| The discounts would cover all the products | In the form, «Deja al menos S/ 0.01 por cobrar en productos.»; when changing products, the notice | Lower or remove them |
| The seller's cap was lowered or removed while selling | The refusal with the new maximum, or «Ya no puedes dar descuentos.» with **Quitar descuentos** | Lower or remove it |
| A promotion changed while the sale was open | It is saved with the current one, and today's notice names the stored total: «El total quedó en S/ 96.00 con los precios vigentes.» | Settle it in the chat |
| The free delivery is lost only when saving, because something changed | Nothing saved; the notice of losing the free delivery with core's amounts | Accept or go back |
| Payments typed for a higher total than the final one | Today's «Los pagos suman más que el total de la venta. Revisa los montos de los pagos.» | Correct the amounts |
| Mobile sale kept without connection and refused later for the cap | It returns to «Nueva venta» for review with the discount marked, as any refused sale | Correct and save |
| Catalog cannot read the promotions | Today's load error with **Reintentar**; the normal price is never shown as if there were no promotion | Retry |
| Save of a sale or order not sent, or in doubt | Today's texts and verification; the discount goes with the save | As today |

Leaving a form or a sale with a discount not saved follows today's discard confirmation; nothing is kept.

## Who sees and does what

Permissions are added to the two roles of PR #661 and asked by permission, never by the role's name.

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrador | «Descuentos» and every discount in orders | Manage promotions, free delivery and the cap; give manual discounts without cap | — |
| Vendedor | Discounts in orders, with who gave them and why; prices in promotion | Give and raise manual discounts within the cap; lower or remove any | Open «Descuentos»; see the menu entry; pass the cap |
| Vendedor without a cap defined | The same | Sell with the automatic discounts; lower or remove any manual discount | Give or raise manual discounts |
| Buyer | Struck-through and reduced prices, the order discount's amount, free delivery | Buy | See the promotion's name, the reason, who gave it or the zones |
| Another business | Nothing | Nothing | Read or use discounts of another; they answer as if they did not exist |

The cap closes one risk: a seller giving away the margin without the owner knowing. That is why core checks it and not only the screen.

## Information that is kept

- **In the order, fixed:** for each product, its price before the discount, which discount applied (promotion name, or manual with who and reason), its value and how much it took off; the order discount with the same data; the free delivery applied with its conditions, what the delivery costs, what was taken off and what is charged. Only the latest version, as with the rest of the order.
- **In the business:** its promotions, its free deliveries and the sellers' cap. Ended ones stay in the list.
- **Not kept:** discounts of an unsaved sale, earlier versions of a promotion, manual discounts that did not apply, and who changed a promotion.
- **Existing data:** nothing is converted.
- **Installed mobile apps** without the update keep reading and creating orders. Their orders take the active promotions, they show the stored total, and an edit from them keeps the order's discounts. They do not show what was taken off nor warn about a lost free delivery, and a change refused because of the discounts shows their general error: it is done from the web or the updated app.

## Vocabulary

- **Descuento:** any reduction. It is the name of the section and of what a person gives in an order.
- **Promoción:** an automatic discount on chosen products between two dates.
- **Entrega gratis:** the delivery the store gives from a minimum purchase. The interface says «entrega», never «envío», except in «envíos que se pagan en destino», the couriers' phrase buyers know.
- **Descuento manual:** the one a person gives. Internal term; the interface says «Descuento».
- **Máximo por pedido:** the sellers' cap.
- **Precio por cantidad:** the volume price. It is a price, not a discount: it is not struck through and does not count for the cap.
- Portuguese: «Descontos», «Promoção», «Entrega grátis», «Máximo por pedido».

## Closed decisions

| Decision | Why |
| --- | --- |
| Few fixed types, no rule builder and no priorities | A small store understands and predicts it (Shopify's approach) |
| One calculation for every place, next to the price by quantity | Charging differently depending on where the order came from is a bug |
| Core decides; clients estimate with the same calculation | A client can be old or altered |
| Fixed order: price, product, order, delivery | One predictable result |
| Discounts on the same product do not add up; the largest wins | The store never gives more than it meant to |
| The order discount excludes the delivery and the additional charge | That money goes to the courier or the packaging |
| Free delivery excludes what is paid at destination | Yoyos does not charge it |
| The administrator has no cap; sellers have one, and none until it is defined | The owner decides the margin |
| The cap counts the sum of manual discounts, checked by core | It cannot be passed by splitting it or calling the server |
| The order keeps what was applied and reading never recalculates | A past sale does not change |
| Kept products keep their promotion; new ones take the current one | It respects what was agreed |
| Losing the free delivery is warned before saving | The total rises and someone must tell the customer |
| The bot gives no discounts | The seller negotiates |
| The products always charge something after the discounts | Shipping and delivering keep requiring a confirmed payment, and no free order appears without a decision |
| A promotion never leaves a price at S/ 0.00; there it does not apply | A price drop must not give products away in the public catalog |
| A manual discount can always be lowered or removed | The cap never leaves a seller without a way out |
| The cart and the checkout it opens show the same amounts | An earlier unconfirmed order with other prices is not reopened |
| Roles of PR #661 only | One role system |

## Acceptance criteria

1. 2 polos at S/ 50.00 with 20 % of promotion, 10 % on the order and S/ 10.00 of delivery show S/ 82.00 in the order, the checkout and the receipt.
2. With S/ 120.00 in products, S/ 12.00 of delivery and free delivery from S/ 100.00: 10 % on the order charges S/ 108.00 with the delivery free; 20 % charges S/ 108.00, S/ 96.00 plus the delivery.
3. A product with 20 % of promotion and a manual 10 % is reduced 20 %; with a manual 30 %, 30 %, and removing it returns to 20 %.
4. A variant at S/ 10.00 with S/ 8.00 from 10 units and 20 % of promotion costs S/ 8.00 with 9 units and S/ 6.40 with 10.
5. 3 units of S/ 29.90 with 15 % add up to S/ 76.26 in the catalog cart, the sale, the order, the checkout and the receipt.
6. A promotion from 20/12 to 27/12 applies to an order created on 27/12 at 23:59 in Lima and not to one created on 28/12 at 00:00.
7. An active promotion is switched off: the catalog shows S/ 50.00 again and the order created before stays at S/ 40.00.
8. After the promotion ends, raising a kept polo from 2 to 3 units keeps 20 % on the three; changing it from M to L also keeps it; a «Gorra» added in that edit enters at its normal price.
9. With a cap of 10 % and S/ 100.00 in products, a seller saves 10 % on the order. Then S/ 5.00 on a product is refused with «Supera tu máximo. Tu máximo para este pedido: S/ 10.00 en total. Ya hay S/ 10.00 en otros descuentos.», and the sale stays intact.
10. The same refusal happens when calling the server directly, and when splitting the discount between products and order.
11. Without a cap defined, a seller sees no action to give a discount, and a direct call that gives or raises one is refused. On an order where the administrator gave S/ 30.00, the seller can lower it to S/ 20.00 or remove it, and cannot raise it.
12. An administrator gives 30 %. A seller with a cap of 10 % changes a quantity and saves; adding another discount is refused.
13. A seller gives S/ 10.00 on S/ 100.00 with a cap of 10 % and later removes products leaving S/ 40.00: the save is refused with a maximum of S/ 4.00. **Quitar descuentos** leaves the edit at S/ 40.00 and it saves.
14. A seller opens the address of «Descuentos» and gets the no-access page.
15. A buyer with S/ 80.00 in the cart and free delivery from S/ 100.00 reads «Te faltan S/ 20.00 para la entrega gratis.»; with S/ 100.00, «Tienes entrega gratis.».
16. Free delivery only for the zone «Lima»: a district of that zone shows the delivery struck through and «Gratis»; one of another zone pays it.
17. An agency paid at destination, with the minimum reached, keeps «Pago en destino», and a prepaid one with an additional charge of S/ 5.00 charges only the S/ 5.00.
18. Removing a product lowers an order from S/ 120.00 to S/ 96.00: before saving, the notice says the delivery of S/ 12.00 will be charged; **Volver** saves nothing.
19. The free delivery ends while the buyer has the checkout open: confirming records nothing, the new total is shown and the form keeps its data.
20. A promotion ends with the cart open: **Continuar** creates no order and says the new subtotal; pressing it again continues.
21. A chat message orders a polo in promotion: the order has it at S/ 40.00. «¿Me haces un descuento?» changes no price.
22. Boleta, factura and nota de venta of the order of criterion 1 show the promotion on the product and the order discount, and their total is S/ 82.00.
23. The sales summary of a period with only that order says S/ 72.00 in products, S/ 10.00 in deliveries and S/ 82.00 in sales, and the best sellers give the polo S/ 72.00.
24. A business without discounts sees the same screens, except the new entry and actions, and charges the same as before, price by quantity included.
25. An installed app without the update opens an order with the three discounts, creates a sale of a product in promotion and edits a quantity without losing the discounts.
26. A business cannot see, use or change another's promotions, free deliveries or cap.
27. Two administrators edit the same promotion: the second save is not applied and offers to reload.
28. The answer to creating a promotion is lost: after verifying, only one exists.
29. An in-store sale of a product in promotion charges its normal price.
30. `docs/` describes discounts and no document says that Yoyos has none.
31. An administrator tries 100 % or S/ 80.00 on an order with S/ 80.00 in products and S/ 10.00 of delivery: refused, because S/ 0.01 must be left in products. 100 % on one product passes while another charges S/ 30.00.
32. An order has a polo of S/ 50.00, a «Gorra» of S/ 20.00 and S/ 30.00 off. The buyer writes that they do not want the polo: the order stays with the «Gorra» at S/ 20.00 without a discount, marked «Con duda», and undoing the message restores the three things.
33. A seller removes that polo from the order by hand: the save is refused with **Quitar descuentos**.
34. An order with S/ 50.00 in products, S/ 49.00 off and S/ 10.00 of delivery goes from S/ 11.00 to S/ 1.00 when the buyer chooses store pickup, and is paid and delivered as any other.
35. An order of S/ 80.00 has S/ 72.00 received and stock available. A discount of S/ 8.00 leaves it «Pagado» with its stock deducted in the same save; without enough stock, «Esperando stock».
36. Removing that discount returns it to «Por cobrar S/ 8.00» and its deducted stock does not move.
37. A promotion takes S/ 10.00 off a product of S/ 25.00, and the product is lowered to S/ 8.00: the catalog and the orders charge S/ 8.00, and «Descuentos» shows «No se aplica a 1 producto». The same happens only for a new variant of S/ 9.00 and for a price by quantity of S/ 7.00.
38. An administrator leaves S/ 30.00 off an order of S/ 100.00. A seller without a cap removes S/ 40.00 in products: the save is refused, **Quitar descuentos** allows it, and adding products instead saves with no notice.
39. A buyer taps **Continuar** on Friday with S/ 100.00, does not confirm, and returns on Saturday with 20 % of promotion: the cart shows S/ 80.00 and **Continuar** opens a new order of S/ 80.00. In the opposite case, the cart shows S/ 100.00 and opens one of S/ 100.00. Without a change in between, it reopens the same order, also if one of its products was hidden meanwhile.
40. A free delivery is switched off: the dialog warns about orders without a delivery chosen; one of those pays the delivery in its checkout, and one that already had it free stays free.
41. A seller changes the district of an order of S/ 120.00 with free delivery to one outside its zones: the notice says that the chosen option has no free delivery and a total of S/ 132.00, and does not mention the minimum.
42. A free delivery without an end date stays «Activa» until someone switches it off.

## To be resolved in implementation

- How discounts per product and on the order are sent to Factpro. Its v3 documentation shows both («Factura con descuentos»: `descuento` per item and `monto_descuento_global`). The archived v2 documentation, the version Yoyos issues through, shows an order-level one (`totales.descuentos`, code `02`, which lowers the taxable base) and no example per item. Whatever is sent, Yoyos's own PDF shows both and the total equals the order's.
- How installed apps, which read orders strictly, keep reading them, and how their estimate matches the promotional price so that a full payment typed there is not refused.

## Questions decided by the review gate

Decided by the product reviewer in round 1 and confirmed on approving round 2; the founder confirms them in the final pull request.

| # | Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- | --- |
| 1 | Against what amount is the seller's cap measured? | The products at their normal or by-quantity price, before any discount | Product reviewer | The seller knows the maximum without knowing which promotions are active, and it needs no extra rule | The products after the promotions: stricter, but the maximum changes with each promotion |
| 2 | Can a discount leave an order at S/ 0.00? | No. The products must charge something after the discounts, without counting the delivery. One product at S/ 0.00 is allowed while the order charges for others | Product reviewer | It keeps the founder's rule that shipping and delivering need a confirmed payment, and no problem of this task needs a free order. Measured on the total, choosing store pickup could bring it to zero | Yes, as a paid order with nothing to charge: it changes payments, stock, completion and the checkout |
| 3 | Must free delivery have an end date? | Optional | Product reviewer | It is a standing policy; one that expires unnoticed announces free delivery and charges it | Required, as in promotions: the store has to renew it |
| 4 | Where are promotions, free delivery and the cap managed? | Only on the web | Product reviewer | Occasional work of the administrator, as the team; the daily manual discount is on web and mobile | Also in the app: it adds the list, two forms and the product selection |

## Decided unless objected

Routine decisions the founder can still change; the review gate did not object to any:

- A manual amount on a product is per unit, as in promotions: S/ 5.00 on 2 polos takes off S/ 10.00. For a closed amount there is the order discount.
- The reduced unit price is rounded to cents and then multiplied.
- Percentages are whole numbers: 1 to 99 in promotions and on the order, 1 to 100 by hand on a product.
- Dates are whole days in Lima time, without hours.
- A promotion covers all the variants of the chosen products, up to 200 products. There is no «whole store» option.
- Several promotions and several free deliveries can be active at once; the best one for the customer applies.
- A promotion can be edited while active and switched on again before its last day. It is never deleted.
- Changing the size of a product already in the order keeps its promotion.
- An order that already has free delivery keeps it after the last day while it meets its conditions. An order without a delivery chosen has not won it yet.
- A seller cannot save a removal of products that leaves a discount above the cap and weighing more than before, even without touching it. They can remove the discount and save.
- Any seller can lower or remove a manual discount, also one given by an administrator.
- If a buyer's message leaves the discounts covering everything, the discounts are removed and the change is marked «Con duda».
- An amount promotion does not apply where it reaches the price; the normal price is charged and «Descuentos» marks it.
- A discount that brings the total down to what was received marks the order paid and deducts its stock at once.
- The buyer sees the order discount's amount, but not the reason, who gave it, or the promotion's name or end date.
- If a discount changed between the cart and **Continuar**, the cart warns before creating the order. An unconfirmed order with other prices is not reopened: a new one is created.
- With free delivery, the receipt has no «Entrega» line.
- The in-store sale charges the normal price, without automatic promotions, until its own task adds discounts.
- The assistants show discounts in orders and in sales figures; their product tools keep showing the sale price.
