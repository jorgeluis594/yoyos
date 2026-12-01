# Social publications: product definition

**Status:** definition ready to implement. Nothing about social content exists today. The data model is fixed by [social-publications-data-model.md](social-publications-data-model.md), approved by the founder (2026-12-01), and this draft follows it field by field. The analysis that crosses publications with chats and orders belongs to the sister task «Publicaciones v1: qué formato trae chats y ventas». Todoist task 6j6P5Q2cr8x2r44V «Publicaciones v1: registro del contenido en el panel», 2026-12-01.

## Problem and situation

A seller who sells through TikTok lives and WhatsApp statuses closes a two-hour live at 10 pm on Saturday. On Monday her WhatsApp fills with «¿todavía tienes la casaca negra en M?» and she does not know whether those customers came from Saturday's live, from the status she uploaded on Sunday or from the Instagram photo of Thursday. TikTok tells her the live had 1 200 viewers, but no network can tell her how many of them wrote or bought, because the sale always closes through Yoyos (chat, catalog or manual sale; TikTok Shop does not exist in Peru). Today what she published lives only in her memory and in each app's history, and Yoyos does not know when anything went out, so it cannot put her chats and sales next to her content.

## Goal

The seller records in a few seconds each piece of content she published on TikTok, Instagram, WhatsApp or Facebook, also after the fact («anoche hice un live»), corrects or completes it later (typing the numbers the network shows her the next day) and sees everything she recorded in one list. That record is the input of the sister task's analysis.

Hypothesis: if recording is quick, the seller records most of her lives and a good share of her statuses and posts; it would show in the number of publications per active company per week, and the analysis would have enough rows per format to compare them.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller who just finished a live or uploaded a status, phone in hand | Record network, format and time in a few taps, without typing | Core web seller panel, also from the phone's browser |
| Seller who remembers yesterday's content («anoche hice un live de 2 h») | Record it with a past date and time | Same |
| Seller who opens TikTok or Instagram stats the next day | Add views, saves and shares to an already recorded publication | Same, editing the publication |
| Seller reviewing what she published this month | See her publications newest first and fix or delete a wrong one | Same, list screen |

Every user of the company with access to the seller panel has the same access. The buyer never sees publications.

## First-version scope

1. A new section of the seller panel, «Publicaciones en redes», with its list and its form.
2. Record a publication: network, content type, start date and time (America/Lima, never in the future), duration for a live; optionally the products shown and the metrics the format offers (views, saves, shares), typed by hand.
3. Edit any field of a recorded publication at any time, including adding metrics later.
4. Delete a publication, with confirmation.
5. Only the four networks TikTok, Instagram, WhatsApp and Facebook, and the four formats live, video, photo and story.
6. Web only (core seller panel). The behavior, rules and texts are written so the mobile app only adds screens over them (question 1).

Exception to the product guide rule 2.6 (every daily seller operation on web and mobile): recording is a daily operation of a seller who works from the phone, and in this version she does it from the web panel in the phone's browser. Its cost: the section sits behind the panel's menu button, one tap more than a tab of the app, and the web panel is not installed on the phone. It is accepted to unblock the sister task's analysis sooner; recording from the mobile app is a deferred item with real risk (see below).

Meeting point with the sister task: this task leaves every publication with its network, format, start, duration, products and metrics, readable per company and date range. The analysis reads them as they are at the moment it reads; a publication edited or deleted here changes or disappears from the analysis without any extra step. If the analysis later adds something per publication to the list (chats or sales in its window), it adds it to the list row defined here.

## Out of this version

| Item | Trigger |
| --- | --- |
| Analysis: cross with chats and orders, timeline, insight phrases | Sister task «Publicaciones v1: qué formato trae chats y ventas». |
| Best-time recommendation for lives | Future phase of the module, after the analysis has data. |
| Per-sale attribution («¿de dónde te vio?» when closing an order) | Future phase of the module. |
| TikTok or Meta API integration, importing metrics | Not planned; every number is typed. |
| **Recording from the mobile app** (real risk: the seller who lives on the app records less, and the analysis gets fewer rows) | Flagged to the founder to create its Todoist task, to start once this one is merged; the behavior here applies unchanged. |
| AI assistants (MCP) reading publications | When the analysis exists and the founder wants the assistant to answer about content. |
| A link to the content | Decided out by the founder. |
| A free-text note | Decided out in this draft (see Closed decisions); reconsidered if sellers cannot tell two publications in the list apart. |
| Filters or search in the list | When a seller has enough publications that pages are not enough, or the analysis needs them. |
| More networks (Kwai, YouTube) or «Otra red» | A new network is added to the closed list when the founder asks for it. |
| Other metrics (likes, comments, reach) | When the founder asks for one; it is added as one more optional field. |
| Showing a variant («mostré solo el rojo») | When a store needs it; products only in this version. |
| Several accounts on the same network | When a store with two TikTok accounts wants them told apart. |
| The order in which products appeared | Not recorded; products show alphabetically. |

Only the mobile app item carries real risk; the rest are improvements.

## Flow

### Record right after publishing (usual path)

1. Seller panel → **Publicaciones en redes** (on a phone, behind the menu button) → **Registrar publicación**.
2. The form opens with nothing selected for network and format, and the date and time set to now in Lima, by Yoyos' clock.
3. The seller taps the network (**TikTok**, **Instagram**, **WhatsApp**, **Facebook**). With **WhatsApp**, its only format, «Estado», is selected by itself.
4. The seller taps the format among those the network offers (see [Networks and formats](#networks-and-formats)).
5. For a live, the form shows **Duración** (hours and minutes); the seller types it or leaves it empty. Right after a live, «now» is when it ended: the seller moves **Hora de inicio** back to when it began (a 2 h live that ends at 22:00 started at 20:00).
6. Optionally the seller adds products shown and the metrics the format offers.
7. **Registrar publicación**. The list opens with «Publicación registrada.» and the new row in its place by start.

Taps for a WhatsApp status from anywhere in the panel: 4 on a computer (menu item, **Registrar publicación**, **WhatsApp**, **Registrar publicación**), 5 on a phone (plus the menu button). Any other format adds one tap (the format).

### Record after the fact

As above, changing the date (default today) and the time (default now) before saving. Example: on 01/12/2026 at 09:15 the seller records «ayer 8 pm, live de 2 h»: TikTok, Live, 30/11/2026, 20:00, 2 h 0 min.

### Add metrics later

1. List → tap the row of the publication.
2. The edit form opens with every saved value.
3. The seller types «1 200» in **Vistas** and «35» in **Guardados**, leaves **Compartidos** empty.
4. **Guardar cambios**. The list opens with «Cambios guardados.».

### Delete

1. List → row → **Eliminar publicación** (at the bottom of the edit form, apart from **Guardar cambios**).
2. Confirmation (see [Screens](#screens)) → **Eliminar publicación**.
3. The list opens with «Publicación eliminada.» and the row gone.

### Alternatives

- Leaving the form with changes asks for confirmation; leaving it untouched does not.
- A rejected save (future time, duration out of range, invalid metric) keeps every typed value and marks the field.
- A save in doubt is never shown as saved, and repeating it never creates a second publication; see [When something fails](#when-something-fails).

## Screens

**Publicaciones en redes (list)** — Seller panel → Publicaciones en redes.

- Title «Publicaciones en redes», subtitle «Anota lo que publicas en tus redes: lives, videos, fotos, historias y estados.». Main action **Registrar publicación**, top right (full-width under the title on phone widths).
- Same list structure as the product list: a table with columns on wide screens (Publicación, Inicio, Duración, Productos, Métricas) and, on phone widths, one block per row with a title line and description lines. Rows newest first by start date and time (not by when they were recorded). Each row is one link to the edit form and shows:
  - Network icon and name, and the format label: «TikTok · Live», «WhatsApp · Estado», «Instagram · Historia», «Facebook · Foto».
  - Start in Lima time: «Hoy, 20:00», «Ayer, 20:00», «28 nov, 20:00»; with the year when it is not the current year: «28 nov 2025, 20:00».
  - For a live, the duration «2 h», «1 h 30 min», «45 min», or «Duración sin registrar» when empty. Nothing for other formats.
  - Products: the first two names in alphabetical order and «+3 más» («Casaca Denver, Polo básico +3 más»); nothing when none were recorded.
  - Metrics: only the entered ones, singular or plural by the number, «1 vista», «1 200 vistas · 1 guardado · 0 compartidos»; «Sin métricas» when none were entered. A typed zero shows as «0».
  - Accessible name of the row link: network, format and start, «TikTok, Live, ayer 20:00»; the other lines are its description, not part of the name.
- Pages of 20 with numbered pages, as the product list; the page control is hidden when there is one page.
- States:
  - No publications yet: «Aún no registras publicaciones. Registra tu último live, video, foto, historia o estado para empezar.» with **Registrar publicación**.
  - Loading: the panel's loading skeleton.
  - Load error: «No pudimos cargar tus publicaciones.» with **Reintentar**. Never the empty state.
  - A page number beyond the last one: the last page.
- Returning from the form keeps the page the seller was on, except after registering, which opens the page where the new row is (page 1 for anything recent).

**Registrar publicación / Editar publicación (form)** — Publicaciones en redes → Registrar publicación, or → a row.

Fields, in this order:

1. **Red** (required): a single-choice group labelled «Red», four options with icon and name. The selected one carries a check mark and a thicker border, never colour alone; arrow keys move between options; touch targets of at least 44 px. Error when missing on save: «Elige la red.».
2. **Tipo** (required): a single-choice group labelled «Tipo», built like **Red**, with the formats the chosen network offers, shown once a network is chosen. With WhatsApp, «Estado» is selected and is the only option. Under the group, for TikTok, Instagram and Facebook, the hint «Un reel es Video. Un carrusel es Foto.». Error when missing: «Elige el tipo.».
3. **Fecha** and **Hora** (required): date field and time field, by default today and the current minute in Lima by Yoyos' clock. The date field is the one of the sales list filter (**Desde**, **Antes de**); the time field is 24-hour, «20:00», the same format as the list, whatever the device's setting. The time is labelled **Hora de inicio** for a live, with the hint «Hora de Perú. La hora en que empezó el live, no en la que terminó.», and **Hora** for any other format, with the hint «Hora de Perú.». Empty: «Indica la fecha y la hora.». After now: «Esa hora todavía no llega. Solo se registra lo que ya publicaste.».
4. **Duración** (only for Live, optional): **Horas** and **Minutos** fields, hint «Opcional. Cuánto duró el live.». See [Duration](#duration) for what each value means.
5. **Productos que mostraste** (optional): **Agregar productos** opens the [product picker](#product-picker). Chosen products show as chips with the name and a remove button («Quitar Casaca Denver»), in alphabetical order. Up to 8 chips show; beyond 8, the ninth place is **Ver los 23 productos**, which expands the rest in place and becomes **Ver menos**. Hint «Opcional.».
6. **Métricas** (optional): only the fields the format offers (see [Metrics offered](#metrics-offered)): **Vistas**, **Guardados**, **Compartidos**, with the hint «Opcional. Puedes agregarlas después, cuando la red te muestre los números.». See [Metric values](#metric-values) for what is accepted.

Actions:

- Create: **Registrar publicación** (main) and **Cancelar**.
- Edit: **Guardar cambios** (main) and **Cancelar**. While nothing differs from what is saved, **Guardar cambios** is disabled and the line «No hay cambios por guardar.» shows next to it. **Eliminar publicación** is a separate destructive button at the bottom of the form, below a divider, never next to **Guardar cambios**.
- While saving or deleting, every action is disabled and the pressed one reads «Registrando…», «Guardando…» or «Eliminando…».
- Leaving with changes (Cancelar, back, a navigation link, **Ver publicación**) uses the panel's discard dialog: «¿Descartar cambios?», «Se perderán los cambios que no guardaste.», with **Descartar** and **Seguir editando**.
- Delete confirmation: «¿Eliminar esta publicación?», «TikTok · Live del 30 nov, 20:00. No se puede deshacer.» with **Eliminar publicación** and **Conservar publicación**.

Edit states:

- Loading: the form skeleton.
- Load error: «No pudimos cargar la publicación.» with **Reintentar**.
- Not found (deleted elsewhere, or another company's): «Esta publicación ya no existe.» with **Volver a publicaciones**.

### Product picker

A dialog of its own, simpler than the order product picker: it chooses products, not variants or quantities. It reuses the order picker's dialog frame, search field, keyboard behavior, loading, error and empty states, and the product list's search (by product name or SKU, partial, case-insensitive) and «Oculto» mark.

- Title «Productos que mostraste». Search field «Busca por nombre o SKU».
- Without text it lists the products newest first; with text, the matches. It shows the first 20; with more, the order picker's line «Mostrando los primeros 20. Escribe más para afinar la búsqueda.».
- Each result is one row with the main photo, the name and a checkbox, all of it one toggle. Every product of the company appears, hidden ones with «Oculto» and those without active variants with «Sin variantes activas», as in the product list.
- Ticking or unticking applies at once to the form's chips: unticking in the picker and removing the chip are the same action. Products already chosen show ticked when the picker is reopened.
- There is no **Cancelar**: the footer button **Listo · 1 elegido** / **Listo · 3 elegidos** («Listo» with none; Portuguese «Pronto · 1 escolhido» / «Pronto · 3 escolhidos»), **Esc** and the close button all close the picker keeping what is ticked. Reason: it is the order picker's pattern, and every choice is visible and removable as a chip.
- At 100 chosen, unticked rows are disabled and the line «Llegaste al máximo de 100 productos.» shows.
- States reuse the order picker's texts, so the panel says the same thing in both pickers: «Buscando…»; no results «No encontramos "casaca"»; error «No se pudo cargar el catálogo.» with **Reintentar**; empty catalog «Todavía no hay productos». The order picker's «Crear producto en otra pestaña» link is not shown: a product shown in a live already exists.

### Navigation

A new item **Publicaciones en redes** in the panel menu, right after **Ventas**, with a megaphone icon, and the same name in the breadcrumb. It is not placed under the catalog or the store appearance settings.

## Rules

### Networks and formats

The closed list of networks and which formats each offers:

| Network | Formats offered (label shown) |
| --- | --- |
| TikTok | «Live», «Video», «Foto» |
| Instagram | «Live», «Video», «Foto», «Historia» |
| Facebook | «Live», «Video», «Foto», «Historia» |
| WhatsApp | «Estado» |

- «Historia» and «Estado» are one format (story): content that disappears after 24 h. The label depends on the network.
- «Video» covers a TikTok video, an Instagram reel and a Facebook video or reel; «Foto» covers a photo or a carousel post.
- A combination outside the table (a WhatsApp live, a TikTok story) cannot be chosen in the form and is rejected if it arrives.

### Metrics offered

| Format | Vistas | Guardados | Compartidos |
| --- | --- | --- | --- |
| Live (any network) | yes | no | no |
| Video, Foto on TikTok or Instagram | yes | yes | yes |
| Video, Foto on Facebook | yes | no | yes |
| Historia, Estado (any network) | yes | no | no |

Assumption: this is what each network shows a small seller; the founder corrects it if a seller sees more.

### Changing network or format in the form

| Change | Effect |
| --- | --- |
| New network offers the chosen format (Instagram Video → Facebook) | The format stays selected. |
| New network does not offer it (Instagram Historia → TikTok) | The format is left unselected and **Tipo** shows the new network's options; saving without choosing shows «Elige el tipo.». |
| To WhatsApp | «Estado» is selected by itself. |
| Fields the new network or format does not offer (duration, a metric) | They hide; what was typed in them stays in the form while it is open and reappears when switching back. Only the fields visible when saving are saved. |

Example: Instagram Video with «35» guardados, the seller taps Facebook by mistake (Guardados hides) and back to Instagram: «35» is there again. Saved as Facebook Video, guardados is not stored.

### Duration

| Entry | Meaning |
| --- | --- |
| Both fields empty | No duration recorded. A live without duration is valid. |
| Only one field filled («2» in Horas, Minutos empty) | The empty one counts as 0: 2 h. |
| Minutos above 59 | Hours and minutes are added and rewritten when leaving the field: «90» alone → «1 h 30 min»; «2» h and «90» min → «3 h 30 min». |
| Total 0 («0» and «0», or «0» alone) | Rejected: «La duración va de 1 minuto a 24 horas.». |
| Total above 24 h (1 440 minutes), also after adding («24» h and «90» min) | Rejected with the same message. |
| Not a whole number («1,5») | «Ingresa horas y minutos enteros.». |

### Metric values

| Entry | Meaning |
| --- | --- |
| Digits, with or without thousands separators of space, period or comma in groups of three: «1200», «1 200», «1.200», «1,200» | 1 200 |
| Separator not in groups of three («1,5», «1.2») | Rejected: «Ingresa un número entero, sin decimales.» |
| Letters or an abbreviation («1.2k», «1k», «mil»), or a sign | Rejected: «Escribe el número completo, solo con cifras. Ej.: 1200.» |
| More than 999 999 999 | Rejected: «Revisa el número: es demasiado grande.» (typing guard) |
| Empty | Not entered. |
| «0» | Zero, typed by the seller, shown as «0». |

### Other rules

| Aspect | Behavior |
| --- | --- |
| Required | Network, format, date and time. A publication with only those three is saved. |
| Start | Date and time in America/Lima, to the minute, whatever the device's zone. Shown in Lima everywhere. Known limitation: Yoyos has no time zone per store, as in [AI assistants](../assistants.md); a store outside Peru that types its local time records a shifted start and the sister task's windows shift with it. The hint «Hora de Perú» says it; a per-store zone waits until stores outside Peru operate. |
| No future, one clock | The default «now» and the check use Yoyos' clock, not the device's. A start after the current minute in Lima is rejected when saving. Example: at 09:15, «hoy 09:15» is accepted and «hoy 09:16» is not. Keeping the default time and saving is never rejected, even if the phone's clock runs ahead. There is no lower limit: any past date is accepted. |
| Duration | Only for a live; optional; 1 minute to 24 hours. A duration on any other format is rejected if it arrives. |
| Metrics | Optional; whole numbers from 0 to 999 999 999; only those the format offers. A metric the format does not offer is rejected if it arrives (the web form never sends one); this one rule holds for every client. |
| Products shown | Optional; products, not variants; each product at most once; up to 100 per publication (initial value, adjustable). Any product of the company can be chosen. No products means «not recorded». Shown alphabetically, since the order is not recorded. |
| Editing | Every field can be changed at any time, any number of times. Last save wins. |
| Deleting | Removes the publication and its products shown for good. |
| Repeated create | Two publications with the same network, format and start are allowed when the seller registers them on purpose. A repeat of a create already saved (after an outcome in doubt) creates nothing: an automatic repeat returns the saved one, and the seller's own repeat is answered with «Esta publicación ya se registró.» and **Ver publicación**. |
| Order of the list | By start, newest first; publications with the same start keep a stable order between pages. |
| Any other rejection (a product that is not the company's, a malformed request) | «No pudimos guardar la publicación. Recarga la página e inténtalo otra vez.» with the form intact. Not reachable from the form. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Register or save succeeds | The list with «Publicación registrada.» or «Cambios guardados.» | — |
| Known rejection: future time, duration, metric, missing network or format | The form intact, the message under the field, the first wrong field focused | Correct and save again |
| Not sent (no connection) | «No se pudo guardar. Revisa tu conexión e inténtalo otra vez.» above the actions, announced, form intact | **Registrar publicación** / **Guardar cambios** again |
| Create in doubt (sent, no response) | «No sabemos si se registró. Revisa tu conexión e inténtalo otra vez.», announced, form intact | Repeat. If it had not been saved, it is saved as on success. If it had, nothing new is saved: the form stays as it is with «Esta publicación ya se registró.» and **Ver publicación**, which opens the saved one so the seller corrects it there. Since the form has values, **Ver publicación** asks «¿Descartar cambios?» like any exit: **Seguir editando** keeps them on screen to note them first |
| Edit save in doubt | «No sabemos si se guardó. Revisa tu conexión e inténtalo otra vez.», form intact | Repeat: it sets the same values, so repeating is harmless |
| Edit of a publication deleted elsewhere | «Esta publicación ya no existe.» with **Volver a publicaciones** | Go back to the list |
| Delete succeeds | List with «Publicación eliminada.» | — |
| Delete not sent or in doubt | The dialog closes; under **Eliminar publicación**, announced: «No se pudo eliminar. Revisa tu conexión e inténtalo otra vez.» Form intact | **Eliminar publicación** again; if it was already deleted, the list opens with «Esta publicación ya estaba eliminada.» |
| List or picker fails to load | The error states of [Screens](#screens) with **Reintentar** | Retry |

While a save or delete is in progress, the form accepts no other save or delete. Closing the browser mid-form loses the unsaved form; nothing is recovered.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller panel user of a company | Every publication of their company | Register, edit, delete any of them | See or touch another company's publications; a direct link to one answers «Esta publicación ya no existe.» |
| AI assistant connected by MCP | Nothing about publications in this version | Nothing | Its tools do not read publications |
| Buyer | Nothing | Nothing | Publications are never in the catalog, the checkout or any buyer page |

The only protection is company isolation, which closes the risk of a store seeing a competitor's content plan.

## Information that is kept

- Per publication: network, format, start, duration, products shown and metrics, exactly as last saved. Only the latest version; no history of edits, except that Yoyos knows when it was recorded and when it was last changed.
- Products shown are a reference to the product, not a copy: a renamed product shows its current name. Products are never deleted, so the reference never breaks. The order in which they were chosen is not kept.
- When it was recorded is kept apart from when the content went out, so a retroactive entry does not lose either.
- Nothing is stored on the device. An unsaved form is not kept.
- There are no previous publications; every company starts with an empty list.

## Vocabulary

- **Publicación en redes** (shown as «publicación» inside the section): a piece of content the seller published on a social network, recorded in Yoyos. The section is always called «Publicaciones en redes» so it is never read as the catalog's «Publicar catálogo», which is the switch that makes the store's catalog visible to buyers. The catalog texts do not change.
- **Red**: TikTok, Instagram, WhatsApp or Facebook.
- **Tipo**: the format: «Live», «Video» (also a reel), «Foto» (also a carousel), or «Historia»/«Estado» (one format, labelled per network). «Post» is not a format; a post is a Video or a Foto.
- **Inicio**: when the content went out or the live began. **Registrada**: when the seller recorded it in Yoyos; never shown in this version.
- **Métricas**: the numbers the network shows the seller (vistas, guardados, compartidos), typed by her. They are not Yoyos' own numbers; Yoyos' chats and sales per publication come in the sister task.

## Closed decisions

| Decision | Why |
| --- | --- |
| Manual record only: network, format, start, duration; optional products and typed metrics; retroactive allowed | Founder, 2026-12-01. No API integration. |
| Four networks, no «Otra red» | Founder, 2026-12-01: free networks split formats and break the comparison. |
| Four formats; «Estado» and «Historia» are one format labelled per network; «post» is «Video» or «Foto» | Founder, 2026-12-01. |
| No future start, checked by Yoyos' clock | Founder, 2026-12-01: only content that already went out. One clock so the default time is never rejected. |
| No link field | Founder, 2026-12-01. |
| No free-text note | Every extra field lengthens a form meant to take seconds and invites typing on the phone; the products shown already say what the content was about; the analysis cannot group free text. Reconsidered if sellers cannot tell two publications apart in the list. |
| Products, not variants, without order | Data model: size and colour are settled in the chat; one tap per product; the order is not recorded. |
| No network or format preselected | A wrong preselection would be saved without being noticed and would distort the analysis; choosing costs two taps. |
| Last save wins, no edit lock and no warning of a change from another device | Two people editing the same publication at once is rare, and a publication has no effect on money, stock or orders; the guide's protection against silent overwrites is not worth its mechanism here. |
| A repeated create is recognized and said, not shown as success | Recorded decision for creates in doubt (as «Esta venta ya se registró.»): the seller keeps control of values changed after the doubt. |
| Section named «Publicaciones en redes», outside the catalog settings | Keeps the catalog's «Publicar catálogo» unambiguous. |
| Deleting is final, not voiding | A publication has no effect on money, stock or orders. |

## Acceptance criteria

1. On 01/12/2026 at 09:15 Lima, the seller registers TikTok, Live, 30/11/2026, 20:00, 2 h 0 min, no products, no metrics. The list shows the row «TikTok · Live», «Ayer, 20:00», «2 h», «Sin métricas», above a WhatsApp status of 29/11.
2. She opens that row, types «1.200» in Vistas and saves: the row shows «1 200 vistas». She opens it again and deletes it with **Eliminar publicación** and its confirmation: it disappears from the list with «Publicación eliminada.».
3. A publication with only Instagram, Foto and a start is saved; its row shows no products and «Sin métricas».
4. Choosing WhatsApp selects «Estado» alone, and the form shows only **Vistas** among the metrics and no duration.
5. With Yoyos' clock at 01/12/2026 09:15 Lima, a start of 01/12/2026 09:16 is rejected with «Esa hora todavía no llega. Solo se registra lo que ya publicaste.» and the form keeps every value; 09:15 is accepted. With the computer's clock 3 minutes ahead, opening the form and saving the default time is accepted.
6. With the computer set to another time zone, a publication registered at «20:00» shows «20:00» in the list.
7. Instagram Historia changed to TikTok leaves **Tipo** unselected. Instagram Video with «35» guardados changed to Facebook hides Guardados; back to Instagram it shows «35» again; saved as Facebook, it is stored without guardados. A Live of «2 h» saved as Video is stored without duration.
8. «90» in Minutos becomes «1 h 30 min»; «2» in Horas and «90» in Minutos become «3 h 30 min»; «2» in Horas alone saves 2 h; «0» and «0», a total of 25 h and «24» h with «90» min are rejected with «La duración va de 1 minuto a 24 horas.». Choosing Live labels the time **Hora de inicio**.
9. «0» guardados is saved and shown as «0 guardados»; «1» vista shows as «1 vista»; an empty Guardados is not shown; «1,5» is rejected with «Ingresa un número entero, sin decimales.»; «1.2k» with «Escribe el número completo, solo con cifras. Ej.: 1200.»; «1 000 000 000» with «Revisa el número: es demasiado grande.».
10. Choosing «Polo básico», «Casaca Denver» and a hidden «Short jean» in the picker shows three chips in alphabetical order and the row «Casaca Denver, Polo básico +1 más»; reopening the picker shows the three ticked and **Listo · 3 elegidos**; unticking «Short jean» removes its chip; renaming «Polo básico» to «Polo clásico» shows the new name in the row.
11. With 100 products chosen, the other rows of the picker are disabled and «Llegaste al máximo de 100 productos.» shows; with 23 chosen, the form shows 8 chips and **Ver los 23 productos**.
12. A save with no connection keeps the form with «No se pudo guardar…». A create whose response is lost, then repeated by the seller after changing the time, leaves one publication in the list with the original time, and the form shows «Esta publicación ya se registró.» with **Ver publicación**; tapping it asks «¿Descartar cambios?», **Seguir editando** keeps the changed time on screen, and **Descartar** opens the saved publication.
13. Leaving the form with changes asks «¿Descartar cambios?»; **Seguir editando** keeps every value. Opening an edit without changing anything shows **Guardar cambios** disabled with «No hay cambios por guardar.».
14. A delete without connection shows «No se pudo eliminar…» under **Eliminar publicación**, announced to screen readers, with the form intact.
15. With publications of two companies, each company's list shows only its own, and opening another company's publication by its link shows «Esta publicación ya no existe.».
16. With 25 publications, page 1 shows the 20 newest by start and page 2 the other 5; after editing one on page 2, the list returns to page 2; asking for page 9 shows page 2; with 20 or fewer there is no page control.
17. A company with no publications sees «Aún no registras publicaciones…» with **Registrar publicación**; a failed load shows «No pudimos cargar tus publicaciones.» with **Reintentar**, never the empty state.
18. At 390 px wide, the seller opens the menu, enters **Publicaciones en redes** and registers a WhatsApp status with no horizontal scroll, every option and button at least 44 px, and **Registrar publicación** reachable without zooming.
19. Using only the keyboard, the seller picks the network and the format with arrow keys, and a screen reader announces the row link as «TikTok, Live, ayer 20:00».
20. The catalog's «Publicar catálogo» switch and texts are unchanged.

## Questions decided by the review gate

Answered by the review gate of the implement-task skill (round 2, 2026-12-01), not by the founder; the founder confirms them in the final pull request.

| Question | Answer | Who decided | Reason | Discarded alternatives |
| --- | --- | --- | --- | --- |
| 1. Where is recording available in this version? | Web only now (core seller panel, also from the phone's browser); recording from the mobile app is deferred with real risk for the founder to turn into a Todoist task. | UX/UI and product reviewers, unanimously, rounds 1 and 2 | The task leaves mobile out of this iteration; the sister analysis needs the data soon; the panel works at 390 px at the cost of one more tap behind the menu button, stated as the exception to guide rule 2.6. | Web and mobile app in this task (doubles screens and tests, delays the sister task); mobile app first (the analysis and its screens live on the web panel). |
| 2. What is the section called for the seller? | «Publicaciones en redes», with **Registrar publicación**. | UX/UI and product reviewers, unanimously, rounds 1 and 2 | It is the seller's own word for a post or a live, and «en redes» separates it from the catalog's «Publicar catálogo», which lives in another menu section. | «Contenido» (sellers do not call a live «contenido»); «Mis lives y posts» (leaves out statuses and stories). |

The «Decided unless objected» list of the definition got no objection from either reviewer.

## Deferred items with real risk

- Recording from the mobile app: the seller who works from the app records less and the analysis gets fewer rows. For the founder to create its Todoist task.
