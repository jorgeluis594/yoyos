# Delivery options by courier, with dispatch days: technical design

**Status:** draft without open questions, pending the review gate. Based on [the product definition](entregas-configurar-envios-sin-elegir-ag.md), which wins on behavior. Base: `origin/main` at `fd91cd8a9`.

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
| `CompanyCourier` | Kept only as the company's stable identity of a courier: its id is what order snapshots store and what the courier filter of Ventas uses. Created when an option first uses the courier; never disabled nor derived again. `syncCouriers` is removed |
| Transit time in an order | A nullable column of `Order`, outside the `delivery` JSON. That JSON is parsed strictly by the deployed core and by installed apps, so a new key there would make the order unreadable for both |
| Who computes the days | Core. A quotation carries the days offered, as dates. Clients only add the transit time to a day, with a shared pure function |
| Weekdays | ISO numbers, 1 Monday to 7 Sunday, sorted and unique |
| Telling clients apart, answers | Header `x-delivery-dispatch: 1`, the pattern of `x-order-discounts`. Without it, quotations and orders have exactly today's shape. The web and the updated app always send it on those requests |
| Telling clients apart, writes | By the content of the request, never by the header: a delivery that does not state a day comes from an installed app and leaves the saved day |
| Settings for current clients | New routes per zone and per option and a new read. Today's `GET` and `PUT /zones`, `/agency-catalog` and `/courier-catalog` stay only for installed apps, in one module named for it |
| Saving a day | In the same `UPDATE` as the delivery. A change of only the day writes the day and, when it applies, the transit time |
| Concurrent edits on the web | The delivery revision covers the day and the transit time, so an edit made over a day changed elsewhere is refused as `ORDER_CHANGED` |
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
- `dispatchAfterDayChange(order, offered, day)`: the day changes; the transit time stays, and when the order has none and `day` is one of `offered.days`, the offered one is copied.
- `buyerDispatch(order, offered, day)`: with `offered`, `day` must be one of its days, otherwise `DISPATCH_DAY_REQUIRED` (none sent) or `DISPATCH_DAY_UNAVAILABLE`. Without `offered`, a sent day is `DISPATCH_DAY_REMOVED`, and the saved day is cleared if it had an arrival date and kept if not.

`clearsDispatchDay(order, offered)` lives in `shared/dispatch-days.ts`, so the notice of the web and of the app, and the checkout's rule, are the same. A seller's day is only validated as a date, because the seller may note any.

### 5.5 `setOrderDelivery` (orders), changed: the app's route

- **Input:** `change` is one of `{ kind: "replace", selection, expectedPrice }`, `{ kind: "amend", amendment }` or `{ kind: "day" }`, plus `dispatch: DispatchRequest`. `day` requires a stated one.
- **Flow:** lock the order; `canSetDelivery`; `replace` follows today's steps and then `dispatchAfterReplacement`; `amend` uses the existing `amendDelivery`; `day` leaves the delivery and its author. `amend` and `day` resolve no rate and settle no free delivery. The result is one `saveDelivery`.
- An amendment for another method than the saved one is `INVALID_ORDER`, as in `editOrder`.

### 5.6 `editOrder` (orders), changed: the web

- `delivery` is `{ base, change?, dispatch? }`, with at least one of the last two. A `replace` without `dispatch` is «unstated»; the screen of T4 always states it. Same domain functions as 5.5.
- `isDeliveryApplied` also compares the day, so returning to what was saved is no change.
- `orderRevisions().delivery` digests delivery, day and transit time.

### 5.7 `confirmCheckoutDelivery` (orders), changed

`replace` adds `dispatchDay: DispatchDate | null`. After resolving the rate it applies `buyerDispatch`, with the `now` the use case already receives. A store pickup has no `offered`. `keep` changes neither day nor transit time. The three new errors save nothing.

### 5.8 Creation (orders), changed

`createCompleteOrder` and `registerImmediateSale` drop the day of a sale that is delivered or shipped on saving, before creating the order. Otherwise the order is created with the day of the request and the delivery step runs with `unstated`, so the transit time of the rate is copied next to it. The request does not change, neither does the app's local queue.

`updateOrderShipping` does not change: the arrival date follows the day because it is never stored.

## 6. Domain and typing

| Type or function | Where | Why it exists |
| --- | --- | --- |
| `DispatchWeekday` (1 to 7), `TransitDays` (0 to 7, 10, 15), `DispatchPlan = { weekdays: NonEmpty<DispatchWeekday>; transitDays }` with `parseDispatchPlan` | `shared/dispatch-days.ts` | Days and transit time are present together or absent together; the union with `null` makes the mixed state impossible |
| `OfferedDispatch = { days: NonEmpty<DispatchDate>; transitDays }` | `shared/dispatch-days.ts` | What a plan offers on a date: what quotations carry and orders receive |
| `offeredDispatchDays(plan, today)`, `arrivalDate(day, transitDays)`, `clearsDispatchDay` | `shared/dispatch-days.ts` | Pure calendar arithmetic. `today` comes from `limaCalendarDay` in `shared/orders-date.ts` |
| `AgencyDeliveryOption.courierId: CourierCatalogId \| null` | `domain/delivery-zone.ts` | Replaces `agencyIds` |
| `AgencyLevel = "district" \| "province" \| "department"`, `nearestAgencies(agencies, districtCode)` | `domain/nearest-agencies.ts` | The proximity rule. Returns the level and a non-empty list, or `null` |
| `DeliveryConfiguration.agencies` | `domain/quotation.ts` | Now the active agencies of the couriers in use |
| `ResolvedDelivery.dispatch: OfferedDispatch \| null` | `orders/domain/order-state-machine.ts` | How the option's days reach the order |
| `OrderAggregate.deliveryTransitDays: TransitDays \| null` | same | The agreed transit time |

`deliveryCoverage` takes `couriers: { id, departmentCodes }[]` and options with `courierId`; `eligibleCoverageAgencies` is removed. The checkout's `agencyChoices` stops computing proximity: it takes the nearest `level` among the agency rates, then keeps each agency once at the lowest price with today's tie-break.

A stored agency option without courier is valid data: it parses, is not offered and does not fail the rest of the configuration.

## 7. Persistence

One migration, `add_delivery_option_courier_and_dispatch`, generated with `prisma migrate dev --create-only` and completed by hand with the checks, the conversion and the trigger.

| Table | Change |
| --- | --- |
| `DeliveryOption` | `courierId UUID NULL` with a foreign key to `Courier` (`RESTRICT`); `dispatchWeekdays SMALLINT[] NOT NULL DEFAULT '{}'`; `transitDays SMALLINT NULL` |
| `DeliveryRate` | `transitDays SMALLINT NULL` |
| `Order` | `deliveryTransitDays SMALLINT NULL` |

**Checks,** `NOT VALID` and validated in a second transaction: a home option has no courier; `dispatchWeekdays` is within 1 to 7 and is empty exactly when `transitDays` is null; the three transit columns are in 0 to 7, 10 or 15. All hold for rows the previous version writes, because of the defaults. No check requires a courier on an enabled agency option: the previous version inserts the option before its agencies. That one belongs to the later release.

**Conversion,** in the first transaction, with `lock_timeout` 5 s, raising if the role does not bypass row-level security, as `add_main_warehouse` does:

1. Add the column of `Order` first, then lock `CompanyDeliverySettings` in `EXCLUSIVE` mode, then alter the other tables. A delivery save locks the order and then the settings, and a quotation locks the settings and then writes rates, so this order cannot deadlock with either. Quotations and saves wait the moment the conversion lasts.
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
| It confirms an order for an option that already has days | The order has no day or transit time; the seller sets it |
| It changes the delivery of an order with transit time | The old transit time stays until the next edit. It needs a store that configured days and sold within those minutes |
| The current version reads an option the previous one just created | It has its courier |

A rollback to the previous image works without undoing the migration: it uses the relation table, but does not offer options created since.

**Later release:** drop `DeliveryOptionAgency`, the trigger and `CompanyCourier.enabled`, and add the check that an enabled agency option has a courier. The model stays in `schema.prisma` until then with a comment that says so, because removing it would make Prisma drop the table now.

### Applying it to production

1. Run `scripts/check-delivery-conversion.sql`, read-only, on production before merging. It counts options by number of couriers, options without agencies and active options of one courier that share places. The coordinator puts the result in the pull request; it answers which stores see the effect of the product's decided question.
2. Take the usual database backup before deploying.
3. A failure in the first transaction leaves nothing applied; the header of the migration has the recovery commands, as `add_discounts` does. The previous version keeps serving because the new `web` does not start.

## 8. Contracts between applications

### 8.1 Which client gets which shape

| Request | Without the header (installed app) | With `x-delivery-dispatch: 1` |
| --- | --- | --- |
| `POST /api/quotations`, seller and buyer | Exactly today's shape; `agencies` holds only the nearby ones | Rates add `dispatch: { days, transitDays } \| null`; agency rates add `level`; the seller's answer adds `savedOption` |
| Every answer with `orderAggregateSchema` | Today's shape, without the new key | Adds `deliveryTransitDays: number \| null` |
| Lists of orders | No change for anyone | No change |
| `GET` and `PUT /api/delivery-settings` | No change; every courier answers `enabled: true` | The same |

The new keys are optional in the schemas, so a new screen reads an answer of the previous version during the overlap. The header is `deliveryDispatchHeader` in `shared/contracts/delivery-dispatch.ts`, read by `readsDispatch` in `apps/core/src/shared/presentation/reads-dispatch.ts`. The checkout sends it too: a page opened before the deploy parses its quotation strictly. Loaders and actions of the web call the use cases directly and always act as a current client.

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

- **`PUT /api/orders/:id/delivery`** accepts a union. Replacement: today's body plus optional `scheduledDispatchDate` (date or `null`). Amendment: `{ amendment, scheduledDispatchDate? }`. Only the day: `{ scheduledDispatchDate }`. Today's body stays valid and means «unstated».
- **`POST /api/orders`** and **`PATCH /api/orders/:id/shipping`:** no change.
- **Refusals to an installed app** use codes it knows: `RATE_UNAVAILABLE` for an agency outside the rule.
- **Checkout** (web only): `checkoutDeliveryChangeSchema` `replace` adds optional `dispatchDay`; absent is `null`. `publicCheckoutSchema` adds `dispatch: { day, arrival } | null`, present only when there is an arrival date. The three `DISPATCH_DAY_*` codes answer 422, trigger a new quotation and have their own catalog text; after them no day is preselected.

### 8.4 Installed apps, isolated

`delivery-settings/application/installed-app-zones.ts` and `presentation/installed-app-routes.ts` hold everything that exists only for them, with a comment that says when it can go.

- **`GET /zones`:** each agency option answers `agencyIds` with every active agency of its courier, and `agencies` lists them. Days and transit time are not sent.
- **`PUT /zones`:** still replaces everything. For each option, the agencies sent are turned into a courier: none keeps the stored one, and is refused in a new option; one courier sets it; several are refused; an unknown agency is refused; turning on an option that ends without courier is refused. Refusals are `INVALID_DELIVERY_OPTION` with `field: "agencyIds"`, as today. Weekdays and transit time of existing options are kept; new ones have none. The name sent is saved.
- **Body limit:** 1 MB only for `PUT /api/delivery-settings/zones`, mounted before the general parser. Each agency option echoes some 470 ids, about 18 KB, and the general limit is 100 KB.
- **`/agency-catalog` and `/courier-catalog`:** no change.

## 9. Events and cross-feature integration

No new event or job. `order_delivery_changed` and `order_edited` are published as today. A change of only the day publishes none: it does not change stock or total.

| Consumer | Change |
| --- | --- |
| Assistants (`listCouriers`), courier files, labels, dispatch queue, filters | None: they read `CompanyCourier` or `scheduledDispatchDate` |
| `catalog/cart-composition.ts` (`getOfferedDelivery`) | None in its code; it receives the new coverage |
| `discounts/composition.ts` (`getZones`) | Reads zones through `readDeliveryOptions`; it only uses id and name |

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
3. **Day and delivery:** one `UPDATE` with the guard `deliveryStatus = 'pending' AND NOT cancelled`. A shipped order refuses both.
4. **Checkout confirmed twice:** the second finds it confirmed and changes nothing, also with another day.
5. **App and web at once:** the web is refused by the revision. The app has no revision and the last write wins, as today; `amend` and `day` keep whatever delivery is saved when they take the lock.

## 12. Code organization

- **`shared/`:** `dispatch-days.ts`, `contracts/delivery-dispatch.ts`, changes in `delivery-coverage.ts` and `agency-search.ts` (accepts the quoted agency's shape too).
- **`delivery-settings`:** `domain/nearest-agencies.ts`; `application/{delivery-options,installed-app-zones}.ts`; `infrastructure/delivery-options-repository.ts`; `presentation/{options-routes,installed-app-routes}.ts`. `infrastructure/agency-catalog-repository.ts` reads active agencies by courier. Exposes `readOptionDispatch` and `dispatch` in the resolved rate.
- **`orders`:** `domain/delivery-dispatch.ts`. Edits in the files shared with «Sucursales» are limited to one field in the aggregate and its row mapping, one key in the JSON filter and the new lines of the composition.
- **Web texts:** `deliveryZones` and `deliverySettings`, `checkoutDelivery`, and `orderDelivery` leave `app/locales.ts` for one file each, as other features already have. Later tasks edit only their file.
- **Removed:** both `agency-picker` components, `syncCouriers`, `eligibleCoverageAgencies`, the full replacement of zones from current clients.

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
- `test("a sale delivered or shipped on saving keeps no day")`
- `test("the delivery revision changes with the day")`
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
- `test("a confirmation with a removed day saves nothing")`
- `test("a shipped or cancelled order refuses a new day in its delivery")`
- `test("the courier filter finds orders saved before and after the conversion")`

**Mobile**

- `test("saving an option sends only that option and keeps the draft on a conflict")`
- `test("the delivery form keeps the district when the option changes")`
- `test("correcting only the recipient sends an amendment")`
- `test("a delivery no longer offered is shown first at its agreed price")`
- `test("the form announces the day that will be cleared")`
- `test("a sale delivered on saving hides the day")`

**Web E2E,** by changing the existing specs of the area

- `test("an administrator adds a Shalom option and changes only its price")`
- `test("a buyer chooses a nearby agency and a day and the seller reads the arrival date")`
- `test("a seller moves an order from home delivery to an agency without choosing the district again")`

**Manual, pending:** the previous released APK against the new core (criteria 14 and 15, and a delivery change with a saved day); the updated app on the Android emulator; seven weekday buttons and the agency search at 360 px; a screen reader on the days.

## 15. Limits and checks during implementation

- **Out, with real risk:** the later release that drops `DeliveryOptionAgency`, its trigger and `CompanyCourier.enabled`. Until then the schema has a table nobody reads. It has no Todoist task; the founder decides.
- **Out, minor:** decoupling delivery zones and quotations from Peru; removing the installed-app module.
- **Check in T1:** that Prisma keeps `SMALLINT[]` with its default without drift; that the trigger's transition table works with `createMany`; the real number of agencies per courier in production, for the body limit.
- **Check in T3:** that no other writer of `Order.delivery` exists besides `saveDelivery` and the item edit, so none leaves an old transit time.
- **With «Sucursales»:** whichever merges second regenerates its migration's timestamp and resolves one-line conflicts in the shared files of §3. Neither needs the other's behavior.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T1 engine, migration and contracts
Wave 2   T2 settings, core and web        T3 orders in core and checkout
Wave 3   T5 settings in the app           T4 order delivery on the web    T6 order delivery in the app
```

T4 and T6 need T3; T5 needs T2. At most 3 workers run at once. T5 may start when T2 merges, without waiting for T3.

**6 tasks, and why not fewer:** T1 blocks everything else. T2 and T3 are different features and run in parallel. T4 would take T3 above 1,500 lines, and it shares its core with T6. T5 and T6 are different features of the app, together some 2,500 lines. T1 and T3 are estimated at some 1,500 to 1,800 lines, tests included; splitting T3 would separate the day rule from its two writers, and splitting T1 would leave the migration without the code that reads it.

**Owners of shared files**

| File | Wave 1 | Wave 2 | Wave 3 |
| --- | --- | --- | --- |
| `schema.prisma` and the migration | T1 | nobody | nobody |
| `shared/contracts/`, `shared/dispatch-days.ts` | T1, complete | nobody | nobody |
| `app/locales.ts` | T1, extracts the text files | nobody | nobody |
| Text files of the web | T1 | T2 `delivery-settings-texts.ts`; T3 `checkout-delivery-texts.ts` | T4 `order-delivery-texts.ts`, `order-saved-texts.ts` |
| Translations of the app | nobody | nobody | T5 those of `delivery-settings`; T6 those of `orders` |
| `delivery-settings/composition.ts` and `index.ts` | T1 | T2 | nobody |
| `orders/composition.ts` | nobody | T3 | nobody |

A task that finds a contract missing asks the coordinator; it does not edit it in parallel. In every task, each new text exists in Spanish and Portuguese, a literal text on screen blocks the merge, and controls come from the design system.

### T1. Options by courier: migration, engine and installed apps

**Scope:** the migration with its trigger and the production check script; the option's courier and plan; `nearestAgencies`; quotation, resolution, coverage and `readOptionDispatch`; `DeliveryRate.transitDays`; the installed-app module and its body limit; every contract of §8 and the header; `shared/dispatch-days.ts`; the extraction of web texts. Today's web and app screens keep working through the installed-app routes.
**Out of scope:** the routes per zone and option; any screen; anything in `orders` except what stops compiling.
**Acceptance criteria:**
1. An option at S/ 12.00 with «Embalaje» S/ 5.00 at destination keeps both; one with two couriers becomes two at the same price in the same zone; one without agencies is off (13).
2. Surquillo quotes 2 agencies at level `district`; San Isidro, only those of the province, at level `province` (1, 2). An agency in Arequipa for Surquillo is `RATE_UNAVAILABLE` (3).
3. The released app's schemas parse zones, settings and quotations; its save keeps the days of every option (14).
4. The previous version's statements run on the migrated database, and their writes leave the right courier.
5. Another company's option is not quoted (17).

**Tests:** in §14, those of dispatch days, proximity, rates and coverage; the migration, split, previous version, header (quotations), isolation and the three of an installed app's settings.
**Files:** modifies `apps/core/prisma/schema.prisma`, `apps/core/src/app.ts`, `shared/{delivery-coverage,agency-search}.ts`, `shared/contracts/{delivery-settings,quotations,orders,order-checkout}.ts`, `apps/core/app/locales.ts`, and in `delivery-settings` `domain/{delivery-zone,delivery-settings,quotation,selected-delivery-rate,quotation-metrics}.ts`, `application/{delivery-zones,create-quotation,resolve-selected-delivery-rate}.ts`, its repositories, `presentation/{api-routes,quotation-routes,zones-response}.ts`, `composition.ts`; creates the migration, `apps/core/scripts/check-delivery-conversion.sql`, `shared/dispatch-days.ts`, `shared/contracts/delivery-dispatch.ts`, `reads-dispatch.ts`, `domain/nearest-agencies.ts`, the two installed-app files, the three text files; pattern: `warehouse-migration.integration.test.ts`, `reads-discounts.ts`.
**Review:** own — migration of existing data, prices, isolation, contract with installed apps.
**Depends on:** nothing.

**Implementation notes** (performance, from the design review):
- **Agencies for a district:** `createQuotation` and `resolveSelectedDeliveryRate` read, in one query for all couriers, only the agencies of the enabled options' couriers whose `districtCode` starts with the destination's department. The rule never needs another department. At most 152 rows today instead of 470, read while the settings row is locked.
- **Coverage without agency rows:** `getOfferedDelivery`, `getCheckoutDeliveryOptions` and `departmentCodes` read distinct courier and department pairs in one query. The cart and the checkout load do not need names or addresses.
- **`GET /zones` for installed apps:** one agency read shared by every option, grouped by courier in memory; no query per option.
- **No new index on `DeliveryAgency`:** the catalog has 470 rows and the index on `courierId` is enough.
- **Lock on `Order`:** its new column goes in its own short first transaction, with `lock_timeout` and `ADD COLUMN IF NOT EXISTS`, committed before waiting for `CompanyDeliverySettings`. In the same transaction as the conversion, every read and write of orders would wait until the conversion ends. The recovery commands in the header cover a failure after that first commit.
- **Conversion:** set-based statements, not one per option, so the settings lock is short. The checks, the one of `Order` included, are validated in the last transaction.

### T2. Set up zones and options: core and web

**Scope:** `readDeliveryOptions`, `saveDeliveryZone`, `saveDeliveryOption` and their routes; the page Configuración → Entregas with its editors, states and unsaved-changes notice; removal of the web's agency picker; `discounts` reading zones through the new read.
**Out of scope:** the app; checkout and orders.
**Acceptance criteria:**
1. Changing Shalom from S/ 12.00 to S/ 14.00 changes only that row (4).
2. Olva is not in the list of couriers (5); a new Shalom option is named by core (1).
3. A save repeated after a lost answer shows the conflict and the option exists once (18).
4. A conflict keeps the draft and refreshes the rest. A second editor asks before discarding.
5. A seller without `settings.manage` gets 403, and another company's zone 404 (17).

**Tests:** those of names, courier and turning on; one option only, repeated save; the E2E test of settings.
**Files:** modifies `delivery-settings/{composition,index}.ts`, `apps/core/app/routes/delivery-settings.tsx`, `apps/core/app/components/{delivery-zones-section,dispatch-sender-card}.tsx`, `apps/core/app/components/use-instant-delivery-settings.ts`, `discounts/composition.ts`, `delivery-settings-texts.ts`, `tests/e2e/{delivery-settings,agency-delivery}.spec.ts`; creates `application/delivery-options.ts`, `infrastructure/delivery-options-repository.ts`, `presentation/options-routes.ts`, `app/components/{delivery-zone-editor,delivery-option-editor}.tsx`; deletes `app/components/agency-picker.tsx`; pattern: `application/delivery-zones.ts`.
**Review:** own — prices, version conflicts and permissions.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **Writes:** `saveDeliveryOption` writes one option row. `saveDeliveryZone` writes the zone and its places with one `createMany` per level. Neither goes through `writeDeliveryZones`, which loops over every zone and option.
- **Reads:** `findCourier` reads one courier by id. `selectable` and `departmentCodes` come from the grouped read of T1, never from the agency rows.
- **Discounts:** its read of zones asks only for id, name and state, without agencies or couriers; the discount page needs nothing else.

### T3. The day of an order: core and checkout

**Scope:** `Order.deliveryTransitDays` in aggregate, repository, JSON and revision; `delivery-dispatch.ts`; `setOrderDelivery`, `editOrder`, `confirmCheckoutDelivery` and creation; the delivery route with its three bodies; the checkout screen with level, agency search, days, arrival and the three refusals.
**Out of scope:** the seller's screens; settings.
**Acceptance criteria:**
1. A buyer confirms 31/12 with 2 days: the order keeps 31/12 and 2, also after the option changes to 5 (7). A removed day is refused and their data stays (9, 26).
2. Moving the day to 05/01 gives 07/01 and keeps price, agency and «Elegida por el comprador» (8).
3. An amendment keeps an agency outside the rule (12), and nothing is quoted.
4. An option without days clears a day with arrival and keeps a noted one (20, 21). Today's body of the app keeps the saved day (15, 20).
5. A sale delivered on saving has no day (25). A shipped, delivered or cancelled order refuses the change (16). Without days in the store, totals and screens are today's (10).

**Tests:** those of the day in an order, the buyer's refusals, the revision and the checkout list; header (orders), installed app's assignment, atomic save, removed day, locks and courier filter; the E2E test of the buyer.
**Files:** modifies `orders/domain/{order-state-machine,order-edit,order-revisions}.ts`, `orders/application/{set-delivery,resolve-delivery-selection,edit-order,checkout,create-complete-order,register-immediate-sale}.ts`, `orders/infrastructure/order-repository.ts`, `orders/composition.ts`, `orders/presentation/{order-json,order-delivery-routes,order-items-routes,order-edit-schemas,api-routes}.ts`, `app/routes/{checkout,order-detail}.tsx` (only the action of the second), `app/checkout-agency-choices.ts`, `delivery-settings/infrastructure/quotation-api.ts`, `app/components/{checkout-delivery-fields,checkout-agency-destination,checkout-state-view,checkout-sections}.tsx`, `checkout-delivery-texts.ts`, `tests/e2e/checkout.spec.ts`; creates `orders/domain/delivery-dispatch.ts`, `app/components/dispatch-day-field.tsx`, `app/components/agency-list.tsx`; pattern: `amendDelivery` in `order-edit.ts`.
**Review:** own — totals, transactions, the buyer's access and the contract with the app.
**Depends on:** T1.

**Implementation notes** (performance, from the design review):
- **`readOptionDispatch`:** one read of the option by company and id, without the configuration or the agencies, and only when a day is added to a delivery without transit time.
- **Amendments and day alone:** they do not read or lock the settings, except in the case above, so correcting a phone never waits for a settings save.
- **Checkout agency list:** up to 137 rows for the province of Lima. The search filters in memory, without a request per letter.

### T4. Delivery of an order on the web

**Scope:** the delivery form of a saved order and of Nueva venta: one list of options, saved delivery first when it is no longer offered, agencies with search, day, recipient, notices before saving; the header on every web request that answers an order or a seller's quotation; the «Despacho» row.
**Out of scope:** core, unless a defect of T3 appears, which goes back to the coordinator; checkout.
**Acceptance criteria:**
1. Opening a saved delivery lists every option with the district filled; moving from «Motorizado» to «Shalom» keeps it (11).
2. A turned-off option at S/ 12.00 is first and selected; correcting the phone keeps price and agency (23). Choosing another shows the new total before saving (24).
3. The seller reads that the day will be cleared before saving (20). **Sin día** saves without one (22).
4. Changing only the day of an order with a boleta asks for no confirmation.
5. Store pickup is chosen without a district, and a sale is saved with the delivery undefined (19).

**Tests:** component and state tests of each criterion; the E2E test of the seller.
**Files:** modifies `orders/presentation/{order-delivery-card,rated-delivery-form,saved-delivery-card,order-view,order-view-saved}.tsx`, `orders/presentation/{order-view-state,save-changes-outcome,discounts-client}.ts`, `app/routes/{order-detail,order-new}.tsx`, `order-delivery-texts.ts`, `order-saved-texts.ts`, `tests/e2e/{rated-order-delivery-action,rated-order-creation-action,orders}.spec.ts`; reuses `dispatch-day-field.tsx` and `agency-list.tsx`; pattern: `rated-delivery-form.tsx`.
**Review:** final; core decides every amount and refusal.
**Depends on:** T3.

**Implementation notes** (performance, from the design review):
- **Quotations:** one request per district. Changing option, agency, day or recipient reuses it; opening a saved delivery makes one, with `savedOptionId`.

### T5. Set up zones and options in the app

**Scope:** the settings screen of the app with its zone and option editors over the routes of T2; removal of the app's agency picker.
**Out of scope:** the label sender; `features/orders`; the quotation.
**Acceptance criteria:**
1. Changing one price sends one option and the rest stays (4). Olva is not offered (5).
2. Seven day buttons of at least 44 pt, announced by full name and state, in two rows at 360 px.
3. A conflict keeps the draft. A lost answer offers **Reintentar** and nothing else can be saved.
4. Leaving with unsaved changes asks first.

**Tests:** the mobile test of saving an option, and one per criterion in the existing suites.
**Files:** modifies `apps/mobile/src/features/delivery-settings/{composition,index}.ts`, `application/delivery-settings.ts`, `infrastructure/delivery-settings-api.ts`, `presentation/{delivery-settings-screen,delivery-zones-section}.tsx`, `presentation/use-instant-delivery-settings.ts`, `presentation/translations.ts`; creates `presentation/{delivery-zone-editor,delivery-option-editor}.tsx`; deletes `presentation/agency-picker.tsx`; pattern: `delivery-zones-section.tsx`.
**Review:** final.
**Depends on:** T2.

**Implementation notes** (performance, from the design review):
- **Saves:** the answer already carries the whole new state, so the screen does not read the options again.

### T6. Delivery of an order in the app

**Scope:** the shared delivery form in the saved order and in Nueva venta; the header; amendments and day alone; the «Despacho» row with its arrival date, the same value as the form's day in a new sale.
**Out of scope:** the settings screens; the local database.
**Acceptance criteria:**
1. The app shows 31/12 and 02/01 of an order confirmed by the buyer (7).
2. Correcting only the recipient keeps an agency outside the rule and its price (12), also for a delivery no longer offered (23).
3. Changing to an option without days, or to store pickup, announces and clears the day (20). A noted day stays until **Sin día** (21).
4. A sale delivered on saving hides the day and saves none (25). A sale queued before the update is sent.
5. The day picker of the order detail still takes any date.

**Tests:** the five mobile tests of the delivery form, and the existing suites of the queue unchanged.
**Files:** modifies `apps/mobile/src/features/delivery-settings/{application/quotation,infrastructure/quotation-api}.ts`, `features/orders/infrastructure/order-api.ts`, `features/orders/application/order-operations.ts`, `features/orders/domain/order-draft.ts`, `features/orders/presentation/{order-delivery-screen,delivery-fields,new-order-screen,order-detail-delivery-card,order-detail-screen}.tsx`, `presentation/{order-delivery-form,translations,order-detail-translations}.ts`; creates `features/orders/presentation/delivery-form/`; pattern: `order-delivery-screen.tsx`.
**Review:** own — contract with core and the day saved with the delivery.
**Depends on:** T3.

**Implementation notes** (performance, from the design review):
- **Quotations:** one request per district, reused when option, agency, day or recipient changes.
- **Agency list:** virtualized (`FlatList` or the list the app already uses), not a `map` inside a `ScrollView`: a province can have 137 rows and a department 152.

### Final verification

- `scripts/ci.sh` on the integration branch and the 26 acceptance criteria of the product.
- The manual checks of §14, the previous APK first.
- The production check script, with its result in the pull request together with the S/ 8.00 and S/ 12.00 effect.
- Permanent documents: `delivery.md`, `checkout.md`, `order-view.md`, `orders.md` and `dispatch-preparation.md`; both drafts are deleted.

## 17. Open items and questions

No open questions.

**Decided unless objected:**

- An option of several couriers leaves its id, and so its quotations in flight, to the courier with most chosen agencies.
- The table of chosen agencies stays in the database, unread, until a later release, so the version being replaced keeps working during the deploy and a rollback is possible.
- The company's courier rows stay only as the identity that saved orders and the courier filter use.
- The transit time of an order is a column of its own, not part of its delivery.
- An installed app is recognized by a missing header in what it reads, and by not stating a day in what it writes.
- A web edit over a day that somebody changed meanwhile is refused and reloaded. In the app the last save wins, as today.
- A seller's day is only checked to be a real date; only the buyer's must be one of those offered.
- An installed app may send up to 1 MB when saving zones, because it returns every agency of each courier.
- A production count of converted options is taken before merging; it is read-only.
