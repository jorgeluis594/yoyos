# Google Play publication requirements: technical design

**Status:** design closed, pending implementation. Approved by the review gate in its second round on 2026-12-28. Based on [the product draft](app-movil-cumplir-los-requisitos-para-pu.md). Base: branch `app-movil-cumplir-los-requisitos-para-pu`, commit `c122915c0`.

## 1. Technical goal

A signed-in person asks core what deleting their account would delete, confirms with their password, and core erases the account in one transaction. If they are the only active administrator, the same transaction erases every account of the business, takes its public pages down and marks the company; the worker then deletes the company's files and rows until its `Company` row is gone. The app clears the phone, the web offers the same on a public page, and the Android app ships without unused permissions and with 16 KB native libraries.

```text
app / web page ──GET /api/account-deletion──▶ preview { scope, notices }
               ──POST { password, scope }───▶ one transaction, company row locked
                                                ├─ account     delete the user row
                                                ├─ membership  empty the user row, remove copied names
                                                └─ company     empty every member's row, unpublish, Company.deletionRequestedAt
                                                                    │
worker, every 5 min: list marked companies ◀────────────────────────┘
   └─ files ▶ rows, children first, in batches ▶ stored jobs ▶ user rows ▶ Company row
worker, daily: marked for more than 3 days ▶ email to the founder
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| What stays of a deleted person in a store that continues | The `user` row, emptied: id, company, role and dates only, with `deletedAt`. Twelve foreign keys and several `CHECK`s require it (§3). |
| Account without a business | Its `user` row is deleted; nothing references it |
| One erasure for every case | Deleting a business applies the same account erasure to each member. Sessions disappear, so open sessions get `401` and the email is free at once |
| Copied names | Replaced by an empty string in the five JSON columns that hold them, in the same transaction. Their stored and wire schemas already accept it, so installed apps keep parsing |
| What decides the case | The client sends the `scope` it showed; the server recomputes it under the company lock and answers `DELETION_SCOPE_CHANGED` when they differ |
| Company marker | `Company.deletionRequestedAt`. No separate table: it is an attribute of the company and must disappear with it |
| Who deletes the data | A scheduled job over the marked companies, not an event. The marker is written in the transaction, so nothing depends on a publication that can be lost, and each run resumes the previous one |
| How | `core_app`, under the company's tenant, table by table. Row level security makes touching another company impossible. A `SECURITY DEFINER` function covers only the three tables where `core_app` has no `DELETE` |
| Proof that it finished | The `Company` row is deleted last. Its `RESTRICT` foreign keys refuse while most tables hold rows. The tables that cascade or have no direct reference to `Company` rely on being in the list, which a test compares with the whole database (§7) |
| Other jobs of a marked company | Event handlers are skipped in one place, the provider; functions that list companies for background work exclude marked ones |
| Alert to the founder | A daily email from the worker for a company marked over 3 days ago to `INVOICING_ALERT_EMAIL`, the address that already receives the worker's alerts. No new variable: the 3 days are a constant. Worker logs do not reach New Relic today |
| Lost answer | A sessionless check by user id. A `401` does not prove deletion: resetting the password also ends the sessions |
| App closed midway | A marker on the phone, written before the request and tied to the deleted account, lets the clean-up finish. Signing in settles it first, so it never coexists with another account's session (§10.2) |
| Permissions | Removed in `app.config.js`. The approved list lives in one file |
| 16 KB | Linker flag in `build-go.sh`, which fails naming the library that is not aligned |
| Automatic check | Building the release, as an APK or as the bundle that Play receives, checks its own permissions, backup and native libraries and fails. Nobody has to remember a script, and there is no CI workflow (§10.3) |
| Feature switches | None |
| Rollout | Core first, then the app. No data migration |

## 3. Verified current state

Core facts come from the code and from this worktree's database. The release facts come from the APK built on 2026-12-21 (version code 10).

| Piece | Location | State |
| --- | --- | --- |
| Account | `user` in `apps/core/prisma/schema.prisma` | Global table without RLS; `companyId`, `companyRole`, `companyAccessActive`. `CHECK user_company_role_presence` ties role and company |
| References to a person | `Order.sellerId`, `cashierId`, `RegisterShift`, `RegisterExpense`, `StockAdjustment`, `StockMovement`, `OrderReview`, `OrderLinkAction`, `PendingResolution`, `TeamInvitation` | `RESTRICT`, composite with `companyId`; `CHECK`s stop clearing several of them |
| Copied names | `RegisterShift.summary`, `Order.discount`, `OrderItem.discounts`, `OrderMessage.discountsBefore`, `PendingResolution.discountsBefore` | Name next to the user id, except the register's expenses, which hold only the name |
| Live names | `findUserNames` (`users/infrastructure/user-repository.ts`), `findPeopleNames` (`cash-register/infrastructure/shift-repository.ts`) | A missing person makes the cash register answer `INVALID_STORED_DATA` |
| Company lock and last administrator | `team/infrastructure/team-repository.ts` (`lockCompany`, `findMembers`), `team/domain/team-change.ts` | `FOR NO KEY UPDATE` on `Company`; reused |
| Assistants | `accountAssistantConnections` (`assistants/composition.ts`) | Ends a person's connections; OAuth rows also cascade from `user` |
| Sessions | `shared/infrastructure/auth.ts`, `jwt-verifier.ts` | Better Auth 1.7.14; every request reads the session row, so deleting it also ends the 15-minute JWT |
| Company tables | 78 with `companyId` and forced RLS, plus `Company` | Most reference `Company` with `RESTRICT`; no circular foreign keys |
| Database role | `core_app`, `scripts/provision-role.sql` | No `DELETE` on `BusinessFeature`, `StockAdjustment` and `StockMovement` |
| Cross-company listing | `SECURITY DEFINER` functions, for example `list_companies_with_expired_catalog_orders` | Pattern to follow |
| Worker | `composition/scheduled-jobs.ts`, `shared/events/infrastructure/pg-boss-provider.ts` (`settle`) | Finished jobs are kept forever, with `companyId` in their data |
| Images | `shared/images/infrastructure/r2-image-storage.ts` | `delete(key)` exists; keys carry no company, so files are found only through `Image.storageKey` |
| Public pages | `resolve_catalog_subdomain`, `app/middleware/storefront.ts` | A released subdomain answers 404 for the catalog and its checkout links |
| Founder alert that works from the worker | `invoicing/tax-document-problems-composition.ts` | Email through `sendEmail` |
| Sign-in origin | `app/invitation-origin.ts` | A fixed flag; a password reset loses it |
| App sign-out | `apps/mobile/src/features/users/application/sign-out.ts`, `composition/create-auth-operations.ts` | Does not unlink WhatsApp, deletes no chats, and does not await its clean-ups |
| WhatsApp on the phone | `yoyos-whatsapp.db` and its key, native `noBackupFilesDir/whatsapp/` | Nothing deletes them |
| Release permissions | APK | Contains `RECORD_AUDIO`, `SYSTEM_ALERT_WINDOW`, `RECEIVE_BOOT_COMPLETED`, `USE_BIOMETRIC`, `USE_FINGERPRINT` and 16 launcher badge permissions; `allowBackup=true`; target 36 |
| 16 KB | APK, 58 libraries | Only `libgojni.so` fails, on both architectures (`0x1000`); the zip alignment is correct |
| CI | `.github/workflows/` | No job builds the real app; `whatsapp-native.yml` is manual because it was too slow |
| Policy | `landing/src/content/privacy-policy.astro`, `terms-of-use.astro` | Exclude the app; tests pin titles, tables and dates |

## 4. Gaps this design closes

1. No use case deletes an account or a company (§5.1 to §5.5).
2. Nothing represents a person whose account was deleted, and the register fails without a name (§6).
3. `core_app` cannot delete three company tables (§7).
4. Background work does not know that a company is being deleted (§9).
5. The app cannot clear its data, count unsynced messages of a company or resume a clean-up (§10).
6. Sign-in and password recovery cannot return to the deletion page (§5.6).
7. The app asks for unused permissions, allows backup and carries a 4 KB library, and nothing checks it (§10.3).
8. The policy, the terms and the Play material do not cover the app (§12).

## 5. Use cases

New core feature `account-deletion`. It coordinates `users`, `team`, `assistants`, `orders`, `cash-register`, `catalog`, `invoicing` and `wallet-payments` through their `composition.ts`; none of them imports it.

```ts
export type AccountAccess = Readonly<{ userId: UserId }>;
type Unavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
```

### 5.1 `previewAccountDeletion(access, deps)`

Output: `DeletionPreview` (§6). Errors: `Unavailable`, `ACCOUNT_NOT_FOUND`: the account was deleted between the check of the session and this read, by its owner on another device or with the whole business.

1. Load the account (email, company).
2. Without a company: `account`.
3. Load the members and apply `deletionScopeOf`.
4. `membership`: compute the notices. `attendsChats`, `readsPayments` and `assistants` are asked only for an active person, and `otherAdministrator` only for an active administrator; `readsPayments` also needs an administrator and a country with a payment reader (`offersPaymentReader`).
5. `company`: whether there are other people, active or not, and `countTaxDocuments(companyId)` from invoicing: `{ any, unconfirmed }`, where `unconfirmed` counts submissions `queued` or `unconfirmed`.

### 5.2 `deleteAccount(input, access, deps)`

```ts
export type DeleteAccountInput = Readonly<{ password: string; scope: DeletionScope }>;
export type DeleteAccountError = Unavailable | Readonly<{ code: "ACCOUNT_NOT_FOUND" | "PASSWORD_INCORRECT" | "TOO_MANY_ATTEMPTS" | "DELETION_SCOPE_CHANGED"; message: string }>;
export type DeleteAccountDependencies = Readonly<{
  takeAttempt: (userId: UserId) => boolean;
  checkPassword: (userId: UserId, password: string) => Promise<Result<boolean, Unavailable>>;
  findAccount: (userId: UserId) => Promise<Result<Account | null, Unavailable>>;
  deleteLooseAccount: (userId: UserId) => Promise<Result<boolean, Unavailable>>;
  transaction: TeamTransaction;
  lockCompany: (companyId: CompanyId) => Promise<Result<LockedCompany | null, Unavailable>>;
  findMembers: (companyId: CompanyId) => Promise<Result<readonly Member[], Unavailable>>;
  eraseAccounts: (companyId: CompanyId, userIds: readonly UserId[], at: Date) => Promise<Result<null, Unavailable>>;
  removePersonName: (companyId: CompanyId, userId: UserId) => Promise<Result<null, Unavailable>>;
  closeCompany: (companyId: CompanyId, at: Date) => Promise<Result<null, Unavailable>>;
  clock: () => Date;
}>;
```

Output: `Readonly<{ deleted: DeletionScope; companyId: CompanyId | null }>`.

1. Take one attempt of the person's window: 10 per 15 minutes, initial values, adjustable with `ACCOUNT_DELETION_ATTEMPTS`. It uses `createFixedWindowLimiter`, per process.
2. Check the password, outside any transaction because hashing is slow. The adapter compares with Better Auth's own `verifyPassword` over the `credential` account; without one it is `false`, and recovering the password creates it.
3. Without a company: refuse if `scope` is not `account`; `deleteLooseAccount` deletes, in one transaction, the row `WHERE "companyId" IS NULL` and the person's `verification` rows, which have no foreign key to it. Zero rows means that the person joined a business meanwhile: `DELETION_SCOPE_CHANGED`.
4. With a company: the transaction of §11.

### 5.3 `checkAccountDeletion({ userId })`

Output `{ exists: boolean }`: a `user` row with that id and no `deletedAt`. It needs no session. The id is a random value that only the person's own clients and their team hold; it says nothing about an email.

### 5.4 `deleteMarkedCompanies(signal, deps)` (worker)

1. List the marked companies, oldest first.
2. For each, in its tenant: read images in batches of 100 with a cursor by id and delete their files, 10 at a time. Their rows stay until step 3.
3. Delete each table of `companyTables` (§7), children first, in batches of 500 rows, one transaction per batch, until a batch comes back short. `Image` deletes the files of each batch before its rows.
4. Delete the company's jobs in the queue schema, in batches, outside any transaction of the next step.
5. In one transaction: delete the company's `user` rows and the `Company` row.
6. A failure stops that company, is logged and leaves it for the next run; the next company continues. The run starts no work after 240 seconds or an aborted `signal`.

Step 2 exists so that photos stop being public first. A business without messages skips it and deletes its photos last, with their `Image` rows. Deleting a missing file succeeds, so every step can repeat.

### 5.5 `alertOverdueCompanyDeletions(deps)` (worker)

Once a day at 09:00: companies marked more than 3 days ago produce one email with each company's id and date, never its name. The recipient is the one invoicing already reads, exposed by its composition. Without a recipient or a sender it logs an error.

### 5.6 Existing pieces that change

| Piece | Change |
| --- | --- |
| `findUserNames`, `findPeopleNames` | A row with `deletedAt` answers the empty name; no longer an error in the register |
| `findMembers`, `findUser`, `isCompanyUser`, `findAccount` | Ignore rows with `deletedAt`. The team list, inviting, the role changes and the access of a request follow from it |
| `active-people-repository.ts` | No change: the erased row is inactive |
| `describeMovementActor` | Answers `{ kind: "deleted_account" }`; the contract's `kind` is already an open string |
| `settle` in the pg-boss provider | Asks `isCompanyOpen(companyId)` before a handler or its dead letter; a closed or missing company completes the job without running it. The step that follows a dead letter still runs, because it releases the ordering key |
| Sign-in, forgot and reset password pages | `invitation-origin.ts` becomes `auth-origin.ts`, with the closed set `invitation` and `account-deletion`. The flag travels through the reset link. It stays a flag, never an address |
| `index-product-images.ts`, `tag-products.ts` | List companies from users without `deletedAt`, so a business being deleted makes no paid call |

## 6. Domain and typing

```ts
export type DeletionScope = "account" | "membership" | "company";

export function deletionScopeOf(userId: UserId, members: readonly Member[]): Exclude<DeletionScope, "account">;

export type DeletionPreview =
  | Readonly<{ scope: "account"; email: string }>
  | Readonly<{ scope: "membership"; email: string; companyName: string; otherAdministrator: boolean; attendsChats: boolean; readsPayments: boolean; assistants: boolean }>
  | Readonly<{ scope: "company"; email: string; companyName: string; otherPeople: boolean; taxDocuments: Readonly<{ any: boolean; unconfirmed: number }> }>;

export type PersonName = Readonly<{ kind: "known"; name: string } | { kind: "deleted" }>;
```

| Type | Why |
| --- | --- |
| `DeletionScope` | The three outcomes of the product; no existing type says what a deletion covers |
| `DeletionPreview` | Each case shows different data |
| `PersonName` | The empty string is only the stored and wire form. `personName(value: string)` in `users/domain/` turns it into this union, so a screen cannot print an empty name |

`deletionScopeOf` answers `company` when the person is an active administrator and no other member is one; otherwise `membership`. A deactivated administrator is `membership`.

`PersonName` reaches the order view and its discounts, the stock movements, the open and closed shifts, their expenses and sales by seller, and «Atendido por». Each screen writes «Cuenta eliminada» / «Conta excluída» from its own translations; core sends no translated text.

## 7. Persistence

**Migration `add_account_deletion`** (T0)

| Change | Detail |
| --- | --- |
| `user.deletedAt` | `timestamptz NULL` |
| `CHECK user_deleted_is_empty` | With `deletedAt`: `name = ''`, `image IS NULL`, `companyAccessActive = false` and `companyId IS NOT NULL` |
| `Company.deletionRequestedAt` | `timestamptz NULL`, with a partial index for the marked ones |

Adding a nullable column rewrites nothing. The erased row's email is `deleted-<random uuid>@deleted.invalid`: the column is unique and required, and `.invalid` can never receive mail. It is random so that nobody can register it beforehand and make the deletion fail on the unique column.

**Migration `add_company_deletion_functions`** (T2)

| Function | What it does |
| --- | --- |
| `list_companies_marked_for_deletion()` | Id and date, oldest first |
| `delete_marked_company_records(company uuid, batch int)` | Deletes up to `batch` rows of `StockMovement`, then `StockAdjustment`, then `BusinessFeature` of that company and returns how many. It raises an error unless the company is marked |
| The eight functions that list companies for background work | Same signature, now excluding marked companies: expired catalog orders, message traces, wallet payments and screenshot cases, overdue stock, due tax checks, due tax alerts, connected social accounts |

All are `SECURITY DEFINER` with a fixed `search_path`, `PUBLIC` revoked and execute granted to `core_app`, also in `provision-role.sql`. `core_app` still has no `DELETE` on those three tables, so stock history stays append-only in daily use.

**Order of the tables.** `companyTables` in `account-deletion/infrastructure/company-tables.ts` is one constant list, children first. The feature reads other features' tables only here. Reason: the order is global, and each feature deleting its own part could not guarantee it.

**Coverage.** The same file classifies every other table as `account` (deleted with a person), `shared` (catalogs, keys and counters) or `through_parent` (company data without `companyId`, with the table it hangs from). Two integration tests use it:

| Test | What fails it |
| --- | --- |
| Classification, against the database catalog | A table in no class or in two; a table with `companyId` outside the company list; a table without `companyId` that references a company table, directly or through others, and is not `through_parent`; an order that breaks a foreign key |
| Deletion of a whole business | A company or `through_parent` table that has no row of the business before deleting, or any row after. The test data must therefore fill every table |

Today no table is `through_parent`: the 17 without `companyId` are accounts, catalogs, keys and counters. A new table without any foreign key also fails the classification, so whoever adds it must say whose data it holds.

**Names in JSON.** `orders` exposes `removePersonName` for `Order.discount`, `OrderItem.discounts` and the two `discountsBefore`; `cash-register` exposes it for `RegisterShift.summary`. Both match by user id inside the company. The register's expenses carry no user id, so the names of a shift are matched through its `RegisterExpense` rows (`recordedByUserId`, `voidedByUserId`) by expense id.

## 8. Contracts between applications

`shared/contracts/account-deletion.ts`, new. `apiErrorCodeSchema` in `shared/contracts/registration.ts` is a closed list and gains `ACCOUNT_NOT_FOUND`, `DELETION_SCOPE_CHANGED`, `PASSWORD_INCORRECT` and `RATE_LIMITED` where missing. Installed apps never call these routes.

| Operation | Request | Answer |
| --- | --- | --- |
| `GET /api/account-deletion` | — | `200` `DeletionPreview` |
| `POST /api/account-deletion` | `{ password (1 to 128), scope }` | `200 { deleted: DeletionScope }` |
| `POST /api/account-deletion/check` | `{ userId }` | `200 { exists }` |

| Error | HTTP | `code` |
| --- | --- | --- |
| Invalid body | 400 | `INVALID_INPUT` |
| No session | 401 | `UNAUTHENTICATED` |
| Email not verified | 403 | `EMAIL_VERIFICATION_REQUIRED` |
| Case changed | 409 | `DELETION_SCOPE_CHANGED` |
| The account no longer exists, although the session was valid when the request arrived | 410 | `ACCOUNT_NOT_FOUND` |
| Wrong password | 422 | `PASSWORD_INCORRECT` |
| Too many attempts | 429 | `RATE_LIMITED` |
| Database unavailable | 503 | `SERVICE_UNAVAILABLE` |

The first two are mounted after `loadApiAccess` and before `requireApiCompany`, like `/api/me`, because people without a company and deactivated people use them. The check is mounted before `loadApiAccess`, limited to 30 requests per minute per IP. All answer `Cache-Control: no-store`. A successful `POST` made with a cookie also clears it. Assistant tokens do not reach `/api`.

## 9. Events and cross-feature integration

No new event. A deletion does not publish: its only consumer is the scheduled job, which reads the marker.

| Job | When | Policy |
| --- | --- | --- |
| `delete-marked-companies` | Every 5 minutes | No retry (the next run is the retry), `expireInSeconds` 290, standard queue |
| `alert-overdue-company-deletions` | Daily, 09:00 Lima | No retry: a repeat could send the email twice, and the next day alerts again |

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Before the commit | Everything rolls back | «No sabemos si tu cuenta se eliminó.»; **Comprobar** returns to the screen |
| After the commit, answer lost | The account is gone | **Comprobar** shows the confirmation |
| Worker down or restarted midway | The marker stays; the next run continues | None |
| File storage unavailable | The rows of those files stay; the next run repeats | None |
| A handler that was already running inserts a row | The batch or the last step fails on its foreign key; the next run deletes that row | None |
| It keeps failing | Daily email from the third day | None |

A tax submission already handed to its provider when the business is deleted finishes there; `queued` and `unconfirmed` ones are neither sent nor checked again.

## 10. Mobile

### 10.1 Screens and flow

New feature `apps/mobile/src/features/account-deletion/`.

| File | Change |
| --- | --- |
| `domain/deletion-attempt.ts` | States `idle`, `sending`, `refused`, `in_doubt`, `deleted`; which one follows each answer |
| `application/delete-account.ts` | Marker, request, check and clean-up, with injected dependencies |
| `application/clear-device.ts` | §10.2 |
| `infrastructure/account-deletion-api.ts` | The three operations with the shared contract; 15 s limit on the confirmation |
| `infrastructure/deletion-marker.ts` | `yoyos_account_deletion_v1` in SecureStore: `{ userId, companyId, scope, companyName, state }`, with `state` `sent` or `deleted` |
| `presentation/account-screen.tsx`, `delete-account-screen.tsx`, `deleted-screen.tsx`, `translations.ts` | The product's screens in Spanish and Portuguese |
| `src/app/account/index.tsx`, `src/app/account/delete.tsx` | Root routes with no permission, for the ready state |
| `app/(tabs)/settings/index.tsx`, `app/(tabs)/index.tsx` | Entry **Cuenta**: Configuración for whoever has it; Inicio for the rest |
| `users/presentation/access-screen.tsx`, `invitations-screen.tsx`, `access-deactivated-screen.tsx` | **Eliminar mi cuenta** and **Política de privacidad**, rendered in place because routes exist only in the ready state |
| `composition/create-auth-operations.ts` | `signIn` settles the marker before sending the credentials (§10.2) |
| `users/presentation/access-provider.tsx` | States `clearing_device` and `account_deleted`, which unmount the ready tree before the clean-up |
| `whatsapp/infrastructure/sqlite-message-store.ts` | `hasUnsynced(companyId)`, with the existing meaning of `unsynced` |

Unsent sales come from `pendingOrderStore.list(companyId)`. The policy opens with `Linking.openURL` on `EXPO_PUBLIC_PRIVACY_POLICY_URL`, set in `.env.production`.

| Situation | Decision |
| --- | --- |
| `isOnline()` is false before sending | «Sin conexión. Tu cuenta no se eliminó.»; no marker |
| `400`, `403`, `409`, `422`, `429` | Definite refusal: remove the marker and show its message; `409` loads the preview again |
| `410` when confirming | The account no longer exists: the same as success, with the confirmation of an account |
| `410` when loading the screen | Nobody confirmed anything on this phone: read the access again, which ends at the sign-in screen. Nothing is cleared |
| Exception, 15 s limit, `5xx` or `401` after sending | In doubt: only **Comprobar**. It asks the check, never repeats the deletion |
| The check says that the account exists | Remove the marker, load the preview again; if there is no session, sign in |
| The app starts with a marker | §10.2 |

### 10.2 Clearing the phone

In this order, each step awaited and repeatable; a failed step does not stop the others:

1. Unlink WhatsApp with the existing `unlinkAccount`; `remoteLogoutConfirmed: false` adds the existing notice. `NOT_LINKED` is success.
2. Close and delete `yoyos-whatsapp.db`, then its key. `whatsapp-runtime.ts` and `local-database.ts` gain a `close` that forgets their cached instance.
3. Delete the native WhatsApp state with a new general operation of the module, `deleteLocalData()`: session, inbox, images, state file and Android Keystore entries.
4. The existing sign-out clean-ups (notices, payment methods, payment reader), now awaited.
5. The company's unsent sales and unconfirmed additions, the chosen branch, the printer and the label images. The additions store gains an index per company, because its keys cannot be listed.
6. The local session, and last the marker.

If any step failed, the screen adds «No pudimos borrar los datos de este teléfono. Desinstala la app para quitarlos.» and the marker stays in state `deleted`.

**The marker never acts on another account.** It belongs to `userId`, and the clean-up runs only while no session of another account exists. `signIn` is the app's only way to a session, so it settles the marker first:

| Moment | Marker `sent` (answer unknown) | Marker `deleted` |
| --- | --- | --- |
| Core confirms the deletion | Becomes `deleted`; the clean-up runs | — |
| The app starts, before restoring the session | Ask the check. The account exists: remove the marker. It does not: `deleted` and clean up. No answer, `429` included: normal start, nothing is cleared | Repeat the clean-up; it needs no connection |
| Someone taps sign in, with any email | Ask the check and do the same. No answer: remove the marker without clearing | Repeat the clean-up once |
| After that attempt, whatever its result | Remove the marker, and only then send the credentials | The same |

- **A marker that cannot be read** (secure storage fails, or its content is not valid) never clears anything, because nobody knows whose it is. The app starts as if there were none, and the next sign-in removes it without clearing and goes on. Removing does not need to read or decrypt it, so a damaged value locks nobody out. The old data may stay on the phone, as when the clean-up gives up.
  - If it becomes unreadable between sending the request and core's confirmation, the account is already deleted: the app ends its session as in a normal sign-out, clears nothing else and shows the confirmation with the sentence of a failed step, «No pudimos borrar los datos de este teléfono. Desinstala la app para quitarlos.» (decided by the coordinator during implementation). If the marker `sent` could not be written, the request is not sent and nothing is deleted.
- If the marker cannot be removed either, that sign-in stops with the existing secure storage error, and each new attempt tries again. This blocks nothing that would have worked: the session is saved in the same storage. A session and a foreign marker can therefore never coexist.
- Sign-in and clean-up share one queue: a sign-in waits for a clean-up in progress, and no clean-up starts once credentials are being sent.
- The cost of giving up at sign-in is that old data may stay on the phone, encrypted and out of view, which the message already warned about. Losing an active account's data would be worse.
- On iOS `deleteLocalData()` does not exist, so that step is reported as failed once and is not repeated: the marker is removed after the first clean-up.

**Shared phones, accepted limit.** The WhatsApp database and link are one per phone, shared by every business used on it, and are deleted whole. If another business used the same phone, its messages that had not yet reached Yoyos are lost, and its WhatsApp is unlinked when it is the active link. What it had already sent stays in Yoyos. The unsent warning counts only the current business. This is the data present when the deletion is confirmed; an account that signs in later is protected by the marker rules.

Normal sign-out does not change. Another person's phone of a deleted business gets `401` and shows the sign-in screen, as today.

### 10.3 Android release

| Piece | Change |
| --- | --- |
| `apps/mobile/app.config.js` | `android.allowBackup: false`; `microphonePermission: false` in the image picker; `android.blockedPermissions` with the permissions below; the plugin of the next row |
| `apps/mobile/plugins/with-release-check.js` | A config plugin that makes the generated `android/app/build.gradle` apply `release/release-check.gradle`. `android/` is generated and not in Git, so an edit there would be lost |
| `apps/mobile/release/release-check.gradle` | Task `checkReleaseRequirements` of the release variant. Its inputs are the merged manifest and the merged native libraries that Gradle packages. The tasks that package the APK and the bundle (`packageRelease`, `packageReleaseBundle`) depend on it, so neither file is written when it fails |
| `apps/mobile/release/check-release.js` | What the task runs, with Node and no dependency: compares permissions and their `maxSdkVersion` with the list, requires `allowBackup` off, and reads the `LOAD` segments of every `arm64-v8a` and `x86_64` library. It names each failure and exits with an error |
| `apps/mobile/release/android-permissions.json` | The approved list: name, `maxSdkVersion` when it has one, and reason. Names that carry the application id are written with a placeholder, so the test app passes too |
| `modules/whatsapp/scripts/build-go.sh` | `-ldflags="-extldflags=-Wl,-z,max-page-size=16384"` for Android, in the command and in its recorded copy; checks both libraries before publishing the `.aar`, so the problem appears before the app is built |
| `docs/app-updates.md` | The runbook says that the release build checks itself, what each failure means, how to approve a permission (its reason in the list) and that Play receives `bundleRelease`, with the same check |

The check is part of the build that produces the file to deliver, so it cannot be forgotten, and a failure leaves no APK or bundle. Debug builds do not run it. No CI workflow is added: the native build stays out of pull requests because it was slow. The cost accepted is that a permission added by an updated library is found on release day.

| Permission | Decision and reason |
| --- | --- |
| `RECORD_AUDIO`, `SYSTEM_ALERT_WINDOW` | Removed: nothing records or draws over other apps |
| `USE_BIOMETRIC`, `USE_FINGERPRINT` | Removed: no saved value asks for authentication |
| `RECEIVE_BOOT_COMPLETED` | Removed: it only restores scheduled local notices, which the app does not use |
| Launcher badge permissions, 16 | Removed: the app never sets a badge |
| Network, camera, notices, foreground service, `WAKE_LOCK`, `VIBRATE`, Firebase, storage up to SDK 32, Bluetooth, location up to SDK 30 | Stay, each with its reason in the list |

The native change alters the fingerprint, so it needs a new APK, as the product expects.

## 11. Transactions and concurrency

Deleting the account of a person with a business, one transaction in the company's tenant (`lockTimeoutMs` 2000, `statementTimeoutMs` 8000, timeout 10000):

1. Lock the `Company` row with `lockCompany`: `FOR UPDATE` when the requested scope is `company`, because step 6 changes a unique key of the row and a sale in flight would deadlock with a weaker lock taken first; `FOR NO KEY UPDATE`, as in team changes, when it is `membership`. It is missing or already marked: `ACCOUNT_NOT_FOUND`. The lock also holds back new sales, which number themselves on that row, so everything that needs no lock happens before.
2. Read the members without `deletedAt`; the person is not there: `ACCOUNT_NOT_FOUND`.
3. Compute `deletionScopeOf`; it differs from `input.scope`: `DELETION_SCOPE_CHANGED`, with nothing written.
4. `eraseAccounts` for the person or, with `company`, for every member. It takes `FOR UPDATE` on their rows in id order; deletes `session`, `account`, `verification` (by email and by user id), `PushDevice`, `AccountSignup`, their `oauthRefreshToken`, `oauthAccessToken` and `oauthConsent`, `AssistantConnection` and their branch and warehouse assignments; then empties the row and sets `deletedAt`. It never deletes an `oauthClient`, which is an assistant's registration and could serve other people: if one names the person, `userId` is cleared.
5. `membership`: `removePersonName` in orders and in the register.
6. `company`: `closeCompany` sets `deletionRequestedAt`, `catalogPublished = false` and `catalogSubdomain = NULL`, and deletes the pending invitations.
7. Commit, then log.

All tables are in one database, so there is no compensation. The transaction uses the tenant client; `systemPrisma` would open another connection outside the lock.

| Simultaneous operations | Result |
| --- | --- |
| Two last administrators confirm | The lock orders them: the first is `membership`; the second recomputes `company` and gets `DELETION_SCOPE_CHANGED` |
| One confirms while the other is deactivated or demoted | Same lock, same answer |
| Someone joins a business being deleted | They wait for the lock and find no invitation |
| The person joins or creates a business while deleting an account without one | The conditional delete affects no row: `DELETION_SCOPE_CHANGED`. The same clearing of `oauthClient.userId` runs first, because that key cascades |
| Confirming twice | The second has no session: `401`, and the check says that it does not exist. If it had passed the session check, `410` |
| A sale of the person in flight | It holds a key-share lock on their row, so one waits for the other; the sale is recorded and shows «Cuenta eliminada» |

**Accepted limit:** a sale with a manual discount that read the person's name before the deletion and is written right after it keeps that name in that one discount. The same holds for a register closing that read the names before the deletion and is saved right after it: that one summary keeps the name. Extended to closings by the coordinator during implementation: the window is one transaction, and locking open shifts would make deletions compete with sales.

## 12. Code organization

| Area | Files |
| --- | --- |
| `apps/core/src/features/account-deletion/` | `domain/{deletion-scope,deletion-preview}.ts`; `application/{preview-account-deletion,delete-account,check-account-deletion,delete-marked-companies,alert-overdue-company-deletions}.ts`; `infrastructure/{account-eraser,password-check,person-names,company-tables,company-purge-repository}.ts`, `infrastructure/emails/overdue-deletion-email.tsx`; `presentation/{api-routes.ts,delete-account-screen.tsx}`; `composition.ts` (requests) and `purge-composition.ts` (worker) |
| Capabilities other features expose | `team`: transaction, lock and members. `orders`, `cash-register`: `removePersonName`. `invoicing`: `countTaxDocuments` and the alert recipient. `catalog`: release the subdomain. `shared/images`: read keys, delete file and rows. `shared/events`: `deleteCompanyJobs(companyId)` |
| Core web | `app/routes/delete-account.tsx` at `/delete-account` and `/:locale/delete-account`; `app/auth-origin.ts`; texts in `app/locales.ts` |
| Contact | `shared/privacy-contact.ts` with the privacy email, used by core and by the landing's `legal-owner.ts`. The WhatsApp number is `PRIVACY_WHATSAPP_NUMBER` in core; without it the page shows only the email |
| Landing | `privacy-policy.astro`, `terms-of-use.astro`, `demo-form.ts` (`consent_text_version`), `site-config.ts` with the required `PUBLIC_ACCOUNT_DELETION_URL` |
| Material | `docs/google-play.md`: takes the «Google Play» section of `docs/payment-reader.md`, which links to it |

The web page follows `assistant-authorize.tsx`: its loader reads the session, it forbids framing and caching, and it handles a lost answer. Without a session it renders the explanation; an unverified account goes to `/check-email`; any other status, deactivated included, gets the screen. The confirmation is shown without navigating, because the session no longer exists.

Domain and contracts carry no country or agency name: `taxDocuments` and `readsPayments` are general, and SUNAT, Yape and Plin appear only in translated texts.

**Variables.** `ACCOUNT_DELETION_ATTEMPTS` (optional) and `PRIVACY_WHATSAPP_NUMBER` are new; each is documented in `apps/core/.env.example` and `compose.yaml` by the task that adds it, and the founder sets the second in Coolify. The worker needs `INVOICING_ALERT_EMAIL`, the email sender and the file storage variables in Coolify. No task edits `compose.prod.yaml`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `account_deleted` | info | `deleteAccount`, after commit | `["userId","companyId","scope","accounts","durationMs"]` |
| `account_deletion_refused` | info | `deleteAccount` | `["userId","companyId","errorCode"]` |
| `account_deletion_failed` | error | `account-eraser` | `["userId","companyId","stage","errorCode"]` |
| `company_deletion_progress` | info | `deleteMarkedCompanies`, per company and run | `["companyId","rows","files","finished","durationMs"]` |
| `company_deletion_failed` | error | `deleteMarkedCompanies` | `["companyId","stage","table","errorCode"]`, plus `err` with `errorCode` `UNEXPECTED` when something was thrown |
| `company_jobs_deletion_failed` | warn | `deleteCompanyJobs` | `["companyId","err"]` |
| `company_deletion_overdue` | error | `alertOverdueCompanyDeletions` | `["companyId","markedDays"]` |
| `company_deletion_alert_unconfigured` | error | Worker start | `["missing"]` |
| `company_deletion_alert_render_failed` | warn | `createNotifyOverdueDeletions` | `["err"]` |
| `event_skipped_company_closed` | info | pg-boss provider | `["companyId","handler","eventId"]` |

Never logged: names, emails, passwords, subdomains, file keys.

## 14. Tests

**Core, unit**

- `test("the only active administrator deletes the whole business")`
- `test("an administrator with another active one deletes only their account")`
- `test("a deactivated administrator neither counts as active nor deletes the business")`
- `test("refuses without deleting anything when the case changed since the person saw it")`
- `test("refuses a wrong password and stops checking after too many attempts")`
- `test("tells only an active person what stops on their phone")`
- `test("an empty stored name reads as a deleted account")`
- `test("one failing company does not stop the deletion of the next one")`
- `test("alerts only for companies marked longer than the limit, without their name")`

**Core, integration**

- `test("a seller who deletes their account loses the session and the store keeps orders, totals and stock")`
- `test("no table keeps the name or email of a deleted person")`
- `test("an address registered beforehand never stops a deletion")`
- `test("a new customer's order in flight finishes and then the business is deleted")`
- `test("orders, movements, discounts, expenses, open and closed shifts and a reprinted ticket show the deleted account")`
- `test("the same email registers again and gets an empty account")`
- `test("deleting the business ends every member's session and closes the catalog and its checkout links")`
- `test("two last administrators confirming at once delete one account and refuse the other")`
- `test("an account without a business and a deactivated one are deleted")`
- `test("an assistant connection of a deleted person stops working")`
- `test("the deletion check answers by id and never by email")`
- `test("deletes every row and file of the business and leaves another business and the shared catalogs identical")`
- `test("every table of the database is classified, also those without a company that hang from company data, and the order respects their references")`
- `test("the business of the deletion test has a row in every company table before it is deleted")`
- `test("deletes the stored jobs of the business and keeps those of another")`
- `test("an assistant registration used by two people survives the deletion of one")`
- `test("without a session nobody previews or deletes an account")`
- `test("answers that the account no longer exists when it was deleted after the session check")`
- `test("resumes after failing in the middle and ends the same")`
- `test("the protected records function refuses a company that is not marked")`
- `test("a pending tax submission of a deleted business is neither sent nor checked")`
- `test("a queued job of a deleted business completes without running")`

**Core web, integration**

- `test("the public page and its confirmation are in Portuguese under its language")`
- `test("after a lost answer the page offers only Comprobar and never repeats the deletion")`
- `test("recovering the password from the page returns to it after signing in")`
- `test("the origin of a sign-in is a known flag and never an address")`

**Core, E2E:** `test("a person opens the public page, signs in, deletes the business and reads the confirmation")`

**Mobile, integration**

- `test("a seller opens Cuenta from Inicio and an administrator from Configuración")`
- `test("shows each notice only when it applies, in Spanish and Portuguese")`
- `test("warns about unsent sales, with another text for a deactivated person")`
- `test("a lost answer offers only Comprobar and never repeats the deletion")`
- `test("clears chats, link, sales, read payments and session after deleting")`
- `test("finishes the clean-up at the next opening when the app closed midway")`
- `test("after a failed clean-up, another account signs in and keeps its chats, link and session at the next openings")`
- `test("after a start without connection, another account signs in and nothing of it is cleared")`
- `test("signing in again with the same email after deleting never clears the new account")`
- `test("a marker that cannot be read clears nothing and the next sign-in removes it and continues")`
- `test("sign-in stops when the marker cannot be removed, and works once it can")`
- `test("an account that no longer exists shows the confirmation when confirming and the sign-in screen when loading")`
- `test("asks to uninstall when the phone could not be cleared")`
- `test("opens the policy, and says so when it cannot")`

**Native and scripts:** `test("deleting the local data leaves no session, inbox, image or key")`; `test("the release check names a permission outside the list, or with another limit")`; `test("the release check fails when backup is allowed")`; `test("the release check names a library without 16 KB pages")`; `test("the generated release build depends on the check")`; `test("the Go build refuses a library without 16 KB pages")`

**Landing:** `test("the policy declares each data row and recipient and links the deletion page")`; `test("the terms no longer limit the policy to the web")`

**Manual, pending:** on the emulator, both deletions and the clean-up; on a phone, photos, notices with the app closed, WhatsApp in the background, the payment reader and Bluetooth printing; on a 16 KB system image, opening, linking and receiving a message.

## 15. Limits and checks during implementation

**Left out**

- Files without an `Image` row, from interrupted uploads, cannot be attributed to a business and are not deleted.
- Cloudflare may serve a cached copy of a deleted photo until its cache expires.
- `allowBackup: false` stops Google's cloud backup; a direct phone-to-phone transfer may still copy app files, whose keys do not leave the old phone.
- The attempts limit is per process and restarts on deploy.
- `deleteLocalData()` is Android only; on iOS the clean-up answers that it could not clear the phone.
- On a phone shared with another business, its unsent messages and its active WhatsApp link are lost (§10.2).

**To check**

- That Better Auth 1.7.14 exports `verifyPassword` from `better-auth/crypto`, and how `verification` stores a reset, before deleting by value.
- The time of a deletion with 50,000 messages and 5,000 orders. If checking a foreign key dominates, its index is added `CONCURRENTLY` in its own migration.
- That `removePersonName` fits its transaction limit with 5,000 orders.
- That `gomobile` passes the linker flag to both architectures.
- That blocking `SYSTEM_ALERT_WINDOW` does not break the development build; if it does, block it only outside development.
- That the Android Gradle plugin Expo 57 uses exposes the merged manifest and the merged native libraries of a variant to a task, and the names of the tasks that package the APK and the bundle. An APK left by an earlier build must not pass for a new one: the check deletes it when it fails.
- The cache time of the files' domain, to state it in the policy if it matters.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 schema and contract                 T4 Android release
              │                                       │
Wave 2:  T1 delete accounts   T2 delete the business's data   T3 clear the phone
              │                                       │
Wave 3:  T5 public page and policy (T1, T4)   T6 deleted people's names (T1)   T7 app screens (T1, T3)
```

8 tasks, sizes with tests, estimated and not measured:

| Task | Lines | What keeps it apart |
| --- | --- | --- |
| T0 | 250 | Frees T1, T2 and T3 to run at once |
| T1 | 1,300 | Sessions, permissions and concurrency, reviewed without display changes |
| T2 | 1,500 | The worker. Half of it is test data that fills every company table, which cannot be split from the deletion it proves |
| T3 | 1,000 | Local stores and Kotlin; with T7 it would pass 2,300 |
| T4 | 500 | Build and configuration; depends on nothing and runs beside T0 |
| T5 | 1,400 | Web page, landing and Play document; one reader and the same statements |
| T6 | 900 | How six features store and show a name; with T1 it would pass 2,100 |
| T7 | 1,300 | Screens and lost answer; needs T3's clean-up |

Not fewer: joining T1 with T6 or T3 with T7 passes 1,500 lines, and T0 and T4 share no area with the rest. T5 and T6 both add texts to `apps/core/app/locales.ts`, in different sections. T3 and T4 both work in `modules/whatsapp`, in Kotlin and in the build script.

### T0. Columns and contract

**Scope:** migration `add_account_deletion`; `shared/contracts/account-deletion.ts` with every status and code of §8; the new shared error codes; `DeletionScope`.
**Out of scope:** any behavior, functions of the purge.
**Acceptance criteria:**
1. An existing user and company keep their data, with both columns empty.
2. The database refuses a row with `deletedAt` that keeps a name or an active access.
3. The contract accepts the three previews, refuses one that lacks the fields of its case, and ignores fields it does not know, so an installed app keeps working when core adds one (changed by the coordinator after the review of T0).
4. Every error of §8 passes the shared error schema, `ACCOUNT_NOT_FOUND` included.

**Files:** modifies `apps/core/prisma/schema.prisma`, `shared/contracts/registration.ts`; creates `apps/core/prisma/migrations/<ts>_add_account_deletion/migration.sql`, `shared/contracts/account-deletion.ts`; pattern to follow: `shared/contracts/team.ts`.
**Review:** own — contract between web and mobile, and the table of accounts.
**Depends on:** nothing.

### T1. Delete accounts in core

**Scope:** §5.1 to §5.3, §5.6 except the provider, the sign-in origin and what T6 lists, `deletionScopeOf`, the routes of §8, §11, `countTaxDocuments`, `closeCompany`, and `docs/access.md`. `person-names.ts` starts as an empty list of removers that the transaction already runs last.
**Out of scope:** stored and shown names (T6), deleting the business's rows (T2), the public page (T5), the app (T3, T7).
**Acceptance criteria:**
1. Luis, seller of Kira Store with 12 orders and an open shift, deletes his account: his session ends, he cannot sign in, and the orders keep their totals and the stock does not change.
2. Rosa and Marta administer; both send `membership` at once: one is deleted and the other gets `409 DELETION_SCOPE_CHANGED`.
3. Rosa, the only administrator, sends `company`: Luis's next request gets `401`, his email registers again, and the catalog and a checkout link answer 404.
4. A wrong password answers `422`, the eleventh attempt in 15 minutes `429`, and nothing is deleted.
5. Luis is deleted while his second confirmation waits for the lock: it answers `410 ACCOUNT_NOT_FOUND`.
6. No account table holds Luis's name or email, nor does any table of Kira Store except the copies T6 removes. An invitation that another business sent to his email stays, as the product says.
7. The core titles of §14 about scope, password, notices, sessions, concurrency, the check, assistants and requests without a session are green.

**Files:** creates `apps/core/src/features/account-deletion/` (without the worker's files); modifies `apps/core/src/app.ts`, `composition/route-permissions.integration.test.ts`, `features/users/infrastructure/user-repository.ts`, `features/team/{composition.ts,infrastructure/team-repository.ts}`, `features/catalog/composition.ts`, `features/wallet-payments/composition.ts`, `features/assistants/composition.ts`, `features/invoicing/sale-document-composition.ts`, `apps/core/.env.example`, `compose.yaml`, the two scripts of §5.6; pattern to follow: `features/team/application/change-member.ts`.
**Review:** own — sessions, permissions, concurrency and irreversible deletion.
**Depends on:** T0.

**Implementation notes (performance):**
- The lock on `Company` also blocks new sales, which update `nextOrderNumber` on that row. Check the password and compute anything that needs no lock before the transaction, and run `removePersonName` last, just before the commit.
- `eraseAccounts` deletes and empties with one statement per table for all the members (`= ANY(ids)`), not one round per member.
- `verification` has an index only on `identifier`: delete by it where possible. Deleting by `value` scans the table; do it in one statement for all the members.

### T2. Delete the business's data

**Scope:** §5.4, §5.5, migration `add_company_deletion_functions`, `companyTables`, files, stored jobs, the check in the provider, both scheduled jobs, the email, and documentation in `docs/{persistence,event-bus,images}.md`.
**Out of scope:** marking the company from a request (T1); its tests set the marker directly.
**Acceptance criteria:**
1. A marked business with voided payments, issued boletas, closed shifts, assistants and photos ends with no row in any table, no file and no `Company` row; a second business with the same kinds of data and the couriers are identical.
2. The process stops after the orders were deleted: the next run ends the same.
3. A business with a submission `queued`: no call reaches the invoicing provider.
4. A new table fails the classification test in each of these cases: with `companyId` and not listed; without it but referencing `Order`; without any reference. A listed table that the test data leaves empty fails the deletion test.
5. A business marked 4 days ago produces one email a day to `INVOICING_ALERT_EMAIL` with its id; one marked yesterday, none.
6. The business's finished and failed jobs disappear; another business's stay.
7. The core titles of §14 about the worker, the tables, the jobs and the alert are green.

**Files:** creates the worker's files of `features/account-deletion/` and its migration; modifies `apps/core/scripts/provision-role.sql`, `src/worker.ts`, `src/composition/scheduled-jobs.ts`, `src/shared/events/{application/contracts.ts,infrastructure/pg-boss-provider.ts}`, `src/shared/images/`, `src/features/invoicing/tax-document-problems-composition.ts`; pattern to follow: `deleteExpiredCatalogOrders` and `invoicing/tax-document-problems-composition.ts`.
**Review:** own — company isolation, database permissions, jobs and irreversible deletion.
**Depends on:** T0.

**Implementation notes (performance):**
- `ChatMessage` has no index on `imageId`, so deleting an `Image` row while its messages exist reads the company's messages once per image. In step 2 of §5.4 delete only the files, and leave every `Image` row for step 3, when the messages are gone. No new index is then needed.
- Read the images of step 2 with a cursor by id, because their rows stay. A later run that finds no messages left skips step 2: step 3 deletes the files of whatever remains.
- The queue schema has no index by company, so `deleteCompanyJobs` reads the whole job table. Run it once per company, after its rows are gone, in batches by job id, and never inside the final transaction.
- `isCompanyOpen` runs for every job: one read by primary key of `deletionRequestedAt`, nothing else. A skipped dead letter must still run its `after` step, or its ordering key stays blocked.
- No file storage call happens inside a database transaction.
- `alert-overdue-company-deletions` runs without retries: the default three could repeat an email already sent, and the next day repeats the alert anyway.

### T3. Clear the phone

**Scope:** §10.2: `clear-device.ts`, `deletion-marker.ts` and its settling in `signIn` and at start, the check of `account-deletion-api.ts`, `deleteLocalData()` in the WhatsApp module, closing the database, awaited clean-ups, the index of unconfirmed additions, the provider's states and `deleted-screen.tsx`.
**Out of scope:** the screens that ask for the deletion (T7); its tests write the marker directly.
**Acceptance criteria:**
1. A phone with chats, link, unsent sales, read payments and a session, and a marker `deleted`: after opening the app nothing of that remains and the confirmation shows.
2. Deleting the database fails; Marta then signs in on that phone and links WhatsApp. At the next three openings her chats, link and session are intact and there is no marker.
3. The app starts without connection with a marker `sent`; later Marta signs in: the check runs before her credentials are sent and nothing of hers is cleared.
4. Rosa registers the same email again and signs in: her new account is not cleared.
5. The marker `sent` and the account still exists: the marker disappears and nothing is cleared.
6. The stored marker is damaged: the app opens normally, Marta signs in, nothing is cleared and the marker is gone.
7. The mobile titles of §14 about clearing and the marker, and the native one about local data, are green.

**Files:** creates `apps/mobile/src/features/account-deletion/{application/clear-device.ts,infrastructure/deletion-marker.ts,infrastructure/account-deletion-api.ts,presentation/deleted-screen.tsx,presentation/translations.ts}`; modifies `src/composition/{access-gate,auth,create-auth-operations,whatsapp-runtime}.ts`, `features/users/presentation/access-provider.tsx`, `features/whatsapp/infrastructure/local-database.ts`, `features/orders/infrastructure/pending-addition-store.ts`, `features/printing/infrastructure/printer-preference.ts`, `modules/whatsapp/android/` (Kotlin); pattern to follow: `features/payment-reader`'s clean-up in `composition/payment-reader.ts` and `NativeStateStore.endSession()`.
**Review:** own — sessions and irreversible deletion on the phone.
**Depends on:** T0.

### T4. Android release

**Scope:** §10.3.
**Out of scope:** version number, signing and uploading; the module's Kotlin (T3).
**Acceptance criteria:**
1. `assembleRelease` and `bundleRelease` finish, and the merged manifest has none of the removed permissions and `allowBackup` is `false`.
2. With a permission outside the list added by a library, `assembleRelease` fails naming it and produces no APK, without anybody running a script.
3. Every library of `arm64-v8a` and `x86_64` in the final app has `LOAD` segments of `0x4000`; with the libraries of the APK of 2026-12-21, the check fails naming `libgojni.so`.
4. On a 16,384-byte emulator the app opens, links WhatsApp and receives a message; if it was not tested, the pull request says so.
5. Photos, notices with the app closed, WhatsApp in the background, the payment reader and printing work.

**Files:** modifies `apps/mobile/app.config.js`, `apps/mobile/modules/whatsapp/scripts/{build-go.sh,test-build-go-contract.sh}`, `modules/whatsapp/build.contract.test.ts`, `docs/{app-updates,whatsapp-go-library-architecture}.md`; creates `apps/mobile/plugins/with-release-check.js`, `apps/mobile/release/{release-check.gradle,check-release.js,android-permissions.json}` and their tests; pattern to follow: `apps/mobile/scripts/braces-patch.test.js` for the tests and the checks of `build-go.sh`.
**Review:** final.
**Depends on:** nothing.

### T5. Public page, policy and Play material

**Scope:** `/delete-account` in both languages with its sign-in and recovery origin, account switch, framing protection and lost answer; `/privacidad`, `/terminos` and `consent_text_version`; `docs/google-play.md`; `docs/landing.md`.
**Out of scope:** publishing the policy, FAQ 6, uploading the app, the video. In `apps/core/app/locales.ts` it touches only its own section, the texts of the deletion page; T6 edits the same file in parallel.
**Acceptance criteria:**
1. Without a session the page names Yoyos, what is deleted, the 30 days, what is not deleted and the contact; it never says whether an email has an account.
2. Rosa taps **Iniciar sesión para continuar**, recovers her password, signs in, returns to the page and deletes the business.
3. A deactivated person and one without a business delete their account there.
4. `/privacidad` declares every row of the product's two tables, links the page, and each statement matches the delivered code; what is still to be confirmed is not stated.
5. `docs/google-play.md` has a text for every section of Play Console, within Google's limits, and its permissions match T4's list.
6. In Portuguese the page, its errors and its confirmation are in Portuguese; after a lost answer it offers only **Comprobar**.
7. The core web, E2E and landing titles of §14 are green.

**Files:** creates `apps/core/app/routes/delete-account.tsx`, `features/account-deletion/presentation/delete-account-screen.tsx`, `shared/privacy-contact.ts`, `docs/google-play.md`, `apps/core/tests/e2e/account-deletion.spec.ts`; modifies `apps/core/.env.example`, `compose.yaml`, `apps/core/app/{routes.ts,locales.ts,invitation-origin.ts}`, `app/components/auth-form.tsx`, `app/routes/{forgot-password,reset-password}.tsx`, `composition/page-permissions.integration.test.ts`, `landing/src/content/{privacy-policy.astro,terms-of-use.astro,legal-owner.ts,demo-form.ts}`, `landing/src/config/site-config.ts`, `landing/.env.{example,production}`, `landing/tests/build-output/`, `docs/{landing,payment-reader}.md`; pattern to follow: `apps/core/app/routes/assistant-authorize.tsx`.
**Review:** own — sign-in, password recovery and the page that confirms an irreversible deletion.
**Depends on:** T1, T4.

### T6. Names of deleted people

**Scope:** `PersonName` (§6), `removePersonName` in orders and cash register and its place in `person-names.ts`, live names of §5.6, «Cuenta eliminada» on every web screen, on the ticket, and in the app's stock movements and discounts; `docs/cash-register.md`.
**Out of scope:** erasing the account (T1). In `apps/core/app/locales.ts` it touches only its own section, the texts of a deleted person's name; T5 edits the same file in parallel.
**Acceptance criteria:**
1. Luis deletes his account: the order, its discount, the stock movements, his expense, the shift he left open, a closed shift and a reprinted ticket read «Cuenta eliminada», with the same amounts; in Portuguese, «Conta excluída».
2. No column of Kira Store holds his name, JSON included; the names of the others are intact.
3. The shift he left open can be closed by another person.
4. The app shows the same in stock movements and in a discount.
5. The titles of §14 about the empty name, tables that keep a name and records that show the deleted account are green.

**Files:** creates `features/users/domain/person-name.ts` and its test; modifies `features/account-deletion/infrastructure/person-names.ts`, `composition/stock-movements.ts`, `features/users/infrastructure/user-repository.ts`, `features/cash-register/{composition.ts,application,infrastructure,presentation}`, `features/orders/{composition.ts,infrastructure,presentation/order-discount-view.ts}`, `features/in-store-sales/application/draw-order-ticket.ts`, `features/products/application/list-stock-movements.ts`, `app/routes/order-detail.tsx`, `app/locales.ts`, all in `apps/core`; and in `apps/mobile/src/features/`, `products/presentation/stock-movement-sheet.tsx`, `orders/presentation/discount-model.ts` and their translations; pattern to follow: `describeMovementActor`.
**Review:** own — changes stored discounts and closed shifts inside the deletion's transaction.
**Depends on:** T1.

**Implementation notes (performance):**
- `removePersonName` is one `UPDATE` per column for the whole company, limited to rows whose JSON is not null and contains the person's id (for closed shifts, also those with an expense the person recorded or voided). It never loads orders into Node or updates them one by one.

### T7. Delete the account from the app

**Scope:** §10.1 except what T3 delivers: **Cuenta** and **Eliminar mi cuenta** in every state, notices, unsent warnings, sending, lost answer and **Comprobar**, the policy link.
**Out of scope:** the clean-up and the marker's rules (T3), release permissions (T4), names (T6).
**Acceptance criteria:**
1. A seller opens Inicio → Cuenta, deletes the account and returns to the start; the phone has no chats, link, unsent sales, read payments or session.
2. The connection drops after sending: only **Comprobar** appears; when the account is gone it shows the confirmation and clears the phone.
3. Confirming answers `410`: it shows the confirmation and clears. Opening the screen answers `410`: it goes to sign in and clears nothing.
4. A deactivated person with an unsent sale reads that it will not be sent by itself; a person without a business deletes their account from the company form.
5. With the phone in Portuguese every text is in Portuguese.
6. The remaining mobile titles of §14 are green.

**Files:** creates the rest of `apps/mobile/src/features/account-deletion/` and `apps/mobile/src/app/account/`; modifies the settings, home, access, invitations and deactivated screens of §10.1, `features/whatsapp/infrastructure/sqlite-message-store.ts`, `apps/mobile/.env.{example,production}`; pattern to follow: `features/users/presentation/invitations-screen.tsx` and `features/orders/application/in-doubt.ts`.
**Review:** own — contract with core and the request of an irreversible deletion.
**Depends on:** T1, T3.

### Final verification

The manual checks of §14, an APK and a bundle built from the integrated branch, which run the release check, and each statement of the policy and the Play document against the integrated code. Results go in the pull request description, with each remaining permission and its reason, the founder's manual steps (Coolify variables, old database copies, Play Console) and the legal points of the product draft.

## 17. Questions decided by the review gate

Approved in the second round of the design gate on 2026-12-28, for the founder to confirm in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| What stays in the database of a person who deletes their account while the store continues? | An emptied row: id, store, role and dates | Architecture reviewer, round 1; confirmed in round 2 | It identifies nobody, and orders, stock and register keep their references and rules | Deleting the row: changes twelve references and four rules in money and stock tables |
| Does CI check permissions and 16 KB on native pull requests? | No. The release build checks itself and fails | Architecture reviewer, round 1 (no CI workflow); amended by the coordinator (automatic, not by hand) because the task asks for an automatic check; confirmed by the reviewer in round 2 | The native build stays out of pull requests for being slow, and the check depends on nobody remembering it | A CI workflow, about 10 minutes unmeasured; a script run by hand, which can be forgotten |
| Where does the founder's alert go? | `INVOICING_ALERT_EMAIL`, without a new variable | Architecture reviewer, round 1; confirmed in round 2 | One address less to set and forget | Its own recipient variable |
| Is losing another business's unsent messages on a shared phone acceptable? | Yes, as a stated limit | Architecture reviewer, round 1; confirmed in round 2 | It needs two businesses on one phone, which is rare | Deleting only one business's part of the local database |

**Decided unless objected**

- The business's data starts to be deleted within 5 minutes of confirming, not at day 30; the 30 days are the limit for repeating what fails.
- The founder gets a daily email from the third day if a deletion does not finish, at the address of the invoicing alerts.
- The stored names inside discounts and closed shifts are emptied: the only change a closed shift accepts.
- A business's finished jobs are deleted with it; today they are kept forever.
- After a lost answer the app asks a small sessionless check by account id, because a closed session does not prove a deletion.
- On the phone, the chats of every business used there are deleted, because they share one encrypted database.
- If clearing the phone keeps failing, Yoyos gives up when someone signs in, so it never touches the new account; the old data stays until the app is uninstalled.
- A new permission that a library adds stops the release build until its reason is written in the approved list.
- Biometrics, start-with-the-phone and launcher badge permissions are removed: nothing uses them.
- The privacy email moves to one shared file for the web and the landing.
- `docs/google-play.md` keeps its texts in Spanish, as the product asks, although permanent documents are in English.
- Photos already cached by Cloudflare may remain visible to whoever has the address until the cache expires.

**Deferred with real risk:** none beyond the product draft's: Google may reject the background use of WhatsApp or the notification access.
