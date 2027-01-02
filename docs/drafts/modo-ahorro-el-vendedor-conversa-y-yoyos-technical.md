# Orders taken in the chat after a handover: technical design

**Status:** design closed, pending implementation. Approved by the review gate on 31/12/2026; the founder confirms its answers (section 17) in the final pull request. Based on [modo-ahorro-el-vendedor-conversa-y-yoyos.md](modo-ahorro-el-vendedor-conversa-y-yoyos.md) («the product» below). Base: branch `modo-ahorro-el-vendedor-conversa-y-yoyos`, commit `3201f097a`, which includes T0 of [receiving through Meta](whatsapp-oficial-de-meta-recibir-mensaje-technical.md) («the receiving design»; its tasks are cited as R1 to R5).

## 1. Technical goal

A seller's message with the keyword opens an **order taking** for the purchase of the chat. From then on each message of the buyer leaves data in the taking, and one job per chat decides the next step: write at most three messages, save the delivery and the name in the order, register the capture as a reported payment and, when the order is fully paid with stock, send one closing. Every message leaves through one exit, which counts it.

```text
seller's message ─ keyword? ─ reader ─┐
buyer's message ─ reader / OCR ───────┼─ OrderTaking ─ buyer_reply_due ─ advanceOrderTaking
order paid, edited, cancelled ────────┘                                    │        │        │
                                                               order data  BuyerReply  TeamNotice
                                                                               │            │
                                                          sendProviderMessage + counter   push to the team
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Feature | Order taking lives in `automatic-replies`, in its own `taking/` subfolders: it shares the setting, the queue, the table of messages and the port with «Atiende solo». `orders` and `messaging-connection` do not import it |
| One queue | The existing `buyer_reply_due { companyId, chatId }`, ordered by chat. Its handler calls `advanceOrderTaking`, which returns at once for a chat without an unfinished taking, and then `advanceChatReplies`, unless a taking is in progress, that is, unfinished and not stopped. The two can never write to one chat at once |
| One table of messages | `BuyerReply` also holds the messages of a taking. Its key becomes `id`, `messageId` is null for a message that answers no buyer message (the first, a new total, the closing), and `purpose` tells which of the two shapes `content` has |
| State | Only facts are stored (`handedOverAt`, `returnedAt`, `finishedAt`); «taking», «under review», «partly paid» and «stopped» are derived from the order and the setting. Two copies of one state cannot disagree |
| Option in force | One pure function, `settingsInForce(saved, attendsSince)`, gives every reader the option that acts: nothing saved is «Solo toma el pedido», and a saved «Atiende solo» without the feature `automatic_replies` too. It is derived on reading: no job, no write, and no other check of the feature. Founder, 02/01/2027 |
| Change of option | No write on the takings. A taking is **stopped** when the option in force is not «Solo toma el pedido», or was chosen after its last handover. A new handover moves `handedOverAt`, and the taking goes on with the messages already used |
| Step by state | `planTaking(state)` is a pure function that returns the next step. The job can run any number of times: with the same state it returns the same step, and a step already done is not returned |
| Changes of the order | The transaction that changes an order marks its taking as due in one statement, and the queue is told after the commit. The minute job that exists recovers a lost publication. No new domain event and no list of publishers that the closing depends on |
| Handover | One extra stage call, only for a seller's message with the keyword and the option on. Same model, runner, trace and retries as the reader. It also reads the data the buyer gave before |
| Data in later messages | A block appended to the instructions of the intent stage, as `reply-facts-v1` does. No second call |
| Values given by the AI | Every value comes with the words it was read from. Code accepts it only if those words are in a message of the buyer, and resolves district, agency and option against the catalog. The AI never returns an identifier or an amount |
| Order data | New use cases of `orders` save the name and the delivery with the checkout's rules, without touching the customer record. One of them, `completeTakenOrder`, decides when the order counts as confirmed by the buyer and when its reports can be compared, whoever completed it |
| Capture | Registered in the same transaction that records the outcome of its message. Its payment id is the id of the message, so a repeated job cannot create another |
| Automatic confirmation | A report taken in the chat is not compared while its order lacks delivery or buyer name. When both exist, `payment_reported` is published. No new comparison logic |
| OCR | `tesseract.js` 7 with the Spanish data, in a **child process** of the worker, behind `readImageText`: whatever ends it, the worker goes on and the AI looks at the photo. Section 12.1 has license, memory and size |
| Traces | They keep which data was found, never its words. The masked text of a message hides every word taken as data (5.2) |
| Notices | A new table `TeamNotice` for notices that do not belong to one buyer message. The row is written with the decision; a unique key makes it one. Notices about one buyer message stay as they are |
| Counter | One row per number and month, incremented before each send. One exit, `sendProviderMessage`, for replies, takings and the later web inbox |
| Card in Meta | Meta documents no field that tells whether there is a payment method. Yoyos never knows it in advance: it continues after 1,000 and stops at the refusal for that reason |
| Setting contract | Changed in place in both apps, without a second version. There are no customers |
| Internal count | Read from `OrderTaking` with one query; no table or screen |
| Initial values, constants in code | Quiet wait 2 min; end of the wait after the second request, 30 min; handover context 48 h, 40 messages of the buyer and 24,000 characters; 3 payment methods; list of 10; own messages recognized by their text for 10 min; OCR 8 s per photo |

## 3. Verified current state

| Piece | Location (`apps/core/src/features/` unless said) | State |
| --- | --- | --- |
| Replies | `automatic-replies/application/advance-chat-replies.ts` | Plan, write outside the transaction, last look, mark, send, settle. Production uses `notConnectedReplySender` in `composition/event-handlers.ts` and in `replySettings` |
| Port | `automatic-replies/application/reply-sender.ts` | `ReplySender`: `connectionState`, `send({ companyId, replyId, chatId, text })`. Text only |
| Minute job | `application/republish-due-replies.ts` | Publishes chats with due `ReplyTurn` rows |
| Setting | `application/reply-settings.ts`, `shared/contracts/automatic-replies.ts` | `on`, `availability`, `pauseMinutes` |
| Reading | `orders/application/apply-chat-message.ts` | An outgoing message ends as `skipped`. `ReplyCapabilities` gives it the replies without an import |
| Payment photo | `products/application/identify-products-in-image.ts` | `paymentScreenshot` is asked only with replies on, and not without indexed products, with visual search off or with a foreign QR |
| Checkout | `orders/application/checkout.ts` | Saves buyer, delivery and confirmation together and settles the customer. `reportPayment` refuses an unconfirmed order |
| Delivery | `orders/application/{set-delivery,resolve-delivery-selection}.ts`, `orders/domain/delivery-dispatch.ts` | `resolveShippingCost`, `persistDeliveryChange` and `buyerDispatch` are reusable |
| Quotation | `delivery-settings/application/create-quotation.ts` | Writes `Quotation` and `DeliveryRate`. The buyer's total per rate is computed in `presentation/quotation-routes.ts` |
| Order of agencies | `apps/core/app/checkout-agency-choices.ts` | In the web layer |
| Matching | `orders/application/match-wallet-payment.ts`, `domain/wallet-match.ts` | Compares with the order total, only on `payment_reported` and `wallet_payment_received`. A decided or noticed report is ignored |
| «Paid» | `getPaymentSummary` | Derived. `payment_confirmed` is in the transaction, has one handler (stock) and also fires for a partial payment |
| Stock | `orders/application/{deduct-due-stock,describe-order-stock-due}.ts` | Tells «short» from «still deducting», which a minute job completes |
| Notices | `orders/domain/seller-notice.ts`, `notifications/application/send-chat-message-notice.ts` | One per buyer message, claimed in `ChatMessageOutcome` |
| Connection | `messaging-connection/` | Connects, disconnects and reads cuts. It has no sending; `openAccess` arrives with R3, and reading `messages` notices with R5 |
| Image text | — | No OCR in the repository |

Meta's pages were read on 31/12/2026: [lists][list], [text][text], [send][send], [message status][status], [errors][errors], [pricing][pricing]. What they do not state is in section 15.

## 4. Gaps this design closes

1. Nothing reads what the seller writes (5.1).
2. No place keeps data before an order exists, nor the limit per purchase (7).
3. The reader gives no name, address, district, document or agency (5.2).
4. The buyer's data can only be saved by confirming the whole checkout (5.5).
5. A capture cannot be registered before that confirmation, and nothing reads its text (5.3, 5.6).
6. A report is confirmed against a total that still lacks the delivery (5.7).
7. Nothing reacts to an order becoming fully paid (5.8).
8. A reply always answers a buyer message and is always a text (6, 7).
9. Nothing sends through Meta, counts, or learns what happened after (5.9 to 5.11).
10. Notices need a buyer message (5.12).
11. The setting has two values (5.13).

## 5. Use cases

Every use case runs in the context of the company. Persistence failures are `PERSISTENCE_UNAVAILABLE` and retried by the job. «Chat lock» is `lockContact`.

### 5.1 `readSellerMessage` (automatic-replies, new; called by `applyChatMessage`)

`applyChatMessage` replaces the early exit of an outgoing message by one capability, `onSellerMessage(message)`. With the option off, or with neither an unfinished taking nor the keyword, it answers `ignored` after one read and today's `skipped` stands.

- **Input:** the stored outgoing message. **Deps:** `findSettings` (the settings in force), `isConnected`, `findUnfinishedTakings(chatId)`, `findOwnMessages(chatId)`, `readHandoverContext(chatId, purchase)`, `readHandover(input, signal)`, `readPurchase(chatId)` (orders), `startConditions()`, `transaction`, `lockContact`, `saveTaking`, `recordOutcome`, `recordTeamNotice`, `publishReplyDue`.
- **Output:** `ignored | returned | handed_over | not_handed_over { reason }`. A reading that fails is retryable; after the retries the existing dead letter records `failed` and its notice.

1. Leave out Yoyos's own message (`isOwnMessage`, 6), history, and a message whose `receivedAt` is before the option was chosen; without a date the option is in force since the beginning. Without a connected number the keyword hands nothing over: the message follows step 2 as if it had no keyword, with no AI and no new taking.
2. No keyword as a whole word (`hasKeyword`, 6), or no connected number: if the chat has an unfinished taking, step 6 with `returned`. No AI.
3. With the keyword: `readHandover` over the message, the state of the purchase and the **handover context**. It answers `handsOver: yes | no | unsure`, the buyer's data (5.2) and the buyer's `language: es | pt | other`. The context is:
   - the buyer's last 40 messages, unmasked, and up to 10 messages of the store among them, which only help to understand and never give data;
   - from 48 hours before. If the chat had another order or taking in that time, not before the first message of the current purchase, nor before `finishedAt` of the earlier taking. An earlier purchase can go on giving its address after its capture, so its payment does not mark the end of its data;
   - at most 24,000 characters, the limit of the reader's stages; the oldest go first.
4. `no`: like a message without keyword. `unsure`: the same, plus the notice `handover_unclear`.
5. `yes`: read the purchase and decide with `decideHandover(facts)` (6): `start` or `refuse { reason }`.
6. One transaction: chat lock; stop if the message already has an outcome; write.
   - `start`: insert the taking, or continue the unfinished one of this purchase, returned or stopped: `returnedAt` is cleared, and the new `handedOverAt` ends the stop. Set `handoverMessageId`, `handedOverAt` and `dueAt = now`; merge the data, with `language` when it is `es` or `pt`; record outcome `handed_over`. With an unrecognized product, notice `started_without_product`.
   - `refuse`: outcome `not_handed_over` and notice `handover_refused` with the reason. If the taking existed, it stays as it was, returned.
   - `returned`: `returnedAt = now` on the unfinished takings of the chat handed over before this message; saved messages not yet marked as started become `cancelled`. If the current handover has not sent anything, notice `seller_wrote_first`.
7. After the commit, `buyer_reply_due`.

### 5.2 Reading the buyer during a taking (orders, changed)

`openReplyReading` returns, besides today's context, `taking: { id, asked, offered, language } | null`. It is `null` without a taking in progress or returned, and for a stopped one. With «Solo toma el pedido» and `null`, the message is read exactly as with «Apagado».

With `taking`, the intent stage uses its version with `reply-facts-v1` and the new `taking-data-v1`:

| Field of `taking-data-v1` | Content |
| --- | --- |
| `buyerName`, `recipientName`, `recipientPhone`, `phone`, `document`, `address`, `district`, `province`, `agency` | Words copied from the buyer, or null |
| `method` | `home`, `agency`, `store` or null, with its words |

- An invalid block is «nothing read» and never fails the reading of the order. `takenDataOf(answer, messages)` drops every value whose words are not in the buyer's text, and parses phone and document with the parsers of the checkout.
- The purchase itself keeps today's path.
- A message with `chosenOption` (6) costs no AI. The option is looked up in the reply that offered it. A message of another taking or of an old option is not an error: step 5.4 compares it with current data.
- The transaction that records the outcome also calls `recordTaking({ takingId, messageId, data, chosen })`: merges data (the newest value wins), stores the `ReplyTurn` and sets `dueAt = now`. If the message leaves neither an order nor a product alive, `dueAt` is instead the end of 5.4: the one of the product it declined, or the one it already had.

**`attachOrder(chatId, orderId)`** (automatic-replies, new). An order can come from the buyer («M») or from the seller, who completes the «Por resolver» in the app. Only `applyChatMessage` and `resolvePending` call it, never `recordTaking`: each inside its own transaction, which already holds the chat lock, after `saveChatOrder` and whenever it leaves an order. It does not depend on the reading context, so it also covers a stopped taking, which has no `recordTaking`:

- It gives the order to the unfinished taking of the chat that has none, also when returned or stopped, and sets `dueAt = now`. There is at most one, by its partial unique index. Without one it writes nothing.
- If that order already has its own taking (a pending that joined an order open again), that one goes on: it takes the data it lacks, and the one without order is finished and emptied.
- `resolvePending` publishes `buyer_reply_due` after its commit when something was attached. Step 1 of 5.4 then saves the data in the order, and Yoyos continues with the total, or only saves if returned. Completing in the app is not writing in the chat, so it does not return it.
- If a capture had arrived without an order (`captureWithoutOrderAt`), `applyChatMessage` records the notice `order_after_capture` instead of today's `new_order`, also for a stopped taking.
- An order created by the seller's choice gives no `order_after_capture`: they created it, and the notice of the capture already asked them to record the payment.
- **Undo** (`undo-resolution.ts`): the only product of an order cannot be undone, so an attached order never loses its taking. Undoing a declined product is covered at the end of 5.4.

**What the traces keep.** Today's masks cover runs of 7 or more digits and the address words reported by the intent stage; there is no mask for names. For a taking:

- The stored output of `taking-data-v1` is `takenFields`, the list of fields found, inside the intent output. `handover` is a new stage of the trace, with `handsOver` and `takenFields`. Neither schema has a place for words.
- Every word returned as data, whatever its field, joins the address words given to `maskPersonalData`, with the placeholder `[dato]`. It applies to the masked text of the message and to the quotes of the trace, also when the check later drops the value.
- If the block is invalid, those words are unknown: the text is not stored and the trace is `withheld`, a state that exists. The mask saved for that message is only `[dato]`. `masksOf` never masks again a message that has a mask, so its words are not stored either when it returns as context of a later message; a quote taken from it is stored empty. The reading itself uses the original text, as today.
- The handover rewrites no mask of an earlier message and stores none for it. Its trace names the messages of the context by id, as today.

### 5.3 A photo during a taking (orders, changed)

Applies from the handover until the order is fully paid, also when returned; not when stopped.

1. `readImageText(bytes, signal)` (shared images, new), then `paymentCaptureOf(text, rules)` (6). If it is a payment, no AI reads the photo; its caption goes only through the intent stage.
2. Otherwise `identifyProductsInImage` with `asksPayment`. During a taking that question is asked also without indexed products, without visual search and with a foreign QR.
3. Result: payment, product (today's path) or unknown. Unknown records `photo_unknown`, whose notice is «Revisa el chat».
4. A payment, in the transaction of the outcome and with the order locked:

| Order of the taking | Written |
| --- | --- |
| Exists and admits payments | `registerTakenCapture` (5.6); outcome `payment_captured`. Products still to complete give the notice `capture_left_products_out`; a missing delivery, `capture_without_delivery`; both, one notice |
| None | Outcome `capture_without_order`, `captureWithoutOrderAt` on the taking, notice |
| Cancelled | Outcome `capture_without_order`, notice with the order |

An OCR error, a time-out or a text without a payment go to step 2. If step 2 also fails, the retries and `failed` of today apply.

### 5.4 `advanceOrderTaking` (automatic-replies, new; worker)

- **Input:** `{ companyId, chatId }`. **Deps:** those of `advanceChatReplies` for turns, messages and notices, plus `findUnfinishedTakings`, `readTakenOrder(orderId)`, `readPurchase`, `quoteForChat`, `paymentMethods`, `saveTakenDetails`, `completeTakenOrder`, `moveDispatchDay`, `composeTakingText`, `recordTeamNotice`, `updateTaking`.
- **Output:** `ok`, or a retryable failure. After the retries the existing dead letter gives the chat up: the turns close and `reply_not_sent` is recorded. Of the takings, `message_not_sent` is recorded for the saved message and, once per handover, for each taking in progress that was due (within `replyRedeliveryMs`) and had none saved; that second one never for a returned or stopped taking. A returned or stopped taking that was due and whose order is fully paid records `closing_not_sent` once, before its `dueAt` is cleared, except when it is returned and the seller confirmed the payment by hand.

For the unfinished takings of the chat, oldest first, and with **one message per run**:

1. **Save data.** Outside any lock, `resolveDelivery(data, coverage)` (6) finds the district and `quoteForChat` gives home options, agencies in the checkout's order, pickup, each with its total. When the name or a whole delivery is new, `saveTakenDetails` (5.5). Then `completeTakenOrder` (5.5), also when it was the seller who completed the order in the web. This step runs for a returned taking; for a stopped one, only `completeTakenOrder`. A touched row whose price changed since its list saves no delivery while Yoyos can still say the new amount; in a returned taking without a capture it is saved at the current price. After a capture the amount told is kept: each message stores, per amount it says, the quoted `rateId`, price and free delivery terms (`TakingContent.quoted`), each list its district (`list.districtCode`), and `chosen` the `replyId` of the list touched. The delivery is saved with that rate (`asQuoted`: the rate's price, extra fee and way of paying, and the free delivery shown or none, never the ones active then; the order keeps its own rules on those terms; the option and agency must still be offered, an agency under any of its options). After a touch it is the newest amount told for that row from the touched list on, and a list without amounts promises nothing; without a touch, the rate the order holds, else the last told. After a capture or in a returned taking, one function (`meantDelivery`) decides which delivery the buyer means, in the current district and way of delivery, and that row is the one chosen and saved (`DeliveryFacts.meant`); before a capture nothing changes. The buyer's words (agencies only) are searched once, over the agencies offered now and the told ones that no longer are (a gone one with the current district and province unless its list was widened); an exact name wins over partial matches. 1. Words that fit exactly one: that one. 2. Several: the touched one if it is among them, else none. 3. None: the touched one if its list was of the current district, else none (not clear; the order keeps what it had). No words: that touched one, else the one the order holds, else the only one a message told. 4. The row is saved if it is still offered (an agency under any of its options, when it is still under the row's), at the told price, or the current one if no amount was told. 5. The only option or agency offered is taken without asking only when no message told the buyer a choice of the district and the order holds none; it never replaces another. A new touch clears the agency words written before it, and a handover does not bring them back. When nothing comes out, nothing is saved. A choice that is gone or unclear is told at once with `data_missing`, once per choice, datum and district, also before a fully paid order ends the taking, unless nothing is left in the district, which `district_not_covered` tells alone; while a message is left and the chat is not returned, the delivery is also asked again with its list, and the touch is kept. With nothing chosen the buyer is asked first, and the seller is told at once only if nobody will ask (returned, or paid in full or in part). The later missing data notice leaves out the datum already told and names what else is missing. A district no longer covered after a capture or in a returned taking saves nothing and records `district_not_covered`. A message that would ask nothing, because a product waits with no option to ask and hides the list, is not sent and the seller gets the missing data notice, under its own key. The checkout and the quotation tables do not change. `leaveReplies` ends only replies of «Atiende solo»: a saved message of a taking is delivered or ended by its own rules.
2. **Plan**, with the chat lock: load taking, order, pendings, turns, messages of the taking and setting, and call `planTaking` (6). Write its notices, close or hold the turns, set `dueAt` for a wait, and `finishedAt` for an end. If there is nothing to write, stop.
3. **Write** without a transaction: `composeTakingText` (the AI with its check, or the fixed text). The closing is always fixed.
   - **Several home options** are a datum, `delivery_option`, asked with their list, also after a capture; the buyer gives it by touching a row, and the words never repeat it while the list is there. Before a capture that list says its totals in any message; a message without a list does not name the option. Without a quote it is assumed missing when the district is known and nothing was chosen. If it is the only thing missing and no total was said, the total goes out at once.
   - **Language:** the last one read from a message of the buyer; before that, `data.language` from the handover; without it, the country's.
4. **Save** the `BuyerReply` with its purpose and options, with the chat lock. `BuyerReply_saved_chat_key`, which exists, allows one message waiting per chat: a run that finds one delivers it instead of writing, and the other takings stay due.
5. **Send** with `deliverReply`, extracted from `advanceChatReplies` without changing it: last look, `sendStartedAt` committed, port, settle. The last look of a taking plans again on current data: another step, a returned or stopped taking, more than 24 hours or missing stock cancel the message; a different content is rewritten with the fixed text.
6. **Settle.** `sent` or `in_doubt` count for the limit. `not_sent` does not, records `reply_not_sent` (or `closing_not_sent`), and the same step is not tried again until the buyer writes or the seller hands over.

**Change between the two modes.** Each use case ends a saved message of the other: `cancelled: switched_off`, or in doubt if its send had started. `advanceChatReplies` counts as allowed only with the option `attends`, so with any other it closes what was left with today's notice; `advanceOrderTaking` does the same with turns older than the handover. A stopped taking therefore never keeps a chat from «Atiende solo»: it only waits for its order to be paid, to give the notice.

**End of a taking without an order.** It is finished and its `data` emptied when no order was attached and the life of its last pending is over (`lastChangedAt` plus the existing `pendingTtlMs`).

| How the pending ended | The taking |
| --- | --- |
| Completed, by the buyer or by the seller | Has its order, attached in the same transaction, so this rule does not apply |
| Expired | Ends at that moment |
| Declined, by the buyer or by the seller | Writes nothing while no product is left, and ends at the same moment, which is also the limit to undo a decline. If the choice is undone, or the buyer asks for another product before, it goes on with its data |

`dueAt` holds that moment when nothing is due sooner, so the minute job ends the taking without waiting for a message. **Nobody moves it from the app:** declining, undoing a decline and «Preguntar» call nothing. Every run on a taking without an order calculates the end again, with the chat lock: a pending's life (`pendingTtlMs`) after the later of the handover and the last change of the pendings alive and of the ones the seller declined and can still undo (`PendingResolution.pendingsBefore`). The stored `dueAt` is not part of it, so the minute job moves every due taking, with or without an order, and a failing one is not due forever. When a job gives a chat up, a taking without an order is due again after that life. After an undo, Yoyos goes on with the buyer's next message.

The taking is not deleted: its messages stay as they were sent, and the constraints of `BuyerReply` hold.

### 5.5 `saveTakenDetails`, `completeTakenOrder` and `moveDispatchDay` (orders, new)

**`saveTakenDetails`**

- **Input:** `{ orderId, buyer: { name, phone } | null, delivery: { selection, expectedPrice } | null }`. **Access:** `{ kind: "buyer", companyId, orderId }`.
- **Output:** `{ order, total, totalRaisedAfterPayment }`. **Errors:** those of `confirmCheckoutDelivery`. A changed price is `TOTAL_CHANGED` or `RATE_UNAVAILABLE` and saves nothing.

One transaction: contact lock, order lock; the order must not be cancelled nor its delivery started. `resolveShippingCost`, `setDelivery` and `settleFreeDelivery` with author `buyer`; the day is the first of the option (`buyerDispatch`); `persistDeliveryChange`; `saveBuyer`. The customer record, its last delivery and its billing are not written.

**`completeTakenOrder(orderId)`**

One transaction with the order locked, and idempotent:

1. If the order is not cancelled, has buyer name and phone, delivery, and a payment reported or confirmed, and `checkoutConfirmedAt` is null: sets it, and `checkoutEnabledAt` when missing.
2. After the commit, if the order has delivery and buyer name, publishes `payment_reported` for each pending report with `capture`. Repeating it is safe: a decided or noticed report is ignored, and the matcher checks again under the order lock.

It is called only by step 1 of 5.4, which runs after every message, capture, and change of the order. The order in which data and capture arrive, and who wrote the data, make no difference.

An agency delivery cannot be stored without the document of who collects (`AgencyRecipient`). While only the DNI is missing, the order has no delivery and its report waits, like any capture without delivery.

`moveDispatchDay(orderId, from, to)` writes the day only if it is still `from`, the one the taking saved. A day of the seller is another value, so it is respected. The closing of an order whose delivery is no longer pending neither calls it nor says a day: the order keeps its own.

`saveTakenDetails` respects it too: if the order already has a dispatch day that the chosen option still offers, it stays and the taking saves no day of its own (`savedDay` null), so `moveDispatchDay` never moves it. Without one, or if the option does not offer it, the first day of the option is saved. A `savedDay` null in the answer does not erase the one the taking already had: on a second save, the taking keeps the day it chose before while the order still has it, so that day can still be moved.

### 5.6 `registerTakenCapture` (orders, new)

- **Input:** `{ orderId, messageId, receiptImageId, capture }`, inside the transaction of 5.3 with the order locked.
- Reuses `addReportedPayment` with `PaymentId = messageId`, and does not ask for a confirmed checkout.
- **Same capture:** equal `contentHash`, or equal `operationNumber` when both have one, as any payment of the order in any state: nothing is written and the outcome is `payment_repeated`, without notice.
- `ReportData` gains `capture?: { contentHash, operationNumber, amount, paidAt }`. Confirming and rejecting copy it with the report, because the comparison above needs it later. No contract returns it.
- It publishes nothing: the same transaction leaves the taking due, and `completeTakenOrder` publishes `payment_reported`.

### 5.7 `matchWalletPayment` (orders, changed)

`classifyReport` gains `waiting_for_details`: the report has `capture`, and its order lacks delivery or buyer name. It gets neither confirmation nor the «amount differs» mark. It still competes with other reports, which can only avoid a confirmation. Every other report behaves as today. Approving by hand is not limited.

### 5.8 `touchTaking` (automatic-replies, new; called by orders)

`touchTaking(orderId)`: one `UPDATE "OrderTaking" SET "dueAt" = now() WHERE "orderId" = … AND "finishedAt" IS NULL RETURNING "chatId"`. The composition of orders calls it inside the transactions that report, confirm, reject or void a payment, set the delivery or its day, edit, cancel, and deduct stock, also when the edit is a choice of the seller on an order that exists (`resolvePending`) or an undo (`undoMessageChanges`), and publishes `buyer_reply_due` after their commit. For an order without a taking it writes nothing.

The closing is then a step of `planTaking`:

| Order fully paid and… | Step |
| --- | --- |
| Stock still deducting | Nothing; the deduction touches the taking again |
| Stock short | Notice `paid_waiting_stock`; end |
| Delivery data missing | Nothing until it is complete |
| Delivery no longer pending | Same steps; the closing says no dispatch day and not «Ya lo estamos preparando.», and the order's day is not moved |
| Returned, and the last confirmation was by hand | End, without notice |
| Returned otherwise, stopped, 24 hours, limit or connection | Notice `closing_not_sent`; end |
| None of these | The day is moved if it has come (5.5), and the closing is saved and sent; end when it settles |

### 5.9 `sendProviderMessage` (messaging-connection, new)

The only exit to Meta. The replies' port is a thin adapter over it, and the web inbox will call it directly.

- **Input:** `{ chatId, reference, startedAt, message: OutgoingMessage, afterLimit: "stop" | "try" }`. **Deps:** `findOpenConnection` (row and `openAccess`), `findRecipient(chatId)` (contacts), `reserveMessage`, `returnMessage`, `stopNumber`, `resumeNumber`, `postMessage`, `recordTeamNotice`.
- **Output:** `SendOutcome`: `sent { externalMessageId } | not_sent { reason, retryable } | in_doubt`.

1. No connected row, or access that cannot be opened: `not_sent: disconnected`.
2. `reserveMessage`: the row of the month of `startedAt` (`sendStartedAt` of the message), `sent + 1`, in one statement. If the number is stopped and `afterLimit` is `stop`, it adds nothing and answers `not_sent: monthly_limit`.
3. Crossing 800 or 1,000 records its notice once.
4. `postMessage`, once. Meta's answer with an id is `sent`; a refusal is `not_sent`; a time-out, a broken connection or an unreadable answer is `in_doubt`.
5. A certain refusal gives the message back to the same row: the month is always computed from `startedAt`, so it needs no column. Refusal for payment with 1,000 or more counted after giving it back: `stopNumber`, notice `sending_stopped`, `not_sent: monthly_limit`. Below 1,000 it is an ordinary refusal.
6. An accepted message clears the stop only if it was tried on a number already stopped (`afterLimit: "try"`). One reserved before the stop and accepted after it changes nothing.

`afterLimit: "try"` is used by the first message of a handover, which is how «each new handover checks again» is met without a field in Meta.

| Refusal | Meta's codes | Result |
| --- | --- | --- |
| Payment | 131042 | See 5 |
| 24 hours | 131047 | `window_closed` |
| Throughput | 4, 80007, 130429, 131056, HTTP 429, or an error marked `is_transient` with an HTTP 4xx status | Retryable |
| Access | 190, 10, 200 to 299 | `disconnected` |
| Unavailable, before accepting | 131016 | Retryable |
| Server failure | Any other HTTP 5xx, readable or not | `in_doubt`: Meta does not say that nothing was sent, and a message is never sent twice |
| Any other readable error | — | `refused` |

### 5.10 `recordMessageStatus` (messaging-connection reads it, automatic-replies applies it; new)

R5's reader of `messages` notices also reads `statuses`. The number gives the business, as for a message; `biz_opaque_callback_data`, sent with `replyId`, gives the row, and the message id is used when it is missing.

| Status | Effect |
| --- | --- |
| `sent` | An `in_doubt` row becomes `sent` (`confirmReplySent`) |
| `delivered`, `read` | The same, and `deliveredAt` or `readAt` if null. They may arrive in any order |
| `failed` | `sent` or `in_doubt` becomes `not_sent` with its reason, and the notice of 5.4. The message is given back to the month of its `sendStartedAt`, once, because the row changes state once. With 131042, also the stop of 5.9. After `delivered` it is ignored |

A row still `saved` answers `503`: Meta repeats it, and the row settles in milliseconds. A status of an unknown message is ignored with `200`.

### 5.11 The buyer's choice in a list (messaging-connection and chats, changed)

A `list_reply` enters as an incoming text whose text is the title, with `chosenOption` set to the row id. It follows the rest of the path of R1 and R5.

### 5.12 `sendTeamNotice` (notifications, new; worker)

- **Input:** `{ companyId, noticeId }`. Claims the row (`sentAt`), describes it once per locale and sends it to the recipients `attending` of R2, with its rules for devices and release.
- `openTeamNotice(noticeId)` resolves the target at the tap: the order, the message of the buyer, or «Respuestas automáticas».

### 5.13 `changeReplySettings` (automatic-replies, changed)

`{ kind: "mode", mode, keyword? }`, `{ kind: "keyword", keyword }` or `{ kind: "pause", minutes }`. Availability is per mode: `takes_order` needs a connected number, and says `disconnected` when the business had one and `not_connected` when it never did; `attends` needs also the feature `automatic_replies` and the store link. Without the feature `modes` has no `attends` and choosing it is rejected (`FEATURE_OFF`). `off` is always accepted. Changing the mode sets `switchedOnAt` (null for `off`); choosing the one in force changes nothing, so a saved `attends` without the feature stays saved; in that case only, a keyword sent with the choice is saved. It writes nothing on takings: they are stopped by the rule of section 2, and messages not yet sent are cancelled at their last look. The keyword chosen first is the one the screen shows, so it follows the language of the interface; it is kept when another option is chosen. While none is saved, both default words act (`defaultKeywords` in `shared/reply-keyword.ts`, used by the server and both screens; coordinator, 02/01/2027).

`settingsInForce(saved, attendsSince)`, where `attendsSince` is when the feature was switched on:

| Saved | In force |
| --- | --- |
| Nothing | `takes_order`, `switchedOnAt` null, no keyword, default pause |
| `attends`, feature on | `attends`, since the later of the two dates |
| `attends`, no feature | `takes_order`, with the saved date |
| Any other | As saved |

The count, the chat replies, the page and the settings do not ask for the feature; `settings.manage` stays.

### 5.14 `readMessageCount` (messaging-connection, new)

`{ sent, stopped }` of the current month, or `none` without a connected number.

## 6. Domain and typing

```ts
export type OrderTaking = Readonly<{
  id: OrderTakingId; chatId: ChatId; contactId: ContactId; orderId: OrderId | null;
  handoverMessageId: ChatMessageId; handedOverAt: Date;
  data: TakenData; savedDay: DispatchDate | null;
  returnedAt: Date | null; finishedAt: Date | null;
  captureWithoutOrderAt: Date | null; missingNotifiedAt: Date | null;
}>;
export type TakenData = Readonly<{
  buyerName: BuyerName | null; phone: PhoneNumber | null;
  recipient: Readonly<{ name: string | null; phone: PhoneNumber | null }> | null;
  document: string | null; method: "home" | "agency" | "store" | null;
  place: Readonly<{ district: string; province: string | null }> | null;
  address: string | null; agencyWords: string | null;
  chosen: Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null }> | null;
  language: "es" | "pt" | null;
}>;
export type TakingPurpose = "data" | "total" | "still_missing" | "closing";
export type OutgoingMessage =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "list"; text: string; button: string; rows: readonly [ListRow, ...ListRow[]] }>;
export type ListRow = Readonly<{ id: string; title: string; description: string | null }>;
export type TakingStep =
  | Readonly<{ kind: "rest" }>
  | Readonly<{ kind: "wait"; until: Date }>
  | Readonly<{ kind: "write"; content: TakingContent }>
  | Readonly<{ kind: "end" }>;
export type PlannedTaking = Readonly<{ step: TakingStep; notices: readonly TeamNotice[] }>;
```

| Type or rule | Why it exists |
| --- | --- |
| `Keyword`, `parseKeyword(value)` | Branded: 3 to 30 letters or numbers, one word; errors `empty` and `format` |
| `hasKeyword(text, keyword)` | Whole word, without case or accents |
| `isOwnMessage(message, replies)` | Equal external id, whatever the state of the message, or equal text to one whose send started up to 10 minutes before and has no external id yet. It covers the copy that arrives before Meta's answer is saved. `findLastSellerMessageTime` leaves out the same ones, so a message that failed after being accepted does not count as the seller's |
| `decideHandover(facts)` | Pure: `start` or the first reason that applies, in the order of the product's table |
| `takingOf(takings, purchase)` | Which taking a message belongs to: the one of the open order or the open pendings; otherwise the last handed over that is unfinished |
| `isStopped(taking, settings)` | The mode is not `takes_order`, or `switchedOnAt > handedOverAt`; a null `switchedOnAt` with `takes_order` stops nothing |
| `takingStateOf(taking, order, settings)` | «taking», «under review», «partly paid», «returned», «stopped», «finished», for logs and rules |
| `resolveDelivery(data, coverage)` | District `covered`, `several` (asks the province), `not_covered` or `unknown`; agency by its words, one, several or none |
| `missingOf(taking, purchase, offers)` | Ordered list of what is missing. After a capture: the name and everything the order needs to hold its delivery, that is, method, district, address, agency, the document of who collects, and name and phone of another recipient; without an order, also the options of the product |
| `TakingContent` | Everything a message says: products, subtotal, missing data, the doubtful product with the `question` of `ReplyContent`, delivery parts, total, payment methods, list. The text is written from it and checked against it |
| `optionList(offers, language)` | Titles of 24, descriptions of 72, cut from the address and never from the total; adds the courier or a number when two rows would read the same; the tenth is «Otra agencia» |
| `paymentCaptureOf(text, rules)` | Payment when the text has a mark of a wallet or bank of the country and a sign that the operation was done: an operation number, or an amount together with words of a finished operation («¡Yapeaste!», «Operación exitosa», «Constancia de transferencia»). A mark with only an amount, such as a store flyer that says «Aceptamos Yape», is not a payment: the photo goes on to the AI like any other. Rules per country in `infrastructure/countries/<country>/payment-capture-rules.ts` |
| `messageMonth(at, timeZone)` | `YYYY-MM` of the counter |

The id of a row is `<replyId>:<position>`: opaque, up to 200 characters, and useless in another business because the reply is read under its isolation. What each row meant (option, agency, total) is kept with the message.

**`planTaking`, first that applies:**

| Situation | Step |
| --- | --- |
| Finished | `rest` |
| Order cancelled | `end` |
| Order fully paid | Closing (5.8) |
| Stopped, or returned | `rest` |
| Partly paid | `rest` |
| No order and no product alive | `rest`, until it ends or a product returns (5.4) |
| The newest message holds a complaint, a lower price or instructions | `rest`, with today's notice |
| A product without stock, or 24 hours passed | Notice, `rest` |
| After a capture, everything complete | `rest` |
| Nothing said, no capture, and the total can be computed | `total`, which also asks for what is missing |
| Nothing said, no capture | `data` |
| Everything complete and the total not said | `total` |
| Something missing, a request can still be made, and the buyer has not written since the last message | `rest`: nobody insists on a buyer who left, and the seller gets nothing |
| Something missing, a request can still be made, and the buyer wrote after it | `wait` until 2 minutes after their last message; then `total` with what is missing if it can be computed, was not said and there is no capture; otherwise `still_missing` |
| Something missing and no request can be made | `wait` 2 minutes after the buyer's last message, or 30 minutes after the last request without one; then notice `data_missing`, once |
| The order's total is not the one last said | `total` if one of the 3 is left; otherwise notice `total_changed` |
| Otherwise | `rest` |

**A request can still be made** when one of the 3 messages is left, fewer than two asked for data, and `still_missing` was not sent. The list of agencies inside a total is not counted as asking for data.

**After a capture**, registered or without an order, the same rows apply with the short list of `missingOf`. The capture counts as a message of the buyer, so Yoyos waits 2 minutes in case the name or the agency comes right after it, and then asks once with `still_missing`, without a total. Later messages and edits do not ask again.

A district not covered gives its notice at once. «Can be computed» means: variants complete, and pickup, one home option with address or several to list, or a district with agencies. A handover that continues starts from what was already said, so it repeats nothing.

| Stored message | Goes to | When |
| --- | --- | --- |
| `saved` | `sent`, `not_sent`, `in_doubt`, `cancelled` | As today |
| `in_doubt` | `sent`, `not_sent` | A status of Meta |
| `sent` | `not_sent` | `failed` without `delivered`. `sentAt` becomes null and `externalMessageId` stays |

## 7. Persistence

Migrations follow [the migrations skill](../../.agents/skills/database-migrations/SKILL.md): each existing table in its own file, new tables with row isolation in one, enum values in their own. The feature is off for every business and nothing was ever sent, so `BuyerReply` and `ReplyTurn` are empty in production.

| Table | Change |
| --- | --- |
| `AutomaticReplySettings` | `mode VARCHAR(20) NOT NULL DEFAULT 'off'`, filled with `attends` where `switchedOnAt` is not null; `keyword VARCHAR(30)` nullable. `CHECK`: a known mode, and `off` exactly when `switchedOnAt` is null. A later migration (T8) makes the default `takes_order`, turns the `off` rows of that moment into `takes_order` with a null date, and replaces the `CHECK`: `off` has no date, `attends` has one, `takes_order` admits both |
| `BuyerReply` | Primary key `id`. `messageId` nullable; unique `(companyId, messageId)` stays, so one buyer message never has two answers. `takingId`, `purpose VARCHAR(20)`, `options JSONB`, `deliveredAt`, `readAt`. `CHECK`: `messageId` or `takingId`; `purpose` exactly with `takingId`. Partial unique `(companyId, takingId)` where `purpose = 'closing' AND state <> 'cancelled'`: one closing. Foreign key to `OrderTaking` with `ON DELETE CASCADE`: a taking is deleted only with its chat or its business |
| `BuyerReply`, existing constraints | `BuyerReply_reason_matches_state` is replaced by one that also admits `monthly_limit` for `not_sent`. `BuyerReply_sentAt_when_sent`, `BuyerReply_sent_has_external_id` and `BuyerReply_saved_chat_key` stay as they are, and the rules above respect them |
| `BuyerReplyReason` | New value `monthly_limit` |
| `ChatMessage` | `chosenOption VARCHAR(200)` nullable; `CHECK`: only in an incoming text |
| `MessagingConnection` | `timeZone VARCHAR(64)` nullable |
| `OrderTaking` (new) | The fields of section 6, `data JSONB`, `dueAt`, `firstSentAt`, `paidAt`, `createdAt`. Unique `(companyId, orderId)`. Partial unique `(companyId, chatId)` where `orderId IS NULL AND finishedAt IS NULL`. Partial index `dueAt` where not null. Composite foreign keys to chat, order and message. `CHECK`: `finishedAt` implies `dueAt IS NULL` |
| `TeamNotice` (new) | `id`, `kind VARCHAR(40)`, `data JSONB`, `orderId`, `messageId`, `dedupeKey VARCHAR(120)`, `sentAt`, `createdAt`. Unique `(companyId, dedupeKey)`. Partial index `createdAt` where `sentAt IS NULL` |
| `ProviderMessageCount` (new) | Key `(companyId, externalNumberId, month CHAR(7))`; `sent INT CHECK (sent >= 0)`, `noticed800At`, `noticed1000At`, `stoppedAt` |

- The three new tables have `companyId` with its default, forced isolation, and are added to `companyTables` of account deletion.
- `automatic_replies_companies_with_due_turns` also returns companies with a due `OrderTaking` or a `TeamNotice` unsent for over a minute; the minute job publishes both.
- `data` of a taking holds the buyer's name, address and document. When the delivery and the name are saved in the order, those fields are emptied. Finishing empties the rest, also when the pendings of a taking without an order end.
- `TeamNotice.data` holds ids, option names and reasons; never the buyer's words or data.
- Zod parses every row: `takenDataSchema`, `takingContentSchema`, `listOptionsSchema`, `teamNoticeSchema`.
- **Readers of `content`:** a row is parsed with `replyContentSchema` when `purpose` is null and with `takingContentSchema` otherwise. `ReplyRecord` and `SentReply` become a union by that field. `findSentReplies` returns both, because the reader's context needs the text of both; `lastListOf` and `findAskedByYoyos` read `question` from either; the rest of `advanceChatReplies` uses only rows without `purpose`.

**Internal count:** takings with an order and `firstSentAt`, grouped by business and month of `firstSentAt`, and how many have `paidAt`. The query is written in the permanent document.

## 8. Contracts between applications

`shared/contracts/automatic-replies.ts`, changed in place, version 1. Core, web and app change in the same task. An app already installed cannot read the new answer and shows its existing load error in that screen; it needs a new APK.

| Contract | Change |
| --- | --- |
| `GET /api/automatic-replies/settings` and the answer of `PUT` | `on` and `availability` give way to `mode: "off" \| "takes_order" \| "attends"`, `modes: { takes_order, attends? }` (`attends` only with the feature), each `available \| not_connected \| disconnected \| store_link_required`, and `keyword: string \| null` (null: never saved, the screen shows its default). `pauseMinutes` stays |
| `PUT` | `change`: `{ kind: "mode", mode, keyword }` (`keyword` only and always with `takes_order`), `{ kind: "keyword", keyword }`, `{ kind: "pause", minutes }`. `switch` disappears |
| Errors | `INVALID_KEYWORD` (400) is added; the rest stay |
| `GET /api/automatic-replies/message-count` (new) | `{ version, count: null \| { sent, free: 1000, stopped } }`; 403, 503. Separate, so that its failure does not hide the setting |
| `POST /api/messages/replies` | Unchanged. `monthly_limit` is answered as `refused` |

`shared/contracts/seller-notices.ts`: `teamNoticeDataSchema` `{ v: 1, companyId, teamNoticeId }` for the push, and `GET /api/team-notices/:id/target` with `{ version, target }`: `order { orderId }`, `customer_message { messageId }` or `automatic_replies`. `404` for a notice of another business. An installed app ignores a push it cannot read, as today.

Permissions: setting and count, `settings.manage`; target of a notice, `chats.attend`.

## 9. Events and cross-feature integration

| Event | Payload | Published by | Handler |
| --- | --- | --- | --- |
| `buyer_reply_due` (existing) | Unchanged | Also 5.1, 5.2, 5.8 and the minute job | Chooses the use case (section 2). Policy unchanged |
| `payment_reported` (existing) | Unchanged | Also `completeTakenOrder` | Unchanged |
| `team_notice_due` (new) | `{ companyId, noticeId }`, event id = `noticeId` | After the commit that wrote the row | `send-team-notice`, with the policy of `send-chat-message-notice` |

`composition/event-handlers.ts` joins the features: it gives `orders` the capabilities of the taking and `automatic-replies` the use cases of `orders`, `delivery-settings` and `companies`, and replaces `notConnectedReplySender`.

| Failure window | What happens | Effect |
| --- | --- | --- |
| Handover saved, publication lost | The minute job finds `dueAt` | The first message arrives up to a minute later |
| The job dies while writing with the AI | Nothing was saved; the retry plans again | None |
| It dies after `sendStartedAt` | The next run leaves it in doubt | Notice; never repeated |
| Payment confirmed, publication lost | `dueAt` was saved with the payment | The closing arrives up to a minute later |
| The confirmation arrives twice | The closing exists; its unique index refuses another | One closing |
| Capture saved, publication lost | The taking is due with the capture; the minute job runs step 1 of 5.4, which publishes `payment_reported` | Compared up to a minute later |
| The seller completes a product, publication lost | The order was attached with `dueAt` | The total goes out up to a minute later |
| Notice saved, publication lost | The minute job publishes it | Up to a minute later |
| The OCR process ends by itself or hangs | `readImageText` answers an error; the next photo starts another | The AI looks at the photo |
| Status of Meta before the row settles | `503`; Meta repeats | None |
| Counter incremented and process dead before sending | The message counts without leaving | The count is one ahead |

## 10. Mobile

| File in `apps/mobile/src/` | Change |
| --- | --- |
| `features/automatic-replies/infrastructure/reply-settings-api.ts` | New contract and the count |
| `features/automatic-replies/presentation/{reply-settings-screen,use-reply-settings,translations}` | Three options, keyword with its errors, count with loading, error and **Reintentar** |
| `features/notifications/{application/open-notice,infrastructure/seller-notice-api}.ts`, `composition/{notice-opener.tsx,notifications.ts}` | Read the push of a team notice, ask its target and open the order, «Mensaje de un cliente» of R2, or «Respuestas automáticas»; without permission for the last one, Inicio |

No SQLite migration and no native change. Existing components of `components/ui/`. Texts in Spanish and Portuguese.

## 11. Transactions and concurrency

1. Lock order, always: chat, order, taking. A payment takes only order and taking. Nobody takes the chat after the order, so there is no cycle.
2. No lock is held while the AI, the OCR or Meta is called. Quotations are written before the locks and compared inside (`expectedPrice`).
3. A team notice with an order locks that order (foreign key), and so does a second write to a taking row in one transaction (PostgreSQL checks its keys again). So every transaction writes its notices with an order before its first write to a taking, and `markPaid` and `markFirstSent`, which are followed by another write of the row, take `FOR KEY SHARE` on the order before writing.
4. `message_created` runs one at a time per chat, and so does `buyer_reply_due`. The handover and the first answer of the buyer cannot cross; reading and sending can, and the last look settles it.

| Two at once | Result |
| --- | --- |
| The same handover twice | The outcome of the message exists: nothing |
| The seller writes while the first message is being written | The last look reads the stored message, also if it is not processed yet: it is cancelled |
| The seller writes after `sendStartedAt` | That message leaves; the next does not |
| Two payments confirmed | Each marks the taking; one closing |
| A payment confirmed while the agency is being saved | The order lock orders them; the second sees the first. If the total rose after a payment, `totalRaisedAfterPayment` gives the notice |
| The seller edits the order while the total is leaving | The last look rewrites it, or the next run sends the new total |
| Two sends of one number, from different chats | One atomic increment each; each notice has its date column and its unique key |
| The seller completes the product while the taking is ending | The chat lock orders them. If the choice is first, the taking has its order and does not end; otherwise the pending had expired and the choice is refused, as today |
| The option changes while a message is leaving | The last look reads the setting; one already started leaves |

## 12. Code organization

- **automatic-replies:** `domain/taking/{order-taking,taken-data,plan-taking,decide-handover,taking-content,option-list,keyword,own-message}.ts`; `application/taking/{read-seller-message,record-taking,attach-order,advance-order-taking,compose-taking-text,touch-taking,taking-capabilities}.ts`, `application/deliver-reply.ts` (extracted); `infrastructure/{taking-repository,team-notice-repository}.ts`, `infrastructure/writer/taking-writer.v1.ts`; `presentation/taking-texts.ts`.
- **orders:** `application/{save-taken-details,complete-taken-order,register-taken-capture,read-taken-order}.ts`; `domain/payment-capture.ts`; `infrastructure/reader/stages/intent/{handover.v1,taking-data.v1}.ts`; `infrastructure/countries/<country>/payment-capture-rules.ts`. Changes in `apply-chat-message`, `resolve-pending`, `reply-capabilities`, `chat-message-outcome`, `payment`, `wallet-match`, `composition`.
- **delivery-settings:** `domain/agency-choices.ts` (moved from `app/`, which imports it) and `application/quote-for-chat.ts`, which gathers what the quotation route does today to total each rate; the route uses it too.
- **shared/images:** `readImageText(bytes, signal): Promise<Result<string, ImageTextError>>` exported by `index.ts`; `infrastructure/{image-text-reader.ts,image-text-process.mjs}`.
- **messaging-connection:** `application/{send-provider-message,record-message-status,read-message-count}.ts`, `domain/{outgoing-message,message-count}.ts`, `infrastructure/message-count-repository.ts`, `infrastructure/meta/{send-message,message-status,time-zones}.ts`.
- **notifications:** `application/{send-team-notice,open-team-notice}.ts`; **orders** keeps the kinds and texts of the notices, as today: `domain/team-notice.ts`, `presentation/team-notice-texts.ts`.

Code outside `infrastructure/meta/` says «provider», never Meta or WhatsApp; no country name leaves `countries/`.

### 12.1 OCR

| Aspect | Value |
| --- | --- |
| Dependency | `tesseract.js` 7.0.0 (Apache-2.0) with `tesseract.js-core` 7 (Apache-2.0), and `@tesseract.js-data/spa` 1.0.0 (package under MIT), variant `4.0.0_best_int`. Exact versions |
| Where it runs | In a child process of the worker (`child_process.fork` of `image-text-process.mjs`, plain JavaScript so that it needs no loader), which holds the engine and its thread. It reads the installed files (`langPath` local, no cache), so nothing is downloaded and no image leaves the server. It starts with `execArgv: []` and `env: {}`: it does not load `tsx` nor receive the credentials of the database or of Meta |
| Containment | `tesseract.js` can throw outside its promises, and an error of its thread has no listener, so in the worker itself either one would end messages, sends and stock jobs in progress. Here they end only the child. `readImageText` answers an error when the child exits, cannot start or passes the time limit, and in this last case kills it (`SIGKILL`). The next photo starts another. The child ends by itself when the worker disconnects. `errorHandler` is set inside, so that an unreadable image does not cost a restart |
| Checked | A small script on this machine: with an unreadable image without `errorHandler`, an uncaught error and an endless loop, the child ended and the parent went on, at 81 MB. With an empty environment and no Node arguments it read the same amount |
| Memory | The child used 160 to 171 MB with synthetic captures, only while it lives; the worker does not grow. Closing it after 5 minutes idle returns all of it. A thread did not return it when closed (226 MB before and after) |
| Time | 0.13 s per simple photo and up to 0.45 s for a full capture; the first adds about 0.3 s to start |
| Image size in production | About 56 MB more before compression (44 MB of core variants, 10 MB of data, 2 MB of library). No change in the Dockerfile |
| Use | One child, one photo at a time, and 8 s per photo that include waiting for the turn. The image is reduced in the worker with `sharp`: pixel limit, grey, normalized, at most 1,080 px wide. Page mode 11 (scattered text): the default mode lost the amount «S/ 43» in the same photo, and modes 3 and 11 read it |
| Language | The country chooses the data, next to its capture rules. Today only Peru exists, and its wallets and banks write in Spanish, so only Spanish is installed. The Portuguese of the interface and of the buyer does not change what a capture says |
| Rejected | An external OCR service: cost, and the photo leaves. Debian's `tesseract`: another image to maintain for the same engine, and one process per photo. The engine in a thread of the worker: the same failure ends the worker |

The checkout will reuse `readImageText` and `paymentCaptureOf` without a change.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `order_taking_handover` | info | 5.1 | `["companyId","chatId","messageId","result","reason","takingId","continued","durationMs"]` |
| `order_taking_returned` | info | 5.1 | `["companyId","chatId","takingId","beforeFirstMessage"]` |
| `order_taking_planned` | info | 5.4 | `["companyId","takingId","orderId","state","step","purpose","missing","messagesSent","waitUntil"]` |
| `order_taking_details_saved` | info | 5.5 | `["companyId","orderId","hasBuyer","deliveryMethod","confirmed","reportsPublished"]` |
| `order_taking_details_refused` | warn | 5.5 | `["companyId","orderId","errorCode"]` |
| `order_taking_finished` | info | 5.4 | `["companyId","takingId","orderId","closing","reason"]` |
| `payment_capture_read` | info | 5.3 | `["companyId","messageId","by","result","hasAmount","hasOperationNumber","ocrMs"]` |
| `image_text_failed` | warn | shared images | `["errorCode","processEnded","durationMs"]` |
| `buyer_reply_written`, `buyer_reply_settled` (existing) | as today | 5.4 | adds `takingId`, `purpose` |
| `provider_message_sent` | info | 5.9 | `["companyId","reference","kind","outcome","reason","providerErrorCode","durationMs"]` |
| `provider_message_status` | info | 5.10 | `["companyId","reference","status","providerErrorCode","applied"]` |
| `provider_sending_stopped`, `provider_sending_resumed` | warn, info | 5.9 | `["companyId","sent"]` |
| `team_notice_sent` | info | 5.12 | `["companyId","noticeId","kind","devices","failedDevices","durationMs"]` |

`missing` lists kinds such as `district`, never values. Traces follow 5.2. Never logged: message texts, names, phones, addresses, documents, what a capture says, the keyword, the payment data of the store, the access.

## 14. Tests

**Unit (core)**

- `a keyword is one word of 3 to 30 letters or numbers`
- `the keyword is found as a whole word without case or accents`
- `a message equal to one Yoyos is sending is its own`
- `a handover starts with a product that only lacks its size`
- `a handover is refused with the first reason that applies` (table of reasons)
- `everything known at the handover gives the total as first message`
- `only the name missing gives one message that asks for it and says the total`
- `it waits two minutes of silence before asking again`
- `a third request is never made and the seller is notified once`
- `a buyer who never answered gets no second message and the seller no notice`
- `the closing always keeps its message`
- `a taking is stopped when the option was chosen after its handover`
- `after a capture the only agency is named with its address and no total`
- `the closing takes the next day when the saved one has come and respects the day of the seller`
- `a new total is said while a message is left and notified otherwise`
- `after a capture the agency is asked once, after two minutes, and no later message or edit asks again`
- `after a capture with only the DNI missing it asks for the DNI`
- `after a capture no message says a total or asks to pay`
- `a returned taking writes nothing and still saves data`
- `a taking continued by a new handover repeats nothing`
- `a district name shared by two covered districts asks for the province`
- `words that fit several agencies choose none`
- `14 agencies give nine rows and «Otra agencia»`
- `a long address is cut and the total is not`
- `two rows never read the same`
- `delivery and extra fee are said for each way of paying` (table, es and pt)
- `a closing without dispatch days says no date`
- `a draft with another total, account or agency is refused`
- `a value whose words the buyer did not write is dropped`
- `the text of a wallet capture is a payment and a product photo is not` (fixtures)
- `a chat report without delivery or name waits, and another report does not`
- `the month of the counter follows the time zone of the account`

**Integration (core)**

- `an outgoing message without the keyword calls no AI`
- `«¿Ya te atendió el asistente?» opens nothing`
- `the buyer writing the keyword opens nothing`
- `the same handover twice opens one taking`
- `«M» creates the order with the name and address given before it`
- `the seller completing the product in the app attaches the order with the data given before it`
- `a returned taking whose product the seller completes saves its data and writes nothing`
- `a declined product keeps the data until it can no longer be undone`
- `a taking without an order whose products expire is finished without data and keeps its messages`
- `data of an earlier purchase is not read at the handover`
- `a message of a taking is read next to the replies and the taking keeps collecting data`
- `traces and masked texts of a taking keep no name, district, address, agency or document`
- `an invalid data block stores no text of the message, nor when it returns as context`
- `the seller writing after the handover cancels the message and is told`
- `the copy of Yoyos's own message does not return the chat`
- `name and delivery are saved without confirming or changing the customer`
- `a changed price saves nothing`
- `the capture and the outcome of its message are saved together or not at all`
- `the same image or operation number adds no payment`
- `a capture leaves out a product without its option and the seller is told once`
- `the order is confirmed by the buyer whether the capture arrives first or last`
- `the seller completing the delivery in the web lets the report be compared`
- `a capture without an order notifies at once and is not registered later`
- `a report is confirmed only after its order gets delivery and name`
- `a capture recognized by its text calls no AI`
- `the OCR process receives no variable of the worker`
- `an OCR process that dies or hangs leaves the worker alive and the AI reads the photo`
- `a full payment sends one closing although the event repeats`
- `a partial payment sends none and the rest sends it`
- `a paid order without stock notifies and sends nothing`
- `changing the option cancels what has not left and a later payment notifies`
- `with a stopped taking «Atiende solo» answers the chat and an order it creates is attached`
- `a new handover after the option returns continues with the messages used`
- `a closing 24 hours after the last message is not sent and notifies`
- `a payment approved before the delivery notifies the change and the difference sends the closing`
- `two sends of one number at the same time count two`
- `message 800 notifies once and a payment refusal after 1,000 stops`
- `a new handover tries again on a stopped number`
- `a failed status after sent leaves it not sent and notifies`
- `a failed status of last month returns the message to last month`
- `a status before the row settles answers 503`
- `with company A's context, takings, notices and counts of B are not visible`
- `deleting a business deletes its takings, notices and counts`
- `with «Apagado» the conversation gives the same orders and notices as before`
- `no log carries the name, phone, address, document or capture text`

**Web and mobile**

- `each option shows its own reason and «Apagado» is always available`
- `an invalid keyword shows its error and keeps what was typed`
- `a count that cannot be read shows «No se pudo cargar.» and never zero`
- `a team notice opens the order, the customer's message or the settings` (mobile)

**E2E (core, fake Meta server):** `a handed over chat ends paid with three messages`.

**By hand:** section 16, final verification.

## 15. Limits and checks during implementation

**Left out**

- An audio, sticker or document of the **seller** does not return the chat: sticker and document are not received, and an audio is only stored and ignored on purpose ([Audios](../whatsapp.md#audios)). Yoyos can then write over a seller who answered by voice. Accepted by the review gate as a known risk of this version: any text returns the chat, and the last look stops what has not left. The pull request and `automatic-replies.md` declare it.
- The closing of a payment confirmed within the hour but 24 hours after the buyer's last message is not sent; no template exists.
- Two captures of the same payment with different images and no readable operation number are two reports, and the seller decides.
- Reading the seller's phrase with real AI is not evaluated here; it is a paid run the founder approves before the first business.

**Meta does not state it; check with the test number or Yoyos's own number**

| Point | What the design does meanwhile |
| --- | --- |
| Whether messages sent through the API come back as copies, and with which type for a list | Recognizes them by id and by text. A type that is not stored has no effect |
| Whether a list works on a number also used in WhatsApp Business | If not, the agencies go as a numbered text: `optionList` already gives the rows, and the answer is read as words |
| Whether the refusal without a payment method is 131042, and whether it comes in the answer or later as `failed` | Both ways lead to the same stop |
| Size limit of `biz_opaque_callback_data` | It carries one UUID |
| Whether the title of a list with one section is required | One section with title «Agencias» or «Entrega» |

**When implementing**

- The numeric time zone of the account and its page of equivalences: read when connecting and, if null, before the first count. Without it, the time zone of the business's country.
- The recipient: `to` with the phone, or `recipient` with the person's identifier when the phone is unknown. Never both.
- OCR fixtures must be real captures without personal data of customers, made by the team in each wallet and bank. The measures above come from a synthetic image.
- `compose.prod.yaml` sets no memory limit for the worker: the 170 MB of the OCR process are checked against the server in the final verification.
- `tesseract.js` brings a postinstall of `opencollective-postinstall`: it stays blocked in `pnpm-workspace.yaml`.
- The worker needs R3's variables of the connection. `compose.prod.yaml` lacks them; that change waits for the founder in the receiving design, and no task here includes it. This design adds no variable.
- Permanent documents to update: `automatic-replies.md`, `payment-reader.md` («No stored hints and no re-evaluation», and the reason for never reading the receipt), `message-to-order.md`, `checkout.md`, `notifications.md`, `whatsapp.md`, `images.md`. `domain.md` needs no change: it holds only code conventions.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T0 schema and contracts
Wave 2   T1 setting and count on screen      │ T2 order data, capture and OCR
Wave 3   T3 handover and reading             │ T4 sending through Meta and counter   (after R3 and R5)
Wave 4   T5 conversation up to the total     │ T6 notices to the team                (after R2)
Wave 5   T7 closing, E2E and documents       (after T4 and T5)
         T8 savings mode for every business │ beside T5; T7 starts after both
```

8 tasks, at most 2 at once. Not fewer: T0 frees two tasks that run together; T1 (setting, web and app screens), T2 (orders, payments, images), T4 (Meta) and T6 (notifications and app) are different areas; T3, T5 and T7 are three flows of the taking, one after another: reading, about 1,500 lines with tests; conversation, about 1,300; closing with the changes of the order, about 1,000. Together, any two pass the limit of 1,500, and money and message limit are reviewed apart.

**What each task waits for from the receiving design** (R1 to R5 are its T1 to T5; R5 includes R1, R2 and R3):

| Task | Waits for |
| --- | --- |
| T0, T1, T2, T3, T5 | Nothing |
| T4 | R3 (`openAccess`, worker variables) and R5 (reading `messages` notices) |
| T6 | R2 (recipients `attending`, «Mensaje de un cliente») |
| T7 | Nothing of its own; it needs T4, so R3 and R5 |

**If R5 is not merged when wave 3 starts, T6 takes the place of T4**, as soon as R2 is merged, and T4 goes beside T5. If neither is merged, T3 and then T5 go alone. Each task merges the base again before starting.

Shared files of two tasks of a wave, with additions only: `automatic-replies/composition.ts` and `composition/event-handlers.ts` (T3 and T4; T5 with T6 or T4); `republish-due-replies.ts` (T5 the takings, T6 the notices); the translations of the app (T1 and T6, if they ever coincide).

Product criteria not named in T3, T5 and T7: 21 is of T4; 22 of T3 («Apagado») and T4 («Atiende solo»); 24 of T3, T4 and T5, each for its logs and traces; 36 of T1.

Every task has its strings in the es and pt catalogs and uses the existing components; a text written in code is a blocker. Heavy commands run with `flock /tmp/yoyos-heavy.lock`.

### T0. Schema and contracts

**Scope:** migrations and functions of section 7; `companyTables`; the types of section 6 that two tasks share (`OrderTaking`, `TakenData`, `OutgoingMessage`, `ListRow`, `TakingPurpose`, `TeamNotice` with `recordTeamNotice`); `ReplySender.send` with `message: OutgoingMessage`; `BuyerReply` handled by `id` in its repositories, its two shapes of `content` told apart by `purpose` in every reader, and its replaced constraint; `teamNoticeDataSchema` and its target.
**Out of scope:** new behavior; the contract of the setting (T1).
**Acceptance criteria:**
1. A business with the replies on migrates to `attends`, and one without them to `off`.
2. The database refuses a second closing of a taking, two unfinished takings without order in a chat, and a message with neither buyer message nor taking.
3. With A's context, B's takings, notices and counts are not visible; deleting B deletes them.
4. The existing suites of replies pass, with changes only of types and key.
5. A chat with a sent message of a taking and a sent reply: `findSentReplies` returns both and `findAskedByYoyos` marks the numbered list of either.
6. The database accepts `monthly_limit` in a message not sent, and a sent one that becomes not sent without `sentAt`.
**Tests:** isolation and deletion titles; `a message of a taking is read next to the replies…`.
**Files:** modifies `prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`, `automatic-replies/application/{reply-sender,advance-chat-replies,confirm-reply-sent}.ts`, `automatic-replies/application/open-reply-reading.ts`, `automatic-replies/infrastructure/{reply-repository,reply-reads,reply-content-row,sent-reply-repository,turn-repository}.ts`, `shared/contracts/seller-notices.ts`; creates the migrations, `automatic-replies/domain/taking/{order-taking,taken-data,taking-content}.ts`, `automatic-replies/infrastructure/taking-content-row.ts`, `messaging-connection/domain/outgoing-message.ts`, `orders/domain/team-notice.ts`, `automatic-replies/infrastructure/team-notice-repository.ts`. Pattern: the migrations of `20261231102339_add_image_content_hash` and the ones around it.
**Review:** own — isolation, key of an existing table, idempotency.
**Depends on:** nothing.
**Implementation notes:** `OrderTaking` needs a partial index `(companyId, chatId)` where `finishedAt IS NULL`: the lookup runs for every message of the seller and every `buyer_reply_due`, and the partial unique only covers takings without an order. For `dueAt`, two partial indexes, as `ReplyTurn` has: `(companyId, dueAt)` for the read of one company and `(dueAt, companyId)` for the function that lists companies. For `TeamNotice` without `sentAt`, the same pair on `createdAt`. `BuyerReply` needs `(companyId, takingId, createdAt)`, which also serves its foreign key. The other new foreign keys (`handoverMessageId`, `TeamNotice.orderId`, `TeamNotice.messageId`) need an index led by `companyId`, because account deletion and message deletion check them. On existing tables each index goes `CONCURRENTLY` in its own file.

### T1. Setting and count on screen

**Scope:** 5.13 and 5.14 in core; the contract of section 8 in core, web and app at once; both screens.
**Out of scope:** incrementing the count (T4); the rule of a stopped taking (T3).
**Acceptance criteria:**
1. Kira Store, connected and without link: «Solo toma el pedido» can be chosen, «Atiende solo» shows «Elige primero el link de tu tienda».
2. With the interface in Portuguese and nothing saved, choosing the option saves «assistente».
3. «mi asistente» and an empty field show each its error, with what was typed.
4. With the number disconnected, the option in use says «WhatsApp desconectado» and «Apagado» works.
5. 312, 1,040 and stopped show the texts of the product; a 503 of the count shows **Reintentar** and leaves the setting usable.
6. A seller gets `403` in both routes.
**Tests:** keyword unit titles; the web and mobile titles of setting and count.
**Files:** modifies `shared/contracts/automatic-replies.ts`, `automatic-replies/{domain/reply-settings,application/reply-settings,composition}.ts`, `automatic-replies/infrastructure/settings-repository.ts`, `automatic-replies/presentation/{settings-routes,settings-response,settings-texts}.ts`, `apps/core/app/routes/automatic-replies.tsx`, the app files of section 10; creates `domain/taking/keyword.ts`, `messaging-connection/{domain/message-count,application/read-message-count,infrastructure/message-count-repository}.ts`. Pattern: the route and screen that exist.
**Review:** own — web and mobile contract, permissions.
**Depends on:** T0.

### T2. Order data, capture and OCR

**Scope:** 5.5, 5.6, 5.7; `readImageText` and `paymentCaptureOf`; `quoteForChat` and the move of `agencyChoices`; `readTakenOrder`.
**Out of scope:** calling them from a chat (T3, T5).
**Acceptance criteria:**
1. Pedido #1042 of S/ 35.00 gets name and Shalom Cayma: S/ 43.00, author buyer, first day of the option, customer record unchanged, not confirmed.
2. A capture makes it confirmed by the buyer, and its link shows the same as after paying there. The same end if the capture came first and the name and agency later, and if the seller set the agency in the web.
3. A price that changed from S/ 8.00 to S/ 10.00 saves nothing.
4. A capture on Pedido #1042 without delivery, with S/ 35.00 read from the same name: not confirmed. The agency raises it to S/ 43.00 and a payment of S/ 43.00 exists: confirmed.
5. The same image, and another image with the same operation number: one payment, also after rejecting it.
6. A report of the checkout is compared as before.
7. With real captures of each wallet of the country the text gives a payment; with the Gorra trucker's photo it does not; without network access both work.
8. An unreadable image, an uncaught error and an endless loop in the OCR process: each photo answers an error within 8 s, the process that asked stays alive, and the next photo is read. The process has no variable of the worker.
9. The checkout page lists agencies as before.
**Tests:** units of capture, waiting report; integrations of name and delivery, changed price, same image, confirmed only after, capture first or last, seller completing in the web, OCR process that dies or hangs.
**Files:** modifies `orders/domain/{payment,wallet-match}.ts`, `orders/application/{checkout,match-wallet-payment}.ts`, `orders/infrastructure/{order-repository,payment-row}.ts` (`findEligibleReportsBefore` and `findReportForMatch` read the capture and the delivery), `orders/composition.ts`, `delivery-settings/{presentation/quotation-routes,composition}.ts`, `apps/core/app/checkout-agency-choices.ts` and its importers, `shared/images/index.ts`, `apps/core/package.json` and lockfile; creates the `orders`, `delivery-settings` and `shared/images` files of section 12, except the reader's. Pattern: `orders/application/checkout.ts`, `shared/images/infrastructure/qr-code-reader.ts`.
**Review:** own — prices, payments, new dependency.
**Depends on:** T0.
**Implementation notes:** The 8 s of the OCR include the wait for the single engine, because `apply-chat-message` runs up to 16 messages at once in 85 s attempts: a photo that cannot start in time goes to the AI. Reduce the image with `sharp` and a pixel limit before the engine, as `qr-code-reader.ts` does. Containment of failures: section 12.1.

### T3. Handover and reading

**Scope:** 5.1, 5.2, 5.3; the stage versions; `recordTaking`; `attachOrder` with its calls in `applyChatMessage` and `resolvePending`; the handler of `buyer_reply_due` with both use cases and the change between modes; what the traces keep; records of its notices. Until T5, `advanceOrderTaking` only ends stopped takings and leftovers, gives the turns of a taking today's notice, closes them and clears `dueAt`; it writes nothing to the buyer. No business has a connected number, so nobody sees that step.
**Out of scope:** writing to the buyer (T5); pushing the notices (T6); entry of `chosenOption` (T4).
**Acceptance criteria:**
1. With simulated answers, product criteria 2, 3, 8, 16, 18, 19, 25, 26, 27, 33 and 38, up to what is saved and noticed.
2. With «Apagado», and with «Solo toma el pedido» in a chat never handed over, the same conversation gives the same orders, outcomes and notices as before.
3. A message with `chosenOption` of an own reply saves the agency without AI; one of another business saves nothing.
4. A taking in progress and the option changes to «Atiende solo»: the next message of the buyer gets its reply. If the taking had no order and that message creates it, the order is attached.
5. From the handover on, the buyer writes name, address, district and DNI: no trace or masked text written from then on holds them, nor when one of those messages had an invalid block and returns as context. The trace of the handover holds no word of the earlier messages; their masks stay as they were.
6. Pedido #1041 gets its capture and then its address, and a new purchase is handed over: that address is not taken.
7. The stage fails five times: «No pudimos revisar un mensaje», and no taking.
8. A polo without size, handed over with name and DNI already given, and the seller chooses M in the app: the taking has the order and its data, and it is due. The same if it was returned. In a chat without a taking, the choice writes the same as before.
**Tests:** units of handover, own message, dropped value; integrations from `an outgoing message without the keyword…` to `the copy of Yoyos's own message…`, the capture ones, the earlier purchase, the traces, the invalid block, the stopped taking, the seller completing the product and the log one.
**Files:** modifies `orders/application/{apply-chat-message,resolve-pending,reply-capabilities,chat-source-message}.ts`, `orders/composition.ts`, `orders/domain/{chat-message-outcome,reader/readings,reader/masking,reader/trace}.ts`, `orders/application/reader/build-message-trace.ts`, `orders/infrastructure/reader/stages/intent/versions.ts`, `products/application/identify-products-in-image.ts`, `chats/infrastructure/order-source-message-repository.ts`, `automatic-replies/{application/open-reply-reading,composition}.ts`, `composition/event-handlers.ts`; creates the reader and taking files of section 12 for reading. Pattern: `reply-facts.v1.ts` and `open-reply-reading.ts`.
**Review:** own — concurrency, idempotency, payments, personal data in traces.
**Depends on:** T0, T1, T2.

### T4. Sending through Meta and counter

**Scope:** 5.9, 5.10, 5.11; the time zone; the adapter of the port in place of `notConnectedReplySender`; the fake server.
**Out of scope:** what is written; pushing the notices (T6); the web inbox.
**Acceptance criteria:**
1. The fake server gets a text and a list with the documented shape, to a phone, and to a person without phone.
2. No answer in time: in doubt, counted, not repeated. A later `delivered` makes it sent.
3. Message 800 records one notice. At 1,000 the next one leaves; refused with 131042, sending stops, and it returns with a handover that Meta accepts or with the new month.
4. The same refusal as `failed` gives the same end.
5. Two sends at once from 799 leave 801 and one notice.
6. Touching «Shalom Cayma» enters as a text with its option, once although it repeats.
7. A cut connection: not sent, not counted. «Atiende solo» sends its replies through the same exit.
**Tests:** unit of the month; integrations of sends, 800, new handover, `failed`, last month and `503`.
**Files:** modifies `messaging-connection/{composition,application/connect-messaging-number}.ts`, `messaging-connection/infrastructure/{messaging-connection-repository,message-count-repository}.ts`, `messaging-connection/infrastructure/meta/{meta-messaging-provider,fake-meta-server}.ts`, R5's `message-notices.ts`, `message-mapping.ts` and `receive-provider-notice.ts`, R1's `register-provider-messages`, `automatic-replies/{composition,application/confirm-reply-sent}.ts`, `composition/event-handlers.ts`; creates the `messaging-connection` files of section 12. Pattern: `meta-messaging-provider.ts`.
**Review:** own — external integration, concurrency, isolation.
**Depends on:** T0, T1 (the count's repository); **R3** (`openAccess`, worker variables) and **R5** (which includes R1).

### T5. Conversation up to the total

**Scope:** 5.4 whole except the closing; `planTaking` without its closing row; the fixed texts before the closing, the list, writing with its check; `deliverReply`; the due takings in the minute job.
**Out of scope:** the closing and reacting to changes of the order (T7); Meta's format (T4); pushing the notices (T6).
**Acceptance criteria:**
1. Product criteria 4 to 7, 9 to 11, 17, 20, 23, 32, 34 and 39; 1 and 5 up to the capture; 28 and 37 in the messages before the closing. An order fully paid only ends the taking.
2. The buyer never answers the first message: no second message, now or in a day.
3. Two takings of one chat with something to say: one message per run, both in the end.
4. The setting changes with a message saved: it is cancelled. Chosen again and handed over again, the taking continues with the messages already used.
5. After the seller completes the only product, the total goes out with the data given before. After they decline it nothing goes out, and if it is undone within its life, the buyer's next message goes on with the same data. «Preguntar» on the product renews its life, and the taking does not end before it.
6. A capture without agency: after 2 minutes the agency is asked once; an «ok» and an edit of the order ask nothing more, and the seller is told once. With only the DNI missing, the DNI is asked.
7. The suites of `advanceChatReplies` pass unchanged after the extraction.
**Tests:** the unit titles of planning, list, texts and draft check, except the ones of the closing and the new total; `a new handover after the option returns…`; `a returned taking whose product…`; `a declined product keeps…`; `a taking without an order whose products expire…`.
**Files:** modifies `automatic-replies/{composition,application/advance-chat-replies,application/write-reply,application/republish-due-replies,domain/check-draft}.ts`, `composition/event-handlers.ts`; creates the remaining taking files of section 12 except `touch-taking.ts`. Pattern: `advance-chat-replies.ts` and `plan-reply.ts`.
**Review:** own — amounts, message limit, concurrency.
**Depends on:** T2, T3. It works with a fake of the port.
**Implementation notes:** `quoteForChat` inserts a `Quotation` and one `DeliveryRate` per option, and a taking runs once per message, change of the order and wait: quote only when the step needs a price or a delivery is to be saved, never for a returned taking without new data. Read the takings of the chat with their orders, messages and pendings in one query of each kind, not per taking. The job expires at 60 s and one message takes up to 25 s (writer and sender): send at most one message per run and leave the other takings due. The minute job takes at most 50 chats per company, in one statement with `SKIP LOCKED`, as `takeDueChats` does.

### T6. Notices to the team

**Scope:** 5.12; the texts of the product's table in es and pt; the route of the target; opening them in the app; the unsent ones in the minute job.
**Out of scope:** deciding when a notice is due (T3, T4, T5, T7).
**Acceptance criteria:**
1. Each kind gives the title and body of the product, without the buyer's text or data.
2. An administrator and a seller get it, a warehouse keeper does not, and a repeated event sends no other.
3. «Faltan datos del pedido #1042» opens the order; one without an order, «Mensaje de un cliente»; the one of 800, «Respuestas automáticas» for the administrator and Inicio for the seller.
4. A notice whose publication was lost arrives within two minutes.
5. A notice of another business answers `404`.
**Tests:** the mobile title of team notices; integration of recipients, once and `404`.
**Files:** modifies `notifications/{composition,infrastructure/push-device-repository}.ts`, `orders/presentation/seller-notice-routes.ts`, `composition/event-handlers.ts`, `automatic-replies/application/republish-due-replies.ts`, the app files of notices of section 10; creates the notification and text files of section 12. Pattern: `send-chat-message-notice.ts` after R2.
**Review:** own — who receives a notice, web and mobile contract.
**Depends on:** T0; **R2** (recipients `attending`, «Mensaje de un cliente»).
**Implementation notes:** The minute job reads the unsent notices with a limit per company, oldest first. The devices of the recipients are read in one query, and the push is sent outside any transaction.

### T7. Closing, E2E and documents

**Scope:** 5.8 with its calls in the transactions of `orders`; the closing row of `planTaking`, its texts and its day (`moveDispatchDay`); the new total after a change of the order; the query of the internal count; the E2E; the permanent documents of section 15.
**Out of scope:** Meta's format; the push of the notices.
**Acceptance criteria:**
1. Product criteria 1 whole, 12 to 15, 29 to 31, 35 and 40; 28 and 37 in the closing.
2. The option changes with a payment under review; it is confirmed later: nothing goes to the buyer and «Avísale al cliente…» is recorded.
3. The saved day has come: the closing says the next one and the order keeps it. A day set by the seller is respected, and if it has passed no date is said.
4. The seller sets the agency in the web on an order with a capture waiting: its report is compared, without the buyer writing.
5. The seller completes a second product, or undoes it, after the total was said: the new total goes out while one of the 3 is left.
6. An order without a taking changes, is paid and is cancelled exactly as before.
7. The query of the internal count gives, for three takings of which one was paid in the next month, 3 taken and 1 paid in the first.
**Tests:** the unit titles of the closing and the new total; the integrations of closing, partial payment, stock, change of option, 24 hours and approval before the delivery; the E2E.
**Files:** modifies `orders/composition.ts`, which gives the capability to the transactions of 5.8, and `automatic-replies/{composition,domain/taking/plan-taking,application/taking/advance-order-taking,presentation/taking-texts}.ts`, `composition/event-handlers.ts`, `docs/`; creates `application/taking/touch-taking.ts`, `orders/application/move-dispatch-day.ts`, `tests/e2e/order-taking.spec.ts`. Pattern: `orders/application/deduct-due-stock.ts` and `tests/e2e/messaging-connection.spec.ts`.
**Review:** own — payments and stock transactions, one closing.
**Depends on:** T4, T5. The notices are recorded without T6 and pushed with it.

### T8. Savings mode for every business; «Atiende solo» behind its feature

Founder decision of 02/01/2027.

**Scope:** 5.13 with `settingsInForce` used by every reader; the additive migration of section 7; the entry, page, API and app screen without the feature; «Atiende solo» only with it; the connected-number check of the handover; the notices, chat replies and count without the feature.
**Out of scope:** switching `official_whatsapp` on; what a taking writes (T5, T7); evaluations with real AI.
**Acceptance criteria:**
1. Product criteria 41 to 43.
2. A saved «Apagado» stays off. A business on «Atiende solo» without the feature shows and behaves as «Solo toma el pedido», and is on «Atiende solo» again with the feature, without any write.
3. Choosing «Atiende solo» without the feature is rejected with `FEATURE_OFF` and its text in es and pt; neither web nor app shows the option.
4. Saving only the keyword or the pause with nothing saved leaves `takes_order` and stops no taking.
5. Without a connected number the keyword starts no taking, calls no AI and sends nothing. In a chat with no unfinished taking it gives no notice; with one in progress the message takes the chat back like any other.
6. The migration turns `off` rows into `takes_order` with a null date and keeps `attends` and `takes_order`; the database refuses `off` with a date and `attends` without one.
7. The settings of one business are never read for another.
**Files:** modifies `shared/{reply-keyword,contracts/automatic-replies}.ts`, `automatic-replies/{domain/reply-settings,application/reply-settings,application/open-reply-reading,application/advance-chat-replies,application/taking/read-seller-message,composition}.ts`, `automatic-replies/infrastructure/{settings-repository,reply-reads}.ts`, `automatic-replies/presentation/{settings-routes,reply-routes,settings-texts}.ts`, `messaging-connection/{sending-composition,infrastructure/messaging-connection-repository}.ts`, `apps/core/app/routes/{automatic-replies,private-layout}.tsx`, the app files of settings and chats; creates the migration. Pattern: `20261231182149_add_reply_mode`.
**Tests:** unit of the settings in force and of both default words; API rejection and absent option; web and mobile with and without the feature; keyword without a number; keyword saved with no row; the migration; `tests/e2e/automatic-replies.spec.ts`.
**Review:** own — a default for every business, migration, web and mobile contract.
**Depends on:** T0 to T4 and T6.

### Final verification

1. Core with the fake Meta server and simulated AI: the 40 criteria of the product, the ones of the screens on web and on the Android emulator, with captures.
2. Memory of the worker and of its OCR process with ten photos in a row, against section 12.1 and the free memory of the server.
3. With Meta's test number: a text, a list, its answer and the statuses.
4. With Yoyos's own number, done by people: the product's table «To prove with Yoyos's own number». The official connection and the feature `automatic_replies` stay off for every business until it passes.

Results go in the pull request description.

## 17. Open items and decided questions

### Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. The option was changed with an order being taken, it is chosen again, and the seller hands that chat over again. Does Yoyos continue? | Yes, with the messages already used | Design reviewer, approved by the coordinator | The seller asks for it, a refusal would have no explanation in the product, and the limit is not renewed | Refusing it with a new notice |
| 2. Is it accepted that an audio of the seller does not return the chat, because Yoyos only stores audios and ignores them on purpose? | Yes, as a known risk of this version, declared in the pull request and in `automatic-replies.md` | Design reviewer, approved by the coordinator | Any text returns the chat, and the last look stops what has not left | Reading every type of copy sent by the store |
| 3. The buyer never answers the first message. Does Yoyos write again or tell the seller? | No second message and no notice | Design reviewer, approved by the coordinator | The founder's «avisa al vendedor» follows the extra request, and the product says "The buyer leaves midway: Nothing". Whoever answers in part and stops does reach the notice. To show to the founder in the pull request | A notice for each buyer who left: it asks the seller for nothing specific |
| 4. A capture arrives and only the DNI of who collects at the agency is missing. Is the payment compared at once? | No, it waits like one without delivery, and the seller gets that notice | Design reviewer, approved by the coordinator | The order cannot hold the agency delivery without the document, so its total lacks it, and S/ 35.00 could be confirmed as the whole payment of S/ 43.00 | Comparing it at once, as the product said |
| 5. Is a taking whose products expired deleted? | It is closed and emptied of the buyer's data; the messages sent stay | Design reviewer, approved by the coordinator | The product asks to delete the data, and that is met. The messages follow the rules of any reply and serve to recognize Yoyos's own copies. Only without an order (5.4) | Deleting it with its messages |

### Decided unless objected

Accepted by the review gate without objections.

- The order taking is part of «Respuestas automáticas» and uses its queue and its table of messages, whose key changes.
- To read data given before the handover, the AI receives again the buyer's messages of the current purchase, unmasked, up to 48 hours, 40 messages and 24,000 characters, only for a chat that is handed over. Traces keep none of those words.
- A message that certainly did not arrive does not use one of the 4. One in doubt does.
- After the second request, the seller is told what is missing 2 minutes after the buyer's last message, or 30 minutes after the request if the buyer does not write. The product fixes no time for the second case.
- Sending stops at Meta's refusal for payment only with 1,000 or more counted. Below that it is an ordinary refusal, because the notice would be false.
- On a stopped number, the first message of a new handover is a real attempt. If Meta refuses it, the seller gets the notice of the limit.
- If Yoyos cannot read the time zone of the Meta account, the month follows the country's.
- OCR runs with `tesseract.js` in a process of its own, started by the worker: about 170 MB of memory while it is used and 56 MB more of image.
- The operation number, amount and date read from a capture are kept with the payment, also after confirming or rejecting it, and no screen or answer shows them.
- A report taken in the chat that waits for its delivery still competes with other reports of the same amount and name, so in doubt nothing is confirmed.
- The installed app needs a new APK: the old one cannot read the new setting.
- The internal count is a query, not a table or a screen.

### Open items

- **Waiting for the founder, from the receiving design:** the variables of the connection in `compose.prod.yaml`. Without them the worker cannot send.
- **Before the first business:** the paid reading with real AI, and the checks with Yoyos's own number.

[list]: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages.md
[text]: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages
[send]: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
[status]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
[errors]: https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
[pricing]: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
