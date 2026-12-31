# Application Architecture

## Purpose

Organize the core backend and web app (`apps/core`) and the Expo mobile app (`apps/mobile`) by business features with the same responsibility boundaries, dependency rules, and feature hierarchy. Framework entry points and technical adapters differ by platform; business logic remains independent of them. Read these guidelines when planning, implementing, or refactoring.

## Repository Hierarchy

```text
shared/                              # Cross-app contracts, Result, money and other helpers
└── countries/                       # Country data shared by features or apps, one folder per country
apps/
├── core/
│   ├── app/                         # React Router web routes and components
│   ├── prisma/                      # Database schema and migrations
│   └── src/
│       ├── app.ts                   # Application creation and composition
│       ├── server.ts                # Process startup and shutdown
│       ├── worker.ts                # Background job worker (see event-bus.md)
│       ├── composition/             # Cross-feature wiring (event handlers, scheduled jobs)
│       ├── features/                # Business features
│       └── shared/                  # Reused code without a business owner
│           └── infrastructure/      # Shared connections and client setup
└── mobile/
    └── src/
        ├── app/                     # Expo routes and layouts
        ├── composition/             # Startup wiring outside Expo Router routes
        ├── features/                # Business features
        ├── shared/                  # Reused code without a business owner
        │   └── infrastructure/      # Shared clients and platform setup
        └── components/
            └── ui/                  # Generic presentation components
```

## Feature Hierarchy

Use business names such as `orders`, `inventory`, or `accounts`. Do not group unrelated business operations under technical feature names such as `services` or `managers`.

Feature responsibilities follow this hierarchy:

```text
features/
└── orders/
    ├── domain/                      # Business types, rules, and errors
    │   ├── order.ts
    │   ├── rules.ts
    │   └── errors.ts
    ├── application/                 # Application operations and dependencies
    │   ├── use-cases/
    │   │   └── create-order.ts
    │   └── ports/
    │       └── order-repository.ts
    ├── infrastructure/              # Feature-specific data and service adapters
    │   ├── order-repository.ts
    │   └── countries/               # Country rules and providers, only when the feature has them
    │       └── peru/
    ├── presentation/                # Platform input and output
    │   └── schemas.ts
    └── index.ts                     # Public feature exports, when consumed externally
```

These filenames illustrate responsibilities, not mandatory boilerplate. Create only required folders, files, and layers; do not add generic frameworks for hypothetical needs. For a small feature, application operations may live in `application/service.ts`; split them into `application/use-cases/` when independent operations or file size justify it. Do not create both merely to forward calls.

Use descriptive filenames in kebab case. Keep tests next to the behavior they verify, for example `rules.test.ts` or `create-order.test.ts`.

## Layers and File Ownership

### Domain

`domain/` owns business concepts, calculations, invariants, state transitions, and business errors. Rules must be pure and deterministic; provide changing values such as the current time as input when needed.

Domain code must not import UI libraries, server frameworks, database clients, storage SDKs, or other feature layers. Use plain data and functions by default. Add classes or value objects only when they serve a concrete need.

Purity alone does not make a function domain logic. Constructing or validating a transport payload belongs at the transport boundary, even when the function performs no I/O: presentation handles incoming API requests and outgoing API responses; infrastructure handles requests to and responses from remote services.

### Application

`application/` owns use cases: complete application intentions such as creating an order or loading an order history. A use case coordinates domain rules and the external capabilities it needs, accepts plain input, and returns plain output or meaningful application failures.

Application code must not construct concrete repositories or import HTTP request/reply objects, UI hooks, navigation objects, or technical clients.

`application/ports/` holds contracts for supplied repositories or external capabilities when named contracts are useful. A small dependency may be described inline with the use case. A port does not require a class, generic base repository, or dependency injection framework.

Model-backed steps are ports named by what they mean (for example `readIntent`, `extractRequests`, `chooseProducts` in `orders`), not by provider; the model, prompt version and provider clients are chosen by configuration in infrastructure, so replacing one step's model touches no other step and no business rule. Reason: the decisions stay pure and reviewable whatever model reads the words ([message-reader](message-reader.md)).

### Infrastructure

`features/<feature>/infrastructure/` implements the data access and external capabilities required by that feature. It owns queries, persistence, remote requests, serialization, source-specific mapping, and technical error translation.

```text
# Core implementation
features/orders/infrastructure/
└── order-repository.ts              # Database access

# Mobile implementation
features/orders/infrastructure/
└── order-repository.ts              # API access or local persistence
```

Add separate adapter files or subdirectories only when multiple real sources require them. Repositories must not decide business policy, orchestrate business workflows, render UI, navigate, or produce HTTP responses.

Application-wide `src/shared/infrastructure/` configures shared technical resources such as database connections, HTTP clients, storage, and logging. Feature-specific queries and endpoints belong in the feature adapter, not in shared client setup.

### Presentation

`presentation/` adapts platform input to use-case input and maps outcomes to platform output. It owns boundary validation and platform interaction, with different files in each application:

```text
# Core presentation
features/orders/presentation/
├── routes.ts                        # HTTP handlers and response mapping
└── schemas.ts                       # Request and response validation

# Mobile presentation
features/orders/presentation/
├── screens/
│   └── create-order-screen.tsx       # Feature screen and user interaction
├── components/
│   └── order-form.tsx               # Feature-specific UI
├── hooks/
│   └── use-create-order.ts          # Loading, errors, and operation invocation
└── schemas.ts                       # Form and boundary validation
```

Screens, hooks, and handlers must invoke application operations for business behavior. They must not query databases or implement domain rules. A mobile screen does not call business endpoints directly; a web screen asks core's JSON routes inside a query or a mutation and keeps page data in loaders and actions ([Requests from the browser](frontend-development.md#requests-from-the-browser)), while business rules stay in core. UI-only behavior, such as expanding a panel, stays in presentation and does not need a use case.

### Country Modules

Domain and application are country-agnostic. They own the general concept (a tax, a tax identifier, a document kind, a currency that comes from the company or configuration) and declare, as plain types, the interface for what varies by country: validating a tax identifier, computing the tax of a line, the document kinds and their rules, legal limits, geography levels. No country name, country literal, legal term of one country or branch on the country appears in `domain/`, `application/`, contracts, tables or columns.

Each country's data and rules implement those interfaces in the feature's infrastructure, grouped by country. The providers that serve only that country sit under it:

```text
features/invoicing/infrastructure/
├── sale-document-repository.ts      # Country-independent adapters stay at this level
└── countries/
    └── peru/
        ├── tax.ts                   # Implements the domain's tax interface
        ├── buyer.ts                 # Tax identifier formats and legal limits
        └── factpro/                 # Adapters of a provider that serves only this country

shared/countries/                    # Country data several features or both apps use
├── index.ts                         # The fixed country of time zone and wallets
├── locations.ts                     # Selects a place catalog by country, apart so pages without places do not load it
└── peru/
    ├── geography.ts                 # Place catalog
    ├── places.ts                    # The general place operations over that catalog
    ├── settings.ts                  # Country code and time zone
    └── wallets.ts
```

A country module is infrastructure: it implements contracts declared by `domain/` and `application/` and may import their types, general `shared/` code and `shared/countries/` of the same country. The files that hold rules stay pure, with no I/O, so they are tested as plain functions; the provider adapters under the country do the remote calls. A provider that serves several countries stays directly under `infrastructure/`. Root `shared/` has no layers, so country data with no single owner (geography, dial codes, time zone, wallets) lives in `shared/countries/<country>/`, behind a general interface declared in `shared/`.

Composition is the single place where a feature's country module is selected, by the company's country: the feature's composition file imports the country folders, returns the general interface (or nothing when the country is not supported) and supplies it to the use cases. Presentation receives it from composition; when browser code needs the rules, a separate composition file that imports no server code selects them. Supporting one country today is no exception: there is one implementation, selected in one place.

Data in root `shared/countries/` is selected by the company's country too. Places are read through `locationsFor(country)` in `shared/countries/locations.ts`, which returns the operations over that country's catalog (`createLocations` in [`shared/locations.ts`](../shared/locations.ts)), or nothing for a country without one. Core composition and persistence, the web routes (through `CountryPlaces`) and the mobile session (through `usePlaces`) select them; domain, use cases and components receive them and never ask which country it is. The public checkout uses the country of the store that owns the order. A company whose country has no catalog has no delivery zones and sees no places.

**Temporary shortcut:** time zone, phone default and wallets are fixed to Peru for every company, chosen once in `shared/countries/index.ts` and read by general `shared/` modules (`phone.ts`, `orders-date.ts`, `wallet-providers.ts`). Reason: Peru is the only country with this data. Adding a second country requires selecting them by the company's country. Only general `shared/` modules, composition files and country folders import `shared/countries/`; the exception is the selector `shared/countries/locations.ts`, which any layer outside domain and application may ask.

- **Light and heavy apart:** `index.ts` is light and `locations.ts` carries the place catalogs. Reason: pages that show no places, and the landing, read the time zone or phone default without loading a catalog.
- **One time zone per country,** read as `salesTimeZone` from [`shared/orders-date.ts`](../shared/orders-date.ts) and never written by hand. Reason: every store today sells in that zone, so a zone per store is not modeled.
- **Place levels:** `department`, `province` and `district` are the permanent uniform names of the three place levels in every country (in Chile `district` would hold the comuna); only the label shown on screen varies, as a translation with the country as context (`…district_CL`). Reason: columns, JSON and installed apps use them (rejected: level 1, 2 and 3 in code only, a translation at every boundary with no visible gain).
- **Two levels:** a country may use only department and province. Its catalog gives each province one stand-in district (`standsForProvince`), which forms hide and search skips, and choosing the province completes the place. Reason: the database requires a six-character district code (rejected: a migration making the third level optional in every table that stores one).
- **Place codes:** general code reads a place's parents from the catalog and does not cut them out of a code. The exception is the delivery settings persistence, which takes a courier agency's department from the first two characters of its district code, the size of the stored column. Codes are two, four and six digits.
- **Contracts:** JSON between server and apps checks places by the shape of their codes; whether a place exists is decided in the domain with the places of the company's country. Field names, stored codes and country values do not change. Reason: installed apps keep working without an update.

### Country-agnostic check

[`scripts/check-country-agnostic.mjs`](../scripts/check-country-agnostic.mjs) runs in CI and keeps country names out of the general code. It splits names into words, so `peruDistrict` is caught and `superuser` is not; it is a script of its own because `grep` cannot express that.

| Rule | Where |
| --- | --- |
| Country names (including wallet names and `PEN`/`PE` literals), in code, comments, texts and paths | `shared/`; core `app/components/`, `app/lib/` and `app/routes/`; mobile `components/` and `app/`; every layer of `delivery-settings`, `orders`, `courier-upload-files` and `customers` in both apps, and `domain/` and `application/` of every other feature |
| Hand-written time zone | All production code of core `app/` and `src/` and mobile `src/` |
| Invoicing's own legal terms | Invoicing's `domain/` and `application/` |

- Not checked: tests, stories, fixtures, fakes and `countries/` folders. The country names rule also skips composition files, which select country modules, and `app/storefront/`, whose texts are a store's own copy.
- Known limits: a name written with no separation (`perudistrict`) is not caught, and only `.ts`, `.tsx` and `.mjs` files are read, so data files such as the message reader's model text are not.
- Listed exceptions, each with its reason in the script: the lists of countries and currencies, the buyer document formats in `shared/orders-billing.ts`, the message reader's currency words and invoicing's test stand-in for country rules. An exception that no longer matches anything fails the check.

### Application Entry Points and Composition

Core `app.ts` creates the application, configures infrastructure, and registers feature routes. `server.ts` owns process lifecycle. Framework plugins may implement registration and resource lifecycle without moving business logic into plugins.

Mobile `src/app/` owns Expo routes and layouts; `src/composition/` holds startup wiring imported by the root layout, because Expo Router treats TypeScript files inside its route directory as routes. Feature providers and screens live in their presentation layer. Route files delegate feature-specific UI to those screens.

Composition creates concrete adapters, supplies them explicitly to use cases through function parameters or ordinary composition, and exposes those operations to presentation. This wiring belongs at application startup, root setup, or feature registration, not inside individual request handlers or screen render logic. Use a separate composition file only if the setup grows enough to need it.

## Dependency Direction

```text
presentation ──→ application ──→ domain
                       ↑
infrastructure ────────┘

composition ──→ presentation / application / infrastructure
```

The arrows describe allowed source dependencies, not runtime flow (entry point → use case → supplied adapter → data source). Application must not import concrete adapters.

- Domain has no dependency on other feature layers.
- Application may depend on domain.
- Infrastructure implements application contracts and may use domain types for mapping.
- Presentation consumes application operations and their data contracts.
- A country module (`infrastructure/countries/<country>/`) implements domain and application contracts. Domain and application never import a country module or `shared/countries/`; only composition files import a feature's country folder.
- A feature must not import another feature's internal files. Cross-feature access goes through the feature's `composition.ts` or a capability supplied from `src/composition/`. `index.ts` barrels that re-export internals are debt to remove, not a pattern to extend.
- Feature dependencies must remain acyclic. The feature owning an operation coordinates its dependencies.

These dependency rules are mandatory and non-negotiable. Every implementation and refactor must comply; convenience, reuse, and feature-specific documentation do not justify exceptions.

Dependency rules apply to types and schemas as well as executable code. Domain and application must not depend on transport DTOs, wire-format schemas, persistence models, or provider-specific representations, even when these are plain data or live in `shared/`. Inner layers define the contracts they need; adapters translate between those contracts and external representations.

Export only what other features or application entry points actually need. Do not expose repositories or technical clients through public exports just to bypass a boundary.

## Naming External Parties

Name every external party by the role it plays for the business, never by who it is: `taxAuthority`, `invoicingProvider`, `courier`, `paymentProvider`, `messagingChannel`. This covers government agencies, vendors, providers, platforms, and their codes, catalogs and field names. Reason: the business concept outlives the party; a name in a type, a column or a log field turns a provider change or a second country into a rename across every layer instead of one new adapter.

The external name must not appear in:

- Domain, application and country module identifiers, including ports, outcomes, error codes and messages.
- Contracts, API schemas, JSON fields and routes.
- Tables, columns, constraint names, and stored state or reason values.
- Log event names and log field names, in every layer.
- UI identifiers and i18n keys.
- Environment variables that configure a core rule.

It may appear in:

- The infrastructure adapter named after the party, its wire schemas, tests, fakes and fixtures, and its own environment variables. An adapter that serves one country sits under that country (`infrastructure/countries/peru/factpro/`).
- Composition, where the adapter is chosen.
- Identifying values: a catalog row, a value of a role-named field (`source: "whatsapp"`, `provider: "factpro"`), and user-facing text from i18n or configuration.
- Comments and documents that explain a mapping.

A value may say which party it is, never what happened in that party's terms: `provider: "factpro"` identifies; a state or reason such as `sunat_rejected` does not, and is written by role (`tax_authority_rejected`).

A country module (`infrastructure/countries/<country>/`, see "Country Modules") owns that country's rules and legal vocabulary, but names its agencies by role and never holds a provider's codes.

When the core must reason about a provider code, the adapter maps it to a neutral status (`taxAuthorityStatus: "pending" | "accepted" | "voided"`) and the core decides only on that status. The raw code is kept only when display or audit needs it, as opaque data (`taxAuthorityCode`): never branched on outside the adapter and never constrained by value in the database.

## Shared Code

Use a root-level `shared/`, alongside `apps/`, for types and code shared across applications. Each application's `src/shared/` holds code shared only within that app. Keep code in its owning feature whenever possible; move it to `shared/` only when multiple features or apps use it and it has no business owner. Generic UI primitives belong in `components/ui/`; feature-specific components stay in feature presentation.

In both `apps/core` and `apps/mobile`, shared authentication infrastructure and client setup belong in `src/shared/infrastructure/`. Core keeps Better Auth and Prisma there; mobile keeps its auth client, secure storage setup, and shared HTTP transport there. Feature-specific adapters remain in `features/<feature>/infrastructure/`. The `User` entity belongs in its own `features/users/` module.

Country data used by several features or by both apps lives in `shared/countries/<country>/`, behind a general interface in `shared/` and chosen in `shared/countries/` (see "Country Modules"). A general `shared/` module or contract carries no country name.

Do not use shared folders as a destination for unclassified code. Result types live in the root `shared/result.ts`; both apps import them with `import type { Result } from "@shared/result"`. Shared types use `import type` and must not depend on an application's framework or persistence models. Neither app imports the other's source. Feature entities remain in their owning feature.

## Validation, Security, and Failures

Validate external input at trust boundaries. Presentation validates request or form structure; domain and application code enforce business invariants. Adapters validate external service or stored data where its shape cannot be trusted. Static types do not replace runtime validation.

The API must independently enforce authentication, authorization, and authoritative business rules. Mobile validation provides user feedback and cannot serve as a security boundary. Database credentials and server secrets must never be supplied to mobile.

Application failures must describe the failed operation without embedding HTTP statuses, navigation actions, or UI messages. Presentation maps them into appropriate responses or user feedback. Unknown failures must remain observable and must not be silently converted into success.

For operations requiring atomic writes, the use case defines the consistency requirement and infrastructure implements it through the data source's transaction capabilities. A sequence of mobile requests cannot guarantee server-side atomicity. Add retries or offline synchronization only with an explicit requirement and a strategy for duplicates and failures.

## Implementation Workflow

1. Identify the business feature that owns the behavior.
2. Add or update domain rules where the behavior requires them.
3. Define the application operation and its minimal dependencies.
4. Implement the necessary infrastructure adapters.
5. Connect the operation through presentation and application composition.
6. Test each behavior in the layer that owns it.

Verify domain rules and use cases without starting a server or rendering UI. Test adapters against their actual data-access behavior and presentation for input/output translation where needed.

Reuse existing code, standard library functions, native capabilities, and installed dependencies before adding structure.
