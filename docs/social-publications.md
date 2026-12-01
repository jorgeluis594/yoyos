# Social publications

A social publication is a piece of content a seller published on a social network (a TikTok live, an Instagram reel, a WhatsApp status), recorded by hand in the seller panel, also after the fact. It exists so Yoyos knows when each piece went out and can put the seller's chats and sales next to her content. The analysis that crosses publications with chats and orders belongs to the sister task «Publicaciones v1: qué formato trae chats y ventas» and is not described here; this document covers the record only.

Every number about a publication (views, saves, shares) is typed by the seller. There is no TikTok or Meta integration. The sale never closes inside a network: it always goes through Yoyos (chat, catalog or manual sale).

## Scope

- Surface: the core web seller panel only, also from the phone's browser. Recording from the mobile app is not built; the rules below are written so the app only adds screens over them. Reason: the analysis needs the data sooner than the app can carry the screens.
- Every user of the company with access to the seller panel can register, edit and delete every publication of the company. The buyer and the AI assistants (MCP) never see publications.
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
| Any other rejection (a product that is not the company's, a malformed body) | «No pudimos guardar la publicación. Recarga la página e inténtalo otra vez.» with the form intact. Not reachable from the form. |

## Screens

All texts are in `app/locales.ts` (`es`, `pt`); the section is always called «Publicaciones en redes» so it is never read as the catalog's «Publicar catálogo». It sits in the panel menu right after **Ventas**, with a megaphone icon and the same name in the breadcrumb. Routes: `/social-publications`, `/social-publications/new`, `/social-publications/:publicationId`.

### List

- Title «Publicaciones en redes» and the action **Registrar publicación**. Same structure as the product list: a table on wide screens, one block per row on phone widths. Each row is one link to the edit form.
- Rows newest first by start, in pages of 20 (`shared/social-publications.ts`) with numbered pages, hidden when there is one page. A page beyond the last redirects to the last; an invalid page redirects to page 1.
- A row shows: network and format («TikTok · Live», «WhatsApp · Estado»); the start in Lima («Hoy, 20:00», «Ayer, 20:00», «28 nov, 20:00», with the year when it is not the current one); for a live the duration («2 h», «1 h 30 min», «Duración sin registrar»); the first two product names alphabetically and «+3 más»; the entered metrics only, with singular and plural («1 vista», «1 200 vistas · 1 guardado · 0 compartidos»), or «Sin métricas». The accessible name of the link is network, format and start («TikTok, Live, ayer 20:00»).
- Empty: «Aún no registras publicaciones…» with **Registrar publicación**. Load error: «No pudimos cargar tus publicaciones.» with **Reintentar**, never the empty state.
- After a write the list shows a notice («Publicación registrada.», «Cambios guardados.», «Publicación eliminada.», «Esta publicación ya estaba eliminada.»). Creating opens the page that holds the new row; editing and deleting return to the page the seller came from, or the last one if it emptied.

### Form (register and edit)

Fields in order: **Red** (required, single choice with icon and name), **Tipo** (required, the formats of the chosen network, with the hint «Un reel es Video. Un carrusel es Foto.»), **Fecha** and **Hora** (required; default today and now in Lima; **Hora de inicio** for a live), **Duración** (live only: **Horas**, **Minutos**), **Productos que mostraste** (chips, up to 8 shown and **Ver los N productos** for the rest), **Métricas** (only those the format offers).

- Choice groups show the selection with a check mark and a thicker border, never colour alone, move with arrow keys and have 44 px touch targets.
- Create has **Registrar publicación** and **Cancelar**. Edit has **Guardar cambios**, disabled with «No hay cambios por guardar.» while nothing differs from what is saved, and **Eliminar publicación**, a separate destructive button apart from it.
- While saving or deleting every action is disabled. A known rejection keeps every typed value, marks the field and focuses the first wrong one.
- Leaving with changes asks «¿Descartar cambios?» (**Descartar** / **Seguir editando**); leaving untouched does not. Deleting asks «¿Eliminar esta publicación?» (**Eliminar publicación** / **Conservar publicación**).
- Edit states: loading skeleton; «No pudimos cargar la publicación.» with **Reintentar**; «Esta publicación ya no existe.» with **Volver a publicaciones** (deleted elsewhere, or another company's).

### Product picker

A dialog that chooses products, not variants or quantities. It reuses the order picker's frame, search and keyboard behavior, and the product list's search (name or SKU) through `GET /api/products`.

- Lists the company's products newest first, or the matches, 20 at a time; hidden products show «Oculto» and those without active variants «Sin variantes activas». Every product of the company can be chosen.
- Ticking applies at once to the form's chips; unticking and removing a chip are the same action. There is no **Cancelar**: **Listo · N elegidos**, **Esc** and the close button all keep what is ticked. Reason: every choice is visible and removable as a chip.
- At 100 chosen, unticked rows are disabled with «Llegaste al máximo de 100 productos.».

### When something fails

| Situation | What the user sees |
| --- | --- |
| Known rejection (future time, duration, metric, missing network or format) | The form intact, the message under the field. |
| Not sent (no connection) | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.», form intact. |
| Create in doubt | «No sabemos si se registró…», form intact. Repeating is safe: the id was generated when the form opened and is kept until the seller discards it. If the create had been saved, the form says «Esta publicación ya se registró.» with **Ver publicación**, which asks «¿Descartar cambios?» like any exit so the seller can note the values first. |
| Edit save in doubt | «No sabemos si se guardó…»; repeating sets the same values. |
| Edit of a publication deleted elsewhere | «Esta publicación ya no existe.» |
| Delete not sent or in doubt | Under **Eliminar publicación**: «No se pudo eliminar…». If it was already gone, the list opens with «Esta publicación ya estaba eliminada.». |

Closing the browser mid-form loses the unsaved form; nothing is stored on the device.

## Persistence

Prisma models `SocialPublication` and `SocialPublicationProduct` ([schema](../apps/core/prisma/schema.prisma)); the migration creates both with `companyId` defaulting from `app.company_id` and enabled, forced row level security ([RLS with Prisma](rls-with-prisma.md)). Fields and checks are those of the schema and migration; what is not obvious from them:

- Name: a bare `Publication` collides with the catalog's code (`Company.catalogPublished`, «Publicar catálogo»). Rejected: `ContentPost` (a post is one of the formats) and `SocialContent` (reads as the media file, which Yoyos does not store).
- The publication hangs directly off `Company`. Rejected: a social-account entity (nothing to say about an account without integration) and a campaign entity (nobody asked, the analysis groups by network and format).
- The shown products are a child table with a composite key `(companyId, publicationId, productId)`, foreign keys that include `companyId` (so another company's product is rejected), cascade on the publication and restrict on the product. Rejected: an array or JSON of ids, which has no foreign key, no company check and no index for «where was this product shown».
- Indexes: `(companyId, startedAt DESC, id)` serves the list and the analysis' date range; `(companyId, productId)` serves the product side. Network and format get none: a company publishes a handful of pieces per day.
- No attribution is stored on `Chat` or `Order`. Reason: the analysis' signal is a time window computed when read; storing it would freeze today's window rule into data and would need to pick one publication when windows overlap. The analysis must compare `Chat.createdAt` and `Order.createdAt` (`timestamp(3)`, UTC) with `startedAt` (`timestamptz(3)`) as UTC instants.
- A stored row is read through a strict parser (known codes, an offered combination, a duration only on a live, counts in range); a row that fails is reported as invalid stored data with the publication id and logged once.

## Code

- `shared/social-publications.ts`: closed lists, formats per network, metrics per format, limits and the typed count and duration parsers. `shared/store-time.ts`: wall time ↔ instant for a zone. Pure; mobile will import them.
- `apps/core/src/features/social-publications/`: `domain/` builds a publication from plain fields applying the rules in this order (id, known network and format, offered combination, start not after now, duration, metrics, products) and never repairs input; `application/` holds the use cases (record, edit, delete, list, get, find the page of a new row) with the clock and zone injected; `infrastructure/` holds the repository and row parser; `presentation/` holds the wire schemas, form draft, display formatting, form and picker; `composition.ts` exposes `socialPublications` and is the only entry point for the analysis task, which adds its range read and optional list-row fields there.
- Routes in `apps/core/app/routes/social-publication-*.tsx`: loaders and actions with a `clientAction` for lost responses; the form travels as one JSON field and every known outcome returns as action data with status 200 (a thrown 5xx would read as «in doubt»).
- Wire schemas live in the feature's `presentation/schemas.ts`, not in `shared/contracts/`, because only the web consumes them; the mobile task that adds an API moves them to `shared/contracts/` unchanged. Requests are strict, responses non-strict so a later optional field breaks no client. There is no `/api/social-publications` yet.
- The unsaved-changes guard and the confirmation dialog the form uses are shared presentation (`apps/core/src/shared/presentation/use-unsaved-changes-guard.ts`, `confirm-dialog.tsx`).

### Create, edit and delete

- Create reads the id before inserting; a primary-key violation is returned without another statement (the transaction is aborted) and the id is read again in a new transaction: visible means already exists, invisible means another company holds the id. This is the pattern of the catalog order; there is no idempotency table. A product-key violation answers `PRODUCT_NOT_FOUND` and rolls back.
- Edit updates the row under a row lock, then replaces the product set; an edit concurrent with a delete either finds nothing or blocks the delete until it commits. Delete is one statement; the cascade removes the product rows.
- The list reads rows, total and shown products in one read snapshot, so the count matches the rows.

### Observability

One info event `social_publication_changed` per committed write (logged after commit, never from the re-read transaction) and one error event per technical failure (`social_publication_write_failed`, `social_publication_read_failed`, `social_publication_invalid_stored_data`). Rejections are not logged. Never logged: metric values, start times, product names or ids, request bodies. Adoption (publications per active company per week) is read from the recorded-at column, not from logs.

## Tests

Rules are covered in `shared/*.test.mjs`, the domain and use case tests with fakes, the row parser, the form draft and display tests, the repository integration tests under the real `core_app` role (including that two companies never see each other's publications), route tests and one browser E2E of the happy path ([Testing conventions](testing-conventions.md)).

## Meeting point with the analysis

The analysis (sister task «Publicaciones v1: qué formato trae chats y ventas») reads publications as they are when it reads and compares instants; nothing is linked in the data. Decisions it relies on:

- Main signal: the new chats that enter in a window after each publication. Window of a live: from its start until its end plus 24 h; of a video, photo or story: the 24 h after its start.
- A new chat means a contact who writes for the first time. Returning customers who write because of a publication are a possible future metric, not part of this version. Reason: there is one chat per contact forever (unique `(companyId, contactId)`), so a returning customer creates no chat.
- A live without duration windows 24 h from its start and is shown with a visible «sin duración registrada» warning. Reason: a default duration would be an invented number.
- Overlapping windows: a chat counts in each publication's window; nothing is deduplicated, and the wording says «association», not «cause».

Facts of the current code the analysis must account for:

- `Chat.createdAt` is when Yoyos stored the chat, not when the customer wrote. Linking WhatsApp syncs the whole history, so old conversations become chats «created» at that moment, and a phone that syncs late shifts chats the same way. The accurate instant is the first incoming message's `sentAt`; the analysis needs it stored on the chat (`Chat.firstMessageAt`) before it can count new chats reliably.
- A chat is also created by the seller's own outgoing message, so not every new chat is a customer arriving.
- A catalog order has no chat (`Order.chatId` is `NULL`), so a buyer who goes from a publication straight to the catalog is visible only through the orders in the window.
- `Chat` has no index for «chats of the company created between two instants»; the analysis adds one for its window read, built `CONCURRENTLY` in its own migration ([Persistence](persistence.md#retention-and-cross-company-reads)). `Order` already serves the read with `(companyId, createdAt, id)`.
- `Chat.createdAt` and `Order.createdAt` are `timestamp(3)` holding UTC, while `startedAt` is `timestamptz(3)`; compare them explicitly as UTC instants.

Whatever the analysis adds per publication to the list (chats or sales in its window) goes in the list row defined here.

## Out of scope

Analysis crossing chats and orders, best-time recommendations and per-sale attribution (later phases of the module); recording from the mobile app; AI assistants reading publications; importing metrics from the networks; a link or a free-text note per publication; filters or search in the list; more networks, metrics or accounts; showing a variant. Each is added only when the founder asks for it.
