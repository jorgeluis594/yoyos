# Social publications

A social publication is a piece of content a seller published on a social network (a TikTok live, an Instagram reel, a WhatsApp status), also recorded after the fact. It exists so Yoyos knows when each piece went out and can put the seller's chats and sales next to her content. This document covers the record and the **weekly view**, the one screen that crosses publications with chats and sales: [The weekly view](#the-weekly-view).

Views, saves and shares of a publication are typed by the seller or, for TikTok, imported (the import is not built yet). The sale never closes inside a network: it always goes through Yoyos (chat, catalog or manual sale).

## Scope

- Surface: the seller panel has one read-only screen, the weekly view. No surface records, edits or deletes publications yet (neither the panel nor the mobile app); the use cases and rules below are kept so the recording screen and the TikTok import only add over them.
- Every user of the company with access to the seller panel can register, edit and delete every publication (once a screen exists) of the company and sees the weekly view. The buyer and the AI assistants (MCP) never see publications or the weekly view.
- The only protection is company isolation, so a store never sees a competitor's content plan.
- There are no previous publications; every company starts with an empty list.

## Fields

A publication needs only network, format and start. Everything else is optional.

| Field | Meaning |
| --- | --- |
| Network | `tiktok`, `instagram`, `whatsapp` or `facebook`. A closed list: no «Otra red». Reason: free networks split formats («TikTok», «tik tok», «TT») and break the comparison. |
| Format | `live`, `video`, `photo` or `story`. «Video» covers a TikTok video, an Instagram reel and a Facebook video or reel; «photo» covers a photo or a carousel; `story` is content that disappears after 24 h, labelled «Historia» on Instagram and Facebook and «Estado» on WhatsApp. «Post» is not a format. Reason: one `story` code avoids combinations that do not exist (an Instagram status) and keeps one format across networks. |
| Start | When the content went out or the live began, to the minute, in America/Lima. |
| Duration | Only for a live; optional; 1 minute to 24 hours. |
| Metrics | Views, saves, shares: optional whole numbers from 0 to 999 999 999, only those the format offers. |
| Products shown | Optional; products, not variants; each at most once; up to 100. |
| Recorded at, last changed at | Kept by Yoyos, never shown. Recorded-at stays apart from the start so a retroactive entry loses neither. |

Only the latest version is kept; there is no edit history. The accuracy of the analysis does not depend on any default: a missing duration, metric or product is stored as absence.

### Networks and formats

| Network | Formats offered |
| --- | --- |
| TikTok | Live, Video, Foto |
| Instagram | Live, Video, Foto, Historia |
| Facebook | Live, Video, Foto, Historia |
| WhatsApp | Estado |

A combination outside the table cannot be chosen in the form and is rejected if it arrives. The valid lists live in `shared/social-publications.ts`; the database holds text codes without an enum or `CHECK` on them. Reason: a new network is a change of one list in code (it needs a label, icon, formats and metrics anyway) and no migration. Consequence: a stored code the application does not know is reported as invalid stored data, never mapped to a guess, so codes are never renamed or removed once used.

### Metrics offered

| Format | Views | Saves | Shares |
| --- | --- | --- | --- |
| Live (any network) | yes | no | no |
| Video, Foto on TikTok or Instagram | yes | yes | yes |
| Video, Foto on Facebook | yes | no | yes |
| Historia, Estado (any network) | yes | no | no |

A metric the format does not offer is rejected if it arrives; no rule repairs input by dropping it. Metrics are three typed nullable columns (not JSON, not one row per metric). Reason: the set is closed at three, the database can then reject text and negatives and aggregate without parsing; a fourth metric is one more nullable column.

### Absence versus zero

| Missing fact | Stored as | Meaning |
| --- | --- | --- |
| Duration of a live | `NULL` | Not recorded. A live without duration is valid. No default is invented. |
| A metric | `NULL` | Not entered. A stored `0` is a zero the seller typed. |
| Products shown | No rows | No product recorded. «None were shown» and «not recorded» are not told apart. |

Reason: «0 guardados» and «no lo anoté» are different facts, and an average must count only the first.

### Start and the clock

- The seller types a day and a minute in the store's zone; core converts them to an instant (`shared/store-time.ts`, correct for any IANA zone, with daylight saving rules fixed in its tests). The zone is `salesTimeZone` (`America/Lima`) chosen in the feature's composition. Shown in Lima everywhere, whatever the device's zone.
- No future: a start after the current minute in Lima is rejected («Esa hora todavía no llega. Solo se registra lo que ya publicaste.»). The form's default «now» and the check use core's clock, not the device's, so keeping the default time is never rejected. There is no lower limit.
- Known limitation: Yoyos has no time zone per store ([AI assistants](assistants.md)); a store outside Peru that types its local time records a shifted start. The hint «Hora de Perú» says it.

### Duration entry

| Entry | Meaning |
| --- | --- |
| Both fields empty | No duration. |
| Only one field filled | The empty one counts as 0. |
| Minutes above 59 | Added into hours and rewritten when leaving the field: «90» → «1 h 30 min»; 2 h and 90 min → «3 h 30 min». |
| Total 0, or above 1 440 minutes (also after adding) | «La duración va de 1 minuto a 24 horas.» |
| Not a whole number | «Ingresa horas y minutos enteros.» |

A live is stored as start plus duration (the seller remembers «empecé a las 8, duró dos horas»); the end is derived. Reason: one rule to enforce, and a correction of the start never silently changes the length. Right after a live «now» is when it ended, so the time is labelled **Hora de inicio** with a hint to enter when it began. The 24 h life of a story is a property of the format, not stored.

### Metric entry

| Entry | Meaning |
| --- | --- |
| Digits, optionally with one kind of thousands separator (space, period, comma) in groups of three: «1200», «1 200», «1.200», «1,200» | 1 200 |
| A separator not in groups of three («1,5») | «Ingresa un número entero, sin decimales.» |
| Letters, an abbreviation («1.2k», «mil») or a sign | «Escribe el número completo, solo con cifras. Ej.: 1200.» |
| Above 999 999 999 | «Revisa el número: es demasiado grande.» |
| Empty | Not entered. |

### Changing network or format in the form

| Change | Effect |
| --- | --- |
| New network offers the chosen format | The format stays. |
| New network does not offer it | The format is cleared; saving without choosing shows «Elige el tipo.». |
| To WhatsApp | «Estado» is selected by itself. |
| Fields the new network or format does not offer | They hide; what was typed stays in the form while it is open and reappears on switching back. Only the fields visible when saving are sent. |

No network or format is preselected. Reason: a wrong preselection would be saved unnoticed and distort the analysis; choosing costs two taps.

### Products shown

Products, not variants. Reasons: size and colour are settled in the chat; recording variants would turn one tap into a dozen; products are never deleted ([Products](products.md)), so the reference never breaks, while variants can be deleted and replaced. The analysis can still reach the sale through order item → variant → product. A product is referenced, not copied: a renamed product shows its current name. The order in which products appeared is not kept; they show alphabetically.

### Other rules

| Aspect | Behavior |
| --- | --- |
| Editing | Every field can be changed any number of times; the whole record is replaced. Last save wins, with no version check and no warning of another device. Reason: a publication has no effect on money, stock or orders. |
| Deleting | Final; removes the publication and its shown-product rows. Reason: no effect on money, stock or orders, so voiding adds nothing. |
| Repeated create | Two publications with the same network, format and start are allowed. A create repeated with the same id (after an outcome in doubt) creates nothing and is answered «Esta publicación ya se registró.» with **Ver publicación**. |
| List order | By start, newest first, then by id, so pages stay stable. |
| Any other rejection (a product that is not the company's, a malformed body) | «No pudimos guardar la publicación. Recarga la página e inténtalo otra vez.» Not reachable from a well-formed form. |

## Recording screens

No screen records publications for now: they will arrive through integration (TikTok first) and a redesigned recording screen. The form-level rules above (default time, switching network or format, messages) describe the behavior that screen must respect and are not built today.

## Persistence

Prisma models `SocialPublication` and `SocialPublicationProduct` ([schema](../apps/core/prisma/schema.prisma)); the migration creates both with `companyId` defaulting from `app.company_id` and enabled, forced row level security ([RLS with Prisma](rls-with-prisma.md)). Fields and checks are those of the schema and migration; what is not obvious from them:

- Name: a bare `Publication` collides with the catalog's code (`Company.catalogPublished`, «Publicar catálogo»). Rejected: `ContentPost` (a post is one of the formats) and `SocialContent` (reads as the media file, which Yoyos does not store).
- The publication hangs directly off `Company`. Rejected: a social-account entity (nothing to say about an account without integration) and a campaign entity (nobody asked, the analysis groups by network and format).
- The shown products are a child table with a composite key `(companyId, publicationId, productId)`, foreign keys that include `companyId` (so another company's product is rejected), cascade on the publication and restrict on the product. Rejected: an array or JSON of ids, which has no foreign key, no company check and no index for «where was this product shown».
- Indexes: `(companyId, startedAt DESC, id)` serves the list and the analysis' date range; `(companyId, productId)` serves the product side. Network and format get none: a company publishes a handful of pieces per day.
- No attribution is stored on `Chat` or `Order`: the weekly view compares numbers of the same week and never links a sale or a chat to a publication. Instants are compared as UTC: `Chat.createdAt` and `Order.createdAt` are `timestamp(3)` holding UTC, while `startedAt` and `Chat.firstIncomingAt` are `timestamptz(3)`.
- A stored row is read through a strict parser (known codes, an offered combination, a duration only on a live, counts in range); a row that fails is reported as invalid stored data with the publication id and logged once.

## Code

- `shared/social-publications.ts`: closed lists, formats per network, metrics per format, limits and the typed count and duration parsers. `shared/store-time.ts`: wall time ↔ instant for a zone. Pure; mobile will import them.
- `apps/core/src/features/social-publications/`: `domain/` builds a publication from plain fields applying the rules in this order (id, known network and format, offered combination, start not after now, duration, metrics, products) and never repairs input; `application/` holds the use cases (record, edit, delete, list, get, find the page of a new row) with the clock and zone injected; `infrastructure/` holds the repository and row parser; `presentation/` holds only the wire schemas; `composition.ts` exposes `socialPublications`, including the reads of the weekly view (`weekReads`).
- Wire schemas of the record live in the feature's `presentation/schemas.ts`, not in `shared/contracts/`, because no client consumes them yet; whatever adds an API (the recording screen, the TikTok import or mobile) moves them to `shared/contracts/` unchanged. The weekly view's loader JSON schema also stays in the feature's `presentation/`: only the web uses it. Requests are strict, responses non-strict so a later optional field breaks no client. There is no `/api/social-publications` yet.

### Create, edit and delete

- Create reads the id before inserting; a primary-key violation is returned without another statement (the transaction is aborted) and the id is read again in a new transaction: visible means already exists, invisible means another company holds the id. This is the pattern of the catalog order; there is no idempotency table. A product-key violation answers `PRODUCT_NOT_FOUND` and rolls back.
- Edit updates the row under a row lock, then replaces the product set; an edit concurrent with a delete either finds nothing or blocks the delete until it commits. Delete is one statement; the cascade removes the product rows.
- The list reads rows, total and shown products in one read snapshot, so the count matches the rows.

### Observability

One info event `social_publication_changed` per committed write (logged after commit, never from the re-read transaction) and one error event per technical failure (`social_publication_write_failed`, `social_publication_read_failed`, `social_publication_invalid_stored_data`). Rejections are not logged. Never logged: metric values, start times, product names or ids, request bodies. Adoption (publications per active company per week) is read from the recorded-at column, not from logs.

## Tests

The weekly view's week, state, count and Vistas rules are pure domain tests; the read has use case tests with fakes, a budget test and integration tests under `core_app` (including isolation between companies and the statement count of the longest path); the chart geometry and the screen have unit tests, and one web journey covers the happy path. Rules of the record are covered in `shared/*.test.mjs`, the domain and use case tests with fakes, the row parser, the wire schema tests, the composition test and the repository integration tests under the real `core_app` role (including that two companies never see each other's publications) ([Testing conventions](testing-conventions.md)). The record has no route, screen or browser tests because it has no screen.

## The weekly view

The screen **Publicaciones en redes** in the seller panel (menu item right after «Ventas», megaphone icon; route `social-publications`, localized in `es` and `pt`). The unit of analysis is the week: the owner compares her last completed weeks, usually on Monday morning, to decide what to publish next. Reason: small sellers measure by week, and per-publication windows, a time-slot baseline or payday exclusion add precision nobody asked for. The screen is read-only, web only (no mobile version), and shows association between numbers of the same week, never cause: it never says a publication «brought», «caused» or «generated» chats or sales.

### The week

| Aspect | Rule |
| --- | --- |
| Week | Monday 00:00 (inclusive) to the next Monday 00:00 (exclusive) in the store's zone (`salesTimeZone`, America/Lima), identified by its Monday and named «Semana del 9 nov» (year added when the Monday is not in the current year: «Semana del 28 dic 2026»). |
| Which weeks | Completed weeks only. A half week always looks low, so the current week is never shown. |
| First shown week | The later of the week of the first recorded publication and the week after the week in which the first WhatsApp message reached Yoyos. Earlier weeks are unknown, not zero, and the link week itself is partial. |
| Enough data | At least 2 completed weeks from the first shown week; the page says from which Monday the numbers appear. |
| Range | The latest 8 completed weeks. Older weeks are not shown. |

The minimum, the maximum and the 4-week link notice below are named constants of the domain, adjustable.

### The five numbers

| Number | Definition |
| --- | --- |
| Publicaciones | Recorded publications whose start falls in the week, any network and format; a shown week with none reads 0. Breakdown by format, in this order: lives, videos, fotos, historias (Instagram and Facebook `story`), estados (WhatsApp `story`); zero formats omitted. Reason: one `story` code is stored, but the seller tells a status from a story. |
| Vistas | Sum of `viewCount` of TikTok videos and photos that started in the week; a publication's views count in the week it was published even if they grow later. Publications without a count add nothing; a week where none has a count reads «—» and the line skips it. Lives and other networks add nothing. The whole series (line, legend, tooltip row, column, footnote line) is absent while no shown week has views. |
| Chats nuevos | Contacts whose first incoming message was sent in the week ([Chat.firstIncomingAt](#chats-nuevos-and-chatfirstincomingat)). A contact never counts twice; a chat opened by the seller counts in the week the contact first replies. Only WhatsApp chats exist; Instagram, TikTok and Facebook direct messages are not counted. |
| Ventas | Orders created in the week, from any source (chat, catalog, manual), not cancelled, paid or not, counted as orders not money; unconfirmed catalog orders never exist for it. An order cancelled later leaves the week. Same rule as [AI assistants](assistants.md). |
| Ventas por chat | Ventas ÷ Chats nuevos of the week, as a whole percentage, half rounded up (9 ÷ 19 → 47 %); «—» with 0 new chats. It can exceed 100 % (catalog orders have no chat; returning customers buy without being new) and is shown as is. Not a conversion rate: no sale is traced to a chat. |

### Chats nuevos and Chat.firstIncomingAt

A new chat is a contact writing for the first time (one chat per contact forever, so a returning customer never creates a chat). `Chat.firstIncomingAt` (`timestamptz(3)`, nullable) holds the earliest incoming message time of the chat. `chats` writes it in the same transaction that stores each new incoming message, lowering it when an older message arrives later (a late sync), and never from outgoing messages; it is never part of a unique constraint, so the conditional update does not block the inserts that reference the chat. See [WhatsApp](whatsapp.md#core-registering-a-message).

- Time of one message: `LEAST(COALESCE(sentAt, receivedAt), receivedAt)`: WhatsApp's send time, or the time core stored the message when the phone gave none, never later than that stored time. Reason: a message cannot be sent after Yoyos received it, so a device clock running ahead never moves a contact into a future week. A message sent Sunday 23:50 Lima and stored Monday 00:20 counts in the Sunday's week.
- Reason for a column and not a read over `ChatMessage`: that read would scan every incoming message of the company on each load and grow with history; the column is written about once per chat and one index serves it.

**First WhatsApp message reached Yoyos** is `MIN(Chat.createdAt)` of the company: a chat is created in the same transaction as its first stored message, so its earliest creation is the earliest stored message, read as top-1 through the index `(companyId, createdAt)`. A store whose only stored messages are outgoing already has a first message. `Chat.createdAt` is when Yoyos stored the chat, not when the customer wrote, which is why new chats do not use it.

History before the link: the phone keeps live messages and history only when dated at or after the link cutoff, and drops history with an unknown date, so a returning customer counts as new the first time she writes after linking. Reason: the founder decided that messages from before the link are never imported. The footnote explains it.

### States

First match wins:

| State | Shown |
| --- | --- |
| Load failure | Inside the page, under the subtitle, with **Reintentar** (progress, not pressable twice). Never an empty chart or zeros; no partial read is shown. |
| No recorded publication (every store today) | «Todavía no hay publicaciones registradas…» naming the TikTok connection as the way publications arrive and saying it is not available yet. No chart, table or link; the TikTok import replaces that sentence with its **Conectar TikTok** action. Reason: hiding the menu item would need conditional navigation and the import must point to the screen. |
| Publications but no WhatsApp message in Yoyos | Weeks are counted from the first WhatsApp message in Yoyos; WhatsApp is linked from the mobile app. No chart or table. |
| Fewer than 2 completed weeks | «Aún no hay suficientes datos…» with the Monday from which numbers appear. |
| 2 to 8 completed weeks | Chart, table and footnote. |

Loading shows skeletons and announces «Cargando tus números». Title, subtitle, breadcrumb and menu stay in every state.

### Chart, table and footnote

- **Chart:** one line per series (Vistas circle, Publicaciones square, Chats nuevos triangle, Ventas diamond), each scaled from its own lowest to its own highest shown week, so it compares how numbers move, not their size; there are no numbers on the vertical axis, and the heading says so in the supporting text colour. Straight segments, never curves; a series with the same value every week is flat at mid height; the Vistas line stops at weeks without a value. Each line carries its name at its right end, separated vertically when they overlap and keeping the order of values; a narrow window drops those labels and the legend identifies the lines. Reason for per-series scaling: the four numbers have different magnitudes and only their movement is compared.
- **Selection:** one week at a time, shared by the chart and the table (hover, tap, or arrow keys); a vertical guide and a tooltip with the week's absolute values and Ventas por chat («—» rows keep their place). The chart is a single focusable element (Left/Right, Home/End, Escape; tabbing in selects the newest week and the change is announced once in a polite live region); the table is the accessible equivalent, a real table with the week as row header, newest week first, no sorting or pagination, scrolling sideways with «Semana» fixed in a narrow window. A swipe is not a tap.
- **Footnote:** one definition per line (Publicaciones: those registered in Yoyos; Vistas: TikTok videos and photos, updated daily; Chats nuevos: people who wrote to your WhatsApp for the first time; Ventas: non-cancelled orders, paid or not; Ventas por chat: may pass 100 %). A further line says that returning customers count as new after linking WhatsApp, shown while the oldest shown week is within the first 4 weeks after the link week. Reason for «registered in Yoyos»: with only the TikTok import a week of statuses would read 0 and look like nothing was posted.
- The chart is hand-built SVG with no chart dependency: one chart with per-series scaling, marker shapes, label separation, a single focusable element and a shared selection would override almost every part of a library and add weight to the panel bundle. Its geometry is a pure function.
- Four colour tokens `chart-views`, `chart-publications`, `chart-chats`, `chart-sales` ([design tokens](design-tokens.json), [core design system](design-system-core.md)) with light and dark values; lines and markers reach 3:1 against the background in both modes, text uses the text colours.
- Texts in `es` and `pt` (the `publicationWeeks` namespace of the panel locales); numbers and dates use the panel's formatting for the language.

### Known limitations

None of these gets a mechanism; the first two are visible on screen.

| Limitation | Effect |
| --- | --- |
| Messages sent before the link are never brought in. | In the first weeks after linking, returning customers count as new: Chats nuevos high, Ventas por chat low (footnote line). |
| Only recorded publications count. | With only the TikTok import, lives and statuses do not appear (footnote). |
| Chats come only from WhatsApp. | Direct messages on other networks are not counted (footnote). |
| A contact is recognized per linked WhatsApp number. | Linking another number makes returning customers new again. |
| Messages do not reach Yoyos while the seller is unlinked or signed out, an iPhone stays suspended, or the phone stays off longer than WhatsApp keeps undelivered messages. | Those weeks show Chats nuevos low or 0 and Ventas por chat high or «—»; late messages land in the week they were sent. |

### The read

- Owner: `social-publications` owns `readPublicationWeeks` and the week rules; `chats` (`firstMessageReceivedAt`, `countNewChatsPerBucket`) and `orders` (`countSalesPerBucket`) take part through capabilities of their `composition.ts`, wired in `src/composition/publication-weeks.ts`. No feature reads another's tables.
- The domain computes the week boundaries as instants (the Monday 00:00 of each shown week plus the one that ends the range). Chats and sales are counted per bucket in SQL over those boundaries and come back as at most 8 counts whatever the volume; publications come back as rows and are bucketed in TypeScript. The zone rule lives in one pure function and SQL never sees a zone. Range bounds are untyped parameters, never cast, so the forced RLS policy keeps the indexes.
- Indexes: `(companyId, firstIncomingAt)`, `(companyId, createdAt)` on `Chat` (the first message in the link brings the whole contact list, so a scan would grow forever), `(companyId, startedAt DESC, id)` and `Order (companyId, createdAt, id)`.
- One repeatable-read budgeted snapshot under the company's isolation wraps all reads, so publications, chats and sales share one instant. A state that is not `weeks` stops after the first reads. Budget: 1 s statement timeout, 8 statements maximum for a 7-statement longest path, 9 s transaction, keeping `maxStatements × statementTimeout + maxWait ≤ timeout` with one statement of headroom; the budget and the path statement count live in `publication-weeks-read.ts` and are pinned by tests.
- Failure: any failed step (tagged with its step), thrown error or loader payload that does not match its schema becomes the `failed` state and is logged once; the streamed promise never rejects, so the route error boundary never replaces the title. An invalid stored publication fails the read.
- Cache: in-process, per company and current week, successful results only, `PUBLICATION_WEEKS_CACHE_SECONDS` (60 by default, 0 disables it). No single-flight and no shared cache: each core process keeps its own, so two may differ by up to the TTL, within the one minute of staleness the product accepts. Monday 00:00 in Lima changes the key. Views update once a day through the import.
- Delivery: the SSR loader streams the result to the page under `Suspense`; **Reintentar** revalidates the loader. There is no HTTP endpoint and no shared contract.
- Events: `publication_weeks_read` (info, uncached success: state, week count, duration), `publication_weeks_read_failed` (error, once per failed load, with the step or `unexpected`), `social_publication_invalid_stored_data`, `unable_to_record_chat_first_incoming`. Never logged: counts, views, sales, message times, contact identifiers or texts.

## Out of scope

Recording publications by hand on the weekly screen or any other (the recording screen); a cover grid (TikTok import); closing the cycle with «repetí / soltá / probá»; per-publication windows, a time-slot baseline and payday exclusion; best-time recommendations and attribution of each sale to a publication; an ad tag from a prefilled chat text; telling returning customers apart after linking WhatsApp or another number, or counting returning customers who write because of a publication; chats from Instagram, TikTok or Facebook direct messages; filtering the weekly view by network or format, choosing its range, more than 8 weeks or exporting; recording from the mobile app; AI assistants reading publications; importing metrics from the networks; a link or a free-text note per publication; filters or search in the record's list; more networks, metrics or accounts; showing a variant. Each is added only when the founder asks for it.
