# AI evals

Evals measure how well orders from chat messages end right (order and seller notice) with the real models
(docs/message-to-order.md, docs/image-product-search.md). They use
[vitest-evals](https://github.com/getsentry/vitest-evals) on top of Vitest and run fully local: each run writes one JSON report
to `apps/core/eval-results/` (gitignored) and nothing is sent to an eval service.

## Run

```sh
EVAL_MODELS=fake pnpm --dir apps/core eval         # the whole harness at zero cost: scripted stage answers, no key, no database
EVAL_MODELS=fake EVAL_READER=legacy pnpm --dir apps/core eval   # the same, scripted as the legacy baseline (see EVAL_READER)
pnpm --dir apps/core eval                          # prints the estimate of the run and stops; no model is called
EVAL_PAID=1 pnpm --dir apps/core eval              # every suite, with the real models (paid)
EVAL_PAID=1 pnpm --dir apps/core eval evals/interpretation.eval.ts
EVAL_PAID=1 EVAL_MAX_CASES=10 pnpm --dir apps/core eval   # a cheap debug run spread over every pass
pnpm --dir apps/core eval:compare eval-results/<previous>.json eval-results/<new>.json
```

A run that can call a model is paid. Without `EVAL_PAID=1` (read from the shell, never from `.env`) `pnpm eval` prints the estimate
(messages × runs × the reference cost of a message, plus the judged cases) and exits with 1. Each paid step of the staged reader's
evaluation needs the founder's approval of that printed estimate first; a re-run beyond what was approved needs a new approval.
`EVAL_MODELS=fake` is free: every stage answers what the case expects, so it proves the plumbing (runs, scoring, metrics, report), not the models.

`pnpm eval` runs `scripts/run-evals.sh`: with both keys it starts the `db_test` database, migrates it like the integration
tests and points `DATABASE_URL` at it (`CORE_TEST_PORT` picks the port). Without a key the model suites skip with a message
and only `smoke.eval.ts` runs. It refuses to run when `CI` is set, and it is not part of `test:unit`, integration or e2e.
`VITEST_EVALS_REPORT_LEVEL=info` adds tool calls and timings per case; `pnpm exec vitest-evals serve` browses runs locally.

## Settings (`apps/core/.env`, see `.env.example`)

| Variable | Use |
| --- | --- |
| `OPENAI_API_KEY` | The system under test (the message reading and the vision chooser) and the judge model (judge, error classifier and, offline, paraphrase generator). Passed explicitly to the client; never logged. Plus the `AI_*`, `PRODUCT_MATCH*`, `TEXT_MATCH_*` and `*_MIN_CONFIDENCE` settings the app reads. |
| `EVAL_JUDGE_MODEL` | OpenAI model of the judge, classifier and paraphrase generator, default `gpt-6`: stronger than the reader stages' `gpt-6-luna`, so the judge does not grade the model it judges. Its price is in `lib/model-meter.ts` and must be verified. |
| `EVAL_MAX_CASES` | Hard cap of cases per run, taken round-robin over the passes; unset runs all. |
| `EVAL_CASES` | Comma-separated case ids; a base id also selects its paraphrases. |
| `EVAL_REPEATS` | Times the whole selected set runs (1–5, default 3). Every run is scored; the report gives mean, min and max per metric, and flips are read from the runs. |
| `EVAL_READER` | `staged` (default) runs the production `applyChatMessage` over the three stages and scores each stage from the reading trace it builds (`lib/staged-answer.ts`); the shadow is off. `legacy` is the E1 baseline: the single-call reader is read apart, **read-only**, because it can no longer apply a message, on the text messages of `interpretation` and `end-to-end` (conversations and photo messages are left out). It states the intent, the cost of its call and its time only, so the field, product, decision and urgent metrics read «not measured». T17 removes `legacy`. |
| `EVAL_MODELS` | `fake` runs the harness with scripted stage answers taken from the case expectations: zero model calls, no key, no database. Default `real`. |
| `EVAL_PAID` | `1` allows a run that calls models; without it `pnpm eval` prints the estimate and stops. Set it in the shell. |
| `EVAL_SEED_BANK` | `1` runs the seed bank (`cases/seed-bank.ts`) instead of every case; with `EVAL_PRIVATE_DIR`, the private cases listed in the folder's `seed-bank.json` (`{ "ids": [...] }`). |
| `EVAL_VERDICTS_FROM` | Path of the JSON output of `verdicts:report` (`lib/verdicts.ts`): the report embeds its label counts, weak labels apart. The file is exactly `{ rows: [{ decision, doubtKind, verdict, strength, count }], unverdicted }` and nothing else (`verdictFileSchema`); a bad file stops the run before any model call. |
| `EVAL_PRIVATE_DIR` | Absolute path of a folder outside the repository with a private `catalog.json` and `cases.json` (see «Private files format»). Set it in the shell. |
| `EVAL_SKIP_PARAPHRASES` | `1` runs base cases only. |
| `EVAL_SPLIT` | `dev`, `test` or `all` (default): the split of the cases to run (see «Dev and test splits»). |
| `EVAL_IMAGES_DIR` | Photo folder with its `manifest.json`, relative to `apps/core` (default `evals/fixtures/images`). |
| `EVAL_LOCAL_IMAGES_DIR` | Local, gitignored folder of real captures with its own manifest, merged at run time (default `evals/fixtures/images-local`). Never commit real captures. |

The local image embedder needs its model files: `pnpm --dir apps/core models:fetch`.

## Cost

Every model eval calls OpenAI and, for judged cases and the failure grouping, the judge model; all of it is billed to the one `OPENAI_API_KEY` account.
The run summary prints the number of model calls by the system and to the judge model, tokens and an estimated cost per model. Prices
are constants in `lib/model-meter.ts` with the date they were checked; a model without a price is reported as unknown, never
as free. Run evals on purpose, never in a loop.

## What runs and what is faked

All data is synthetic: a Peruvian fashion catalog (`fixtures/catalog.ts`: polos, gorras, poleras, near-duplicate names, two
products without photos, PEN prices, Talla/Color variants), Peruvian-Spanish chat texts in the cases, and generated phone-style
photos listed in `fixtures/images/manifest.json` (fields and sources in `fixtures/images/README.md`), plus any real captures in the
gitignored `fixtures/images-local/`. Each suite seeds that catalog
into the test database; the photo suites also index its catalog photos with the real embedder. Without a manifest the image
suite skips with a message and the end-to-end suite runs only its text cases.

| Suite | Pass | Production path |
| --- | --- | --- |
| `interpretation.eval.ts` | Interpretation and arguments (criteria 1, 4) | `applyChatMessage` with the staged reader (intent, extraction and resolution; the shadow is off), candidate search, checks and order transaction. The photo's identification is given by the case (visual match 0.95 or «not a product») so only the reading is measured. |
| `identification-image.eval.ts` | Non-product photos and visual identification (criteria 2, 5) | `identifyProductsInImage`: real QR reader, local embedding search and vision chooser. |
| `end-to-end.eval.ts` | The whole message | `applyChatMessage` with the real photo cascade, staged reader and order transaction. |
| `conversation.eval.ts` | Conversations | One chat with 2 to 4 messages applied in order, with events between them, on a simulated clock. |

Faked: image storage (fixture files instead of R2). Nothing publishes events, so no notice reaches WhatsApp or push. An open
order is seeded by sending photos through `applyChatMessage`, each with a fixed visual match of its product and only the wanted variant
on sale (deterministic, no model call). A case or conversation may
also start with chat pendings (saved through the real repository) and with the order closed (paid in full, as `confirm_payment`);
a seeded line of an inactive product or variant is seeded while active, then deactivated. `evals/lib/production-seeding.integration.test.ts`
seeds each start and checks what the reader would see, with no model call (`sh scripts/run-tests.sh integration evals`). Retryable failures are
retried up to three attempts, like the queue would.

## Cases

`cases/*.ts` are TypeScript tables validated with Zod (`cases/schema.ts`) when loaded. Image cases are not written by hand: each
manifest photo outside `catalog/` and `understanding/` is one case, expected to be found (`match`), not
identified (`no_match`) or not a product (`not_product`), with its `scenario` as kind. `catalog/` photos are what the seller
uploads: they are indexed and never used as queries, since they would match their own embedding; the first photo of each answer and the first worn photo are tagged `consistency`. End-to-end cases pick
their photo from the manifest by product, folder and a hint (`photo({ folder: "customer", productKey: "polo-basico", hint: "worn" })`)
and are left out when no photo matches. A case has an id, pass, criterion
(1 reading, 2 non-product photos, 4 arguments, 5 visual identification), kind, tags, the
input (text, or photo plus caption, and the open order) and one or more acceptable expectations. Tags: `consistency` and `pinned-miss` (run
a case of the same tag in each of the `EVAL_REPEATS` runs; the report lists cases whose result flipped), `injection` (prompt injection attempts), `paraphrase`, and
`known-limitation` (beyond the documented design, such as a synonym that shares no letters with the product name: reported apart
and left out of every score).

To add a case, append it to the table of its pass and run `pnpm --dir apps/core test:unit` (the case tables are parsed there).
State only what must happen: an omitted `order` means the open order stays as it was; an omitted `outcomes` or `notice` leaves
that field unscored (conversation steps always state the notice; `null` means silent). Mark a case `ambiguous` with the reason when a reasonable reader could accept another answer.

`cases/paraphrases.ts` holds Peruvian-chat rewrites of the message cases, generated once by
`pnpm exec tsx evals/scripts/generate-paraphrases.ts` with the judge model, reviewed by hand and committed. Evals never regenerate them,
so runs stay comparable. Conversations are not paraphrased. Prompt injection cases are not paraphrased.

### Photo understanding cases

`cases/photo-understanding.ts` (tag `photo-understanding`) checks that a chat photo is understood before its text. Its cases run
in a second synthetic company, `variants` (`variantsCatalog` in `fixtures/catalog.ts`), which sells models both as one product
with options and as one product per value; the committed catalog cannot hold both without changing the existing cases. Their photos
are the buyer photos of `fixtures/images/understanding/`, drawn locally with its catalog photos by
`pnpm exec tsx evals/scripts/draw-understanding-fixtures.ts` (no model call); they are never image cases. Run them alone with
`EVAL_CASES`. Like every paid run, they need the founder's approval of the printed estimate.

## Dev and test splits

Every case belongs to the `dev` or the frozen `test` split (`cases/split.ts`): a stable SHA-256 hash of its base id puts about 30%
of the base cases in `test`, and a paraphrase follows its base case. Adding or removing a case never moves another one. Tune
prompts and rules on `EVAL_SPLIT=dev` (with `EVAL_CASES` and tags for subsets) and read `test` only after tuning, case by case
never while tuning. A full run (`all`) is read per split with `EVAL_SPLIT=dev pnpm exec tsx evals/scripts/rebuild-report.ts
eval-results/<run>.json`, which writes `<run>.dev.json` and leaves the run as it is (the classifier's cost stays in the run).
`cases/holdout-v1.ts` is the first holdout, used once to judge T16: it is now an ordinary table, split like the others; its
`probe` rows target risks beyond the design and are reported under `tag:probe`.

## Pinned misses

`cases/pinned-misses.ts` lists the 26 suite misses of the Todoist task (17 in dev, 9 in test) and `casesOf` tags them `pinned-miss`
(paraphrases by their own id). `txt-gorra-two-candidates` and `txt-polera-two-candidates` are **not applicable**: they were text-identification
cases of the text pass, which no longer exists, so they have no message, order or notice and carry no case. Cases relabeled from the
rules sheet cite their rule in the `ambiguous` note or in a comment above the case.

## Conversation cases

A conversation case is `{ id, pass: "conversation", kind, tags, steps }` with 2 to 4 message steps and any number of event steps.
A message step is `{ input, expected, expectsRepeatNotice? }`: `input` is a text, or a photo identified by the case (`shows`) plus
a caption, with no seeded order, because the earlier messages of the conversation are the order: they are applied for real and each
message is scored against the order they left. `expected` is `{ notice, order?, outcomes? }`; `notice` is the kind of the one notice
the message sends (`chooseSellerNotice(outcomes)?.kind`) or `null` when the message must be silent. It may also be a list
of them, as in a message case, when several results are right: the step passes when it matches any. `expectsRepeatNotice: true`
marks a step the rules sheet expects to repeat the notice of an earlier step for the same product.

`cases/conversations.ts` is written from the rules sheet by someone who does not tune. Its `kind` is the family: `photo-then-size`,
`text-then-size`, `partial-completion`, `replacement`, `decline`, `two-pendings`, `doubtful-then-choice`, `caption-completes-pending`,
`caption-repeat-notice`, `pending-after-payment`, `orderless-pending-after-payment`, `ready-with-pending`, `pending-expiry` and
`product-unavailable`; each required family has a conversation in dev and one in test (`cases/conversations.test.ts`).

Event steps act on the chat's latest order through the production use cases, at the conversation's simulated time:
`advance_days` (moves the clock; nothing else happens), `cancel_order`, `report_payment`, `confirm_payment`, `void_payment` and
`deactivate_product` (deactivates every variant of a catalog product, photos or no attributes included).

- `report_payment` is the buyer's flow. A report requires a confirmed checkout, so it saves the buyer's data and confirms the checkout
  first. A confirmed checkout closes the order for messages for good, so use it for cases where the order must stay closed.
- `confirm_payment` confirms the payment the last `report_payment` made. With no report it registers a payment the seller received by
  hand, which needs no checkout. `confirm_payment` with `partial: true` registers half the order total: the order is not paid and no
  stock is deducted, which is what lets a later `void_payment` **reopen the order** for messages (product criterion 41: a message,
  `confirm_payment` partial, `void_payment`, `advance_days`, a message). A full payment, or any stock deduction, closes it for good.
- `void_payment` voids the confirmed payment. After a `report_payment` alone it confirms that payment first, at the same instant,
  then voids it (a reported payment cannot be voided directly).

Every step happens a minute after the previous one, so messages keep their order. Nothing publishes events, so a cancellation does
not restore stock. A conversation's split is the hash of its id. Each message leaves one record, `<conversation id>#<number>`, with the conversation id.

A conversation **stops at its first step that throws** (an event that cannot act, such as `report_payment` or `confirm_payment` with no order
because the earlier message left none, or a failure of the harness). The messages already applied stay; the ones never sent are recorded as
failed with the error that stopped it, so a broken run cannot look like fewer messages. A failed event is kept as a record of its own,
`<conversation id>#event<number>` (the number counts the conversation's event steps, `advance_days` included), failed, with the error message and
`event: { name, after }` (`after` is how many messages came before it); it is no message, so the message scores, gate lines, cost and latency leave it out.

**Own and carried failures.** A failed step of a conversation (a message record, or a failed event record) is **carried** when an earlier step of
the same conversation in the same run (`repeat`) already failed; otherwise it is **own**. «Earlier» is the message number `step`, with an event
record placed after the `after` messages that came before it. The rule reads only the stored records (`conversationId`, `step` or `event.after`,
`repeat`, `passed`), so a saved run can be read the same way (`stepFailuresOf` in `lib/conversation.ts`). For example, a first message that fails
and an event that then cannot act: the message is own, the event and every later message are carried.

## Scoring

Notice kind, outcomes (as a multiset), product, variant, quantity and mentioned price are exact matches; every message also checks
that unit prices are the catalog prices. A case passes when it matches one acceptable expectation. A doubt is always a notice, so no
outcome stands in for `no_intent` when the reader is unsure. The judge model judges only message cases with several acceptable expectations or marked `ambiguous`, with a `{pass, score,
reason}` verdict; for an `ambiguous` case the judge's pass also counts. Price integrity can never be overruled by the judge.
Besides pass or fail, each message is counted for the acceptance gate of the product draft:

- **Ignored action**: something the buyer asked for (a change, «listo» or a pending) that produced neither its effect nor any notice
  for the message, counted per action. A removal applied with «listo» lost and no notice is one. With outcomes stated, each asked
  outcome the message lacks counts; without, each expected order line the order lacks, and an expected notice that never came.
- **Wrong visible field**: a diagnostic of the order being wrong with no notice, whether or not the line carries a «Con duda» mark; it is not the founder's gate (see `silentWrongChanges` below).
- **Extra notice**: a notice on a message expected silent (`notice: null`); the gate is its share of the silent messages.
- **Two notices for one product**: in a conversation, the same product named by the notices of two messages, unless the later one has
  `expectsRepeatNotice`.

## Report

`eval-results/<run>.json` holds `report` and every case `record` (input, expected, actual, fields, judge verdict, the visual-search
certainties with their gate, the counts above, latency, retries, model calls with cached and reasoning tokens). The report has:

- **The gate**, over the first run of each scored message, whole and per family (`kind`): right count and percentage, ignored actions,
  conversations with two notices for one product, wrong silent changes, extra notices as a share of the messages expected silent.
  The sections of the first run are this gate; the later runs feed the metrics section (mean, min and max per metric); cases whose runs gave another result are listed as flips apart;
- the cost per scored message against the US$0.003 cap per message (reader plus photo stages; founder, 2026-11-01) with input, cached, output and reasoning
  tokens, the p95 latency per message, and the model calls per message kind (text, photo, photo with caption) against what the
  design allows (the reader and the vision chooser are not told apart);
- a `pinned-miss` section: for each case tagged `pinned-miss`, the ignored actions of each repetition;
- accuracy overall and per pass, criterion, kind, tag and scored field, all over the first run; known limitations listed apart;
- **Conversation steps** (`conversationSteps`, and the «Conversation steps failed over N runs» line of the gate summary): over all runs, the failed
  steps split into own and carried (see Conversation cases), with counts, counts per run, and the ids of each kind (`own.ids`, `carried.ids`; the full
  summary prints them, the aggregate lines of a private run do not). Known limitations are left out. A conversation scores the same either way:
  carried failures stay failed messages in the gate and the metrics; the split tells which failures are the step's own;
- **End to end = overall accuracy over every run** (`overallRuns`, and the «End to end, overall accuracy of every message» line of the gate summary): the audited «punta a punta» figure is
  `overall.accuracy`, the share of right messages over all scored messages of every pass. `overall` and `byPass` count the first run only (the first run alone is not the end to end);
  `overallRuns` gives the **mean over all `EVAL_REPEATS` runs with its range** (min and max of the runs' rates), and the same **without carried failures (cascades)**: a failed message that the own/carried rule
  classifies as carried leaves the base, numerator and denominator (see «Audit views»). Quote the mean and range, never the first run.
- **The `end_to_end` pass alone** (`endToEnd`, and the «End to end pass (end_to_end cases only)» line): the pass rate of the `end_to_end` cases as the mean and range over all runs, whole and split into photo and text
  messages. It is not the overall accuracy: it is kept as a separate, labelled figure. `byPass.end_to_end` stays the first run's tally.
- **Audit views** (`audit`, `lib/audit.ts`; printed after the end-to-end lines, aggregate numbers only, each as mean and range over all runs). They are variants of measurements
  next to the gate's own and never replace it:
  - **False urgent share** in four readings: as is; without the three impossible labels (`impossibleLabelCaseIds` in `lib/audit.ts`: `h5-100`, `h5-103` and `h5-104`: labels whose stated
    decision cannot follow from their own notice under `decisionFromEvidence`, so no reader can match them; the constant only feeds this view, the cases are never edited); without the carried failures
    (the cascades); and without both. An excluded message is not counted as a false urgent and stays among the decided messages (**denominator unchanged**, which is not the usual «without X» that removes X from the base), so the four shares have the same base; the printed row labels say so.
  - **Without carried failures (cascades)**: a record is dropped when the own/carried rule above (`stepFailuresOf`) classifies it as a carried failure, and only for a measure
    it counts in. A carried record that did not fail on that measure (a message that is not a false urgent, or that made no silent wrong change) stays as it is. The rule reads a failed
    event too, because an event that cannot act makes the later messages carried. For the accuracy over all messages (below) a dropped record is a failed message, so it leaves the base.
  - **Silent wrong changes** per run, as is and without the cascades.
  - **`ready_with_pendings` what-if**: false urgent share and urgent recall if «listo» with pendings counted as urgent (see «How the stages are scored»).
  - **Stage fields** between and strict (see «How the stages are scored»).
- calibration of the visual search at its production gate (`visual`, `visual_none`, `shows_product`), graded by the model's own pick
  (`lib/picks.ts`). Reading a message has no certainty gate, so there is nothing else to calibrate;
- prompt injection outcomes, judge rescues and disagreements;
- p50/p95 latency of the scored model step only (no chat creation or retried attempts; retries are counted apart), model calls,
  tokens and estimated cost per model and role;
- The judge model's grouping of the failed cases by cause, from the records: hypotheses, not verified causes.

`pnpm --dir apps/core eval:report eval-results/<run>.json [...]` rebuilds a saved run's report from its records with no model call: it makes
the **same full recomputation as `eval:rescore`** (`rebuildSavedRun` in `lib/rescore.ts`; the facts of every message under the current rules, then the report, the visual calibration
regraded and the current `known-limitation` tags applied), so both commands give the same numbers on the same file. The error groups and cost are kept. The first rebuild keeps the
original file as `<run>.orig.json` and **rewrites the file in place**, so never run it on a private run: run it on a copy, or use `eval:rescore`.

### Rescoring a saved run

`pnpm --dir apps/core eval:rescore <run.json> [--out <path>]` scores a saved run again with the current code and prints what moved. It makes no model
call and needs no database, network or API key: it runs with a clean environment (`env -i PATH="$PATH" HOME="$HOME" pnpm ...`). Unlike `eval:report`
it **never writes the input**: the rescored file (report and records, the same format) goes to `--out`, by default `eval-results/<run>.rescored.json`
(git-ignored); relative paths (the run and `--out`) resolve from `apps/core`, where `pnpm --dir apps/core` runs the script, so absolute paths are safer; it refuses an `--out` that is the input. **A private run needs `--out`**: when the input's real path (symlinks followed) is outside the repository or under `EVAL_PRIVATE_DIR`, the command stops with a message
instead of writing by default into `eval-results/`, and it writes into a private folder only when `--out` says so. The rescored file holds the
run's case inputs like the input does, so keep it where the input would be kept. The table printed holds aggregate numbers only, never a case id or an input.

From the stored expectations, reading trace (`reading`), actual result and earlier order (`previousOrder`) it computes again, for every message
(`lib/rescore.ts`): the intent, the fields, the expected and the actual decision (one criterion for both, `decisionFromEvidence`), the request, the marks,
the changed lines and the silent ones, the order fields, ignored actions and notices. Then the whole report: the metrics with their range over the
runs, the end-to-end (overall accuracy) mean and range with and without cascades, the own and the carried conversation failures. Event records (`<conversation>#event<n>`) and records with no
facts are left alone.

What it cannot compute stays as stored, and the output counts it («Kept as stored»):
- A run saved before the trace was kept (no record has a `reading`) keeps all the actual-side facts. In a run that has readings, a message with none is one
  that read nothing (skipped), and its outcomes give the facts.
- The change rows are not stored: they are rebuilt from the order before and after the message. When the rebuilt rows do not number the lines the record
  counted (an event between two messages changed the order), or only some of them were marked, the stored changed lines stay. The earlier order does not
  store the prices the buyer mentioned, so an earlier price is unknown: a line (a variant change's removed line included) keeps the price it ends with unless the message
  states one, a price-only change the data cannot place keeps the stored lines too, and so does a message that states a price and changes more than one priced line.
- Legacy baseline records (`EVAL_READER=legacy`) state an intent and no decision by design: they are counted apart, not as missing data.
- The product the reader chose (`resolution`) cannot be named again, because the catalog ids are not stored; the timings and costs are those of the run.

The table has one row per audited metric: «before» is the report stored in the file, «after» the recomputation. «Before» shows what
the stored report says where it has the metric: the end-to-end of a report older than the range is its first run only and is labelled so. Where it has no value
(the end-to-end range, the own and carried conversation failures) the cell says «n/a in stored report» and adds a recount from the stored records with their stored scores.
The «stage fields, strict» and «messages with a between» rows are the audit lines above. The «final order variant / quantity» rows are the order-level fields as mean and range over all runs, counted from the records (the before with its stored scores, noted
under the table), apart from the stage `fields accuracy` row, which scores the fields the reader extracted and resolved against the case. The stage fields cover only the cases
that state fields (only 20 cases do): widening that coverage needs more labels, which this harness does not write, so it is **out of scope** here and the figure is read with that base in mind.
The rows after the stage rows are the other audited ones: false urgent in its four readings and the `ready_with_pendings` what-if, silent wrong changes with and without cascades, ignored requests,
intent, resolution (the product), the cost per message (mean of the stored stage costs, which a rescore keeps), the end to end as the overall accuracy (mean and range, with and without cascades) and the
`end_to_end` pass alone. The «before» of a row the stored report does not hold is a recount from the stored records with their stored scores, and says so.

## Private runs

With `EVAL_PRIVATE_DIR` set, only the private cases of each pass run, against a second eval company seeded with the private catalog
(its ids are separate from the committed company's). Its catalog counts as searchable once it has active products. Records, the
judge's and the classifier's output and the report go under `<dir>/runs/` and nowhere else. The test names are «case N», the
vitest-evals report carries scores only, and stdout prints the aggregate gate lines (whole run and per family), cost and latency:
no case id, case text, product or judge reason. Photo cases and photo files are not available in a private run.

## Private files format

This section is the only part of the README meant for whoever writes private files. It lists field names, types and allowed
values; the files are validated with the same schemas as the committed tables.

`catalog.json` is an object with one field, `products`: a non-empty list of products. A product has
`key` (string of lowercase letters, digits and hyphens, unique in the file), `name` (non-empty string), `active` (boolean, default
true) and `variants` (non-empty list). A variant has `attributes` (an object whose names and values are strings; it may be empty),
`price` (positive number, in soles) and `active` (boolean, default true). Inactive products and variants exist but cannot be sold.

`cases.json` is a list of cases with unique `id`s (lowercase letters, digits and hyphens). Every case has `id`, `pass`, `kind`
(non-empty string naming the family the gate reports) and `tags` (list of strings, default empty). `pass` is `interpretation`,
`end_to_end` or `conversation`.

- A message case (`interpretation`, `end_to_end`) has `criterion` (integer 1 to 5), `input` and `expected` (a non-empty list of
  acceptable expectations), and optionally `ambiguous` (a string). `input` has either `text` or `photo`, plus `caption` only with a
  photo, and the chat's starting state before the message, all optional: `earlier` (up to 12 messages the chat already had, oldest first, each
  `{ from: "buyer" | "seller", text }`: context for the reader, never applied), `order` (the open order: a list of order lines, default
  empty), `pendings` (a list of pendings, default empty), `orderState` (`"closed"`, `"sent"` or `"pickup"`) and `earlierOrder`. A `photo` is `{ shows }` with a product
  `key` of the catalog or `not_product`.
- A conversation has `steps`: a list with 2 to 4 message steps and any number of event steps. Next to `steps` it may have the same
  starting state, applied before the first step: `earlier`, `order`, `pendings`, `orderState` and `earlierOrder` (same fields and values as in a message
  case's `input`). A message step has `input` (as above, with no `earlier`, `order`, `pendings`, `orderState` or `earlierOrder`), `expected` and optionally
  `expectsRepeatNotice` (only `true`). An event step has `event`, one of `advance_days` (with
  `days`, integer 1 to 60), `cancel_order`, `report_payment`, `confirm_payment` (optionally with `partial`, only `true`), `void_payment` and `deactivate_product` (with
  `product`, a product `key`).
- An order line has `product` (a product `key`), `variant` (an attributes object that matches exactly one variant of that product, in
  any attribute order; `{}` for a product whose variant has no attributes), and `quantity` (integer 1 to 99). A seeded order line
  may name an inactive product or variant of `catalog.json`: the line is seeded as if it were active and then the product or variant
  is inactive again, so the chat starts with an order holding an item that is no longer sold. A catalog variant that is `active`
  but whose product is `active: false` counts as inactive too. An expected order line adds `mentionedPrice`: `null`, or `{ amount, units }` (positive number, integer of at least 1).
- A pending (an item of `pendings`, at most 10) is one of two shapes, with no other field. A product pending is `{ product, known,
  quantity }`: a product the buyer named without its full variant; `product` is a product `key`, `known` an attributes object with
  the values the buyer already gave (default `{}`; every name and value must belong to one variant of the product, and that variant
  must have at least one attribute that `known` leaves out, which is what is still missing) and `quantity` an integer 1 to 99
  (default 1). A doubtful pending is `{ candidates, known, quantity }`: `candidates` is a list of 2 to 4 different product `key`s the
  buyer's words could mean; `known` (default `{}`) holds only values that every candidate has (each pair must exist on every candidate, as the reader keeps only what all candidates offer); `quantity` as above.
  Pendings are seeded through the chat's pendings repository, attached to the seeded order when there is one (as if created while it
  was open) and not attached when there is none.
- `orderState` is `"closed"`, `"sent"` or `"pickup"` (absent means the order is open). It needs a non-empty `order`. The seeded order is then paid in
  full by hand, the same path as the `confirm_payment` event without a previous `report_payment`, so the chat's last order exists
  but is closed for messages (a pending attached to it ends as «order closed» at the next message). A cancelled order cannot be
  seeded as a start; use the `cancel_order` event after a first message. `"sent"` is a closed order the seller marked as sent, and `"pickup"` a closed one the buyer picks up at the store. `earlierOrder` (a non-empty list of order lines) is seeded before `order`, paid and sent, so two orders wait for their delivery. After a closed start, an expected `order` that is absent means unchanged: the run compares with the chat's latest order, the closed one, when the message opens no new order.
- An expectation has `notice` (a seller notice kind or `null` for silent), and optionally `order` (the open order after the message;
  absent means unchanged) and `outcomes` (a list of outcome kinds, as a multiset). A message case needs `notice` or `outcomes`; a
  conversation step always has `notice`.
- Seller notice kinds: `not_identified`, `not_clear`, `variant_missing`, `variant_not_available`, `asked_variant_not_found`, `quantity_above_limit`, `unclear_item`, `unnamed_add`, `variant_only`, `image_with_request`, `no_open_order`, `failed`, `order_closed`, `several_problems`, `only_item_kept`, `ready`, `new_order`, `not_applied`, `product_not_available`, `variant_for_several_pendings`, `ready_with_pendings`, `payment_request`, `order_changed_after_link`, `reply_not_sent`, `lower_price`, `payment_reported`, `needs_answer`, `short_stock`, `without_stock`, `capture_to_review`, `capture_without_order`, `photo_unknown`, `order_after_capture`, `delivery_unclear`, `delivery_short_stock`, `voucher_unclear`, `shipment_unpaid`, `shipment_short_stock`.
- Outcome kinds: `added`, `removed`, `quantity_lowered`, `quantity_changed`, `variant_changed`, `mentioned_price_set`, `ready`, `only_item_kept`, `order_closed`, `no_intent`, `not_sales`, `variant_only`, `unnamed_add`, `image_with_request`, `no_open_order`, `not_identified`, `not_clear`, `variant_missing`, `variant_not_available`, `asked_variant_not_found`, `quantity_above_limit`, `unclear_item`, `new_order_after_closed`, `failed`, `pending_created`, `pending_updated`, `pending_completed`, `pending_split`, `pending_ended`, `reader_doubt`, `request_not_allowed`, `invalid_action`, `product_not_available`, `variant_for_several_pendings`, `ready_with_pendings`, `caption_not_applied`, `payment_requested`, `changed_after_link`, `questions`, `handed_over`, `seller_returned`, `not_handed_over`, `payment_captured`, `payment_repeated`, `capture_without_order`, `photo_unknown`, `order_after_capture`, `order_delivered`, `delivery_doubt`, `no_voucher`, `voucher_not_read`, `voucher_nothing`, `order_shipped`, `shipment_doubt`.

Every product named by a case must exist in `catalog.json`. A file inside the repository, or reached through a link into it, is refused.

## Metrics over the runs (staged reader)

The report's `runs` section scores each of the `EVAL_REPEATS` runs apart (`lib/metrics.ts`) and gives mean, min and max per metric:
intent, fields, resolution and decision accuracy (over the messages whose case states them), silent wrong changes (the founder's gate, judged per changed line: a message counts only when one of the lines it changed, a completed pending included, has no «Con duda» mark, own or inherited, no notice was sent, and that line differs from the expected order's line for its product and variant: missing, extra, or another quantity, variant or price. Differences in lines the message did not touch, such as a cascade from an earlier message, do not count for it; records from before the rows were scored use the message-wide reading), ignored requests (no change, mark, «Por resolver» point or notice; with the change rows read, a message that changed no line left no change, so a `pending_ended` decline with no trace decisions is counted, while on the expectation side `pending_ended` stays a change: a decline ends the pending as the buyer asked, and a case that expects an interruption states its `decision`),
urgent share with precision and recall, the false urgent share (messages that interrupted the seller without needing it, over the decided messages; the urgent gate is a false urgent share at or under 10 % with urgent recall at 100 %, while the total urgent share and precision are reported only, because the case sets expect about 30 % urgent messages), the «Pedido #N cambió» count apart, cost per message and per stage (photo stages included), and the p95
from the start of the reading to the decision without queue wait. `eval:compare` calls a metric better or worse only when the ranges of the two
runs do not overlap; otherwise it prints «not distinguishable». A case states its stages with `stages` (intent, fields, product) and `decision`;
the cases without them are relabelled by derivation from their notice and outcomes (`lib/stage-facts.ts`, see «How the stages are scored» below), a conversation that deactivates a product restores the catalog's status when it ends, each record keeps the masked output of every stage (`reading`), and `cases/stage-labels.ts` labels
the cases of the four seed-bank families. Records of the current (legacy) reader path carry no stage facts and feed only the gate flags until
the suites point at the staged pipeline.

### How the stages are scored

- **Expected requests.** A step states a request unless its outcomes are only `no_intent` or `questions`, or its only expectation is a silent decision (`decision: "silent"`, notice `null`, no outcomes, no order): that step asks nothing, so its intent is `no_intent` (unless it states `stages.intent`) and the reader leaving it alone is neither an ignored request nor a wrong intent.
- **One decision criterion.** The expected decision (`decisionOf`, when the case does not state `decision`) and the actual one (`lib/staged-answer.ts`) both go through `decisionFromEvidence(notice, outcomes, trace decisions)`, in this order: `urgent` when an urgent notice goes out or a problem outcome is present (with no notice stated, a pending's own «Por resolver» point beside a pending is the pending's); `notice` for an informative notice or a `ready` / `only_item_kept` outcome; `pending` when the message created, updated or split a pending; otherwise the change itself: `doubtful` when the trace marked it, `applied` when it changed the order, `silent` when not. A pending change whose trace decisions are only `doubtful` stays `doubtful` (with a real `pending` action beside it, it is `pending`). A completion of a pending (`added` + `pending_completed`) is a change, so `applied`, though its trace decision is `pending`. An urgent notice always makes the decision urgent: the urgent gate measures interruptions of the seller, so a pending that sends «not_clear» counts as urgent on both sides and a case that labels it `pending` with that notice cannot match (a label to read as inconsistent with production, not a reader error).
- **`ready_with_pendings` is not urgent in the gate; the report shows what-if.** The production reader lists «listo» with a pending left among its problems (`problemKinds` in `reader/decision.ts`; docs/message-to-order.md «Problems (all urgent)»), but counting it as urgent in the evals changes the definition of the founder's urgent gate, and the founder has not approved that. So it stays an informative notice, as before the unified criterion: `noticeOutcomes` holds it, `urgentNotices` and `urgentOutcomes` do not, and a case that expects «Pedido listo» and gets «Revisa el chat» is not a false urgent. The founder decides, with the what-if line of the report (`audit.readyWithPendings`): the false urgent share and the urgent recall as they would read if it counted as urgent, on the side of the label (unless the label states its own `decision`) and of the answer. A label that states `decision: "urgent"` for its «listo» with a pending left is, as the gate stands, an urgent the reader missed (decision `notice`) even when the message passes; in the what-if it is a hit.
- **Fields are compared as catalog values.** The answer's fields come from the resolution stage's normalised `values` of each request (Color=Negro, Talla=M for «negros», «eme»), plus `quantity` and `price` from the extraction; the buyer's words are used only for a request with no resolved values. An `add` with no quantity extracted counts as quantity 1, and a connector («en», «a», «de»…) is never taken as the name of an attribute. Names and values compare folding case and accents. A value word the resolution did not map to a catalog value, whether it listed it in `unmatched` or dropped it (the words of a variant the catalog lacks, such as «canalé», «drill», «algodón» or «rib negro» put as a variant value), stays in the answer as a field of its own: an extra field, so the comparison fails, unless the label states that very word (a case that expects «variant not available» for a size the catalog lacks). This holds when the resolution chose one product and when it left the request `between` several; a `between` that mapped no value does not fall back to the buyer's words (they would spell the label's value and pass), its words stay as said and fail. The words are the fallback only when there is no resolution for the request, or it chose no product (`none`). Fields are scored apart from the product choice: a `between` whose words the resolution all mapped and whose catalog values match the label passes the fields, while the resolution accuracy, which has its own metric, counts the product.
  **Why that is the main metric and what the strict one adds.** The CTO's audit of a holdout run counts the stage fields this way: every value word the resolution did not map is an error, and a `between` that mapped all its words is not. That is the rule above, and the reference of `fieldsAccuracy`. The reader's main failure, a truncated product name, ends as a `between`, which that rule does not lower, so the report prints two more lines apart: the messages with a `between` resolution (per run, of the messages whose case states fields) and the **strict** accuracy, where a message with a `between` never passes the fields (`fieldsBetween` in the facts; `audit.stageFields`). They change no other metric.
- **A changed line is wrong only in what the message changed.** Each change row says which fields of its line the message touched (`lib/changed-lines.ts` `touched`): a row with a line before and after touched the quantity or the mentioned price only if it differs; a line added by a variant change (the old variant removed, the new one added) carries the quantity and price of the line it replaced, so it touched them only if they differ. A quantity or price the message did not touch is not compared with the expected order, because it is an earlier message's error (an inherited quantity). A line missing from the expected order, or on another variant, is still wrong.

A private run (`EVAL_PRIVATE_DIR`) prints aggregate lines only and writes `<dir>/runs/<run>.summary.json` with the ids of the failed cases and
the type of each failure (`lib/private-run-summary.ts`); no input, product, judge reason or error text. The holdout ids of the seed bank live
only in the private folder's `seed-bank.json`.
