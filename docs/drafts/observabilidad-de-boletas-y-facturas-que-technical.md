# Alerts and internal query for failed boletas and facturas: technical design

**Status:** design closed, pending implementation (26/12/2026). The review gate decided both questions (section 17). Based on [the product definition](observabilidad-de-boletas-y-facturas-que.md). Base: `observabilidad-de-boletas-y-facturas-que` at `fc630658e`.

## 1. Technical goal

A tax submission whose stored state is one of the four problems produces one email to the founder, sent by the worker within about a minute, and appears in a server command until it is solved. The stored submission is the only source of truth: a job reads it every minute, records one alert row per document and problem, and sends the pending ones. Issuing, sending and checking do not know that alerts exist; they only gain one column that says why the last attempt gave no verdict.

```text
send / scheduled check / Comprobar ahora / tax-documents:check
        │ write TaxSubmission (state + failureReason, one statement)
        ▼
TaxSubmission ──every minute──▶ send-tax-submission-alerts ──▶ TaxSubmissionAlert (one row per document and problem) ──▶ SendEmail
        │
        └──────▶ tax-documents:report (the state decides what is listed; the alert row only adds when a stopped problem started)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core only: worker, two server commands, schema. No route, screen, mobile change or contract. |
| What starts an alert | The stored state, found by a scheduled job. Not an event: a problem is written from five places (send, scheduled check, manual check, XML step, giving up), and a job that reads the state covers all of them, cannot lose one in a crash and also covers rows an old worker writes during a deploy. |
| Outbox | `TaxSubmission` is the outbox, as it already is for the sends. The bus only provides its scheduler. No event, handler or republication is added. |
| One alert per document and problem | Primary key of `TaxSubmissionAlert`: `(companyId, saleDocumentId, problem)`, inserted with `ON CONFLICT DO NOTHING`. |
| Who sends | Only the worker. The web process and the commands never send email, so they need no new email variable. |
| Duplicate after a crash or a timeout | The retry uses the same idempotency key, `tax-submission-alert:<saleDocumentId>:<problem>`. Resend discards it for 24 hours; retries end within minutes. |
| Retries | One attempt per minute, 5 attempts (initial value, `INVOICING_ALERT_ATTEMPTS`). Then the alert is `failed` and one error is logged. |
| No recipient or sender | The job runs and records the alerts as `pending` without sending. They go out when the configuration arrives, because nobody was told. |
| Send in progress | An `unconfirmed` submission counts as a problem only when `failureReason` is set, which happens when an attempt ends. Starting a send clears it. A verdict that could not be stored leaves it null, so that document alerts only if the next lookup, a minute later, is inconclusive too. |
| Cross-company access | Two `SECURITY DEFINER` functions that return company ids only. Every row is then read under that company's RLS. |
| Reader token | The helper of `trace:read` and `cases:report` moves from `features/orders/presentation/` to `src/shared/infrastructure/reader-token.ts`, because a second feature uses it. Same `TRACE_READERS`. |
| Rejected documents in the list | 30 days by `rejectedAt` (initial value, `INVOICING_REJECTED_LISTED_DAYS`). `--since` replaces that limit and applies only to rejected documents. |
| Unreadable stored row | The job and the list log it, skip it and go on with the company's other documents. |
| Record of who ran a command | One log line, as `cases:report` does. It goes to the operator's terminal and nothing keeps it. No table (section 17, question 1). |
| Command in the email | `pnpm tax-documents:report --company <uuid>`, run from `apps/core`, the working directory of the container. |
| Layout of the email | The shared `EmailLayout` accepts no fallback link; without it, the link band and the «Si no solicitaste este correo» notice are left out. |

## 3. Verified current state

| Piece | Location (`apps/core/src/features/invoicing/` unless noted) | State |
| --- | --- | --- |
| `TaxSubmission` states, transitions and `isSendGivenUp` | `domain/tax-submission.ts` | Reused. `unconfirmedAt` and `rejectedAt` already say when those problems started |
| Send | `application/send-tax-submission.ts` | `markSending` writes `unconfirmed` before the HTTP call; the reason (`lastStage`) goes only to the log |
| Giving up | `tax-submission-composition.ts`, `giveUp` | `deferCheck(id, null)` leaves `queued` without `nextCheckAt`; the reason is only in the log |
| Check, scheduled and manual | `application/check-tax-submission.ts` | The lookup writes `nextCheckAt` and, for an `issued` document without XML, keeps the claim until the XML step ends |
| Check of a given-up document | Same file, `NOTHING_TO_CHECK` branch | Calls `deferCheck` with a new due time, so the scheduled run would publish the send again |
| Row mapping and conditional writes | `infrastructure/tax-submission-rows.ts`, `tax-submission-checks-repository.ts` | `outcomeColumns` feeds every verdict write |
| Company listing across RLS | `public.invoicing_companies_with_due_checks(timestamptz)` | Pattern for the new functions |
| Scheduled jobs | `src/composition/scheduled-jobs.ts` | `check-tax-submissions` is registered only with `INVOICING_ENABLED` |
| Email transport | `src/shared/emails/composition.ts` | Configures at import and throws without variables. The worker already loads it: `worker.ts` → `orders/composition.ts` → `chats/index.ts` → `register-mobile-message.ts` → `users/composition.ts` (since `82863367d`). Read from the imports, not run |
| Order number, company name | `orders` repository `findOrderNumbers`; `companyRepository.findCompanyAccess` | Exist; not exported for other features |
| Commands with a personal token | `features/orders/presentation/cases-command.ts`, `cases-cli.ts`, `trace-reader-token.ts` | Pattern |
| Production deployment | `README.md`, «Deployment with Coolify» | `yoyos-web` and `yoyos-worker` are separate applications with their own variables; `compose.prod.yaml` describes the previous single deployment |

## 4. Gaps this design closes

1. The reason of a «Sin confirmar» or «Envío detenido» document is not stored.
2. Nothing tells which problems were already alerted.
3. The worker sends no email, and with `NODE_ENV=production` and no email variables it stops at startup, because it loads the email composition.
4. No read lists problems across companies.
5. Checking a given-up document schedules it again, which would send it.
6. Nothing stores when a document was last checked.

## 5. Use cases

All belong to `invoicing`.

### `sendTaxSubmissionAlerts` (new, job `send-tax-submission-alerts`)

```ts
/** Rows that can be parsed, and how many could not. Each unreadable one is already logged by the repository. */
export type StoredSubmissions = Readonly<{ submissions: readonly TaxSubmission[]; unreadable: number }>;

export type SendTaxSubmissionAlertsDeps = Readonly<{
  listCompaniesWithDueAlerts: (now: Date) => Promise<Result<readonly CompanyId[], PersistenceUnavailable>>;
  /** Submissions with a problem and no alert row for it. */
  findUnrecordedProblems: (companyId: CompanyId, now: Date) => Promise<Result<StoredSubmissions, PersistenceUnavailable>>;
  recordAlerts: (companyId: CompanyId, alerts: readonly NewTaxSubmissionAlert[]) => Promise<Result<null, PersistenceUnavailable>>;
  /** Oldest first, at most `limit`. */
  findPendingAlerts: (companyId: CompanyId, limit: number) => Promise<Result<readonly PendingTaxSubmissionAlert[], PersistenceUnavailable>>;
  findCompanyName: (companyId: CompanyId) => Promise<Result<string | null, PersistenceUnavailable>>;
  findOrderNumbers: (companyId: CompanyId, ids: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, number>, PersistenceUnavailable>>;
  /** `null` when the recipient or the sender is not configured: alerts are recorded and stay pending. */
  notifyProblem: ((notice: TaxDocumentProblemNotice, idempotencyKey: string) => Promise<Result<null, Readonly<{ code: "ALERT_NOT_SENT"; message: string }>>>) | null;
  /** Only while the alert is still pending. */
  settleAlert: (alert: PendingTaxSubmissionAlert, next: Readonly<{ status: "pending" | "sent" | "failed"; attempts: number }>) => Promise<Result<null, PersistenceUnavailable>>;
  limits: Readonly<{ maxAttempts: number; perCompany: number; startCutoffMs: number }>;
  log: InvoicingLog; clock: () => Date;
}>;
export function sendTaxSubmissionAlerts(signal: AbortSignal, deps: SendTaxSubmissionAlertsDeps): Promise<Result<null, PersistenceUnavailable>>
```

1. List the companies. For each one, under its RLS:
2. Read the unrecorded problems, turn each into `problemOf(submission)` and insert the alerts as `pending`, with `startedAt = problem.startedAt ?? now`.
3. Without `notifyProblem`, continue with the next company.
4. Read the pending alerts, the company name and the order numbers.
5. Send each one, then settle it: `sent`; or `pending` with one more attempt; or `failed` at `maxAttempts`.
6. No send starts after 40 s or once `signal` aborts. Each send waits at most 10 s (`sendEmailWithin`), so the run ends before the job's 58 s expiry.

`limits` start at 5 attempts, 20 alerts per company and run, and 40 s. The rest of a company's pending alerts wait for the next run, so one company with many failures does not use up the run.

A stored submission that cannot be parsed is logged (`invalid_stored_tax_submission`) and skipped: the readable ones of that company are recorded and sent in the same run. It gets no alert row, so it is logged again every minute until the row is repaired, and then it alerts.

The alert is sent from its own row, so it goes out even if the document was solved while the email was being retried. A company that fails is logged and the run goes on.

### `listTaxDocumentProblems` (new, `tax-documents:report`)

- `input`: `{ companyId: CompanyId | null; problem: TaxDocumentProblemKind | null; rejectedSince: Date | null }`.
- `deps`: `listCompaniesWithProblems(now)`, `findProblemSubmissions(companyId, { problem, rejectedSince }, now)`, `findCompanyName`, `findOrderNumbers`, `rejectedListedDays`, `clock`.
- `findProblemSubmissions` returns, for each submission, `lastCheckedAt` and `alertStartedAt`, the `startedAt` of its alert row (`LEFT JOIN`; null when there is none), and the count of unreadable rows.
- Output: `{ entries: readonly TaxDocumentProblemEntry[]; unreadable: number }`, latest `startedAt` first, ties by `saleDocumentId`.
- Errors: `PERSISTENCE_UNAVAILABLE`. One company that cannot be read fails the whole list: never a partial or empty one.

Flow: list the companies, or take the given one; read each under its RLS with the filters in the SQL; classify with `problemOf`; sort.

«Desde», which also orders the list, is the first of these that exists: the moment stored in the state (`problem.startedAt`), `alertStartedAt`, or the estimate the migration uses (`issuedAt` plus 3 days for `checks_stopped`, `requestedAt` for `send_stopped`). The estimate only appears in the first minute of a stopped problem or while the job is not running.

The command checks the token before calling the use case, and prints «No hay boletas ni facturas con problemas.» for an empty list, or «Ninguna con estos filtros.» when any filter was given. With `unreadable` above zero it adds a last line with the count, and never claims that there are no problems.

A stored row that cannot be parsed is logged (`invalid_stored_tax_submission`) and counted in `unreadable`, so one bad row does not hide the rest.

### `checkTaxDocument` (new, `tax-documents:check`)

- `input`: `{ companyId: CompanyId; series: Series; number: DocumentNumber }`.
- `deps`: `findCompany` (name and country), `findSubmissionByNumber(companyId, series, number)`, `checkSubmission` (the manual trigger of `checkTaxSubmission`), `clock`.
- Output: `issued | rejected (with reason) | requeued | unchanged`, with the document.
- Errors: `DOCUMENT_NOT_FOUND`, `SEND_STOPPED`, `NOT_CHECKABLE`, `CHECK_IN_PROGRESS`, `INVOICING_UNAVAILABLE`, `INVOICING_MISCONFIGURED`, `INVALID_STORED_DATA`, `PERSISTENCE_UNAVAILABLE`.

1. A missing company or document is `DOCUMENT_NOT_FOUND`; a nota de venta is `NOT_CHECKABLE`.
2. `isSendGivenUp(submission)` returns `SEND_STOPPED` **before** claiming or calling the check. Nothing is written.
3. Only an `unconfirmed` submission or one with `checks_stopped` continues. Any other is `NOT_CHECKABLE`.
4. Call the existing check and classify what it left: `CHECK_INCONCLUSIVE`, or a submission that still has the problem, is `unchanged`; `CHECK_IN_PROGRESS` is returned as is; an `issued` submission without a problem is `issued`; `rejected` is `rejected`; `queued` is `requeued`. Within the 10-minute grace period after a send, a lookup that does not find the document queues nothing, so it is `unchanged`.

### Existing use cases that change

| Use case | Change |
| --- | --- |
| `sendTaxSubmission` | Starting a send clears `failureReason`; the verdict writes the reason of a send that ended `unconfirmed` or back in `queued`. |
| `checkTaxSubmission` | An inconclusive lookup of an `unconfirmed` submission sets `failureReason` when it is null and keeps it otherwise, so the reason is the one that opened the doubt. |
| `checkTaxSubmission`, `NOTHING_TO_CHECK` | For a given-up submission it releases the claim and keeps `nextCheckAt = null`. This closes gap 5 for the web route too, and the race between step 2 and the claim above. |

`giveUp` does not change: the row already carries the reason of its last attempt.

## 6. Domain and typing

`domain/tax-submission.ts` gains one field in `TaxSubmissionBase`:

```ts
/** Why the last send or lookup gave no verdict. Null while a send runs and once there is a verdict. */
export type SubmissionFailureReason =
  | "no_response" | "error_response" | "other_number" | "number_taken"   // unconfirmed
  | "access_refused" | "access_unreadable" | "no_connection"            // queued
  | "not_recorded";                                                     // from before this column
```

`baseOf` resets it to `null`, so only the transitions that end without a verdict set it. The application maps the stages it already computes:

| Stage | `failureReason` |
| --- | --- |
| `deadline`, `connection_cut` | `no_response` |
| `http_status`, `unreadable_body` | `error_response` |
| `number_mismatch` | `other_number` |
| `duplicate_on_resend` | `number_taken` |
| `token_refused`, `unreadable_token`, `connection` (the send did not reach the provider) | `access_refused`, `access_unreadable`, `no_connection` |
| Lookup `not_found` within the grace period, or `token_unreadable`, with no earlier reason | `no_response`: the send left no answer, and the lookup says nothing new about it |

New `domain/tax-document-problem.ts`, needed because no type names a problem across states:

```ts
export type TaxDocumentProblem =
  | Readonly<{ kind: "unconfirmed"; reason: SubmissionFailureReason; startedAt: Date }>
  | Readonly<{ kind: "rejected"; reason: "provider_rejected" | "duplicate_number" | "tax_authority_rejected" | "tax_authority_rejected_after_issue"; startedAt: Date }>
  | Readonly<{ kind: "checks_stopped"; reason: "tax_authority_silent" | "xml_missing" | "tax_authority_silent_and_xml_missing"; startedAt: null }>
  | Readonly<{ kind: "send_stopped"; reason: SubmissionFailureReason; startedAt: null }>;
export function problemOf(submission: TaxSubmission): TaxDocumentProblem | null
```

| Stored state | Problem |
| --- | --- |
| `unconfirmed` with `failureReason` | `unconfirmed`, since `unconfirmedAt` |
| `rejected` | `rejected`, since `rejectedAt`; after issue when `issuedAt` is set; a legacy `not_registered` reads `provider_rejected` |
| `issued`, `nextCheckAt` null, and the tax authority `pending` or no XML | `checks_stopped` |
| `queued`, `nextCheckAt` null | `send_stopped`; a null reason reads `not_recorded` |
| Any other | none |

Each status has at most one problem, so the status identifies the alert row. A null `startedAt` means the state does not store the moment: it is taken from the alert row, which the job writes within a minute (section 5, `listTaxDocumentProblems`, says what is shown without that row).

Reasons are named by role. The visible texts, which do say «Factpro» and «SUNAT», are i18n values. `not_recorded` reads «No se registró el motivo» and appears only for documents from before the deployment or a send that could not even start.

## 7. Persistence

Both migrations are generated with the Prisma CLI, run in one short transaction with `lock_timeout = '5s'`, and are additive. `TaxSubmission` holds a few hundred rows, so the indexes are not built concurrently.

**`add_tax_submission_alerts`** (task 1)

- `TaxSubmission."failureReason" TEXT NULL`, with a `CHECK` on the values above.
- `TaxSubmissionAlert`: `companyId` (default from `app.company_id`), `saleDocumentId`, `problem`, `reason`, `startedAt TIMESTAMPTZ(3)`, `status` (`pending`, `sent`, `failed`, `skipped`), `attempts INT DEFAULT 0`. Primary key `(companyId, saleDocumentId, problem)`; composite foreign key to `TaxSubmission(companyId, saleDocumentId)`; `CHECK` on `problem`, `reason` and `status`; RLS enabled and forced with the standard policy.
- `TaxSubmission_problem_idx` on `TaxSubmission(companyId)`, partial on the problem states below, so completed documents never enter it. `TaxSubmissionAlert_pending_idx` on `(companyId)` where `status = 'pending'`.
- `invoicing_companies_with_due_alerts(check_time)`: distinct company ids with a problem and no alert row for it, or with a pending alert. `SECURITY DEFINER`, fixed `search_path`, `REVOKE` from `PUBLIC`, `EXECUTE` only for `core_app`.
- Existing rows: `unconfirmed` ones take `failureReason = 'not_recorded'`, and every submission with a problem gets a `skipped` alert, so nothing from before alerts. Their `startedAt` is `rejectedAt`, `unconfirmedAt`, `issuedAt` plus 3 days, or `requestedAt`. The migration fails closed unless its role bypasses RLS, as `split_tax_submission` does.

```sql
-- The problem states: the same text in the index, both functions and the repository constant.
s.status = 'rejected'
OR (s.status = 'unconfirmed' AND s."failureReason" IS NOT NULL)
OR (s.status = 'queued' AND s."nextCheckAt" IS NULL)
OR (s.status = 'issued' AND s."nextCheckAt" IS NULL AND (s."taxAuthorityStatus" = 'pending' OR s."xmlStoredAt" IS NULL))
```

The functions and the repository also require, for an `issued` row, no live claim (`checkClaimedUntil`): between the lookup and the XML step the row looks stopped while the check still runs.

This SQL only narrows the candidates. `problemOf` decides, and an integration test compares both over every state.

**`add_tax_document_queries`** (task 2)

- `TaxSubmission."lastCheckedAt" TIMESTAMPTZ(3) NULL`, written by the two claims of a check (`claimNextDueTaxSubmission`, `claimTaxSubmission`) when the row is `unconfirmed` or `issued`. It is not part of the domain type.
- `invoicing_companies_with_tax_document_problems(check_time)`, with the same privileges.

## 9. Events and cross-feature integration

No event is added. The worker registers `send-tax-submission-alerts` next to `check-tax-submissions`, only with `INVOICING_ENABLED`: `* * * * *`, no retry, 58 s expiry, standard queue. It is a separate job, so a slow email never takes time from the checks.

Capabilities other features expose: `orders.findOrderNumbers` (already in its repository) and `findCompanyAccess` from `companies/composition.ts`.

| Failure window | What happens | Effect |
| --- | --- | --- |
| Crash after the state is written | The state is still there at the next run | Email up to a minute later |
| Crash after recording, before sending | The alert is `pending` | Sent at the next run |
| Crash after the provider accepted it, or a timeout | Sent again with the same key and content | The provider discards it |
| The email fails 5 times | `failed`, one error log | The list still shows the document |
| Two workers during a deploy | One cron job per minute; the primary key and the email key cover an overlap | One email |
| Doubt solved in under a minute by **Comprobar ahora** | The state is gone before the job reads it | No «Sin confirmar» email |

### Email configuration

`src/shared/emails/infrastructure/configured-sender.ts` takes the current reading of the variables and returns `Result<SendEmail, { code: "EMAIL_MISCONFIGURED"; message }>`. `src/shared/emails/composition.ts` stops throwing at import and exports:

- `configuredSender`, that `Result`. The alert wiring reads it.
- `sendEmail`, as today for its callers; without configuration it answers `EMAIL_SEND_FAILED`.
- `requireEmailConfiguration()`, which throws the same message as today. `src/server.ts` calls it at startup, so the web process still refuses to start without email.

The worker does not call it, so it starts and invoices without the variables.

| Variable | Coolify application | Value |
| --- | --- | --- |
| `INVOICING_ALERT_EMAIL` | `yoyos-worker` | The address that receives the alerts. Never in the repository |
| `EMAIL_TRANSPORT` | `yoyos-worker` | `resend`, written explicitly: without it and without `NODE_ENV=production` the transport is SMTP |
| `EMAIL_FROM` | `yoyos-worker` | Same as `yoyos-web` |
| `RESEND_API_KEY` | `yoyos-worker` | Same as `yoyos-web` |
| `TRACE_READERS` | The application where the commands run (`yoyos-web`) | Already used by `cases:report`; verify it is set |

`yoyos-web` needs no new variable. `INVOICING_ALERT_ATTEMPTS` and `INVOICING_REJECTED_LISTED_DAYS` are optional. The founder sets them in Coolify; `compose.prod.yaml` describes the retired deployment and is not edited. In `compose.yaml` the worker's variables use `:-`, so none of them stops local development.

If the recipient or the sender is missing or invalid, the worker logs one error at startup, starts, and invoices as usual.

## 11. Transactions and concurrency

1. `failureReason` travels in the same conditional `UPDATE` as the state. No transaction grows and no lock is added.
2. `recordAlerts` is one `INSERT … ON CONFLICT DO NOTHING` under the company's RLS. Two runs insert one row.
3. The email is sent with no transaction open. `settleAlert` is one `UPDATE … WHERE status = 'pending'`.
4. The job writes only `TaxSubmissionAlert`, so it cannot delay, repeat or change a send or a check.
5. `tax-documents:check` uses the existing claim: against a running check it answers `CHECK_IN_PROGRESS`.
6. The list only reads.

## 12. Code organization

| File (`apps/core/src/features/invoicing/` unless noted) | Change | Task |
| --- | --- | --- |
| `domain/tax-submission.ts` | `failureReason` | 1 |
| `domain/tax-document-problem.ts` | New: `problemOf` | 1 |
| `application/send-tax-submission.ts`, `check-tax-submission.ts` | Set the reason (1); given-up check (2) | 1, 2 |
| `application/send-tax-submission-alerts.ts` | New | 1 |
| `application/describe-tax-document-problem.ts` | New: the labelled rows shared by the email and the list, from a `t` function | 1 |
| `infrastructure/tax-submission-rows.ts`, `tax-submission-checks-repository.ts` | `failureReason` (1); `lastCheckedAt` (2) | 1, 2 |
| `infrastructure/tax-submission-alerts-repository.ts` | New | 1 |
| `infrastructure/tax-submission-alerts-env.ts` | New: recipient and attempts, without throwing | 1 |
| `infrastructure/emails/tax-document-problem-email.tsx` | New | 1 |
| `presentation/invoicing-texts.ts`, `app/locales.ts` | Texts of the email (1) and the commands (2), es and pt | 1, 2 |
| `tax-document-problems-composition.ts` | New: wiring of the job (1) and the commands (2) | 1, 2 |
| `src/shared/emails/infrastructure/configured-sender.ts`, `composition.ts`, `components/email-layout.tsx`; `src/server.ts` | Sender as a `Result`, required only by the web process; optional link band | 1 |
| `src/composition/scheduled-jobs.ts`, `src/worker.ts` | Register the job; startup error | 1 |
| `features/orders/composition.ts`, `features/companies/composition.ts` | Export the two capabilities | 1 |
| `application/list-tax-document-problems.ts`, `check-tax-document.ts` | New | 2 |
| `infrastructure/tax-document-problems-repository.ts` | New | 2 |
| `presentation/tax-documents-command.ts`, `tax-documents-report-cli.ts`, `tax-documents-check-cli.ts` | New | 2 |
| `src/shared/infrastructure/reader-token.ts` | Moved from `orders`, with its test; imports updated | 2 |

Command output is plain Spanish text from i18n. Dates use `salesTimeZone` from `@shared/orders-date`; `--since` is the start of that day in Lima (`limaMidnightUtc`). Exit codes follow `cases:report`: 0 done, 1 refused or failed, 2 bad usage. An answer about the document («Sigue igual…», «Yoyos ya no envía…») exits with 0.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `tax_submission_alerts_unconfigured` | error, once at startup | Worker | `["missing"]` (`recipient`, `sender`) |
| `tax_submission_alert_sent` | info | `sendTaxSubmissionAlerts` | `["companyId","saleDocumentId","problem","reason","attempt"]` |
| `tax_submission_alert_not_sent` | warn | Same, will retry | `["companyId","saleDocumentId","problem","attempt","errorCode"]` |
| `tax_submission_alert_failed` | error | Same, last attempt | `["companyId","saleDocumentId","problem","attempts","errorCode"]` |
| `tax_submission_alerts_run_failed` | error | Same | `["stage","companyId","errorCode"]` |
| `tax_submission_alert_store_failed` | error | Repositories | `["operation","companyId","errorCode","err"]` |
| `invalid_stored_tax_submission` (existing) | error | Alert and list repositories, per unreadable row | `["companyId","saleDocumentId","errorCode"]` |
| `tax_documents_reported` | info | `tax-documents:report` | `["reader","osUser","companyId","problem","since","documents","unreadable"]` |
| `tax_document_checked` | info | `tax-documents:check` | `["reader","osUser","companyId","saleDocumentId","outcome"]` |
| `tax_documents_query_refused` | warn | Commands | `["command","osUser","reason"]` |

The three lines of the commands are written to the operator's terminal, because the commands run by `exec` in the container. They do not reach the container's log and are not kept. The product's «record who ran them» is met only to that extent, as in `cases:report`.

The existing `tax_submission_*` events do not change. Never logged: the recipient, the company name, the provider's text, amounts, buyer data or the token.

## 14. Tests

**Unit, task 1**

- `test("a submission is a problem only in the four stored states the product names")`
- `test("an unconfirmed submission whose send is still running is not a problem")`
- `test("a rejection after the document was issued says so")`
- `test("stopped checks name the missing confirmation, the missing XML or both")`
- `test("a send without an answer stores why, and a later inconclusive check keeps that reason")`
- `test("starting a resend clears the reason of the previous doubt")`
- `test("a problem is recorded once and sent once across several runs")`
- `test("a document in doubt that is later rejected sends a second alert")`
- `test("a failed email is retried with the same key and stops after the last attempt with one error")`
- `test("without a recipient the alerts are recorded, nothing is sent, and they go out once it is configured")`
- `test("a stored row that cannot be read does not stop the other alerts of its company")`
- `test("one company that cannot be read does not stop the alerts of the others")`
- `test("the email carries company, order, number, reason, time and command, and never the provider's text")`
- `test("without email variables the sender is an error value, and the web process still refuses to start")`
- `test("the worker has the email and alert variables in compose.yaml, with defaults that never stop it")`

**Integration, task 1**

- `test("the problem states in SQL are the ones the domain recognizes")`
- `test("a send the provider does not answer produces one alert, and twelve inconclusive checks add none")`
- `test("a document issued normally never gets an alert row")`
- `test("an issued document past three days without confirmation is alerted once the check ends, not between the lookup and the XML")`
- `test("a send given up for a refused access is alerted with that reason and stays queued")`
- `test("a crash between the email and its record sends the same idempotency key again")`
- `test("the companies function returns ids only, and alerts of one company are invisible to another")`
- `test("the migration marks existing problems as skipped and gives doubts a reason")`
- `test("the worker starts and sends documents without email variables")`

**Unit, task 2**

- `test("a rejection older than 30 days is listed only with an earlier since")`
- `test("doubts and stopped documents are listed whatever their age")`
- `test("the problem filter lists only that problem")`
- `test("without problems the list says there are none, and with filters it says none match")`
- `test("an unreadable row is counted, does not hide the rest and is never reported as no problems")`
- `test("a stopped problem without an alert row shows the estimated start and keeps its place in the list")`
- `test("a list that cannot be read is an error, never an empty list")`
- `test("a stopped send is refused before the check runs")`
- `test("a check that leaves the document as it was says nothing changed, also when Factpro does not have it within the grace period")`
- `test("a document Factpro does not have is announced as sent again with the same number")`
- `test("without a valid token nothing is read or printed")`
- `test("wrong arguments print the usage and never ask for the token")`

**Integration, task 2**

- `test("the report lists problems of two companies, latest first, with the provider's text and the last and next check")`
- `test("checking a document with stopped checks finds it accepted and it leaves the list")`
- `test("checking a stopped send writes nothing, and no later run sends it")`
- `test("Comprobar ahora on a given-up document no longer schedules it again")`
- `test("a document number of another company does not exist for this one")`
- `test("each query logs the reader and never the provider's text or the token")`

No E2E: nothing changes on the web. Manual checks pending: one real alert in the founder's inbox from `yoyos-worker`, and both commands inside the production container.

## 15. Limits and checks during implementation

- Left out as the product says: grouping, notices to the business, handled marks, resending.
- The email content must be identical between attempts, because Resend refuses a repeated key with another body. A company renamed between two attempts would end as `failed`; accepted.
- SMTP (local development) does not discard duplicates.
- `compose-env.test.ts` compares web and worker in both Compose files for the invoicing variables; the new assertion covers only `compose.yaml`.
- Verify that `companies/composition.ts` and the new composition add no cycle (`pnpm deps:check`), and that the worker starts with `NODE_ENV=production` and no email variables.
- `cleanupCompanies` in `sale-document-db.integration.ts` must delete `TaxSubmissionAlert` before `TaxSubmission`.
- `no-receipt-names.test.ts` also covers the new files.

## 16. Implementation plan

### Order and parallelism

Wave 1: T1. Wave 2: T2, after T1 is merged. Nothing runs in parallel.

2 tasks. Not one, because together they are about 2,000 lines of code and tests, above the 1,500 limit, and they are two flows (alert, query). Not parallel, because T2 needs `failureReason`, `problemOf` and the texts of T1, in the same folders.

### T1. Email the founder when a boleta or factura fails

**Scope:** migration `add_tax_submission_alerts`; `failureReason` in the domain, send, check and rows; `problemOf`; the job with its repository, email, texts and wiring; the sender as a `Result`; variables in `compose.yaml` and `.env.example`; README and `docs/email-module.md` for the worker's variables.
**Out of scope:** the commands, `lastCheckedAt`, the reader token, the given-up check, and `compose.prod.yaml`.
**Acceptance criteria:**
1. Factpro refuses B001-124: one email with company, order #1042, number, reason and time, without Factpro's text, amounts or buyer data.
2. SUNAT rejects F001-37 two hours after it was issued: one email with «La rechazó SUNAT después de emitida».
3. A send gets no answer: one email. Twelve more inconclusive checks and the final success send none.
4. A normal send creates no alert row.
5. A «Sin confirmar» document rejected by a later check: a second email.
6. An issued boleta reaches 3 days without confirmation: one email.
7. The last retry fails because the access was refused: one email with that reason; the seller still sees «· enviando a SUNAT».
8. With `NODE_ENV=production` and without the email variables the worker logs one error, starts, and sends and checks documents.
9. Problems that existed before the migration send nothing.
10. A stored row that cannot be read is logged, and the company's other problems still send their email.

**Tests:** the task 1 titles of section 14.
**Files:** modifies and creates the task 1 rows of section 12, `prisma/schema.prisma`, `infrastructure/compose-env.test.ts`, `infrastructure/sale-document-db.integration.ts`; patterns to follow: `application/run-due-tax-submission-checks.ts` (job), `features/users/infrastructure/emails/activation-email.tsx` (email).
**Review:** own — job and idempotency, RLS and a `SECURITY DEFINER` function, migration over existing rows, external email.
**Depends on:** nothing.
**Implementation notes:** read the company name and the order numbers only when the company has pending alerts to send, with one `findOrderNumbers` call for all of them; insert a company's unrecorded alerts in one statement; read submissions with `joinedColumns`, never the document snapshot.

### T2. List and check failed documents from the server

**Scope:** migration `add_tax_document_queries`; `listTaxDocumentProblems` and `checkTaxDocument` with their repository, commands, texts and `package.json` scripts; the reader token moved to `src/shared`; the given-up fix in `checkTaxSubmission`; documentation: [Electronic invoicing](../electronic-invoicing.md) (alerts, commands, assumptions A-v2-2 and A1 corrected, known limits), `docs/event-bus.md` if it lists the job, and both drafts promoted and deleted.
**Out of scope:** a table of who ran the commands, any change to the alerts or to what a check does with the other states.
**Acceptance criteria:**
1. The list shows a rejected document with Factpro's text and the fields of the email, latest first, across companies.
2. `tax-documents:check` on a document with «Comprobaciones detenidas» finds it accepted, prints «Boleta B001-124: emitida.» and it leaves the list.
3. On an «Envío detenido» document it prints «Yoyos ya no envía este documento. Resuélvelo en Factpro.»; `nextCheckAt` stays null, nothing is sent then or later, and it stays listed.
4. A rejection from 40 days ago is listed only with an earlier `--since`.
5. Without a valid token no document is printed.
6. A database failure prints «No se pudo leer la lista. Inténtalo de nuevo.» and exits with 1.
7. `--problem rejected` lists only rejected documents. Without results it prints «Ninguna con estos filtros.», and without filters «No hay boletas ni facturas con problemas.»
8. Factpro does not have a «Sin confirmar» document: more than 10 minutes after the send it prints «Factpro no tiene la boleta B001-124. Yoyos la enviará de nuevo con el mismo número.»; before that, «Sigue igual: Factpro no dio una respuesta definitiva.»
9. `trace:read`, `cases:report` and `verdicts:report` work as before with the moved helper.

**Tests:** the task 2 titles of section 14.
**Files:** modifies and creates the task 2 rows of section 12, `prisma/schema.prisma`, `package.json`, the `trace-*`, `cases-*` and `verdicts-*` files of `features/orders/` that import the helper; pattern to follow: `features/orders/presentation/cases-command.ts`.
**Review:** own — reads across companies, token access, and a check that must never send.
**Depends on:** T1.
**Implementation notes:** in the list, apply the problem and `rejectedAt` limits in the SQL of each company, make one `findOrderNumbers` call per company, and never read the document snapshot; `findSubmissionByNumber` filters by `companyId`, `series` and `number` so it uses `SaleDocument_companyId_series_number_key`.

### Final verification

The founder sets the worker's variables, a real alert arrives, and both commands run in the production container. The results go in the pull request description.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

1. Where is it recorded who ran a command?
   - **Answer:** only in the log line, like `cases:report`. The line goes to the operator's terminal and is not kept.
   - **Decided by:** the design reviewer (architecture review gate, round 1).
   - **Reason:** there is one founder and one reader, so a table would record that person's own queries. The personal token already prevents an anonymous read. A table can be added when a second person gets a token.
   - **Discarded:** a small insert-only table, `TaxDocumentAccess`. It would keep a lasting record, since the list prints Factpro's text, which may quote a buyer's RUC or name, but it adds a model, an exception in the database role and a failure path of its own.
2. What does `tax-documents:check` print when Factpro does not have a «Sin confirmar» document?
   - **Answer:** «Factpro no tiene la boleta B001-124. Yoyos la enviará de nuevo con el mismo número.» Within the 10-minute grace period nothing is queued, so it prints «Sigue igual: Factpro no dio una respuesta definitiva.»
   - **Decided by:** the design reviewer (architecture review gate, round 1).
   - **Reason:** the check already queues the document again with the same number, as **Comprobar ahora** does, and «Sigue igual…» would be false once it is queued.
   - **Discarded:** leaving the document as it is and printing «Sigue igual…». The scheduled check would queue it again anyway, and the command would need its own variant of the check.
