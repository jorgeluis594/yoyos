# Payment match by buyer name: technical design

**Status:** design closed, pending implementation. The architecture review gate approved it in round 3 (design and performance reviewers), with its optional suggestions applied; the founder confirms the questions decided by the gate in PR #508. Based on `docs/drafts/match-pagos-codigo-ocr.md` (definition ready to implement, «Payment match by buyer name»). Base: branch `jorgeluis594/confirmacion-automatica-de-pagos-yape-pl` at `488b8161` (PR #508). The filename keeps its earlier name, like the product draft.

## 1. Technical goal

Matching keeps its two triggers (`payment_reported`, `wallet_payment_received`) and its transactional confirmation, and replaces the amount-only rule with a name rule: the order's buyer name must match the read payment's sender (two different non-particle words, tolerant to a cut word and a one-letter typo), inside today's guards, with the exact amount and uniqueness both ways. A name match with another amount stores the notice «El nombre coincide, pero el monto no» on the pending report; web and mobile show it and prefill the approval with the received amount. The Android Peru parser recognizes the real Yape notification. Nothing reads the receipt.

```text
phone: «Confirmación de Pago» / «Yape! <sender> te envió un pago por S/ 25»
  └─ Peru parser (mobile, fixed) ─► POST /api/wallet-payments (unchanged) ─► wallet_payment_received
buyer «Ya pagué» ─► reportPayment (unchanged) ─► payment_reported
                         both ─► matchWalletPayment (name rule)
                                   per report, one transaction:
                                   read payments that can pair, sender decrypted in the wallet-payments repository
                                   ─► lock order (findOrderForUpdate) ─► namesMatch + guards + amount (pure)
                                   ─► confirmWalletPayment | updatePayment with the notice | nothing
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Triggers and queues | Unchanged: `match-reported-payment` on `payment_reported`, `match-received-wallet-payment` on `wallet_payment_received`, same policy (3 retries from 5 s, `expireInSeconds` 30, concurrency 1). No new queue, no new event. |
| Name rule | Pure `namesMatch(buyerName, senderName, rules)` in `orders/domain/name-match.ts` ([§6](#6-domain-and-typing)). Core only: mobile never compares names, so nothing goes to `shared/`. |
| Word similarity | Equal words; a sender word ending in «*» whose prefix starts the buyer's word; for two words of five letters or more each, Levenshtein distance ≤ 1 (one changed, missing or extra letter; a swap of two letters counts as two). Names match when a matching of size two exists between different non-particle words of each side (brute force over at most 8 words per side). |
| Particles | Language data, so a country rule: `NameMatchRules = { particles }` declared in the domain, Peru's list («de», «del», «la», «las», «los», «y», «e») in `orders/infrastructure/countries/peru/name-match-rules.ts`, selected by the company's country in `orders/composition.ts`, once per job. A country without rules never matches automatically. |
| Company country | Read with `findCompanyCountry` of `wallet-payments`, exposed through `wallet-payments/reads-composition.ts`. Reason: no companies composition exposes the country to other features, and the country that has name rules is by definition one with a phone reader, whose availability `wallet-payments` already decides from that same read. A failure of that read is returned by the handler as `PERSISTENCE_UNAVAILABLE` (retried), never turned into `null` rules; composition only wires the lookup and decides nothing. |
| Buyer name | `OrderAggregate.buyer?.name`, from the order the evaluation locks with `findOrderForUpdate`, as it is at evaluation; for competitors, `OrderBuyer.name` joined in their query. `null` or blank → no match. |
| Sender name | Decrypted only in `wallet-payments/infrastructure/wallet-payment-repository.ts`. One statement decrypts the candidate rows, narrowed in SQL by currency and «read after the order» and by the window. Inside a transaction it runs in `withinSavepoint`; outside one it runs as its own auto-wrapped statement (the `inActiveTransaction()` branch `decryptSender` uses). If it fails, the existing per-row `decryptSender` skips the bad row and logs `wallet_payment_stored_invalid`. The sender lives only in memory in `orders`; it is never logged, stored on the order or returned by an API that did not return it before. |
| Evaluation unit | One transaction per evaluated report: the report with its buyer name and notice flag (no lock), the payments that can pair (decrypted, no lock), then the order lock, then the pure decision, then the confirmation step or the notice write. The order lock is held only for the decision, the competitor read and the write. When no payment can pair, or the unlocked report already answers `not_eligible`, `noticed`, `no_buyer_name` or `single_word_name`, the evaluation ends without locking the order or loading the aggregate (the usual report-seed case, which today's code also answers without a lock). |
| Read-payment seed | One short tenant transaction for its preliminary reads (the seed payment with sender, the reports it pairs with); committed before the loop. Then each report is evaluated with the report rule in its own transaction, exact-amount reports first. The loop stops when a confirmation used the seed payment, after 20 reports, or after 20 s (below the 30 s job expiry, leaving room for one more evaluation within its 5 s transaction limit); a cut loop logs `wallet_payment_match_seed_truncated` and the rest stay manual. The loop is never wrapped in an outer transaction. |
| Read-payment locks | None beyond today's: the confirmation step consumes with its existing `FOR UPDATE`. A notice written while another transaction consumes the same payment is the case the product accepts. |
| Competitors | Confirmation: other eligible reports without the notice, pairing with the payment inside their own guards, with total equal to its amount. Notice: other eligible reports pairing with it inside their own guards at any amount, with or without the notice (review gate, question 1). «The payment confirms no report» is implied: such a report would be a notice competitor. |
| Pending reports scan | Not bounded in time: the product has no age rule. The scan starts from `Payment_companyId_reported_idx`. The use case returns the largest `reportCount` seen in the job; when it is above 500 (`WALLET_MATCH_PENDING_REPORTS_WARN`, initial value, adjustable), the handler logs `wallet_match_pending_reports_high` once per job so the founder can decide an age rule. |
| Notice in the domain | `ReportedPayment.data` gains optional `amountMismatch`. It belongs only to the pending report: `confirmPayment` and `rejectPayment` copy only `receiptImageId` and `reportedAt` into `evidence.report` and `rejected.report`, so the notice is dropped when the report is decided. A pure `noticeAmountMismatch(payment, notice)` produces the noticed report. |
| Notice in persistence | No SQL migration and no hand-built JSON: the repository's stored-JSON layer of `order-repository.ts` (stored `reportData` schema, `mapPaymentUnsafe`, `paymentDataJson`) reads and writes the notice of a reported payment; the evaluation stores it with the existing `updatePayment(payment, companyId, "reported")`. Stored amount as a two-decimal string. |
| Contract | `shared/contracts/orders.ts`: the reported payment's `data` gains `amountMismatch` (nullable, required key). Changed in place (no production). |
| Projection | `toOrderAggregateJson` builds `data` of every payment status from named fields, so nothing internal reaches a client through a spread. |
| Notice visibility and prefill | Presentation rules in each app: the notice hides while the order's current total equals the received amount; **Aprobar** / «Confirmar pago» is prefilled with the received amount when below the balance, the balance otherwise. |
| Android parser | `apps/mobile/src/features/payment-reader/infrastructure/countries/peru/`: the Yape pattern becomes title «Confirmación de Pago» and text «Yape! <sender> te envió un pago por S/ <amount>», code `null`; the provisional Yape pattern and its fixtures are removed; patterns may require a title. The native module is unchanged. |
| Missing sender key in the worker | The evaluation fails with `WALLET_PAYMENT_KEY_MISSING` (not retryable) and the report stays manual; `wallet_payment_key_missing` already logs at startup. |
| Worker connections | Unchanged budget: no queue is added; each evaluation and the seed's preliminary reads use one connection, never nested, and no job asks for a second connection while it holds one. `DATABASE_POOL_MAX` stays. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `reportPayment`, `payment_reported` after commit | `apps/core/src/features/orders/application/report-payment.ts`, `orders/composition.ts` | Unchanged |
| `registerWalletPayment`, `wallet_payment_received` | `apps/core/src/features/wallet-payments/application/register-wallet-payment.ts` | Unchanged |
| Matching queues | `apps/core/src/composition/event-handlers.ts` (`matchingPolicy`) | Unchanged |
| `producerTransaction` | `orders/composition.ts` (lock_timeout 2 s, statement_timeout 3 s, Prisma timer 5 s) | Reused |
| Matching rule | `orders/domain/wallet-match.ts` (`isCandidate`, `findUniquePair`, `hasCounterpart`) | `isCandidate` kept (hints, picks, confirmation re-check); the pair functions replaced |
| `matchWalletPayment` | `orders/application/match-wallet-payment.ts` | One transaction per seed; rewritten as one transaction per report |
| Handlers | `orders/application/match-wallet-payment-handler.ts` | Kept; one log line per evaluated report |
| `confirmWalletPayment` | `orders/application/confirm-wallet-payment.ts` | Locks the order, consumes the read payment (`FOR UPDATE`), re-checks `isCandidate`; unchanged |
| `listWalletCandidates`, `confirmWithWalletPayment` | `orders/application/` | Unchanged (hints and picks by amount, sender shown) |
| Domain payment | `orders/domain/payment.ts`: `ReportData`, strict schema; `confirmPayment` (line 94) and `rejectPayment` (line 119) copy `existing.data` whole into the report | Copies narrowed to the two report fields; reported variant extended |
| Stored-JSON layer | `orders/infrastructure/order-repository.ts`: stored `reportData` (strict, `dateText`, line 35, also inside `rejectedData` and `confirmationData`), `mapPaymentUnsafe` (field-by-field read), `paymentDataJson` (field-by-field write), `updatePayment(payment, companyId, expectedStatus)` | Reported variant extended; other variants unchanged |
| Report reads | `order-repository.ts` (`findEligibleReportsByTotal`, `findReportForMatch`, `findOrderForUpdate`; aggregate includes `buyer`) | `findEligibleReportsByTotal` replaced; `findReportForMatch` gains the buyer name and notice flag; `findOrderForUpdate` reused |
| Read payments | `wallet-payments/infrastructure/wallet-payment-repository.ts` (`findAvailableWalletPayment`, `findAvailableWalletPayments`, `findAvailableWalletPaymentsWithSender`, `decryptSender` with the `inActiveTransaction()` branch, `consumeWalletPayment`, `findCompanyCountry`), `reads-composition.ts` | Extended; amount-only reads lose their callers |
| Public projection | `orders/presentation/order-json.ts` (`toOrderAggregateJson` spreads payment data) | Rewritten field by field |
| Contract | `shared/contracts/orders.ts` (`reportDataSchema`, `paymentSchema`) | Reported variant extended |
| Web payments | `orders/presentation/order-payments-panel.tsx`, `payment-row.ts` (`walletWhen`), `receipt-dialog.tsx`, `wallet-candidates.tsx`; `apps/core/app/locales.ts` (`walletCode`, `walletCodeSr`) | Extended |
| Mobile payments | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` (review sheet, `warningSurface` notices), `payment-fields.tsx`, `wallet-labels.ts` (`walletPaymentTime`), `order-detail-translations.ts`; `infrastructure/order-api.ts` | Extended |
| Android Peru parser | `apps/mobile/src/features/payment-reader/infrastructure/countries/peru/wallet-notifications.ts` and fixtures; `CapturedNotification` carries `title` | Yape pattern provisional and wrong; fixed |
| Reader copy | `apps/mobile/src/features/payment-reader/presentation/translations.ts` (`paymentReaderExplanation`, `paymentReaderDisclosure`) | Text replaced |
| E2E | `apps/core/tests/e2e/wallet-auto-confirmation.spec.ts`, `tests/e2e/matching-worker.ts` | Adapted to names |

## 4. Gaps this design closes

1. The Peru parser does not recognize the real Yape notification ([§10](#10-mobile)).
2. Matching compares amounts only; it must compare the buyer name with the sender ([§5](#5-use-cases), [§6](#6-domain-and-typing)).
3. Matching never decrypts senders; it must, without logging them ([§7](#7-persistence)).
4. Nothing keeps the notice, in the domain or in the stored JSON; it must survive the read payment's deletion ([§6](#6-domain-and-typing), [§7](#7-persistence)).
5. The contract, web and mobile do not show the notice nor prefill the received amount ([§8](#8-contracts-between-applications), [§10](#10-mobile), [§12](#12-code-organization)).
6. The reader copy describes the amount rule and the disclosure promises a code ([§10](#10-mobile)).

## 5. Use cases

### 5.1 `matchWalletPayment` (modified)

Feature `orders`, same file, same seeds (`report`, `wallet_payment`), same access `{ companyId }`.

```ts
type Counts = Readonly<{ paymentCount: number; exactCount: number; competitorCount: number; reportCount: number }>;
export type MatchOutcome = Counts & Readonly<{ orderId: OrderId | null; paymentId: PaymentId | null }> & (
  | Readonly<{ kind: "confirmed"; walletPaymentId: WalletPaymentId; stockStatus: StockStatus }>
  | Readonly<{ kind: "amount_mismatch"; walletPaymentId: WalletPaymentId }>
  | Readonly<{ kind: "not_eligible" | "noticed" | "no_buyer_name" | "single_word_name" | "no_name_rules"
      | "no_name_match" | "ambiguous" | "competing" | "notice_competing" | "raced" }>);
/** A report seed evaluates one report; a read-payment seed evaluates each report it pairs with. */
export type MatchResult = Readonly<{ outcomes: readonly MatchOutcome[]; truncated: boolean;
  /** Largest count of pending reports read in the job; the handler warns once above the threshold. */ maxReportCount: number }>;
export type MatchWalletPaymentError = RegisterPaymentError | ConfirmWalletPaymentError
  | Readonly<{ code: "INVALID_STORED_DATA" | "WALLET_PAYMENT_KEY_MISSING"; message: string }>;
export type MatchWalletPaymentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, MatchWalletPaymentError>>) => Promise<Result<T, MatchWalletPaymentError>>;
  /** The report with eligibility, buyer name and notice flag. No lock. */
  findReportForMatch: (orderId: OrderId, paymentId: PaymentId) => Promise<Result<NamedReportForMatch | null, MatchWalletPaymentError>>;
  findOrderForUpdate: (id: OrderId, companyId: CompanyId) => Promise<Result<OrderAggregate | null, MatchWalletPaymentError>>;
  /** Unused read payments in `currency`, read after `after` and since `since`, any amount, with the decrypted sender. No lock. */
  findPairablePayments: (filter: Readonly<{ since: Date; after: Date; currency: Currency }>) => Promise<Result<readonly NamedWalletPayment[], MatchWalletPaymentError>>;
  findPairablePayment: (id: WalletPaymentId, since: Date) => Promise<Result<NamedWalletPayment | null, MatchWalletPaymentError>>;
  /** Eligible reports whose order was created before `before`, in `currency`, with buyer name and notice flag. No lock. */
  findEligibleReportsBefore: (before: Date, currency: Currency) => Promise<Result<readonly NamedReport[], MatchWalletPaymentError>>;
  updatePayment: (payment: Payment, companyId: CompanyId, expectedStatus: "reported") => Promise<Result<null, MatchWalletPaymentError>>;
  confirm: ConfirmWalletPaymentStep;
  clock: () => Date;
  /** Initial values, adjustable: 20 reports, 20 000 ms. The 500 pending-reports threshold is the handler's. */
  limits: Readonly<{ seedReports: number; seedBudgetMs: number }>;
}>;
export async function matchWalletPayment(seed: MatchSeed, access: Readonly<{ companyId: CompanyId }>, rules: NameMatchRules | null,
  deps: MatchWalletPaymentDependencies): Promise<Result<MatchResult, MatchWalletPaymentError>>
```

`rules` is resolved once per job by the handler's composition (`findCompanyCountry` → Peru rules or `null`); `null` → one `no_name_rules` outcome, nothing read. A failed country read never reaches the use case: the handler returns it as `PERSISTENCE_UNAVAILABLE`, retried like any persistence failure.

Report evaluation (`evaluateReport(orderId, paymentId)`), one transaction:

1. `findReportForMatch` (no lock): `null` or not eligible → `not_eligible`; notice present → `noticed`; buyer name `null` or blank → `no_buyer_name`; fewer than two non-particle words → `single_word_name` (pure `classifyReport(report, rules)`). It gives the order's creation time and currency, which never change. Each of these ends the evaluation with no lock.
2. `findPairablePayments({ since: now − 1 h, after: orderCreatedAt, currency })`, decrypting before any lock. Empty → `no_name_match` with `paymentCount` 0, no lock.
3. `findOrderForUpdate` (the order lock). `reportForMatch(order, paymentId)` (pure) re-derives the report from the locked aggregate and `classifyReport` runs again on it, because the seller may have decided the report or edited the buyer meanwhile.
4. `decideForReport(report, payments, now, rules)` → `exact` / `other_amount` with the payment `p`, or `no_name_match` / `ambiguous`.
5. With `p`: `findEligibleReportsBefore(p.occurredAt, currency)` (no lock; its row count updates the job's `maxReportCount`) and `decideWithCompetitors` → `confirm`, `notice`, `competing` or `notice_competing`.
6. `confirm` → `confirm({ …, walletPaymentId: p.id, actor: { kind: "system" }, mode: "automatic" })` → `confirmed` (a refusal is `raced`, rolled back). `notice` → `noticeAmountMismatch(payment, { provider, amount, code, occurredAt })` then `updatePayment(noticed, companyId, "reported")` → `amount_mismatch` (`PAYMENT_CONFLICT` → `raced`). The read payment is not consumed by a notice.

Report seed: one evaluation, one outcome.

Read-payment seed:

1. One short tenant transaction: `findPairablePayment(id, now − 1 h)` (`null` → one `not_eligible` outcome) and `findEligibleReportsBefore(p.occurredAt, p.amount.currency)`, kept when they have no notice and `namesMatch(report.buyerName, p.senderName)`; ordered exact-amount first, then by payment id. Committed before step 2.
2. For each report, an evaluation in its own transaction (never inside step 1's). Stop when an outcome is `confirmed` with `walletPaymentId === p.id`; a confirmation with another payment (the report's own exact payment) does not stop the loop, because `p` is still unused. Also stop after `limits.seedReports` evaluations or `limits.seedBudgetMs` since the job started, with `truncated: true`.
3. A failure stops the loop and fails the job; the retry evaluates again, and decided reports answer `not_eligible` or `noticed`.

Unchanged: eligibility, the 1-hour window, «read after the order», currency, the confirmation step and its effects, `raced` for a lost race, the handlers' retry classification (`PERSISTENCE_UNAVAILABLE` retryable, the rest permanent).

### 5.2 Unchanged use cases

`reportPayment`, `registerWalletPayment`, `confirmWalletPayment`, `confirmWithWalletPayment`, `listWalletCandidates`, `registerPayment` (**Aprobar**), `rejectPayment`, `voidPayment`. Their contracts do not change; **Aprobar** and **Rechazar** of a noticed report drop the notice through the narrowed domain copies ([§6](#6-domain-and-typing)).

## 6. Domain and typing

`orders/domain/name-match.ts` (new):

```ts
/** Language data of a country: words that never count as matching words. */
export type NameMatchRules = Readonly<{ particles: ReadonlySet<string> }>;
/** A normalized word of a name; `cut` when the notification truncated it («Quis*»). */
type NameWord = Readonly<{ text: string; cut: boolean }>;
export function nameWords(name: string, rules: NameMatchRules): readonly NameWord[];
export function wordsMatch(buyer: NameWord, sender: NameWord): boolean;
export function namesMatch(buyerName: string, senderName: string, rules: NameMatchRules): boolean;
```

- `nameWords`: NFD, combining marks removed (so «ñ» becomes «n» on both sides), lowercase; split on every character that is not a letter or «*»; a word ending in «*» is `cut` and loses the asterisks; empty words, particles (after normalization) and duplicates are dropped; at most the first 8 words are kept.
- `wordsMatch`: equal texts; or `sender.cut` and `buyer.text` starts with `sender.text`; or both texts have at least five letters and their Levenshtein distance is at most 1 (single bounded pass). A buyer word is never treated as cut.
- `namesMatch`: false when either side has fewer than two words; true when there are buyer words `i ≠ j` and sender words `k ≠ l` with `wordsMatch(i, k)` and `wordsMatch(j, l)`.
- Single-letter words (initials such as «A.» or «A») never count, like particles (coordinator decision; reason: an initial plus one shared surname would confirm a stranger's order). A word cut by the notification («Quis*») matches only by prefix, without the one-edit tolerance (stricter, accepted).
- Why not trigram similarity or Jaro-Winkler: the product fixed the examples by edits and cut words; a score threshold would accept «Ana» ~ «Anabel» or reject «Gonzales» ~ «Gonzalez» depending on length and needs tuning without data. Why not SQL: the sender is decrypted per row and the rule is best tested as a pure function.

`orders/domain/wallet-match.ts`:

```ts
export type NamedWalletPayment = Readonly<{ id: WalletPaymentId; provider: WalletProvider; amount: Money; code: string | null; occurredAt: Date;
  /** Decrypted for matching only; never logged, stored on the order or projected. */ senderName: string }>;
export type NamedReport = EligibleReport & Readonly<{ buyerName: string | null; noticed: boolean }>;
/** The locked order's view of one report: whether it can still get an outcome, and its buyer name and notice. */
export function reportForMatch(order: OrderAggregate, paymentId: PaymentId): Readonly<{ report: NamedReport; eligible: boolean }> | null;
/** Window, read after the order, currency; no amount. `isCandidate` = withinGuards and the same amount, unchanged meaning. */
export function withinGuards(payment: Pick<NamedWalletPayment, "amount" | "occurredAt">, report: EligibleReport, now: Date): boolean;
export function pairs(payment: NamedWalletPayment, report: NamedReport, now: Date, rules: NameMatchRules): boolean; // withinGuards && namesMatch
export type ReportDecision =
  | Readonly<{ kind: "exact"; payment: NamedWalletPayment }>
  | Readonly<{ kind: "other_amount"; payment: NamedWalletPayment }>
  | Readonly<{ kind: "no_name_match" | "ambiguous" }>;
export function decideForReport(report: NamedReport, payments: readonly NamedWalletPayment[], now: Date, rules: NameMatchRules): ReportDecision;
export function decideWithCompetitors(report: NamedReport, decision: Extract<ReportDecision, { kind: "exact" | "other_amount" }>,
  others: readonly NamedReport[], now: Date, rules: NameMatchRules): Readonly<{ kind: "confirm" | "notice" | "competing" | "notice_competing" }>;
```

- `decideForReport`: `own` = payments with `pairs(p, report)`; `exact` = `own` with the amount equal to the total to the cent. One exact → `exact`; more than one exact → `ambiguous`; no exact and exactly one own → `other_amount`; no own → `no_name_match`; otherwise `ambiguous`.
- `decideWithCompetitors` (others exclude the report itself): for `exact`, competitors are others without the notice with `pairs(p, other)` and total equal to `p.amount` → none: `confirm`, else `competing`. For `other_amount`, competitors are others with `pairs(p, other)` at any total, with or without the notice → none: `notice`, else `notice_competing`.
- `findUniquePair` and `hasCounterpart` are deleted.

`orders/domain/payment.ts`:

```ts
/** The read payment behind the notice, kept so it survives its one-hour deletion. No sender. */
export type AmountMismatch = Readonly<{ provider: WalletProvider; amount: Money; code: string | null; occurredAt: Date }>;
export type ReportedPayment = PaymentIdentity & Readonly<{ status: "reported"; currency: Currency; amount: null; method: null; walletProvider?: undefined;
  data: ReportData & Readonly<{ amountMismatch?: AmountMismatch }> }>;
/** The pending report with the notice. Refuses a payment that is not reported, already has a notice, or a notice in another currency. */
export function noticeAmountMismatch(payment: Payment, notice: AmountMismatch): Result<ReportedPayment, PaymentError>;
```

- `ReportData` keeps `{ receiptImageId, reportedAt }`. The strict schema of the reported variant gains `amountMismatch` optional (strict object, money schema, code `/^[A-Za-z0-9]{1,12}$/` or null, date); `report` inside rejected and confirmed data does not change.
- `confirmPayment` and `rejectPayment` build the report from `existing.data.receiptImageId` and `existing.data.reportedAt` instead of copying `existing.data`, so a noticed report can be approved, picked or rejected and the decided payment carries no notice. Optional because absent means "no notice", a state.

| Layer | Types and authority |
| --- | --- |
| Domain | `NameMatchRules`, `namesMatch`, `reportForMatch`, `withinGuards`, `pairs`, `decideForReport`, `decideWithCompetitors`, `AmountMismatch`, `noticeAmountMismatch`: every rule |
| Application | `matchWalletPayment`: transactions, loading, the seed loop and its bounds |
| Infrastructure | Peru name rules, stored-JSON layer, repositories (buyer name join, sender decryption), no decisions |
| Contract | `amountMismatch` on the reported payment |
| Presentation | Notice visibility (total ≠ received) and approval prefill, per app |

Country check: no country, wallet or vendor literal in domain, application, contract or log field. The particles live in the Peru module; `provider: "yape"` is an identifying value; the Yape and Plin texts live only in the mobile Peru module.

## 7. Persistence

**No SQL migration.** Changes in `orders/infrastructure/order-repository.ts`:

- **Stored-JSON layer (T0).** A stored `amountMismatchData = z.strictObject({ provider: walletProviderSchema, amount: z.strictObject({ amount: z.string().regex(/^\d{1,13}\.\d{2}$/), currency: z.enum(currencies) }), code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: dateText })`; a stored `reportedData = reportData.extend({ amountMismatch: amountMismatchData.optional() })` used only by the reported branch of `mapPaymentUnsafe`, which maps it to `AmountMismatch` (`Number(amount)`, `new Date(occurredAt)`). `reportData` inside `rejectedData` and `confirmationData` does not change. `paymentDataJson` writes `amountMismatch` for a reported payment that has one (`amount.toFixed(2)`, ISO date) and, as today, only the two report fields for rejected, confirmed and voided payments, which drops the notice on decision. Every write of the notice goes through `paymentDataJson`; there is no `jsonb_set` and no hand-built shape.
- **Notice write (T1).** The evaluation stores the noticed report with the existing `updatePayment(noticed, companyId, "reported")` under the order lock; `PAYMENT_CONFLICT` (0 rows) is a lost race.
- **`findEligibleReportsBefore(before, currency)` (T1):** today's `findEligibleReportsByTotal` with `o."createdAt" < $before AND o.currency = $currency` instead of the total, plus `b.name AS "buyerName"` from `LEFT JOIN "OrderBuyer" b ON b."orderId" = o.id AND b."companyId" = o."companyId"` and `(p.data ? 'amountMismatch') AS noticed`. Starts from `Payment_companyId_reported_idx`. Invalid rows are skipped and logged as today. `findEligibleReportsByTotal` is deleted.
- **`findReportForMatch` (T1):** gains `b.name AS "buyerName"` from the same `LEFT JOIN "OrderBuyer"` (primary key `orderId`) and `(p.data ? 'amountMismatch') AS noticed`, returning `NamedReportForMatch`. Still no lock. `findOrderForUpdate` is reused as it is.

Changes in `wallet-payments/infrastructure/wallet-payment-repository.ts` (T1):

- `findPairablePayments({ since, after, currency })`: unused rows with `occurredAt >= since AND occurredAt > after AND currency = $currency` (any amount), the existing available columns plus `pgp_sym_decrypt("senderName", $key) AS "senderName"` in one statement. `findPairablePayment(id, since)`: the same for one id. Both require `WALLET_PAYMENT_SENDER_KEY` (else `WALLET_PAYMENT_KEY_MISSING`). In an active transaction the statement runs in `withinSavepoint`; outside one it runs alone and a failure is classified with `classifyPersistenceFailure` as `decryptSender` does. On a contained failure, the rows are read without sender and decrypted one by one with `decryptSender`, skipping and logging the bad row.
- `findCompanyCountry` is exposed through `reads-composition.ts`. `findAvailableWalletPayments(amount)` and `findAvailableWalletPayment(id)` lose their callers and are deleted; `findAvailableRows` stays for the candidates list.
- RLS unchanged: every query runs in the company's tenant transaction or tenant scope. The key travels as a bind parameter, as today.

## 8. Contracts between applications

`shared/contracts/orders.ts`, changed in place:

```ts
const amountMismatchSchema = z.strictObject({ provider: walletProviderSchema, amount: moneySchema,
  code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: z.iso.datetime() });
// reported variant only; reportDataSchema (evidence.report, rejected.report) does not change:
z.strictObject({ ...paymentIdentitySchema, status: z.literal("reported"), currency: z.enum(currencies), amount: z.null(), method: z.null(),
  data: reportDataSchema.extend({ amountMismatch: amountMismatchSchema.nullable() }) })
```

- `toOrderAggregateJson` builds `data` of every payment status from named fields: reported `{ receiptImageId, reportedAt, amountMismatch }`; `evidence.report` and `rejected.report` `{ receiptImageId, reportedAt }`; confirmation and void fields as today. No spread of domain data remains.
- Mobile validates the response with the shared schema, as today, and maps the notice into its model. No route, status or error code changes. Test fixtures and API mocks that build a reported payment gain `amountMismatch: null` (T0).

## 9. Events and cross-feature integration

- Events, payloads, publishers, queues and policies unchanged ([event bus](../event-bus.md#queues-with-these-policies)).
- `orders` reads read payments with sender and the company country through `wallet-payments/reads-composition.ts`; `wallet-payments` still never imports `orders`. The country read stays in `wallet-payments` for the reason in [§2](#2-decisions); if a companies capability exposes the country later, composition switches to it.
- `orders/composition.ts` resolves the rules once per job: Peru → `peruNameMatchRules`, other or `null` → `null`.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Publication lost | As today: logged; the buyer's or phone's retry republishes | Report pending, manual |
| Worker down | Jobs wait; evaluated when it returns, inside the hour | Manual until then |
| Sender key missing in the worker | `WALLET_PAYMENT_KEY_MISSING`, permanent, logged | Manual |
| One sender does not decrypt | That payment is skipped and logged; the rest are evaluated (per-row path, slower, until the sweep removes it) | That payment only in hints if it decrypts there; otherwise manual |
| Key rotated | Every row takes the per-row path and none decrypts for at most one hour | Manual for that hour |
| Read-payment seed cut by its bounds | `wallet_payment_match_seed_truncated`; the job completes | The rest manual |
| Read-payment seed, one report fails | The job retries; decided reports answer `not_eligible` / `noticed` | Eventually consistent |
| Job expires while the loop runs | pg-boss retries while the first run may still finish; accepted: decided reports answer `not_eligible`/`noticed`, consumptions race to `raced`; the 20 s budget keeps it rare | Same result, duplicate log lines |
| Seller decides first | `not_eligible` | The seller's decision |

## 10. Mobile

| File | Change |
| --- | --- |
| `src/features/payment-reader/domain/read-payment.ts` | Nothing (the notification already carries `title`) |
| `src/features/payment-reader/infrastructure/countries/peru/wallet-notifications.ts` | `Pattern` gains an optional `title` (compared after NFC and trimming). Yape: package `com.bcp.innovacxion.yapeapp`, title «Confirmación de Pago», text `/^Yape! (?<sender>.+?) te envió un pago por S\/\s?(?<amount>[\d.,]+)$/u` (no trailing-period tolerance: the real text has none, and a greedy amount group would swallow it), code `null`. Old Yape pattern removed. Plin patterns unchanged (provisional) |
| `…/peru/wallet-notifications.fixtures.ts`, `.test.ts` | Fixtures with invented names: real Yape text («S/ 1», «S/ 25», «S/ 25.50», «S/ 1,250.00», a cut sender «Lucía Quis*»), wrong title, old Yape text (ignored); provisional Plin kept |
| `src/features/payment-reader/presentation/translations.ts` | `paymentReaderExplanation` es and pt-BR from the product draft; `paymentReaderDisclosure` «el código y la hora» → «el código si lo hay y la hora» / «o código, se houver, e o horário» |
| `src/features/orders/infrastructure/order-api.ts` (and its screen model) | Maps `data.amountMismatch` of a reported payment (`Money`, provider, code, `Date`) |
| `src/features/orders/presentation/amount-mismatch-notice.tsx` (new) | `warningSurface` block, `SymbolView` icon of the stock notice, two plain-text lines; « · Cód. 482» with `walletCode` / its spoken form only when a code exists; time with `walletPaymentTime`; hidden when the current total equals the received amount |
| `src/features/orders/presentation/approval-prefill.ts` (new) | `approvalPrefill(balance, received): Money` |
| `src/features/orders/presentation/order-detail-screen.tsx` | Review sheet: the notice above the payment fields and on the **Rechazar** path; amount prefill |
| `src/features/orders/presentation/order-detail-translations.ts` | es and pt-BR notice strings |

No SQLite change and no sync rule: the notice comes with the order.

## 11. Transactions and concurrency

Evaluating one report (company scope, `producerTransaction`):

1. Read the report without lock (creation time, currency, eligibility, buyer name, notice flag); a report that cannot get an outcome ends here.
2. Read and decrypt the payments that can pair (no lock); none ends here, with no order lock.
3. Lock the order row (`findOrderForUpdate`) and re-derive eligibility, notice and buyer name from the locked aggregate.
4. Decide; read competing reports (no lock) when a payment was chosen.
5. Confirmation step (re-locks the same order, locks and consumes the read payment) or `updatePayment` with the notice, or nothing.
6. Commit.

- Every transaction locks one order and then at most one read-payment row, as `confirmWalletPayment` does today: no deadlock with picks, approvals or other evaluations. The decryption runs before the order lock, so a seller's **Aprobar** waits only for the decision and the write (its `lock_timeout` is 2 s).
- Payments read before the lock are hints: a payment consumed meanwhile makes the confirmation answer `raced`; a payment that arrived meanwhile triggers its own evaluation.
- Two evaluations wanting one payment: the second consumption finds it used → `raced`, as today.
- Approval vs evaluation serialize on the order lock; the later one finds the report decided.
- Competitors are read on committed data without locks, as today; near-simultaneous reports can each miss the other, the order dependence the product accepts.
- A notice and a concurrent confirmation of another report with the same payment can both commit: accepted risk in the product draft.
- Duplicate events are harmless: a decided report answers `not_eligible`, a noticed one `noticed`.

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| `shared/contracts/orders.ts` | [§8](#8-contracts-between-applications) | T0 |
| `orders/domain/payment.ts` | `AmountMismatch`, reported variant, `noticeAmountMismatch`, narrowed copies in `confirmPayment` / `rejectPayment` | T0 |
| `orders/infrastructure/order-repository.ts` (stored `reportedData`, `amountMismatchData`, `mapPaymentUnsafe`, `paymentDataJson`) | [§7](#7-persistence) stored-JSON layer | T0 |
| `orders/presentation/order-json.ts` | Field-by-field data for every status | T0 |
| Existing web and mobile fixtures and API mocks building reported payments | `amountMismatch: null` | T0 |
| `orders/domain/name-match.ts` (new) | [§6](#6-domain-and-typing) | T1 |
| `orders/domain/wallet-match.ts` | `NamedWalletPayment`, `NamedReport`, `reportForMatch`, `withinGuards`, `pairs`, decisions; pair functions deleted | T1 |
| `orders/application/match-wallet-payment.ts` | Per-report evaluation, seed loop and bounds | T1 |
| `orders/application/match-wallet-payment-handler.ts` | One log line per outcome, truncation and pending-report warnings | T1 |
| `orders/application/wallet-match-fixtures.ts` | In-memory fakes with buyer names, senders and notices | T1 |
| `orders/infrastructure/countries/peru/name-match-rules.ts` (new) | Peru particles | T1 |
| `orders/infrastructure/order-repository.ts` (`findEligibleReportsBefore`; `findEligibleReportsByTotal` deleted) | [§7](#7-persistence) | T1 |
| `orders/composition.ts` | Dependencies, limits from env, rules by country once per job | T1 |
| `wallet-payments/infrastructure/wallet-payment-repository.ts`, `reads-composition.ts` | `findPairablePayments`, `findPairablePayment`, `findCompanyCountry` exposed; amount-only reads deleted | T1 |
| `tests/e2e/wallet-auto-confirmation.spec.ts`, `tests/e2e/matching-worker.ts` | Buyer name in the checkout matching the read payment's sender | T1 |
| `orders/presentation/amount-mismatch-notice.tsx` (new), `approval-prefill.ts` (new), `order-payments-panel.tsx`, `receipt-dialog.tsx`; `apps/core/app/locales.ts` | Web notice and prefill | T2 |
| Mobile orders and reader copy ([§10](#10-mobile)) | | T3 |
| Mobile Peru parser ([§10](#10-mobile)) | | T4 |

Environment (initial values, adjustable): `WALLET_MATCH_SEED_MAX_REPORTS` 20, `WALLET_MATCH_SEED_BUDGET_MS` 20 000, `WALLET_MATCH_PENDING_REPORTS_WARN` 500, read with Zod in `orders/composition.ts`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `wallet_payment_match_evaluated` | info | match handler, one line per outcome (a read-payment seed logs one per evaluated report) | `["seed", "companyId", "orderId", "paymentId", "walletPaymentId", "result", "paymentCount", "exactCount", "competitorCount", "reportCount", "attempt", "durationMs"]`; `result` adds `amount_mismatch`, `noticed`, `no_buyer_name`, `single_word_name`, `no_name_rules`, `no_name_match`, `ambiguous`, `competing`, `notice_competing` (`single_word_name` is the product's measure of reports left manual by a one-word name) |
| `wallet_payment_match_seed_truncated` | warn | match handler | `["companyId", "walletPaymentId", "evaluatedCount", "remainingCount", "reason", "durationMs"]` (`reason`: `max_reports` or `budget`) |
| `wallet_match_pending_reports_high` | warn | match handler, at most once per job, with the job's `maxReportCount` | `["companyId", "reportCount", "threshold"]` |
| `wallet_payment_match_failed` | error | match handler | Unchanged; `errorCode` may be `WALLET_PAYMENT_KEY_MISSING` |
| `wallet_payment_stored_invalid` | error | wallet-payments repository | Unchanged (`stage: "decrypt"`), now also from matching |
| `payment_confirmed` | info | composition, after commit | Unchanged |
| `wallet_match_report_invalid`, `invalid_stored_payment` | error | order repository | Unchanged; also for an invalid stored notice |

Never logged: buyer names, sender names, normalized words, amounts, codes, the notice's values, keys.

## 14. Tests

### Core unit

`orders/domain/name-match.test.ts` (the product's examples)
- `test("Lucia Quispe matches Lucía Quispe Mamani")`
- `test("Carlos Gonzales matches Carlos Alberto Gonzalez Ríos by one letter")`
- `test("Lucía Quispe matches the cut sender Lucía Quis*")`
- `test("Pérez María matches María Torres Pérez in any order")`
- `test("Ana Rojas does not match Anabel Rojas Paz because ana is not cut")`
- `test("Rosa does not match Rosa Huamán because one word never matches")`
- `test("Ana María Rojas does not match Ana Lucía Torres with one shared word")`
- `test("Lucía Quispe does not match the relative Pedro Quispe Mamani with only the surname shared")`
- `test("María de la Cruz does not match Rosa de la Torre because particles never count")`
- `test("Ana María de la Cruz does not match Ana Lucía de la Torre")`
- `test("Mario Rojas matches María Rosas with one letter apart in each word")`
- `test("Ana Ruiz does not match Ana Ruis Paz because four-letter words must be equal")`
- `test("a swap of two letters is two edits and does not match")`
- `test("one buyer word never counts twice against two sender words")`
- `test("ñ, accents, case, hyphens and extra spaces are normalized on both sides")`
- `test("an empty or blank name never matches")`

`orders/domain/wallet-match.test.ts`
- `test("decides exact when one name-matching payment has the order total")`
- `test("decides other amount when the only name-matching payment has another amount")`
- `test("decides ambiguous with two name-matching payments of the order total")`
- `test("decides ambiguous with no exact payment and two of other amounts")`
- `test("ignores a name-matching payment outside the window, before the order or in another currency")`
- `test("a competitor of the same buyer and total blocks the confirmation")`
- `test("a competitor with the notice does not block the confirmation")`
- `test("a competitor whose order was created after the payment does not compete")`
- `test("a competitor of another total blocks the notice but not the confirmation")`
- `test("a competitor with the notice blocks a second notice from the same payment")`
- `test("reportForMatch reads the buyer name, the notice and eligibility from the locked order")`
- `test("isCandidate keeps the amount rule for hints")`

`orders/domain/payment.test.ts`
- `test("parses a report with and without the notice and refuses extra fields")`
- `test("noticeAmountMismatch adds the notice to a pending report")`
- `test("noticeAmountMismatch refuses a decided report, a noticed report and another currency")`
- `test("approving, picking or rejecting a noticed report keeps no notice on the decided payment")`

`orders/application/match-wallet-payment.test.ts`
- `test("confirms a report whose buyer name matches the sender of the only payment of the order total")`
- `test("confirms when the payment arrives after the report")`
- `test("confirms each of two reports with the payment of its own sender")`
- `test("confirms neither of two reports of the same buyer and total")`
- `test("stores the notice and leaves the read payment unused when the amount differs")`
- `test("never confirms a report with the notice when a payment of its total arrives")`
- `test("a payment seed confirms the exact-amount report and gives the other report no notice")`
- `test("a report evaluated after the payment confirmed another report of its buyer gets nothing")`
- `test("a payment matching two reports of other totals gives neither a notice")`
- `test("a payment seed stops after the confirmation that used the seed payment")`
- `test("a payment seed continues when a report was confirmed with its own other payment")`
- `test("a payment seed stops at the report and time bounds and reports it as truncated")`
- `test("a payment seed whose second report fails is retried and evaluates every report once")`
- `test("returns the largest pending-reports count of the job so the handler warns once")`
- `test("ends without locking the order when no read payment can pair")`
- `test("answers no_buyer_name, single_word_name and noticed from the unlocked report without locking the order")`
- `test("answers single_word_name for a one-word buyer name and no_buyer_name without one")`
- `test("answers no_name_rules for a company whose country has no rules")`
- `test("answers raced when the seller approved during the evaluation")`
- `test("fails without retry when the sender key is missing")`

`orders/application/match-wallet-payment-handler.test.ts`
- `test("a failed company-country read is retried as PERSISTENCE_UNAVAILABLE and never answers no_name_rules")`
- `test("logs wallet_match_pending_reports_high once per job above the threshold")`

`orders/presentation/order-json.test.ts`
- `test("exposes the notice on a reported payment")`
- `test("builds confirmed, voided and rejected payment data from named fields only")`

### Core integration (real database)

`orders/infrastructure/order-repository.integration.test.ts` (T0)
- `test("a stored reported payment with the notice loads through findOrderForUpdate and the order read with the notice")`
- `test("updatePayment stores the notice of a reported payment in the stored format")`
- `test("Aprobar, Rechazar and Es este pago succeed on a noticed report and the decided payment stores no notice")`

`orders/wallet-match.integration.test.ts` (T1, extended)
- `test("a report whose buyer name matches a read payment of the order total is confirmed by the report event")`
- `test("a read payment arriving after the report confirms it by the payment event")`
- `test("stores the notice and keeps it after the sweep deletes the read payment")`
- `test("a competitor outside its own guards does not block the confirmation")`
- `test("a report of company A never pairs with a read payment of company B")`
- `test("logs of a whole run contain no buyer name, sender name or amount")`

`wallet-payments` repository integration tests (T1)
- `test("reads the payments that can pair, of any amount, with the decrypted sender in one statement")`
- `test("a sender that does not decrypt is skipped inside a transaction and the others are returned")`
- `test("a sender that does not decrypt is skipped outside a transaction and the others are returned")`
- `test("a whole report evaluation with 100 unused payments that do not decrypt finishes well under the 5 s transaction timer")`

`orders` repository integration (T1)
- `test("reads the buyer name and the notice flag of eligible reports created before a time")`

### Web (component, T2)

- `test("the report row shows the notice under the pending line with the received amount and time")`
- `test("the notice shows the code only when the read payment had one")`
- `test("the notice shows the order's current total after an edit and hides when it equals the received amount")`
- `test("the notice shows the date instead of hoy on a later day")`
- `test("the receipt dialog shows the notice above Rechazar and Aprobar")`
- `test("Aprobar opens with the received amount when below the balance and the balance otherwise")`
- `test("the notice goes before the received-payments hints")`
- `test("approved and rejected reports show no notice")`
- `test("shows the notice in pt-BR")`

### Mobile (Jest, RNTL)

`payment-reader/infrastructure/countries/peru/wallet-notifications.test.ts` (T4)
- `test("reads the real Yape notification as a Yape of S/ 25.00 from the sender without code")`
- `test("reads S/ 1 as 1.00, S/ 25.50 and S/ 1,250.00")`
- `test("keeps the asterisk of a cut sender")`
- `test("ignores the Yape text under another title")`
- `test("no longer reads the provisional Yape text")`
- `test("keeps reading the provisional Plin texts")`

Orders presentation (T3)
- `test("maps the notice of a reported payment from the order response")`
- `test("the review sheet shows the notice above the payment fields and keeps it on Rechazar")`
- `test("prefills the amount with the received amount when below the balance")`
- `test("prefills the balance when the received amount is above it")`
- `test("hides the notice when the current total equals the received amount")`
- `test("shows the notice with the order's current total after an edit")`
- `test("shows the date instead of hoy on a later day")`

Payment reader presentation (T3)
- `test("the reader screen shows the new explanation and disclosure in es and pt-BR")`

### Web E2E (happy path, T1)

`tests/e2e/wallet-auto-confirmation.spec.ts`
- `test("a report whose checkout name matches the sender of a read Yape of the order total is confirmed automatically")`

### Pending manual checks

- A real Yape payment on an Android phone with the reader on: Yoyos receives it with the sender and no code; the time of «Último pago recibido».
- A real payment over S/ 999 to confirm the thousands separator.
- Real Plin notifications of BCP, Interbank and BBVA, or Plin removed from the reader copy and Play texts before release.
- The notice on a physical Android device, light and dark, with TalkBack.

## 15. Limits and checks during implementation

- The per-row fallback's bound is the 5 s Prisma timer of `producerTransaction`, which covers the whole evaluation (fallback savepoints, order lock wait, aggregate, competitors, confirmation); no single fallback statement nears the 3 s `statement_timeout`. The seed's 20 s budget assumes each evaluation fits in 5 s.
- Verify that `withinSavepoint` contains a `pgp_sym_decrypt` failure of the one-statement read and that the per-row fallback is reached, inside and outside a transaction (integration titles above).
- Verify the real Yape title and text against the founder's screenshot before closing T4; if the title differs by locale or version, the pattern accepts the text with any title of the Yape package and the draft is updated.
- The stored amount of the notice is a two-decimal string; the integration test reads back the written shape through `mapPaymentUnsafe`.
- Out of this design: reading the receipt, one-word names, other names than the order's buyer, re-evaluation on buyer-name edits, server-side detection of unread wallet texts, real Plin patterns, an age rule for pending reports (the warning gives the founder the data).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0 (notice in domain, stored JSON, contract, projection, fixtures)   ∥   T4 (Android Peru parser)
Wave 2:  T1 (core name matching)   ∥   T2 (web notice)   ∥   T3 (mobile notice and reader copy)
Close:   final verification and promotion into docs/payment-reader.md and docs/orders.md
```

File ownership: T0 owns `shared/contracts/orders.ts`, `orders/domain/payment.ts`, the stored-JSON layer of `orders/infrastructure/order-repository.ts`, `orders/presentation/order-json.ts` and the existing web and mobile test fixtures that build reported payments; T4 owns `apps/mobile/src/features/payment-reader/infrastructure/countries/peru/`. In wave 2, T1 owns `apps/core/src/**` except `orders/presentation/`, plus `apps/core/tests/e2e/`; T2 owns the web files under `orders/presentation/` and `apps/core/app/locales.ts`; T3 owns `apps/mobile/src/features/orders/` and `apps/mobile/src/features/payment-reader/presentation/translations.ts`. T1 edits `order-repository.ts` after T0 has merged, never at the same time.

### T0. Notice in the domain, the stored JSON, the contract and the projection

**Scope:** `AmountMismatch`, the reported variant and `noticeAmountMismatch` in `orders/domain/payment.ts`, with `confirmPayment` and `rejectPayment` copying only the two report fields; the stored-JSON layer of `order-repository.ts` (`amountMismatchData`, `reportedData`, the reported branch of `mapPaymentUnsafe`, `paymentDataJson`); `amountMismatch` on the reported payment of `shared/contracts/orders.ts`; `toOrderAggregateJson` built field by field for every status; `amountMismatch: null` in existing fixtures and API mocks of web and mobile.
**Out of scope:** deciding notices, matching, UI.
**Acceptance criteria:**
1. A reported payment with `amountMismatch { provider "yape", amount PEN 20.00, code null, occurredAt }`, stored with `updatePayment`, loads through `findOrderForUpdate` and the order read with the same notice; a stored row with an extra field in the notice is `INVALID_STORED_DATA`; a reported row without it loads.
2. On that order, **Aprobar** (S/ 20.00), **Rechazar** and **Es este pago** (with a read payment of the order total) succeed, and the decided payment's stored and projected data carry no notice.
3. The order JSON of the noticed report has `data.amountMismatch`; confirmed, voided and rejected payments are built from named fields; the response schema passes.
4. `pnpm --dir apps/core test:unit`, the T0 integration titles, `pnpm --dir apps/mobile test` and both typechecks are green.
**Tests:** the `payment.test.ts`, `order-json.test.ts` and T0 repository integration titles.
**Depends on:** nothing.

### T4. Android Peru parser for the real Yape text

**Scope:** [§10](#10-mobile) parser and fixture rows; optional title on patterns; old Yape pattern removed.
**Out of scope:** Plin texts, the native module, core.
**Acceptance criteria:**
1. Title «Confirmación de Pago», text «Yape! Lucía Quispe Mamani te envió un pago por S/ 25» from the Yape package → Yape PEN 25.00, sender «Lucía Quispe Mamani», code `null`.
2. «… por S/ 1» → 1.00; «… por S/ 25.50» → 25.50; «… por S/ 1,250.00» → 1250.00.
3. The same text under another title, and «Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482» → ignored.
4. The Plin fixtures parse as before.
**Tests:** the T4 titles.
**Depends on:** nothing.

### T1. Core name matching

**Scope:** `name-match.ts`, the `wallet-match.ts` decisions, Peru name rules, `matchWalletPayment` per report with the bounded seed loop, `findEligibleReportsBefore`, the wallet-payments reads with sender, composition (rules once per job, limits from env), handler logs and warnings, fixtures, integration tests, E2E spec and worker.
**Out of scope:** the notice's persistence, contract and projection (T0), web and mobile UI, the parser (T4).
**Acceptance criteria:**
1. Order #1001 S/ 25.00 created 10:30, buyer «Lucia Quispe»; read Yape S/ 25.00 from «Lucía Quispe Mamani» at 10:39; report at 10:40 → confirmed, actor `system`, no code.
2. Same, Yape read at 10:41 → confirmed by the payment event.
3. Two Yape of S/ 25.00 from «Lucía Quispe Mamani» and «Ana Rojas Paz», reports of «Ana Rojas» and «Lucía Quispe» → each confirmed with its own.
4. Orders #1001 and #1002 of S/ 25.00, both buyer «Lucía Quispe», both reported, one matching Yape → neither confirmed.
5. Order S/ 25.00, buyer «Lucía Quispe», Yape S/ 20.00 from «Lucía Quispe Mamani» → pending with the notice S/ 20.00, payment unused; still there after the sweep; a later Yape S/ 25.00 from her → stays with the notice.
6. Reports X S/ 25.00 and Y S/ 20.00 of the same buyer, then Yape S/ 20.00 → Y confirmed, X without notice. Reports X S/ 25.00 and Z S/ 30.00, then Yape S/ 20.00 → no confirmation, no notice.
7. Yape S/ 20.00 read 10:20; X on an order created 10:00 and Y on an order created 10:30, both S/ 20.00 and same buyer → X confirmed.
8. «María de la Cruz» vs «Rosa de la Torre», «Ana Rojas» vs «Anabel Rojas Paz», «Ana Ruiz» vs «Ana Ruis Paz», «Lucía Quispe» vs «Pedro Quispe Mamani», «Rosa» vs «Rosa Huamán Díaz» → not confirmed; the last logs `single_word_name`.
9. Payment outside the guards → no confirmation, no notice.
10. Logs of the run contain no name or amount; company isolation holds.
**Tests:** every T1 title of [§14](#14-tests).
**Depends on:** T0.

### T2. Web notice and prefill

**Scope:** `amount-mismatch-notice.tsx`, `approval-prefill.ts`, the notice in the pending row of `order-payments-panel.tsx` (before the hints) and in `receipt-dialog.tsx`, prefill of **Aprobar** in both, es and pt-BR strings in `apps/core/app/locales.ts`, `walletWhen`, the existing money formatter, `walletCode` / `walletCodeSr` (the web keys already used by `wallet-candidates.tsx`; no new key) only with a code.
**Out of scope:** core logic, contract, projection, mobile.
**Acceptance criteria:**
1. Order S/ 25.00 with a pending report carrying the notice S/ 20.00 Yape at 10:42 today → «El nombre coincide, pero el monto no» and «Recibiste S/ 20.00 por Yape · hoy 10:42. El pedido es de S/ 25.00.» in the row and the dialog; **Aprobar** opens with S/ 20.00.
2. Order edited to S/ 30.00 → «El pedido es de S/ 30.00.»; edited to S/ 20.00 → no notice, **Aprobar** with S/ 20.00.
3. Notice S/ 30.00 on an unpaid S/ 25.00 order → **Aprobar** with S/ 25.00.
4. pt-BR «O nome confere, mas o valor não» and «Você recebeu S/ 20.00 por Yape · hoje 10:42. O pedido é de S/ 25.00.»; the next day the date replaces «hoy».
5. Existing warning tokens and `TriangleAlert`, plain text, no hardcoded string.
**Tests:** the T2 titles.
**Depends on:** T0.

### T3. Mobile notice, prefill and reader copy

**Scope:** [§10](#10-mobile) orders rows and the two `translations.ts` strings of the payment reader.
**Out of scope:** the parser (T4), core, web, Play texts (doc at close).
**Acceptance criteria:**
1. The review sheet of T2's criterion 1 shows both lines above the fields with S/ 20.00 prefilled; switching to **Rechazar** keeps them.
2. Notice S/ 30.00 on an unpaid S/ 25.00 order → «Confirmar pago» with S/ 25.00.
3. Total edited to S/ 30.00 → «El pedido es de S/ 30.00.»; edited to S/ 20.00 → no notice, «Confirmar pago» with S/ 20.00; the next day the date replaces «hoy»; pt-BR as T2's criterion 4.
4. The reader screen shows the product draft's explanation and the disclosure with «el código si lo hay» in es and pt-BR.
5. `warningSurface` and a `SymbolView` icon, plain text, no hardcoded string.
**Tests:** the T3 titles.
**Depends on:** T0.

### Final verification

- `scripts/ci.sh` green on the integration branch.
- The manual checks of [§14](#14-tests), with results in PR #508.
- Promotion on merge (Documentation skill): `docs/payment-reader.md` and `docs/orders.md` as listed in the product draft (Play sentence, accepted risk, name rule, parser, sender decryption for matching, notice, the new warnings and environment values). The product draft's «After the notice» row («never competes for a payment») is promoted as «never competes for a confirmation; it still counts as a competitor for another notice», matching product question 9 and question 1 below; the repository memories already carry the qualified wording and the exception that the notice does not carry over into confirmed or rejected data; they are checked again at promotion. If no real Plin text is recorded, Plin is removed from the reader copy and Play texts.

## 17. Questions decided by the review gate

Pending the founder's confirmation in PR #508.

1. **Does a report that already has the notice block a second notice from the same payment?**
   - **Answer:** yes, for the notice only (option 1). A noticed report counts as a notice competitor and never as a confirmation competitor.
   - **Decided by:** both architecture reviewers (design and performance) in round 2, kept in round 3; applied by the coordinator.
   - **Reason:** product question 9 defines notice competitors without «without the notice»; one read payment never shows «Recibiste S/ 20.00» and prefills it on two orders; acceptance criterion 14 holds in either order of arrival; the competitor set is already loaded, so both options cost the same, and this one limits notice writes to one per read payment. Accepted consequence: a noticed report blocks a notice from any payment that name-matches it, not only its own.
   - **Discarded:** (2) a noticed report never competes, because one read payment could then put two notices on two orders.
   - **Documentation step:** the product's «After the notice» wording is aligned at promotion (see Final verification); the product draft is not edited.

Deferred with real risk (Todoist tasks only if the founder asks):
- An age rule for pending reports: the competitor scan is unbounded in time; `wallet_match_pending_reports_high` gives the data to decide it.
- Real Plin notification texts: the Plin patterns stay provisional; without real samples Plin is removed from the reader copy and Play texts before release.
- Re-evaluation when the buyer name is edited after the report: today an edit only takes effect on the next matching event.

Routine decisions (decided unless the founder objects in PR #508):
- Word similarity is the product's edit rule implemented exactly (equal, cut prefix, Levenshtein ≤ 1 when both words have five or more letters, a two-letter swap counts as two), with a two-word bipartite match; no trigram or score threshold.
- The name rule lives in core `orders/domain/name-match.ts`, not in `shared/`; the particles are Peru data in `orders/infrastructure/countries/peru/`, selected by the company's country once per job; a country without rules never matches automatically.
- The company country is read through `wallet-payments` `findCompanyCountry` (no companies capability exposes it; name rules exist where a reader exists).
- Names are split on any non-letter (hyphens included), «ñ» is normalized to «n» and each side keeps at most 8 words.
- The sender is decrypted only in the wallet-payments repository, narrowed by currency and «read after the order», before the order lock, in one statement with the per-row fallback, with the same in-transaction and outside-transaction branches as `decryptSender`; the buyer name comes from the locked order aggregate and, for competitors, from `OrderBuyer.name`.
- Matching triggers, queues, policies and the worker connection budget are unchanged.
- One transaction per report; the read-payment seed reads in one short transaction, then evaluates each report in its own, exact-amount reports first, stopping when the seed payment confirms a report, after 20 reports or after 20 s (initial values, adjustable); a cut loop is logged and the rest stay manual; a job that expires mid-loop and runs twice is accepted.
- No lock on read payments beyond the confirmation's own; no order lock when the unlocked report cannot get an outcome or no read payment can pair.
- A failed company-country read is retried (`PERSISTENCE_UNAVAILABLE`), never treated as a country without rules.
- No age bound on the pending reports scanned; above 500 (adjustable) a warning is logged once per job for the founder.
- The notice belongs to the pending report: `ReportedPayment.data.amountMismatch`, read and written by the repository's stored-JSON layer (`mapPaymentUnsafe`, `paymentDataJson`, stored amount as a two-decimal string), stored with the existing `updatePayment`; no table, no migration, no `jsonb_set`; dropped when the report is approved, picked or rejected.
- The contract gains a required nullable `amountMismatch` on reported payments only; the projection is built field by field for every status.
- Notice visibility (hidden when the current total equals the received amount) and the approval prefill are presentation rules in each app.
- A missing sender key in the worker leaves reports manual and fails the job without retry.
- The in-app disclosure changes «el código» to «el código si lo hay» (es) and «o código, se houver» (pt-BR), following the product's doc change.
- The Android parser fix is its own wave-1 task (T4) because it needs nothing from core.
