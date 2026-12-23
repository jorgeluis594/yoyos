# Volume prices

A variant can have volume prices («desde 10 unidades, S/ 8.00 cada una; desde 50, S/ 6.00»). When the quantity of an order line reaches a tier, the line's unit price is the tier's, whether the line comes from the seller's sale, an order edit, a chat message or the catalog cart. Each variant keeps its own tiers, so a shop that sells wholesale does not duplicate a product to hold a second price.

This document owns the rule: what a tier is, how a price is resolved, how tiers are validated, stored and exchanged. The screens that edit them are in [Products](products.md#volume-prices); the order surfaces that price lines are in [Orders](orders.md), [Order view](order-view.md), [Order review](order-review.md), [Message to order](message-to-order.md) and [Public catalog](public-catalog.md).

Code: `shared/volume-prices.ts` (the rule and the check, imported by core, web and mobile), `apps/core/src/features/products/` (storage, validation, reads), `apps/core/src/features/orders/` (pricing of lines). Schema: `ProductVariantVolumePrice` in `apps/core/prisma/schema.prisma`. Contracts: `shared/contracts/products.ts` and `shared/contracts/orders.ts`.

## Rules

| Aspect | Rule |
| --- | --- |
| Where volume prices live | On the variant, active or inactive. Each variant has its own, also when the product has several sizes at the same sale price. A product without options has them on its only variant, edited from the product form. Reason: a product-level tier would apply one size's wholesale price to another. |
| A tier | A minimum quantity («Desde») and a unit price; it applies to lines whose quantity is at least its minimum. |
| Resolution | The line's unit price is the price of the tier with the highest minimum the quantity reaches; below the lowest tier, the variant's sale price. With sale price S/ 10.00 and tiers 10 → S/ 8.00 and 50 → S/ 6.00: 9 units S/ 10.00; 10 and 49 S/ 8.00; 50 and 200 S/ 6.00. |
| Whole line | The tier price applies to every unit of the line, not only to the units above the minimum: 12 units at the 10 tier are 12 × S/ 8.00 = S/ 96.00. Reason: it is the common wholesale rule and keeps one price per line. |
| Per line | Only the line's own quantity counts. 6 «M / Azul» and 6 «L / Azul» are two lines of 6 and neither reaches a tier of 10. |
| One resolution | Seller sale (web and mobile), order edit, order review corrections, chat messages and the catalog cart with **Continuar** use the same function with the variant's current sale price and tiers, so the same variant and quantity cost the same everywhere at the same moment. Reason: charging differently depending on where the line came from is a bug. |
| Who decides | Core resolves the price when a line is created or its quantity changes. What web and mobile show before saving is an estimate computed with the same function; the amounts core stores are the ones that count. |
| Stored, not recalculated | The resolved price is stored as the line's unit price with its subtotal. Reading an order (detail, list, checkout, totals) never resolves again, and nothing records that the price came from a tier. Reason: a sale from yesterday must not change when the shop edits its tiers today, and the stored-totals check keeps holding. |
| Existing line | A line whose quantity does not change keeps its stored unit price, whatever happened to the variant's prices since. When its quantity changes it is resolved again only if the variant has volume prices at that moment, taking also the current sale price; a variant without volume prices keeps the stored price. Reason: a variant without volume prices behaves exactly as before the feature (rejected: always resolving again, which would bring a changed sale price into any quantity edit of shops that never use tiers). |
| Accepted costs of the existing-line rule | A line sold at S/ 8.00 by a tier later removed keeps S/ 8.00 when lowered to 5. A line of 3 at S/ 10.00 of a variant with tiers whose sale price is now S/ 11.00 takes S/ 11.00 for all units when changed to 4. The edit screens show both before saving. |
| New line | Always resolved with the variant's current sale price and tiers. |
| Inactive variant | Keeps its tiers and they can be edited. No new line can be created with it, so its tiers reach only kept lines: lowering a kept line of it resolves with its tiers by the existing-line rule (12 × S/ 8.00 lowered to 5 becomes S/ 10.00 when its tier starts at 10). |
| Mentioned price | The price the buyer mentioned in a chat stays a note and never changes the unit price; a tier does not change the mentioned price. The note shows when the mentioned amount differs from the stored unit price times its units, so it can appear or disappear when a line crosses a tier ([Orders · Mentioned price](orders.md#mentioned-price)). Reason: the catalog, with its tiers, is the only price authority; there is no seller-set line price for a tier to overwrite. |
| Money | A tier price is an exact unit price with two decimals; there are no percentages. A line amount is unit price × quantity with `shared/money.ts`, never rounded, so cart, order and checkout show the same totals. [Discounts](discounts.md) apply on top of this price. |
| 99-unit limit | A catalog line and a chat item go up to 99 units, so tiers above 99 apply only to sales and order edits the seller makes. The chat limit is not lifted. The editors show a non-blocking hint for a minimum above 99. |
| Hidden from buyers | No catalog screen lists tiers, shows a wholesale label or strikes a price through because of a tier: the product page shows the sale price and the buyer only sees the cart total go down. Struck-through prices come only from [discounts](discounts.md). The one exception is the `rosa` private theme's product page, which lists the chosen variant's tiers as «Precio por cantidad» ([Public catalog](public-catalog.md)); the product page read carries each variant's tiers for it, and the catalog list never does. The tiers are not secret (any buyer discovers them by raising a quantity) and the cart receives them to compute its total. |
| Same sale price elsewhere | The seller's product list («Desde» the minimum), «Nueva venta» search results, the order picker, the catalog and the AI assistants' product tools keep showing the sale price, reduced where a [promotion](discounts.md#promotions) applies (the assistants' tools never); a tier never enters them. |
| Not supported | Coupons, prices per category or customer, separate wholesale lists (percentage and amount reductions are [discounts](discounts.md), not tiers); bulk editing of tiers from the variants table; a unit price the seller agrees by hand for a line; recalculating existing orders when prices change; reading «2 en 70» in chat against tier prices (it keeps comparing with the sale price). Reason: a tier answers wholesale prices only. |
| Parity | Web and mobile apply the same rules, limits and texts; core validates. |

## Validation

One check, `checkVolumePrices` in `shared/volume-prices.ts`, is used by the editors on **Listo** and on save and by core's products domain on every write. Limits live in `volumePriceLimits` (5 tiers per variant, minimum from 2 to 9,999). They are business limits shared by both apps and core, not environment values.

| Check | Rule and text (es) |
| --- | --- |
| Minimum quantity | A whole number from 2 to 9,999. «Desde 1» is refused: «Desde 2 unidades. Para 1 unidad se cobra el precio de venta.» |
| Duplicate | Two tiers of a variant cannot start at the same quantity: «Ya hay un tramo desde 10 unidades.» on the second. |
| Below the sale price | Each tier price is greater than zero, has at most two decimals, is at most 999,999,999.99 (the sale price's ceiling) and is strictly lower than the sale price: «Debe ser menor que el precio de venta (S/ 10.00).» |
| Decreasing | Prices go strictly down as **Desde** goes up: «Debe ser menor que el precio desde 10 unidades (S/ 8.00).» on the higher tier. A tier that charges the same or more for buying more is a data-entry mistake. |
| Amount | Excess decimals are refused, never rounded: «Usa como máximo 2 decimales.» A row with only one field filled: «Completa la cantidad y el precio.» A row with both fields empty is ignored. |
| Count | At most 5 tiers. |
| Sale price not above a tier | Lowering the sale price to or below the variant's first tier (the lowest minimum, which has the highest price) refuses the save, also when the price was typed for several variants at once: «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).» Nothing is adjusted automatically. Core checks it against the tiers that will be stored after the request. |

Amounts follow the shop's currency and money format; texts have a pt-BR version with the same meaning. Core is the source of truth and reports every issue together with the variant and the tier; the clients check only to give feedback. With an empty or invalid sale price the editor skips the comparison with the sale price and the form checks it when saving.

## Storage

- `ProductVariantVolumePrice`: one row per tier with `companyId`, `productId`, `variantId`, `minQuantity` and `unitPrice`; primary key `(companyId, variantId, minQuantity)`, which is the uniqueness of the minimum per variant. The composite foreign key to the variant cascades deletion. Database checks keep the minimum between 2 and 9,999 and the price above zero. Row level security isolates by company as in every tenant table ([RLS with Prisma](rls-with-prisma.md)); another company's variant behaves as non-existent. Reason for a table instead of a JSON column: the database guarantees the uniqueness of the minimum and the isolation.
- The rules that span rows (below the sale price, decreasing, at most 5) are domain rules checked under the product row lock, not database constraints.
- Tiers of a variant are replaced as a whole in one statement for all touched variants, whatever their count. A retried save with the same values leaves exactly those tiers.
- Variants start without tiers; editing replaces them and no history of earlier tiers is kept.
- Every read orders tiers by minimum quantity.

## Reads and writes

- **Products.** Tiers are written inside the existing product transactions under the product lock (create, `PUT`, variant `PATCH`), and the detail response always carries `volumePrices` per variant. In every product request `volumePrices` is optional: omitted means untouched (on create, none), present means the whole new list and `[]` removes all. Sending the stored list writes nothing.
- **Sale reads.** The reads that feed sales (`findSellableVariants`, `findOfferedVariants`, `searchSaleCatalog`) carry each variant's tiers with its sale price in the same query. `findVariantPricing` reads sale price and tiers of any variant of the company, active or not, in one statement, for kept lines.
- **Message reading.** The reader, its candidates, QR lookup, model context and pendings carry no tiers. `applyChatMessage` applies the actions, then reads pricing once inside its locked transaction for exactly the lines the actions added or whose quantity they changed, and reprices them in one pure step, so every path that creates a line (adds, pending completions, merges, variant changes, fallbacks) is priced the same way. A new line whose variant disappeared before the lock makes the message be retried, never recorded as failed.
- **Order writes.** Pricing reads join the order's transaction after the order lock, so the price stored is the one current at that moment. Tiers are not locked: a tier edit committing between the read and the commit is the accepted «prices changed meanwhile» case, the same as the sale price. Saving item changes stores the unit price of updated lines too, so an undone chat message restores the unit price it had.
- **Generated combinations.** Wherever the editor copies the sale price to generated combinations, it copies the tiers, and **Quitar opciones** restores them ([Products · Volume prices](products.md#volume-prices)). Core receives them per new variant and does not copy on its own.

## Contracts

- Products (`shared/contracts/products.ts`): `volumePrices` in the variant of create, save and variant `PATCH` requests (strict) and in the variant of every response (tolerant). A tier issue has field `volumePrices`, its `tierIndex` and the reason `INVALID_MIN_QUANTITY`, `DUPLICATE_MIN_QUANTITY`, `NOT_BELOW_SALE_PRICE`, `NOT_DECREASING` or `TOO_MANY_VOLUME_PRICES` (`REQUIRED`, `INVALID_PRICE` and `INVALID_PRECISION` are the existing ones). The refusal of a sale price at or below a tier is `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` on `salePrice`, carrying the conflicting tier's `minQuantity` and price (`minimum`) and no `tierIndex`: it happens exactly when the tiers changed from another session, so every text of it is built from the tier core checked, never from the client's list. Status 422 as every validation error.
- Orders (`shared/contracts/orders.ts`): `GET /api/orders/catalog` carries each variant's tiers as bare numbers in the product's currency, as its price already is; `GET /api/orders/variant-prices?variantIds=` (seller session) answers sale price and tiers as money for the company's variants of any status, so edit and review screens can estimate kept lines (failure: 503 `SERVICE_UNAVAILABLE`). Each client turns both shapes into the shared pricing type with one adapter. Edit, review, sale and catalog order requests and responses are unchanged: clients compare the stored total they receive with their estimate.
- Catalog cart: the refresh returns tiers with each variant, the cart stores them with the line (a stored line without them shows the sale price until the next refresh) and resolves with the shared function. **Continuar** is unchanged: core resolves.

## Observability

`product_created` and `product_saved` add `volumePriceVariants` (variants whose tiers were written); `product_variant_updated` may list `volumePrices` among its fields; the rejection events add the distinct `issueReasons`. `order_edit_saved`, `order_review_confirmed` and `orders_chat_message_applied` add `repricedLines`: the number of lines of variants with tiers that this write stored at a unit price different from the variant's sale price, that is, charged at a tier. `invalid_stored_volume_price` and `unable_to_read_variant_pricing` (error) report unreadable stored tiers and a failed pricing read. Logs never contain prices, tier amounts, quantities, totals or product names.

## Decisions

| Decision | Reason |
| --- | --- |
| A tier is a price, not a discount | It is the price of that quantity: it is not struck through, and [discounts](discounts.md#calculation) apply over it |
| One pure function shared by core, web and mobile, including the cart | One implementation cannot diverge; there is no second one anywhere |
| Resolved once and stored as the line's unit price | History does not move when the shop edits tiers, and totals keep matching |
| Tiers not shown in the catalog | The catalog shows the variant's price; the buyer only sees the cart total go down. Exception: the `rosa` product page lists them, each row reduced like the price when a promotion applies |
| The chat price stays a note and the tier sets the unit price | There is no seller-agreed price in Yoyos for the tier to overwrite (rejected: a line with a mentioned price ignoring tiers, which charges more than both the tier and what the buyer said) |
| A quantity change resolves again only for variants with tiers | A variant without tiers behaves exactly as before |
| Tiers travel with the sale price when combinations are generated | The seller does not type the same tiers for every size, and tiers typed before adding options are not lost |
| Tier editing from a single grey link under **Precio de venta** | Most shops do not sell wholesale, so it adds no visual weight; tiers are sale prices |
| Four data-entry errors refused (minimum 1, duplicate minimum, price not below the sale price, prices not going down) | Each is a mistake, not a decision |
