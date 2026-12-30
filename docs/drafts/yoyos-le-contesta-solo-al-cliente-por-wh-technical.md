# Yoyos answers the buyer on WhatsApp up to the checkout link: technical design

**Status:** draft with open questions ([§17](#17-open-items-and-questions)). Based on [yoyos-le-contesta-solo-al-cliente-por-wh.md](yoyos-le-contesta-solo-al-cliente-por-wh.md). Base: `yoyos-le-contesta-solo-al-cliente-por-wh` at `8b1eb9bf2` (main after PR #794).

## 1. Technical goal

A buyer message read with automatic replies on leaves, in the same transaction as its order changes, a **turn**: what the reader told about the message. After the commit, one job per chat decides over the chat's open turns, writes one reply, checks it, saves it, takes a last look and hands it to a single sending port. The seller notice of the message is chosen when that ends. Until the official connection exists, the port of production answers «not connected» and the setting cannot be switched on, so no turn is ever created there.

```text
message_created ─▶ applyChatMessage ── one transaction: order, pendings, outcome, ReplyTurn (only with the setting on)
                        │ after commit
                        ▼
              buyer_reply_due {companyId, chatId}  ◀── minute job (end of a pause, lost event) ◀── settings change
                        ▼  one job at a time per chat
                 advanceChatReplies
   plan ─▶ [closed | waiting for the pause] ─▶ notice decision ─▶ chat_message_processed ─▶ push (existing)
     └──▶ AI text ─▶ check ─▶ fixed text if it fails ─▶ BuyerReply saved ─▶ last look ─▶ ReplySender ─▶ result ─▶ notice decision
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where it lives | A new core feature, `automatic-replies`: settings, plan, text, check, saved replies and sending. `orders` keeps the reading, the order and the notices, and never imports it. |
| Work queue | No outbox table. The `ReplyTurn` row is the queued work, as `TaxSubmission` is in invoicing: written with the business change, advanced by an event after commit, and republished by a minute job when it is overdue. |
| What a reply covers | All the open turns of the chat. One turn is the usual case; the end of a pause and a burst of messages are the same operation with several. |
| Last look | Rebuilds the content from current data and compares it with the saved one. The same function serves the plan and the last look, so stock, order and values follow one rule. |
| New reader facts | A new intent prompt version, `intent-v4`, used only when the reading input carries `reply`; otherwise `insteadFor` runs the version of today. No new model call. The payment screenshot fact is asked in the product locator under the same condition. |
| A caption no stage reads today | A photo between several products or of several products does not read its caption. Its facts count as missing: no reply, and today's notice. A photo without a caption has nothing to tell and is answered. |
| How the AI marks its text | It answers a list of sentences, each with what it is about, not one free string. That gives core the line each quantity belongs to, which a free text cannot. |
| AI adapter | The structured model client of the reader (`structured-model.ts`, its provider adapter and its fake) moves to `src/shared/infrastructure/structured-model/`. Reason: a feature cannot import another's infrastructure, and a third copy of the same client adds nothing. |
| Model | `REPLY_WRITER_MODEL`, by default the reader's `gpt-6-luna`. One attempt with a 10 s deadline (initial values, adjustable). Without a provider key every reply uses the fixed text. |
| Sending | One port, `ReplySender`. Production composes `notConnectedReplySender`; the simulated sender lives in `tests/support/`, so no environment value can select it. No on/off variable is added. |
| Never twice | `sendStartedAt` is committed before the port is called. A job that finds it set without a result marks the reply in doubt and never calls again. |
| Notice | The existing claim (`ChatMessageOutcome.noticeSentAt`) and the existing push job stay. A new column says which notice the message deserves once that is known. |
| Yoyos-sent link | An `OrderLinkAction` with `action: send` and no user. It arms «Pedido #N cambió» through the existing query and is not a review. |
| Replies on the phone | Read from core and kept in memory, like pendings and order marks. No local SQLite migration. |
| Already asked | Optional field `askedByYoyos: true`, present only when true. Installed apps validate strictly, so an absent field keeps them working while nothing is sent. |
| End of a pause | Precision of one minute, given by the minute job. |
| Settings saves | One endpoint, two changes (switch, pause). Neither carries the other's value, so no version or conflict is needed: the last save wins. |
| Deferred | The real connection and its sender, its confirmations and echoes ([§9](#meeting-point-with-the-official-connection)); templates; evaluations with the real AI. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Reading and applying a message | `apps/core/src/features/orders/application/apply-chat-message.ts` | `applyInTransaction` locks the contact, order and pendings and records the outcome; returns `noticeDue`. A repeated message answers `already_processed` |
| Its handler and queue | `orders/application/chat-message-handler.ts`, `chat-message-policy.ts` | One job at a time per chat, dead letter, publishes `chat_message_processed` after commit |
| Outcomes | `orders/domain/chat-message-outcome.ts`, table `ChatMessageOutcome` | Say what changed, but not why a message asked nothing (`no_intent` has no reason) nor which value or combination does not exist |
| Reader | `orders/application/reader/*`, `orders/infrastructure/reader/stages/*` | `StageVersion.insteadFor(input)` picks another version by the input; `intent-v3` falls to v2 and v1 |
| Photo search | `products/application/identify-products-in-image.ts`, `products/infrastructure/product-matching/product-locator.ts` | `otherMatter` groups receipts with memes, documents, maps and chats |
| Pendings | `orders/domain/chat-pendings.ts` | Product, known values, quantity, price, doubt; unrecognized ones in their own table |
| Prices | `orders/domain/mentioned-price.ts`, `message-discounts.ts`, `application/read-sale-prices.ts` | Unit-or-lot basis, volume prices and promotions |
| Stock | `orders/infrastructure/order-stock-reader.ts`, `products` `findVariantStock` | By warehouse of the order |
| Link | `orders/application/checkout-url.ts`, `record-link-action.ts`; table `OrderLinkAction` | `userId` is required |
| Notices | `orders/domain/seller-notice.ts`, `orders/infrastructure/chat-message-notice-repository.ts`, `orders/presentation/seller-notice-texts.ts`, `notifications/application/send-chat-message-notice.ts` | Chosen from the outcomes, claimed once under `FOR UPDATE` |
| Chat messages in core | `chats/composition.ts`, table `ChatMessage` | `sentAt` may be null; `fromHistory`; outgoing messages arrive from WhatsApp and from the app |
| Business features | `business-features/domain/feature.ts` | Declared keys; `requireApiFeature`, `isFeatureOn`, `useFeature` |
| Jobs | `src/composition/event-handlers.ts`, `scheduled-jobs.ts` | Events have no delayed delivery; minute jobs exist |
| Precedent of a queued row | `invoicing/application/run-due-tax-submission-checks.ts` | Definer function lists companies; each is then served under its own isolation |
| Suggested questions | `orders/application/find-open-questions.ts`, `load-chat-pendings.ts`, `load-order-review.ts` | Feed the chat box, the pending action and the review |
| Mobile chat | `apps/mobile/src/features/whatsapp/presentation/conversation-screen.tsx`, `use-chat-pendings.ts`, `conversations-screen.tsx` | Messages from local SQLite; core data every 30 s, on focus and on new ids |
| Settings patterns | Core `dispatch-sender/`; web `app/lib/use-catalog-link.ts`; mobile `delivery-settings-screen.tsx` | Small slice without version; re-read after a doubtful save; leave guard |

## 4. Gaps this design closes

1. Nothing says whether a business answers alone, nor since when (§5.1, §7).
2. The reading does not tell the five facts, and drops the reason of a message that asks nothing and the variant that does not exist (§5.2, §6).
3. No numbered list exists to resolve «el 2» (§5.2).
4. No rule turns outcomes, pendings and stock into something to say (§5.3, §6).
5. No text goes to a buyer without a person, and nothing checks one (§5.4).
6. There is no place to keep a reply, its state or a wait (§7).
7. There is no exit for sending (§5.5, §9).
8. The notice is chosen before knowing whether a reply left, and six situations have none (§5.6).
9. A link can only be taken by a person (§7).
10. The phone cannot show replies, nor know that Yoyos already asked (§8, §10).

## 5. Use cases

All in `apps/core/src/features/automatic-replies/application/` unless it says otherwise. `Persistence` is `PERSISTENCE_UNAVAILABLE | INVALID_STORED_DATA`.

### 5.1 Settings

**`getReplySettings(access, deps)`** → `ReplySettingsView`.

**`changeReplySettings(input, access, deps)`**

```ts
type ChangeReplySettingsInput = Readonly<{ kind: "switch"; on: boolean }> | Readonly<{ kind: "pause"; minutes: number }>;
type ReplySettingsView = Readonly<{ on: boolean; availability: "available" | "not_connected" | "store_link_required"; pauseMinutes: PauseMinutes }>;
type ChangeReplySettingsError =
  | Persistence
  | Readonly<{ code: "INVALID_PAUSE" | "REPLY_CONNECTION_REQUIRED" | "SUBDOMAIN_REQUIRED"; message: string }>;
type ReplySettingsDependencies = Readonly<{
  findSettings: () => Promise<Result<ReplySettings | null, Persistence>>;          // null: never saved
  saveSwitch: (switchedOnAt: Date | null) => Promise<Result<null, Persistence>>;
  savePause: (minutes: PauseMinutes) => Promise<Result<null, Persistence>>;
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Persistence>>;
  findStoreSubdomain: () => Promise<Result<CatalogSubdomain | null, Persistence>>;
  /** Makes every unfinished turn of the company due now. */
  wakeTurns: (at: Date) => Promise<Result<null, Persistence>>;
  clock: () => Date;
}>;
```

1. Switching on checks the connection first and the store link second, and refuses with its code. Switching off always works. Switching on what is already on keeps `switchedOnAt`.
2. A pause is a whole number from 1 to 1,440 and saves without a connection.
3. Switching off or changing the pause also runs `wakeTurns` in the same transaction: the next minute job re-evaluates the waiting chats with the new value.

### 5.2 Changes to the reading (`orders` and `products`)

`applyChatMessage` receives two new capabilities, implemented by `automatic-replies` and wired in `src/composition/`:

```ts
type ReplyCapabilities = Readonly<{
  /** Null: feature or setting off, or the message reached core before the setting was switched on. Asked once, when the reading starts. */
  openReplyReading: (message: Readonly<{ chatId: ChatId; receivedAt: Date }>) => Promise<Result<ReplyReadingContext | null, Persistence>>;
  /** Inside the transaction that records the outcome. */
  recordTurn: (turn: Readonly<{ messageId: ChatMessageId; chatId: ChatId; reading: ReplyReading }>) => Promise<Result<null, Persistence>>;
}>;
type ReplyReadingContext = Readonly<{
  /** The numbered list of the last thing Yoyos sent, while its pending waits and nobody wrote after it. */
  lastList: Readonly<{ pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }> | null;
  /** Replies already sent in the window of the reader's context. */
  sentReplies: readonly Readonly<{ at: Date; text: string }>[];
}>;
```

With `null`, `ReadingInput`, the locator input and the outcome are exactly those of today. With a context:

1. `sentReplies` join the recent chat as outgoing messages, by time and within the same limits.
2. `ReadingInput.reply = { list: readonly string[] | null }` selects `intent-v4`. It adds to v3 the three facts (`alsoForSeller`, `complaint`, `waitsForSeller`, each `yes | no | unsure`), `other` as a language, and `listChoice: { request, position } | null`.
3. `intent-v4` parses the order part with the rules of v3 and the facts apart. Invalid facts give `facts: null` and never fail or repeat the reading. `unsure` becomes `true`.
4. A valid `listChoice` fixes the resolution of that request to the product in that position: its mention becomes `fixed` with that single candidate and counts as named. Values in the same words («el 2 en M») are resolved as today. The choice is dropped when the position is out of the list, the pending is gone, or the quoted words match the name of one of the listed products.
5. For a photo, `IdentifyInput.asksPayment` adds `paymentScreenshot: yes | no | unsure` to the locator's instructions and schema. It is read only when `otherMatter` is true.
6. The transaction builds `ReplyReading` (§6) from the applied state, records the turn, and stores `noticeDecision: { kind: "undecided" }` with the outcome.
7. After commit the handler publishes `buyer_reply_due` instead of `chat_message_processed`, also when a retry finds the message already processed with an undecided notice.

A message whose reading fails for good leaves no turn: `recordFailedOutcome` and its notice stay as today.

`lowerPrice` is computed here, because only this transaction knows which price this message said. Pure rule `asksLowerPrice`: the stated amount, with its unit-or-lot basis, against what the order charges for the same units with volume prices and promotions; for a pending, against its cheapest fitting variant.

### 5.3 Planning

**`planReply(state): ReplyPlan`**, pure, in `domain/`.

```ts
type ReplyState = Readonly<{
  turns: readonly PlannedTurn[];                 // open turns of the chat, oldest first, with their outcomes
  order: ReplyOrder | null;                      // the chat's open order: lines, total, stock of its warehouse
  pendings: readonly ReplyPending[];             // alive, with sellable variants and their stock
  unrecognized: number;
  asked: readonly AskedQuestion[];               // questions of replies sent in this chat
  denied: readonly UnavailableChoice[];          // what sent replies already said does not exist
}>;
type ReplyPlan =
  | Readonly<{ kind: "reply"; content: ReplyContent; notices: ReadonlyMap<ChatMessageId, NoticeDecision> }>
  | Readonly<{ kind: "none"; notices: ReadonlyMap<ChatMessageId, NoticeDecision> }>;
```

`notices` holds the decision that applies **if the reply leaves**, or directly when there is none.

Each outcome has one effect on the plan. The table is a total map over `ChatMessageOutcome["kind"]`, so a new kind does not compile without one.

| Effect | Outcomes |
| --- | --- |
| Answered by a reply | `added`, `removed`, `quantity_lowered`, `quantity_changed`, `variant_changed`, `pending_created`, `pending_updated`, `pending_completed`, `pending_split`, `variant_missing`, `not_clear`, `variant_not_available`, `asked_variant_not_found`, `ready_with_pendings`, `pending_ended` by the buyer |
| Answered only when the reply carries the link | `ready`, `payment_requested`, `changed_after_link` |
| Stays for the seller, and the reply may only ask | `not_identified`, `quantity_above_limit`, `unclear_item`, `unnamed_add`, `variant_only`, `image_with_request`, `no_open_order`, `order_closed`, `only_item_kept`, `reader_doubt`, `invalid_action`, `product_not_available`, `variant_for_several_pendings`, `caption_not_applied` |
| Stops the reply | `request_not_allowed`, `failed` |
| No effect | `no_intent`, `not_sales`, `mentioned_price_set`, `questions`, `new_order_after_closed` (its notice always stays), `pending_ended` by the system |

`changed_after_link` is also answered by a reply without the link that tells the change.

Order of the rules:

1. **Stop.** `facts` null, `complaint`, `lowerPrice`, or a stopping outcome in any covered turn: no reply.
2. **Nothing asked.** With no answered effect in any turn there is no reply. `waitsForSeller`, a question or a payment report notify; «lo voy a pensar» notifies only with a question of Yoyos waiting.
3. **Changes** since the first covered turn, one line per variant: added with the units added; changed with the units it has now; removed.
4. **Unavailable** choices of the reading, each once. One already denied goes to the seller instead. A choice whose option the product does not have never arrives here (`ReplyReading` leaves it to the seller).
5. **Question**, at most one, about a pending the covered turns created or changed. For a variant pending: the open options, with values of sellable variants that fit what is known and have stock for its quantity; all options at once only if every combination has stock, otherwise the first in the store's order. More than 20 values are not listed. No value with stock: no question and the «without stock» notice. For two to four products: the numbered list, in the pending's order. A second doubtful product goes to the seller.
6. **Asked once.** A question for the same pending, options and units that was already sent is not repeated: the turn counts as unanswered. It is new when the known values or the units changed through the buyer's answer.
7. **Still missing:** pendings already asked, named in one phrase.
8. **Complete:** an open order with lines, no pendings, no unrecognized product and no outcome left for the seller. Every line needs stock for all its units, summed per variant. Short stock: no reply and the stock notice.
9. A reply needs at least one of: complete, question, unavailable, or changes with nothing left for the seller.

### 5.4 Writing and checking

**Port `writeReply(input, signal)`** → `Result<readonly DraftSentence[], WriterError>`; `WriterError.code`: `WRITER_UNAVAILABLE | INVALID_WRITER_ANSWER | DEADLINE_EXCEEDED`. Input: `ReplyContent` with the total and link replaced by their existence, the recent chat and the buyer's text, the last two marked as data.

```ts
type DraftSentence = Readonly<{
  about: "greeting" | "change" | "unavailable" | "still_missing" | "question" | "list" | "total" | "link" | "closing";
  /** Position in the content's list of that kind; null for the ones that have none. */
  position: number | null;
  text: string;
}>;
```

**`checkDraft(draft, content, catalogNames): Result<string, CheckFailure>`**, pure. It passes only when:

1. Every element of the content appears exactly once and nothing else does. `total` and `link` exist exactly when the content is complete, and their `text` is only the mark `{{total}}` or a phrase that contains `{{link}}` once.
2. A `change` sentence contains its product, every value of its variant and its quantity in digits (or «un», «una», «um», «uma» for 1), and no other number outside those names, in digits or in Spanish or Portuguese words.
3. An `unavailable` sentence contains the value, or every value of the combination. For a combination it follows the sentence form given in the instructions, with the values joined as `Blanco · M`; otherwise it fails.
4. A `question` contains its product and options, and exactly the values offered. A `list` has the products numbered in order.
5. `greeting` and `closing` have at most 80 characters, no digits, and no words of money.
6. No sentence has a currency symbol, an address, an e-mail, a phone, or the name of a product or value that is not its own. `catalogNames` are the products whose name matches the words left, from `products.findMentionCandidates`.
7. The result has at most 600 characters.

Comparison ignores case and accents. Any failure uses **`fixedReplyText(content, language)`** in `presentation/reply-texts.ts`, with the sentences and order of the product document. Core then puts `Total: S/ 70.00` and the link. A false rejection only costs the natural wording.

### 5.5 Advancing a chat

**`advanceChatReplies({ companyId, chatId }, deps, signal)`**, called by the event handler. It is safe to run again at any point.

1. **Resume.** A reply with `sendStartedAt` and no result becomes in doubt (step 6). A saved reply goes to step 4.
2. **Plan**, transaction with the chat's contact locked (`lockContact`, the lock the reading takes):
   - Without open or waiting turns, return.
   - Feature or setting off: close the turns with today's notice.
   - `pauseEnd` = time of the seller's last message + pause, read now. A turn whose message is not later than the seller's last message closes: the seller already wrote after it. Its notice is decided as in a pause.
   - Before `pauseEnd`: the turns wait, with `dueAt = pauseEnd`, and each undecided notice is decided at once as if there were no reply.
   - Otherwise run `planReply`. With no reply, close the turns and decide the notices still undecided.
3. **Write**, with no transaction: AI, check, fixed text. Then a transaction inserts the `BuyerReply` in `saved` and links its turns. Its key is the newest covered message.
4. **Last look**, transaction with the contact locked:

| Found | Result |
| --- | --- |
| The seller wrote after the buyer's last covered message | `cancelled: seller_wrote`; the turns close, no notice |
| Feature or setting off | `cancelled: switched_off`; today's notice |
| 24 hours since the buyer's last message, or its `sentAt` is unknown | `not_sent: window_closed` or `unknown_time` |
| The plan rebuilt on current data differs, and a newer turn changed the order | `cancelled: superseded`; the turns open again and join the newer one |
| It differs for another reason and still gives a reply | The content and its fixed text replace the saved ones, and it goes on |
| It gives no reply because of stock | `not_sent: out_of_stock` with the stock notice |
| It gives no reply for another reason | `cancelled: superseded`; the notices of the new plan |
| Only the store link changed | The new link replaces the old one in the text |
| Stock cannot be read | The job fails and retries; nothing leaves |
| Nothing changed | `sendStartedAt` is set |

5. **Send**: `ReplySender.send` with a 15 s deadline (initial value, adjustable).
6. **Settle**, one transaction: state, reason and external id; the link action when it carried a link and is sent or in doubt; the notice decisions; the turns close. After commit, `chat_message_processed` is published for each message with a notice.

A retryable refusal clears `sendStartedAt` and fails the job. After the retries, the dead letter runs **`giveUpOnChat`**: saved replies become `not_sent` with the last reason, turns without a plan close, and the seller is notified.

**`confirmReplySent({ externalMessageId, at })`** moves `in_doubt` to `sent`. Only the official connection will call it.

**`republishDueReplies(signal)`**, minute job: lists companies with a definer function, and per company takes up to 50 chats with `dueAt <= now` (`FOR UPDATE SKIP LOCKED`), moves `dueAt` two minutes ahead and publishes `buyer_reply_due`. Limits are initial values, adjustable.

### 5.6 Notices (`orders`)

- **`settleNotice(messageId, decision)`**: writes `noticeDecision`. It also clears `noticeSentAt` when the decision is the failure of a reply that waited for a pause, because that notice is its own.
- **`claimNotice`** reads the column: null, today's rules; `undecided` or `none`, nothing to send; otherwise the decided notice.

```ts
type NoticeDecision =
  | Readonly<{ kind: "undecided" | "none" }>
  /** Today's rules over the outcomes nobody answered. */
  | Readonly<{ kind: "outcomes"; positions: readonly number[]; alsoWrote: boolean }>
  | Readonly<{ kind: "reply"; notice: ReplyNotice; alsoWrote: boolean }>;
type ReplyNotice =
  | Readonly<{ kind: "reply_not_sent" | "lower_price" | "payment_reported" | "needs_answer" }>
  | Readonly<{ kind: "short_stock"; orderId: OrderId; productIds: readonly ProductId[]; more: number }>
  | Readonly<{ kind: "without_stock"; productId: ProductId }>;
```

`chooseNoticeDecision`, pure, applies the product's order of precedence and sets `alsoWrote`. `ReplyNotice` kinds join `sellerNoticeKinds`; all open the chat on the message.

### 5.7 Reads for the apps

- **`findChatReplies(messageIds, access)`**: replies that answer these messages, without the cancelled ones.
- **`findAskedByYoyos(chatIds)`**: per chat, the pending asked by the last sent reply while no buyer message reached core after it. `findOpenQuestions`, `loadChatPendings` and `loadOrderReview` receive it as a capability and mark the point of that pending. A reply not sent or in doubt marks nothing.

## 6. Domain and typing

```ts
type ReplyFacts = Readonly<{ language: BuyerLanguage | "other"; alsoForSeller: boolean; complaint: boolean; waitsForSeller: boolean }>;
/** What a turn keeps of its message. No buyer text, except a catalog-like value the store does not have. */
type ReplyReading = Readonly<{
  /** `unavailable`: missing, invalid or an unread caption. `no_text`: a photo alone. */
  facts: ReplyFacts | "unavailable" | "no_text";
  intent: "requests" | NoIntentReason | "not_sales" | "unsure" | null;
  payment: "yes" | "no" | "unsure" | null;
  lowerPrice: boolean;
  unavailable: readonly UnavailableChoice[];
}>;
type UnavailableChoice =
  | Readonly<{ kind: "value"; productId: ProductId; attribute: string; value: string }>
  | Readonly<{ kind: "combination"; productId: ProductId; values: readonly Readonly<{ attribute: string; value: string }>[] }>
  | Readonly<{ kind: "photo_model"; value: string }>;
type ReplyContent = Readonly<{
  language: BuyerLanguage;                       // of the fixed text; `other` and no text use the buyer's last known, then the country's
  changes: readonly Readonly<{ kind: "added" | "changed" | "removed"; variantId: VariantId; product: string; values: readonly string[]; quantity: number }>[];
  unavailable: readonly (UnavailableChoice & Readonly<{ product: string | null }>)[];
  stillMissing: readonly Readonly<{ product: string; options: readonly string[] }>[];
  question: ReplyQuestion | null;
  complete: Readonly<{ orderId: OrderId; lines: readonly ReplyLine[]; total: Money; link: string }> | null;
}>;
type ReplyQuestion =
  | Readonly<{ kind: "options"; pendingId: ChatPendingId; quantity: number; product: string; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>
  | Readonly<{ kind: "which_product"; pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }>;
type ReplyStatus =
  | Readonly<{ kind: "saved"; sendStartedAt: Date | null }>
  | Readonly<{ kind: "sent"; at: Date; externalMessageId: string }>
  | Readonly<{ kind: "not_sent"; reason: "window_closed" | "unknown_time" | "out_of_stock" | "refused" | "disconnected" | "other" }>
  | Readonly<{ kind: "in_doubt" }>
  | Readonly<{ kind: "cancelled"; reason: "seller_wrote" | "switched_off" | "superseded" }>;
```

| New concept | Why an existing one does not serve |
| --- | --- |
| `ReplyTurn` | `ChatMessageOutcome` says what the order did; a turn has a lifecycle (open, waiting, closed) and exists only with the setting on |
| `BuyerReply` | `ChatMessage` is what WhatsApp delivered through a phone; a reply exists before being sent and may never be |
| `ReplyContent` | `SuggestedQuestion` asks one thing and carries at most three values |
| `PauseMinutes` | Branded whole number, 1 to 1,440, with its parser |

An unavailable value is at most 60 characters. One with an address, an e-mail or a currency symbol is not kept and goes to the seller.

Transitions of a turn: `open → waiting | replied | closed`; `waiting → replied | closed`; `replied → closed`, or `open` when its reply is superseded. Transitions of a reply: `saved → sent | not_sent | in_doubt | cancelled`; `in_doubt → sent`.

**Times.** A buyer or seller message counts from `sentAt`, never later than `receivedAt`, and from `receivedAt` when `sentAt` is null (`incomingMessageTime`, generalized to both directions). The 24 hours are the exception: with no `sentAt` nothing is sent. «Arrived after switching on» uses `receivedAt`.

## 7. Persistence

One migration, `add_buyer_replies`. The tables are new and nothing existing is rewritten.

| Table | Columns | Rules |
| --- | --- | --- |
| `AutomaticReplySettings` | `companyId` PK, `switchedOnAt` null, `pauseMinutes` default 30, `updatedAt` | On means `switchedOnAt` is not null. `CHECK` 1 to 1,440. No row: off, 30 minutes |
| `ReplyTurn` | PK `(companyId, messageId)`, `chatId`, `reading` JSON, `state`, `replyMessageId` null, `dueAt` null, `createdAt` | FK to `ChatMessage` and `Chat` with `companyId`, cascade. FK `(companyId, replyMessageId)` to `BuyerReply`. `CHECK`: `dueAt` is null exactly when `closed`; `replyMessageId` present when `replied`. Partial index `(companyId, dueAt)` where not null; index `(companyId, chatId, state)` |
| `BuyerReply` | PK `(companyId, messageId)` (newest covered message), `id` unique, `chatId`, `orderId` null, `content` JSON, `text`, `writtenBy` (`ai`, `fixed`), `state`, `reason` null, `sendStartedAt`, `sentAt`, `externalMessageId` null, `createdAt`, `settledAt` | FK to `ChatMessage` cascade and to `Order` cascade, with `companyId`. Unique `(companyId, externalMessageId)`. `CHECK`s tie `reason` and `sentAt` to `state`. Index `(companyId, chatId, createdAt)`. At most one `saved` per chat: partial unique index |
| `ChatMessageOutcome` | New `noticeDecision` JSON null | Null keeps today's rules |
| `OrderLinkAction` | `userId` becomes nullable | `CHECK ("userId" IS NOT NULL OR "action" = 'send')`. The id is the reply's |

- A superseded reply keeps its row. If its message later is again the newest covered one, the same row returns to `saved` with new content, so one buyer message never has two replies.
- Row level security enabled and forced on the three tables, with the company default and policy of `ChatPhotoSearch`. The three are added to `company-tables.ts` and `company-data-seed.ts`.
- Definer function `automatic_replies_companies_with_due_turns(check_time)`: returns company ids only, fixed `search_path`, revoked from `PUBLIC`, granted to `core_app`, as `invoicing_companies_with_due_checks`.
- Every JSON column has a strict Zod schema, applied on write and read; a mismatch is `INVALID_STORED_DATA`.
- `BusinessFeature` needs no change: the feature is the key `automatic_replies`.

## 8. Contracts between applications

`shared/contracts/automatic-replies.ts`, version 1, strict.

| Endpoint | Access | Request → response |
| --- | --- | --- |
| `GET /api/automatic-replies/settings` | `settings.manage`, feature | → `{ version, on, availability, pauseMinutes }` |
| `PUT /api/automatic-replies/settings` | Same | `{ version, change: { kind: "switch", on } \| { kind: "pause", minutes } }` → the same response. 400 `INVALID_INPUT`; 409 `REPLY_CONNECTION_REQUIRED` or `SUBDOMAIN_REQUIRED`; 503 |
| `POST /api/messages/replies` | `chats.attend`, feature | `{ version, messageIds }` (1 to 100, of any chats of the company) → `{ version, replies: [{ id, messageId, text, at, state, reason }] }`. `state` is `sending`, `sent`, `not_sent` or `in_doubt`; `at` is `sentAt` or the creation time |

- `askedByYoyos: z.literal(true).optional()` joins the points of `message-questions.ts`, `current` of `chat-pendings.ts` and `reviewPointSchema` of `order-review.ts`.
- Unknown message ids are ignored, as the other message endpoints do. Feature off is 403 `FEATURE_OFF`.
- The web reads and saves the settings through its route loader and action, over the same use cases.

## 9. Events and cross-feature integration

| Event | Payload | Published | Handled by |
| --- | --- | --- | --- |
| `buyer_reply_due` (new) | `{ companyId, chatId }`, strict parser | After the commit of the reading; by the minute job | `advance-chat-replies`: `orderingKey` chat, `groupKey` company, 4 retries from 5 s, dead letter `giveUpOnChat`, expires in 60 s (initial values, adjustable) |
| `chat_message_processed` (exists) | Unchanged | Also after a notice decision | Unchanged |

| Capability | From | To |
| --- | --- | --- |
| `openReplyReading`, `recordTurn` | `automatic-replies` | `orders`, through `createApplyChatMessageHandler(capabilities)` composed in `src/composition/event-handlers.ts` |
| `findAskedByYoyos` | `automatic-replies` | `orders` reads, composed in `src/composition/` |
| `readReplyState(chatId, messageIds)`, `settleNotice`, `recordReplyLink`, `checkoutUrl` | `orders` | `automatic-replies` |
| `findLastSellerMessageTime(chatId, excludedExternalIds)`, `findLastBuyerMessage(chatId)` | `chats` | `automatic-replies` |

`automatic-replies` depends on `orders`, `chats`, `contacts`, `products`, `catalog` and `business-features`; none depends on it.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Commit done, event lost | The turn is due two minutes after it was created and the minute job publishes it | A late reply |
| Process stops while writing | Nothing was saved; the retry plans again | A late reply |
| Process stops with the reply saved | The retry takes the last look and sends it | A late reply |
| Process stops during the send | `sendStartedAt` without a result: in doubt, never repeated | «Sin confirmar» and the notice |
| Settled, notice event lost | The turn is closed in the transaction that decides the notice, so the decision remains without a push. The handler publishes before ending and a failed publication fails the job; the retry publishes every decided and unclaimed notice of the chat | A late notice |
| The event arrives twice | The second run finds nothing due | None |

### Meeting point with the official connection

```ts
type ReplySender = Readonly<{
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Persistence>>;
  send: (reply: Readonly<{ companyId: CompanyId; replyId: BuyerReplyId; chatId: ChatId; text: string }>, signal: AbortSignal) => Promise<SendOutcome>;
}>;
type SendOutcome =
  | Readonly<{ kind: "sent"; externalMessageId: string }>
  | Readonly<{ kind: "not_sent"; reason: "refused" | "disconnected" | "other"; retryable: boolean }>
  | Readonly<{ kind: "in_doubt" }>;
```

That task replaces `notConnectedReplySender` in composition and calls `confirmReplySent`. It must also settle how Yoyos' own message comes back through the linked phone: this design excludes from «the seller wrote» any outgoing message whose id is a reply's `externalMessageId`, and the phone will have to hide that copy.

## 10. Mobile

| File (`apps/mobile/src/`) | Change |
| --- | --- |
| `features/whatsapp/domain/chat-replies.ts` (new) | `ChatReply` and the pure merge of replies and stored messages by time |
| `features/whatsapp/infrastructure/chat-replies-api.ts`, `application/load-chat-replies.ts` (new) | `POST /api/messages/replies` |
| `features/whatsapp/presentation/use-chat-replies.ts` (new) | Refresh rules of `use-chat-pendings`: open, new ids, focus, foreground and 30 s; one request at a time; a failure keeps what is shown |
| `presentation/conversation-screen.tsx`, `reply-bubble.tsx` (new) | Merged list; bubble with «Yoyos», icon, state and reason, without **Reintentar** |
| `presentation/conversations-screen.tsx`, `chat-labels.ts`, `infrastructure/sqlite-message-store.ts` | Each conversation also gives its last incoming core id; the preview is «Yoyos: …» when the reply is later than the last message |
| `components/ui/question-box.tsx`, `presentation/pending-action.tsx`, `features/orders/presentation/review-points.tsx` | «Yoyos ya le preguntó» in place of the question while `askedByYoyos`; **Preguntar** returns when another product is chosen |
| `features/automatic-replies/*` (new), `app/(tabs)/settings/automatic-replies.tsx` (new), `settings/index.tsx` | The settings screen and its row, only with `useFeature("automatic_replies")` |
| `i18n.ts` and each feature's `translations.ts` | All texts in `es` and `pt-BR` |

Replies are asked for only with the feature. A reply is placed after the message it answers when their times are equal. No SQLite migration.

## 11. Transactions and concurrency

1. **Reading:** the transaction of today, plus the turn and `noticeDecision`. If it rolls back, no turn remains.
2. **Plan, save, last look and settle** are four short transactions under `lockContact`. The AI and the sender are called with none open.
3. The per-chat order of the queue makes two runs for one chat impossible in normal operation. The contact lock, the key of `BuyerReply` and the partial unique index protect the rows if it ever happens.
4. A reading that commits during the AI call adds a newer turn. The last look sees it and supersedes the reply when the order changed.
5. The seller's edits do not take the contact lock. An edit that commits after the last look can cross with the reply; the checkout still charges the current order and refuses a changed total.
6. A seller message that has not reached core cannot stop a reply (accepted in the product).
7. Settings save in one transaction with `wakeTurns`. A switch-off that commits before the last look wins; after it, the reply has left.

## 12. Code organization

```text
apps/core/src/features/automatic-replies/
  domain/          reply-settings.ts · reply-content.ts · plan-reply.ts · option-values.ts · choose-notice-decision.ts · check-draft.ts · reply-status.ts
  application/     reply-settings.ts · advance-chat-replies.ts · republish-due-replies.ts · confirm-reply-sent.ts · find-chat-replies.ts · reply-sender.ts · events.ts · policy.ts
  infrastructure/  settings-repository.ts · turn-repository.ts · reply-repository.ts · reply-reads.ts · event-payloads.ts · writer/{writer.v1,writer-env,create-writer}.ts · not-connected-reply-sender.ts
  presentation/    settings-routes.ts · reply-routes.ts · reply-texts.ts · settings-texts.ts
  composition.ts
```

- `ReplyReading`, `ReplyFacts` and `NoticeDecision` are declared in `orders/domain/`, which produces the first two and stores the third; `automatic-replies` imports them.
- `orders` gains `domain/reply-facts.ts`, `domain/lower-price.ts`, `application/read-reply-state.ts`, `infrastructure/reader/stages/intent/intent.v4.ts`, and changes `apply-chat-message.ts`, `chat-message-handler.ts`, `seller-notice.ts`, its repository and texts, and `composition.ts`.
- Web: `app/routes/automatic-replies.tsx`, its two entries in `app/routes.ts`, the menu entry in `app/routes/private-layout.tsx`, `orders/presentation/review-points.tsx`.
- Country rules: the fixed text's fallback language comes from `buyerLanguageForCountry`. No other country rule appears.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `automatic_replies_setting_changed` | info | settings | `["companyId","userId","change","on","pauseMinutes"]` |
| `automatic_replies_setting_refused` | debug | settings | `["companyId","userId","errorCode"]` |
| `buyer_reply_planned` | info | plan | `["companyId","chatId","messageId","turns","result","hasQuestion","hasLink","waitUntil"]` |
| `buyer_reply_written` | info | write | `["companyId","replyId","writtenBy","checkFailure","writerError","model","inputTokens","outputTokens","costUsd","durationMs"]` |
| `buyer_reply_settled` | info; warn for `not_sent` and `in_doubt` | settle | `["companyId","replyId","state","reason","attempt","messageToSettledMs"]` |
| `buyer_reply_given_up` | error | dead letter | `["companyId","chatId","errorCode"]` |
| `buyer_reply_facts_missing` | warn | reading | `["companyId","messageId","promptVersion"]` |
| `buyer_replies_due_run` | info | minute job | `["companies","published","failedCompanies","durationMs"]` |

`orders_chat_message_applied` gains `replyTurn`. The push log already carries the kind of notice, which counts the new ones apart. The buyer's text, the reply, the link, unavailable values and amounts are never logged.

## 14. Tests

**Core unit**

- `test("a pause accepts 1 to 1440 whole minutes")`
- `test("switching on is refused without a connection and then without a store link")`
- `test("switching off always works")`
- `test("without a reply context the intent and the locator render the text of today")` (pinned model text)
- `test("invalid facts keep the order reading and leave the facts unavailable")`
- `test("an unsure fact counts as yes")`
- `test("«el 2» fixes the second product of the last list; a quantity or a product name does not")`
- `test("a price below what the order charges is a lower price, by unit and by lot, with volume prices and promotions")`
- `test("a pending's price is compared with its cheapest fitting variant")`
- `test("every outcome kind has an effect on the plan")`
- `test("a complete order with stock gives its total and link, also with doubtful changes")`
- `test("a short line anywhere in the order stops the reply and names its product")`
- `test("the values offered fit what is known and have stock for the units asked")`
- `test("two options are asked at once only when every combination has stock")`
- `test("a question already sent is not repeated and the seller is notified")`
- `test("a partial answer asks for what is left")`
- `test("a missing combination is not said as a missing value")`
- `test("a complaint, a lower price or instructions in any covered turn stop the reply")`
- `test("one notice is chosen by precedence and says that something else was written")`
- `test("the check rejects an amount, swapped quantities, another product, a missing mark, a reordered list and a long text")`
- `test("the fixed text joins its sentences in order, in Spanish and Portuguese")`
- `test("the pause counts from the seller's last message and ignores Yoyos' own")`
- `test("a send that started and has no result is in doubt and is never repeated")`
- `test("a retryable refusal is sent again; a final one is not")`

**Core integration**

- `test("the turn is saved with the outcome or not at all")`
- `test("the same message with the setting on and off leaves the same order, pendings and marks")`
- `test("the same message twice leaves one reply and one send")`
- `test("messages of a pause get one reply when it ends, with the current order")`
- `test("a shorter pause applies to a chat already waiting")`
- `test("a reply saved is cancelled when the seller writes, and appears nowhere")`
- `test("switching off with a question saved sends the notice it had replaced")`
- `test("a newer message that changed the order gets one reply for both")`
- `test("an order edited by the seller leaves with the fixed text and current data")`
- `test("stock that runs out before the send stops the link")`
- `test("a reply leaves with the store's current link")`
- `test("a buyer message older than 24 hours, or without a time, is not answered")`
- `test("a link sent by Yoyos arms the changed order notice and leaves the review pending")`
- `test("a lost event is recovered by the minute job")`
- `test("a company never reads another's settings, turns or replies")`
- `test("the settings and replies endpoints require the feature and their permission")`
- `test("the production composition refuses to switch on and never sends")`
- `test("deleting a business deletes its settings, turns and replies")`

**Mobile**

- `test("a reply is told apart by its label and read as «Yoyos respondió»")`
- `test("a reply not sent shows its reason and no retry")`
- `test("a chat whose replies cannot be read shows the rest")`
- `test("the list previews a reply later than the last message")`
- `test("«Yoyos ya le preguntó» replaces the question until the buyer writes")`
- `test("choosing another product offers Preguntar again")`
- `test("the switch shows its reason and cannot be moved without a connection")`
- `test("a doubtful save blocks the controls until the state is read")`

**Web E2E:** `test("an administrator saves the pause while the switch is not available yet")`

**Manual:** the settings on web and on the Android emulator; the chat with replies inserted in a development database.

## 15. Limits and checks during implementation

- Nothing is sent and no turn is created in production: §5.1 refuses to switch on. The whole path runs only in tests.
- No test or script calls a paid provider. Estimates for the pull request, to be recalculated from the final prompts with `model-prices.ts`: about 1,500 input and 200 output tokens per reply, US$ 0.00025; about US$ 0.00005 more per reading for the new facts; 2 to 4 seconds for the AI text, 10 at most before the fixed text. They are estimates, not measurements, and the price table itself asks to be verified.
- The check cannot see a promise in words («te llega mañana»); only the instructions prevent it.
- A quantity in words of a third language is not recognized. The digits of the right quantity are always required.
- Check that the id of a point in `message-questions` is its pending's; if not, `findOpenQuestions` maps it.
- Check that the message trace accepts `intent-v4` without storing the new facts in a strict schema.
- An order with `stockDeducted` already took its units, so none of its lines is short.
- Assumption: an English-speaking or other buyer gets the AI's text in their language, and the fixed text in the country's.
- On merge these documents change: `message-to-order.md`, `message-reader.md`, `order-review.md`, `whatsapp.md`, `checkout.md`, `notifications.md`, `access.md`.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0
Wave 2:  T1 · T2 · T3 · T4 · T5   (in parallel, after T0)
Wave 3:  T6                       (after T1, T2 and T5)
```

Seven tasks. Why not fewer: T0 frees five parallel tasks; T1 is the reader and the photo search; T3 is settings screens; T4 is the chat and the review; T2, T5 and T6 share a folder, but any two of them together pass the 1,500 lines with their tests, T2 and T5 advance in parallel, and T6 needs both finished. At most four agents run tests at once on this machine, so T5, which nobody else waits for but T6, starts when the first slot is free.

`orders/composition.ts` is touched by T1, T2 and T4, each in its own block; `event-handlers.ts` by T1 and T6; `automatic-replies/composition.ts` starts in T0 and each task adds its own exports.

### T0. Schema, types and contracts of automatic replies

**Scope:** the migration of §7, its row schemas, the read of the settings, account deletion and seed; the feature key; the types of §6 with their schemas and transitions; `ReplySender` with `notConnectedReplySender`; the contracts of §8.
**Out of scope:** use cases, routes, screens.
**Acceptance criteria:**
1. The migration applies on a copy of the current schema and existing `OrderLinkAction` rows stay valid; a row without a user and with `copy` is rejected.
2. Company A cannot read or write the three tables of company B.
3. Deleting a business with settings, a turn and a reply leaves none.
4. `pnpm features:switch list` shows `automatic_replies`, off.
5. A second `saved` reply in one chat is rejected.
**Tests:** isolation and deletion of §14; transitions; feature command list.
**Files:** modifies `apps/core/prisma/schema.prisma`, `business-features/domain/feature.ts`, `business-features/composition.ts`, `account-deletion/infrastructure/company-tables.ts`, `tests/support/company-data-seed.ts`, `shared/contracts/{message-questions,chat-pendings,order-review}.ts`; creates the migration, `automatic-replies/domain/{reply-settings,reply-content,reply-status}.ts`, `application/reply-sender.ts`, `infrastructure/{not-connected-reply-sender,settings-repository}.ts`, `composition.ts`, `orders/domain/{reply-facts,notice-decision}.ts`, `shared/contracts/automatic-replies.ts`; pattern: `20261230045439_add_chat_photo_search`.
**Review:** own — company isolation, migration and web-mobile contracts.
**Depends on:** nothing.

**Implementation notes:** index the foreign keys that a parent delete or a lookup reads, `ReplyTurn (companyId, replyMessageId)` and `BuyerReply (companyId, orderId)`; the function of companies with due turns filters on `dueAt` without a company, so give it a partial index that leads with `dueAt`, or show with `EXPLAIN` that the partial `(companyId, dueAt)` index is enough; the migration sets a `lock_timeout`, and the `CHECK` on `OrderLinkAction` is added `NOT VALID` and validated in a separate statement.

### T1. The reader tells the reply facts and leaves a turn

**Scope:** §5.2 whole: `intent-v4`, the list choice, the payment screenshot, `lowerPrice`, the unavailable choices, the turn in the transaction and the publication of `buyer_reply_due`; the implementation of `openReplyReading` and `recordTurn`.
**Out of scope:** what is done with a turn; the handler of the event; evaluations with the real AI.
**Acceptance criteria:**
1. With the setting off, the rendered instructions and input of every stage and of the locator equal the pinned ones of today, and there is no turn (AC 21).
2. The same message with the same simulated answers leaves equal order, pendings and marks with the setting on and off (AC 34).
3. After a list of two sent by Yoyos, «el 2» completes or advances the second product; «quiero 2» does not (AC 6).
4. A valid order answer with invalid facts saves the order and a turn with unavailable facts (AC 32).
5. «Blanco en M», with white in S and L and M only in black, leaves the combination Blanco · M (AC 5).
6. «2 por 60» is a lower price at S/ 70.00 and not with a promotion at S/ 60.00 (AC 27).
**Tests:** those of §14 on facts, versions, list, prices, and the first two of integration.
**Files:** modifies `orders/application/{apply-chat-message,chat-message-handler}.ts`, `orders/application/reader/{run-reading,load-reading-context}.ts`, `orders/domain/reader/readings.ts`, `orders/infrastructure/reader/stages/intent/{versions,intent-parser,render-intent-input}.ts`, `orders/composition.ts`, `products/application/identify-products-in-image.ts`, `products/infrastructure/product-matching/product-locator.ts`, `src/composition/event-handlers.ts`; creates `intent.v4.ts`, `orders/domain/lower-price.ts`, `automatic-replies/infrastructure/turn-repository.ts`, `automatic-replies/application/events.ts`; pattern: `intent.v3.ts`.
**Review:** own — prices, and the transaction and order of the reading.
**Depends on:** T0.

**Implementation notes:** `openReplyReading` reads the setting first and stops there when it is off, so a business without the feature pays at most one read by key per message; with it on, the last list and the sent replies come in one bounded round, not one query per reply.

### T2. What Yoyos answers and what the seller is told

**Scope:** §5.3 and §5.6: `planReply`, the option values, the fixed texts, `readReplyState`, the notice decision, `claimNotice`, and the new notices with their texts.
**Out of scope:** the AI, saving and sending.
**Acceptance criteria:**
1. Two black polos in M at S/ 35.00 give a content with S/ 70.00 and the link, also with a «Con duda» change (AC 1, 2).
2. A black polo with M only in white does not offer M; size and color with S out of stock in red are asked one by one (AC 26).
3. A polo without stock and a new cap give no reply and a notice that names the polo (AC 18).
4. The fixed text of a new cap, a variant that does not exist and a missing size has the three sentences, the question last (AC 40).
5. A short product and a question give one notice, the stock one, ending in «También escribió algo más.» (AC 38).
6. A message without a turn gets the notice of today.
**Tests:** those of §14 on the plan, fixed texts and notices.
**Files:** modifies `orders/domain/seller-notice.ts`, `orders/infrastructure/chat-message-notice-repository.ts`, `orders/application/describe-chat-message-notice.ts`, `orders/presentation/seller-notice-texts.ts`, `orders/composition.ts`; creates `automatic-replies/domain/{plan-reply,option-values,choose-notice-decision}.ts`, `automatic-replies/presentation/reply-texts.ts`, `orders/application/read-reply-state.ts`; pattern: `orders/domain/seller-notice.ts`, `orders/presentation/suggested-question-texts.ts`.
**Review:** own — totals, prices and stock said to a buyer.
**Depends on:** T0.

**Implementation notes:** `readReplyState` reads the variants, stock and prices of all the lines and pendings in one query each, never one per line; the replies it reads for `asked` and `denied` are limited to the live pendings and the open order, not the whole chat.

### T3. The «Respuestas automáticas» setting on web and mobile

**Scope:** §5.1, its endpoints, the web page and menu entry, the mobile screen and row, all their states and texts, and the E2E test.
**Out of scope:** replies in the chat.
**Acceptance criteria:**
1. Without the connection, the switch reads «Aún no disponible», a direct request gets 409, and a pause of 45 minutes is saved (AC 23).
2. With a simulated connection and no store link: «Elige primero el link de tu tienda» and its action.
3. 0 minutes, 25 hours and 1.5 minutes show «Elige entre 1 minuto y 24 horas.» and keep what was typed.
4. A lost answer shows «No sabemos si se guardó. Verificando…» and then the real state.
5. A seller, and a business without the feature, get no entry, page or endpoint (AC 22).
**Tests:** those of §14 on settings, endpoints, the two mobile ones and the E2E.
**Files:** modifies `apps/core/app/routes.ts`, `app/routes/private-layout.tsx`, `app/locales.ts`, `src/app.ts`, `src/composition/{page-permissions,route-permissions}.integration.test.ts`, `apps/mobile/src/app/(tabs)/settings/index.tsx`, `apps/mobile/src/i18n.ts`; `automatic-replies/infrastructure/settings-repository.ts` (writes and `wakeTurns`); creates `automatic-replies/application/reply-settings.ts`, `presentation/{settings-routes,settings-texts}.ts`, `app/routes/automatic-replies.tsx`, `apps/mobile/src/features/automatic-replies/*`, `apps/core/tests/e2e/automatic-replies.spec.ts`; pattern: core `dispatch-sender/`, web `app/lib/use-catalog-link.ts`, mobile `delivery-settings-screen.tsx`.
**Review:** own — permissions and web-mobile contract.
**Depends on:** T0.

### T4. Replies in the chat and «Yoyos ya le preguntó»

**Scope:** §5.7, `POST /api/messages/replies`, the changes of §10 on the chat and the list, and the mark in the box, the pending action, the order detail and the review on web and mobile.
**Out of scope:** creating replies; tests insert them.
**Acceptance criteria:**
1. The four visible states and each reason appear with their texts; a cancelled reply does not (AC 10, 16, 24).
2. With a sent question for the size, the four places read «Yoyos ya le preguntó»; after a buyer message, or with a reply not sent, they offer the question (AC 33).
3. If the endpoint fails, the chat shows its messages and tries again in 30 s.
4. A company asking with another's message ids gets nothing (AC 25).
5. The list shows «Yoyos: …» when the reply is the latest.
**Tests:** the first six of mobile, and integration of the endpoint and of the mark.
**Files:** modifies `orders/application/{find-open-questions,load-chat-pendings,load-order-review}.ts`, `orders/presentation/{order-review-json,review-points}`, the message routes, `orders/composition.ts`, `src/app.ts`, and the mobile files of §10; creates `automatic-replies/application/find-chat-replies.ts`, `infrastructure/reply-reads.ts`, `presentation/reply-routes.ts`; pattern: `use-chat-pendings.ts`, `chat-pendings-api.ts`.
**Review:** own — web-mobile contract and company isolation.
**Depends on:** T0.

**Implementation notes:** the conversations list asks for replies once per refresh, in groups of at most 100 ids, on focus and not on every stored batch of a history sync; the chat asks only for the messages it shows; `findAskedByYoyos` is one set-based query for all the chats and pendings of the response.

### T5. Writing the text and checking it

**Scope:** §5.4 except the fixed text: the `writeReply` port, its prompt, configuration and adapter, `checkDraft`, the final text with the total and the link, and the move of the structured model client to `shared`.
**Out of scope:** deciding what to say, saving and sending; paid calls.
**Acceptance criteria:**
1. Each wrong text of AC 11 is rejected: «S/ 30.00» for S/ 35.00, «Total: S/ 35.00» for two polos, «2 polos a S/ 70.00 cada uno», swapped quantities, another product, and a missing total or link.
2. «Polo básico no viene en M» is rejected when only the combination Blanco · M is missing (AC 5).
3. A right text in Spanish and one in Portuguese pass, with the total and link put by core.
4. The reader works as before with the moved client, with its pinned model texts unchanged.
5. No provider key, a timeout and an invalid answer each give a `WriterError`; the fake writer is refused in production.
**Tests:** those of §14 on the check; the adapter with a fake client.
**Files:** modifies `orders/infrastructure/reader/runtime/*` (move and imports); creates `src/shared/infrastructure/structured-model/*`, `automatic-replies/domain/check-draft.ts`, `application/write-reply.ts`, `infrastructure/writer/*`; pattern: `orders/infrastructure/reader/runtime/{stage-config-env,stage-adapter}.ts`.
**Review:** own — amounts said to a buyer and an external integration.
**Depends on:** T0.

### T6. The pause, the last look and the sending

**Scope:** §5.5 whole: `advanceChatReplies`, its repositories, the pause, the last look, the settlement, the link action, the dead letter, the minute job and `confirmReplySent`.
**Out of scope:** any real sender.
**Acceptance criteria:**
1. The seller writes at 10:00 and the buyer at 10:05 and 10:07: nothing before 10:30, then one reply with both products by 10:31 (AC 8, 9).
2. With the writer failing, the buyer gets the fixed text and the seller no notice for it.
3. The same message twice, or a stop at each step of §5.5, leaves one reply and at most one send (AC 15).
4. A refused send, one without an answer and one after 24 hours end in their state with one notice (AC 16, 17).
5. Seller message, switch-off, short stock, new link and changed order between saving and sending behave as the table of §5.5 (AC 10, 18, 31, 35).
6. In the production composition, a buyer message calls no writer and no sender (AC 23).
7. The 40 acceptance criteria of the product are each covered by a named test, listed in the pull request.
**Tests:** the rest of §14.
**Files:** modifies `orders/infrastructure/order-review-repository.ts`, `orders/application/record-link-action.ts`, `chats/composition.ts`, `chats/infrastructure/chat-repository.ts`, `src/composition/{event-handlers,scheduled-jobs}.ts`, `automatic-replies/composition.ts`; creates `automatic-replies/application/{advance-chat-replies,republish-due-replies,confirm-reply-sent,policy}.ts`, `infrastructure/{reply-repository,event-payloads}.ts`, `tests/support/simulated-reply-sender.ts`; pattern: `invoicing/application/{send-tax-submission,run-due-tax-submission-checks}.ts`.
**Review:** own — concurrency, idempotency, money and an external integration.
**Depends on:** T1, T2, T5.

**Implementation notes:** `findLastSellerMessageTime` is a top-1 read over the existing `(companyId, chatId, sentAt, id)` index, which decides what a null `sentAt` means and excludes only the ids of recent replies; the AI, the search of mentioned products and the sender run outside any transaction; the minute job wakes and republishes with one statement per company, in bounded batches.

### Final verification

- `scripts/ci.sh` on the integration branch, and the setting-off comparison of T1 once more after the merge of T6.
- On web and on the Android emulator: the setting without a connection, and a chat with one inserted reply per state, in Spanish and Portuguese.
- The pull request says that nothing is sent yet, that it is untested with the real AI, and the estimates of §15 marked as estimates.

## 17. Open items and questions

1. **How long is what the reader told about a message kept?** The product document does not list it. It is a few yes/no facts, the reason of the message and, at most, a value the store does not sell («XL»).
   - **(Recommended) As long as the message, like its outcome.** It explains why Yoyos did or did not answer, and nothing new has to run.
   - Delete it when the turn closes. Less data, but a wrong silence cannot be explained afterwards.
2. **What does Yoyos do with a photo that matches several products and has a caption?** Today that caption is not read, so Yoyos cannot know whether it carries a complaint or a discount request.
   - **(Recommended) No reply; the seller gets today's notice.** No cost and no risk. Those buyers keep waiting for the seller, although a photo without a caption gets the list.
   - Read the caption when the setting is on. More buyers get the list, but it adds an AI call per photo and contradicts «within the same readings».

Decided unless objected:

- The end of a pause has a precision of one minute.
- A burst of messages gets one reply when the first had not left yet.
- A message that leaves something for the seller never gets the link; Yoyos only asks what the buyer can still answer.
- The AI answers sentence by sentence, and any doubt of the check uses the fixed text.
- If the process stops during a send, the reply is «Sin confirmar» and is never repeated, even if it did not leave.
- The link sent by Yoyos is recorded as a link action without a person.
- The setting has no conflict control: the last save wins.
- Replies are not stored on the phone; without a connection the chat shows only its messages.
- The simulated sender exists only in the tests folder, and there is no environment switch.
- The client of the AI provider moves from `orders` to `shared`.

Deferred with real risk: the official connection, how Yoyos' own messages and WhatsApp Business automatic messages come back through the phone, and the evaluations of `intent-v4` and the writer with the real AI.
