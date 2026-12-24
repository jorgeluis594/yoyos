# Customer signup by email: technical design

**Status:** design closed, pending implementation. Based on [the product definition](alta-de-clientes-por-correo-activar-la-c.md). Base: `c54468ef0`.

## 1. Technical goal

A request with the signup key creates or reuses an account that cannot sign in, issues one activation link and waits for the result of its email. The link opens a page that verifies the email, saves the password, creates the store when it applies and signs the person in.

```text
Ventas ── POST /api/account-signups ─▶ key ▶ data ▶ daily limit ▶ signUpAccount ─▶ user + AccountSignup ─▶ email
Person ── GET /activate-account?token= ─▶ checkActivationLink ─▶ form | already active | unusable | failed
Person ── POST /api/account-activations ─▶ activateAccount ─▶ password + verified email ─▶ invitations? ─▶ store ─▶ session
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core only. Mobile and `shared/contracts` do not change: nothing in the app consumes these routes |
| Owner | The `users` feature owns both intentions, because they create and change accounts. `src/composition/account-signups.ts` supplies companies, team and Better Auth, so `users` depends on none of them |
| Better Auth | Its configuration, verification and password recovery do not change. The activation is a separate process, as the product definition decides. Password hashing (`better-auth/crypto`) and sign-in (`auth.api.signInEmail`) are the library's |
| Link | `${BETTER_AUTH_URL}/activate-account?token=<signupId>.<secret>`. `signupId` is stable per account; `secret` is 32 random bytes, new on each signup |
| Secret at rest | Only its SHA-256 is stored. A copy of the database activates no account |
| Replaced and used links | Recognized by `signupId`, so an active account answers «already active» to any link sent to it without a table of links. The row stays after activation for this |
| Privacy of the link | It uses the query, like the recovery page, with `no-store` and `no-referrer`. Core and New Relic log no URL or query |
| Account active | `emailVerified` and a `credential` account with a password. Computed on each read, not stored |
| Daily limit | A counter per day in PostgreSQL, taken by one atomic statement before the signup writes |
| Store creation | After the activation commits, with the existing `registerCompany`. A failure never undoes the password |
| After activating | The page goes to `/dashboard`. The existing redirects lead to Inicio, to the invitation screen or to the company form |
| Key | `ACCOUNT_SIGNUP_KEY`, sent as `Authorization: Bearer`. Empty: off. Shorter than 32 characters: also off, with an error log at startup, so a weak key is never accepted |
| Initial values, adjustable | `ACCOUNT_SIGNUPS_PER_DAY=50`, `ACCOUNT_ACTIVATION_DAYS=3`, email wait of 10 seconds |
| Country and time zone | `PE` and `limaCalendarDay` are chosen in the composition file. Domain and application receive `storeCountry` and `dayOf` |

## 3. Verified current state

| Piece | Location (under `apps/core` unless it says otherwise) | State |
| --- | --- | --- |
| Better Auth 1.7.14 | `src/shared/infrastructure/auth.ts` | Requires a verified email to sign in, 8 to 128 characters, recovery in 30 minutes, no automatic sign-in after verification. Unchanged |
| Tables `user`, `account`, `session`, `verification` | `prisma/schema.prisma` | Global, without RLS. `user.email` is unique; `user.name` is `NOT NULL` and may be empty; `account` has no unique key on user and provider |
| Better Auth sign-in | library | Looks for a `credential` account whose `accountId` is the user's id |
| Better Auth `verification` | library | Deletes expired rows, so it cannot recognize an expired or used link. Not used here |
| Account emails | `src/features/users/composition.ts`, `infrastructure/emails/` | Sent without waiting. Unchanged |
| Bounded wait for an email | `src/features/team/infrastructure/emails/invitation-email.tsx` | 10 s race inside the invitation adapter. Extracted for reuse |
| Transport | `src/shared/emails/composition.ts` | `sendEmail`, reused |
| Company creation | `src/features/companies/registration-composition.ts` | `registerCompany({ userId, name, country })`: requires a verified email, idempotent for a linked account, publishes `company_created`. Reused |
| Valid invitations of an account | `src/features/team/composition.ts` | `accountInvitations(userId)`, through a database function that requires a verified email. Reused |
| Destination without a company | `app/private-access.ts`, `app/routes/register.tsx`, `app/routes/invitations.tsx` | `/dashboard` → `/register` → `/invitations?from=app`: offers invitations, **Reintentar** or the company form. Reused |
| Account pages | `app/routes/reset-password.tsx`, `app/components/ui/auth-layout.tsx`, `password-input.tsx`, `field.tsx` | Layout, show control and field errors. Reused |
| Page that calls JSON with `fetch` | `app/routes/invitations.tsx` and its exception in `eslint.config.js` | Pattern of the activation page |
| `/api` pipeline | `src/app.ts` | JSON parsing for all `/api`, then `loadApiAccess`, which reads `Authorization` as a mobile JWT |
| Daily limiter | `src/shared/infrastructure/fixed-window-limiter.ts` | In process memory: restarts on deploy. Not valid here |
| Lima day | `shared/orders-date.ts` | `limaCalendarDay(now)`. Reused |
| `emailAddressSchema` | `shared/contracts/account-actions.ts` | Validates before trimming, so it refuses surrounding spaces. Unchanged; the signup trims first |

## 4. Gaps this design closes

1. No operation signs up an account with its own key and waits for the email (§5.1, §8).
2. No link lasts 3 days, is replaced by the next one and is recognized after use (§6, §7).
3. No limit survives a deploy (§7, §11).
4. No page sets the password, verifies the email and signs in at once (§5.2, §5.3, §9).
5. No place keeps the received store name until activation (§7).

## 5. Use cases

All in `src/features/users/application/`. `Unavailable` is `{ code: "PERSISTENCE_UNAVAILABLE"; message }`. None takes an `access`: the caller of the signup has no identity beyond the key, checked in presentation, and the activation is authorized by the token itself.

### 5.1 `signUpAccount` (`sign-up-account.ts`)

```ts
export type SignUpAccountInput = Readonly<{ email: EmailAddress; name?: AccountName; storeName?: AccountName }>;
export type SignUpAccountOutcome = Readonly<{ status: "email_sent" | "email_not_sent"; userId: UserId }> | Readonly<{ status: "account_exists" }>;
export type SignUpAccountError = Unavailable | Readonly<{ code: "SIGNUP_LIMIT_REACHED"; message: string }>;
export type SignUpAccountDependencies = Readonly<{
  takeDailySlot: (day: string, limit: number) => Promise<Result<boolean, Unavailable>>;
  /** Creates the account when missing, locks it and runs `work` in the same transaction. */
  withSignupAccount: <T>(email: EmailAddress, work: (account: SignupAccount, writes: SignupWrites) => Promise<Result<T, Unavailable>>) => Promise<Result<T, Unavailable>>;
  createSecret: () => ActivationSecret;
  hashSecret: (secret: ActivationSecret) => SecretHash;
  sendActivationLink: (input: Readonly<{ to: EmailAddress; token: ActivationToken; days: number }>) => Promise<Result<void, EmailError>>;
  clock: () => Date;
  dayOf: (now: Date) => string;
  dailyLimit: number;
  activationDays: number;
}>;
export type SignupAccount = Readonly<{ userId: UserId; emailVerified: boolean }>;
export type SignupWrites = Readonly<{
  replaceName: (name: AccountName) => Promise<Result<null, Unavailable>>;
  discardPassword: () => Promise<Result<null, Unavailable>>;
  /** One row per account: an omitted store name keeps the previous one. Returns the stable id. */
  saveSignup: (signup: Readonly<{ secretHash: SecretHash; expiresAt: Date; storeName?: AccountName }>) => Promise<Result<SignupId, Unavailable>>;
}>;
```

1. Take the slot of the day. Without one, `SIGNUP_LIMIT_REACHED`.
2. In `withSignupAccount`: with `emailVerified`, end as `account_exists` without writing.
3. Otherwise replace the name if it came, discard the password, and save the hash, the expiry and the store name if it came.
4. After the commit, send the email. Its failure or its 10 s limit answers `email_not_sent`; the link is already valid.

### 5.2 `checkActivationLink` (`check-activation-link.ts`)

Input `{ token: string }`; dependencies `findActivation(signupId)`, `hashSecret`, `clock`; it only reads.

```ts
export type ActivationLink = Readonly<{ state: "active" }> | Readonly<{ state: "unusable" }> | Readonly<{ state: "usable"; email: string; needsName: boolean }>;
```

A malformed token or an unknown `signupId` is `unusable`. A failed read is `Unavailable`, never `unusable`.

### 5.3 `activateAccount` (`activate-account.ts`)

```ts
export type ActivateAccountInput = Readonly<{ token: string; password: string; name?: string }>;
export type ActivateAccountOutcome<Session> = Readonly<{ status: "activated"; session: Session }> | Readonly<{ status: "already_active" }> | Readonly<{ status: "unusable" }>;
export type ActivateAccountError = Unavailable | Readonly<{ code: "INVALID_INPUT"; message: string; fields: readonly ("password" | "name")[] }>;
export type ActivateAccountDependencies<Session> = Readonly<{
  findActivation: (id: SignupId) => Promise<Result<ActivationRecord | null, Unavailable>>;
  hashSecret: (secret: ActivationSecret) => SecretHash;
  hashPassword: (password: NewPassword) => Promise<Result<PasswordHash, Unavailable>>;
  withLockedActivation: <T>(id: SignupId, work: (record: ActivationRecord | null, writes: ActivationWrites) => Promise<Result<T, Unavailable>>) => Promise<Result<T, Unavailable>>;
  countInvitations: (userId: UserId) => Promise<Result<number, Unavailable>>;
  createStore: (input: Readonly<{ userId: UserId; name: AccountName; country: Country }>) => Promise<Result<unknown, Readonly<{ code: string; message: string }>>>;
  signIn: (input: Readonly<{ email: string; password: NewPassword }>) => Promise<Result<Session, Readonly<{ code: "SIGN_IN_FAILED"; message: string }>>>;
  reportActivated: (input: Readonly<{ userId: UserId; store: StoreOutcome; signedIn: boolean }>) => void;
  storeCountry: Country;
  clock: () => Date;
}>;
export type ActivationWrites = Readonly<{
  /** Verified email, password, name when given, and the received store name removed. */
  activate: (input: Readonly<{ passwordHash: PasswordHash; name?: AccountName }>) => Promise<Result<null, Unavailable>>;
}>;
export type StoreOutcome = "created" | "not_requested" | "invited" | "invitations_unavailable" | "failed";
```

1. Read the record without a lock. `active` or `unusable` ends here, so an unknown link never costs a password hash.
2. Parse the password, and the name when the account has none. All wrong fields are reported together and nothing is written. A name sent for an account that has one is ignored.
3. Hash the password outside the transaction.
4. In `withLockedActivation`, evaluate the link again on the locked record. If still `usable`, write and commit.
5. With a store name: count the valid invitations. Unreadable or more than none: no store. None: `createStore`.
6. Sign in with the saved email and password. If it fails, answer `already_active`.

Steps 5 and 6 never turn into an error: the password is saved. The invitations are read after the commit because their database function requires a verified email.

## 6. Domain and typing

`src/features/users/domain/account-activation.ts`, pure:

| Type or function | Why |
| --- | --- |
| `SignupId`, `ActivationSecret`, `SecretHash` | Brands: the secret and its hash must not be exchanged |
| `ActivationToken`, `formatActivationToken(id, secret)`, `parseActivationToken(value)` | Brand with the only format of the link: a UUID, a point and 43 base64url characters |
| `AccountName`, `parseAccountName` | Brand: 1 to 120 characters after trimming. One type for the person's and the store's name, which have the same rule |
| `NewPassword`, `parseNewPassword` | Brand: 8 to 128 characters, without trimming, as Better Auth counts them |
| `ActivationRecord` | `{ userId; email; name; emailVerified; hasPassword; storeName: AccountName \| null; secretHash; expiresAt }` |
| `isAccountActive({ emailVerified, hasPassword })` | The definition of an active account |
| `activationLinkState(record, secretHash, now)` | `active` first, then `unusable` when the hash differs or `expiresAt <= now`, then `usable` |
| `activationExpiry(now, days)` | Same shape as `invitationExpiry` |

`EmailAddress` is the existing brand of `application/account-links.ts`.

## 7. Persistence

Migration `add_account_signups`, generated with Prisma CLI. It only creates tables and changes no data.

```prisma
/// The current activation link of an account signed up by the sales agent, and the store name it received. Global, like "user".
model AccountSignup {
  id         String   @id @db.Uuid
  userId     String   @unique
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  storeName  String?
  secretHash String   @unique
  expiresAt  DateTime @db.Timestamptz(3)
}

/// Requests counted against the daily limit of signups.
model AccountSignupDay {
  day      DateTime @id @db.Date
  requests Int
}
```

- `CHECK`s: `secretHash ~ '^[0-9a-f]{64}$'`; `storeName` null or 1 to 120 characters equal to its trimmed value; `requests > 0`.
- Neither table has `companyId` or RLS: like `session` and `PushDevice`, they exist before the company. `core_app` receives DML by the default privileges.
- `verification` is not reused: the library deletes its expired rows and it has no place for the store name.
- The person's name is stored in `user.name`, not in `AccountSignup`. Without a name it is `""`.

`infrastructure/account-signup-repository.ts` uses `systemPrisma` and validates its rows with Zod. It writes `user` and `account` through the Prisma client, never raw SQL, because Prisma sets their `updatedAt` and `connection-lookup.ts` reads the credential's as the date of the last password change. Raw SQL is only for the counter and the `FOR UPDATE` locks.

| Operation | Statement |
| --- | --- |
| `takeDailySlot(day, limit)` | `INSERT … VALUES (day, 1) ON CONFLICT (day) DO UPDATE SET requests = requests + 1 WHERE requests < limit RETURNING`. No row: limit reached. The same transaction deletes days before the previous one, so no history remains |
| `withSignupAccount` | Inserts the user with `emailVerified: false` skipping an existing email, then selects it by email `FOR UPDATE` |
| `discardPassword` | Deletes the `credential` accounts of the user |
| `findActivation` | `AccountSignup`, `user` and whether a `credential` account with a password exists, in one query |
| `withLockedActivation` | Finds the user of the signup, locks the `user` row `FOR UPDATE`, then reads the record |
| `activate` | Updates `user`; updates the `credential` accounts or, when none, creates one with `accountId` equal to the user's id; sets `storeName` to null |

## 8. HTTP contracts

They live in `src/features/users/presentation/account-signup-schemas.ts`. Both routers set `Cache-Control: no-store`, answer errors with the current `apiError` envelope and existing codes, and are mounted before `loadApiAccess`.

### `POST /api/account-signups`

```json
{ "email": "rosa@example.com", "name": "Rosa Díaz", "storeName": "Kira Store" }
```

Strict object: an unknown field, `null` or an empty name is refused, so a mistyped field is not lost in silence. The email is trimmed and lowercased before validation.

| Case | Answer |
| --- | --- |
| Email sent | `200 { "status": "email_sent" }` |
| Email not sent or not confirmed in 10 s | `200 { "status": "email_not_sent" }` |
| Verified account | `200 { "status": "account_exists" }` |
| Invalid data | `400 INVALID_INPUT` with `issues: [{ field, reason }]` |
| No key, wrong key or operation off | `401 UNAUTHENTICATED`, identical in the three |
| Daily limit | `429 RATE_LIMITED` |
| Body above 100 kB | `413 PAYLOAD_TOO_LARGE`, the current answer of `/api` |
| Database unavailable | `503 SERVICE_UNAVAILABLE` |

The router is mounted before the `/api` JSON parser and has its own, with the same 100 kB limit, after the key guard: without a valid key not even malformed JSON answers differently. The guard compares SHA-256 digests with `timingSafeEqual`. The key and limits are parameters of the router factory, so tests build one router per key.

The caller waits at least 20 seconds before treating it as «no answer».

### `POST /api/account-activations`

Body `{ token, password, name? }`, strict. Used only by the page.

| Case | Answer |
| --- | --- |
| Activated | `200 { "status": "activated" }` with the session cookies of Better Auth |
| Already active, or saved but the sign-in failed | `200 { "status": "already_active" }`, without cookies |
| Expired, replaced or unknown link | `200 { "status": "unusable" }` |
| Invalid password or name | `400 INVALID_INPUT` with `issues` on `password` and `name` |
| Not saved | `503 SERVICE_UNAVAILABLE` |

Only `application/json` is parsed, so another site's form cannot sign a browser into an account. In the error handler of `app.ts` both paths join the list that answers malformed JSON with `INVALID_INPUT`.

`signIn` calls `auth.api.signInEmail({ body, headers, returnHeaders: true })` with the request's headers and the route appends each `Set-Cookie`. It replaces any session of that browser, as signing in does.

## 9. Email and page

### Email

- `infrastructure/emails/activation-email.tsx`, with the blocks of the verification email and `EmailDetails` for «Correo» and «Vence». Always rendered with `lng: "es"`; the link has no locale segment, which is Spanish.
- «Vence» comes from `ACCOUNT_ACTIVATION_DAYS` with a plural key, so changing the days does not leave a false text.
- The email receives no name. Each send has its own random idempotency key.
- `sendEmailWithin(sendEmail, message, timeoutMs)` in `src/shared/emails/application/send-email-within.ts` holds the race of the invitation adapter, which starts using it without a change of behavior.

### Page `app/routes/activate-account.tsx`

Registered as `activate-account` at the top level and under `:locale`, outside the private layouts. `headers` and `meta` as `reset-password.tsx`.

| Situation | Behavior |
| --- | --- |
| Opening | The loader runs `checkActivationLink`; the server renders the state that applies, never the form first. GET writes nothing |
| Loader state `failed` | **Reintentar** revalidates and shows «Revisando tu enlace…» meanwhile |
| `usable` | Form with `noValidate`: the messages are ours. «Tu nombre» only with `needsName`, `maxLength` 120 |
| Client validation | The domain parsers. `FieldError` (`role="alert"`), `aria-invalid`, `aria-describedby` and focus on the first field with an error |
| Sending | `fetch` with a 20 s limit; button disabled with «Activando…» |
| `activated` | `navigate(localizedPath(pathname, "/dashboard"), { replace: true })` |
| `already_active`, `unusable` | That state's screen, from the answer, without asking the loader again |
| `400` | The field's message. What was typed stays |
| Any other answer with an error status | «No pudimos activar tu cuenta. Inténtalo de nuevo.» What was typed stays |
| No answer, time limit or unreadable answer | «No pudimos confirmar si tu cuenta se activó. Inténtalo de nuevo.» |

Texts go in a new `activation` namespace and in `emails` of `app/locales.ts`, in Spanish and Portuguese; a test already requires the same keys in both, so the email's keys exist in Portuguese although it is never sent. `auth.invalidPassword`, `auth.forgotLink` and `common.login` are reused where their text is the same.

When the invitations cannot be read while activating, the invitation screen reads them again on arrival: it shows **Reintentar** while the failure lasts, and the invitation or the company form if it has passed.

## 10. Configuration and operation

`src/features/users/infrastructure/account-signup-config.ts`, with Zod, as `team-config.ts`.

| Variable | Default | Where |
| --- | --- | --- |
| `ACCOUNT_SIGNUP_KEY` | empty: off | `compose.yaml` and `.env.example`; in production, the pending step below |
| `ACCOUNT_SIGNUPS_PER_DAY` | 50 | Same |
| `ACCOUNT_ACTIVATION_DAYS` | 3 | Same |

An empty variable takes its default.

**Pending production step, outside T1 and T2:** `compose.prod.yaml` changes only with the founder's explicit permission. Until these lines are in the `environment` of `web` and `ACCOUNT_SIGNUP_KEY` has a value in `yoyos-web`, the operation stays off in production and answers `401`:

```yaml
      ACCOUNT_SIGNUP_KEY: ${ACCOUNT_SIGNUP_KEY:-}
      ACCOUNT_SIGNUPS_PER_DAY: ${ACCOUNT_SIGNUPS_PER_DAY:-50}
      ACCOUNT_ACTIVATION_DAYS: ${ACCOUNT_ACTIVATION_DAYS:-3}
```

What the permanent document explains on merge:

- **Sign up:** `curl -X POST "$URL/api/account-signups" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -d '{"email":"rosa@example.com","name":"Rosa Díaz","storeName":"Kira Store"}'`, with the table of answers of §8 and what Ventas does in each.
- **Send again:** the same request with only the email.
- **Change the key:** generate one with `openssl rand -base64 32`, replace the variable and redeploy `yoyos-web`. The links sent do not depend on it.

## 11. Transactions and concurrency

**Signup:** (1) the slot commits alone, so failed and repeated requests count; (2) insert or skip the user, lock it, check `emailVerified`, write name, password and signup, commit; (3) send the email without a transaction open.

**Activation:** (1) lock the `user` row; (2) read and evaluate the link; (3) write the user, the password and the signup, commit; (4) store and session, each in its own transaction.

Both lock the `user` row first, so they never wait for each other in a cycle.

| Simultaneous operations | Result |
| --- | --- |
| Signup and activation, the signup first | The hash changed: the activation answers `unusable` and writes nothing |
| Signup and activation, the activation first | The signup sees a verified email: `account_exists`, without an email |
| Two activations | The second waits and sees the account active. One store: only the one that wrote continues to create it |
| Two signups of one email | One account by the unique email. The last to commit has the valid link |
| Signups at the limit | The counter's row is locked by the statement: number 51 never passes |
| Recovery completed while activating | Better Auth does not take this lock. With a password already stored, the last one written stays. Without one, see the second accepted limit |

**Accepted limits:**

- Better Auth's public registration creates the user and its password in two steps. A signup that falls between them can leave that password stored until the activation replaces it. It cannot sign in, because the email is unverified, unless the person also opens the separate verification email.
- `account` has no unique key on user and provider. If a recovery and the activation are saved at the same instant on an account without a password, each may create its own `credential` row, and sign-in uses the first it finds, which may not be the password typed last. Both come from the same inbox, and another recovery overwrites both rows.

## 12. Code organization

New files, under `apps/core/`:

| File | Content |
| --- | --- |
| `src/features/users/domain/account-activation.ts` | §6 |
| `src/features/users/application/{sign-up-account,check-activation-link,activate-account}.ts` | §5 |
| `src/features/users/infrastructure/account-signup-repository.ts` | §7 |
| `src/features/users/infrastructure/activation-secret.ts` | `createSecret` and `hashSecret` with `node:crypto` |
| `src/features/users/infrastructure/account-signup-config.ts` | §10 |
| `src/features/users/infrastructure/emails/activation-email.tsx` | Template and `sendActivationLink` |
| `src/features/users/presentation/{account-signup-schemas,account-signup-routes,account-activation-routes}.ts` | §8. The routers receive the operations as parameters |
| `src/shared/emails/application/send-email-within.ts` | §9 |
| `src/composition/account-signups.ts` | Wires the use cases with companies, team, `auth`, country and day |
| `app/routes/activate-account.tsx` | §9 |

Modified: `prisma/schema.prisma`, `src/app.ts`, `src/features/team/infrastructure/emails/invitation-email.tsx`, `app/routes.ts`, `app/locales.ts`, `eslint.config.js` (`fetch` exception for the page), `.env.example`, `scripts/run-tests.sh` (test key and a high daily limit, because the test database keeps the day's count) and the root `compose.yaml`. `compose.prod.yaml` is not touched (§10).

`auth.ts` imports `users/composition.ts`. The new wiring is in `src/composition/` and `users/composition.ts` does not import it, so no import cycle appears.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `account_signup_key_invalid` | error, once at startup | Configuration | `["errorCode"]` |
| `account_signup_refused` | warn | Key guard | `["reason"]`: `off`, `missing_key`, `wrong_key` |
| `account_signup_limit_reached` | warn | Composition | `["limit"]` |
| `account_signup_completed` | info, after commit and email | Composition | `["userId", "status", "durationMs"]`; without `userId` for `account_exists` |
| `email_account_activation_failed` | error | Composition | `["userId", "errorCode"]` |
| `account_activated` | info | `reportActivated` in composition | `["userId", "store", "signedIn"]` |
| `account_activation_sign_in_failed` | error | `signIn` adapter | `["errorCode", "err"]` |
| `unable_to_take_signup_slot`, `unable_to_sign_up_account`, `unable_to_read_activation`, `unable_to_activate_account` | error | Repository | `["errorCode", "err"]` |

A failed store or invitation read is already logged by its own feature. Never logged: the token, the secret or its hash, `signupId`, the key, emails, names or URLs.

## 14. Tests

**Unit: domain and use cases with fakes**

- `test("a token survives formatting and parsing, and a malformed one is refused")`
- `test("an active account wins over a pending, used, expired or replaced link")`
- `test("a link is unusable at the instant it expires and when its secret was replaced")`
- `test("an account verified without a password still has a usable link")`
- `test("names are trimmed and accept 1 to 120 characters")`
- `test("a signup of a verified account writes nothing and sends no email")`
- `test("a signup without a slot neither creates the account nor sends the email")`
- `test("a repeated signup with only the email keeps both names and replaces the link")`
- `test("a signup answers email_not_sent when the email fails and leaves its link valid")`
- `test("activating without a store name creates no store")`
- `test("activating with a valid invitation creates no store")`
- `test("activating creates no store when the invitations cannot be read")`
- `test("activating stays done when the store cannot be created")`
- `test("activating answers already_active when the sign-in fails")`
- `test("activating an account without a name refuses a blank one and reports a short password with it")`
- `test("an unusable link is answered without hashing the password")`
- `test("sendEmailWithin reports a send that exceeds the wait as failed")`

**Unit: email and page**

- `test("the activation email is in Spanish, carries the link and the expiry, and no received name")`
- `test("the page shows each link state with its actions")`
- `test("the page asks for the name only when the account has none and focuses the first field with an error")`
- `test("the page keeps what was typed when the account could not be activated")`
- `test("the page says it could not confirm the activation when the answer is lost")`
- `test("the page shows the already active state when saving a second time")`
- `test("a link that could not be checked offers Reintentar and never the form")`

**Core integration: signup** (`src/composition/account-signups.integration.test.ts`, with Mailpit)

- `test("a signup creates an unverified account and sends exactly one email, the activation one")`
- `test("missing, wrong and unconfigured keys get the same refusal for an existing and an unknown email, also with malformed JSON")`
- `test("a signup names the invalid field and creates nothing")`
- `test("a signup accepts spaces and capitals around the email")`
- `test("a signup over an unverified account discards its password and replaces its name")`
- `test("a signup over a verified account changes neither password, sessions nor store and sends nothing")`
- `test("the slot after the limit is refused, also with simultaneous requests, and the next day starts again")`
- `test("two simultaneous signups of one email leave one account and one valid link")`
- `test("no answer or log of a signup contains the link, the email or the names")`
- `test("the count of the day is kept by a new instance of the application")`
- `test("a changed key refuses the previous one")`

**Core integration: activation** (`src/composition/account-activation.integration.test.ts`)

- `test("activating verifies the email, creates the store in Peru with the person as administrator and signs in")`
- `test("opening the link several times does not spend it")`
- `test("the first link stops working after a repeated signup and the second creates the store")`
- `test("replaced and expired links of an active account say it is active and change nothing")`
- `test("two simultaneous activations create one store")`
- `test("a signup repeated while the form is open makes saving answer unusable")`
- `test("a valid invitation leaves the account without a store and the invitation screen offers it")`
- `test("a password set by recovery does not allow signing in and the activation link replaces it")`
- `test("an account verified by the registration email activates with its store")`
- `test("activating replaces the session of another account in that browser")`
- `test("a link sent before changing the key still activates")`
- `test("a name typed on the activation page is the one the account shows")`
- `test("no answer or log of a link check or an activation contains the token, the password, the email or the name")`

**Web E2E** (`tests/e2e/account-signup.spec.ts`, phone viewport)

- `test("a person signed up by the sales agent opens the email, chooses a password and enters their store without horizontal scrolling")`

The existing tests of registration, recovery and invitations stay as they are and must stay green.

**Manual checks:** the email received in Gmail on a phone through the real provider, and its button opening the page.

## 15. Limits and checks during implementation

- Out: an administration screen, sending the link by WhatsApp, other languages for the email, a resend button on the page, changes to Better Auth's flows.
- Check that `auth.api.signInEmail` with `returnHeaders` returns every session cookie, and that the hooks of `auth.ts` ignore this call.
- Check that the email provider does not rewrite links for click tracking: the activation link would pass through its logs.
- An account that becomes active without the link keeps the received store name in `AccountSignup`, unused, until the account is deleted.
- Integration tests that exercise the limit use a day and a limit of their own, passed to the repository.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 (signup and email)  ──▶  Wave 2: T2 (page and activation)
```

2 tasks. Not fewer: together they are some 2,000 lines with tests, above the 1,500 at which a task is split by flow. Not more, nor in parallel: T2 needs the tables, the token and the signup of T1, and a separate blocker for a single dependent adds a task without freeing parallel work.

### T1. Sign up an account and send its activation email

**Scope:** migration, domain, `signUpAccount`, repository operations of the signup, configuration, key guard, `POST /api/account-signups`, daily limit, activation email, `sendEmailWithin`, local environment files and test variables.
**Out of scope:** `compose.prod.yaml`, the page, `checkActivationLink`, `activateAccount`, permanent documents.
**Acceptance criteria:**

1. `rosa@example.com` with «Rosa Díaz» and «Kira Store» answers `email_sent`; Mailpit has one email, «Activa tu cuenta de Yoyos y elige tu contraseña», with a link to `/activate-account?token=` and neither name. No company exists.
2. Repeating with only the email leaves one account and one `AccountSignup`, with another hash, 3 days from now and «Kira Store».
3. An unverified account with a password no longer has it after the signup; a verified one keeps password, sessions and store, answers `account_exists` and receives nothing.
4. With the transport failing or taking more than 10 s, the answer is `email_not_sent`, and repeating sends it to the same account.
5. No key, a wrong key and an unconfigured key give the same `401` for an existing and an unknown email.
6. With a limit of 50, request 51 of the Lima day answers `429` without an account or an email, also after a restart and with simultaneous requests.
7. The invitation email behaves as before. The signup tests of §14 (unit and integration), with those of the domain, the email and `sendEmailWithin`, are green.

**Files:** creates the domain file, `sign-up-account.ts`, `account-signup-repository.ts`, `activation-secret.ts`, `account-signup-config.ts`, `activation-email.tsx`, `account-signup-schemas.ts`, `account-signup-routes.ts`, `send-email-within.ts`, `src/composition/account-signups.ts`, the migration and their tests; modifies `schema.prisma`, `src/app.ts`, `invitation-email.tsx`, `app/locales.ts` (`emails`), `.env.example`, `scripts/run-tests.sh` and `compose.yaml`. Patterns to follow: `src/features/team/application/invite-person.ts` and `src/features/team/infrastructure/emails/invitation-email.tsx`.
**Implementation notes:** the foreign key to `user` locks that table against writes while it is added, so the migration sets `SET LOCAL lock_timeout = '5s'` in its transaction, as `20261223115518_add_discounts` does.
**Review:** own — a private key, account credentials, concurrency of the limit and an external contract.
**Depends on:** nothing.

### T2. Activate the account from the email and enter the store

**Scope:** `checkActivationLink`, `activateAccount`, their repository operations, `POST /api/account-activations`, wiring with companies, team and sign-in, the page in both languages and the E2E.
**Out of scope:** changes to the signup, to Better Auth's flows, to the invitation screen or to the company form; permanent documents.
**Acceptance criteria:**

1. On a phone's browser Rosa opens the link, types a password, taps **Activar y entrar** and sees the Inicio of Kira Store, in Peru, as administrator, without horizontal scrolling.
2. Without a store name she sees the company form. With a valid invitation she sees it and no store was created.
3. After repeating the signup, the first link says «Este enlace ya no sirve» and the second activates. Once active, both say «Tu cuenta ya está activa», also after 3 days.
4. Saving from two tabs creates one store; the second sees «Tu cuenta ya está activa».
5. A signup repeated with the form open makes saving show «Este enlace ya no sirve», and nothing changes.
6. Without the person's name, a blank «Tu nombre» says «Escribe tu nombre.», keeps the password and saves nothing; with «Rosa Díaz», Inicio greets her by it.
7. If the store cannot be created she sees the company form and her password works. If the invitations cannot be read no store is created.
8. In a browser with Carla's session she enters as Rosa.
9. A recovery completed before activating does not let her sign in, and the activation link still works.
10. The remaining tests of §14 are green, and so are those of registration, recovery and invitations.

**Files:** creates `check-activation-link.ts`, `activate-account.ts`, `account-activation-routes.ts`, `app/routes/activate-account.tsx`, `tests/e2e/account-signup.spec.ts` and their tests; modifies `account-signup-repository.ts`, `account-signup-schemas.ts`, `src/composition/account-signups.ts`, `src/app.ts`, `app/routes.ts`, `app/locales.ts` and `eslint.config.js`. Patterns to follow: `app/routes/reset-password.tsx`, `app/routes/invitations.tsx` and `src/features/team/application/join-company.ts`.
**Review:** own — credentials, sessions, concurrency and company creation.
**Depends on:** T1.

### Final verification

With the web app and Mailpit: the complete journey on a phone viewport in Spanish, the four states of the page, the page in Portuguese, and a normal registration, a recovery and an invitation without changes. In production, after the pending step of §10, one signup of an own address with the real provider. Results go in the pull request description.

## 17. Coverage of the product criteria

| Product criteria | Covered by |
| --- | --- |
| 1, 2, 3, 17, 19, 20, 21, 25 | T2; the `activateAccount` tests and the E2E. For 25, the existing company form already offers the country |
| 4, 5, 6, 7, 12, 13, 22 | T2; link state, concurrency and page tests |
| 8, 9, 11, 14, 15, 27 | T1; signup tests |
| 16 | T1 and T2; the test of answers and logs of each |
| 10, 23, 24, 26 | T2; activation integration tests |
| 18 | Existing tests, in both tasks |

## 18. Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Technical questions for the founder | None were raised. The gate approved round 1 without blockers and without objections to §19 | Reviewer (architecture gate, round 1) | The closed product definition settles what belongs to the founder | — |
| Does this feature change `compose.prod.yaml`? | No. It is a pending production step with its three lines in §10 | Coordinator | It needs the founder's explicit permission, and without it the operation stays off, which is safe | Editing it in T1 |
| What covers leaks of the token and password in T2? | A test of answers and logs of the check and the activation | Reviewer (round 1, suggestion 1) | The activation receives both | Only the signup's test |
| What proves the typed name and the count after a restart? | One integration test each | Reviewer (round 1, suggestion 2) | They were criteria without a test | Relying on the design |
| Which password stays when a recovery and the activation are saved at once without a previous one? | Either of the two: accepted limit (§11) | Reviewer (round 1, suggestion 3) and coordinator | There is no simple guarantee inside this design; both come from the same inbox and another recovery fixes it | Promising the last one; a unique key on `account`, which would change Better Auth's flows |
| How are `user` and `account` written? | Through the Prisma client | Reviewer (round 1, suggestion 4) | It sets `updatedAt`, read as the date of the last password change | Raw SQL |
| What does a body that is too large answer? | `413 PAYLOAD_TOO_LARGE` above 100 kB, as the rest of `/api` | Reviewer (round 1, suggestion 5) | The current message names that limit | A 10 kB limit with a false figure |

**Deferred items with real risk:** none of loss, duplication or blocking. The production step of §10 must be done before Ventas uses the operation.

## 19. Decided unless objected

- `users` owns the signup and the activation; there is no new feature folder.
- The signup row stays after activation, without the store name, to recognize old links.
- The link travels in the query, like the recovery one, and only its hash is stored.
- Ventas receives `email_sent`, `email_not_sent` or `account_exists` with `200`; refusals use the existing codes `401`, `400`, `429` and `503`.
- An unknown field in the signup is refused instead of ignored.
- A key shorter than 32 characters leaves the operation off.
- The daily count keeps only today and the previous day.
- The first check of the link happens on the server, so «Revisando tu enlace…» is seen only when retrying.
- If reading the invitations fails only for an instant, she may see the invitation or the company form instead of **Reintentar**.
- Two tasks in sequence, both with their own review.
