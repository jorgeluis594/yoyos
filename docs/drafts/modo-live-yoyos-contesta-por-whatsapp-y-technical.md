# Modo live, Yoyos answers buyers on WhatsApp: technical design

**Status:** draft with open questions. The Android background spike has not reported yet: what depends on it is isolated in [section 15](#what-rests-on-the-android-spike) and no task starts before its result. Based on [the product definition](modo-live-yoyos-contesta-por-whatsapp-y.md). Base: `modo-live-yoyos-contesta-por-whatsapp-y` at `c81a3e454`.

## 1. Technical goal

A buyer's message registered by a phone with «Modo live» on ends in an answer sent by that phone, in a notice, or in nothing. Core decides the answer in the same transaction that changes the order, the phone asks for it, core checks it again at that moment, and the phone sends it once with the sender that exists.

```text
WhatsApp ─▶ native inbox ─▶ phone (SQLite) ─POST /api/messages─▶ core ─message_created─▶ applyChatMessage
                                                                                          │ one transaction: order + pendings + outcome + ChatAnswer
phone ◀─POST /api/live-mode/answers/next (held up to 20 s): checks the answer again ──────┘
  │ drains the inbox, checks its own rows and inserts the outgoing row (unique per buyer message) in one local transaction
  ├─▶ sendText (existing queue) ─▶ buyer
  └─▶ POST /api/live-mode/answers/:messageId/result ─▶ «No se envió una respuesta» / «Respuesta sin confirmar» when it failed
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Who decides | Core decides whether there is an answer and what it says. The phone never composes a text or judges an order. |
| When it is decided | Inside the transaction of `applyChatMessage`, after the order is computed. An answer cannot exist without the order change it describes. |
| Channel | The phone asks; core never calls the phone and no data push is used. The phone asks only while it has something to wait for: after registering a buyer message, on connecting, on opening the app and after each answer. The request is held up to 20 s, so waiting needs no timer on the phone. |
| After turning it off | The same request serves the orders still being built. When none is left core answers `off`, the phone clears its state and asks no more. A phone that never turned it on never asks. |
| Never twice | Three keys: one `ChatMessageOutcome` and one `ChatAnswer` per buyer message in core, and one local outgoing row per buyer message on the phone. |
| Last check | Core checks when it hands the answer over; the phone checks its own rows when it inserts it. Section 11 says what each one covers and the window left. |
| Automatic messages | One pure function in core, `isAutomaticMessage`. The phone does not classify messages. |
| Order state in an answer | A digest of lines, delivery and total. The text is rendered from the saved order at hand-over, never stored at decision time. |
| Notices | They reuse `ChatMessageOutcome`, `claimNotice` and the push that exists, with two new outcome kinds. The push `data` does not change, so installed apps show the new notices. |
| Link taken | The phone's existing record of taken links (`link-actions`, `send`) also covers Yoyos's links. |
| Installed apps | No field is added to any existing response. New reads are new endpoints; the link message text changes inside the same `text` field. |
| Reader | A new version of the intent stage, `intent-v2`, adds one boolean, `needsReply`. The other stages do not change. |
| Where the code lives | Core: inside `features/orders`, which owns the order, the pendings, the outcomes and the notices. A separate feature would need a cycle with it. Phone: inside `features/whatsapp`. |
| Initial values, adjustable | `ANSWER_TIME_LIMIT_MINUTES=30`, `AUTOMATIC_MESSAGE_WINDOW_SECONDS=5`, `ANSWER_HOLD_SECONDS=20`, `ANSWER_HOLD_CHECK_MS=500` |

## 3. Verified current state

Core paths are under `apps/core/src/features/`, mobile ones under `apps/mobile/src/features/whatsapp/`.

| Piece | Location | State |
| --- | --- | --- |
| Applying a message | `orders/application/apply-chat-message.ts` | Reads outside the transaction, decides again under the contact lock, saves order, pendings and outcome together. Skips outgoing and empty messages without an outcome. Extended |
| Per-chat queue | `orders/application/chat-message-policy.ts` | FIFO per chat, 8 retries, 85 s per attempt. Unchanged |
| Outcomes and notice choice | `orders/domain/chat-message-outcome.ts`, `seller-notice.ts` | Strict JSON read only by core. Extended |
| Notice claim and texts | `orders/infrastructure/chat-message-notice-repository.ts`, `orders/presentation/seller-notice-texts.ts` | One notice per message (`noticeSentAt`), addressed to `registeredBySessionId`. Claim unchanged, texts extended |
| Suggested questions | `orders/domain/suggested-question.ts`, `reader/check-questions.ts`, `presentation/suggested-question-texts.ts` | `which_variant` asks for one attribute. Extended |
| Link message | `orders/application/load-order-link-message.ts`, `presentation/order-send-message-texts.ts` | One-line text, used by `GET /api/orders/:orderId/link-message` and by `sendUrl` (`checkout-link-json.ts`). Extended |
| Ended pendings | `loadChatState` in `apply-chat-message.ts`; `application/reader/load-reading-context.ts` | By reading the code: `loadChatState` keeps only the alive pendings, so `endedPendingsOf` never finds an ended one. Not yet confirmed by a test |
| Intent stage | `orders/infrastructure/reader/stages/intent/` | `intent-v1`. `no_intent` has the reasons greeting, thanks, question, payment_report and other; `other` mixes complaints with small talk, and a question next to an order is not reported |
| Message registration | `chats/application/register-mobile-message.ts`, `shared/contracts/whatsapp-messages.ts` | First write wins; stores the registering session and `sentFromAppByUserId`. Extended |
| Scheduled jobs | `apps/core/src/composition/scheduled-jobs.ts` | Every-minute jobs over all companies exist (`delete-expired-wallet-payments`) |
| Phone sender | `application/send-message.ts`, `send-order-link.ts` | Stores the row, then sends in one serial queue; a closed app leaves `sending`, recovered as in doubt or sent. Extended |
| Phone inbox and sync | `application/drain-inbox.ts`, `reception-lifecycle.ts`, `sync-messages.ts` | Native event → drain → SQLite → registration in arrival order. Retries and the continuation of a full batch use `schedule`, today `setTimeout` |
| Local database | `infrastructure/local-database.ts` | Schema 9; an app that does not know the version refuses the file |
| Automatic messages of the store | — | Not verified how they arrive, or with what mark |

## 4. Gaps this design closes

1. Nothing in core knows that a phone wants its buyers answered (5.1, 7).
2. Nothing decides an answer from what a message did to the order (5.2, 6).
3. The phone cannot learn that an answer is ready (5.3, 8).
4. No record says that Yoyos wrote a message, nor that a buyer message was answered (7, 10).
5. A failure on the phone never reaches core, so it gives no notice (5.4).
6. An answer nobody collects would leave the buyer waiting in silence (5.5).
7. The reader does not say that a message also waits for a reply (6).
8. A detail that arrives after its pending ended is read as nothing (5.2, step 1).
9. The link message has no summary, and the question asks for one option only (5.6).

## 5. Use cases

All are owned by `orders` in core unless stated. `access` carries company, person and `sessionId`, always from the session, never from the body.

### 5.1 The switch

**`turnOnLiveMode`** — input `{ id: LiveModeId }`, created by the phone. Errors: `STORE_LINK_REQUIRED`, `PERMISSION_DENIED`, `PERSISTENCE_UNAVAILABLE`.

1. Refuse without `orders.sell` (the route already asks for `chats.attend`) or without a store link (`checkoutUrl`).
2. In one transaction, lock the session's `LiveMode`. The same `id` still on returns it unchanged, so a repeated request is safe.
3. Otherwise delete the previous row, with its `LiveChat` rows, and insert the new one with core's time. Every chat is attended again.

**`turnOffLiveMode`** — input `{ id, secondsAgo, finishOrders }`. `finishOrders: true` is the switch: it sets `turnedOffAt = now − secondsAgo`, because the phone may have been offline. `false` is unlinking or a cancelled turn-on: it deletes the row and its waiting answers. An unknown `id` succeeds.

**`endLiveModeOf(userId)`** — capability called by `team` in the transaction that deactivates a person; deletes their rows. Sign-out needs nothing else: the row falls with the session.

**`stopLiveChat`** — input `{ accountId, chatId }` as the phone knows them. The seller wrote from Yoyos: marks the chat stopped (`seller_in_app`), deletes its answers not handed over, sends no notice. Repeating it changes nothing.

**`loadLiveMode`** — returns the session's state and the count of products with something sold out. The count is a new capability of `products`, `countProductsWithSoldOutVariant()`: distinct offered products (active, not hidden) with an active variant at 0 or less. If only the count fails it is `null`.

### 5.2 `applyChatMessage` (existing, changes)

1. **Ended pendings.** `ChatState` keeps the stored set beside the alive one. `loadReadingContext` receives the stored set; the legacy reading and the early checks keep the alive one. First a test that fails.
2. A skipped incoming message (no readable text) records `no_intent` when the chat is attended, so the phone does not keep waiting for it.
3. After the order, the pendings and today's outcomes are computed, and before `recordOutcome`:
   1. `loadAttendance(message)` returns the `LiveMode` of the registering session and the chat's `LiveChat`, after applying the stop rule of 6.3. It returns null, and nothing below runs, when there is none or the person has no active access.
   2. `decideAnswer` (6.2) says answer, notice, today's notice or nothing.
   3. When this message changed the order or the pendings, delete the chat's waiting answers that were never handed over. They describe an earlier state.
   4. For an answer, insert `ChatAnswer` and add the outcome `answered`. For a new notice, add `unanswered`. Update `LiveChat` when the chat passes to the seller or its once-per-chat notice is used.
4. `closesLinkCycle` is computed on the final outcomes, so an answered change does not close the cycle of «Pedido #N cambió».
5. In an attended chat a product miss is stored with `silent: false`.

New dependencies: `loadAttendance`, `saveAnswer`, `deleteUnhandedAnswers`, `saveLiveChat`, `findVariantStock`, `answerTimeLimitMs`. All join the open transaction.

### 5.3 `nextAnswer`

Input none; access is the session. Output:

```ts
type NextAnswer =
  | Readonly<{ kind: "answer"; answer: HandedAnswer }>
  | Readonly<{ kind: "waiting" }>   // still reading messages of this phone: ask again now
  | Readonly<{ kind: "idle" }>      // nothing to wait for until the phone registers another message
  | Readonly<{ kind: "off" }>;      // no live mode for this session, or its last order was finished
```

1. Look for the session's oldest waiting answer. Without one, look for messages of this session sent after it was turned on, within the time limit, incoming and without an outcome.
2. While there are such messages, repeat step 1 every `ANSWER_HOLD_CHECK_MS` until `ANSWER_HOLD_SECONDS`, or until the phone closes the request. No transaction or connection is kept between looks.
3. With an answer, open a transaction, lock the contact and then the answer, and check: the chat is still attended (stop rule included), the time limit has not passed, the order is open and its digest is the stored one, the pending of a question is alive and unchanged, and the store link exists.
4. If it holds, render the text, save it with `handedAt` and return it. The phone delivers its pending results before asking, so an answer handed over and not reported was never stored there: it goes through the same check and is returned again. The phone's unique row covers any other case.
5. If it does not hold, delete it, record the notice of the table below and go to step 1.
6. With `turnedOffAt` set, no waiting answer, no unread message sent before it and no question whose pending is alive: delete the row and answer `off`.

| Why the answer no longer holds | Notice |
| --- | --- |
| The seller wrote from their messaging app | `unanswered: seller_wrote`, once per chat |
| The seller wrote from Yoyos | None |
| Past the time limit | `unanswered: too_late`, once per chat |
| The buyer confirmed or paid the order | None: they already did what the link asks |
| The order was edited or cancelled, the pending ended, or there is no store link | `unanswered: not_sent` |
| A newer answer of the same chat describes the current state | None |

### 5.4 `reportAnswerResult`

Input `{ messageId, result: "sent" | "not_sent" | "in_doubt" }`; the answer must belong to the session. The phone sends `not_sent` too when it could not store the message. It locks the answer, saves the status and, for `not_sent` and `in_doubt`, replaces the outcome `answered` with `unanswered` (`not_sent` or `unconfirmed`), then publishes `chat_message_processed` after commit. `sent` is final. A repeated report changes nothing, but publishes again if its notice is still due, which recovers a lost publication. A later `sent` (a delivery signal, or **Reintentar**) corrects the status without a second notice.

### 5.5 `expireAnswers`

Every minute, over all companies, in the shape of `delete-expired-wallet-payments`. It takes the answers past their limit that were never handed over through steps 3 and 5 of 5.3. One handed over and never reported, 5 minutes past its limit, becomes `in_doubt` with its notice. It serves the phone that is off or disconnected: the seller is told, even if the phone does not come back.

### 5.6 Texts

**`loadOrderLinkMessage`** (existing) also returns the lines, the total and whether the delivery is defined. `orderSendMessage` renders the message of the product definition from them: 5 lines at most, then the remainder. `GET /api/orders/:orderId/link-message` accepts an optional `?answerTo=<messageId>`: with an answer of the same order it uses that answer's language, otherwise the country's. The response does not change.

**`openVariantQuestion(product, known, language)`**, in `domain/reader/check-questions.ts`, is the only place that builds the question of a missing variant: `which_variant` for one attribute and the new `which_variants` for several. `check-requests.ts`, `questionOfPending` and `decideAnswer` use it, so the suggested question changes everywhere.

**Registration** (`chats`, existing): an outgoing message may carry `answerTo`. `registerMobileMessage` stores it as `answersMessageId` when that buyer message is of the same company and chat; otherwise it stores the message without the mark and logs it. A message first registered by another phone gets the mark when the sending phone registers it: the only field a second registration may fill.

## 6. Domain and typing

### 6.1 New types

```ts
type LiveModeId = Brand<string>;                      // made by the phone: makes turning on repeatable
type AnswerContent =
  | Readonly<{ kind: "question"; pendingId: ChatPendingId; since: Date; question: SuggestedQuestion }>
  | Readonly<{ kind: "order_link"; orderId: OrderId; orderState: AnsweredOrderState }>;
type AnsweredOrderState = Brand<string>;              // digest: one comparison tells whether the text still describes the order
type ChatAnswerStatus = "waiting" | "sent" | "not_sent" | "in_doubt";
type ChatStopReason = "seller_wrote" | "seller_in_app" | "second_product"; // only the first gives the stop notice
type UnansweredReason = "needs_reply" | "second_product" | "seller_wrote" | "other_price" | "no_stock" | "too_late" | "not_sent" | "unconfirmed";
```

`answeredOrderState(order)` digests the `items` and `delivery` parts of `orderRevisions` with the total in cents. The customer is left out: it is not in the text.

Two outcome kinds join `ChatMessageOutcome`: `answered { answer: "question" | "order_link" }` and `unanswered { reason, orderId | null, productId | null, silent }`. In `chooseSellerNotice`, `unanswered` goes first (none when `silent`), then `answered` means no notice, then today's precedence. Every new notice targets the message.

`IntentReading` gains `needsReply?: boolean`: the message holds something that waits for a person beyond the listed requests (a question, a complaint, a payment report). `intent-v1` does not fill it; it is then true for the reasons question, payment_report and other. A photo that shows no product and has no caption counts as `needsReply`.

### 6.2 `decideAnswer`

Pure. It receives today's outcomes, the order and pendings before and after, `needsReply`, the stated prices, the stock, the attendance and the time. The first row that applies wins:

| # | Condition | Result |
| --- | --- | --- |
| 1 | The message asked for nothing: `no_intent` without `needsReply` | Nothing |
| 2 | The chat is stopped | The first time after `seller_wrote`, if the message calls for a notice or would be answered: `seller_wrote`. Otherwise today's notice |
| 3 | The message changed the order or the pendings, and together they hold more than one product | `second_product`; the chat stops |
| 4 | Today's outcomes hold a problem other than `variant_missing`, or a «listo» | Today's notice |
| 5 | A stated price differs from the charged one, or is in another currency | `other_price` |
| 6 | `needsReply` | `needs_reply` |
| 7 | One alive pending, of one known product and without doubt, lacks only options | A question if it was never asked; otherwise today's «Falta la variante» |
| 8 | The order is open, has one product, no pending or point, and this message changed its lines | `no_stock` if stock is short for any variant; otherwise the link |
| 9 | Anything else | Today's notice, or `needs_reply` if there is none |

- An answer of rows 7 and 8 past the time limit becomes `too_late`: a notice the first time in the chat, `silent` after that.
- A pending was asked when a `ChatAnswer` of kind question exists for it, whatever its status. A deleted answer never left, so it does not count.
- The charged price is the line's unit price with its promotion, times the units the buyer spoke of. For a pending, it is the price of any variant that still fits.
- The language is the reading's; for a photo without text, the country's.
- After `turnedOffAt`, every notice of rows 3 to 9 also stops the chat, because its order passed to the seller.

### 6.3 Attendance

A chat is attended by the live mode of the session that registered the message when:

- the message was sent at or after `turnedOnAt` (whole seconds, the precision of the channel; without a date, the reception time counts);
- `turnedOffAt` is null, or the message was sent before it, or the chat has a question whose pending is alive;
- the chat is not stopped.

**Stop rule.** Whenever attendance is loaded under the contact lock (5.2 and 5.3), core looks for an outgoing message of the chat sent since `turnedOnAt` that the seller wrote, and saves the stop if there is one. Saving a `seller_wrote` stop deletes the chat's answers not handed over, and the oldest of those buyer messages takes the stop notice; without any, the next message that needs something takes it. Nothing listens to outgoing messages, so a stop does not wait behind the chat's queue. The seller wrote it when it has no `answersMessageId`, its text is not that of an answer handed over in that chat (another phone reports it without the mark), and `isAutomaticMessage` is false.

**`isAutomaticMessage(message, lastIncomingAt, windowMs)`**, in `domain/automatic-message.ts`: true when it was not sent from Yoyos and left at most `windowMs` after the last buyer message before it. If the device test finds a reliable mark, that mark replaces the comparison here, plus one field in the registration. No other place knows the rule.

## 7. Persistence

One migration, `add_live_mode`, with three tenant tables (row level security enabled and forced, `companyId` from the transaction context, composite foreign keys) and one column. It changes no existing data.

| Table | Columns | Keys and checks |
| --- | --- | --- |
| `LiveMode` | `id`, `companyId`, `sessionId`, `userId`, `turnedOnAt`, `turnedOffAt?` | PK `id`; unique (`companyId`, `id`); unique `sessionId`; `Session` cascades; `turnedOffAt >= turnedOnAt` |
| `LiveChat` | `companyId`, `liveModeId`, `chatId`, `stoppedAt?`, `stopReason?`, `stopNoticeAt?`, `lateNoticeAt?` | PK (`companyId`, `liveModeId`, `chatId`); `LiveMode` cascades; `stoppedAt` and `stopReason` both or neither |
| `ChatAnswer` | `companyId`, `messageId`, `chatId`, `sessionId`, `liveModeId`, `status`, `content` (JSON of `AnswerContent`), `language`, `orderId?`, `pendingId?`, `text?`, `expiresAt`, `handedAt?`, `createdAt` | PK (`companyId`, `messageId`), FK to the buyer's `ChatMessage`; `text` and `handedAt` both or neither; partial index (`companyId`, `sessionId`, `createdAt`) and (`expiresAt`) where `status = 'waiting'`; index (`companyId`, `chatId`) |
| `ChatMessage` | `answersMessageId?` | Composite FK to `ChatMessage`; new index (`companyId`, `registeredBySessionId`, `receivedAt`) for the look of 5.3 |

- `ChatAnswer` keeps `sessionId` and `liveModeId` without a foreign key: the fact that a message was answered outlives the session.
- An answer replaced or dropped before leaving is deleted. The message's outcome already prevents a second reading.
- The companies with due answers are read across tenants with a `SECURITY DEFINER` function of the same migration that returns only company ids, as `screenshot_cases` does, without `PUBLIC` execution.
- `content` is validated with Zod on write and read; a mismatch is `INVALID_STORED_DATA`.

## 8. Contracts between applications

New file `shared/contracts/live-mode.ts`, strict on both sides, `version: 1`. All routes are under `/api/live-mode`, ask for `chats.attend`, answer `Cache-Control: no-store` and enter the route permission table.

| Route | Request | Response |
| --- | --- | --- |
| `GET /` | — | `{ version, mode: { id, turnedOnAt, finishing } \| null, soldOutProducts: number \| null }` |
| `PUT /` | `{ version, id }` | `{ version, mode }`; 409 `STORE_LINK_REQUIRED`; 403 |
| `POST /off` | `{ version, id, secondsAgo, finishOrders }` | 204 |
| `POST /stops` | `{ version, accountId, chatId }` | 204, also when core does not know the chat |
| `POST /answers/next` | `{ version }` | `{ version, next }`, with the kinds of 5.3 |
| `POST /answers/:messageId/result` | `{ version, result }` | 204; 404 when core no longer keeps it, which the phone takes as reported |

`HandedAnswer = { messageId, kind: "question" | "order_link", text, link: { orderId, number, url } | null }`. `messageId` is core's id of the buyer's message, which the phone already stores, so it names the chat.

**Changes to existing contracts**

| Contract | Change | Installed apps |
| --- | --- | --- |
| `POST /api/messages` request | Optional `answerTo` (uuid), only on outgoing text and never together with `sentFromApp` | They do not send it. Against an older core the new app keeps the message pending (`UNKNOWN_FIELD`), as with `sentFromApp`. The response does not change |
| `GET /api/orders/:orderId/link-message` | Optional query `answerTo`; the text has several lines | Same response. The text stays under its 4,000 characters: each line is cut at 300 |
| `sendUrl` of the order aggregate | Same text, encoded | It is still a URL |
| Questions and review | `which_variants` is stored only in core | They receive rendered text |
| Seller notices | New kinds in core | `data` and its two targets do not change |

Deploy order: core first, then the app.

## 9. Events and cross-feature integration

No new event. `chat_message_processed` is also published by 5.3, 5.4 and 5.5 after commit, only when a notice is due. `products` exposes the sold-out count, and `orders` exposes `endLiveModeOf` to `team`.

| Failure window | What happens | Effect |
| --- | --- | --- |
| Core stops before committing the message | The queue retries; there is no order and no answer | A later answer |
| The retry finds the message processed | It returns the existing outcome | One answer |
| Core stops after handing over | The phone reports or asks again | One answer |
| The response of `next` is lost | The next request returns the same answer | One answer |
| The app closes before storing it | The next request returns it if it still holds | One answer, or a notice |
| The app closes after storing it | `recoverInterrupted` settles the row as in doubt or sent; it is never sent again by itself; the phone reports it | Notice in doubt |
| The report is lost | The phone repeats it; past the limit, the job marks it in doubt | A notice, late |
| The notice publication fails after commit | A repeated report publishes it again. For a message just read, or one settled by the job, it is lost, as today | The chat has no notice |

## 10. Mobile

### Files

| File | Change |
| --- | --- |
| `domain/live-mode.ts` | State `off`, `confirming`, `on` or `finishing`, and what the card shows from it, the connection and the last contact with core |
| `application/live-mode.ts` | Turning on and off, delivering pending changes, clearing on sign-out and unlink |
| `application/answer-buyers.ts` | The loop of asking, checking, sending and reporting |
| `application/send-message.ts` | `sendAnswer`: same queue and attempt, with the conditional insert. A text or link tapped by the seller records the chat's stop in its own transaction |
| `application/send-order-link.ts` | A row of Yoyos being resent asks for its text with `answerTo`. **Enviar link** records the stop; **Reintentar** does not |
| `application/sync-messages.ts` | Before registering messages, delivers pending changes of the switch and stops; says when a run registered a buyer message |
| `infrastructure/local-database.ts`, `sqlite-message-store.ts`, `sqlite-live-mode-store.ts` | Schema 10 and its reads |
| `infrastructure/live-mode-api.ts`, `message-api.ts` | The new routes; `answerTo` in place of `sentFromApp` for a row of Yoyos |
| `composition.ts`, `src/composition/{whatsapp-runtime,auth}.ts` | Wiring; clearing in the sign-out cleanup |
| `presentation/live-mode-card.tsx`, `whatsapp-link-screen.tsx` | The card, first on the screen, with the design system's components and the toast that exists |
| `presentation/{message-bubble,conversation-row,chat-labels,translations}` | Label «Yoyos», list prefix and spoken text, in Spanish and Portuguese |

### Local schema 10

| Object | Content |
| --- | --- |
| `whatsapp_messages.answer_to` | Core's id of the buyer message. Unique index where not null: the phone's «never twice» |
| `whatsapp_messages.answer_reported` | Last result delivered to core; a different current state is a pending report |
| `whatsapp_live_mode` | One row: id, company, person, state, when it was turned off, and whether the change was delivered |
| `whatsapp_live_stops` | Account, chat and whether it was delivered. Emptied on each turn-on |

### The loop (`answer-buyers`)

It runs once at a time, while the state is `on` or `finishing` and WhatsApp is connected. It starts on: a sync run that registered a buyer message, WhatsApp connecting, reception starting, returning to the foreground, turning on, and a pending report.

1. Drain the inbox and run the sync, which delivers the switch, the stops, the messages and the pending results.
2. Note the highest local arrival number and ask `answers/next`.
3. `off` clears the local state and ends; `idle` ends; `waiting` returns to step 1 at once.
4. With an answer: discard it and return to step 1 if more than 40 s passed since the request began. Drain the inbox again.
5. Insert the outgoing row in one local transaction, only if: the switch is still that one, the chat is not stopped here, no row has that `answer_to`, and the chat has no outgoing row of the seller that is unregistered or arrived after step 2. If the last condition fails, return to step 1: core judges that message. If the row already exists, only its result is reported.
6. Wait for the attempt to finish, report the result and return to step 1.

One answer is asked for at a time, so none waits in the send queue behind another. A network failure ends the loop and leaves one retry in `schedule`, with the sync's backoff; any of the starting events also resumes it.

| Situation | Decision |
| --- | --- |
| Turning on, no connection | Back to `off` with the message; an undelivered `off` of that id is kept, so core cannot stay on alone |
| Turning on, no reply in 10 s | «Verificando…». The request goes on; on reopening the app, `GET /` settles it |
| Turning off, no connection | `finishing` at once; delivered before any later message is registered |
| Unlinking | Local state cleared and `off` with `finishOrders: false` pending |
| Sign-out | Local state cleared. The core row falls with the session; if core was not reached, the new session is another one and starts off |
| `401`, `403` or another session | The loop ends without a retry |
| The row cannot be stored | `not_sent` is reported from memory; if that also fails, the job of 5.5 tells the seller |

## 11. Transactions and concurrency

**Lock order**, the one that exists: contact, order, pendings, outcome. `LiveChat` and `ChatAnswer` go last. The buyer's message, `next`, the job and `stops` take the contact lock first, so two of them never decide about one chat together.

**Where each guarantee is checked**

| Guarantee | Where | What remains |
| --- | --- | --- |
| One buyer message, one answer | Keys of the outcome and of `ChatAnswer` in core; unique `answer_to` on the phone, written before the first attempt | Nothing on our side. A **Reintentar** reuses the WhatsApp identity, as today |
| Two phones | The message keeps the session that registered it first; only that session receives the answer | Nothing |
| Nothing answered that is not saved | Answer and order in one transaction; text rendered from the saved order | Nothing |
| The seller wrote from their messaging app | Inbox drained and registered before asking; drained again before inserting; core applies the rule | A message WhatsApp has not yet delivered to this phone |
| The seller wrote from Yoyos | Same local transaction that inserts either message | Nothing up to the insert |
| The order changed | Digest compared under lock at hand-over | A change between hand-over and WhatsApp accepting the text |
| Too late | Core at hand-over; the phone discards an answer older than 40 s | At most the 40 s and one send attempt (30 s) |

**The window.** Between hand-over and WhatsApp accepting the message there is one local transaction and one send, about a second with a good connection. A change of the order there goes out with the earlier summary; the link always shows the current order, and the next change is answered or notified. Closing it would need a lock on the order while a phone sends.

**Quick messages.** An answer not handed over is replaced by the next message that changes the order. One already handed over is treated as sent and the next message gets its own.

## 12. Code organization

New files in `apps/core/src/features/orders/`:

| Layer | Files |
| --- | --- |
| `domain/` | `live-mode.ts`, `chat-answer.ts`, `decide-answer.ts`, `automatic-message.ts` |
| `application/` | `live-mode.ts`, `next-answer.ts`, `report-answer-result.ts`, `expire-answers.ts` |
| `infrastructure/` | `live-mode-repository.ts`, `chat-answer-repository.ts`, `reader/stages/intent/intent.v2.ts` |
| `presentation/` | `live-mode-routes.ts` |
| root | `live-mode-composition.ts`, because `composition.ts` already has 1,400 lines |

Modified in core: the files of section 3, `composition/scheduled-jobs.ts`, `composition/route-permissions.integration.test.ts`, `app.ts`, and one capability in each of `products`, `team` and `chats`. Mobile files are those of section 10. The web gets no new code: `sendUrl` and the questions already arrive rendered.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `live_mode_changed` | info | 5.1 | `["companyId","userId","liveModeId","state"]` |
| `chat_answer_decided` | info | After the commit of 5.2 | `["companyId","messageId","chatId","result","reason","language"]` |
| `chat_answer_handed_over` | info | 5.3 | `["companyId","messageId","kind","sinceMessageMs","again"]` |
| `chat_answer_dropped` | info | 5.3, 5.5 | `["companyId","messageId","reason"]` |
| `chat_answer_finished` | info; warn for `not_sent` and `in_doubt` | 5.4, 5.5 | `["companyId","messageId","kind","result","sinceMessageMs","source"]` |
| `live_chat_stopped` | info | 5.1, 5.2, 5.3 | `["companyId","chatId","reason","secondsAfterBuyer"]` |
| `answer_mark_ignored` | warn | Registration | `["companyId","messageId"]` |
| `chat_answer_expiry_failed` | error | 5.5 | `["errorCode","failedCompanies"]` |

`secondsAfterBuyer` lets the 5 seconds be adjusted with real data. Answer texts, buyer words, phone numbers and links are never logged. The phone keeps today's development-only diagnostics.

## 14. Tests

**Unit, core**

- `test("a detail that arrives after its pending ended reaches the reader as an ended pending")` — must fail before the fix
- `test("decideAnswer answers a complete order of one product, also with doubt")`
- `test("decideAnswer asks once per pending for every missing option")`
- `test("decideAnswer hands the chat over when the order and pendings hold two products")`
- `test("decideAnswer changes the order and notifies when the message also needs a reply")`
- `test("decideAnswer ignores a price equal to the charged one and notifies any other")`
- `test("decideAnswer notifies when stock is short")`
- `test("decideAnswer stays silent for a greeting, also in a stopped chat")`
- `test("decideAnswer gives one late notice per chat")`
- `test("isAutomaticMessage accepts a message within the window and refuses one sent from Yoyos")`
- `test("an answered message gives no notice and an unanswered one gives its own")`
- `test("the link message lists five lines, the rest as a count, and the total without delivery")` in both languages
- `test("the question names every missing option")` in both languages
- `test("intent-v2 reports a question next to an order")`

**Integration, core**

- `test("a message, its order and its answer commit together or not at all")`
- `test("a retried message keeps one answer")`
- `test("only the session that registered the message receives its answer")`
- `test("next returns the same answer until it is reported")`
- `test("next drops the answer when the seller wrote, the order changed or time ran out, each with its notice")`
- `test("an outgoing message with the text of an answer does not stop the chat")`
- `test("a newer message replaces an answer that was not handed over")`
- `test("after turning off, an order being built gets its link and then next answers off")`
- `test("turning on twice with one id keeps one live mode, and a new id attends every chat again")`
- `test("deleting the session or deactivating the person ends the live mode")`
- `test("a failed result notifies once and a repeated report does not")`
- `test("expired answers notify without the phone")`
- `test("another company cannot see or report an answer")`
- `test("the link message keeps its response shape and uses the answer's language with answerTo")`
- `test("a second registration only adds the answer mark")`

**Mobile, Jest**

- `test("an answer is stored once although core returns it twice")`
- `test("an answer is not stored when a seller message arrived after asking")`
- `test("an answer older than forty seconds is discarded and asked for again")`
- `test("the seller's text stops the chat in the same transaction")`
- `test("a send interrupted by closing the app is reported in doubt and not repeated")`
- `test("without a buyer message or a finishing order the phone does not ask")`
- `test("turning off without connection is delivered before the next message")`
- `test("turning on without connection goes back to off")`
- `test("Enviar link over an unsent answer resends it in its language and stops the chat")`
- `test("Reintentar on an answer does not stop the chat")`
- `test("schema 9 upgrades to 10 keeping its messages")`
- `test("the card shows each state, the stock line and the iPhone text")`
- `test("a message from Yoyos carries its label in the chat and in the list")`

**Web E2E:** none new. The one that reads the link message is updated.

**Reader evals:** new cases for complaint against small talk and for an order with a question, in both languages, plus the full suite of `intent-v2` against `intent-v1`.

**Pending manual checks:** product criteria 1, 14, 15, 17 and 18, on a real phone.

## 15. Limits and checks during implementation

### What rests on the Android spike

Unproven until its report arrives, with the app in the background and the screen off:

| What the design needs | Used in | If it fails |
| --- | --- | --- |
| Native events run JavaScript | Start of the loop | The foreground service must keep a JavaScript task alive (headless task) while the state is `on` or `finishing`. Core, contracts and the loop do not change |
| `fetch` completes, also held for 20 s | `answers/next` | The hold is shortened with `ANSWER_HOLD_SECONDS`. If it does not complete at all, the headless task is also needed |
| SQLite and the secure store work | Every step | The same headless task |
| `setTimeout` fires | Only retries, the continuation of a full batch and the abort of a dead request | `schedule` in `src/composition/whatsapp-runtime.ts` gets a native clock. It is the only place to change |

The normal path of an answer waits on no JavaScript timer. If the spike proves that none of this works even with a headless task, the loop would have to be native and this design goes back to review. The spike's conclusion enters T5 as scope before it starts.

### Checks

- A held request on a dead connection: it is aborted through `schedule` at 35 s, and also when WhatsApp reconnects. Verify on the device.
- The production proxy must allow a 20 s response.
- The cascade from `Session` to a table with forced row level security: covered by an integration test.
- `intent-v2` becomes the default only if no reader gate gets worse. Until then «Modo live» works with the `intent-v1` rule of 6.1: more notices, and an order with a question is answered without telling the seller.

### Left out

- Stock is checked when the answer is decided, not at hand-over: orders do not reserve it anyway.
- Another phone linked to the same number shows Yoyos's message without the label.
- The order's link action carries the person who turned the switch on, because the table requires one.
- **Deferred with real risk**, already in the product definition: voice notes are invisible, the last unit can be offered to several buyers, and WhatsApp can block the number.

## 16. Implementation plan

### Order and parallelism

```text
Spike result (gate, not a task)
Wave 1:  T1 texts and reading (core)      T2 switch and attendance (core, contracts, migration)
Wave 2:  T3 decision and notices (T1, T2)      T4 hand-over and results (T1, T2)      T5 switch on the phone (T2)
Wave 3:  T6 answering from the phone (T5)
Final verification (T3, T4, T6)
```

6 tasks, and why not fewer: T1 and T2 touch different files and free three parallel tasks. T3 and T4 together would pass 2,000 lines; they run in parallel over the tables of T2. T5 and T6 share a folder, but together they also pass 1,500 lines and separate two flows, the switch and the sending; T6 needs the local schema of T5.

Files are relative to `apps/core/src/features/orders/` (core) and `apps/mobile/src/features/whatsapp/` (mobile) unless they start at the root. Tests are the titles of section 14.

### T1. Texts and reading

**Scope:** the ended pendings, test first; `which_variants` and `openVariantQuestion`; the link message with its summary in the endpoint and in `sendUrl`; `intent-v2` with `needsReply`, its stored form and its eval cases.
**Out of scope:** `answerTo`, the live mode, making `intent-v2` the default before the paid evals are approved and pass.
**Acceptance criteria:**
1. The test of ended pendings fails on the base commit and passes with the fix: «en M» after its pending expired changes no order and gives a notice.
2. An order with 8 lines gives 5 lines, «y 3 más», the total of the whole order and the link, in the country's language. Without delivery it says «Total sin entrega».
3. «el polo negro» without size and color suggests one question with both.
4. «la quiero en M, ¿hacen envíos?» gives its request and `needsReply` with `intent-v2`; «gracias» does not.
5. The responses of `link-message` and of the aggregate pass today's schemas.
**Tests:** unit: ended pendings, link message, question, `intent-v2`; integration: response shape of the link message (without `answerTo`).
**Files:** modifies `application/{apply-chat-message,load-order-link-message,load-order-review}.ts`, `domain/{suggested-question,reader/check-questions,reader/check-requests,reader/readings,reader/masking}.ts`, `presentation/{order-send-message-texts,suggested-question-texts,checkout-link-json,order-review-routes}.ts`, `infrastructure/reader/stages/intent/{versions,intent-parser}.ts`, `apps/core/evals/cases/`; creates `infrastructure/reader/stages/intent/intent.v2.ts`; pattern: `infrastructure/reader/stages/extraction/`.
**Review:** own — order totals in a text sent to buyers, and the reader.
**Depends on:** the spike result.

### T2. Switch and attendance

**Scope:** the migration, with the function of due companies; all of `shared/contracts/live-mode.ts`; the use cases of 5.1 with their routes; `loadAttendance` with the stop rule and `isAutomaticMessage`; `answerTo` in the registration; the sold-out count; the end on deactivation.
**Out of scope:** deciding, handing over or reporting answers.
**Acceptance criteria:**
1. Turning on without a store link answers 409; repeating the same id keeps `turnedOnAt`; a new id forgets the stopped chats.
2. A message sent from the messaging app 1 s after the buyer's does not stop the chat; one at 20 s does; one from Yoyos always does.
3. Signing out or deactivating the person leaves no row.
4. With 12 products with something at 0, `GET` answers 12; hidden products do not count.
5. A registered body without `answerTo` behaves as before.
**Tests:** unit: `isAutomaticMessage`; integration: turning on twice, session deletion, text of an answer, other company, second registration.
**Files:** modifies `apps/core/prisma/schema.prisma`, `shared/contracts/whatsapp-messages.ts`, `apps/core/src/app.ts`, `apps/core/src/composition/route-permissions.integration.test.ts`, the registration in `features/chats`, one capability in `features/products` and `features/team`; creates `domain/{live-mode,automatic-message,chat-answer}.ts`, `application/live-mode.ts`, `infrastructure/{live-mode-repository,chat-answer-repository}.ts`, `presentation/live-mode-routes.ts`, `live-mode-composition.ts`; pattern: `presentation/order-review-routes.ts` and migration `20261223212406_add_message_sent_from_app`.
**Implementation notes:** (a) the new `ChatMessage` index is built with `CREATE INDEX CONCURRENTLY`, alone in its own migration file, as `20261223044158_add_order_register_shift_index` does, and only over incoming messages; the rest of the migration sets `lock_timeout`, and the new foreign key of `ChatMessage` is added `NOT VALID` and validated afterwards. (b) `loadAttendance` starts with one lookup by `sessionId` and reads nothing else when there is no live mode, so a store without «Modo live» pays one query per message. (c) The stop rule is one query over the chat since `turnedOnAt` that brings each outgoing message with the buyer message before it, never one query per outgoing message; messages without `sentAt` count by `receivedAt`.
**Review:** own — tenant tables, permissions, and contracts between web and mobile.
**Depends on:** the spike result.

### T3. Decision and notices

**Scope:** `decideAnswer`; changes 2 to 5 of 5.2; the two outcome kinds, `chooseSellerNotice` and the notice texts in both languages.
**Out of scope:** `next`, results, expiry.
**Acceptance criteria:**
1. «el polo negro en M» saves the order, the outcome `answered` and one waiting answer, with no notice.
2. Each message of product criteria 7 and 8 saves no answer and gives exactly one notice; the order's price does not change.
3. «quiero el polo negro» and «en M» leave only the link waiting.
4. An order that already had a gorra gives the second-product notice, and the chat stops.
5. With «Modo live» off, every current test of `applyChatMessage` passes unchanged.
**Tests:** unit: every `decideAnswer`, answered and unanswered notices; integration: commit together, retried message, newer message.
**Files:** modifies `application/apply-chat-message.ts`, `domain/{chat-message-outcome,seller-notice}.ts`, `presentation/seller-notice-texts.ts`, `composition.ts`; creates `domain/decide-answer.ts`; pattern: `domain/reader/decide-changes.ts`.
**Review:** own — transaction, idempotency, prices and stock.
**Depends on:** T1, T2.

### T4. Hand-over, results and expiry

**Scope:** 5.3, 5.4 and 5.5; `answerTo` in the link message.
**Out of scope:** the decision; its tests insert answers directly.
**Acceptance criteria:**
1. A request open while the message is being read returns the answer within a second of the commit.
2. An order edited, a seller message or 31 minutes drop the answer, each with the notice of 5.3; an order the buyer confirmed drops it without one.
3. Two requests at once never return different answers for one message.
4. After turning off, with a question asked and its pending alive, the request answers `idle`; once its link is reported as sent, it answers `off`.
5. `not_sent` reported twice sends one notice.
6. A phone that never returns leaves one notice per chat.
**Tests:** integration: only the registering session, same answer until reported, dropped answers, after turning off, failed result, expired answers, language with `answerTo`.
**Files:** modifies `application/load-order-link-message.ts`, `presentation/{order-review-routes,live-mode-routes}.ts`, `infrastructure/chat-answer-repository.ts`, `live-mode-composition.ts`, `apps/core/src/composition/scheduled-jobs.ts`; creates `application/{next-answer,report-answer-result,expire-answers}.ts`; pattern: `deleteExpiredWalletPaymentsJob`.
**Implementation notes:** (a) each look of `next` is one query that returns the oldest waiting answer and whether a message is still unread, in one short transaction; no lock is taken until there is an answer. (b) At most one held request per session: a new one ends the previous one, and the looks stop when the phone closes the connection. (c) When the server is told to stop, the held requests answer `waiting` at once; today `web` closes only after its open requests end and has no `stop_grace_period`, so Docker would cut them at 10 s. (d) `expireAnswers` reads due answers in bounded batches and settles each one in its own short transaction, so no contact stays locked while others are processed.
**Review:** own — concurrency, idempotency and a job over all companies.
**Depends on:** T1, T2.

### T5. The switch on the phone

**Scope:** local schema 10 complete; the state with its delivery; the card with its states, checks, stock line and iPhone text; clearing on sign-out and unlink; the label «Yoyos» in the bubble and the list; whatever the spike asks of `schedule` or of the foreground service.
**Out of scope:** asking for answers and sending them.
**Acceptance criteria:**
1. Without connection, turning on goes back to off with its message; turning off works at once and is delivered later.
2. Without a store link, or with notices off, it shows what the product definition says.
3. Signing out and in again leaves it off.
4. A row with `answer_to` shows «Yoyos» and is read «Enviado por Yoyos».
5. Every text exists in Spanish and Portuguese and the screen uses the design system.
**Tests:** Jest: turning on and off without connection, schema 10, card, label.
**Files:** modifies `infrastructure/{local-database,sqlite-message-store}.ts`, `application/{sync-messages,link-account}.ts`, `composition.ts`, `presentation/{whatsapp-link-screen,message-bubble,conversation-row}.tsx`, `presentation/{chat-labels,translations}.ts`, `apps/mobile/src/composition/{whatsapp-runtime,auth}.ts`; creates `domain/live-mode.ts`, `application/live-mode.ts`, `infrastructure/{live-mode-api,sqlite-live-mode-store}.ts`, `presentation/live-mode-card.tsx`; pattern: `infrastructure/catalog-readiness-api.ts` and `apps/mobile/src/features/notifications/presentation/notices-off-banner.tsx`.
**Review:** own — upgrade of the local database with existing messages, and the session.
**Depends on:** T2.

### T6. Answering from the phone

**Scope:** the loop of section 10, `sendAnswer` with its conditional insert, the results, the stops from Yoyos, resending a row of Yoyos in its language, `answerTo` in the registration.
**Out of scope:** the card and the core rules.
**Acceptance criteria:**
1. An answer that core returns twice is stored and sent once.
2. A seller message that arrives between asking and inserting prevents the insert; if core judges it automatic, the answer goes out in the next turn.
3. Killing the app during a send leaves one row, in doubt or sent, and its report.
4. With the switch off and nothing being built, registering messages causes no request.
5. **Enviar link** over a refused answer resends that same message in its language and stops the chat; **Reintentar** does not stop it.
**Tests:** Jest: the other titles of section 14.
**Files:** modifies `application/{send-message,send-order-link,sync-messages,ports}.ts`, `infrastructure/{sqlite-message-store,message-api,live-mode-api}.ts`, `composition.ts`, `apps/mobile/src/features/orders/infrastructure/order-api.ts`; creates `application/answer-buyers.ts`; pattern: `application/sync-messages.ts`.
**Review:** own — sending once, concurrency and an external channel.
**Depends on:** T5.

### Final verification

On a real Android phone with the final app and core: product criteria 1 to 6, 10 to 19 and 29, with the screen off in 1, 2 and 14, and with a WhatsApp Business welcome message in 17 and 18. The time from the buyer's message to the answer and how the automatic messages arrive go in the pull request.

When merging, `docs/whatsapp.md`, `docs/message-to-order.md`, `docs/message-reader.md`, `docs/notifications.md`, `docs/order-review.md` and `docs/checkout.md` take the permanent rules, and the three rules the product definition names are corrected.

## 17. Open items and questions

**Pending, not a question:** the conclusion of the Android spike (section 15).

### Questions

1. **The new reading version must be measured with paid model calls before every store uses it. Can it be run?**
   - (1) Recommended: yes, the full comparison of the two versions once, after the runner prints its estimate and the founder accepts it. Without it, a question next to an order goes unnoticed.
   - (2) Only the new cases: cheaper, but a loss in today's reading would go unseen.
   - (3) No: «Modo live» leaves with today's reading, with more notices, and an order with a question is answered without telling the seller.

### Decided unless objected

- When the seller edits or cancels an order while its answer waits, the answer is dropped and the seller gets «No se envió una respuesta». If the buyer already confirmed or paid it, nothing is sent and there is no notice.
- An answer the phone took and never reported becomes «Respuesta sin confirmar» 5 minutes after its time limit.
- A photo that shows no product and has no text, such as a payment receipt, gives the notice «Revisa el chat» in the chats Yoyos attends.
- A photo without text is answered in the language of the store's country.
- A price in another currency counts as another price.
- After turning it off, any notice in a chat with an order being built passes that chat to the seller.
- A second phone on the same number shows Yoyos's messages without the label.
- Deactivating a person ends their «Modo live»; reactivating them does not bring it back.
