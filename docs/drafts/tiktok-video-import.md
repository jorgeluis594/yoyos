# TikTok video import: product definition

**Status:** draft with open questions. Extends [Social publications](../social-publications.md): the record (server side only) and the read-only weekly view **Publicaciones en redes** exist in the seller panel; the manual recording screens were retired, so today no surface records publications and every store shows the empty state. Todoist task 6j6V98p2QMX4wcq3 «Publicaciones v1: importar los videos de TikTok por API», 04/12/2026. The technical design goes in `docs/drafts/tiktok-video-import-technical.md`.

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
- On connecting, every video the account has published is imported; afterwards Yoyos refreshes once a day: new videos are added and the views and shares of every imported video still on TikTok are updated.
- Each TikTok video becomes one publication: network TikTok, format Video, start = when TikTok says it was published, duration of the video, views and shares as TikTok reports them. Saves stay empty.
- The connection shows one of three states (not connected, connected, reconnect) and, when connected, when the videos were last updated.
- The weekly view's empty state carries the **Conectar TikTok** action.
- Meeting point with the redesigned publications screen and with other networks: each imported publication is an ordinary publication of the store, recognized by its TikTok video so it is never imported twice; a future network adds its own connection next to TikTok's on the same screen.

## Out of this version

| Item | Trigger |
| --- | --- |
| Recording publications by hand, and TikTok lives and stories | Closed: they do not exist in v1 (the API does not offer them). |
| Instagram, Facebook and WhatsApp import (no Meta API call at all) | The founder starts the Instagram phase. |
| Saves of a video | TikTok exposing them through the official API. They are never typed or estimated. |
| Likes, comments, title, caption, cover image, link to the video | The founder asks for a per-publication screen or a cover grid. |
| Products shown in a video | The redesigned publications screen. |
| Several TikTok accounts per store | A store asks for it (see question 2). |
| A **Actualizar ahora** button | Sellers asking for fresher numbers than daily; the weekly view only shows completed weeks, so a daily update is enough. |
| Connecting from the mobile app | The weekly view or publications reaching mobile. |
| Notice outside the panel (push, email) when the connection ends | Stores missing the reconnect message in practice. Real risk: a store that does not open the panel stops importing without knowing; the days are not lost, because the next import after reconnecting brings every video, but its views stay frozen meanwhile. |

## Flow

1. The owner opens **Publicaciones en redes**. With nothing imported and no connection she sees the empty state with **Conectar TikTok**.
2. She taps **Conectar TikTok**. The browser goes to TikTok's own screen, where she signs in if needed and allows Yoyos to read her basic profile and her videos.
3. TikTok returns her to **Publicaciones en redes**. The connection reads «Conectado a TikTok como Kira Store» and «Trayendo tus videos de TikTok. Puede tardar unos minutos.»
4. Yoyos imports every published video of the account. When done, the connection reads «Actualizado hoy, 10:42» and the weekly view shows the weeks with publications and views (subject to its own rules: completed weeks only, from the WhatsApp link on).
5. Every day Yoyos brings new videos and updates views and shares. The owner does nothing.

Alternative paths:

- She taps **Cancelar** on TikTok's screen or closes it: back in the panel, nothing changes, «No se conectó TikTok. Puedes intentarlo cuando quieras.»
- She unticks the permission to see her videos on TikTok's screen: no connection is saved, «Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos.»
- She removes Yoyos from her TikTok account settings, or TikTok ends the access: on the next update the connection turns to «Reconecta TikTok»; she taps **Reconectar TikTok** and goes through steps 2 to 4; already imported videos stay and are not duplicated.
- She abandons TikTok's screen and comes back an hour later through the browser's back button: the request is no longer valid, «El enlace para conectar TikTok venció. Inténtalo otra vez.»

## Screens

**Publicaciones en redes** (Seller panel → Publicaciones en redes). The existing weekly view gains a connection block under the subtitle, present in every state of the view except the empty state, which carries the action itself. The weekly view's own states, chart, table and footnote do not change except where stated here.

- Connection block, by connection state:
  - Not connected (with imported publications from before): «TikTok no está conectado. Tus videos ya importados se mantienen, pero no se agregan nuevos ni se actualizan sus vistas.» with **Conectar TikTok**.
  - Connected, first import not finished: «Conectado a TikTok como Kira Store» and «Trayendo tus videos de TikTok. Puede tardar unos minutos.», with **Desconectar**.
  - Connected, first import failed after its retries: «Conectado a TikTok como Kira Store» and «Todavía no pudimos traer tus videos. Lo intentaremos otra vez mañana.», with **Desconectar**.
  - Connected, updated: «Conectado a TikTok como Kira Store · Actualizado hoy, 06:10» (or «Actualizado el 02/12/2026, 06:10» when it is not today), with **Desconectar**.
  - Connected, the last daily update failed after its retries: same line, keeping the date of the last successful update, plus «No pudimos actualizar tus videos. Lo intentaremos otra vez mañana.»
  - Reconnect: «Reconecta TikTok» as the title and «Tu cuenta de TikTok se desconectó de Yoyos. Tus videos ya importados se mantienen; reconéctala para traer los nuevos y actualizar sus vistas.» with **Reconectar TikTok** as the main action and **Desconectar** as secondary.
- «Kira Store» is the TikTok display name of the account; dates and times in America/Lima.
- Empty state (no publication imported): replaces today's sentence with «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» and **Conectar TikTok** as the main action. Once connected and while the first import runs, the empty state shows the connection block in place of the action; if the account has no videos, «Conectaste TikTok, pero tu cuenta todavía no tiene videos publicados. Aparecerán aquí al día siguiente de publicarlos.»
- **Desconectar** asks «¿Desconectar TikTok?» with «Yoyos dejará de traer tus videos nuevos y de actualizar sus vistas. Los videos ya importados se mantienen.» and the actions **Desconectar TikTok** and **Mantener conectado**. The message is plain text, no list.
- While **Conectar TikTok** or **Desconectar TikTok** is in progress, the button shows progress and cannot be pressed twice.
- The footnote line for Publicaciones changes to «Publicaciones: tus videos de TikTok.», since TikTok videos are the only way publications arrive.
- Texts in `es` and `pt` like the rest of the screen.

## Rules

| Aspect | Behavior |
| --- | --- |
| What is imported | Every video the connected account has published on TikTok and TikTok lists through its official API, from the first one. Lives and stories are not listed by the API and never appear. If the API marks an item as a photo post, it is recorded with format Foto; otherwise every item is Video (to be confirmed in implementation). |
| Fields of an imported publication | Network TikTok; format Video; start = the instant TikTok reports as publication time, shown in America/Lima; duration = the video's length in whole seconds as TikTok reports it; views and shares = TikTok's counts at the last update; saves empty; no products shown. |
| Duration of a video | Changes the current rule «duration only for a live». A live keeps its duration in minutes, 1 minute to 24 hours, as before. A TikTok video carries its length in whole seconds, from 1 second to 24 hours; a video TikTok reports without length, or with 0, has no duration. Reason: a 15-second video would read 0 minutes. No screen shows the duration today; it is kept for the analysis that will use it. |
| Never twice | A TikTok video is recognized by TikTok's own identifier of the video. Importing it again (daily refresh, reconnecting, a repeated import after a failure) updates the existing publication, never creates another. Two different videos published in the same minute are two publications. |
| What a refresh updates | Views and shares only, replaced by TikTok's current numbers. Start, duration and format are taken once, when the video is first imported. A number TikTok does not return in a refresh keeps the last known value; a returned 0 is stored as 0. |
| Views and weeks | Unchanged rule of the weekly view: all views of a video count in the week it was published, even those it gains later. |
| Daily refresh | Once a day, starting 06:00 America/Lima (initial value, adjustable). It runs for every store in the Connected state; stores in Reconnect or Not connected are skipped. |
| Retries | A TikTok failure that is not an ended access (TikTok down, limit of calls, no response) is retried up to 3 times within the next hour (initial values, adjustable). After the last failure the update waits for the next day's run and the block says it could not update. Nothing imported before is removed or zeroed because of a failed update. |
| Ended access | TikTok rejecting the access as expired, revoked or missing the videos permission turns the connection to Reconnect. Yoyos stops calling TikTok for that store until it reconnects. The rest of the panel and the weekly view keep working with what was imported. |
| One account per store | A store has at most one TikTok connection. While connected, **Conectar TikTok** is not offered. Reconnecting with a different TikTok account replaces the connection: the previous account's publications stay and stop updating, the new account's videos are added. |
| Same TikTok account in two stores | Allowed and not checked; each store imports its own copy under company isolation. |
| A video deleted or made private on TikTok | See question 1. Recommended: the publication stays with its last known views and shares, and is no longer updated. |
| Disconnecting | Stops imports and refreshes, and Yoyos discards its access to TikTok. What happens to imported publications: see question 1 (recommended: they stay). Connecting again later does not duplicate the videos already imported. |

## States

Connection of a store to TikTok:

| State | Meaning | What triggers it | What can be done | What the seller sees |
| --- | --- | --- | --- | --- |
| Not connected | Yoyos has no access to a TikTok account of the store | Never connected; **Desconectar TikTok**; TikTok's screen cancelled | **Conectar TikTok** | Empty state with **Conectar TikTok**, or the not-connected block when publications exist |
| Connected | Yoyos can read the account's videos | TikTok returns a granted access with the videos permission | Daily refresh runs; **Desconectar** | «Conectado a TikTok como …» with the first-import, updated or could-not-update line |
| Reconnect | The access ended on TikTok's side; imports are stopped | TikTok rejects the access (expired, revoked, permission removed) | **Reconectar TikTok**, **Desconectar** | «Reconecta TikTok» block |

Transitions: Not connected → Connected (connect); Connected → Reconnect (access rejected); Reconnect → Connected (reconnect); Connected or Reconnect → Not connected (disconnect). None is final. «First import running», «updated at» and «could not update» are presentation of Connected (when the last import succeeded or failed), not states.

Existing stores start Not connected; no publication exists yet, so nothing earlier needs conversion.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Connect: success | Back on the screen, «Conectaste TikTok. Estamos trayendo tus videos.» and the first-import line | Wait; nothing else |
| Connect: cancelled or denied on TikTok | «No se conectó TikTok. Puedes intentarlo cuando quieras.» Nothing saved | **Conectar TikTok** |
| Connect: videos permission unticked | «Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos.» Nothing saved | **Conectar TikTok** |
| Connect: request expired (more than 10 minutes on TikTok's screen, initial value) or opened in another session | «El enlace para conectar TikTok venció. Inténtalo otra vez.» Nothing saved | **Conectar TikTok** |
| Connect: TikTok or Yoyos did not answer when finishing the connection | «No pudimos terminar de conectar TikTok. Inténtalo otra vez.» The screen shows the real state after reloading, which may already be connected | **Conectar TikTok** if still not connected; repeating never creates a second connection or duplicates videos |
| Connect: the button press does not reach Yoyos (no connection) | «No pudimos abrir TikTok. Revisa tu conexión e inténtalo otra vez.» | **Conectar TikTok** |
| Disconnect: success | Block turns to not connected (or the empty state), «Desconectaste TikTok.» announced | **Conectar TikTok** |
| Disconnect: already disconnected in another tab | Same as success | — |
| Disconnect: failed or no answer | «No pudimos desconectar TikTok. Inténtalo otra vez.» next to the block; the block reloads and shows the real state | **Desconectar** again |
| First import or daily refresh fails after retries | The could-not-update line; previous data intact | Nothing; it retries the next day |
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

- Per store: which TikTok account is connected (TikTok's account identifier and its display name as shown at the last connection), the access TikTok granted, the connection state, and when the last import succeeded and whether the last attempt failed. Disconnecting deletes the access; no history of connections is kept.
- Per imported video: the publication with the fields of the rules table plus TikTok's video identifier. Title, caption, cover, likes, comments and link are not kept.
- What is copied versus current: start, duration and format are copied at first import and stay fixed; views and shares are the latest TikTok returned; the display name refreshes on each connection.
- Nothing is kept on the phone.
- There are no stores with publications today, so nothing earlier is converted.

## Vocabulary

- connection to TikTok: the store's access to read one TikTok account's videos; shown as «Conectado a TikTok como …». Actions «Conectar TikTok», «Reconectar TikTok», «Desconectar».
- import: Yoyos bringing the videos of the connected account; shown to the seller as «Trayendo tus videos de TikTok» and «Actualizado …», never as «sincronizar» or «importar».
- «Reconecta TikTok»: the title of the reconnect state, the name the task fixed.

## Closed decisions

| Decision | Why |
| --- | --- |
| Publications arrive only through the TikTok import; no manual recording | Founder decision 04/12/2026: manual entry was not kept up. |
| Only TikTok videos; no lives, stories or other networks; zero Meta API calls | Founder decision: what the API does not give does not exist in v1; Instagram is the next phase. |
| Only TikTok's official API (Login Kit, videos list); no scraping or third-party APIs | Founder decision. |
| Saves stay empty | The API does not expose them; they are never invented or typed. |
| The connection lives on **Publicaciones en redes**, web only | The screen the import feeds; no new settings page. Mobile has no publications. |
| Any account of the store connects and disconnects | Yoyos has no roles; same rule as AI assistants. |
| A TikTok video is recognized by TikTok's video identifier | Refreshes and reconnects never duplicate. |
| Video duration in seconds; live duration unchanged | Minutes would erase short videos. |
| Daily refresh; no manual update button | The weekly view shows completed weeks only. |

## Acceptance criteria

1. A store with no publications opens **Publicaciones en redes** and sees «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok**.
2. The owner connects the TikTok account «Kira Store», which has 47 videos, the first from 03/03/2025; after the first import the store has 47 TikTok Video publications with their publication times, lengths in seconds, views and shares, no saves, and the block reads «Conectado a TikTok como Kira Store · Actualizado hoy, 10:42».
3. A video published 30/11/2026 at 21:15 Lima with 4 600 views counts in «Semana del 24 nov»; the next day TikTok reports 5 200 views and, after the 06:00 refresh, the same week shows 5 200, with still 47 publications.
4. A 15-second video is stored with a duration of 15 seconds; a TikTok live never appears.
5. The owner uploads a new video on 03/12/2026; after the 04/12 06:00 refresh the store has 48 publications.
6. The daily refresh finds TikTok down three times in a row: the publications keep their numbers, and the block shows «Actualizado el 03/12/2026, 06:10» with «No pudimos actualizar tus videos. Lo intentaremos otra vez mañana.»
7. The owner removes Yoyos from her TikTok settings; at the next refresh the block shows «Reconecta TikTok», the weekly view still shows the 48 publications, and **Reconectar TikTok** followed by TikTok's screen ends with 48 publications plus any new ones, none duplicated.
8. The owner unticks the videos permission on TikTok's screen: she comes back to «Para traer tus videos, Yoyos necesita permiso para verlos…» and the store stays not connected.
9. The owner cancels on TikTok's screen: «No se conectó TikTok…» and nothing changes.
10. The owner taps **Desconectar**, then **Desconectar TikTok**: the block reads «TikTok no está conectado…», the 48 publications remain (if question 1 is answered as recommended), and no refresh runs the next day.
11. After disconnecting, she connects the same account again: the store still has 48 publications plus only the videos published meanwhile.
12. Finishing the connection gets no answer from TikTok: «No pudimos terminar de conectar TikTok. Inténtalo otra vez.»; repeating ends with one connection and no duplicated videos.
13. Another store never sees Kira Store's connection or publications, and the mobile app shows nothing new.

## Open items and questions

Questions (answer with the option number):

1. What happens to imported publications when the owner disconnects TikTok, or when a video is deleted or made private on TikTok?
   (1) They stay, with their last known views and shares, and stop updating. Recommended: the weeks already analyzed do not change after the fact, and the chats and sales of that week did happen; reconnecting does not duplicate them.
   (2) They are removed. The weekly view shows only what is on TikTok now; past weeks lose publications and views, and disconnecting by mistake empties the screen until the next import.

2. How many TikTok accounts can a store connect?
   (1) One. Recommended: the usual store has one account; one connection block, one state, no account picker.
   (2) Several. Each account gets its own block and states, and the weekly view adds them up; more screens and failure cases for a rare case.

Decided unless objected:
- The connection block lives on **Publicaciones en redes** (web), not on a new settings page; the mobile app shows nothing.
- Any account of the store can connect, reconnect and disconnect; the connection belongs to the store.
- Reconnecting with a different TikTok account replaces the connection; the previous account's publications stay.
- The same TikTok account can be connected by two stores; it is not checked.
- Duration of a TikTok video is stored in whole seconds (1 s to 24 h); a live keeps minutes (1 min to 24 h). No screen shows it yet.
- Start, duration and format are taken at first import; only views and shares are refreshed.
- Refresh once a day from 06:00 Lima; a failed update retries 3 times within an hour, then waits for the next day; previous numbers are never zeroed. Initial values, adjustable.
- No **Actualizar ahora** button and no notice outside the panel when the access ends.
- The weekly view's Publicaciones footnote becomes «Publicaciones: tus videos de TikTok.»
- The TikTok display name is shown («Conectado a TikTok como Kira Store»); the username needs another TikTok permission and is not requested.
- A photo post, if the API distinguishes it, is recorded as Foto; otherwise every item is Video.
