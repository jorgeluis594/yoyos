# TikTok video import: technical design

**Status:** design closed, pending implementation. Approved by the architecture review gate in round 2 (04/12/2026); see [Questions decided by the review gate](#17-questions-decided-by-the-review-gate). Based on `docs/drafts/tiktok-video-import.md`. Base: `jorgeluis594/publicaciones-v1-importar-los-videos-de` at `523011ca`.

## 1. Technical goal

A store connects one TikTok account from **Publicaciones en redes** through TikTok Login Kit for Web (OAuth 2.0 authorization code). Core keeps the account's access sealed per company, imports every public video of the account as a `SocialPublication` (`channel = "tiktok"`, `contentType = "video"`) in a background job after connecting, and refreshes the access and the views and shares once a day from the worker. A rejected access turns the connection to Reconnect; transient failures retry with a cap and end in a recorded, visible failure. The access never leaves core.

```text
browser ──POST intent=connect──▶ web action ──302──▶ TikTok authorize screen
browser ◀──302 /<locale>/social-publications?connection=…── GET /tiktok/callback (outside the private layouts) ◀──302 code,state── TikTok
                                     │ exchange code, read profile (HTTP, no transaction open)
                                     │ upsert SocialAccountConnection (sealed access), commit
                                     └─ publish social_account_import_requested {companyId, connectionId}
worker cron 06:00 Lima ── list connected accounts (SECURITY DEFINER) ── publish social_account_import_requested per connection
worker handler import-social-account-videos (ordered per company):
  refresh access if near expiry ─▶ POST /v2/video/list/ page by page (20, paced per process) ─▶ upsert page in its own tenant transaction
  last page ─▶ mark import succeeded | access rejected ─▶ Reconnect | 4th failed attempt ─▶ dead letter marks import failed
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Owning feature | `social-publications`. The connection exists only to feed publications and its block lives on the publications screen; a separate feature would only forward calls. |
| Naming | The network is named by its role in the core: port `SocialNetwork`, table `SocialAccountConnection`, events and log fields `social_account_*`. `tiktok` appears only as the identifying value `channel = "tiktok"`, in the adapter folder `infrastructure/tiktok/`, its own environment variables, composition and user-facing text. |
| Callback path | `GET /tiktok/callback`, the only path that carries the party's name: TikTok accepts only registered redirect URIs and the founder registered exactly `https://app.yoyos.lat/tiktok/callback`. The route file is named by role (`app/routes/social-account-callback.ts`) and calls the general use case. It is registered **outside both private layouts**, next to the other top-level routes (`route("tiktok/callback", "routes/social-account-callback.ts", { id: "social-account-callback" })`): `app/private-access.ts` redirects every private path without a locale segment to `/<locale>/…` (`companyPath`), so inside a private layout the exact registered path would never be served. The loader resolves the session itself and mirrors every outcome of the middleware: `resolveCurrentAccess` answering `UNAUTHENTICATED` → redirect to `/login`; `AUTH_SERVICE_UNAVAILABLE` or `PERSISTENCE_UNAVAILABLE` → 503, other failures → 500; `requireCompany` failing → redirect to `/check-email` (`EMAIL_VERIFICATION_REQUIRED`) or `/register`; then `bindCompanyToRequest(companyId)` so the request log carries the company, and the work runs in `withTenantIsolation`. In every non-success outcome nothing is stored. It never redirects to a localized copy of itself. |
| Redirect URI per environment | `TIKTOK_REDIRECT_URI`, default `https://app.yoyos.lat/tiktok/callback`. The authorize request and the token exchange both send it, unchanged. Tests and E2E set it to the fake server flow (§15). Local development with a real TikTok account keeps the production URI and the developer replays the callback query on `localhost` (§14, manual checks). |
| Credential storage | The repository's pattern for a per-company third-party credential: sealed with AES-256-GCM (`sealToken`/`openToken`, today in `features/invoicing/infrastructure/token-seal.ts`) in a `BYTEA` column never selected by the screen read. The seal moves unchanged to `src/shared/infrastructure/token-seal.ts` because two features now use it. |
| Seal key | `SOCIAL_ACCOUNT_TOKEN_KEY` (base64 of 32 bytes), separate from `INVOICING_TOKEN_KEY`, so leaking or rotating one does not expose the other. Missing or wrong length: connecting answers «No pudimos abrir TikTok», imports fail retryably and log `TOKEN_KEY_MISSING`. |
| Connect request state | A sealed, `HttpOnly`, `SameSite=Lax`, `Path=/` cookie `social_connect_request` (`Secure` outside development) holding `{ state, companyId, userId, locale, expiresAt }`, sealed with the same key. `Path=/` is required: the action that sets it answers on `/<locale>/social-publications` and the callback is `/tiktok/callback`, so the default path would not cover the callback. `locale` is the locale segment the owner started from (`es-PE`, `pt-BR`…), so the callback returns her to `/<locale>/social-publications` in her language; when the cookie is missing or unreadable the callback falls back to `companyPath` of the company's country. Not persisted: a pending request is ephemeral (guide 7.6). Lifetime `SOCIAL_CONNECT_REQUEST_SECONDS` = 600 (initial value, adjustable). The callback always clears it (same `Path=/`). |
| PKCE | Not used: TikTok documents `code_verifier` only for mobile and desktop apps; the web flow authenticates with `client_secret` server side and `state`. |
| Scopes | `user.info.basic,video.list`. Authority for «permission granted» is the `scope` field of the token response, not the redirect's `scopes` parameter. |
| One connection per store | Unique `(companyId, channel)`. Connecting replaces the row with a new `id` in one `INSERT … ON CONFLICT DO UPDATE`, so a stale job of the previous grant finds nothing and does nothing. |
| Disconnect | Deletes the row (no history). No revoke call: the stored access token is usually already expired by the time of a disconnect (it is refreshed once a day and lives 2–24 h), so a revoke would mostly fail; deleting the sealed access is what «Yoyos discards its access» means. The only revoke is on the callback's permission-missing path, where the token is fresh (best effort, 5 s, accepted on that rare path). |
| Background import | One event `social_account_import_requested { companyId, connectionId }`, published after connecting and by the daily job; one handler `import-social-account-videos` in the worker. |
| Retries | Handler policy: 3 retries, 1 200 s apart, no backoff (4 attempts within one hour), `expireInSeconds` 900, heartbeat 30 s, concurrency 2 per worker process (both loops share the process's call pacing, below). Ordering key = `companyId`, so one import per store runs at a time; dead letter `record-social-account-import-failure` (3 retries, 30 s) marks the failed import on the connection. Initial values, adjustable through `SOCIAL_IMPORT_RETRIES` and `SOCIAL_IMPORT_RETRY_DELAY_SECONDS`. |
| Daily run | Scheduled job `request-social-account-imports`, cron `SOCIAL_IMPORT_CRON` = `0 6 * * *`, `America/Lima` (initial value, adjustable), default scheduled-job policy (3 retries, 300 s). It only publishes one event per connected account that has not imported successfully since the start of the current day in America/Lima (`lastImportSucceededAt IS NULL OR < today 00:00 Lima`), each inside `withTenantIsolation(companyId)` (the publisher refuses a payload whose `companyId` differs from the current company context); the import runs in the handler. Because of that filter, a retry of the daily job (300 s later) publishes again only for stores that have not finished today, never for those already imported. `SOCIAL_IMPORT_CRON` must fire once a day; a store that connected earlier the same day is refreshed the next day (its first import is that day's update). Separately, a handler whose connection's `lastImportSucceededAt` is at or after the event's `occurredAt` completes without calling TikTok: that covers two events queued for one store (a connect and the daily run, or a retry's event waiting behind the original one under the ordering key). No state is kept between job attempts. |
| Scheduled token refresh | Done by the daily run: each import first refreshes the access when it expires within 10 minutes. TikTok's documentation gives 2 h for the access token in text and 24 h in its examples, so a run 24 h after the previous one practically always refreshes, and each refresh returns a new refresh token that replaces the old one. Assumption (not stated by TikTok): a rotated refresh token gets a fresh lifetime; the text only says it is valid «180 days after the initial issuance». If it does not, the store falls to «Reconecta TikTok» when it expires, which the product covers; the observed `refresh_expires_in` after a refresh is a manual check. No separate refresh job: it would be a second writer of the same rotating token. |
| What each run reads | The whole public video list, newest first, 20 per page (`max_count` 20, `cursor` in ms, `fields=id,create_time,duration,view_count,share_count` and nothing else), so every run adds new videos and updates the counts of all listed ones. Every attempt starts from the first page; upserts make it idempotent. |
| Call rate | Every TikTok API call of a process (token, user info, video list, revoke) goes through one in-process pacer in the adapter: at most one call starts every `TIKTOK_MIN_CALL_INTERVAL_MS` = 250 ms (initial value, adjustable), so a process makes at most 240 calls per minute whatever its concurrency. Replicas multiply it: the bound for the app is 240 × worker replicas (+ the web process's connects, a handful per day). Production runs one worker replica; up to two stay under TikTok's 600 per minute; a third replica requires raising the interval to `60 000 × replicas ÷ 550` ms. No distributed limiter: today a handful of accounts are connected and one replica runs. |
| 429 inside the page loop | The loop does not fail the attempt on the first 429. The adapter answers `SOCIAL_NETWORK_RATE_LIMITED` with a wait (`Retry-After` when present, otherwise 60 s, the length of TikTok's sliding window; TikTok does not document the header, so 60 s is the operative value), capped at 120 s, and pushes the pacer's next slot to that moment (never more than 120 s ahead), so the process's other loop pauses too. The use case waits and asks for the **same page** again, at most 2 times per attempt; a third 429 in the same attempt, or a wait longer than the time left before the attempt deadline, fails the attempt at once and retryably with `SOCIAL_NETWORK_RATE_LIMITED` and its log (pages already saved stay), so a wait never outlives the attempt into a silent pg-boss expiry. |
| Attempt deadline | The handler stops starting calls at 840 s (60 s under `expireInSeconds` 900) and fails the attempt retryably with `ATTEMPT_DEADLINE`, logged with `stage: "deadline"`, distinct from TikTok being down. At the 250 ms pacing and a typical 300–500 ms call, one attempt reads about 1 600 pages (≈ 33 000 videos); in the worst case of every call hitting the 10 s timeout it reads 84 pages (≈ 1 680 videos). An account larger than what one attempt reads never completes (every attempt restarts at page 1); stores have hundreds of videos, so this is a documented limit, not a mechanism. |
| Per-page transactions | Each page is written in its own short tenant transaction after its HTTP call. No transaction is open during an HTTP call. A failed run keeps the pages already saved (product rule «Partial first import»). |
| Photo posts | TikTok's video object has no field that tells a photo post from a video (verified, §15). Every imported item is `contentType = "video"`. |
| Duration storage | `SocialPublication.durationMinutes` becomes `durationSeconds` (`1..86 400`). A live keeps whole minutes (stored ×60); an imported video stores whole seconds. No production data exists, so the column changes in place. |
| External id | `SocialPublication.externalId VARCHAR(64) NULL`, unique `(companyId, channel, externalId)`. Manual rows keep `NULL` (PostgreSQL treats `NULL`s as distinct). |
| Counts out of range | A count above 999 999 999 or a missing count is treated as «not returned»: the stored value is kept (product rule). A missing, zero or above-24 h duration stores `NULL`. An item without id or with an invalid `create_time` is skipped and logged; the run continues. |
| Zero Meta calls | No adapter, environment variable or route for any Meta API is added. |
| Mobile | No change. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `SocialPublication`, `SocialPublicationProduct` | `apps/core/prisma/schema.prisma`, migration `20261201194054_add_social_publications` | Exist with forced RLS; `durationMinutes INTEGER CHECK 1..1440`; no external id. |
| Publication rules | `src/features/social-publications/domain/social-publication.ts`, `shared/social-publications.ts` | `SocialFormat` allows a duration only on a live (`durationMinutes`); typed start to the minute, no future. |
| Record use cases | `application/record-social-publication.ts`, `edit-…`, `delete-…`, `list-…`, `get-…` | Exist with no screen and no route. Kept. |
| Repository and row parser | `infrastructure/social-publication-repository.ts`, `social-publication-rows.ts` | Read and write `durationMinutes`. |
| Weekly view | `application/read-publication-weeks.ts`, `infrastructure/publication-weeks-read.ts`, `src/composition/publication-weeks.ts`, `presentation/publication-weeks-screen.tsx`, `app/routes/social-publications.tsx` | Loader streams `weeks`; state `no_publications` shows `publicationWeeks.noPublications`; footnote lines from `publicationWeeks.footnote.*` in `app/locales.ts`. No action. |
| Feature composition | `src/features/social-publications/composition.ts` | Exposes `socialPublications` and `weekReads`; `transaction` helper wraps `withinTransaction` with `PERSISTENCE_UNAVAILABLE`. |
| Token seal | `src/features/invoicing/infrastructure/token-seal.ts` | `sealToken`/`openToken`, AES-256-GCM, versioned layout; types `ProviderToken`, `SealedToken` in `invoicing/domain/fiscal-profile.ts`. Used by invoicing composition and receipt composition. |
| Event bus | `src/shared/events/application/contracts.ts`, `src/composition/event-handlers.ts`, `docs/event-bus.md` | pg-boss; `HandlerPolicy` with `orderingKey` + required `deadLetter`; `apply-chat-message` is the precedent. |
| Scheduled jobs | `src/composition/scheduled-jobs.ts`, `src/worker.ts` | Registered only by the worker; default policy 3 retries 300 s. |
| Cross-company listing | `public.list_companies_with_overdue_stock_deductions()` and siblings | `SECURITY DEFINER` functions read through `systemPrisma.$queryRaw`. |
| Private routes | `app/routes.ts`, `app/routes/private-layout.tsx` (`middleware` from `app/private-access`), `privateUserContext` | Panel routes exist localized and non-localized. |
| Fake provider pattern | `features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server.ts`, `tests/e2e/server-setup.ts` | E2E starts fakes and passes their URL by env; no outbound call in tests. |
| Environment | `apps/core/.env.example`, `compose.yaml` (web and worker read `env_file: ./apps/core/.env`), `compose.prod.yaml` (explicit `environment` with `:-` defaults), `apps/core/scripts/run-tests.sh` | No TikTok or social account variables. |
| TikTok | — | Nothing exists: no connection, adapter, route or job. |

## 4. Gaps this design closes

1. No place to keep a store's access to a social network account (§7.1).
2. No way to recognize an imported publication again (§7.2).
3. A video's duration in seconds cannot be stored (§6.2, §7.2).
4. No OAuth start, callback, disconnect or connection read (§5.1–§5.4).
5. No adapter for TikTok's OAuth, user info and video list (§12, T1).
6. No background import, daily run, access refresh or capped failure record (§5.5–§5.7, §9).
7. The weekly view has no connection block, no **Conectar TikTok** and the old empty-state and footnote texts (§12, T2).
8. No environment variables or fakes for the provider (§12, T1).

## 5. Use cases

All live in `src/features/social-publications/application/`. Errors are unions of `{ code; message }`; `PersistenceError` is the existing one.

```ts
type ConnectionAccess = Readonly<{ companyId: CompanyId; userId: string }>;
type SocialNetworkError = Readonly<{
  code: "SOCIAL_NETWORK_UNCONFIGURED" | "SOCIAL_NETWORK_UNAVAILABLE" | "SOCIAL_NETWORK_RATE_LIMITED" | "SOCIAL_NETWORK_INVALID_RESPONSE" | "ACCESS_REJECTED";
  message: string;
  providerErrorCode?: string; // opaque, for logs only
  reason?: AccessEndReason;    // only on ACCESS_REJECTED
  retryAfterSeconds?: number;  // only on SOCIAL_NETWORK_RATE_LIMITED
}>;
```

### 5.1 `startSocialAccountConnection`

- Input: `{ channel: SocialChannel; locale: string }` (`"tiktok"`, the only supported value; any other answers `CHANNEL_NOT_SUPPORTED`; `locale` is the request's locale segment, checked with `isLocale`).
- Access: `ConnectionAccess` from the private session.
- Deps:
  - `newState: () => string` (32 random bytes, base64url)
  - `clock: () => Date`
  - `requestSeconds: number`
  - `sealRequest: (request: ConnectRequest) => Result<string, TokenSealUnavailable>`
  - `authorizationUrl: (state: string) => Result<URL, SocialNetworkError>`
- Output: `{ redirectTo: URL; requestCookie: string }`.
- Errors: `CHANNEL_NOT_SUPPORTED`, `SOCIAL_NETWORK_UNCONFIGURED`, `TOKEN_SEAL_UNAVAILABLE`.
- Flow: 1) build `ConnectRequest { state, companyId, userId, locale, expiresAt = now + requestSeconds }`; 2) seal it; 3) build the authorize URL with `client_key`, `scope`, `response_type=code`, `redirect_uri`, `state`; 4) return both. No database access.

### 5.2 `completeSocialAccountConnection`

- Input: `{ requestCookie: string | null; state: string | null; code: string | null; error: string | null }` (the callback's query, validated by a non-strict Zod schema; unknown parameters are ignored).
- Access: `ConnectionAccess`.
- Deps:
  - `openRequest: (cookie: string) => Result<ConnectRequest, RequestUnreadable>`
  - `clock: () => Date`
  - `exchangeCode: (code: string) => Promise<Result<GrantedAccess, SocialNetworkError>>`
  - `readProfile: (accessToken: string) => Promise<Result<SocialAccountProfile, SocialNetworkError>>`
  - `sealAccess: (access: GrantedAccess) => Result<SealedAccess, TokenSealUnavailable>`
  - `newId: () => SocialAccountConnectionId`
  - `transaction` (the feature's existing helper)
  - `saveConnection: (connection: NewSocialAccountConnection) => Promise<Result<null, PersistenceError>>`
  - `requestImport: (payload: { companyId; connectionId }) => Promise<Result<void, EventBusError>>`
- Output: `SocialAccountConnected { connectionId; displayName }`. Whatever the outcome, the route also gets the return locale (from the opened request, or `null` when it could not be opened) to build the redirect.
- Errors (each maps to one result of the product's table): `CONNECT_REQUEST_EXPIRED` (cookie missing, unreadable, expired, `state` differs, or another company or user), `CONNECTION_CANCELLED` (`error` present, including `access_denied` and TikTok's «not eligible» answer for accounts without a role in development mode), `VIDEOS_PERMISSION_MISSING` (granted `scope` lacks `video.list`), `SOCIAL_NETWORK_UNAVAILABLE` / `SOCIAL_NETWORK_INVALID_RESPONSE` / `ACCESS_REJECTED` / `SOCIAL_NETWORK_UNCONFIGURED` (exchange or profile failed), `TOKEN_SEAL_UNAVAILABLE`, `PERSISTENCE_UNAVAILABLE`.
- Flow:
  1. Verify the request: open the cookie, compare `state` in constant time, check `expiresAt > now`, `companyId` and `userId` equal to access.
  2. If `error` is present → `CONNECTION_CANCELLED`. If `code` is missing → `CONNECT_REQUEST_EXPIRED`.
  3. Exchange the code (HTTP). If the granted scopes lack `video.list` → `VIDEOS_PERMISSION_MISSING`; nothing is stored and the just-granted access is revoked as a best effort (fresh token; 5 s; on the request path, accepted because the case is rare and the owner is already on a warning).
  4. Read the profile (`open_id`, `display_name`) with the new access token (HTTP).
  5. Seal the access; in one short transaction, `saveConnection` upserts the row for `(companyId, channel)` with a new id, status `connected`, `firstImportCompletedAt`, `lastImportSucceededAt` and `lastImportFailedAt` `NULL`, `connectedByUserId`, `connectedAt = now`.
  6. After commit, `requestImport`. A failed publication does not fail the connection: it is logged (`social_account_import_request_failed`) and the next daily run imports the account (it lists every connected row, first import completed or not).
  7. Return the connection id and display name.

### 5.3 `disconnectSocialAccount`

- Input: `{ channel: SocialChannel }`. Access: `ConnectionAccess`.
- Deps: `transaction`; `deleteConnection: (channel) => Promise<Result<SocialAccountConnectionId | null, PersistenceError>>`.
- Output: `{ disconnected: boolean }` (`false` when nothing was connected: answered as success, product rule «already disconnected in another tab»).
- Errors: `PERSISTENCE_UNAVAILABLE`.
- Flow: delete the row in one statement and return. No call to TikTok (§2 «Disconnect»), so the action answers as soon as the delete commits.

### 5.4 `readSocialAccountConnection`

- Input: `{ channel: SocialChannel }`. Access: `ConnectionAccess`.
- Deps: `findConnectionView: (channel) => Promise<Result<SocialAccountConnectionView | null, PersistenceError | InvalidStoredData>>` (never selects `access`).
- Output: `SocialConnectionState` (§6.1).
- Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.
- Flow: one read outside any cache; map the row to the state with the pure `connectionState(row)`.

### 5.5 `importSocialAccountVideos` (event handler)

- Input: event payload `{ companyId; connectionId }`, metadata `{ occurredAt }`; context `{ signal; attempt }`. Runs inside `withTenantIsolation(companyId)` (worker).
- Deps:
  - `clock`
  - `wait: (seconds: number, signal) => Promise<void>` (the 429 pause; a fake in tests)
  - `deadlineMs: number` (840 000)
  - `findConnectionForImport: (connectionId) => Promise<Result<ConnectionForImport | null, PersistenceError | InvalidStoredData>>`
  - `openAccess`, `sealAccess`
  - `refreshAccess: (refreshToken, signal) => Promise<Result<GrantedAccess, SocialNetworkError>>`
  - `saveRefreshedAccess: (connectionId, sealed) => Promise<Result<null, PersistenceError>>` (`UPDATE … WHERE id = $connectionId AND status = 'connected'`)
  - `listVideos: (accessToken, cursor: number | null, signal) => Promise<Result<VideoPage, SocialNetworkError>>`
  - `newId: () => SocialPublicationId`
  - `upsertImportedPublications: (rows: readonly ImportedPublication[]) => Promise<Result<{ inserted: number; updated: number }, PersistenceError>>`
  - `markImportSucceeded: (connectionId, at: Date) => Promise<Result<null, PersistenceError>>`
  - `markAccessEnded: (connectionId) => Promise<Result<null, PersistenceError>>`
- Output: `ImportSummary { pages; videos; inserted; updated; skipped }` or skipped.
- Errors returned to the bus: `retryable: true` for `ATTEMPT_DEADLINE`, `SOCIAL_NETWORK_UNAVAILABLE`, `SOCIAL_NETWORK_RATE_LIMITED` (third 429 of the attempt), `SOCIAL_NETWORK_INVALID_RESPONSE`, `SOCIAL_NETWORK_UNCONFIGURED`, `TOKEN_KEY_MISSING`, `PERSISTENCE_UNAVAILABLE`; nothing else fails the job.
- Flow:
  1. Load the connection by id. Missing (disconnected or replaced by a reconnect) or status `reconnect` → `ok`, logged as skipped. `lastImportSucceededAt ≥ occurredAt` (a run that started after this event was produced already succeeded) → `ok`, logged as skipped with reason `already_imported`.
  2. Open the access. Unreadable with a configured key (rotated key, corrupted bytes) → `markAccessEnded`, `ok`.
  3. If `accessExpiresAt ≤ now + 10 min`, refresh: `ACCESS_REJECTED` (`invalid_grant`) → `markAccessEnded`, `ok`; other failure → retryable error; success → seal and `saveRefreshedAccess` in its own short transaction immediately.
  4. Page loop with `cursor = null`, stopping before each call when `deadlineMs` has elapsed since the attempt started (`ATTEMPT_DEADLINE`): `listVideos`. `SOCIAL_NETWORK_RATE_LIMITED` → if `retryAfterSeconds` fits in the time left before `deadlineMs` and fewer than 2 waits were made, `wait(retryAfterSeconds)` and request the same page again; otherwise retryable error at once. A page with no valid item issues no upsert (an empty `VALUES` list is a SQL error). `ACCESS_REJECTED` (`access_token_invalid` after one refresh-and-retry, or `scope_not_authorized`) → `markAccessEnded`, `ok`. Other failure → retryable error (pages already saved stay). Each item goes through `importedPublication(item)` (§6.2); valid ones are upserted in one transaction per page; invalid ones are counted and logged. Stop when `hasMore` is false. A page whose `cursor` does not move below the previous one is `SOCIAL_NETWORK_INVALID_RESPONSE`.
  5. `markImportSucceeded(connectionId, now)`: `firstImportCompletedAt = COALESCE(firstImportCompletedAt, now)`, `lastImportSucceededAt = now`, `lastImportFailedAt = NULL`, by id.
  6. Log the summary.

### 5.6 `recordSocialAccountImportFailure` (dead-letter handler)

- Input: the source payload. Deps: `markImportFailed: (connectionId, at) => Promise<Result<null, PersistenceError>>` (`UPDATE … SET lastImportFailedAt = now WHERE id = $connectionId`).
- Flow: write, log `social_account_import_failed` (error). No row (disconnected meanwhile) is success. Its success makes the provider delete the failed source job and release the company's ordering key.

### 5.7 `requestSocialAccountImports` (scheduled job)

- Deps: `clock`; `dayStart: (at: Date) => Date` (00:00 America/Lima of that day, from `shared/store-time.ts`); `listConnectedAccounts: (notImportedSince: Date) => Promise<Result<readonly { companyId; connectionId }[], PersistenceError>>` (the `SECURITY DEFINER` function, through `systemPrisma`); `requestImport`.
- Flow: list the connected accounts not imported since `dayStart(now)`, then publish one event per connection, each publish inside `withTenantIsolation(companyId)` (the pg-boss publisher refuses a payload whose `companyId` differs from the current company context); publication failures are counted and logged per connection; if any failed, the job returns `retryable: true`. Its retry lists again with the same day start, so stores whose import already succeeded today are not published again; stores still importing get a second event that waits behind the first under the ordering key and is skipped at step 1 of §5.5 once the first succeeds. Chosen over remembering which publishes failed, which would need state between job attempts.

### Existing use cases that change

| Use case | Change |
| --- | --- |
| `recordSocialPublication`, `editSocialPublication` | The typed field stays `durationMinutes`; the domain stores it as `durationSeconds = minutes × 60`. A typed video still answers `DURATION_NOT_OFFERED`. |
| `readPublicationWeeks` | No change. The screen combines its state with the connection state in presentation. |

## 6. Domain and typing

### 6.1 Connection

`domain/social-account-connection.ts`:

```ts
export type SocialAccountConnectionId = string & { readonly __brand: "SocialAccountConnectionId" };
export type ConnectionStatus = "connected" | "reconnect";
export type AccessEndReason = "expired" | "revoked" | "permission_missing" | "unreadable";

/** What the screen needs; never carries the access. */
export type SocialAccountConnectionView = Readonly<{
  id: SocialAccountConnectionId; channel: SocialChannel; displayName: string; status: ConnectionStatus;
  firstImportCompletedAt: Date | null; lastImportSucceededAt: Date | null; lastImportFailedAt: Date | null;
}>;

export type SocialConnectionState =
  | Readonly<{ kind: "not_connected" }>
  | Readonly<{ kind: "reconnect"; displayName: string }>
  | Readonly<{ kind: "connected"; displayName: string; import:
      | Readonly<{ kind: "first_running" }>
      | Readonly<{ kind: "first_failed" }>
      | Readonly<{ kind: "updated"; at: Date }>
      | Readonly<{ kind: "update_failed"; lastSucceededAt: Date }> }>;
```

`connectionState(view | null)` is pure: no row → `not_connected`; `reconnect` → `reconnect`; `firstImportCompletedAt` null → `first_failed` when `lastImportFailedAt` is set, else `first_running`; otherwise `update_failed` when `lastImportFailedAt > lastImportSucceededAt`, else `updated`. «No videos» is not a state: the screen derives it from `updated` plus the weekly read's `no_publications`.

Access types (sealed content, `infrastructure` parses it with a strict Zod schema after opening):

```ts
export type GrantedAccess = Readonly<{ accessToken: string; accessExpiresAt: Date; refreshToken: string; accountId: string; scopes: readonly string[] }>;
export type StoredAccess = Pick<GrantedAccess, "accessToken" | "accessExpiresAt" | "refreshToken">;
export type SealedAccess = Uint8Array & { readonly __brand: "SealedAccess" };
export type ConnectRequest = Readonly<{ state: string; companyId: CompanyId; userId: string; locale: string; expiresAt: Date }>;
export type SocialAccountProfile = Readonly<{ accountId: string; displayName: string }>;
```

Justification: `GrantedAccess` is what the port returns and has no existing equivalent; `StoredAccess` is the sealed subset (the refresh token's expiry is not kept: nothing decides on it, an expired refresh token answers `invalid_grant` → Reconnect); `ConnectRequest` is the cookie content; `SocialAccountConnectionView` is the read model without the secret; `SocialConnectionState` replaces nullable pairs with a union (guide 3.5).

### 6.2 Imported video and duration

`domain/social-publication.ts` changes:

```ts
export type DurationSeconds = number & { readonly __brand: "DurationSeconds" }; // 1..86 400
export type SocialFormat =
  | Readonly<{ channel: SocialChannel; contentType: "live"; durationSeconds: DurationSeconds | null }>   // whole minutes
  | Readonly<{ channel: SocialChannel; contentType: "video"; durationSeconds: DurationSeconds | null }> // typed videos always null
  | Readonly<{ channel: SocialChannel; contentType: "photo" | "story" }>;
export type SocialPublication = Readonly<{ /* existing fields */ externalId: ExternalPublicationId | null }>;
```

`DurationMinutes` and `parseDurationMinutes` stay as the typed-input parser and convert to `DurationSeconds`. The row parser accepts a live duration only when it is a multiple of 60 and a video duration in `1..86 400`; any other combination is invalid stored data.

`domain/imported-video.ts`:

```ts
/** What the network adapter returns per item, already validated by its wire schema. */
export type NetworkVideo = Readonly<{ externalId: string; publishedAt: Date | null; durationSeconds: number | null; viewCount: number | null; shareCount: number | null }>;
export type ExternalPublicationId = string & { readonly __brand: "ExternalPublicationId" }; // 1..64 chars
export type ImportedPublication = Readonly<{
  id: SocialPublicationId; channel: SocialChannel; externalId: ExternalPublicationId; startedAt: Date;
  durationSeconds: DurationSeconds | null; viewCount: TypedCount | null; shareCount: TypedCount | null;
}>;
export type ImportedVideoIssue = "MISSING_ID" | "INVALID_PUBLISHED_AT";
export function importedPublication(video: NetworkVideo, channel: SocialChannel, id: SocialPublicationId): Result<ImportedPublication, Readonly<{ code: "INVALID_IMPORTED_VIDEO"; issue: ImportedVideoIssue; message: string }>>;
```

Rules: empty or longer-than-64 id → `MISSING_ID`; missing or non-positive `create_time` → `INVALID_PUBLISHED_AT`; duration `0`, missing or above 86 400 → `null`; a count missing, negative or above 999 999 999 → `null` (meaning «keep the stored value»). `contentType` is always `"video"`; saves are never set; no products. Start keeps the second TikTok gives (no wall-time rounding, no «not in the future» rule: it is TikTok's instant, not a typed one).

| Layer | Types and authority |
| --- | --- |
| `infrastructure/tiktok/` | Wire schemas (Zod, non-strict on responses), maps TikTok fields to `NetworkVideo`, `GrantedAccess`, `SocialAccountProfile`, maps TikTok error codes to `SocialNetworkError` |
| `domain/` | `importedPublication`, `connectionState`, duration and count rules |
| `application/` | Use cases above; decide Reconnect, retry or skip by `SocialNetworkError.code` only |
| `presentation/` | Loader JSON schema of the connection block, result codes of the return, texts |

### 6.3 Port

`application/social-network.ts` (named by role):

```ts
export type VideoPage = Readonly<{ videos: readonly NetworkVideo[]; cursor: number | null; hasMore: boolean }>;
export type SocialNetwork = Readonly<{
  authorizationUrl: (state: string) => Result<URL, SocialNetworkError>;
  exchangeCode: (code: string) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  refreshAccess: (refreshToken: string, signal: AbortSignal) => Promise<Result<GrantedAccess, SocialNetworkError>>;
  readProfile: (accessToken: string) => Promise<Result<SocialAccountProfile, SocialNetworkError>>;
  listVideos: (accessToken: string, cursor: number | null, signal: AbortSignal) => Promise<Result<VideoPage, SocialNetworkError>>;
  revokeAccess: (accessToken: string) => Promise<Result<void, SocialNetworkError>>; // sends client_key, client_secret and token
}>;
```

TikTok error mapping (in the adapter only): OAuth `invalid_grant` → `ACCESS_REJECTED` (`reason: "expired"`); API `access_token_invalid` (401) → `ACCESS_REJECTED` (`"revoked"`) after the use case's single refresh-and-retry; `scope_not_authorized` (401) → `ACCESS_REJECTED` (`"permission_missing"`); `rate_limit_exceeded` (429) → `SOCIAL_NETWORK_RATE_LIMITED` with `retryAfterSeconds` (`Retry-After` header, else 60, capped at 120), and the pacer's next slot moves to that moment; `internal_error`, 5xx, timeouts, network errors, OAuth `server_error`/`temporarily_unavailable` → `SOCIAL_NETWORK_UNAVAILABLE`; a body that fails its schema, `invalid_params`, `scope_permission_missed` → `SOCIAL_NETWORK_INVALID_RESPONSE`; missing client key or secret → `SOCIAL_NETWORK_UNCONFIGURED`. The raw TikTok code travels only as `providerErrorCode` for logs.

The adapter owns the process-wide pacer (§2 «Call rate»): a module-level promise chain that lets one call start every `TIKTOK_MIN_CALL_INTERVAL_MS`; the call's own timeout starts when its slot comes, and an aborted `signal` leaves the queue. It is per process by design; it is shared by every caller of the adapter in that process (both import loops, and the web process's connects in its own process).

## 7. Persistence

Migration `add_social_account_connections`, generated with the Prisma CLI per the database-migrations skill, then completed by hand with RLS, `CHECK`s and the function, in one transaction with `SET LOCAL lock_timeout = '3s'` like `20261201194054_add_social_publications`. Both tables are empty in every environment (no production data), so no backfill and no `CONCURRENTLY`.

### 7.1 `SocialAccountConnection` (new)

```prisma
/// One per company and network. The sealed access is never selected by the screen read. CHECKs, RLS and the listing function live in the migration SQL.
model SocialAccountConnection {
  id                     String    @id @db.Uuid
  companyId              String    @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company                Company   @relation(fields: [companyId], references: [id])
  channel                String    @db.VarChar(40)
  accountId              String    @db.VarChar(128)   // the network's account id (open_id)
  displayName            String    @db.VarChar(200)
  status                 String    @db.VarChar(20)    // connected | reconnect
  access                 Bytes?                       // sealed StoredAccess JSON (AES-256-GCM)
  connectedByUserId      String                       // a text id, like User.id; no foreign key: the connection belongs to the store
  connectedAt            DateTime  @db.Timestamptz(3)
  firstImportCompletedAt DateTime? @db.Timestamptz(3)
  lastImportSucceededAt  DateTime? @db.Timestamptz(3)
  lastImportFailedAt     DateTime? @db.Timestamptz(3)
  updatedAt              DateTime  @updatedAt @db.Timestamptz(3)

  @@unique([companyId, channel])
}
```

- `CHECK ("status" IN ('connected', 'reconnect'))`: Yoyos' own states, not a provider code.
- `CHECK (("status" = 'connected') = ("access" IS NOT NULL))`: Reconnect keeps no access.
- `CHECK (char_length("displayName") BETWEEN 1 AND 200)`, `CHECK (char_length("accountId") BETWEEN 1 AND 128)`.
- `channel` is a text code without `CHECK`, like `SocialPublication.channel`.
- RLS enabled and forced, policy `social_account_connection_company_isolation` with the same `USING`/`WITH CHECK` as the other tenant tables.
- Why a table and not columns on `Company`: the connection has its own identity, lifecycle and per-network uniqueness (guide 7.5), and the next network adds a row, not columns.
- Disconnect deletes the row; no history.
- Rows read for the screen are parsed with a strict Zod schema (known status, dates); invalid → `INVALID_STORED_DATA`, logged once. The opened access is parsed with a strict schema; invalid → treated as unreadable.

Listing function, created in the same migration:

```sql
-- Connected accounts for the daily import: only ids, so each import runs under its company's isolation.
CREATE FUNCTION public.list_connected_social_accounts(not_imported_since timestamptz)
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."SocialAccountConnection" c
      WHERE c.status = 'connected' AND (c."lastImportSucceededAt" IS NULL OR c."lastImportSucceededAt" < not_imported_since) $$;
REVOKE ALL ON FUNCTION public.list_connected_social_accounts(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_connected_social_accounts(timestamptz) TO core_app;
```

Same `REVOKE`/`GRANT` as `list_companies_with_overdue_stock_deductions`.

### 7.2 `SocialPublication` (changed)

- `durationMinutes` → `durationSeconds INTEGER`, `CHECK ("durationSeconds" IS NULL OR "durationSeconds" BETWEEN 1 AND 86400)`. Prisma generates a `DROP COLUMN`/`ADD COLUMN` pair for a rename; the hand edit replaces that pair with, in this order: `ALTER TABLE "SocialPublication" DROP CONSTRAINT "SocialPublication_durationMinutes_check"`; `ALTER TABLE "SocialPublication" RENAME COLUMN "durationMinutes" TO "durationSeconds"`; `UPDATE "SocialPublication" SET "durationSeconds" = "durationSeconds" * 60 WHERE "durationSeconds" IS NOT NULL`; `ALTER TABLE "SocialPublication" ADD CONSTRAINT "SocialPublication_durationSeconds_check" CHECK (…)`. Dropping the old check first is required: a 90-minute live becomes 5 400, which violates `BETWEEN 1 AND 1440`. Development rows keep their meaning and no row breaks the new row parser.
- `externalId VARCHAR(64) NULL`, `CHECK ("externalId" IS NULL OR char_length("externalId") >= 1)`.
- Unique index `SocialPublication_companyId_channel_externalId_key` on `("companyId", "channel", "externalId")`. Plain (not partial), so `ON CONFLICT ("companyId", "channel", "externalId")` can infer it. Built in the same migration: the table is small.
- The id of an imported row is a UUID generated by core; on conflict it is ignored.

Upsert per page, one statement inside the page's tenant transaction:

```sql
INSERT INTO "SocialPublication" (id, channel, "contentType", "startedAt", "durationSeconds", "viewCount", "shareCount", "externalId", "updatedAt")
VALUES … (one row per video)
ON CONFLICT ("companyId", channel, "externalId") DO UPDATE SET
  "viewCount"  = COALESCE(EXCLUDED."viewCount",  "SocialPublication"."viewCount"),
  "shareCount" = COALESCE(EXCLUDED."shareCount", "SocialPublication"."shareCount"),
  "updatedAt"  = now()
WHERE (COALESCE(EXCLUDED."viewCount", "SocialPublication"."viewCount"), COALESCE(EXCLUDED."shareCount", "SocialPublication"."shareCount"))
      IS DISTINCT FROM ("SocialPublication"."viewCount", "SocialPublication"."shareCount")
RETURNING (xmax = 0) AS inserted;
```

The `WHERE` skips rows whose counts did not change, so the daily re-list of the whole history writes a new row version only for new videos and videos whose numbers moved. `RETURNING` then returns inserted and changed rows only: `inserted` and `updated` count them, and `unchanged = valid rows of the page − returned` (skipped invalid items are counted apart as `skipped`). A page with no valid row does not issue the statement.

Start, duration and format are never updated after the first insert. `saveCount` is never written. `companyId` comes from the column default under the tenant setting.

### 7.3 Row parser and repository

`social-publication-rows.ts` reads `durationSeconds` and `externalId`. `social-publication-repository.ts` writes `durationSeconds`, and its `publicationsStartedBetween` (the weekly read's publication query) selects `"durationSeconds"` instead of `"durationMinutes"`, because it parses each row with `parseStoredPublication`; `offersDuration` in `shared/social-publications.ts` stays unchanged (only a live offers a typed duration); the stored-row rule (a live in whole minutes, a video in `1..86 400` seconds, nothing else) lives in the row parser, which stops calling `offersDuration`. All in T0.

## 8. Contracts between applications

None. Mobile does not change, and the screen reads through the SSR loader. The loader's connection JSON is validated against `presentation/social-connection-json.ts` (non-strict response) like `publication-weeks-json.ts`. The return result travels as `?connection=<result>` with `result ∈ connected | cancelled | permission_missing | expired | failed`, parsed with a Zod enum; an unknown value shows nothing. The callback always redirects to `/<locale>/social-publications?connection=<result>` with the locale of the sealed request (§2), so a `pt-BR` owner returns in Portuguese.

Action data of `app/routes/social-publications.tsx` (validated with a Zod discriminated union):

```ts
type SocialConnectionActionData =
  | Readonly<{ intent: "connect"; result: "start_failed" }>             // success is a redirect to TikTok, never data
  | Readonly<{ intent: "disconnect"; result: "disconnected" | "failed" }>;
```

`disconnected` (also when nothing was connected) → the loader revalidates, the block shows its new state and «Desconectaste TikTok.» is announced politely. `failed` → the modal closes, the destructive Alert «No pudimos desconectar TikTok. Inténtalo otra vez.» appears at the top of the block, announced as an alert, the loader revalidates so the block shows the real state, and focus returns to **Desconectar** when still offered.

## 9. Events and cross-feature integration

```ts
// application/events.ts
declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { social_account_import_requested: Readonly<{ connectionId: string }> }
}
```

- Parser `parseSocialAccountImportRequested` in `infrastructure/event-payloads.ts` with `z.strictObject({ companyId: z.uuid(), connectionId: z.uuid() })`, `INVALID_EVENT` on failure.
- Publishers: `completeSocialAccountConnection` (web, after commit) and `requestSocialAccountImports` (worker, scheduled).
- Listener: `import-social-account-videos`, registered in `src/composition/event-handlers.ts` from `social-publications/import-composition.ts`. Policy: `retries` 3, `retryDelaySeconds` 1 200, `exponentialBackoff` false, `concurrency` 2, `expireInSeconds` 900, `heartbeatSeconds` 30, `deleteAfterSeconds` 604 800, `orderingKey: (p) => p.companyId`, `deadLetter: { id: "record-social-account-import-failure", handler, policy: { retries: 3, retryDelaySeconds: 30, exponentialBackoff: false, concurrency: 1 } }`.
- `report-blocked-chat-keys` already covers every ordered handler, so a company whose dead letter keeps failing is reported (`orders_chat_queue_blocked`, `handler: import-social-account-videos`) without new code.
- No feature other than `social-publications` participates.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Exchange or profile fails | Nothing stored | «No pudimos terminar de conectar TikTok…»; block shows the real state |
| Commit fails after a successful exchange | Nothing stored; the access granted at TikTok is unused (expires on its own) | Same as above |
| Publication of the import event fails after commit | Connection saved; logged; the next daily run imports | Block «Trayendo tus videos» until the next run completes |
| Attempt fails mid-history | Pages saved stay; retried in 20 min from page 1 (idempotent) | Partial publications visible; block still «Trayendo…» |
| Fourth attempt fails | Dead letter sets `lastImportFailedAt` | «No pudimos traer/actualizar tus videos»; next daily run retries |
| Dead letter cannot write | Dead letter retries 3 times; then the key stays blocked and `report-blocked-chat-keys` logs it every 5 minutes | Block keeps «Trayendo…» or «Actualizado» until an operator releases the job (runbook in `docs/event-bus.md`) |
| Refresh succeeds at TikTok, saving the rotated token fails | TikTok has invalidated the old refresh token; retryable error; next attempt gets `invalid_grant` → Reconnect | «Reconecta TikTok» (known limitation, §15) |
| Worker crashes mid-attempt | Heartbeat fails the attempt into retry | Same as an attempt failure |
| Disconnect while an import runs | Running attempt keeps upserting its pages; final mark finds no row | Some videos may be added once more after disconnecting; they stay, as every imported video does |
| Reconnect while an old job is queued | Old job's `connectionId` no longer exists → skipped | None |
| Reconnect while an old job of the same store is waiting to retry | Under `key_strict_fifo` a job in `retry` blocks the company's key: the new first import waits until the old job wakes (up to 20 min per pending attempt), finds no row and completes; if the old job ends in the dead letter, the new import waits until the dead letter succeeds | Block «Trayendo tus videos de TikTok» for up to about 20 minutes longer; expected, not a bug |
| 429 from TikTok during a page | The loop waits (`Retry-After` or 60 s, at most 120 s and never past the attempt deadline) and asks for the same page again, at most twice; the process's pacer pauses its other loop too | None, unless a third 429 fails the attempt (then as «Attempt fails mid-history») |
| Attempt reaches 840 s | Fails retryably with `ATTEMPT_DEADLINE`; pages saved stay | Partial; an account too large for one attempt never completes (§15) |

## 10. Mobile

No change.

## 11. Transactions and concurrency

1. **Connect (callback):** HTTP calls first, no transaction. Then one tenant transaction with one statement: `INSERT … ON CONFLICT ("companyId", channel) DO UPDATE SET id = EXCLUDED.id, … ` (every column replaced). Two callbacks of two tabs serialize on the unique index; the last one wins and leaves one row (product rule). No lock beyond the index.
2. **Disconnect:** one `DELETE … WHERE channel = $1 RETURNING id` under the tenant. A concurrent import's later writes match no row.
3. **Import page:** one tenant transaction per page with the upsert statement. Rows are keyed by the unique index, so a repeated page (retry, daily overlap) updates instead of inserting. One import per company at a time through the ordering key.
4. **Token refresh write, success mark, Reconnect mark, failure mark:** single `UPDATE … WHERE id = $connectionId` statements (the Reconnect mark also `AND status = 'connected'`, and sets `access = NULL`). A replaced or deleted connection matches nothing, which is the intended no-op.
5. **Screen read:** one statement, no lock, no cache.
6. Duplicates: an automatic repeat (job retry, daily run, reconnect) never creates a second publication (unique `(companyId, channel, externalId)`); a human repeat of **Conectar TikTok** ends in one connection.

## 12. Code organization

`src/features/social-publications/`:

| File | Change |
| --- | --- |
| `domain/social-publication.ts` | `DurationSeconds`, new `SocialFormat`, `externalId` |
| `domain/social-account-connection.ts` | New: connection types, `connectionState` |
| `domain/imported-video.ts` | New: `NetworkVideo`, `ImportedPublication`, `importedPublication` |
| `application/social-network.ts` | New: `SocialNetwork` port, `SocialNetworkError`, `VideoPage` |
| `application/events.ts` | New: `social_account_import_requested` |
| `application/start-social-account-connection.ts`, `complete-social-account-connection.ts`, `disconnect-social-account.ts`, `read-social-account-connection.ts` | New use cases |
| `application/import-social-account-videos.ts`, `record-social-account-import-failure.ts`, `request-social-account-imports.ts` | New use cases |
| `infrastructure/social-publication-rows.ts`, `social-publication-repository.ts` | `durationSeconds`, `externalId` |
| `infrastructure/social-account-connection-repository.ts` | New: save, delete, view read (screen side) |
| `infrastructure/social-import-repository.ts` | New: connection for import, marks, refreshed access, page upsert, connected-accounts listing |
| `infrastructure/access-seal.ts` | New: seal/open `StoredAccess` and `ConnectRequest` (strict Zod after opening) over the shared token seal |
| `infrastructure/social-account-env.ts` | New: `SOCIAL_ACCOUNT_TOKEN_KEY`, `SOCIAL_CONNECT_REQUEST_SECONDS`, `SOCIAL_IMPORT_*` |
| `infrastructure/event-payloads.ts` | New: payload parser |
| `infrastructure/social-network.ts` | New: `configuredSocialNetwork(env)`: returns the TikTok adapter when its variables are set, otherwise an unconfigured implementation answering `SOCIAL_NETWORK_UNCONFIGURED` |
| `infrastructure/tiktok/tiktok-social-network.ts` | New: the adapter (OAuth, user info, video list, revoke), wire schemas, error mapping, the process-wide pacer |
| `infrastructure/tiktok/tiktok-env.ts` | New: `TIKTOK_*` variables |
| `infrastructure/tiktok/fake-tiktok-server.ts` | New: scriptable fake for integration and E2E |
| `presentation/social-connection-block.tsx`, `connect-result-alert.tsx`, `social-connection-json.ts` | New: block, return result, loader schema |
| `presentation/publication-weeks-screen.tsx` | Empty-state texts by connection state, footnote key |
| `composition.ts` | Connection operations (`socialAccounts.start`, `.complete`, `.disconnect`, `.read`) |
| `import-composition.ts` | New: import handler, dead letter, daily job (worker side), like `invoicing/receipt-composition.ts` |

Elsewhere:

| File | Change |
| --- | --- |
| `src/shared/infrastructure/token-seal.ts` | Moved from `features/invoicing/infrastructure/token-seal.ts` with its test; types `PlainToken`, `SealedToken`, `TokenSealUnavailable`, `TokenUnreadable` declared there; invoicing's domain keeps its own `ProviderToken`, `SealedToken` and `TokenSealUnavailable` (the domain imports no infrastructure), and invoicing's composition files convert `ProviderToken` ↔ `PlainToken` when they call the seal |
| `src/composition/event-handlers.ts` | Registers `import-social-account-videos` |
| `src/composition/scheduled-jobs.ts`, `src/worker.ts` | Registers `request-social-account-imports` |
| `app/routes.ts` | `route("tiktok/callback", "routes/social-account-callback.ts", { id: "social-account-callback" })` at the top level, **outside** both private layouts and outside `:locale` |
| `app/routes/social-account-callback.ts` | New loader-only route: resolve the session mirroring the middleware's outcomes (§2 «Callback path»: `/login`, 503/500, `/check-email` or `/register`, `bindCompanyToRequest`, `withTenantIsolation`), complete, clear the cookie (`Path=/`), redirect to `/<locale>/social-publications?connection=…` |
| `app/routes/social-publications.tsx` | Loader first starts the weekly read (its promise is returned unawaited, as today), then awaits only the connection read (fresh, never cached), so the weekly queries never wait a round trip for it; action handles `intent=connect` (redirect with `Set-Cookie`) and `intent=disconnect` |
| `app/locales.ts` | `socialConnection.*` keys in `es` and `pt`; `publicationWeeks.noPublications` and the Publicaciones footnote line changed |
| `prisma/schema.prisma`, `prisma/migrations/<ts>_add_social_account_connections/` | §7 |
| `apps/core/.env.example`, `compose.yaml`, `compose.prod.yaml`, `apps/core/scripts/run-tests.sh` | §12.1 |
| `tests/e2e/server-setup.ts`, `tests/e2e/social-account-import.spec.ts` | Fake TikTok for E2E, the journey |

Capabilities exposed: none to other features. The screen consumes `socialAccounts` from the feature's composition; the worker consumes `import-composition.ts`.

### 12.1 Environment variables

| Variable | Process | Default | Meaning |
| --- | --- | --- | --- |
| `TIKTOK_CLIENT_KEY` | web, worker | none (unset = unconfigured) | Login Kit client key from the founder's portal |
| `TIKTOK_CLIENT_SECRET` | web, worker | none | Client secret; never logged or returned |
| `TIKTOK_REDIRECT_URI` | web, worker | `https://app.yoyos.lat/tiktok/callback` | Must equal a registered URI |
| `TIKTOK_AUTH_URL` | web | `https://www.tiktok.com/v2/auth/authorize/` | Overridden by tests to the fake |
| `TIKTOK_API_URL` | web, worker | `https://open.tiktokapis.com` | Base of `/v2/oauth/token/`, `/v2/oauth/revoke/`, `/v2/user/info/`, `/v2/video/list/`; overridden by tests |
| `TIKTOK_TIMEOUT_MS` | web, worker | `10000` | Per call deadline (initial value, adjustable) |
| `TIKTOK_MIN_CALL_INTERVAL_MS` | web, worker | `250` | Pacing of TikTok API calls per process (240 per minute); with more than two worker replicas raise it to `60 000 × replicas ÷ 550` |
| `SOCIAL_ACCOUNT_TOKEN_KEY` | web, worker | none in prod; a test-only key in `compose.yaml` and `run-tests.sh` | Base64 of 32 bytes sealing accesses and connect requests |
| `SOCIAL_CONNECT_REQUEST_SECONDS` | web | `600` | Life of a connect request |
| `SOCIAL_IMPORT_CRON` | worker | `0 6 * * *` (America/Lima) | Daily run |
| `SOCIAL_IMPORT_RETRIES` / `SOCIAL_IMPORT_RETRY_DELAY_SECONDS` | web, worker (same registry) | `3` / `1200` | Import retry policy |

- `apps/core/.env.example`: every variable with a comment; client key and secret empty.
- `compose.yaml`: web and worker read secrets from `env_file: ./apps/core/.env`; `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` are **not** listed under `environment` (an empty default would blank the `.env` value). `SOCIAL_ACCOUNT_TOKEN_KEY` gets a test-only default under `environment` on web and worker, like `INVOICING_TOKEN_KEY`.
- `compose.prod.yaml`: web and worker list every variable with `:-` defaults (Coolify stores `:?` text literally); key, client key and secret default empty.
- `run-tests.sh`: T0 exports `SOCIAL_ACCOUNT_TOKEN_KEY` (test-only key) and T0 adds its `compose.yaml` test default, so T2 and T3 integration tests run without touching those files; T1 adds the `TIKTOK_*` exports pointing to the fake's port. T2 and T3 tests that need the network inject a fake `SocialNetwork` through their use case deps; none starts the fake server.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `social_account_connected` | info | complete use case, after commit | `["companyId","userId","connectionId","channel","durationMs"]` |
| `social_account_connect_rejected` | info | complete use case | `["companyId","userId","channel","reason"]` (`cancelled`, `permission_missing`, `expired`) |
| `social_account_connect_failed` | error | start and complete boundaries | `["companyId","userId","channel","stage","errorCode","providerErrorCode","durationMs"]` (`stage`: `start`, `exchange`, `profile`, `seal`, `persist`) |
| `social_account_import_request_failed` | error | complete use case, daily job | `["companyId","connectionId","trigger","errorCode"]` |
| `social_account_disconnected` | info | disconnect, after commit | `["companyId","userId","connectionId","channel"]` |
| `social_account_disconnect_failed` | error | disconnect boundary | `["companyId","userId","channel","errorCode"]` |
| `social_account_access_revoke_failed` | warn | complete use case, permission missing | `["companyId","userId","channel","errorCode","providerErrorCode"]` |
| `social_account_connection_read_failed` | error | read boundary | `["companyId","userId","errorCode"]` |
| `social_account_imports_requested` | info | daily job | `["connections","failed","durationMs"]` |
| `social_account_import_skipped` | info | import handler | `["companyId","connectionId","reason"]` (`not_found`, `reconnect`, `already_imported`) |
| `social_account_import_completed` | info | import handler | `["companyId","connectionId","channel","attempt","pages","videos","inserted","updated","unchanged","skipped","refreshed","rateLimitWaits","durationMs"]` |
| `social_account_import_attempt_failed` | warn | import handler | `["companyId","connectionId","attempt","stage","errorCode","providerErrorCode","savedPages","rateLimitWaits","durationMs"]` (`stage`: `open`, `refresh`, `list`, `persist`, `deadline`; `deadline` with `errorCode: "ATTEMPT_DEADLINE"` tells an account too large for one attempt apart from TikTok being down) |
| `social_account_import_failed` | error | dead letter | `["companyId","connectionId","channel"]` |
| `social_account_access_ended` | warn | import handler | `["companyId","connectionId","channel","reason"]` |
| `social_video_skipped` | warn | import handler | `["companyId","connectionId","issue"]` |

Never logged: access or refresh tokens, authorization codes, `state`, the cookie, the client secret, the account id (`open_id`), display names, video ids, titles and counts.

## 14. Tests

### Unit (core, Vitest)

Domain:
- `test("a connection without a row is not connected")`
- `test("a connection whose first import has not finished and has not failed shows the first import running")`
- `test("a connection whose first import failed after its retries shows the first import failed")`
- `test("a connection whose last failure is newer than its last success shows it could not update, with the last success")`
- `test("a successful import after a failure shows the connection updated")`
- `test("a reconnect connection shows reconnect with its display name")`
- `test("an imported video keeps its start to the second and its duration in seconds")`
- `test("an imported video with duration 0, missing or above 24 hours has no duration")`
- `test("an imported video with a count above 999 999 999 leaves that count unknown")`
- `test("an imported video without id or with an invalid publication time is rejected with its issue")`
- `test("an imported item is always a TikTok video with no saves and no products")`
- `test("a typed live duration in minutes is stored as seconds and read back as the same minutes")`
- `test("a stored live duration that is not whole minutes is invalid stored data")`

Use cases (fakes):
- `test("starting a connection seals a request bound to the company, the user and the locale and redirects to the authorize URL with state and both scopes")`
- `test("starting a connection without client key answers unconfigured and stores nothing")`
- `test("completing with a request from another user, another company, an expired request or a different state answers expired")`
- `test("completing with an error from the network answers cancelled and stores nothing")`
- `test("completing with granted scopes lacking the videos permission answers permission missing, stores nothing and revokes the access")`
- `test("completing saves a connected row with the sealed access and the display name, then requests the import")`
- `test("completing still succeeds when requesting the import fails")`
- `test("completing when the exchange fails answers could not finish and stores nothing")`
- `test("disconnecting deletes the connection and calls nothing at the network")`
- `test("disconnecting with nothing connected succeeds")`
- `test("disconnecting answers persistence unavailable when the delete fails")`
- `test("importing walks every page and upserts each page separately")`
- `test("importing refreshes an access that expires within ten minutes and saves the rotated token before listing")`
- `test("importing marks the connection reconnect when the refresh is rejected")`
- `test("importing refreshes once and retries the page when the access token is rejected, then marks reconnect if rejected again")`
- `test("importing marks reconnect when the videos permission was removed")`
- `test("importing marks reconnect when the stored access cannot be opened with a configured key")`
- `test("importing waits as long as the network asks after a rate limit and requests the same page again")`
- `test("importing fails retryably on the third rate limit of one attempt, keeping the pages already saved")`
- `test("importing fails retryably on unavailable network, invalid response or a missing key, keeping the pages already saved")`
- `test("importing stops starting calls at the attempt deadline and fails retryably with ATTEMPT_DEADLINE")`
- `test("importing skips an event older than the connection's last successful import")`
- `test("importing fails at once with rate limited when the requested wait does not fit before the attempt deadline")`
- `test("importing a page whose items are all invalid writes nothing and continues")`
- `test("importing skips a connection that no longer exists or is in reconnect")`
- `test("importing fails retryably when the cursor does not move")`
- `test("importing marks the first import completed and the last success on the last page")`
- `test("the dead letter records the failed import on the connection")`
- `test("the daily run requests one import per connected account not imported since the start of the day in Lima, each inside that company's context, and fails retryably when a publication fails")`
- `test("a retried daily run does not re-import a store that already succeeded that day")`

Adapter mapping (pure):
- `test("maps TikTok's video object to a network video with create_time in seconds")`
- `test("maps invalid_grant, access_token_invalid, scope_not_authorized, rate_limit_exceeded and internal_error to their neutral codes")`
- `test("a token response without video.list in scope reports the granted scopes as returned")`
- `test("the video list asks only for id, create_time, duration, view_count and share_count")`
- `test("a 429 carries the Retry-After seconds capped at 120, or 60 without the header")`
- `test("the pacer starts at most one call per interval across concurrent callers and moves its next slot after a 429")`
- `test("revoking sends client_key, client_secret and token")`
- `test("the authorize URL carries client_key, scope, response_type code, the configured redirect_uri and state")`

Presentation:
- `test("the empty state with no connection shows Conectar TikTok and no block")`
- `test("each connection state renders its title, text and actions from the product table")`
- `test("the updated time reads today or the date in Lima, never the browser's zone")`
- `test("the return result renders once and is removed from the address")`
- `test("the return result is announced politely for success, warning and info and as an alert for could-not-finish, focus is not moved to it, and Cerrar returns focus to the connection block")`
- `test("the loader starts the weekly read before awaiting the connection read")`
- `test("Conectar TikTok shows progress and cannot be pressed twice")`
- `test("the disconnect modal is plain text and returns focus as specified")`
- `test("a successful disconnect announces Desconectaste TikTok and shows the block's new state")`
- `test("a failed disconnect closes the modal, shows No pudimos desconectar TikTok as an alert and reloads the block")`
- `test("Conectar TikTok is enabled again when the page is restored with the back button")`
- `test("the first-import line is not announced on a load that shows a return result")`
- `test("the Publicaciones footnote reads tus videos de TikTok")`
- `test("every new text exists in es and pt")`

Composition and configuration:
- `test("the import handler is registered with ordering per company, dead letter and four attempts within an hour")`
- `test("the daily run is registered only in the worker at the configured cron in Lima")`
- `test("the TikTok adapter is used only when client key and secret are set")`
- `test("a social account token key that is not 32 bytes leaves connecting unconfigured")`
- `test("compose files declare the TikTok and social account variables for web and worker without blanking env_file secrets")`

### Core integration (real PostgreSQL, `core_app`; fake TikTok HTTP server)

- `test("migration: a connection row cannot be connected without access nor reconnect with access")`
- `test("migration: two connections of the same channel in one company are refused")`
- `test("the connected-accounts function lists only connected rows not imported since the given instant and returns only ids")`
- `test("the screen read never selects the sealed access")`
- `test("connecting twice from two tabs leaves one connection with the last grant")`
- `test("importing the same video twice updates views and shares and keeps start, duration and format")`
- `test("importing a page whose counts did not change writes no row and reports them unchanged")`
- `test("a refresh that does not return a count keeps the stored one and a returned zero stores zero")`
- `test("a manual publication without external id never collides with an imported one")`
- `test("an import page is written under the company's isolation and another company's video with the same id is a separate row")`
- `test("a failed attempt keeps the pages already saved and the retry adds the rest without duplicates")`
- `test("the import queue retries a failing import four times and the dead letter marks the failure")`
- `test("the TikTok adapter exchanges a code, reads the profile, lists videos with cursor and has_more, refreshes and revokes against the fake server")`
- `test("the TikTok adapter keeps 47 pages of calls from one process at no more than one per interval against the fake server")`
- `test("the TikTok adapter sends redirect_uri unchanged in the authorize URL and the token exchange")`
- `test("GET /tiktok/callback is served at that exact path, without a locale redirect")`
- `test("the callback route clears the request cookie with Path=/ and redirects to the starting locale with the result for each outcome that needs no network")` (expired, cancelled, unconfigured → failed; the connected outcome is covered by the use case tests with a fake network and by the E2E)
- `test("the callback without a session redirects to login, without a verified company to check-email or register, and on an auth outage answers 503, storing nothing")`
- `test("the request cookie is set with Path=/, HttpOnly and SameSite=Lax")`
- `test("the weekly read reads publications after the duration rename")`
- `test("the connect action answers start_failed when the network is unconfigured")`
- `test("the seal moved to shared keeps opening tokens sealed before the move")`

### Web E2E (happy path)

- `test("an owner connects TikTok, the first import brings her videos and the block reads TikTok conectado after reloading")` (fake TikTok authorize page redirects to the test server's `/tiktok/callback`; the spec runs a consuming event runtime as `message-to-order.spec.ts` does; the E2E server runs with `PUBLICATION_WEEKS_CACHE_SECONDS=0`)

### Pending manual checks

- With the founder's dev-mode app and a TikTok account with a role: connect from `app.yoyos.lat`; the success message names the account; after the import the publications match the account's public videos (count, dates, durations, views). Report in the PR whether any photo post appeared in the list and how it was recorded.
- Local development with real credentials: start on `localhost`, authorize on TikTok, then replace `https://app.yoyos.lat` with `http://localhost:<WEB_PORT>` in the address TikTok returns to; the connection completes (the exchange sends the registered URI, and the request cookie lives on `localhost`).
- A TikTok account without a role: TikTok refuses; the panel returns to the cancelled result or the back button leaves the button enabled.
- Untick `video.list` on TikTok's screen: permission-missing result, nothing stored.
- On a phone browser: whether TikTok hands off to its app and the callback lands in the same browser session.
- Remove Yoyos in TikTok's settings, then run the daily job by hand: the block turns to «Reconecta TikTok».
- Observed access and refresh lifetimes (`expires_in`, `refresh_expires_in`) at connect and again after a refresh (does the rotated refresh token get a fresh lifetime?), reported in the PR.
- A `pt-BR` owner connects and returns to the panel in Portuguese.

## 15. Limits and checks during implementation

Verified against TikTok's official documentation on 04/12/2026 (developers.tiktok.com: `tiktok-api-v2-video-list`, `tiktok-api-v2-video-object`, `tiktok-api-v2-get-user-info`, `login-kit-web`, `oauth-get-a-user-access-token`, `oauth-refresh-a-user-access-token`, `oauth-revoke-a-user-access-token`, `tiktok-api-v2-error-handling`, `tiktok-api-v2-rate-limit`, `tiktok-api-scopes`, `add-a-sandbox`):

- Video list: `POST https://open.tiktokapis.com/v2/video/list/?fields=id,create_time,duration,view_count,share_count`, body `{ cursor?: int64 (UTC ms), max_count?: int32 (default 10, max 20) }`, response `data.videos`, `data.cursor`, `data.has_more`, `error { code, message, log_id }` with `code: "ok"` on success. Lists the user's **public** videos sorted by `create_time` descending. The `fields` query parameter appears in TikTok's examples but not in its parameter table; the adapter always sends exactly those five fields (the unused title, description, cover and embed URLs are the bulk of a page), and the adapter integration test pins the query.
- Video object: `id` (string), `create_time` (int64, UTC epoch seconds), `duration` (int32, seconds), `view_count` (int64), `share_count` (int32), plus `like_count`, `comment_count`, `title`, `video_description`, `cover_image_url`, `share_url`, `embed_link`, `height`, `width`, `is_aigc`. **No field distinguishes a photo post**; whether photo posts appear in the list at all is not documented. `view_count` is int64: values above the stored range are treated as unknown.
- User info: `GET /v2/user/info/?fields=open_id,display_name`; both under `user.info.basic` (`username` needs `user.info.profile`, not requested).
- OAuth web: authorize `https://www.tiktok.com/v2/auth/authorize/` with `client_key`, `scope` (comma separated), `response_type=code`, `redirect_uri`, `state`; success returns `code`, `scopes`, `state`; failure returns `error`, `error_description`. Redirect URIs: absolute `https`, no query, no fragment, at most 10. Token `POST /v2/oauth/token/` (form encoded) with `client_key`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri` (exactly the same); response `access_token`, `expires_in`, `refresh_token`, `refresh_expires_in`, `open_id`, `scope`, `token_type`. Refresh: `grant_type=refresh_token`; **a new refresh token replaces the old one, which stops working**. Revoke: `POST /v2/oauth/revoke/` (form encoded) with `client_key`, `client_secret` and `token`. Lifetimes: the text says access 2 h and refresh 180 days, the examples show 86 400 s and 31 536 000 s; the design reads `expires_in` and never hard-codes it; the refresh token's expiry is not stored (an expired one answers `invalid_grant`). Whether a rotated refresh token gets a fresh lifetime is not stated (only «180 days after the initial issuance»).
- Errors: `access_token_invalid` (401), `scope_not_authorized` (401), `scope_permission_missed` (400), `rate_limit_exceeded` (429), `invalid_params` (400), `internal_error` (500); OAuth `error` values include `access_denied`, `invalid_grant`, `server_error`, `temporarily_unavailable`. The HTTP status of OAuth errors is not documented: the adapter decides by the `error` field.
- Rate limits: 600 requests per minute (sliding window) on `/v2/user/info/` and `/v2/video/list/`; whether per app or per user is not documented. The per-process pacer (§2 «Call rate») keeps one process at 240 calls per minute whatever its concurrency, under the limit with up to two worker replicas, and also under it if the limit turns out to be per user (one store's loop is one of the process's callers).
- Sandbox: up to 10 target users can authorize; the Display API is not listed among sandbox restrictions.

Capacity of the daily run: time ≈ max(total pages × time per call ÷ (concurrency × worker replicas), total pages × 0.25 s ÷ worker replicas), where total pages = connected stores × average pages per store; the second term is the pacer's ceiling. Example: 200 stores × 15 pages = 3 000 pages; latency gives 3 000 × 0.4 s ÷ 2 = 10 minutes, the pacer gives 3 000 × 0.25 s = 12.5 minutes, so the run takes about 12.5 minutes and ends well before the morning (one process reads at most 3 600 pages per 15 minutes). Fields to watch: `social_account_import_completed.durationMs` and `pages`, `rateLimitWaits`, and the depth of the pg-boss queue `import-social-account-videos` after 06:00; when the queue is still non-empty at 08:00, add a worker replica (and adjust the interval) or move the cron earlier.

Checks while implementing:
- The `SameSite=Lax` request cookie reaches `/tiktok/callback` on the top-level redirect from TikTok in Chromium, Firefox and Safari.
- Prisma represents the `ON CONFLICT` upsert only as raw SQL; parameters stay typed and the statement is built with `Prisma.sql`, never string concatenation.

Explicitly left out: Meta APIs; lives, stories, saves, likes, comments, titles, covers, links; several accounts per store; an **Actualizar ahora** button; mobile; notices outside the panel; webhooks (TikTok's Display API has none for new videos); storing the import cursor between attempts (every attempt restarts at page 1, cheap and idempotent).

Known limitation: if a refresh succeeds at TikTok but saving the rotated refresh token fails, the store falls to «Reconecta TikTok» on the next attempt (the old refresh token no longer works). The save is a single statement right after the call, so the window is one database write.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 schema, contracts and seal
Wave 2:  T1 TikTok adapter and environment  ∥  T2 connection and screen  ∥  T3 background import
Wave 3:  T4 web journey
```

T1, T2 and T3 touch disjoint files: T1 owns `infrastructure/tiktok/`, `infrastructure/social-network.ts` and, in this wave, the environment files (`run-tests.sh` and `compose.yaml` were last touched by T0 in wave 1, for the seal key only); T2 owns the connection use cases, `composition.ts`, presentation, routes and `app/locales.ts`; T3 owns the import use cases, `import-composition.ts`, `src/composition/event-handlers.ts`, `scheduled-jobs.ts` and `worker.ts`. T2 and T3 reach the network only through `configuredSocialNetwork` from T0, so they compile and test without T1.

### T0. Schema, contracts and shared seal

**Scope:** migration `add_social_account_connections` (§7: new table with CHECKs and forced RLS, `durationSeconds` with the ordered hand edit of §7.2, `externalId` and its unique index, `list_connected_social_accounts`); `schema.prisma`; duration and `externalId` changes in `domain/social-publication.ts` (with `offersDuration` in `shared/social-publications.ts` unchanged), row parser, repository including the weekly read's `publicationsStartedBetween` query, presentation schemas and their existing tests, and `tests/e2e/social-publications.spec.ts` (it seeds `durationMinutes` through Prisma; it seeds `durationSeconds = minutes × 60`), so wave 1 leaves CI green; new domain types (`social-account-connection.ts` with `connectionState`, `imported-video.ts` with `importedPublication`); port `application/social-network.ts`; `application/events.ts` and `infrastructure/event-payloads.ts`; `infrastructure/social-account-env.ts` and `infrastructure/access-seal.ts`; `infrastructure/social-network.ts` returning the unconfigured implementation; move `token-seal.ts` to `src/shared/infrastructure/` and update invoicing imports; the test-only `SOCIAL_ACCOUNT_TOKEN_KEY` in `scripts/run-tests.sh` and as a default in `compose.yaml` (web and worker), so wave 2 never needs it from T1.
**Out of scope:** any HTTP call, route, screen, handler, job; the `TIKTOK_*` variables and `.env.example`/`compose.prod.yaml` (T1).
**Acceptance criteria:**
1. On a fresh database the migration applies; inserting a `connected` row without access, or two `tiktok` rows for one company, is refused.
2. A development publication with `durationMinutes = 90` reads back as a live of 90 minutes after the migration, and the weekly view still loads.
3. `importedPublication` maps `{ id: "7301", create_time: 1764000000, duration: 15, view_count: 4600, share_count: 12 }` to a video starting at that second with 15 s, 4 600 views, 12 shares.
4. Invoicing tests stay green with the seal in its new place, and a token sealed before the move opens after it.
**Tests:** the domain tests of §14 for connection state, imported video and duration; migration integration tests; `the weekly read reads publications after the duration rename`; `the seal moved to shared keeps opening tokens sealed before the move`; existing social publication and invoicing suites.
**Depends on:** nothing.

### T1. TikTok adapter, fake server and environment

**Scope:** `infrastructure/tiktok/` (adapter implementing `SocialNetwork`, wire schemas, error mapping, the process-wide pacer and the `Retry-After` reading, `tiktok-env.ts`, `fake-tiktok-server.ts`); `infrastructure/social-network.ts` selects it when the variables are set; the `TIKTOK_*` variables of §12.1 in `compose.yaml` and `scripts/run-tests.sh`, and every variable of §12.1 in `apps/core/.env.example` and `compose.prod.yaml`.
**Out of scope:** use cases, routes, screens, jobs. Any call to a real TikTok host in tests.
**Acceptance criteria:**
1. Against the fake: exchanging code `ok-code` returns an access with `scopes` `["user.info.basic","video.list"]`; listing 47 scripted videos returns pages of 20, 20 and 7 with `hasMore` false on the last.
2. The fake answering `{ error: { code: "access_token_invalid" } }` with 401 yields `ACCESS_REJECTED`; 429 with `Retry-After: 5` yields `SOCIAL_NETWORK_RATE_LIMITED` with 5 seconds; a timeout yields `SOCIAL_NETWORK_UNAVAILABLE`.
3. Listing 47 pages from two concurrent callers in one process at `TIKTOK_MIN_CALL_INTERVAL_MS=250` never starts two calls less than 250 ms apart.
4. Without `TIKTOK_CLIENT_KEY`, `configuredSocialNetwork` answers `SOCIAL_NETWORK_UNCONFIGURED` on every operation.
5. `docker compose config` shows the variables on web and worker; client key and secret are not under `environment` in `compose.yaml`.
**Tests:** adapter mapping unit tests, adapter integration tests against the fake, `the TikTok adapter is used only when client key and secret are set`, the compose variables test.
**Depends on:** T0.

### T2. Connection lifecycle and screen

**Scope:** `startSocialAccountConnection`, `completeSocialAccountConnection`, `disconnectSocialAccount`, `readSocialAccountConnection`; `social-account-connection-repository.ts`; `composition.ts` (`socialAccounts`); callback route and its entry in `app/routes.ts`; loader and action of `app/routes/social-publications.tsx`; connection block, return result Alert, disconnect modal, empty-state texts per connection state, footnote change, `es` and `pt` texts in `app/locales.ts`; logs of §13 for these use cases.
**Out of scope:** the import handler and daily job (T3), the adapter (T1), E2E (T4).
**Acceptance criteria:**
1. A store with no publication and no connection sees «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok** and no block.
2. With a fake network, completing a connection for «Kira Store» started from `/es-PE/social-publications` stores one `connected` row with sealed access, publishes one `social_account_import_requested`, and redirects to `/es-PE/social-publications?connection=connected`, which shows «Conectaste TikTok como Kira Store…» once and the block «Trayendo tus videos de TikTok»; started from `/pt-BR/…` it returns to `/pt-BR/social-publications`.
3. `GET /tiktok/callback?state=…&code=…` is answered by the callback route itself (no redirect to a localized path).
4. A callback 11 minutes after starting shows «El enlace para conectar TikTok venció…» and stores nothing; one with `error=access_denied` shows «No se conectó TikTok…».
5. **Desconectar TikTok** deletes the row without calling TikTok; publications stay; the block reads «TikTok no conectado» (or the empty state) and «Desconectaste TikTok.» is announced; a failed delete shows «No pudimos desconectar TikTok…».
6. Each connection state of the product table renders its texts and actions; a failed connection read shows «No pudimos ver tu conexión con TikTok.» while the weekly body is unaffected.
**Tests:** the connection use case, presentation and route tests of §14; integration tests for the callback path, the cookie, two tabs and the screen read without the access.
**Depends on:** T0.

### T3. Background import, daily run and failure record

**Scope:** `importSocialAccountVideos`, `recordSocialAccountImportFailure`, `requestSocialAccountImports`; `social-import-repository.ts` (connection for import, marks, refreshed access, page upsert, listing); `import-composition.ts`; registration in `src/composition/event-handlers.ts`, `scheduled-jobs.ts` and `worker.ts`; logs of §13 for the import.
**Out of scope:** connecting and the screen (T2), the adapter (T1).
**Acceptance criteria:**
1. With a fake network listing 47 videos, one handler run leaves 47 TikTok video publications and the connection with `firstImportCompletedAt` and `lastImportSucceededAt` set; a second run with views changed from 4 600 to 5 200 updates that row and still leaves 47.
2. A run that saves the first page (20) and then fails four times leaves 20 publications and `lastImportFailedAt` set through the dead letter; the next run adds 27 and clears the failure.
3. A page answered once with a rate limit of 5 s is requested again after the wait and the run completes; a third rate limit in one attempt fails it retryably.
4. A second run where no count changed writes no publication row (`unchanged` = 47).
5. A refresh answering `invalid_grant` turns the connection to `reconnect` with no access, keeps every publication, and the next daily run skips it.
6. The daily run publishes one event per connected row of every company, each inside that company's context, and none for `reconnect` rows or rows already imported since 00:00 Lima that day; a retry of the job republishes only for the stores not yet imported; an event older than the connection's last success completes without calling the network.
**Tests:** the import use case, dead letter, daily run and registration tests of §14; integration tests for the upsert (changed and unchanged), isolation of the same video id across companies, partial pages and the retry policy.
**Depends on:** T0.

### T4. Web journey

**Scope:** fake TikTok in `tests/e2e/server-setup.ts` (its authorize page redirects to the test server's `/tiktok/callback`, with `TIKTOK_REDIRECT_URI` set to that URL) and `PUBLICATION_WEEKS_CACHE_SECONDS=0` for the E2E server, so the reload after the import does not see the «no publications» body cached by the return's load; `tests/e2e/social-account-import.spec.ts`.
**Out of scope:** behavior changes (fixes found by the journey go back to the task that owns the file); promoting the drafts into `docs/` or deleting them, which a separate documentation step does after verification.
**Acceptance criteria:**
1. The E2E journey connects through the fake, runs the import, reloads and sees «TikTok conectado» with the imported weeks.
2. `scripts/ci.sh` passes on the integration branch.
**Tests:** the web E2E of §14.
**Depends on:** T1, T2, T3.

### Final verification

The pending manual checks of §14, run with the founder's development-mode app; results (including whether a photo post appeared and the observed token lifetimes) go in the pull request description.

## 17. Questions decided by the review gate

No question was open with the founder in any round; the «Decided unless objected» list (§2) was accepted by the gate. To be confirmed by the founder in the pull request.

| Round | Reviewer | Verdict | Outcome |
| --- | --- | --- | --- |
| 1 (04/12/2026) | Architecture (design) | Rejected, 1 blocker | The callback inside the private layouts was redirected to `/<locale>/tiktok/callback` and answered 404. Decided: a top-level route that resolves its own session, `Path=/` cookie carrying the starting locale. Discarded: registering it in both private layouts (the middleware still rewrites the non-localized path). |
| 1 (04/12/2026) | Performance | Rejected, 1 blocker | No bound on TikTok's call rate. Decided: an in-process pacer of 250 ms per process plus wait-and-retry of the same page on 429. Discarded: a distributed limiter, too much machinery for a handful of accounts and one worker replica. |
| 2 (04/12/2026) | Architecture (design) | Approved | Suggestions applied: corrected daily-run retry claim, T0 owns `tests/e2e/social-publications.spec.ts`, `offersDuration` unchanged, callback mirrors the middleware's failure paths, test of the return result's announcements and focus. |
| 2 (04/12/2026) | Performance | Approved | Suggestions applied: daily run filters stores already imported since 00:00 Lima (discarded: per-attempt state of failed publishes), `Retry-After` capped at 120 s and never past the attempt deadline, E2E disables the weekly cache, loader starts the weekly read first, capacity formula with the pacer term, upsert skips empty pages and counts unchanged from valid rows. |

Deferred items with real risk, for the founder to decide whether they get a Todoist task (none created):
- An account whose whole history does not fit one 840 s attempt never completes its import (§15); stores have hundreds of videos today.
- A rotated refresh token that fails to save sends the store to «Reconecta TikTok» (§15).
- No notice outside the panel when the access ends (product draft, «Out of this version»).
