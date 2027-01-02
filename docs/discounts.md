# Discounts

A store lowers what it charges in three ways: a **promotion** on chosen products between two dates, **free delivery** from a minimum purchase, and a **manual discount** that whoever sells gives inside an order. A promotion and free delivery apply by themselves; the buyer sees the reduction before buying; catalog, cart, chat orders, sale, order, checkout, documents and reports show the same total. Reason: without them the seller edits prices for a few days, or charges an amount different from the order's, and explains the difference by hand.

This document owns the calculation and the rules of the three discounts. Each screen's own document links here. The [price by quantity](volume-prices.md) is a price, not a discount: it is not struck through and does not count for the sellers' cap.

Code: `shared/discounts.ts` (calculation and state), `shared/discount-cap.ts` (the cap comparison), `apps/core/src/features/discounts/` (promotions, free delivery, cap), `apps/core/src/features/orders/` (what an order holds). Schema: `ProductPromotion`, `FreeDelivery`, `SellerDiscountCap`, `Order` and `OrderItem` in `apps/core/prisma/schema.prisma`. Contracts: `shared/contracts/order-discounts.ts`.

## Calculation

| Aspect | Rule |
| --- | --- |
| Order of the steps | Normal or by-quantity price → product discount → order discount → delivery. Not configurable. Reason: one predictable result |
| Same product | Discounts never add up: the one that takes off the most applies, promotion or manual, also among several promotions. A tie is the promotion's and uses nothing of the cap. Reason: the store never gives more than it meant to |
| By-quantity price | The discount applies to the price the quantity gives: from 10 units at S/ 8.00, 20 % leaves S/ 6.40 each |
| Product discount | Applies to the unit price, rounded to cents half up, then multiplied: S/ 29.90 with 15 % is S/ 25.42, three are S/ 76.26. Reason: price × quantity always gives the amount shown |
| Order discount | One per order, manual, over the products after their discounts. It never touches the delivery or the additional charge, which go to the courier or the packaging |
| Share per line | The order discount is spread over the lines in proportion to their subtotals (largest remainder, ties by position) and each share is stored, so documents and figures reconcile to the cent |
| Rounding | Every discount amount rounds half up to cents, with the engine's own helper: `shared/money.ts` truncates |
| Who decides | Core, when an order is created or edited, and it stores the result; reading never recalculates. Clients estimate with the same functions and never send a reduced price or a total to be stored. The buyer's checkout never estimates |

Reference case: 2 polos at S/ 50.00 with 20 % of promotion are S/ 80.00; 10 % on the order takes off S/ 8.00; with S/ 10.00 of delivery the total is S/ 82.00.

In the order, `unitPrice` and `subtotal` are what is charged after the product discount, `itemsTotal` is the sum of those lines (the screens' «Subtotal»), and `total = itemsTotal − discountAmount + deliveryCharge + extraFeeCharge`.

### The products always charge something

The products of an order add up to more than S/ 0.00 after the discounts, not counting the delivery. Reason: shipping and delivering keep requiring a confirmed payment, and no free order appears without a decision; choosing store pickup can never bring a total to zero.

| How it would be reached | Behavior |
| --- | --- |
| A person gives a discount that leaves the products at S/ 0.00 | The form refuses: «Deja al menos S/ 0.01 por cobrar en productos.» |
| A person removes or lowers products and a discount now covers the rest, or an amount given by hand on a product reaches its new price | The save is refused with **Quitar descuentos** |
| A buyer's message does it | The message is applied ([Messages](#messages-and-undo)) |
| Undoing a message would do it | It is not offered: «Los descuentos cubrirían todo el pedido.» |
| A promotion | Cannot: it never leaves a price at S/ 0.00 |
| One product at S/ 0.00 while others charge | Allowed, only when a person set it (100 % or its whole price) |

## Promotions

| Aspect | Rule |
| --- | --- |
| Value | A whole percentage from 1 to 99, or an amount per unit lower than the lowest price, by quantity included, of every chosen product |
| Reach | Up to 200 products (`discountLimits`), each with all its variants. No «whole store» option |
| Where it applies | Catalog, seller's sale, order edit and chat orders. Never the [in-store sale](cash-register.md) |
| Dates | Whole days in America/Lima, both included, with an end date: 20/12 to 27/12 runs from 00:00 of the 20th to 23:59 of the 27th |
| Price changed later | It follows the current price. Where an amount reaches a price (a lower price, a cheaper new variant, a new price by quantity) or a percentage would round it to S/ 0.00, it does not apply to that price: the normal one is charged, not struck through; the rest keep it. Reason: a price drop must not give products away |
| Buyer | Never sees its name or dates |

## Free delivery

| Aspect | Rule |
| --- | --- |
| Value | A minimum purchase, all zones or some, a first day and an optional last day. Reason: it is often a standing policy, and one that expired unnoticed would announce free delivery and charge it |
| Minimum | Measured on the products after every discount, the order's included. Exactly the minimum counts |
| Reach | Delivery options that Yoyos charges in advance, with a cost above zero, inside the chosen zones; the zone of the chosen option decides. Zones created later enter only with «Todas las zonas» |
| Paid at destination | Never covered, because Yoyos does not charge it. The [additional charge](delivery.md#zones-and-options) is still charged |
| Several active | The order keeps the one it has while it still qualifies; otherwise the one with the lowest minimum among those met |
| What is kept apart | What the delivery costs (`deliveryCost`), what is charged (`deliveryCharge`, 0) and the conditions applied |
| When it is decided | When the order gets its delivery and whenever its products, discounts or delivery change. An order without delivery has none yet: a link opened after the last day, or after switching it off, charges the delivery |
| Kept | An order that has it keeps its conditions after the last day or after switching off. If an edit no longer meets them, the delivery is charged; an order without it gets it if a change meets one active at that moment |
| Zone of the order | Stored with the delivery (`deliveryZoneId`). An order whose delivery was set without a stored zone wins only offers for all zones |

## Manual discount and the sellers' cap

| Aspect | Rule |
| --- | --- |
| Value | On a product, a whole percentage from 1 to 100 or an amount per unit up to its price. On the order, a whole percentage from 1 to 99 or an amount lower than the products. Optional reason of up to 200 characters |
| How many | One per product line and one on the order |
| Not above the promotion | The form refuses it: «La promoción de este producto ya rebaja lo mismo o más.». One that takes off nothing, or no more than the promotion when saving, is not stored |
| Who gave it | Whoever last set or changed its value; the same value keeps the author. Core sets it; a client never sends it |
| Who has no cap | Whoever has the permission `discounts.unlimited` (the administrator) |
| Cap | One whole percentage from 1 to 100 per business for everyone else. Empty means they cannot give discounts. A change applies from the next save |
| What counts | What every manual discount of the order takes off, on products and on the order, whoever gave them. Promotions and free delivery do not count. Reason: it cannot be passed by splitting it |
| Measured against | The products at their normal or by-quantity price, before any discount. Reason: the seller knows the maximum without knowing which promotions are active |
| Rounding | A percentage equal to the cap, or an amount equal to the maximum shown, never fails |
| When it is checked | Core checks every save by a capped person, under the order lock, whatever screen, app or direct call it comes from. The order may not end above the cap. If it already was above, the save passes unless it adds or raises a manual discount, or removes or lowers products so that the discounts weigh more; an unchanged percentage on the order never blocks |
| Way out | While the products can change, lowering or removing a manual discount is always allowed to whoever sells, without a cap too and whoever gave it: it only raises what is charged |
| Chat | A buyer's message is never refused because of the cap |

## What an order keeps

The order stores what was applied: per line the regular price, the promotion that took off the most when the product entered (also when a manual discount wins, so removing it returns to the promotion), the manual discount with its value, reason and author, and its share of the order discount; on the order, its discount and the free delivery with its conditions. Changing, switching off or ending a promotion never touches an existing order. Orders from before discounts are not converted.

### Edits

| Line | Regular price | Promotion | Manual discount |
| --- | --- | --- | --- |
| Kept product | The stored one; resolved again over it only when the quantity changes and the variant has volume prices | The one it entered with, or none | The stored one, or the new one asked |
| New variant of a product already in the order | Current | The one the product's lines hold | Only the one asked: size M replaced by L on screen keeps the promotion, not the manual discount |
| New product | Current | The best active one | Only the one asked |

A percentage on the order applies to the new products; an amount stays the same. Discounts can change while products can ([Orders · Locks](orders.md#locks-enforced-by-core)). Discounts are part of the items part of an edit, with its revision and conflicts. Changing a discount changes what a sale document would contain, so it follows the rules of a product change ([Orders · Orders with a tax document](orders.md#orders-with-a-tax-document)), and a buyer-confirmed order keeps its confirmation.

Payments are never changed by a discount. A discount that brings the total down to what was received leaves the order paid and deducts its stock in the same save, or leaves it waiting for stock; below what was received, the excess is shown. Removing it returns a balance to collect; stock already deducted stays deducted.

### Messages and undo

- A chat order takes the active promotions. The bot gives no discounts: the seller negotiates. The [mentioned price](orders.md#mentioned-price) is compared with the reduced unit price.
- Later messages keep the manual discounts. A variant change by message keeps the replaced line's manual discount; when two lines become one, the manual discount that takes off the most at the new price covers all the units, also when only one line had it.
- When a message leaves the products at S/ 0.00, the order discount is removed and, if still needed, the manual product ones; an amount on a product that reaches a changed price is removed too. The change is marked «Con duda» with «Se quitaron los descuentos porque cubrían todo el pedido.». A free delivery the message loses is charged.
- Undoing a message restores the lines and every discount it removed. It is refused as a later change when someone changed, after the message, a discount that undoing would restore; a discount it would not restore never blocks. It takes back the free delivery the message won and charges the delivery; the order wins it again only with the next edit of its products.

## Where each surface shows them

| Surface | What it shows |
| --- | --- |
| [Public catalog](public-catalog.md) and cart | Normal price struck through and the reduced one; the free delivery line |
| [Checkout](checkout.md#amounts) | Struck-through and reduced prices, the order discount's amount, the delivery given and «Ahorras» with what the order saves. Never the promotion, the reason, who gave it or the zones |
| [Order view](order-view.md#discounts), «Nueva venta», [review](order-review.md) | Marks per line and in totals, to the seller |
| [Sale documents](electronic-invoicing.md#discounts-on-documents) | The reduction on each line and the order discount's row |
| Sales figures and assistants | What was charged ([AI assistants](assistants.md#sales-tools)) |
| In-store sale | Nothing: it charges the normal price |

## «Descuentos» (web)

Menu entry after «Ventas» for whoever has `discounts.manage`; managed on the web only, since it is occasional administrator work. It is not a feature a business switches on.

- **List:** «Descuento» (the name, which opens it, with its value and, for an amount promotion that some price does not reach, «No se aplica a 1 producto»), «Aplica a» (products, zones or «Todas las zonas»), «Fechas», «Estado», «Pedidos» ([orders that used it](#orders-that-used-it)) and a «…» menu: **Editar** (**Ver** when ended), **Duplicar** and, until ended, **Apagar** or **Encender**. Active first, then scheduled, switched off and ended; within each, newest first. 20 per page. The title counts what the list holds with the current search and filter. Under it: «Los descuentos no se aplican en la venta en tienda.»
- **Search and quick filters:** by name, ignoring case and accents; **Activos**, **Programados**, **Apagados** and **Terminados**, one at a time. Reason: a discount has exactly one state, so two filters together would be empty or confusing. Each counter is what the list would hold with that filter and the current search. Search, filter and page stay in the address; changing the search or the filter returns to page 1.
- **Empty states:** a business without any discount sees two cards, one per kind, with an example, and no counter, search, filters or **Nuevo descuento**; a search or filter without matches offers **Ver todos los descuentos**. A list or count that cannot be read is an error with **Reintentar**, never an empty list or a «0». Reason: a made-up zero would mislead.
- **States**, derived from dates and switch in one place (`discountState`), so another reason to activate a discount is added there:

| State | Meaning | Allowed |
| --- | --- | --- |
| «Programado» | First day not reached | Edit, switch off |
| «Activo» | Applies to new orders | Edit, switch off |
| «Apagado» | Switched off before its last day | Edit, switch on |
| «Terminado» | Last day passed | View only; nothing leaves this state |

- Nothing is deleted, since an order keeps pointing to what it was given. Switching off always asks and says what happens to existing orders; switching on asks nothing. While a switch is being saved no other one starts, and a row that no longer matches the filter leaves the list.
- **Forms:** cards beside a «Resumen» that follows what is typed and shows a line only when its data is complete and valid; on a narrow screen it goes between the last card and the buttons. The breadcrumb's «Descuentos», **Cancelar** and **Guardar cambios** return to the list address the person came from; creating returns to the whole list, so a filter never hides the new discount. An ended discount opens read-only with its summary and «Este descuento terminó y ya no se puede cambiar.», without **Cancelar**: the breadcrumb is the way back.
- **Summary:** name, value or minimum purchase, how many products or zones, the dates in words, «No se aplica en la venta en tienda» and a fixed note: «Si un producto tiene varios descuentos, se aplica el mayor.» for a promotion, «No cubre los envíos que se pagan en destino. El cargo adicional se sigue cobrando.» for free delivery. A promotion without a last day has no dates line; free delivery without one says it has no end. It describes what was typed and does not validate it.
- **Duplicate:** campaigns repeat, so any discount can be copied. `new?from=<id>` opens the form with everything but the dates (first day today, no last day), the same name included. It is a creation like any other: nothing is stored until it is created, it starts switched on even when the original is switched off, the original never changes and the copy does not remember it. Leaving an untouched copy does not ask. A product no longer available, an amount that now reaches a price or a zone switched off since must be corrected before creating. Core refuses a switched-off zone on every creation («Todas las zonas» ignores the zones checked before), while editing keeps the ones it had. An original that cannot be read shows «No se pudo cargar el descuento.» with **Reintentar**.
- **Promotion form:** name (up to 60 characters, only the team sees it), percentage or amount per unit, products (dialog with search by name, hidden ones included and marked, since the seller sells them), dates. A chosen product the amount reaches later is marked with the price, variant or quantity affected.
- **Free delivery form:** name, minimum, all or some zones, dates with an optional end. A business without delivery zones sees a notice and **Ir a Entregas** instead of the form.
- **Failures:** a second administrator's save is refused with «Este descuento cambió mientras lo editabas.» and **Recargar**; a lost answer is verified against core, and repeating a creation never makes two; a chosen product or zone that no longer exists is named.

### Orders that used it

An order counts for a promotion when the promotion set the price of at least one of its products: one that lost to a manual discount, or that takes nothing off at the line's price, does not count, because it gave nothing. It counts for a free delivery while it has it. An order discount stops neither from counting. Each order counts once, whatever its payment, delivery or origin; cancelled orders and catalog orders the buyer has not confirmed never count, as the seller does not see the latter in «Ventas» either. The count follows the order as it is now, so an edit can lower it; switched-off and ended discounts keep theirs, and a copy starts at 0.

The count is read from what each order stores, so existing orders count from the first day. It has no index: measured at about 0.3 s for a business with 100,000 orders, a partial index on the lines with discounts did not clearly help there and would cost on every sale, and an index on the promotion's id is not usable under the row security policy. Revisit it when counting the promotions of one business takes more than 500 ms, starting from the query plan.

## The cap in «Equipo» (web)

Card «Descuentos que pueden dar los vendedores» of «Equipo», after the people and the invitations: it is a rule about people, not a discount. It reads «Hasta 10 % por pedido. Los administradores no tienen tope.» or «Los vendedores no pueden dar descuentos.», and never the latter before the saved value is known. **Cambiar** opens a dialog with «Máximo por pedido (%)»; empty means sellers cannot give discounts; saving shows «Máximo guardado.» as a toast. It loads and fails apart from the people. It is read and written with `discounts.manage` through `GET` and `PUT /api/discounts/seller-cap`. A save that is refused or not sent keeps what was typed; after a second administrator's change, **Recargar** brings the current value; a lost answer is verified against core, without a success toast.

## Giving a discount

**Descuento** on a line and **Agregar descuento** under «Subtotal» open the same form (dialog on web, sheet on mobile): «Porcentaje» or «Monto» (per unit on a product), «Motivo (opcional)» that only the team sees, and the result «Rebaja S/ 8.00. Quedan S/ 72.00.». It is a pending change saved with the sale or the order. With a discount the action reads **Editar descuento** and offers **Quitar descuento**.

A capped person reads «Tu máximo para este pedido: S/ 10.00 en total.» (always the whole maximum, not what is left) and, with other manual discounts, «Ya hay S/ 4.00 en otros descuentos.». Without a cap they see no action to give one; on an existing one they can only lower or remove it.

A save refused because of the discounts writes nothing, keeps the edit and offers **Quitar descuentos** / **Volver**: the discounts cover all the products, or they are above the person's maximum. **Quitar descuentos** takes every manual discount out of the edit without saving (in the order review it travels with the confirmation); promotions stay.

### Losing the free delivery

An edit that takes away an order's free delivery asks before saving, with core's amounts and the real reason: the products no longer reach the minimum (named first when both fail), the new option has no free delivery, or it is paid at destination and the buyer pays the courier. A change to store pickup, or to a delivery that costs nothing, shows no notice. Core decides and the client asks: a client that knows the notice asks core to refuse, and accepting repeats the save; without that, core charges. Reason: the notice always has core's amounts and no client copies the rule.

## Contract with installed apps

A client that understands discounts sends `x-order-discounts: 1`; without the header core answers the shapes installed apps parse, because they reject any unknown key or value. A header, not a separate resource, because every mutation returns the order and a second read could describe another save.

| Without the header | What core does |
| --- | --- |
| Order | `unitPrice` and `subtotal` already reduced, `itemsTotal` minus the order discount, delivery charge 0 when given |
| Catalog and variant prices | Sale price and each price by quantity already reduced by the best active promotion, so the app's estimate equals core's |
| Review and undo | The discounts reason becomes what happened to the line; the discounts refusal of an undo becomes a later change |
| Edit or review refused because of discounts | `400 INVALID_INPUT`, a code the app knows: it shows its general error at once without retrying |
| Creating and editing | Takes promotions; an edit keeps the discounts and charges a lost delivery |

## Reusing the calculation

`shared/discounts.ts` and `shared/discount-cap.ts` are pure: `today` and every price come as arguments, and core, web and mobile call them. A surface that starts charging discounts uses them and never writes its own rule. `createOrder` requires `pricing`: `"automatic_discounts"` or `"regular"`. The [in-store sale](cash-register.md) passes `"regular"`: no promotion, no free delivery, no manual discount. Its ticket prints neither a line discount nor an order discount.

## Permissions

`discounts.manage` and `discounts.unlimited`, both only for the administrator ([Access](access.md#roles-and-permissions)). Every business sees and changes only its own discounts; another's answer as if they did not exist.

## Accepted limits

- Sale documents are sent with net prices, so the XML and the tax authority's lookup do not say there was a discount ([Electronic invoicing](electronic-invoicing.md#discounts-on-documents)).
- Installed apps without the header show reduced prices as normal prices, show no discount and give no notice of a lost free delivery. A full payment typed there that includes a delivery that turns out free is refused as above the balance; nothing is lost.
- An edit that wins a free delivery is not anticipated on screen; the saved total is reported as after any price change.
- An agency offered in two delivery options is shown once, with the lowest list price, also when the other would be free.
- Undoing a message takes back the free delivery it won until the next edit of products.

## Not offered

Discount codes, 2x1, an automatic discount on the whole order, export, actions on several discounts at once, opening the orders behind a discount's count, product photos in the lists, managing discounts in the mobile app, a maximum to take off the delivery, giving the delivery by hand, promotions by category or customer, price lists, points, free-form rules, hours in the dates, discounts in the in-store sale, a results report per promotion, promotional prices in the assistants' product tools, reading a buyer's «2 en 80» against the promotional price (chat compares with the sale price) and free orders. Each needs the founder's request.

## Observability

`discount_saved`, `discount_switched`, `seller_cap_saved`, `order_discount_refused`, `free_delivery_loss_refused`, `chat_discounts_removed`, and the errors `unable_to_save_discount`, `unable_to_read_discounts` and `unable_to_count_discount_orders`. Amounts, percentages, names of promotions or people and reasons are never logged.
