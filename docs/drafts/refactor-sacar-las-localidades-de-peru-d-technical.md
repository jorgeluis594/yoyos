# Country-independent locations: technical design

**Status:** design closed and ready to implement; approved by the review gate in round 2 (section 17). Based on [refactor-sacar-las-localidades-de-peru-d.md](refactor-sacar-las-localidades-de-peru-d.md). Base: `main` at `af31b05e6`.

## 1. Technical goal

Peru's places, time zone, default phone country and wallets live in `shared/countries/peru/`. General modules in `shared/` expose them under neutral names, and every other file uses only those modules. The country is chosen in `shared/countries/`. Web and mobile get the same two selectors: one place, and several places. JSON, stored data, rates and coverage do not change. A CI check rejects Peru names in the general parts.

```text
shared/countries/peru/*            Peru's data: catalog, settings, wallets
        ▲ imported only by
shared/countries/index.ts          light choice: country code, time zone, wallets
shared/countries/locations.ts      catalog choice (58 KB of data)
        ▲ imported only by
shared/locations.ts · place-search.ts · phone.ts · orders-date.ts · wallet-providers.ts
        ▲ neutral names
contracts · domain · application · infrastructure · presentation · components (core and mobile)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| How the country is chosen | One constant choice in `shared/countries/`, read through general modules, as `shared/wallet-providers.ts` already does. It is not looked up per company. Reason: every store uses Peru's time zone and phone default today, whatever its country, and a per-company lookup would leave the other countries without them. Decided in section 17. |
| Why two choice files | `phone.ts` and `orders-date.ts` are used on pages that show no places, and the landing imports `phone.ts`. If one file chose everything, they would load the catalog too. A type ties both files to the same country, so they cannot disagree. |
| Browser code | It imports the general modules, never `shared/countries/`. This keeps memory `80d25a88` («browser code imports nothing from a country module»). No separate client composition file is needed for places. |
| Level names | `department`, `province` and `district` stay as the general names of the three levels. Columns and JSON already use them and neither can change. Exception to rule 5.7 of the architecture guide, decided in section 17. |
| Unsupported country | One domain function in delivery-settings replaces the five repeated `!== "PE"` and `!== "PEN"` checks of its use cases. Routes, clients and screens compare with the general exports instead of literals (section 5). Error codes stay the same. |
| `courier-upload-files` exception | Closed. Its domain type uses the general `PlaceNames`, and the feature enters the CI check. The spreadsheet columns do not change. |
| Wallets | The data moves to `shared/countries/peru/wallets.ts`. `shared/wallet-providers.ts` keeps its API and all its consumers. |
| Selectors | `DistrictSelector` (one place) and `AreaSelector` (several places), with the same names and behavior in both apps. Each app draws them with its own `ui/` components. |
| District code in the app | Never shown: not in the options, the summary or the zone list. It is not searchable either, as on web. |
| District code on web | The zone list keeps «Miraflores · 150122», because web texts do not change. |
| Data and migrations | None. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Catalog and rules | `shared/peru-geography.ts` (297 lines), `shared/data/peru-geography-2026.ts` | About 40 `Peru*` names. Mixes Peru's data with general rules such as coverage and preselection. |
| Place search | `shared/peru-place-search.ts` | General ranking, plus the rule that province 1501 is called «Lima». |
| Contracts | `shared/contracts/peru-location.ts` | Used by the `delivery-settings`, `orders`, `order-checkout` and `quotations` contracts. |
| Coverage | `shared/delivery-coverage.ts` | General rule with Peru types. |
| Time zone | `shared/orders-date.ts` | `salesTimeZone`, `limaMidnightUtc`, `limaCalendarDay`. 55 production files use them or write `America/Lima` by hand. |
| Default phone country | `shared/phone.ts` | `defaultPhoneCountry = "PE"`. |
| Wallets | `shared/wallet-providers/peru.ts` | Already behind `shared/wallet-providers.ts`. Only its folder is wrong. |
| Delivery rules | `delivery-settings/domain`, `delivery-settings/application` | Peru types, and country checks in `create-quotation.ts`, `delivery-options.ts`, `delivery-zones.ts` (twice) and `resolve-selected-delivery-rate.ts`. |
| Orders | `orders/domain/order-state-machine.ts`, `set-delivery.ts`, `edit-order.ts`, `resolve-delivery-selection.ts` | Peru types and `country: "PE"` in the delivery snapshot. |
| Web, one place | `apps/core/app/components/peru-district-select.tsx` | Three comboboxes without the code. Used by the checkout, the seller's delivery form and the invoicing settings. |
| Web, several places | `PlaceSearch` and chips inside `delivery-zone-editor.tsx` | Search in the same control. |
| Mobile, one place | `apps/mobile/src/components/peru-district-select.tsx` | Two menus, a separate «Buscar distrito» field and a third menu that shows the code. |
| Mobile, several places | Inside `delivery-zone-editor.tsx` | Search in the same control. The zone list shows the code. |
| Repeated text rules | `zone-entries.ts` in each app, `order-delivery-parts.tsx` | `titleCase` is written three times and the «Lima» rule three times. |
| CI check | `scripts/check-country-agnostic.sh` | Covers only invoicing's `domain/` and `application/`. |
| Conditions in routes, clients and screens | `apps/core/app/routes/delivery-settings.tsx`, both `quotation-api.ts`, mobile `delivery-settings-api.ts`, web `rated-delivery-form.tsx`, mobile `use-instant-delivery-settings.ts` and `order-draft.ts` | Compare with or send `"PE"` and `"PEN"`. |
| Fallback values | `order-detail.tsx` (route), `order-review-session.tsx`, `new-order-screen.tsx` (twice) | `"PEN"` or `"PE"` when the order or the company is not at hand. |
| Error texts | `UNSUPPORTED_COUNTRY`, `INVALID_DELIVERY_SETTINGS`, `INVALID_DISTRICT` and `INVALID_DELIVERY_ZONE` | Name Peru in delivery-settings and in `order-state-machine.ts`. |
| Import rules | `.dependency-cruiser.cjs` in both apps | `inner-layer-imports-country-module` and `country-module-imported-outside-composition` already exist. |

The inventory comes from running the matching rule of section 12 over the base commit with a throwaway script: 120 production files have at least one match in the checked folders. Each one is in the file list of T1 or T2 (section 16), is the generated catalog that T2 moves, or is a listed exception. Four files appear in both tasks.

Neither `shared/countries/` nor a `peru-district-multi-select` component exists today. The December inventory listed the second one.

## 4. Gaps this design closes

1. Peru's shared data has no country folder and no single place that chooses it.
2. General rules (area selection, coverage, preselection, search) carry Peru names and read parents by cutting codes.
3. Contracts, delivery and orders name Peru and branch on `"PE"` and `"PEN"` in every layer, web routes included.
4. The time zone is written by hand in files that could import it.
5. The app's district selector needs a separate search field and shows the code.
6. Nothing stops Peru names from coming back outside invoicing.

## 5. Use cases

No use case is added. These change internally and keep their input, output and error codes:

| Use case | Change |
| --- | --- |
| `createQuotation`, `getDeliveryZones`, `saveDeliveryZones`, `readDeliveryOptions` and the option and zone saves | Call `checkDeliveryCountry(configuration)`. |
| `resolveSelectedDeliveryRate` | Calls the same function and still answers `RATE_UNAVAILABLE` when it fails. |
| `setDelivery`, `editOrder`, `resolveShippingCost` | `PeruDistrictError` becomes `DistrictError`. |
| `createCourierUploadFile` | `CourierUploadOrder` uses `PlaceNames`. |

```ts
// delivery-settings/domain/quotation.ts
/** Delivery works only where the company's country has a place catalog, in that country's currency. */
export function checkDeliveryCountry(configuration: Pick<DeliveryConfiguration, "country" | "currency">):
  Result<null, Readonly<{ code: "UNSUPPORTED_COUNTRY" | "INVALID_DELIVERY_SETTINGS"; message: string }>>;
```

The country is checked first and the currency second, as today. `parseQuotationDestination` and `validateSelectedDeliveryRate` use `isLocationCountry(country)` for the country that arrives in the request or is stored in the quotation.

Outside the use cases, each literal has one replacement:

| Where | Today | New |
| --- | --- | --- |
| `routes/delivery-settings.tsx`, mobile `use-instant-delivery-settings.ts` | `country === "PE"` or `!==` | `isLocationCountry(country)` |
| Both `quotation-api.ts`, web `rated-delivery-form.tsx` | Send `country: "PE"`; reject a rate outside `"PEN"` | `locationCountry`, `locationCurrency` |
| Mobile `delivery-settings-api.ts` and `order-draft.ts` | Reject a currency outside `"PEN"` | `locationCurrency` |
| Web `order-review-session.tsx`, mobile `new-order-screen.tsx` (currency and message language) | Fall back to `"PEN"` or `"PE"` | `locationCurrency`, `locationCountry` |
| `routes/order-detail.tsx`, amounts of the sale document | `formatCurrency(amount, "PEN")` | `order.total.currency`: only a company in Peru has sale documents, so the text is the same |

## 6. Domain and typing

`shared/location-catalog.ts` holds only types, so the country folder and the general module do not import each other (`no-circular` counts type imports).

```ts
export type DepartmentCode = string & { readonly __brand: "DepartmentCode" };
export type ProvinceCode = string & { readonly __brand: "ProvinceCode" };
export type DistrictCode = string & { readonly __brand: "DistrictCode" };
export type Department = Readonly<{ code: DepartmentCode; name: string }>;
export type Province = Readonly<{ code: ProvinceCode; name: string; departmentCode: DepartmentCode }>;
export type District = Readonly<{ code: DistrictCode; name: string; provinceCode: ProvinceCode; departmentCode: DepartmentCode }>;

/** What a country supplies. Names are the official ones; `commonProvinceNames` has the few the product calls differently. */
export type LocationCatalog<Code extends Country = Country> = Readonly<{
  country: Code;
  departments: readonly Department[];
  provinces: readonly Province[];
  districts: readonly District[];
  codePatterns: Readonly<{ department: RegExp; province: RegExp; district: RegExp }>;
  commonProvinceNames: Readonly<Record<string, string>>;
}>;
```

```ts
// shared/countries/index.ts
export { peru as country } from "@shared/countries/peru/settings";              // { code: "PE", timeZone: "America/Lima" }
export { peruWallets as wallets } from "@shared/countries/peru/wallets";
// shared/countries/locations.ts: the annotation fails to compile if the two files choose different countries
export const locationCatalog: LocationCatalog<typeof country.code> = peruCatalog;
```

The default phone country is `country.code`, so it needs no field of its own.

`shared/locations.ts` replaces `shared/peru-geography.ts` with the same functions under neutral names:

| Today | New |
| --- | --- |
| `PeruArea`, `PeruAreaSelection`, `PeruAreaSelectionError`, `PeruDistrictError`, `LoosePeruCodes` | `Area`, `AreaSelection`, `AreaSelectionError`, `DistrictError`, `LooseCodes` |
| `peruDepartments`, `getPeruDepartment`, `getPeruProvince(s)`, `getPeruDistrict(s)` | `departments`, `getDepartment`, `getProvince(s)`, `getDistrict(s)` |
| `parsePeruDistrictCode`, `parsePeruAreaSelection` | `parseDistrictCode`, `parseAreaSelection` |
| `peruDeliveryDistrict`, `peruDepartmentOfDistrict`, `peruCodesWithinDepartments` | `deliveryDistrict`, `departmentOfDistrict`, `codesWithinDepartments` |
| `peruAreaIncludes`, `peruAreaDistricts`, `peruAreaEntries`, `selectPeruArea`, `canonicalPeruArea` | `areaIncludes`, `areaDistricts`, `areaEntries`, `selectArea`, `canonicalArea` |
| `offeredPeru*`, `keepCoveredPeruPlace`, `settlePeruLocation`, `isCompletePeruLocation`, `isNewUpperPeruPlace` | `offered*`, `keepCoveredPlace`, `settleLocation`, `isCompleteLocation`, `isNewUpperPlace` |
| `searchPeruPlaces` (`peru-place-search.ts`) | `searchPlaces` (`place-search.ts`) |
| `PeruDeliveryDistrict` (orders domain) | `DeliveryDistrict`, in `shared/locations.ts` |

New exports, each replacing repeated code:

- `isLocationCountry(country)`, `locationCountry` and `locationCurrency`: replace the `"PE"` and `"PEN"` literals. The currency comes from `countryCurrencies`.
- `PlaceNames = { district; province; department }`: the names a snapshot stores. `courier-upload-files` uses it.
- `titleCase`, `provinceLabel` and `districtPlaceNames`: today written once per app or more.
- `matchesPlaceName(name, query)`: the name match that ignores case and accents, today inside the web combobox.

General code reads a place's parents from the catalog and never cuts a code. Area operations keep working with sets and run once per method, and their budget test stays (memory `63ce8bed`).

`shared/orders-date.ts` keeps `salesTimeZone`, now read from `country.timeZone`. `limaMidnightUtc` becomes `salesMidnightUtc` and `limaCalendarDay` becomes `salesCalendarDay`.

## 7. Persistence

No table, column, constraint or migration changes. Two reads in delivery-settings use the fact that a district's code starts with its department's code. `readDeliveryConfigurationForDistrict` gets the department from `departmentOfDistrict`. `readCourierDepartments` keeps `left("districtCode", 2)`, which matches the `VarChar(2)` column.

## 8. Contracts between applications

`shared/contracts/peru-location.ts` becomes `shared/contracts/location.ts`:

| Today | New | Accepted JSON |
| --- | --- | --- |
| `peruDepartmentCodeSchema`, `peruProvinceCodeSchema`, `peruDistrictCodeSchema` | `departmentCodeSchema`, `provinceCodeSchema`, `districtCodeSchema`, from `codePatterns` | The same 2, 4 and 6 digits |
| `peruAreaSelectionSchema` | `areaSelectionSchema`, with limits from the catalog's size | The same limits: 25, 196 and 1,892 |
| `peruDeliveryDistrictSchema` | `deliveryDistrictSchema`, with `country: z.literal(locationCountry)` | The same `"PE"` |

Fields, values, error codes, headers and HTTP statuses stay the same, so installed apps need no update. In `UNSUPPORTED_COUNTRY` answers the descriptive `error` text stops naming Peru. Apps decide by `code`.

`quotationDestinationSchema` (`shared/contracts/quotations.ts`) also changes its literal: `country: z.literal("PE")` becomes `z.literal(locationCountry)`, which accepts the same `"PE"`.

The domain texts of `INVALID_DISTRICT` («Select a district from the Peru catalog») and `INVALID_DELIVERY_ZONE` («…Peru departments, provinces or districts») lose the word Peru too. They do not travel: the routes answer their own fixed text.

**How this is verified (A3), with the result in the pull request:**

1. The existing tests that parse core's answers with the released app's schemas (`released-app-contracts.fixture.ts`) pass without editing that file. This fixture covers only zones and quotations, not orders.
2. A one-off comparison: `z.toJSONSchema` (input side) of every schema exported by the `delivery-settings`, `quotations`, `orders` and `order-checkout` contracts, at the base commit and on the branch. The difference must be empty. The script is not kept. For orders, this comparison and the next point are the only evidence.
3. An app built from `main` runs on the emulator against the branch's core: it lists zones, saves one, quotes a district, and creates and edits an order with delivery.

## 10. Mobile

| File | Change |
| --- | --- |
| `components/ui/location-combobox.tsx` (new) | Search and choose in the same control. |
| `components/district-selector.tsx` (replaces `peru-district-select.tsx`) | Three `LocationCombobox` fields: department, province and district. |
| `components/area-selector.tsx` (new, taken from `delivery-zone-editor.tsx`) | Chips plus one search over the three levels. |
| `components/zone-entries.ts` | Loses the repeated text rules and the code. |
| `orders/presentation/delivery-form/delivery-form.tsx` | Uses `DistrictSelector`. The closed button keeps its current text. |
| `delivery-settings/presentation/translations.ts` | Removes «Buscar distrito». No new text: the empty messages already exist. |

`LocationCombobox` on mobile:

- It is a `Field` with an `Input`. Touching it opens the full list below, and typing filters by name.
- Choosing an option closes the list and shows the name. Leaving without choosing restores the previous name. Emptying the text clears the value, as on web.
- The list has a maximum height and its own scroll, because the province of Lima has 43 districts.
- The input has the `combobox` role and its expanded state. Options announce whether they are selected, and «no results» is announced.
- Names show in title case, as on web («Lima», not «LIMA METROPOLITANA»).
- The three `testID` values stay (`delivery-department`, `delivery-province`, `delivery-district`).

The summary below the fields stays, without the code and in title case: «Miraflores · Lima · Lima». It is still announced when it changes (`accessibilityLiveRegion="polite"`).

Changing the department clears province and district, and changing the province clears the district. `onChange` still emits the district code or `null`, so quotes and rate invalidation do not change.

## 12. Code organization

| File | Change |
| --- | --- |
| `shared/countries/peru/geography-2026.ts`, `geography-source.md`, `import-geography.py` | Moved from `shared/data/`, with the paths in the document updated. |
| `shared/countries/peru/geography.ts`, `settings.ts`, `wallets.ts` | Peru's catalog, code and time zone, and wallets. |
| `shared/countries/index.ts`, `shared/countries/locations.ts` | The choice of country. |
| `shared/location-catalog.ts`, `shared/locations.ts`, `shared/place-search.ts`, `shared/contracts/location.ts` | General types, rules, search and schemas. |
| `shared/delivery-coverage.ts`, `phone.ts`, `orders-date.ts`, `wallet-providers.ts` | Read the general or the chosen data. |
| `apps/core/app/components/district-selector.tsx`, `area-selector.tsx` | From `peru-district-select.tsx` and `delivery-zone-editor.tsx`. The i18n block `peruDistrict` becomes `districtSelector` with the same texts. |
| `delivery-settings`, `orders`, `customers`, `courier-upload-files`, invoicing's Peru module and settings form | Neutral names. |
| Files with `America/Lima` or `lima*` helpers, including `scheduled-jobs.ts` | Use `salesTimeZone`, `salesMidnightUtc` and `salesCalendarDay`. |
| `composition/account-signups.ts` | The country of new stores comes from `shared/countries/index.ts`. |

**CI check.** `scripts/check-country-agnostic.mjs` replaces the `.sh` file in `ci.yml` and `scripts/ci.sh`. It is a Node script with no dependencies because the rule splits names into words, which `grep` cannot express. Invoicing's list of terms, folders and allowlist moves to it unchanged, with today's whole-word match.

It adds two rules:

| Rule | Where | What it rejects |
| --- | --- | --- |
| Country names | All of `shared/`. In core: `app/components/`, `app/lib/` and `app/routes/`. In mobile: `src/components/` and `src/app/`. In both apps: every layer of `delivery-settings`, `orders`, `courier-upload-files` and `customers`, and `domain/` and `application/` of every other feature. | The terms below, in code, comments, texts and file paths |
| Time zone | All of `apps/core/app`, `apps/core/src` and `apps/mobile/src` | `America/Lima`, and `Lima` or `lima` joined to another word in a name (`limaParts`, `formatLimaDate`) |

How a term matches the first rule:

- Each line and path is split into words at case changes and at anything that is not a letter: `peruDistrict` gives `peru` and `District`; `PERU_CODES` gives `PERU` and `CODES`; `peru-district-select` gives three words.
- A whole word matches in any case: `peru`, `perú`, `peruvian`, `peruano` and its forms, `lima`, `ubigeo`, `yape`, `plin`.
- `PEN` matches only as a whole word in capitals.
- `PE` matches only as a complete quoted text (`"PE"`) or as an object key (`PE:`).

| Rejected | Accepted |
| --- | --- |
| `peruDistrict`, `PeruArea`, `PERU_CODES`, `peru-geography.ts`, `limaMidnightUtc`, `formatLimaDate`, `"PE"`, `{ PE: rules }`, `"PEN"` | `superuser`, `climate`, `sublimar`, `open`, `pending`, `OPEN`, `es-PE`, `PE51` (dial code table), `plinth` |

A name written with no separation, such as `perudistrict`, is not caught.

Both rules read `.ts`, `.tsx` and `.mjs` files, content and path. They read no other type, so data and snapshots are left out. That includes `orders/infrastructure/chat-reader.model-text.json`, which contains `PEN`: it is the text sent to the model and is not reworded. If the check reads JSON one day, that file joins the exceptions.

Not checked by either rule: tests, stories, fixtures, fakes and `countries/` folders. The first rule also skips composition files (`composition.ts`, `*-composition.ts`), which may name a country because they select its modules. `app/storefront/` is outside its folders: its texts are the store's own copy («Envíos a todo el Perú»).

Listed exceptions, each with its reason in the script:

| File | Reason |
| --- | --- |
| `shared/country.ts`, `shared/money.ts` | The lists of countries and currencies |
| `shared/orders-billing.ts` | Billing formats (section 15) |
| `orders/infrastructure/chat-reader-schema.ts` | Tells the model which words name each currency |

**Its test.** `scripts/check-country-agnostic.test.mjs` runs with `node --test` in `ci.yml` and `scripts/ci.sh`, before the check. The script exports the matching function and a function that checks a given root, so the test uses the table above and a temporary folder tree, never the repository's own files.

**Import rule.** Both dependency-cruiser configurations add one rule: only `shared/*.ts`, composition files and country folders may import `shared/countries/`.

**Permanent documents**, each in the task that changes its subject:

| Document | Change |
| --- | --- |
| `docs/architecture.md`, «Country Modules» | See below. |
| `docs/dispatch-preparation.md` | The `courier-upload-files` exception is closed. |
| `docs/electronic-invoicing.md`, `apps/core/prisma/catalog/README.md` | Paths and names of the moved modules. |
| `docs/delivery.md` | Path of the catalog, and how the seller searches and picks a place in the app. |

`architecture.md` must say, in agreement with section 17:

- A feature's country module is still selected by its composition, by the company's country. Data in root `shared/countries/` is different: it has one choice for the whole product, and general `shared/` modules read it.
- `shared/countries/` has two entry files: `index.ts` (code, time zone, wallets) and `locations.ts` (place catalog). The folder diagram shows both.
- Only general `shared/` modules, composition files and a feature's country module import them.
- `department`, `province` and `district` are the general names of the place levels.
- A second country requires choosing the shared data by company.

Rule 5.7 of the architecture guide and the country guardrail of the `architecture` skill contradict the first and fourth points. This work does not edit skills: the final pull request lists the contradiction as a point for the founder.

This draft and the definition are deleted on merge.

## 13. Observability

No event, level or field changes. `delivery_zones_saved_by_installed_app` keeps showing whether old apps still save through their route.

## 14. Tests

Existing checkout, orders and delivery zones tests change only imported names and the steps that operate the mobile selector. Their expected results stay. The mobile selector's own test is rewritten, because it asserts the code and the separate search field that target 3 removes.

**Unit, shared**

- `test("the catalog has 25 departments, 196 provinces and 1892 districts, each one inside its parents")` (exists, renamed imports)
- `test("only the chosen country has a place catalog")`
- `test("the province of Lima is shown and found as Lima")`
- `test("a place name matches without case or accents and never by its code")`
- `test("the delivery district contract accepts the stored country and rejects any other")`

**Unit, core**

- `test("a company outside the catalog's country gets UNSUPPORTED_COUNTRY before its currency is checked")`
- `test("a company whose currency is not its country's gets INVALID_DELIVERY_SETTINGS")`
- `test("a company outside the catalog's country opens delivery settings without options")`
- `test("adding a department in the area selector absorbs its provinces and districts")`
- `test("removing a chip removes only that place")`
- `test("typing in the district field finds names without accents or case, only in the chosen province and never by code")`

**CI check** (`node --test`)

- `test("a country term is caught in camelCase, PascalCase, capitals, kebab case, comments and paths")`
- `test("a word that only contains a term is accepted")`
- `test("PE is caught as a quoted value or a key and accepted in a language tag or a dial code")`
- `test("a Peru name is rejected in every checked folder of both apps and shared")`
- `test("a hand-written time zone is rejected in any feature")`
- `test("tests, country folders and composition files may name a country")`
- `test("an exception that no longer matches anything fails the check")`
- `test("invoicing keeps rejecting its own legal terms")`

**Mobile**

- `test("typing in the district field filters the same list and choosing closes it")`
- `test("no option, summary or zone entry shows the district code")`
- `test("the summary announces the chosen district, province and department")`
- `test("changing the department clears province and district and reports no district")`
- `test("leaving a field without choosing restores the chosen name")`
- `test("emptying a field clears its value and the levels below")`
- `test("a disabled selector keeps the chosen district and opens no list")`

**Core integration and web E2E:** no new tests. The delivery-settings, orders and checkout suites must stay green, including `checkout-location-a11y.spec.ts`.

**Manual, on the Android emulator:** the list with the keyboard open in «Nueva venta» and in the order's delivery, TalkBack on the three fields, and an app from `main` against the branch's core.

## 15. Limits and checks during implementation

- **Buyer document formats stay in `shared/orders-billing.ts`.** They are Peru rules, but they belong to billing, which this task leaves out. The CI exception names the file.
- **Not touched:** choices by country already made in composition (courier formats, name matching, wallet reader, invoicing), the message language for Brazil, the landing's content, the storefront's texts, assistant texts that say «hora de Lima», and the `"PEN"` defaults in the mobile product forms, which are not about places.
- **The catalog loads once.** After `pnpm --dir apps/core build`, a name that only the catalog has (`CHILIQUIN`) must appear in exactly one client file, and the login page must not load it. On mobile, a text search in the exported bundle proves nothing, because Hermes stores equal texts once. Instead, the export with source maps must list exactly one source file ending in `geography-2026.ts`, and the bundle size is compared with `main`.
- **Moves go in their own commit**, so the review reads them as moves.
- **Nested scroll on Android:** the options list needs `nestedScrollEnabled` inside the screen's `ScrollView`. Both screens already keep taps while the keyboard is open.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (choice of country, time zone, phone, wallets, CI check)
Wave 2: T2 (places in shared, contracts, core and both apps)
Wave 3: T3 (place selectors)
```

| Task | Expected size | Production files | Depends on | Review |
| --- | --- | --- | --- | --- |
| T1 | About 700 changed lines | 52, plus new ones | None | Final |
| T2 | About 1,450 changed lines, moves not counted | 72, plus new ones | T1 | Own |
| T3 | About 900 changed lines | About 10 | T2 | Final |

Sizes are estimates from counting today's matching lines (each changed line counts twice) plus new code and tests.

3 tasks, one per wave. Not two: T1 with T2 passes the 1,500-line limit and hides the contract and coverage changes among time zone edits, and T2 with T3 also passes it and mixes a rename with a change the seller sees. Not four: the CI check has no flow of its own, so T1 creates it with the time zone rule and T2 turns on the country names rule. They do not run in parallel because they share files: T1 and T2 share 4 production files, the script and the country folder, and T3 rewrites selectors that T2 renames.

### T1. One choice of country for time zone, phone and wallets

**Scope:** `shared/countries/index.ts` with `peru/settings.ts` and `peru/wallets.ts`; `salesTimeZone` read from it; `salesMidnightUtc` and `salesCalendarDay`; every hand-written `America/Lima` and every helper named after Lima; default phone country; country of new stores; the CI script with its test and the time zone rule; the import rule; `architecture.md`.

**Out of scope:** places, contracts, delivery country checks, any visible change.

**Acceptance criteria:**

1. An order created on 2026-12-28 at 04:30 UTC still counts as December 27 in «Ventas», the dashboard and the sales summary.
2. The daily jobs keep their names, hours and zone.
3. «Nueva venta» still opens the phone with +51, and wallets still show Yape and Plin.
4. `node --test scripts/check-country-agnostic.test.mjs` passes, and CI runs it. `timeZone: "America/Lima"` in any screen, or a function named `limaParts`, fails the check.
5. A page without places, such as login, does not load the catalog.

**Tests:** the CI check titles that need no country names rule (matching, time zone, exclusions, invoicing), and the existing suites with only imported names changed.

**Files:** creates `shared/countries/index.ts`, `shared/countries/peru/settings.ts`, `shared/countries/peru/wallets.ts` (from `shared/wallet-providers/peru.ts`), `scripts/check-country-agnostic.mjs` and its test. Modifies `.github/workflows/ci.yml`, `scripts/ci.sh`, both `.dependency-cruiser.cjs`, `docs/architecture.md` and the files below. Deletes `scripts/check-country-agnostic.sh`. Pattern to follow: `shared/wallet-providers.ts`.

- `apps/core/app/components/`: `order-list-cells.tsx`
- `apps/core/app/lib/`: `assistant-display.ts`
- `apps/core/app/routes/`: `assistant-settings.tsx`, `customer-detail.tsx`, `customer-list.tsx`, `free-delivery-form.tsx`, `order-detail.tsx`, `order-list-count.ts`, `order-list.tsx`, `promotion-form.tsx`
- `apps/core/src/composition/`: `account-signups.ts`, `scheduled-jobs.ts`
- `apps/core/src/features/assistants/domain/`: `sales-period.ts`, `sales-projection.ts`
- `apps/core/src/features/assistants/presentation/`: `display.ts`
- `apps/core/src/features/assistants/presentation/tools/`: `best-sellers-tool.ts`, `orders-tools.ts`, `sales-summary-tool.ts`, `unsold-products-tool.ts`
- `apps/core/src/features/courier-upload-files/`: `composition.ts`
- `apps/core/src/features/customers/presentation/`: `customer-list.tsx`
- `apps/core/src/features/dashboard/application/`: `read-dashboard.ts`
- `apps/core/src/features/delivery-settings/application/`: `create-quotation.ts`, `resolve-selected-delivery-rate.ts`
- `apps/core/src/features/delivery-settings/`: `composition.ts`
- `apps/core/src/features/delivery-settings/domain/`: `quotation.ts`
- `apps/core/src/features/discounts/`: `composition.ts`
- `apps/core/src/features/discounts/infrastructure/`: `active-discounts.ts`
- `apps/core/src/features/invoicing/presentation/`: `tax-documents-command.ts`
- `apps/core/src/features/orders/application/`: `sales-types.ts`
- `apps/core/src/features/orders/presentation/`: `order-list-filters.ts`, `order-review-texts.ts`, `payment-row.ts`
- `apps/core/src/features/social-publications/application/`: `request-social-account-imports.ts`
- `apps/core/src/features/social-publications/presentation/`: `connection-update-time.ts`, `social-connection-json.ts`
- `apps/core/src/features/team/presentation/`: `team-screen.tsx`
- `apps/mobile/src/features/orders/application/`: `order-operations.ts`
- `apps/mobile/src/features/orders/presentation/`: `order-detail-delivery-card.tsx`, `order-detail-payment-card.tsx`, `order-detail-screen.tsx`, `order-detail-summary.tsx`, `order-history-screen.tsx`, `order-review-model.ts`, `wallet-candidates.tsx`, `wallet-labels.ts`
- `apps/mobile/src/features/products/domain/`: `stock-movement.ts`
- `shared/`: `dispatch-days.ts`, `orders-date.ts`, `phone.ts`, `wallet-providers.ts`
- `shared/wallet-providers/`: `peru.ts`

Tests that import a renamed name:

- `shared/`: `discounts.test.mjs`, `dispatch-days.spec.mjs`, `orders-date.spec.mjs`
- `apps/core/`: `app/lib/assistant-display.test.ts`, `src/composition/administrator-dashboard.integration.test.ts`
- `apps/core/src/features/`: `assistants/presentation/assistant-lifecycle.integration.test.ts`, `courier-upload-files/presentation/api-routes.integration.test.ts`, `discounts/infrastructure/discounts.integration.test.ts`, `invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-payload.test.ts`, `orders/presentation/order-contracts.test.ts`, `orders/presentation/order-delivery-routes.integration.test.ts`

**Review:** final. It renames helpers and moves constants without changing a rule.

**Depends on:** nothing.

### T2. Peru's places behind the general locations module

**Scope:** the catalog move; `location-catalog.ts`, `locations.ts`, `place-search.ts` and `contracts/location.ts`; `checkDeliveryCountry`; the replacements of section 5; neutral error texts; web `peru-district-select.tsx` and the mobile one renamed to `district-selector.tsx` with the same behavior; the country names rule of the CI check, its exceptions, and the comments it rejects.

**Out of scope:** any visible change, `AreaSelector` on either app, the new mobile control, migrations, billing document formats.

**Acceptance criteria:**

1. A company in `"US"` that opens zones gets `UNSUPPORTED_COUNTRY`, and one in `"PE"` with `USD` gets `INVALID_DELIVERY_SETTINGS`, as before.
2. An order delivered to `150122` stores and returns `country: "PE"`, `MIRAFLORES`, `LIMA METROPOLITANA` and `LIMA`, as before.
3. The contract comparison of section 8 has no differences, and `released-app-contracts.fixture.ts` is not edited.
4. The check passes on the branch, and its test proves that a Peru name fails in each checked folder.
5. The catalog appears in one client file on web and once in the mobile source map.
6. The checkout, orders and delivery zones tests pass in both apps with only imported names changed.
7. No migration and no `schema.prisma` change.

**Tests:** the unit titles for shared, those for core about countries and currencies, the remaining CI check titles, and the existing suites of both apps, including integration and E2E.

**Files:** creates `shared/countries/locations.ts`, `shared/countries/peru/geography.ts` and `shared/location-catalog.ts`. Moves `shared/data/peru-geography-2026.ts`, `peru-geography-source.md` and `import-peru-geography.py` to `shared/countries/peru/`, `peru-geography.ts` to `locations.ts`, `peru-place-search.ts` to `place-search.ts`, and `contracts/peru-location.ts` to `contracts/location.ts`. Modifies `scripts/check-country-agnostic.mjs` and its test, `docs/dispatch-preparation.md`, `docs/electronic-invoicing.md`, `apps/core/prisma/catalog/README.md` and the files below. Pattern to follow: `shared/wallet-providers.ts` after T1.

- `apps/core/app/components/`: `catalog-storefront-blocks.tsx`, `checkout-delivery-fields.tsx`, `checkout-location.ts`, `delivery-area.ts`, `delivery-zone-editor.tsx`, `peru-district-select.tsx`, `use-instant-delivery-settings.ts`, `zone-entries.ts`
- `apps/core/app/`: `locales.ts`
- `apps/core/app/routes/`: `delivery-settings.tsx`, `invoicing-settings.tsx`, `order-detail.tsx`
- `apps/core/src/features/assistants/domain/`: `write-audit.ts`, `write-diff-product.ts`
- `apps/core/src/features/customers/presentation/`: `customer-detail.tsx`
- `apps/core/src/features/delivery-settings/application/`: `create-quotation.ts`, `delivery-options.ts`, `delivery-zones.ts`, `resolve-selected-delivery-rate.ts`
- `apps/core/src/features/delivery-settings/domain/`: `delivery-agency.ts`, `delivery-option-edit.ts`, `delivery-zone.ts`, `nearest-agencies.ts`, `quotation.ts`, `selected-delivery-rate.ts`
- `apps/core/src/features/delivery-settings/infrastructure/`: `agency-catalog-repository.ts`, `catalog-files.ts`, `delivery-zones-repository.ts`, `quotation-api.ts`
- `apps/core/src/features/delivery-settings/presentation/`: `agency-catalog-response.ts`, `installed-app-routes.ts`, `options-routes.ts`, `quotation-routes.ts`, `zones-response.ts`
- `apps/core/src/features/invoicing/infrastructure/countries/peru/factpro/`: `factpro-onboarding.ts`
- `apps/core/src/features/invoicing/infrastructure/countries/peru/`: `fiscal-profile.ts`
- `apps/core/src/features/invoicing/presentation/`: `invoicing-settings-form.tsx`
- `apps/core/src/features/orders/application/`: `edit-order.ts`, `resolve-delivery-selection.ts`, `set-delivery.ts`
- `apps/core/src/features/orders/domain/`: `order-state-machine.ts`
- `apps/core/src/features/orders/infrastructure/reader/stages/extraction/`: `render-extraction-input.ts`
- `apps/core/src/features/orders/presentation/`: `order-json.ts`, `order-review-session.tsx`, `payment-decision-form.tsx`, `rated-delivery-form.tsx`, `saved-delivery-card.tsx`
- `apps/core/src/features/products/application/`: `identify-products-in-image.ts`
- `apps/core/src/features/products/domain/`: `image-identification.ts`
- `apps/core/src/features/store-appearance/domain/`: `private-checkout-payments.ts`
- `apps/mobile/src/components/`: `peru-district-select.tsx`, `zone-entries.ts`
- `apps/mobile/src/features/delivery-settings/application/`: `delivery-settings.ts`
- `apps/mobile/src/features/delivery-settings/infrastructure/`: `delivery-settings-api.ts`, `quotation-api.ts`
- `apps/mobile/src/features/delivery-settings/presentation/`: `delivery-zone-editor.tsx`, `use-instant-delivery-settings.ts`
- `apps/mobile/src/features/orders/domain/`: `order-draft.ts`
- `apps/mobile/src/features/orders/presentation/`: `calendar-day.ts`, `new-order-screen.tsx`, `order-delivery-form.ts`, `order-delivery-parts.tsx`
- `apps/mobile/src/features/orders/presentation/delivery-form/`: `delivery-form.tsx`
- `shared/contracts/`: `delivery-settings.ts`, `order-checkout.ts`, `orders.ts`, `peru-location.ts`, `quotations.ts`
- `shared/`: `delivery-coverage.ts`, `peru-geography.ts`, `peru-place-search.ts`
- `apps/core/src/features/courier-upload-files/domain/`: `courier-upload-order.ts`

Tests that import a renamed name:

- `shared/`: `peru-geography.spec.mjs`, `peru-place-search.spec.mjs` (both renamed), `delivery-coverage.spec.mjs`
- `apps/core/app/components/`: `checkout-delivery-fields.interaction.test.tsx`, `checkout-delivery-fields.test.tsx`, `checkout-location.test.ts`, `peru-district-select.test.tsx`
- `apps/core/src/features/delivery-settings/domain/`: `nearest-agencies.test.ts`, `quotation.test.ts`
- `apps/core/src/features/delivery-settings/infrastructure/`: `delivery-zones-repository.integration.test.ts`, `option-dispatch-repository.integration.test.ts`
- `apps/core/src/features/delivery-settings/presentation/`: `api-routes.integration.test.ts`
- `apps/core/src/features/invoicing/presentation/`: `invoicing-settings-form.test.tsx`
- `apps/core/src/features/orders/application/`: `edit-order.test.ts`, `resolve-shipping-cost.test.ts`
- `apps/core/src/features/orders/domain/`: `order-edit.test.ts`, `order-revisions.test.ts`, `order-state-machine.test.ts`
- `apps/core/src/features/orders/presentation/`: `order-delivery-card.test.tsx`, `saved-delivery-card.test.tsx`
- `apps/core/src/features/store-appearance/presentation/`: `checkout-pages.stories.tsx`
- `apps/core/tests/e2e/`: `district-combobox.ts`
- `apps/mobile/src/components/`: `peru-district-select.test.tsx`
- `apps/mobile/src/features/orders/presentation/`: `new-order-screen.integration.tsx`, `new-order-screen.test.tsx`, `order-delivery-screen.test.tsx`

**Review:** own. It touches the contract between web and mobile, and the rules that decide coverage and rates.

**Depends on:** T1.

**Implementation notes:** where area operations stop cutting codes, read each parent through a per-code `Map` (like `provinceByCode`), never through `getProvince` or another linear search: these loops run inside the locked checkout transaction and on Hermes.

### T3. Place selectors with search and choice in the same control

**Scope:** section 10: mobile `LocationCombobox`, `DistrictSelector` and `AreaSelector`, the summary and zone list without the code, removal of `filterDistricts` with its assertions, and removal of unused texts. On web, `AreaSelector` taken out of `delivery-zone-editor.tsx` with the same behavior. `delivery.md`.

**Out of scope:** contracts, any visible change on web, the closed district button of the delivery form, new texts.

**Acceptance criteria:**

1. In «Nueva venta», the seller touches «Provincia» with Lima as department, types «lim» and picks «Lima» in the same control. Then types «mira» in the district and picks «Miraflores». The quote is requested with `150122`.
2. No screen of the app shows `150122`. The zone list says «Miraflores», and the summary says «Miraflores · Lima · Lima» and is announced.
3. Changing the department to Arequipa clears province, district and rate.
4. With a saved destination and the form busy, the three fields show it and do not open.
5. In the zone editor, searching and adding «Cusco» as a department and removing its chip work as before.
6. Orders and delivery zones tests keep their expected results; only the helper that operates the selector changes.
7. Emulator screenshots show both selectors open with the keyboard visible.
8. On web, the zone editor adds «Cusco» as a department, absorbs its provinces and removes its chip as before, and its list still shows «Miraflores · 150122».

**Tests:** the mobile titles, the two area selector titles and the district field title for core, `new-order-screen.test.tsx`, `order-delivery-screen.test.tsx`, `delivery-settings-screen.test.tsx` and `new-order-screen.integration.tsx`.

**Files:**

- Mobile, modifies: `components/district-selector.tsx`, `components/zone-entries.ts`, `delivery-settings/presentation/delivery-zone-editor.tsx` and `translations.ts`, `orders/presentation/delivery-form/delivery-form.tsx`, and the tests above.
- Mobile, creates: `components/ui/location-combobox.tsx` and `components/area-selector.tsx`, with their tests.
- Web, modifies `app/components/delivery-zone-editor.tsx` and creates `app/components/area-selector.tsx` with its test.
- Web, modifies `app/components/district-selector.test.tsx`, the name T2 gives to `peru-district-select.test.tsx`. Its test «district search ignores accents and case and supports official codes within the selected province» asserts `filterDistricts`, which this task removes.
  - The district field title of section 14 replaces it, on the real component. In the province of Lima, typing «míRAflores» lists «Miraflores» and «San Juan de Miraflores», typing `150122` shows the empty text, and clearing the text lists every district of the province again.
  - The name match itself stays covered in `ui/location-combobox.test.tsx`.
- Shared: `shared/locations.ts` and its test. Documents: `docs/delivery.md`.
- Pattern to follow: the web `ui/location-combobox.tsx` for behavior and mobile `components/ui/option-selector.tsx` for style.

**Review:** final.

**Depends on:** T2.

### Final verification

The emulator checks of section 14, the bundle comparison of section 15 and the installed-app check of section 8. Results, screenshots and the contradiction with rule 5.7 (section 12) go in the pull request.

## 17. Questions decided by the review gate

1. **Is the country a single choice for the whole product, or does each company's country decide?**
   - **Answer:** a single choice in `shared/countries/`.
   - **Decided by:** the design reviewer, confirmed by the coordinator.
   - **Reason:** the definition asks for one point of selection and one time zone, and no second country exists.
   - **Discarded:** passing each company's country from composition to every use case and screen. It changes most delivery and order functions, contracts cannot receive it, and stores outside Peru would have no time zone.
2. **Do `department`, `province` and `district` stay as the general names of the levels?**
   - **Answer:** yes.
   - **Decided by:** the design reviewer, confirmed by the coordinator.
   - **Reason:** columns, JSON and installed apps use them.
   - **Discarded:** neutral names in code only (level 1, 2 and 3). It adds a translation at every boundary with no visible gain.

Both answers contradict rule 5.7 of the architecture guide. The final pull request asks the founder to confirm them and to update the rule (section 12).

**Decided without objection:**

- The country choice uses two files, a light one and one for the catalog, so pages without places do not load it.
- The `courier-upload-files` exception is closed.
- The app never shows the district code; the web zone list keeps it.
- In the app, selector options change from capitals to title case («Miraflores»), as on web. The closed button of the delivery form keeps its capitals.
- The app no longer finds a district by typing its code.
- Error texts stop naming Peru; their codes do not change.
- The CI check also covers wallet names and hand-written time zones, with the folders and matching of section 12.
- Buyer document formats stay in `shared/orders-billing.ts` as a listed exception.
