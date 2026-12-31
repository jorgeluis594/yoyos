# Official WhatsApp connection on the web: technical design

**Status:** design closed, pending implementation. Starts from the [product definition](whatsapp-oficial-de-meta-conectar-el-num.md). Base: branch `whatsapp-oficial-de-meta-conectar-el-num`, commit `492bb1978`. Meta's documentation read on 2026-12-30; what it does not say is in [section 15](#15-limits-and-checks-during-implementation).

## 1. Technical goal

Core keeps, for each company, at most one messaging connection: its number, its identifiers at the provider, the sealed access while it is connected, and the date of the connection or of the cut. An administrator creates it by finishing the provider's signup window and deletes it from the web. A signed notice from the provider can only cut it. One number is connected in one company at a time, guaranteed by a database index.

```text
web screen ─▶ signup window (provider) ─▶ { code, account, number }
     │                                            │
     └────────── page action ◀────────────────────┘
                     │ exchange code ▶ read number ▶ seal ▶ subscribe to notices ▶ save
                     ▼
              MessagingConnection (one per company; number unique while connected)
                     ▲
provider ─▶ POST /messaging-channel/notices ─▶ prove signature ▶ keep only cuts ▶ cut if newer than the connection
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Feature folder | `apps/core/src/features/messaging-connection/`. It owns the screen's state, the connection and the notices. `whatsapp-link` (QR) and `chats` are not touched |
| Names | By role everywhere: `MessagingConnection`, `messagingProvider`, `signup window`, `notice`, `cut`. The provider's name appears only in `infrastructure/meta/`, its `META_*` variables, composition, tests and user-facing text |
| Applications | Core only. Nothing in `apps/mobile` or `shared/contracts` changes |
| Meta window version | Embedded Signup v5 (`extras: { version: "v5" }`), Graph `v27.0`. Coexistence is on by default in v5; v4 needs opt-in fields and has another message shape |
| Browser and server exchange | React Router loader and action of the page, like the TikTok connection. No JSON API route |
| What the browser sends is not trusted | The number, and that it belongs to the account, are read from the provider with the new access. The browser's values only say what to look for |
| A number that is not in the WhatsApp Business app | Refused (`is_on_biz_app` must be `true`): v5 does not document a way to restrict the window to app numbers |
| One number, one company | Partial unique index on the number while connected. No previous check across companies: it would not close the race |
| Notices | Handled in the request, without a queue: a few single-row updates, and answering `503` makes Meta retry for days |
| Notice types subscribed in Meta's app | Only `account_update`. Without subscribing `messages`, `history`, `smb_app_state_sync` and `smb_message_echoes`, Meta sends no buyer's content. The route also ignores any other type unread |
| Date of a connection | The instant core receives the finished signup, before calling the provider. The provider's notice time is compared with it. Meta does not settle whether a retried notice keeps its first time, so that is a [condition for the first client](#conditions-for-the-first-client) |
| Disconnecting | Deletes the row and does not call Meta. Meta offers no way to end a coexistence connection; removing the notice subscription late could silence another company that has just connected the number |
| Access | AES-256-GCM with the existing `token-seal.ts` and its own key `MESSAGING_CONNECTION_TOKEN_KEY`. This version only writes it; no function opens it |
| Permission | Existing `settings.manage`, which only administrators have |
| Business feature | Key `official_whatsapp`, constant `messagingConnectionFeature`. The key identifies the feature for the person who runs the command, like `whatsapp_history` |
| Page address | `/settings/messaging` |
| Deferred | Everything in [Out of this version](whatsapp-oficial-de-meta-conectar-el-num.md#out-of-this-version) |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Provider connection by an administrator (TikTok): use cases, sealed access, upsert, screen block, dialog, fake server | `apps/core/src/features/social-publications/` | Exists; it is the pattern. Its flow is a redirect with a cookie, so its use cases are not reused |
| `sealToken`, `openToken` | `src/shared/infrastructure/token-seal.ts` | Reused |
| Tenant scope and transaction | `src/shared/infrastructure/persistance.ts` (`withTenantIsolation`, `withinTransaction`) | Reused |
| Feature list and command; `isFeatureOn(companyId, feature)` | `src/features/business-features/` | One key is added |
| Page guards | `app/page-access.ts` (`requirePagePermission`, `requireActionPermission`, `requirePageFeature`) | Reused |
| Private menu, breadcrumb and active section | `app/routes/private-layout.tsx` | One entry is added |
| Deletion of a business | `src/features/account-deletion/infrastructure/company-tables.ts`, `tests/support/company-data-seed.ts` | One table is added |
| Focus after a state change | `social-publications/presentation/use-focus-destination.ts` | Moves to `src/shared/presentation/`: another feature may not import it where it is |
| `spacedPhone`: «+51 900 000 100» from the stored number | `src/shared/presentation/spaced-phone.ts` | Reused |
| Lost answers of a page action | `app/routes/lost-response.ts` | Reused |
| Incoming notices from a provider | — | None. No raw body parser and no signed route exists |
| Content-Security-Policy, Cross-Origin-Opener-Policy | — | Core sends neither, so Meta's script and window need no header change |
| Partial unique indexes kept only in migration SQL | For example `Branch_companyId_main_key` | Existing convention |
| Request log and New Relic | `src/shared/infrastructure/logger.ts`, `newrelic.cjs` | Log the route without its query and exclude `request.*` and `url.*`, so Meta's verification token is not recorded |

Paths are relative to `apps/core/` here and below unless they start with `docs/` or `compose`.

## 4. Gaps this design closes

1. No stored official connection, nor uniqueness of a number across companies ([7](#7-persistence)).
2. No operation to connect, read or disconnect it ([5](#5-use-cases)).
3. No adapter for Meta's Graph API nor for its signup window ([12](#12-code-organization)).
4. No route that receives and proves notices ([9](#9-events-and-cross-feature-integration)).
5. No screen, menu entry or feature key ([12](#12-code-organization)).

## 5. Use cases

All belong to `messaging-connection`. `access` is `ConnectionAccess = Readonly<{ companyId: CompanyId; userId: string }>`. `PersistenceError` is `{ code: "PERSISTENCE_UNAVAILABLE"; message; stage?; cause? }`, declared in the feature's `application/errors.ts` like in `social-publications`.

### `connectMessagingNumber`

```ts
export type ConnectMessagingNumberInput = Readonly<{ code: string; externalAccountId: string; externalNumberId: string }>;
export type ConnectMessagingNumberError =
  | Readonly<{ code: "NUMBER_TAKEN" | "NUMBER_NOT_ELIGIBLE"; message: string }>
  | MessagingProviderError
  | Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>
  | PersistenceError;
export type ConnectMessagingNumberDependencies = Readonly<{
  clock: () => Date;
  newId: () => MessagingConnectionId;
  exchangeCode: (code: string) => Promise<Result<GrantedAccess, MessagingProviderError>>;
  /** `null` when the account does not hold that number. An answer without an expected field is an error, never `null`. */
  readNumber: (query: Readonly<{ externalAccountId: string; externalNumberId: string; accessToken: string }>) =>
    Promise<Result<ProviderNumber | null, MessagingProviderError>>;
  subscribeToNotices: (query: Readonly<{ externalAccountId: string; accessToken: string }>) => Promise<Result<null, MessagingProviderError>>;
  sealAccess: (access: GrantedAccess) => Result<SealedAccess, Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>>;
  transaction: CompanyTransaction;
  saveConnection: (connection: NewMessagingConnection) =>
    Promise<Result<null, Readonly<{ code: "NUMBER_TAKEN"; message: string }> | PersistenceError>>;
  log: ConnectionLog;
}>;
// Output: Result<ConnectedMessagingNumber, ConnectMessagingNumberError>
```

1. Take `connectedAt = clock()`.
2. Exchange the code.
3. Read the number. `null`, or not in use in the business app, is `NUMBER_NOT_ELIGIBLE`.
4. Seal the access. It goes before subscribing, so a wrong key leaves nothing more at the provider.
5. Subscribe to the account's notices. It goes before saving so that a «Conectado» without notices cannot exist. It is idempotent and has no effect on another company that holds the number.
6. In a transaction, save the connection: insert it, or replace the company's row with a new id.
7. Return the connected number.

Any failure returns before step 6 or rolls it back, so the previous row, if any, stays the same. Nothing is undone at Meta: the subscription may be shared with the company that does hold the number.

### `readMessagingConnection`

- Input: none. Deps: `findConnectionView: () => Promise<Result<MessagingConnectionView | null, PersistenceError | InvalidStoredConnection>>`, `log`.
- Output: `Result<MessagingConnectionState, PersistenceError | InvalidStoredConnection>`. No row is `{ kind: "not_connected" }`.

### `disconnectMessagingNumber`

- Input: none. Deps: `transaction`, `deleteConnected: () => Promise<Result<MessagingConnectionId | null, PersistenceError>>`, `log`.
- Output: `Result<Readonly<{ disconnected: boolean }>, PersistenceError>`.
- Deletes the company's row only while it is `connected`. With nothing to delete it succeeds: an old screen that asks after a cut does not erase the cut's number and date.

### `cutMessagingConnection`

No person and no session: the trusted input is a proven notice.

```ts
export type ConnectionCut = Readonly<{ externalAccountId: string; cutAt: Date }>;
export type CutMessagingConnectionDependencies = Readonly<{
  findHolders: (externalAccountId: string) => Promise<Result<readonly Readonly<{ companyId: CompanyId; connectionId: MessagingConnectionId }>[], PersistenceError>>;
  isFeatureOn: (companyId: CompanyId) => Promise<Result<boolean, PersistenceError>>;
  /** Changes nothing when the connection is no longer connected or is not older than the cut. */
  markCut: (holder: Readonly<{ companyId: CompanyId; connectionId: MessagingConnectionId }>, cutAt: Date) => Promise<Result<boolean, PersistenceError>>;
  log: ConnectionLog;
}>;
// Output: Result<Readonly<{ cut: number }>, PersistenceError>
```

1. Find the companies connected with that provider account. With none, log that the cut matched nobody and succeed.
2. For each one, skip it when its feature is off, and log it.
3. Mark the cut: `disconnected`, access deleted, `disconnectedAt = cutAt`. When nothing changed because the connection is newer, or was already cut or removed, log it.
4. A persistence failure is returned, so the route asks for a retry; repeating is safe.

## 6. Domain and typing

`domain/messaging-connection.ts`:

```ts
export type MessagingConnectionId = string & { readonly __brand: "MessagingConnectionId" };
export type SealedAccess = Uint8Array<ArrayBuffer> & { readonly __brand: "SealedMessagingAccess" };

export type MessagingConnectionState =
  | Readonly<{ kind: "not_connected" }>
  | Readonly<{ kind: "connected"; phoneNumber: PhoneNumber; connectedAt: Date }>
  | Readonly<{ kind: "disconnected"; phoneNumber: PhoneNumber; disconnectedAt: Date }>;
```

| Type | Why an existing one does not work |
| --- | --- |
| `MessagingConnectionId` | Identifies one grant: a new one is made on every connection |
| `SealedAccess` | The brand of `social-publications` is internal to that feature |
| `MessagingConnectionState` | The three states of the product, each with its own date; no pair of nulls |
| `MessagingConnectionView` (`Pick` of the stored row without access and external ids) | What the screen read selects; it never carries the access |
| `GrantedAccess = { accessToken: string; accessExpiresAt: Date \| null }` | The result of the exchange. `null` means it does not expire |
| `ProviderNumber = { phoneNumber: PhoneNumber; usedInBusinessApp: boolean }` | Neutral reading of the provider's answer |
| `PhoneNumber` | Brand with `parsePhoneNumber(text): Result<PhoneNumber, …>`, which accepts only `+` and digits, validated with `internationalPhonePattern` of `@shared/phone`. It is the uniqueness key, so there is one written form. The adapter brings the provider's forms to it ([section 12](#12-code-organization)) |
| `MessagingProviderError` | Codes `PROVIDER_UNCONFIGURED`, `PROVIDER_UNAVAILABLE`, `PROVIDER_REJECTED`, `PROVIDER_INVALID_RESPONSE`, with an opaque `providerErrorCode` for the log only |

The rule «a cut counts only when it is newer than the connection» lives in one place, the condition of `markCut`: checked in the same statement that writes, it cannot cut a connection saved in between. It has no copy in the domain and is tested against the database.

`presentation/connection-json.ts` holds the page's schemas (Zod): the loader's connection (`unreadable`, `not_connected`, `connected`, `disconnected`, dates as ISO text), the action's input and its answer:

```ts
z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("connect"), result: z.enum(["connected", "number_taken", "failed"]) }),
  z.object({ intent: z.literal("disconnect"), result: z.enum(["disconnected", "failed"]) }),
]);
```

The identifiers sent by the browser are digits only (`/^\d{1,32}$/`), because they end in a provider URL; the code is 1 to 2048 characters.

## 7. Persistence

One new table. Migration `add_messaging_connection`, generated with the Prisma CLI, in one transaction with `SET LOCAL lock_timeout = '3s'` (its foreign key locks `Company`), like `add_social_account_connections`. No existing data changes.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` PK | New on every connection |
| `companyId` | `uuid`, default from `app.company_id`, FK `Company` `RESTRICT` | `UNIQUE`: one connection per company |
| `phoneNumber` | `varchar(16)` | International format; the uniqueness key |
| `externalAccountId`, `externalNumberId` | `varchar(64)` | Opaque. The first finds the company of a notice; the second is what later tasks need to read or send |
| `status` | `varchar(20)` | `connected`, `disconnected` |
| `access` | `bytea` null | Sealed JSON `{ accessToken, accessExpiresAt }` |
| `connectedAt` | `timestamptz(3)` | |
| `disconnectedAt` | `timestamptz(3)` null | |
| `updatedAt` | `timestamptz(3)` | |

- `CHECK`: `status` in its two values; `(status = 'connected') = (access IS NOT NULL)`; `(status = 'connected') = ("disconnectedAt" IS NULL)`; not empty texts. The second one makes criterion 19 a property of the table.
- `CREATE UNIQUE INDEX "MessagingConnection_phoneNumber_connected_key" ON "MessagingConnection"("phoneNumber") WHERE status = 'connected'`. It works across companies: row level security does not limit index checks. It reveals only that the number is taken, which the product accepts.
- Row level security enabled and forced, with the usual company policy.
- `public.find_connected_messaging_accounts(external_account text) RETURNS TABLE ("companyId" uuid, "connectionId" uuid)`, `SECURITY DEFINER`, `STABLE`, fixed `search_path`, `PUBLIC` revoked and execute granted to `core_app`. It returns only ids; each cut then runs under its company's isolation.
- `MessagingConnection` goes into `companyTables` and into the seed of `tests/support/company-data-seed.ts`.
- Rows are read with explicit columns, never `access`, and parsed with a strict Zod schema; an invalid one is `INVALID_STORED_DATA`.

Who connected it is not stored, as the product asks; the log has the `userId`.

## 9. Events and cross-feature integration

No event is published: nobody reacts to a connection in this version. A later feature asks `messagingConnection.read`; receiving, answering and sending add their own operations to this feature's composition.

**`GET /messaging-channel/notices`**, Meta's address check: with `hub.mode=subscribe` and the right `hub.verify_token` (constant-time comparison), `200` and `hub.challenge` as plain text; otherwise `403`.

**`POST /messaging-channel/notices`**, mounted in `app.ts` next to the other routes outside `/api`, with its own raw body parser (3 MB, Meta's maximum):

| Case | Answer |
| --- | --- |
| Signature `X-Hub-Signature-256` missing, wrong, or no app secret configured | `403`; the body is not parsed |
| Proven, and every cut applied or not applicable | `200` |
| Proven, and a cut could not be read or saved in the database | `503`, so Meta retries |
| Proven and not readable | `200` and an error log: a retry brings the same body |

The signature is HMAC-SHA256 of the raw bytes with the app secret, compared in constant time.

The adapter `infrastructure/meta/notices.ts` turns the body into `{ cuts: ConnectionCut[]; ignored: number; invalid: number }`. The use case never sees a Meta value:

| `account_update` event | Result |
| --- | --- |
| `PARTNER_REMOVED`, any reason or none | Cut |
| `PARTNER_APP_UNINSTALLED` with our app id | Cut: the business removed Yoyos in Meta's settings and the access is dead |
| `ACCOUNT_OFFBOARDED`, `ACCOUNT_DELETED` | Cut |
| `DISABLED_UPDATE` with `waba_ban_state` `DISABLE` | Cut |
| `DISABLED_UPDATE` with `SCHEDULE_FOR_DISABLE` or `REINSTATE`, `ACCOUNT_RECONNECTED`, `PARTNER_ADDED`, `ACCOUNT_RESTRICTION`, `ACCOUNT_VIOLATION`, any other | Ignored |
| Any other notice type (`messages`, `history`, …) | Ignored without reading its content |

The account is `value.waba_info.waba_id` for the `PARTNER_*` events, where `entry.id` is another identifier, and `entry.id` for the rest. The time is `entry.time`, in seconds.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Core is down or the database fails while a cut arrives | Meta retries; WhatsApp's documentation says up to 7 days | «Desconectado» appears later, with the date of the cut |
| The cut arrives twice, or as two different events | The second finds the row disconnected | One cut, first date |
| An old cut arrives late, or again, after connecting again, with its first time | Older than `connectedAt` | None |
| The same, but Meta stamped the retry with the time of sending | Newer than `connectedAt`: it cuts the live connection and deletes its access | A false «Desconectado». Connecting again unlinks the QR, and orders are lost until it is scanned. Core cannot tell it from a real cut: no cut event carries another usable time. Rare (Meta must be retrying and the business connect again within those days), and accepted only under the [condition for the first client](#conditions-for-the-first-client) |
| A cut happens in the seconds between finishing the window and saving | No connected row, or an older time | A false «Conectado», with the product's manual correction. Accepted: the seller would have to remove it right then |
| The feature is off | Not applied | The product's false «Conectado» |

## 11. Transactions and concurrency

1. The provider calls happen before the transaction, never inside it.
2. `connect`: under the company's isolation, one `prisma.messagingConnection.upsert` by `companyId`. A unique violation on `phoneNumber` is `NUMBER_TAKEN` and rolls back; a violation on any other constraint is `PERSISTENCE_UNAVAILABLE`.
3. `disconnect`: one `DELETE … WHERE status = 'connected' RETURNING id`.
4. `markCut`: one `UPDATE … SET status = 'disconnected', access = NULL, "disconnectedAt" = $cutAt WHERE id = $id AND status = 'connected' AND "connectedAt" < $cutAt`.

| Two operations at once | Result |
| --- | --- |
| Two companies connect the same number | The index makes the second wait and refuses it |
| A company connects a number while its holder is being cut | If the cut commits first, it connects; if not, it is refused and trying again works |
| Two tabs of one company connect | The last one wins; one row. Accepted limit: if both are its first connection at exactly the same instant, one tab can very rarely be refused by the index of the number; the number stays connected and the screen shows «Conectado» |
| A cut against a new connection of the same company | The new one has another id and a later date, so it is not cut, within the limit of the notice's time in [section 9](#9-events-and-cross-feature-integration) |
| Disconnect against a cut | One of them finds no connected row and changes nothing |

No additional lock is used. A person who repeats the action repeats Meta's window with a new code, so no idempotency key is needed.

## 12. Code organization

```text
src/features/messaging-connection/
├── domain/messaging-connection.ts
├── application/
│   ├── connect-messaging-number.ts, read-messaging-connection.ts,
│   │   disconnect-messaging-number.ts, cut-messaging-connection.ts
│   └── errors.ts, messaging-provider.ts        # error and provider types
├── infrastructure/
│   ├── messaging-connection-repository.ts, messaging-connection-rows.ts
│   ├── messaging-connection-env.ts             # the seal key
│   └── meta/
│       ├── meta-env.ts, meta-messaging-provider.ts, meta-mapping.ts   # Graph API
│       ├── notices.ts                          # signature, address check, mapping to cuts
│       ├── signup-window.ts                    # browser only
│       └── fake-meta-server.ts                 # tests only
├── presentation/
│   ├── connection-json.ts, connection-date.ts
│   ├── messaging-connection-screen.tsx (+ stories)
│   └── notice-routes.ts
├── composition.ts                              # server
└── browser-composition.ts                      # exports openSignupWindow; imports no server code
```

`composition.ts` exports `messagingConnection = { signup, read, connect, disconnect }`, and `cutMessagingConnection` with the notice reader for the route. `signup` is `{ appId, configurationId, apiVersion } | null`: public values the loader gives to the browser, `null` when anything needed to connect is missing. The app secret, the verification token and the access never reach the loader.

**Provider calls** (`META_API_URL/<version>`, `redirect: "error"`, a time limit per operation, no retry):

| Operation | Call |
| --- | --- |
| `exchangeCode` | `GET /oauth/access_token` with the app id, the secret and the code. `expires_in` missing or `0` is «does not expire» |
| `readNumber`, 1 | `GET /{number}?fields=display_phone_number,is_on_biz_app`: the number and whether the app uses it. It is the only call for which Meta documents `is_on_biz_app` |
| `readNumber`, 2 | `GET /{account}/phone_numbers?fields=id&limit=100`: only whether the account holds that number id. It asks for the next pages with `paging.cursors.after`, stops on finding it, and reads 10 pages at most |
| `subscribeToNotices` | `POST /{account}/subscribed_apps` |

| Answer to `readNumber` | Result |
| --- | --- |
| `is_on_biz_app` is `false` | `usedInBusinessApp: false`, so `NUMBER_NOT_ELIGIBLE` |
| The last page is reached without the number | `null`, so `NUMBER_NOT_ELIGIBLE` |
| A field is missing or has another type, the number is not readable, or there are more than 10 pages | `PROVIDER_INVALID_RESPONSE`, logged as an error. A wrong assumption about Meta must not look like a number that is not eligible |

**Form of the number.** Meta says `display_phone_number` is in international format, and its examples write it both `15555555555` and `+1 631-555-5555`. `meta-mapping.ts` accepts an optional `+` and digits with spaces, hyphens, dots or parentheses; it keeps the digits, puts the `+` and calls `parsePhoneNumber`. Any other character is not readable. So `51900000100`, `+51 900 000 100` and `+51 900-000-100` are all `+51900000100`.

The fake server answers as Meta documents and not as the adapter would like: one number without `+` and with `is_on_biz_app`, the list without `is_on_biz_app` and in pages.

The number is not registered: Meta says to skip it for numbers of the app.

**Signup window** (`signup-window.ts`):

```ts
export type SignupOutcome =
  | Readonly<{ kind: "finished"; code: string; externalAccountId: string; externalNumberId: string }>
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "not_opened" }>
  | Readonly<{ kind: "incomplete" }>;
export type SignupWindow = Readonly<{ prepare: () => void; open: () => Promise<SignupOutcome> }>;
```

- `prepare` loads Meta's script when the screen shows a connect button, so pressing opens the window within the same gesture and the browser does not block it. The script is loaded on no other page, with `autoLogAppEvents: false`.
- The result is the callback of `FB.login` (the code) plus the window message `WA_EMBEDDED_SIGNUP` (the account and the number). Meta does not document their order, so the adapter waits for both, at most 3 s after the callback.
- The fields are those of v5: the account is the only element of `data.messaging_account_ids`, a list, and the number is `data.phone_number_id`, one text. `waba_id` belongs to older versions and is not read. A message without a number, or with none or several accounts, is not usable. Both `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` and `FINISH` count as finished; whether the app uses the number is decided by core.
- Messages are accepted only from an `https` origin whose host is `facebook.com` or ends in `.facebook.com`. `endsWith("facebook.com")`, as in Meta's sample, would accept another domain.

| What arrives | Outcome |
| --- | --- |
| Code and a finish message with exactly one account and one number | `finished` |
| No code and no finish message, also after an error Meta explained in its window | `cancelled` |
| A finish message without code, or a code without a usable message | `incomplete` |
| The script does not load in 10 s, `signup` is `null`, or the browser returns no window | `not_opened`. The next press loads the script again |

The blocked window is detected by observing the result of `window.open` during the call to `FB.login`, restored right after.

**Page** `app/routes/messaging-connection.tsx`, registered twice in `routes.ts` (public and localized) inside `private-section.tsx`:

- Loader: `requirePagePermission(context, "settings.manage")`, `requirePageFeature`, the connection, `signup` and the company's name. A failed read is `unreadable`, never `not_connected`.
- Action: `requireActionPermission`, `requirePageFeature`, input validation, use case. It answers `200` with the outcome also on failure, because React Router reads the loader again only after a successful answer and the product shows the real state after any failure.
- `clientAction`: a lost answer becomes `failed`, with status `200` when the browser has a connection (the loader is read again) and `lostResponseStatus` without it (reading would replace the screen).
- The screen shows a connect error only if the state read is not `connected`, and a disconnect error only if it still is. So a save whose answer was lost shows «Conectado» and no error.

| Outcome | Text |
| --- | --- |
| `not_opened` | «No pudimos abrir la ventana de Meta…» |
| `number_taken` | «Este número ya está conectado en otro negocio de Yoyos.» |
| `incomplete`, `failed` | «No pudimos conectar tu WhatsApp…» |
| `cancelled`, or **Mantener conectado** in the dialog | None |
| Disconnect `failed` | «No pudimos desconectar WhatsApp. Inténtalo otra vez.» It stays «Conectado» |

The number is written with `spacedPhone`. The dates are written with `salesTimeZone`, day, short month without a dot and year. Texts live in `app/locales.ts` under `messagingConnection`, in Spanish and Portuguese.

**Changes to existing files**

| File | Change |
| --- | --- |
| `prisma/schema.prisma` | Model and relation in `Company` |
| `src/features/business-features/domain/feature.ts`, `composition.ts`, `presentation/features-command.test.ts` | The feature; the test compares the exact list |
| `src/features/account-deletion/infrastructure/company-tables.ts`, `tests/support/company-data-seed.ts` | The table |
| `src/app.ts` | Mounts the notice route |
| `app/routes.ts`, `app/routes/private-layout.tsx`, `app/locales.ts` | Page, menu entry with the feature and `settings.manage`, texts |
| `src/composition/page-permissions.integration.test.ts` | The page: `both("settings.manage")` |
| `.env.example`, `compose.yaml`, `compose.prod.yaml`, `scripts/run-tests.sh` | Variables, only for `web`: the worker does not use them |

| Variable | Initial value | Use |
| --- | --- | --- |
| `META_APP_ID`, `META_SIGNUP_CONFIGURATION_ID` | empty | Public; the window |
| `META_APP_SECRET` | empty | Exchange and signature |
| `META_NOTICE_VERIFY_TOKEN` | empty | Address check |
| `META_API_URL` | `https://graph.facebook.com` | The tests point it to the fake server |
| `META_API_VERSION` | `v27.0` | Graph API and script |
| `META_TIMEOUT_MS` | `10000`, adjustable | Per operation of the provider; the whole of `readNumber` counts as one |
| `MESSAGING_CONNECTION_TOKEN_KEY` | empty; 32 bytes in base64 | Seal |

An empty value counts as missing and leaves the feature unconfigured without stopping the startup; a malformed `META_*` one stops it. A malformed `MESSAGING_CONNECTION_TOKEN_KEY` does not: it logs an error without the value and leaves only this feature unconfigured, like the invoicing and TikTok keys, because a badly pasted key of an optional feature must not stop Yoyos. In `compose.yaml` the empty ones are not listed, as with TikTok, so they do not blank the `env_file`; in `compose.prod.yaml` they use `:-`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `messaging_connection_connected` | info | `connectMessagingNumber`, after commit | `["companyId","userId","connectionId","accessExpires","durationMs"]` |
| `messaging_connection_rejected` | info | `connectMessagingNumber` | `["companyId","userId","reason"]`, reason `number_taken` or `number_not_eligible` |
| `messaging_connection_connect_failed` | error | `connectMessagingNumber` | `["companyId","userId","stage","errorCode","providerErrorCode","durationMs"]`, stage `exchange`, `number`, `seal`, `subscribe` or `persist` |
| `messaging_connection_read_failed` | error | `readMessagingConnection` | `["companyId","userId","errorCode"]` |
| `messaging_connection_disconnected` | info | `disconnectMessagingNumber`, after commit | `["companyId","userId","connectionId"]` |
| `messaging_connection_disconnect_failed` | error | `disconnectMessagingNumber` | `["companyId","userId","errorCode"]` |
| `messaging_connection_cut` | info | `cutMessagingConnection`, after commit | `["companyId","connectionId"]` |
| `messaging_connection_cut_skipped` | info | `cutMessagingConnection` | `["companyId","connectionId","reason"]`, reason `no_connection` (without ids), `feature_off` or `not_applied`: the connection is newer than the cut, or was already cut or removed when writing. A run of `no_connection` while businesses see «Conectado» reveals a wrong reading of the account |
| `messaging_connection_cut_failed` | error | `cutMessagingConnection` | `["companyId","connectionId","stage","errorCode"]`, without company when finding the holders fails |
| `messaging_notice_refused` | warn | Notice route | `["reason"]`, reason `unsigned`, `wrong_signature` or `unconfigured` |
| `messaging_notice_invalid` | error | Notice route | `["invalidCount"]` |
| `messaging_connection_token_key_invalid` | error | Startup, reading `MESSAGING_CONNECTION_TOKEN_KEY` | `["variable","reason"]`, reason `wrong_length`. Never the value |

Never logged: the access, the code, the app secret, the verification token, the number, the identifiers at Meta, the body of a notice. `accessExpires` is a boolean: `true` reveals a wrong configuration in Meta before the access ends.

## 14. Tests

**Unit**

- `test("the provider's number with or without plus sign, spaces and hyphens is one number")`
- `test("a number with letters is refused as an unreadable answer")`
- `test("connects the number and saves its access sealed")`
- `test("keeps the previous state when the provider fails at any step before saving")`
- `test("does not subscribe to notices when the access cannot be sealed")`
- `test("refuses a number that is not in the account or is not used in the business app")`
- `test("says the number is taken when another company holds it")`
- `test("a failed read is never reported as not connected")`
- `test("a cut skips a company whose feature is off and says so in the log")`
- `test("a cut of an account nobody has connected succeeds and is logged")`
- `test("a cut that cannot be saved is reported as a failure so it is retried")`
- `test("logs of a failed connection carry neither the code nor the access")`
- `test("maps each account notice to a cut or to nothing")` (table of [section 9](#9-events-and-cross-feature-integration))
- `test("takes the account of a removed partner from its own field and not from the entry")`
- `test("ignores that our app was uninstalled when the notice names another app")`
- `test("a readable cut is kept when another notice of the same delivery is not readable")`
- `test("reads the Meta variables, treats empty ones as missing and refuses a malformed one")`
- `test("finishes with the code and the message in either order")`
- `test("takes the account and the number from the message of the current version and treats several accounts or no number as incomplete")`
- `test("closing the window is a cancellation and finishing without a code is incomplete")`
- `test("ignores a signup message from an origin that only ends like Meta's")`
- `test("says the window did not open when the script fails or the browser blocks it, and loads it again on the next press")`
- `test("shows each state with its number, date and action in Spanish and Portuguese")`
- `test("a connection that could not be read offers to retry and never to connect")`
- `test("the button says it is connecting and cannot be pressed twice")`
- `test("hides the failure when the state read afterwards is connected")`
- `test("a failed disconnection says so and keeps the number connected")`
- `test("keeping it connected closes the dialog and changes nothing")`
- `test("keeps the number and date of the cut when connecting again fails")`
- `test("focus goes to the button of the new state, or back to the one pressed after a failure or a cancellation")`

**Core integration**

- `test("saves one connection per company and replaces it with a new id")`
- `test("two companies that connect the same number at once leave one connected and refuse the other")`
- `test("a number whose connection was cut can be connected by another company")`
- `test("a failed attempt against a held number changes neither company")`
- `test("a cut deletes the access and keeps the number and its date")`
- `test("the second notice of a cut keeps the first date")`
- `test("a cut older than the connection or of the same instant leaves it connected")`
- `test("disconnecting deletes the row, and after a cut leaves the cut as it was")`
- `test("a company cannot read, cut or delete the connection of another")`
- `test("the provider adapter exchanges the code, finds the number in its account and subscribes to notices")`
- `test("the provider adapter finds a number that is on the second page of its account")`
- `test("the provider adapter reports an unreadable answer, not a refused number, when Meta omits whether the app uses it")`
- `test("the provider adapter turns a rejection, a time limit and an unreadable answer into their errors")`
- `test("deleting a business deletes its connection and frees the number")`
- `test("answers the address check only with the right token")`
- `test("a notice with a wrong or missing signature changes nothing and answers 403")`
- `test("a signed cut disconnects the business and answers 200")`
- `test("a message to the connected number stores nothing and answers 200")`
- `test("an account that came back or a sending limit changes nothing")`
- `test("answers 503 when the database is not available and applies the cut when it is sent again")`
- `test("the page and its action refuse a seller and a business with the feature off")`
- `test("what the page sends to the browser contains neither the access nor the app secret")`
- `test("the menu shows WhatsApp only to an administrator of a business with the feature on")`

**Web E2E**

- `test("an administrator connects WhatsApp, sees the number connected and disconnects it")`, with the fake Meta server, and Meta's script replaced through Playwright's `page.route`.

**Pending manual checks**, with Yoyos's number and the production app: the product's [checks](whatsapp-oficial-de-meta-conectar-el-num.md#checks-before-the-first-client) and the [conditions for the first client](#conditions-for-the-first-client).

## 15. Limits and checks during implementation

**Left out**

- Renewing or watching the access: nothing uses it yet, and it is stored with its expiry for the task that will.
- Removing the notice subscription when disconnecting or when saving fails, for the reason in [section 2](#2-decisions).
- A limit on requests to the notice route: an unproven one costs one hash and no database access.

**Configuration in Meta's app**, by whoever has it: a Facebook Login for Business configuration of the «WhatsApp Embedded Signup» variation, with `whatsapp_business_management` and `whatsapp_business_messaging` and an access that does not expire (Meta's quick template is of 60 days); `app.yoyos.lat` in the allowed domains and in the redirect addresses; the notice address with its verification token, subscribed only to `account_update`. Meta requires HTTPS, so the real window is not tried on `localhost`.

### Conditions for the first client

Meta's documentation does not settle these, and a test against the fake server cannot. They are tried with Yoyos's number and the production app, except the retried notice, which uses a test app, and **the feature is not switched on for any client until all pass**, together with the product's check 1 and Meta's approval of the permissions.

| Condition | How it is tried | If it fails |
| --- | --- | --- |
| **A real number connects** and is stored as `+51…`, complete | Finish the window with Yoyos's number and compare the screen with the phone | The mapping of `readNumber` is corrected; `errorCode` in the log says which part |
| **A retried notice keeps its first time.** WhatsApp's page says `entry.time` is «when the webhook was triggered» and the general Graph page «when it was sent» | With a Meta test app whose notice address points to a capture of our own. **First connect Yoyos's number through that test app**, because a cut reaches only the app that holds the connection. Then remove the connection on the phone, answer `503`, and compare `entry.time` of the first delivery and of the retry. The bodies are not kept | The feature stays off. The founder decides between accepting the limit and a design that asks Meta before cutting |
| **Connecting again is not followed by a late cut** of the previous permission | After **Volver a conectar**, «Conectado» is still there an hour and a day later | Same as above |
| **The connection lives with only `account_update` subscribed.** Meta asks for four types and only says that the others would be missed | «Conectado» and the notices still work the next day | Subscribe the four. The route already ignores them unread, but buyers' messages would reach core and be dropped |
| **The access does not expire** | `accessExpires` is `false` in the log of the connection | Correct the configuration in Meta and connect again |

### To check while implementing

| Check | If the answer is another one |
| --- | --- |
| Closing or blocking the window calls the callback of `FB.login`, and the window opens in the same press | Adjust `signup-window.ts`; the screen does not change |

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 ──┬─▶ Wave 2: T2 (notices)
             └─▶ Wave 2: T3 (screen)      T2 and T3 in parallel
```

3 tasks. Not fewer: T1 alone is some 1,900 lines, so it admits neither of the others; T2 (some 600) and T3 (some 1,100) share no file or folder of work, run in parallel, and together would exceed the limit. T1 is not a layer: it leaves the whole operation working against the fake provider, and both others need its table. It passes the usual 1,500 lines and is not split: nothing in it can leave without breaking that operation, and the two tasks that wait for it would wait for both halves.

The three touch different shared files. Only T1 edits the schema, the variables, the compose files and `scripts/run-tests.sh`; only T2 edits `src/app.ts`; only T3 edits the routes, the menu and the texts. T2 and T3 each add their own exports to `composition.ts`, which is the one expected merge.

### T1. Connect, read and disconnect the number

**Scope:** the migration with its table, index, policy and `find_connected_messaging_accounts`; domain; `connectMessagingNumber`, `readMessagingConnection` and `disconnectMessagingNumber`; repository; `meta-env.ts` with every variable of [section 12](#12-code-organization), Graph adapter and fake server; sealing; `composition.ts` with `signup`, `read`, `connect` and `disconnect`; the feature key; business deletion; variables in the example, compose and test script.

**Out of scope:** the notice route and the cut (T2); page, menu, texts and Meta's window (T3).

**Acceptance criteria:**

1. With the fake provider answering `51900000100`, without `+`, and the number on the second page of its account, connecting Tienda Demo stores one `connected` row whose `access` does not contain the token in clear, and reading returns `+51900000100` and the date. If the answer omits `is_on_biz_app`, it fails with `PROVIDER_INVALID_RESPONSE` and an error log, not as a refused number.
2. If the exchange, the number, the sealing, the subscription or the save fails, Tienda Demo stays as it was: without a row, or `disconnected` with its number and date.
3. With the number connected in Tienda Demo, business B gets `NUMBER_TAKEN` and Tienda Demo's row does not change. If both connect at once, exactly one stays connected.
4. If Tienda Demo is `disconnected`, B connects the number and both rows remain.
5. Disconnecting leaves no row; repeating it succeeds; over a `disconnected` row it changes nothing.
6. Deleting Tienda Demo with the command deletes its connection, and B can connect the number.
7. `pnpm features:switch on <companyId> official_whatsapp` switches the feature on.
8. No log of a connection contains the code, the token, the number or an identifier of Meta.

**Tests:** the unit ones of domain, connect, read and variables; the integration ones from «saves one connection per company» to «deleting a business deletes its connection», except the three about cuts.

**Files:** modifies `prisma/schema.prisma`, `src/features/business-features/{domain/feature,composition}.ts` and its `presentation/features-command.test.ts`, `src/features/account-deletion/infrastructure/company-tables.ts`, `tests/support/company-data-seed.ts`, `.env.example`, `scripts/run-tests.sh`, `compose.yaml`, `compose.prod.yaml`; creates the migration, `domain/`, `application/` (not the cut), `infrastructure/` (not `notices.ts` or `signup-window.ts`) and `composition.ts`. Pattern: `social-publications/application/complete-social-account-connection.ts`, `infrastructure/social-account-connection-repository.ts`, `infrastructure/tiktok/`, and migration `20261204214946_add_social_account_connections`.

**Implementation notes:** `find_connected_messaging_accounts` filters by `externalAccountId`, which no index of [section 7](#7-persistence) covers. The same migration creates `CREATE INDEX "MessagingConnection_externalAccountId_connected_idx" ON "MessagingConnection"("externalAccountId") WHERE status = 'connected'`, and the function repeats that condition. It does not start with `companyId` because the search is across companies. It is not unique: two companies can hold numbers of one account. `readNumber` sends its two calls at the same time, since neither needs the other's answer, and all its pages share one time limit of `META_TIMEOUT_MS` instead of one each: ten slow pages in a row would hold the seller's request for more than a minute. Passing it is `PROVIDER_UNAVAILABLE`.

**Review:** own — external integration, secrets, isolation between companies and concurrency.
**Depends on:** nothing.

### T2. Cut the connection with a proven notice

**Scope:** `cutMessagingConnection`, `findHolders` and `markCut` in the repository, `infrastructure/meta/notices.ts`, `presentation/notice-routes.ts`, its mount in `app.ts` and its export in `composition.ts`.

**Out of scope:** storing messages, queues, any change in the screen.

**Acceptance criteria:**

1. Tienda Demo connected on 30/12/2026; a signed `ACCOUNT_OFFBOARDED` of its account of 14/01/2027 arrives: the row is `disconnected`, with that date, its number and no access; the answer is `200`.
2. The same notice again, or a `PARTNER_REMOVED` of the same cut a minute later: the first date stays.
3. A cut from 10:00 that arrives when the connection is from 10:05: it stays `connected`.
4. Tienda Demo cut and B connected with the same account: Tienda Demo's old cut, repeated, changes neither.
5. `ACCOUNT_RECONNECTED`, a three-day `ACCOUNT_RESTRICTION`, and a buyer's message change no table and answer `200`.
6. A body with a changed byte, another secret or no signature: `403` and no change.
7. With the database stopped, `503`; sent again when it is back, the cut applies.
8. With the feature off, or with no company connected to that account, no row changes, the answer is `200` and the log says why.
9. The address check returns the challenge only with the right token.

**Tests:** the unit ones about cuts and notices; the integration ones of the cut (three) and from «answers the address check» to «answers 503».

**Files:** modifies `src/app.ts`, `infrastructure/messaging-connection-repository.ts`, `composition.ts`; creates the files of the scope with their tests. Pattern: `src/features/assistants/presentation/oauth-metadata-routes.ts` (route outside `/api`) and `src/features/social-publications/infrastructure/tiktok/tiktok-mapping.ts` (mapping).

**Review:** own — a public route without a session, signature check, and writes across companies.
**Depends on:** T1.

### T3. «WhatsApp» screen

**Scope:** the page with its loader, action and `clientAction`; the screen with its states, dialog, errors, focus and announcements, following the approved images; `signup-window.ts` and `browser-composition.ts`; menu entry between «Publicaciones en redes» and «Modalidades de entrega», with the chat icon of the images; texts in both languages; moving `use-focus-destination.ts` to `src/shared/presentation/`; stories and E2E.

**Out of scope:** any change in the use cases; the mobile app; refreshing an open screen by itself.

**Acceptance criteria:** those of the product numbered 1 to 5, 7, 11, 12 and 14, and:

1. With a row cut on 14/01/2027, the screen shows «WhatsApp cortó la conexión el 14 ene 2027» and **Volver a conectar**; closing Meta's window leaves it the same, with the focus on the button.
2. With Meta's script blocked: «No pudimos abrir la ventana de Meta. Inténtalo otra vez.», and pressing again tries to load it again.
3. The connection was saved and its answer was lost: the screen reads again and shows «Conectado» without an error.
4. **Desconectar** with the save failing: «No pudimos desconectar WhatsApp. Inténtalo otra vez.», and it stays «Conectado». **Mantener conectado** closes the dialog and nothing changes.
5. With the read failing: «No pudimos ver tu conexión con WhatsApp.» and **Reintentar**, without a connect button.
6. At 360 px the number, the badge, the date and the button are in that order, the number complete and the button full width.
7. In Portuguese, every text is the one of the product's table.

**Tests:** the unit ones of the window and the screen; the integration ones of the page and the menu; the E2E.

**Files:** modifies `app/routes.ts`, `app/routes/private-layout.tsx`, `app/locales.ts`, `src/composition/page-permissions.integration.test.ts`, `tests/e2e/server-setup.ts`, `composition.ts` if the page needs an export, and the imports of the moved hook in `social-publications`; creates `app/routes/messaging-connection.tsx`, `presentation/`, `signup-window.ts`, `browser-composition.ts` and `tests/e2e/messaging-connection.spec.ts`. Pattern: `app/routes/social-publications.tsx` and `social-publications/presentation/social-connection-block.tsx`.

**Review:** own — permissions, and a browser integration that receives a credential.
**Depends on:** T1.

### Final verification

- The whole branch with `scripts/ci.sh`; captures of the three states in Spanish and Portuguese, light, dark and 360 px, against the approved images.
- Documentation on the integration branch, in the same pull request: `docs/whatsapp.md` narrows its two decisions to the link by QR and gains the official connection, the procedure, the Meta configuration, the limit of the retried cut with its effect ([section 9](#9-events-and-cross-feature-integration)) and the [conditions for the first client](#conditions-for-the-first-client) as steps of the procedure, because the drafts are deleted; `docs/access.md` gains the feature in its table and the page under `settings.manage`; both drafts are deleted.
- After deploying, with the variables set and Yoyos's number: the product's checks and the [conditions for the first client](#conditions-for-the-first-client). The feature stays off for every client until **all** of these hold: the product's check 1, every condition of that table, the retried notice's time included, and Meta's approval of the app's permissions.

## Questions decided by the review gate

For the founder to confirm in the final pull request. The design left no question open; these three came from the coordinator.

1. **Is a live connection protected from a late or repeated notice?** Yes, by comparing the notice's time with the date of the connection, and by the connection's id; with one stated limit, a retry that Meta stamps when sending it. Reason: core cannot tell that retry from a real cut, it needs Meta to be retrying while the business connects again, and it is [tried before the first client](#conditions-for-the-first-client), with the feature off if it fails. Decided by: design reviewer. Discarded: accepting the limit without trying it, because a false cut makes the business connect again and lose the QR link; and leaving it unstated.
2. **Is subscribing only to `account_update` enough?** Yes: every cut the product names arrives in it. Whether the connection lives without the other three types is a condition for the first client. Reason: buyers' messages do not reach Yoyos while nothing uses them. Decided by: design reviewer. Discarded: subscribing the four types from the start, as Meta's guide asks, which would send Yoyos messages to drop; it stays as the way out if the condition fails.
3. **What remains if connecting fails halfway?** In Yoyos, nothing: the only write is the last step, and the previous state stays. In Meta, the authorization can stay, and the notice subscription if that step was reached. Reason: only the phone can end this kind of connection, and without a connected row a notice changes nothing. Decided by: design reviewer. Discarded: removing the subscription after a failure, because it is of the whole account and could silence another company that holds a number in it.

Routine decisions, accepted by the design reviewer without objections:

- Core subscribes only to account notices, so Meta sends no buyer's message to Yoyos while nothing uses them.
- Removing Yoyos from Meta's business settings also counts as a cut, although the product's table does not name it.
- A number that is not in the WhatsApp Business app is refused with the general error, even if Meta's window accepts it.
- **Desconectar** does not call Meta.
- The access has its own encryption key and must be configured in Meta as not expiring.
- The page uses the existing settings permission instead of a new one.
- The screen's address is `/settings/messaging`, without the brand.
