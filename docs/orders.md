# Orders

An order records what a buyer takes from a company: items, payments, delivery and fulfillment. The technical concept is `Order` in core, shared and mobile; "Ventas" is only the interface label.

Sources of truth:

- Domain and lifecycle: `apps/core/src/features/orders/domain/order.ts` and `order-state-machine.ts`; stock deduction rule: `domain/stock-deduction.ts`.
- JSON contracts: `shared/contracts/orders.ts`; fulfillment blocks shared by web and mobile: `shared/orders-fulfillment.ts`.
- HTTP adapter: `apps/core/src/features/orders/presentation/api-routes.ts`.
- Persistence: `apps/core/prisma/schema.prisma` (`Order`, `OrderItem`, `Payment`, `OrderBuyer`, `OrderMessage`, `ChatMessageOutcome`).

## Origin

Each order has one source, derived from stored data:

| Source | Origin |
| --- | --- |
| `manual` | Created by a seller in core web or mobile. |
| `in_store` | Charged at the counter in the [in-store sale](cash-register.md): the order belongs to a register shift. Mobile apps receive it as `manual`, plus an in-store mark when they [ask for it](cash-register.md#installed-mobile-apps). |
| `whatsapp` | Created from an incoming chat message, whose later messages may add, remove or change its items while it is open; see [message-to-order](message-to-order.md) and [order-review](order-review.md). |
| `catalog` | Created by a buyer from the public catalog; it has no seller until the seller takes it. |

Every order belongs to one branch, fixed at creation: the main one for `catalog` and `whatsapp`, the register's for `in_store` and the seller's for `manual` ([Branches](branches.md#rules)). A `whatsapp` order takes as seller the person whose session registered the message, or the person who resolves one of its products; an order of a message received [through Meta](whatsapp.md#receiving-through-meta) has none, because nobody made that sale. Every other order requires a seller, taken from the authenticated session. An in-store sale keeps apart who sold, who can be another active person of the team, and who charged.

## Identity and number

- The client generates the order UUID and keeps it across every attempt of one creation. Reason: a retry after an uncertain response must not create a second order.
- The database guarantees UUID uniqueness. A repeated ID returns `ORDER_ALREADY_EXISTS` and changes nothing (no second payment or stock deduction). An existing order is never returned as a new success. No separate idempotency key exists.
- Each company numbers its orders sequentially starting at 1001 (`Company.nextOrderNumber`); the number is what sellers and buyers see.

## Amounts and historical data

- Core reads the current sale price and volume prices of each variant, resolves the unit price of every line it creates or whose quantity it changes ([Volume prices](volume-prices.md#rules)), applies the [discounts](discounts.md) over it and computes every subtotal and total with `shared/money.ts`. Amounts sent or shown by a client are never persisted. Reason: the catalog is the only price authority.
- The resolved unit price is stored in the line and never recalculated when an order is read: a later change of the sale price or the volume prices does not change an order. Nothing records that the price came from a tier.
- The seller's writes send no expected price for items and there is no `PRICE_CHANGED` error (only the [catalog cart](public-catalog.md#rules) compares what it showed): if the catalog changed while the cart was built, the stored total can differ from the one shown. The client shows the amounts core returns.
- An order uses one currency; mixing currencies returns `CURRENCY_MISMATCH`. Amounts that exceed the storage range are rejected, never truncated.
- Items copy product name, the variant's combination (option names and values, in the option order of that moment), SKU and unit price at creation. Later catalog edits do not change them, and deleting a product does not cascade to orders that reference it.
- The copied combination is stored as a JSON object whose keys are inserted in option order, and readers show it in that order. Reason: orders, checkout, sale catalog and catalog cart keep one record shape (rejected: an explicit list of name and value pairs). Accepted cost: an option whose name is made only of digits («2024») is listed first, because JSON objects put integer-like keys before the others.
- Items of a variant deactivated later keep working: the order is shown, paid, deducted (including the automatic deduction of a waiting order on restock) and cancelled with stock restoration, which do not filter by variant status. New orders cannot include it ([Products](products.md)).
- Core resolves all the variants of an order in one batched lookup and inserts the items in variant order. Reason: a product save that changes combinations locks variants in the same order, so the two cannot deadlock. A variant deleted between that lookup and the insert fails the order item's foreign key and answers `VARIANT_NOT_FOUND` with its `variantId`; message-to-order treats it as a retryable failure instead, because its next scan no longer finds the variant.
- Each variant appears once per order, with its total quantity.
- An order always has at least one item. Chat messages can add items, remove an item, set its quantity or replace its variant (merging into the same variant if present), each recalculating subtotals and totals; removing the only item is refused. The seller of the company edits the items of a saved order from web ([Editing a saved order](#editing-a-saved-order)); mobile removes items and changes quantities only. For WhatsApp orders, every item a message changed is recorded (`OrderItemChange`) and the seller can undo one message, review the marks and confirm ([order-review](order-review.md)). Whether a chat message can still edit an order follows the business's [order closing](message-to-order.md#open-order); on a confirmed or paid order it [only adds](message-to-order.md#adding-to-a-confirmed-or-paid-order), keeping what was paid.
- `total = itemsTotal − discountAmount + deliveryCharge + extraFeeCharge`; `itemsTotal` is the lines after their product discounts and `discountAmount` the [order discount](discounts.md#calculation); `deliveryCharge` is also zero when [free delivery](discounts.md#free-delivery) covers it; `extraFeeCharge` is the [extra fee](delivery.md#zones-and-options) of the option when it is paid in the checkout, zero otherwise, and item edits keep it in the total. A delivery paid at destination keeps its `deliveryCost` but has `deliveryCharge = 0` ([Delivery · Assigning delivery to an order](delivery.md#assigning-delivery-to-an-order)); the order invariant rejects a charge on such a delivery. The seller order view and the mobile detail show the cost with the «Pago en destino» icon and do not add it to the total; an extra fee has its own row after the delivery row (the mobile detail shows its name and amount, with «Pago en destino» like the delivery row), and a fee paid at destination is shown but not added.

## Item sale date

Each `OrderItem` carries `orderCreatedAt`, a copy of its order's `createdAt`. It is internal: no contract, screen or tool shows it, and it is never set by hand. The database guarantees it with a composite foreign key `(companyId, orderCreatedAt, orderId)` → `Order (companyId, createdAt, id)` with `ON UPDATE CASCADE ON DELETE RESTRICT`, over the unique index `Order_companyId_createdAt_id_key`. Reason: the sales tools of the [AI assistants](assistants.md#sales-tools) decide «sold in the period» from `Order.createdAt` in some reads and from `orderCreatedAt` in others (the exact last and first sale of a variant), and a divergent row would put a product in both answers. A convention would depend on every writer, and triggers are a mechanism the repository has none of.

- A value different from the order's is refused by the database. Every writer sets it from the order's `createdAt` in the statement that inserts the item; nested creates take it from the parent.
- An order whose `createdAt` is moved (a test fixture that backdates it, a data fix) carries its items with it through the cascade, so a fixture that moves an order's date needs nothing more.
- A raw insert of an item must include the column; it has no default.

## Mentioned price

An item may keep the price the buyer mentioned in a chat (`mentionedPrice: { amount, units } | null` in `shared/contracts/orders.ts`; columns `mentionedPriceAmount` and `mentionedPriceUnits` on `OrderItem`, both or none, amount positive, units 1 to 99). The currency is the order's. It never changes the unit price, subtotal or total; its rules, including how a price for several units is read as per unit or for the lot, are in [message-to-order](message-to-order.md#rules).

- Order detail on web and mobile shows «El cliente mencionó S/ 30.00 por unidad», or «… S/ 50.00 por 3» when the buyer priced several units together, under the unit price and in the same money format, only when the mentioned amount differs from the stored unit price times its units, so a [volume price](volume-prices.md#rules) that already charges the mentioned amount hides it. Web shows it in the item's row under the variant and price line (`orderDetail.mentionedPrice`); mobile in the item card under the price and in the item's accessibility label. The order list and the buyer's checkout never show it.
- Reason it differs from the price comparison declined for manual sales: that compared the price shown to the seller with the stored one; this note records what the buyer said, which the seller may have to settle in the chat.

## Lifecycle

An order has three independent dimensions plus a derived status:

| Dimension | Values | Rule |
| --- | --- | --- |
| Payment | `pending`, `paid` | `paid` when confirmed payments cover the total. Reported (buyer) payments do not count until confirmed. |
| Stock | `stockDeducted` | Stock is deducted at most once per order, all items or none (an edit that adds units can leave a pending part, deducted later by restock, ship or deliver); see [Stock deduction](#stock-deduction). |
| Delivery | `pending`, `shipped`, `delivered` | Shipping and delivering require at least one confirmed payment, partial or full, and deduct pending stock themselves. A delivered order can keep a balance due. |
| Status | `active`, `cancelled`, `completed` | `completed` when delivered and its confirmed payments cover the total (`deliveredAt` is the physical delivery, `completedAt` the moment delivery and coverage both hold); otherwise `active` unless cancelled. |

- An order is created `active`, unpaid, undelivered, without deducted stock and without reserving stock. Reason: creating an order is a record of intent; stock moves only when it is paid.
- No payment is ever rejected, deleted or left unrecorded because of stock. The payment, the balance, the paid status and completion are recorded whether or not stock can be deducted. Reason: founder rule; money that arrived must be recorded.
- A payment above the pending balance is refused (`409 PAYMENT_EXCEEDS_BALANCE`, see [Payments](#payments)). Reason: founder decision 2026-11-18, money above the balance is settled with the buyer outside Yoyos, so it is not recorded. It does not contradict the rule above: that one is about never refusing a payment because of stock, this one about never recording more than the order owes.
- Voiding a confirmed payment can return the order from `completed` to `active`. It never restores stock.
- Shipping and delivering are also done without a screen: the buyer's words [deliver](message-to-order.md#reception-the-buyer-has-the-order) and a courier's [voucher](message-to-order.md#shipment-voucher) would ship, under these same rules; the order keeps which message delivered it, or the courier and number of the voucher.
- With [automatic issue](electronic-invoicing.md#automatic-issue-on-delivery) on, a delivery leaves the order's document request, and its completion makes it due.
- Delivery details (home, agency or store pickup) can change only while delivery is `pending`; afterwards they return `DELIVERY_LOCKED`.
- A dispatch date can be scheduled only while delivery is `pending`, alone or saved together with the delivery ([Delivery · Dispatch days and arrival](delivery.md#dispatch-days-and-arrival)).
- Only an administrator cancels an order or voids a payment ([Access](access.md)); a seller's order shows neither action.
- Cancelling is allowed only while delivery is `pending`. Cancelling publishes `order_cancelled`, whose handler restores deducted stock.
- Payment is recorded in Yoyos; no external charge is processed.

## Stock deduction

### Rules

| Aspect | Rule |
| --- | --- |
| Due for deduction | An order is due when it is not cancelled, its delivery is `pending`, and either (a) its stock is not deducted and its confirmed payments cover the total or a confirmed payment asked to deduct stock even though it is partial (`deductStockIfPartial`, stored on the payment), or (b) its stock is deducted but an edit left units pending (a line with `stockDeductedQuantity` below `quantity`), whatever the payments. It is derived from the order (`isStockDeductionDue`); nothing else marks it. |
| When it is attempted | Whenever an order may become due (a payment is confirmed: manual payment, report approval, creation with payments, immediate sale; a delivery changes, by the seller or by the buyer in the checkout; the seller saves an edit that changed the items or the delivery of a saved order; a message, a choice from the chat or an undo changes a confirmed, paid or deducted order) and whenever a restock publishes `product_stock_increased` (a seller's manual stock edit does not, see Restock). Nothing else deducts: editing never deducts or restores stock by itself (nor does adding from the chat); on an order that is already deducted, the edit's `order_edited` listener settles only the difference. Reason: every path that makes an order due needs a trigger. |
| Enough stock | The result the seller sees right after the response is already deducted. Reason: anything else would show a false «Esperando stock». |
| Short stock | Nothing is deducted and the operation still succeeds; the order is **waiting** («Esperando stock»). |
| All or nothing | Either every item of the order is deducted or none. Example: 4 «Camisa · M» and 2 «Polo · L» with stock 3 and 5: nothing is deducted until «Camisa · M» reaches 4. Reason: a half-deducted order cannot be dispatched and hides what is missing. |
| Warehouse | Stock is checked, deducted and returned in the [warehouse of the order](branches.md#rules): that of its branch today until the first deduction, which stores it, and that one from then on. |
| Restock | Any increase of a variant's stock in a warehouse. Today the only ones are the cancellation of an order that had deducted it, an edit of a deducted order that lowers or removes a line, and a seller's [stock adjustment](products.md#stock-movements-and-adjustments) that adds units (it publishes the event in its own transaction). A seller's manual count edit (product save or variant save) is not a restock: it publishes no event and deducts no waiting order in the same step; see Guarantee. Any future use case that increases stock publishes `product_stock_increased` once per transaction with the variants that actually increased, and gets the same serving. |
| Serving waiting orders | On a restock, the waiting orders of that warehouse that contain an increased variant, of every branch that uses it, are served oldest creation date first; each order whose items all fit the stock left at that moment is deducted, and an order that does not fit is skipped so the next ones are tried. Example: stock left at 3, #1010 needs 5 and #1012 needs 2: #1012 is deducted and #1010 keeps waiting with «hay 1». Reason: simple and predictable, and stock does not sit idle behind a large order (rejected: choosing the order by hand). |
| Restock in one step | The increase and the deduction of the waiting orders it covers commit in the same transaction, so no newer payment, creation or dispatch can take the increased units in between. A sale paid while units are free is deducted right away. |
| Guarantee | A due order whose items all fit is never left undeducted, store pickup included: if the deduction did not complete, the recovery job deducts it within a minute, without seller action and without another restock. This is also how a waiting order covered by a seller's manual stock increase is deducted: it shows «Descontando stock» and the job deducts it within about a minute, unless a newer paid sale takes the units first. Meanwhile the order shows «Descontando stock». |
| Stock source | Stock is never negative and never deducted twice for one order. It is deducted only by this automatic deduction (also after an edit), by shipping, by delivering, and by creation with immediate delivery or shipment; a seller's manual edit of a variant's stock also sets it (replacing the count, with no deduction of waiting orders); it is returned only by cancellation and by an edit of a deducted order that lowers or removes a line (which publish `product_stock_increased`); a seller's adjustment adds or subtracts units outside any order. There is no standalone deduction operation. Every one of these changes records a [stock movement](products.md#stock-movements-and-adjustments): deductions are «Venta» (one movement per order and variant, also when a restock serves several waiting orders), restorations «Cancelación», the settlement of an edit of a deducted order «Edición de pedido». Reason: a second path would bypass oldest first. |
| Ship and deliver | Ship, deliver (`/ship`, `/deliver`, `PATCH /shipping`) and creation with immediate shipment or delivery deduct, in their own transaction, what is not deducted yet: the whole order before the deduction, the part an edit left pending after it. They answer `INSUFFICIENT_STOCK` with nothing persisted when it does not fit, also on a partially paid order that is not due. Reason: a shipped or delivered order is no longer due, so nothing else would take those units. |
| Leaving waiting | A cancelled waiting order leaves the waiting orders and nothing is restored, because nothing was deducted. An order that stops being due (a voided payment, or a delivery or items change that raises the total, and no remaining payment asked to deduct) shows «Stock pendiente» like any unpaid order. |

The order response carries `stockDue` (`null`, `{ kind: "waiting", shortItems: [{ variantId, available }] }`, `{ kind: "partial_waiting", shortItems }` (deducted order whose edit added units that did not fit; mobile shows it like waiting) or `{ kind: "deducting" }`; `orderStockDueSchema`). It is the only representation of «Esperando stock» and «Descontando stock»; `null` covers deducted and not due orders, which `stockDeducted` already tells apart. `available` is the current stock of the order's warehouse, read when the order is read, listed in the order's item order. Use cases that publish a stock event compute it inside their own transaction from the deduction outcome, so a response never mixes two moments; other reads compute it in a read snapshot and read stock only for due orders. List pages never compute it, and dispatch labels compute it once per batch. Nothing new is copied into the order and no history of deduction attempts is kept.

### Mechanism

- Payments, deliveries, checkout and products only publish in-transaction events ([Event bus · In-transaction events](event-bus.md#in-transaction-events)): `payment_confirmed`, `order_delivery_changed`, `order_edited`, `order_stock_deduction_overdue` (recovery) and `product_stock_increased`. One orders listener (`application/deduct-due-stock.ts`) handles them inside the producer's transaction. Reason: it is the only way to answer already deducted and to serve a restock in one step without an outbox (rejected: pg-boss after commit with a transactional outbox, which shows a false «Descontando stock» on every covering payment and lets newer sales take restored units).
- Orders owns the deduction: the due rule, the `stockDeducted` flag and the waiting-order queries are orders data. Products exposes stock capabilities (lock stock rows, one guarded bulk change that changes every row or none and records its movements, decided in the application under the row lock, read stock) and knows nothing about orders; stock is per warehouse (`WarehouseStock`, [Products](products.md#stock-per-warehouse)), so every capability receives the order's warehouse. The inline due-and-fit queries of orders and the overdue-deduction function read the rows of the order's warehouse, through the view `BranchStockWarehouse` until it is deducted ([Branches · Design](branches.md#design)); it receives the restock publisher by injection.
- Stock changes are written by one products module that records each movement in the caller's transaction, under the row lock ([Products · Stock design](products.md#stock-design)). Deduction lines carry the `orderId`; `order_cancelled` and `order_edited` carry the `userId` of whoever cancelled or edited, shown on the movement; that of `order_edited` is `null` when a buyer's message that nobody uploaded (received [through Meta](whatsapp.md#receiving-through-meta)) made the edit, and the movement then shows «Cliente» ([Products · Stock movements](products.md#stock-movements-and-adjustments)). The cancellation restore writes all its lines in one call. Reason: the history must name who moved the stock, and the order data is not copied into the movement.
- The lock order is the same everywhere: order row, then stock rows in `variantId` order. Payment and delivery paths wait on stock rows within their lock timeout; restocks and recovery never wait once they hold their first lock and skip rows held elsewhere (`SKIP LOCKED`), leaving those orders to recovery. Restock and recovery take orders `FOR NO KEY UPDATE`, so inserting a payment or a message on the same order is not blocked.
- Errors are contained per order. Only a failure that ends the whole transaction (Prisma's transaction timeout, a lost connection) rolls back the producer, so its retry is safe. Statement-level failures (lock or statement timeout, deadlock) and data faults roll back to the listener's savepoint and are left to recovery: the payment, delivery or restoration still commits.
- Producers that publish run with a 2000 ms lock timeout and a 3000 ms statement timeout under the 5000 ms transaction timeout, so a lock wait ends as a contained timeout instead of rolling back the payment.
- Serving waiting orders is bounded: at most 100 candidates and a 500 ms budget enforced on every statement, a fixed number of statements whatever the number of candidates. Running out of budget is contained, so a restoration always commits once its own increments succeed, adding at most about half a second. The restoration transaction runs with a 5000 ms timeout and 2000 ms lock and statement timeouts; only a failed increment or a transaction-ending error makes pg-boss retry it.
- Creation with immediate delivery and `registerImmediateSale` deduct through `payment_confirmed`. If the order is still undeducted, the creation rolls back and answers `INSUFFICIENT_STOCK` with the first short `variantId` only when stock is short; a data fault answers `500 INTERNAL_ERROR` and a contended deduction `503 SERVICE_UNAVAILABLE`. Reason: the seller never reads «No hay stock suficiente» when stock is enough.

### Recovery

- Scheduled job `recover-due-stock-deductions`, worker only, cron every minute. pg-boss sends at most one cron job per minute, so each run makes up to three passes, 20 s apart, with none starting after 45 s. Each pass lists the companies with due orders that fit the current stock (a `SECURITY DEFINER` function that returns only company ids) and publishes `order_stock_deduction_overdue` for each order, oldest first, in its own tenant transaction.
- A pass is capped at 200 orders and 10 s, shared fairly across companies with a rotating first company, so one company's backlog does not starve the others.
- The queue is `standard`, with no retry (the next minute is the retry) and 58 s expiry. Reason: a `stately` queue was measured to start a run up to 55 s late after a long run. Overlapping runs are harmless because each order is taken with `SKIP LOCKED` and the listener re-checks the due rule under the lock. The pg-boss schedule row keeps the job alive across deploys and restarts.
- Bound: about 42 s from an order becoming overdue to its deduction while passes are not cut by their budget; measured maximum about 17 s. A backlog above a company's share defers the rest to later passes.
- An order whose deduction fails with a data fault is quarantined in the worker for 10 minutes and logged once per quarantine; it keeps showing «Descontando stock» and needs diagnosis. The quarantine is per worker process and forgotten on restart. Statement-level failures are retried on the next pass.
- With the worker down, recovery stops; payments and deliveries still deduct in their own transaction.

### Accepted gaps

- If, at a restock, a waiting order or one of its stock rows is locked elsewhere, or the serving budget runs out before it, the increased units stay free until recovery and a newer paid sale can take them first. The same happens to an order left «Descontando stock» by a contained failure. Reason: an oldest-first check in every payment is not worth its cost.
- A seller's manual count edit serves no waiting order in the same step (it publishes no event), so a covered order shows «Descontando stock» until recovery deducts it, about a minute, and a newer paid sale can take the units first. Reason: the manual increase is written by the product use cases, which do not publish the restock event yet (Todoist 6hwgCJh37mMQ3fRV). Copy never tells the seller to restock.
- A lost `order_cancelled` publication restores nothing and serves no waiting order; recovery does not restore stock.

## Payments

A payment is either a buyer report («Ya pagué» with a receipt, from the [checkout](checkout.md#payment)) or a payment recorded by the seller. Each one is a variant of `Payment` stored in the same row; the variant data and its transitions live in `orders/domain/payment.ts`.

| State | Meaning | Reached by | Counts toward the balance |
| --- | --- | --- | --- |
| `reported` | The buyer says they paid; carries only a receipt | Buyer report | No |
| `confirmed` | Verified by the seller, with amount and method | Approving a report, or a manual payment | Yes |
| `rejected` | The seller did not accept the receipt | Rejecting a report | No |
| `voided` | A confirmed payment recorded by mistake | Voiding | No |

Transitions: `reported → confirmed`, `reported → rejected`, `confirmed → voided`. `rejected` and `voided` are final; existing records keep their state.

- **Who confirmed:** a confirmation records its actor: the seller, `legacy` for payments recorded before actors existed, or `system` for an automatic confirmation. A confirmation that came from a payment read on the seller's phone also carries the read payment's reference (id, code, time; never the sender). Reason: the order keeps what the seller needs to audit a confirmation after the read payment is deleted. Voiding is always done by a person.
- **Automatic confirmation and «Es este pago»:** a pending report can also become confirmed when the order's buyer name and amount match exactly one payment read by the [payment reader](payment-reader.md) under its rules (two matching words of the name, the exact amount, no competing report), or when the seller picks one of its candidates by amount. Both have the effects of an approval (amount and provider of the read payment, method digital wallet, stock deduction, completion), keep the buyer's receipt as evidence, and use up the read payment. **Aprobar** never uses up a read payment.
- **Amount-mismatch notice:** when the buyer name matched a read payment of another amount, the pending report keeps the notice «El nombre coincide, pero el monto no» with the read payment's provider, amount, code if any and time ([payment reader](payment-reader.md#what-sellers-see)). It stays while the report is pending, is dropped when the report is approved or rejected, and the order's current total is shown with it, never a copy. **Aprobar** / «Confirmar pago» is prefilled with the received amount when below the pending balance, and with the balance otherwise. Reason: a deposit or short payment is not approved with the balance by default.

- **Who sets the amount:** the buyer does not declare amount or method. Approving turns the report into a confirmed payment with the same receipt and the amount and [payment method](checkout.md#what-the-seller-chooses-from) the seller chose. Reason: only the seller knows what arrived.
- **Receipt older than an addition from the chat:** when a message or the seller's choice added products after a report, its approval opens with «Importe recibido» empty on web and mobile, under «Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.», and cannot be confirmed until an amount is typed. A received amount left by the [payment reader](payment-reader.md) still prefills it, capped at the balance. Reason: prefilled with the grown balance, one tap would record money that never arrived.
  - The mark (`productsAddedAfterReport` on a reported payment) is computed on read, never stored, is not in order lists and is sent only to clients with `x-order-chat-additions: 1` ([`order-chat-additions.ts`](../shared/contracts/order-chat-additions.ts)), because installed apps parse orders strictly; an app without it opens the approval with the balance.
  - Undoing the addition clears it. It stays when an addition already reviewed is later removed.
- **Who delivered or shipped:** the order says when the buyer's message marked it delivered (`deliveredBy`) and when a courier's voucher marked it sent (`shippedByVoucher`). Core sends both, also when null, only to clients with `x-order-fulfillment-authors: 1` ([`order-fulfillment-authors.ts`](../shared/contracts/order-fulfillment-authors.ts)), because installed apps parse orders strictly: an installed app keeps reading orders and needs a newer version of the app only to show who marked them.
- **Balance limit:** a confirmed payment is never above the pending balance, which core computes under the order row lock from the confirmed, non-voided payments (reported, rejected and voided ones do not count). A payment above it answers `409 PAYMENT_EXCEEDS_BALANCE` with `balanceDue` (the balance at that moment) and records nothing, so two concurrent payments cannot add up to more than the total: the second one gets the remaining balance. A payment equal to the balance is accepted, and a replay of an already recorded payment id answers the stored order before the rule runs. It applies to a manual payment, to approving a report and to the payments of a new sale (`POST /api/orders` answers the same code and creates nothing); an immediate sale pays exactly its total and cannot hit it. A buyer report for more than the balance is approved for at most the balance, or rejected; the excess is settled with the buyer outside Yoyos (rejected: exempting approvals and recording the real amount as «Exceso recibido», which would bring the excess back through the most common path and add a second rule and message). An approval on an order already paid is refused for the same reason; the report can still be rejected. Core logs each refusal as `payment_exceeds_balance` (info, with `operation` `confirm` or `create_order`), never with amounts, balances or customer data. Shared `checkPaymentAmount` and `paymentProgress` (`shared/orders-payment.ts`) let clients explain the problem before sending; core stays the only authority. Reason: see [Lifecycle](#lifecycle).
- **Approve** and a manual payment that the balance limit accepts record the payment and then apply [Stock deduction](#stock-deduction); with short stock the order is left waiting. A confirmation stores the seller's `deductStockIfPartial` (a voided payment no longer makes the order due). `POST /:id/payments` answers `{ order }`, with `stockDue` from the same transaction.
- **Reject** applies only to a pending report. It keeps the receipt, report date, who rejected it, when, and an optional reason (trimmed, empty means none, at most 200 characters) that the buyer sees. It changes neither the received amount, the balance, stock nor completion. Reason: a wrong receipt must not stay pending forever nor block the buyer. Rejected is final: a mistaken rejection is solved by the buyer sending the receipt again, which creates a new report; the rejected one stays in the history.
- **Repeated decisions:** repeating the same decision on the same payment returns the first result and writes nothing (a repeated approval publishes no stock event and deducts at most once). Approving again with the same amount and method returns that confirmation, even with a different `deductStockIfPartial`; rejecting again returns the original rejection and reason, whatever reason the retry carries; a buyer report resent with the id and receipt of a rejected payment returns the rejection. A different decision is refused: approving a rejected payment, rejecting a confirmed or voided one, or approving with another amount or method answers `409 PAYMENT_CONFLICT`; voiding a rejected or reported payment answers `409 INVALID_TRANSITION`. Clients show both codes as «Este pago ya fue revisado.» and reload. Reason: a retry after an uncertain response must never create a second payment or overwrite a decision.
- **Concurrency:** approve, reject, void and the automatic confirmation lock the order row and update the payment only if its stored status is still the expected one, so decisions from two tabs or web and mobile are serialized.
- **Cancelled order:** reports cannot be approved or rejected (`409 ORDER_CANCELLED`) and no manual payment is recorded; a pending report stays visible, read-only.
- **Several reports:** each report is decided on its own. The checkout lets the buyer have one pending report at a time, as a display rule; core does not refuse a second report.
- **Partial stock choice:** clients offer the partial deduction box only when stock is not yet deducted and the typed amount is below the pending balance (`offersPartialStockDeduction` in `shared/orders-payment.ts`, used by web and mobile); a hidden box sends `deductStockIfPartial: false`. Reason: when the amount covers the balance stock is deducted anyway, so the box only adds noise. It compares with the balance, not the total, so earlier payments count. Web labels it «Descontar stock aunque sea un abono parcial»; mobile «Descontar stock con abono parcial» in the register sheet, the review sheet and the «Nueva venta» payment card. With short stock it leaves the order waiting instead of failing.
- Any active person of the order's company can approve, reject and record; only an administrator can void ([Access](access.md)); an order of another company answers as missing.

### Web «Pago» card

- The card is part of the [order view](order-view.md#pago). Its title carries one label, hidden on a cancelled order: «Falta S/ 148.00» while there is a balance and no report pending, «Pago por revisar» while a report is pending, «Pagado» with a check when paid. The totals (subtotal, delivery charge, total, «Exceso recibido: S/ 12.00») sit above the rows.
- Rows, newest first, one per payment, separated from the totals. Reported: «Pago reportado», «Enviado por el comprador · 11 dic, 4:10 p. m.», «Ver captura», **Rechazar** and **Aprobar**, with no amount or method because the buyer does not declare them; the amount-mismatch notice goes under the row when the report has one. Confirmed: the method as it was named when recorded («Yape Rosa», «Efectivo»; payments without a method keep «Yape», «Plin», «Billetera digital» or «Transferencia bancaria»), the date or «Confirmado automáticamente» (with « · Cód. 482» only when the read payment had a code) when the system confirmed it ([payment reader](payment-reader.md#what-sellers-see)), «Ver captura» when it came from a report, the amount, and a ⋯ menu with **Anular pago**. Rejected: «Pago rechazado · 11 dic», the reason and «Ver captura», no actions. Voided: the method (kept as recorded), «Pago anulado» and the amount struck through, no actions. A saved payment has no remove icon.
- The manual payment is a separate action: **Registrar pago** ▾ offers one item per method of the company's [payment methods](checkout.md#payment-methods), by name, in the list's order, hidden ones included (cash too), and each opens the payment form with that method preset and «Importe recibido» prefilled with the balance. «Medio de pago» in the payment and approval forms lists the same methods; the rules for presets, the catalog (offered only when the list is known to be empty, with the link **Configurar medios de cobro**), loading and an unreadable list are in [Checkout · What the seller chooses from](checkout.md#what-the-seller-chooses-from). While the list loads the button is disabled and reads «Cargando medios de cobro…»; if it cannot be read it stays disabled and the card shows «No se pudieron cargar tus medios de cobro.» with **Reintentar**; the menu never opens empty. Reason: the seller records what arrived, including at an account she no longer advertises, and a payment without a method corrupts the per-method totals. **Registrar pago** shows only while the order is not cancelled, has a product and the balance is above zero. Reason: one form per decision, so the seller never confuses a report with a manual payment.
- A pending report with candidates from the payment reader shows «Pagos recibidos por S/ 25.00» with **Es este pago** next to **Aprobar** and **Rechazar** ([details](payment-reader.md#es-este-pago-seller-pick)).
- **Aprobar** from the row opens a short dialog with «Importe recibido» prefilled with the balance (or with the notice's received amount when it is below the balance; empty after [additions from the chat](#payments)), «Medio de pago» and the partial stock box under the rule above. **Rechazar** asks «¿Rechazar este comprobante?» with «Motivo (opcional, lo verá el comprador)».
- **Amount reasons.** The payment and approval forms check «Importe recibido» with the shared `checkPaymentAmount` before sending and disable the button while it has a problem, with one message under the field per problem: empty («Escribe el monto del pago.»), not numeric («Escribe un importe mayor a 0 con hasta 2 decimales.», which also covers a negative amount or more than two decimals), zero («El monto debe ser mayor que cero.») and above the pending balance («Supera el saldo pendiente de S/ 60.00»). Core decides under the order lock; if it still refuses (another payment arrived first), the dialog shows the same sentence with the balance core sent. Reason: the seller sees why before pressing, and the rule is explained on screen while core stays the only authority.
- **Report on a paid order.** With a zero balance **Aprobar** stays disabled, in the row and in the receipt dialog, with «Este pedido ya está pagado. Si el comprobante repite un pago que ya registraste, recházalo: el motivo que escribas lo verá el comprador.»; **Rechazar** keeps working. Reason: the common case is a transfer the seller already recorded by hand that the buyer also uploaded, so rejecting is the expected step.
- **Anular pago** opens «¿Anular el pago de S/ 20.00?» with «Pedido #1006 · Ana Pérez. El monto vuelve al saldo pendiente.» (without a buyer, «Pedido #1006. El monto vuelve al saldo pendiente.») and the buttons **Anular pago** and **Mantener pago**. Nothing is sent until **Anular pago** is pressed; **Mantener pago**, Esc or closing leave the payment confirmed and the order unchanged. The confirmation is the web's only change: which payments can be voided is the same rule as before. Reason: voiding is easy to hit by accident.
- «Ver captura» opens «Comprobante de pago», a dialog with the receipt fitted to the screen instead of a new tab. For a pending report it shows the pending balance, the notice above the buttons when there is one, **Rechazar** and **Aprobar**; each turns the dialog's decision area into its form while the receipt stays visible (on a phone, a reduced copy stays fixed above the fields). Errors show inside the dialog; after a decision it closes, the result text shows in the card and focus goes to the decided row. If the receipt cannot load, the dialog says «No se pudo cargar la captura.» with **Reintentar**. Closing without deciding records nothing. Reason: the seller decides with the evidence in view and without losing the order.
- After recording or approving a payment the card says «Pago registrado.», or «Pago registrado. El pedido queda esperando stock.» when the returned order is waiting; voiding and rejecting say «Pago actualizado.». No payment action ever shows a stock rejection.
- In a cancelled order the rows are read-only and «Pago por revisar» is not shown; **Anular pago** stays available on the web.
- «Ver captura», the ⋯ menu and the row actions have accessible names that include the row's date and time, so several rows never share a name.

### Mobile

- The order detail keeps its layout: «Registrar pago», «Ver pagos», and **Revisar comprobante** on each report, which opens the review sheet; the receipt opens outside the app.
- The review sheet also lists the report's candidates with **Es este pago** ([payment reader](payment-reader.md#what-sellers-see)); a payment row confirmed automatically shows «Confirmado automáticamente» (and the code only when there is one). The notice shows above the payment fields, also on the **Rechazar** path, and «Confirmar pago» is prefilled with the received amount under the same rule, and empty after [additions from the chat](#payments).
- The review sheet approves with «Confirmar pago» and adds **Rechazar** with the same optional reason, inside the same sheet. The partial stock box follows the same rule in the review and register sheets; when the amount covers the balance its reason reads «No hace falta: al cubrir el saldo, el stock se descuenta solo.».
- After a recorded payment the sheet closes and a status line appears in the «Pagos» card, under the balance: «Pago registrado.» or «Pago registrado. El pedido queda esperando stock.». It is announced once, politely, and stays until the seller leaves the screen or starts another payment, delivery or fulfillment action. Reason: the sheets close on success and had no other surface.
- Rejected payments show «Pago rechazado» with date, reason and «Ver captura», never as confirmed. The summary shows «Pago por revisar» under «Saldo pendiente» while a report is pending and the order is not cancelled.
- Voiding is not offered in a cancelled order on mobile, unlike the web. **Anular pago** first asks, with the native destructive confirmation, «¿Anular el pago de S/ 20.00?» plus «Pedido #1006 · Ana Pérez. El monto vuelve al saldo pendiente.» (without buyer: «Pedido #1006. El monto vuelve al saldo pendiente.»), with **Anular pago** and **Mantener pago**. Reason: voiding changes the balance and the order state, and a stray tap was enough to do it.
- The amount of «Otro monto» in the register sheet and of «Confirmar pago» in the review sheet is checked with `checkPaymentAmount` before sending: under the field, «Escribe el importe del pago.», «Escribe solo números, con hasta dos decimales.», «El importe debe ser mayor que cero.» or «Supera el saldo pendiente de S/ 40.00», and the button stays disabled (its accessibility hint says the same). Core remains the authority: a `PAYMENT_EXCEEDS_BALANCE` answer shows «El pago supera el saldo pendiente de S/ 40.00. Se actualizó el pedido.» with the server balance, reloads the order and closes the register sheet (it would otherwise offer «Registrar S/ 0.00»). Reason: the rule is [Payments](#payments); the client only explains it sooner.
- A report on an order with no balance cannot be approved: the review sheet says «Este pedido ya está pagado. Si el comprobante repite un pago que ya registraste, recházalo: el motivo que escribas lo verá el comprador.», «Confirmar pago» stays disabled and **Rechazar** works. Reason: the common case is a transfer the seller already recorded by hand that the buyer also uploaded.
- The register sheet exposes one «Cerrar» to screen readers (the header button); the dimmed area still closes the sheet by touch but is hidden from the accessibility tree. Reason: two controls with the same name read as a mistake.
- The payment badge of the new sale and the sale list uses `paymentProgress`: «Pagado», «Pago parcial · falta S/ 60.00» or «Pendiente» (the web list says «Por cobrar» or «Falta S/ 60.00»). The order detail uses the [state labels](#mobile-order-detail) instead.
- The order detail does not call `POST /checkout-link` when the screen opens: it reads `checkoutLink` from `GET /api/orders/:id/aggregate`, on every load (the screen reloads on focus), so choosing the store link in Apariencia and returning shows it with no extra request. `subdomain_required` shows «Para compartir este pedido, elige primero el link de tu tienda en Apariencia de la tienda.» with **Ir a Apariencia de la tienda**, and hides «Pendiente de confirmación del comprador». A write answer without the field keeps the last known link. Only an order whose loads never carried the field (it says nothing about the link) falls back to `POST /checkout-link`. Reason: that endpoint answered 409 on every open for a store without a link, and a missing field means «unknown», never «no link».

## Order detail: waiting for stock

### Notice

- **Web:** a warning notice between the page header (with its labels) and the cards. **Mobile:** a warning notice in the scroll content, right after the heading block (state labels, buyer, two buttons), before the products card.
- Waiting: title «Esperando stock» (with branches and warehouses on, [naming the warehouse](#branch-and-warehouse-of-a-saved-order)), one line per short item in the order of the products card, and «Se descontará solo cuando haya stock suficiente. Hasta entonces no se puede enviar ni entregar.». Each line shows the product name, the combination in each platform's format ([Products · Combination text](products.md#combination-text); just the name without options), the quantity and the current stock: web «Camisa (M · Azul): 4 en el pedido, hay 3.», mobile «Camisa (Talla: M · Color: Azul): 4 en el pedido, hay 3.». The wording is neutral because the buyer may have made the order (catalog, chat).
- Deducting: title «Descontando stock» and «Ya hay stock para este pedido; se descontará en menos de un minuto.». No refresh control: the order shows the result when it reloads on focus (mobile) or navigation (web).
- Deducted and not due orders show no notice. The notice has no action, is static (not announced as an alert on every load), has its title as a header, and uses the warning surface and text color plus an icon, never color alone.
- A deducted order with added units that do not fit (`partial_waiting`, from an edit or the chat) has no notice under the header on web: the **Productos** card says «Se guardó el cambio, pero no hay stock suficiente de Gorra negra. Se descontará cuando haya.», titled «Esperando stock en el almacén X» only when the order has a warehouse to name, and **Marcar enviado** is disabled. Mobile shows it like a waiting order.
- The notice appears only on the order detail; there is no list filter or badge, label batches list and print waiting orders unmarked, and no notification is sent when a waiting order is deducted.

The stock state of the order, in the stock line of the mobile detail's **Detalles internos** (the web detail shows it only through the notice and the fulfillment reason):

| Order | Mobile |
| --- | --- |
| Deducted | «Stock descontado» |
| Waiting | «Esperando stock» |
| Deducting | «Descontando stock» |
| Not due | «Stock pendiente» |

A cancelled order shows no stock state, because its stock was restored or never deducted. The web detail has no «Detalles internos» card: the seller's user id and the delivery author's id are not shown (an id means nothing to the seller); the buyer's choice shows as «Elegida por el comprador» in «Entrega», and the internal delivery cost stays there.

### Branch and warehouse of a saved order

With [branches and warehouses](branches.md) on, a saved order, web and mobile, always says its branch and the warehouse its figures come from. A cancelled order names no warehouse.

| Order | What it says |
| --- | --- |
| Info line | «11 dic, 3:05 p. m. · Miraflores · Venta en tienda» |
| «Entrega», stock not deducted | «Sale del almacén Miraflores» |
| «Entrega», stock deducted | «Stock descontado del almacén Miraflores», also when its branch uses another one today: it is where the goods are picked up |
| Waiting | «Esperando stock en el almacén Miraflores» |
| Deducting | «Ya hay stock en el almacén Miraflores para este pedido; se descontará en menos de un minuto.» |
| Reason that blocks shipping or delivering | «Para enviar falta stock de Polo básico (M) en el almacén Miraflores.», and the same with «entregar» |
| Ship or deliver refused because stock changed | «No hay stock suficiente en el almacén Miraflores para enviar este pedido.» |

The order answer carries `place` (branch and warehouse, `orderPlaceSchema` in `shared/contracts/branches.ts`) only for clients that send [`x-branches`](branches.md#installed-mobile-apps) and with the feature on. The order list filters by «Sucursal» (several; none means all) and its rows do not change.

### Fulfillment buttons

Web shows «Marcar enviado», «Entregar directamente» and «Marcar entregado» at the foot of the «Entrega» card ([Order view](order-view.md#entrega)), with the blocking reason above them; mobile shows the single next action, «Marcar como enviado» or, for store pickup, «Marcar como entregado», in the [fixed bar](#mobile-order-detail), with the blocking reason in «Entrega». Both platforms decide with `orderFulfillmentBlock` (`shared/orders-fulfillment.ts`): payment and transition reasons first, then the stock block.

| Order | Ship | Deliver (store pickup included) |
| --- | --- | --- |
| Waiting | Disabled: «Para enviar falta stock de Camisa (M · Azul).» | Disabled: «Para entregar falta stock de Camisa (M · Azul).» |
| Deducting | Enabled: shipping deducts the stock itself | Enabled: delivering deducts the stock itself |

- The reasons name only the short items, as a list («Camisa (M) y Polo (L)», «Camisa (M), Polo (L) y Short (S)»); the quantities stay in the notice. Reason: the notice and the buttons must agree, and mobile would otherwise repeat the notice a few rows below.
- An unpaid order shows the payment reason first («Se puede enviar cuando haya un pago confirmado.», or «entregar»); «Se requiere descontar el stock antes de entregar.» is only a domain guard that the clients no longer reach.
- If stock changed after the screen loaded and a tap still meets short stock, «No hay stock suficiente para enviar este pedido.» (or «…para entregar este pedido.» when delivering) is shown and the order reloads. A partially paid order with short stock and no deduction request is not waiting: it shows no notice, ship stays enabled and the tap fails with that text.
- The [AI assistants' dispatch readiness](assistants.md#dispatch-readiness) uses these rules and sentences, and also marks a partially paid order with short stock as not ready.

### Delivery

- Saving a delivery that makes payments cover the total never fails for stock. Web saves it with the other edits and says «Cambios guardados.», or «Cambios guardados. El pedido queda esperando stock.» when the order ends waiting. Mobile «Entrega» returns to the detail with no success text; the notice is the feedback, because the detail reloads on focus.
- The buyer's checkout confirms a delivery change without any stock message, and the buyer never sees whether the order is waiting ([Checkout](checkout.md#confirmation)).

## Editing a saved order

`editOrder` (`application/edit-order.ts`) is the seller's single operation to change the items, the customer and the delivery of a saved order. Only a seller of the order's company can use it; an order of another company answers as missing. The web route action uses it for all three parts; mobile uses it for the items part only, through `PATCH /api/orders/:orderId/items` (remove items, change quantities) and `POST /api/orders/:orderId/items` ([add one product](#adding-a-product-from-the-mobile-order-detail)); contract `shared/contracts/order-items-edit.ts`. The order review reuses the same items step for its corrections. Reason: one items operation, whatever the caller.

### What the request carries

- The final state of each part it edits, never increments (except the [addition from mobile](#adding-a-product-from-the-mobile-order-detail)): the lines (variant and quantity), the customer (name and phone, or `null`) and the delivery: a change, the dispatch day, or both. A part that is absent is not touched. Reason: repeating a request after an uncertain response cannot add twice.
- For each part, the revision of that part as the client loaded it (see [Conflicts](#conflicts)).
- Everything is applied in one transaction under the order lock, all or nothing. Contracts: `apps/core/src/features/orders/presentation/order-edit-schemas.ts`; limits: `shared/orders-edit.ts`.

### Rules per part

| Part | Rule |
| --- | --- |
| Items | A line per variant, quantity 1 to 9999, at most 100 lines, at least one. A variant already in the order keeps its row: copied name, combination, SKU, unit price and mentioned price, also when its quantity changes or when it is removed and added back in the same save. A kept line keeps its unit price, except when its quantity changes and its variant has volume prices at that moment: then it takes the price resolved for the new quantity with the current sale price and tiers (also for a deactivated variant, which can only be lowered). A new variant takes the resolved price for its quantity. Totals are recalculated; the delivery charge changes only when the order wins or loses [free delivery](discounts.md#losing-the-free-delivery). The seller cannot type a unit price, only give a [discount](discounts.md#manual-discount-and-the-sellers-cap), whose rules for kept and new lines are in [Discounts · Edits](discounts.md#edits). Lines keep the order they were entered in, also after saving and reloading: each line stores its position, and a save sets the positions to the order sent. |
| Deactivated variant | A kept line of a deactivated variant can stay or be lowered. Raising it, or adding a deactivated variant, answers `VARIANT_NOT_FOUND` with its `variantId`. A variant deleted between the lookup and the insert answers the same. |
| Customer | Name and phone, both or none, plus an optional target that picks another customer or creates one ([Customers](customers.md#architecture-and-concurrency)); the order is tied to a customer of the company whenever it has a buyer. Changing name and phone keeps the order's link to its contact and corrects the customer only in the fields that changed; a changed phone owned by another customer answers `PHONE_BELONGS_TO_OTHER_CUSTOMER`. Emptying them is refused with `CUSTOMER_REQUIRED` on an order the buyer confirmed (it can be changed to another customer, not left empty); otherwise an order with a contact keeps the contact with empty name and phone (a WhatsApp order returns to «chat contact without name or phone»); any other order loses its buyer row and reads as «Público general». The order keeps its own copy of the buyer; no contact is updated. |
| Delivery | Either a replacement or an amendment. A replacement (method, district, rate or agency) is quoted again with the `expectedPrice` the seller saw and can answer `TOTAL_CHANGED` with the current price, `RATE_UNAVAILABLE`, `DELIVERY_UNAVAILABLE` or `DELIVERY_METHOD_DISABLED`. An amendment changes only the recipient, the home address text, the reference or the agency identity document, keeps the stored rate, cost and charge and is never quoted. Both record the seller as the author, so «Elegida por el comprador» disappears. An empty reference is stored as `null`. A delivery that was not sent is never re-quoted or rewritten. The day is saved in the same write as the delivery; a day sent alone leaves the delivery and its author, also on an order without one, and publishes no event. |
| Payments | Never changed, voided or removed by an edit. Payment status is derived again, and an overpayment is an amount shown as «Exceso recibido», with no refund recorded. The excess only arises when an edit lowers the total below what was already received, because a payment above the balance is refused. |

### Adding a product from the mobile order detail

**Agregar producto**, the last row of «Productos», adds one product at a time and saves at once, returning to the detail with «Se agregó Polo premium · Negro · M.» and the new total. It is shown on orders whose products can be edited and to who has `orders.sell`, and not while **Editar** is open, so two ways of saving are never mixed. There is no **Deshacer** (**Editar** → **Quitar**), and it resolves no pending: the chat keeps its action.

| Aspect | Behavior | Reason |
| --- | --- | --- |
| Request | The variant, the quantity and an `additionId`, with no revision. Under the order lock core resolves it into the final lines (a variant already there grows its line, up to 9999) and continues as any edit, with its locks, prices, balance, free delivery and stock events. | Adding does not overwrite other lines, so a message or an edit that arrived first does not block it. |
| Offered products only | Core refuses a hidden or unsold variant, also if the picker had listed it. | |
| A paid or buyer-confirmed order | Accepts it: a paid one shows the balance, a confirmed one keeps its confirmation and its link shows the new total. A boleta or factura does not change. | |
| Never twice | The app creates the `additionId` when the sheet opens; a line remembers the last one (`OrderItem.lastAdditionId`) and a repeat answers the order without writing. Before sending, the phone stores the unconfirmed addition (one per order) until core answers; while it is in doubt, **Agregar producto** and **Editar** are blocked and **Comprobar de nuevo** repeats it, also after closing the app. | A second id must not exist while the first may have been saved. |
| Accepted limit | With two sellers adding the same variant to the same order, one unit too many is possible if the first one's answer was lost and the other's addition lands before the check. One seller cannot cause it. | It is rare, visible and removed with **Editar**; a table only for these additions was rejected. |

### Buscar producto (mobile)

The sheet of **Agregar producto** and of the [chat action](message-to-order.md#resolving-from-the-chat): the offered catalog, with photo (initials without one), name, «2 colores · 4 tallas» and price («Desde» when variants differ), then the [choice of values](message-to-order.md#the-action-in-the-chat) and quantity. It opens with the first products and an empty field, returns up to 20 and reads «Buscando productos…», «No encontramos «polo».» with «Los productos ocultos no aparecen aquí.», «No hay productos para mostrar.» or «No se pudo cargar el catálogo.» with **Reintentar**. Its stock is that of the order's warehouse; from a chat without an open order, the main branch's, also for a seller of another branch. «Nueva venta» keeps its own picker behavior and offers hidden products.

### Locks enforced by core

| Order | Items | Customer | Delivery |
| --- | --- | --- | --- |
| Cancelled | `ORDER_CANCELLED` | `ORDER_CANCELLED` | `ORDER_CANCELLED` |
| Delivery shipped or delivered | `DELIVERY_LOCKED` | Editable | `DELIVERY_LOCKED` |
| Stock deducted, delivery pending | Editable: the stock listener settles the difference ([Stock after an edit](#stock-after-an-edit)) | Editable | Editable |

A live boleta or factura locks nothing: see [Orders with a tax document](#orders-with-a-tax-document).

«Descontando stock» is not enforced by core: it is derived and can appear or vanish while the seller edits. A save accepted in that state is harmless, because the items are replaced under the lock and the listener then deducts the new ones. Reason: a lock that depends on a moment would refuse saves for a state the seller cannot see change.

### Orders with a tax document

Changing an order that has a live boleta or factura ([Electronic invoicing](electronic-invoicing.md)) is the business's decision. Core does not refuse any edit because of a tax document or a nota de venta: web save, `PATCH /api/orders/:id/items`, review corrections, `PUT /api/orders/:id/delivery`, buyer checkout work as on an order without one; so do chat messages and **Deshacer mensaje** unless the business closes orders [«Al despachar»](message-to-order.md#open-order), where a live boleta or factura closes the order to them. Orders has no code that refuses an edit because of one (`ORDER_HAS_TAX_DOCUMENT` and `ORDER_HAS_SALES_NOTE` belong to invoicing and only refuse issuing a second document). A document does not change when the order does: it keeps what it issued, and voiding it is out of scope for now.

- **State:** `Order.taxSubmissionLock` is `{ saleDocumentId, status: "issued" | "in_doubt" }` while a boleta or factura is live (sending or unconfirmed counts as `in_doubt`) and `null` otherwise, a rejected one included; a nota de venta never sets it. Orders owns the column and exposes `TaxSubmissionLock`, `OrderForSaleDocument` and the capabilities `findOrderForSaleDocument`, `lockOrderTaxSubmissionLock` and `setTaxSubmissionLock`. Invoicing writes it only through `setTaxSubmissionLock`, under the order lock, and uses it as the guard against issuing while a tax document is live. Orders never imports invoicing.
- **Issuing condition:** `orderForSaleDocumentOf` projects the order for invoicing without its payments: issuing does not read them, and the business decides ([When it can be issued](electronic-invoicing.md#when-it-can-be-issued)).
- **Delivery:** a delivery replacement is quoted again like on any order, and an order issued without a delivery can get one from web, mobile and checkout. An amendment (recipient, address text, reference, identity document) is never quoted.
- **Web confirmation:** the only place that reacts to the document is the saved order view: **Guardar cambios** asks first when the save changes something the document contains: the products, or a delivery replacement (method, district, rate or agency, so the delivery charge). A customer, recipient, address, reference or document change does not ask, also when «Igual que el cliente» copies a customer edit into the recipient ([Order view](order-view.md#what-can-change-when)). Every other path just saves.
- **Cancelling** stays allowed and restores stock; `taxSubmissionLock` stays and the cancel confirmations say that cancelling does not void a boleta or factura (a nota de venta adds no line); a cancelled order cannot get a new document of any kind, and a tax document created before keeps being sent. Payments never touch it.
- **Mobile** reads `taxSubmissionLock: { status } | null` from the order aggregate it already loads (`orderAggregateSchema`) only for the cancel line: **Cancelar pedido** adds «Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla.» in every state. Mobile has no document number to show (the contract carries only the state), so its note names none. Mobile never issues documents and shows no confirmation when saving.

### Conflicts

- Each part has a revision: a digest of its stored content (items: id, variant, quantity, unit price, mentioned price and the discounts given; customer: the order's customer, contact, name, phone and billing; delivery: the full snapshot with its author, plus the dispatch day and transit time when the order has them). Catalog copies, payments, totals, stock and fulfillment are not part of any revision. Reason: no version column is needed and no other writer changes; a payment, a restock or a catalog edit never conflicts with an edit.
- Under the order lock, core drops every sent part whose stored state already equals the request (applied), checks the state locks on the rest, then compares the revision of each remaining part. A difference answers `ORDER_CHANGED` listing the parts. Reason: a repeat after an uncertain answer succeeds without writes even if the first attempt deducted the stock or the order was shipped since.
- A chat message, another tab or seller, a buyer confirmation that changed their details, or the buyer's delivery change conflicts only with the part it changed. Parts do not overlap: a customer-only save succeeds when the items changed.

### Stock and result

- When the items or the delivery changed, the edit publishes the in-transaction event `order_edited` once, and the stock listener deducts the order if it became due and every item fits ([Stock deduction](#stock-deduction)). A customer-only edit publishes nothing. The edit is never refused for stock: with short stock it commits and the order is waiting.
- The result carries the order with `stockDue`, the new revisions and the parts applied. Its amounts are the stored ones: clients compare the stored total with the estimate they showed and say so when it differs ([Order view](order-view.md#outcomes)).
- **Pricing in an edit:** new and raised lines are read as sellable variants with their sale price and tiers; a lowered kept line only needs the variant's current pricing, read in one extra statement and only when some kept line is lowered, also for a deactivated variant. A line whose quantity does not change keeps its stored unit price, so editing only the customer or the delivery never reprices. The same applies to the corrections confirmed by an [order review](order-review.md#the-review).
- Saved lines carry their current stock and sellable state, read in one query of the order's variants (active variants of active products, no cap). If the read fails the stock is unknown: the order stays readable and editable without stock warnings, and core still refuses an unsellable variant on save. When the stored order already locks its items the read is skipped.
- An edit holds the order lock for a fixed number of statements whatever the number of lines. Everything inside the lock is database-only.
- Items of an order whose stock is already deducted can be edited ([Stock after an edit](#stock-after-an-edit)); a deduction never locks them. Payments are never removed or rejected: a higher total with uncovered payments keeps the stock already reserved.

#### Stock after an edit

- `editOrder` never moves stock. Messages, choices from the chat and undos that change a confirmed, paid or deducted order settle it through the same event. It reads, under the order lock and before replacing the lines, the units already deducted by the lines it removes, and publishes `order_edited` with `{ companyId, orderId, returns }` (`returns`: variant → previously deducted units of removed lines). Kept lines keep their row and their `stockDeductedQuantity`; new lines start at 0. Reason: the listener runs in the same transaction and settles by difference, so the stock never swings through zero.
- For a deducted order the listener locks the order row, then the variants in `variantId` order, and per variant compares the lines' `quantity` with their `stockDeductedQuantity`. A lower or removed line returns the difference and publishes `product_stock_increased` like a cancellation. A higher or new line takes what fits; the rest stays pending and the order keeps `stockDeducted = true`. Reason: an edit is never refused for stock.
- An order with pending units answers `stockDue: { kind: "partial_waiting", shortItems }`. The restock listener and the recovery job retry it (all pending units fit or nothing, like a waiting order). Ship and deliver deduct the pending part first, through the helper in `fulfill-order.ts`, and answer the usual short-stock error if it does not fit; `stockFulfillmentBlock` blocks both buttons meanwhile.
- Cancelling returns the sum of `stockDeductedQuantity` per variant, never `quantity`. Reason: a short increase followed by a cancellation returns exactly what was taken.
- After commit the listener logs `order_stock_adjusted` with `trigger`, `returnedUnits`, `deductedUnits`, `pendingLines` and `durationMs`; pending units reuse `order_stock_waiting`.
- A buyer-confirmed order keeps its confirmation after a change; the buyer sees the current products and total on the same link, and the checkout's `expectedTotal` check refuses a confirmation with an outdated total ([Checkout](checkout.md#confirmation)).
- Only the latest items and customer are kept; there is no history of earlier versions.

## Creating an order

`POST /api/orders` is the single creation endpoint. The client sends only its own data: the order UUID, `variantId` and positive integer `quantity` per item (at least one, no repeated variants), and optionally:

- `payments`: each with a client-generated `paymentId`, amount, `deductStockIfPartial` and the choice: either `paymentMethodId` of one of the company's [payment methods](checkout.md#payment-methods) or, only when the company has none, the catalog shape (`method` `digital_wallet` or `bank_transfer` with optional `walletProvider`). A method of another company or an unknown one answers `422 PAYMENT_METHOD_NOT_FOUND` and records nothing; a deleted method of the company is accepted. A sale with several payments reads its methods once.
- `delivery`: a rated delivery selection plus the `expectedPrice` the seller reviewed.
- `deliverImmediately`: confirms a hand-over delivery at creation.
- `scheduledDispatchDate`. It is dropped from a sale delivered or shipped on saving, which has nothing to dispatch; otherwise the transit time of the delivery's rate is copied next to it.

`deferStockDeduction` is still accepted and ignored, so a sale queued on a device before it was removed is saved as a plain save, never rejected.

Company, seller, prices, totals, statuses and dates come from core; extra fields are rejected. Creation, delivery, payments, stock deduction and delivery confirmation run in one transaction: all succeed or none persist. Reason: a half-created sale would leave inventory and cash out of sync. Payments never fail for stock: with short stock the order is saved with every payment and left waiting. Only immediate delivery or shipment requires stock and rolls the whole creation back without it. The use case is `createCompleteOrder` (`application/create-complete-order.ts`); it reuses the public order operations inside the same transaction instead of a separate implementation.

The endpoint also accepts the fixed body `payment: { method: "digital_wallet" }` with `delivery: { method: "handover" }`, which registers an immediate sale paid in full and delivered by hand (`registerImmediateSale`). `POST /api/orders/pending` and `POST /api/orders/immediate-sale` remain for clients that still call them.

Every order, from any source, is created with its buyer checkout enabled, so its link exists from the start ([Checkout · Link and access](checkout.md#link-and-access)).

Every successful creation returns `201` with `orderAggregateSchema`.

### Errors

Errors use the envelope `{ code, error, issues? }`; `issues` points to the affected item by `index` or `variantId` when core knows it. Clients pick visible messages by `code`, never by the `error` text.

| Situation | HTTP and code |
| --- | --- |
| Malformed body, query or ID | `400 INVALID_INPUT` |
| Body is not JSON / larger than 100 kB | `415 UNSUPPORTED_MEDIA_TYPE` / `413 PAYLOAD_TOO_LARGE` |
| Business rule broken / mixed currencies | `422 INVALID_ORDER` / `422 CURRENCY_MISMATCH` |
| Variant not available in the company, or deactivated (see [Products](products.md)) | `404 VARIANT_NOT_FOUND` with `variantId`; clients mark the item «ya no está disponible» |
| Not enough stock for immediate delivery, immediate shipment or an immediate sale | `409 INSUFFICIENT_STOCK` with the short `variantId` (nothing persists) |
| Repeated order ID | `409 ORDER_ALREADY_EXISTS` |
| Delivery already progressed / payment not covered | `409 DELIVERY_LOCKED` / `409 PAYMENT_REQUIRED` |
| A payment of the new sale is above what the order owes | `409 PAYMENT_EXCEEDS_BALANCE` with `balanceDue`; nothing is created |
| Known persistence failure, or a contended stock deduction for immediate delivery | `503 SERVICE_UNAVAILABLE` |

An order of another company responds exactly as a missing one. Outside creation, `INSUFFICIENT_STOCK` remains only for shipping and delivering (`/ship`, `/deliver` and `PATCH /:id/shipping`).

### Uncertain responses

A lost response, a technical error or `ORDER_ALREADY_EXISTS` does not prove the order failed. The client reads `GET /api/orders/:id/aggregate` and checks company, ID and expected result. If it is `ORDER_NOT_FOUND`, the client may resend with the same ID; it never generates a new ID to resolve an uncertain attempt.

## Other operations

All under `/api/orders`, authenticated, scoped to the session company and sent with `Cache-Control: no-store`:

| Operation | Route |
| --- | --- |
| List with filters (view `all`/`unpaid`/`undelivered`, search, created dates, delivery status, courier, scheduled dispatch, shipped dates), 20 per page; each item carries `balanceDue`, so web and mobile tell a partial payment from an unpaid one without computing it | `GET /mixed` |
| Read one order (with `stockDue`, and `checkoutLink`: `{ kind: "ready", url }` or `{ kind: "subdomain_required" }`; no field for a cancelled order or when the link cannot be read, which means unknown, never «no link») | `GET /:id/aggregate`; the company subdomain is read in parallel with the order (one primary-key lookup that every caller of the route pays, on purpose: no cache and no opt-in flag), a failed or thrown read never fails the route, and the pure `checkoutLinkOf` (`application/checkout-url.ts`) decides which order shows which link, for this route and for the web detail |
| Search sellable products (`search`, `variantIds` up to 100, `inStock=true` to keep only products with an active variant in stock, shown with all their active variants, each with its volume prices) | `GET /catalog` |
| Sale price and volume prices of the company's variants of any status (`variantIds`, 1 to 100), so the edit and review screens estimate kept lines | `GET /variant-prices` |
| Register / void a payment | `POST /:id/payments`, `POST /:id/payments/:paymentId/void` |
| Reject a buyer report (body `{ reason: string \| null }`) | `POST /:id/payments/:paymentId/reject` |
| Set delivery / update shipping and dispatch date. `PUT /:id/delivery` takes a replacement, an amendment or only the day; a body without a day keeps the saved one | `PUT /:id/delivery`, `PATCH /:id/shipping` |
| Edit items, customer and delivery of a saved order (web) | Action `save_changes` of the web order route, on `editOrder` |
| Edit items of a saved order (mobile: remove, quantity) | `PATCH /:id/items` |
| Add one product (mobile) | `POST /:id/items` |
| Photo of each variant of an order, the variant's or else the product's first, hidden and inactive products included | `GET /:id/item-photos` |
| The app's picker: offered products with photo, for the warehouse of `orderId` or of a `newChatOrder` | `GET /catalog?view=picker` |
| Read / confirm the order review; undo what one message did; record a taken checkout link | `GET /:id/review`, `POST /:id/reviews`, `POST /:id/messages/:messageId/undo`, `POST /:id/link-actions` ([order-review](order-review.md)) |
| Ship, deliver, cancel | `POST /:id/ship`, `/deliver`, `/cancel` |
| Read the buyer checkout link (idempotent, mobile fallback when the aggregate does not carry `checkoutLink`; `409 SUBDOMAIN_REQUIRED` or `409 ORDER_CANCELLED`) | `POST /:orderId/checkout-link` |

There is no route that deducts the stock of an order.

`GET /` and `GET /:id` serve the older completed-sales contract (`orderSchema`, `listOrdersResponseSchema`).

AI assistants read orders through the orders feature's composed operations, not these routes; their search never matches the buyer phone ([AI assistants · Tools](assistants.md#tools)).

Day filters select whole inclusive days in `America/Lima`, converted to UTC instants with an inclusive start and exclusive end (`shared/orders-date.ts`); dates are displayed in Lima too. Reason: sellers operate in Peru and the filter must match the time shown, regardless of the phone's zone.

## Layers

- **Core** owns pricing, stock, authorization, company isolation (RLS) and historical copies. Routes and React Router actions validate input with Zod once and call the orders use cases; they never receive company or seller from the client.
- **Mobile** owns interaction, the temporary cart, the shown total and recovery of uncertain confirmations. It imports shared contracts, `Money` and `Result`, never core entities.
- Orders call the products feature to search the catalog and to lock, deduct and read stock; they do not write products tables directly. Products publishes stock increases through a publisher it receives by injection and never imports orders.

The product picker reads `GET /api/orders/catalog` with `branchId` (a new sale) or `orderId` (the warehouse of that order, also when it is cancelled, because the save is what refuses), never both: the two name different warehouses, so a request with both is `400 INVALID_INPUT`. The app's [Buscar producto](#buscar-producto-mobile) uses `view=picker`, which takes exactly one of `orderId` or `newChatOrder=true`.

## Web sales flow

Creating and reviewing an order share one screen, described in [Order view](order-view.md). **Guardar venta** uses the creation endpoint above.

- A line whose quantity exceeds the stock shows «Disponible: 3. Si lo cobras, el pedido quedará esperando stock.».
- Each payment row of a new sale is checked against what the rows above it leave to collect: a row over it shows «Este pago supera lo que falta cobrar de la venta: S/ 15.00.» (for a S/ 55 sale, S/ 40 then S/ 20), and **Guardar venta** is refused with focus on that row, like every invalid field of the screen. A row refused by core anyway (its total came out lower than the estimate) shows «Los pagos suman más que el total de la venta. Revisa los montos de los pagos.»; nothing is created and the form stays intact. Reason: on a sale not yet saved there is no «saldo pendiente» on screen to name, so the message names the amount the row may still collect.
- Each line shows the unit price and amount that [volume prices](volume-prices.md#rules) give for its quantity, with no mark or label that a tier applied; changing the quantity changes them at once. Promotions, manual discounts and free delivery are shown as in [Order view · Discounts](order-view.md#discounts). **Guardar venta** resolves again in core with the current values; if the stored amounts differ from what the screen showed, web shows the stored ones.
- Saving with payments and short stock succeeds and opens the order, which shows «Esperando stock».
- With «Marcar como entregado al guardar», short stock is still refused with «No hay stock suficiente para uno de los productos.»: nothing is recorded and the form stays intact; the seller can save it without delivering it. Reason: delivering deducts the stock itself and refuses when it is short.

## Web sales list

«Ventas» (`/orders`, `apps/core/app/routes/order-list.tsx`) lets the seller read each sale in one glance (who, what is left to do, how much) and narrow the list with a few taps. Pages of 20, newest first; the title counter is the number of sales that match. Row selection and its label and courier actions are described in [Dispatch preparation](dispatch-preparation.md). The mobile app keeps its own list.

### Rows

| Column | Content |
| --- | --- |
| Select | Checkbox. |
| «Pedido» | «#1126», the row's only link, and under it the creation date in Lima time: «11 dic · 3:05 p. m.», with the year only when it is not the current one. |
| «Cliente» | The buyer label of [Order view · Buyer label](order-view.md#buyer-label) in normal text: the name, else the buyer phone, else, for a chat order, the contact's number or username; «Sin cliente» in muted text when there is nothing to show. |
| «Pago» | «Por cobrar» (nothing confirmed) or «Falta S/ 65.00» (partial), as warning badges; «Pagado» muted with a check. |
| «Entrega» | «Por entregar» (neutral badge), «Enviado» (info badge), «Entregado» muted with a check, then the district in muted text. |
| «Total» | Right-aligned, bold. |

- A completed sale shows «Completado» with a check in «Pago» and nothing in «Entrega»; a cancelled one «Cancelado», with the whole row muted. Muted text keeps at least 4.5:1 contrast in light and dark.
- A row takes two lines at most (plus the skip warning of a selected row). The list shows no WhatsApp mark, catalog, buyer-confirmation or review text, phone under the name, units or district column: they live in the order view, and search still matches the phone. Reason: the founder found the old five-line rows unreadable (2026-12-12; rejected: keeping «Por confirmar», which would mark most sales registered by hand).
- In a container narrower than 48rem each sale is a block with its checkbox: number first so every block starts at the same place, then customer and total; states and district; date. «Seleccionar página» stays above the blocks.

### Search and quick filters

- The search field matches name, phone and order number. Its text «Buscar por nombre, teléfono o n.º de pedido» is the placeholder and the accessible name, with no visible label; narrow screens show «Buscar por nombre, teléfono o n.º».
- **Por cobrar** (not cancelled, confirmed payments below the total, so partial sales included) and **Por entregar** (not cancelled, delivery pending or shipped) are independent toggle buttons with a check when on; none on lists every sale, and there is no «Todos». Each shows a counter: the sales the list would show with that toggle on, keeping search, drawer filters and the other toggle.

### Filters drawer

| Filter | Options | Selection |
| --- | --- | --- |
| «Fecha» | «Hoy», «Ayer», «Últimos 7 días», «Últimos 30 días», «Este mes», «Entre dos fechas» («Desde», «Hasta») | One |
| «Pago» | «Sin pago», «Pago parcial», «Pagado», «Pago por revisar» | Several |
| «Entrega» | «Sin enviar», «Enviado», «Entregado» | Several |
| «Fecha de despacho» | «Atrasado», «Para hoy» | Several |
| «Modalidad de entrega» | «Domicilio», «Agencia», «Recojo en tienda» | Several |
| «Origen» | «Registrado por el vendedor», «WhatsApp», «Catálogo», and «Venta en tienda» while the [feature](cash-register.md) is on | Several |
| «Categoría» | «Todas las categorías» and the store's categories | One |
| «Cliente» | «Todos los clientes», «Sin cliente» | One |

- Options of one filter add up (OR); filters, toggles and search narrow each other (AND).
- «Sin cliente» returns only orders without an `OrderBuyer` row. A chat order always has one (even empty, tied to its contact), so it is never listed under «Sin cliente», including one whose row shows the contact's number or username. Search matches the buyer's phone, not the contact's number or username (finding a chat order by its contact number is not offered).
- «Pago» counts confirmed payments only: «Sin pago» nothing confirmed, «Pago parcial» above zero and below the total, «Pagado» covering it (completed sales included). «Entrega» matches the delivery state (completed sales are «Entregado»). Cancelled sales never match a toggle or a «Pago», «Entrega» or «Fecha de despacho» option; they match the rest.
- «Pago por revisar» is the exception to confirmed payments: not cancelled sales with at least one reported payment neither approved nor rejected, fully paid ones included, each listed once.
- «Fecha de despacho» reads the scheduled dispatch date of sales with delivery pending, so shipped, delivered and undated ones match neither option: «Atrasado» is scheduled before today and «Para hoy» today. These two filters are what the [dashboard](dashboard.md) counters open.
- «Modalidad» is the delivery chosen for the sale; one with no delivery yet matches none. «Origen»: registered in Yoyos by any user of the store, created from a chat, placed from the catalog, or charged at the counter, which «Registrado por el vendedor» leaves out. «Categoría» matches a sale with any product currently in that category.
- Dates are whole Lima days on the creation date, relative to the day the list is opened; «Últimos 7 días» is today and the six days before, «Este mes» from the 1st to today, and a range includes both days, either may be empty.
- Choices apply only with the primary button, which counts the matches with the current search and toggles: «Ver 9 ventas», «Ver 1 venta». While the count loads or if it fails it reads «Ver ventas» and still applies. Closing the drawer discards the choices; **Limpiar** unselects everything without applying. At 390 px the drawer is full width and its buttons stay visible while the content scrolls.

### Applied filters and states

- Under the search row, «Filtrando por:» shows one label per drawer filter in use («Últimos 7 días», «1 dic – 11 dic», «Desde 1 dic», «Sin pago, Pago parcial», the category name, «Sin cliente»), each with an X named «Quitar …», and **Borrar filtros**, which clears only the drawer filters. «Filtros» shows how many labels there are. Search and toggles are not labels.
- Without sales: «Aún no hay pedidos. Crea tu primera venta para comenzar.». With no matches: «No hay ventas con estos filtros.» and **Ver todas las ventas**, which also clears search and toggles. Load errors and invalid filters in the address show «No se pudieron cargar las ventas» / «Filtros no válidos» with «Volver a ventas».
- Search, toggles, filters and page live in the address (`search`, `unpaid=1`, `undelivered=1`, `date`, `from`, `to`, `payment`, `delivery`, `dispatch`, `method`, `source`, `category`, `customer`, `page`): back, reload and a shared link keep them, and any change returns to page 1. The drawer count comes from `/orders/count` with the same query.
- The texts belong to the web list only; the order view and the mobile app keep theirs. Every text exists in Spanish and Portuguese.

## Mobile sales flow

- "Nueva venta" holds two stages, products and review, in one route so the selection survives moving between them. The cart is in memory only: leaving with items asks to discard them; there is no persistent draft.
- Products are searched by name; a variant is chosen and a quantity set. The shown price and stock guide the seller but do not reserve units. Only active variants, and products with at least one, are offered, in saved option and value order. A search returns up to 20 products with all their active variants, which is accepted at current catalog sizes.
- Variants and items show their combination as «Talla: M · Color: Azul» on mobile and «M · Azul» on web ([Products · Combination text](products.md#combination-text)).
- Lines show the unit price and amount that [volume prices](volume-prices.md#rules) give for their quantity, with the picker's tiers (also for a refused sale reopened for review), without any mark. Core resolves again on saving, and «Revisa el importe cobrado» covers a difference.
- A line above the shown stock warns «Solo hay 3 disponibles. Puedes guardarlo y cobrarlo; si lo cobras, quedará esperando stock y no podrás enviarlo hasta que se descuente.» («Solo hay 1 disponible. …» for one unit).
- A sale rejected with `VARIANT_NOT_FOUND`, sent directly or from the queue, returns to the review stage with the item marked «L / Azul ya no está disponible.»; the seller removes or changes it and confirms again.
- The review stage sets payments, delivery, delivered/pending and scheduled dispatch date. The «Despacho» row and the day of the delivery form are the same value, and a sale handed over on saving has neither. When payments would deduct stock (they cover the total, or one deducts stock if partial) and a quantity exceeds the shown stock, an inline warning stays above **Guardar**: «Falta stock: se guardará con los pagos y quedará esperando stock.». **Guardar** saves directly with every payment; there is no stock dialog. Reason: it produces the same order, and a dialog only adds a tap. The warning uses the shown stock, so a sale whose server stock dropped after the screen loaded saves as waiting with no warning, and the detail it opens shows the notice; one whose server stock rose saves already deducted.
- Marking the order delivered requires the balance to be covered and quantities within the shown stock; with short stock saving stays disabled with «Reduce la cantidad para guardarlo como entregado.». Dispatch at creation with short stock stays blocked with «Para enviar falta stock de …». A pending order without payments that deduct saves regardless of stock.
- The «Cliente · opcional» card searches and picks a customer, or creates one with **Nuevo cliente**, with the same behavior as the web ([Customers](customers.md#customer-search-and-nuevo-cliente)); the sale queued offline carries the picked customer's id or the typed customer and is resolved when it syncs.
- Each payment of the review stage is checked in order against what the earlier ones leave to collect (`paymentsOverLeft`, in cents, once the shipping rate is chosen: before that the total is not final and the register sheet accepts an amount above the balance): the row shows «Este pago supera lo que falta cobrar de la venta: S/ 15.00.» and **Guardar** stays disabled, because `prepareOrder` refuses a draft whose payments exceed the total. If core still refuses (its total came out lower than the estimate), the screen says «Los pagos suman más que el total de la venta. Revisa los montos de los pagos.» for an immediate or a queued save, not the generic error. Reason: [Payments](#payments); there is no «saldo pendiente» on a sale not yet saved to refer to.
- With nothing saved, the only choice of the delivery form is selected by itself (with its only agency), so saving never asks to choose among one.
- After **Guardar pedido** the detail it opens shows «Venta guardada.» at the top, announced once politely, when the total did not change; otherwise the «Revisa el importe cobrado» card appears instead. Reason: saving navigated to the detail with no sign that it had worked.
- Confirming requires a connection. While offline the cart stays editable.
- The order detail reloads when the screen gains focus, and when a seller notice for that chat arrives while it is open, at most once every 2 s.
- Before sending, mobile stores the request in a per-company queue in secure storage (`infrastructure/pending-order-confirmation.ts`); if it cannot store it, it does not send. A double tap and the background sync share one request per sale.
- When the result is uncertain, the sale stays queued and the seller can keep selling. The queue is sent automatically on sign-in, on returning to the app, on reconnecting and with exponential backoff with full jitter (up to 5 minutes). Each attempt first reads the ID in core and resends only on `ORDER_NOT_FOUND`.
- A definitive rejection during sync stops retries; the sale appears in "Nueva venta" for review and is saved again with the same order and payment IDs. The queue survives restart and sign-out and is shown only in its company. An unreadable stored sale is shown as an error that can be discarded without blocking new sales.
- If the total registered by core differs from the shown total, mobile shows both right after completing or recovering that attempt, so the seller adjusts the charge outside the app. Opening the order later shows only the registered total.

### Mobile order detail

The detail follows the web's saved order ([Order view](order-view.md#saved-order-header)) in texts and data, with one primary action always at hand. Reason: the seller learns one order screen, and collecting or shipping must not depend on scrolling. From top to bottom:

- **App bar:** back, «Pedido #1042» and the ⋮ menu: **Copiar enlace** and **Compartir enlace** when they are not one of the two visible buttons, **Abrir enlace**, **Detalles internos** (stock state, seller, completion date, delivery cost and who recorded it) and **Cancelar pedido** while the order is active and its delivery pending. The link actions are left out without a link, on a cancelled order and while products are being edited; **Cancelar pedido**, while another write is in flight or in doubt.
- **State labels:** «Por cobrar S/ 60.00», «Pago por revisar» (a reported payment wins over the balance) or «Pagado» with a check, plus «Por entregar», «Enviado» or «Entregado»; «Completado» or «Cancelado» alone. No card repeats them.
- **Buyer and date:** the [buyer label](order-view.md#buyer-label) with the WhatsApp mark and the short date, «Desde el catálogo» for a catalog order, and «Pendiente de confirmación del comprador» (active orders) or «Confirmado por el comprador»; a cancelled order shows neither.
- **Two buttons:** **Enviar enlace** and **Copiar enlace**; when the label can be printed (home or agency delivery, not cancelled), **Imprimir rótulo** (**Ver tanda de rótulos** with a batch in progress) and **Enviar enlace**. An in-store sale has [**Imprimir o compartir**](cash-register.md#ticket-in-the-app) in the place of the first one, followed by **Enviar enlace**; it keeps that button alone when cancelled. Without a [sendable contact](checkout.md#send-link), **Copiar enlace** takes the place of **Enviar enlace** and, when there is no ticket or label button, **Compartir enlace** that of **Copiar enlace**. Reason: once there is something to ship, the label is the next errand, and the rest stays one tap away. The URL is not shown, except after a refused copy, so the seller can select it by hand.
- **Order notices** go under the buttons: cancellation, [waiting for stock](#order-detail-waiting-for-stock), «Venta guardada.» and «Revisa el importe cobrado».
- **Productos:** one row per item with its photo (initials without one), variant, SKU, quantity × price and subtotal, then [**Agregar producto**](#adding-a-product-from-the-mobile-order-detail); the totals are only in **Pago**. At the foot, one row with the [latest change by message](order-review.md#screens). **Editar** starts the [edit mode](order-review.md#screens).
- **Pago:** subtotal with the units, the delivery only when it is charged or paid at destination (its cost, with «Pago en destino» under the label), the extra fee, the total, «Recibido» and «Saldo» only when partly paid, the excess received, and every payment with its receipt, code, reason and actions; a confirmed payment shows its method and date without repeating «Pago confirmado», which screen readers do hear. While products are edited, the subtotal and total are the estimate, with its note.
- **Entrega:** label and value rows: Modalidad, Dirección, Agencia or Punto de recojo, Indicaciones, Recibe (phone and document), Costo interno and Despacho (the day, followed by «llega aprox.» and the arrival date when the order has a transit time), which opens the day picker while the delivery can change; that picker takes any date, also a past one, and clears it. Without a delivery, only Modalidad «Por definir» and Despacho; a sale handed over without a delivery shows no card. Then the shipped date and the one reason why the next step is blocked. Editing needs no payment.
- **Cliente:** name, phone as a call link and the [current customer data](customers.md#seller-screens) line. The customer and the billing data are corrected on the web.

**Fixed bar.** Above the tab bar: the amount that matters now and one primary action, the first that applies:

| Order | Amount | Action |
| --- | --- | --- |
| Has a reported payment | «Por revisar», the balance (a report has no amount until it is reviewed) | **Revisar pago**, the oldest report; the others keep **Revisar comprobante** in their row |
| The next fulfillment step is allowed | «Falta cobrar» with the balance, or «Pagado» with the amount paid | **Marcar como enviado** or **Marcar como entregado**; with a balance, **Cobrar saldo** is a secondary button in **Pago** |
| Has a balance | «Falta cobrar» | **Registrar pago**, or **Cobrar saldo** after a first payment |
| The next step is blocked | «Pagado» | That step, disabled; **Entrega** says why |

Completed and cancelled orders have no bar, and while products are edited the edit bar takes its place, so there is never more than one. Opening another order from a link or a notification discards an unsaved edit of the previous one. Reason: a single next action; the reported payment goes first because the money may already be in.
