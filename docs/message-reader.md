# Message reader

The technical design of the staged reading behind [message-to-order](message-to-order.md): how a message becomes decided changes. The behavior (rules, decisions, notices) lives there; the seller's review, undo and link rules live in [order-review](order-review.md). This document holds the architecture, the contracts and the operational limits.

Code: `apps/core/src/features/orders/{domain,application,infrastructure}/reader/`. The reader stays in the `orders` feature because it owns outcomes, pendings and order transitions; `chats` exposes the context capability through `chats/composition.ts` (its `index.ts` is not extended) and `products` exposes the catalog search and photo identification.

## Pipeline

```text
message_created ─▶ apply-chat-message (ordered per chat, 85 s attempt deadline)
  ├─ context (code, bounded): open order, pendings, photo memory, last 12 messages / 48 h, last photo outcome, what recent photos showed
  ├─ photo search (QR codes; locate, crop, candidates, choose at 0.8); its summary goes to the trace
  ├─ tag vocabulary (code, 300 ms): what the shop sells; empty on failure
  ├─ intent stage (model port)      → requests | no_intent | not_sales | unsure, buyer language, address spans of unmasked messages
  ├─ extraction stage (model port)  → per request: target, values, quantity, price, change verb, each with its quote
  │    └─ confirming extraction starts together with it when an intent is high risk, or an add reaches an order that has lines, or the chat has pendings and an intent adds or answers one
  ├─ resolution stage (model port)  → per mention: catalog choice among searched candidates, catalog values
  ├─ checks (pure)                  → resolved actions with certainty signals; agreement (pure)
  └─ transaction: lock Contact → Order → ChatPendings → decide (pure) → apply → change rows, OrderMessage, outcome
─▶ after commit: trace and masked texts (best effort), chat_message_processed when a notice is due
```

On a photo the context, the image, the tag vocabulary and the recent photo products are loaded together, the search runs, and only then does the intent stage start: a caption cannot be read without knowing what the photo showed. The search result is a typed datum ([image-product-search](image-product-search.md#what-a-photo-showed)) that the stages read as text; `ReadingInput` has no image field, and only the search sees the image.

| Search result | Caption | What runs |
| --- | --- | --- |
| Doubt between products, or several products | Any | No stage; the seller chooses |
| Not found, and exactly one certain same-model product shows the values the caption contradicts | Readable | The three stages, with no shown product |
| Not found, store cannot recognize photos yet | Readable | Intent only |
| Not found, any other case | Any | No stage |
| Found | None or unreadable | The fixed answer |
| Found | Readable | The three stages |
| Not a product | Readable | Intent only |
| Not a product | None | No stage |

## Decisions

| Topic | Decision | Reason |
| --- | --- | --- |
| Stages | Context (code), intent, extraction and resolution (models), checks, certainty and decision (pure), trace. | Understanding is the model's, checking is code's; each model stage can be measured and replaced alone. |
| Stage ports | One application port per model stage, named by intention: `readIntent`, `extractRequests`, `chooseProducts`, each taking `reading: "primary" \| "confirming"`. No generic "LLM" port exists in application. | Application depends on what a stage means, not on a provider. |
| Stage configuration | Per stage and reading: provider (`openai` or `fake`), model and prompt version from env `READER_<STAGE>_PROVIDER`, `_MODEL`, `_PROMPT`; confirming readings use `READER_<STAGE>_CONFIRM_*` and take what they leave unset from the primary. Each stage keeps its versions in its own file. Reasoning effort and output limit belong to the prompt version. Startup fails on an unknown version, an unpriced model, or the fake provider in production. | Changing one stage's model touches no other stage and no policy. |
| Prompt versions | The defaults are the `v3` versions, which read an input that holds a photo result (of the message or of a context message). Any other input is read by the earlier version of the stage (`intent-v2`, itself giving way to `intent-v1`; `extraction-v2`; `resolution-v2`), with its instructions, schema and text unchanged. `intent-v2` adds what the shop sells and the answer `not_sales`; `extraction-v2` and `resolution-v2` add the store's tags. The choice is made by the input, not by a setting. A `READER_*_PROMPT` naming an earlier version also makes that stage read photo messages without their photo result. | Messages without a photo are read the same as before photos were understood. |
| Reply facts | With [automatic replies](automatic-replies.md#what-the-reader-tells) on, each intent version gets one appended block (`reply-facts-v1`, recorded as `intent-v3+reply-facts-v1`) with the same model call; its order instructions, input and schema do not change, and an invalid block never fails the reading. Sent replies join the context as outgoing messages. | The order is read the same, and the reply costs no extra call. |
| Default models | `gpt-6-luna` on every stage, reasoning effort `none`. Adjustable per stage. | Lowest cost that meets the targets; `none` is the lowest effort the model accepts. |
| Second opinion | A confirming reading is a configuration. Extraction has one by default (`extraction_confirm-v3`). `Agreement` is a pure function over the resolved actions of the primary and confirming chains; a stage without a confirming configuration reuses the primary result. A strong model on any stage is an env change plus a composition line, never a policy change. | Keeps the policy independent of how many opinions exist. |
| Confirming chain | Starts together with the primary extraction when an intent is remove, change quantity or change variant, or an add while the order has lines (the kinds that can reach high certainty with high risk, since an increase of an existing line is always high risk), or an add or a pending answer while the chat has pendings (a quantity on a pending is silent only while the confirming reading states the same pending, mode and quantity). It is kept only while some sure action needs it: a high-risk one, or one that states a quantity on a pending. It is aborted as soon as the checks show no action needs it; its partial cost is still recorded. | Pays for a second opinion only where the policy can use it. |
| Time budget | Each stage's signal combines the job signal with the stage timeout (`READER_STAGE_TIMEOUT_MS`, 10 s) capped by what is left of the reading budget (`READER_READING_BUDGET_MS`, 60 s, under the 85 s deadline). A stage does not start with less than 2 s left; it ends as `DEADLINE_EXCEEDED`, retried as usual. | A reading never outlives its attempt. |
| Product of a photo | Code, not a model, turns a reference or an asked value into a catalog product ([message-to-order](message-to-order.md#which-product-a-photo-and-its-text-ask-for)); the choice is pure, from catalog data, certainties and the buyer's words. | The description of an image must not choose a product. |
| Decision policy | A pure function of signals, risk and agreement, evaluated inside the transaction on the locked state. | The same inputs give the same decision without a model. |
| Justifying words | Every datum carries a quote; `verifyQuotes` (pure) checks it is a substring of the current message ignoring case and whitespace. Unverified data is dropped; only targets may come from context. A value is kept when its own words are found, even if its attribute words are not (they are a hint: it is kept with no attribute words and the request stays complete); a value whose every occurrence lies inside the quote of the request's price, quantity or the name of a `named` target is that datum's words and is dropped (span arithmetic). An intent whose quote is not found, and an intent no extracted request answers, become an urgent `reader_doubt` for that request, never a silent loss; two extracted requests with the same signature (kind, target, values, quantity, price) count once unless the message says those words as many times, and the removed one is `absorbed`, not lost (an action that folds a same-message request lists it in `CheckedAction.absorbed`); requests that extracted different things from the same words all stay. A target `named` by a quote counts as named only when the resolution chooses the line's or pending's product for that quote and says the words name it (`names`; a pronoun or demonstrative is `no`, also for `between`; no word comparison in code); otherwise it counts as taken from context. | Nothing the buyer did not say is applied, and nothing the buyer asked is lost silently. |

## Reception, factura and voucher

Behavior: [message-to-order](message-to-order.md#reception-the-buyer-has-the-order).

| Topic | Rule | Reason |
| --- | --- | --- |
| Blocks of the intent stage | `reception-v1` only in chats with an order that waits, `invoice-request-v1` only with automatic issue on. Each is appended to the intent version with the same call (`…+reception-v1`), leaving its order instructions and parser as they are; with neither, input and versions are exactly as before. An invalid block is `unsure` and never fails the reading | The order is read the same, and other chats cost nothing more |
| Second reading of a reception | A separate stage with its own instructions over the last messages and the current one, configured with `READER_RECEPTION_CONFIRM_*`, run only when the first says `received`. A different answer or a failed attempt is `unsure` | Marking cannot be undone |
| Applying a reception | Inside the message transaction, after the contact lock and **before** the target of the message is chosen: lock by id the orders that wait and those of the chat or customer delivered recently, decide (pure), deliver with `deliverOrder` | An order the buyer just confirmed is no longer open for what else the message asks |
| Applying a factura request | The orders that take it are locked by id right after the contact lock, before a number may be taken, and read again when written | An issue holds its order while it waits for the company row: no deadlock, and whoever wins is seen by the other |
| Voucher | Outgoing photo only, outside the reader's stages: `readImageBytes`, OCR, the courier's `VoucherReader` of the company's country, then one transaction (contact lock, candidate orders by id, decide, `shipOrder`). A unique index on courier and number settles the same voucher in two chats | No model; only the country folder knows a courier |
| Adding a courier's voucher | Write its `VoucherReader` (text → not a voucher, incomplete, or number, date and the document, name and agency of who collects) in `orders/infrastructure/countries/peru/`, add `{ courierCode, read }` to `peruVoucherReaders`, and add its cases from real vouchers with names and documents changed; the photos never enter Git. Decision, database and screens do not change | A reader is written from real vouchers, never from an assumed layout |
| Logs | `chat_reception_decided` and `chat_voucher_decided`: ids or order number, reading, result, reason, counts, time. Never the buyer's words, the voucher's text or number; the text read from a photo is not stored | — |

## Stage contracts

Each stage adapter is a prompt version, a JSON schema, a Zod parser and a `StructuredModel` (infrastructure only). Nothing unvalidated leaves the adapter. Two implementations exist: the OpenAI Responses adapter (strict `json_schema`, `store: false`, no inner retries, the caller's abort signal) and a scripted fake, refused in production. Each version has a pinned model-text file (instructions, schema, settings and token counts of reference inputs) checked by a unit test, so a prompt change is deliberate. Instructions come before the per-message input for prompt caching. Prompts never carry eval inputs.

A stage answer still invalid after one in-stage retry is `INVALID_AI_RESPONSE` (permanent, `failed`). Only an answer that is not JSON of the expected shape, or that has no usable entry, is invalid: the extraction and resolution parsers check each entry on its own, and a defective, repeated, missing or unknown entry leaves its request out of the extraction (the reading then answers for the intent with a doubt) or its mention to `none` (a count of distinct products that does not fit the kind, a repeated or missing result; a product repeated within one result counts once), never to a product the model may have meant. Only a choice outside the mention's candidates is retried and then `none`. Each result carries a `StageCall` (stage, reading, provider, model, prompt version, usage, cost, duration, attempts) that the trace stores; it never carries prompt text.

| Stage | Input | Output |
| --- | --- | --- |
| Intent | The current message, the context messages, the order lines, the pendings, the photo memory, what the photo of this message and those of the context showed, and what the shop sells: up to 12 category names of its tag vocabulary, most common first, without a category another listed one already names in its path (no line when the store has no tagged product) | `requests` (kind and quote each), `no_intent` (with reason), `not_sales` (possible only with earlier messages in the context and a line of what the shop sells: without either, `intent-v2` reads with the text and schema of `intent-v1`; read as `unsure` when the answer also lists requests, or when the model listed among the words of the message a product, a size or look, an order or a payment, or, with an order line or a pending product, a quantity or an unstated size; in that case code also looks for an amount in the text by itself) or `unsure`; the buyer language (`es`, `pt`); address spans of unmasked messages. `intent-v3` also answers `possiblePurchase` (the words could be about buying, price questions included, any doubt true), read only when no product answers a captioned photo |
| Extraction | The same input and the intents, and the store's tag vocabulary (refs `T1…`, valid for one reading, absent when the store has no tagged product) | Per request: the tags its words mean (refs outside the vocabulary are dropped, the request kept), target (`named`, `item`, `pending`, `photo_same_message`, `photo_just_sent`, `product` with a photo reference, `context`, `none`), values, quantity (`add`, `set`, `decrease`), price (amount, currency, basis), change verb |
| Resolution | The product mentions (a request that names its product by words) and the values-only mentions (a request that carries values for a product its target fixes: the pending, the order item or the photo; that product is its only candidate; for a photo also each value the caption asks that the shown product does not sell letter by letter, on that product and on the certain same-model one it could go to, and each request's values on the same-model products), with their candidate products (name, tag labels, sellable flag, attribute values; a product found only through tags is judged by the same signals as a name match; in `resolution-v2` the «may be» line marks `(named)` the candidates whose name matched words of the mention, and when exactly one is `(named)` the resolution chooses it instead of doubting between it and the tag-only ones) | Per mention: `chosen` (product, catalog values with quotes, and `unmatched` quotes for value words that fit no value of the product; `resolution-v3` adds to each the option of that product it is a value of, as the catalog writes it, or none when the product has no such option, and a name the product does not have is read as none, without a retry), `between` (2 to 4, with the values every candidate offers) or `none`. A mention whose target is a line or pending quoted by name (`fixed`) also answers `names` (`yes` when its words name the product, `no` when they only point at it); `no` keeps the product and values but never counts as naming, for `chosen` and `between`, and a missing `names` is `no`. A choice outside the candidates is retried once inside the stage, then the mention becomes `not_identified`. A value that is not in the catalog is never a reason to refuse the answer: it becomes unmatched. Checks use these mapped values on every path (completing a pending, changing a variant, a photo's caption, «otro igual»), compare the buyer's words letter by letter only when the resolution did not cover them (an unmatched word that the chosen product sells letter by letter counts as matched), and report the other unmatched words as `variant_not_available`. Two values of one attribute in one request are never applied: the request stays `variant_only` and the seller is asked. Code never infers a split; when the buyer asks for one of each, the intent stage gives one request per value and each is applied on its own. |

Short references (`M1…` context messages, `I1…` items, `Q1…` pendings, `P1…` products) are valid for one reading. Products of photos have one numbering over the whole input, the message's photo first, printed with their current names and never an identifier; a product no longer offered gets none. An extraction answer with a product reference that was not listed is invalid as a whole (retried once, then `INVALID_AI_RESPONSE`), unlike other defective entries. Every text of a photo block is kept on one line, so it cannot open a line of the input's structure.

At most the same three stage calls are made for a message. A value the caption asks that the product may not have is resolved even when the intent leaves no request.

## Context

`loadReadingContext` reads outside the transaction: the recent chat messages (row comparison `(sentAt, id) < (anchor, messageId)` so the index `(companyId, chatId, sentAt, id)` serves it; the anchor is the message's `sentAt`, or its `receivedAt` when null), the stored masks of those messages, the outcome of the latest incoming photo in the window and, in one query by primary key, what the photos of the window showed. The products shown are named by the same catalog read as the pendings' ones; a photo without a stored search reads as a photo of unknown content. It returns the order target, the pendings with their life, the photo memory and builds the `ReadingInput`.

## Input budgets

Deterministic bounds apply before any stage call, measured on the real rendered input (a fixed 360-character frame and 48 characters of overhead per context message count toward it), so a reading never fails because of size.

| Bound | Value (env, adjustable) |
| --- | --- |
| Current text | 2,000 characters (`READER_MAX_TEXT_CHARS`; longer → `text_too_long`) |
| Context messages | 12 (`READER_CONTEXT_MESSAGES`), 48 h (`READER_CONTEXT_HOURS`), each cut to 500 characters (`READER_CONTEXT_MESSAGE_CHARS`) |
| Order lines listed | 40 (`READER_MAX_ITEMS`; an unlisted item reference gives `unclear_item`) |
| Pendings | 10 (domain constant) |
| Requests per message | 10 (the rest give `too_many_actions`) |
| Candidates per mention | 5 (`READER_CANDIDATES_PER_MENTION`) |
| Products rendered in resolution | Name, sellable flag, and per attribute either all its values (when the mention names words for it) or its name and value count; at most 30 values per attribute, then «y N más» |
| Stage input | 24,000 characters per rendered input (`READER_STAGE_INPUT_MAX_CHARS`) |

The photo block of the current message is counted and never cut; that of a context message goes with its message. Both the intent and the extraction input list each pending with its product name (or the names of the choice), what is known and, for a pending on one product, each missing attribute with the sellable values that fit what is known (catalog data read when the context is loaded), so a bare detail can be matched to the pending it completes; the photo memory points at the pending or order line by ref. When a rendered input would exceed the stage bound it is cut in a fixed order: drop the oldest context messages; lower the candidates per mention to 1; drop the attribute values of products the mention does not name; then fill what is left in a fixed priority (current message, requests and their mentions, order lines newest first, pendings, candidates by search rank) and omit the rest. An omitted order line behaves as an unlisted item (`unclear_item`) and a mention whose candidates were all omitted becomes `not_identified`: permanent decisions, never a retryable error. Reason: a character budget is deterministic without a tokenizer at runtime; at most about 2 tokens per character in non-Latin scripts it keeps every input under about 48k tokens, inside the model window. Pendings that ended before the message (their order closed or paid, or they expired) are listed after the alive ones, numbered after them and marked ended with the reason, so a late detail for one is read as a `complete_pending` on a gone pending (urgent `variant_only`, never applied) and not as no intent.

## Catalog search

All of a message's mentions are searched in one statement (`findMentionCandidates`), one transaction and one connection, with per-mention coverage and a per-mention limit. The statement's cost is words × active products and the trigram index cannot serve it under forced RLS, so the bound is per statement.

- **Tags:** each mention searches by its words and the tags the extraction returned for it, in the same statement and budget ([image-product-search](image-product-search.md#products-for-the-reader)). The vocabulary is read before the intent stage, which takes from it what the shop sells, once per message (a captioned photo shares the one its cascade read). It is one tenant-isolated query that adds at most its 300 ms budget. No extra model call.
- **Pair budget:** `READER_MENTION_PAIR_BUDGET` 100,000 pairs (about 450 ms at the measured 4.5 µs per pair). The total of searched words is `clamp(floor(budget / activeProducts), 3, 30 × mentions)`; the floor of 3 wins over the budget above about 33,000 active products, where only the timeout bounds it.
- **Sharing words:** `allocateMentionWords` hands the total round-robin over the mentions in request order, each turn giving a mention its longest word not yet searched, at most 30 per mention, so every mention gets one word before any gets a second. A mention left with no word is not searched and becomes `not_identified` (urgent with the which-product question).
- **Candidates:** the first 5 of each mention plus the products of the photo, the items and the pendings. The photo, the items and the pendings only fill slots; a mention that was starved or timed out is given the chat's products instead. An unavailable twin (a deactivated product with the same name key as a sellable match) is excluded from the candidates the model chooses among, and only used to report `product_not_available`. The product a photo shows fills one of those slots.
- **Time:** the 1 s budget covers the wait for a connection and the statement. A pool-wait timeout and a statement timeout both give an empty, timed-out result for every mention, never a retryable error.
- **Pool:** on the primary path a message holds one connection at a time; with `APPLY_CHAT_MESSAGE_CONCURRENCY` 16 the reader needs 16 of the worker's pool of 24. The confirming search can overlap the product load, which is safe because its wait sits inside its own budget.

## Certainty, risk and decision

Pure functions in `domain/reader/`:

- `CertaintySignals`: `quotesComplete`, `targetNamed` (`named`, `photo_same_message`, `photo_just_sent_set`, `context`), `variantChangeVerb` (`present`, `absent`, `not_applicable`), `candidates` (`single`, `several`). `isHighCertainty` holds when all four signals hold; `photo_just_sent_set` counts as named only for set wording on what the photo left while it is unchanged.
- `riskOf(action)` (a check may raise it in `CheckedAction.risk`: an add that lands on a variant the order already has is high), `agreementOf(primary, confirming)` (`agree` when the confirming chain resolves to the same action kind, target, variant and quantity; `disagree`; `not_run`) and `decideChange`, then one rule on top of it: a quantity change on a pending, or an answer to a pending with a number, that the confirming reading read differently (another mode or quantity, or no action for the request) is «Con duda» on the pending instead of silent, and a completion inherits that mark, which implements the decision table of [message-to-order](message-to-order.md#decision). The photo-then-variant guard is a precondition of the decision.
- Doubt reasons: `variant_changed`, `quantity_set`, `added_by_reference`, `removed`, `price_noted`, `caption_unread` and `inherited` (which wraps an original reason and never nests). Reasons are structured data; presentation renders their text.
- Pending doubt: a pending change that is not high certainty carries a doubt with a point time and no acknowledgement; completing or splitting it gives each created item an `inherited` mark unless the message restates the same value with the same number or a review already acknowledged the point.

## Change records and undo

Every item change a message makes is recorded in `OrderItemChange`: the line before and after (copied name, combination, SKU, unit price, mentioned price, position), the decision, the doubt reason, the quote id, the review that showed it and its verdict. Marks, «Cambios por mensajes», undo, verdicts and evaluation labels derive from these rows. Each change gets a per-order sequence number `seq` assigned under the order lock, which orders changes by commit and is the high-water mark a review loads. A change a later change replaces points to it (`supersededById`) and no longer asks for review; undoing the later message makes the earlier change current again, so its mark returns. `OrderMessage` keeps the pendings that differ before and after the message, so a message that only changed a point can be listed and undone; it also marks the messages that closed a link-notice cycle.

`undoMessageChanges` is all or nothing per message, only while the order is open for messages, under the order lock then the chat's pendings lock. It restores each touched line and pending individually, never writing the ones the message did not touch, and moves no stock because an order open for messages has none deducted. It is refused when a touched line or pending is no longer as the message left it (acknowledging a point in a review is not a change; an undone later message does not count as a later change), when it would empty the order, when a restored variant is no longer sellable, or when the order moved on. The same pure function computes availability before the seller confirms. A repeat of an undone message answers the current state.

Verdict rules: the first verdict stays, except `undone`, which replaces `kept`, `quantity_changed` and `removed` while the order is open for messages. `not_reviewed` is final. It is written, as one set-based statement, when an order completes (payment completing a delivered order, or delivery of a paid order, on either delivery path) or is cancelled; voiding a payment leaves verdicts unchanged.

## Review, link actions and items step

The items step of `editOrder` is split into `planItemsEdit` (plan and apply, reading only), `writeItemsEdit` (save lines, set edit verdicts and `Order.sellerActedAt`) and `settleEditStock` (the single stock tail: one `order_edited` in the transaction, the deducted-order rollback rule, `product_stock_increased`, `stockDue`). `editOrder` keeps the checks that span parts (applied parts, locks, revisions, `ORDER_CHANGED`) and `confirmOrderReview` calls the same functions for its corrections, each caller running the stock tail once after all its parts.

- **Review projection:** `loadOrderReview` builds it from the order, its changes, the chat's pendings, the latest order of the chat and the trace quotes (only the `quotes` column). `messageRows` holds the 5 newest rows with `moreRows`; each row carries its undo availability and the pendings that would come back or end (`pendings: { back, end }`). A missing or expired trace only removes the quotes.
- **Confirming:** `confirmOrderReview` is idempotent through a client UUID (`OrderReview`); a repeat is rebuilt from stored rows, and the repeat check runs again under the order lock. It confirms exactly the change ids and points the review showed. A new change on a corrected item, a new mark or a new point answers `REVIEW_OUTDATED`; a seller edit since loading answers `ORDER_CHANGED`, detected by rebuilding the loaded items revision from the changes newer than the review's `changesThrough`. New sure changes are left unreviewed and returned as `changedMeanwhile`. Verdicts and `reviewId` go only to the shown changes.
- **Link actions:** `recordLinkAction` inserts an `OrderLinkAction` keyed by a client UUID (a repeat succeeds without writing) and takes no order lock. «Pedido #N cambió» is armed by a link action newer than the last message that closed a cycle; both that notice and an urgent notice carrying the changed-after-link suffix close the cycle. A link action committed concurrently with a message is seen by the next change; the change still shows in the next review.
- **Order lists:** `toReview` comes from one batched read per page (change rows of the listed orders, pendings of their chats, the latest order of each chat) fed to the pure `reviewStatus`. Lists never read traces or reviews.
- **Mobile item editing:** `PATCH /api/orders/:orderId/items` calls `editOrder` with only the items part; the contract is `shared/contracts/order-items-edit.ts` and the web edit imports its line and revision schemas.
- **Open questions:** the chat view asks core for the open questions of the messages it shows. The closing facts are stored columns (`ChatPendings.lastRequestAt`, the last message read with order intent; `Order.sellerActedAt`, the last items edit, undo or confirmed review), so the lookup is by primary keys. A point id is a deterministic UUID derived from message id and index, a message shows at most 3 points, the answer lists only messages with open points, and each point names the product(s) it asks about.

## Traces and masking

| Aspect | Rule | Reason |
| --- | --- | --- |
| Trace | `MessageTrace` (PK company and message): one per message read, written after commit, best effort. It holds timing, the photo summary, each stage's `StageCall`, input summary (references and catalog data, never prompt text), masked output and error code, the quotes (masked, at most 80 characters), each decision with its signals, risk and agreement, and the cost. The resolution stage records why each text candidate came (its name score, null when only tags matched, and the matched tag ids) and the extraction keeps each request's tag ids; ids only, never labels or buyer words, so a wrong pick can be traced to a bad tag or weight. A stage record without a call is not stored. | Evidence to debug and evaluate each stage. |
| Masked texts | `MessageMaskedText` stores a message's masked text once; traces reference context messages by id. | Bounds trace size and output tokens. |
| Masking | Phones: a digit-run rule in code (runs of 7 or more digits, with separators or a leading `+`, keep the first 3 and last 2: «+51 9•• ••• •12»). Addresses: the spans the intent stage reports, replaced by «[dirección]»; a span that is not a substring of its message is ignored. A stored stage output keeps address spans only as counts. If the intent stage fails, the current text is withheld. | Understanding is the model's; the digit rule needs no language. |
| Retention | `delete-expired-message-traces`, hourly: a `SECURITY DEFINER` lookup lists the companies with expired rows, then each company deletes traces and masked texts past `expiresAt` in batches of `MESSAGE_TRACE_DELETE_BATCH` (500) until a batch comes back short. `MESSAGE_TRACE_RETENTION_DAYS` is 90. A masked text expires 90 days after its own message, so a trace referencing it as context can outlive it by up to the 48-hour window; the reader then shows the text as expired. | The 90-day limit bounds how long buyer text copies exist. |
| Access | Only a CLI inside the core container: `trace:read --company <uuid> --message <uuid>[,…]`. Each reader holds a personal token; `TRACE_READERS` holds `name:sha256(token)` pairs set in the deployment env; the CLI reads the token from standard input (never argv or env), compares in constant time, writes a `MessageTraceRead` audit row (reader, message ids, time) in the same transaction, and prints nothing if the audit fails. `trace:reader-token <name>` prints a new token and its env line. There is no HTTP route and no seller session can read traces. Every OS user in the container is `node`, so the OS user proves nothing. | Named, recorded access closes the risk of buyer texts of every company being read through a seller path. |
| Verdict labels | `verdicts:report --since <YYYY-MM-DD> --until <YYYY-MM-DD>` (until exclusive, at most 366 days; same token) prints counts of verdicts by decision, doubt kind, verdict and label strength through a `SECURITY DEFINER` aggregate that returns counts only. Strong labels: «kept» on a doubtful change, and any correction or undo. Weak: «kept» on an applied change. `not_reviewed` is no label and unverdicted changes are summed apart. | Seller verdicts become text-free evaluation labels. |

Size is about 3–6 KB per trace plus one 0.5–2 KB masked text per message; at 10k messages a day that is 4–7 GB at the 90-day steady state. If delete bloat appears, a daily partitioned table is the fallback. A missed address stays readable to audited named readers for up to 90 days.

## Screenshot cases

Every screenshot read (a photo that reached the locator) is kept as a case in `ScreenshotCase` (orders; PK company and message) for 90 days (`SCREENSHOT_CASE_RETENTION_DAYS`), to learn thresholds from the seller's corrections. It references the message's image and caption instead of copying them and stores the crop as its box, the located tags, the candidates with why each came (tags matched, name score, image distance, recent), the model's choice as it came (including a product under 0.8 and the ids of a doubt), its confidence, the decision Yoyos took (`chosen`, `between`, `none`, `several`, `not_product`, or `failed` when the locator or the chooser gave no usable answer: such a case keeps the failed call and, after a locator failure, no box or candidates), the pending it created, cost and time. It is written after commit, next to the trace, best effort: a failure is logged (`screenshot_case_save_failed`) and never fails the message; a re-run keeps the first case. Messages read before the feature have no case.

- **Labels** are derived from the verdict of the message's `added` change row: `kept`, `quantity_changed` and `not_reviewed` count as kept; `removed` and `undone` count as corrected; none means no label. The existing verdict rules give «a later label replaces an earlier one». Two facts are stored: `resolvedProductId`, written in the reader transaction that completes the case's pending, and `correctedProductId`, written by `writeItemsEdit` when an order edit adds exactly one new product to an order with a corrected case that has none yet. The review only changes quantities of existing lines, so it never adds one: the right product of a corrected case is added by an order edit after the undo or removal. A removal without a replacement leaves it corrected with no right product. A doubt the seller settles by hand stays without a label, and the report counts as resolved only doubts a later buyer message completed.
- **Access:** `trace:read` prints the case with its trace under the same token and audit row; `cases:report --since --until [--company <uuid>]` prints counts only (screenshots read; sure picks with kept, corrected and unlabelled; doubts and how many ended resolved; hand-offs none and several; not a product; failed; picks under the threshold by confidence band of 0.05 from 0.5 to 0.8 plus «under 0.5»; mean cost and time) through a `SECURITY DEFINER` aggregate, with the trace readers' token. No HTTP route exists. Reason: screenshots of a live carry names and comments of other viewers; named, recorded access and the 90-day limit bound who sees them and for how long.
- **Retention:** `delete-expired-screenshot-cases`, hourly, like traces (`SCREENSHOT_CASE_DELETE_BATCH` 500); `companies_with_expired_screenshot_cases(cutoff)` lists the companies.
- **Recent photo products:** the cascade's recent candidates come from `ChatMessageOutcome` of other chats of the company (`added` or `variant_missing` identified by `qr` or `visual`), newest first, at most 10 products from the latest 200 rows, served by an index on `(companyId, createdAt)`; the outcome schema stays the only parser.

## Persistence

Every new table has `companyId` defaulting to `current_setting('app.company_id')`, `ENABLE` and `FORCE ROW LEVEL SECURITY` with a company-isolation policy, and composite foreign keys including `companyId`. Strict Zod schemas parse every JSON column; invalid stored data is `INVALID_STORED_DATA`.

| Table / column | Purpose |
| --- | --- |
| `OrderItemChange` | One row per item change a message made (see above). `itemId` has no FK because edits replace lines. Unique `(companyId, messageId, orderId, position)` and `(companyId, orderId, seq)`; a partial index serves the unverdicted, unsuperseded rows. |
| `OrderReview` | One per confirmed review, keyed by a client UUID: reviewer, origin (`link`, `detail`), shown points, corrected items, `changesThrough` and `confirmedThrough`. |
| `OrderLinkAction` | One per recorded link action (`copy`, `share`, `open`), keyed by a client UUID. |
| `OrderMessage` (+) | Pendings before and after, `undoneAt`, `undoneById`, `linkChangeNotice`; index `(companyId, orderId, createdAt)`. |
| `Order` (+) | `sellerActedAt`; index `(companyId, chatId, createdAt DESC)` so the latest order of a chat is a top-1 read. |
| `ChatPendings` (+) | `lastIncomingPhoto`, `lastRequestAt`; each pending gains `doubt`, `pointSince`, `acknowledgedAt` and, when a value was refused, `refusedOptions`. |
| `ChatPhotoSearch` | What the search of one photo message answered (result, description, asked values, products and whether it is clearly about another matter), one row per company and message, written in the message transaction. It is only inserted and read, lives as long as its message (no expiry job), and holds product ids without foreign keys so that deleting a product does not touch it. It is apart from `ChatMessageOutcome` (what was done, not what was seen) and from the 90-day evidence, because later messages read it as part of the chat. |
| `MessageTrace`, `MessageMaskedText`, `MessageTraceRead` | Traces, masks and the audit of reads. The audit holds no text and is kept. |
| `ScreenshotCase` | The screenshot cases above; indexes on expiry, order, pending and message time. |
| Functions | `companies_with_expired_message_traces(cutoff)`, `message_change_verdict_counts(since, until)` and `screenshot_case_counts(since, until, company)` (counts only, no order or text), and `companies_with_expired_screenshot_cases(cutoff)`. |

Cross-tenant reads are limited to these functions and the catalog-retention lookup; the app role can execute them, so they return only ids (lookups) or counts (verdicts). Writes under the order lock are set-based (one statement per verdict kind, one for `reviewId`, one for superseding). Index builds on existing tables are `CONCURRENTLY` and re-runnable; each replaced index is dropped in its own single-statement migration. Verdicts, review and link tables follow the conventions of [persistence](persistence.md).

## Contracts

All in `shared/contracts/`, validated by core on requests and responses and by mobile on every response; contracts change in place.

| File | Use |
| --- | --- |
| `order-review.ts` | `GET /api/orders/:orderId/review[?rows=all]` (the projection); `POST /api/orders/:orderId/reviews` (confirm; errors `REVIEW_OUTDATED`, `ORDER_CHANGED`, `DELIVERY_LOCKED`, `ORDER_CANCELLED`, `LAST_ITEM`, `VARIANT_NOT_FOUND`) |
| `order-message-undo.ts` | `POST /api/orders/:orderId/messages/:messageId/undo` (`UNDO_REFUSED` with reason) |
| `order-link-actions.ts` | `POST /api/orders/:orderId/link-actions` |
| `order-items-edit.ts` | `PATCH /api/orders/:orderId/items` |
| `message-questions.ts` | `POST /api/messages/questions` (1–100 message ids) |
| `orders.ts` | `revisions` on the aggregate and `toReview` on the summary |
| `seller-notices.ts` | Notice kinds `payment_request` and `order_changed_after_link`; payload unchanged |

Texts never travel as UI copy, except the suggested questions (text for the buyer, rendered by core in the buyer's language) and catalog names.

## Failure windows

| Window | What happens |
| --- | --- |
| A stage fails temporarily or the reading budget runs out | The job retries as usual; the photo search and every stage rerun (nothing of the search was stored); later messages of the chat wait |
| The photo search fails temporarily | No stage runs and nothing is stored; the job retries |
| The locator or the chooser answer is unusable | «Producto no reconocido»; the stored search has no description |
| The transaction fails | Order, pendings, outcome and photo search roll back together |
| Stage answer invalid twice | `failed` outcome and the notice «No pudimos revisar un mensaje» |
| Crash after commit, before the trace | The trace is missing; the re-run is `already_processed` and writes none |
| Review confirm or undo response lost | The client repeats with the same id; the answer is rebuilt, an undone message returns success |
| Link action not recorded | Retried once, then dropped; «Pedido #N cambió» is not armed for that cycle |

## Configuration

`apps/core/.env.example` holds: `READER_<STAGE>[_CONFIRM]_PROVIDER|_MODEL|_PROMPT` (stages `INTENT`, `EXTRACTION`, `RESOLUTION`), `READER_STAGE_TIMEOUT_MS`, `READER_READING_BUDGET_MS`, `AI_TIMEOUT_MS` (provider timeout of each stage's OpenAI client; default 20 s, above the stage timeout), `READER_MAX_PRODUCTS` (products in the context of a photo answer), the budgets of [Input budgets](#input-budgets), `READER_CANDIDATES_PER_MENTION`, `READER_MENTION_PAIR_BUDGET`, `READER_RECENT_PHOTO_MINUTES` (15), `SCREENSHOT_CASE_RETENTION_DAYS`, `SCREENSHOT_CASE_DELETE_BATCH`, `MESSAGE_TRACE_RETENTION_DAYS`, `MESSAGE_TRACE_DELETE_BATCH`, `TRACE_READERS` and `VERDICT_REPORT_TIMEOUT_MS`. Model prices live in `src/shared/infrastructure/model-prices.ts`; a model without a price fails startup.

## Latency and cost

Per text message, before caching, at the default models: intent about US$0.00034 and 1.5 s, extraction about 0.00047 and 2.0 s, resolution about 0.00035 and 1.5 s, the catalog search 0.3 s, the transaction 0.3 s: about US$0.0012 and 5.8 s p95. A message with a high-risk intent, an add in an order that has lines, or (when the chat has pendings) an add or a completion of a pending, also pays the confirming extraction (about US$0.0005) even if the checks then abort it; a confirming chain that finds new mention words adds about 1.8 s. Photo messages have their own p95, the photo search plus the stages, which run one after the other; it must fit the 85 s attempt deadline with retries. The limits they are measured against are US$0.003 per message, US$0.006 per screenshot and 6 s p95 from reading to decision; the code does not enforce them. A screenshot costs two vision calls (locate, choose), up to US$0.006; tagging costs about 3 calls per product save that changes name or photos. The evaluation reports photo and text messages apart. Cost levers, in order: prompt caching of the fixed instructions (each stage's instructions must reach the provider's cacheable prefix), then a cheaper model on resolution.

## Observability

Events (fields are ids, kinds, counts and timings; never message or caption text, photo descriptions, asked values, quotes, question text, prompts, model output, names, phones, addresses, WhatsApp IDs or totals):

- Stages: `reader_stage_completed`, `reader_stage_failed` and `reader_stage_retried_invalid_answer` (both with the reason `unknown_product_ref` or `other`), `reader_input_cut`, `reader_quote_dropped`.
- Message: `orders_chat_message_applied` (stage calls, decision kinds, doubtful and urgent counts, confirming run, context size, queue and decision time, cost, and the time and cost of the photo search), `reader_photo_product_chosen` (after commit: how the product of a photo request was chosen, its certainty and how many same-model products there were), `reader_trace_save_failed`.
- Seller actions: `order_message_undone`, `order_message_undo_refused`, `order_review_confirmed`, `order_review_outdated`, `order_review_conflict`, `order_link_action_recorded`.
- Operations: `screenshot_cases_deleted`, `screenshot_cases_reported`, `reader_tags_dropped`, `message_traces_deleted`, `message_trace_read`, `message_trace_read_refused`, `verdict_labels_reported`.

## Evaluation harness

The interpretation suite reports `mentionCandidateRecall` and the image suite reports the cost per screenshot ([message-to-order](message-to-order.md#evaluation)). `apps/core/evals` (README there): `EVAL_REPEATS` (default 3) runs the whole selected set N times, scores each run and reports mean and range per metric; `eval:compare` calls a metric better or worse only when the ranges do not overlap; `EVAL_MODELS=fake` runs the whole harness at zero cost with scripted stage answers; a run that can call a model needs `EVAL_PAID=1` and prints its estimate first; verdict-label counts are embedded in the report when `EVAL_VERDICTS_FROM` is given, with weak labels apart; a private folder inside the repository is refused and private run summaries hold ids and failure types only. See [message-to-order](message-to-order.md#evaluation) for the metrics and the holdout rules.

The `photo-understanding` cases check with the real models that the photo is understood before its text: values of different options, a value that does not exist, later messages, notice or silence and privacy of the description. They run real photo files through the whole search in a second synthetic company, whose catalog sells models both as one product with options and as one product per value, which the main catalog cannot hold without changing its cases.

## Limits

- Phones written with `/` or `_` separators or with full-width digits are stored unmasked, and long digit runs that are not phones (for example a list of sizes such as «36 38 40 42») are masked.
- Missed addresses stay readable to audited named readers for up to 90 days.
- The three-word floor above about 33,000 active products exceeds the pair budget; a timeout leaves every mention of the message `not_identified` (urgent).
- A high-risk message whose confirming chain finds new mention words adds about 1.8 s; no lever removes it, and the p95 target is checked by the evaluation.
- An item removed by mistake whose undo is refused can be added back only from the web, at the current price.
- Messages without a send time never appear as context.
