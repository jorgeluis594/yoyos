# Social publications

A social publication is a piece of content a seller published on a social network (a TikTok live, an Instagram reel, a WhatsApp status), also recorded after the fact. It exists so Yoyos knows when each piece went out and can put the seller's chats and sales next to her content. This document covers the record and the **weekly view**, the one screen that crosses publications with chats and sales: [The weekly view](#the-weekly-view).

Publications arrive through the TikTok import: the seller connects her TikTok account and Yoyos brings her videos with their views and shares ([TikTok connection and import](#tiktok-connection-and-import)). The record also keeps the rules for publications typed by hand and their metrics. The sale never closes inside a network: it always goes through Yoyos (chat, catalog or manual sale).

## Scope

- Surface: the seller panel has one screen, the weekly view, which also carries the TikTok connection block. No surface records, edits or deletes publications by hand (neither the panel nor the mobile app); the use cases and rules below are kept so a future recording screen only adds over them.
- Every administrator of the company (`publications.manage`, [Access](access.md)) can register, edit and delete every publication (once a screen exists) of the company and sees the weekly view. The buyer and the AI assistants (MCP) never see publications or the weekly view.
- The only protection is company isolation, so a store never sees a competitor's content plan.
- There are no previous publications; every company starts with an empty list.

## Fields

A publication needs only network, format and start. Everything else is optional.

| Field | Meaning |
| --- | --- |
| Network | `tiktok`, `instagram`, `whatsapp` or `facebook`. A closed list: no «Otra red». Reason: free networks split formats («TikTok», «tik tok», «TT») and break the comparison. |
| Format | `live`, `video`, `photo` or `story`. «Video» covers a TikTok video, an Instagram reel and a Facebook video or reel; «photo» covers a photo or a carousel; `story` is content that disappears after 24 h, labelled «Historia» on Instagram and Facebook and «Estado» on WhatsApp. «Post» is not a format. Reason: one `story` code avoids combinations that do not exist (an Instagram status) and keeps one format across networks. |
| Start | When the content went out or the live began, in America/Lima. Typed starts are to the minute; an imported video keeps the second TikTok gives. |
| Duration | Optional. A live: whole minutes, 1 minute to 24 hours, stored in seconds (× 60). A TikTok video: whole seconds as TikTok reports them, 1 second to 24 hours. Reason: a 15-second video would read 0 minutes. No screen shows it; it is kept for the analysis. A typed video has no duration. |
| Metrics | Views, saves, shares: optional whole numbers from 0 to 999 999 999, only those the format offers. |
| Products shown | Optional; products, not variants; each at most once; up to 100. |
| External id | Optional text of 1 to 64 characters: the network's own identifier of the item, set only on imported publications. Unique per company and network. Hand-typed publications have none. |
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
| Duration of a live or an imported video | `NULL` | Not recorded. A live without duration is valid; a video TikTok reports without length, with 0 or above 24 h has none. No default is invented. |
| A metric | `NULL` | Not entered or not returned. A stored `0` is a zero the seller typed or TikTok returned. |
| Products shown | No rows | No product recorded. «None were shown» and «not recorded» are not told apart. |

Reason: «0 guardados» and «no lo anoté» are different facts, and an average must count only the first.

### Start and the clock

- The seller types a day and a minute in the store's zone; core converts them to an instant (`shared/store-time.ts`, correct for any IANA zone, with daylight saving rules fixed in its tests). The zone is `salesTimeZone` (`America/Lima`) chosen in the feature's composition. Shown in Lima everywhere, whatever the device's zone.
- An imported start is TikTok's instant, kept to the second and shown in Lima; the «to the minute» and «no future» rules apply only to typed starts.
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

The typed duration is in minutes; the domain stores seconds (minutes × 60) and the row parser accepts a live duration only in whole minutes. A live is stored as start plus duration (the seller remembers «empecé a las 8, duró dos horas»); the end is derived. Reason: one rule to enforce, and a correction of the start never silently changes the length. Right after a live «now» is when it ended, so the time is labelled **Hora de inicio** with a hint to enter when it began. The 24 h life of a story is a property of the format, not stored.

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

No screen records publications by hand: they arrive through the TikTok import, and a redesigned recording screen may follow. The form-level rules above (default time, switching network or format, messages) describe the behavior that screen must respect and are not built today.

## Persistence

Prisma models `SocialPublication` and `SocialPublicationProduct` ([schema](../apps/core/prisma/schema.prisma)); the migration creates both with `companyId` defaulting from `app.company_id` and enabled, forced row level security ([RLS with Prisma](rls-with-prisma.md)). Fields and checks are those of the schema and migration; what is not obvious from them:

- Name: a bare `Publication` collides with the catalog's code (`Company.catalogPublished`, «Publicar catálogo»). Rejected: `ContentPost` (a post is one of the formats) and `SocialContent` (reads as the media file, which Yoyos does not store).
- The publication hangs directly off `Company`. Rejected: a social-account entity (nothing to say about an account without integration) and a campaign entity (nobody asked, the analysis groups by network and format).
- The shown products are a child table with a composite key `(companyId, publicationId, productId)`, foreign keys that include `companyId` (so another company's product is rejected), cascade on the publication and restrict on the product. Rejected: an array or JSON of ids, which has no foreign key, no company check and no index for «where was this product shown».
- Indexes: `(companyId, startedAt DESC, id)` serves the list and the analysis' date range; `(companyId, productId)` serves the product side. Network and format get none: a company publishes a handful of pieces per day.
- No attribution is stored on `Chat` or `Order`: the weekly view compares numbers of the same week and never links a sale or a chat to a publication. Instants are compared as UTC: `Chat.createdAt` and `Order.createdAt` are `timestamp(3)` holding UTC, while `startedAt` and `Chat.firstIncomingAt` are `timestamptz(3)`.
- A stored row is read through a strict parser (known codes, an offered combination, a duration only on a live or a video, a live duration in whole minutes, counts in range); a row that fails is reported as invalid stored data with the publication id and logged once.

## Code

- `shared/social-publications.ts`: closed lists, formats per network, metrics per format, limits and the typed count and duration parsers. `shared/store-time.ts`: wall time ↔ instant for a zone. Pure; mobile will import them.
- `apps/core/src/features/social-publications/`: `domain/` builds a publication from plain fields applying the rules in this order (id, known network and format, offered combination, start not after now, duration, metrics, products) and never repairs input; `application/` holds the use cases (record, edit, delete, list, get, find the page of a new row) with the clock and zone injected; `infrastructure/` holds the repository and row parser; `presentation/` holds only the wire schemas; `composition.ts` exposes `socialPublications`, including the reads of the weekly view (`weekReads`).
- Wire schemas of the record live in the feature's `presentation/schemas.ts`, not in `shared/contracts/`, because no client consumes them yet; whatever adds an API (the recording screen, the TikTok import or mobile) moves them to `shared/contracts/` unchanged. The weekly view's loader JSON schema also stays in the feature's `presentation/`: only the web uses it. Requests are strict, responses non-strict so a later optional field breaks no client. There is no `/api/social-publications` yet.
- Duration is `DurationSeconds`; typed minutes are parsed and converted. The weekly read's publication query selects `durationSeconds`.

### Create, edit and delete

- Create reads the id before inserting; a primary-key violation is returned without another statement (the transaction is aborted) and the id is read again in a new transaction: visible means already exists, invisible means another company holds the id. This is the pattern of the catalog order; there is no idempotency table. A product-key violation answers `PRODUCT_NOT_FOUND` and rolls back.
- Edit updates the row under a row lock, then replaces the product set; an edit concurrent with a delete either finds nothing or blocks the delete until it commits. Delete is one statement; the cascade removes the product rows.
- The list reads rows, total and shown products in one read snapshot, so the count matches the rows.

### Observability

One info event `social_publication_changed` per committed write (logged after commit, never from the re-read transaction) and one error event per technical failure (`social_publication_write_failed`, `social_publication_read_failed`, `social_publication_invalid_stored_data`). Rejections are not logged. Never logged: metric values, start times, product names or ids, request bodies. Adoption (publications per active company per week) is read from the recorded-at column, not from logs.

## Tests

The weekly view's week, state, count and Vistas rules are pure domain tests; the read has use case tests with fakes, a budget test and integration tests under `core_app` (including isolation between companies and the statement count of the longest path); the chart geometry and the screen have unit tests, and one web journey covers the happy path. Rules of the record are covered in `shared/*.test.mjs`, the domain and use case tests with fakes, the row parser, the wire schema tests, the composition test and the repository integration tests under the real `core_app` role (including that two companies never see each other's publications) ([Testing conventions](testing-conventions.md)). The record has no route, screen or browser tests because it has no screen.

## The weekly view

The screen **Publicaciones en redes** in the seller panel (menu item right after «Ventas», megaphone icon; route `social-publications`, localized in `es` and `pt`). The unit of analysis is the week: the owner compares her last completed weeks, usually on Monday morning, to decide what to publish next. Reason: small sellers measure by week, and per-publication windows, a time-slot baseline or payday exclusion add precision nobody asked for. The weekly body is read-only and web only (no mobile version); the page also carries the [TikTok connection block](#the-screen), and shows association between numbers of the same week, never cause: it never says a publication «brought», «caused» or «generated» chats or sales.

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
| Vistas | Sum of `viewCount` of TikTok videos and photos that started in the week; a publication's views count in the week it was published even if they grow later. Publications without a count add nothing; a week where none has a count reads «—» and the line skips it. Lives and other networks add nothing. The whole series (line, legend, tooltip row, column and its help button) is absent while no shown week has views. |
| Chats nuevos | Contacts whose first incoming message was sent in the week ([Chat.firstIncomingAt](#chats-nuevos-and-chatfirstincomingat)). A contact never counts twice; a chat opened by the seller counts in the week the contact first replies. Only WhatsApp chats exist; Instagram, TikTok and Facebook direct messages are not counted. |
| Ventas | Orders created in the week, from any source (chat, catalog, manual, in-store), not cancelled, paid or not, counted as orders not money; unconfirmed catalog orders never exist for it. An order cancelled later leaves the week. Same rule as [AI assistants](assistants.md). |
| Ventas por chat | Ventas ÷ Chats nuevos of the week, as a whole percentage, half rounded up (9 ÷ 19 → 47 %); «—» with 0 new chats. It can exceed 100 % (catalog orders have no chat; returning customers buy without being new) and is shown as is. Not a conversion rate: no sale is traced to a chat. |

### Chats nuevos and Chat.firstIncomingAt

A new chat is a contact writing for the first time (one chat per contact forever, so a returning customer never creates a chat). `Chat.firstIncomingAt` (`timestamptz(3)`, nullable) holds the earliest incoming message time of the chat. `chats` writes it in the same transaction that stores each new incoming message, lowering it when an older message arrives later (a late sync), and never from outgoing messages; it is never part of a unique constraint, so the conditional update does not block the inserts that reference the chat. See [WhatsApp](whatsapp.md#core-registering-a-message).

- Time of one message: `LEAST(COALESCE(sentAt, receivedAt), receivedAt)`: WhatsApp's send time, or the time core stored the message when the phone gave none, never later than that stored time. Reason: a message cannot be sent after Yoyos received it, so a device clock running ahead never moves a contact into a future week. A message sent Sunday 23:50 Lima and stored Monday 00:20 counts in the Sunday's week.
- Reason for a column and not a read over `ChatMessage`: that read would scan every incoming message of the company on each load and grow with history; the column is written about once per chat and one index serves it.

**First WhatsApp message reached Yoyos** is `MIN(Chat.createdAt)` of the company: a chat is created in the same transaction as its first stored message, so its earliest creation is the earliest stored message, read as top-1 through the index `(companyId, createdAt)`. A store whose only stored messages are outgoing already has a first message. `Chat.createdAt` is when Yoyos stored the chat, not when the customer wrote, which is why new chats do not use it.

History before the link: only a business with the feature `whatsapp_history` sends it, and at most the 30 days before the link ([WhatsApp history](whatsapp.md#history)). It counts on the day it was sent, never on the day it arrived, so a buyer who wrote within those days is not new when writing again; the weeks up to the link week are still not shown. Anyone who last wrote before that, and every returning customer of a business without the feature, counts as new the first time they write after linking. The Chats nuevos definition explains it.

### States

First match wins:

| State | Shown |
| --- | --- |
| Load failure | Inside the page, under the subtitle, with **Reintentar** (progress, not pressable twice). Never an empty chart or zeros; no partial read is shown. |
| No recorded publication | The empty state of the connection ([The screen](#the-screen)): by default «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok**. No chart or table. Reason: hiding the menu item would need conditional navigation and the connection must point to the screen. |
| Publications but no WhatsApp message in Yoyos | Weeks are counted from the first WhatsApp message in Yoyos; WhatsApp is linked from the mobile app. No chart or table. |
| Fewer than 2 completed weeks | «Aún no hay suficientes datos…» with the Monday from which numbers appear. |
| 2 to 8 completed weeks | Chart and table. |

Loading shows skeletons and announces «Cargando tus números». Title, subtitle, breadcrumb and menu stay in every state.

### Chart, table and definitions

- **Chart:** one line per series (Vistas circle, Publicaciones square, Chats nuevos triangle, Ventas diamond), each scaled from its own lowest to its own highest shown week, so it compares how numbers move, not their size; there are no numbers on the vertical axis, and the heading says so in the supporting text colour. Straight segments, never curves; a series with the same value every week is flat at mid height; the Vistas line stops at weeks without a value. Each line carries its name at its right end, separated vertically when they overlap and keeping the order of values; a narrow window drops those labels and the legend identifies the lines. Reason for per-series scaling: the four numbers have different magnitudes and only their movement is compared.
- **Selection:** one week at a time, shared by the chart and the table (hover, tap, or arrow keys); a vertical guide and a tooltip with the week's absolute values and Ventas por chat («—» rows keep their place). The chart is a single focusable element (Left/Right, Home/End, Escape; tabbing in selects the newest week and the change is announced once in a polite live region); the table is the accessible equivalent, a real table with the week as row header, newest week first, no sorting or pagination, scrolling sideways with «Semana» fixed in a narrow window. A swipe is not a tap.
- **Definitions:** there is no footnote under the table. Each column header (Publicaciones, Vistas, Chats nuevos, Ventas, Ventas por chat) carries a small info button labelled «Qué significa <metric>» that opens a popover with the definition (a popover and not a hover tooltip, so it works on touch and by keyboard). The same text is the button's accessible description, so a screen reader hears it without opening anything and the table is understood without hovering. Texts: Publicaciones «Tus videos de TikTok.»; Vistas «Vistas de tus videos de TikTok, actualizadas cada día.»; Chats nuevos «Personas que te escribieron por primera vez a tu WhatsApp.»; Ventas «Pedidos no cancelados, pagados o no.»; Ventas por chat «…puede pasar de 100 %…». The returning-customers warning («Al vincular tu WhatsApp, tus clientes de siempre cuentan como chats nuevos la primera vez que te escriben.») is appended to the Chats nuevos definition only while the oldest shown week is within the first 4 weeks after the link week. It is not a marker on the link week because the weekly read exposes only that condition (`linkNoticeShown`), not the link week. Reason for naming TikTok videos: they are the only way publications arrive, and lives and statuses are not imported.
- The chart is hand-built SVG with no chart dependency: one chart with per-series scaling, marker shapes, label separation, a single focusable element and a shared selection would override almost every part of a library and add weight to the panel bundle. Its geometry is a pure function.
- Four colour tokens `chart-views`, `chart-publications`, `chart-chats`, `chart-sales` ([design tokens](design-tokens.json), [core design system](design-system-core.md)) with light and dark values; lines and markers reach 3:1 against the background in both modes, text uses the text colours.
- Texts in `es` and `pt` (the `publicationWeeks` namespace of the panel locales); numbers and dates use the panel's formatting for the language.

### Known limitations

None of these gets a mechanism; the first two are visible on screen.

| Limitation | Effect |
| --- | --- |
| Messages sent before the link are brought in only with `whatsapp_history`, and at most 30 days of them. | In the first weeks after linking, returning customers count as new: Chats nuevos high, Ventas por chat low (Chats nuevos definition). |
| Only imported TikTok videos count. | Lives, statuses and other networks do not appear (Publicaciones definition). |
| Chats come only from WhatsApp. | Direct messages on other networks are not counted (Chats nuevos definition). |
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

## TikTok connection and import

A store connects one TikTok account from **Publicaciones en redes**; Yoyos imports every public video of the account as a publication and refreshes views and shares once a day. Nothing is typed by hand. The feature is web only: the mobile app shows nothing of it, and the buyer and the AI assistants never see publications or the connection.

### Scope and decisions

| Decision | Reason |
| --- | --- |
| Publications arrive only through the import; no manual recording. | Typing each video with its views was not kept up. |
| Only TikTok videos and only TikTok's official API (Login Kit, videos list): no lives, stories, other networks, scraping or third-party APIs, and no Meta API call. | What the API does not give does not exist. Instagram is a later phase. |
| Saves stay empty. | The API does not expose them; they are never typed or estimated. |
| Every TikTok item is recorded as `video`. | TikTok's video object has no field that tells a photo post from a video. |
| One account per store, and one connection per company and network. | The usual store has one account; one block and one state, no account picker. |
| The same TikTok account may be connected by two stores, unchecked. | Each store imports its own copy under company isolation. |
| Administrators connect, reconnect and disconnect; the connection belongs to the store. The user that connected it is recorded but not shown. | Publications and their sales view count as reports ([Access](access.md)). |
| Imported publications stay, with their last known views and shares, when the store disconnects, the access ends, or a video is deleted or made private on TikTok; they only stop updating. | Weeks already analysed do not change after the fact and a mistaken disconnect does not empty the screen. Rejected: removing them. |
| **Conectar TikTok** is shown to every store, with no flag or gate, also while the TikTok app is in TikTok's development mode. A refused account returns through the cancelled path or stays on TikTok's error page, from which the browser's back button returns to the panel unchanged. | The TikTok portal and App Review belong to the founder; a gate would be a mechanism to undo once TikTok approves. Rejected: hiding the action until approval. |
| No **Actualizar ahora** button; the block does not refresh by itself, the owner reloads. | The weekly view only shows completed weeks, so a daily update is enough. |
| No notice outside the panel (push, email) when the access ends. | Known risk: a store that does not open the panel stops importing without knowing; the next import after reconnecting brings every video, but views stay frozen meanwhile. |
| The display name is shown; the username is not requested. | It needs another TikTok permission. |

### Rules

| Aspect | Behavior |
| --- | --- |
| Imported fields | Network `tiktok`; format `video`; start = TikTok's publication time to the second; duration in whole seconds; views and shares as TikTok reports them; saves empty; no products. |
| Never twice | A video is recognized by TikTok's video id (the external id). Importing it again (daily run, reconnect, retry) updates the existing publication. Two videos published in the same minute are two publications. A manual publication has no external id and never collides. |
| What a refresh updates | Views and shares only. Start, duration and format are taken at first import. A count TikTok does not return, or returns outside 0 to 999 999 999, keeps the stored value; a returned 0 is stored as 0. An item without id or with an invalid publication time is skipped and logged; the run continues. |
| Partial first import | Pages already saved stay and show in the weekly view; the next run completes the rest without duplicates. The block keeps showing the first import as running or failed until one run completes. |
| Daily run | Starts 06:00 America/Lima for every store in Connected; stores in Reconnect or Not connected are skipped. A store that connected earlier the same day is refreshed the next day (its first import was that day's update). |
| Retries | A failure that is not an ended access (TikTok down, call limit, no response) is retried 3 times, 20 minutes apart (4 attempts within the hour). After the fourth failure the update waits for the next day and the block says so. Nothing imported is removed or zeroed because of a failed update. |
| Ended access | TikTok rejecting the access as expired, revoked or lacking the videos permission turns the connection to Reconnect and Yoyos stops calling TikTok for that store until it reconnects. The panel and the weekly view keep working with what was imported. |
| Reconnecting | With a different TikTok account replaces the connection: the previous account's publications stay and stop updating, the new account's videos are added, and the success message names the account. |
| Disconnecting | Stops imports and Yoyos discards its access. Imported publications stay; connecting again does not duplicate them. |
| Scopes | Only the basic profile and the videos list (`user.info.basic`, `video.list`): no publishing or comment permission. The granted `scope` of the token response, not the redirect's parameter, decides whether the videos permission was given. |
| Access secrecy | The access never reaches the browser or the phone; it is sealed per company and never selected by the screen read. |

### States

| State | Meaning | Triggered by | Actions |
| --- | --- | --- | --- |
| Not connected | No access to a TikTok account | Never connected; disconnect; TikTok cancelled or refused | **Conectar TikTok** |
| Connected | Yoyos can read the account's videos | TikTok returns a granted access with the videos permission | Daily run; **Desconectar** |
| Reconnect | The access ended on TikTok's side; imports stopped | TikTok rejects the access (expired, revoked, permission removed, access unreadable with the configured key) | **Reconectar TikTok**, **Desconectar** |

Transitions: Not connected → Connected (connect); Connected → Reconnect (access rejected); Reconnect → Connected (reconnect); Connected or Reconnect → Not connected (disconnect). «First import running», «first import failed», «updated» and «could not update» are presentation of Connected, derived from whether a first import completed, when the last success was and whether the last attempt failed (a failure newer than the last success means «could not update»). «The account has no videos» is derived from Connected-updated plus the weekly read's «no publications».

### The screen

**Publicaciones en redes** shows, top to bottom: title and subtitle (with the connection control at the right of the header when the connection is healthy), the result of a return from TikTok (only right after returning), the connection block (only when the state needs the owner), and the weekly body. The connection and the body are read separately: the loader starts the weekly read first and awaits only the connection read, which is fresh on every load and never cached, so neither waits for or is affected by the other's failure or cache.

| Connection | Block (an Alert) or header control | Weekly body when the store has no publication |
| --- | --- | --- |
| Could not be read | Error «No pudimos ver tu conexión con TikTok.» with **Reintentar** | «Todavía no hay publicaciones.» |
| Not connected | Hidden when the body is the empty state; otherwise neutral «TikTok no conectado» with «Tus videos ya importados se mantienen, pero no se agregan nuevos ni se actualizan sus vistas.» and **Conectar TikTok** | «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok** and «Yoyos solo ve tu nombre de perfil y tu lista de videos. No publica nada.» |
| Connected, first import running | No block. Header control «TikTok · Trayendo videos» (spinner); its panel shows «<name>», «Puede tardar unos minutos. Recarga la página para ver si terminó.» and **Desconectar** | «Tus videos aparecerán aquí cuando terminemos de traerlos.» |
| Connected, first import failed after its retries | Warning «No pudimos traer tus videos» with «<name> · Lo intentaremos otra vez mañana. Si prefieres probar ahora, desconecta y vuelve a conectar TikTok.» and **Desconectar** | «Todavía no hay publicaciones.» |
| Connected, updated | No block. Header control «TikTok · <name>» (check icon); its panel shows «<name>», «Actualizado hoy, 06:10» and **Desconectar** | If there is still no publication: «Tu cuenta de TikTok todavía no tiene videos publicados. Cuando publiques, Yoyos los traerá en su actualización diaria.» |
| Connected, last update failed after its retries | Warning «No pudimos actualizar tus videos» with «<name> · Última actualización: 2 dic 2026, 06:10. Lo intentaremos otra vez mañana.» and **Desconectar** | Same as the row above |
| Reconnect | Warning «Reconecta TikTok» with «<name> se desconectó de Yoyos. Tus videos ya importados se mantienen; reconéctala para traer los nuevos y actualizar sus vistas.», **Reconectar TikTok** (main) and **Desconectar** | «Todavía no hay publicaciones.» |

- In any other weekly state (loading, load failure, no WhatsApp message, not enough weeks, weeks) the body is unchanged. Right after the first import a store with a recent WhatsApp link sees the control «TikTok · <name>» (panel «Actualizado hoy») above «Aún no hay suficientes datos…»: the control is what tells her the import worked.
- The healthy states (first import running and updated) need nothing from the owner, so they take no space in the page: they are a small outline button at the right of the header (below the subtitle in a narrow window) that opens a small panel anchored to it. The states that need her action or attention keep a visible compact Alert (text on the left, actions on the right from the `sm` width, stacked below on a phone) so they are never hidden behind a click.
- Severity uses the existing Alert variants (neutral, info, warning; destructive only for a connection that could not be read); the meaning is always in the title and text, never only in the colour. `<name>` is the TikTok display name at the last connection.
- «Actualizado hoy, 06:10» when the last success was today in America/Lima, otherwise «Actualizado el 2 dic 2026, 06:10»; never the browser's zone; dates use the panel's formatter for the language. Texts are in `es` and `pt`.
- After a reconnect the header control shows «TikTok · Trayendo videos» again until that import ends; imported videos stay visible meanwhile.
- The weekly body keeps its cache of up to 1 minute, so for at most one more minute after the control's panel reads «Actualizado» the body can still show «Tus videos aparecerán aquí…». There is no separate «slow» state: a long first import keeps «Trayendo videos» until it ends or its retries run out.

### Result of returning from TikTok

Shown once as an Alert between the subtitle and the block, with **Cerrar**; the panel removes the result from the address after showing it, so reloading never shows it again. The result travels as `?connection=<result>` with `connected`, `cancelled`, `permission_missing`, `expired` or `failed`; an unknown value shows nothing. Success, info and warning are announced politely, the could-not-finish message as an alert; focus is not moved to it, and **Cerrar** returns focus to the block. On a load that shows a result the block's first-import line is not announced.

| Result | Alert | Text |
| --- | --- | --- |
| Connected | Success | «Conectaste TikTok como Kira Store. Estamos trayendo tus videos.» (the name lets her notice a browser signed in to another account) |
| Cancelled or refused by TikTok | Warning | «No se conectó TikTok. Puedes intentarlo cuando quieras.» |
| Videos permission unticked | Warning | «Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos.» |
| Request expired (over 10 minutes) or opened from another session | Warning | «El enlace para conectar TikTok venció. Inténtalo otra vez.» |
| Could not start | Destructive | «No pudimos abrir TikTok. Inténtalo otra vez.» (shown in the same place, from the action's `start_failed`, when Yoyos fails before sending her to TikTok) |
| Could not finish | Destructive | «No pudimos terminar de conectar TikTok. Revisa abajo si quedó conectado; si no, vuelve a conectarlo.» |

### Actions

- **Conectar TikTok** and **Reconectar TikTok** show progress and cannot be pressed twice; after the browser's back button the page shows them enabled again.
- **Desconectar** asks «¿Desconectar TikTok?» with «Yoyos no traerá tus videos nuevos ni actualizará sus vistas hasta que la conectes de nuevo. Los videos ya importados se mantienen.» and the actions **Desconectar TikTok** and **Mantener conectado**; plain text, no list; progress while it runs. Success announces «Desconectaste TikTok.» (also when it was already disconnected in another tab). Failure closes the modal, shows the destructive «No pudimos desconectar TikTok. Inténtalo otra vez.» below the header (above the block when there is one), announced as an alert, reloads the connection and returns focus to the control that asked (the header control, or **Desconectar** in an Alert) when still offered. In the healthy states **Desconectar** lives in the control's panel: choosing it closes the panel and opens the same confirmation.
- Focus: closing the modal returns focus to the control that asked (on **Mantener conectado**, Escape or failure): the header control in the healthy states, **Desconectar** in an Alert. After a success, or on **Cerrar** of a return result, focus goes to the header control, or to the block when the state shows one; when the block is hidden because the empty state shows, focus goes to the empty state's **Conectar TikTok**.
- The block is a region labelled «Conexión con TikTok»; the header control is a labelled button («TikTok · <name>», announcing that it opens a panel) whose panel carries the same label, closes with Escape and returns focus to it. State changes after an action are announced politely, and the first-import line («Trayendo tus videos de TikTok») when the page loads in that state, once, not on a load that shows a return result. The buttons and the control have touch targets of at least 44 px; in a narrow window the Alert's text stacks above its actions, and in Reconnect **Reconectar TikTok** comes first.

### Connection flow

1. The form posts `intent=connect`; the server seals a request `{ state, companyId, userId, locale, expiresAt }` into the cookie `social_connect_request` (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` outside development, 600 s) and redirects to TikTok's authorize screen with `client_key`, `scope`, `response_type=code`, `redirect_uri` and `state`. Nothing is persisted: a pending request is ephemeral. `Path=/` is required because the action answers under `/<locale>/social-publications` and the callback is `/tiktok/callback`. No PKCE: TikTok documents it only for mobile and desktop apps; the web flow authenticates with the client secret and `state`.
2. TikTok returns to `GET /tiktok/callback`, the only path that carries the party's name because TikTok accepts only registered redirect URIs (`https://app.yoyos.lat/tiktok/callback`). The route is top level, outside both private layouts: the private-access middleware redirects every private path without a locale to `/<locale>/…`, so inside a layout the exact path would never be served. The loader resolves the session itself and mirrors the middleware: unauthenticated → `/login`; auth or persistence outage → 503, other failures → 500; no verified company → `/check-email` or `/register`; then it binds the company to the request log and works inside company isolation. In every non-success outcome nothing is stored. It always clears the cookie (`Path=/`) and redirects to `/<locale>/social-publications?connection=<result>` with the locale she started from (the company's country default when the cookie is unreadable).
3. The request is verified: cookie readable, not expired, `state` equal in constant time, same company and user; otherwise expired. An `error` parameter (including `access_denied` and TikTok's «not eligible» answer for accounts without a role) is cancelled. The code is exchanged and the granted scopes checked: without `video.list` nothing is stored and the just-granted access is revoked best effort (5 s, the only revoke, because the token is fresh).
4. The profile (`open_id`, display name) is read; both HTTP calls happen with no transaction open. The access is sealed and one `INSERT … ON CONFLICT (companyId, channel) DO UPDATE` saves the row with a new id, status connected and no import marks, so a stale job of the previous grant finds nothing. Two tabs serialize on the unique index: the last wins and leaves one connection.
5. After commit the import is requested. A failed publication does not fail the connection: it is logged and the next daily run imports the account.

Disconnect deletes the row in one statement, with no history and no call to TikTok: the stored access token is usually already expired (it lives 2 to 24 hours and is refreshed once a day), so a revoke would mostly fail; deleting the sealed access is what «Yoyos discards its access» means.

On a phone browser TikTok may hand off to its app; if the return lands in another browser or in-app view, she sees the expired message and connects again from the browser where she is signed in.

### Import

- One event `social_account_import_requested { companyId, connectionId }`, published after connecting and by the daily job; one handler `import-social-account-videos` in the worker. Policy: 3 retries 1 200 s apart without backoff, `expireInSeconds` 900, heartbeat 30 s, concurrency 2 per worker process, ordering key = `companyId` (one import per store at a time). Dead letter `record-social-account-import-failure` (3 retries, 30 s) sets `lastImportFailedAt`; no row is success. `report-blocked-chat-keys` already reports a company whose dead letter keeps failing.
- Daily job `request-social-account-imports` (`SOCIAL_IMPORT_CRON`, `0 6 * * *`, America/Lima, registered only by the worker) publishes one event per connected account that has not imported successfully since 00:00 Lima, each inside `withTenantIsolation(companyId)` (the publisher refuses a payload whose company differs from the context). Listing runs through the `SECURITY DEFINER` function `list_connected_social_accounts`, which returns only ids so each import runs under its company's isolation. A retry of the job (300 s later) republishes only for stores not yet imported today. The job receives its publisher as a dependency from `src/composition/scheduled-jobs.ts`, so the import composition never imports the event bus (that would close a cycle through the handlers); the worker calls `workerEventBus()` once at startup, before handlers and scheduled jobs, so the job publishes through the provider the worker started and not through a second one.
- A handler whose connection is missing (disconnected or replaced by a reconnect) or in Reconnect completes as skipped; so does one whose connection's `lastImportSucceededAt` is at or after the event's `occurredAt` (two events queued for one store, or a retry's event behind the original under the ordering key).
- Access: sealed `StoredAccess` is opened; unreadable with a configured key (rotated key, corrupted bytes) → Reconnect. If it expires within 10 minutes it is refreshed first, and the rotated refresh token is saved at once in its own short transaction (TikTok invalidates the old one). Because the daily run is about 24 h apart, nearly every run refreshes; there is no separate refresh job (a second writer of a rotating token). The refresh token's expiry is not stored: an expired one answers `invalid_grant` → Reconnect.
- Reading: the whole public video list, newest first, 20 per page, with `fields=id,create_time,duration,view_count,share_count` and nothing else, from the first page on every attempt; upserts make it idempotent and no cursor is kept between attempts. An account with no public videos (TikTok's answer for it is undocumented: a missing or null `data`, `videos` or `has_more`) is treated as an empty last page and the import succeeds. A page whose cursor does not move is an invalid response. A page with no valid item issues no statement.
- Each page is upserted in its own short tenant transaction after its HTTP call; no transaction is open during a call. The upsert (`ON CONFLICT ("companyId", channel, "externalId")`) replaces only views and shares with `COALESCE(EXCLUDED, stored)` and writes only when a count changed, so re-listing the history writes a row only for new videos and changed counts. The last page marks `firstImportCompletedAt = COALESCE(…, now)`, `lastImportSucceededAt = now` and clears `lastImportFailedAt`, by connection id.
- Errors: `ACCESS_REJECTED` (`invalid_grant`, `access_token_invalid` after one refresh-and-retry, `scope_not_authorized`) → Reconnect and the handler completes; retryable: `SOCIAL_NETWORK_UNAVAILABLE`, `SOCIAL_NETWORK_RATE_LIMITED` (third in one attempt), `SOCIAL_NETWORK_INVALID_RESPONSE`, `SOCIAL_NETWORK_UNCONFIGURED`, `TOKEN_KEY_MISSING`, `PERSISTENCE_UNAVAILABLE`, `ATTEMPT_DEADLINE`. Provider codes map to these neutral codes only in the adapter; the raw code travels as `providerErrorCode` for logs.
- Rate: every TikTok API call of a process goes through one in-process pacer in the adapter, one call every `TIKTOK_MIN_CALL_INTERVAL_MS` (250 ms, 240 per minute per process), under TikTok's 600 per minute for up to two worker replicas (a third needs the interval raised to `60 000 × replicas ÷ 550`). Replicas multiply it; no distributed limiter, because a handful of accounts and one worker replica run. A 429 inside the page loop waits `Retry-After` (otherwise 60 s, capped at 120 s; the pacer's next slot moves there too) and asks for the same page again, at most 2 times per attempt; a third 429, or a wait longer than the time left before the attempt deadline, fails the attempt retryably.
- Attempt deadline: the handler stops starting calls at 840 s (60 s under the 900 s expiry) and fails retryably with `ATTEMPT_DEADLINE`. One attempt reads about 1 600 pages in the typical case and 84 pages when every call hits the 10 s timeout. An account whose history does not fit one attempt never completes (every attempt restarts at page 1); stores have hundreds of videos.
- Capacity: time ≈ max(pages × time per call ÷ (concurrency × replicas), pages × 0.25 s ÷ replicas); 200 stores × 15 pages ends in about 12.5 minutes. Watch `social_account_import_completed` (`durationMs`, `pages`, `rateLimitWaits`) and the depth of the `import-social-account-videos` queue after 06:00; a queue still non-empty at 08:00 means adding a worker replica (and adjusting the interval) or moving the cron earlier.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Exchange or profile fails | Nothing stored | «No pudimos terminar de conectar TikTok…»; the block shows the real state |
| Commit fails after a successful exchange | Nothing stored; the granted access expires on its own | Same |
| Publishing the import event fails after commit | Connection saved and logged; the next daily run imports | «TikTok · Trayendo videos» until that run completes |
| Attempt fails mid-history | Saved pages stay; retried in 20 minutes from page 1 | Partial publications visible; control still «Trayendo videos» |
| Fourth attempt fails | Dead letter sets `lastImportFailedAt` | «No pudimos traer/actualizar tus videos»; next daily run retries |
| Dead letter cannot write | Retries 3 times; then the key stays blocked and `report-blocked-chat-keys` logs it every 5 minutes | Block keeps its last state until an operator releases the job ([Event bus](event-bus.md)) |
| Refresh succeeds at TikTok but saving the rotated token fails | The old refresh token no longer works; the next attempt gets `invalid_grant` | «Reconecta TikTok» (known limitation; the window is one database write) |
| Disconnect while an import runs | The attempt keeps upserting its pages; its final mark finds no row | Some videos may still be added after disconnecting; they stay |
| Reconnect while an old job waits to retry | Under strict FIFO the old job blocks the company's key until it wakes (up to 20 minutes per pending attempt), finds no row and completes | «Trayendo…» up to about 20 minutes longer; expected |
| Worker crashes mid-attempt | Heartbeat fails the attempt into a retry | As an attempt failure |

### Persistence of the connection

- `SocialAccountConnection` ([schema](../apps/core/prisma/schema.prisma)): one row per company and channel (unique `(companyId, channel)`), forced row level security like the other tenant tables. It holds the network's account id, the display name, the status (`connected` or `reconnect`, a `CHECK` of Yoyos' own states), the sealed access (`BYTEA`, null exactly when status is `reconnect`), the connecting user id (text, no foreign key: the connection belongs to the store) and the import marks `connectedAt`, `firstImportCompletedAt`, `lastImportSucceededAt`, `lastImportFailedAt`. `channel` is a text code like the publication's.
- A table and not columns on `Company`: the connection has its own identity, lifecycle and per-network uniqueness, and the next network adds a row, not columns.
- The access is AES-256-GCM sealed with `SOCIAL_ACCOUNT_TOKEN_KEY` through the shared token seal in `src/shared/infrastructure/` (also used by invoicing); the key is separate from `INVOICING_TOKEN_KEY` so leaking or rotating one does not expose the other. A missing or wrong-length key makes connecting answer «No pudimos abrir TikTok», imports fail retryably and log `TOKEN_KEY_MISSING`. Rows read for the screen are parsed strictly (invalid → invalid stored data, logged once); an opened access that does not parse is treated as unreadable.
- `SocialPublication.durationSeconds` (1 to 86 400) replaced the minutes column; `externalId` has a plain unique index `(companyId, channel, externalId)` (plain, so the upsert can infer it; manual rows keep `NULL`, which PostgreSQL treats as distinct).

### Code of the connection

- `social-publications/domain/`: `social-account-connection.ts` (types and the pure `connectionState`) and `imported-video.ts` (`importedPublication`: empty or over-64 id → `MISSING_ID`; missing or non-positive `create_time` → `INVALID_PUBLISHED_AT`; duration 0, missing or over 24 h → none; an out-of-range count → unknown). `application/`: `startSocialAccountConnection`, `completeSocialAccountConnection`, `disconnectSocialAccount`, `readSocialAccountConnection`, `importSocialAccountVideos`, `recordSocialAccountImportFailure`, `requestSocialAccountImports` and the port `SocialNetwork` (named by its role in the core; `tiktok` appears only as the value `channel = "tiktok"`, the adapter folder `infrastructure/tiktok/`, its variables and the user-facing text). `infrastructure/tiktok/` holds the adapter (OAuth, user info, video list, revoke, wire schemas, error mapping, the pacer) and a scriptable fake TikTok server for integration and E2E tests; `configuredSocialNetwork` returns the adapter only when `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` are set, otherwise an implementation answering `SOCIAL_NETWORK_UNCONFIGURED`.
- `composition.ts` exposes `socialAccounts` (start, complete, disconnect, read) to the web; `import-composition.ts` is the worker side (handler, dead letter, daily job).
- No shared contract and no mobile change: the screen reads through the SSR loader (the connection JSON schema is in `presentation/`) and the action returns `{ intent: "connect", result: "start_failed" }` or `{ intent: "disconnect", result: "disconnected" | "failed" }`; a successful connect is a redirect to TikTok, never data.

### Environment variables

| Variable | Process | Default | Meaning |
| --- | --- | --- | --- |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | web, worker | unset (unconfigured) | Login Kit credentials from the founder's portal; the secret is never logged or returned |
| `TIKTOK_REDIRECT_URI` | web, worker | `https://app.yoyos.lat/tiktok/callback` | Must equal a registered URI; the authorize request and the token exchange send it unchanged |
| `TIKTOK_AUTH_URL`, `TIKTOK_API_URL` | web / web, worker | TikTok's hosts | Overridden by tests to the fake |
| `TIKTOK_TIMEOUT_MS` | web, worker | `10000` | Per-call deadline |
| `TIKTOK_MIN_CALL_INTERVAL_MS` | web, worker | `250` | Pacing per process |
| `SOCIAL_ACCOUNT_TOKEN_KEY` | web, worker | none in production; a test key in `compose.yaml` and `run-tests.sh` | Base64 of 32 bytes sealing accesses and connect requests |
| `SOCIAL_CONNECT_REQUEST_SECONDS` | web | `600` | Life of a connect request |
| `SOCIAL_IMPORT_CRON` | worker | `0 6 * * *` (America/Lima) | Daily run; it must fire once a day |
| `SOCIAL_IMPORT_RETRIES`, `SOCIAL_IMPORT_RETRY_DELAY_SECONDS` | web, worker | `3`, `1200` | Import retry policy |

`compose.yaml` reads secrets from `env_file`, so `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` are not listed under `environment` (an empty default would blank the `.env` value); `compose.prod.yaml` lists every variable with `:-` defaults (Coolify stores `:?` text literally). Local development with a real TikTok account keeps the production redirect URI: start on `localhost`, authorize, then replace the host in the address TikTok returns to with `http://localhost:<WEB_PORT>`.

### TikTok API facts the design relies on

- Video list: `POST /v2/video/list/`, body `{ cursor (UTC ms), max_count ≤ 20 }`, public videos newest first; a video has `id`, `create_time` (UTC seconds), `duration` (seconds), `view_count` (int64), `share_count`, and no field that tells a photo post. User info: `open_id`, `display_name` under `user.info.basic`.
- OAuth web: a refresh replaces the refresh token and the old one stops working; the access lifetime is read from `expires_in`, never hard-coded (TikTok's text says 2 h, its examples 24 h). Whether a rotated refresh token gets a fresh lifetime is not documented: if it does not, the store falls to «Reconecta TikTok» when it expires, which the product covers.
- Rate limit: 600 calls per minute (sliding window) on user info and video list, per app or per user undocumented; the pacer stays under it either way. OAuth errors are decided by the `error` field, not the HTTP status.
- In development mode only TikTok accounts with a role in the portal can connect. Until TikTok approves the app the feature is not announced to real stores.

### Observability of the connection

Events: `social_account_connected`, `social_account_connect_rejected` (`cancelled`, `permission_missing`, `expired`), `social_account_connect_failed` (stage `start`, `exchange`, `profile`, `seal`, `persist`), `social_account_import_request_failed`, `social_account_disconnected`, `social_account_disconnect_failed`, `social_account_access_revoke_failed`, `social_account_connection_read_failed`, `social_account_imports_requested`, `social_account_import_skipped` (`not_found`, `reconnect`, `already_imported`), `social_account_import_completed` (pages, videos, inserted, updated, unchanged, skipped, refreshed, rate-limit waits, duration), `social_account_import_attempt_failed` (stage `open`, `refresh`, `list`, `persist`, `deadline`; `ATTEMPT_DEADLINE` tells an account too large for one attempt from TikTok being down), `social_account_import_failed` (dead letter), `social_account_access_ended` (reason) and `social_video_skipped` (issue). Never logged: access or refresh tokens, authorization codes, `state`, the cookie, the client secret, the account id, display names, video ids, titles and counts.

### Tests of the connection

Domain tests for the connection state and the imported video; use case tests with fakes for every outcome of connect, disconnect, import (pages, refresh, rejection, 429, deadline, skipped events) and the daily run; adapter mapping tests and integration tests against the fake server (including the pacer over 47 pages and `redirect_uri` sent unchanged); integration tests under `core_app` for the migration checks, the listing function, the upsert (changed and unchanged counts, isolation of the same video id across companies, partial pages) and the import queue's four attempts with the dead letter; route tests for the callback placement, cookie and session outcomes; presentation tests for every block state and the header control, the one-time result, announcements and focus; one web journey that connects through the fake, runs the import, reloads and sees the header control «TikTok · <name>» (panel «Actualizado hoy») with the imported weeks.

### Known limitations of the connection

| Limitation | Effect |
| --- | --- |
| An account whose history does not fit one 840 s attempt never completes its import. | Stores have hundreds of videos; documented, no mechanism. |
| A rotated refresh token that fails to save sends the store to «Reconecta TikTok». | One database write of exposure. |
| No notice outside the panel when the access ends. | Views freeze until the owner reconnects. |
| The call pacer is per process. | More than two worker replicas need the interval raised. |

## Out of scope

Recording publications by hand on the weekly screen or any other (the recording screen); a cover grid, likes, comments, title, caption, cover or link of an imported video, and products shown in a video; TikTok lives and stories, and saves of a video (TikTok does not offer them); several TikTok accounts per store; an **Actualizar ahora** button; connecting from the mobile app; Instagram, Facebook and WhatsApp import; closing the cycle with «repetí / soltá / probá»; per-publication windows, a time-slot baseline and payday exclusion; best-time recommendations and attribution of each sale to a publication; an ad tag from a prefilled chat text; telling returning customers apart after linking WhatsApp or another number, or counting returning customers who write because of a publication; chats from Instagram, TikTok or Facebook direct messages; filtering the weekly view by network or format, choosing its range, more than 8 weeks or exporting; recording from the mobile app; AI assistants reading publications; importing metrics from networks other than TikTok; a link or a free-text note per publication; filters or search in the record's list; more networks, metrics or accounts; showing a variant. Each is added only when the founder asks for it.
