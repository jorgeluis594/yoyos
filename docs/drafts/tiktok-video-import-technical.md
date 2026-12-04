# TikTok video import: technical design

**Status:** design closed, pending implementation. Based on `docs/drafts/tiktok-video-import.md`. Base: `jorgeluis594/publicaciones-v1-importar-los-videos-de` at `523011ca`.

## 1. Technical goal

A store connects one TikTok account from **Publicaciones en redes** through TikTok Login Kit for Web (OAuth 2.0 authorization code). Core keeps the account's access sealed per company, imports every public video of the account as a `SocialPublication` (`channel = "tiktok"`, `contentType = "video"`) in a background job after connecting, and refreshes the access and the views and shares once a day from the worker. A rejected access turns the connection to Reconnect; transient failures retry with a cap and end in a recorded, visible failure. The access never leaves core.

```text
browser ──POST intent=connect──▶ web action ──302──▶ TikTok authorize screen
browser ◀──302 /social-publications?connection=…── GET /tiktok/callback ◀──302 code,state── TikTok
                                     │ exchange code, read profile (HTTP, no transaction open)
                                     │ upsert SocialAccountConnection (sealed access), commit
                                     └─ publish social_account_import_requested {companyId, connectionId}
worker cron 06:00 Lima ── list connected accounts (SECURITY DEFINER) ── publish social_account_import_requested per connection
worker handler import-social-account-videos (ordered per company):
  refresh access if near expiry ─▶ POST /v2/video/list/ page by page (20) ─▶ upsert page in its own tenant transaction
  last page ─▶ mark import succeeded | access rejected ─▶ Reconnect | 4th failed attempt ─▶ dead letter marks import failed
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Owning feature | `social-publications`. The connection exists only to feed publications and its block lives on the publications screen; a separate feature would only forward calls. |
| Naming | The network is named by its role in the core: port `SocialNetwork`, table `SocialAccountConnection`, events and log fields `social_account_*`. `tiktok` appears only as the identifying value `channel = "tiktok"`, in the adapter folder `infrastructure/tiktok/`, its own environment variables, composition and user-facing text. |
| Callback path | `GET /tiktok/callback`, the only path that carries the party's name: TikTok accepts only registered redirect URIs and the founder registered exactly `https://app.yoyos.lat/tiktok/callback`. The route file is named by role (`app/routes/social-account-callback.ts`) and calls the general use case. |
| Redirect URI per environment | `TIKTOK_REDIRECT_URI`, default `https://app.yoyos.lat/tiktok/callback`. The authorize request and the token exchange both send it, unchanged. Tests and E2E set it to the fake server flow (§15). Local development with a real TikTok account keeps the production URI and the developer replays the callback query on `localhost` (§14, manual checks). |
| Credential storage | The repository's pattern for a per-company third-party credential: sealed with AES-256-GCM (`sealToken`/`openToken`, today in `features/invoicing/infrastructure/token-seal.ts`) in a `BYTEA` column never selected by the screen read. The seal moves unchanged to `src/shared/infrastructure/token-seal.ts` because two features now use it. |
| Seal key | `SOCIAL_ACCOUNT_TOKEN_KEY` (base64 of 32 bytes), separate from `INVOICING_TOKEN_KEY`, so leaking or rotating one does not expose the other. Missing or wrong length: connecting answers «No pudimos abrir TikTok», imports fail retryably and log `TOKEN_KEY_MISSING`. |
| Connect request state | A sealed, `HttpOnly`, `SameSite=Lax` cookie `social_connect_request` holding `{ state, companyId, userId, expiresAt }`, sealed with the same key. Not persisted: a pending request is ephemeral (guide 7.6). Lifetime `SOCIAL_CONNECT_REQUEST_SECONDS` = 600 (initial value, adjustable). The callback always clears it. |
| PKCE | Not used: TikTok documents `code_verifier` only for mobile and desktop apps; the web flow authenticates with `client_secret` server side and `state`. |
| Scopes | `user.info.basic,video.list`. Authority for «permission granted» is the `scope` field of the token response, not the redirect's `scopes` parameter. |
| One connection per store | Unique `(companyId, channel)`. Connecting replaces the row with a new `id` in one `INSERT … ON CONFLICT DO UPDATE`, so a stale job of the previous grant finds nothing and does nothing. |
| Disconnect | Deletes the row (no history), then revokes the access at TikTok as a best effort after commit (5 s deadline). A failed revoke is logged and never shown. |
| Background import | One event `social_account_import_requested { companyId, connectionId }`, published after connecting and by the daily job; one handler `import-social-account-videos` in the worker. |
| Retries | Handler policy: 3 retries, 1 200 s apart, no backoff (4 attempts within one hour), `expireInSeconds` 900, heartbeat 30 s, concurrency 2 per worker process. Ordering key = `companyId`, so one import per store runs at a time; dead letter `record-social-account-import-failure` (3 retries, 30 s) marks the failed import on the connection. Initial values, adjustable through `SOCIAL_IMPORT_RETRIES` and `SOCIAL_IMPORT_RETRY_DELAY_SECONDS`. |
| Daily run | Scheduled job `request-social-account-imports`, cron `SOCIAL_IMPORT_CRON` = `0 6 * * *`, `America/Lima` (initial value, adjustable), default scheduled-job policy (3 retries, 300 s). It only publishes one event per connected account; the import runs in the handler. |
| Scheduled token refresh | Done by the daily run: each import first refreshes the access when it expires within 10 minutes. TikTok's documentation gives 2 h for the access token in text and 24 h in its examples, so a run 24 h after the previous one practically always refreshes; each refresh rotates the refresh token (180 days in text, 365 in examples), so a store connected daily never reaches the refresh token's expiry. No separate refresh job: it would be a second writer of the same rotating token. |
| What each run reads | The whole public video list, newest first, 20 per page (`max_count` 20, `cursor` in ms), so every run adds new videos and updates the counts of all listed ones. Every attempt starts from the first page; upserts make it idempotent. |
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
}>;
```

### 5.1 `startSocialAccountConnection`

- Input: `{ channel: SocialChannel }` (`"tiktok"`, the only supported value; any other answers `CHANNEL_NOT_SUPPORTED`).
- Access: `ConnectionAccess` from the private session.
- Deps:
  - `newState: () => string` (32 random bytes, base64url)
  - `clock: () => Date`
  - `requestSeconds: number`
  - `sealRequest: (request: ConnectRequest) => Result<string, TokenSealUnavailable>`
  - `authorizationUrl: (state: string) => Result<URL, SocialNetworkError>`
- Output: `{ redirectTo: URL; requestCookie: string }`.
- Errors: `CHANNEL_NOT_SUPPORTED`, `SOCIAL_NETWORK_UNCONFIGURED`, `TOKEN_SEAL_UNAVAILABLE`.
- Flow: 1) build `ConnectRequest { state, companyId, userId, expiresAt = now + requestSeconds }`; 2) seal it; 3) build the authorize URL with `client_key`, `scope`, `response_type=code`, `redirect_uri`, `state`; 4) return both. No database access.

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
- Output: `SocialAccountConnected { connectionId; displayName }`.
- Errors (each maps to one result of the product's table): `CONNECT_REQUEST_EXPIRED` (cookie missing, unreadable, expired, `state` differs, or another company or user), `CONNECTION_CANCELLED` (`error` present, including `access_denied` and TikTok's «not eligible» answer for accounts without a role in development mode), `VIDEOS_PERMISSION_MISSING` (granted `scope` lacks `video.list`), `SOCIAL_NETWORK_UNAVAILABLE` / `SOCIAL_NETWORK_INVALID_RESPONSE` / `ACCESS_REJECTED` / `SOCIAL_NETWORK_UNCONFIGURED` (exchange or profile failed), `TOKEN_SEAL_UNAVAILABLE`, `PERSISTENCE_UNAVAILABLE`.
- Flow:
  1. Verify the request: open the cookie, compare `state` in constant time, check `expiresAt > now`, `companyId` and `userId` equal to access.
  2. If `error` is present → `CONNECTION_CANCELLED`. If `code` is missing → `CONNECT_REQUEST_EXPIRED`.
  3. Exchange the code (HTTP). If the granted scopes lack `video.list` → `VIDEOS_PERMISSION_MISSING`; nothing is stored and the just-granted access is revoked as a best effort.
  4. Read the profile (`open_id`, `display_name`) with the new access token (HTTP).
  5. Seal the access; in one short transaction, `saveConnection` upserts the row for `(companyId, channel)` with a new id, status `connected`, `firstImportCompletedAt`, `lastImportSucceededAt` and `lastImportFailedAt` `NULL`, `connectedByUserId`, `connectedAt = now`.
  6. After commit, `requestImport`. A failed publication does not fail the connection: it is logged (`social_account_import_request_failed`) and the next daily run imports the account (it lists every connected row, first import completed or not).
  7. Return the connection id and display name.

### 5.3 `disconnectSocialAccount`

- Input: `{ channel: SocialChannel }`. Access: `ConnectionAccess`.
- Deps: `transaction`; `deleteConnection: (channel) => Promise<Result<RemovedConnection | null, PersistenceError>>` (returns the id and sealed access of the deleted row); `openAccess: (sealed) => Result<StoredAccess, TokenUnreadable>`; `revokeAccess: (accessToken) => Promise<Result<void, SocialNetworkError>>`.
- Output: `{ disconnected: boolean }` (`false` when nothing was connected: answered as success, product rule «already disconnected in another tab»).
- Errors: `PERSISTENCE_UNAVAILABLE`.
- Flow: 1) delete the row in one statement; 2) after commit, if the row had an access, open it and revoke (5 s deadline); a revoke or open failure is logged as `social_account_access_revoke_failed` and the result is still success.

### 5.4 `readSocialAccountConnection`

- Input: `{ channel: SocialChannel }`. Access: `ConnectionAccess`.
- Deps: `findConnectionView: (channel) => Promise<Result<SocialAccountConnectionView | null, PersistenceError | InvalidStoredData>>` (never selects `access`).
- Output: `SocialConnectionState` (§6.1).
- Errors: `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.
- Flow: one read outside any cache; map the row to the state with the pure `connectionState(row)`.

### 5.5 `importSocialAccountVideos` (event handler)

- Input: event payload `{ companyId; connectionId }`; context `{ signal; attempt }`. Runs inside `withTenantIsolation(companyId)` (worker).
- Deps:
  - `clock`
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
- Errors returned to the bus: `retryable: true` for `SOCIAL_NETWORK_UNAVAILABLE`, `SOCIAL_NETWORK_RATE_LIMITED`, `SOCIAL_NETWORK_INVALID_RESPONSE`, `SOCIAL_NETWORK_UNCONFIGURED`, `TOKEN_KEY_MISSING`, `PERSISTENCE_UNAVAILABLE`; nothing else fails the job.
- Flow:
  1. Load the connection by id. Missing (disconnected or replaced by a reconnect) or status `reconnect` → `ok`, logged as skipped.
  2. Open the access. Unreadable with a configured key (rotated key, corrupted bytes) → `markAccessEnded`, `ok`.
  3. If `accessExpiresAt ≤ now + 10 min`, refresh: `ACCESS_REJECTED` (`invalid_grant`) → `markAccessEnded`, `ok`; other failure → retryable error; success → seal and `saveRefreshedAccess` in its own short transaction immediately.
  4. Page loop with `cursor = null`: `listVideos`. `ACCESS_REJECTED` (`access_token_invalid` after one refresh-and-retry, or `scope_not_authorized`) → `markAccessEnded`, `ok`. Other failure → retryable error (pages already saved stay). Each item goes through `importedPublication(item)` (§6.2); valid ones are upserted in one transaction per page; invalid ones are counted and logged. Stop when `hasMore` is false. A page whose `cursor` does not move below the previous one is `SOCIAL_NETWORK_INVALID_RESPONSE`.
  5. `markImportSucceeded(connectionId, now)`: `firstImportCompletedAt = COALESCE(firstImportCompletedAt, now)`, `lastImportSucceededAt = now`, `lastImportFailedAt = NULL`, by id.
  6. Log the summary.

### 5.6 `recordSocialAccountImportFailure` (dead-letter handler)

- Input: the source payload. Deps: `markImportFailed: (connectionId, at) => Promise<Result<null, PersistenceError>>` (`UPDATE … SET lastImportFailedAt = now WHERE id = $connectionId`).
- Flow: write, log `social_account_import_failed` (error). No row (disconnected meanwhile) is success. Its success makes the provider delete the failed source job and release the company's ordering key.

### 5.7 `requestSocialAccountImports` (scheduled job)

- Deps: `listConnectedAccounts: () => Promise<Result<readonly { companyId; connectionId }[], PersistenceError>>` (the `SECURITY DEFINER` function, through `systemPrisma`); `requestImport`.
- Flow: list, publish one event per connection; publication failures are counted and logged per connection; if any failed, the job returns `retryable: true` (its retry publishes again for every connection: duplicates are harmless, the ordering key serializes them and the upsert is idempotent).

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
export type GrantedAccess = Readonly<{ accessToken: string; accessExpiresAt: Date; refreshToken: string; refreshExpiresAt: Date; accountId: string; scopes: readonly string[] }>;
export type StoredAccess = Pick<GrantedAccess, "accessToken" | "accessExpiresAt" | "refreshToken" | "refreshExpiresAt">;
export type SealedAccess = Uint8Array & { readonly __brand: "SealedAccess" };
export type ConnectRequest = Readonly<{ state: string; companyId: CompanyId; userId: string; expiresAt: Date }>;
export type SocialAccountProfile = Readonly<{ accountId: string; displayName: string }>;
```

Justification: `GrantedAccess` is what the port returns and has no existing equivalent; `StoredAccess` is the sealed subset; `ConnectRequest` is the cookie content; `SocialAccountConnectionView` is the read model without the secret; `SocialConnectionState` replaces nullable pairs with a union (guide 3.5).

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
  revokeAccess: (accessToken: string) => Promise<Result<void, SocialNetworkError>>;
}>;
```

TikTok error mapping (in the adapter only): OAuth `invalid_grant` → `ACCESS_REJECTED` (`reason: "expired"`); API `access_token_invalid` (401) → `ACCESS_REJECTED` (`"revoked"`) after the use case's single refresh-and-retry; `scope_not_authorized` (401) → `ACCESS_REJECTED` (`"permission_missing"`); `rate_limit_exceeded` (429) → `SOCIAL_NETWORK_RATE_LIMITED`; `internal_error`, 5xx, timeouts, network errors, OAuth `server_error`/`temporarily_unavailable` → `SOCIAL_NETWORK_UNAVAILABLE`; a body that fails its schema, `invalid_params`, `scope_permission_missed` → `SOCIAL_NETWORK_INVALID_RESPONSE`; missing client key or secret → `SOCIAL_NETWORK_UNCONFIGURED`. The raw TikTok code travels only as `providerErrorCode` for logs.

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
CREATE FUNCTION public.list_connected_social_accounts()
RETURNS TABLE ("companyId" uuid, "connectionId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT c."companyId", c.id FROM public."SocialAccountConnection" c WHERE c.status = 'connected' $$;
REVOKE ALL ON FUNCTION public.list_connected_social_accounts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_connected_social_accounts() TO core_app;
```

Same `REVOKE`/`GRANT` as `list_companies_with_overdue_stock_deductions`.

### 7.2 `SocialPublication` (changed)

- `durationMinutes` → `durationSeconds INTEGER`, `CHECK ("durationSeconds" IS NULL OR "durationSeconds" BETWEEN 1 AND 86400)`. The old `CHECK` is dropped. Development rows with a duration are converted `× 60` in the same statement (`ALTER COLUMN … RENAME` then `UPDATE`), so no row breaks the new row parser.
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
RETURNING (xmax = 0) AS inserted;
```

Start, duration and format are never updated after the first insert. `saveCount` is never written. `companyId` comes from the column default under the tenant setting.

### 7.3 Row parser and repository

`social-publication-rows.ts` reads `durationSeconds` and `externalId`. `social-publication-repository.ts` writes `durationSeconds`. The weekly read does not select either column.

## 8. Contracts between applications

None. Mobile does not change, and the screen reads through the SSR loader. The loader's connection JSON is validated against `presentation/social-connection-json.ts` (non-strict response) like `publication-weeks-json.ts`. The return result travels as `?connection=<result>` with `result ∈ connected | cancelled | permission_missing | expired | failed`, parsed with a Zod enum; an unknown value shows nothing. The connect action's failure answers `{ connect: "start_failed" }` as action data.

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

## 10. Mobile

No change.

## 11. Transactions and concurrency

1. **Connect (callback):** HTTP calls first, no transaction. Then one tenant transaction with one statement: `INSERT … ON CONFLICT ("companyId", channel) DO UPDATE SET id = EXCLUDED.id, … ` (every column replaced). Two callbacks of two tabs serialize on the unique index; the last one wins and leaves one row (product rule). No lock beyond the index.
2. **Disconnect:** one `DELETE … WHERE channel = $1 RETURNING id, access` under the tenant. A concurrent import's later writes match no row.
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
| `infrastructure/tiktok/tiktok-social-network.ts` | New: the adapter (OAuth, user info, video list, revoke), wire schemas, error mapping |
| `infrastructure/tiktok/tiktok-env.ts` | New: `TIKTOK_*` variables |
| `infrastructure/tiktok/fake-tiktok-server.ts` | New: scriptable fake for integration and E2E |
| `presentation/social-connection-block.tsx`, `connect-result-alert.tsx`, `social-connection-json.ts` | New: block, return result, loader schema |
| `presentation/publication-weeks-screen.tsx` | Empty-state texts by connection state, footnote key |
| `composition.ts` | Connection operations (`socialAccounts.start`, `.complete`, `.disconnect`, `.read`) |
| `import-composition.ts` | New: import handler, dead letter, daily job (worker side), like `invoicing/receipt-composition.ts` |

Elsewhere:

| File | Change |
| --- | --- |
| `src/shared/infrastructure/token-seal.ts` | Moved from `features/invoicing/infrastructure/token-seal.ts` with its test; types `PlainToken`, `SealedToken`, `TokenSealUnavailable`, `TokenUnreadable` declared there; invoicing imports them |
| `src/composition/event-handlers.ts` | Registers `import-social-account-videos` |
| `src/composition/scheduled-jobs.ts`, `src/worker.ts` | Registers `request-social-account-imports` |
| `app/routes.ts` | `route("tiktok/callback", "routes/social-account-callback.ts", { id: "public-social-account-callback" })` inside the non-localized private layout |
| `app/routes/social-account-callback.ts` | New loader-only route: complete, clear the cookie, redirect to `/social-publications?connection=…` |
| `app/routes/social-publications.tsx` | Loader adds `connection` (awaited, fresh); action handles `intent=connect` (redirect with `Set-Cookie`) and `intent=disconnect` |
| `app/locales.ts` | `socialConnection.*` keys in `es` and `pt`; `publicationWeeks.noPublications` and the Publicaciones footnote line changed |
| `prisma/schema.prisma`, `prisma/migrations/<ts>_add_social_account_connections/` | §7 |
| `apps/core/.env.example`, `compose.yaml`, `compose.prod.yaml`, `apps/core/scripts/run-tests.sh` | §12.1 |
| `tests/e2e/server-setup.ts`, `tests/e2e/social-account-import.spec.ts` | Fake TikTok for E2E, the journey |
| `docs/social-publications.md` | Promotion on merge: connection, import, duration in seconds, external id, persistence (the model document) |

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
| `SOCIAL_ACCOUNT_TOKEN_KEY` | web, worker | none in prod; a test-only key in `compose.yaml` and `run-tests.sh` | Base64 of 32 bytes sealing accesses and connect requests |
| `SOCIAL_CONNECT_REQUEST_SECONDS` | web | `600` | Life of a connect request |
| `SOCIAL_IMPORT_CRON` | worker | `0 6 * * *` (America/Lima) | Daily run |
| `SOCIAL_IMPORT_RETRIES` / `SOCIAL_IMPORT_RETRY_DELAY_SECONDS` | web, worker (same registry) | `3` / `1200` | Import retry policy |

- `apps/core/.env.example`: every variable with a comment; client key and secret empty.
- `compose.yaml`: web and worker read secrets from `env_file: ./apps/core/.env`; `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` are **not** listed under `environment` (an empty default would blank the `.env` value). `SOCIAL_ACCOUNT_TOKEN_KEY` gets a test-only default under `environment` on web and worker, like `INVOICING_TOKEN_KEY`.
- `compose.prod.yaml`: web and worker list every variable with `:-` defaults (Coolify stores `:?` text literally); key, client key and secret default empty.
- `run-tests.sh`: exports the test key and points `TIKTOK_AUTH_URL`/`TIKTOK_API_URL` to the fake's port.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `social_account_connected` | info | complete use case, after commit | `["companyId","userId","connectionId","channel","durationMs"]` |
| `social_account_connect_rejected` | info | complete use case | `["companyId","userId","channel","reason"]` (`cancelled`, `permission_missing`, `expired`) |
| `social_account_connect_failed` | error | start and complete boundaries | `["companyId","userId","channel","stage","errorCode","providerErrorCode","durationMs"]` (`stage`: `start`, `exchange`, `profile`, `seal`, `persist`) |
| `social_account_import_request_failed` | error | complete use case, daily job | `["companyId","connectionId","trigger","errorCode"]` |
| `social_account_disconnected` | info | disconnect, after commit | `["companyId","userId","connectionId","channel"]` |
| `social_account_disconnect_failed` | error | disconnect boundary | `["companyId","userId","channel","errorCode"]` |
| `social_account_access_revoke_failed` | warn | disconnect, permission missing | `["companyId","connectionId","channel","errorCode","providerErrorCode"]` |
| `social_account_connection_read_failed` | error | read boundary | `["companyId","userId","errorCode"]` |
| `social_account_imports_requested` | info | daily job | `["connections","failed","durationMs"]` |
| `social_account_import_skipped` | info | import handler | `["companyId","connectionId","reason"]` (`not_found`, `reconnect`) |
| `social_account_import_completed` | info | import handler | `["companyId","connectionId","channel","attempt","pages","videos","inserted","updated","skipped","refreshed","durationMs"]` |
| `social_account_import_attempt_failed` | warn | import handler | `["companyId","connectionId","attempt","stage","errorCode","providerErrorCode","savedPages","durationMs"]` (`stage`: `open`, `refresh`, `list`, `persist`) |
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
- `test("starting a connection seals a request bound to the company and user and redirects to the authorize URL with state and both scopes")`
- `test("starting a connection without client key answers unconfigured and stores nothing")`
- `test("completing with a request from another user, another company, an expired request or a different state answers expired")`
- `test("completing with an error from the network answers cancelled and stores nothing")`
- `test("completing with granted scopes lacking the videos permission answers permission missing, stores nothing and revokes the access")`
- `test("completing saves a connected row with the sealed access and the display name, then requests the import")`
- `test("completing still succeeds when requesting the import fails")`
- `test("completing when the exchange fails answers could not finish and stores nothing")`
- `test("disconnecting deletes the connection and revokes its access after commit")`
- `test("disconnecting with nothing connected succeeds")`
- `test("disconnecting succeeds when revoking fails")`
- `test("importing walks every page and upserts each page separately")`
- `test("importing refreshes an access that expires within ten minutes and saves the rotated token before listing")`
- `test("importing marks the connection reconnect when the refresh is rejected")`
- `test("importing refreshes once and retries the page when the access token is rejected, then marks reconnect if rejected again")`
- `test("importing marks reconnect when the videos permission was removed")`
- `test("importing marks reconnect when the stored access cannot be opened with a configured key")`
- `test("importing fails retryably on rate limit, unavailable network, invalid response or a missing key, keeping the pages already saved")`
- `test("importing skips a connection that no longer exists or is in reconnect")`
- `test("importing fails retryably when the cursor does not move")`
- `test("importing marks the first import completed and the last success on the last page")`
- `test("the dead letter records the failed import on the connection")`
- `test("the daily run requests one import per connected account and fails retryably when a publication fails")`

Adapter mapping (pure):
- `test("maps TikTok's video object to a network video with create_time in seconds")`
- `test("maps invalid_grant, access_token_invalid, scope_not_authorized, rate_limit_exceeded and internal_error to their neutral codes")`
- `test("a token response without video.list in scope reports the granted scopes as returned")`
- `test("the authorize URL carries client_key, scope, response_type code, the configured redirect_uri and state")`

Presentation:
- `test("the empty state with no connection shows Conectar TikTok and no block")`
- `test("each connection state renders its title, text and actions from the product table")`
- `test("the updated time reads today or the date in Lima, never the browser's zone")`
- `test("the return result renders once and is removed from the address")`
- `test("Conectar TikTok shows progress and cannot be pressed twice")`
- `test("the disconnect modal is plain text and returns focus as specified")`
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
- `test("two companies never see each other's connection")`
- `test("the connected-accounts function lists only connected rows and returns only ids")`
- `test("the screen read never selects the sealed access")`
- `test("connecting twice from two tabs leaves one connection with the last grant")`
- `test("importing the same video twice updates views and shares and keeps start, duration and format")`
- `test("a refresh that does not return a count keeps the stored one and a returned zero stores zero")`
- `test("a manual publication without external id never collides with an imported one")`
- `test("an import page is written under the company's isolation and another company's video with the same id is a separate row")`
- `test("a failed attempt keeps the pages already saved and the retry adds the rest without duplicates")`
- `test("the import queue retries a failing import four times and the dead letter marks the failure")`
- `test("the TikTok adapter exchanges a code, reads the profile, lists videos with cursor and has_more, refreshes and revokes against the fake server")`
- `test("the TikTok adapter sends redirect_uri unchanged in the authorize URL and the token exchange")`
- `test("the callback route clears the request cookie and redirects with the result for each outcome")`
- `test("the connect action answers start_failed when the network is unconfigured")`
- `test("the seal moved to shared keeps opening tokens sealed before the move")`

### Web E2E (happy path)

- `test("an owner connects TikTok, the first import brings her videos and the block reads TikTok conectado after reloading")` (fake TikTok authorize page redirects to the test server's `/tiktok/callback`; the spec runs a consuming event runtime as `message-to-order.spec.ts` does)

### Pending manual checks

- With the founder's dev-mode app and a TikTok account with a role: connect from `app.yoyos.lat`; the success message names the account; after the import the publications match the account's public videos (count, dates, durations, views). Report in the PR whether any photo post appeared in the list and how it was recorded.
- Local development with real credentials: start on `localhost`, authorize on TikTok, then replace `https://app.yoyos.lat` with `http://localhost:<WEB_PORT>` in the address TikTok returns to; the connection completes (the exchange sends the registered URI, and the request cookie lives on `localhost`).
- A TikTok account without a role: TikTok refuses; the panel returns to the cancelled result or the back button leaves the button enabled.
- Untick `video.list` on TikTok's screen: permission-missing result, nothing stored.
- On a phone browser: whether TikTok hands off to its app and the callback lands in the same browser session.
- Remove Yoyos in TikTok's settings, then run the daily job by hand: the block turns to «Reconecta TikTok».
- Observed access and refresh lifetimes (`expires_in`, `refresh_expires_in`), reported in the PR.

## 15. Limits and checks during implementation

Verified against TikTok's official documentation on 04/12/2026 (developers.tiktok.com: `tiktok-api-v2-video-list`, `tiktok-api-v2-video-object`, `tiktok-api-v2-get-user-info`, `login-kit-web`, `oauth-get-a-user-access-token`, `oauth-refresh-a-user-access-token`, `oauth-revoke-a-user-access-token`, `tiktok-api-v2-error-handling`, `tiktok-api-v2-rate-limit`, `tiktok-api-scopes`, `add-a-sandbox`):

- Video list: `POST https://open.tiktokapis.com/v2/video/list/?fields=…`, body `{ cursor?: int64 (UTC ms), max_count?: int32 (default 10, max 20) }`, response `data.videos`, `data.cursor`, `data.has_more`, `error { code, message, log_id }` with `code: "ok"` on success. Lists the user's **public** videos sorted by `create_time` descending. The `fields` query parameter appears in examples but not in the parameter table: confirm when implementing.
- Video object: `id` (string), `create_time` (int64, UTC epoch seconds), `duration` (int32, seconds), `view_count` (int64), `share_count` (int32), plus `like_count`, `comment_count`, `title`, `video_description`, `cover_image_url`, `share_url`, `embed_link`, `height`, `width`, `is_aigc`. **No field distinguishes a photo post**; whether photo posts appear in the list at all is not documented. `view_count` is int64: values above the stored range are treated as unknown.
- User info: `GET /v2/user/info/?fields=open_id,display_name`; both under `user.info.basic` (`username` needs `user.info.profile`, not requested).
- OAuth web: authorize `https://www.tiktok.com/v2/auth/authorize/` with `client_key`, `scope` (comma separated), `response_type=code`, `redirect_uri`, `state`; success returns `code`, `scopes`, `state`; failure returns `error`, `error_description`. Redirect URIs: absolute `https`, no query, no fragment, at most 10. Token `POST /v2/oauth/token/` (form encoded) with `client_key`, `client_secret`, `code`, `grant_type=authorization_code`, `redirect_uri` (exactly the same); response `access_token`, `expires_in`, `refresh_token`, `refresh_expires_in`, `open_id`, `scope`, `token_type`. Refresh: `grant_type=refresh_token`; **a new refresh token replaces the old one, which stops working**. Revoke: `POST /v2/oauth/revoke/` with `token`. Lifetimes: the text says access 2 h and refresh 180 days, the examples show 86 400 s and 31 536 000 s; the design reads `expires_in` and `refresh_expires_in` and never hard-codes them.
- Errors: `access_token_invalid` (401), `scope_not_authorized` (401), `scope_permission_missed` (400), `rate_limit_exceeded` (429), `invalid_params` (400), `internal_error` (500); OAuth `error` values include `access_denied`, `invalid_grant`, `server_error`, `temporarily_unavailable`. The HTTP status of OAuth errors is not documented: the adapter decides by the `error` field.
- Rate limits: 600 requests per minute (sliding window) on `/v2/user/info/` and `/v2/video/list/`; whether per app or per user is not documented. Concurrency 2 per worker keeps a few hundred stores far below it.
- Sandbox: up to 10 target users can authorize; the Display API is not listed among sandbox restrictions.

Checks while implementing:
- Whether ancestor `middleware` of the private layout runs for the loader-only callback route in React Router; if not, the route resolves the session with the same helper the middleware uses.
- The `SameSite=Lax` request cookie reaches `/tiktok/callback` on the top-level redirect from TikTok in Chromium, Firefox and Safari.
- Prisma represents the `ON CONFLICT` upsert only as raw SQL; parameters stay typed and the statement is built with `Prisma.sql`, never string concatenation.

Explicitly left out: Meta APIs; lives, stories, saves, likes, comments, titles, covers, links; several accounts per store; an **Actualizar ahora** button; mobile; notices outside the panel; webhooks (TikTok's Display API has none for new videos); storing the import cursor between attempts (every attempt restarts at page 1, cheap and idempotent).

Known limitation: if a refresh succeeds at TikTok but saving the rotated refresh token fails, the store falls to «Reconecta TikTok» on the next attempt (the old refresh token no longer works). The save is a single statement right after the call, so the window is one database write.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 schema, contracts and seal
Wave 2:  T1 TikTok adapter and environment  ∥  T2 connection and screen  ∥  T3 background import
Wave 3:  T4 web journey and documentation
```

T1, T2 and T3 touch disjoint files: T1 owns `infrastructure/tiktok/`, `infrastructure/social-network.ts` and the environment files; T2 owns the connection use cases, `composition.ts`, presentation, routes and `app/locales.ts`; T3 owns the import use cases, `import-composition.ts`, `src/composition/event-handlers.ts`, `scheduled-jobs.ts` and `worker.ts`. T2 and T3 reach the network only through `configuredSocialNetwork` from T0, so they compile and test without T1.

### T0. Schema, contracts and shared seal

**Scope:** migration `add_social_account_connections` (§7: new table with CHECKs and forced RLS, `durationSeconds` with conversion, `externalId` and its unique index, `list_connected_social_accounts`); `schema.prisma`; duration and `externalId` changes in `domain/social-publication.ts`, row parser, repository, presentation schemas and their existing tests; new domain types (`social-account-connection.ts` with `connectionState`, `imported-video.ts` with `importedPublication`); port `application/social-network.ts`; `application/events.ts` and `infrastructure/event-payloads.ts`; `infrastructure/social-account-env.ts` and `infrastructure/access-seal.ts`; `infrastructure/social-network.ts` returning the unconfigured implementation; move `token-seal.ts` to `src/shared/infrastructure/` and update invoicing imports.
**Out of scope:** any HTTP call, route, screen, handler, job or environment file.
**Acceptance criteria:**
1. On a fresh database the migration applies; inserting a `connected` row without access, or two `tiktok` rows for one company, is refused; another company's row is invisible under `core_app`.
2. A development publication with `durationMinutes = 90` reads back as a live of 90 minutes after the migration.
3. `importedPublication` maps `{ id: "7301", create_time: 1764000000, duration: 15, view_count: 4600, share_count: 12 }` to a video starting at that second with 15 s, 4 600 views, 12 shares.
4. Invoicing tests stay green with the seal in its new place, and a token sealed before the move opens after it.
**Tests:** the domain tests of §14 for connection state, imported video and duration; migration integration tests; `the seal moved to shared keeps opening tokens sealed before the move`; existing social publication and invoicing suites.
**Depends on:** nothing.

### T1. TikTok adapter, fake server and environment

**Scope:** `infrastructure/tiktok/` (adapter implementing `SocialNetwork`, wire schemas, error mapping, `tiktok-env.ts`, `fake-tiktok-server.ts`); `infrastructure/social-network.ts` selects it when the variables are set; every variable of §12.1 in `apps/core/.env.example`, `compose.yaml`, `compose.prod.yaml` and `scripts/run-tests.sh`.
**Out of scope:** use cases, routes, screens, jobs. Any call to a real TikTok host in tests.
**Acceptance criteria:**
1. Against the fake: exchanging code `ok-code` returns an access with `scopes` `["user.info.basic","video.list"]`; listing 47 scripted videos returns pages of 20, 20 and 7 with `hasMore` false on the last.
2. The fake answering `{ error: { code: "access_token_invalid" } }` with 401 yields `ACCESS_REJECTED`; 429 yields `SOCIAL_NETWORK_RATE_LIMITED`; a timeout yields `SOCIAL_NETWORK_UNAVAILABLE`.
3. Without `TIKTOK_CLIENT_KEY`, `configuredSocialNetwork` answers `SOCIAL_NETWORK_UNCONFIGURED` on every operation.
4. `docker compose config` shows the variables on web and worker; client key and secret are not under `environment` in `compose.yaml`.
**Tests:** adapter mapping unit tests, adapter integration tests against the fake, `the TikTok adapter is used only when client key and secret are set`, the compose variables test.
**Depends on:** T0.

### T2. Connection lifecycle and screen

**Scope:** `startSocialAccountConnection`, `completeSocialAccountConnection`, `disconnectSocialAccount`, `readSocialAccountConnection`; `social-account-connection-repository.ts`; `composition.ts` (`socialAccounts`); callback route and its entry in `app/routes.ts`; loader and action of `app/routes/social-publications.tsx`; connection block, return result Alert, disconnect modal, empty-state texts per connection state, footnote change, `es` and `pt` texts in `app/locales.ts`; logs of §13 for these use cases.
**Out of scope:** the import handler and daily job (T3), the adapter (T1), E2E (T4).
**Acceptance criteria:**
1. A store with no publication and no connection sees «Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.» with **Conectar TikTok** and no block.
2. With a fake network, completing a connection for «Kira Store» stores one `connected` row with sealed access, publishes one `social_account_import_requested`, and redirects to `/social-publications?connection=connected`, which shows «Conectaste TikTok como Kira Store…» once and the block «Trayendo tus videos de TikTok».
3. A callback 11 minutes after starting shows «El enlace para conectar TikTok venció…» and stores nothing; one with `error=access_denied` shows «No se conectó TikTok…».
4. **Desconectar TikTok** deletes the row; publications stay; the block reads «TikTok no conectado» (or the empty state).
5. Each connection state of the product table renders its texts and actions; a failed connection read shows «No pudimos ver tu conexión con TikTok.» while the weekly body is unaffected.
**Tests:** the connection use case, presentation and route tests of §14; integration tests for two tabs, isolation and the screen read without the access.
**Depends on:** T0.

### T3. Background import, daily run and failure record

**Scope:** `importSocialAccountVideos`, `recordSocialAccountImportFailure`, `requestSocialAccountImports`; `social-import-repository.ts` (connection for import, marks, refreshed access, page upsert, listing); `import-composition.ts`; registration in `src/composition/event-handlers.ts`, `scheduled-jobs.ts` and `worker.ts`; logs of §13 for the import.
**Out of scope:** connecting and the screen (T2), the adapter (T1).
**Acceptance criteria:**
1. With a fake network listing 47 videos, one handler run leaves 47 TikTok video publications and the connection with `firstImportCompletedAt` and `lastImportSucceededAt` set; a second run with views changed from 4 600 to 5 200 updates that row and still leaves 47.
2. A run that saves the first page (20) and then fails four times leaves 20 publications and `lastImportFailedAt` set through the dead letter; the next run adds 27 and clears the failure.
3. A refresh answering `invalid_grant` turns the connection to `reconnect` with no access, keeps every publication, and the next daily run skips it.
4. The daily run publishes one event per connected row of every company and none for `reconnect` rows.
**Tests:** the import use case, dead letter, daily run and registration tests of §14; integration tests for the upsert, isolation, partial pages and the retry policy.
**Depends on:** T0.

### T4. Web journey and documentation

**Scope:** fake TikTok in `tests/e2e/server-setup.ts`; `tests/e2e/social-account-import.spec.ts`; promotion of both drafts into `docs/social-publications.md` (connection, import, duration in seconds, external id, persistence model, environment) per the Documentation skill, and deletion of the drafts; memory maintenance.
**Out of scope:** behavior changes; fixes found by the journey go back to the task that owns the file.
**Acceptance criteria:**
1. The E2E journey connects through the fake, runs the import, reloads and sees «TikTok conectado» with the imported weeks.
2. `scripts/ci.sh` passes on the integration branch.
3. `docs/social-publications.md` describes the connection, the import and the new columns, and `docs/drafts/tiktok-video-import*.md` no longer exist.
**Tests:** the web E2E of §14.
**Depends on:** T1, T2, T3.

### Final verification

The pending manual checks of §14, run with the founder's development-mode app; results (including whether a photo post appeared and the observed token lifetimes) go in the pull request description.
