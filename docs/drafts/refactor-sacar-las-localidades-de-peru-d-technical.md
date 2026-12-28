# Country-independent locations: technical design

**Status:** draft with open questions (section 17). Based on [refactor-sacar-las-localidades-de-peru-d.md](refactor-sacar-las-localidades-de-peru-d.md). Base: `main` at `af31b05e6`.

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
| How the country is chosen | One constant choice in `shared/countries/`, read through general modules, as `shared/wallet-providers.ts` already does. It is not looked up per company. Reason: every store uses Peru's time zone and phone default today, whatever its country, and a per-company lookup would leave the other countries without them. Question 1. |
| Why two choice files | `phone.ts` and `orders-date.ts` are used on pages that show no places, and the landing imports `phone.ts`. If one file chose everything, they would load the catalog too. A type ties both files to the same country, so they cannot disagree. |
| Browser code | It imports the general modules, never `shared/countries/`. This keeps memory `80d25a88` («browser code imports nothing from a country module»). No separate client composition file is needed for places. |
| Level names | `department`, `province` and `district` stay as the general names of the three levels. Columns and JSON already use them and neither can change. Question 2. |
| Unsupported country | One domain function in delivery-settings replaces the five repeated `!== "PE"` and `!== "PEN"` checks. Error codes stay the same. |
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
| Import rules | `.dependency-cruiser.cjs` in both apps | `inner-layer-imports-country-module` and `country-module-imported-outside-composition` already exist. |

Neither `shared/countries/` nor a `peru-district-multi-select` component exists today. The December inventory listed the second one.

## 4. Gaps this design closes

1. Peru's shared data has no country folder and no single place that chooses it.
2. General rules (area selection, coverage, preselection, search) carry Peru names and read parents by cutting codes.
3. Contracts, delivery and orders name Peru and branch on `"PE"` and `"PEN"`.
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

**How this is verified (A3), with the result in the pull request:**

1. The existing tests that parse core's answers with the released app's schemas (`released-app-contracts.fixture.ts`) pass without editing that file.
2. A one-off comparison: `z.toJSONSchema` (input side) of every schema exported by the `delivery-settings`, `quotations`, `orders` and `order-checkout` contracts, at the base commit and on the branch. The difference must be empty. The script is not kept.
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

**CI check.** `scripts/check-country-agnostic.sh` keeps invoicing's list of terms and adds a general one:

| Where | What it rejects |
| --- | --- |
| `domain/` and `application/` of every feature in both apps, `shared/contracts/`, `shared/*.ts`, both `components/` folders | `Peru` in any identifier, path or text; `"PE"`, `PEN`, `Lima`, `ubigeo`, `Yape`, `Plin` |
| `presentation/` of `delivery-settings`, `orders` and `courier-upload-files` in both apps | The same, except wallet names, which are user text there |
| All of `apps/` outside `countries/` folders | `America/Lima` |

- Tests, stories, fixtures and fakes are not checked.
- The match must not reject «superuser» or the language tag `es-PE`.
- Listed exceptions, each with its reason in the script: `shared/country.ts` and `shared/money.ts` (the lists of countries and currencies), and `shared/orders-billing.ts` (section 15).
- Comments count. The few that name Peru, Lima or a wallet are reworded.

**Import rule.** Both dependency-cruiser configurations add one rule: only `shared/*.ts`, composition files and country folders may import `shared/countries/`.

**Permanent documents**, in the same pull request: `architecture.md` («Country Modules»: general `shared/` modules read the chosen country), `delivery.md`, `checkout.md` and `dispatch-preparation.md` (the exception is closed). This draft and the definition are deleted on merge.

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
- `test("adding a department in the area selector absorbs its provinces and districts")`
- `test("removing a chip removes only that place")`

**Mobile**

- `test("typing in the district field filters the same list and choosing closes it")`
- `test("no option, summary or zone entry shows the district code")`
- `test("changing the department clears province and district and reports no district")`
- `test("leaving a field without choosing restores the chosen name")`
- `test("emptying a field clears its value and the levels below")`
- `test("a disabled selector keeps the chosen district and opens no list")`

**Core integration and web E2E:** no new tests. The delivery-settings, orders and checkout suites must stay green, including `checkout-location-a11y.spec.ts`.

**Manual, on the Android emulator:** the list with the keyboard open in «Nueva venta» and in the order's delivery, TalkBack on the three fields, and an app from `main` against the branch's core.

## 15. Limits and checks during implementation

- **Buyer document formats stay in `shared/orders-billing.ts`.** They are Peru rules, but they belong to billing, which this task leaves out. The CI exception names the file.
- **Not touched:** choices by country already made in composition (courier formats, name matching, wallet reader, invoicing), the message language for Brazil, the landing's content, and the `"PEN"` defaults in the mobile product forms, which are not about places.
- **The catalog loads once.** After `pnpm --dir apps/core build`, a name that only the catalog has (`CHILIQUIN`) must appear in exactly one client file, and the login page must not load it. The exported mobile bundle must contain it once. Both are compared with `main`.
- **Moves go in their own commit**, so the review reads them as moves.
- **Nested scroll on Android:** the options list needs `nestedScrollEnabled` inside the screen's `ScrollView`. Both screens already keep taps while the keyboard is open.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (shared, core, web, mobile names, CI check)
Wave 2: T2 (mobile selectors)
```

2 tasks, one per wave. Not one, because T1 is a rename that must not change behavior, and T2 changes what the seller sees; together they would also pass the size limit. Not three or more, because splitting T1 by app would need temporary aliases for the old names and a last task to remove them. They do not run in parallel because T2 is written on T1's names and touches the same mobile files.

### T1. Peru behind the general locations module

**Scope:** everything in sections 5 to 8 and 12: the Peru folder, the general modules, contracts, delivery and orders rules, time zone, wallets, web `DistrictSelector` and `AreaSelector`, import rule, CI check and permanent documents. On mobile, only the renames: `peru-district-select.tsx` becomes `district-selector.tsx` with the same behavior.

**Out of scope:** any change the seller or buyer can see, the mobile selectors, migrations, billing document formats.

**Acceptance criteria:**

1. `scripts/check-country-agnostic.sh` passes. Adding `const x = "PE"` to `orders/domain`, `PeruThing` to `shared/contracts` or `America/Lima` to a mobile screen makes it fail.
2. A company in `"US"` that opens zones gets `UNSUPPORTED_COUNTRY`, and one in `"PE"` with `USD` gets `INVALID_DELIVERY_SETTINGS`, as before.
3. An order delivered to `150122` stores and returns `country: "PE"`, `MIRAFLORES`, `LIMA METROPOLITANA` and `LIMA`, as before.
4. The contract comparison of section 8 has no differences, and `released-app-contracts.fixture.ts` is not edited.
5. The catalog appears in one client file, and the login page does not load it.
6. The checkout, orders and delivery zones tests pass in both apps with only imported names changed.
7. No migration and no `schema.prisma` change.

**Tests:** the unit titles for shared and core, and the existing suites of both apps, including integration and E2E.

**Files:** modifies the consumers of `peru-geography`, `peru-place-search`, `peru-location`, `peru-district-select`, `limaMidnightUtc`, `limaCalendarDay` and `America/Lima` (found with `grep`; about 90 production files, most of them one or two lines), `scripts/check-country-agnostic.sh`, both `.dependency-cruiser.cjs`, `apps/core/app/locales.ts` and four documents; creates the `shared/` files and web components of section 12; pattern to follow: `shared/wallet-providers.ts`.

**Review:** own. It touches the contract between web and mobile, and the rules that decide coverage and rates.

**Depends on:** nothing.

**Implementation notes:** where area operations stop cutting codes, read each parent through a per-code `Map` (like `provinceByCode`), never through `getProvince` or another linear search: these loops run inside the locked checkout transaction and on Hermes.

### T2. Search and choose in the same control on mobile

**Scope:** section 10: mobile `LocationCombobox`, `DistrictSelector` and `AreaSelector`, the zone list without the code, removal of `filterPeruDistricts` (renamed in T1) with its assertions, removal of unused texts, and the matching lines of `delivery.md`.

**Out of scope:** web, contracts, the closed district button of the delivery form, new texts.

**Acceptance criteria:**

1. In «Nueva venta», the seller touches «Provincia» with Lima as department, types «lim» and picks «Lima» in the same control. Then types «mira» in the district and picks «Miraflores». The quote is requested with `150122`.
2. No screen of the app shows `150122`. The zone list says «Miraflores».
3. Changing the department to Arequipa clears province, district and rate.
4. With a saved destination and the form busy, the three fields show it and do not open.
5. In the zone editor, searching and adding «Cusco» as a department and removing its chip work as before.
6. Orders and delivery zones tests keep their expected results; only the helper that operates the selector changes.
7. Emulator screenshots show both selectors open with the keyboard visible.

**Tests:** the mobile titles, `new-order-screen.test.tsx`, `order-delivery-screen.test.tsx`, `delivery-settings-screen.test.tsx` and `new-order-screen.integration.tsx`.

**Files:** modifies `district-selector.tsx`, `zone-entries.ts`, `delivery-zone-editor.tsx`, `delivery-form.tsx`, the delivery-settings `translations.ts`, `shared/locations.ts`, `docs/delivery.md` and the tests above; creates `components/ui/location-combobox.tsx` and `components/area-selector.tsx` with their tests; pattern to follow: the web `ui/location-combobox.tsx` for behavior and `components/ui/option-selector.tsx` for style.

**Review:** final.

**Depends on:** T1.

### Final verification

The emulator checks of section 14, the bundle comparison of section 15 and the installed-app check of section 8. Results and screenshots go in the pull request.

## 17. Open items and questions

1. Is the country a single choice for the whole product, or does each company's country decide?
   - (1) A single choice in `shared/countries/`. Recommended: it keeps today's behavior for every store and is how wallets already work. `docs/architecture.md` must then say that general `shared/` modules may read it, because today it says composition chooses by the company's country. A second country would need the choice to become per company.
   - (2) Per company, passed from composition to each use case and screen. It follows the current text of the document and prepares a second country. It changes the signature of most delivery and order functions and their tests, contracts cannot receive it, and stores outside Peru would need a time zone nobody has defined.

2. Do `department`, `province` and `district` stay as the general names of the levels?
   - (1) Yes. Recommended: columns and JSON use them and cannot change, so other names would need a translation at every boundary. It is an exception to rule 5.7 of the architecture guide, which asks for neutral level names.
   - (2) Neutral names in code only (level 1, 2 and 3). It follows the rule, but adds that translation in repositories, contracts and both apps, with no visible gain.

**Decided unless objected:**

- The country choice uses two files, a light one and one for the catalog, so pages without places do not load it.
- The `courier-upload-files` exception is closed.
- The app never shows the district code; the web zone list keeps it.
- In the app, selector options change from capitals to title case («Miraflores»), as on web. The closed button of the delivery form keeps its capitals.
- The app no longer finds a district by typing its code.
- The descriptive text of `UNSUPPORTED_COUNTRY` answers stops naming Peru; the code does not change.
- The CI check also covers wallet names and hand-written time zones.
- Buyer document formats stay in `shared/orders-billing.ts` as a listed exception.
