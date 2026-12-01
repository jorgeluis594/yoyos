# Social publications: technical design

**Status:** design closed, pending implementation. Based on [social-publications.md](social-publications.md) (product, closed) and [social-publications-data-model.md](social-publications-data-model.md) (data model approved by the founder, 2026-12-01). Base: `jorgeluis594/publicaciones-v1-registro-del-contenido` at `34be6458`.

## 1. Technical goal

When this is done, a seller panel user records, edits and deletes the company's social publications from three new React Router routes in `apps/core`, and sees them in a paginated list. Each write goes through a use case of the new `social-publications` feature. The use case applies the closed rules of networks, formats, duration and metrics from one shared module, then persists into `SocialPublication` and `SocialPublicationProduct` under company isolation. The closed lists and rules live in `shared/`, so the future mobile app and the sister analysis task only add. The wire schemas live in the feature's presentation until a mobile API exists.

```text
Browser (panel)                apps/core                                              PostgreSQL (RLS)
 list / form ──loader/action──▶ app/routes/social-publication-*.tsx
                                  │ parse with features/social-publications/presentation/schemas.ts
                                  ▼
                                features/social-publications/composition.ts
                                  │ use cases ── domain (rules from shared/social-publications.ts)
                                  ▼
                                infrastructure/social-publication-repository.ts ──────▶ SocialPublication
 product picker ──fetch──▶ GET /api/products (existing)                                 SocialPublicationProduct ──▶ Product
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Surface | Web only, in the core seller panel, through React Router loaders and actions like the other panel pages. No `/api/social-publications` route in this version (section 17, question 1). Recording from the mobile app is deferred with real risk; the product draft already flags it. |
| Feature and names | Feature folder `apps/core/src/features/social-publications/`. Models `SocialPublication` and `SocialPublicationProduct`, as the data model fixes them. Route paths `social-publications`, `social-publications/new` and `social-publications/:publicationId`, in English like `orders` and `products`. The catalog's publication code is not touched. |
| Data model | Taken as approved: tables, names, fields, types, keys, indexes and RLS are those of the data model draft, unchanged. Section 7 adds only what that draft leaves to implementation: the Prisma declaration, constraint names, the migration name and the row parser. |
| Data model draft | Kept as its own draft until ship. This document references it and does not repeat its tables. In the pull request that ships the feature, the product, data model and technical drafts are rewritten into one permanent `docs/social-publications.md`, and the three drafts are deleted ([documentation skill](../../.agents/skills/documentation/SKILL.md)). |
| Closed lists and rules | One module, `shared/social-publications.ts`, holds the four channels, the four content types, the formats each channel offers, the metrics each format offers, the limits, and the typed-number and duration parsers. The approved data model puts the valid list in `shared/`. Core's domain and the web form import it now; mobile will import it later. The database keeps `varchar(40)`, with no enum and no `CHECK` on the codes. |
| Wire schemas | They live in `apps/core/src/features/social-publications/presentation/schemas.ts`, not in `shared/contracts/` (section 8 states the conflict and how it is resolved). When the mobile task adds `/api/social-publications`, it moves the file to `shared/contracts/social-publications.ts` without changing its shapes. |
| Start time | The request carries the store-local calendar day and minute (`startedOn: "2026-11-30"`, `startedTime: "20:00"`). Core converts them to an instant with the store's zone and stores `startedAt`. Responses carry the instant plus the same two local fields. The zone is `salesTimeZone` (`America/Lima`) from `shared/orders-date.ts`, chosen in one place: the feature's composition. |
| One clock | The form's default «now» and the future check both use core's clock. The loader sends the current store-local day and minute, and the use case rejects `startedAt > clock()`. A start at the current minute is accepted because the stored start has zero seconds. |
| Idempotent create | The new-form loader generates the publication id with `crypto.randomUUID()`, as the manual sale does, and the form keeps it until the seller discards it. The use case follows `createCatalogOrder`: it reads the id before inserting, and if a concurrent insert wins the race it rolls back and reads again in a new transaction (section 11). A stored id of the company answers `SOCIAL_PUBLICATION_ALREADY_EXISTS`; the form shows «Esta publicación ya se registró.» with **Ver publicación**. An id stored by another company answers `ID_CONFLICT`. There is no idempotency table, header or savepoint. |
| Edit | Full replacement of the editable fields. The request carries every field; a `null` or absent metric or duration is stored as `NULL`, and the product set is replaced. Last save wins, with no version check (a closed product decision). |
| Delete | Hard delete; the product rows go by `ON DELETE CASCADE`. Deleting an id that no longer exists answers `SOCIAL_PUBLICATION_NOT_FOUND`, which the page shows as «Esta publicación ya estaba eliminada.». |
| Product references | The composite foreign key `(companyId, productId)` → `Product(companyId, id)` checks them inside the write transaction. Referential checks ignore RLS. Another company's product is rejected because the pair (own `companyId`, that product id) does not exist in `Product`, so the composite key is the protection and must not be reduced to `productId` alone. A violation answers `PRODUCT_NOT_FOUND`. There is no separate existence read. |
| Product picker | Reuses `GET /api/products?search=…&pageSize=20` (sort `recent`, name or SKU, hidden flag, `activeVariantCount`, thumbnail). No new endpoint. Requests are debounced (250 ms) and abortable, and the latest one wins, as in `use-catalog-search`. |
| Pagination | Offset pages of 20 (initial value, adjustable; a constant in `shared/social-publications.ts`), ordered `startedAt DESC, id ASC` and served by the index `(companyId, startedAt DESC, id)`. Rows and total are read in one read snapshot. A page beyond the last redirects to the last page. A `page` that is not a positive integer (`abc`, `0`, `-1`) redirects to the list without `page`, which is page 1. |
| Page after a write | Create redirects to the page that holds the new row, computed from its position in the same order. Edit returns to the page the seller came from (`?page=` carried by the form link). Delete returns to the same page, or to the last one if that page emptied. The notice travels as `?notice=created`, `saved`, `deleted` or `already-deleted`, as product pages use `?saved=1`. |
| Limits | 100 products per publication, a duration of 1 to 1440 minutes, metrics from 0 to 999 999 999. Initial values, adjustable, kept as constants in `shared/social-publications.ts`. The client needs them to disable picker rows, so they are not environment variables (an exception to guide 6.8). |
| Observability | One info event per committed write and one error event per technical failure, logged once; rejections are not logged (section 13). The adoption hypothesis (publications per active company per week) is read from `SocialPublication.createdAt`, not from logs. |
| Locales | Every text of the section, in `es` and `pt`, enters `app/locales.ts` in the first task, so later parallel tasks do not touch that file. |
| Sister task meeting point | `socialPublications` in `composition.ts` exposes the list and detail reads. The analysis adds its own range read beside them, and adds optional fields to the list item schema for its per-row numbers. The 24 h story lifetime and the analysis windows belong to the sister task. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Social publication concept | — | Does not exist: no table, type, route or text. |
| Catalog «Publicar catálogo» | `apps/core/app/components/catalog-publication-card.tsx`, `Company.catalogPublished` | Exists as another concept; unchanged. |
| Tenant tables pattern | `apps/core/prisma/migrations/20261201060721_add_variant_volume_prices/migration.sql` | Template to follow: `BEGIN`, `lock_timeout 3s`, a table with the `companyId` default, a composite FK, RLS enabled and forced, the policy, `COMMIT`. |
| `Product` unique `(companyId, id)` | `apps/core/prisma/schema.prisma` | Exists and is the target of the child's composite FK. Products are never deleted. |
| Tenant context | `withTenantIsolation`, `withinTransaction`, `withinReadSnapshot`, `afterTransactionCommit` in `apps/core/src/shared/infrastructure/persistance.ts` | Reused as is. The private layout already wraps panel loaders and actions in the company's isolation (`app/private-access.ts`). A failed statement marks the transaction scope aborted; later queries in that scope throw. |
| Idempotent create with a race re-read | `features/orders/application/create-catalog-order.ts` (read before insert; on `ORDER_ID_CONFLICT`, read again in a new transaction), `create-order.ts` (read before insert, P2002 → `ORDER_ALREADY_EXISTS`) | Pattern reused (section 11). |
| Loader-generated id | `apps/core/app/routes/order-new.tsx` | Pattern reused. |
| Lost response handling | `apps/core/app/routes/lost-response.ts` (`lostResponse`, `lostResponseStatus`) with a `clientAction` | Reused for «No se pudo guardar…» and «No sabemos si se registró…». |
| Unsaved changes dialog | `features/products/presentation/use-discard-guard.tsx`, `features/orders/presentation/use-unsaved-changes-guard.ts` | Reused («¿Descartar cambios?»). |
| Product list endpoint | `GET /api/products` in `features/products/presentation/api-routes.ts`; schemas `productListQuerySchema` and `productListResponseSchema` in `shared/contracts/products.ts` | Reused by the picker: search, `pageSize` up to 100, `hidden`, `activeVariantCount`, `image`, `total`. |
| Order product picker | `features/orders/presentation/product-picker-dialog.tsx`, `use-catalog-search.ts`, `product-picker-keyboard.ts` | The frame, search field, keyboard handling and states are reused. Its variant rows are not, and neither is the hook, which is wired to `GET /api/orders/catalog`; its debounce and abort pattern is copied. |
| List UI pieces | `DataTable`, `Pagination`, `PageHeader`, `ErrorState` in `app/components/ui/`, used by `app/routes/product-list.tsx` | Reused. |
| Store zone | `salesTimeZone`, `limaMidnightUtc`, `limaCalendarDay` in `shared/orders-date.ts` | The zone constant is reused; no helper turns a wall time into an instant. |
| Identity types | `CompanyId`, `UserId` in `shared/identity.ts`; each feature declares its access type in its use case (`OrderAccess` in `create-order.ts`) | Reused; the feature declares `SocialPublicationAccess` the same way. |
| Panel navigation | `app/routes/private-layout.tsx` (menu items, `active` union, breadcrumb) | Gets one item after **Ventas**. |
| Routes | `app/routes.ts`, where each panel route is declared twice (`public-*` and `localized-*` ids) | Gets three routes, each declared twice. |
| Texts | `app/locales.ts` (`es`, `pt`) | Gets a `socialPublications` block and one `nav` key. |
| Isolation tests | `scripts/run-tests.sh` runs integration tests as `core_app` against `core_test` | Integration tests run under real RLS. |

## 4. Gaps this design closes

1. No table for social publications or the products they show (section 7).
2. No closed list of channels, formats and metrics, and no rules that tie them (section 6).
3. No conversion from a store-local day and minute to an instant (section 6).
4. No use cases to record, edit, delete, list and read a publication (section 5).
5. No wire schemas for the panel's loaders and actions, and none to move to `shared/contracts/` later (section 8).
6. No panel section, no form, no picker for products without variants, no navigation item (section 12).
7. No test proving that two companies never see each other's publications (section 14).

## 5. Use cases

All of them live in `apps/core/src/features/social-publications/application/`, one file each.

`access` is `SocialPublicationAccess = Readonly<{ companyId: CompanyId; userId: UserId }>`. It is declared in `record-social-publication.ts`, as `OrderAccess` is declared in `create-order.ts`, and the other use cases import it from there. The types come from `shared/identity.ts`, and the routes build the access from the private user context.

Every dependency returns `Result`. Shared error shapes, declared in `application/errors.ts`:

```ts
type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type StoredDataError = Readonly<{ code: "INVALID_STORED_DATA"; message: string; publicationId: SocialPublicationId }>;
type NotFound = Readonly<{ code: "SOCIAL_PUBLICATION_NOT_FOUND"; message: string }>;
```

### `recordSocialPublication`

```ts
export type SocialPublicationAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type RecordSocialPublicationInput = SocialPublicationFields & Readonly<{ id: string }>;
export type RecordSocialPublicationError =
  | SocialPublicationRuleError
  | Readonly<{ code: "SOCIAL_PUBLICATION_ALREADY_EXISTS"; message: string; publicationId: SocialPublicationId }>
  | Readonly<{ code: "ID_CONFLICT" | "PRODUCT_NOT_FOUND"; message: string }>
  | PersistenceError;
export type RecordSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RecordSocialPublicationError>>) => Promise<Result<T, RecordSocialPublicationError>>;
  /** Whether the id is stored for the company; another company's row is invisible under RLS and reads as false. */
  publicationExists: (id: SocialPublicationId) => Promise<Result<boolean, PersistenceError>>;
  /** Fails with ID_CONFLICT on a primary-key violation (a concurrent insert of the same id, or another company's row) and with PRODUCT_NOT_FOUND on the product key. */
  insertPublication: (publication: SocialPublication) => Promise<Result<null, PersistenceError | Readonly<{ code: "ID_CONFLICT" | "PRODUCT_NOT_FOUND"; message: string }>>>;
  clock: () => Date;
  timeZone: string;
}>;
export async function recordSocialPublication(input: RecordSocialPublicationInput, access: SocialPublicationAccess, deps: RecordSocialPublicationDependencies): Promise<Result<SocialPublication, RecordSocialPublicationError>>
```

1. Build the publication with `buildSocialPublication(fields, { id, companyId, now: clock(), timeZone })` (domain). It parses the id, the format, the start (not after `now`), the duration, the metrics and the product ids. A rule failure returns without touching the database.
2. In one company transaction:
   - `publicationExists(id)`: if true, return `SOCIAL_PUBLICATION_ALREADY_EXISTS` with the id, writing nothing.
   - Otherwise, `insertPublication` inserts the row and its product rows.
   - A primary-key violation returns `ID_CONFLICT` as a failed `Result` and issues no further query, so `withinTransaction` rolls back. A product-key violation returns `PRODUCT_NOT_FOUND`, also rolled back.
3. If the transaction answered `ID_CONFLICT`, run `publicationExists(id)` again in a new transaction:
   - true → `SOCIAL_PUBLICATION_ALREADY_EXISTS`: a concurrent create with the same id committed first.
   - false → `ID_CONFLICT`: another company holds the id.
4. Return the built `SocialPublication`.

A caller that repeats automatically (a future mobile sync) maps `SOCIAL_PUBLICATION_ALREADY_EXISTS` to success by reading the publication with `getSocialPublication`; a person gets the conflict. In this version the only caller is a person.

### `editSocialPublication`

```ts
export type EditSocialPublicationInput = SocialPublicationFields & Readonly<{ id: string }>;
export type EditSocialPublicationError = SocialPublicationRuleError | NotFound | Readonly<{ code: "PRODUCT_NOT_FOUND"; message: string }> | PersistenceError;
export type EditSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, EditSocialPublicationError>>) => Promise<Result<T, EditSocialPublicationError>>;
  replacePublication: (change: SocialPublicationChange) => Promise<Result<null, NotFound | PersistenceError | Readonly<{ code: "PRODUCT_NOT_FOUND"; message: string }>>>;
  clock: () => Date;
  timeZone: string;
}>;
```

1. Build the change with `buildSocialPublicationChange` (domain, the same rules as create).
2. In one company transaction, `replacePublication`:
   - Updates the row by id. If no row is updated, it answers `SOCIAL_PUBLICATION_NOT_FOUND`.
   - Deletes the product rows not in the new set and inserts the missing ones.
   - A foreign-key violation answers `PRODUCT_NOT_FOUND`, and the transaction is rolled back.
3. Return `ok(null)`; the page redirects to the list.

### `deleteSocialPublication`

Input `{ id: string }`.

```ts
export type DeleteSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, NotFound | PersistenceError>>) => Promise<Result<T, NotFound | PersistenceError>>;
  deletePublication: (id: SocialPublicationId) => Promise<Result<"deleted" | "missing", PersistenceError>>;
}>;
```

An invalid id, or `"missing"`, answers `SOCIAL_PUBLICATION_NOT_FOUND`. The delete is one statement inside the company transaction the composition opens, so the commit log of section 13 hooks onto it with `afterTransactionCommit`. The cascade removes the product rows. Returns `ok(null)`.

### `listSocialPublications`

```ts
export type ListSocialPublicationsInput = Readonly<{ page?: number }>;
export type SocialPublicationPage = Readonly<{ items: readonly SocialPublicationSummary[]; page: number; pageSize: number; total: number; lastPage: number }>;
export type ListSocialPublicationsError = Readonly<{ code: "INVALID_PAGE"; message: string }> | PersistenceError | StoredDataError;
export type ListSocialPublicationsDependencies = Readonly<{
  readPage: (criteria: Readonly<{ offset: number; limit: number }>) => Promise<Result<Readonly<{ items: readonly SocialPublicationSummary[]; total: number }>, PersistenceError | StoredDataError>>;
}>;
```

1. `page` defaults to 1. A non-positive or unsafe page answers `INVALID_PAGE`. The loader never sends one: it redirects first (section 2, Pagination).
2. `readPage` reads the page and the total in one read snapshot. An empty page (an emptied or past-last page) skips the shown-products query, so the redirect that follows costs only the rows and the count.
3. Return the page with `lastPage = max(1, ceil(total / pageSize))`. The loader redirects when `page > lastPage`; the use case does not clamp.

### `getSocialPublication`

Input `{ id: string }`. Deps: `readPublication: (id) => Promise<Result<SocialPublicationDetail | null, PersistenceError | StoredDataError>>`. An invalid id answers `ok(null)`. An absent, deleted or other company's publication also answers `ok(null)`, which the page shows as «Esta publicación ya no existe.».

### `findSocialPublicationPage`

Input: the stored publication's `{ id, startedAt }`, which the create action already holds from `record`.

Deps: `countBefore: (position: Readonly<{ id: SocialPublicationId; startedAt: Date }>) => Promise<Result<number, PersistenceError>>`, which counts the rows ordered before it in the list order.

Output: `floor(count / pageSize) + 1`. The create action is the only caller. The create has already committed when it runs, so a failure here never fails the action: it is logged as `social_publication_read_failed` (`operation: "page_of"`) and the action redirects to page 1 with `notice=created`.

## 6. Domain and typing

### Shared rules: `shared/social-publications.ts`

Pure, with no framework. Core's domain and the web presentation import it, and mobile will later, as they do `shared/volume-prices.ts`. It belongs in `shared/` because the approved data model puts the valid list there and the product requires the same closed rules on every client and in core. It holds rules, not wire schemas: no Zod request or response shape lives here.

```ts
export const socialChannels = ["tiktok", "instagram", "whatsapp", "facebook"] as const;
export const socialContentTypes = ["live", "video", "photo", "story"] as const;
export const socialMetrics = ["viewCount", "saveCount", "shareCount"] as const;
export type SocialChannel = (typeof socialChannels)[number];
export type SocialContentType = (typeof socialContentTypes)[number];
export type SocialMetric = (typeof socialMetrics)[number];

/** Formats each channel offers, in the order the form shows them. */
export const contentTypesByChannel: Readonly<Record<SocialChannel, readonly SocialContentType[]>> = {
  tiktok: ["live", "video", "photo"],
  instagram: ["live", "video", "photo", "story"],
  facebook: ["live", "video", "photo", "story"],
  whatsapp: ["story"],
};

export function offersContentType(channel: SocialChannel, contentType: SocialContentType): boolean;
/** live, story: views; video/photo on tiktok and instagram: views, saves, shares; video/photo on facebook: views, shares. */
export function offeredMetrics(channel: SocialChannel, contentType: SocialContentType): readonly SocialMetric[];
export const offersDuration = (contentType: SocialContentType) => contentType === "live";

/** Initial values, adjustable. */
export const socialPublicationLimits = { maxProducts: 100, minDurationMinutes: 1, maxDurationMinutes: 1440, maxCount: 999_999_999, pageSize: 20 } as const;

/** «1200», «1 200», «1.200», «1,200» → 1200; empty → null. */
export function parseTypedCount(text: string): Result<number | null, Readonly<{ code: "NOT_WHOLE" | "NOT_DIGITS" | "TOO_LARGE"; message: string }>>;
/** Hours and minutes as typed → total minutes, or null when both are empty; minutes above 59 carry into hours. */
export function parseTypedDuration(hours: string, minutes: string): Result<number | null, Readonly<{ code: "NOT_WHOLE" | "OUT_OF_RANGE"; message: string }>>;
export const splitDuration = (totalMinutes: number) => ({ hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 });
```

The labels («Historia» on Instagram, «Estado» on WhatsApp) are texts, not rules. They live in each client's locales, keyed by content type, with a per-channel override for `story`.

### Store time: `shared/store-time.ts`

New, because no existing helper turns a wall-clock day and minute into an instant. It is country-agnostic and correct for any IANA zone, east or west of UTC, with or without daylight saving time: it receives the zone. The zone is chosen once, in `features/social-publications/composition.ts`, from `salesTimeZone`. The zone is a plain `string`; no `StoreTimeZone` type is created, because nothing validates it beyond `Intl`.

```ts
export type WallTime = Readonly<{ day: string; time: string }>;          // "2026-11-30", "20:00"
export function parseWallTime(day: string, time: string): Result<WallTime, Readonly<{ code: "INVALID_DATE" | "INVALID_TIME"; message: string }>>; // real calendar day, 00:00–23:59
/**
 * Let `naive` be the wall time read as UTC, `before` the zone's offset at `naive − 24 h` and `after` its offset at `naive + 24 h`.
 * Each offset gives a candidate `naive − offset`; a candidate is valid when the zone's offset at it is the one that produced it.
 * - One valid candidate (the ordinary case, and always when `before` equals `after`): that one.
 * - Two valid candidates (a repeated wall time, autumn): the earlier instant.
 * - None valid (a wall time inside a forward gap, spring): `naive − before`, which lands after the gap (02:30 → 03:30).
 * The offset therefore belongs to the resulting instant, not to the day's midnight, and the rule is the same east and west of UTC.
 */
export function wallTimeToInstant(wall: WallTime, timeZone: string): Date;
export function instantToWallTime(instant: Date, timeZone: string): WallTime;
```

### Feature domain: `features/social-publications/domain/social-publication.ts`

| Type | Why |
| --- | --- |
| `SocialPublicationId` | Branded UUID; keeps it apart from product and order ids in signatures. Parser `parseSocialPublicationId`. |
| `SocialFormat` | `{ channel; contentType: "live"; durationMinutes: DurationMinutes \| null } \| { channel; contentType: Exclude<SocialContentType, "live"> }`. A duration exists only on a live; the union makes a duration on a video unrepresentable. Built only by `parseSocialFormat`, which rejects a combination the channel does not offer. |
| `DurationMinutes` | Branded integer, 1 to 1440. |
| `TypedCount` | Branded integer, 0 to 999 999 999. |
| `SocialMetrics` | `Readonly<Record<SocialMetric, TypedCount \| null>>`. `null` means «not entered»; `0` is a typed zero. |
| `SocialPublication` | `{ id; companyId; format: SocialFormat; startedAt: Date; metrics: SocialMetrics; productIds: readonly ProductId[] }`. The aggregate the writes build. The database assigns `createdAt` and `updatedAt`, so they are not part of it. |
| `SocialPublicationChange` | `Omit<SocialPublication, "companyId">`: the full editable record of an edit. |
| `SocialPublicationFields` | The use case input: `{ channel: string; contentType: string; startedOn: string; startedTime: string; durationMinutes: number \| null; viewCount; saveCount; shareCount: number \| null; productIds: readonly string[] }`. Plain primitives the presentation schema has already validated. |
| `SocialPublicationDetail` | Domain read model of the edit form (`Date` fields); the wire projection is `SocialPublicationDetailWire` (section 8), a different name on purpose: the `SocialPublication` fields plus `products: readonly { id; name }[]` ordered by name (current names), `createdAt` and `updatedAt`. |
| `SocialPublicationSummary` | Read model of a list row: the publication's own fields plus `shownProducts: { count: number; firstNames: readonly string[] }`, with at most two names in alphabetical order. It is not the detail: a row needs two names, not up to 100. |
| `SocialPublicationRuleError` | `{ code: "INVALID_SOCIAL_PUBLICATION"; message; issue: "INVALID_ID" \| "UNKNOWN_CHANNEL" \| "UNKNOWN_CONTENT_TYPE" \| "CONTENT_TYPE_NOT_OFFERED" \| "INVALID_START" \| "FUTURE_START" \| "DURATION_NOT_OFFERED" \| "DURATION_OUT_OF_RANGE" \| "METRIC_NOT_OFFERED" \| "METRIC_OUT_OF_RANGE" \| "TOO_MANY_PRODUCTS" \| "DUPLICATE_PRODUCT" \| "INVALID_PRODUCT_ID"; field? }`. |

Rules (`domain/social-publication.ts`, pure, with `now` and `timeZone` as input):

- `buildSocialPublication(fields, context)` and `buildSocialPublicationChange(fields, context)` check, in this order:
  1. The id is valid, and the channel and content type are known.
  2. The channel offers the combination.
  3. The start parses as a store-local wall time and converts to an instant with `startedAt <= now`.
  4. A duration appears only on a live and is within range.
  5. Each non-null metric is offered by the format and is within range.
  6. The product ids are UUIDs, unique, and at most 100.
- No rule repairs input: a metric the format does not offer is rejected, not dropped. The web form sends only visible fields, so this rejection cannot be reached from it.

| Layer | Types and authority |
| --- | --- |
| `shared/social-publications.ts` | Closed lists, offers, limits, typed-text parsers. The authority on what exists. |
| `presentation/schemas.ts` (feature) | Wire shapes only (`z.infer`). Not imported by domain or application. Also the source of the types T2's components receive. |
| Feature domain | Branded types, `SocialFormat`, build rules. The authority on what is valid to store. |
| Application | Use cases; the clock and zone come in through `deps`. |
| Infrastructure | Rows ↔ domain, the strict row parser, Prisma error translation. |
| Presentation | The form draft (strings as typed), request building, display formatting. |

## 7. Persistence

Tables, columns, keys, indexes and RLS are exactly as in [social-publications-data-model.md](social-publications-data-model.md#tables). This section fixes what that draft leaves to implementation.

Prisma (`apps/core/prisma/schema.prisma`):

```prisma
model SocialPublication {
  id              String   @id @db.Uuid
  companyId       String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company         Company  @relation(fields: [companyId], references: [id])
  channel         String   @db.VarChar(40)
  contentType     String   @db.VarChar(40)
  startedAt       DateTime @db.Timestamptz(3)
  durationMinutes Int?
  viewCount       Int?
  saveCount       Int?
  shareCount      Int?
  createdAt       DateTime @default(now()) @db.Timestamptz(3)
  updatedAt       DateTime @updatedAt @db.Timestamptz(3)
  products        SocialPublicationProduct[]

  @@unique([companyId, id])
  @@index([companyId, startedAt(sort: Desc), id])
}

model SocialPublicationProduct {
  companyId     String            @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company       Company           @relation(fields: [companyId], references: [id])
  publicationId String            @db.Uuid
  publication   SocialPublication @relation(fields: [companyId, publicationId], references: [companyId, id], onDelete: Cascade)
  productId     String            @db.Uuid
  product       Product           @relation(fields: [companyId, productId], references: [companyId, id], onDelete: Restrict)

  @@id([companyId, publicationId, productId])
  @@index([companyId, productId])
}
```

`Company` and `Product` get only the back-relation arrays.

Migration `add_social_publications` is generated with `prisma migrate dev --create-only` and edited like the volume prices migration. It contains, in order:

1. `BEGIN; SET LOCAL lock_timeout = '3s';`
2. Both tables.
3. The checks:
   - `SocialPublication_durationMinutes_check CHECK ("durationMinutes" IS NULL OR "durationMinutes" BETWEEN 1 AND 1440)`.
   - `SocialPublication_viewCount_check`, `_saveCount_check` and `_shareCount_check`, each `IS NULL OR >= 0`.
4. The foreign keys.
5. `ENABLE` and `FORCE ROW LEVEL SECURITY`, with the policies `social_publication_company_isolation` and `social_publication_product_company_isolation`.
6. `COMMIT`.

The tables are new and empty: no backfill, no `CONCURRENTLY`.

Adding the foreign keys briefly takes `SHARE ROW EXCLUSIVE` on `Company`, the hottest tenant table, and on `Product`. Writes to either table queue behind the migration for at most the 3 s lock timeout. If a long writer holds one of them, the migration fails cleanly and is run again; that is a retry, not a failed deploy. No existing data is touched, and there is no production data to migrate.

Row parsing (`infrastructure/social-publication-rows.ts`): a strict Zod schema per read shape checks `channel` and `contentType` against the shared lists, that the combination is offered, that a duration appears only on a live, and that the counts are in range. A row that fails becomes `INVALID_STORED_DATA` with the publication id. It is logged once, here, and never mapped to a guess.

Queries live in `infrastructure/social-publication-repository.ts`. They use the `prisma` client under the tenant context, with an explicit `companyId` filter as well as RLS. Equality filters are on `uuid` columns, which are leakproof, so RLS does not stop index use.

| Operation | Query |
| --- | --- |
| `publicationExists` | `findFirst` by `companyId` and `id`, selecting `id`. |
| `insertPublication` | One nested `create` of the row with `products.createMany` (one stage, `insert_publication`). A P2002 on the primary key → `ID_CONFLICT`; a P2003 on the product key → `PRODUCT_NOT_FOUND`. Both return without another statement. Any other error → `PERSISTENCE_UNAVAILABLE`, logged at the composition boundary. |
| `replacePublication` | `updateMany` by `companyId` and `id`; a count of 0 → not found. The row lock serializes concurrent edits and deletes. Then a `deleteMany` of the products not in the set and a `createMany … skipDuplicates` of the set. |
| `deletePublication` | `deleteMany` by `companyId` and `id`; a count of 0 → `"missing"`. |
| `readPage` | Inside `withinReadSnapshot`: a `findMany` ordered `startedAt desc, id asc` with `skip`/`take`, plus a `count`. Then one raw query for the page's shown products, limited to the page's ids and skipped when the page has no rows. Its shape follows this table. |
| `readPublication` | The row plus all its products, joined to `Product` on `("companyId", id)` for `id` and `name`, ordered by name, then id. |
| `countBefore` | One statement: the count of rows with `"companyId" = $c AND "startedAt" >= $x AND ("startedAt" > $x OR id < $id)`. The `startedAt >= $x` bound is a range condition on the index. |

Shape of the `readPage` products query:

```sql
SELECT sp.id,
       (SELECT count(*) FROM "SocialPublicationProduct" spp WHERE spp."companyId" = sp."companyId" AND spp."publicationId" = sp.id) AS "count",
       names."firstNames"
FROM "SocialPublication" sp
CROSS JOIN LATERAL (
  SELECT array_agg(p.name ORDER BY p.name, p.id) AS "firstNames"
  FROM (SELECT p.name, p.id
        FROM "SocialPublicationProduct" spp
        JOIN "Product" p ON p."companyId" = spp."companyId" AND p.id = spp."productId"
        WHERE spp."companyId" = sp."companyId" AND spp."publicationId" = sp.id
        ORDER BY p.name, p.id LIMIT 2) p
) names
WHERE sp."companyId" = $companyId AND sp.id = ANY($pageIds::uuid[])
```

It is limited to the page's ids, uses the child's primary-key prefix `(companyId, publicationId)`, and joins `Product` on its unique `(companyId, id)`. `$pageIds` carries the `::uuid[]` cast, as orders' raw queries do. The worst case is 20 rows (publications) per page × 100 product lookups each.

## 8. Contracts between applications

**Where the schemas live, and the conflict this resolves.** The founder's recorded rule (repository memory, confirmed 2026-10-16; guide 5.2) is that `shared/contracts/` holds only JSON exchanged between core and mobile, and that a schema used only by the web lives in `features/<x>/presentation/schemas.ts`. With question 1 decided as option (1) (section 17), no app consumes these schemas over HTTP in v1; only core's own loaders and actions use them. Putting them in `shared/contracts/` would contradict that rule. Resolution: in v1 they live in `apps/core/src/features/social-publications/presentation/schemas.ts`. The mobile task that adds `/api/social-publications` moves the file to `shared/contracts/social-publications.ts` unchanged; it is a file move, not a change of shape. What mobile needs to stay consistent with core (closed lists, offers, limits, parsers) is already in `shared/social-publications.ts`, which the approved data model places there. The sister analysis consumes `composition.ts`, never these schemas.

Requests are strict. Responses are non-strict objects, so a later optional field does not break a shipped client (the convention of `shared/contracts/products.ts`).

```ts
// apps/core/src/features/social-publications/presentation/schemas.ts
const countSchema = z.number().int().min(0).max(socialPublicationLimits.maxCount).nullable();
export const socialPublicationWriteSchema = z.strictObject({
  channel: z.enum(socialChannels),
  contentType: z.enum(socialContentTypes),
  startedOn: z.iso.date(),                                   // store-local calendar day
  startedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), // store-local minute, 24 h
  durationMinutes: z.number().int().nullable(),
  viewCount: countSchema, saveCount: countSchema, shareCount: countSchema,
  productIds: z.array(z.uuid()).max(socialPublicationLimits.maxProducts),
});
export const recordSocialPublicationRequestSchema = socialPublicationWriteSchema.extend({ id: z.uuid() });
export const editSocialPublicationRequestSchema = socialPublicationWriteSchema;

const shownProductSchema = z.object({ id: z.uuid(), name: z.string() });
const publicationBaseSchema = z.object({
  id: z.uuid(), channel: z.enum(socialChannels), contentType: z.enum(socialContentTypes),
  startedAt: z.iso.datetime(), startedOn: z.iso.date(), startedTime: z.string(),
  durationMinutes: z.number().int().nullable(),
  viewCount: countSchema, saveCount: countSchema, shareCount: countSchema,
});
export const socialPublicationDetailSchema = publicationBaseSchema.extend({ products: z.array(shownProductSchema), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() });
export const socialPublicationListItemSchema = publicationBaseSchema.extend({ shownProducts: z.object({ count: z.number().int().nonnegative(), firstNames: z.array(z.string()).max(2) }) });
export const socialPublicationListSchema = z.object({ items: z.array(socialPublicationListItemSchema), page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative(), today: z.iso.date() });
/** The new form's defaults: core's clock in the store's zone, and the id the create will use. */
export const newSocialPublicationSchema = z.object({ id: z.uuid(), now: z.object({ day: z.iso.date(), time: z.string() }) });

/** Wire types: suffixed so they never share a name with the domain read models (`SocialPublicationDetail`, `SocialPublicationSummary`). */
export type SocialPublicationDetailWire = z.infer<typeof socialPublicationDetailSchema>;
export type SocialPublicationListItemWire = z.infer<typeof socialPublicationListItemSchema>;
export type SocialPublicationListWire = z.infer<typeof socialPublicationListSchema>;
export type NewSocialPublicationWire = z.infer<typeof newSocialPublicationSchema>;
export type SocialPublicationWriteRequest = z.infer<typeof socialPublicationWriteSchema>;

export const socialPublicationErrorCodes = ["INVALID_SOCIAL_PUBLICATION", "SOCIAL_PUBLICATION_ALREADY_EXISTS", "SOCIAL_PUBLICATION_NOT_FOUND", "PRODUCT_NOT_FOUND", "ID_CONFLICT", "PERSISTENCE_UNAVAILABLE"] as const;
export const socialPublicationActionErrorSchema = z.object({ code: z.enum(socialPublicationErrorCodes), issue: z.string().optional(), field: z.string().optional(), publicationId: z.uuid().optional() });
```

| Side | Validates |
| --- | --- |
| Web action | The posted `publication` JSON field, with the request schema; on failure it answers `INVALID_SOCIAL_PUBLICATION` without calling the use case. Its answer, with `socialPublicationActionErrorSchema`. |
| Web loader | Its projection, with the list, detail or new schema, before returning it. |
| Core use case | All business rules again; it does not trust the schema for them. |
| Future mobile routes | The same schemas, moved to `shared/contracts/`. The HTTP mapping they will use: `INVALID_SOCIAL_PUBLICATION` 400, `SOCIAL_PUBLICATION_ALREADY_EXISTS` 409, `SOCIAL_PUBLICATION_NOT_FOUND` 404, `PRODUCT_NOT_FOUND` 400, `ID_CONFLICT` 409, `PERSISTENCE_UNAVAILABLE` 503. |

Meeting point with the sister task: it adds optional fields to `socialPublicationListItemSchema` and a range read to the composition. Nothing here changes shape when it arrives.

## 9. Events and cross-feature integration

No event: nothing reacts to a publication in this version, and the sister analysis reads at its own time.

| Capability | Direction | How |
| --- | --- | --- |
| Product search for the picker | Browser → products | The existing `GET /api/products`, parsed with `productListResponseSchema`. |
| Product existence and names | social-publications → the `Product` table | The composite FK on write, and a join on read, inside the feature's own queries. The feature reads only `Product.name` and calls no products code, as orders' own repository reads product data. |
| Publications for the analysis | sister task → social-publications | Through `socialPublications` in `composition.ts`, never through the repository. |

## 11. Transactions and concurrency

**Record.** This mirrors `createCatalogOrder`. It is chosen over `withinSavepoint` because it reuses the existing pattern and needs no savepoint (guide 1.2).

1. `withinTransaction` under the company context.
2. `publicationExists(id)`: if the id is stored, the call returns `SOCIAL_PUBLICATION_ALREADY_EXISTS` and nothing is written.
3. Insert the publication row and its product rows.
4. Commit.
5. On a primary-key violation, the adapter returns `ID_CONFLICT` without another statement. That is required: PostgreSQL has aborted the transaction and any further query would throw. `withinTransaction` then rolls back. The use case reads the id again in a new transaction: visible means `SOCIAL_PUBLICATION_ALREADY_EXISTS`, invisible means `ID_CONFLICT`.
6. A product-key violation returns `PRODUCT_NOT_FOUND` the same way and rolls back.

| Situation | Result |
| --- | --- |
| Repeat after a lost response (the first create committed) | Step 2 finds the id → `SOCIAL_PUBLICATION_ALREADY_EXISTS`, one row. |
| Double submit, both in flight | Both pass step 2. The second insert waits on the key, then fails with P2002 once the first commits. The re-read sees the row → `SOCIAL_PUBLICATION_ALREADY_EXISTS`, one row. |
| Id taken by another company | Step 2 sees nothing under RLS. The insert fails with P2002, and the re-read sees nothing → `ID_CONFLICT`, shown with the generic «No pudimos guardar…». |
| Same channel, format and start with different ids | Two publications, as the product allows. |

**Edit.**

1. `withinTransaction`.
2. `UPDATE` the row by company and id, which takes a row lock until commit. If no row matches, the edit answers not found and nothing is written.
3. Delete the removed product rows and insert the added ones.
4. Commit.

An edit concurrent with another edit waits for the first and overwrites it: last save wins. An edit concurrent with a delete either finds no row (not found), or blocks the delete until it commits, after which the delete removes it.

**Delete.** One statement inside a `withinTransaction` that the composition opens, so the commit log has a transaction to wait on. Deleting twice: the second answers `"missing"`.

**List.** One read snapshot for the rows, the total and the shown products, so the count matches the rows.

## 12. Code organization

```text
shared/
├── social-publications.ts                 # closed lists, offers, limits, typed-text parsers (T0)
├── social-publications.test.mjs
├── store-time.ts                          # wall time ↔ instant in a given zone (T0)
└── store-time.test.mjs
apps/core/prisma/
├── schema.prisma                          # two models, back-relations (T0)
└── migrations/<ts>_add_social_publications/migration.sql
apps/core/src/features/social-publications/
├── domain/social-publication.ts (+ .test.ts)                     # T1
├── application/                                                  # T1
│   ├── errors.ts
│   ├── record-social-publication.ts (+ .test.ts)   # declares SocialPublicationAccess
│   ├── edit-social-publication.ts (+ .test.ts)
│   ├── delete-social-publication.ts (+ .test.ts)
│   ├── list-social-publications.ts (+ .test.ts)
│   ├── get-social-publication.ts
│   └── find-social-publication-page.ts
├── infrastructure/                                               # T1
│   ├── social-publication-rows.ts (+ .test.ts)
│   └── social-publication-repository.ts (+ .integration.test.ts)
├── presentation/
│   ├── schemas.ts                                  # T0: wire schemas and their inferred types
│   ├── social-publication-draft.ts (+ .test.ts)    # T2: form draft, switching rules, request building, dirty check
│   ├── social-publication-display.ts (+ .test.ts)  # T2: «Ayer, 20:00», «1 h 30 min», «1 200 vistas», «+3 más», row accessible name
│   ├── social-publication-form.tsx (+ .test.tsx)   # T2: network and type groups, date and time, duration, chips, metrics, actions
│   ├── use-product-search.ts (+ .test.ts)          # T2: debounced, abortable GET /api/products, latest answer wins
│   ├── shown-products-picker.tsx (+ .test.tsx)     # T2: picker dialog
│   └── social-publication-outcome.ts (+ .test.ts)  # T2: action answer or lost answer → notice, field error, link
└── composition.ts                                  # T1: `socialPublications`
apps/core/app/                                      # T3
├── routes/social-publication-list.tsx (+ .test.ts, .test.tsx)
├── routes/social-publication-new.tsx (+ .test.ts)
├── routes/social-publication-edit.tsx (+ .test.ts, .test.tsx)
├── routes.ts                              # three routes, public and localized ids
├── routes/private-layout.tsx              # menu item with the Megaphone icon after Ventas, `active`, breadcrumb
└── locales.ts                             # T0: `socialPublications` block and `nav.socialPublications`, es and pt
apps/core/tests/e2e/social-publications.spec.ts     # T3
```

`composition.ts` wires the repository functions, `withinTransaction` (for record, edit and delete), `() => new Date()`, `salesTimeZone` and the logging of section 13. It exports:

```ts
export const socialPublications = {
  record: (input: RecordSocialPublicationInput, access: SocialPublicationAccess) => …,
  edit: (input: EditSocialPublicationInput, access: SocialPublicationAccess) => …,
  delete: (input: Readonly<{ id: string }>, access: SocialPublicationAccess) => …,
  list: (input: ListSocialPublicationsInput, access: SocialPublicationAccess) => …,
  get: (input: Readonly<{ id: string }>, access: SocialPublicationAccess) => …,
  pageOf: (position: Readonly<{ id: SocialPublicationId; startedAt: Date }>, access: SocialPublicationAccess) => …,
  /** Core's current day and minute in the store's zone, for the form default and the list's «Hoy»/«Ayer». */
  now: () => instantToWallTime(new Date(), salesTimeZone),
};
```

**Routes.**
- The loader and action of each page call `socialPublications` and build the projection with `presentation/schemas.ts`.
- Actions receive the form as one JSON field, `publication`, as in `order-new.tsx`.
- Each form route has a `clientAction` with `lostResponse`:
  - `offline` → «No se pudo guardar…».
  - `in-doubt` → «No sabemos si se registró…» on create, or «…se guardó…» on edit.
  - A delete in doubt → «No se pudo eliminar…».
- There is no automatic existence check after a lost create: the seller repeats, and the id makes the repeat safe.
- Every known outcome of a use case comes back as action data with status 200 (never a thrown 5xx, which `lostResponse` would read as in doubt), mapped in `social-publication-outcome.ts`:

| Answer | Create | Edit | Delete |
| --- | --- | --- | --- |
| Success | Redirect, `notice=created`, the new row's page | Redirect, `notice=saved`, the page the seller came from | Redirect, `notice=deleted`, same page |
| `INVALID_SOCIAL_PUBLICATION` with `FUTURE_START` | Message under **Hora** | Same | — |
| `SOCIAL_PUBLICATION_ALREADY_EXISTS` | «Esta publicación ya se registró.» with **Ver publicación** | — | — |
| `SOCIAL_PUBLICATION_NOT_FOUND` | — | «Esta publicación ya no existe.» with **Volver a publicaciones** (the product's «edit of a publication deleted elsewhere») | Redirect, `notice=already-deleted` |
| `PERSISTENCE_UNAVAILABLE` | «No sabemos si se registró. Revisa tu conexión e inténtalo otra vez.» (a failed commit can leave it saved; repeating is safe) | «No sabemos si se guardó…» | «No se pudo eliminar. Revisa tu conexión e inténtalo otra vez.» under **Eliminar publicación** |
| Any other rejection (`PRODUCT_NOT_FOUND`, `ID_CONFLICT`, other rule issues, malformed body) | «No pudimos guardar la publicación. Recarga la página e inténtalo otra vez.» | Same | Same reload message |

**Form.**
- The form uses React Hook Form with a Zod resolver over the draft (strings as typed), per [frontend development](../frontend-development.md).
- Hidden fields keep their values in the draft; `buildRequest` sends only the fields the chosen format offers.
- On the edit page, **Guardar cambios** compares the built request with the one built from the loaded detail.

**T2 component props** are typed only from T0's files: the `z.infer` types of `presentation/schemas.ts` (`SocialPublicationDetailWire` for the edit form, `SocialPublicationListItemWire` for display, `SocialPublicationWriteRequest` for the built request) and `shared/social-publications.ts`. They never import from the feature's `domain/` or `application/`, so T2 does not depend on T1.

**Picker search.** `use-product-search.ts` copies the request discipline of `use-catalog-search`: a 250 ms debounce, an `AbortController` per request, the latest request winning, and only the empty text cached while the dialog is open. Responses are parsed with `productListResponseSchema`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `social_publication_changed` | info | `composition.ts`: registered with `afterTransactionCommit` on the success of the write adapter itself (`insertPublication` ok, `replacePublication` ok, `deletePublication` answering `"deleted"`), as `createConfiguredCatalogOrder` marks `inserted`; never on the transaction wrapper, so the re-read transaction after `ID_CONFLICT` logs nothing | `["companyId", "userId", "publicationId", "operation", "channel", "contentType", "productCount", "metricCount", "durationMs"]`. For a delete, only `companyId`, `userId`, `publicationId`, `operation` and `durationMs`. |
| `social_publication_write_failed` | error | `composition.ts` transaction boundary, on a technical failure (`PERSISTENCE_UNAVAILABLE` or a thrown error) | `["companyId", "userId", "publicationId", "operation", "stage", "errorCode", "durationMs", "err"]` |
| `social_publication_read_failed` | error | List and edit loaders, only on `PERSISTENCE_UNAVAILABLE` or a thrown error | `["companyId", "operation", "errorCode", "err"]` |
| `social_publication_invalid_stored_data` | error | `social-publication-rows.ts` parser, the only place this fact is logged | `["companyId", "publicationId", "field"]` |

- `operation` is `record`, `edit` or `delete` for writes, and `list`, `get` or `page_of` for reads.
- `stage` names the failing statement: `exists`, `insert_publication` (the row and its products are one nested statement), `update_publication`, `replace_products` or `delete_publication`.
- A loader that receives `INVALID_STORED_DATA` shows the load error and does not log again; the parser already logged it.
- Rejections (rule errors, already exists, not found, product not found, id conflict) return a `Result` without a log.
- Never logged: metric values, the start time, product names or ids, request bodies.

## 14. Tests

### Unit (Vitest, and `node --test` for `shared/`)

`shared/social-publications.test.mjs`
- `test("whatsapp offers only story and tiktok offers no story")`
- `test("a live and a story offer views only")`
- `test("a facebook video offers views and shares but not saves")`
- `test("a tiktok or instagram photo offers views, saves and shares")`
- `test("reads 1200, 1 200, 1.200 and 1,200 as the same count")`
- `test("rejects 1,5 and 1.2 as not whole")`
- `test("rejects 1.2k, 1k, mil and a sign as not digits")`
- `test("rejects a count above 999 999 999")`
- `test("reads an empty count as not entered and 0 as zero")`
- `test("carries 90 minutes into 1 h 30 min and 2 h 90 min into 3 h 30 min")`
- `test("counts an empty hours or minutes field as zero when the other is filled")`
- `test("rejects a duration of zero and one above 24 hours, also after carrying")`
- `test("reads both duration fields empty as no duration")`

`shared/store-time.test.mjs`
- `test("turns 2026-11-30 20:00 in America/Lima into 2026-12-01T01:00:00Z")`
- `test("turns an instant back into the same Lima day and minute")`
- `test("rejects 2026-02-30 and 24:00")`
- `test("uses the offset of the resulting instant on a daylight saving day: 2026-03-08 20:00 in America/New_York is 2026-03-09T00:00:00Z")`
- `test("resolves 02:30 inside the America/New_York spring gap of 2026-03-08 to 03:30 local time, 2026-03-08T07:30:00Z")`
- `test("resolves 02:30 inside the Europe/Berlin spring gap of 2026-03-29 to 03:30 local time, 2026-03-29T01:30:00Z")`
- `test("resolves the repeated 02:30 of 2026-10-25 in Europe/Berlin to its earlier instant, 2026-10-25T00:30:00Z")`
- `test("resolves the repeated 01:30 of 2026-11-01 in America/New_York to its earlier instant, 2026-11-01T05:30:00Z")`

`domain/social-publication.test.ts`
- `test("builds a publication with only channel, type and start")`
- `test("rejects a start one minute after now and accepts the current minute")`
- `test("accepts any past start, years back")`
- `test("rejects a whatsapp live and a tiktok story")`
- `test("rejects a duration on a video")`
- `test("rejects saves on a facebook video instead of dropping them")`
- `test("rejects a repeated product and a 101st product")`
- `test("rejects an unknown channel code")`

`application/*.test.ts` (with fakes)
- `test("record saves the publication built from the fields and returns it")`
- `test("record writes nothing when the start is in the future")`
- `test("record answers already exists without inserting when the id is already stored in the company")`
- `test("record answers already exists when the insert conflicts and the re-read finds the id")`
- `test("record answers id conflict when the insert conflicts and the re-read does not find the id")`
- `test("record answers product not found when a product key fails")`
- `test("edit answers not found when the row is gone and writes nothing")`
- `test("delete answers not found for an id already deleted")`
- `test("list defaults to page 1 of 20 and reports the last page")`
- `test("list rejects page 0")`
- `test("list reports an empty company as one page with no rows")`

`get-social-publication.ts` and `find-social-publication-page.ts` have no unit test of their own. They only delegate: the repository integration tests (`readPublication`, `countBefore`) and the route tests cover them.

`infrastructure/social-publication-rows.test.ts`
- `test("reports a stored channel outside the list as invalid stored data")`
- `test("reports a stored duration on a story as invalid stored data")`
- `test("keeps a stored null count as not entered and 0 as zero")`

`presentation/social-publication-draft.test.ts`
- `test("choosing whatsapp selects story")`
- `test("switching instagram story to tiktok clears the type")`
- `test("switching instagram video to facebook keeps the type and hides saves, and switching back shows 35 again")`
- `test("builds the request without saves for a facebook video typed with saves")`
- `test("builds the request without duration for a video typed as a live of 2 h")`
- `test("an edit with no change is not dirty")`

`presentation/social-publication-display.test.ts`
- `test("labels a start of today as Hoy, 20:00, yesterday as Ayer, 20:00 and an older one as 28 nov, 20:00")`
- `test("adds the year to a start of another year")`
- `test("formats 120 minutes as 2 h, 90 as 1 h 30 min and 45 as 45 min")`
- `test("shows Duración sin registrar for a live without duration and nothing for a photo")`
- `test("shows 1 vista, 0 guardados and 1 200 vistas, and Sin métricas when none was entered")`
- `test("shows two product names and +3 más")`
- `test("names the row link TikTok, Live, ayer 20:00")`

`presentation/use-product-search.test.ts`
- `test("sends one request after typing casaca quickly")`
- `test("drops the answer of an older search that arrives after a newer one")`

`presentation/social-publication-form.test.tsx` and `shown-products-picker.test.tsx`
- `test("labels the time Hora de inicio for a live and Hora otherwise")`
- `test("moves between networks with the arrow keys")`
- `test("shows 8 chips and Ver los 23 productos with 23 products")`
- `test("disables unticked rows and says the maximum at 100 products")`
- `test("unticking in the picker removes the chip")`
- `test("reopening the picker shows the three chosen products ticked and Listo · 3 elegidos")`
- `test("marks hidden products Oculto and products without active variants Sin variantes activas")`
- `test("shows Mostrando los primeros 20 when the search has more")`
- `test("shows No encontramos \"casaca\" when the search has no results")`
- `test("shows No se pudo cargar el catálogo with Reintentar when the search fails, and Reintentar searches again")`
- `test("rewrites 90 in Minutos as 1 h 30 min when leaving the field")`
- `test("while saving, every action is disabled and the pressed one reads Registrando…, Guardando… or Eliminando…")`
- `test("leaving the form with changes asks ¿Descartar cambios? and Seguir editando keeps every value")`
- `test("leaving the form without changes does not ask")`
- `test("an edit without changes shows Guardar cambios disabled with No hay cambios por guardar")`
- `test("a failed delete shows No se pudo eliminar under Eliminar publicación in a live region and keeps the form")`

`presentation/social-publication-outcome.test.ts`
- `test("maps a lost answer before sending to the connection message")`
- `test("maps a lost create answer to No sabemos si se registró")`
- `test("maps already exists to Esta publicación ya se registró with Ver publicación")`
- `test("maps a future start to the message under the time field")`
- `test("maps not found on an edit to Esta publicación ya no existe with Volver a publicaciones")`
- `test("maps persistence unavailable on a create to No sabemos si se registró and on a delete to No se pudo eliminar")`
- `test("maps any other rejection to the reload message")`

`app/routes/social-publication-*.test.ts(x)`
- `test("the list loader redirects a page beyond the last to the last page")`
- `test("the list loader redirects page=abc and page=0 to the list without page")`
- `test("the list shows no page control with 20 publications and shows it with 21")`
- `test("the list shows the empty state for a company with no publications")`
- `test("the list shows No pudimos cargar tus publicaciones with Reintentar on a load failure, never the empty state")`
- `test("the new loader returns core's Lima day and minute and a fresh id")`
- `test("the create action redirects to the page holding the new row with notice created")`
- `test("the edit action redirects to the page the seller came from with notice saved")`
- `test("the delete action of an already deleted publication redirects with notice already-deleted")`
- `test("the create action answers invalid for a malformed publication field without calling the use case")`
- `test("the edit loader shows Esta publicación ya no existe for an unknown id")`
- `test("the edit page shows No pudimos cargar la publicación with Reintentar when its load fails")`
- `test("the create action redirects to page 1 with notice created when locating the new row fails after the commit")`
- `test("the edit action of a publication deleted elsewhere answers not found as data, not as an error response")`

### Core integration (real database, `core_app` role)

`infrastructure/social-publication-repository.integration.test.ts`
- `test("stores and reads back a publication with null metrics, a typed zero and no products")`
- `test("stores a start as the instant and reads it back with millisecond precision")`
- `test("recording the same id twice in sequence answers already exists the second time and leaves one row")`
- `test("recording the same id twice concurrently commits one and answers already exists to the other, leaving one row")`
- `test("recording with another company's publication id answers id conflict and stores nothing")`
- `test("recording with another company's product answers product not found and stores nothing")`
- `test("an edit replaces the product set and clears metrics sent as null")`
- `test("deleting a publication removes its product rows")`
- `test("lists newest start first and keeps rows with the same start in a stable order across pages")`
- `test("lists the two alphabetical product names and the product count, with current product names")`
- `test("counts the rows before a publication, including same-start rows with a smaller id, to place it on its page")`
- `test("with publications of two companies, each company's list, detail, edit and delete see and change only its own")`

The record tests run through `socialPublications.record`, so they cover the use case's re-read and the real transaction behavior, not only the adapter.

### Web E2E (happy path only)

`tests/e2e/social-publications.spec.ts`
- `test("seller registers yesterday's 2 h TikTok live, adds 1.200 views, and deletes it")`

### Pending manual checks

- At 390 px in a phone browser: menu → **Publicaciones en redes** → register a WhatsApp status with no horizontal scroll and targets of at least 44 px.
- With the computer in another time zone and its clock 3 minutes ahead: the default time saves, and the list shows the Lima time typed.
- With a screen reader: the row link reads «TikTok, Live, ayer 20:00», and the connection failure under **Eliminar publicación** is announced.
- After applying the migration: `\d "SocialPublication"` and `\d "SocialPublicationProduct"` show the checks, the index `(companyId, startedAt DESC, id)`, RLS enabled and forced, and the policies. This is a check of the migration, not a new per-table isolation test, which the database-migrations skill does not require.

## 15. Limits and checks during implementation

- Out of scope:
  - Any `/api/social-publications` route.
  - MCP tools, mobile screens and events.
  - The analysis and its `Chat` index (sister task).
  - A free-text note and a link (product decisions).
- The data model draft still says «`post` and `story`» where it means the formats other than live; the codes are `live`, `video`, `photo` and `story`. Promotion at ship writes the current wording.
- Verify that `GET /api/products` searches by SKU as well as by name, partially and case-insensitively, as the product list's search label says. If it does not, the picker states only what it matches, and the difference is reported in the pull request, not fixed here.
- `shared/` uses Zod 4.6, which has `z.iso.date()` and `z.iso.datetime()`.
- Verify that Prisma emits `startedAt DESC` in the generated index; if it does not, edit the generated SQL.
- `@updatedAt` is set by Prisma on `update`. Confirm with the round-trip test that `updateMany` sets it in the Prisma version in use.
- A sibling branch touching `schema.prisma` or the migration history merges after a rebase: whichever merges second regenerates its migration and never edits an applied one.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 Foundation
Wave 2:  T1 Records in core   ‖   T2 Form, picker and display
Wave 3:  T3 Panel pages and navigation
```

File ownership, so that tasks in the same wave never touch the same file:

| Files | Owner |
| --- | --- |
| `schema.prisma`, migration, `shared/social-publications.ts`, `shared/store-time.ts`, `app/locales.ts`, `features/social-publications/presentation/schemas.ts` | T0 |
| The feature's `domain/`, `application/`, `infrastructure/`, `composition.ts` | T1 |
| The feature's `presentation/` except `schemas.ts` | T2 |
| `app/routes/social-publication-*`, `app/routes.ts`, `private-layout.tsx`, `tests/e2e/social-publications.spec.ts`; adjustments to T2 files found while wiring | T3 |

A task that needs a change in a file it does not own (a missing locale key, a schema field) reports it to the coordinator. It does not edit the file during the wave.

**Exception to guide 9.1 (tasks not split by layer).** T1, T2 and T3 split the flow by layer, so no task in wave 2 leaves a flow a seller can use from end to end. The reasons: it keeps the files of the parallel tasks disjoint (locales, routes, schema), and it keeps each task the size of one implementer. The cost is that integration mismatches between the form, the outcome mapping and the actions surface only in T3. T3 therefore owns adjusting T2's files and is sized to include that.

### T0. Foundation: tables, shared rules, wire schemas and texts

**Scope:**
- `schema.prisma` and the `add_social_publications` migration (section 7), using the database-migrations skill.
- `shared/social-publications.ts` and `shared/store-time.ts` (section 6).
- `apps/core/src/features/social-publications/presentation/schemas.ts` (section 8).
- The `socialPublications` block and `nav.socialPublications` in `app/locales.ts`, in `es` and `pt`, with every text of the product draft: list, form, picker, notices, errors and dialogs.
- Unit tests of `shared/`.

**Out of scope:** domain, application and infrastructure code; components; routes; any per-table isolation test.

**Acceptance criteria:**
1. `prisma migrate dev` applies the migration on a database with existing data. The manual `\d` check of section 14 shows the checks, the index, RLS enabled and forced, and the policies.
2. `offeredMetrics("facebook", "video")` is `["viewCount", "shareCount"]`; `parseTypedCount("1.200")` is 1200; `parseTypedDuration("2", "90")` is 210.
3. `wallTimeToInstant({ day: "2026-11-30", time: "20:00" }, "America/Lima")` is `2026-12-01T01:00:00.000Z`, and `wallTimeToInstant({ day: "2026-03-08", time: "20:00" }, "America/New_York")` is `2026-03-09T00:00:00.000Z`.
4. `recordSocialPublicationRequestSchema` rejects an extra field and accepts a body with `channel`, `contentType`, `startedOn`, `startedTime`, nulls and `productIds: []`.
5. The `shared/` tests of section 14 pass, and `pnpm --dir apps/core typecheck` and `lint` pass.

**Depends on:** nothing.

### T1. Records in core: record, edit, delete, list and read

**Scope:**
- The feature's `domain/`, `application/`, `infrastructure/` and `composition.ts` (sections 5, 6, 7, 11, 12 and 13).
- The unit tests of the domain, application and row parser.
- The repository integration tests of section 14, including the sequential and concurrent same-id tests and the two-company test.

**Out of scope:** pages, components, routes, locales, `presentation/schemas.ts`.

**Acceptance criteria:**
1. At a clock of `2026-12-01T14:15:00Z`, `socialPublications.record` of TikTok, Live, `2026-11-30` `20:00`, 120 minutes:
   - stores `startedAt = 2026-12-01T01:00:00Z`, `durationMinutes = 120`, every count `NULL` and no product rows;
   - logs `social_publication_changed` once, after commit.
2. The same call again answers `SOCIAL_PUBLICATION_ALREADY_EXISTS` with the same id, and the table has one row. Two concurrent calls with one new id leave one row, with one success and one `SOCIAL_PUBLICATION_ALREADY_EXISTS`.
3. At a clock of `2026-12-01T14:15:40Z`, a start of `2026-12-01` `09:16` answers `INVALID_SOCIAL_PUBLICATION` with issue `FUTURE_START`, and `09:15` is stored.
4. With 25 publications, `list({ page: 2 })` returns 5 rows and `lastPage` 2, and `pageOf` of the oldest is 2.
5. With companies A and B, A's `list`, `get`, `edit` and `delete` of B's publication id see nothing and change nothing; B's row is intact.
6. The unit and integration tests of T1 in section 14 pass.

**Depends on:** T0.

### T2. Form, picker and display

**Scope:** the feature's `presentation/` except `schemas.ts`:
- The draft model and request building.
- Display formatting.
- The form component: network and type groups, date and time, duration, chips, metrics, actions, delete confirmation, and the discard dialog through the existing guard.
- `use-product-search.ts` and the shown-products picker over `GET /api/products`.
- The outcome mapping (sections 12 and 14).

Components receive data and callbacks and call no route. Their props use only the `z.infer` types of `presentation/schemas.ts` and the types of `shared/social-publications.ts`; nothing from `domain/` or `application/`.

**Out of scope:** route modules, `routes.ts`, navigation, `schemas.ts`, locales (all of these belong to T0 or T3).

**Acceptance criteria:**
1. The create form with WhatsApp chosen shows «Estado» selected, only **Vistas** among the metrics, and no duration.
2. Instagram Video with «35» in Guardados, switched to Facebook and back, shows «35»; the request built for Facebook carries `saveCount: null`.
3. The picker with 23 chosen products renders 8 chips and **Ver los 23 productos**. At 100, the unticked rows are disabled and «Llegaste al máximo de 100 productos.» shows.
4. `formatStart` of `2026-11-30T20:00` with today `2026-12-01` reads «Ayer, 20:00». `formatMetrics({ viewCount: 1200, saveCount: 0, shareCount: null })` reads «1 200 vistas · 0 guardados».
5. Typing «casaca» quickly sends one request to `GET /api/products`, and an older answer never replaces a newer one.
6. The presentation tests of section 14 pass, and `typecheck` and `lint` pass.

**Depends on:** T0.

### T3. Panel pages and navigation

**Scope:**
- `app/routes/social-publication-list.tsx`, `-new.tsx` and `-edit.tsx`, with loaders, actions and client actions over `socialPublications` and the T2 components.
- The three routes in `app/routes.ts`, with public and localized ids.
- The menu item, the `active` value and the breadcrumb in `private-layout.tsx`.
- The route tests and the E2E test of section 14.
- The list page states: empty, loading skeleton, load error, notices, and pagination hidden on one page.
- The redirects for a page beyond the last and for an invalid `page`.
- Any adjustment of T2's files that the wiring needs.

**Out of scope:** new rules or texts; mobile; any JSON API route.

**Acceptance criteria:** the product draft's acceptance criteria 1 to 20 hold in the running panel, in particular:
1. On 01/12/2026 at 09:15 Lima, registering TikTok, Live, 30/11/2026, 20:00, 2 h opens the list with «Publicación registrada.» and the row «TikTok · Live», «Ayer, 20:00», «2 h», «Sin métricas».
2. With 25 publications:
   - editing one on page 2 returns to page 2 with «Cambios guardados.»;
   - `?page=9` redirects to page 2;
   - `?page=abc` redirects to page 1.
3. A create whose response is lost, repeated after changing the time, leaves one publication with the original time, and shows «Esta publicación ya se registró.» with **Ver publicación**.
4. Opening another company's publication by its URL shows «Esta publicación ya no existe.».
5. The catalog's «Publicar catálogo» switch and texts are unchanged.
6. `scripts/ci.sh` against the integration branch passes.

**Depends on:** T1, T2.

### Final verification

Run the manual checks of section 14 and record them in the pull request description. In the same pull request, rewrite the three social publications drafts into `docs/social-publications.md` and delete the drafts, following the documentation skill.

## 17. Questions decided by the review gate

Answered by the architecture review gate of the implement-task skill (design and performance reviewers, rounds 1 and 2, 2026-12-01), not by the founder; the founder confirms them in the final pull request.

| Question | Answer | Who decided | Reason | Discarded alternatives |
| --- | --- | --- | --- | --- |
| 1. Does this version expose a JSON API for publications, or only the panel's loaders and actions? | Only loaders and actions. The wire schemas live in `apps/core/src/features/social-publications/presentation/schemas.ts`; the mobile task adds `/api/social-publications` and moves them to `shared/contracts/social-publications.ts` unchanged. | Design and performance reviewers, unanimously, rounds 1 and 2; the placement of the schemas resolved by the coordinator per the recorded rule on `shared/contracts/` | An endpoint without a client is added scope and code to maintain; `shared/contracts/` holds only JSON exchanged between core and mobile (founder rule, 2026-10-16; guide 5.2); what mobile needs to stay consistent (closed lists, offers, limits, parsers) is already in `shared/social-publications.ts`, and the error codes and HTTP mapping are fixed in section 8; the use cases, repository and indexes are the same whichever surface calls them. | Build `GET/POST/PUT/DELETE /api/social-publications` now with the schemas in `shared/contracts/` (about a third more work in T1, an endpoint with no client until mobile exists); keep the schemas in `shared/contracts/` without an HTTP consumer (contradicts the recorded rule). |

The «Decided unless objected» list of this design got no objection from either reviewer in round 2; its decisions are those of section 2.

## Deferred items with real risk

- Recording from the mobile app (already flagged by the product draft): the seller who works from the app records less and the analysis gets fewer rows. The mobile task adds `/api/social-publications` over the same use cases and moves `presentation/schemas.ts` to `shared/contracts/`.
