# Automatic confirmation of Yape and Plin payments: technical design

**Status:** design closed, pending implementation. The questions decided by the review gate (section 17) are pending the founder's confirmation in the final pull request. Based on `docs/drafts/confirmacion-automatica-de-pagos-yape-pl.md` (definition ready to implement). Base: `jorgeluis594/confirmacion-automatica-de-pagos-yape-pl` at `3f18a646`. Todoist 6j7hjcVhG5vh2H6V.

## 1. Technical goal

An Android native module reads notifications only from an allowlist of packages and keeps them in a small on-device queue. The mobile app parses them in TypeScript into read payments (provider, amount, sender, code, time) and sends each one to core under the seller's session. Core stores it for one hour in `WalletPaymentEvent`, with the sender name encrypted, and publishes `wallet_payment_received`. A buyer report publishes `payment_reported`. A worker handler for each event runs the same matching: a unique pair between a pending report and a read payment confirms the report with the actor `system`, inside one transaction that also uses up the read payment and publishes the in-transaction `payment_confirmed` (stock). Ambiguous reports show candidates, which the seller picks with **Es este pago** through a seller endpoint. A scheduled job deletes read payments older than one hour.

```text
Wallet app notification
  → NotificationListenerService (Kotlin, package allowlist) → native queue (app sandbox)
  → Headless JS task / app foreground → parse (TS, country rules) → POST /api/wallet-payments
core web: registerWalletPayment → WalletPaymentEvent (RLS, pgcrypto) → publish wallet_payment_received
core web: reportPayment (buyer) → Payment reported → publish payment_reported
worker:  match-received-wallet-payment / match-reported-payment → matchWalletPayment
         → unique pair → confirmWalletPayment (order lock, consume read payment, Payment confirmed, payment_confirmed in-transaction)
seller:  GET  /api/orders/:id/payments/:paymentId/wallet-candidates
         POST /api/orders/:id/payments/:paymentId/wallet-match   (Es este pago)
worker:  cron delete-expired-wallet-payments (every minute)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Core feature | New feature `apps/core/src/features/wallet-payments` owns read payments: ingestion, storage, encryption, candidate reads, consumption and retention. `orders` owns matching and confirmation, because confirmation is a payment transition under the order lock. `wallet-payments` never imports `orders`. |
| Table | `WalletPaymentEvent` (founder's name), tenant table with RLS like `CompanyCheckoutAppearance`, `senderName` encrypted with `pgcrypto` (`pgp_sym_encrypt`). |
| Encryption key | Environment variable `WALLET_PAYMENT_SENDER_KEY`, passed as a query parameter to `pgp_sym_encrypt`/`pgp_sym_decrypt`; never logged. Required by the web and the worker; a missing key makes the ingestion and candidate routes answer `503` and logs `wallet_payment_key_missing` once at startup. Rotating it loses at most one hour of candidates (rows that fail to decrypt are skipped and logged). |
| A used read payment | In the same transaction that confirms the report, the row keeps only `id`, `companyId`, `occurredAt`, `receivedAt` and `consumedAt`; amount, sender and code are set to `NULL`. The sweep deletes the row when it is one hour old. This deviates from the letter of closed decision 2 (the data is erased at once, the bare row lives up to one hour) and is listed in section 17 for the founder to confirm. |
| Retention | Cron `delete-expired-wallet-payments`, `* * * * *`, standard queue, no retry, 58 s expiry (pattern of `recover-due-stock-deductions`). Deletes rows with `occurredAt` older than one hour, through a `SECURITY DEFINER` company listing and per-company batches of 500 (pattern of message traces). Every read also filters by the one-hour window, so a late sweep never makes an expired row a candidate. |
| Matching events | `payment_reported` `{ companyId, orderId, paymentId }` from `reportPayment`; `wallet_payment_received` `{ companyId, walletPaymentId }` from `registerWalletPayment`. Both on pg-boss after commit. Handler queues `match-reported-payment` and `match-received-wallet-payment`: 3 retries, 5 s, exponential, `expireInSeconds` 30 (initial values, adjustable). |
| Matching rule | Pure function in `orders/domain/wallet-match.ts`: a candidate is a read payment of the company, not used, `occurredAt` within the last hour, `occurredAt` after the order's `createdAt`, amount equal to the order total to the cent and in the same currency. Eligible reports: `reported` payments of non-cancelled orders whose confirmed, non-voided payments sum zero. A pair is unique when the report has exactly one candidate and that read payment is a candidate of no other eligible report. |
| No stored hints | Hints are computed when the order loads; nothing records that a report "had hints". A report is evaluated only when it is created or when a read payment arrives; rejecting, picking for another report and expiry publish nothing and re-evaluate nothing. A report that currently shows a hint always gets a second candidate when a new read payment arrives, so it is never confirmed automatically. A report that once showed hints is confirmed automatically by a later arrival only when none of its earlier candidates is still available (all were used or expired) and the new read payment is a candidate of no other report. Listed in section 17 for the founder. |
| Actor | `ConfirmationActor` gains `{ kind: "system" }`. The confirmation data gains `walletPayment?: { id, code, occurredAt }` for both automatic and **Es este pago** confirmations. Voiding stays human (`voidedBy: UserId`). |
| Stock | Automatic and picked confirmations publish the in-transaction `payment_confirmed`, exactly as `registerPayment`. They never deduct directly. |
| Ingestion endpoint | `POST /api/wallet-payments`, seller session (bearer from mobile), Zod at the boundary, client-generated UUID as idempotency key, per-user fixed-window rate limit `WALLET_PAYMENT_RATE_LIMIT` = 60 per minute (initial, adjustable) with `createFixedWindowLimiter`. |
| Country | Only companies whose country has a payment reader module get it. Core: `wallet-payments/infrastructure/countries/peru/wallet-reader.ts` lists the providers the reader sends (`yape`, `plin`); composition selects it by the company's country and answers `409 WALLET_READER_UNAVAILABLE` otherwise. Mobile: `payment-reader/infrastructure/countries/peru/` holds packages and notification patterns. No country literal in domain, application or contracts. |
| Native build | `apps/mobile/android` is generated by `expo prebuild` (Continuous Native Generation) and Git-ignored; there is no `eas.json` and the release APK is built locally with `expo prebuild --platform android` and `./gradlew assembleRelease`. Native code therefore lives in a local Expo module under `apps/mobile/modules/`, autolinked like `whatsapp` and `brother-printer`. |
| Native module | `apps/mobile/modules/notification-reader` (Android only, Kotlin), named by the interface it exposes. It knows nothing about wallets: it captures notifications of the packages it is configured with, keeps them in an app-private SQLite queue and starts a Headless JS task. The service and the task service are declared in the module's own `AndroidManifest.xml`, merged by Gradle. No config plugin: the module manifest already reaches the prebuilt app, as with `WhatsAppService`. |
| Parser | TypeScript, fixture-driven, in the mobile country module. Kotlin does not parse. Fixtures are the provisional texts of the product draft; they are re-recorded with real notifications before release. |
| Background delivery | Every capture starts a Headless JS task (`AppRegistry.registerHeadlessTask`) that runs one drain. Its `HeadlessJsTaskConfig` has `allowedInForeground = true`, so a capture while Yoyos is open runs the drain at once in the live JS context, and a timeout of 30 s (initial, adjustable), so the task's wake lock is bounded; each HTTP call inside it has a 10 s timeout. The app also drains on start, on return to foreground and on connectivity return. No extra mechanism retries while the app is closed and offline (section 17). The entry file becomes `apps/mobile/index.ts`, which registers the task and then imports `expo-router/entry`. |
| On-device data | Native queue in the app sandbox, at most 100 entries, entries older than one hour dropped at every capture and drain, deleted once core acknowledges. `lastReceived` per account in `expo-secure-store`. Cleared on sign-out, on turning the reader off and when another account signs in. |
| Tests of native code | Package filter, capture policy and capture id are pure Kotlin objects with JVM tests (`android/src/test`), run by a new CI job on a prebuilt test app (`apps/mobile/tests/notification-reader-native-app`), without emulator. Manifest and module shape are checked by Jest source tests like `modules/whatsapp/android-service.source.test.ts`. The parser and the allowlist are Jest tests over fixtures. |
| Deferred with real risk | Server-side reader health (product «Out of this version»); real notification fixtures before release. Both are listed in section 15. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Payment variants and transitions | `apps/core/src/features/orders/domain/payment.ts` | `ConfirmationActor = seller | legacy`; `confirmPayment` takes `confirmedBy: UserId` and always writes a seller actor. Evidence `manual | buyer_report`. |
| Buyer report | `orders/application/report-payment.ts`, wired in `orders/composition.ts` (`reportPayment`), route `POST /:orderId/reports` in `orders/presentation/buyer-payment-routes.ts` | Persists a `reported` payment under the order lock; publishes nothing. |
| Approval | `orders/application/register-payment.ts` | Locks the order, `confirmPayment`, `updatePayment(..., "reported")`, completion, `publishPaymentConfirmed` (in-transaction), answers with `stockDue`. Logs `payment_confirmed` with `actorKind: "seller"`. |
| Payment row schema | `orders/infrastructure/order-repository.ts` (strict Zod of `data`) | Only seller and legacy actors. |
| Order contract | `shared/contracts/orders.ts` `paymentSchema` | Strict `confirmationDataSchema` with seller and legacy actors. Web and mobile render payments without branching on `confirmedBy`. |
| Wallet providers | `shared/wallet-providers.ts`, `shared/wallet-providers/peru.ts` | Catalog `yape`, `plin`; `walletProviderSchema`. |
| Event bus | `apps/core/src/shared/events/*`, `composition/event-handlers.ts`, `docs/event-bus.md` | pg-boss after commit; handlers run in `withTenantIsolation`; in-transaction `payment_confirmed` registry in `orders/composition.ts` (`publishStockEvent`). |
| Scheduled jobs | `apps/core/src/composition/scheduled-jobs.ts`, `src/worker.ts` | Pattern for retention jobs (`deleteExpiredMessageTracesJob`) and the `companies_with_expired_message_traces` `SECURITY DEFINER` function. |
| Rate limiter | `apps/core/src/shared/infrastructure/fixed-window-limiter.ts` | In-process fixed window; used by catalog routes. |
| Tenant table with RLS | migration `20261010142043_add_company_checkout_appearance` | Pattern: `companyId` default from `app.company_id`, RLS enabled and forced, isolation policy. |
| `pgcrypto` | — | Not installed; no encrypted column exists yet. |
| Mobile HTTP and session | `apps/mobile/src/shared/infrastructure/api-client.ts`, `auth-client.ts`, `src/composition/auth.ts` | Bearer token from Better Auth (Expo, SecureStore), session generation, renewal on 401. |
| Mobile native modules | `apps/mobile/modules/whatsapp` (foreground service declared in its manifest, JVM tests of pure policy objects, Jest source tests), `modules/brother-printer` | Autolinked local Expo modules; CI `whatsapp-native.yml` prebuilds `tests/whatsapp-native-app` and runs Gradle. |
| Android build | `apps/mobile/app.config.js`, `.gitignore` (`/android`) | CNG: `expo prebuild`, `expo-build-properties`, package `com.yoyos.mobile`, minSdk 24. No `eas.json`. |
| Mobile settings and home | `src/app/(tabs)/settings/index.tsx`, `src/app/(tabs)/index.tsx` | `ListRow` entries; home shows the access state. |
| Mobile payment review | `src/features/orders/presentation/order-payment-card.tsx`, `order-payment-parts.tsx`, `order-detail-screen.tsx`, `infrastructure/order-api.ts` | Review sheet with «Confirmar pago» and **Rechazar**. |
| Web payments card | `apps/core/src/features/orders/presentation/order-payments-panel.tsx`, `payment-row.ts`, `receipt-dialog.tsx`, `payment-decision-form.tsx`, `app/locales.ts` | Rows, «Comprobante de pago» dialog, approve and reject forms. |
| Company country on mobile | `shared/contracts/registration.ts` (`company.country`) | Available in the ready access state. |

## 4. Gaps this design closes

1. No place stores read payments, encrypted and isolated per company (section 7).
2. No endpoint receives read payments from the phone (sections 5.1, 8).
3. Reports publish no event and nothing matches them (sections 5.3, 9).
4. A confirmation cannot be made by the system nor carry a read-payment reference (section 6).
5. The seller cannot see candidates nor confirm with one tap (sections 5.4, 5.5).
6. Nothing deletes read payments after one hour (section 5.2).
7. The phone cannot read notifications, keep them, parse them nor send them in the background (section 10).
8. The reader screens, indicator and battery guidance do not exist (section 10).
9. Web and mobile do not show «Confirmado automáticamente · Cód. 482» nor candidates (sections 10, 12).

## 5. Use cases

### 5.1 `registerWalletPayment` (new, `wallet-payments`)

```ts
export type RegisterWalletPaymentInput = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money;
  senderName: SenderName; code: WalletPaymentCode | null; occurredAt: Date }>;
export type SellerAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type RegisterWalletPaymentOutput = Readonly<{ status: "created" | "duplicate" | "expired"; receivedAt: Date }>;
export type RegisterWalletPaymentError = Readonly<{ code: "WALLET_READER_UNAVAILABLE" | "WALLET_PAYMENT_CONFLICT" | "INVALID_WALLET_PAYMENT"
  | "PERSISTENCE_UNAVAILABLE" | "EVENT_PUBLICATION_FAILED"; message: string }>;
export type RegisterWalletPaymentDependencies = Readonly<{
  readerProviders: (companyId: CompanyId) => Promise<Result<readonly WalletProvider[] | null, RegisterWalletPaymentError>>;
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RegisterWalletPaymentError>>) => Promise<Result<T, RegisterWalletPaymentError>>;
  insertWalletPayment: (event: WalletPaymentEvent) => Promise<Result<"inserted" | "exists", RegisterWalletPaymentError>>;
  findWalletPaymentState: (id: WalletPaymentId) => Promise<Result<Readonly<{ consumed: boolean }> | null, RegisterWalletPaymentError>>;
  publishWalletPaymentReceived: (payload: WalletPaymentReceived) => Promise<Result<void, EventBusError>>;
  clock: () => Date;
}>;
```

Flow:
1. `readerProviders(companyId)`; `null` or a provider not in the list → `WALLET_READER_UNAVAILABLE`.
2. `receivedAt = clock()`; `occurredAt` after `receivedAt + 5 min` → `INVALID_WALLET_PAYMENT`; otherwise `occurredAt = min(occurredAt, receivedAt)`.
3. `occurredAt` older than `receivedAt − 1 h` → `ok({ status: "expired" })`, nothing stored.
4. Transaction of the company: `insertWalletPayment` (`INSERT … ON CONFLICT ("id") DO NOTHING`). On `exists`, `findWalletPaymentState(id)` under RLS: `null` (the id belongs to another company) → `WALLET_PAYMENT_CONFLICT`; otherwise `duplicate`.
5. After commit, when the outcome is `created`, or `duplicate` with `consumed: false`, publish `wallet_payment_received`. A publication failure → `EVENT_PUBLICATION_FAILED` (the phone retries; the retry is a duplicate and publishes again).
6. Return the status and `receivedAt`.

A duplicate with different content returns `duplicate` with the stored row unchanged: the id is derived from the notification, so it is an automatic retry.

### 5.2 `deleteExpiredWalletPayments` (new, `wallet-payments`)

Input `{ cutoff: Date; batchSize: number }`; deps `listCompaniesWithExpired(cutoff)`, `deleteExpiredBatch(companyId, cutoff, batchSize)` (each batch in its own tenant transaction), clock. Output `{ deleted, companies, failedCompanies }`. Deletes rows with `occurredAt < cutoff`, used or not. A company failure is counted and the job continues; any failure makes the job return a retryable error after the pass (the next minute runs anyway).

### 5.3 `matchWalletPayment` (new, `orders`)

```ts
export type MatchSeed = Readonly<{ kind: "report"; orderId: OrderId; paymentId: PaymentId }> | Readonly<{ kind: "wallet_payment"; walletPaymentId: WalletPaymentId }>;
export type MatchOutcome = Readonly<{ kind: "confirmed"; orderId: OrderId; paymentId: PaymentId; walletPaymentId: WalletPaymentId; stockStatus: StockStatus }>
  | Readonly<{ kind: "no_candidate" | "ambiguous" | "not_eligible" | "raced" }>;
export type MatchWalletPaymentError = RegisterPaymentError | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type MatchWalletPaymentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, MatchWalletPaymentError>>) => Promise<Result<T, MatchWalletPaymentError>>;
  findReportForMatch: (orderId: OrderId, paymentId: PaymentId) => Promise<Result<EligibleReport | null, MatchWalletPaymentError>>;
  findAvailableWalletPayment: (id: WalletPaymentId, since: Date) => Promise<Result<WalletPaymentCandidate | null, MatchWalletPaymentError>>;
  findAvailableWalletPayments: (amount: Money, since: Date) => Promise<Result<readonly WalletPaymentCandidate[], MatchWalletPaymentError>>;
  findEligibleReports: (total: Money) => Promise<Result<readonly EligibleReport[], MatchWalletPaymentError>>;
  confirm: ConfirmWalletPaymentStep; // section 5.6, shared with Es este pago
  clock: () => Date;
}>;
export async function matchWalletPayment(seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>, deps: MatchWalletPaymentDependencies): Promise<Result<MatchOutcome, MatchWalletPaymentError>>
```

Flow, all inside one transaction of the company (lock timeout 2000 ms, statement timeout 3000 ms, as producers of in-transaction events):
1. `since = clock() − 1 h`.
2. Seed `report`: `findReportForMatch`; `null` (decided, cancelled, already paid, partially paid) → `not_eligible`. Load `findAvailableWalletPayments(report.total, since)`; with no candidate → `no_candidate`; otherwise one call to `findEligibleReports(report.total)` (every candidate has that amount).
   Seed `wallet_payment`: `findAvailableWalletPayment`; `null` (used, expired) → `not_eligible`. Load `findEligibleReports(payment.amount)` and `findAvailableWalletPayments(payment.amount, since)`.
3. `findUniquePair(seed, reports, payments, now)` (domain). `null` with no candidate for the seed → `no_candidate`; otherwise `ambiguous`.
4. A pair → `confirm({ orderId, paymentId, walletPaymentId, actor: { kind: "system" }, mode: "automatic" })`. A `raced` result (report decided, order changed, payment used meanwhile) is returned as is; the caller completes the job.

`findEligibleReports` and `findReportForMatch` read orders without locks; the confirmation step locks and re-checks (section 11).

### 5.4 `listWalletCandidates` (new, `orders`)

Input `{ orderId, paymentId }`, access `OrderAccess` (seller). Deps: `findReportForMatch`, `findAvailableWalletPaymentsWithSender(amount, since)` (decrypts `senderName`), `clock`. Output `readonly WalletCandidate[]` (`id, provider, amount, senderName, code, occurredAt`), newest first. An order of another company or a missing report → `ORDER_NOT_FOUND`; a report that is not eligible → empty list. The list applies `isCandidate` from the domain, so it shows exactly what matching would consider.

### 5.5 `confirmWithWalletPayment` (new, `orders`, **Es este pago**)

Input `{ orderId, paymentId, walletPaymentId }`, access `OrderAccess`. Calls the shared step with `actor: { kind: "seller", userId }`, `mode: "seller"`. Errors: `ORDER_NOT_FOUND`, `ORDER_CANCELLED`, `PAYMENT_CONFLICT`, `PAYMENT_EXCEEDS_BALANCE`, `WALLET_PAYMENT_UNAVAILABLE`, `PERSISTENCE_UNAVAILABLE`. Output `RegisterPaymentOutput` (`{ order, stockDue }`).

### 5.6 `confirmWalletPayment` step (new, `orders/application/confirm-wallet-payment.ts`)

```ts
export type ConfirmWalletPaymentInput = Readonly<{ orderId: OrderId; paymentId: PaymentId; walletPaymentId: WalletPaymentId;
  actor: ConfirmationActor; mode: "automatic" | "seller" }>;
export type ConfirmWalletPaymentDependencies = Readonly<{
  findOrderForUpdate: RegisterPaymentDependencies["findOrderForUpdate"];
  consumeWalletPayment: (id: WalletPaymentId, since: Date, consumedAt: Date) => Promise<Result<ConsumedWalletPayment | null, RegisterPaymentError>>;
  updatePayment: RegisterPaymentDependencies["updatePayment"];
  saveCompletion: RegisterPaymentDependencies["saveCompletion"];
  settleUnreviewedChanges: RegisterPaymentDependencies["settleUnreviewedChanges"];
  publishPaymentConfirmed: RegisterPaymentDependencies["publishPaymentConfirmed"];
  findVariantStock: StockReader;
  clock: () => Date;
}>;
```

Runs inside the caller's transaction:
1. `findOrderForUpdate` (order row lock). Missing → `ORDER_NOT_FOUND` (seller) or `raced` (automatic).
2. The payment: confirmed with `walletPayment.id === walletPaymentId` → replay (seller: the stored order; automatic: `raced`, nothing written). Confirmed otherwise, rejected or voided → `PAYMENT_CONFLICT` (automatic: `raced`).
3. `mode: "automatic"`: the order must still be eligible (not cancelled, no confirmed non-voided payment); otherwise `raced`.
4. `consumeWalletPayment`: `SELECT provider, amount, currency, code, "occurredAt" FROM "WalletPaymentEvent" WHERE id = $1 AND "consumedAt" IS NULL AND "occurredAt" >= $since FOR UPDATE`, then, when a row was found, `UPDATE … SET "consumedAt" = $consumedAt, amount = NULL, "senderName" = NULL, code = NULL WHERE id = $1`; it returns the values the `SELECT` read (an `UPDATE … RETURNING` would return the cleared `NULL`s). `null` → `WALLET_PAYMENT_UNAVAILABLE` (automatic: `raced`). In automatic mode the returned amount must equal the order total; otherwise `raced` and the transaction rolls back.
5. `confirmPayment` (domain) with `source: "buyer_report"`, amount and provider of the read payment, `method: "digital_wallet"`, `deductStockIfPartial: false`, the actor and `walletPayment: { id, code, occurredAt }`; then `orderStateMachine.registerPayment` (balance limit → `PAYMENT_EXCEEDS_BALANCE`, cancelled → `ORDER_CANCELLED`). A domain refusal rolls the transaction back, so the read payment is not consumed.
6. `updatePayment(payment, companyId, "reported")`, completion and `settleUnreviewedChanges` as `registerPayment`, then `publishPaymentConfirmed`; answer `orderWithStockDue`.

### 5.7 Changed use cases

- `reportPayment` (`orders`): its composition publishes `payment_reported` after commit on every successful call, replays included; the matcher answers `not_eligible` or `raced` for a repeated event, so no new output field is needed and a buyer's retry recovers a lost publication. A publication failure is logged (`payment_reported_publish_failed`) and the buyer still gets `201`: the report stays pending for manual review, as the product accepts when matching fails.
- `registerPayment` and `registerImmediateSale`: pass `confirmedBy: { kind: "seller", userId }` to the new `confirmPayment` signature. No behavior change; **Aprobar** never consumes a read payment.
- `voidPayment`: unchanged. A voided automatic confirmation keeps `confirmedBy: { kind: "system" }`; the read payment is not restored.

## 6. Domain and typing

| Type | Where | Why |
| --- | --- | --- |
| `ConfirmationActor` gains `Readonly<{ kind: "system" }>` | `orders/domain/payment.ts` | A confirmation without a person; `legacy` means "before actors were recorded", not "automatic". |
| `WalletPaymentReference = Readonly<{ id: WalletPaymentId; code: WalletPaymentCode | null; occurredAt: Date }>` and optional `walletPayment` in `ConfirmationData` | `orders/domain/payment.ts` | The order keeps the code and the payment time after the read payment is deleted; the sender is not kept. Optional: absent on every confirmation that did not come from a read payment. |
| `confirmPayment` input `confirmedBy: ConfirmationActor; walletPayment?: WalletPaymentReference` | `orders/domain/payment.ts` | One transition for seller, system and picked confirmations. A replay also compares `walletPayment?.id`. |
| `WalletPaymentId` (UUID brand) | `wallet-payments/domain/wallet-payment.ts`; re-declared by `orders/domain/wallet-match.ts` as the id it receives | Idempotency key from the phone. |
| `SenderName` (brand, trimmed, 1–120 chars) and `WalletPaymentCode` (brand, 1–12 chars, letters and digits) with `parseSenderName`, `parseWalletPaymentCode` returning `Result` | `wallet-payments/domain/wallet-payment.ts` | Bounded values that reach storage and the UI. |
| `WalletPaymentEvent = Readonly<{ id; provider: WalletProvider; amount: Money; senderName: SenderName; code: WalletPaymentCode | null; occurredAt: Date; receivedAt: Date }>` | `wallet-payments/domain/wallet-payment.ts` | The available read payment. A used one is never loaded as this type. |
| `WalletPaymentCandidate = Readonly<{ id; provider; amount: Money; occurredAt: Date }>` and `EligibleReport = Readonly<{ orderId; paymentId; orderCreatedAt: Date; total: Money }>` | `orders/domain/wallet-match.ts` | What matching needs; no sender, so matching never decrypts. |
| `isCandidate(payment, report, now)`, `findUniquePair(seed, reports, payments, now)` | `orders/domain/wallet-match.ts` | The closed rule, pure. |
| `WalletReaderProviders = readonly WalletProvider[]` interface, Peru implementation | `wallet-payments/application/register-wallet-payment.ts` (type), `wallet-payments/infrastructure/countries/peru/wallet-reader.ts` | Which providers a country's phone reader sends. |

| Layer | Types and authority |
| --- | --- |
| Native (Kotlin) | `CapturedNotification` raw fields; decides only package, group summary, ongoing and enabled. |
| Mobile domain | `CapturedNotification`, `ReadPayment`, `WalletNotificationRules` interface, `ReaderStatus` union; parsing and age rule. |
| Shared contract | `registerWalletPaymentSchema`, candidates and pick schemas, extended `confirmationDataSchema`. |
| Core | Authority on company, country, window, uniqueness, balance and stock. |

## 7. Persistence

Migration `add_wallet_payment_events` (Prisma CLI, following the database-migrations skill):

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE "WalletPaymentEvent" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid,
  "provider" TEXT NOT NULL,
  "amount" DECIMAL(15,2),
  "currency" TEXT NOT NULL,
  "senderName" BYTEA,
  "code" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  CONSTRAINT "WalletPaymentEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WalletPaymentEvent_available_data_check" CHECK (
    ("consumedAt" IS NULL AND "amount" IS NOT NULL AND "amount" > 0 AND "senderName" IS NOT NULL)
    OR ("consumedAt" IS NOT NULL AND "amount" IS NULL AND "senderName" IS NULL AND "code" IS NULL))
);
CREATE UNIQUE INDEX "WalletPaymentEvent_companyId_id_key" ON "WalletPaymentEvent"("companyId", "id");
CREATE INDEX "WalletPaymentEvent_available_idx" ON "WalletPaymentEvent"("companyId", "amount", "occurredAt") WHERE "consumedAt" IS NULL;
CREATE INDEX "WalletPaymentEvent_occurredAt_idx" ON "WalletPaymentEvent"("occurredAt");
ALTER TABLE "WalletPaymentEvent" ADD CONSTRAINT "WalletPaymentEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WalletPaymentEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WalletPaymentEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY wallet_payment_event_isolation ON "WalletPaymentEvent"
  USING ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid)
  WITH CHECK ("companyId" = NULLIF(current_setting('app.company_id', true), '')::uuid);
CREATE FUNCTION public.companies_with_expired_wallet_payments(p_cutoff timestamptz)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT DISTINCT "companyId" FROM public."WalletPaymentEvent" WHERE "occurredAt" < p_cutoff $$;
REVOKE ALL ON FUNCTION public.companies_with_expired_wallet_payments(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.companies_with_expired_wallet_payments(timestamptz) TO core_app;
COMMIT;
```

Migration `add_payment_reported_index`, alone in its file (pattern of `add_payment_order_covering_index`: `RESET lock_timeout; RESET statement_timeout;`, recovery comment with `DROP INDEX CONCURRENTLY IF EXISTS` and `prisma migrate resolve --rolled-back`):

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_companyId_reported_idx" ON "Payment" ("companyId") WHERE status = 'reported';
```

It lets `findEligibleReportsByTotal` start from the few pending reports of the company instead of its whole payment history; each order is then joined by its key and the "no confirmed payment" check uses `Payment_companyId_orderId_covering_idx`. Declared in `schema.prisma` only as far as Prisma can express it (the `WHERE` lives in SQL, like the covering index).

- The table is new, so its indexes are created in the same transaction as the table and RLS (no `CONCURRENTLY` needed). The final SQL is generated with the Prisma CLI and completed by hand for RLS, the `CHECK`, the partial index and the function, as in previous tenant tables.
- Prisma model `WalletPaymentEvent` with `senderName Bytes?`. Writes and reads of `senderName` go through `$executeRaw`/`$queryRaw` with `pgp_sym_encrypt($name, $key)` and `pgp_sym_decrypt("senderName", $key)`; nothing else selects that column.
- No `CHECK` on `provider` values (identifying values, validated with `walletProviderSchema` on read and write). `currency` is validated with the currencies of `@shared/money`.
- Every row read is parsed with a strict Zod schema; a row that fails, or whose sender fails to decrypt, is `INVALID_STORED_DATA`, logged once per read (`wallet_payment_stored_invalid`) and left out of candidates.
- `Payment.data` gains the optional `walletPayment` object and the `system` actor in the strict row schema of `order-repository.ts`. No column changes. There is no production data, so nothing is migrated.
- Orders repository gains `findEligibleReportsByTotal(total)` (one query: `reported` payments of the company through `Payment_companyId_reported_idx`, joined to orders not cancelled with that `total` and no `confirmed` payment) and `findReportForMatch(orderId, paymentId)`.

## 8. Contracts between applications

New `shared/contracts/wallet-payments.ts`:

```ts
export const registerWalletPaymentSchema = z.strictObject({ id: z.uuid(), provider: walletProviderSchema, amount: moneySchema,
  senderName: z.string().trim().min(1).max(120), code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: z.iso.datetime() });
export const registerWalletPaymentResponseSchema = z.strictObject({ id: z.uuid(), status: z.enum(["created", "duplicate", "expired"]),
  receivedAt: z.iso.datetime() });
export const walletCandidateSchema = z.strictObject({ id: z.uuid(), provider: walletProviderSchema, amount: moneySchema,
  senderName: z.string().min(1).max(120), code: z.string().nullable(), occurredAt: z.iso.datetime() });
export const walletCandidatesResponseSchema = z.strictObject({ candidates: z.array(walletCandidateSchema) });
export const confirmWithWalletPaymentSchema = z.strictObject({ walletPaymentId: z.uuid() });
```

`shared/contracts/orders.ts`: `confirmationDataSchema.confirmedBy` gains `{ kind: "system" }`; `confirmationDataSchema` gains `walletPayment: z.strictObject({ id: z.uuid(), code: z.string().nullable(), occurredAt: z.iso.datetime() }).optional()`. Web and mobile parse the order with this schema, so both change in T0.

| Route | Auth | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/wallet-payments` | Seller session | `201` created, `200` duplicate or expired | `400 INVALID_INPUT`, `415`, `409 WALLET_READER_UNAVAILABLE`, `409 WALLET_PAYMENT_CONFLICT`, `422 INVALID_WALLET_PAYMENT`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE` |
| `GET /api/orders/:id/payments/:paymentId/wallet-candidates` | Seller session | `200 { candidates }` | `400`, `404 ORDER_NOT_FOUND`, `503` |
| `POST /api/orders/:id/payments/:paymentId/wallet-match` | Seller session | `200 { order }` (`registerPaymentResponseSchema`) | `400`, `404`, `409 PAYMENT_CONFLICT`, `409 ORDER_CANCELLED`, `409 PAYMENT_EXCEEDS_BALANCE` (with `balanceDue`), `409 WALLET_PAYMENT_UNAVAILABLE`, `503` |

Core validates bodies and responses with these schemas; mobile validates the responses before use. The phone's handling of each status is in section 10.

## 9. Events and cross-feature integration

| Event | Payload | Publisher (after commit) | Handler (id, feature) |
| --- | --- | --- | --- |
| `wallet_payment_received` | `{ companyId, walletPaymentId }` | `wallet-payments` composition, `registerWalletPayment` | `match-received-wallet-payment` → `orders.matchWalletPayment({ kind: "wallet_payment" })` |
| `payment_reported` | `{ companyId, orderId, paymentId }` | `orders` composition, `reportPayment` | `match-reported-payment` → `orders.matchWalletPayment({ kind: "report" })` |

- Declared in `wallet-payments/application/events.ts` and `orders/application/events.ts` by merging into `AppEvents`; strict parsers in each feature's `infrastructure/event-payloads.ts`; handlers registered in `composition/event-handlers.ts`.
- Both queues have a non-default policy; when the draft is promoted they are added to "Queues with these policies" in `docs/event-bus.md`.
- Handlers run in `withTenantIsolation(companyId)`. `ok` for every `MatchOutcome`; `PERSISTENCE_UNAVAILABLE` and transaction-ending errors are `retryable: true`; `INVALID_STORED_DATA` is `retryable: false`.
- `orders` receives the read-payment capabilities (`findAvailableWalletPayment`, `findAvailableWalletPayments`, `findAvailableWalletPaymentsWithSender`, `consumeWalletPayment`) from `features/wallet-payments/composition.ts`, running in the same tenant transaction.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Read payment stored, publication fails | Ingestion answers `503`; the phone retries; the duplicate publishes again | Confirmation a few seconds later |
| Report stored, publication fails | Logged; no retry | The report stays pending; manual review as today |
| Handler fails before commit | pg-boss retries; the transaction rolled back, nothing consumed | Confirmation later, or manual |
| Handler commits, job completion is lost | The job re-runs; the report is decided → `raced`/`not_eligible` | None |
| Seller approves while the handler runs | The order lock serializes them; the second sees the payment decided (`raced`, or `PAYMENT_CONFLICT` for the seller) | One confirmation; «Este pago ya fue revisado.» |
| Worker down | Jobs wait in pg-boss | Reports stay pending; **Aprobar** works |

## 10. Mobile

### Native module `apps/mobile/modules/notification-reader` (Android only)

| File | Content |
| --- | --- |
| `expo-module.config.json`, `package.json` (`@yoyos/notification-reader`) | `platforms: ["android"]`; module `expo.modules.notificationreader.NotificationReaderModule`. |
| `android/src/main/AndroidManifest.xml` | `NotificationReaderService` (`exported="true"`, `permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"`, intent filter `android.service.notification.NotificationListenerService`) and `NotificationReaderTaskService` (`HeadlessJsTaskService`, `exported="false"`). No new permission. |
| `CapturePolicy.kt` | Pure: `shouldCapture(packageName, isGroupSummary, isOngoing, config)`, `captureId(packageName, key, title, text)` (name-based UUID from SHA-256; `postTime` is left out because Android re-posts an updated notification under the same key with a new `postTime`, and the same payment must keep one id), `isExpired(postedAt, now, maxAgeMs)`, constants (`MAX_ENTRIES = 100`, task name `notification-reader-captured`, `TASK_TIMEOUT_MS = 30_000`, `TASK_ALLOWED_IN_FOREGROUND = true`). |
| `CaptureQueue.kt` | App-private SQLite: `insert or ignore` by id, list, remove, `markFailed(ids, kind)` with `kind` `retryable` or `refused`, reset failed to pending, clear, trim (expired and over `MAX_ENTRIES`, oldest first). Entry status: `pending`, `failed_retryable`, `refused`. |
| `ReaderConfig.kt` | `SharedPreferences`: `enabled`, `ownerKey`, `packages`, `maxAgeMs`. |
| `NotificationReaderTaskService.kt` | `getTaskConfig` returns `HeadlessJsTaskConfig(TASK_NAME, Arguments.createMap(), TASK_TIMEOUT_MS, TASK_ALLOWED_IN_FOREGROUND)`. |
| `NotificationReaderService.kt` | `onNotificationPosted`: read config, `shouldCapture`, extract `EXTRA_TITLE` and `EXTRA_BIG_TEXT` (fallback `EXTRA_TEXT`), insert, trim, start the task service (in the foreground the task runs in the live JS context). Catches every failure (a failed start leaves the entry queued). `onListenerConnected`/`onListenerDisconnected` only update a flag read by `isAccessGranted`. |
| `NotificationReaderModule.kt` | `configure`, `readConfiguration`, `isAccessGranted` (`NotificationManagerCompat.getEnabledListenerPackages`), `openAccessSettings` (`ACTION_NOTIFICATION_LISTENER_SETTINGS`, fallback `ACTION_APPLICATION_DETAILS_SETTINGS`; answers `"opened" | "fallback_opened" | "unavailable"`), `openAppSettings`, `isIgnoringBatteryOptimizations`, `openBatterySettings` (`ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`, same fallback), `listCaptured`, `remove`, `markFailed`, `resetFailed`, `clear`. |
| `index.ts` | Typed wrapper; validates every native answer with Zod and returns `Result`; on iOS and web every function answers `unsupported`. |
| `android/src/test/.../CapturePolicyTest.kt` | JVM tests (section 14). |
| `android-module.source.test.ts`, `index.test.ts` | Jest: manifest declares exactly the two services with the required permission, export flags and no `uses-permission`; the task service builds its config from the policy constants (timeout and foreground); the wrapper rejects invalid native data. |

The module does not parse, does not send, does not know wallets or accounts beyond the opaque `ownerKey`.

### Mobile feature `apps/mobile/src/features/payment-reader`

| Layer | File | Change |
| --- | --- | --- |
| domain | `read-payment.ts` | `CapturedNotification`, `ReadPayment`, `WalletNotificationRules = Readonly<{ packages: readonly string[]; parse: (n: CapturedNotification) => Result<ReadPayment | null, ReadPaymentParseError> }>`, `readPaymentMaxAgeMs = 3_600_000`, `isTooOld`. |
| domain | `reader-status.ts` | `ReaderStatus = not_active{ reason: "never" | "turned_off" | "activation_failed" } | checking | stopped | active{ lastReceived: { at, provider } | null; unsent: null | { count; cause: "offline" | "refused" }; batteryRestricted: boolean }` and `deriveReaderStatus(...)`: entries older than one hour are excluded; `cause: "offline"` only when the device has no connection and entries are `pending` or `failed_retryable`; any `failed_retryable` or `refused` entry while online is `cause: "refused"` («Yoyos no pudo recibir…»), which also wins when both apply; `pending` entries while online (a drain about to run or running) show no notice. |
| infrastructure/countries/peru | `wallet-notifications.ts`, `wallet-notifications.fixtures.ts` | Packages of Yape and of the Plin-receiving apps of BCP, Interbank and BBVA; one pattern per known text; fixtures from the product draft (Yape with code, Plin without code, promotional Yape, WhatsApp). |
| infrastructure | `native-reader.ts` | Adapter over `@yoyos/notification-reader`. |
| infrastructure | `wallet-payment-api.ts` | `POST /api/wallet-payments` with `createApiClient`; validates the response. |
| infrastructure | `reader-state-store.ts` | `expo-secure-store`, key per account (`userId` + `companyId`): `lastReceived`. |
| application | `enable-reader.ts`, `disable-reader.ts` | Configure native with the country packages and the account `ownerKey`; disable clears the queue and the stored state. |
| application | `deliver-read-payments.ts` | Drain: list, drop expired, parse (non-payment → remove), send one by one; `created`/`duplicate` → remove and save `lastReceived` (time of core's answer); `expired` → remove; network error (no answer) → keep `pending` and stop the run; `429`, `5xx`, invalid response or the 10 s timeout → `markFailed(retryable)` and stop the run (retried automatically at the next trigger); other `4xx` → `markFailed(refused)` (resent only by **Reintentar**); `UNAUTHENTICATED`/no session → keep everything and stop. One run at a time; a run requested while running reruns once. |
| application | `reconcile-reader-account.ts` | On sign-in: `ownerKey` of another account → clear and disable; same account → drain. On deliberate sign-out → disable and clear. |
| presentation | `payment-reader-screen.tsx`, `reader-indicator.tsx`, `use-reader-status.ts`, `translations.ts` | Screens and texts of the product draft (es, pt-BR). Status refreshes on focus, on `AppState` active, after each drain and every 60 s while visible; a refresh reads only local state (native access check, battery check, queue entries, `lastReceived` in SecureStore, connectivity) and never calls core. Xiaomi line from `Platform.constants.Manufacturer`. |
| presentation | `headless-task.ts` | Task body: builds the composition (or reuses it when the app is running) and runs one drain; it is the only path for a capture, whether the app is closed or in the foreground. |
| composition | `composition.ts` | Selects `WalletNotificationRules` by the company's country (`null` → feature not offered) and wires operations. |
| app | `apps/mobile/index.ts`, `package.json` `main` | Registers the headless task, then imports `expo-router/entry`. |
| app | `src/app/(tabs)/settings/index.tsx`, new `src/app/(tabs)/settings/payment-reader.tsx`, `src/app/(tabs)/index.tsx`, `src/i18n.ts` | Settings row (Android and a supported country only), route, Home indicator, translation registration. |
| app | `src/composition/create-auth-operations.ts` | Calls `reconcile-reader-account` on sign-in and the reader's clear on sign-out. |

No local SQLite migration: the app's SQLCipher database is not used.

| Situation | Decision |
| --- | --- |
| Capture with the app in the foreground | The headless task runs in the live JS context (`allowedInForeground`) and drains at once. |
| No connection | Entry stays pending; «aún no llega a Yoyos. Se enviará cuando vuelva la conexión.»; drain runs again on connectivity return (`expo-network` listener while the app is alive), on foreground and on the next capture. |
| Session expired | Entries kept (at most one hour); drain after sign-in of the same account. |
| `429`, `5xx`, invalid response, timeout | `failed_retryable`; «Yoyos no pudo recibir…» with **Reintentar**; also retried automatically at the next trigger. |
| `400`, `409`, `422` | `refused`; «Yoyos no pudo recibir…» with **Reintentar**, which resets failed entries to pending and drains. |
| Lost answer | Retried with the same id; core answers `duplicate`. |
| Entry older than one hour | Removed without sending. |

### Orders on mobile

`features/orders`: the payment row shows «Confirmado automáticamente» and «Cód. 482» from `confirmedBy.kind === "system"` and `walletPayment`; the review sheet loads candidates (`GET wallet-candidates`) and offers **Es este pago** with the outcomes of the product draft (`order-api.ts`, `order-operations.ts`, `order-payment-card.tsx`, `order-payment-parts.tsx`, `order-detail-screen.tsx`, `order-detail-translations.ts`). The in-doubt rule (`application/in-doubt.ts`) covers the "no answer" outcome.

## 11. Transactions and concurrency

Matching and **Es este pago** (one transaction of the company, lock timeout 2000 ms, statement timeout 3000 ms, Prisma timeout 5000 ms):
1. Unlocked reads of eligible reports and available read payments (matching only).
2. `SELECT … FOR UPDATE` on the order row (`findOrderForUpdate`).
3. Re-check of the payment status and, in automatic mode, of eligibility.
4. Conditional consumption of the read payment (`UPDATE … WHERE consumedAt IS NULL AND occurredAt >= since`), which takes its row lock.
5. Payment update with expected status `reported`, completion, in-transaction `payment_confirmed`.
6. Commit; logs after commit.

Lock order is always order row, then read-payment row, so two confirmations never deadlock. Two reports wanting the same read payment: the second consumption finds `consumedAt` set and gets `WALLET_PAYMENT_UNAVAILABLE` (seller) or `raced` (automatic). Approval and automatic confirmation on the same report: the order lock serializes them; the later one sees the payment decided. Two near-simultaneous arrivals may let the first committed fact decide (a report confirmed with the read payment that arrived first); the rule is evaluated on committed data at decision time and never confirms a pair that is ambiguous in that snapshot.

Ingestion: one short transaction with `INSERT … ON CONFLICT DO NOTHING`; the primary key closes the duplicate race.

## 12. Code organization

```text
apps/core/src/features/wallet-payments/
  domain/wallet-payment.ts (+test)
  application/register-wallet-payment.ts (+test), delete-expired-wallet-payments.ts (+test), events.ts
  infrastructure/wallet-payment-repository.ts (+integration test), event-payloads.ts, sender-key.ts,
                 countries/peru/wallet-reader.ts
  presentation/api-routes.ts (+test, +integration test)
  composition.ts            # registerWalletPayment, deleteExpiredWalletPayments, read-payment capabilities for orders
apps/core/src/features/orders/
  domain/payment.ts (actor, walletPayment), wallet-match.ts (+test)
  application/match-wallet-payment.ts, confirm-wallet-payment.ts, confirm-with-wallet-payment.ts, list-wallet-candidates.ts (+tests), events.ts
  infrastructure/order-repository.ts (row schema, eligible reports), event-payloads.ts
  presentation/api-routes.ts (two routes), order-payments-panel.tsx, payment-row.ts, receipt-dialog.tsx, wallet-candidates.tsx (new)
  composition.ts (wiring, payment_reported publication, logs)
apps/core/src/composition/event-handlers.ts, scheduled-jobs.ts; src/worker.ts; src/app.ts (route)
apps/core/app/locales.ts
shared/contracts/wallet-payments.ts (new), orders.ts
apps/mobile/modules/notification-reader/ (new)
apps/mobile/src/features/payment-reader/ (new)
apps/mobile/src/features/orders/ (row, candidates, Es este pago)
apps/mobile/index.ts (new), package.json, src/app/(tabs)/…, src/composition/create-auth-operations.ts, src/i18n.ts
apps/mobile/tests/notification-reader-native-app/ (new), .github/workflows/notification-reader-native.yml (new)
```

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `wallet_payment_received` | info | wallet-payments composition | `["walletPaymentId", "companyId", "userId", "provider", "outcome", "durationMs"]` (`outcome`: created, duplicate, expired) |
| `wallet_payment_refused` | info | wallet-payments route | `["companyId", "userId", "errorCode"]` |
| `wallet_payment_rate_limited` | warn | wallet-payments route, first per window | `["userId"]` |
| `wallet_payment_publish_failed` | error | wallet-payments composition | `["walletPaymentId", "companyId", "errorCode"]` |
| `wallet_payment_stored_invalid` | error | wallet-payment repository | `["walletPaymentId", "companyId", "stage"]` (`stage`: parse, decrypt) |
| `wallet_payment_key_missing` | error | startup of web and worker | `[]` |
| `payment_reported_publish_failed` | error | orders composition | `["paymentId", "orderId", "companyId", "errorCode"]` |
| `wallet_payment_match_evaluated` | info | orders composition, after commit | `["seed", "orderId", "paymentId", "walletPaymentId", "result", "candidateCount", "reportCount", "durationMs", "attempt"]` |
| `payment_confirmed` (existing) | info | orders composition, after commit | existing fields plus `actorKind` `system` or `seller`, `source: "wallet_match"`, `walletPaymentId` |
| `wallet_payment_match_failed` | error | orders handler | `["seed", "orderId", "paymentId", "walletPaymentId", "errorCode", "attempt", "retryable"]` |
| `wallet_payment_pick_refused` | info | orders composition | `["orderId", "paymentId", "walletPaymentId", "errorCode"]` |
| `wallet_payments_deleted` | info | scheduled job | `["deleted", "companies", "failedCompanies", "durationMs"]` |
| `wallet_payment_cleanup_failed` | error | scheduled job | `["errorCode", "failedCompanies"]` |

Never logged: sender names, amounts, codes, notification texts, package names of other apps, the encryption key, request bodies. Mobile logs only in `__DEV__`, with ids and counts.

## 14. Tests

### Core unit

`orders/domain/wallet-match.test.ts`
- `test("a read payment of the same amount after the order and within the hour is a candidate")`
- `test("a read payment one cent different is not a candidate")`
- `test("a read payment older than one hour is not a candidate")`
- `test("a read payment received before the order was created is not a candidate")`
- `test("a read payment in another currency is not a candidate")`
- `test("one report and one read payment form a unique pair")`
- `test("two reports with the same single candidate form no pair")`
- `test("one report with two candidates forms no pair")`
- `test("a read payment arriving for a report that had no candidate forms a unique pair")`
- `test("the pair is the same whichever of report or read payment is the seed")`

`orders/domain/payment.test.ts`
- `test("confirms a report with the system actor and the read payment reference")`
- `test("replaying a confirmation with the same read payment returns the stored payment")`
- `test("confirming with another read payment after a confirmation is a conflict")`
- `test("parses stored confirmations without a read payment reference")`

`orders/application/match-wallet-payment.test.ts`
- `test("confirms the report automatically on a unique match and publishes payment_confirmed")`
- `test("leaves the report pending when no read payment matches")`
- `test("leaves both reports pending when one read payment matches two reports")`
- `test("does nothing when the report was decided before matching")`
- `test("does nothing for an order with a confirmed partial payment")`
- `test("does nothing for a cancelled order")`
- `test("reports raced when the read payment was used meanwhile")`
- `test("rolls back without consuming the read payment when the confirmation is refused")`
- `test("returns a retryable failure when persistence is unavailable")`

`orders/application/confirm-with-wallet-payment.test.ts`
- `test("confirms the report with the read payment amount, provider and code, with the seller as actor")`
- `test("answers wallet payment unavailable when the read payment was used by another order")`
- `test("answers wallet payment unavailable when the read payment is older than one hour")`
- `test("answers payment conflict when the report was already confirmed automatically")`
- `test("answers the stored order when the same pick is repeated")`
- `test("answers payment exceeds balance when the read payment is above the pending balance")`
- `test("answers order cancelled for a cancelled order")`

`orders/application/list-wallet-candidates.test.ts`
- `test("lists the candidates of a pending report newest first with sender and code")`
- `test("lists nothing for a report that is no longer pending")`
- `test("lists nothing for an order with a confirmed payment")`

`wallet-payments/domain/wallet-payment.test.ts`
- `test("accepts a sender name of 1 to 120 characters after trimming")`
- `test("rejects a code with symbols or longer than 12 characters")`

`wallet-payments/application/register-wallet-payment.test.ts`
- `test("stores a new read payment and publishes wallet_payment_received")`
- `test("answers duplicate for a repeated id and publishes again while it is unused")`
- `test("answers duplicate without publishing for a used read payment")`
- `test("answers expired and stores nothing for a payment read more than one hour ago")`
- `test("clamps a payment time slightly in the future to the reception time")`
- `test("rejects a payment time more than five minutes in the future")`
- `test("refuses a company whose country has no payment reader")`
- `test("refuses an id that belongs to another company")`
- `test("answers publication failed when the event cannot be published")`

`wallet-payments/application/delete-expired-wallet-payments.test.ts`
- `test("deletes expired read payments of every company in batches until a short batch")`
- `test("keeps deleting other companies when one company fails and reports the failure")`

`wallet-payments/presentation/api-routes.test.ts`
- `test("answers 201 for a created read payment and 200 for a duplicate")`
- `test("answers 400 for an amount with three decimals")`
- `test("answers 429 after the per-user limit in one minute")`
- `test("answers 401 without a session")`

`composition/event-handlers.test.ts`, `composition/scheduled-jobs.test.ts`
- `test("registers the matching handlers for payment_reported and wallet_payment_received")`
- `test("schedules delete-expired-wallet-payments every minute")`

### Core integration (real PostgreSQL)

`wallet-payments/infrastructure/wallet-payment-repository.integration.test.ts`
- `test("stores the sender name encrypted and reads it back with the key")`
- `test("never returns read payments of another company")`
- `test("consumes a read payment once, returns its amount, provider and code, and clears them in the row")`
- `test("a second consumption of the same read payment returns nothing")`
- `test("deletes rows older than one hour and keeps newer ones")`
- `test("skips and reports a row whose sender cannot be decrypted")`

`orders/wallet-match.integration.test.ts`
- `test("a report followed by its read payment ends confirmed with the system actor and stock deducted")`
- `test("a read payment followed by its report ends confirmed automatically")`
- `test("a manual approval racing the automatic confirmation records exactly one confirmed payment")`
- `test("two picks of the same read payment on two reports confirm only one")`
- `test("a read payment of company A never confirms an order of company B")`
- `test("rejecting one of two reports that share a candidate leaves the other with its hint and unconfirmed")`
- `test("approving a report by hand leaves its candidate read payment available")`
- `test("a read payment arriving after the earlier candidates of a report were used confirms it automatically")`
- `test("a read payment arriving while an earlier candidate of the report is still available confirms nothing")`
- `test("voiding an automatic confirmation restores the balance and keeps stock deducted")`
- `test("the read payment row of a confirmed report keeps no amount, sender or code")`

`wallet-payments/presentation/api-routes.integration.test.ts` and `orders/presentation/api-routes.integration.test.ts`
- `test("the same read payment sent twice after a lost answer creates one row")`
- `test("lists candidates of an ambiguous report and confirms one with Es este pago")`
- `test("answers 409 wallet payment unavailable for a candidate used from another tab")`

Logs: `test("a full automatic confirmation logs no sender name, amount or code")` (captures the logger in the integration flow).

### Core web E2E (happy path, owned by T7 because it checks T7's payment row)

The E2E harness runs only the web server (`tests/e2e/server-setup.ts` → `tests/e2e/server.ts` → `startServer`). T7 adds `tests/e2e/matching-worker.ts`, spawned by `server-setup.ts` next to the server and killed in `teardown`: it creates the pg-boss provider as `src/worker.ts` does and subscribes only the two matching handlers (`match-reported-payment`, `match-received-wallet-payment`), with no scheduled jobs and no other handler, so the other journeys keep running without a worker as today. `server-setup.ts` passes `WALLET_PAYMENT_SENDER_KEY` (from the environment, else a fixed test value) to both processes.

- `test("a reported payment is confirmed automatically when the seller's phone sends the matching Yape")` — buyer reports from the checkout, the test posts the read payment with the seller session, the order shows «Pagado» and «Confirmado automáticamente · Cód. 482».

### Mobile unit and integration (Jest)

`payment-reader/infrastructure/countries/peru/wallet-notifications.test.ts`
- `test("parses the Yape fixture into amount 25.00, sender and code 482")`
- `test("parses the Plin fixture without a code")`
- `test("ignores a promotional notification of the Yape app")`
- `test("ignores a notification of a package outside the allowlist")`
- `test("lists only the Yape, BCP, Interbank and BBVA packages")`

`payment-reader/domain/reader-status.test.ts`
- `test("is not active after a deliberate turn-off even with access granted")`
- `test("is stopped when the reader is on and access was revoked")`
- `test("shows unsent payments with the refusal cause when refusal and offline both apply")`
- `test("shows the failure text, not the no-connection text, when core answered 503 while the phone is online")`
- `test("shows the no-connection text only when the phone has no connection")`
- `test("shows no notice for pending payments while online")`
- `test("does not count payments read more than one hour ago as unsent")`
- `test("shows no last payment until core acknowledged one")`

`payment-reader/application/deliver-read-payments.test.ts`
- `test("removes a payment once core answers created and records the time of the answer")`
- `test("keeps payments pending without connection and sends them when it returns")`
- `test("keeps payments when the session expired and sends them after the same account signs in")`
- `test("drops payments read more than one hour ago without sending")`
- `test("marks a payment refused when core answers 422 and resends it on retry")`
- `test("marks a payment failed and retries it at the next trigger when core answers 503")`
- `test("a capture with the app in the foreground is sent at once by the task")`
- `test("a send without answer after 10 seconds is marked failed and retryable")`
- `test("removes non-payment notifications without sending them")`
- `test("never runs two drains at once")`

`payment-reader/application/reconcile-reader-account.test.ts`
- `test("discards the queue and turns the reader off when another account signs in")`
- `test("turns the reader off and discards the queue on sign-out")`

`payment-reader/presentation/payment-reader-screen.test.tsx`
- `test("shows the disclosure and non-affiliation notice before the buttons")`
- `test("opens Android notification access only after Activar lector")`
- `test("falls back to the app settings page when notification access cannot open")`
- `test("shows the battery warning with the Xiaomi line on a Xiaomi phone")`
- `test("asks for confirmation before turning the reader off")`
- `test("hides the battery warning once Yoyos is allowed to run in the background")`
- `test("refreshes the status without calling core")`

`payment-reader/presentation/reader-indicator.test.tsx`, settings
- `test("hides the indicator after a deliberate turn-off")`
- `test("announces the stopped status as text")`
- `test("shows Lector de pagos: pagos sin enviar while read payments are unsent")`
- `test("hides the settings row on iPhone and for a company outside Peru")`

`features/orders` (mobile)
- `test("shows Confirmado automáticamente with the code on an automatic confirmation")`
- `test("lists the candidates of a pending report with distinct accessible names")`
- `test("confirms with Es este pago and shows Pago confirmado. El pedido está pagado.")`
- `test("shows Este pago ya no está disponible and reloads the candidates")`
- `test("disables the report actions while an Es este pago answer is unknown")`

`modules/notification-reader` (Jest)
- `test("declares the listener service with the bind permission and the headless task service")`
- `test("requests no runtime permission in the manifest")`
- `test("rejects a captured notification without an id from the native side")`

### Native JVM (`CapturePolicyTest.kt`)

- `capturesOnlyConfiguredPackagesWhileEnabled`
- `ignoresGroupSummariesAndOngoingNotifications`
- `ignoresEverythingWhenDisabled`
- `sameNotificationContentGivesTheSameId`
- `updateOfTheSameNotificationWithNewPostTimeKeepsTheId`
- `differentTextUnderTheSameKeyGivesANewId`
- `expiresEntriesOlderThanMaxAge`
- `taskConfigIsAllowedInForegroundWithBoundedTimeout`

### Web (core app, Vitest)

- `test("shows Confirmado automáticamente · Cód. 482 and the payment time on an automatic confirmation")`
- `test("shows Confirmado automáticamente without code for a Plin payment")`
- `test("shows Pagos recibidos por S/ 25.00 with one line per candidate under a pending report")`
- `test("keeps Aprobar and Rechazar enabled while candidates load or fail")`
- `test("shows Este pago ya fue revisado. when the report was decided automatically")`
- `test("shows No sabemos si se confirmó and keeps the report actions disabled until the order reloads when Es este pago gets no answer")`
- `test("keeps the report actions disabled and shows the order load error when the reload after no answer fails")`

### Pending manual checks

- On an Android 14+ phone with the release build: the S/ 1 Yape test reaches core with the app closed (Headless JS started from the listener) and with the reader screen open, and «Último pago recibido por Yoyos» updates.
- A wallet notification updated or re-posted by its app produces one read payment, not two.
- Revoking access in Android shows «Lector de pagos detenido».
- A Xiaomi phone with battery saving: the warning and the setting it opens.
- Real Yape and Plin texts parse; fixtures are re-recorded from them.
- The package names of Yape, BCP, Interbank and BBVA match the installed apps.

## 15. Limits and checks during implementation

- **Headless JS from a notification listener.** Verify on Android 14 and 15 that starting `HeadlessJsTaskService` from `onNotificationPosted` is allowed while the app is in the background (bridgeless React Native 0.86). If the system refuses the start, the entry stays queued and is sent at the next app open or capture; T5 records the measured behavior in its pull request.
- **Package names.** The allowlist uses the published package names of Yape and of the BCP, Interbank and BBVA apps; they are verified on a device before release.
- **Fixtures are provisional.** Real notifications must be recorded before release (product draft, real risk). Changing a pattern touches only the country module and its fixtures.
- **Silent parser breakage** (product draft, real risk): if a wallet changes its text, nothing alerts core; the phone's last-received time is the only signal. Server-side reader health is deferred; the founder decides whether a Todoist task is created.
- **pgcrypto parameters.** Confirm that the production PostgreSQL does not log bind parameters (`log_statement` other than `all`/`mod` with parameters), because the key travels as a parameter.
- **`pgcrypto` availability.** It is a trusted extension; confirm the migration role can create it in production.
- **Phone clock.** `occurredAt` comes from the phone; it is clamped to the reception time and rejected beyond five minutes ahead. A phone behind by minutes shortens the window by that much.
- **Same payment on two phones** gives two candidates, as the product accepts.
- **Out of this design:** OCR, bank transfers, other wallets, per-store window, push notice of automatic confirmations, re-evaluation of hints, iOS.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1 (parallel):  T0 core schema and contracts | T1 native module | T2 mobile parser and country rules
Wave 2 (parallel):  T3 core read payments (after T0) | T5 mobile reader runtime (after T0, T1, T2)
Wave 3 (parallel):  T4 core matching and Es este pago (after T3) | T6 mobile reader screens (after T5)
Wave 4 (parallel):  T7 web payments card (after T4) | T8 mobile order payments (after T4)
Final verification (after all)
```

Files that more than one task touches, in different waves only: `apps/core/src/features/orders/domain/payment.ts` and `order-repository.ts` (T0, then T4), `apps/core/src/features/orders/composition.ts` and `presentation/api-routes.ts` (T4 only), `apps/mobile/src/i18n.ts` (T6 only), `apps/core/app/locales.ts` and `tests/e2e/server-setup.ts` (T7 only), `apps/core/scripts/run-tests.sh` (T3 only), `src/composition/create-auth-operations.ts` (T5 only).

### T0. Core schema, contracts and payment actor

**Scope:** migration `add_wallet_payment_events` (table, `pgcrypto`, RLS, `CHECK`, indexes, `companies_with_expired_wallet_payments`, in one transaction); migration `add_payment_reported_index` (partial index of reported payments, `CONCURRENTLY`, alone in its file); Prisma model; `shared/contracts/wallet-payments.ts`; `shared/contracts/orders.ts` (`system` actor, optional `walletPayment`); `orders/domain/payment.ts` (`ConfirmationActor` with `system`, `walletPayment`, `confirmPayment` taking `ConfirmationActor`); `order-repository.ts` row schema; callers `register-payment.ts`, `register-immediate-sale.ts`; web and mobile still compile and parse orders.
**Out of scope:** repositories of read payments, routes, matching, UI.
**Acceptance criteria:**
1. `prisma migrate deploy` on an empty database creates the table; as `core_app` with company A set, a row inserted for company B is refused by the policy.
2. Inserting a used row with an amount violates the `CHECK`.
3. An order whose payment `data` has `confirmedBy: { kind: "system" }` and `walletPayment` parses in core, in the web and in mobile; an existing payment without `walletPayment` still parses.
4. Approving a report still stores `confirmedBy: { kind: "seller", userId }`.
5. Migration `add_payment_reported_index` creates `Payment_companyId_reported_idx` concurrently in its own file; on a company seeded with 10 000 confirmed payments and 2 reported ones, `EXPLAIN` of a query for the company's `reported` payments uses that index.
**Tests:** the four `payment.test.ts` titles; contract tests for the new schemas; existing suites green.
**Depends on:** nothing.

### T1. Native notification reader module

**Scope:** `apps/mobile/modules/notification-reader` (Kotlin service, task service, queue, config, module functions, TS wrapper with Zod), JVM tests, Jest source tests, `apps/mobile/tests/notification-reader-native-app` and `.github/workflows/notification-reader-native.yml` (prebuild, `:notification-reader:testDebugUnitTest`, `assembleRelease`).
**Out of scope:** parsing, sending, screens, the entry file.
**Acceptance criteria:**
1. With the module configured for `com.example.wallet` and enabled, a notification of that package is listed by `listCaptured()` with title, text and post time; a notification of another package is not.
2. The same notification posted twice, or updated under the same key with a new post time and the same text, is listed once.
3. With the reader disabled nothing is captured.
4. `openAccessSettings()` answers `fallback_opened` when the system screen cannot open.
5. The CI job runs the JVM tests green without an emulator.
6. The task service's config allows the foreground and has the 30 s timeout; with the app open, a capture starts the `notification-reader-captured` task in the running JS context.
**Tests:** native JVM titles; module Jest titles.
**Depends on:** nothing.

### T2. Mobile parser and Peru notification rules

**Scope:** `payment-reader/domain/read-payment.ts`, `payment-reader/infrastructure/countries/peru/wallet-notifications.ts` and fixtures.
**Out of scope:** native module, delivery, screens.
**Acceptance criteria:**
1. «Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482» from the Yape package parses to provider `yape`, 25.00 PEN, «Lucía Quispe», code «482».
2. «Plin: Recibiste S/48.50 de Carlos Mend» from the BCP package parses to `plin`, 48.50, no code.
3. A promotional Yape notification and a WhatsApp notification parse to `null`.
**Tests:** the `wallet-notifications.test.ts` titles.
**Depends on:** nothing.

### T3. Core read payments: ingestion and retention

**Scope:** feature `wallet-payments` (domain, `registerWalletPayment`, repository with encryption, consumption and candidate reads exposed in `composition.ts`, `wallet_payment_received` declaration and parser, route `POST /api/wallet-payments` with rate limit, `deleteExpiredWalletPayments`), registration in `app.ts`, `composition/scheduled-jobs.ts` and `worker.ts`, `WALLET_PAYMENT_SENDER_KEY` in env examples, compose, `apps/core/scripts/run-tests.sh` (exported for unit, integration and E2E runs) and the core CI job.
**Out of scope:** matching handlers, orders routes, UI.
**Acceptance criteria:**
1. Posting the Yape payment of criterion 1 as the seller answers `201`; reposting it answers `200 duplicate`; the stored `senderName` is not readable as text in the table.
2. A payment read at 9:20 posted at 10:43 answers `200 expired` and stores nothing.
3. A company outside Peru gets `409 WALLET_READER_UNAVAILABLE`.
4. Sixty-one posts in a minute by one user: the last answers `429`.
5. A row 61 minutes old is deleted by the next run of the job; company B's rows are never read by company A's deletion.
6. Logs of these flows contain no sender, amount or code.
**Tests:** the wallet-payments unit, repository and route titles; the scheduled job title.
**Depends on:** T0.

### T4. Core matching, automatic confirmation and Es este pago

**Scope:** `orders/domain/wallet-match.ts`; `matchWalletPayment`, `confirmWalletPayment`, `confirmWithWalletPayment`, `listWalletCandidates`; `payment_reported` declaration, publication in `reportPayment`'s composition, parser; handlers in `composition/event-handlers.ts`; eligible-report queries in `order-repository.ts`; routes `wallet-candidates` and `wallet-match`; logs.
**Out of scope:** web and mobile UI, the web E2E (T7).
**Acceptance criteria:** product criteria 1–7, 9–18 and 30–31 through the API: for example, Order #1001 of S/ 25.00 reported at 10:43 with a Yape of S/ 25.00 read at 10:42 is confirmed by the worker with `confirmedBy.kind = "system"`, `walletPayment.code = "482"`, stock deducted, and the read payment row has no amount; with orders #1003 and #1004 both pending at S/ 25.00 neither is confirmed and both list the candidate; a pick on #1003 confirms it with the seller as actor and #1004 then lists nothing; a report whose only earlier candidate was used by a pick is confirmed automatically when a new read payment of its total arrives and no other report shares it. All assertions are on API answers and stored data.
**Tests:** the orders unit and integration titles.
**Depends on:** T3.

### T5. Mobile reader runtime and background delivery

**Scope:** `payment-reader` application, infrastructure (`native-reader`, `wallet-payment-api`, `reader-state-store`), `headless-task.ts`, `composition.ts`, `apps/mobile/index.ts`, `package.json` `main`, hooks in `src/composition/create-auth-operations.ts`.
**Out of scope:** screens, indicator, settings row, order UI.
**Acceptance criteria:**
1. With fake native and API adapters, a captured Yape is parsed, posted once, removed after `201`, and `lastReceived` holds the answer time.
2. Without connection it stays pending, the status cause is `offline`, and it is sent when connectivity returns.
3. With connection and core answering `503`, the entry is `failed_retryable`, the status cause is `refused` (not `offline`), and the next trigger resends it.
4. A capture while the app is in the foreground runs the task's drain at once and the payment reaches core without another trigger (product criterion 21).
5. After a sign-out nothing is sent and the queue is empty; after an expiry and sign-in of the same account the kept payment is sent.
6. Another account signing in discards the queue and leaves the reader off.
7. On a release build the headless task runs a drain with the app closed and with the app open (or T5 records the device limitation, see section 15).
**Tests:** the `deliver-read-payments`, `reconcile-reader-account` and `reader-status` titles.
**Depends on:** T0, T1, T2.

### T6. Mobile reader screens and Home indicator

**Scope:** `payment-reader/presentation/*`, settings row and route, Home indicator, translations (es, pt-BR) and their registration in `src/i18n.ts`.
**Out of scope:** order payments UI.
**Acceptance criteria:** product criteria 20–29 with fake adapters: disclosure before buttons; access screen only after **Activar lector**; «Revisando el acceso…» then active or the failure text; battery warning with the Xiaomi line; confirmation before turning off; indicator texts per status; no row on iPhone or outside Peru. Modal texts are plain text, no bullets; no hardcoded user-facing strings.
**Tests:** the screen, indicator and settings titles.
**Depends on:** T5.

### T7. Web payments card: automatic confirmations and candidates

**Scope:** `order-payments-panel.tsx`, `payment-row.ts`, `receipt-dialog.tsx`, new `wallet-candidates.tsx`, the client calls for the two routes, `app/locales.ts` (es, pt-BR), the web E2E (`tests/e2e/`), `tests/e2e/matching-worker.ts` and its start and stop in `tests/e2e/server-setup.ts` (section 14).
**Out of scope:** mobile.
**Acceptance criteria:** the web parts of product criteria 1, 4–8 and 15: «Confirmado automáticamente · Cód. 482» with «hoy 10:42»; «Pagos recibidos por S/ 25.00» with **Es este pago** in the card and in «Comprobante de pago»; each outcome text; actions disabled while an answer is unknown; **Aprobar** and **Rechazar** always available; the E2E passes with the matching consumer started by the E2E setup: a buyer report followed by the seller's read payment shows «Pagado» and «Confirmado automáticamente · Cód. 482»; the other E2E journeys still pass.
**Tests:** the web titles and the web E2E title.
**Depends on:** T4.

### T8. Mobile order payments: automatic confirmations and candidates

**Scope:** `features/orders` on mobile: payment row, review sheet candidates, **Es este pago**, outcomes, translations.
**Out of scope:** web, reader screens.
**Acceptance criteria:** the mobile parts of product criteria 1, 4–8: same texts and outcomes as T7 in the review sheet; after a pick the sheet closes and «Pago confirmado. El pedido está pagado.» shows in the «Pagos» card.
**Tests:** the mobile orders titles.
**Depends on:** T4.

### Final verification

On an Android phone with a release build against a local or staging core: turn the reader on, receive a S/ 1 Yape with the app closed, see «Último pago recibido por Yoyos hace 1 min · Yape»; report a S/ 1 order from the checkout and see it confirmed automatically on web and mobile; revoke access and see «Lector de pagos detenido»; sign out and check nothing is sent. Record real Yape and Plin texts and re-record the fixtures. Results go in the pull request description.

## 17. Questions decided by the review gate

The founder confirms these in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Closed decision 2 says a used read payment is deleted at once, but the phone retries a send after a lost answer with the same id. What happens to a used read payment? | On use, amount, sender and code are cleared in the same transaction; only `id`, `companyId` and the times remain, and the sweep deletes the row when it is one hour old. **This deviates from the letter of closed decision 2**: the data is erased at once, the bare row lives up to one hour. Product criterion 1's «the read payment no longer exists» reads as «no longer holds data». | Review gate, architecture design and performance reviewers, round 1 | A retry after a lost answer arrives seconds after the use; with the row gone it would recreate an available payment that could confirm another order of the same amount for one hour, which closed decision 3 forbids. No personal or financial data survives use, and Data safety «deleted within 1 hour» stays true. The duplicate check stays a primary-key lookup. | Delete the row at once: simpler, but a late retry recreates the payment. If the founder refuses the deviation, the fallback that keeps the letter is to delete at once and have matching and candidate reads exclude any read-payment id already referenced by a payment's `walletPayment.id`. |
| While the app is closed and offline, who sends a waiting read payment when the connection returns? | No extra mechanism: it is sent at the next capture, when the seller opens Yoyos, or when connectivity returns while the app is alive. The headless task has `allowedInForeground = true` and a 30 s timeout, and its HTTP calls a 10 s timeout. | Review gate, both reviewers, round 1 | Criterion 22 is met with the app open; the uncovered case only delays matching within the hour and never makes it wrong; fewer background wake-ups. | A WorkManager job with a network constraint: a new native dependency and more device testing. |
| Can a report that once showed hints be confirmed automatically later? | Yes, only by a newly arriving read payment, and only when none of its earlier candidates is still available (all were used or expired) and the new read payment is a candidate of no other report. Rejecting, picking for another report and expiry re-evaluate nothing; a report that still shows a hint gets a second candidate when a payment arrives and is never confirmed automatically. | Review gate, architecture design reviewer, round 1 (suggestion S1, accepted by the coordinator) | The product runs matching on every arrival for all pending reports («The payment notification reaches Yoyos after the buyer reported → matching runs again»); excluding reports that once had hints would need stored hint state and would leave a buyer's late real payment in manual review. Repository memory 73b4e116 words the rule more strictly («not re-evaluated when it later becomes unique»), so the founder confirms this reading. | Store that a report showed hints and exclude it from later arrivals: new state, and late real payments stay manual. |

Deferred items with real risk, for the founder to decide whether Todoist tasks are created:
- Server-side reader health: if a wallet changes its notification text, payments stop matching without any error (product draft, «Out of this version»).
- Real notification fixtures: the parser is built on provisional texts and must be re-recorded with real Yape and Plin notifications before release.

Decided unless objected:
- Core feature `wallet-payments` owns read payments; `orders` owns matching and confirmation; `wallet-payments` does not import `orders`.
- Table `WalletPaymentEvent` with RLS, created with its policy and function in one transaction; only `senderName` is encrypted (`pgcrypto`, key in `WALLET_PAYMENT_SENDER_KEY`); amount and code are plain while available and cleared on use. The cleanup function follows the existing `SECURITY DEFINER` pattern (`search_path = pg_catalog, pg_temp`, schema-qualified table).
- A partial index `Payment_companyId_reported_idx` (`WHERE status = 'reported'`), built concurrently in its own migration, serves the single eligible-reports query.
- `ConfirmationActor` gains `{ kind: "system" }`; the read-payment reference (`id`, `code`, `occurredAt`) lives in the confirmation data as optional `walletPayment`, for automatic and picked confirmations; the sender is not kept.
- Two pg-boss events (`payment_reported`, `wallet_payment_received`), two handler queues, one `matchWalletPayment` use case; `payment_reported` is published on every successful report call, replays included; its publication failure is logged and leaves manual review. Both queues go to the event-bus queue table when the draft is promoted.
- Candidates are listed by a separate seller endpoint, not inside the order aggregate.
- **Es este pago** never consumes a read payment unless the confirmation commits; **Aprobar** never consumes one.
- Matching locks the order row first and the read-payment row second; near-simultaneous facts are decided on committed data at decision time.
- The phone's `occurredAt` is clamped to the reception time and refused more than five minutes ahead.
- Rate limit 60 read payments per user per minute; cleanup every minute; handler retries 3 from 5 s; headless task timeout 30 s; HTTP timeout 10 s; all initial values, adjustable.
- Native code is a generic local Expo module `notification-reader` declared through its own manifest (no config plugin), because `android/` is generated by `expo prebuild` and Git-ignored; Kotlin filters and queues, TypeScript parses and sends.
- The capture id is derived from package, notification key, title and text (not the post time), so an updated or re-posted notification stays one read payment.
- Every capture starts the Headless JS task, also with the app in the foreground; the entry file becomes `apps/mobile/index.ts`.
- The phone shows «aún no llega a Yoyos… vuelva la conexión» only without connection; any failed or refused send while online shows «Yoyos no pudo recibir…» with **Reintentar**; failed sends (`429`, `5xx`, timeout) are also retried automatically.
- The reader status refresh reads only local state and never calls core.
- The phone queue lives in the app sandbox (not encrypted), at most 100 entries and one hour.
- Native pure logic is tested with JVM tests in a new CI job on a prebuilt test app; parser and allowlist with Jest fixtures.
- The web E2E belongs to T7, where the payment row exists; T4 asserts API answers and stored data.
- The E2E harness starts a test-only consumer with just the two matching handlers (`tests/e2e/matching-worker.ts`), not the full worker, so no other journey changes; `WALLET_PAYMENT_SENDER_KEY` is set in `run-tests.sh`, CI and the E2E setup.
- Battery guidance opens the system battery optimization list; `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` is not requested.
