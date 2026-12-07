# Payment reader and automatic payment confirmation

Yape and Plin have no public API for received payments, but every received payment arrives on the seller's phone as a notification with the amount, the sender's name and, for Yape, a security code. The payment reader is a part of the Android app that reads those notifications and sends them to core. When a buyer's report matches exactly one read payment, core confirms the report without the seller touching it. Reports and approvals are described in [Orders · Payments](orders.md#payments); the buyer side is in [Checkout · Payment](checkout.md#payment) and does not change.

Sources of truth:

- Core, read payments: `apps/core/src/features/wallet-payments/` (ingestion, storage, encryption, retention). Matching and confirmation: `apps/core/src/features/orders/` (`domain/wallet-match.ts`, `application/match-wallet-payment.ts`, `confirm-wallet-payment.ts`, `confirm-with-wallet-payment.ts`, `list-wallet-candidates.ts`).
- Contracts: `shared/contracts/wallet-payments.ts`, `shared/contracts/orders.ts` (`confirmationDataSchema`); providers: `shared/wallet-providers.ts`.
- Persistence: `apps/core/prisma/schema.prisma` (`WalletPaymentEvent`) and its migrations.
- Android: `apps/mobile/modules/notification-reader` (native, generic) and `apps/mobile/src/features/payment-reader` (parser, delivery, screens).

## Scope

- Android sellers whose company's country has a payment reader (Peru). iPhone cannot read other apps' notifications, so sellers on iPhone or web only keep validating by hand and the feature is not offered to them or to companies of other countries.
- Only the Yape app and the Plin-receiving apps of BCP, Interbank and BBVA are read. Every other notification, including non-payment notifications of those apps, is ignored on the phone and never leaves it.
- Bank transfers, other wallets (BIM, Lemon, Luqea, Plin through other banks), OCR of the buyer's receipt, a per-store window and a push notice of automatic confirmations are not part of the feature. A new wallet needs a real notification text to build its fixture.

## Read payments

A read payment is what the phone extracts from one notification: provider (`yape` or `plin`), amount, sender's name, code (when there is one) and the time of the notification. It lives at most one hour.

| Rule | Behavior |
| --- | --- |
| Whose it is | The company of the session open on the phone when the notification is read. Several phones of a company all feed that company; the same payment read on two phones counts as two candidates, so it goes to the seller. |
| Trust | A read payment is evidence because it comes from the seller's phone. The buyer never types a code and the code is only a reference. |
| Window | One hour, fixed for every store. A read payment is a candidate only while its time is within the last hour; every read applies the window, so a late cleanup never turns an expired row into a candidate. |
| Phone clock | The phone's time is clamped to the reception time and refused (`422 INVALID_WALLET_PAYMENT`) when more than five minutes ahead. A payment already older than one hour is answered `expired` and not stored. |
| Idempotency | The phone generates the id from the notification, so a retry after a lost answer is a duplicate and creates no second row. The id of another company answers `409 WALLET_PAYMENT_CONFLICT`. |
| Retention | A cron job (`delete-expired-wallet-payments`, every minute) deletes rows older than one hour, used or not, in per-company batches through a `SECURITY DEFINER` company listing (same pattern as message traces). |
| Used payment | When it confirms a report, amount, sender and code are erased in the same transaction; the row keeps only `id`, `companyId`, times and `consumedAt` until the sweep. Reason: a late retry of the same notification would otherwise recreate an available payment that could confirm another order of the same amount. The alternative, deleting the row at once and excluding any id already referenced by a payment's `walletPayment.id`, was rejected as more complex in every read. |
| Sender's name | Stored encrypted with `pgcrypto` (`pgp_sym_encrypt`) using `WALLET_PAYMENT_SENDER_KEY`, passed as a query parameter and never logged. Without the key the ingestion and candidate routes answer `503` and `wallet_payment_key_missing` is logged at startup. A row that fails to decrypt is skipped and logged. The order never keeps the sender. |
| Database role | `core_app` is granted `EXECUTE` on the `pgp_sym_encrypt`/`pgp_sym_decrypt` variants by migration, because a database provisioned with `scripts/provision-role.sql` revokes the default `EXECUTE` of new functions from `PUBLIC`. |
| Isolation | `WalletPaymentEvent` is a tenant table with forced RLS; a `CHECK` guarantees an available row has amount and sender and a used one has neither amount, sender nor code. |
| Ingestion | `POST /api/wallet-payments`, seller session, Zod at the boundary, per-user fixed-window limit (initial value 60 per minute). A company whose country has no reader answers `409 WALLET_READER_UNAVAILABLE`; the providers each country's phone may send are listed in `wallet-payments/infrastructure/countries/<country>/`, with no country literal in domain, application or contracts. |
| Logs | Sender names, amounts, codes, notification texts, other apps' package names and the key never appear in logs. |

## Matching

Matching runs on two events, both published after commit, so the result never depends on which came first:

- `payment_reported` `{ companyId, orderId, paymentId }`, published by `reportPayment` on every successful call, replays included (the matcher answers `not_eligible` or `raced` for a repeated event). A publication failure is logged and the buyer still gets `201`; the report stays pending for manual review.
- `wallet_payment_received` `{ companyId, walletPaymentId }`, published by `registerWalletPayment` for a new row, and for a duplicate that is still unused (a lost publication is recovered by the phone's retry).

Both feed one use case, `matchWalletPayment`; their queues and policy are in [Event bus](event-bus.md#queues-with-these-policies). A worker down leaves reports pending and **Aprobar** keeps working.

- **Candidate** (`isCandidate`, pure, in `orders/domain/wallet-match.ts`): a read payment of the company, not used, received within the last hour, with a time after the order's creation, in the order's currency and with an amount equal to the order total to the cent (S/ 25.00 matches S/ 25.00, not S/ 25.10; there is no tolerance). Matching never depends on the code, so Plin without code matches by amount and time.
- **Eligible report:** a `reported` payment of a non-cancelled order with no confirmed, non-voided payment. An order with a partial payment is never confirmed automatically, and an unpaid order without a report never counts. Reason for counting only reports: it keeps one read payment for one report and automation useful at common prices; counting every unpaid order would need an age rule and abandoned orders would block automation.
- **Unique pair:** the report has exactly one candidate and that payment is a candidate of no other eligible report. Only then it is confirmed. With no candidate the report stays pending as without the feature; with two or more nothing is confirmed.
- **Confirmation** (`confirmWalletPayment`, one transaction, shared by the automatic and the picked paths): locks the order row, re-checks the payment status (and, in automatic mode, eligibility and that the consumed amount equals the total), consumes the read payment, and confirms the report as a digital wallet payment with the read payment's amount and provider, then completion and the in-transaction `payment_confirmed` that deducts stock, exactly as an approval. A domain refusal rolls everything back, so the read payment is not consumed. Lock order is always the order row, then the read-payment row, so confirmations never deadlock.
- **Races:** approving by hand and the automatic confirmation serialize on the order lock; the later one finds the payment decided (`raced` for the matcher, `409 PAYMENT_CONFLICT` for the seller) and one confirmation is recorded. Two reports wanting the same read payment: the second consumption finds it used (`raced` or `409 WALLET_PAYMENT_UNAVAILABLE`). Near-simultaneous arrivals are decided on committed data and never confirm a pair that is ambiguous in that snapshot.
- **No stored hints and no re-evaluation.** Candidates are computed when the order loads; nothing records that a report once had hints. A report is evaluated only when it is created or when a read payment arrives. Rejecting another report, a pick and expiry re-evaluate nothing, so a report that shows a hint keeps showing it and the seller decides. A report that shows a hint always gets a second candidate when a new read payment arrives, so it is not confirmed automatically; a report that once showed hints is confirmed automatically by a later arrival only when none of its earlier candidates is still available and the new payment is a candidate of no other report. Reason: the matching runs on every arrival for all pending reports, and excluding reports that once had hints would need stored state and leave a buyer's late real payment in manual review.
- **Actor:** `ConfirmationActor` has `{ kind: "system" }` besides seller and legacy. The confirmation data carries the optional `walletPayment` reference (`id`, `code`, `occurredAt`), for both automatic and picked confirmations; the sender is not kept. Payments confirmed before the feature keep their actor. Voiding stays human and a voided confirmation does not restore the read payment (stock is not restored either).

### Es este pago (seller pick)

When a report has two or more candidates the seller sees them and confirms one with **Es este pago**.

- `GET /api/orders/:id/payments/:paymentId/wallet-candidates` lists the candidates (provider, amount, sender, code, time), newest first, applying `isCandidate` so it shows exactly what matching would consider; a report that is no longer eligible lists none. Reason for a separate endpoint: the sender's name is decrypted only here, never inside the order aggregate.
- `POST /api/orders/:id/payments/:paymentId/wallet-match` confirms the report with that payment's amount, provider and code and the seller as actor, and uses up the payment. The pick re-checks `isCandidate` against the report under the order lock, so a payment that stopped being a candidate (older than one hour, before the order, another amount) answers `409 WALLET_PAYMENT_UNAVAILABLE` even if it still exists. It follows the balance limit (`PAYMENT_EXCEEDS_BALANCE`), the cancelled-order rule (`ORDER_CANCELLED`) and the repeated-decision rules of an approval; repeating the same pick answers the stored order and never confirms twice. It never consumes a read payment unless the confirmation commits.
- **Aprobar** and **Rechazar** stay next to the candidates, because the receipt may be for a bank transfer or for a payment the phone did not read. **Aprobar** never consumes a read payment.
- The other report that shared the candidate no longer lists it on its next load; with none left its block disappears and it is reviewed by hand, never confirmed automatically.

### Accepted risk

Any read payment that nobody uses stays a candidate for one hour: one recorded by hand («Agregar Yape»), one from a buyer who never reported, a personal Yape received on the seller's phone, or an honest buyer's payment before they report. A fake receipt for the same amount reported inside that hour is confirmed automatically. Only in the last case something warns the seller (the honest report finds no payment). Reason for accepting it: it follows from the closed rule (amount and window, no code); a wrong confirmation is undone by voiding. Closing it would need OCR of the receipt's code and reader-health detection, both out of scope.

A second real risk: if a wallet changes its notification text, payments stop matching without any error and every report falls back to manual review. The phone's «Último pago recibido por Yoyos hace X» is the only signal; there is no server-side detection. The parser is also built on texts recorded for the fixtures, which are re-recorded from real Yape and Plin notifications when they differ.

## What sellers see

On the web «Pagos» card and the mobile payments, an automatic confirmation is a «Pago confirmado» row with the amount and provider, «Confirmado automáticamente · Cód. 482» (only «Confirmado automáticamente» without a code), the payment time (for example «hoy 10:42») and «Ver captura» with the buyer's receipt; the code is shown complete and screen readers read «Cód.» as «código». **Anular pago** works as for any confirmed payment. A picked confirmation reads «Pago confirmado» with «Cód. 482» and the seller as actor. The buyer sees the payment as confirmed and never learns it was automatic, nor sees the code or sender.

Under an ambiguous pending report (web card, «Comprobante de pago» dialog and mobile review sheet) the candidates block shows «Pagos recibidos por S/ 25.00» and one line per candidate, for example «Yape · Lucía Quispe · Cód. 482 · 10:42», each with **Es este pago**. The block is drawn without a box of its own, as plain lines inside the card or sheet.

- Each line reads as labeled parts for screen readers, and its button's accessible name includes sender and time, so two lines never share a name.
- States: «Buscando pagos recibidos…» while loading; «No se pudieron cargar los pagos recibidos.» with **Reintentar** on error; no candidates means the block is not shown. In every state **Aprobar** and **Rechazar** work. When candidates expire or are used, the block disappears on the next load.
- Outcomes of **Es este pago**: «Pago confirmado. El pedido está pagado.» (or «Pago registrado. El pedido queda esperando stock.» with short stock; on mobile the sheet closes and that line shows in the «Pagos» card); «Este pago ya no está disponible: se usó en otro pedido o pasó más de 1 hora.» (the block reloads and the report stays pending); «Este pago ya fue revisado.» (the order reloads); the same messages as **Aprobar** for a cancelled order or a changed balance; «No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.» (candidates unchanged).
- No answer: «No sabemos si se confirmó. Actualizando el pedido…». The order reloads and shows whatever it now says; meanwhile **Es este pago**, **Aprobar** and **Rechazar** of that report stay disabled, and if the reload fails the order's load error with **Reintentar** shows and the actions stay disabled until it loads. Reason: a repeated tap must never confirm twice or contradict an unknown result.

All new strings are in the es and pt-BR catalogs of web and mobile; relative times, dates, plurals and amounts use the existing formatters.

## Android reader

### Native module

`apps/mobile/modules/notification-reader` (Kotlin, Android only, a local Expo module autolinked like `whatsapp`) is generic: it knows nothing of wallets or accounts beyond an opaque `ownerKey`. A `NotificationListenerService` captures notifications of the configured packages, ignoring group summaries and ongoing ones, keeps them in an app-private SQLite queue and starts a Headless JS task. The service and the task service are declared in the module's own manifest (no config plugin, no new runtime permission), because `apps/mobile/android` is generated by `expo prebuild` and Git-ignored. Reason for a local module: the release APK is built locally with `expo prebuild`, and a module manifest reaches it through Gradle.

- The capture id derives from package, notification key, title and text, not the post time, because Android re-posts an updated notification under the same key; the same payment keeps one id.
- The queue holds at most 100 entries; entries older than one hour are dropped at every capture and drain and removed once core acknowledges. Entry states: `pending`, `failed_retryable`, `refused`. The queue is not encrypted.
- Kotlin filters and queues; TypeScript parses. The pure policy objects have JVM tests run by the `notification-reader-native` CI job on a prebuilt test app, without an emulator; the module shape and manifest are checked by Jest source tests.
- The app entry file is `apps/mobile/index.ts`, which registers the headless task and then imports `expo-router/entry`.

### Parsing and countries

The parser is TypeScript in the country module `payment-reader/infrastructure/countries/peru/` (packages, one pattern per known text, fixtures). The feature is offered only when the company's country has a module. A pattern change touches only that module and its fixtures.

### Delivery

- Every capture starts the Headless JS task, which runs one drain; with the app open (`allowedInForeground`) the drain runs at once in the live JS context. The task has a 30 s timeout and each HTTP call 10 s (initial values). The app also drains on start, on return to foreground and when connectivity returns.
- No extra mechanism retries while the app is closed and offline: the payment is sent at the next capture or app open, and only delays matching within the hour, never makes it wrong. Reason: avoids a WorkManager dependency and more device testing.
- Per entry: `created`/`duplicate` → removed, and the time of core's answer becomes «last payment received»; `expired` → removed; no answer (network error) → stays `pending`, the run stops; `429`, `5xx`, an invalid response or the 10 s timeout → `failed_retryable` and retried automatically at the next trigger; other `4xx` → `refused`, resent only by **Reintentar**; no session → everything kept. One drain runs at a time.
- The phone says Yoyos is receiving only after core answered; a read but unsent payment is never shown as received.
- Sign-out and turning the reader off disable it and clear the queue and stored state; notifications read without a session are ignored. A session that ends on its own is not a sign-out: the reader stays on and keeps the queue (at most an hour), sent when the same account signs in; another account signing in clears the queue and starts off for that account.
- Local state (on/off, last received per account in `expo-secure-store`, the queue) is the only thing the status reads; refreshing it never calls core.

### Reader status and screens

`ReaderStatus` is a presentation of the phone: `not_active` (never turned on, turned off, or activation failed), `checking`, `stopped` (on in Yoyos but Android removed or the seller revoked the access), `active` (healthy, with unsent payments, and with the battery restriction flag).

- **Settings row** «Confirmación automática de pagos», only on Android and for a company with a reader; it opens the reader screen. The Home indicator shows only while the reader is on: «Lector de pagos activo · último pago hace 12 min» (or «· sin pagos aún»), «Lector de pagos: pagos sin enviar», or «Lector de pagos detenido» in the warning style. It is a row of at least 48 dp, announced as text and never by color alone; a deliberate turn-off hides it.
- **Not active:** title, explanation, the prominent disclosure as its own block, the non-affiliation notice («Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA. Nunca te pediremos tus claves.»), then **Activar lector** and **Ahora no**. The content scrolls, the buttons come after the disclosure and are not fixed over it, and every block is plain text with no bullets. Android's notification access opens only after **Activar lector**; when it cannot open, Yoyos' own app page in Android settings opens with a guide text, so a button never does nothing. If access is already granted the reader turns on directly. On return the screen shows «Revisando el acceso…», then active, or «No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.».
- **Disclosure text:** Yoyos reads the notifications of Yape and of the BCP, Interbank and BBVA apps that receive Plin; from each payment it takes amount, sender's name, code and time, sends them to Yoyos only to confirm orders, and deletes them in 1 hour or on confirmation; other notifications are ignored and do not leave the phone.
- **Active:** «Lector activo» with «Último pago recibido por Yoyos hace 12 min · Yape», or before the first one «Aún no llega ningún pago a Yoyos desde este teléfono.» with the suggested S/ 1 test. Unsent payments replace the healthy status: «1 pago leído aún no llega a Yoyos. Se enviará cuando vuelva la conexión.» only when the phone has no connection; otherwise any failed or refused entry shows «Yoyos no pudo recibir 1 pago leído.» with **Reintentar**, which wins when both apply because it needs the seller; pending entries while online show no notice; entries older than one hour are not counted. The disclosure stays readable under «Qué lee Yoyos».
- **Battery warning** when Android battery optimization applies: «Para que el lector no se detenga, permite que Yoyos funcione en segundo plano.» (plus an auto-start line on Xiaomi, Redmi and POCO), with **Permitir en segundo plano**, which opens the system battery optimization list (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` is not requested). It disappears once Yoyos is allowed.
- **Turning off:** **Desactivar lector** asks with the native confirmation «¿Desactivar el lector de pagos?» («Yoyos dejará de leer tus pagos de Yape y Plin en este teléfono.», buttons **Desactivar lector** and **Mantener activo**); it stops reading and sending at once, discards the queue, hides the indicator and offers «Si quieres, quita también el acceso de Yoyos en Android.» with **Abrir acceso a notificaciones**.
- **Stopped:** «El lector está detenido. Yoyos no tiene acceso a las notificaciones de este teléfono.» with **Activar lector**.

### Google Play

Notification access is declared through the store listing, the in-app disclosure and Data safety, and the app is distributed only through Play. Notification access has no Play permission declaration form of its own, so the review relies on these three; this is checked when the submission is prepared. The texts below are pasted into the Play Console as they are.

**Short description (80 characters at most):** «Vende por WhatsApp e Instagram y confirma tus pagos de Yape y Plin al instante.»

**Full description, paragraph to add:** «Confirmación automática de pagos: activa el lector de pagos y Yoyos compara los Yape y Plin que llegan a tu teléfono con los pagos que reportan tus clientes. Si hay un solo pago con el mismo monto, el pedido se confirma solo; si hay dudas, te muestra los pagos recibidos para que elijas. Yoyos solo lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin, las usa únicamente para confirmar tus pedidos y las borra en 1 hora. Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA y nunca te pedirá tus claves.»

**Screenshots:** the reader screen while active, and an order with «Confirmado automáticamente».

**In-app prominent disclosure:** the disclosure text of the reader screen, shown before Android's notification access opens.

**Data safety answers:**

| Question | Answer |
| --- | --- |
| Data collected | Personal info → Name (the sender of the payment); Financial info → Other financial info (amount, code and time of a received payment) |
| Shared with third parties | No |
| Processed ephemerally | No (kept up to 1 hour) |
| Required or optional | Optional: only when the seller turns on the reader |
| Purpose | App functionality (confirming the seller's order payments) and fraud prevention |
| Encrypted in transit | Yes |
| Deletion | Deleted automatically within 1 hour. The seller can stop the collection by turning the reader off |

## Decisions

Confirmed by the founder in the pull request that delivers the feature.

| Decision | Reason | Discarded |
| --- | --- | --- |
| Matching is also tried when a read payment arrives, with the same rules | The usual race (pay, screenshot, upload) often beats the notification, especially on a dozing phone | Only when the report is created: every report sent before the notification would stay manual |
| **Es este pago** confirms with the payment's amount, provider and code, seller as actor, and uses up the payment | One tap instead of typing, and the used payment cannot later confirm another report of the same amount | Informative hints only: the payment would stay available for an hour and could automatically confirm a later report with another order's money |
| Only orders with a pending report count when deciding uniqueness | One read payment for one report, with automation useful at common prices; the residual risk is the accepted one above | Every unpaid order of that total: needs an age rule and abandoned orders would block automation |
| A used read payment keeps a bare row (no amount, sender or code) until the sweep deletes it at one hour | A retry after a lost answer must not recreate an available payment; no personal or financial data survives use, so «deleted within 1 hour» stays true | Delete the row at once |
| A report that once showed hints can be confirmed automatically only by a newly arriving payment when none of its earlier candidates is still available and the new payment is a candidate of no other report | No stored hint state, and a late real payment is not left in manual review | Store that a report showed hints and exclude it from later arrivals |
| No mechanism retries while the app is closed and offline | Delay only, never a wrong match; fewer background wake-ups | A WorkManager job with a network constraint |
| The buyer always uploads the receipt and never types a code; the checkout is unchanged | No new friction | — |
| Only a payment read on the seller's phone confirms; the code is a reference, not proof | The buyer controls the receipt, not the seller's phone | — |
| Voiding stays human and the receipt stays as evidence | The seller remains the authority over money | — |
| Core feature `wallet-payments` owns read payments and never imports `orders`, which owns matching and confirmation | Confirmation is a payment transition under the order lock | — |
| Rate limit, handler retries, headless task timeout and HTTP timeout are initial values, adjustable | Not yet measured with real use | — |

## Operation

- `WALLET_PAYMENT_SENDER_KEY` must be set in production for both the web and the worker before release. Without it the ingestion and candidate routes answer `503` and `wallet_payment_key_missing` is logged at startup, so no payment is read and every report stays manual. Rotating it loses at most one hour of candidates.
- Production checks before release: the production PostgreSQL must not log bind parameters (the key travels as one); the migration role must be able to create `pgcrypto` (a trusted extension); the package names of Yape, BCP, Interbank and BBVA are verified on a device; real notification texts are recorded as fixtures; starting the Headless JS task from the listener is verified on Android 14 and 15 with the app in the background (if the system refuses, the entry stays queued and is sent at the next app open or capture).
- Observability events (never with sender, amount or code): `wallet_payment_received`, `wallet_payment_refused`, `wallet_payment_rate_limited`, `wallet_payment_publish_failed`, `wallet_payment_stored_invalid`, `wallet_payment_key_missing`, `payment_reported_publish_failed`, `wallet_payment_match_evaluated`, `wallet_payment_match_failed`, `wallet_payment_pick_refused`, `wallet_payments_deleted`, `wallet_payment_cleanup_failed`, and the existing `payment_confirmed` with `actorKind` `system` or `seller`, `source: "wallet_match"` and `walletPaymentId`.
- Tests: unit and integration tests colocated with each use case and repository; the web E2E runs a test-only consumer (`tests/e2e/matching-worker.ts`, started by `tests/e2e/server-setup.ts`) subscribed to just the two matching handlers, so the other journeys run without a worker; `WALLET_PAYMENT_SENDER_KEY` is set in `scripts/run-tests.sh`, CI and the E2E setup. Mobile parser, status, delivery and screens are Jest tests over fixtures and fake adapters.
