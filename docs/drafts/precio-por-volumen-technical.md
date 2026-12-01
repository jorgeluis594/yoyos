# Volume pricing per variant: technical design

**Status:** design closed, pending implementation; no open questions with the founder; approved by the architecture gate (design and performance) in round 2. Based on [precio-por-volumen.md](precio-por-volumen.md) (commit 5391a8db). Base: branch `jorgeluis594/precio-por-volumen-por-variante-tramos-y` at 5391a8db.

## 1. Technical goal

Each `ProductVariant` gets an optional list of volume prices (tiers) kept in its own company-isolated table. One pure function in `shared/volume-prices.ts` gives the unit price of a line from the variant's current sale price, its tiers, the line's quantity and, for a kept line, its stored unit price and quantity. Core calls it wherever it creates a line or changes a line's quantity (seller sale, POS, catalog **Continuar**, order edit, order review corrections, chat messages) and stores the result in `OrderItem.unitPrice` with its subtotal. Reading an order never calls it. Web and mobile call the same function to estimate what they show before core decides. The product editors on web and mobile, and core's product use cases, check tiers with one shared check.

```text
ProductVariant 1 ── 0..5 ProductVariantVolumePrice (companyId, productId, variantId, minQuantity, unitPrice)
        │
        ├─ products reads (findSellableVariants, findOfferedVariants, searchSaleCatalog, findVariantPricing) ─→ { salePrice, volumePrices }
        │                                                                                                            │
        │                                       shared/volume-prices.ts  resolveLineUnitPrice(basis, quantity, pricing)
        │                                                                                                            │
        └─ orders write paths (createOrder, createCatalogOrder, editOrder/confirmOrderReview, applyChatMessage) ─→ OrderItem.unitPrice + subtotal
           clients (cart, Nueva venta, order edit, review; web and mobile) ─→ on-screen estimate only
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Storage | Own table `ProductVariantVolumePrice`, one row per tier, primary key `(companyId, variantId, minQuantity)`. Not a JSON column on `ProductVariant`: the founder named database uniqueness of the minimum per company and variant, and RLS, as required. |
| The single resolution | `resolveLineUnitPrice` in `shared/volume-prices.ts`, pure, on `Money` through `shared/money.ts`. Core domain, the web and mobile import it. There is no second implementation anywhere, including the catalog cart. |
| The single check | `checkVolumePrices` in `shared/volume-prices.ts`: quantity 2 to 9,999, unique minimum, price > 0 with at most 2 decimals and ≤ 999,999,999.99, strictly below the sale price, strictly decreasing, at most 5 tiers. Core's products domain calls it on every write; the editors call it on **Listo** and on save. |
| Limits | `volumePriceLimits = { maxTiers: 5, minQuantity: 2, maxQuantity: 9_999 }` in `shared/volume-prices.ts`. Initial values, adjustable; they are business limits shared by both apps and core, not environment values. |
| Line rule | New line: resolve. Kept line, same quantity: stored unit price. Kept line, quantity changed, variant has tiers now (any status): resolve with the current sale price and tiers. Kept line, quantity changed, no tiers: stored unit price. |
| Read path | No read of an order resolves a price. `mapOrder` in `order-repository.ts` keeps its stored-totals check unchanged; it passes because every write stores `subtotal = unitPrice × quantity`. |
| Seller-side reads carry tiers | `findSellableVariants`, `findOfferedVariants` and `searchSaleCatalog` add `volumePrices` to each variant. `findVariantPricing` (new) reads sale price and tiers of any variant of the company, active or not, for kept lines. |
| Message reading | The reading path (`findProductsForReading`, candidates, QR lookup, the model's context, pendings) carries no tiers, and its item types (`CatalogItem` in `products/domain/image-identification.ts` and in `orders/application/order-snapshots.ts`, `ChatOrderCatalogItem`, `PendingAdd`) do not change. `applyChatMessage` applies the actions as today, then reads pricing once, inside its locked transaction, for exactly the lines the actions added or whose quantity they changed, and reprices those lines in one pure step (§5.7). |
| Sale price source per entry point | Seller sale, POS and catalog order: the sellable read's `unitPrice` (sale price) and `volumePrices`, read in the same query. Edit and review: the sellable read for new and raised lines, `findVariantPricing` for lowered lines. Chat: `findVariantPricing` read under the lock, for every new or quantity-changed line; the reading's `unitPrice` is never stored. Each line is resolved against a sale price and tiers read together. |
| Sale types with tiers | `SaleVariant` (products, `order-stock.ts`) and orders' `SellableVariant` and `SaleItem` carry `volumePrices`; the reading types do not (§6). |
| Client estimate for kept lines | New `GET /api/orders/variant-prices?variantIds=…` (seller session) answers sale price and tiers of the company's variants, any status. Web order view, web review, mobile edit and mobile review call it when editing starts. New lines get tiers from `GET /api/orders/catalog`. |
| Cart | The cart refresh returns `volumePrices` with each variant, the cart stores them with the line and resolves with the shared function. No catalog screen renders them. |
| Product contracts | `volumePrices` is optional in every product request (`POST /api/products`, `PUT /api/products/:id` per variant and new variant, `PATCH …/variants/:variantId`): omitted = untouched (on create: none); present = the whole new list, `[]` removes all. The product detail response always carries `volumePrices` per variant. |
| Sale price below a tier | Refused by core with issue reason `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` on field `salePrice` of that variant, from PUT and PATCH, checked against the tiers that will be stored after the request. |
| Generated combinations | The shared editor draft (`shared/product-variants.ts`) copies `volumePrices` wherever it copies `salePrice`, and **Quitar opciones** restores them. Core receives them per new variant in the request; it does not copy on its own. |
| Consistency | Tier writes run inside the existing product transaction under the `Product` row lock (`saveProduct`, `runVariantAction`); create inserts them in the creation transaction. Replace is one raw statement for all touched variants (upsert of the sent tiers plus delete of their other minimums, §7), whatever the variant count. |
| Statement budget | PATCH ceiling goes from 20 to 24, with the accounting in §5.3; PUT and create keep equal counts for 2 and 100 variants. `findVariantPricing` is one raw statement. `readSaleVariants` and `searchSaleCatalog` gain exactly one query each. |
| Order item write | `saveItemChanges` also writes `unitPrice` for updated rows. Today it writes only quantity, subtotal and mentioned price, because a kept line never changed price. |
| Observability | No new success events: existing events gain counts (`volumePriceVariants`, `repricedLines`). New error events only for unreadable stored tiers and the pricing read failing. |
| Mobile | No local persistence of tiers. The product editor state holds them while editing; the sale and edit screens hold them with the line. |
| Out of scope | Assistant tools, product list, picker results and catalog pages keep the sale price; bulk tier editing; recalculating existing orders; chat «2 en 70» against tier prices. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Variant price | `apps/core/prisma/schema.prisma` `ProductVariant.salePrice Decimal(11,2)` | Exists; RLS per company; composite keys `(companyId, productId, id)`. |
| Order line price | `OrderItem.unitPrice Decimal(11,2)`, `subtotal Decimal(15,2)` | Exists. Stored once; no tier reference. |
| Stored-totals check | `orders/infrastructure/order-repository.ts` `mapOrder` (~line 168): rebuilds with `buildOrder` and compares item subtotals and `itemsTotal` | Exists; untouched by this design. |
| Item changes write | `order-repository.ts` `saveItemChanges` | Updates `quantity`, `subtotal`, mentioned price of updated rows; not `unitPrice`. Gap 7. |
| Shared variant read | `products/infrastructure/order-stock.ts` `readSaleVariants` → `findSellableVariants` (Nueva venta, POS, editOrder, review, undo) and `findOfferedVariants` (cart refresh, **Continuar**) | Active variants of active products, `unitPrice` = sale price. No tiers. |
| Picker read | `order-stock.ts` `searchSaleCatalog` → `GET /api/orders/catalog` (`orderCatalogSchema` in `shared/contracts/orders.ts`) | Web Nueva venta, web order view picker, mobile Nueva venta (`findCatalog`, `searchCatalog`). No tiers. |
| Seller sale | `orders/application/create-order.ts` (`createOrderInTransaction`, used by `register-immediate-sale.ts` and `create-complete-order.ts`) | New lines take `CatalogItem.unitPrice`. |
| Catalog order | `orders/application/create-catalog-order.ts`, `orders/domain/catalog-order.ts` `buildCatalogOrder` | New lines take `SellableVariant.unitPrice`. |
| Order edit and review corrections | `orders/application/apply-items-edit.ts` (`planItemsEdit`, `writeItemsEdit`), `orders/domain/order-edit.ts` `planItems`, `applyItems`; called by `edit-order.ts` and `confirm-order-review.ts` | Kept lines keep the price; only new and raised lines are looked up as sellable. |
| Chat messages | `orders/application/apply-chat-message.ts`, `orders/domain/chat-order.ts` (`add`, `changeQuantity`, `replaceItemVariant` via `orderStateMachine.appendItems`, `setItemQuantity`, `replaceItemVariant`) | Added items take the reading's `unitPrice`; quantity changes keep the stored price. |
| Undo of a message | `orders/application/undo-message-changes.ts`, `orders/domain/message-changes.ts` | Restores the snapshot's `unitPrice` and recomputes the subtotal. Needs gap 7 to store it. |
| Per-variant actions | `products/application/variant-action.ts` `runVariantAction` (lock Product `FOR UPDATE`, load, work), `update-variant.ts`; `presentation/variant-api-routes.ts` | Exists; integration test keeps PATCH ≤ 20 statements (at the ceiling today) and equal for 2 and 100 variants. |
| Product save and create | `products/application/save-product.ts` (`lockProduct`, `planProductSave` in `domain/product-structure.ts`), `products/application/create.ts`; `products/infrastructure/repository.ts` | Exists; create statement count independent of the variant count (`create-product.integration.test.ts`). |
| Product contracts | `shared/contracts/products.ts`: strict requests, tolerant responses, `productIssueReasonSchema` | No tiers. |
| Shared editor draft | `shared/product-variants.ts` (`EditorBase`, `EditorRow`, generation and **Quitar opciones**), used by web `product-editor-model.ts` and mobile `product-editor.ts`, `product-form-state.ts`, `variant-row-editor.tsx` | No tiers. |
| Cart | `catalog/cart-composition.ts` `CartVariant`, `app/components/catalog-cart.tsx` (line amount by `Math.round(price × 100) × quantity`), `app/lib/catalog-cart-storage.ts` | Price per line, no tiers; amounts computed with loose arithmetic. |
| Mentioned price note | `shared/mentioned-price.ts` `mentionedPriceNote` (stored unit price × units vs mentioned amount) | Works unchanged against the resolved unit price. |
| Money | `shared/money.ts` (`multiply`, `compare`, Decimal-backed, 2 decimals) | Reused. |
| Web edit confirmation | `orders/presentation/save-changes-outcome.ts`, `order-view-state.ts` | «Cambios guardados.» and the waiting-for-stock variant. |
| Mobile edit and review | `apps/mobile/src/features/orders/presentation/order-items-editor.tsx`, `order-detail-screen.tsx`, `order-review-model.ts`, `order-review-modal.tsx`; `infrastructure/order-api.ts` | Estimates with stored unit prices. |
| Mobile product editor | `apps/mobile/src/features/products/presentation/product-form.tsx`, `variant-row-editor.tsx`, `variants-screen.tsx`, `variant-row-issues.ts`, `options-screen.tsx` with routes `src/app/products/new/options.tsx` and `src/app/products/[productId]/options.tsx` | Precedent for a full-screen editor route without tab bar. |

## 4. Gaps this design closes

1. No place stores tiers per variant with company isolation and unique minimums (§7).
2. No pure resolution or tier check shared by core, web and mobile (§6).
3. Product use cases neither accept, validate, store nor return tiers; a sale price change is not checked against them (§5.1–5.3, §8).
4. The variant reads used by sales, the cart and the picker do not carry tiers, and nothing reads pricing of an inactive variant (§5.4, §9).
5. Seller sale, catalog order, edit, review and chat take the sale price or keep the stored price instead of resolving (§5.5–5.8).
6. Clients cannot estimate a tier price, in the cart, Nueva venta, edit or review (§8, §10, §12).
7. `saveItemChanges` does not store a changed `unitPrice` of a kept line (§5.6, §11).
8. The editors on web and mobile have no tier editing, no copying to generated combinations and no sale-price conflict marks (§10, §12).

## 5. Use cases

All use cases keep their current `access` (`ProductAccess` / `OrderAccess` `{ companyId, userId }`, or the public `{ companyId }` for the cart) and current transaction helpers.

### 5.1 `createProduct` (products, modified)

- **Input:** each `NewVariantInput` gains `volumePrices?: readonly Readonly<{ minQuantity: number; unitPrice: number }>[]` (omitted = none).
- **Change in the flow:** validation (`domain/validation.ts`) runs `checkVolumePrices(rows, salePrice)` per variant and maps each issue to a `ValidationIssue` `{ scope: "newVariant", index, field: "volumePrices", tierIndex, reason }`. The repository's create inserts all tiers of all variants with one `createMany` in the creation transaction.
- **Errors:** existing `VALIDATION_ERROR` with the new reasons (§8).

### 5.2 `saveProduct` (products, modified, PUT)

- **Input:** each existing `variants[i]` and each `newVariants[i]` gains optional `volumePrices` (same shape).
- **Flow change:**
  1. Lock and load the product as today; the loaded `Product` carries `variants[].volumePrices` (sorted by `minQuantity`).
  2. Per variant, the tiers after the request are the sent list, or the stored ones when omitted. `checkVolumePrices(after, salePriceAfter)` runs for every variant whose sale price or tiers are sent. A stored tier list that the new sale price does not stay above produces `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` on `salePrice` of that variant; a sent list produces its tier issues on `volumePrices`.
  3. `planProductSave` carries `volumePrices: Readonly<{ replace: ReadonlyMap<VariantId, readonly VolumePrice[]> }>` for the variants whose sent list differs from the stored one, and new variants with tiers.
  4. The repository writes, after the variant rows, the `replaceVolumePrices` statement of §7 for all replaced variants at once. One statement whatever the number of variants.
- **Output and errors:** unchanged shapes; `VALIDATION_ERROR` with the new reasons. Deleted variants lose their tiers by cascade.

### 5.3 `updateVariant` (products, modified, PATCH under `runVariantAction`)

- **Input:** `UpdateVariantInput` gains `volumePrices?: readonly { minQuantity: number; unitPrice: number }[]`.
- **Dependencies:** gains `replaceVolumePrices: (replace: ReadonlyMap<VariantId, readonly VolumePrice[]>) => Promise<Result<void, ProductReadError>>`, the same one-statement adapter `saveProduct` uses (§7).
- **Flow change:** after `validateVariantPatch`, compute `salePriceAfter` and `tiersAfter` (sent or stored) and run `checkVolumePrices`; issues on `volumePrices` when sent, `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` on `salePrice` when only the price was sent. When the sent list equals the stored one it is not written. `UpdateVariantDone.fields` may include `"volumePrices"`.
- **Statement budget:** Prisma 7.10 runs without `relationJoins`, so every `include` is its own query and moving tiers into the variants' `include` saves nothing. The PATCH today is at its ceiling of 20 (lock 1, load 6, order lookup 1, writes up to 5, reload 7). Tiers add one query to the load, one to the reload (the detail answers the tiers) and one write, so the ceiling of the budget test goes to 24 (23 used at most). The test keeps its real guard unchanged: equal counts for 2 and 100 variants. The reload is not trimmed: the detail must answer the stored tiers.

### 5.4 `findVariantPricing` (products, new capability) and enriched reads

```ts
// products/infrastructure/order-stock.ts, exported through products/composition.ts
export function findVariantPricing(ids: readonly VariantId[]):
  Promise<Result<ReadonlyMap<VariantId, VariantPricing>, Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>>>;
```

- One raw parameterized statement (`$queryRaw` with `Prisma.sql`): `ProductVariant v JOIN Product p ON (p."companyId", p.id) = (v."companyId", v."productId") LEFT JOIN ProductVariantVolumePrice t ON (t."companyId", t."variantId") = (v."companyId", v.id)`, `WHERE v.id = ANY($ids::uuid[])`, `GROUP BY` the variant, tiers aggregated with `json_agg(… ORDER BY t."minQuantity") FILTER (WHERE t."variantId" IS NOT NULL)`. Any variant status, any product status, scoped by the caller's tenant transaction (RLS); the filter is plain uuid equality, so it stays an index condition under RLS. A variant of another company or a missing one is simply absent. Joins the caller's transaction when there is one (`withinReadSnapshot` otherwise).
- The row (sale price, currency, aggregated tiers) is parsed with a strict Zod schema built on `volumePriceRowSchema` (§7); an invalid row is `INVALID_STORED_DATA` and logs `invalid_stored_volume_price`.
- `readSaleVariants` (`findSellableVariants`, `findOfferedVariants`) and `searchSaleCatalog` add `volumePrices: { orderBy: { minQuantity: "asc" } }` to their `include`: exactly one more query each, constant whatever the variant count. Their callers `undo-message-changes.ts` and `load-order-review.ts` receive the field and ignore it.

### 5.5 `createOrderInTransaction` and `createCatalogOrder` (orders, modified)

- `CreateOrderDependencies.findVariants` returns `readonly SaleItem[]` (new type in `order-snapshots.ts`, §6) instead of `CatalogItem[]`; orders' `SellableVariant` (`catalog-order.ts`) gains `volumePrices`. `CatalogItem` itself does not change. `unitPrice` of both keeps meaning the current sale price, read in the same query as the tiers.
- Each new line's unit price is `resolveLineUnitPrice({ kind: "new", pricing: { salePrice: item.unitPrice, volumePrices: item.volumePrices } }, quantity)`. `buildCatalogOrder` does the same per cart line. Nothing else changes: `buildOrder` computes the subtotal and totals, the mobile `TOTAL_CHANGED` / web stored amounts behave as today.

### 5.6 `planItemsEdit` / `editOrder` / `confirmOrderReview` (orders, modified)

- **Dependencies of `apply-items-edit.ts`:** gains `findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, E>>`.
- **Flow change:**
  1. `orderEdit.planItems` returns `{ lookup, repriced }`: `lookup` as today (new and raised lines, must be sellable); `repriced` = kept lines whose quantity is lowered.
  2. `planItemsEdit` calls `findSellableVariants(lookup)` as today and, only when `repriced` is not empty, `findVariantPricing(repriced)`. One extra query at most.
  3. `orderEdit.applyItems(order, lines, variants, pricing, newItemId)` prices each line with `resolveLineUnitPrice`: new → `{ kind: "new", pricing }` from the sellable variant; kept with another quantity → `{ kind: "kept", unitPrice, quantity, pricing }` with the sellable variant's pricing when raised, or the `pricing` map entry when lowered (absent = `null` = stored price). `changes.updated` includes every kept line whose quantity changed (its unit price may have changed with it).
  4. `writeItemsEdit` → `saveItemChanges` stores `unitPrice` of updated rows (gap 7).
- **Output:** unchanged (`order` with stored amounts). `confirmOrderReview` gets the same through `planItemsEdit`; its response `total` is already the stored total.

### 5.7 `applyChatMessage` (orders, modified)

- **Dependencies:** gains `findVariantPricing` (same signature).
- **Principle:** pricing is not threaded through the action paths. Variants are chosen in many places of `chat-order.ts`: `add`, `advance_pending` completions (`resolveVariant` inside the domain, then `step.adds` → `addItem`), `buildPendingOrder` for a new chat order, merges in `appendItems`, `replaceItemVariant`, quantity changes, and the `otherwise` fallbacks of `advance_pending`, `change_pending_quantity` and `set_photo_item_quantity`. A list of "variants an action may touch" would miss the next path. Instead, the result is priced after `applyChatActions`. Every line it creates or whose quantity it changes, by whatever path, is repriced from one read taken under the lock.
- **Flow change** (in `apply-chat-message.ts`, right after `applyChatActions` succeeds, line ~530, before `diffMessageChanges` and the writes):
  1. `chatOrder.linesToPrice(before, applied)` (pure, `chat-order.ts`) lists the lines to price. In the changed open order: `changes.added`, plus the `changes.updated` items whose `quantity` differs from the locked order's item. In `createdOrder`: every item. Lines whose quantity did not change are not listed (a mentioned-price-only update keeps its price).
  2. When the list is not empty, `findVariantPricing(ids of those lines)` runs once: one statement, inside the locked transaction, for only the touched lines.
  3. `chatOrder.priceAppliedLines(applied, before, pricing)` (pure) gives each listed line its unit price:
     - an added line or a line of the created order: `{ kind: "new", pricing }`;
     - an updated line: `{ kind: "kept", unitPrice: stored, quantity: stored, pricing }`, where `pricing` is the map entry or `null`.
     It then rebuilds items and totals through `buildOrder` / `orderStateMachine.appendItems(order, [], …)` (the existing rebuild with no variants) and recomputes `changes` and `repricedLines`.
  4. A new line whose variant has no pricing entry (variant deleted between reading and lock) makes `priceAppliedLines` return `VARIANT_NOT_FOUND`. That error comes from a pure step inside the use case, not from a dependency, so the composition's mapping of `saveItemChanges` never sees it. The use case translates it itself, at the call site in `apply-chat-message.ts`, to `{ code: "PERSISTENCE_UNAVAILABLE" }`, which `retryableCodes` already contains. That is the same retryable code `saveChatItemChanges` gives a vanished variant. `isRetryableChatMessageError` then makes the handler retry the message, so it is never recorded as failed through `recordFailedOutcome`. The transaction rolls back, so nothing is half-written. No new error code and no change to `retryableCodes`.
  5. The rest runs on the priced result: `diffMessageChanges` snapshots (so undo restores the charged price), outcomes, writes, notices.
- **Sale price source:** for every new or quantity-changed chat line, the sale price is `VariantPricing.salePrice` from the step-2 read. That read takes the sale price and the tiers together, so they are always a pair that existed at the same moment. The reading's `ChatOrderCatalogItem.unitPrice`, read before the lock, only feeds the reading's own interpretation (for example «2 en 70» per unit or per lot, unchanged by product decision). Every line it touched is overwritten in step 3, so it is never stored.
- **`needsNewChatOrder`:** its dry run is unaffected. Pricing does not decide whether an order is created.
- **Output:** the `applied` result of `applyChatMessage` gains `repricedLines: number`, with the single meaning used by every event (§13). `chat-message-handler.ts` adds it to the existing `orders_chat_message_applied` log. No second log.
- **Undo:** unchanged; the snapshot's unit price is restored and now stored (gap 7). The 99-unit chat limit (`maxItemQuantity`) is unchanged.
- **Mentioned price:** never read by the resolution; `mentionedPriceNote` keeps comparing against the stored unit price.

### 5.8 Cart refresh (catalog, modified)

`catalogCart.refresh` maps `volumePrices` of each offered variant into `CartVariant.volumePrices: readonly { minQuantity: number; unitPrice: { amount: number; currency: string } }[]`. `continueToCheckout` is unchanged: core resolves in `createCatalogOrder`.

### 5.9 `GET /api/orders/variant-prices` (orders presentation, new route)

- Seller session, tenant middleware. Query `variantIds` (1 to `maxOrderLines` UUIDs, comma separated). Calls `products.findVariantPricing` and answers `variantPricesResponseSchema` (§8), only the variants found. No use case file: it is a read through the products capability, like `GET /api/orders/catalog`.

## 6. Domain and typing

```ts
// shared/volume-prices.ts — pure, imported by core domain, web and mobile
import type { Money } from "@shared/money";

export const volumePriceLimits = { maxTiers: 5, minQuantity: 2, maxQuantity: 9_999 } as const;

/** One tier: from `minQuantity` units, every unit of the line costs `unitPrice`. */
export type VolumePrice = Readonly<{ minQuantity: number; unitPrice: Money }>;
/** What a variant costs now. `volumePrices` sorted by `minQuantity`, valid, same currency as `salePrice`. */
export type VariantPricing = Readonly<{ salePrice: Money; volumePrices: readonly VolumePrice[] }>;

/** How the line exists before this change, with what is known of its variant now. A new line cannot exist without pricing. */
export type LineBasis =
  | Readonly<{ kind: "new"; pricing: VariantPricing }>
  /** `pricing` null: the variant's current pricing is unknown or not read (lowered line of a variant the read did not return). */
  | Readonly<{ kind: "kept"; unitPrice: Money; quantity: number; pricing: VariantPricing | null }>;

/** The price of the tier with the highest minimum `quantity` reaches; below the first tier, the sale price. */
export function resolveUnitPrice(pricing: VariantPricing, quantity: number): Money;

/**
 * The single line rule. new → resolveUnitPrice(pricing). kept with the same quantity → the stored unit price.
 * kept with another quantity → resolveUnitPrice(pricing) when `pricing` has tiers, the stored unit price otherwise.
 * Total: every caller gets a price; "variant not available" is decided by the caller before building the basis.
 */
export function resolveLineUnitPrice(basis: LineBasis, quantity: number): Money;

export type VolumePriceIssueReason =
  | "REQUIRED"                       // one field of the row empty («Completa la cantidad y el precio.»)
  | "INVALID_MIN_QUANTITY"           // not an integer in 2..9,999
  | "DUPLICATE_MIN_QUANTITY"
  | "INVALID_PRICE"                  // ≤ 0 or above 999,999,999.99
  | "INVALID_PRECISION"              // more than 2 decimals
  | "NOT_BELOW_SALE_PRICE"
  | "NOT_DECREASING"
  | "TOO_MANY_VOLUME_PRICES";
export type VolumePriceRow = Readonly<{ minQuantity: number | null; unitPrice: number | null }>;
export type VolumePriceIssue = Readonly<{
  tierIndex: number | null;                    // null for TOO_MANY_VOLUME_PRICES
  field: "minQuantity" | "unitPrice" | null;
  reason: VolumePriceIssueReason;
  /** For NOT_DECREASING: the tier it must be cheaper than. For NOT_BELOW_SALE_PRICE: the sale price. */
  reference?: Readonly<{ minQuantity: number | null; unitPrice: number }>;
}>;

/**
 * Every issue at once, in row order. Rows with both fields null are ignored. `salePrice` null skips NOT_BELOW_SALE_PRICE
 * (the panel with an empty sale price). DUPLICATE marks the later row; NOT_DECREASING marks the higher minimum, comparing after sorting by minimum.
 */
export function checkVolumePrices(rows: readonly VolumePriceRow[], salePrice: number | null): readonly VolumePriceIssue[];

/** The first tier (lowest minimum, highest price) the sale price is not above, or null. Drives SALE_PRICE_NOT_ABOVE_VOLUME_PRICE and the editors' marks. */
export function salePriceConflict(salePrice: number, volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[]): Readonly<{ minQuantity: number; unitPrice: number }> | null;
```

| Type | Why a new one |
| --- | --- |
| `VolumePrice` | No existing type holds a minimum quantity with a price. |
| `VariantPricing` | The resolution needs sale price and tiers together, without the catalog fields (`productName`, `sku`) that `CatalogItem` carries; `findVariantPricing` returns only this. |
| `LineBasis` | Makes the kept-line rule explicit in the type instead of a pair of nullable stored values, and makes a new line without pricing impossible. |
| `SaleItem` (`orders/application/order-snapshots.ts`) = `CatalogItem & Readonly<{ volumePrices: readonly VolumePrice[] }>` | The seller sale needs tiers next to the catalog fields. `CatalogItem` cannot gain them, because it is also the reading, QR and pending item type (B2 of the gate), and those must stay free of tiers. |
| `SaleVariant` (products, `order-stock.ts`, today's local `SellableVariant`) gains `volumePrices` | It is the products-side row of the sale reads only. `products/domain/image-identification.ts` `CatalogItem` keeps its shape for `findSellableVariantsByQrCodes`, reading products and `PendingAdd`. |
| orders `SellableVariant` (`catalog-order.ts`) gains `volumePrices` | It is built only from `findSellableVariants` / `findOfferedVariants`, never from the reading. |
| `VolumePriceIssue` | The panel, the forms and core's `ValidationIssue` all need tier index and field; core maps it to its own issue type, clients to their texts. |

Money: `resolveUnitPrice` returns a stored `Money`, never a computed one; amounts are always `multiply(unitPrice)(quantity)` from `shared/money.ts`, so line, cart, order and checkout totals cannot diverge by rounding. The cart replaces its `Math.round(… × 100)` arithmetic with `multiply` and `add`.

| Layer | Types and authority |
| --- | --- |
| `shared/volume-prices.ts` | The rule and the check. Pure, no transport schema. |
| Core products domain | `ProductVariant.volumePrices: readonly VolumePrice[]`; `validation.ts` maps `VolumePriceIssue` to `ValidationIssue` with `scope`, `index`/`variantId`, `field: "volumePrices"` or `"salePrice"`, `tierIndex`. Authority for what is stored. |
| Core orders domain | `SaleItem` and `SellableVariant` carry `volumePrices`; `CatalogItem`, `ChatOrderCatalogItem` and `PendingAdd` do not. `order-edit.ts` and `catalog-order.ts` price while building lines; `chat-order.ts` prices the applied result in `priceAppliedLines` (§5.7). `order-state-machine.ts` is unchanged: it keeps the unit price it is given and rebuilds totals. Authority for what is charged. |
| Web and mobile | Same functions for estimates and form checks; never authoritative. |

`orderStateMachine` signatures do not change. The edit builds its lines with resolved prices before its existing `appendItems(order, [], …)` rebuild. The chat path reprices after the actions. So the state machine never reads pricing, and none of its callers changes.

## 7. Persistence

```prisma
model ProductVariantVolumePrice {
  companyId   String  @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company     Company @relation(fields: [companyId], references: [id])
  productId   String  @db.Uuid
  variantId   String  @db.Uuid
  variant     ProductVariant @relation(fields: [companyId, productId, variantId], references: [companyId, productId, id], onDelete: Cascade)
  minQuantity Int
  unitPrice   Decimal @db.Decimal(11, 2)

  @@id([companyId, variantId, minQuantity])
  @@index([companyId, productId])
}
```

- Migration `add_variant_volume_prices` (Prisma CLI generated, then edited for RLS following `.agents/skills/database-migrations/SKILL.md`). In one migration file, so one transaction:
  - it starts with `SET LOCAL lock_timeout = '3s'` (initial value, adjustable). `CREATE TABLE … REFERENCES` takes SHARE ROW EXCLUSIVE on `ProductVariant` and `Company`, so a long transaction on either would otherwise queue every variant and company write behind the migration. A timeout fails the migration cleanly, and it is run again;
  - the table, `CHECK ("minQuantity" BETWEEN 2 AND 9999)` and `CHECK ("unitPrice" > 0)`;
  - `ENABLE` and `FORCE ROW LEVEL SECURITY`, with the policy `USING` and `WITH CHECK` `"companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid`.

  The table is created and RLS-enabled in the same transaction because access is immediate. No per-table `GRANT` is written: `provision-role.sql` default privileges already give `core_app` DML. New empty table: no `CONCURRENTLY` statement, so the single-statement caveat does not apply.
- **Index per access path.** No other index is added, and no filter wraps these columns in a function or cast:

  | Access path | Index that serves it |
  | --- | --- |
  | Reads by variant ids (`readSaleVariants`, `searchSaleCatalog`, `findVariantPricing`) | PK `(companyId, variantId, minQuantity)` |
  | Product load by `productId IN (…)` | `(companyId, productId)` |
  | `replaceVolumePrices` | PK |
  | Cascade from a variant delete | PK prefix `(companyId, variantId)` |
  | FK check on insert | `ProductVariant @@unique([companyId, productId, id])` |

  Every read orders tiers explicitly by `minQuantity`; none relies on PK order.
- **`replaceVolumePrices(replace: Map<VariantId, VolumePrice[]>)`** is one raw statement for all replaced variants: `WITH sent(v, q, p) AS (VALUES …), up AS (INSERT … SELECT … FROM sent ON CONFLICT ("companyId", "variantId", "minQuantity") DO UPDATE SET "unitPrice" = EXCLUDED."unitPrice") DELETE FROM "ProductVariantVolumePrice" t WHERE t."variantId" = ANY($replaced) AND NOT EXISTS (SELECT 1 FROM sent WHERE sent.v = t."variantId" AND sent.q = t."minQuantity")`.
  - The upsert and the delete touch disjoint keys, so one statement is safe.
  - A variant replaced with `[]` only deletes. `sent` is then empty for that variant, so the `VALUES` list carries only the other variants' rows; with no rows at all, the adapter sends only the `DELETE`.
  - The adapter passes `productId` per row from the loaded product.
- The primary key is the uniqueness of the minimum per company and variant. The rules that span rows (below the sale price, decreasing, at most 5) are domain rules checked under the product lock; they are not database constraints.
- `productId` is stored so a product's tiers load in one query by `(companyId, productId)`; the composite foreign key ties it to the variant's real product.
- `ProductVariant` gains `volumePrices ProductVariantVolumePrice[]`; `Company` gains the back relation.
- No data migration: variants start without tiers. No production data exists.
- Rows read are parsed with `volumePriceRowSchema = z.strictObject({ minQuantity: z.number().int().min(2).max(9999), unitPrice: z.number().positive() })` after converting the Decimal; invalid → `INVALID_STORED_DATA`.
- `seedProduct` (`products/infrastructure/product-seed.ts`) accepts `volumePrices` per variant so tests of other features seed tiers without the product API.

## 8. Contracts between applications

`shared/contracts/products.ts` (changed in place; no installed apps):

```ts
const volumePriceRequestSchema = z.strictObject({ minQuantity: z.number(), unitPrice: z.number() });
// newVariantSchema, saveProductRequestSchema.variants[], updateVariantRequestSchema:
volumePrices: z.array(volumePriceRequestSchema).optional(),   // omitted = untouched; [] = remove all; core checks everything

// variantResponseSchema (tolerant object):
volumePrices: z.array(z.object({ minQuantity: z.number().int(), unitPrice: moneySchema })),
```

- `productIssueReasonSchema` gains `INVALID_MIN_QUANTITY`, `DUPLICATE_MIN_QUANTITY`, `NOT_BELOW_SALE_PRICE`, `NOT_DECREASING`, `TOO_MANY_VOLUME_PRICES`, `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` (`REQUIRED`, `INVALID_PRICE`, `INVALID_PRECISION` exist). `productApiIssueSchema` gains `tierIndex: z.number().int().nonnegative().optional()` and `minQuantity: z.number().int().optional()`. A tier issue has `field: "volumePrices"`. The sale price conflict has `field: "salePrice"` and carries the conflicting tier itself, as core checked it: `minimum` = its price and `minQuantity` = its minimum quantity (new optional field of `productApiIssueSchema`, `z.number().int().optional()`). It carries no `tierIndex`, because the client's tier list may be stale: the refusal happens exactly when tiers changed from another session. Every text of this refusal on web and mobile («Debe ser mayor que el precio desde 10 unidades (S/ 8.00).», the table cell and the mobile row texts) is built from `minQuantity` and `minimum` of the issue, never from the client's list. Status 422 as every `VALIDATION_ERROR`.
- `checkProductDetail` adds: tier currency equals the product currency; minimums unique and sorted.

`shared/contracts/orders.ts`:

```ts
// orderCatalogSchema variant:
volumePrices: z.array(z.strictObject({ minQuantity: z.number().int().min(2), unitPrice: z.number().positive() })),
// new
export const variantPricesQuerySchema = z.strictObject({ variantIds: /* comma list → 1..maxOrderLines uuids */ });
export const variantPricesResponseSchema = z.array(z.strictObject({
  variantId: z.uuid(), salePrice: moneySchema, volumePrices: z.array(z.strictObject({ minQuantity: z.number().int().min(2), unitPrice: moneySchema })),
}));
```

`GET /api/orders/variant-prices`: 200 with the found variants; 400 `INVALID_INPUT`; 503 `SERVICE_UNAVAILABLE` on `PERSISTENCE_UNAVAILABLE` / `INVALID_STORED_DATA`. Edit, review, sale and catalog-order request and response contracts do not change: clients compare the stored total they receive with their estimate.

Two shapes for one concept, on purpose:
- `orderCatalogSchema` keeps tier prices as bare numbers in the product's currency, as its variant `price` already is. Its worst case (20 products × 100 variants × 5 tiers) makes repeating the currency costly.
- `variantPricesResponseSchema` uses `moneySchema`, as the order item prices the edit screens show next to it do.

Each client turns both into `VariantPricing` with one adapter: web in `use-catalog-search.ts`, mobile in `order-api.ts`. Neither switches shape "for consistency".

Cart (web only, `catalog/presentation`): `CartVariant.volumePrices` as in §5.8. `catalog-cart-storage.ts` stores `volumePrices` with the line; a stored line without the field reads `[]` until the next refresh.

What each side validates: core parses every request with the strict schemas and checks business rules in domain; web and mobile parse responses with the shared schemas and run `checkVolumePrices` / `salePriceConflict` for feedback only.

## 9. Events and cross-feature integration

No new events. `order_edited` (in-transaction stock listener) is unchanged: it reacts to quantities, not prices.

| Capability | Owner | Consumer |
| --- | --- | --- |
| `findSellableVariants` / `findOfferedVariants` / `searchSaleCatalog` with `volumePrices` | products composition | orders composition (sale, edit, review, undo), catalog cart |
| `findVariantPricing` | products composition | orders composition (`planItemsEdit`, `applyChatMessage`, `GET /api/orders/variant-prices`) |
| `resolveLineUnitPrice`, `checkVolumePrices`, `salePriceConflict` | `shared/volume-prices.ts` | core products and orders domain, web, mobile |

## 10. Mobile

| File | Change |
| --- | --- |
| `features/products/domain/product.ts`, `product-editor.ts` | Variant and editor draft carry `volumePrices` (through `shared/product-variants.ts`). |
| `features/products/infrastructure/product-api.ts` | Sends `volumePrices` when changed; maps the response field and the new issue reasons and `tierIndex`. |
| `features/products/presentation/volume-prices-screen.tsx` (new), routes `src/app/products/new/volume-prices.tsx`, `src/app/products/[productId]/volume-prices.tsx` (new) | Full-screen panel like `options-screen.tsx`: rows, checks with `checkVolumePrices`, **X** / **Listo**, discard guard. Reads and writes the draft through `product-editor-state.tsx`; the target (product base or a row `ref`) is a route param. |
| `product-form.tsx`, `variant-row-editor.tsx`, `variant-fields.ts` | The link under **Precio de venta** with count and error state; dirty state includes tiers; **Aplicar** of a «Nueva» row checks `salePriceConflict`. |
| `variants-screen.tsx`, `variant-row-issues.ts` | On **Guardar**, pending sale prices checked with `salePriceConflict`; collapsed row mark; scroll to the first; core's `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` mapped to the same mark. |
| `features/orders/infrastructure/order-api.ts` | `orderCatalogSchema` carries tiers; new `findVariantPrices(variantIds)` for `GET /api/orders/variant-prices`. |
| `features/orders/domain/order-draft.ts`, `new-order-screen.tsx` | Line unit price and amount from `resolveLineUnitPrice({ kind: "new", pricing }, quantity)` with the picker's tiers. |
| `order-items-editor.tsx`, `order-detail-screen.tsx` | On «Editar productos», loads variant prices once; kept lines with a changed quantity use `{ kind: "kept" }`; estimate note; confirmation text with the stored total when it differs. |
| `order-review-model.ts`, `order-review-modal.tsx`, `review-corrections.ts` | Corrected lines priced the same way; «Total» from those prices with the estimate note; the link card names the stored total when the confirmation's `total` differs. |
| `features/orders/application/order-operations.ts` (`loadPendingOrderReview`), `pending-sale-review` screen | A refused offline sale reopened for review rebuilds its draft from `findCatalog`; its lines' `shownUnitPrice` becomes `resolveLineUnitPrice({ kind: "new", pricing })` for the draft quantity instead of the variant's `price`, so a tier line shows the tier price. |

No SQLite or local cache changes. Pending offline sales (`pending-order-sync`) keep today's rule: core resolves at sync, and «Revisa el importe cobrado» shows when the total differs. If `GET /api/orders/variant-prices` fails, the edit screens fall back to stored prices for kept lines (the estimate note already says core decides) and log nothing new.

## 11. Transactions and concurrency

**Product writes (PUT, PATCH):**
1. Tenant transaction of `productEditing` (existing options: timeout, lock and statement timeouts).
2. `SELECT … FOR UPDATE` on the `Product` row (existing `lockProduct`).
3. Load the product with its variants and tiers.
4. Check prices and tiers together in the domain.
5. Write variant fields, then the one `replaceVolumePrices` statement (§7).
6. Commit; the success log runs after commit as today.

The product lock serializes two edits of the same product, so the cross-row rules (below the sale price, decreasing, at most 5) hold: a PATCH of a sale price and a concurrent PATCH of tiers of the same variant are checked one after the other against the committed state. A retried save with the same values replaces the tiers with the same rows, never duplicates (primary key). Create runs in its own transaction; tiers of a product being created are invisible to other transactions until commit.

**Order writes:** every pricing read joins the order's transaction after the order lock (`findOrderForUpdate`, chat target lock), so the price stored is the one current at that moment. Tiers are not locked: a tier edit committing between the read and the order commit is the accepted «prices changed meanwhile» case of the product definition, the same as the sale price today. The order lock and the product lock are never taken in the same transaction, so no new lock ordering appears.

`saveItemChanges` keeps its fixed statement count: the `unitPrice` column joins the existing `UPDATE … FROM (VALUES …)`.

## 12. Code organization

| File | Change |
| --- | --- |
| `shared/volume-prices.ts` (+ `volume-prices.test.mjs`) | New: limits, types, `resolveUnitPrice`, `resolveLineUnitPrice`, `checkVolumePrices`, `salePriceConflict`. |
| `shared/contracts/products.ts`, `shared/contracts/orders.ts` | §8. |
| `shared/product-variants.ts` | `EditorBase.volumePrices`, `EditorRow.volumePrices` (+ `original`); copied with the sale price in generation from base, adding a value or option, and restored by **Quitar opciones**; `draftFromProduct` maps them; the save request builder sends `volumePrices` only for changed rows; `salePriceConflicts(draft)` lists rows whose price is not above their first tier. |
| `apps/core/prisma/schema.prisma`, `prisma/migrations/<ts>_add_variant_volume_prices/` | §7. |
| `products/domain/product.ts`, `validation.ts`, `product-structure.ts`, `variant-rules.ts`, `errors.ts` | Tier field, checks, plan of replaced tiers, new issue reasons. |
| `products/application/create.ts`, `save-product.ts`, `update-variant.ts` | §5.1–5.3. |
| `products/infrastructure/repository.ts`, `variant-repository.ts` | Load tiers with the product (one query); create, replace. |
| `products/infrastructure/order-stock.ts`, `product-seed.ts` | `volumePrices` in reads; `findVariantPricing`; seeding. |
| `products/composition.ts`, `products/index.ts`, `product-editing.ts`, `product-variant-actions.ts` | Wire `findVariantPricing`, `replaceVolumePrices`; log fields. |
| `products/presentation/request-input.ts`, `product-presenter.ts`, `api-errors.ts`, `variant-api-routes.ts` | Parse and present tiers and issues (API and web form actions). |
| `orders/application/order-snapshots.ts`, `orders/domain/catalog-order.ts`, `order-edit.ts`, `chat-order.ts` | `SaleItem` type; `volumePrices` on `SellableVariant`; pricing through `resolveLineUnitPrice`; `linesToPrice` and `priceAppliedLines` in `chat-order.ts`. `order-state-machine.ts`, `CatalogItem` (both), `ChatOrderCatalogItem`, `pending-transitions.ts` and the reading files are not touched. |
| `orders/application/create-order.ts`, `create-catalog-order.ts`, `apply-items-edit.ts`, `apply-chat-message.ts`, `chat-message-handler.ts` | §5.5–5.7; `repricedLines` in the applied outcome and its log. |
| `orders/infrastructure/order-repository.ts` | `saveItemChanges` writes `unitPrice`. `mapOrder` untouched. |
| `orders/composition.ts`, `orders/presentation/api-routes.ts` | Wire `findVariantPricing`; `GET /api/orders/variant-prices`. |
| `catalog/cart-composition.ts`, `app/components/catalog-cart.tsx`, `app/lib/catalog-cart-storage.ts` | Tiers in the cart, resolution with the shared function, money arithmetic. |
| Web products UI: `products/presentation/volume-prices-panel.tsx` (new), `product-form.tsx`, `variant-detail.tsx`, `variant-detail-model.ts`, `variant-dialogs.tsx`, `variants-card.tsx`, `product-editor-model.ts`, `messages.ts`, `app/routes/product-variant.tsx`, `product-edit.tsx`, `product-new.tsx` | Link, panel, dialog view, table marks, issue texts. |
| Web orders UI: `app/routes/order-new.tsx`, `orders/presentation/use-catalog-search.ts`, `order-view-state.ts`, `order-products-card.tsx`, `save-changes-outcome.ts`, `order-review-dialog.tsx`, `order-review-corrections.ts`, `order-review-texts.ts` | Estimates and confirmation texts. |
| `app/locales.ts`, mobile `translations.ts` files | es-PE and pt-BR texts. |

Capabilities exposed: products exports `findVariantPricing` and the enriched reads; orders exposes nothing new to other features.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `product_created`, `product_saved` (existing) | info | products composition | existing + `["volumePriceVariants"]` (variants whose tiers were written) |
| `product_variant_updated` (existing) | info | `product-variant-actions.ts` | existing `fields` now may list `"volumePrices"` |
| `product_save_rejected`, `product_variant_action_rejected` (existing) | info | products | existing `["errorCode"]` + `["issueReasons"]` (distinct reasons, no values) |
| `invalid_stored_volume_price` | error | `order-stock.ts`, `repository.ts` | `["variantId", "stage"]` |
| `unable_to_read_variant_pricing` | error | `order-stock.ts` `findVariantPricing` | `["errorCode", "variantCount", "err"]` |
| `order_edit_saved` (existing) | info | orders composition | existing + `["repricedLines"]` |
| `order_review_confirmed` (existing) | info | orders composition | existing + `["repricedLines"]` |
| `orders_chat_message_applied` (existing) | info | `orders/application/chat-message-handler.ts` | existing + `["repricedLines"]`, taken from the `applied` outcome of `applyChatMessage` (`outcome.repricedLines`); no other log is added |

`repricedLines` has one meaning on all three events (`order_edit_saved`, `order_review_confirmed`, `orders_chat_message_applied`): the number of lines this write stored with a unit price different from their variant's current sale price. In other words, lines charged at a tier. It is computed the same way everywhere, comparing the stored unit price with `VariantPricing.salePrice` / the sellable `unitPrice` used for the line. It is never computed against the reading's price.

Never logged: prices, tier amounts, quantities of tiers, totals, product names.

## 14. Tests

### Unit (shared, `shared/volume-prices.test.mjs`)

- `test("charges the sale price below the first tier and the highest reached tier from its minimum: 9, 10, 49, 50 and 200 units")`
- `test("charges the sale price for every quantity when the variant has no volume prices")`
- `test("a new line resolves; a kept line with the same quantity keeps its stored unit price even when tiers changed")`
- `test("a kept line whose quantity changes takes the resolved price with the current sale price when the variant has tiers")`
- `test("a kept line whose quantity changes keeps its stored price when the variant has no tiers")`
- `test("a kept line sold at a removed tier keeps that price when lowered")`
- `test("line amounts are unit price times quantity with no rounding: 12 × 8.00 is 96.00")`
- `test("refuses minimum 1, 0, a fraction and 10,000 with INVALID_MIN_QUANTITY")`
- `test("marks the second tier that starts at the same quantity as DUPLICATE_MIN_QUANTITY")`
- `test("marks a tier price equal to or above the sale price as NOT_BELOW_SALE_PRICE with the sale price as reference")`
- `test("marks the higher-minimum tier whose price does not go down as NOT_DECREASING with the lower tier as reference, whatever the row order")`
- `test("refuses three decimals, zero and amounts above 999,999,999.99")`
- `test("ignores rows with both fields empty and marks a half-filled row as REQUIRED")`
- `test("skips the sale price comparison when the sale price is empty")`
- `test("refuses a sixth tier with TOO_MANY_VOLUME_PRICES")`
- `test("salePriceConflict names the lowest-minimum tier when the sale price is not above it and null otherwise")`

### Unit (shared editor draft, `shared/product-variants.test.mjs`)

- `test("combinations generated on create copy the base volume prices with the sale price")`
- `test("a combination created by adding a value copies the volume prices of the variant it takes its prices from")`
- `test("Quitar opciones restores the volume prices typed before adding options")`
- `test("existing variants keep their volume prices when an option is added, renamed or reordered")`
- `test("the save request sends volumePrices only for rows whose tiers changed")`
- `test("salePriceConflicts lists the rows whose pending sale price is not above their first tier")`

### Unit (core)

- products `validation.test.ts`: `test("maps each volume price issue to the variant, the tier index and the field")`; `test("refuses a new sale price at or below a stored tier with SALE_PRICE_NOT_ABOVE_VOLUME_PRICE on salePrice")`; `test("accepts lowering the sale price when the same request lowers the tiers below it")`.
- `update-variant.test.ts`: `test("replaces the tiers when sent and leaves them when omitted")`; `test("an empty list removes every tier")`; `test("sending the same tiers writes nothing")`.
- `save-product.test.ts`: `test("plans the replacement only for variants whose tiers changed")`; `test("refuses the whole save when one variant has an invalid tier and writes nothing")`.
- `create.test.ts`: `test("creates every variant's tiers with the product")`.
- `catalog-order.test.ts`: `test("a catalog order line of 10 units takes the 10-unit tier price")`.
- `create-order.test.ts`: `test("a seller sale of 12 stores 8.00 and 96.00 for a variant with a 10-unit tier at 8.00")`; `test("a variant without tiers sells at its sale price as before")`.
- `order-edit.test.ts`: `test("plans the lowered kept lines for pricing and the new and raised ones as sellable")`; `test("a kept line raised from 3 to 12 takes the tier price")`; `test("a kept line lowered from 12 to 5 of an inactive variant with tiers takes the sale price")`; `test("a kept line whose quantity does not change keeps its stored price after the tiers changed")`; `test("a kept line of a variant without tiers keeps 10.00 when raised although the sale price is now 11.00")`.
- `apply-items-edit.test.ts`: `test("reads pricing only when some kept line is lowered")`.
- `chat-order.test.ts`: `test("linesToPrice lists added lines, quantity-changed lines and every line of a created order, and not a mentioned-price-only change")`; `test("a chat item of 12 is priced at the tier with the sale price of the pricing read, not the reading's")`; `test("raising an item by message to 10 takes the tier price")`; `test("a variant change keeps the quantity and resolves the new variant's price")`; `test("an item merged into an existing one resolves with the summed quantity")`; `test("a pending completed with «M» for 12 units becomes a line at the tier price")`; `test("a pending completion that creates the chat order prices every line of the new order")`; `test("an advance_pending whose pending is gone falls back to an add of 12 at the tier price")`; `test("a set_photo_item_quantity fallback to set_quantity 10 reprices the line")`; `test("a new line without a pricing entry is VARIANT_NOT_FOUND")`; `test("the mentioned price stays a note and never sets the unit price")`.
- `apply-chat-message.test.ts`: `test("reads pricing once, only for the touched lines, and not at all when no line is added or changes quantity")`; `test("message change snapshots carry the repriced unit price")`; `test("the applied outcome counts the lines stored at a price different from their variant's sale price")`; `test("a new line whose variant vanished before the lock fails with the retryable PERSISTENCE_UNAVAILABLE and writes nothing")`.
- `chat-message-handler.test.ts`: `test("a new chat line whose variant vanished before the lock is retried, not recorded as failed")`.
- `message-changes.test.ts`: `test("undoing a quantity change restores the unit price the line had")`.

### Core integration (real database)

- `products/infrastructure/repository.integration.test.ts`: `test("stores and reloads tiers sorted by minimum")`; `test("the database refuses two tiers with the same minimum for one variant")`; `test("the database refuses a tier with minimum 1 or price 0")`; `test("deleting a variant deletes its tiers")`.
- Isolation: `test("company B cannot read company A's tiers through any read, nor write a tier for A's variant")`; `test("findVariantPricing of A's variant ids under B returns nothing")`.
- `variant-api-routes.integration.test.ts`: `test("PATCH with volumePrices stores them and answers them in the detail")`; `test("PATCH with a duplicate minimum answers 422 with the variant and tierIndex, and stores nothing")`; `test("PATCH lowering the sale price below a stored tier answers 422 SALE_PRICE_NOT_ABOVE_VOLUME_PRICE")`; `test("PATCH of another company's variant with volumePrices answers not found")`; existing budget test extended with a ceiling of 24: `test("PATCH with salePrice, sku, stock and volumePrices stays within the statement budget and equal for 2 and 100 variants")`.
- `save-product.integration.test.ts`: `test("PUT replaces the tiers of the sent variants and keeps the omitted ones")`; `test("PUT retried with the same tiers leaves exactly those tiers")`; `test("PUT with tiers on new variants stores them")`; `test("PUT stays at the same statement count for 2 and 100 variants with tiers")`.
- `create-product.integration.test.ts`: `test("create with tiers keeps the same statement count for two and one hundred variants")`.
- `order-stock.integration.test.ts`: `test("sellable, offered and sale catalog reads carry each variant's tiers")`; `test("findVariantPricing reads tiers of an inactive variant")`.
- `orders/presentation/api-routes.integration.test.ts`: `test("a seller sale of 9, 10, 49, 50 and 200 units stores 10.00, 8.00, 8.00, 6.00 and 6.00")`; `test("GET /api/orders/variant-prices answers sale price and tiers of active and inactive variants of the company")`; `test("GET /api/orders/catalog carries the tiers of each variant")`.
- `edit-order.integration.test.ts`: `test("an order sold at 12 × 8.00 keeps its price, total and stored-totals check after the tier changes to 7.00 and the sale price to 11.00")`; `test("editing only the customer keeps 8.00; changing the quantity to 20 stores 7.00")`; `test("lowering 12 to 5 of a variant whose tiers were removed keeps 8.00")`.
- `order-review.integration.test.ts`: `test("a review correction from 3 to 12 stores 8.00 and answers the stored total")`.
- `apply-chat-message.integration.test.ts`: `test("«ponme 12 polos M» creates the line at 8.00 and 96.00")`; `test("«¿qué talla?» answered «M» completes the pending of 12 at 8.00")`; `test("applying a message that adds one line costs exactly one more statement than before")`; `test("a message asking for 100 reports the quantity limit and changes nothing")`; `test("undoing a message that raised a line to the tier restores 10.00 and the stored totals check passes")`.
- `catalog/continue-to-checkout.integration.test.ts`: `test("Continuar with 12 units creates the order at 8.00 and 96.00")`; `test("the cart refresh carries tiers and no catalog page response does")`.
- `orders/infrastructure/order-repository.integration.test.ts`: `test("saveItemChanges stores the new unit price of an updated line")`.

### Web component tests (Vitest)

- `volume-prices-panel.test.tsx`: `test("shows one empty row and the sale price reference on open")`; `test("Listo with a duplicate minimum keeps the panel open, marks the second row and focuses it")`; `test("Listo applies the rows and the link reads «Precios por volumen · 2 tramos»")`; `test("closing with typed rows asks «¿Descartar cambios?»")`; `test("a minimum above 99 shows the non-blocking hint")`; `test("the sixth row is replaced by the maximum notice")`.
- `product-form.test.tsx`: `test("only the grey link appears under Precio de venta")`; `test("saving with a sale price below a tier sends nothing and marks the price and the link")`.
- `variant-detail.test.tsx`: `test("changing only the tiers enables Guardar cambios")`.
- `variants-card` / editor model: `test("a bulk price below a variant's first tier marks its cell and Guardar cambios sends nothing")`; `test("the «Nueva» dialog switches to the volume prices view with Confirmar and Volver")`.
- `catalog-cart` test: `test("raising a line from 9 to 10 shows 8.00 c/u, 80.00 and the new subtotal")`; `test("no cart text mentions tramo or por volumen")`.
- `order-view-state.test.ts`: `test("a kept line with a changed quantity and tiers estimates the tier price; others keep their stored price")`; `test("a line of a variant without tiers changed from 3 to 4 estimates its stored 10.00")`; `test("a line lowered from 12 to 5 of an inactive variant with tiers estimates the sale price")`; `test("a line whose tiers were removed keeps 8.00 when lowered")`; `save-changes-outcome.test.ts`: `test("names the stored total when it differs from the estimate, and adds the stock wait")`.
- `order-review-corrections.test.ts`: `test("a corrected line estimates the tier price and the total carries the estimate note")`.

### Mobile (Jest, React Native Testing Library)

- `volume-prices-screen.test.tsx`: `test("Listo returns to the expanded row with its typed price and the link updated")`; `test("X or back with changes asks «¿Descartar cambios?»; Descartar leaves the link as it was")`; `test("refuses «Desde 1» with its text")`; `test("a minimum above 99 shows the non-blocking hint")`; `test("the sixth row is replaced by «Llegaste al máximo de 5 tramos.»")`.
- `variant-row-editor` tests: `test("changing only the tiers enables Guardar variante and collapsing asks to discard")`; `test("Aplicar of a «Nueva» row refuses a price below its tier")`.
- `variants-screen.test.tsx`: `test("Guardar with a bulk price below a tier marks the collapsed row, announces and sends nothing")`; `test("core's SALE_PRICE_NOT_ABOVE_VOLUME_PRICE marks the same row")`.
- `new-order-screen.test.tsx`: `test("a line of 12 shows 8.00 and 96.00; 9 shows 10.00 and 90.00")`.
- `order-detail-screen.test.tsx`: `test("Editar productos estimates the tier price for a changed line and shows the estimate note")`; `test("after saving, the notice names the stored total when it differs")`.
- `order-review-model.test.ts`: `test("a corrected line of a variant with tiers estimates the resolved price and the bottom bar total")`.
- `order-operations.test.ts`: `test("a refused sale reopened for review shows the tier price for a line of 12")`.
- `order-detail-screen.test.tsx`: `test("a line of a variant without tiers changed from 3 to 4 keeps its stored price in the estimate")`; `test("a line lowered from 12 to 5 of an inactive variant with a 10 tier estimates the sale price")`; `test("a line whose tiers were removed keeps 8.00 when lowered")`.

### Web E2E (happy path)

- `tests/e2e/volume-prices.spec.ts`: `test("the seller adds two tiers in the product form and the link reads «Precios por volumen · 2 tramos» after saving")` (T6); `test("a variant with tiers sells 12 in Nueva venta at 8.00 and the order keeps 96.00 after the tiers change")` (T10, tiers set through the API); `test("a buyer raises a cart line from 9 to 10 and the cart shows the tier price and the lower subtotal")` (the stored price after **Continuar** is covered by T3's integration test).

### Pending manual checks

- Mobile on a device: the link's 44 pt target, the full screen without tab bar, return to the same row and scroll position, TalkBack/VoiceOver names («Precios por volumen, 2 tramos», «Quitar tramo 2»), the error announcement.
- Web: contrast 4.5:1 of the grey link in light and dark, focus ring, side panel focus return, catalog cart on a phone width.
- A real WhatsApp message «ponme 12» on a variant with tiers creates the line at the tier price.

## 15. Limits and checks during implementation

- `readProducts` / `loadRows` load tiers for every caller, so the assistant's product detail (`readProductInSnapshot`) pays one unused indexed query. Accepted: a flag would be extra scope. The assistant presenter keeps not emitting tiers.
- Verify `MAX_PRICE` of `products/domain/validation.ts` (999,999,999.99) and use the same value in `checkVolumePrices`; if two copies would exist, export it from `shared/volume-prices.ts` and import it in validation.
- The PATCH budget is set to 24 in §5.3 with its accounting; if the measured count is above 23, the implementer reports it instead of raising the ceiling again.
- Verify that the `appendItems(order, [], …)` rebuild used by the edit and by `priceAppliedLines` keeps each item's given unit price and recomputes only subtotals and totals.
- Verify in `apply-chat-message.ts` that `applyChatActions`' `changes` and `createdOrder` are the only places new or changed lines leave the domain, so `linesToPrice` sees every one (pending completions and fallbacks included).
- Verify `loadedItemsRevision` and the content revisions: they include `unitPrice`; a repriced line changes the items revision as any edit does.
- The AI assistant (`describe-variants-for-assistant.ts`, `assistant-read.ts`) and the message reader's product context must not gain tiers: their reads are separate from `readSaleVariants`; check no shared type pulls them in.
- Left out by product decision: tiers on catalog pages, assistant answers, product list and picker labels; recalculating existing orders; bulk tier editing; chat «2 en 70» against tiers. None has a loss or duplication risk.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1 (parallel):  T0a shared rule        T0b storage, reads and contracts
                           \                       /
Wave 2 (parallel):  T1 core product writes   T2 shared editor draft   T3 core order pricing   T4 catalog cart
                                                                         |
Wave 3 (parallel):  T5 core chat pricing (T3)
                    T6 web product link and panel (T1, T2)       T8 mobile product link and screen (T1, T2)
                    T10 web order estimates (T3, T1)             T11 mobile order estimates (T3)
Wave 4 (parallel):  T7 web variants table and «Nueva» dialog (T6)   T9 mobile variants list marks (T8)
```

Shared files, owner first; the second task starts from the owner's merged version and only adds:

| File | Owner | Also edited by |
| --- | --- | --- |
| `products/presentation/product-editor-model.ts`, `messages.ts`, `volume-prices-panel.tsx` (rows component) | T6 | T7 (wave 4) |
| mobile `product-api.ts` (tiers, `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE`, `tierIndex` mapping, for both tasks) and `variants-screen.tsx` (return to row and scroll position) | T8 | T9 (wave 4: marks and scroll to the first mark) |
| mobile `variant-row-issues.ts` | T9 | — |
| `app/locales.ts`, mobile `translations.ts` / `variant-editor-translations.ts` / `order-detail-translations.ts` / `order-review-translations.ts` | each task adds only its own keys in one contiguous block named after its surface | conflicts are textual: the merge keeps both blocks |
| `shared/contracts/products.ts`, `shared/contracts/orders.ts` | T0b | nobody else changes them |
| `shared/volume-prices.ts` | T0a | T0b holds only the type stub (see T0b) |
| `orders/composition.ts` | T3 | T5 (wiring `findVariantPricing` into `applyChatMessage` only) |

### T0a. Shared volume price rule

**Scope:** `shared/volume-prices.ts` with `volumePriceLimits`, `VolumePrice`, `VariantPricing`, `LineBasis`, `resolveUnitPrice`, `resolveLineUnitPrice`, `checkVolumePrices`, `salePriceConflict`, using `shared/money.ts`; its test file with every title of §14 «Unit (shared)».
**Out of scope:** any app import, contracts, database.
**Acceptance criteria:**
1. Sale price 10.00 with tiers 10 → 8.00 and 50 → 6.00 gives 10.00, 8.00, 8.00, 6.00, 6.00 for 9, 10, 49, 50, 200.
2. `{ kind: "kept", unitPrice: 8.00, quantity: 12 }` lowered to 5 with no tiers gives 8.00; with tiers from 10 gives the sale price.
3. Rows «10 → 8.00», «10 → 7.00» give one `DUPLICATE_MIN_QUANTITY` on row 1; «10 → 8.00», «50 → 8.00» give `NOT_DECREASING` on row 1 with reference 10 / 8.00.
**Depends on:** nothing.

### T0b. Storage, reads and contracts

**Scope:** Prisma model and migration with checks and RLS (§7); `seedProduct` tiers; products domain `ProductVariant.volumePrices` loaded by the repository and returned by the product detail presenter; `volumePrices` in `readSaleVariants`, `searchSaleCatalog`; `findVariantPricing` exported through products composition; `shared/contracts/products.ts` request fields (optional, parsed into the use case inputs but not yet written) and response field, new issue reasons and `tierIndex`; `orderCatalogSchema` field; `variantPricesResponseSchema`; types per §6: products `SaleVariant` and orders `SellableVariant` gain `volumePrices`; new `SaleItem` returned by `CreateOrderDependencies.findVariants` (orders still charge the sale price); `findVariantPricing` as the single raw statement of §5.4; `invalid_stored_volume_price`, `unable_to_read_variant_pricing` logs.
**Out of scope:** writing tiers, using them in prices, any UI. Neither `CatalogItem` (products `image-identification.ts`, orders `order-snapshots.ts`), `ChatOrderCatalogItem`, `PendingAdd`, `reading-products.ts`, `find-products-for-reading.ts` nor `findSellableVariantsByQrCodes` changes.
**Acceptance criteria:**
1. Two tiers seeded for «Polo básico · M» appear sorted in `GET /api/products/:id`, in `GET /api/orders/catalog` and in `findSellableVariants`.
2. A second row with the same `(companyId, variantId, minQuantity)` or `minQuantity` 1 is refused by the database.
3. Company B reads no tier of company A in any of these reads; `findVariantPricing` of A's ids under B is empty; an inactive variant of A under A is returned.
4. Product reads keep their statement counts independent of the variant count; `findVariantPricing` issues exactly one statement for 1 and for 100 ids; `readSaleVariants` and `searchSaleCatalog` issue exactly one more statement than before.
5. The migration starts with `SET LOCAL lock_timeout` and has no `GRANT`.
**Depends on:** nothing. T0b imports `VolumePrice` and `VariantPricing` from `shared/volume-prices.ts`; while T0a is not merged, T0b's branch holds that file with only the two type declarations exactly as written in §6. The coordinator merges T0a first and T0b keeps T0a's file.

### T1. Core product writes

**Scope:** §5.1–5.3: validation with `checkVolumePrices` and `salePriceConflict`, `planProductSave` replacement, `replaceVolumePrices`, create insert, API and web form action parsing (`request-input.ts`, `variant-api-routes.ts`), issue mapping (`api-errors.ts`), log fields; core tests of §14 for products (unit and integration, including isolation and statement budgets).
**Out of scope:** web and mobile UI, shared editor draft.
**Acceptance criteria:**
1. PATCH with tiers 10 → 8.00, 50 → 6.00 on a variant at 10.00 stores them; PATCH with `[]` removes them; PATCH without the field leaves them.
2. PATCH with «10 → 10.00» answers 422 `VALIDATION_ERROR` with `field: "volumePrices"`, `tierIndex: 0`, reason `NOT_BELOW_SALE_PRICE`, and stores nothing.
3. PATCH `salePrice: 7` on a variant with a tier at 8.00 answers 422 `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` on `salePrice`; PATCH `salePrice: 7` with tiers «10 → 6.00» saves both.
4. PUT that bulk-sets 7.00 on «S / Azul» (tier 8.00) and «M / Azul» (none) is refused whole; the same PUT with «S / Azul» at 10.00 saves.
5. Create with three variants each with tiers stores them; statement counts stay equal for 2 and 100 variants; PATCH with every field stays ≤ 24 (§5.3) and equal for 2 and 100 variants; PUT replacing tiers of 100 variants writes them in one statement.
6. Company B's PATCH with tiers on A's variant answers not found and A's tiers are unchanged.
7. The `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` issue carries the conflicting tier's `minQuantity` and price (`minimum`), and no `tierIndex`.
**Depends on:** T0a, T0b.

### T2. Shared editor draft carries volume prices

**Scope:** `shared/product-variants.ts` per §12, its tests of §14; the mobile and web callers compile with the new fields (no UI).
**Out of scope:** screens, panels, links.
**Acceptance criteria:**
1. Base «10.00 + 10 → 8.00», add option Talla S, M, L: the three rows carry the tier; **Quitar opciones** gives back the base with the tier.
2. Adding value XL on a saved product copies price and tiers of the variant the prices come from.
3. A row whose tiers did not change sends no `volumePrices`; a row whose tiers changed sends the full list.
**Depends on:** T0a, T0b.

### T3. Core order pricing (sale, catalog order, edit, review)

**Scope:** §5.5, §5.6, §5.9: `createOrderInTransaction`, `buildCatalogOrder`, `orderEdit.planItems` / `applyItems`, `planItemsEdit` with `findVariantPricing` (no `orderStateMachine` signature change), `saveItemChanges` writes `unitPrice`, `GET /api/orders/variant-prices`, `repricedLines` log fields; tests of §14 for these paths, including the stored-totals check after tier changes.
**Out of scope:** chat messages (T5), clients.
**Acceptance criteria:**
1. Product acceptance 1 and 2 for web/mobile «Nueva venta» requests, **Continuar** and edit 3 → 12: 8.00 and 96.00 stored.
2. Product acceptance 4, 5, 6, 7 and 11 through `editOrder`, with `mapOrder`'s check passing on every reload.
3. A review correction 3 → 12 stores 8.00 and the confirmation response's `total` is the stored total.
4. A variant without tiers sells and edits with exactly today's amounts (existing tests unchanged and green).
5. `GET /api/orders/variant-prices` under another company returns `[]` for A's ids.
**Depends on:** T0a, T0b.

### T4. Catalog cart resolves with tiers

**Scope:** §5.8 and the cart UI: `CartVariant.volumePrices`, storage, line unit price and amount through `resolveLineUnitPrice` and `shared/money.ts`, subtotal with `add`; cart tests and the cart E2E title.
**Out of scope:** any catalog page other than the cart; core order creation (T3).
**Acceptance criteria:**
1. Product acceptance 3: 9 → 10 changes «S/ 10.00 c/u» to «S/ 8.00 c/u», 90.00 to 80.00 and the subtotal, without a request.
2. The product page and the catalog list still show 10.00; no catalog text contains «tramo» or «por volumen».
3. A stored cart line without tiers shows the sale price until the next refresh, then the tier price.
**Depends on:** T0a, T0b.

### T5. Core chat message pricing

**Scope:** §5.7: `linesToPrice` and `priceAppliedLines` in `chat-order.ts`; one `findVariantPricing` call in `applyChatMessage` after `applyChatActions`, for the touched lines only; `VARIANT_NOT_FOUND` mapped as `saveChatItemChanges` maps a vanished variant; `repricedLines` in the applied outcome and in `orders_chat_message_applied`; undo storing the restored unit price; tests of §14 for chat and undo, including pending completions and `otherwise` fallbacks.
**Out of scope:** the reading path and the model context; the 99 limit; «2 en 70».
**Acceptance criteria:**
1. «ponme 12 polos M» on a variant 10.00 with 10 → 8.00 stores 8.00 / 96.00.
2. A buyer raising an item from 3 to 10 by message stores 8.00; undoing that message restores 3 × 10.00 and the stored-totals check passes.
3. «a 7 soles» for 12 units stores 8.00 and the mentioned price 7.00 stays; «a 8 soles» stores the same price and the note is not shown.
4. A message asking for 100 reports `quantity_above_limit` and changes nothing.
5. «¿qué talla?» answered «M» completes a pending of 12 at 8.00; an `advance_pending` whose pending is gone falls back to an add of 12 at 8.00.
6. Applying a message that adds or changes lines issues exactly one more statement than before (the single `findVariantPricing` statement); a message that changes no line quantity issues none.
7. A new line whose variant vanished before the lock leaves the message retried by the handler, not recorded as failed.
**Depends on:** T3.

### T6. Web product link and panel

**Scope:** the grey link under **Precio de venta** (product form without options, variant detail), the side panel «Precios por volumen» with rows, checks, focus and announcements, discard guard, count and error states, dirty state, form-level check on save with `salePriceConflict`, mapping core's tier issues and `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` to marks; es-PE and pt-BR texts; web component tests of §14 for these; its E2E title.
**Out of scope:** variants table marks and the «Nueva» row dialog view (T7).
**Acceptance criteria:** product acceptance 12, 13, 15, 24 and 25 on web; variant detail: changing only tiers enables **Guardar cambios**.
**Depends on:** T1, T2.

### T7. Web variants table marks and «Nueva» dialog view

**Scope:** marks on price cells for bulk or typed prices not above the first tier, «No se guardó: revisa 1 campo marcado.», focus on the first mark, core refusal mapped to the same mark; the «Nueva» row dialog's volume prices view with **Confirmar** / **Volver** and its Esc behavior; tests of §14 for them.
**Out of scope:** the panel itself (reuses T6's rows component); new keys in `messages.ts` and `product-editor-model.ts` are added on top of T6's version.
**Acceptance criteria:** product acceptance 16 and 17.
**Depends on:** T6 (and through it T1, T2).

### T8. Mobile product link and screen

**Scope:** link in the product form and the inline variant editor («Nueva» and saved rows), full-screen route «Precios por volumen» for new and saved products, return to the same row and scroll position (`variants-screen.tsx`), dirty state and discard, **Aplicar** check on «Nueva» rows, the whole `product-api.ts` mapping (tiers, `tierIndex`, `SALE_PRICE_NOT_ABOVE_VOLUME_PRICE` exposed for T9), texts; mobile tests of §14 for these.
**Out of scope:** the «Variantes» list marks after bulk **Editar precio** (T9).
**Acceptance criteria:** product acceptance 12, 13, 15, 20 and 24 on mobile, with the 99-unit hint and the 5-tier maximum as on web.
**Depends on:** T1, T2.

### T9. Mobile variants list marks

**Scope:** **Guardar** checks pending sale prices with `salePriceConflict`, collapsed row mark and text, announcement, scroll to the first, core refusal mapped to the same mark (`variant-row-issues.ts`, using T8's `product-api.ts` mapping); tests of §14.
**Out of scope:** the screen and link (T8); `product-api.ts` changes beyond what T8 left.
**Acceptance criteria:** product acceptance 18.
**Depends on:** T8 (and through it T1, T2).

### T10. Web order estimates

**Scope:** web «Nueva venta» lines with the resolved price; order view edit: load `GET /api/orders/variant-prices` when editing starts, kept and new line estimates, estimate note, «Cambios guardados. El total quedó en … con los precios vigentes.» with the stock-wait variant; review dialog estimates, total note and stored-total notice; texts; web tests of §14 and its E2E title.
**Out of scope:** mobile; core changes.
**Acceptance criteria:** product acceptance 2 (web Nueva venta), 5, 9 and 10 on web; before saving, the edit screen shows: a 3 → 4 change of a variant without tiers at its stored 10.00 (6), a 12 → 5 change whose tiers were removed at 8.00 (7), a 12 → 5 change of an inactive variant with a 10 tier at the sale price 10.00 (11); a variant without tiers shows today's amounts and texts.
**Depends on:** T3 (and T1, merged in wave 2, for the E2E setup through the API).

### T11. Mobile order estimates

**Scope:** mobile «Nueva venta» line prices; the refused-sale review (`loadPendingOrderReview` in `order-operations.ts`) showing resolved prices; «Editar productos» estimates with `findVariantPrices`, the new estimate note, the confirmation text with the stored total; review modal estimates, bottom bar total with the note, the link card naming the stored total; texts; mobile tests of §14.
**Out of scope:** web; core.
**Acceptance criteria:** product acceptance 2 (mobile Nueva venta), 5, 9 and 10 on mobile; «Editar productos» before saving shows 10.00 for 3 → 4 without tiers (6), 8.00 for 12 → 5 after tiers were removed (7), 10.00 for 12 → 5 of an inactive variant with a 10 tier (11); a refused offline sale of 12 reopened for review shows 8.00 and 96.00; a failed variant-prices read leaves stored prices on kept lines and the save still works.
**Depends on:** T3.

### Final verification

Run `scripts/ci.sh` on the integration branch; the web E2E `volume-prices.spec.ts`; the manual checks of §14 on an Android device and in light and dark web. Results go in the pull request description.

## 17. Questions decided by the review gate

No question was open with the founder, so the gate decided none. The architecture gate reviewed the design in two rounds:
- **Round 1:** design rejected with two blockers on the chat entry point (pricing coverage of pending completions and fallbacks; tiers on the reading types); performance approved with suggestions.
- **Round 2:** design and performance approved; their suggestions are applied in this document.

Deferred items with real risk: none. What is left out (§15) is a product decision without risk of loss, duplication or blocking.
