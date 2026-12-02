# Social publications weekly view: technical design

**Status:** design closed, pending implementation (approved by the architecture review gate, round 2, 2026-12-02). Based on [`docs/drafts/publicaciones-v1-tu-semana-cuatro-numero.md`](publicaciones-v1-tu-semana-cuatro-numero.md). Base: `jorgeluis594/publicaciones-v1-tu-semana-cuatro-numero` at `142a2345` (main after PR #452). Todoist 6j6P6jcWmJRpVwpV.

## 1. Technical goal

When a panel user opens **Publicaciones en redes**, core reads everything in one repeatable-read snapshot under the company's row-level isolation: the store's first publication start, the moment its first WhatsApp message reached Yoyos, the publications of the shown weeks, and the count per week of first-time contacts and of sales. A pure domain function computes the week boundaries and turns those facts into one of four states, or into up to eight completed Monday-to-Sunday weeks in America/Lima. The core process caches the result per company for 60 seconds. The route loader streams it to a page that draws a hand-built SVG chart and a plain table. The only write the feature adds is `Chat.firstIncomingAt`. The chats feature keeps it in the same transaction that stores an incoming message.

```text
mobile ──POST /api/messages──▶ chats.storeMobileMessage ──(same tx)──▶ Chat.firstIncomingAt = LEAST(current, message time)

GET /<locale>/social-publications (SSR loader, private layout)
  └─ publicationWeeks.read(access)                 src/composition/publication-weeks.ts (cache 60 s per company, catch-all → failed)
       └─ readPublicationWeeks (social-publications/application), one budgeted snapshot under RLS
            ├─ social-publications repo: firstPublicationStart, publicationsStartedBetween
            ├─ chats composition:        firstMessageReceivedAt, countNewChatsPerBucket(bounds)
            └─ orders composition:       countSalesPerBucket(bounds)
       └─ domain: planWeeks (bounds) + buildPublicationWeeks (pure, zone injected)
  └─ toPublicationWeeksJson → publicationWeeksJsonSchema → <PublicationWeeksScreen> (chart + table + footnote)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Owner of the read | `social-publications` owns the intention (`readPublicationWeeks`) and its domain rules. `chats` and `orders` take part through capabilities exported by their `composition.ts`, wired in `src/composition/publication-weeks.ts` like the assistant sales capabilities. No feature reads another feature's tables. |
| «First message» of a contact | New nullable column `Chat.firstIncomingAt timestamptz(3)`. `chats` writes it in the same transaction that stores each new incoming message, as the earliest message time seen for that chat. It is not a read over `ChatMessage` on each load: that read would scan every incoming message of the company on every cache miss and grow with history. The column is written about once per chat and one index serves it. |
| Time of one incoming message | `LEAST(COALESCE(sentAt, receivedAt), receivedAt)`. This is WhatsApp's send time. When the phone did not provide one, it is the time core stored the message. It is never later than that stored time: a message cannot be sent after Yoyos received it, so a device clock that runs ahead never moves a contact into a future week. |
| Who counts as a new chat | A chat whose `firstIncomingAt` falls in the week. There is one chat per contact forever (unique `(companyId, contactId)`). Outgoing messages never set the column, so a chat opened by the seller counts in the week the contact first replies. |
| «First WhatsApp message reached Yoyos» | `MIN(Chat.createdAt)` of the company. `ensureChat` inserts the chat with `now()` in the same transaction as the chat's first stored message, incoming or outgoing, so the earliest chat creation is the earliest stored message. A new index `(companyId, createdAt)` on `Chat` makes this a top-1 read, so its cost does not grow with the contact list that the link brings. A store whose only stored messages are outgoing has a first message, so it skips the «vincula tu WhatsApp» state. This follows «reached Yoyos» and is listed for the founder in the pull request. |
| History before the link | The mobile WhatsApp library already applies the founder's rule (memory d60ddeae, implementation memory 1e6213f5): it keeps live messages, keeps history only when dated at or after the server-time link cutoff, and drops history with an unknown date. A returning customer therefore counts as new on her first message after linking, and the footnote explains it. Older history may still sit on test installs. It sets `firstIncomingAt` in or before the link week, which is never shown, so it never counts. `MIN(Chat.createdAt)` is the first message after linking either way. |
| Backfill | The migration fills `firstIncomingAt` for existing development and test chats from their incoming messages. There are no production stores (memory 7eaf53af). |
| Week | Monday 00:00 (inclusive) to the next Monday 00:00 (exclusive) in the store's zone, `salesTimeZone` (`America/Lima`), injected as `timeZone`. A week is identified by its Monday as a calendar day (`WeekStart`) and converted to instants with `shared/store-time.ts`, which is correct for any IANA zone. |
| Week cut and instants | Every fact is an instant compared as UTC. `SocialPublication.startedAt` and `Chat.firstIncomingAt` are `timestamptz(3)`. `Order.createdAt` and `Chat.createdAt` are `timestamp(3)` holding UTC. Range bounds are passed as untyped parameters (Prisma `Date`) and never cast `::timestamptz`, so the forced RLS policy keeps the index ([sales-summary-repository](../../apps/core/src/features/orders/infrastructure/sales-summary-repository.ts)). |
| Bucketing | The domain computes the week boundaries as instants: the Monday 00:00 of each shown week plus the Monday 00:00 that ends the range, at most 9 values. Chats and sales are counted per bucket in SQL over those boundaries and come back as at most 8 counts, whatever the volume. Publications (a handful per week) come back as rows and are bucketed in TypeScript by comparison against the same boundaries, with no `Intl` call per fact. The zone rule stays in one pure function, and SQL never sees a zone. |
| Ventas | `orders` exposes `countSalesPerBucket(bounds)`: orders created in each bucket that are not cancelled and are visible (`visibleOrder`: an unconfirmed catalog order does not exist). This is the assistants' definition of «Venta» ([assistants](../assistants.md)). |
| Vistas | The sum of `viewCount` of publications with `channel = 'tiktok'` and `contentType` in (`video`, `photo`) that started in the week and have a count. A week where none of them has a count gets `null`. The series is absent when every shown week is `null`. Lives and other networks never add views. |
| Consistency and budget | One `budgetedSnapshot` (repeatable read, `jit` off, statement timeout) wraps every read of a load, so publications, chats and sales are read at the same instant. The longest path, the `weeks` state, runs 7 statements: overhead 2 (tenant and timeout `set_config`, `jit` off, counted as for the sales budget) plus 5 reads. The budget is `publicationWeeksReadBudget = { maxWait: 1000, timeout: 9000, statementTimeoutMs: 1000, maxStatements: 8 }`. It satisfies `8 × 1000 + 1000 = 9000 ≤ 9000` and leaves one statement of headroom. These are initial values, adjustable only in `publication-weeks-read.ts`, and pinned by the tests in [14](#14-tests). |
| Failure handling | The use case tags each failed step with its `step`. A snapshot failure carries the step that was running. `src/composition/publication-weeks.ts` wraps the whole read and the JSON mapping. A failed result, and any thrown error (`classifyReadFailure` and the repositories rethrow non-database errors, and `publicationWeeksJsonSchema.parse` throws), become `{ state: "failed" }` and are logged once as `publication_weeks_read_failed`. A thrown error gets `step: "unexpected"`. `budgetedSnapshot` gets no `onFailure`, so a failure is never logged twice. The streamed promise never rejects, so the route error boundary never replaces the title. |
| Cache | An in-process map in `src/composition/publication-weeks.ts`, keyed by `companyId` and the current week's `WeekStart`. It holds only successful results, for `PUBLICATION_WEEKS_CACHE_SECONDS` (initial value 60, adjustable per environment; 0 disables it). Failures are never cached. There is no single-flight and no shared cache: each core process keeps its own, and two processes may differ by up to the TTL, which is within the product's «up to one minute». At Monday 00:00 the key changes, which invalidates the entry. |
| Delivery to the page | SSR route `social-publications` in the private layout, with public and localized entries. The loader returns `{ weeks: Promise<PublicationWeeksJson> }`, which React Router streams. The page reads it under `Suspense` (the `DataTable` pattern), so client navigations show skeletons. **Reintentar** calls `useRevalidator().revalidate()`. That re-runs the private layout's loader too, which is acceptable. No `shouldRevalidate` is needed because actions elsewhere hit the 60 s cache. No new HTTP endpoint. |
| Initial calibration | `shownWeeksLimit = 8`, `minimumCompletedWeeks = 2` and `linkNoticeWeeks = 4` are named constants in the domain file (initial values, adjustable). |
| Chart | A hand-built SVG in the feature's presentation, with no chart dependency. This is one chart with per-series min–max scaling, an unscaled axis, marker shapes, end labels that avoid each other, a single focusable element with arrow-key navigation, and a selection shared with the table. A library would be overridden in nearly every part and would add weight to the panel bundle. The geometry is a pure function with unit tests: scaling, a flat line at mid height, gaps for missing views, label separation and hit areas. The component only draws it. |
| Colours | Four new design tokens (`chart-views`, `chart-publications`, `chart-new-chats`, `chart-sales`), with light and dark values in `docs/design-tokens.json` and `apps/core/app/app.css`. Each reaches at least 3:1 against `background` in both modes. |
| Texts | A new `publicationWeeks` namespace in `apps/core/app/locales.ts` (`es`, `pt`) plus `nav.socialPublications`. The namespace stays lean, because `locales.ts` ships to every page: the chart, the table and the announcements share each label, and no string is duplicated. Numbers use `Intl.NumberFormat` and dates use `Intl.DateTimeFormat`, with the panel's locale mapping (`es-PE`, `pt-BR`, as in `format-currency.ts`). A week label formats the Monday calendar day in UTC, so the zone never shifts it. The year is added when the domain marks the label `withYear`. |
| Mobile, shared contracts | None. The loader's JSON schema lives in the feature's `presentation/` because only the web uses it. |
| External APIs | None. |
| Module page | Not written by any implementation task. A documentation worker promotes the drafts at the end; [what the module page must say](#module-page-content-for-the-documentation-worker) lists the content. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `SocialPublication`, `SocialPublicationProduct` | `apps/core/prisma/schema.prisma`, migration `20261201194054_add_social_publications` | Exists with forced RLS. `startedAt` is `timestamptz(3)` and `viewCount` is nullable. The index `(companyId, startedAt DESC, id)` serves the range read and `MIN(startedAt)`. |
| Publications feature | `apps/core/src/features/social-publications/` | Domain, use cases, repository, strict row parser `parseStoredPublication`, and composition `socialPublications`. It has no range read and no UI (the UI was retired in PR #452). |
| Shared publication lists | `shared/social-publications.ts`, `shared/store-time.ts` | Channels, content types, `wallTimeToInstant` and `instantToWallTime`. |
| `Chat` | `schema.prisma` | `createdAt timestamp(3)` is set by `now()` in `ensureChat` (`INSERT … ON CONFLICT DO NOTHING`, which takes no row lock). It has the uniques `(companyId, id)` and `(companyId, contactId)` and no time index. |
| `ChatMessage` | `schema.prisma` | `sentAt timestamp(3)` is nullable: the WhatsApp timestamp, optional in `shared/contracts/whatsapp-messages.ts`. `receivedAt` is core's clock at registration (`registerMobileMessage`). |
| Message store path | `chats/application/store-mobile-message.ts`, `chats/store-mobile-message.ts`, `chats/infrastructure/chat-repository.ts`, `mobile-message-repository.ts` | One tenant transaction: `ensureContact` → `ensureChat` → `insertAndRead`, which returns `created`. It is the only writer of `Chat` and `ChatMessage`. |
| Chats composition | `chats/composition.ts` | Exports only `findRecentChatMessages`. |
| Order visibility and sales rule | `orders/infrastructure/order-visibility.ts`, `sales-summary-repository.ts`, `docs/assistants.md` | `visibleOrder` and the index `(companyId, createdAt, id)`. A «Venta» is an order created in the period that is not cancelled, paid or not. |
| Budgeted snapshot and its tests | `src/shared/infrastructure/budgeted-snapshot.ts`, `orders/infrastructure/sales-read.ts` + `sales-read.test.ts`, `src/composition/sales-summary-tool.integration.test.ts` | Reused as is; the snapshot joins an open transaction. The budget invariant, the headroom rule and the measured statement count follow the sales pattern (memory 5fd28b3a). |
| Tenant scope | `src/shared/infrastructure/persistance.ts` | `withTenantIsolation` and `getCompanyId`, with forced RLS under `core_app`. |
| Dashboard | `apps/core/app/routes/dashboard.tsx` | Shows only a greeting. No aggregate read or cache exists, so the cache here is new, not reused. |
| Panel pieces | `app/components/ui/` | `PageHeader`, `Table`, `Empty`, `Alert`, `Skeleton` and `Button` exist; there is no chart. `DataTable` shows the loader-promise plus `Suspense` pattern. |
| Menu | `app/routes/private-layout.tsx` | Items Inicio, Productos, Ventas and the rest, plus the `active` union and the breadcrumb title. |
| Locales | `app/locales.ts` | One module with `es` and `pt`, loaded by `entry.client.tsx`. PR #452 removed the old `socialPublications` keys. |
| Tokens | `docs/design-tokens.json`, `app/app.css` | No chart tokens. |

## 4. Gaps this design closes

1. No stored send time of a contact's first incoming message ([7](#7-persistence), [5.1](#51-modified-storemobilemessage-chats)).
2. No capability to count first-time contacts per week or to read the first message time ([5.2](#52-new-chats-capabilities)).
3. No capability that counts sales per week for another feature ([5.3](#53-new-orders-capability-countsalesperbucket)).
4. No range read of publications ([5.4](#54-new-readpublicationweeks-social-publications)).
5. No week rule, state selection or row building ([6](#6-domain-and-typing)).
6. No aggregate cache and no read budget for this read ([11](#11-transactions-concurrency-and-cache)).
7. No route, screen, chart, colour tokens, menu item or texts ([12](#12-code-organization)).

## 5. Use cases

### Boundaries type

`WeekBounds` is declared once, in `social-publications/domain/publication-weeks.ts`: `readonly Date[]`, ascending, with 2 to 9 values. Bucket `i` is `[bounds[i], bounds[i+1])`. `chats` and `orders` do not import it, because a feature does not depend on its consumer. Their capability parameter is a plain `readonly Date[]` with the same documented meaning, so no type is repeated under another name. The orders type `SalesWindow` is not reused: it is a two-instant window of the assistants' sales read, not a list of boundaries.

### 5.1 Modified: `storeMobileMessage` (chats)

Change: after `insertAndRead`, when the stored message is new (`created`) and incoming, the use case calls the new dependency inside the same transaction.

```ts
// added to StoreMobileMessageDependencies
recordIncomingTime: (chatId: string, at: Date) => Promise<Result<null, StoreError>>;
```

`at` comes from the pure `incomingMessageTime(message: Pick<MobileMessage, "sentAt" | "receivedAt">): Date` in `chats/domain/mobile-message.ts` (rule in [Decisions](#2-decisions)). The repository runs one conditional statement:

```sql
UPDATE "Chat" SET "firstIncomingAt" = $at
WHERE "companyId" = $company AND "id" = $chat AND ("firstIncomingAt" IS NULL OR "firstIncomingAt" > $at)
```

Errors are the existing `PERSISTENCE_UNAVAILABLE`. A failure rolls back the whole store, and the mobile client's retry of the same message repeats it; the retry is idempotent through `(companyId, chatId, whatsappMessageId)`. A duplicate (`created: false`) changes nothing.

### 5.2 New chats capabilities

Exported from `chats/composition.ts`. They run inside the caller's tenant scope and snapshot.

```ts
export type ChatReadError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
/** When the company's first WhatsApp message reached Yoyos; null when none ever did. Top-1 on (companyId, createdAt). */
firstMessageReceivedAt: () => Promise<Result<Date | null, ChatReadError>>;
/** Per bucket [bounds[i], bounds[i+1]), the chats whose firstIncomingAt falls in it; length bounds.length − 1. */
countNewChatsPerBucket: (bounds: readonly Date[]) => Promise<Result<readonly number[], ChatReadError>>;
```

### 5.3 New orders capability: `countSalesPerBucket`

Exported from `orders/composition.ts`: `(bounds: readonly Date[]) => Promise<Result<readonly number[], OrderReadError>>`, with `OrderReadError = { code: "PERSISTENCE_UNAVAILABLE"; message }`. It counts, per bucket, the company's visible, not cancelled orders created in that bucket. An order cancelled later leaves its week on the next uncached load.

### 5.4 New: `readPublicationWeeks` (social-publications)

File `social-publications/application/read-publication-weeks.ts`. There is no `input`: the result depends only on the company and the clock.

```ts
export type PublicationWeeksAccess = Readonly<{ companyId: CompanyId; userId: string }>;
export type PublicationFact = Readonly<{ startedAt: Date; format: SocialFormat; viewCount: number | null }>;
export type PublicationWeeksStep = "first_publication" | "first_message" | "publications" | "new_chats" | "sales";
type StepFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }> | StoredDataError | BudgetedReadError;
export type ReadPublicationWeeksError = StepFailure & Readonly<{ step: PublicationWeeksStep }>;

export type ReadPublicationWeeksDependencies = Readonly<{
  snapshot: <T, E extends AppError>(work: () => Promise<Result<T, E>>) => Promise<Result<T, E | BudgetedReadError>>;
  firstPublicationStart: () => Promise<Result<Date | null, StepFailure>>;
  firstMessageReceivedAt: () => Promise<Result<Date | null, StepFailure>>;
  publicationsStartedBetween: (from: Date, before: Date) => Promise<Result<readonly PublicationFact[], StepFailure>>;
  countNewChatsPerBucket: (bounds: WeekBounds) => Promise<Result<readonly number[], StepFailure>>;
  countSalesPerBucket: (bounds: WeekBounds) => Promise<Result<readonly number[], StepFailure>>;
  clock: () => Date;
  timeZone: string;
}>;

export function readPublicationWeeks(access: PublicationWeeksAccess, deps: ReadPublicationWeeksDependencies): Promise<Result<PublicationWeeks, ReadPublicationWeeksError>>;
```

Flow, all inside `deps.snapshot`. The use case keeps the step that is running and tags every failure with it, including a snapshot failure (the pattern of the assistants' `SalesStep`):

1. Read `firstPublicationStart`, then `firstMessageReceivedAt`.
2. `planWeeks({ now: clock(), firstPublicationStart, firstMessageReceivedAt, timeZone })`. A state other than `weeks` returns at once without further reads (3 or 4 statements in all).
3. With the plan's `bounds`, read the publications between the first and the last bound, then the new chats and the sales per bucket.
4. `buildPublicationWeeks(plan, facts)` returns the rows.
5. Return the `PublicationWeeks` value. Any failed step returns its error with `step`; nothing partial is returned.

`publicationsStartedBetween` selects only the publication's own columns, with no product subqueries. It parses each row with the existing strict `parseStoredPublication`. An invalid row returns `INVALID_STORED_DATA` with its `publicationId`, and the read fails, as the product requires.

## 6. Domain and typing

File `social-publications/domain/publication-weeks.ts`. It is pure: the zone and the current instant are inputs.

| Type | Why it exists |
| --- | --- |
| `WeekStart` (`string & brand`, the `YYYY-MM-DD` of a Monday) with `parseWeekStart(value): Result<WeekStart, …>`, which checks a real calendar day that is a Monday | It is the week's identity. A plain day string would let a Wednesday name a week. `DispatchDate` is a dispatch day and carries no Monday rule. |
| `WeekLabel = { week: WeekStart; withYear: boolean }` | The domain decides whether a Monday needs its year (its year differs from the current year in the zone). The result then carries no clock-derived string, and the screen reads no clock. |
| `WeekBounds` | See [Boundaries type](#boundaries-type). |
| `PublicationKind = "live" \| "video" \| "photo" \| "story" \| "status"` and `publicationKind(format)` (WhatsApp `story` → `status`) | The breakdown tells «historias» from «estados», while `SocialContentType` has one `story` code for both. |
| `WeekPlan` | Selects the state before the range reads, so no fact is read for a store in an empty state. |
| `PublicationWeek` | One row: the domain answer that the screen formats. |
| `PublicationWeeks` | The use case result: a discriminated union, never zeros for unknown weeks. |

```ts
export type WeekPlan =
  | Readonly<{ state: "no_publications" }>
  | Readonly<{ state: "no_messages" }>
  | Readonly<{ state: "not_enough_weeks"; availableFrom: WeekLabel }>   // the Monday from which numbers appear
  | Readonly<{ state: "weeks"; weeks: readonly WeekLabel[]; bounds: WeekBounds; linkWeek: WeekStart }>; // oldest → newest; bounds.length = weeks.length + 1

export type PublicationWeek = Readonly<{
  label: WeekLabel;
  publications: Readonly<{ total: number; byKind: Readonly<Record<PublicationKind, number>> }>;
  views: number | null;          // null: no publication of the week has views
  newChats: number;
  sales: number;
  salesPerChat: number | null;   // whole percent, half up; null with 0 new chats
}>;

export type PublicationWeeks =
  | Readonly<{ state: "no_publications" }>
  | Readonly<{ state: "no_messages" }>
  | Readonly<{ state: "not_enough_weeks"; availableFrom: WeekLabel }>
  | Readonly<{ state: "weeks"; weeks: readonly PublicationWeek[]; viewsShown: boolean; linkNoticeShown: boolean }>;
```

Functions:

- `weekStartOf(instant, timeZone): WeekStart`: the calendar day in the zone, moved back to its Monday. It is called only for the three anchor instants (now, first publication, first message), never per fact.
- `weekBoundary(week, timeZone): Date`, which is Monday 00:00 in the zone as an instant, and `addWeeks(week, n): WeekStart`.
- `planWeeks(...)`:
  - `current = weekStartOf(now)`.
  - No publication → `no_publications`. No message → `no_messages`. This is the product's precedence.
  - `linkWeek = weekStartOf(firstMessageReceivedAt)` and `first = max(weekStartOf(firstPublicationStart), linkWeek + 1)`.
  - The completed weeks run from `first` to `current`, excluding `current`. Fewer than `minimumCompletedWeeks` → `not_enough_weeks` with `availableFrom = first + 2`.
  - Otherwise, the latest `min(completed, shownWeeksLimit)` weeks, and `bounds` holds their boundaries plus `current`'s.
- `buildPublicationWeeks(plan, facts)`:
  - Places each publication by comparing its `startedAt` against `bounds`. Facts outside the bounds are ignored.
  - Takes the chats and sales counts by index.
  - Sets `views` by the Vistas rule, and `viewsShown` when any week is not null.
  - Sets `linkNoticeShown` when the oldest shown week is at most `linkWeek + linkNoticeWeeks`.
- `salesPerChat(sales, newChats)`: `newChats === 0 ? null : Math.floor((200 * sales + newChats) / (2 * newChats))` (whole percent, half up, in integer arithmetic).

The constants are `shownWeeksLimit = 8`, `minimumCompletedWeeks = 2` and `linkNoticeWeeks = 4`.

| Layer | Types and authority |
| --- | --- |
| Domain | `WeekStart`, `WeekLabel`, `WeekBounds`, `WeekPlan`, `PublicationWeek(s)`, and every week and count rule. |
| Application | `readPublicationWeeks`, its ports, and the step tagging. |
| Infrastructure | Range reads and per-bucket counts in each feature, plus row parsing. No rule beyond filters. |
| Presentation | `publicationWeeksJsonSchema`, labels, number and date formatting, chart geometry and interaction. |

## 7. Persistence

Migrations, generated with the Prisma CLI per the database-migrations skill:

1. `add_chat_first_incoming_at`: `ALTER TABLE "Chat" ADD COLUMN "firstIncomingAt" TIMESTAMPTZ(3)`, nullable with no default, followed by the development backfill:
   ```sql
   UPDATE "Chat" c SET "firstIncomingAt" = m.first AT TIME ZONE 'UTC'
   FROM (SELECT "companyId", "chatId", MIN(LEAST(COALESCE("sentAt", "receivedAt"), "receivedAt")) AS first
         FROM "ChatMessage" WHERE "direction" = 'incoming' GROUP BY "companyId", "chatId") m
   WHERE c."companyId" = m."companyId" AND c."id" = m."chatId" AND c."firstIncomingAt" IS NULL;
   ```
   The file follows `20261029014204_add_order_terminal_times`: two explicit blocks, `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '30s'; ALTER …; COMMIT;` and then `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s'; UPDATE …; COMMIT;`. `SET LOCAL` only takes effect inside a transaction, so the explicit `BEGIN` is required. Whether the backfill shares the `ALTER`'s transaction or not, the result is acceptable with no production stores. `sentAt` and `receivedAt` are `timestamp(3)` holding UTC, so `AT TIME ZONE 'UTC'` turns them into the instant the `timestamptz` column stores.
2. `add_chat_first_incoming_index`: alone in its file, `CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chat_companyId_firstIncomingAt_idx" ON "Chat"("companyId", "firstIncomingAt")`, with the recovery comment of `20261031223140_add_order_chat_created_indexes`.
3. `add_chat_created_index`: alone in its file, `CREATE INDEX CONCURRENTLY IF NOT EXISTS "Chat_companyId_createdAt_idx" ON "Chat"("companyId", "createdAt")`.

`schema.prisma` declares `@@index([companyId, firstIncomingAt])` and `@@index([companyId, createdAt])`. There is no new table, policy or grant: `Chat` already has forced RLS and the `core_app` grants. `firstIncomingAt` must never be part of a unique constraint. The conditional `UPDATE` then takes only `FOR NO KEY UPDATE` and does not block the `FOR KEY SHARE` that inserts into `ChatMessage`, `Order` and `ChatPendings` take on the same chat.

Deploy gap: an incoming message stored by the old process between the migration and the new code leaves `firstIncomingAt` unset for that chat. This is accepted because no production stores exist. The backfill is idempotent (`WHERE "firstIncomingAt" IS NULL`) and can be run again by hand on a development database.

Reads use raw SQL under `getCompanyId()`, with bounds as untyped parameters:

| Read | Statement shape | Index |
| --- | --- | --- |
| `firstPublicationStart` | `MIN("startedAt")` of the company | `(companyId, startedAt DESC, id)`, top-1 |
| `publicationsStartedBetween` | the publication columns with `startedAt >= first bound AND startedAt < last bound` | same |
| `firstMessageReceivedAt` | `MIN("createdAt")` from `"Chat"` | `(companyId, createdAt)`, top-1 |
| `countNewChatsPerBucket` | `width_bucket("firstIncomingAt", $bounds)` with `count(*)`, grouped, with `firstIncomingAt >= first bound AND < last bound` | `(companyId, firstIncomingAt)` |
| `countSalesPerBucket` | the same over `o."createdAt"` with `NOT o.cancelled AND visibleOrder` | `(companyId, createdAt, id)` |

The adapter turns the grouped rows (`bucket`, `count`) into a dense array of length `bounds.length − 1`, with 0 for an absent bucket. Rows are validated with Zod (`z.date().nullable()`, an integer `bucket` within range, a non-negative `count`). An unexpected shape is `INVALID_STORED_DATA`.

## 9. Events and cross-feature integration

There is no event, only capabilities:

| Capability | Exported by | Consumed in |
| --- | --- | --- |
| `firstMessageReceivedAt`, `countNewChatsPerBucket` | `chats/composition.ts` | `src/composition/publication-weeks.ts` |
| `countSalesPerBucket` | `orders/composition.ts` | same |
| `readPublicationWeeks` plus the publication reads (`socialPublications.weekReads`) | `social-publications/composition.ts` | same |

`src/composition/publication-weeks.ts` exports `publicationWeeks.read(access): Promise<PublicationWeeksJson>`. It enters `withTenantIsolation(access.companyId)` and applies the cache. It runs the use case with the budgeted snapshot (`publicationWeeksSnapshot` from `publication-weeks-read.ts`), the three features' capabilities, `clock: () => new Date()` and `timeZone: salesTimeZone`. It maps the result with `toPublicationWeeksJson` and parses it. It owns the read's logs and the catch-all.

## 11. Transactions, concurrency and cache

Write (`firstIncomingAt`):

1. The existing tenant transaction of `storeOnce` (company scope from `withTenantIsolation`).
2. `ensureContact`, `ensureChat` and `insertAndRead`, as today.
3. If the message is `created` and incoming, the conditional `UPDATE` runs.
   - It locks the chat row (`FOR NO KEY UPDATE`) only when it lowers the value, about once per chat.
   - Two incoming messages of one chat in parallel serialize on the row. Under read committed, the second re-evaluates its `WHERE` against the committed value, so the minimum wins whatever the arrival order. Messages synced late, with an older `sentAt`, lower it the same way.
   - There is one message per transaction, so nothing runs N+1.
   - The statement runs for every newly stored incoming message and is expected to change nothing for almost all of them: a primary-key lookup that matches no row and takes no lock. It stays a single conditional `UPDATE`; turning it into a read followed by a write would add a round-trip and a race.
   - Because the column is indexed, these updates are not HOT, but they happen only about once per chat.
4. Commit. A failure anywhere also rolls back the message, and the client retries the same `whatsappMessageId`.

Read: one budgeted repeatable-read snapshot, read-only and without locks. A concurrent write commits either before or after the snapshot, so the page is consistent with one instant. `publicationWeeksReadBudget` and `publicationWeeksPathStatements = { weeks: 7 }` live in `social-publications/infrastructure/publication-weeks-read.ts`, beside `publicationWeeksSnapshot = budgetedSnapshot(publicationWeeksReadBudget)`.

Cache:

| Situation | Decision |
| --- | --- |
| Hit: same company, same current week, younger than the TTL | Returned without reading; nothing is logged. |
| Miss or expired | Read. A success is stored with its expiry; a failure is not stored. |
| Two simultaneous misses | Both read, and the last success stored wins. No single-flight. |
| Monday 00:00 in Lima | The key changes, so the first load reads afresh. |
| Size | One live entry per company per process. Expired entries are dropped when a new one is stored. |
| `PUBLICATION_WEEKS_CACHE_SECONDS=0` | Nothing is cached (used by tests). |
| Reading the variable | Parsed at startup into a `Result` (a whole number of seconds ≥ 0), like `catalogOrderTtlDays`; an invalid value fails startup. |

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/prisma/schema.prisma`, three migrations | `Chat.firstIncomingAt` and two indexes ([7](#7-persistence)). |
| `src/features/chats/domain/mobile-message.ts` | `incomingMessageTime`. |
| `src/features/chats/application/store-mobile-message.ts`, `chats/store-mobile-message.ts` | The `recordIncomingTime` dependency and its wiring. |
| `src/features/chats/infrastructure/chat-repository.ts` | `recordIncomingTime`, `firstMessageReceivedAt`, `countNewChatsPerBucket`. |
| `src/features/chats/composition.ts` | Exports the two reads. |
| `src/features/orders/infrastructure/sales-per-bucket-read.ts` (new) | `countSalesPerBucket`. |
| `src/features/orders/composition.ts` | Exports it (one line in the `orders` object). |
| `src/features/social-publications/domain/publication-weeks.ts` (new) | [6](#6-domain-and-typing). |
| `src/features/social-publications/application/read-publication-weeks.ts` (new) | [5.4](#54-new-readpublicationweeks-social-publications). |
| `src/features/social-publications/infrastructure/social-publication-repository.ts` | `firstPublicationStart`, `publicationsStartedBetween`. |
| `src/features/social-publications/infrastructure/publication-weeks-read.ts` (new) | The budget, the path statement count and the snapshot. |
| `src/features/social-publications/composition.ts` | `weekReads`: the two repository reads, the snapshot and the use case. |
| `src/features/social-publications/presentation/publication-weeks-json.ts` (new) | `publicationWeeksJsonSchema`, `PublicationWeeksJson`, `toPublicationWeeksJson`. |
| `src/features/social-publications/presentation/week-chart-layout.ts` (new) | Pure chart geometry. |
| `src/features/social-publications/presentation/publication-weeks-chart.tsx`, `publication-weeks-table.tsx`, `publication-weeks-screen.tsx`, `week-labels.ts` (new) | Chart, table, footnote, states, selection and labels. |
| `src/composition/publication-weeks.ts` (new) | Wiring, cache, catch-all and logs. |
| `app/routes/social-publications.tsx` (new), `app/routes.ts` | The loader and the route entries (`public-social-publications`, `localized-social-publications`). |
| `app/routes/private-layout.tsx` | Menu item after «Ventas» with `Megaphone`, `active: "publications"`, and the breadcrumb. |
| `app/locales.ts` | `publicationWeeks` and `nav.socialPublications` in `es` and `pt`. |
| `docs/design-tokens.json`, `app/app.css`, `docs/design-system-core.md` | The four chart tokens. |
| `apps/core/.env.example` | `PUBLICATION_WEEKS_CACHE_SECONDS=60`. |

The loader's JSON is validated with `publicationWeeksJsonSchema.parse` inside the composition's catch-all before it is returned, as with `orderListLoaderSchema`:

```ts
const label = z.object({ week: z.iso.date(), withYear: z.boolean() });
const row = z.object({
  label, publications: z.object({ total: count, byKind: z.object({ live: count, video: count, photo: count, story: count, status: count }) }),
  views: count.nullable(), newChats: count, sales: count, salesPerChat: count.nullable(),
});
export const publicationWeeksJsonSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("failed") }),
  z.object({ state: z.literal("no_publications") }),
  z.object({ state: z.literal("no_messages") }),
  z.object({ state: z.literal("not_enough_weeks"), availableFrom: label }),
  z.object({ state: z.literal("weeks"), weeks: z.array(row).min(2).max(8), viewsShown: z.boolean(), linkNoticeShown: z.boolean() }),
]);
```

`weeks` travel oldest to newest, and the table reverses them. `PublicationWeeksScreen` owns the `PageHeader` (title, subtitle) and every visible text of the page; the route renders only the screen and defines no text or `meta` title, so T2 never touches `locales.ts`. `PublicationWeeksScreen` receives `weeks: Promise<PublicationWeeksJson>`, `onRetry` and `retrying`, so tests and stories render it without a server.

Chart geometry (`weekChartLayout(input): ChartLayout`):

- Input: the weeks, the series present, the plot width and height, and `narrow`.
- Output per series: the points (`x`, plus `y` or `null`), the segments split at `null`, the marker shape, and the end label's `y`. The end labels are sorted by value with the highest on top, pushed apart by a minimum gap and clamped inside the plot. A `narrow` plot has no end labels.
- Output per week: a hit column that spans the plot height and is at least the touch target wide.
- A series whose values are all equal sits at mid height.

The selection (`selectedWeek | null`) lives in the screen, and the chart and the table share it.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `publication_weeks_read` | info | `src/composition/publication-weeks.ts`, after an uncached successful read | `["companyId", "userId", "state", "weekCount", "durationMs"]` |
| `publication_weeks_read_failed` | error | same, once per failed load, from the result or the catch-all | `["companyId", "userId", "step", "errorCode", "durationMs", "err"]`; `step` is one of `PublicationWeeksStep` or `"unexpected"` |
| `social_publication_invalid_stored_data` (existing) | error | the publication range read | `["companyId", "publicationId"]` |
| `unable_to_record_chat_first_incoming` | error | `chat-repository.ts`, `recordIncomingTime` | `["companyId", "chatId", "err"]` |

`budgetedSnapshot` is created without `onFailure`, so a failure is logged only once. Never logged: the week counts, views, sales, message times, contact identifiers or texts. Cache hits log nothing.

## 14. Tests

### Unit (Vitest)

`social-publications/domain/publication-weeks.test.ts`:

- `test("names the week by its Monday in Lima, so Sunday 23:50 Lima on 8 nov belongs to the week of 2 nov")`
- `test("on Wednesday 2 dic 2026 the newest shown week is the week of 23 nov and the current week is never shown")`
- `test("returns no_publications before no_messages when the store has neither")`
- `test("returns no_messages when the store has publications but no stored WhatsApp message")`
- `test("starts at the week after the link week when the publications are older")`
- `test("starts at the first publication's week when WhatsApp was linked earlier")`
- `test("with the first shown week on 30 nov reports numbers available from Monday 14 dic until then")`
- `test("shows only the latest 8 completed weeks of a long history")`
- `test("returns the boundaries of the shown weeks plus the current Monday as instants")`
- `test("counts a live, a video and three WhatsApp statuses as 5 with the breakdown live 1, video 1, status 1")`
- `test("separates Instagram and Facebook stories from WhatsApp statuses in the breakdown")`
- `test("places a publication started at a boundary instant in the week that starts there")`
- `test("sums only TikTok video and photo views, ignoring lives and other networks")`
- `test("leaves views null for a week whose publications have no views and hides the series when no shown week has views")`
- `test("rounds sales per chat half up: 9 sales over 19 new chats is 47")`
- `test("reports 150 for 12 sales over 8 new chats and null for 3 sales over 0 new chats")`
- `test("shows the link notice while the oldest shown week is within 4 weeks after the link week and not afterwards")`
- `test("marks the week of 28 dic 2026 with its year when now is in 2027 and the week of 4 ene 2027 without it")`
- `test("ignores publications outside the boundaries")`
- `test("a week with no publication counts 0 with every kind at 0")`

`social-publications/application/read-publication-weeks.test.ts` (fakes):

- `test("reads no range when the plan is not weeks")`
- `test("returns the rows built from the publications and the per-bucket counts read with the plan's boundaries")`
- `test("fails the whole read with step new_chats when the chats count fails, returning no partial weeks")`
- `test("tags a snapshot timeout with the step that was running")`
- `test("fails with INVALID_STORED_DATA and step publications when a stored publication does not parse")`

`social-publications/infrastructure/publication-weeks-read.test.ts`:

- `test("keeps maxStatements × statementTimeoutMs + maxWait within the transaction timer for the publication weeks budget")`
- `test("keeps the weeks path at least one statement under maxStatements")`

`chats/domain/mobile-message.test.ts` and `chats/application/store-mobile-message.test.ts`:

- `test("uses the send time of an incoming message")`
- `test("uses the received time when the message has no send time")`
- `test("never uses a send time later than the received time")`
- `test("records the incoming time only for a newly stored incoming message")`
- `test("does not record an incoming time for an outgoing message")`

`src/composition/publication-weeks.test.ts` (fakes for the use case):

- `test("resolves to failed and logs step unexpected once when the read throws")`
- `test("resolves to failed when the mapped result does not match the loader schema")`

### Unit, presentation

`week-chart-layout.test.ts`:

- `test("places each series' highest week at the top and lowest at the bottom, even at 0")`
- `test("draws a series with the same value every week flat at mid height")`
- `test("splits the views line at weeks without views")`
- `test("separates overlapping end labels keeping the highest on top")`
- `test("drops end labels in a narrow plot and keeps every marker")`
- `test("gives each week a hit column at least the touch target wide")`

`week-labels.test.ts`:

- `test("labels a week as Semana del 28 dic 2026 when withYear and Semana del 4 ene otherwise")`
- `test("formats the breakdown in order with singular and plural: 2 lives · 3 videos · 4 estados")`

`publication-weeks-json.test.ts`:

- `test("rejects a loader payload with fewer than 2 weeks in the weeks state")`

`publication-weeks-screen.test.tsx` (fixture payloads):

- `test("renders the week of 9 nov row as 5 (1 live · 1 video · 3 estados) | 4 600 | 19 | 9 | 47 % and the same values in its tooltip")`
- `test("renders a week with no publication as 0 without a breakdown")`
- `test("renders — in Ventas por chat in the row and the tooltip for 3 sales and 0 new chats, and 150 % for 12 over 8")`
- `test("renders the link notice footnote line only when linkNoticeShown")`
- `test("renders the no-publication text without chart, table, link or zeros")`
- `test("renders the no-message text without chart, table or zeros")`
- `test("renders the not-enough-weeks text with desde el lunes 14 dic and no chart or table")`
- `test("renders 8 rows newest first and no row for the current week")`
- `test("omits the views line, legend entry, tooltip row, column and footnote line without views")`
- `test("renders — for a week without views in the row and the tooltip")`
- `test("shows skeletons and announces Cargando tus números while the promise is pending")`
- `test("renders the error with Reintentar inside the page and keeps the title")`
- `test("keeps Reintentar disabled while retrying and shows the skeletons again")`
- `test("shows the chart and table when the retry succeeds")`
- `test("hovering a week in the chart tints its row and hovering a row shows the guide and tooltip on that week")`
- `test("tapping a row selects its week in chart and table and tapping elsewhere clears it")`
- `test("a horizontal swipe on the table selects no week")`
- `test("arrow keys, Home, End and Escape move and clear the chart selection and announce the week once")`
- `test("tabbing into the chart selects the newest week and tabbing out clears the selection")`
- `test("shows each series' marker shape next to its colour in the legend and the tooltip")`
- `test("the table has column headers and each week as row header")`
- `test("renders the Portuguese texts and number format with the panel in pt")`

`app/routes/private-layout.test.tsx` (new test file; no suite exists for the layout today):

- `test("shows Publicaciones en redes right after Ventas with its breadcrumb when on the route")`

### Core integration (real database, `core_app`)

`chat-repository.integration.test.ts`:

- `test("keeps the earliest incoming time when an older message arrives after a newer one")`
- `test("a chat opened by the seller gets its first incoming time from the contact's reply")`
- `test("counts new chats per bucket, bounds included at the start and excluded at the end")`
- `test("reads the company's first stored message time from its earliest chat")`
- `test("never counts or returns another company's chats")`
- `test("the backfill sets each development chat's first incoming time from its earliest incoming message")`: the test seeds chats and messages, reads the backfill `UPDATE` statement from the migration's `migration.sql` (the statement between the second `BEGIN`/`COMMIT`) and runs it inside the seeded company's tenant isolation, so the test never holds its own copy of the SQL.

`mobile-message-routes.integration.test.ts`:

- `test("storing an incoming message sets the chat's first incoming time in the same transaction")`

`orders/infrastructure/sales-per-bucket-read.integration.test.ts`:

- `test("counts not cancelled orders per bucket and excludes cancelled and unconfirmed catalog orders")`
- `test("an order created Sunday 15 nov 23:30 Lima counts before Monday 16 nov 00:00 Lima and one at 00:10 after")`
- `test("never counts another company's orders")`

`social-publication-repository.integration.test.ts`:

- `test("reads the first publication start and the publications between two boundaries")`
- `test("never returns another company's publications")`

`src/composition/publication-weeks.integration.test.ts` (fixed clock):

- `test("on 2 dic 2026 a store with history since September shows the 8 weeks from 5 oct to 23 nov")`
- `test("builds the week of 9 nov as 5 (1 live · 1 video · 3 estados), 4 600 views, 19 new chats, 9 sales, 47 %")`
- `test("counts a returning contact only in the week of its first message")`
- `test("counts a contact the store wrote first on Sunday 8 nov in the week of 9 nov when it replies on Monday")`
- `test("counts a message sent Sunday 8 nov 23:50 Lima and stored Monday 00:20 in the week of 2 nov")`
- `test("a store linked on Wednesday 4 nov with older publications starts at the week of 9 nov and shows the link notice")`
- `test("a store with publications and no stored message reads no_messages")`
- `test("a store whose first shown week is 30 nov reads not_enough_weeks until 13 dic and two weeks on 14 dic")`
- `test("issues exactly the publicationWeeksPathStatements count for the weeks state")`
- `test("two companies each read only their own weeks")`
- `test("serves a second read within the TTL from the cache and reads again in a new week")`
- `test("does not cache a failed read")`

### Web E2E (happy path)

`tests/e2e/social-publications.spec.ts`:

- `test("a store with three weeks of publications, chats and sales sees the chart and table, and hovering a row highlights the same week in the chart")`

### Product acceptance criteria coverage

| Product criterion | Task criterion | Test titles |
| --- | --- | --- |
| 1 (8 rows, no current week) | T2-1, T3-1 | «on 2 dic 2026 a store with history since September…», «renders 8 rows newest first…» |
| 2 (week of 9 nov row and tooltip) | T2-1, T3-1 | «builds the week of 9 nov…», «renders the week of 9 nov row…» |
| 3 (returning contact) | T1-4, T2-1 | «counts a returning contact only…» |
| 4 (seller wrote first) | T1-3, T2-1 | «a chat opened by the seller…», «counts a contact the store wrote first…» |
| 5 (sent vs stored time) | T1-1, T2-1 | «counts a message sent Sunday 8 nov 23:50…» |
| 6 (first shown week after link) | T2-1 | «a store linked on Wednesday 4 nov…», «starts at the week after the link week…» |
| 7 (link notice) | T2-1, T3-1 | «shows the link notice while…», «renders the link notice footnote line only when linkNoticeShown» |
| 8 (no messages) | T2-1, T3-1 | «a store with publications and no stored message reads no_messages», «renders the no-message text…» |
| 9 (order at the Sunday/Monday cut) | T2-1 | «an order created Sunday 15 nov 23:30 Lima…» |
| 10 (line extremes, straight segments) | T3-1 | «places each series' highest week at the top…» |
| 11 (flat line) | T3-1 | «draws a series with the same value every week flat at mid height» |
| 12 («0» with no breakdown) | T2-1, T3-1 | «a week with no publication counts 0…», «renders a week with no publication as 0 without a breakdown» |
| 13 (— and 150 %) | T2-1, T3-1 | «reports 150 for 12 sales over 8…», «renders — in Ventas por chat…» |
| 14 (no views anywhere) | T2-1, T3-1 | «leaves views null… hides the series…», «omits the views line…» |
| 15 (views in some weeks) | T3-1 | «splits the views line at weeks without views», «renders — for a week without views…» |
| 16 (no publications) | T2-1, T3-1 | «returns no_publications before no_messages…», «renders the no-publication text…» |
| 17 (not enough weeks, 14 dic) | T2-1, T3-1 | «a store whose first shown week is 30 nov…», «renders the not-enough-weeks text…» |
| 18 (only latest 8) | T2-1 | «shows only the latest 8 completed weeks…» |
| 19 (year in the label) | T2-1, T3-1 | «marks the week of 28 dic 2026 with its year…», «labels a week as Semana del 28 dic 2026…» |
| 20 (hover sync) | T3-1 | «hovering a week in the chart tints its row…», E2E |
| 21 (keyboard) | T3-1 | «tabbing into the chart selects the newest week…», «arrow keys, Home, End and Escape…» |
| 22 (touch and swipe) | T3-1 | «tapping a row selects its week…», «a horizontal swipe on the table selects no week» |
| 23 (screen reader table) | T3-1 | «the table has column headers and each week as row header» |
| 24 (marker shapes, dark contrast) | T3-1, T3-2 | «shows each series' marker shape next to its colour…»; manual dark-mode check |
| 25 (end labels, narrow window) | T3-1, T3-3 | «separates overlapping end labels…», «drops end labels in a narrow plot…»; manual phone-width check |
| 26 (loading, failure, retry) | T2-3, T3-1 | «shows skeletons and announces Cargando tus números…», «renders the error with Reintentar…», «keeps Reintentar disabled while retrying…», «shows the chart and table when the retry succeeds», «resolves to failed…» |
| 27 (menu position, pt) | T3-1 | «shows Publicaciones en redes right after Ventas…», «renders the Portuguese texts…» |
| 28 (isolation) | T1-5, T2-1 | «two companies each read only their own weeks» and the «never … another company's» titles |

Pending manual checks: the chart and table in a phone-width browser (end labels dropped, «Semana» column fixed); the dark-mode contrast of the four tokens; how VoiceOver or NVDA read the table, and the polite announcement on the arrow keys.

## 15. Limits and checks during implementation

- Verify that `width_bucket` over the bounds array keeps the index range on each table. The `WHERE` bounds are separate untyped parameters, and the array is typed to match the column: `timestamptz[]` for `firstIncomingAt`, `timestamp[]` holding UTC for `Order.createdAt`. If it does not, use one `count(*) FILTER (WHERE … >= $i AND … < $i+1)` per bucket over the same range. The capability contract does not change.
- The bounds array is a typed cast (`timestamptz[]` for `firstIncomingAt`, `timestamp[]` for `Order.createdAt`). If PrismaPg sends the `Date[]` elements as `timestamptz`, casting them to `timestamp[]` uses the session `TimeZone`, and every sales bucket shifts when that zone is not UTC. The boundary test «an order created Sunday 15 nov 23:30 Lima counts before Monday 16 nov 00:00 Lima and one at 00:10 after» guards it; the `count(*) FILTER` fallback with untyped scalar bounds avoids the cast entirely.
- Verify that React Router streams a promise returned in the loader object under the current server setup (`entry.server.tsx`), and that a client revalidation re-suspends the `Suspense` boundary. If it does not, show the skeletons from `useRevalidator().state` instead.
- The statement count of the `weeks` path is pinned by the integration test. A change in reads updates `publicationWeeksPathStatements`, and the unit tests then require a budget that still fits.
- The cache is per process. With more than one core process, loads can differ by up to the TTL, which the product's one-minute freshness accepts.
- Left out: messages from Instagram, TikTok or Facebook; recognizing contacts across linked numbers; and anything the product draft lists outside this version.

### Review suggestions not taken

- A partial index `WHERE "firstIncomingAt" IS NOT NULL`: not added. Seller-only chats are few, and a plain index keeps the migration identical to the existing ones.
- Caching `MIN(Chat.createdAt)` per company without a TTL: replaced by the `(companyId, createdAt)` index. The index needs no second cache mechanism.
- Moving the backfill to its own migration file: not done. The file uses the precedent's two explicit transaction blocks in [7](#7-persistence), which already separate it from the `ALTER`.
- Running the backfill again after deploy: not scheduled. The deploy gap is accepted because no production stores exist.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 (loader contract + screen stub)      T1 (new-chats signal)
            │                    └──────────────┐   │
Wave 2:  T3 (screen) ◀── T0              T2 (weekly read + route) ◀── T0, T1
            └──────────────┬────────────────────┘
Wave 3:              T4 (end-to-end test)
Closing (outside the plan): documentation worker promotes the drafts into docs/social-publications.md
```

T0 and T1 start together. T2 and T3 run in parallel and touch disjoint files:

- T2: domain, application, repositories, the `orders` and `social-publications` compositions, `src/composition/publication-weeks.ts`, `app/routes/social-publications.tsx`, `app/routes.ts` and `.env.example`.
- T3: chart, table, the screen body, labels, menu, locales and tokens.

T1 touches only `chats` files, the schema and the migrations. T4 waits for both T2 and T3.

### T0. Loader contract

**Scope:**
- `social-publications/presentation/publication-weeks-json.ts`, with `publicationWeeksJsonSchema` and `PublicationWeeksJson` exactly as in [12](#12-code-organization), plus its schema test.
- `publication-weeks-screen.tsx`, exporting `PublicationWeeksScreen(props: { weeks: Promise<PublicationWeeksJson>; onRetry: () => void; retrying: boolean })` with its final props and an empty body. T2 imports it and T3 fills it, so they never edit the same file at the same time.

**Out of scope:** domain types, `toPublicationWeeksJson` (T2) and the UI (T3).
**Acceptance criteria:**
1. A payload in state `weeks` with 2 rows, `viewsShown: false` and one row with `views: null` parses.
2. A `weeks` payload with 1 or 9 rows, or a row with negative sales, is rejected.

**Tests:** `test("rejects a loader payload with fewer than 2 weeks in the weeks state")`.
**Depends on:** nothing.

### T1. New-chats signal

**Scope:**
- `Chat.firstIncomingAt`: the schema change and the three migrations, including the development backfill.
- `incomingMessageTime`, and `recordIncomingTime` in the store transaction.
- The chats capabilities `firstMessageReceivedAt` and `countNewChatsPerBucket`, exported from `chats/composition.ts`.
- `unable_to_record_chat_first_incoming`.

**Out of scope:** weeks, publications, orders and the UI.
**Acceptance criteria:**
1. A contact's message sent Sunday 8 nov 23:50 Lima and stored Monday 00:20 leaves `firstIncomingAt` at Sunday 23:50 Lima.
2. A message without `sentAt` sets `firstIncomingAt` to its `receivedAt`.
3. A chat opened by an outgoing message on 8 nov and answered on 9 nov has `firstIncomingAt` on 9 nov; before the reply it is null.
4. An older message arriving after a newer one lowers `firstIncomingAt`, and a newer one never raises it.
5. Company B's `countNewChatsPerBucket` never counts company A's chats.
6. After a development database is migrated, chats with incoming messages have `firstIncomingAt` set.

**Tests:** the chats unit titles and the `chat-repository` and `mobile-message-routes` integration titles in [14](#14-tests).
**Depends on:** nothing.

### T2. Weekly read and route

**Scope:**
- Domain and reads:
  - The `publication-weeks.ts` domain and `readPublicationWeeks` with step tagging.
  - `firstPublicationStart` and `publicationsStartedBetween` with the strict parser.
  - `countSalesPerBucket` in orders.
  - `publication-weeks-read.ts`: the budget, the path statement count and the snapshot.
- Composition: `src/composition/publication-weeks.ts`, with the cache, `PUBLICATION_WEEKS_CACHE_SECONDS`, the catch-all and the logs.
- Route:
  - `toPublicationWeeksJson`.
  - `app/routes/social-publications.tsx`, whose loader returns `{ weeks: publicationWeeks.read(access) }` and renders T0's `PublicationWeeksScreen` with `useRevalidator` for **Reintentar**.
  - The route entries in `app/routes.ts`.

**Out of scope:** the chart, table, menu, texts and tokens.
**Acceptance criteria:**
1. Product criteria 1–9, 12–14 and 16–19 hold as values in the domain and composition integration tests, with a fixed clock (product criterion 28 is T2-5). For example, on 2 dic 2026 the weeks are 5 oct to 23 nov, and the week of 9 nov is 5 / 4 600 / 19 / 9 / 47.
2. A stored publication with an unknown channel makes the load resolve to `failed` and logs `social_publication_invalid_stored_data` once.
3. A failure of the chats count, and a thrown error in the read, both resolve to `failed`. They log `publication_weeks_read_failed` once, with `step: "new_chats"` and `step: "unexpected"` respectively, and are not cached.
4. A second load within 60 s runs no query, and a load in the next week does.
5. Two companies each read only their own weeks (product criterion 28).
6. The `weeks` state issues exactly `publicationWeeksPathStatements.weeks` statements, and the budget tests pass.

**Tests:** the domain, use case, budget, composition, orders, publications and composition integration titles in [14](#14-tests).
**Depends on:** T0, T1.

### T3. Screen

**Scope:**
- The chart: `week-chart-layout.ts` and the chart component.
- The table, the footnote and every state (`failed`, `no_publications`, `no_messages`, `not_enough_weeks`, `weeks`), with the product texts, skeletons and announcements.
- The selection model for pointer, keyboard and touch, and `week-labels.ts`.
- The body of `PublicationWeeksScreen`.
- The menu item, `active` and the breadcrumb in `private-layout.tsx`.
- The `publicationWeeks` and `nav.socialPublications` texts in `es` and `pt`.
- The four chart tokens in `design-tokens.json`, `app.css` and `design-system-core.md`.
- Stories with fixture payloads for every state.

**Out of scope:** the loader, the reads and the cache.
**Acceptance criteria:**
1. Each rendering of product criteria 1, 2, 7, 8, 10–17, 19–27 holds in component tests with fixture payloads, with the exact product texts:
   - the row «Semana del 9 nov | 5 (1 live · 1 video · 3 estados) | 4 600 | 19 | 9 | 47 %» and the same values in its tooltip;
   - «0» with no breakdown;
   - the link-notice line only when `linkNoticeShown`;
   - the `no_messages` and `no_publications` texts, with no chart, table, link or zeros;
   - «Aún no hay suficientes datos. … desde el lunes 14 dic.»;
   - skeletons and «Cargando tus números» while pending;
   - the swipe that selects nothing;
   - the marker shape next to the colour in the legend and the tooltip;
   - «Publicaciones en redes» right after «Ventas», with its breadcrumb;
   - the Portuguese texts and number format.
2. Each token reaches 3:1 against `background` in light and dark mode. The computed ratios are recorded in the PR.
3. At a 375 px wide viewport there is no horizontal page scroll. Only the table scrolls, with «Semana» fixed.

**Tests:** the presentation titles and the private-layout title in [14](#14-tests); T3 creates `app/routes/private-layout.test.tsx`. The [coverage table](#product-acceptance-criteria-coverage) shows the mapping.
**Depends on:** T0.

### T4. End-to-end test

**Scope:** the E2E seed and the spec: publications, incoming messages and orders over three completed weeks, relative to the run date.
**Out of scope:** new behaviour, and any documentation change (`docs/social-publications.md` and the drafts belong to the closing documentation worker).
**Acceptance criteria:**
1. The E2E title in [14](#14-tests) passes in `scripts/ci.sh`.

**Depends on:** T2, T3.

### Final verification

`scripts/ci.sh` passes on the integration branch. The manual checks of [14](#14-tests) are done in a phone-width browser, in dark mode and with a screen reader, with screenshots in the pull request.

### Module page content for the documentation worker

When promoting both drafts, `docs/social-publications.md` is rewritten per the product draft's «What this version supersedes». It must say:

- **Removals:** the opening's «this document covers the record only» and «every number is typed by the seller». The whole «Meeting point with the analysis» section (per-publication windows, the «sin duración registrada» warning, overlapping windows, per-publication list fields, the window index on chats). «Analysis crossing chats and orders» in «Out of scope».
- **The weekly view:** the screen, its states and the menu position, linked to the product rules.
- **The week:** Monday 00:00 to the next Monday 00:00 in `salesTimeZone`, named by its Monday. Only completed weeks are shown. The first shown week is the later of the first publication's week and the week after the link week. At least 2 weeks are needed, and at most 8 are shown.
- **The five definitions:**
  - Publicaciones, with its breakdown (story versus status).
  - Vistas: TikTok video and photo `viewCount`, null when absent.
  - Chats nuevos: `Chat.firstIncomingAt`, the time rule `LEAST(COALESCE(sentAt, receivedAt), receivedAt)`, and seller-opened chats.
  - Ventas: the assistants' rule.
  - Ventas por chat: half up, «—» with 0 new chats.
- **«First WhatsApp message reached Yoyos»:** `MIN(Chat.createdAt)`, and the pre-link history rule.
- **Persistence:** `Chat.firstIncomingAt` (`timestamptz(3)`, never in a unique constraint), the two indexes, and the replacement of the old «`Chat.createdAt` is not the arrival time» facts.
- **The read:** owner and capabilities, one budgeted snapshot with its budget and statement count, per-bucket counts, the 60 s per-process cache, the catch-all to `failed`, and the observability events.
- **The chart:** hand-built SVG, the four colour tokens.
- **Known limitations,** from the product draft.
- **Repository memory:** memory 396b1ab8 (per-publication windows) is superseded by the weekly unit.

## 17. Questions decided by the review gate

No question went to the founder. The architecture review gate (design reviewer and performance reviewer, standing in for the founder, rounds 1 and 2, 2026-12-02) decided these points; the founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Which read budget does the load use? | `{ maxWait: 1000, timeout: 9000, statementTimeoutMs: 1000, maxStatements: 8 }` for a 7-statement path, pinned by unit tests and a measured-count integration test | Both reviewers (round 1 blocker) | The budget must keep `maxStatements × statementTimeoutMs + maxWait ≤ timeout` and one statement of headroom, as the sales budget does | `{ 1000, 10000, 1500, 8 }`, which broke the invariant and had no headroom |
| Who rewrites `docs/social-publications.md` and promotes the drafts? | A closing documentation worker, from the list in [16](#module-page-content-for-the-documentation-worker); T4 is the E2E only | Design reviewer and coordinator | Two workers would otherwise edit the same permanent document | T4 doing the promotion |
| How is `MIN(Chat.createdAt)` read? | Top-1 on a new `(companyId, createdAt)` index | Performance reviewer | The link brings the whole contact list, so a scan grows forever | A TTL-less per-company cache of the value |
| How are chats and sales bucketed? | Per bucket in SQL over domain-computed boundaries; publications by comparison in TypeScript | Performance reviewer | Constant payload and no `Intl` call per fact | One row per fact bucketed in TypeScript |
| What happens on a thrown error in the read? | The composition turns it into `failed`, logged once with `step: "unexpected"` | Design reviewer | The product keeps the title and **Reintentar** on any failure | Letting it reach the route error boundary |
| Does a store with only outgoing messages see «vincula tu WhatsApp»? | No: it has a first message in Yoyos | Both reviewers, no objection | Consistent with «reached Yoyos» | A separate check for incoming messages |

Decided unless objected (no objection from the gate):

- New chats come from a new `Chat.firstIncomingAt` column, kept in the message store transaction, not from a read of `ChatMessage` on each load.
- A message without a send time counts at the time Yoyos stored it, and a send time is never taken later than that.
- «First WhatsApp message reached Yoyos» is the store's earliest chat creation, in any direction, read through a new `(companyId, createdAt)` index. A store with only outgoing messages therefore skips the «vincula tu WhatsApp» state.
- History from before the link is already dropped on the phone. Returning customers count as new on their first message after linking, as the footnote says.
- Week: Monday 00:00 to the next Monday 00:00 in `salesTimeZone`, named by its Monday. The domain computes the boundaries. Chats and sales are counted per week in SQL, and publications are bucketed in TypeScript.
- Ventas use the assistants' rule: not cancelled, and unconfirmed catalog orders never count.
- One repeatable-read snapshot per load, with budget `{ maxWait: 1000, timeout: 9000, statementTimeoutMs: 1000, maxStatements: 8 }` for a 7-statement path. Any failed part, or any thrown error, becomes the inline error and is logged once.
- Cache in the core process, per company, 60 s (`PUBLICATION_WEEKS_CACHE_SECONDS`), for successes only. Processes may differ within that minute.
- SSR loader with a streamed promise, no new HTTP endpoint, retry by revalidation.
- Hand-built SVG chart with no chart library, and four new colour tokens.
- 8 weeks, a minimum of 2 and the 4-week link notice are constants in the domain (initial values, adjustable), not environment variables.
- The `ALTER` and the development backfill sit in one migration file with two explicit transaction blocks, as in `20261029014204`. The deploy gap for messages stored by the old process is accepted because there is no production data.
- Route path `social-publications`. No mobile or shared contract changes.
- Implementation tasks leave `docs/social-publications.md` and the drafts untouched. A documentation worker promotes them at the end, using the list above.

Deferred items with real risk: none. Items left out of this version are those in the product draft.
