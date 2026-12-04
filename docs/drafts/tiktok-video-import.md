# TikTok video import: product definition

**Status:** definition ready to implement, approved by the review gate on 04/12/2026; the questions decided by the review gate wait for the founder's confirmation in the pull request. Extends [Social publications](../social-publications.md): the record (server side only) and the read-only weekly view **Publicaciones en redes** exist in the seller panel; the manual recording screens were retired, so today no surface records publications and every store shows the empty state. Todoist task 6j6V98p2QMX4wcq3 «Publicaciones v1: importar los videos de TikTok por API», 04/12/2026. The technical design goes in `docs/drafts/tiktok-video-import-technical.md`.

## Problem and situation

The owner of a clothing store uploads three or four TikTok videos a week showing new arrivals. On Monday morning she opens **Publicaciones en redes** to see whether last week's videos moved her WhatsApp chats and sales, and finds «Todavía no hay publicaciones registradas…»: nothing records her videos, and typing each one with its views by hand was retired because nobody keeps it up. Her videos and their views exist only inside TikTok, so the weekly view never shows the publications and views next to her chats and sales.

## Goal

The owner connects her TikTok account once from the panel and, from then on, every video she has published and publishes appears in the weekly view with its date and its views, with nothing typed by hand.

Hypothesis: if it works, stores that connect TikTok open the weekly view on Mondays and keep it connected; it would show in the share of active stores with a connected TikTok account and with weekly-view visits in consecutive weeks.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Owner opening the weekly view for the first time, with nothing recorded | Get her TikTok videos into Yoyos in one step | Seller panel (web), **Publicaciones en redes** |
| Owner checking her weeks on Monday | See that the videos and views are current, or what to do if they stopped updating | Seller panel (web), **Publicaciones en redes** |
| Owner whose TikTok access ended (she removed it in TikTok, or it expired) | Know it and reconnect without losing what was already imported | Seller panel (web), **Publicaciones en redes** |

The mobile app shows nothing of this feature: it has no publications and no weekly view, and connecting is a one-time action, not a daily operation. The buyer and the AI assistants never see publications or the connection.

## First-version scope

- One TikTok account per store, connected and disconnected from **Publicaciones en redes** in the seller panel.
- The **Conectar TikTok** action is shown to every store, with no flag or gate, also while the TikTok app is in TikTok's development mode (see [Release condition](#release-condition)).
- On connecting, every video the account has published is imported; afterwards Yoyos refreshes once a day: new videos are added and the views and shares of every imported video still on TikTok are updated.
- Each TikTok video becomes one publication: network TikTok, format Video, start = when TikTok says it was published, duration of the video, views and shares as TikTok reports them. Saves stay empty.
- The connection shows one of three states (not connected, connected, reconnect) and, when connected, when the videos were last updated.
- The weekly view's empty state carries the **Conectar TikTok** action.
- Meeting point with the redesigned publications screen and with other networks: each imported publication is an ordinary publication of the store, recognized by its TikTok video so it is never imported twice; a future network adds its own connection block next to TikTok's on the same screen.

## Out of this version

| Item | Trigger |
| --- | --- |
| Recording publications by hand, and TikTok lives and stories | Closed: they do not exist in v1 (the API does not offer them). |
| Instagram, Facebook and WhatsApp import (no Meta API call at all) | The founder starts the Instagram phase. |
| Saves of a video | TikTok exposing them through the official API. They are never typed or estimated. |
| Likes, comments, title, caption, cover image, link to the video | The founder asks for a per-publication screen or a cover grid. |
| Products shown in a video | The redesigned publications screen. |
| Several TikTok accounts per store | A store asks for it. |
| A **Actualizar ahora** button, or a block that updates by itself while the first import runs | Sellers asking for fresher numbers than daily, or owners reporting the reload as confusing. The weekly view only shows completed weeks, so a daily update is enough. |
| Connecting from the mobile app | The weekly view or publications reaching mobile. |
| Hiding **Conectar TikTok** until TikTok approves the app | The founder decides it after seeing stores hit TikTok's refusal (see [Release condition](#release-condition)). |
| Notice outside the panel (push, email) when the connection ends | Stores missing the reconnect message in practice. Real risk: a store that does not open the panel stops importing without knowing; the videos are not lost, because the next import after reconnecting brings every video, but their views stay frozen meanwhile. |

## Flow

1. The owner opens **Publicaciones en redes**. With nothing imported and no connection she sees the empty state with **Conectar TikTok**.
2. She taps **Conectar TikTok**. The browser goes to TikTok's own screen, where she signs in if needed and allows Yoyos to read her basic profile and her videos.
3. TikTok returns her to **Publicaciones en redes**. A result message reads «Conectaste TikTok como Kira Store. Estamos trayendo tus videos.» and the connection block reads «Trayendo tus videos de TikTok» with «Puede tardar unos minutos. Recarga la página para ver si terminó.»
4. Yoyos imports every published video of the account in the background. The block does not change by itself: when the owner reloads after the import ends, the block reads «TikTok conectado» with «Kira Store · Actualizado hoy, 10:42» and the weekly view shows its usual state with the imported publications (subject to its own rules: completed weeks only, counted from the WhatsApp link on).
5. Every day Yoyos brings new videos and updates views and shares. The owner does nothing.

Alternative paths:

- She taps **Cancelar** on TikTok's screen or closes it: back in the panel, nothing changes, «No se conectó TikTok. Puedes intentarlo cuando quieras.»
- Her TikTok account is not allowed to connect yet (the app is in development mode): TikTok refuses and either returns her as cancelled (previous point) or stays on its own error page; the browser's back button brings her to the panel with nothing changed.
- She unticks the permission to see her videos on TikTok's screen: no connection is saved, «Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos.»
- She removes Yoyos from her TikTok account settings, or TikTok ends the access: on the next update the block turns to «Reconecta TikTok»; she taps **Reconectar TikTok** and goes through steps 2 to 4; already imported videos stay and are not duplicated.
- On a phone browser TikTok may hand off to the TikTok app; the return must land in the same panel session (checked in implementation). If it lands in another browser or in-app view, she sees the expired message below and connects again from the browser where she is signed in to Yoyos.
- She leaves TikTok's screen open for more than 10 minutes before allowing: «El enlace para conectar TikTok venció. Inténtalo otra vez.»

## Screens

**Publicaciones en redes** (Seller panel → Publicaciones en redes). The page has, top to bottom: title and subtitle (unchanged), the result message of a return from TikTok (only right after returning), the TikTok connection block, and the weekly body (the existing weekly view states). The connection block and the weekly body are read separately: the block does not wait for the weekly read and is not affected by its failure or its cache.

### What the screen shows

The connection state is read fresh on every page load (never cached). First match wins inside each column.

| Connection | Connection block | Weekly body when the store has no publication | Weekly body in any other state (loading, load failure, no WhatsApp message, not enough weeks, weeks) |
| --- | --- | --- | --- |
| Connection could not be read | Error Alert «No pudimos ver tu conexión con TikTok.» with **Reintentar** (reloads the page data, like the weekly view's **Reintentar**) | «Todavía no hay publicaciones.» with no action | Unchanged |
| Not connected | Hidden when the body is the empty state; otherwise neutral Alert «TikTok no conectado» with «Tus videos ya importados se mantienen, pero no se agregan nuevos ni se actualizan sus vistas.» and **Conectar TikTok** | Empty state: «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok** and the supporting line «Yoyos solo ve tu nombre de perfil y tu lista de videos. No publica nada.» | Unchanged |
| Connected, import after connecting not finished (the first connection or any reconnect) | Info Alert «Trayendo tus videos de TikTok» with «Kira Store · Puede tardar unos minutos. Recarga la página para ver si terminó.» and **Desconectar** | «Tus videos aparecerán aquí cuando terminemos de traerlos.» | Unchanged (a first import that saved some pages already shows them) |
| Connected, import after connecting failed after its retries | Warning Alert «No pudimos traer tus videos» with «Kira Store · Lo intentaremos otra vez mañana. Si prefieres probar ahora, desconecta y vuelve a conectar TikTok.» and **Desconectar** | «Todavía no hay publicaciones.» | Unchanged |
| Connected, import after connecting done, the account has no videos | Neutral Alert «TikTok conectado» with «Kira Store · Actualizado hoy, 10:42» and **Desconectar** | «Tu cuenta de TikTok todavía no tiene videos publicados. Cuando publiques, Yoyos los traerá en su actualización diaria.» | Unchanged (possible when a previously connected account's publications remain) |
| Connected, updated | Neutral Alert «TikTok conectado» with «Kira Store · Actualizado hoy, 06:10» and **Desconectar** | Same as the row above (an account whose videos were all imported always has publications) | Unchanged |
| Connected, the last daily update failed after its retries | Warning Alert «No pudimos actualizar tus videos» with «Kira Store · Última actualización: 2 dic 2026, 06:10. Lo intentaremos otra vez mañana.» and **Desconectar** | «Tu cuenta de TikTok todavía no tiene videos publicados…» (the account had no videos at the last success) | Unchanged |
| Reconnect | Warning Alert «Reconecta TikTok» with «Kira Store se desconectó de Yoyos. Tus videos ya importados se mantienen; reconéctala para traer los nuevos y actualizar sus vistas.», **Reconectar TikTok** (main) and **Desconectar** (secondary) | «Todavía no hay publicaciones.» | Unchanged |

- Weekly body «Unchanged» means exactly today's behavior: skeletons while loading, the load-failure Alert with **Reintentar**, the WhatsApp message, «Aún no hay suficientes datos…», or chart and table. Right after the first import a store with a recent WhatsApp link sees the block «TikTok conectado · Actualizado hoy» above «Aún no hay suficientes datos…»: the block is what tells her the import worked.
- Every block has the same shape: an existing panel Alert with an icon, a title, one line of text and its actions. Severity uses the existing Alert variants: neutral (default) for not connected, no videos and updated; info for the first import running; warning for first import failed, could not update and reconnect; destructive only for a connection that could not be read. The meaning is always in the title and text, never only in the colour.
- «Kira Store» is the TikTok display name of the account at the last connection.
- «Actualizado hoy, 06:10» when the last success was today, otherwise «Actualizado el 2 dic 2026, 06:10»; «today» and the times are in America/Lima, never the browser's zone, and dates use the panel's formatter for the language (es and pt), as the weekly view does.
- After a reconnect the block shows «Trayendo tus videos de TikTok» again until that import ends, matching the success message; the videos already imported stay visible meanwhile.
- The block does not refresh by itself. The owner learns the first import ended by reloading, as the text says. The weekly body keeps its per-store cache of up to 1 minute, so for at most one more minute after the block reads «Actualizado» the body can still show «Tus videos aparecerán aquí…»; reloading again shows the imported weeks. The first import of a few hundred videos usually ends within minutes; if it takes longer the block keeps «Trayendo tus videos de TikTok» until it ends or its retries run out (then «No pudimos traer tus videos»). There is no separate «slow» state.

### Result of returning from TikTok

- Shown once, as an Alert between the subtitle and the connection block, right after TikTok sends the owner back. It is announced when it appears: success, info and warning politely (status), the could-not-finish message as an alert.
- It has a **Cerrar** control and goes away when closed or on any later page load. After showing it, the panel removes the result from the address, so reloading or going back and forward never shows it again; the block alone then shows the real state.
- The connection block below it is always read fresh on return, so it shows the real state even when the result is a doubt.

| Result | Alert | Text |
| --- | --- | --- |
| Connected | Success | «Conectaste TikTok como Kira Store. Estamos trayendo tus videos.» The account name lets the owner notice if the browser was signed in to another TikTok account. |
| Cancelled or refused by TikTok | Warning | «No se conectó TikTok. Puedes intentarlo cuando quieras.» |
| Videos permission unticked | Warning | «Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos.» |
| Request expired (more than 10 minutes, initial value) or opened from another session | Warning | «El enlace para conectar TikTok venció. Inténtalo otra vez.» |
| Could not start (Yoyos failed before sending the owner to TikTok) | Destructive | «No pudimos abrir TikTok. Inténtalo otra vez.» |
| Could not finish (TikTok or Yoyos did not answer while finishing) | Destructive | «No pudimos terminar de conectar TikTok. Revisa abajo si quedó conectado; si no, vuelve a conectarlo.» |

### Actions

- **Conectar TikTok** and **Reconectar TikTok** show progress and cannot be pressed twice while the browser goes to TikTok. If the owner comes back with the browser's back button, the page shows the button enabled again, never stuck in progress.
- **Desconectar** asks «¿Desconectar TikTok?» with «Yoyos no traerá tus videos nuevos ni actualizará sus vistas hasta que la conectes de nuevo. Los videos ya importados se mantienen.» and the actions **Desconectar TikTok** and **Mantener conectado**. The same text is valid from Connected and from Reconnect. The message is plain text, no list. While it runs, **Desconectar TikTok** shows progress and cannot be pressed twice.
- The footnote line for Publicaciones changes to «Publicaciones: tus videos de TikTok.», since TikTok videos are the only way publications arrive.

### Accessibility and layout

- The connection block is a region labelled «Conexión con TikTok». Its state changes after an action (disconnect, reconnect) are announced politely; the first-import line is announced politely when the page loads in that state.
- **Conectar TikTok**, **Reconectar TikTok**, **Desconectar**, **Reintentar** and **Cerrar** have touch targets of at least 44 px. In a narrow window the block's text stacks above its actions, and in Reconnect the two actions stack with **Reconectar TikTok** first.
- The return result is announced once through its live region; focus is not moved to it, so it is not read twice. **Cerrar** returns focus to the connection block's region. Closing the disconnect modal returns focus to **Desconectar** (on **Mantener conectado** or failure) or to the block (on success). When the block is hidden because the empty state shows instead (Not connected, no publications), focus goes to the empty state's **Conectar TikTok**. When a result Alert is shown on return, the block's first-import line is not announced on that load, so the same news is not read twice.
- All texts are keys in `es` and `pt` like the rest of the screen, including the announcements and the button progress labels.

## Rules

| Aspect | Behavior |
| --- | --- |
| What is imported | Every video the connected account has published on TikTok and TikTok lists through its official API, from the first one. Lives and stories are not listed by the API and never appear. If the API marks an item as a photo post, it is recorded with format Foto; otherwise every item is Video (to be confirmed in implementation and reported in the pull request). |
| Fields of an imported publication | Network TikTok; format Video; start = the instant TikTok reports as publication time, kept to the second as TikTok gives it (the «to the minute» rule applies only to typed starts) and shown in America/Lima; duration = the video's length in whole seconds as TikTok reports it; views and shares = TikTok's counts at the last update; saves empty; no products shown. |
| Duration of a video | Changes the current rule «duration only for a live». A live keeps its duration in minutes, 1 minute to 24 hours, as before. A TikTok video carries its length in whole seconds, from 1 second to 24 hours; a video TikTok reports without length, or with 0, has no duration. Reason: a 15-second video would read 0 minutes. No screen shows the duration today; it is kept for the analysis that will use it. |
| Never twice | A TikTok video is recognized by TikTok's own identifier of the video. Importing it again (daily refresh, reconnecting, a repeated import after a failure) updates the existing publication, never creates another. Two different videos published in the same minute are two publications. |
| Partial first import | Videos saved before a first import failed stay and are visible in the weekly view; the next run (the next day, or a reconnect) completes the rest without duplicating. The block keeps showing the first import as not finished or failed until one run completes. |
| What a refresh updates | Views and shares only, replaced by TikTok's current numbers. Start, duration and format are taken once, when the video is first imported. A number TikTok does not return in a refresh keeps the last known value; a returned 0 is stored as 0. |
| Views and weeks | Unchanged rule of the weekly view: all views of a video count in the week it was published, even those it gains later. |
| Daily refresh | Once a day, starting 06:00 America/Lima (initial value, adjustable), for every store in the Connected state; stores in Reconnect or Not connected are skipped. |
| Retries | A TikTok failure that is not an ended access (TikTok down, limit of calls, no response) is retried up to 3 times within the next hour, 4 attempts in all (initial values, adjustable). After the fourth failure the update waits for the next day's run and the block says it could not update. Nothing imported before is removed or zeroed because of a failed update. |
| Ended access | TikTok rejecting the access as expired, revoked or missing the videos permission turns the connection to Reconnect. Yoyos stops calling TikTok for that store until it reconnects. The rest of the panel and the weekly view keep working with what was imported. |
| One account per store | A store has at most one TikTok connection. While connected, **Conectar TikTok** is not offered. Reconnecting with a different TikTok account replaces the connection: the previous account's publications stay and stop updating, the new account's videos are added; the success message names the account. |
| Same TikTok account in two stores | Allowed and not checked; each store imports its own copy under company isolation. |
| A video deleted or made private on TikTok | The publication stays with its last known views and shares and is no longer updated. |
| Disconnecting | Stops imports and refreshes, and Yoyos discards its access to TikTok. Imported publications stay and stop updating. Connecting again later does not duplicate the videos already imported. |

### Release condition

While TikTok has not approved the app, it runs in TikTok's development mode and only TikTok accounts with a role in the founder's TikTok developer portal can connect. **Conectar TikTok** is still shown to every store: no flag and no gate. A store whose account TikTok refuses comes back through the cancelled path («No se conectó TikTok…») or stays on TikTok's error page, from which the browser's back button returns to the panel with nothing changed. The TikTok portal (app, domain verification, privacy and terms, App Review) is handled by the founder. The feature is not announced to real stores until TikTok approves the app.

## States

Connection of a store to TikTok:

| State | Meaning | What triggers it | What can be done | What the seller sees |
| --- | --- | --- | --- | --- |
| Not connected | Yoyos has no access to a TikTok account of the store | Never connected; **Desconectar TikTok**; TikTok's screen cancelled or refused | **Conectar TikTok** | Empty state with **Conectar TikTok**, or the «TikTok no conectado» block when publications exist |
| Connected | Yoyos can read the account's videos | TikTok returns a granted access with the videos permission | Daily refresh runs; **Desconectar** | One of the Connected rows of [What the screen shows](#what-the-screen-shows) |
| Reconnect | The access ended on TikTok's side; imports are stopped | TikTok rejects the access (expired, revoked, permission removed) | **Reconectar TikTok**, **Desconectar** | «Reconecta TikTok» block |

Transitions: Not connected → Connected (connect); Connected → Reconnect (access rejected); Reconnect → Connected (reconnect); Connected or Reconnect → Not connected (disconnect). None is final. «First import running», «first import failed», «no videos», «updated» and «could not update» are presentation of Connected (whether a first import completed, when the last success was, whether the last attempt failed), not states.

Existing stores start Not connected; no publication exists yet, so nothing earlier needs conversion.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Connect: success | Success result «Conectaste TikTok como Kira Store. Estamos trayendo tus videos.» and the first-import block | Reload in a few minutes |
| Connect: cancelled or denied on TikTok | Warning result «No se conectó TikTok. Puedes intentarlo cuando quieras.» Nothing saved | **Conectar TikTok** |
| Connect: the store's TikTok account has no role while the app is in development mode | TikTok refuses: either the cancelled result above, or TikTok's own error page; the browser's back button returns to the panel with nothing changed and the button enabled | Nothing until TikTok approves the app; **Conectar TikTok** fails the same way |
| Connect: videos permission unticked | Warning result «Para traer tus videos, Yoyos necesita permiso para verlos…» Nothing saved | **Conectar TikTok** |
| Connect: request expired (more than 10 minutes on TikTok's screen, initial value) or opened in another session | Warning result «El enlace para conectar TikTok venció. Inténtalo otra vez.» Nothing saved | **Conectar TikTok** |
| Connect: TikTok or Yoyos did not answer when finishing the connection | Destructive result «No pudimos terminar de conectar TikTok. Revisa abajo si quedó conectado; si no, vuelve a conectarlo.» The block below already shows the real state, which may be Connected | **Conectar TikTok** only if the block offers it; repeating never creates a second connection or duplicates videos |
| Connect: Yoyos cannot prepare the request to TikTok (server error before leaving the panel) | The owner stays on the panel; destructive result Alert «No pudimos abrir TikTok. Inténtalo otra vez.» in the same place as return results, announced as an alert; the button is enabled again | **Conectar TikTok** |
| Connect: the press does not reach TikTok (no internet) | The browser's own offline page; back returns to the panel with the button enabled | **Conectar TikTok** |
| Disconnect: success | Block turns to «TikTok no conectado» (or the empty state), «Desconectaste TikTok.» announced | **Conectar TikTok** |
| Disconnect: already disconnected in another tab | Same as success | — |
| Disconnect: failed or no answer | The modal closes; a destructive Alert «No pudimos desconectar TikTok. Inténtalo otra vez.» appears at the top of the block, announced as an alert, and the block reloads and shows the real state; focus returns to **Desconectar** if still offered | **Desconectar** again if still offered |
| Connection state could not be read | Error block «No pudimos ver tu conexión con TikTok.»; the weekly body is unaffected | **Reintentar** |
| First import fails after its retries | «No pudimos traer tus videos» block; videos already saved stay | Wait for the next day, or **Desconectar** then **Conectar TikTok** to try now |
| Daily refresh fails after its retries | «No pudimos actualizar tus videos» block with the last success date; previous data intact | Nothing; it retries the next day |
| Access ended | «Reconecta TikTok» block; weekly view intact | **Reconectar TikTok** |

Leaving TikTok's screen midway leaves the store as it was. A second **Conectar TikTok** while one is in progress in another tab: the last one to come back wins; both end in a single connection.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Any account of the store (there are no roles) | The connection block, the TikTok display name, the last update | Connect, reconnect, disconnect | See or copy TikTok's access; edit or delete imported publications (no screen) |
| Buyer | Nothing of this | — | — |
| AI assistants | Nothing of this | — | — |

- The access TikTok grants is never shown or sent to the browser or the phone. Risk it closes: anyone reading the panel's page could read the store's TikTok videos list outside Yoyos.
- Yoyos asks TikTok only for the basic profile and the videos list, the minimum to import. No publishing or comment permission.
- A connection belongs to the store, not to the account that made it; the account that connected it is recorded but not shown.

## Information that is kept

- Per store: which TikTok account is connected (TikTok's account identifier and its display name as shown at the last connection), the access TikTok granted, the connection state, whether a first import completed, when the last import succeeded and whether the last attempt failed. Disconnecting deletes the access; no history of connections is kept.
- Per imported video: the publication with the fields of the rules table plus TikTok's video identifier. Title, caption, cover, likes, comments and link are not kept.
- What is copied versus current: start, duration and format are copied at first import and stay fixed; views and shares are the latest TikTok returned; the display name refreshes on each connection.
- The result of returning from TikTok is not kept: it is shown once and dropped.
- Nothing is kept on the phone.
- There are no stores with publications today, so nothing earlier is converted.

## Vocabulary

- connection to TikTok: the store's access to read one TikTok account's videos; shown as «TikTok conectado». Actions «Conectar TikTok», «Reconectar TikTok», «Desconectar».
- import: Yoyos bringing the videos of the connected account; shown to the seller as «Trayendo tus videos de TikTok» and «Actualizado …», never as «sincronizar» or «importar».
- «Reconecta TikTok»: the title of the reconnect state, the name the task fixed.

## Closed decisions

Only the founder's decisions of 04/12/2026 (Todoist 6j6V98p2QMX4wcq3). Choices made while defining are in [Decided unless objected](#decided-unless-objected); the review gate's answers are in [Questions decided by the review gate](#questions-decided-by-the-review-gate).

| Decision | Why |
| --- | --- |
| Publications arrive only through the TikTok import; no manual recording | Founder decision 04/12/2026: manual entry was not kept up. |
| Only TikTok videos; no lives, stories or other networks; zero Meta API calls | Founder decision: what the API does not give does not exist in v1; Instagram is the next phase. |
| Only TikTok's official API (Login Kit, videos list); no scraping or third-party APIs | Founder decision. |
| Saves stay empty | Founder decision: the API does not expose them; they are never invented or typed. |
| History imported on connecting, then a daily refresh; «Reconecta TikTok» when the access ends; capped retries that never fail silently; **Conectar TikTok** in the empty state | Founder's task scope, 04/12/2026. |

## Acceptance criteria

Dates refer to 2026 and America/Lima; weeks run Monday to Monday and only completed weeks are shown.

1. A store with no publications and no connection opens **Publicaciones en redes** and sees «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok** and no connection block.
2. On Wednesday 02/12 at 10:30 the owner connects the TikTok account «Kira Store», which has 47 videos, the first from 03/03/2025. She returns to the success result naming «Kira Store» and the block «Trayendo tus videos de TikTok». Reloading at 10:42, after the import ended, the store has 47 TikTok Video publications with their publication times to the second, lengths in seconds, views and shares and no saves, and the block reads «TikTok conectado» with «Kira Store · Actualizado hoy, 10:42».
3. The store linked WhatsApp before Monday 02/11, so «Semana del 23 nov» is shown. One of those videos, the only one with views that week, was published Tuesday 24/11 at 21:15 and counts in «Semana del 23 nov» with 4 600 views. TikTok reports 5 200 views on Thursday 03/12; after the 06:00 refresh on Friday 04/12, the weekly view shows 5 200 views for «Semana del 23 nov» (at most one minute later, once the weekly cache expires), with still 47 publications.
4. A 15-second video is stored with a duration of 15 seconds; a TikTok live never appears.
5. With the same store (WhatsApp linked before 02/11), the owner uploads a new video on Thursday 03/12; after the Friday 04/12 06:00 refresh the store has 48 publications. That video counts in «Semana del 30 nov», which appears on the screen from Monday 07/12.
6. On Saturday 05/12 the 06:00 refresh and its 3 retries all find TikTok down (4 failed attempts): the publications keep their numbers, and the block shows «No pudimos actualizar tus videos» with «Kira Store · Última actualización: 4 dic 2026, 06:10. Lo intentaremos otra vez mañana.»
7. The owner removes Yoyos from her TikTok settings; at the next refresh the block shows «Reconecta TikTok», the weekly view still shows the 48 publications, and **Reconectar TikTok** followed by TikTok's screen shows the block «Trayendo tus videos de TikTok» until that import ends, then ends with 48 publications plus any new ones, none duplicated.
8. The owner unticks the videos permission on TikTok's screen: she comes back to the warning «Para traer tus videos, Yoyos necesita permiso para verlos…» and the store stays not connected.
9. The owner cancels on TikTok's screen: «No se conectó TikTok…» and nothing changes. Reloading the page does not show the message again.
10. A store whose TikTok account has no role while the app is in development mode taps **Conectar TikTok**: TikTok refuses; she returns through the cancelled result or, from TikTok's error page, with the back button to the panel, where nothing changed and **Conectar TikTok** is enabled.
11. The owner taps **Desconectar**, then **Desconectar TikTok**: the block reads «TikTok no conectado…», the 48 publications remain, and no refresh runs the next day.
12. After disconnecting, she connects the same account again: the store still has 48 publications plus only the videos published meanwhile.
13. Finishing the connection gets no answer from TikTok: the destructive result «No pudimos terminar de conectar TikTok…» appears above a block that shows the real state; repeating, if the block still offers **Conectar TikTok**, ends with one connection and no duplicated videos.
14. The first import saves 20 videos and then fails its 4 attempts: the 20 videos show in the weekly view, the block shows «No pudimos traer tus videos»; the next day's run adds the remaining 27 without duplicates and the block turns to «TikTok conectado».
15. Right after the first import, a store that linked WhatsApp on Wednesday 02/12 sees the block «TikTok conectado · Actualizado hoy» above «Aún no hay suficientes datos…».
16. Another store never sees Kira Store's connection or publications, and the mobile app shows nothing new.

## Decided unless objected

Choices made by the agent while defining, open to the founder's objection in the pull request:

- The connection block lives on **Publicaciones en redes** (web), not on a new settings page; the mobile app shows nothing.
- Any account of the store can connect, reconnect and disconnect; the connection belongs to the store (Yoyos has no roles; same rule as AI assistants).
- A TikTok video is recognized by TikTok's video identifier, so refreshes and reconnects never duplicate.
- Reconnecting with a different TikTok account replaces the connection; the previous account's publications stay, and the success message names the new account.
- The same TikTok account can be connected by two stores; it is not checked.
- Duration of a TikTok video in whole seconds (1 s to 24 h); a live keeps minutes (1 min to 24 h). No screen shows it yet.
- The imported start is kept to the second as TikTok gives it.
- Start, duration and format are taken at first import; only views and shares are refreshed.
- Refresh once a day from 06:00 Lima; a failure retries 3 times within an hour (4 attempts), then waits for the next day; previous numbers are never zeroed. Initial values, adjustable.
- No **Actualizar ahora** button, and the block does not refresh by itself: the owner reloads, as the block's text says.
- No notice outside the panel (push, email) when the access ends.
- What a partial first import saved stays, and the next run completes it.
- When the first import fails, the owner waits for the next day or disconnects and connects again; no new button.
- The weekly view's Publicaciones footnote becomes «Publicaciones: tus videos de TikTok.»
- The TikTok display name is shown; the username needs another TikTok permission and is not requested.
- A photo post is recorded as Foto only if the API distinguishes it; otherwise every item is Video. The pull request reports what the API returned.

## Questions decided by the review gate

To be confirmed by the founder in the pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| What happens to imported publications on disconnect, or when a video is deleted or made private on TikTok? | They stay with their last known views and shares and stop updating. | Product and UX reviewers | Weeks already analyzed do not change after the fact; the chats and sales of those weeks did happen; a mistaken disconnect does not empty the screen. | Removing them, which rewrites past weeks and empties the screen on a mistaken disconnect. |
| How many TikTok accounts can a store connect? | One. | Product and UX reviewers | The usual store has one account; one block and one state, no account picker. | Several accounts, with a block and states each and the weekly view adding them up, for a rare case. |
| What does a store see while the TikTok app is in development mode? | **Conectar TikTok** is shown to every store with no flag or gate; a refused account returns through the cancelled path or TikTok's error page with nothing changed. | Coordinator, agreed by the product and UX reviewers | The portal and App Review are the founder's; a gate would be a mechanism to undo once TikTok approves. | Hiding the action until approval, which needs a flag and a second release step. |

## Notes for the documentation step

- On promotion, `docs/social-publications.md` updates together: the duration rule (seconds for a TikTok video), the start to the second for imported videos, the footnote reason, the «Only recorded publications count» limitation, the out-of-scope item «importing metrics from the networks», and the `publicationWeeks.noPublications` text in es and pt.
