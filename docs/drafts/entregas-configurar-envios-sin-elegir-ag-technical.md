# Delivery options by courier, with dispatch days: technical design

**Status:** design closed, pending implementation; the review gate approved it in round 2 and its suggestions are applied (the founder confirms in the pull request). 2026-12-24. Based on [the product definition](entregas-configurar-envios-sin-elegir-ag.md), which wins on behavior. Base: `e45bdfa46`, the integration branch with `main` at `e5b3df07e` (administrator dashboard) merged.

## 1. Technical goal

An agency option stores a courier instead of a list of agencies. Core derives the agencies that apply to a district with one pure rule, and that rule serves the quotation, the resolution of a chosen rate and the coverage, so checkout, order edit and Nueva venta cannot differ. Each option stores its dispatch weekdays and transit days; the rate copies the transit time quoted and the order copies the one agreed, next to the scheduled dispatch date it already has.

```text
DeliveryOption (courierId, dispatchWeekdays, transitDays)
   │ + active agencies of the courier + destination district + today
   ▼
quotation ──► DeliveryRate (transitDays quoted) ──► resolve chosen rate ──► Order
   agencies nearby, their level, days offered         same rule again         delivery snapshot, scheduledDispatchDate,
                                                                              deliveryTransitDays
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Courier of an option | `DeliveryOption.courierId`, the catalog courier. `null` only for home options and for agency options that have none, which are never offered |
| Agencies of an option | Never stored nor sent by a current client. Core reads the active agencies of the couriers in use |
| Proximity | One pure function, `nearestAgencies`, called only by `applicableDeliveryOptions`. Quotation and resolution both go through it |
| `CompanyCourier` | Kept only as the company's stable identity of a courier: its id is what order snapshots store and what the courier filter of Ventas uses. Created when an option first uses the courier; never disabled nor derived again. The engine ignores its `enabled`, which only the previous version writes and reads. `syncCouriers` is removed |
| Transit time in an order | A nullable column of `Order`, outside the `delivery` JSON. That JSON is parsed strictly by the deployed core and by installed apps, so a new key there would make the order unreadable for both |
| Who computes the days | Core. A quotation carries the days offered, as dates. Clients only add the transit time to a day, with a shared pure function |
| Weekdays | ISO numbers, 1 Monday to 7 Sunday, sorted and unique |
| Telling clients apart, answers | Header `x-delivery-dispatch: 1`, the pattern of `x-order-discounts`. Without it, quotations and orders have exactly today's shape. The web and the updated app always send it on those requests |
| Telling clients apart, writes | By the content of the request, never by the header: a delivery that does not state a day comes from an installed app and leaves the saved day |
| Settings for current clients | New routes per zone and per option and a new read. Today's `GET` and `PUT /zones`, `/agency-catalog` and `/courier-catalog` stay only for installed apps, in one module named for it |
| Saving a day | In the same `UPDATE` as the delivery. A change of only the day writes only the day and, when it applies, the transit time, with or without a delivery |
| Concurrent edits on the web | The delivery revision covers the day and the transit time when the order has them, so an edit made over a day changed elsewhere is refused as `ORDER_CHANGED` |
| Splitting an option of several couriers | The original row keeps its id and the courier with most chosen agencies, ties by courier code. Each other courier gets a new row in the same zone |
| Rolling deploy | Expand now, contract in a later release: the relation table stays, read only by the previous version, with a trigger that keeps `courierId` right when that version writes |
| Geography | The existing Peru functions of `shared/peru-geography.ts`. New names are neutral (`district`, `province`, `department` as levels). `DeliveryZone`, `quotation.ts` and their contracts already depend on Peru; decoupling them is a separate task, not part of this feature |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Options and zones | `apps/core/src/features/delivery-settings/domain/delivery-zone.ts` | `AgencyDeliveryOption.agencyIds`; `prepareDeliveryZones` validates existence and single courier |
| Offered options | `domain/quotation.ts` | `applicableDeliveryOptions` returns every chosen agency of an option, without proximity; `checkoutCoverage` bounds agency coverage to departments |
| Chosen rate | `domain/selected-delivery-rate.ts` | Reuses `applicableDeliveryOptions`. Does not compare `settingsVersion`, so a quotation survives a settings change that does not touch its option |
| Proximity | `apps/core/app/checkout-agency-choices.ts` | Only in the checkout's browser code. Orders show all agencies |
| Save of zones | `application/delivery-zones.ts`, `infrastructure/delivery-zones-repository.ts` | Replaces every zone and option in one write; bumps `CompanyDeliverySettings.version`; locks that row |
| Company couriers | `syncCouriers` in `domain/delivery-settings.ts` | Derived from chosen agencies on each save, with a derived `enabled` |
| Coverage | `shared/delivery-coverage.ts` | Shared by core, web and mobile; takes agencies chosen per option |
| Order delivery | `apps/core/src/features/orders/application/{set-delivery,edit-order,checkout,create-complete-order}.ts` | `editOrder` (web) replaces or amends; `setOrderDelivery` (mobile) only replaces |
| Order day | `Order.scheduledDispatchDate`, `application/update-order-shipping.ts` | Any date; changed only by the app and at creation |
| Readers of the order day | `dispatchCriteria` and `pendingOrderFilters` in `orders/presentation/order-list-filters.ts`, `composition/administrator-dashboard.ts` | «Por despachar» of Inicio and the filter «Fecha de despacho» of Ventas count pending orders with a day of today or earlier, with any delivery or none. Both only read the column |
| Cents | `apps/core/src/shared/domain/cents.ts` | `centsOf`, `roundHalfUp` and `averageCents`, shared since the dashboard |
| Installed-app shapes | `shared/contracts/{delivery-settings,quotations,orders}.ts` | Strict nested objects: an unknown key makes the answer unreadable. The root of `deliveryZonesSchema` is not strict. An unknown error code reads as a lost answer |
| Header pattern | `shared/contracts/order-discounts.ts`, `apps/core/src/shared/presentation/reads-discounts.ts` | `x-order-discounts: 1` |
| Body limit | `apps/core/src/app.ts:93` | 100 KB for `/api` |
| Deploy | `compose.prod.yaml` | The `migrate` service ends before the new `web` and `worker` start; the previous `web` keeps serving meanwhile |
| Migration tests | `apps/core/src/features/products/infrastructure/warehouse-migration.integration.test.ts` | Pattern: a database with the previous migrations, rows inserted, then the target migration |
| «Sucursales y almacenes» | branch `sucursales-y-almacenes-ventas-caja-stock`, not in `main` | Touches `schema.prisma`, `order-state-machine.ts`, `order-repository.ts`, `orders/composition.ts`, `create-order.ts`, `order-json.ts`, `orders/presentation/api-routes.ts`, `app/locales.ts` and mobile `api-client.ts`. It does not touch delivery settings, `order-edit.ts`, `set-delivery.ts` or `checkout.ts` |

## 4. Gaps this design closes

1. An option cannot name a courier, weekdays or transit time (§6, §7).
2. Proximity is decided in one browser screen, and no write enforces it (§5.1, §5.2).
3. One option cannot be saved without the rest (§5.3).
4. An order cannot keep a transit time (§7), and its day is not saved with its delivery (§5.4 to §5.7).
5. The app cannot correct a delivery without quoting (§5.5).
6. Installed apps need `agencyIds` that are no longer stored (§8.4).
7. Echoing every agency of a courier exceeds the 100 KB body limit from about five agency options (§8.4).

## 5. Use cases

All return `Result`. Permissions are today's: `orders.view` to read settings, `settings.manage` to write them, `orders.sell` to change an order's delivery, `orders.dispatch` for `PATCH /shipping`. The company comes from the session or, for a buyer, from the brand host.

### 5.1 `createQuotation` (delivery-settings), changed

- **Input:** adds `savedOptionId?`, from a seller only.
- **Deps:** adds `clock: () => Date`.
- **Flow:** reads the configuration; `applicableDeliveryOptions` keeps, for each agency option, the result of `nearestAgencies`, and drops the option when there is none; each entry carries `dispatch`, the days offered from today plus the transit time, or `null`; each rate stores `transitDays`.
- **Output:** adds `level` to agency rates, `dispatch` to every rate and `savedOption`: `null` when `savedOptionId` is absent or is not of this company, otherwise its current `dispatch`, also when the option is turned off.

### 5.2 `resolveSelectedDeliveryRate` (delivery-settings), changed

Same input. An agency outside `nearestAgencies` is `RATE_UNAVAILABLE`. The output adds `dispatch`: the days offered now, with the transit time of the rate. When the rate has none and the option has days, the option's current transit time is used. When the option has no days, `dispatch` is `null`.

New read capability `readOptionDispatch(optionId)`: the current `dispatch` of an option of the company, enabled or not, or `null`. Orders uses it only when an edit adds a day to a delivery that has no transit time (§5.4).

### 5.3 `readDeliveryOptions`, `saveDeliveryZone`, `saveDeliveryOption` (delivery-settings), new

- **`readDeliveryOptions`:** settings, zones with options, couriers. A courier is `{ id, name, selectable, departmentCodes }`; `selectable` means active with at least one active agency, and `departmentCodes` are those with one.
- **`saveDeliveryZone`:** `{ expectedVersion, zone: { kind: "new" } | { kind: "existing", id }, name, enabled, departmentCodes, provinceCodes, districtCodes }`.
- **`saveDeliveryOption`:** `{ expectedVersion, option: { kind: "new", zoneId, method } | { kind: "existing", id }, name?, courierId?, enabled, price, deliveryPayment, extraFee, dispatch: { weekdays, transitDays } | null }`. The stored method decides which of `name` and `courierId` applies.
- **Deps:** `transaction`, `readForUpdate`, `bumpVersion`, `saveZone` or `saveOption`, `findCourier`, `ensureCompanyCourier`, id generators.
- **Flow:** transaction; lock the settings row; compare the version; apply the pure rule over the current zones; write only the zone's rows or only the option's row; `ensureCompanyCourier` for an agency option; bump the version; return the whole new state.
- **Agency option name:** the courier's name when the option is new or its courier changes; otherwise the stored one. The client never sends it.
- **Errors:** `DELIVERY_SETTINGS_CONFLICT`, `ZONE_NOT_FOUND`, `OPTION_NOT_FOUND`, `INVALID_DELIVERY_ZONE` and `INVALID_DELIVERY_OPTION` with `field` and `reason` (`required`, `invalid`, `name_taken`, `courier_unavailable`), `UNSUPPORTED_COUNTRY`, `PERSISTENCE_UNAVAILABLE`.
- An unchanged courier is not validated again, so an option whose courier lost its agencies can still be edited. Enabling an option without courier is refused.

### 5.4 The day of a delivery (orders domain)

Pure functions in `orders/domain/delivery-dispatch.ts`, used by 5.5 to 5.8.

- `DispatchRequest = { kind: "unstated" } | { kind: "stated"; day: DispatchDate | null }`.
- `dispatchAfterReplacement(order, offered, request)` returns the day and transit time after a new delivery. The transit time is always that of `offered`, or `null`. With a stated day, the day is that one. Unstated keeps the saved day.
- `dispatchAfterDayChange(order, offered, day)`: the day changes; the transit time stays, and when the order has none and `day` is one of `offered.days`, the offered one is copied. An order without delivery has no `offered`: its day changes and it has no transit time.
- `DispatchScheduleChange` becomes `Pick<OrderAggregate, "scheduledDispatchDate" | "deliveryTransitDays">`, with both keys required, and `saveDispatchSchedule` writes both columns. A copied transit time is therefore saved with its day.
- `buyerDispatch(order, offered, day)`: with `offered`, `day` must be one of its days, otherwise `DISPATCH_DAY_REQUIRED` (none sent) or `DISPATCH_DAY_UNAVAILABLE`. Without `offered`, a sent day is `DISPATCH_DAY_REMOVED`, and the saved day is cleared if it had an arrival date and kept if not.

`clearsDispatchDay(order, offered)` lives in `shared/dispatch-days.ts`, so the notice of the web and of the app, and the checkout's rule, are the same. A seller's day is only validated as a date, because the seller may note any.

### 5.5 `setOrderDelivery` (orders), changed: the app's route

- **Input:** `change` is one of `{ kind: "replace", selection, expectedPrice }`, `{ kind: "amend", amendment }` or `{ kind: "day" }`, plus `dispatch: DispatchRequest`. `day` requires a stated one.
- **Flow:** lock the order; `canSetDelivery`; `replace` follows today's steps and then `dispatchAfterReplacement`; `amend` uses the existing `amendDelivery` and, for a home delivery with a customer, `rememberOrderDetails` as `replace` does; `day` leaves the delivery and its author. `amend` and `day` resolve no rate and settle no free delivery. `replace` and `amend` end in one `saveDelivery`, which also writes day and transit time.
- **Day alone** ends in `saveDispatchSchedule`, which writes the day and the transit time that `dispatchAfterDayChange` returned, never in `saveDelivery`, which refuses an order without delivery. It accepts an order whose delivery is still undefined: the day is set, moved or cleared, the transit time stays `null` and the delivery stays undefined. It has the same guard, so a shipped, delivered or cancelled order answers `DELIVERY_LOCKED` or `ORDER_CANCELLED`.
- An amendment for another method than the saved one, or on an order without delivery, is `INVALID_ORDER`, as in `editOrder`.

### 5.6 `editOrder` (orders), changed: the web

- `delivery` is `{ base, change?, dispatch? }`, with at least one of the last two. A `replace` without `dispatch` is «unstated»; the screen of T8 always states it. Same domain functions as 5.5.
- Without `change` it is a day alone, as in 5.5: with or without a delivery it writes through `saveDispatchSchedule`, publishes no stock event and remembers nothing.
- `isDeliveryApplied` also compares the day, so returning to what was saved is no change. Without `change` it compares only the day, also when there is no delivery.
- `orderRevisions().delivery` adds the day and the transit time only when the order has them. An order without a day digests as before the feature, so its open edits survive the deploy. An order with a day already noted is refused once with `ORDER_CHANGED` if it was open in the web at that moment, and reloads.

### 5.7 `confirmCheckoutDelivery` (orders), changed

`replace` adds `dispatchDay: DispatchDate | null`. After resolving the rate it applies `buyerDispatch`, with the `now` the use case already receives. A store pickup has no `offered`. `keep` changes neither day nor transit time. The three new errors save nothing.

### 5.8 Creation (orders), changed

`createCompleteOrder` and `registerImmediateSale` drop the day of a sale that is delivered or shipped on saving, before creating the order. Otherwise the order is created with the day of the request and the delivery step runs with `unstated`, so the transit time of the rate is copied next to it. The request does not change, neither does the app's local queue.

`updateOrderShipping` does not change its code or its rule: it passes to `saveDispatchSchedule` the locked order with the new day, so the stored transit time is written back as it was. The arrival date follows the day because it is never stored.

## 6. Domain and typing

| Type or function | Where | Why it exists |
| --- | --- | --- |
| `DispatchWeekday` (1 to 7), `TransitDays` (0 to 7, 10, 15), `DispatchPlan = { weekdays: NonEmpty<DispatchWeekday>; transitDays }` with `parseDispatchPlan` | `shared/dispatch-days.ts` | Days and transit time are present together or absent together; the union with `null` makes the mixed state impossible |
| `OfferedDispatch = { days: NonEmpty<DispatchDate>; transitDays }` | `shared/dispatch-days.ts` | What a plan offers on a date: what quotations carry and orders receive |
| `offeredDispatchDays(plan, today)`, `arrivalDate(day, transitDays)`, `clearsDispatchDay` | `shared/dispatch-days.ts` | Pure calendar arithmetic over `addDays` of `shared/orders-date.ts`. `today` comes from `limaCalendarDay` in the same file |
| `AgencyDeliveryOption.courierId: CourierCatalogId \| null` | `domain/delivery-zone.ts` | Replaces `agencyIds` |
| `AgencyLevel = "district" \| "province" \| "department"`, `nearestAgencies(agencies, districtCode)` | `domain/nearest-agencies.ts` | The proximity rule. Returns the level and a non-empty list, or `null` |
| `DeliveryConfiguration.agencies` | `domain/quotation.ts` | Now the active agencies of the couriers in use |
| `ResolvedDelivery.dispatch: OfferedDispatch \| null` | `orders/domain/order-state-machine.ts` | How the option's days reach the order |
| `OrderAggregate.deliveryTransitDays: TransitDays \| null` | same | The agreed transit time |

`shared/delivery-coverage.ts` gains `courierCoverage`, which takes `couriers: { id, departmentCodes }[]` and options with `courierId`, and returns the same `DeliveryCoverage`. That type keeps its name, its shape and its file, because `checkout.tsx` and the core import it from there. `deliveryCoverage`, `eligibleCoverageAgencies` and the types only they use (`CoverageZone`, `CoverageAgencyInput`, `CoverageAgency`) are removed by T7, once no caller is left. The checkout's `agencyChoices` stops computing proximity: it takes the nearest `level` among the agency rates, then keeps each agency once at the lowest price with today's tie-break.

A stored agency option without courier is valid data: it parses, is not offered and does not fail the rest of the configuration.

## 7. Persistence

One migration, `add_delivery_option_courier_and_dispatch`, generated with `prisma migrate dev --create-only` and completed by hand with the checks, the conversion and the trigger.

| Table | Change |
| --- | --- |
| `DeliveryOption` | `courierId UUID NULL` with a foreign key to `Courier` (`RESTRICT`); `dispatchWeekdays SMALLINT[] NOT NULL DEFAULT '{}'`; `transitDays SMALLINT NULL` |
| `DeliveryRate` | `transitDays SMALLINT NULL` |
| `Order` | `deliveryTransitDays SMALLINT NULL` |

**Three transactions,** each with `lock_timeout` 5 s: the column of `Order` with its check `NOT VALID`; the other columns and checks, the conversion and the trigger; the validation of every check.

**Checks:** a home option has no courier; `dispatchWeekdays` is within 1 to 7 and is empty exactly when `transitDays` is null; the three transit columns are in 0 to 7, 10 or 15. All hold for rows the previous version writes, because of the defaults. No check requires a courier on an enabled agency option: the previous version inserts the option before its agencies. That one belongs to the later release.

**Conversion,** in the second transaction, raising if the role does not bypass row-level security, as `add_main_warehouse` does:

1. Lock `CompanyDeliverySettings` in `EXCLUSIVE` mode, so no save runs in between, and then alter the other tables. The lock on `Order` is already released, and a quotation also locks the settings before writing its rates, so neither can deadlock with the migration. Quotations and saves wait the moment the conversion lasts.
2. For each agency option, group its chosen agencies by courier.
3. One courier: set `courierId`.
4. Several: the original takes the courier with most agencies, ties by `Courier.code`. For each other courier insert an option with a new id in the same zone, copying `enabled`, price, currency, `deliveryPayment` and the three extra-fee columns, and move that courier's rows of `DeliveryOptionAgency` to it. Its name is the courier's, or «Shalom 2», «Shalom 3»… when taken in the zone, ignoring case. Options are processed in id order, so the result is deterministic.
5. None: `enabled = false`.
6. Insert the missing `CompanyCourier` rows and set `enabled = true` in all: the previous version ignores the agencies of a disabled one.
7. Add 1 to every `CompanyDeliverySettings.version`, so settings open on any client conflict.
8. Create the trigger of the next section.

Zones, `FreeDeliveryZone`, `Order` rows, quotations and rates are not touched. `Order.deliveryZoneId` stays valid because no zone changes and new options live in the original's zone.

**What survives:** price, payment at destination and extra fee are copied or left in place; the zone of a free delivery does not change.

**Quotations in flight.** Rates keep pointing to the original option.

| Rate quoted before the migration | When it is chosen afterwards |
| --- | --- |
| Home, or agency of a one-courier option, still nearby | Accepted at its price, without transit time |
| Agency no longer nearby | `RATE_UNAVAILABLE`; the client quotes again |
| Split option, agency of the courier the original kept | Accepted |
| Split option, agency of another courier | `RATE_UNAVAILABLE`; the new quotation offers it under the new option, at the same price |
| Option without agencies | Could not be quoted |

A saved order whose agency belongs to a courier that its option no longer has is shown as «Ya no se ofrece». A client decides it by comparing the option id **and** the courier id of the snapshot with the rates.

### While both versions run

The trigger `delivery_option_courier_from_agencies` runs `AFTER INSERT ON "DeliveryOptionAgency" FOR EACH STATEMENT` with a transition table: it sets `courierId` of the affected options from the inserted agencies. It runs with the caller's rights, so row-level security still applies. The current version never writes that table, so for it the trigger does nothing.

| Situation during the overlap | Result |
| --- | --- |
| The previous version quotes or confirms a converted option | Works with the agencies chosen before, split ones included |
| It saves settings | The conflict sends it to reload once; then its save keeps `courierId` through the trigger and does not touch days, which it does not know |
| It reads an option created by the current version | No agencies: it does not offer it and does not fail |
| It saves settings and turns off the company courier of an option created by the current version, which has no agencies for it | The current version ignores that column: the option stays offered |
| It confirms an order for an option that already has days | The order has no day or transit time; the seller sets it |
| It changes the delivery of an order with transit time | The old transit time stays until the next edit. It needs a store that configured days and sold within those minutes |
| The current version reads an option the previous one just created | It has its courier |

A rollback to the previous image works without undoing the migration: it uses the relation table, but does not offer options created since. Known limit: when a store has changed the courier of an option in the current version, the old rows still name the previous one, so a rollback, or a save by the previous version during the overlap, brings that courier back.

**Later release:** drop `DeliveryOptionAgency`, the trigger and `CompanyCourier.enabled`, and add the check that an enabled agency option has a courier. The model stays in `schema.prisma` until then with a comment that says so, because removing it would make Prisma drop the table now.

### Applying it to production

1. Run `scripts/check-delivery-conversion.sql`, read-only, on production before merging. It counts options by number of couriers, options without agencies and active options of one courier that share places. The coordinator puts the result in the pull request; it answers which stores see the effect of the product's decided question.
2. Take the usual database backup before deploying.
3. A failure in the first transaction leaves nothing applied. In the second it leaves only the empty column of `Order`; `ADD COLUMN IF NOT EXISTS`, and dropping its check if it exists before adding it, let the whole migration run again. In the third the data is already converted and only the validation is run by hand. The header of the migration has the command of each case, as `add_discounts` does. The previous version keeps serving because the new `web` does not start.

## 8. Contracts between applications

### 8.1 Which client gets which shape

| Request | Without the header (installed app) | With `x-delivery-dispatch: 1` |
| --- | --- | --- |
| `POST /api/quotations`, seller and buyer | Exactly today's shape; `agencies` holds only the nearby ones | Rates add `dispatch: { days, transitDays } \| null`; agency rates add `level`; the seller's answer adds `savedOption` |
| Every answer with `orderAggregateSchema` | Today's shape, without the new key | Adds `deliveryTransitDays: number \| null` |
| Lists of orders | No change for anyone | No change |
| `GET` and `PUT /api/delivery-settings` | No change; every courier answers `enabled: true` | The same |

The new keys are optional in the schemas, so a new screen reads an answer of the previous version during the overlap. The header is `deliveryDispatchHeader` in `shared/contracts/delivery-dispatch.ts`, read by `readsDispatch` in `apps/core/src/shared/presentation/reads-dispatch.ts`. The checkout sends it too: a page opened before the deploy parses its quotation strictly. Loaders and actions of the web call the use cases directly and always act as a current client. `toOrderAggregateJson` takes `{ discounts, dispatch }` with both required, so a route that answers an order cannot forget the header.

### 8.2 Settings for current clients

| Route | Request | Answer |
| --- | --- | --- |
| `GET /api/delivery-settings/options` | — | `deliveryOptionsSchema`: `version`, `currency`, method switches, `zones` with options, `couriers` |
| `POST /api/delivery-settings/zones` | Zone fields and `expectedVersion` | 201, the whole new state |
| `PUT /api/delivery-settings/zones/:zoneId` | The same | 200, the whole new state |
| `POST /api/delivery-settings/zones/:zoneId/options` | Option fields and `expectedVersion` | 201, the whole new state |
| `PUT /api/delivery-settings/options/:optionId` | The same, without method | 200, the whole new state |

Errors use `deliveryOptionsApiErrorSchema`: 400 invalid body, 404 zone or option not found, also when it belongs to another company, 409 conflict with `currentVersion`, 422 with `field` and `reason`. A repeated save after a lost answer finds another version and answers 409; it is never applied twice.

### 8.3 Orders and checkout

- **`PUT /api/orders/:id/delivery`** accepts a union. Replacement: today's body plus optional `scheduledDispatchDate` (date or `null`). Amendment: `{ amendment, scheduledDispatchDate? }`. Only the day: `{ scheduledDispatchDate }`, also for an order without delivery; the answer keeps `delivery: null`. Today's body stays valid and means «unstated».
- **`POST /api/orders`** and **`PATCH /api/orders/:id/shipping`:** no change.
- **Refusals to an installed app** use codes it knows: `RATE_UNAVAILABLE` for an agency outside the rule.
- **Checkout** (web only): `checkoutDeliveryChangeSchema` `replace` adds optional `dispatchDay`; absent is `null`. `publicCheckoutSchema` adds `dispatch: { day, arrival } | null`, present only when there is an arrival date. The three `DISPATCH_DAY_*` codes answer 422, trigger a new quotation and have their own catalog text; after them no day is preselected.

### 8.4 Installed apps, isolated

`delivery-settings/application/delivery-zones.ts` and `presentation/installed-app-routes.ts` hold everything that exists only for them, each with a comment that says so and when it can go.

- **`GET /zones`:** each agency option answers `agencyIds` with every active agency of its courier, and `agencies` lists them. Days and transit time are not sent.
- **`PUT /zones`:** still replaces everything. For each option, the agencies sent are turned into a courier: none keeps the stored one, and is refused in a new option; one courier sets it; several are refused; an unknown agency is refused; turning on an option that ends without courier is refused. Refusals are `INVALID_DELIVERY_OPTION` with `field: "agencyIds"`, as today. Weekdays and transit time of existing options are kept; new ones have none. The name sent is saved.
- **Body limit:** 1 MB only for `PUT /api/delivery-settings/zones`, mounted before the general parser. Each agency option echoes some 470 ids, about 18 KB, and the general limit is 100 KB.
- **`/agency-catalog` and `/courier-catalog`:** no change.

## 9. Events and cross-feature integration

No new event or job. `order_delivery_changed` and `order_edited` are published as today. A change of only the day publishes none: it does not change stock or total.

| Consumer | Change |
| --- | --- |
| Assistants (`listCouriers`), courier files, labels, dispatch queue, filters | None: they read `CompanyCourier` or `scheduledDispatchDate` |
| Dashboard of Inicio, filter «Fecha de despacho» of Ventas | None in their code: they read the same column. Days chosen by buyers and set on the web now count there, and an order whose day is cleared leaves the count |
| `catalog/cart-composition.ts` (`getOfferedDelivery`) | None in its code; it receives the new coverage |
| `discounts/composition.ts` (`getZones`) | Uses a new read of only id, name and state of zones |

## 10. Mobile

| File | Change |
| --- | --- |
| `features/delivery-settings/application/delivery-settings.ts`, `infrastructure/delivery-settings-api.ts` | Read of options, save of one zone or option; the replacement of all zones goes |
| `features/delivery-settings/application/quotation.ts`, `infrastructure/quotation-api.ts` | Header, `savedOptionId`, `level`, `dispatch` |
| `features/delivery-settings/presentation/` | Reorganized screen, zone editor, option editor; `agency-picker.tsx` is deleted |
| `features/orders/infrastructure/order-api.ts` | Header on every request that answers an order; the three bodies of the delivery route |
| `features/orders/presentation/delivery-form/` (new) | One form used by the saved order and by Nueva venta: list of options, agencies with search, day, recipient |
| `features/orders/presentation/{order-delivery-screen,delivery-fields,new-order-screen,order-detail-delivery-card}.tsx` | Use that form; «Despacho» shows the arrival date |

No local SQLite migration: the queued sale already carries `scheduledDispatchDate` and its rate. Queue retries do not change. A queued sale whose agency stopped being nearby gets `RATE_UNAVAILABLE`, which the queue already treats as final and leaves for the seller to correct.

## 11. Transactions and concurrency

1. **Save of a zone or option:** company transaction; `FOR UPDATE` on `CompanyDeliverySettings`; version check; write; bump. Two administrators saving different options serialize, and the second gets the conflict. A company without settings row creates it as today, with `concurrent_creation` as the reason of the conflict.
2. **Delivery of an order:** company transaction; lock of the order; then the settings row `FOR SHARE` while the rate is resolved, as today. An option cannot change between the check of the day and the write of the order.
3. **Day and delivery:** one `UPDATE` with the guard `deliveryStatus = 'pending' AND NOT cancelled`. The day alone has the same guard. A shipped order refuses both.
4. **Checkout confirmed twice:** the second finds it confirmed and changes nothing, also with another day.
5. **App and web at once:** the web is refused by the revision. The app has no revision and the last write wins, as today; `amend` and `day` keep whatever delivery is saved when they take the lock.

## 12. Code organization

- **`shared/`:** `dispatch-days.ts`, `contracts/delivery-dispatch.ts`, changes in `delivery-coverage.ts` and `agency-search.ts` (accepts the quoted agency's shape too).
- **`delivery-settings`:** `domain/nearest-agencies.ts`; `application/delivery-options.ts`; `infrastructure/delivery-options-repository.ts`; `presentation/{options-routes,installed-app-routes}.ts`; `delivery-options-composition.ts`, apart from `composition.ts` so that its two tasks do not meet. `infrastructure/agency-catalog-repository.ts` reads active agencies by courier. Exposes `readOptionDispatch` and `dispatch` in the resolved rate.
- **`orders`:** `domain/delivery-dispatch.ts`. Edits in the files shared with «Sucursales» are limited to one field in the aggregate and its row mapping, one key in the JSON filter and the new lines of the composition.
- **Web texts:** `deliveryZones` and `deliverySettings`, `checkoutDelivery`, and `orderDelivery` leave `app/locales.ts` for one file each, as other features already have. Later tasks edit only their file.
- **Removed:** both `agency-picker` components, `syncCouriers`, `deliveryCoverage`, `eligibleCoverageAgencies`, the full replacement of zones from current clients.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `delivery_option_saved` | info | delivery-settings composition, after commit | `["companyId","userId","zoneId","optionId","method","courierId","changeKind","enabled","weekdayCount","transitDays","settingsVersion"]` |
| `delivery_zone_saved` | info | same | `["companyId","userId","zoneId","changeKind","enabled","settingsVersion"]` |
| `delivery_zones_saved_by_installed_app` | info | installed-app module | `["companyId","userId","optionCount","courierChangedCount","settingsVersion"]`. Tells when the module can be removed |
| `buyer_quotation_created` | info | existing | Adds `agencyLevels`, `dispatchRateCount`; `agencyRateInDepartmentCount` goes, because every agency rate is now in the department |
| `order_delivery_saved` | info | existing | Adds `changeKind` values `amended` and `day_changed`, `dispatchDayChange` (`set`, `moved`, `cleared`, `kept`, `none`) and `transitDays` |
| `order_edit_saved` | info | existing | Adds `dispatchDayChange` |
| `checkout_dispatch_day_refused` | info | orders composition | `["companyId","orderNumber","optionId","errorCode"]` |

Never logged: names, phones, addresses, prices, order link ids.

## 14. Tests

**Unit, shared and core**

- `test("Tuesday and Thursday on 24/12/2026 offer 29/12, 31/12, 05/01 and 07/01")`
- `test("at 23:30 in Lima tomorrow is still the next Lima day")`
- `test("arrival adds calendar days across the end of the year")`
- `test("a plan with weekdays and no transit time, or the reverse, is not valid")`
- `test("nearestAgencies returns only the district when it has agencies")`
- `test("nearestAgencies goes to the province, then to the department, and never mixes levels")`
- `test("an option whose courier has no agency in the department is not offered")`
- `test("a rate with an agency outside the nearest level is unavailable")`
- `test("a rate keeps its quoted transit time when the option changed it")`
- `test("agency coverage is the zone within the departments of the option's courier")`
- `test("a new agency option takes its courier's name and an edited one keeps its own")`
- `test("an option name taken by a home option of the zone is refused ignoring case")`
- `test("an option without courier cannot be turned on")`
- `test("a replacement that states no day keeps the saved day with the new transit time")`
- `test("a day with an arrival date is cleared by an option without days and a noted one stays")`
- `test("adding one of the option's days copies its transit time only when the order has none")`
- `test("a buyer's day is refused as required, unavailable or removed")`
- `test("changing only the day keeps the author, the price and the agency")`
- `test("moving the day through shipping keeps the stored transit time")`
- `test("a sale delivered or shipped on saving keeps no day")`
- `test("the delivery revision changes with the day and stays the same for an order without one")`
- `test("the day of an order without delivery is set, moved and cleared and the delivery stays undefined")`
- `test("an amendment of an order without delivery is refused")`
- `test("correcting a home address is remembered for the customer")`
- `test("an option whose company courier is off is still offered")`
- `test("a day without transit time is never in the buyer's view of the order")`
- `test("the checkout lists each agency once at the lowest price of the nearest level")`

**Core integration**

- `test("the migration converts production-like data")` in `delivery-options-migration.integration.test.ts`, on a database with the previous migrations and two companies: options of one courier, of two, of two with the courier's name already taken, without agencies, at home, turned off, free, without price paid at destination and with an extra fee paid at destination; a free delivery bound to a zone; orders with a free delivery and its `deliveryZoneId`, with an agency and with a day; quotations with rates of each option. It checks every column of every option before and after, unchanged orders and rates, the bumped version and that no row crosses companies
- `test("the migration run by a role without BYPASSRLS raises and changes nothing")`
- `test("a rate quoted before a split is accepted for the courier kept and refused for the other")`
- `test("a write of the previous version sets the option's courier")`: the exact statements of the deployed repository, as `core_app`
- `test("the previous version's read of an option without agencies does not fail")`
- `test("saving one option changes no other option or zone")`
- `test("repeating a save after a lost answer conflicts and creates nothing")`
- `test("another company's option is not found, quoted or read")`
- `test("without the header quotations and orders parse with the shapes of the released app")`: the strict schemas copied from `fd91cd8a9` into a fixture, never the current ones
- `test("an installed app saves a price and every option keeps its days")`
- `test("an installed app changes a courier through its agencies and a mix is refused")`
- `test("an installed app saves twenty agency options with every agency ticked")`: the body limit
- `test("an installed app assigns a delivery without a day and the saved day stays")`
- `test("the delivery and its day are saved together or not at all")`
- `test("the web edit and the app route save the day of an order without delivery")`
- `test("a day alone added to a delivery without transit time stores the copied one")`
- `test("every route that answers an order carries the transit time only with the header")`
- `test("a quotation returns the current days of a saved option that is turned off")`
- `test("a confirmation with a removed day saves nothing")`
- `test("a shipped or cancelled order refuses a new day in its delivery")`
- `test("the courier filter finds orders saved before and after the conversion")`

**Settings, web and app** (each title on both clients)

- `test("saving an option sends only that option and keeps the draft on a conflict")`
- `test("a lost answer offers a retry and blocks any other save")`
- `test("opening another editor with unsaved changes asks first")`
- `test("an option whose courier has no agencies says so and one without courier cannot be turned on")`
- `test("store pickup without a saved point turns on only when the point is saved")`
- `test("a method turned on without coverage shows its warning")`
- `test("each day button announces its full name and whether it is selected")`

**Delivery of an order, web and app** (each title on both clients)

- `test("the form keeps the district when the option changes")`
- `test("correcting only the recipient sends an amendment and quotes nothing")`
- `test("a delivery no longer offered is shown first at its agreed price and can be corrected")`
- `test("choosing another option shows its price and the new total before saving")`
- `test("the form announces the day that will be cleared and keeps a noted one")`
- `test("Sin día saves the delivery without a day")`
- `test("an order without delivery shows its day and clears it")`
- `test("store pickup is chosen without a district and a sale is saved with the delivery undefined")`
- `test("a sale delivered on saving hides the day")`

**Only on the web**

- `test("changing only the day of an order with a boleta asks for no confirmation")`

**Only in the app**

- `test("a sale queued before the update is sent with its day")`

**Web E2E,** by changing the existing specs of the area

- `test("an administrator adds a Shalom option and changes only its price")`
- `test("a buyer chooses a nearby agency and a day and the seller reads the arrival date")`
- `test("a seller moves an order from home delivery to an agency without choosing the district again")`

**Manual, pending:** the previous released APK against the new core (criteria 14 and 15, and a delivery change with a saved day); the updated app on the Android emulator; seven weekday buttons and the agency search at 360 px; a screen reader on the days.

## 15. Limits and checks during implementation

- **Out, with real risk:** the later release that drops `DeliveryOptionAgency`, its trigger and `CompanyCourier.enabled`. Until then the schema has a table nobody reads. It has no Todoist task; the founder decides.
- **Out, minor:** decoupling delivery zones and quotations from Peru; removing the installed-app module.
- **Check in T1:** that Prisma keeps `SMALLINT[]` with its default without drift; that the trigger's transition table works with `createMany`. **In T3:** the real number of agencies per courier in production, for the body limit.
- **Check in T4:** that no other writer of `Order.delivery` exists besides `saveDelivery` and the item edit, so none leaves an old transit time.
- **With «Sucursales»:** whichever merges second regenerates its migration's timestamp and resolves one-line conflicts in the shared files of §3. Neither needs the other's behavior.

## 16. Implementation plan

### Order and parallelism

`main` is already merged. The dashboard changed no file list, wave or dependency: its edits to `order-repository.ts` and `shared/contracts/orders.ts` are in the filters of the list, and in `app/locales.ts` in texts that T3 does not move.

```text
Wave 1   T1 foundation
Wave 2   T2 quotation engine    T3 settings core    T4 seller's writes    T5 settings in the app
Wave 3   T6 checkout            T7 settings on web  T8 order on the web   T9 order in the app
```

| Task | Needs | Written lines, tests included |
| --- | --- | --- |
| T1 | — | 1,410 |
| T2 | T1 | 1,290 |
| T3 | T1 | 1,170 |
| T4 | T1 | 1,250 |
| T5 | T1 | 1,200 |
| T6 | T2, T3, T4 | 1,130 |
| T7 | T2, T3, T5 | 1,370 |
| T8 | T2, T3, T4 | 1,200 |
| T9 | T2, T4 | 1,250 |

The figures are estimates from the size of the files each task rewrites; deleted lines are not counted. If a task passes 1,500 lines while it is being written, its worker tells the coordinator.

**9 tasks in 3 waves, at most 4 workers, and why not fewer.** The work is some 11,300 lines, so eight tasks of 1,500 would be the minimum with no regard for flows. Joining any two passes the limit. Three waves are the minimum: the screens need the rules, and the rules need the columns.

- After T1 the code that still stores agencies keeps working, because the trigger of §7 gives it the courier. That is what lets T2, T3 and T4 start together, and every existing test run between waves also tests the previous version on the new database.
- T5 is written in wave 2 against the contracts of T1. The routes it calls arrive with T3 in the same wave, so its check on the emulator is done when both are merged, before wave 3 ends.

**What T3 may use from T2's files while both run.** T3 calls `readDeliveryConfiguration(companyId, lockMode)` and reads only `courierId` and `dispatch` of an option, never `agencyIds`; it uses `parseDeliveryPrice` and `parseDeliveryExtraFee`, and imports the types of `application/delivery-zones.ts`. T2 keeps those names and signatures; its reads by district are new functions. T3 keeps `deliverySettingsRoutes` as the exported router, which mounts the moved installed-app routes, so T2's two `api-routes` test files, which mount it, need no change from T3.

**Files with one owner per wave**

| File | Wave 1 | Wave 2 | Wave 3 |
| --- | --- | --- | --- |
| `schema.prisma`, the migration | T1 | — | — |
| `shared/contracts/`, `shared/dispatch-days.ts`, `shared/agency-search.ts` | T1, complete | — | — |
| `shared/delivery-coverage.ts` | T1 adds `courierCoverage` | — | T7 removes `deliveryCoverage` and `eligibleCoverageAgencies`; `DeliveryCoverage` stays |
| `apps/core/src/app.ts` | — | T3 | — |
| `app/locales.ts` | — | T3 extracts the text files | — |
| Web text files | — | T3 | T6 `checkout-delivery-texts.ts`; T7 `delivery-settings-texts.ts`; T8 `order-delivery-texts.ts`, `order-saved-texts.ts` |
| App translations | — | T5 `delivery-settings` | T9 `orders` |
| `delivery-settings/composition.ts`, `index.ts` | T1 | T2 | — |
| `delivery-settings/presentation/api-routes.ts` | — | T3 | — |
| `delivery-settings/presentation/api-routes{,.integration}.test.ts` | — | T2 | — |
| `delivery-settings/presentation/options-routes{,.integration}.test.ts` (new) | — | T3 | — |
| `orders/composition.ts` | — | T4 | T6 |
| `orders/presentation/api-routes.integration.test.ts` | — | T2 | — |
| `apps/core/tests/e2e/` | — | T2 | T6, T7 and T8, each the specs it lists |

A task that finds a contract missing asks the coordinator; it does not edit it in parallel. In every task, each new text exists in Spanish and Portuguese, a literal text on screen blocks the merge, and controls come from the design system.

**Every task is `Review: own`.** Each one touches prices or totals, a data migration, or the contract between web, app and core.

In the lists below, `ds/` is `apps/core/src/features/delivery-settings/`, `orders/` is `apps/core/src/features/orders/`, `app/` is `apps/core/app/`, `m-ds/` is `apps/mobile/src/features/delivery-settings/` and `m-orders/` is `apps/mobile/src/features/orders/`. A test file next to a listed file belongs to the same task, unless the table above names another owner.

### T1. Foundation: what is stored and what is shared

**Scope:** the migration with its conversion and trigger; the production check script; courier and dispatch plan read into the option, next to the agencies it still has; `DeliveryRate.transitDays`; `dispatch` in the resolved rate and in `ResolvedDelivery`; `readOptionDispatch`; `deliveryTransitDays` read into the order and hidden from every answer; `shared/dispatch-days.ts`; every contract of §8 and the header; `courierCoverage` beside the old function and the read of couriers by department.
**Out of scope:** changing which agencies are offered; writing a transit time in an order; routes; screens.
**Acceptance criteria:**
1. An option at S/ 12.00 with «Embalaje» S/ 5.00 at destination keeps both; one with two couriers becomes two at the same price in the same zone; one without agencies is off (13).
2. Free deliveries, orders, rates and quotations are the same before and after.
3. A save made with today's code leaves the right courier and keeps the days of the option.
4. On 24/12/2026 Tuesday and Thursday give 29/12, 31/12, 05/01 and 07/01; at 23:30 in Lima, «tomorrow» is 25/12 (6).
5. Every answer to the web and to the app is today's.

**Tests:** in §14, those of days, arrival and plan; quoted transit time; new coverage; the four of the migration and the previous version.
**Files:**
- Modifies: `apps/core/prisma/schema.prisma`; `shared/{delivery-coverage,agency-search}.ts`; `shared/contracts/{delivery-settings,quotations,orders,order-checkout}.ts`; `ds/domain/{delivery-zone,quotation,selected-delivery-rate}.ts`; `ds/application/create-quotation.ts`; `ds/infrastructure/{delivery-zones,quotation,agency-catalog}-repository.ts`; `ds/{composition,index}.ts`; `orders/domain/order-state-machine.ts` (the field and `ResolvedDelivery`); `orders/application/resolve-delivery-selection.ts`; `orders/infrastructure/order-repository.ts` (reading); `orders/presentation/order-json.ts` (the hidden key); the order literals of the tests that stop compiling.
- Creates: the migration and `ds/infrastructure/delivery-options-migration.integration.test.ts`; `apps/core/scripts/check-delivery-conversion.sql`; `shared/dispatch-days.ts`; `shared/contracts/delivery-dispatch.ts`; `apps/core/src/shared/presentation/reads-dispatch.ts`; `ds/infrastructure/option-dispatch-repository.ts`.
- Pattern: `warehouse-migration.integration.test.ts`, `reads-discounts.ts`.

**Review:** own — migration of existing data, prices, contract with installed apps.
**Depends on:** nothing.

**Implementation notes** (performance, from the design review):
- **Lock on `Order`:** its new column goes in its own short first transaction, with `lock_timeout` and `ADD COLUMN IF NOT EXISTS`, committed before waiting for `CompanyDeliverySettings`. In the same transaction as the conversion, every read and write of orders would wait until the conversion ends. The recovery commands in the header cover a failure after that first commit.
- **Conversion:** set-based statements, not one per option, so the settings lock is short. The checks, the one of `Order` included, are validated in the last transaction.
- **No new index on `DeliveryAgency`:** the catalog has 470 rows and the index on `courierId` is enough.
- **Couriers by department:** distinct courier and department pairs in one query, never the agency rows.
- **`readOptionDispatch`:** one read of the option by company and id, without the configuration or the agencies.

### T2. Quote and resolve by courier

**Scope:** `agencyIds` leaves the option; `nearestAgencies` in quotation, resolution and coverage; `level`, `dispatch` and `savedOption` in quotations, only with the header; the conversion of what installed apps read and save; `syncCouriers` removed and `CompanyCourier.enabled` ignored.
**Out of scope:** routes of settings; orders; any screen.
**Acceptance criteria:**
1. Surquillo quotes 2 agencies at level `district`; San Isidro, only those of the province, at level `province` (1, 2). An agency in Arequipa for Surquillo is `RATE_UNAVAILABLE` (3).
2. An option whose courier has no agency in the department is not quoted, and the coverage of checkout and cart agrees.
3. The released app's schemas parse zones and quotations; its save keeps the days of every option (14); agencies of another courier change the courier.
4. A rate quoted before a split is accepted for the courier kept and refused for the other.
5. An option of another company is not quoted nor returned as `savedOption` (17).
6. An option is quoted even if the previous version had turned its company courier off.

**Tests:** those of proximity, unavailable rates and coverage in the engine; split rate, header on quotations, saved option, ignored company courier, isolation of quotations, and the two of an installed app's save.
**Files:**
- Modifies: `ds/domain/{delivery-zone,delivery-settings,quotation,selected-delivery-rate,quotation-metrics,delivery-agency}.ts`; `ds/application/{delivery-zones,create-quotation,resolve-selected-delivery-rate,get-checkout-delivery-options}.ts`; `ds/infrastructure/{delivery-zones,delivery-settings,quotation,agency-catalog}-repository.ts`; `ds/presentation/{quotation-routes,zones-response,settings-response}.ts`; `ds/{composition,index}.ts`. Tests whose agencies stop being offered: `ds/infrastructure/{delivery-storage,company-couriers}.integration.test.ts`, `ds/presentation/api-routes{,.integration}.test.ts`, `orders/application/resolve-shipping-cost{,.integration}.test.ts`, `orders/presentation/api-routes.integration.test.ts`, and in `tests/e2e/` `agency-delivery`, `checkout`, `checkout-location-a11y`, `delivery-settings`, `mobile-order-creation` and `store-appearance-buyer`.
- Creates: `ds/domain/nearest-agencies.ts`.
- Deletes: `ds/domain/couriers.test.ts`.
- Pattern: `ds/domain/quotation.ts`.

**Review:** own — prices, isolation, contract with installed apps.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **Agencies for a district:** `createQuotation` and `resolveSelectedDeliveryRate` read, in one query for all couriers, only the agencies of the enabled options' couriers whose `districtCode` starts with the destination's department. The rule never needs another department. At most 152 rows today instead of 470, read while the settings row is locked.
- **Coverage without agency rows:** `getOfferedDelivery` and `getCheckoutDeliveryOptions` use the read of couriers by department of T1. The cart and the checkout load do not need names or addresses.
- **`GET /zones` for installed apps:** one agency read shared by every option, grouped by courier in memory; no query per option.

### T3. Save one zone or one option: core, and the web pieces shared by two screens

**Scope:** `readDeliveryOptions`, `saveDeliveryZone`, `saveDeliveryOption` and their routes; the routes of installed apps moved to their file and their body limit; the discount page reading only id, name and state of zones; the extraction of the web's text files; the day field and the agency list with search, which T6 and T8 use at the same time.
**Out of scope:** pages; the quotation.
**Acceptance criteria:**
1. Changing Shalom from S/ 12.00 to S/ 14.00 writes only that option (4).
2. Olva is not `selectable` and choosing it is refused (5); a new Shalom option is named by core (1).
3. A save repeated after a lost answer is a conflict and the option exists once (18).
4. A seller without `settings.manage` gets 403, and another company's zone or option 404 (17).
5. An installed app saves twenty agency options with every agency ticked.
6. An agency chosen in the list stays chosen while the search hides it.

**Tests:** those of names, courier and turning on; one option only, repeated save, another company's option, body limit; component tests of both shared pieces.
**Files:**
- Modifies: `apps/core/src/app.ts` (mounts `options-routes.ts`, body limit), `ds/presentation/api-routes.ts` (mounts `installed-app-routes.ts`), `apps/core/src/features/discounts/composition.ts`, `app/locales.ts`.
- Creates: `ds/presentation/options-routes{,.integration}.test.ts`, with every route test of this task, the body limit of installed apps included; `ds/domain/delivery-option-edit.ts`, `ds/application/delivery-options.ts`, `ds/infrastructure/delivery-options-repository.ts`, `ds/delivery-options-composition.ts`, `ds/presentation/{options-routes,installed-app-routes}.ts`, `ds/presentation/delivery-settings-texts.ts`, `app/checkout-delivery-texts.ts`, `orders/presentation/order-delivery-texts.ts`, `app/components/{dispatch-day-field,agency-list}.tsx`.
- Pattern: today's `ds/application/delivery-zones.ts`, `discounts/reads-composition.ts`, `orders/presentation/order-saved-texts.ts`.

**Review:** own — prices, version conflicts, permissions.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **Writes:** `saveDeliveryOption` writes one option row. `saveDeliveryZone` writes the zone and its places with one `createMany` per level. Neither goes through `writeDeliveryZones`, which loops over every zone and option.
- **Reads:** `findCourier` reads one courier by id. `selectable` and `departmentCodes` come from the grouped read of T1, never from the agency rows.
- **Discounts:** its read of zones asks only for id, name and state, without agencies or couriers; the discount page needs nothing else.

### T4. The seller's writes: day and transit time of an order

**Scope:** `delivery-dispatch.ts` with the seller's rules; `setOrderDelivery`, `editOrder` and creation; the write of the day alone, with and without a delivery; the delivery route with its three bodies; the revision; the header in every answer with an order.
**Out of scope:** the buyer's confirmation; screens.
**Acceptance criteria:**
1. Moving the day of an order to 05/01 with 2 days of transit keeps price, agency and «Elegida por el comprador» (8).
2. An amendment keeps an agency outside the rule and quotes nothing (12); a corrected home address is remembered for the customer.
3. An option without days clears a day with arrival and keeps a noted one (20, 21). Today's body of the app keeps the saved day (15, 20).
4. An order without delivery gets, moves and clears its day, from the web's edit and from the app's route, and still has no delivery.
5. A sale delivered on saving has no day (25). A shipped, delivered or cancelled order refuses the change (16).
6. With the header, the aggregate, payments, items, review, undo, cancellation and delivery answers carry the transit time; without it, none does.

**Tests:** those of the day in an order, the day alone, the remembered address, the revision and the sale delivered on saving; header on orders, installed app's assignment, atomic save, locks and courier filter.
**Files:**
- Modifies: `orders/domain/{order-state-machine,order-edit,order-revisions}.ts`; `orders/application/{set-delivery,edit-order,create-complete-order,register-immediate-sale}.ts`; `orders/infrastructure/order-repository.ts` (writing); `orders/{composition,index}.ts`; `orders/presentation/{order-json,order-delivery-routes,order-items-routes,order-review-routes,message-undo-routes,api-routes,order-edit-schemas}.ts`; `app/routes/order-detail.tsx` (loader and actions).
- Creates: `orders/domain/delivery-dispatch.ts`, `orders/presentation/order-delivery-routes.integration.test.ts`.
- Pattern: `amendDelivery` in `order-edit.ts`, `application/update-order-shipping.ts`.

**Review:** own — totals, transactions, contract with the app.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **Amendments and day alone:** they do not read or lock the settings, except when a day is added to a delivery without transit time, so correcting a phone never waits for a settings save.

### T5. Set up zones and options in the app

**Scope:** the settings screen of the app with its zone and option editors over the contract of §8.2; the pickup point with **Guardar**; the app's agency picker removed.
**Out of scope:** the label sender; `m-orders/`; the quotation.
**Acceptance criteria:**
1. Changing one price sends one option and the rest stays (4). Olva is not offered (5).
2. Seven day buttons of at least 44 pt, announced by full name and state, in two rows at 360 px.
3. A conflict keeps the draft. A lost answer offers **Reintentar** and nothing else can be saved.
4. Leaving with unsaved changes asks first.
5. An option whose courier has no agencies says «Sin agencias disponibles», and one without courier asks «Elige un courier.» before turning on.
6. Turning on store pickup without a saved point opens its fields and turns on only when they are saved. A method turned on without coverage shows today's warning.

**Tests:** the app tests of settings in §14.
**Files:**
- Modifies: `m-ds/{composition,index}.ts`, `m-ds/application/delivery-settings.ts`, `m-ds/infrastructure/delivery-settings-api.ts`, `m-ds/presentation/{delivery-settings-screen,delivery-zones-section}.tsx`, `m-ds/presentation/{use-instant-delivery-settings,translations}.ts`.
- Creates: `m-ds/presentation/{delivery-zone-editor,delivery-option-editor}.tsx`.
- Deletes: `m-ds/presentation/agency-picker.tsx`.
- Pattern: `m-ds/presentation/delivery-zones-section.tsx`.

**Review:** own — first app client of the new contract, prices, conflicts and lost answers.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **Saves:** the answer already carries the whole new state, so the screen does not read the options again.

### T6. The buyer chooses a day

**Scope:** `buyerDispatch` and `confirmCheckoutDelivery`; the checkout with nearby agencies, search, days, arrival and the three refusals; the day in the confirmed order and in a kept delivery.
**Out of scope:** the seller's writes and screens.
**Acceptance criteria:**
1. A buyer confirms 31/12 with 2 days: the order keeps 31/12 and 2, also after the option changes to 5 (7).
2. A day just removed, days just added and every day removed are refused, each with its text; buyer, agency and address stay (9, 26).
3. San Isidro shows the notice, the 137 agencies and the search (2).
4. A store without days sees today's checkout and totals (10).
5. A day noted by the seller without arrival is never sent to the buyer.

**Tests:** those of the buyer's day, the nearest level in the list, the removed day and the noted day; component tests of the checkout; the E2E test of the buyer.
**Files:**
- Modifies: `orders/domain/{delivery-dispatch,checkout}.ts`, `orders/application/checkout.ts`, `orders/composition.ts`, `app/routes/checkout.tsx`, `app/checkout-agency-choices.ts`, `ds/infrastructure/quotation-api.ts`, `app/components/{checkout-delivery-fields,checkout-agency-destination,checkout-state-view,checkout-sections}.tsx`, `app/checkout-delivery-texts.ts`, `tests/e2e/{checkout,checkout-location-a11y,store-appearance-buyer}.spec.ts`.
- Creates: nothing besides tests.
- Pattern: `orders/application/checkout.ts`.

**Review:** own — the total the buyer accepts and the buyer's access.
**Depends on:** T2, T3, T4.

**Implementation notes** (performance, from the design review):
- **Agency list:** up to 137 rows for the province of Lima. The search filters in memory, without a request per letter.

### T7. Set up zones and options on the web

**Scope:** the page Configuración → Entregas with its zone and option editors, states and unsaved-changes notice; the pickup point with **Guardar**; the web's agency picker removed; `deliveryCoverage` and `eligibleCoverageAgencies` removed, keeping the type `DeliveryCoverage` that T6's `checkout.tsx` imports.
**Out of scope:** core; the app; checkout and orders.
**Acceptance criteria:**
1. Changing Shalom from S/ 12.00 to S/ 14.00 changes only that row, without opening the zone (4). Olva is not in the list (5).
2. A conflict keeps the draft and refreshes the rest. A lost answer offers **Reintentar** and nothing else can be saved. A second editor asks before discarding.
3. An option whose courier has no agencies says «Sin agencias disponibles», and one without courier asks «Elige un courier.» before turning on.
4. Turning on store pickup without a saved point opens its fields and turns on only when they are saved.
5. A method turned on without coverage shows today's warning, and its link reads **Ir a zonas y envíos**.
6. At 360 px the seven day buttons fit in two rows.

**Tests:** the web tests of settings in §14 and the E2E test of settings.
**Files:**
- Modifies: `app/routes/delivery-settings.tsx`, `app/components/{delivery-zones-section,dispatch-sender-card}.tsx`, `app/components/use-instant-delivery-settings.ts`, `ds/presentation/delivery-settings-texts.ts`, `shared/delivery-coverage.ts` and its test, `tests/e2e/{delivery-settings,agency-delivery}.spec.ts`.
- Creates: `app/components/{delivery-zone-editor,delivery-option-editor}.tsx`.
- Deletes: `app/components/agency-picker.tsx` and its two tests.
- Pattern: `app/components/delivery-zones-section.tsx`.

**Review:** own — prices and version conflicts.
**Depends on:** T2, T3, and T5, because with T2 they are the other callers of the coverage functions T7 removes.

### T8. Delivery of an order on the web

**Scope:** the delivery form of a saved order and of Nueva venta: one list of options, saved delivery first when it is no longer offered, agencies with search, day, recipient, notices before saving; the header on every web request that answers an order or a seller's quotation; the «Despacho» row.
**Out of scope:** core, where a defect of T4 goes back to the coordinator; checkout.
**Acceptance criteria:**
1. Opening a saved delivery lists every option with the district filled; moving from «Motorizado» to «Shalom» keeps it (11).
2. A turned-off option at S/ 12.00 is first and selected; correcting the phone sends an amendment and keeps price and agency (12, 23). Choosing another shows its price and the new total before saving (24).
3. The seller reads that the day will be cleared before saving (20). A noted day stays (21). **Sin día** saves without one (22).
4. Changing only the day of an order with a boleta asks for no confirmation.
5. Store pickup is chosen without a district, and a sale is saved with the delivery undefined (19). Reopened with a day and no delivery, the form shows that day and **Sin día** clears it.
6. A sale marked as delivered hides the day (25).

**Tests:** the web tests of the order form in §14 and the E2E test of the seller.
**Files:**
- Modifies: `orders/presentation/{order-delivery-card,rated-delivery-form,saved-delivery-card,order-view,order-view-saved}.tsx`, `orders/presentation/{order-view-state,save-changes-outcome,new-sale-outcome,discounts-client,quotation.fixture,order-1042.fixture}.ts`, `app/routes/{order-detail,order-new}.tsx` (the screens), `orders/presentation/{order-delivery-texts,order-saved-texts}.ts`, `tests/e2e/{rated-order-delivery-action,rated-order-creation-action,orders,store-delivery}.spec.ts`.
- Creates: nothing besides tests.
- Pattern: `orders/presentation/rated-delivery-form.tsx`.

**Review:** own — the price and total the seller reads before saving, and whether a change is an amendment or a new price.
**Depends on:** T2, T3, T4.

**Implementation notes** (performance, from the design review):
- **Quotations:** one request per district. Changing option, agency, day or recipient reuses it; opening a saved delivery makes one, with `savedOptionId`.

New arithmetic with cents uses `centsOf` of `src/shared/domain/cents.ts` instead of another local copy.

### T9. Delivery of an order in the app

**Scope:** the shared delivery form in the saved order and in Nueva venta; the header; amendments and day alone; the «Despacho» row with its arrival date, the same value as the form's day in a new sale.
**Out of scope:** the settings screens; the local database.
**Acceptance criteria:**
1. The app shows 31/12 and 02/01 of an order confirmed by the buyer (7), also after a review or an undo.
2. Correcting only the recipient keeps an agency outside the rule and its price (12), also for a delivery no longer offered (23). Choosing another shows its price and the new total before saving (24).
3. Changing to an option without days, or to store pickup, announces and clears the day (20). A noted day stays until **Sin día** (21), and choosing **Sin día** with Shalom saves without one (22).
4. Store pickup is chosen without a district, and a sale is saved with the delivery undefined (19). An order with a day and no delivery shows that day and **Sin día** clears it.
5. A sale delivered on saving hides the day and saves none (25). A sale queued before the update is sent.
6. The day picker of the order detail still takes any date.

**Tests:** the app tests of the order form in §14; the existing suites of the queue stay unchanged.
**Files:**
- Modifies: `m-ds/application/quotation.ts`, `m-ds/infrastructure/quotation-api.ts`, `m-orders/infrastructure/order-api.ts`, `m-orders/application/order-operations.ts`, `m-orders/domain/order-draft.ts`, `m-orders/presentation/{order-delivery-screen,delivery-fields,order-delivery-parts,new-order-screen,order-detail-delivery-card,order-detail-screen}.tsx`, `m-orders/presentation/{order-delivery-form,translations,order-detail-translations}.ts`.
- Creates: `m-orders/presentation/delivery-form/{delivery-form,delivery-option-list,agency-list,dispatch-day-field}.tsx`.
- Pattern: `m-orders/presentation/order-delivery-screen.tsx`.

**Review:** own — contract with core, totals, and the day saved with the delivery.
**Depends on:** T2, T4.

**Implementation notes** (performance, from the design review):
- **Quotations:** one request per district, reused when option, agency, day or recipient changes.
- **Agency list:** virtualized (`FlatList` or the list the app already uses), not a `map` inside a `ScrollView`: a province can have 137 rows and a department 152.

### Final verification

- `scripts/ci.sh` on the integration branch and the 26 acceptance criteria of the product.
- The manual checks of §14, the previous APK first.
- The production check script, with its result in the pull request together with the S/ 8.00 and S/ 12.00 effect.
- Permanent documents: `delivery.md`, `checkout.md`, `order-view.md`, `orders.md`, `dispatch-preparation.md` and `dashboard.md`, whose limit «set only in the mobile app, […] the web neither shows nor changes the date» stops being true; both drafts are deleted.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request. The design raised no question for the founder; its one product question, two active options of the same courier, is answered in the [product definition](entregas-configurar-envios-sin-elegir-ag.md#questions-decided-by-the-review-gate). These points were raised and settled during the review.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Can the day be set, moved or cleared in an order whose delivery is undefined? | Yes, on web and app. It is saved alone, without arrival date, and the delivery stays undefined | Raised by the reviewer as a blocker of round 1; proposed by the design and approved in round 2 | The state is reachable: the app can note a day in such an order, and the form offers **Sin día** | Sending it through `saveDelivery`, which fails without a delivery |
| How is the work split? | 9 tasks in 3 waves, at most 4 workers | Reviewer required the split, round 1; approved in round 2 | Two tasks passed 1,500 lines and carried the migration, the money and the buyer's access | 6 tasks in 3 waves |
| Which tasks have their own review? | All | Reviewer, blocker of round 1 | Each touches prices or totals, data, or the contract between applications | Leaving T4 and T5 of the first plan to the final review |
| Does the revision of every order change at the deploy? | Only that of orders with a day already noted | Reviewer, suggestion of round 1 | Follows the precedent of items and billing | Digesting the empty day too, which would refuse every web edit open at that moment |
| Is `CompanyCourier.enabled` still read? | No, only by the previous version | Reviewer, suggestion of round 1 | A save by the previous version could silently hide an option | Reading it until the later release |
| Who owns the `api-routes` tests in wave 2? | T2. T3 writes its tests in new files | Raised by the reviewer in round 2; the owner, by the design | T2 changes the behavior they check; T3 only moves routes behind the same router | T3 as owner; both editing them |
| Who writes the transit time when only the day changes? | `saveDispatchSchedule`, whose change type carries both values | Reviewer, suggestion of round 2 | Otherwise the copied transit time is lost and the order has no arrival date | A second write only for the transit time |
| Who removes the old coverage functions? | T7, keeping the type `DeliveryCoverage` in its file | Raised by the reviewer in round 2; settled by the design | T7 is the last caller, and T6 imports that type in the same wave | Removing them in wave 2, or moving the type |

## 18. Deferred items

- **With real risk:** the later release that drops `DeliveryOptionAgency`, its trigger and `CompanyCourier.enabled` (§7, §15). It has no Todoist task; one is created only if the founder asks.
- **Without it:** decoupling delivery zones and quotations from Peru; removing the installed-app module when `delivery_zones_saved_by_installed_app` stops appearing.

## 19. Decided unless objected

The review gate had no objections.

- The day of an order whose delivery is still undefined can be set, moved and cleared from the delivery form, on web and app. It has no arrival date until a delivery with days is chosen.
- An option of several couriers leaves its id, and so its quotations in flight, to the courier with most chosen agencies.
- The table of chosen agencies stays in the database, unread, until a later release, so the version being replaced keeps working during the deploy and a rollback is possible.
- The company's courier rows stay only as the identity that saved orders and the courier filter use.
- The transit time of an order is a column of its own, not part of its delivery.
- An installed app is recognized by a missing header in what it reads, and by not stating a day in what it writes.
- A web edit over a day that somebody changed meanwhile is refused and reloaded. In the app the last save wins, as today. At the deploy, an edit open on an order that already had a day is refused once.
- A seller's day is only checked to be a real date; only the buyer's must be one of those offered.
- An installed app may send up to 1 MB when saving zones, because it returns every agency of each courier.
- A production count of converted options is taken before merging; it is read-only.
