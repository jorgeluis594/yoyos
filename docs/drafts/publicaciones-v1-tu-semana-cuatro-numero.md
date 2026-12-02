# Social publications weekly view: product definition

**Status:** definition ready to implement. 2026-12-02, approved by the product review gate in round 2. Todoist 6j6P6jcWmJRpVwpV («Publicaciones v1: tu semana, cuatro números y qué publicar»). Builds on [Social publications](../social-publications.md) (the record, PR #448; its screens were retired in PR #452, so today no surface records publications). The unit of analysis is the week (founder decision, 2026-12-02), which replaces the per-publication windows of that document (see [What this version supersedes](#what-this-version-supersedes)). «A new chat is a contact writing for the first time» still holds. The founder-approved mock (`vista-semanal-e4.png`, kept outside the repository) confirms this text; where they differ, this text wins.

## Problem and situation

The owner of a small store does a TikTok live on Tuesday, two videos and four WhatsApp statuses during the week, and answers chats until late. On Monday morning, before starting the new week, she wonders whether the week that just ended went better than the one before and whether it is worth repeating the lives. To know, she would have to count her publications in TikTok, scroll back through WhatsApp to see who wrote for the first time and add up her orders in Yoyos, each in a different place and with a different week cut. She does not do it, so she decides what to publish next from memory and mood. Yoyos already holds her chats and her sales, and will hold her publications; nobody puts the three side by side.

## Goal

The owner compares her last completed weeks on one screen: how many publications she made, how many views they got, how many people wrote to her for the first time and how many sales she had, so she decides what to publish with the four numbers in front of her.

Hypothesis: if it works, the owner keeps a steadier publishing rhythm, which would show as fewer weeks with zero recorded publications among stores that have publications. This version adds no measurement of its own; the founder reads it from the recorded publications and asks the first stores directly. The screen shows association between the numbers, never cause.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Owner reviewing the week that just ended, usually on Monday morning | See whether the weeks she published more also brought more new chats and sales | Seller panel (web), screen «Publicaciones en redes» |
| Any other panel user of the same store | The same view | The same screen |

The buyer and the AI assistants never see this screen or its numbers. There is no mobile app version (founder decision); the web panel can still be opened in a phone browser and the screen works there ([Narrow window](#narrow-window)).

## First-version scope

- One screen in the seller panel, «Publicaciones en redes», reached from its own menu item placed right after «Ventas», with the megaphone icon.
- A line chart of the store's completed weeks with one line per series: Vistas, Publicaciones, Chats nuevos, Ventas. Each line is scaled from its own lowest week to its own highest week, so the chart compares how the numbers move, not their size. Each series has its own colour and its own marker shape.
- A table with one row per week: Semana, Publicaciones (number and breakdown by format), Vistas, Chats nuevos, Ventas, Ventas por chat. Selecting a week in the chart or the table highlights it in both. The table is the accessible equivalent of the chart.
- A footnote that defines the five numbers.
- Honest states: no publications yet, publications without WhatsApp messages in Yoyos, fewer than two completed weeks, no views, load failure.
- Spanish (`es`) and Portuguese (`pt`), the panel's two languages.
- Read only. The screen records, edits and deletes nothing.

Meeting points left defined:

- Publications arrive from whatever surface records them (the TikTok import, Todoist 6j6V98p2QMX4wcq3, or a future recording screen). This screen counts every recorded publication of the store, whatever its network, so a new source only adds.
- Views come from the metric already stored on each publication. While no TikTok video or photo has views, the Vistas series is absent and the screen works with the other three.
- The empty state's text names the TikTok connection as the way publications arrive and says it is not available yet. The TikTok import task replaces that sentence with its **Conectar TikTok** action; this screen adds no link meanwhile.
- The future closing of the cycle («repetí / soltá / probá») sits below the table on the same screen; nothing in this version anticipates it.

## Out of this version

| Item | Trigger |
| --- | --- |
| Recording publications by hand on this screen or any other | The redesigned recording screen (separate task). Until then lives and statuses only appear if some surface records them. |
| Cover grid of the publications | Comes with the TikTok import. |
| Closing the cycle with «repetí / soltá / probá» | Another stage (founder decision). |
| Per-publication windows, a statistical baseline per time slot, excluding paydays | Future «fine engine» phase. |
| Ad tag from a prefilled chat text | Ads phase. |
| Best-time recommendation, attribution of each sale to a publication | Later phases of the module. |
| Telling returning customers apart in the weeks after linking WhatsApp, or after linking another number | When a store shows the spike matters for its decisions; today it is a visible limitation. |
| Chats from Instagram, TikTok or Facebook direct messages | When Yoyos receives messages from those channels. |
| Filtering by network or format, choosing the range, more than 8 weeks, exporting | When a store asks for it. |
| Returning customers who write because of a publication | Possible future metric; a returning contact never counts as new. |
| Mobile app | Founder decision; not planned. |

## Flow

1. The owner opens **Publicaciones en redes** from the menu.
2. The screen shows the chart (oldest week to newest, left to right) and the table (newest week first) of the store's last completed weeks.
3. She points at a week in the chart, or at a row, or tabs into the chart and moves with the arrow keys, or taps a week or a row on a touch screen: a vertical guide marks that week, a tooltip shows its absolute values and the same row is tinted in the table.
4. She reads the footnote if she wonders what a number means.
5. She leaves the screen; nothing is saved.

Alternative paths:

- The store has no recorded publication: an empty state, no chart, no table.
- The store has publications but no WhatsApp message has reached Yoyos yet (never linked, or linked and nothing received): a message explaining that weeks are measured from the first WhatsApp message in Yoyos.
- The store has fewer than two completed weeks of history: a message with the date from which numbers will appear.
- Loading fails: an error with **Reintentar** inside the page; no partial numbers.

## Screens

**Publicaciones en redes** (Menu → Publicaciones en redes; breadcrumb «<Tienda> › Publicaciones en redes»):

- Title «Publicaciones en redes». Subtitle «Mira cómo se mueven juntas tus publicaciones, vistas, chats nuevos y ventas, semana a semana.» No button on the header: the screen only reads. Title, subtitle, breadcrumb and menu stay in every state.

### Chart

- Drawn directly on the page, with no card around it.
- Heading «Cómo se movió cada número» and, right under it, «Cada línea va de su semana más baja a su semana más alta. Los números están en la tabla.» This sentence is the only explanation that the lines are scaled and the vertical axis has no numbers, so it uses the supporting text colour, never a fainter one.
- Legend in this order, each entry with the series' colour, line and marker shape: Vistas (circle), Publicaciones (square), Chats nuevos (triangle), Ventas (diamond).
- X axis: the Monday of each week («5 oct», «12 oct», …). No numbers on the vertical axis, only light horizontal guides.
- All lines share one plot area and overlap. Lines are straight segments between weeks, never smoothed curves, so no line passes above its highest or below its lowest week. Every week's point carries the series' marker shape.
- Each line carries its name at its right end. When two or more end labels would overlap, they are pushed apart vertically, keeping the order of their values (the highest on top), with the minimum spacing that keeps them readable; a label may then sit slightly away from its point.
- A series whose value is the same every shown week is drawn as a flat line at mid height.
- Tooltip of the selected week, placed beside the vertical guide on the side with more room so it does not cover the selected points: title «Semana del 9 nov», then one row per series in legend order, each with its colour and marker shape and the absolute value («Vistas 4 600», «Publicaciones 5», «Chats nuevos 19», «Ventas 9»), and, below a hairline, «Ventas por chat 47 %». A series with no value that week keeps its row with «—», so rows never jump. The Vistas row is absent only when the whole Vistas series is absent.

### Table

- Below the chart, without outer border. Columns: «Semana» | «Publicaciones» | «Vistas» | «Chats nuevos» | «Ventas» | «Ventas por chat». Numeric columns right-aligned with tabular figures.
- Example row: «Semana del 23 nov» | «9» followed by «(2 lives · 3 videos · 4 estados)» in supporting text | «9 100» | «31» | «12» | «39 %».
- The selected row has a faint warm tint, in sync with the chart.
- It is a plain table: no sorting, no pagination.

### Footnote

Under the table, short, one definition per line:

- «Publicaciones: las que están registradas en Yoyos.»
- «Vistas: videos y fotos de TikTok, actualizadas cada día.»
- «Chats nuevos: personas que te escribieron por primera vez a tu WhatsApp.»
- «Ventas: pedidos no cancelados, pagados o no.»
- «Ventas por chat: ventas entre chats nuevos de la semana; puede pasar de 100 % porque hay ventas sin chat nuevo.»
- Only while a shown week is one of the first 4 weeks after the week in which the store's first WhatsApp message reached Yoyos (initial value, adjustable): «Al vincular tu WhatsApp, tus clientes de siempre cuentan como chats nuevos la primera vez que te escriben.» (`pt`: «clientes»). Example: first message on Wednesday 4 nov 2026 → the line shows while the weeks of 9, 16, 23 or 30 nov are among the shown weeks.

The Vistas line is omitted when the Vistas series is absent. All footnote text uses the supporting text colour.

### States

| State | What the screen shows |
| --- | --- |
| Loading | Skeletons in place of the chart and the table; assistive technology hears «Cargando tus números». |
| No recorded publication ever | «Todavía no hay publicaciones registradas. Llegarán aquí cuando conectes tu cuenta de TikTok, una conexión que todavía no está disponible en Yoyos.» No chart, no table, no action, no zeros. |
| Publications recorded, but no WhatsApp message has reached Yoyos yet (never linked, or linked with nothing received) | «Tus semanas se cuentan desde que llega a Yoyos el primer mensaje de tu WhatsApp. Si todavía no lo vinculaste, hazlo desde la app Yoyos.» No chart, no table. WhatsApp is linked only from the mobile app (QR); the web has no linking screen to point to. |
| Fewer than 2 completed weeks of history | «Aún no hay suficientes datos. Tus números aparecen cuando tengas dos semanas completas: desde el lunes 14 dic.» No chart, no table. |
| 2 to 8 completed weeks | Chart and table with those weeks. |
| More than 8 completed weeks | The latest 8; older weeks are not shown. |
| No view recorded in the shown weeks | The Vistas line, legend entry, tooltip row, column and footnote line are absent. |
| Load failure | Inside the page, under the subtitle: «No pudimos cargar tus números. Inténtalo otra vez.» with **Reintentar**. Never an empty chart or zeros. |
| Retrying | **Reintentar** shows progress and cannot be pressed again; the skeletons return. On failure the error returns; on success the content replaces it. |

Precedence when more than one state applies, first match wins: load failure, no recorded publication, no WhatsApp message in Yoyos, fewer than 2 completed weeks, chart and table. A store with neither publications nor WhatsApp messages (every store today) sees the no-publication state.

Nothing to keep when navigating: there are no filters, and the selection is not remembered.

### Keyboard, screen reader and touch

| Aspect | Behavior |
| --- | --- |
| Chart focus | The chart is a single focusable element (not a group of points), with the accessible name «Gráfico de tus últimas semanas» and the description «Usa las flechas para cambiar de semana. Los números están en la tabla.». Its drawing is hidden from assistive technology. Tabbing in selects the newest week. The tooltip stays inside the plot area, so it never covers the next Tab stop. |
| Keys in the chart | Left and Right arrows move to the previous and next week; Home and End go to the oldest and newest week; Escape clears the selection and hides the tooltip. Tabbing out clears the selection. |
| What is announced | On each move, the tooltip's content is announced once through a polite live region: «Semana del 9 nov: Vistas 4 600, Publicaciones 5, Chats nuevos 19, Ventas 9, Ventas por chat 47 %». |
| Screen reader | The table is the accessible equivalent: a real table with column headers and the week as row header, read in full without interacting with the chart. The chart's drawing is not read point by point. |
| Table | Rows are not Tab stops; reading the table needs no selection. Pointer over a row selects its week. |
| Pointer | Hovering a week's column in the chart or a row selects that week; leaving both clears it. The tooltip stays while the pointer is over it. |
| Touch | A tap on a week's column in the chart or on a row selects it; a tap elsewhere on the page clears it. A swipe that scrolls the table sideways or the page is not a tap and selects nothing. Each week's tap area in the chart spans the full height of the plot and at least the minimum touch target in width. |
| Colours | The four series colours are design tokens with light and dark mode values. Lines and markers reach 3:1 against the page background in both modes; labels, tooltip and table text use the text colours (4.5:1). |

### Narrow window

When the panel is opened in a narrow window (a phone browser):

- The chart keeps the full width and a minimum readable height; the right-end labels are dropped and the legend identifies the lines. Markers stay on every point, so the shape rule still holds.
- The table scrolls sideways; the «Semana» column stays fixed at the left.
- The tooltip stays inside the window.

## Rules

| Aspect | Behavior |
| --- | --- |
| Week | Monday 00:00 to Sunday 23:59 in America/Lima, the store's zone. Named by its Monday: «Semana del 9 nov». When that Monday is not in the current year the year is added: «Semana del 28 dic 2026» seen in 2027. (The exact cut is confirmed by architecture; this is the behavior the seller sees.) |
| Which weeks | Completed weeks only: the current week is never shown, because a half week always looks low. On Wednesday 2 dic 2026 the newest shown week is «Semana del 23 nov». |
| First shown week | The later of: the week of the store's first recorded publication, and the week after the week in which the store's first WhatsApp message reached Yoyos. Earlier weeks are not shown: there, publications or chats and sales are unknown, not zero, and the link week itself is partial. Which signal marks «first WhatsApp message reached Yoyos» is decided in architecture. |
| Example of the first shown week | First TikTok video imported from 2026-07-06; WhatsApp linked on Wednesday 4 nov 2026 → the first shown week is «Semana del 9 nov». First publication on 16 nov, WhatsApp linked in July → «Semana del 16 nov». |
| Enough data | At least 2 completed weeks from the first shown week. First shown week 30 nov 2026 → numbers from Monday 14 dic 2026. |
| Range | The latest 8 completed weeks from the first shown week (initial value, adjustable). |
| Publicaciones | Recorded publications whose start falls in the week, of any network and format. A shown week with none shows «0» with no breakdown. |
| Breakdown | Count per format in this order: lives, videos, fotos, historias (Instagram and Facebook stories), estados (WhatsApp statuses). Formats with zero are omitted; singular and plural: «1 live», «2 lives», «1 foto», «2 fotos», «1 historia», «1 estado». Separator « · ». All networks together. |
| Vistas | Sum of the views of the TikTok videos and photos that started in the week, as last updated. A publication's views count in the week it was published, even if they keep growing later. Publications without views add nothing; a week where none has views shows «—» and the line skips it (the segments on each side stop at the weeks that have a value). Lives and other networks do not add views. |
| Chats nuevos | Contacts whose first message to the store received by Yoyos was sent in the week, at the time the customer sent it, not the time Yoyos stored it. A contact who already wrote never counts again. A chat opened by the store's own message counts only when, and in the week, the contact first replies. Which time counts when a message has no send time is decided in architecture. |
| Ventas | Orders created in the week, from any source (chat, catalog, manual), not cancelled; paid or not. An order cancelled later leaves the week. Counted as orders, not money. Same rule as [AI assistants](../assistants.md). |
| Ventas por chat | Ventas of the week ÷ Chats nuevos of the week, as a whole percentage, half rounded up: 9 ÷ 19 → «47 %». With 0 new chats: «—». Can exceed 100 % (catalog orders have no chat, returning customers buy without being new): 12 ÷ 8 → «150 %», shown as is and explained in the footnote. |
| Scaling | Each series goes from its lowest shown week (bottom) to its highest shown week (top). Weeks without a value (Vistas «—») do not take part. |
| Numbers and dates | Formatted with the panel's existing number and date formatting for the user's language (`es` or `pt`). The examples in this document show the shape, not the exact separators. |
| Selection | One week at a time; none on arrival. See [Keyboard, screen reader and touch](#keyboard-screen-reader-and-touch). |
| Freshness | The numbers may lag up to one minute behind the store's activity. Views update once a day through the import. |
| Wording | The screen never says a publication «brought», «caused» or «generated» chats or sales: it shows numbers of the same week side by side. |

Example (mock data, week of 9 nov 2026): 1 TikTok live, 1 TikTok video and 3 WhatsApp statuses recorded; the video's views are 4 600; 19 contacts wrote for the first time; 9 non-cancelled orders were created → row «Semana del 9 nov | 5 (1 live · 1 video · 3 estados) | 4 600 | 19 | 9 | 47 %».

### Known limitations

Stated so nobody reads them as errors; none gets a mechanism in this version.

| Limitation | Effect | Visible to the seller |
| --- | --- | --- |
| Messages sent before the store linked WhatsApp are never brought into Yoyos (founder decision, 2026-10-21). | In the first weeks after linking, every returning customer counts as new the first time she writes, so Chats nuevos is high and Ventas por chat low in those weeks. | Yes: the footnote line shown while one of the first 4 weeks after the link week is shown. |
| A contact is recognized per linked WhatsApp number. | If the store links a different number, its returning customers count as new again. | No; documented here. |
| Messages do not reach Yoyos while the seller is unlinked or signed out on the phone, while an iPhone stays suspended, or when the phone stays off longer than WhatsApp keeps undelivered messages. | Those weeks show Chats nuevos low or 0 and Ventas por chat high or «—». Messages that arrive late land in the week they were sent. | No; documented here. |
| Chats come only from WhatsApp. | Direct messages on Instagram, TikTok or Facebook are not counted. | Yes: the footnote says «a tu WhatsApp». |
| Only publications some surface recorded are counted. | With only the TikTok import, lives and statuses do not appear and a week of statuses reads «0». | Yes: the footnote says «las que están registradas en Yoyos». |

## When something fails

The screen has no action with effect; only the read can fail.

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Read succeeded | The chart and table, or the matching state above | Nothing more |
| Any part of the read failed (publications, chats or sales) | «No pudimos cargar tus números. Inténtalo otra vez.» inside the page, with title and menu in place; no partial chart or table | **Reintentar** reloads the read |
| Stored publication data cannot be read correctly | The same error; Yoyos records the failure | **Reintentar**; if it persists the team fixes the data |

A partial read is never shown with the missing series as zero.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Panel user of the store | Every shown week of its own store | Read | See another store's numbers; change anything |
| Buyer | Nothing | — | — |
| AI assistant (MCP) | Nothing | — | — |

The only protection is store isolation: a store never sees a competitor's publications, chats or sales.

## Information that is kept

Nothing new is kept by the screen; it reads publications, chats and orders as they are when it loads. To count new chats Yoyos needs the send time of each contact's first message, and to place the first shown week it needs when the store's first WhatsApp message reached Yoyos; how both are obtained is to be resolved in implementation. There are no stores operating in production, so it applies to all of them without transition.

## Vocabulary

- Semana: Monday to Sunday in Lima time, named «Semana del <lunes>».
- Publicaciones: recorded social publications that started in the week. Not the catalog's «Publicar catálogo».
- Vistas: views of TikTok videos and photos published in the week.
- Chats nuevos: people who wrote to the store's WhatsApp for the first time in the week. Not «chats» in general.
- Ventas: non-cancelled orders created in the week, counted as orders.
- Ventas por chat: Ventas ÷ Chats nuevos of the same week. Not a conversion rate: a sale is not traced to a chat.

## What this version supersedes

To be rewritten on merge, so no document or memory keeps two analysis rules:

- [Social publications](../social-publications.md): the opening («the analysis … belongs to the sister task … this document covers the record only»; «every number … is typed by the seller. There is no TikTok or Meta integration»); the whole «Meeting point with the analysis» section (per-publication windows, the live «sin duración registrada» warning, overlapping windows, per-publication fields added to the list result, the window index on chats); and «Analysis crossing chats and orders» in «Out of scope». The weekly view and its definitions move into that page.
- Repository memory 396b1ab8 (per-publication windows): superseded by the weekly unit; its «new chat = contact writing for the first time» and «returning customers are not v1» remain.

## Closed decisions

| Decision | Why |
| --- | --- |
| The unit of analysis is the week; no per-publication windows, baseline or payday exclusion | Founder decision 2026-12-02, after reviewing how small sellers measure |
| New chat = contact writing for the first time | Founder decision 2026-12-01 |
| Four series (Publicaciones with breakdown, Vistas, Chats nuevos, Ventas) and Ventas por chat in the table | Founder decision 2026-12-02 |
| Each line normalized to its own min–max; absolute values in the tooltip | Founder-approved mock |
| No «repetí / soltá / probá» in this stage | Founder decision 2026-12-02 |
| Association language only; the footnote defines the data | Founder decision 2026-12-02 |
| No mobile app version | Founder decision |
| WhatsApp messages from before the link are never imported | Founder decision 2026-10-21 |

## Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| What does the screen show while the store has no recorded publication (every store today)? | Menu item visible with an empty state that says publications arrive by connecting TikTok and that this connection is not available yet; no date, no link. | Coordinator, with the product reviewer (the UX reviewer preferred hiding the menu item) | No store operates in production yet; hiding adds conditional navigation; the gap closes when the TikTok import merges and puts its action in the empty state | Showing chats and sales with Publicaciones «—» (a sales report before its purpose, more states); hiding the menu item until the first publication (conditional navigation, the import must point to the screen) |
| Does the footnote say Publicaciones counts only what is registered? | Yes: «Publicaciones: las que están registradas en Yoyos.», plus short definitions of Ventas and Ventas por chat | Both reviewers | With only the import, a week of statuses reads «0» and would be read as nothing posted; «150 %» needs a definition on screen | Keeping the task's footnote as is |

## Acceptance criteria

1. A store whose first publication and WhatsApp link are from September 2026, with publications, chats and orders over the 8 weeks from 5 oct to 23 nov 2026, seen on Wednesday 2 dic 2026: the table shows 8 rows from «Semana del 23 nov» down to «Semana del 5 oct», and no row for the week of 30 nov.
2. In the week of 9 nov the store recorded 1 TikTok live with 900 views, 1 TikTok video with 4 600 views and 3 WhatsApp statuses; 19 contacts wrote for the first time; 10 orders were created and 1 of them was cancelled: the row reads «Semana del 9 nov | 5 (1 live · 1 video · 3 estados) | 4 600 | 19 | 9 | 47 %», and the tooltip of that week shows the same values.
3. A contact who first wrote on 3 nov and wrote again on 10 nov counts in «Chats nuevos» of the week of 2 nov and not in the week of 9 nov.
4. A contact the store wrote to first on Sunday 8 nov, who replied on Monday 9 nov, counts in the week of 9 nov.
5. A message the customer sent on Sunday 8 nov at 23:50 Lima time that Yoyos stored on Monday 9 nov at 00:20 makes that contact count in the week of 2 nov.
6. A store with TikTok videos imported since July 2026 that linked WhatsApp on Wednesday 4 nov 2026: seen on Monday 23 nov, the first shown week is «Semana del 9 nov» (with «Semana del 16 nov», two weeks); no week before 9 nov appears and no series shows a zero for those weeks.
7. The same store: a customer who bought in August and writes on 10 nov counts as a new chat in the week of 9 nov, and the footnote shows «Al vincular tu WhatsApp, tus clientes de siempre cuentan como chats nuevos la primera vez que te escriben.» A store that linked on 4 nov and recorded its first publication on 16 nov also shows the line (16 nov is among the first 4 weeks after the link week). Once the oldest shown week is later than 30 nov, the line is gone.
8. A store with recorded publications that never linked WhatsApp, and one that linked yesterday and has received no message, both see «Tus semanas se cuentan desde que llega a Yoyos el primer mensaje de tu WhatsApp. Si todavía no lo vinculaste, hazlo desde la app Yoyos.» and no chart, table or zeros. A store with neither publications nor WhatsApp messages sees the no-publication state; any store whose read fails sees the error.
9. An order created on Sunday 15 nov at 23:30 Lima time counts in the week of 9 nov; one created on Monday 16 nov at 00:10 counts in the week of 16 nov.
10. In the chart, the week with the most publications sits at the top of the Publicaciones line and the week with the fewest at the bottom, even if it has 0; the Vistas line does the same with its own values; the segments between weeks are straight.
11. A store with 6 publications every shown week sees the Publicaciones line flat at mid height, with its square markers.
12. A shown week after the first with no recorded publication shows «0» in Publicaciones with no breakdown.
13. A week with 3 sales and 0 new chats shows «—» in «Ventas por chat» in the table and in the tooltip row; a week with 12 sales and 8 new chats shows «150 %».
14. No TikTok publication in the shown weeks has views: there is no Vistas line, legend entry, tooltip row, column or footnote line.
15. Views exist in some weeks only: weeks without them show «—» in the table and in the tooltip's Vistas row, and the line skips them.
16. A store with chats and orders but no recorded publication sees «Todavía no hay publicaciones registradas. Llegarán aquí cuando conectes tu cuenta de TikTok, una conexión que todavía no está disponible en Yoyos.» with no chart, table, link or zeros.
17. A store whose first shown week is 30 nov 2026 sees, until Sunday 13 dic, «Aún no hay suficientes datos. Tus números aparecen cuando tengas dos semanas completas: desde el lunes 14 dic.», and on Monday 14 dic the chart and table with the weeks of 30 nov and 7 dic.
18. A store with history since July 2026, seen on 2 dic 2026, sees only the 8 weeks from 5 oct to 23 nov.
19. Seen in January 2027, the week starting 28 dic 2026 reads «Semana del 28 dic 2026»; the week starting 4 ene 2027 reads «Semana del 4 ene».
20. Hovering the week of 9 nov in the chart tints the «Semana del 9 nov» row; hovering that row shows the guide and tooltip on 9 nov.
21. With the keyboard: Tab into the chart selects the newest week and announces its values; Left moves to the previous week; Home goes to the oldest; Escape clears the selection and hides the tooltip; Tab out of the chart leaves no week selected.
22. On a touch screen: tapping the «Semana del 9 nov» row selects it in the chart and the table; swiping the table sideways selects nothing; tapping elsewhere clears the selection.
23. A screen reader reaches every number of every shown week through the table, with the column names and the week of each row, without using the chart.
24. Every legend entry and tooltip row shows the series' marker shape next to its colour: circle Vistas, square Publicaciones, triangle Chats nuevos, diamond Ventas; in dark mode the lines and markers keep 3:1 against the background.
25. Two lines end at the same height: their right-end labels do not overlap. In a narrow window the end labels are absent, the legend and every point's marker remain, and the «Semana» column stays fixed while the table scrolls sideways.
26. While loading, skeletons replace the chart and table and «Cargando tus números» is announced. When the chats read fails, the page keeps its title and menu and shows «No pudimos cargar tus números. Inténtalo otra vez.» with **Reintentar**; pressing it shows progress, cannot be pressed twice, and on success shows the chart and table.
27. The menu shows «Publicaciones en redes» right after «Ventas»; with the panel in Portuguese, the screen's texts are in Portuguese and numbers follow the panel's Portuguese formatting.
28. Two stores with their own publications, chats and orders: each sees only its own numbers.

## Guidance for architecture

Not product rules; noted so the next phase does not have to rediscover them. The panel has no chart component, so the chart is a single-use piece composed in this screen. The rest reuses existing pieces: page header, a plain table (no sorting or pagination), the empty state component for the three no-chart states, an inline alert with a button for the load error (not the route error boundary, which replaces the title), skeletons for loading. The four chart colours are new design tokens.
