# Message inbox on the web: technical design

**Status:** design closed, pending implementation. Based on [the product definition](bandeja-de-mensajes-en-la-web-atender-a.md). Base: branch `bandeja-de-mensajes-en-la-web-atender-a` at `233de8023`, which includes `main` and the savings mode with its T5 (the conversation up to the total) and T8. This branch goes to `main` after the savings mode.

## 1. Technical goal

Core lists the chats of a business, reads one conversation with its orders, and sends what a person writes on the web through `sendProviderMessage`, the only exit to the provider. Each message a person sends is a row, `SellerSend`, saved before anything leaves, with the browser's id as idempotency key. A job sends the rows of a chat one at a time. When one leaves, or may have left, it also becomes an outgoing `ChatMessage`, so the pause, the take-back and the handover of `automatic-replies` work without a rule of their own. The web asks again every 4 seconds.

```text
Browser ── POST message (id) ──> SellerSend queued ──> seller_send_due (key = chat)
                                                            │
                          last look under the contact lock  │  sendProviderMessage ──> provider
                                                            ▼
              SellerSend sent / in_doubt ──> ChatMessage ──> message_created ──> automatic-replies
              SellerSend not_sent  (no ChatMessage)     └──> buyer_reply_due (Yoyos goes on)
Provider ── status (reference = attempt) ──> SellerSend, or else BuyerReply
Browser ── every 4 s: list, open conversation, panel <── ChatMessage + UnshownMessage + SellerSend + BuyerReply
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where it lives | A new feature, `features/inbox/`: what a person sends, the reads of the screen and the screen. `chats` keeps the messages that arrive and the read mark. `orders` keeps the order, its link and the order made from a chat |
| What a person sends | Its own table, `SellerSend`. `ChatMessage` is not used for it, because every reader takes an outgoing row as «the seller wrote» and a message that did not leave must not count |
| What left or may have left | Inserts an outgoing `ChatMessage` in the transaction that settles the send. It is released and published like any other, so `readSellerMessage` and the pause read it unchanged |
| Who sends | A job, `seller_send_due`, with the chat as ordering key. The request saves and answers. Reason: one order for all the people of a chat, and a crash leaves a row that the next run settles |
| No repeated message | The browser creates the `id`. A repeated `POST` answers the stored state and sends nothing. **Reintentar** is another route and moves a row only from the attempt the browser saw |
| Reference given to the provider | `attemptId`, new in each attempt, so a late status of an old attempt never touches the new one |
| Buyer messages Yoyos does not show | Their own table, `UnshownMessage`, with kind and time. Nothing that reads `ChatMessage` today can meet one, so the order reader, the release and the notices need no exception |
| 24 hours | `findLastBuyerMessage` of `chats` also reads `UnshownMessage`. It is the one read that `automatic-replies` uses in both options, so the count is the same for everyone |
| Chat order, unread and read | Three columns on `Chat`, written in the transaction that stores each message. Counting them on each read does not hold with thousands of chats |
| Live updates | The page asks again: 4 s, and 1 s while a message of the open chat is leaving. No socket. Reason: it meets the 5 seconds, needs no shared state between `web` and `worker`, which are two processes, and the reads are bounded and indexed |
| List pages | The request carries how many chats to return (30, 60…, at most 990), so every loaded row stays live and none repeats or is skipped when the order changes |
| Conversation pages | 30 by cursor (`at`, `id`) over the four sources |
| Search | `POST`, never in the address: a name or a number in a URL ends in access logs |
| Photo | The browser uploads it with the existing `POST /api/images` and sends the `imageId`. The provider's adapter turns it into JPEG or PNG of at most 5 MB, uploads it and sends it by its media id |
| A copy of a message of Yoyos | The provider, or the linked phone, can bring back what Yoyos wrote. It is recognized when it is stored, with the rule `automatic-replies` has (`isOwnMessage`), and marked on its `ChatMessage`. A marked row never marks the chat as read and is never shown |
| What counts as read | Everything the chat had received when the conversation was read, by reception and not by place in the conversation. Reason: a message delivered late takes an old place |
| Deploy and rollback | No existing table, column or enum receives a value the running version cannot read. What is new goes in new tables or in new columns it does not select. Reason: a stored value it cannot read makes it lose a buyer's message for good |
| Yoyos waits for the seller | The claim of a send of Yoyos (`markSendStarted`) fails while a seller's message of that chat is leaving. It is composed outside `automatic-replies`' use cases, so none of them changes |
| Order from the chat | `createCompleteOrder` takes an optional `chat`. It locks what a buyer message locks, refuses once if an order appeared meanwhile, and ends the pendings that the order resolves, which are remembered in their own table, `SavedPending` |
| Order link | Sent as a `SellerSend` of kind `order_link`. The text is built when it is accepted and on each retry |
| Feature switch | None. Receiving from the provider keeps its existing feature, `official_whatsapp` |
| Mobile app and `shared/contracts` | No change. The contracts of the inbox are web-only and live in the feature |

## 3. Verified current state

| Piece | Location (`apps/core/src/…`) | State |
| --- | --- | --- |
| Only exit to the provider | `features/messaging-connection/application/send-provider-message.ts`, `sending-composition.ts` | Reused. One attempt, counts before and gives back a refusal. It checks neither the 24 hours nor whose number the chat is. `afterLimit: "try"` exists |
| Kinds of outgoing message | `features/messaging-connection/domain/outgoing-message.ts`, `infrastructure/meta/send-message.ts` | Text and list. No photo |
| Provider statuses | `features/messaging-connection/application/record-message-status.ts`, `composition/provider-statuses.ts` | Reused. They only reach `BuyerReply` |
| Month's count | `features/messaging-connection/application/read-message-count.ts` | Reused: `{ sent, stopped }` or `null` |
| State and number of the connection | `features/messaging-connection/application/read-messaging-connection.ts` | Reused: connected, disconnected (cut, keeps the number), not connected |
| Receiving | `receive-provider-notice.ts`, `infrastructure/meta/message-mapping.ts`, `chats/application/register-provider-messages.ts` | Anything but text, photo and list choice is dropped and counted |
| Copies of one message | `features/chats/domain/message-copy.ts` | By identifier; by content only between the phone and the provider, within 60 s |
| Release and publication | `features/chats/application/release-chat-messages.ts` | Publishes the unpublished messages of a chat in order of reception |
| Seller writing | `orders/application/apply-chat-message.ts` (`applySellerMessage`) → `automatic-replies/application/taking/read-seller-message.ts` | Reused. It already reads the caption of a photo |
| Last look of Yoyos | `automatic-replies/application/advance-chat-replies.ts` and `taking/advance-order-taking.ts` (`lastLook`) | Under the contact lock they read the outgoing `ChatMessage` rows, then call `markSendStarted`, which `createChatReplies` gives to both from one object. When it answers `false` they leave the message saved, due again in 2 minutes. While a taking is in progress the handler of `buyer_reply_due` runs only the taking |
| Copies of Yoyos's own messages | `automatic-replies/domain/taking/own-message.ts`, `findOwnMessages` in `infrastructure/taking-repository.ts` | By external id, or by equal text up to 10 minutes after the start of a send without one. Used when a seller's message is read; storing does not use it |
| Messages of Yoyos | `BuyerReply` | `findChatReplies` reads only those that answer a message; those of a taking without one are not returned |
| Chats | `Chat`, `ChatMessage` in `prisma/schema.prisma` | No last message time, no read mark. Index `(companyId, chatId, sentAt, id)` |
| Whose number a chat is | `Contact.externalStorePhone`, `LinkedStoreNumber` | Known, but no read answers it |
| Orders of a chat | `orders/application/find-chat-orders.ts`, `load-chat-pendings.ts`, `domain/message-order.ts` | Marks and order in progress by message ids. Indexes `(companyId, chatId, createdAt desc)` and `(companyId, customerId, createdAt desc, id)` exist |
| Order link | `orders/application/load-order-link-message.ts`, `record-link-action.ts`, `presentation/order-view-saved.tsx` (`SendLink`) | The web opens `wa.me` |
| Review | `presentation/order-review-session.tsx`, `order-review-dialog.tsx` | After confirming, the seller presses again |
| New sale | `app/routes/order-new.tsx`, `orders/application/create-complete-order.ts` | The order has no chat. `savePendingOrder(order, source)` can already save one |
| Resolving a pending | `orders/application/resolve-pending.ts`, `pending-choice.ts` (`lockPendings`) | Locks contact, open order and pendings, in that order |
| Choices already made | `orders/infrastructure/pending-resolution-repository.ts` | Every buyer message reads those of its chat and accepts only the kinds `added` and `declined`; any other fails that message for good |
| Images | `shared/images/index.ts`, `POST /api/images` | JPG, PNG and WebP up to 10 MB, stored as they are. `sharp` is a dependency |
| Jobs | `shared/events/`, `composition/event-handlers.ts` | At least once, no outbox. An ordering key needs a dead letter. A worker looks every 2 s |
| Permissions | `features/users/domain/role-permissions.ts`, `app/page-access.ts` | `chats.attend`, `orders.view` and `orders.sell` exist. Administrator and seller have the three |
| Browser requests | [frontend-development.md](../frontend-development.md) | TanStack Query with `requestJson` and Zod; the cache is per company and person |

## 4. Gaps this design closes

1. No list of chats, conversation, unread count or read mark is served (5.1 to 5.3, 7.1).
2. A buyer's audio, video or file leaves no trace and does not renew the 24 hours (5.4, 7.2).
3. Nothing keeps what a person sends before it leaves, nor its state (5.5 to 5.7, 7.3).
4. A photo cannot be sent (5.8).
5. Nothing says whether a chat can be answered from here and until when (6.2).
6. Yoyos could write while a seller's message is leaving (5.9).
7. Provider statuses do not reach a person's message (5.7).
8. An order made by hand cannot belong to a chat (5.10).
9. The orders of a chat's customer have no read, and the order link does not leave through the provider (5.11, 5.12).

## 5. Use cases

`access` is `{ companyId, userId }` from the session. Every use case runs in the company's context. All return `Result`. `PERSISTENCE_UNAVAILABLE` is common and not repeated.

### 5.1 `listInboxChats` (`inbox`, new)

- **Input:** `{ limit: 30…990, search: string | null, filter: "all" | "unread", keep: ChatId | null }`. `keep` is the open chat, which stays in «Sin leer» after it is read.
- **Deps:** `findInboxChats(query)`, `countUnreadChats()`, `findOrdersInView(chats)` of `orders`, `readMessageCount` and `readConnection` of `messaging-connection`, `hasLinkedNumber()`.
- **Output:** `{ chats, hasMore, unreadChats, freeMessages, numberState }`.
- **Flow:**
  1. Read `limit + 1` chats with activity, newest first, with their label and last message, in one statement.
  2. Read the order in view of those chats in one statement. Without `orders.view` the field is absent.
  3. Derive `freeMessages` (6.4). A count that cannot be read gives `null` and does not fail the list.
- **Search:** letters look into the name and the username with `unaccent(lower(…))`, as `customers` does. A term with only digits, spaces, `+`, `-` and brackets is compared by its digits with those of the number.

### 5.2 `readInboxChat` (`inbox`, new)

- **Input:** `{ chatId, before: MessageCursor | null }`.
- **Deps:** `findInboxChat(chatId)`, `findConversation({ chatId, before, limit: 31 })`, `findOrderMarks(messageIds)` of `orders`, `resolveAnswerState(chatId)` (6.2), `readChatAttendance(chatId)` of `automatic-replies`.
- **Output:** `{ chat, items, nextCursor, answer, attendance, readUpTo }`. `readUpTo` is the latest reception among all the buyer messages of the chat, `ChatMessage` (not history) and `UnshownMessage`, wherever they fall in the conversation; null without any. It is read before the items, so a message that arrives between the two reads stays unread.
- **Errors:** `CHAT_NOT_FOUND`, also for a chat of another business.
- A failure to read the connection does not fail the conversation: `answer` is `{ kind: "unknown" }`.
- With `before`, only `items` and `nextCursor` are computed.

### 5.3 `markChatRead` (`chats`, new)

- **Input:** `{ chatId, upTo: Date }`. `upTo` is the `readUpTo` core gave, so a message that arrives meanwhile stays unread.
- **Flow:** lock the `Chat` row; lower `upTo` to the latest reception the chat has, because it comes from the browser and a time in the future would hide what has not arrived; set `readAt = GREATEST(readAt, upTo)`; set `unreadCount` to the buyer messages received after it, of `ChatMessage` (not history) and `UnshownMessage`. Repeating it changes nothing.
- **Example:** A, sent at 10:00, is received at 10:05. B is sent and received at 10:01. B is the newest in the conversation, `readUpTo` is 10:05, and the chat ends with 0.

### 5.4 Changes in `chats` when storing

`registerProviderMessages` and `storeMobileMessage`, in their transaction and with the contact locked, call `recordChatActivity`:

| What was stored | `lastActivityAt` | `unreadCount` | `readAt` |
| --- | --- | --- | --- |
| A new buyer message | Raised to its time | +1 | — |
| A new message written in WhatsApp | Raised to its time | 0 | Its reception |
| A copy of a message of Yoyos | — | — | — |
| History, or a copy of a stored message | Raised to its time | — | — |
| A history row that arrives again as new | Raised to its time | As a new one | As a new one |
| `UnshownMessage`, inserted once | Raised to its time | +1 | — |

**Copies of Yoyos's messages.** For each outgoing row that is stored for the first time, or that arrives again as new, both use cases ask `isCopyOfReply(row)` before recording the activity. It calls `findOwnMessages(chatId, receivedAt - ownCopyMinutes)` and `isOwnMessage`, given the WhatsApp id of the row, so a copy that arrives before the external id is saved is recognized too. If it is one, the row takes `copyOfReply = true` and nothing of `Chat` moves. The row is still released and published, and `automatic-replies` ignores it as today. The use cases of `chats` receive this as a dependency. `chats` reaches both through `automatic-replies/own-message-composition.ts`, which imports nothing of `chats` but types, so there is no cycle.

`providerMessageOf` gains a content `{ type: "unshown", kind }` for incoming messages that are not history. The kind is `audio`, `video`, `sticker`, `document`, `location`, `contact` or `other`. Groups, reactions, edits, deletions and notices of the number itself stay dropped and counted, and so does everything outgoing. `firstIncomingAt` is kept as for any buyer message. Nothing is published for them.

### 5.5 `acceptSellerMessage` (`inbox`, new)

- **Input:** `{ id: SellerSendId, chatId, content: { kind: "text", text } | { kind: "image", imageId, caption: string | null } }`.
- **Deps:** `findSend(id)`, `lockChatContact(chatId)`, `resolveAnswerState`, `imageExists(imageId)`, `insertSend`, `recordChatActivity`, `transaction`, `publishSendDue`, `clock`, `newAttemptId`.
- **Output:** `SellerSendView`, the state the browser shows.
- **Errors:** `INVALID_INPUT`, `CHAT_NOT_FOUND`, `IMAGE_NOT_FOUND`, `CHAT_NOT_ANSWERABLE` with its reason, `ID_IN_USE` when the id belongs to another chat or content.
- **Flow:**
  1. If the id exists in this chat with the same content, publish again when it is still queued and return its state.
  2. Resolve the answer state and apply the column «Accepting» of this table. What is kept reached Yoyos, so the job settles it.

  | Answer state | Accepting (5.5, 5.6, 5.12) | In the job (5.7) |
  | --- | --- | --- |
  | `open` | Saved | Sent |
  | `window_closed`, `never_wrote` | Saved | `not_sent`, `window_closed` |
  | `disconnected` | Saved | `not_sent`, `disconnected` |
  | `linked_phone`, `other_number` | `CHAT_NOT_ANSWERABLE`, nothing saved | `not_sent`, `disconnected`: the number changed while it waited |
  | `unknown` | `PERSISTENCE_UNAVAILABLE`, nothing saved | The row is not touched and the job fails, to be retried |

  3. In a transaction: lock the contact, insert the row as `queued` with `queuedAt` and `waitingSince` now, raise the chat's activity and mark it read.
  4. After commit, publish `seller_send_due`. A failed publication is logged and the answer is still the saved row (9.2).

### 5.6 `retrySellerMessage` and `readSellerSend` (`inbox`, new)

- **`retrySellerMessage({ id, attempt })`:** moves the row to `queued` only if its state is `not_sent`, derived as in 6.1, and its `attempt` is the one given. It resolves the answer state as 5.5 does. In a transaction with the contact locked, it sets `attempt + 1`, a new `attemptId`, `queuedAt` and `waitingSince` now, and empties reason, start, external id and receipts; for `order_link` it builds the text again; it raises the chat's activity and marks it read, so the message is last in the conversation and in the list. After commit it publishes. If the row had moved, it answers the current state: two people pressing send once.
- **`readSellerSend(id)`:** the state, or `SEND_NOT_FOUND`. It answers «Verificando…».

### 5.7 `advanceSellerSends` and `applySendStatus` (`inbox`, new)

`advanceSellerSends({ companyId, chatId })` is the handler of `seller_send_due`.

1. Call `release` of `chats` for the chat, which publishes a message a crash left unpublished.
2. **Transaction A**, with the contact locked: take the oldest unfinished send. If it has `startedAt`, a former run died: settle it as `in_doubt`. If more than `sendQueueLimitMs` (5 minutes, adjustable) passed since `waitingSince`, settle it as `not_sent` with `other`. Otherwise resolve the answer state again and apply the table of 5.5. If it is open, set `startedAt`.
3. With no transaction open, call the sender with `reference: attemptId`, `startedAt` and `afterLimit: "try"`. The deadline is 15 s for text and 60 s for a photo.
4. **Transaction B**, with the contact locked: settle by `attemptId` (5.7.1), and set `waitingSince = now` on the sends of the chat still queued within their limit. The limit therefore counts from each one's turn, and several slow photos do not expire the last ones.
5. After commit: `release`, then `buyer_reply_due` of the chat, so a message of Yoyos that waited goes on or ends. If another send is queued, publish `seller_send_due` again.

**5.7.1 Settling.** `sent` and `in_doubt` insert the `ChatMessage`: outgoing, `uploadedByUserId` null, `sentAt = startedAt`, `receivedAt = now`, `sellerSendId`, and the external id, or `attemptId` in doubt. If the chat already has a row with that external id, that row takes `sellerSendId` and none is inserted. An `order_link` also calls `recordLinkAction` of `orders` with `attemptId` as its id. `not_sent` writes neither.

`sentAt` is the start and not the acceptance, because the pause and the last look of a taking compare it with the moment the chat was handed over, and `readSellerMessage` compares `receivedAt`. With the start, a message that waited while the chat was handed over counts as written after it in both.

**A copy that comes back first.** When a stored outgoing row is a copy of a send of this chat, by the same rule as 5.4 over `SellerSend`, the row takes `sellerSendId` at once.

`applySendStatus(status, failed)` follows `applyMessageStatus` of `automatic-replies`: it finds the send by reference or external id, locks the contact and reads it again.

| State of the send | Status | Effect |
| --- | --- | --- |
| Queued, or started without a result | Any | `not_ready`: the provider repeats it |
| In doubt | Sent, delivered, read | `sent`, with the external id also on its `ChatMessage`, unless another row has it, which then takes `sellerSendId` |
| Sent | Delivered, read | Sets the date once |
| Sent or in doubt, not delivered | Failed | `not_sent` with its reason. The `ChatMessage` and the link action stay: the seller was there |
| Delivered, read or not sent | Failed | Ignored |

`composition/provider-statuses.ts` asks `applySendStatus` first and, when it answers `not_found`, `applyConfiguredMessageStatus`.

### 5.8 Changes in `messaging-connection`

- `OutgoingMessage` gains `{ kind: "image"; bytes: Uint8Array; contentType: string; caption: string | null }`. `inbox` reads the bytes with `readImageBytes`.
- The adapter's `postMessage` prepares the photo, uploads it to the number's media and sends it by id. JPEG and PNG of up to 5 MB go as they are. The rest becomes JPEG on white, turned as its orientation says, at most 2,560 px per side and quality 85, lowered until it fits.
- A photo that cannot be prepared or uploaded certainly did not leave: it answers `refused`, and the count gives it back.
- `readConnection` (state and number, without the access) is exported for the answer state. Whether a chat is of that number is answered by `contacts`, which owns `externalStorePhone` and `LinkedStoreNumber`: `chatNumberOf(chatId, storePhone)`, new. `sendProviderMessage` does not change.

### 5.9 Changes in `automatic-replies`

- **`readChatAttendance(chatId)`** (new): `"taking"` with an unfinished taking in progress (`isInProgress`); `"attending"` when the mode in force is `attends` and no pause is running; else `null`. The screen shows it only while the chat can be answered from here.
- **Composition only:** `markSendStarted` is given composed with `hasSendLeaving(chatId)` of `inbox`, which reads, under the contact lock the caller holds, a send that is queued within its limit or started. While there is one, a claim answers `false`. Both callers already treat it as «another run got there first». The message stays saved and comes back with `buyer_reply_due` (5.7), or in 2 minutes. Only the claim is gated (from no start to a start), never the release of a claim (`release` in both callers).
- **The seller takes an order back.** With a taking in progress, `createChatReplies` gives the taking the same composed `markSendStarted`, so nothing of Yoyos starts while «yo te ayudo» is queued or leaving. When it is settled, its `ChatMessage` makes the next `lastLook` cancel the saved message with `seller_wrote`, and `readSellerMessage` returns the taking (`takeBack`), whichever runs first. A message that did not leave writes no `ChatMessage`: the order stays with Yoyos and `buyer_reply_due` lets it go on.
- **Composition only:** `settleReply` is given composed with `recordChatActivity` for `sent`, `not_sent` and `in_doubt`, in the object both the replies and the takings use. `failReply` is composed with `recordChatActivity` too, so a message reported later as not delivered raises its chat. Neither touches the read mark.

### 5.10 `createCompleteOrder` with a chat (`orders`, changed)

- **Input:** gains `chat?: { chatId: ChatId; seenOrderNumber: OrderNumber | null }`. `seenOrderNumber` is the highest number among the chat's orders when the sale was opened.
- **New error:** `CHAT_ORDER_CREATED` with `orderId` and `number`; `CHAT_NOT_FOUND`.
- **New use case `openChatSale(chatId)`:** the customer to fill in, when they have name and phone, and `seenOrderNumber`.
- **Flow**, added inside its transaction and only with `chat`:
  1. Check the order id, as today: a repeat answers the saved order and does nothing else. Then, before any other lock, `lockPendings` of the chat: contact, open order, pendings; and check the order id again under the lock.
  2. If the chat has an order that is not cancelled, was written by a buyer's message or a choice (it has an `OrderItemChange`) and has a number above `seenOrderNumber`, return `CHAT_ORDER_CREATED`. **Guardar otro pedido** sends the same sale with that number as seen.
  3. Without a customer in the input, use the one of the contact (`ensureCustomerForContact`). With one, the order is theirs. If the contact's customer was empty, the contact moves to it, by the rule `edit-order.ts` has.
  4. Save with `savePendingOrder(order, { chatId, customerId })`. The branch is the one of the sale and the seller is who saves.
  5. Payment, delivery and immediate delivery run as today. The whole sale uses one instant as its clock, so, in a business that closes with `confirmation_or_payment`, an order saved with its payment has an empty span in `messageOpenIntervals` and no pending joins it. With `dispatch` a payment does not close an order: it is open, and what waits joins it, as in any chat order.
  6. Each alive recognized pending whose product, or one of whose candidates, is in the order leaves `ChatPendings` and leaves a `SavedPending` (7.4) with the line of the order. As a choice does: a remembered «listo» ends without outcome or notice with the last recognized pending, and `recordCaseResolution` is called with the product of the line. The rest are not touched: they join the order by the derived rule if it is open, and keep waiting if it is not.
  7. `attachOrder(chatId, orderId)`, as a choice does.
- **After commit:** if the order was attached to a taking, publish `buyer_reply_due`.
- **Late answers:** `findLiveResolutions` also returns the `SavedPending` rows of the open order, as `added`, and `markResolutionRepeated` updates whichever table has the id. `late-answer.ts` and `apply-chat-message.ts` do not change. The app's reads of choices and the undo never look at the table, so installed apps see nothing new.
- **With the earlier version running,** in a deploy or after a rollback, the table is not read: «M» is read as a new message, as today, and no message fails.

### 5.11 `readChatOrders` and `findOrdersInView` (`orders`, new)

- **`findOrdersInView(chats: { chatId, customerId | null }[])`:** for each chat, the order on top: the newest in progress of the chat, else the newest in progress of the customer, else the newest. Cancelled ones are out. One statement with a lateral read per chat over the two existing indexes.
- **`readChatOrders({ chatId, previous: number })`:** the order on top with its aggregate, photos, labels, delivery line and link state; the previous ones with number, date, total and state; and `toResolve`, the alive recognized pendings that belong to no order, with names and what is missing. It reuses the life rules of `load-chat-pendings.ts`.
- **Error:** `CHAT_NOT_FOUND`.

### 5.12 `sendOrderLink` (`inbox`, new)

- **Input:** `{ id, orderId, chatId: ChatId | null }`. The order page sends `null` and core takes the order's chat, or the one of its contact.
- **Deps:** those of 5.5, plus `findOrderChat(orderId)` and `loadLinkMessage(orderId)` of `orders`, which answers the text that **Enviar enlace** uses today.
- **Errors:** those of 5.5, plus `ORDER_NOT_FOUND` (also when the order is neither of the chat nor of its customer), `ORDER_CANCELLED`, `STORE_LINK_REQUIRED`, `REVIEW_REQUIRED`.
- **Flow:** refuse what the link refuses today; under the contact lock, if that order has a link leaving, return that send; otherwise save it as in 5.5. Closed window and cut number are kept and settled, so the order page can say so after a reload.
- **`readOrderLink(orderId)`:** `{ chatId, answer, lastLink }` for the loader of the order page. `lastLink` is the newest `order_link` of the order; the page shows a line only if it is not `sent`.

## 6. Domain and typing

### 6.1 The send

```ts
type SellerSendId = Brand<string, "SellerSendId">;   // created by the browser
type SendAttemptId = Brand<string, "SendAttemptId">; // created by core, one per attempt

type SellerSendStatus =
  | { kind: "queued" }
  | { kind: "sending"; startedAt: Date }
  | { kind: "sent"; externalMessageId: string; deliveredAt: Date | null; readAt: Date | null }
  | { kind: "not_sent"; reason: NotSentReason }
  | { kind: "in_doubt" };

type NotSentReason = "refused" | "disconnected" | "monthly_limit" | "window_closed" | "other"; // those of SendOutcome
```

| From | To |
| --- | --- |
| `queued` | `sending`, `not_sent` |
| `sending` | `sent`, `not_sent`, `in_doubt` |
| `in_doubt` | `sent`, `not_sent` |
| `sent`, not delivered | `not_sent` |
| `not_sent` | `queued`, only by **Reintentar** |

`statusAt(send, now)` is the state everyone reads: a `queued` send whose `waitingSince` is older than `sendQueueLimitMs` is `not_sent` with `other`, and the job never sends it. A lost publication therefore ends by itself without a sweep.

### 6.2 Whether the chat can be answered

```ts
type ChatAnswerState =
  | { kind: "open"; until: Date }
  | { kind: "linked_phone" } | { kind: "disconnected" } | { kind: "other_number" }
  | { kind: "window_closed" } | { kind: "never_wrote" } | { kind: "unknown" };
```

`chatAnswerState({ connection, chatNumber, lastBuyerAt, now })` is pure and applies the first that fits:

1. The chat's number is the one of the connection: cut is `disconnected`; connected goes on with the 24 hours.
2. The contact has the identity of a linked phone: `linked_phone`.
3. There is no connection: `disconnected`. There is one with another number: `other_number`.
4. With the number connected: no buyer message is `never_wrote`; `now >= lastBuyerAt + 24 h` is `window_closed`; else `open`.

The chat's number is the connection's when `Contact.externalStorePhone` is that number or `LinkedStoreNumber` says so for the contact's account. A number that moved from QR to the provider is covered by the second.

### 6.3 Conversation items

```ts
type ConversationItem =
  | { from: "buyer"; id; at; text; photo: Photo | null; marks: OrderMark[] }
  | { from: "buyer_unshown"; id; at; kind: UnshownKind }
  | { from: "store"; id; at; text; photo: Photo | null }                 // written in WhatsApp
  | { from: "web"; id; at; text; photo; attempt: number; status: SellerSendStatus }
  | { from: "yoyos"; id; at; text; status };
type Photo = { kind: "ready"; url: string } | { kind: "loading" } | { kind: "unavailable" };
```

`at` is `LEAST(sentAt, receivedAt)` of a stored message, `queuedAt` of a send, and the send or settling time of a reply of Yoyos. Ties are broken by `id`. A reply that is only saved or was cancelled is not an item.

### 6.4 Free messages line

`freeMessagesLine(count)`: `null` without a count or under 800; `left` from 800 to 999; `stopped` when sending is stopped; `charged` above 1,000, because a message past the free ones only leaves with a card; `used` at exactly 1,000.

### 6.5 Layers

| Layer | Types and authority |
| --- | --- |
| Browser | Creates the send's id. Keeps drafts, unsent messages, search and position. Decides nothing about the 24 hours: it closes the box at `until` and core checks again |
| Contract | `inbox/presentation/schemas.ts`, Zod, parsed on both sides |
| Application | Branded ids; state derived with `statusAt` and `chatAnswerState` |
| Database | `CHECK` of content by kind and of state with its dates; unique external id |

## 7. Persistence

All tables have `companyId` with the context default, forced RLS with the standard policy, and composite foreign keys. Migrations are generated with Prisma and sort after `20270102054703_make_takes_order_the_default_reply_mode`. If the savings mode adds later ones, those of this branch are generated again on top before the pull request.

### 7.1 `Chat`

| Column | Type | Rule |
| --- | --- | --- |
| `lastActivityAt` | `timestamptz(3)`, null | Time of the newest item. Null: nothing to list |
| `unreadCount` | `integer`, 0 | `CHECK >= 0` |
| `readAt` | `timestamptz(3)`, null | Reception time up to which the chat is read. Null: never read |

- `readAt` is added with `DEFAULT now()`, which is then dropped: existing chats take the time of the migration without rewriting the table. With `unreadCount` at 0, everything earlier is read.
- **Data:** one statement sets `lastActivityAt` from the newest `ChatMessage` and `BuyerReply` of each chat, joined by company. It runs after the index on `ChatMessage`. `Chat` has one row per buyer, so it is a short update. A second one sets `copyOfReply` on the `ChatMessage` rows whose `whatsappMessageId` is the external id of a `BuyerReply` of the chat.
- **Second fill:** the same two statements, with `GREATEST` on `lastActivityAt`, and a count of `unreadCount` from `readAt`, run once after the deploy for what the earlier version stored meanwhile. They can be repeated without harm. T1 writes them, the description of the final pull request carries them, and whoever deploys it runs them.
- **Indexes**, each `CONCURRENTLY` in its own migration: `Chat (companyId, lastActivityAt desc, id)`; `Chat (companyId) WHERE unreadCount > 0`; `ChatMessage (companyId, chatId, LEAST(sentAt, receivedAt), id)`, which `findLastMessageTime` also uses.

### 7.2 `UnshownMessage`

`id`, `companyId`, `chatId`, `externalMessageId`, `kind` (`varchar(20)` with `CHECK`), `sentAt`, `receivedAt`. Unique `(companyId, chatId, externalMessageId)`. Index `(companyId, chatId, sentAt, id)`.

### 7.3 `SellerSend`

| Column | Rule |
| --- | --- |
| `id` | Of the browser. Primary key with `companyId` |
| `chatId`, `sentByUserId`, `orderId?`, `imageId?` | Composite foreign keys. `orderId` only with `order_link` |
| `kind` | `text`, `image`, `order_link` |
| `text?` | 1 to 4,000; with `image`, 1 to 1,000 or null |
| `state`, `reason?` | `CHECK`: reason only, and always, with `not_sent` |
| `attempt`, `attemptId` | From 1; `attemptId` unique per company |
| `queuedAt`, `waitingSince`, `startedAt?`, `settledAt?` | `waitingSince` is the start of its turn (5.7). `CHECK`: `startedAt` with `sending`, `sent` and `in_doubt` |
| `externalMessageId?`, `deliveredAt?`, `readAt?` | Unique external id per company; only with `sent`, except that a late failure keeps the external id |
| `createdAt` | |

Indexes: `(companyId, chatId, queuedAt, id)`; `(companyId, orderId, queuedAt)`.

### 7.4 Other changes

- `ChatMessage.sellerSendId`, null, with a composite foreign key added `NOT VALID` and validated in its own migration, and a partial index where it is set, `CONCURRENTLY`. Several rows may have the same one: each attempt that counted as written keeps its own.
- `ChatMessage.copyOfReply`, `boolean`, `false` by default: a constant default does not rewrite the table.
- **`SavedPending`**, new: `id`, `companyId`, `chatId`, `orderId`, `pendingId`, `item` (`jsonb`, `resolvedItemSchema`), `createdAt`, `repeatedAt?`. Composite foreign keys to `Chat` and `Order` with cascade. Unique `(companyId, orderId, pendingId)`. Index `(companyId, chatId, orderId)`. `PendingResolution` and its enum do not change.
- The three new tables are added to `companyTables` of `account-deletion`: `SavedPending` before `Order`; `UnshownMessage` before `Chat`; `ChatMessage`, then `SellerSend`, then `Order`, `Chat` and `Image`.

### 7.5 Reads

- **Conversation:** `UNION ALL` of four branches, each with its own `(at, id) < cursor`, order and `LIMIT 31`, then ordered and cut. The `ChatMessage` branch leaves out rows with `sellerSendId`, rows with `copyOfReply`, and rows whose `whatsappMessageId` is the external id of a send of the chat. So a message sent from the web, or by Yoyos, is one item whatever the provider reports and in whatever order.
- **Last message of each row of the list:** the same branches with `LIMIT 1`, lateral.
- This read adapter reads tables of `chats`, `contacts`, `customers` and `automatic-replies`, read-only, as `findUnclaimedNotices` does across features today. Reason: one page is one statement.
- `EXPLAIN` of the list and of the conversation is checked with forced RLS on a business with 10,000 chats and a chat with 5,000 messages; each read stays under 100 ms.

## 8. Contracts

Nothing between web and mobile changes. The routes are `/api/inbox/…`, mounted after `requireApiCompany`, never cached, with the envelope `{ code, error }` and `version: 1`. Schemas are in `features/inbox/presentation/schemas.ts`.

| Route | Permission | Answers |
| --- | --- | --- |
| `POST /chats/list` `{ limit, search, filter, keep }` | `chats.attend` | 200, 400, 503 |
| `GET /chats/:chatId?before=` | `chats.attend` | 200, 400, 404, 503 |
| `POST /chats/:chatId/read` `{ upTo }` | `chats.attend` | 204, 400, 404, 503 |
| `POST /chats/:chatId/messages` `{ id, text }` or `{ id, imageId, caption }` | `chats.attend` | 202 `SellerSendView`, 400, 404, 409 `CHAT_NOT_ANSWERABLE` or `ID_IN_USE`, 503 |
| `GET /messages/:id` | `chats.attend` | 200, 404 `SEND_NOT_FOUND`, 503 |
| `POST /messages/:id/retry` `{ attempt }` | `chats.attend` | 202, 404, 409, 503 |
| `GET /chats/:chatId/orders?previous=` | `chats.attend` and `orders.view` | 200, 404, 503 |
| `POST /order-links` `{ id, orderId, chatId }` | `chats.attend` and `orders.sell` | 202, 400, 404, 409, 422 `STORE_LINK_REQUIRED`, 503 |

- Every answer with times carries `serverNow`, so a wrong clock of the computer does not close the box early.
- A retried `order_link` also needs `orders.sell`.
- **Pages:** `messages` and `messages/:chatId` in `app/routes.ts`, public and localized, with `requirePagePermission("chats.attend")`. The panel is `?order=1`, so the browser's back button closes it on narrow screens.
- **New sale:** `orders/new?chat=<chatId>` also asks for `chats.attend`. Its form sends `{ chatId, seenOrderNumber }` in a field of its own, beside `completeOrderSchema`, which the installed app uses and does not change.

## 9. Events and cross-feature integration

### 9.1 Events

| Event | Payload | Published by | Handler |
| --- | --- | --- | --- |
| `seller_send_due` (new) | `{ companyId, chatId }` | `acceptSellerMessage`, `retrySellerMessage`, `sendOrderLink`, and the handler while something is queued | `advanceSellerSends`. Ordering key: the chat. Group: the company, 4. 3 retries from 2 s, also when the connection cannot be read, `expireInSeconds` 120. Dead letter: settles a started send as `in_doubt` and a queued one as `not_sent`, then does step 5 of 5.7 |
| `message_created` (existing) | No change | The release, after a send is settled | `applyChatMessage` → `onSellerMessage` |
| `buyer_reply_due` (existing) | No change | Also `inbox`, after each settling, and `orders`, after a chat order joined a taking | `advanceChatReplies` |

### 9.2 Failure windows

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The row is saved and the publication fails | The next send of the chat, or the browser asking again with the same id, publishes. After 5 minutes of its turn it is `not_sent` and is never sent | Clock, then «No se envió» with **Reintentar** |
| The process dies before the provider is called | Not distinguishable from the next one: it has `startedAt` | «Sin confirmar» |
| The process dies after the provider is called | The next run settles it `in_doubt`; the status of the provider corrects it | «Sin confirmar», then its real state |
| The process dies between settling and releasing | The redelivered job releases first | None |
| The provider's status arrives before settling | `not_ready`, the provider repeats it | None |
| The browser loses the answer | It asks by id; 404 means it never arrived | «Verificando…», then its state |
| The copy of a message of Yoyos arrives before its external id is saved | It is recognized by its text and the start of the send | None: one message, and the chat stays unread |
| The earlier version runs beside the new one, or comes back | It reads no new table. The event `seller_send_due` has no handler there and its sends end as `not_sent` | «No se envió» with **Reintentar** |
| The handler of `message_created` is late | The last look of Yoyos already reads the `ChatMessage` row | None |

### 9.3 Capabilities

| From | To | Capability |
| --- | --- | --- |
| `chats` | `inbox`, `automatic-replies` | `recordChatActivity`, `markChatRead`, `insertSentMessage`, `release`, `findLastBuyerMessage` |
| `messaging-connection` | `inbox` | The sender, the connection's state and number, the month's count |
| `orders` | `inbox` | `findOrdersInView`, `readChatOrders`, `findOrderMarks`, `loadLinkMessage`, `findOrderChat`, `recordLinkAction` |
| `automatic-replies` | `inbox` | `readChatAttendance` |
| `automatic-replies` | `chats` | `findOwnMessages`, `isOwnMessage`: a read and a pure rule |
| `inbox` | `automatic-replies`, provider statuses | `hasSendLeaving`, `applySendStatus` |

They are joined in `src/composition/` (`event-handlers.ts`, `provider-statuses.ts` and a new `inbox.ts`), so no feature imports the composition of another that imports it back.

## 10. Web screen

| Topic | Decision |
| --- | --- |
| Structure | Route `app/routes/messages.tsx` and components in `features/inbox/presentation/`: `chat-list`, `conversation`, `composer`, `order-panel`. Design-system components only. The four approved screens are the reference |
| Requests | One query per list, conversation and panel, with `refetchInterval` 4,000 ms; the conversation uses 1,000 ms while a send of it is leaving. They stop with the tab hidden and run at once when it is seen or the connection returns |
| Joining pages | Each poll reads the newest page. Items join by `from` and `id`. If the new page does not touch what is loaded, older pages are asked until it does, so nothing is missed after an absence |
| Older items on screen | Only the newest page is live; an older one changes when the chat is opened again |
| Memory of the tab | `inbox-memory.ts`, a store per company and person: drafts with their photo, messages that never reached Yoyos, search, filter and position. It outlives the change of page and not a reload. `beforeunload` is registered only while there is a message that exists only there |
| Outbox | `outbox.ts`, a pure state machine per chat: `uploading` → `posting` → `accepted`, or `checking`, or `failed`. One message of a chat is posted at a time; those behind a `checking` one wait |
| Lost answer | On a network error after the request left, it asks `GET /messages/:id` at once, on reconnection and with **Comprobar de nuevo**. It never repeats the `POST` by itself |
| Read mark | Sent when the conversation is loaded and the tab is visible, and again when `readUpTo` grows. If it grew and the newest page brings no new buyer item, a late message fell among older ones: the loaded pages are asked again first, so it is on screen |
| Review | The panel opens the existing `OrderReviewDialog`. `useOrderReviewSession` gains `onConfirmed`, used when the link goes through the provider |
| Widths | By container and media queries at 768 and 1,280 px. One tree, so resizing keeps the open chat and the draft |
| Texts | `es` and `pt` catalogs. No text in components |

## 11. Transactions and concurrency

Order of locks, the same everywhere: contact → order → pendings → `Chat` → company number. `recordChatActivity` and `markChatRead` only take the `Chat` row.

1. **Two people write at once.** Each insert waits for the contact; `queuedAt` is taken under that lock, so the order of the chat is the order of acceptance.
2. **Double press, or two people on Reintentar.** The primary key, or the `attempt` of the guarded update, lets one pass.
3. **Two presses of the order link with different ids.** Under the contact lock the second finds the first one leaving and returns it.
4. **Seller and Yoyos at once.** Both claim under the contact lock. If the seller is queued, Yoyos does not claim. If Yoyos claimed first, its message is already leaving, and the seller's goes after it in time but is not held.
5. **A message arrives while the chat is marked read.** Its reception is taken under the contact lock and is later than `readUpTo`. `markChatRead` locks `Chat` and counts after the lock. A store that had not committed adds its own after.
6. **A buyer's message and a sale saved from the chat.** Both lock the contact. If the message comes first, the sale stops with `CHAT_ORDER_CREATED`; if the sale comes first, the message finds the order.
7. **Status and settling.** The status locks the contact and reads again. Before the result it answers `not_ready`.
8. No transaction is open during the call to the provider or to the image storage.

## 12. Code organization

```text
features/inbox/
  domain/        seller-send.ts, chat-answer-state.ts, free-messages-line.ts
  application/   list-inbox-chats.ts, read-inbox-chat.ts, accept-seller-message.ts, retry-seller-message.ts,
                 advance-seller-sends.ts, apply-send-status.ts, send-order-link.ts, policy.ts
  infrastructure/ inbox-read-repository.ts, seller-send-repository.ts, event-payloads.ts
  presentation/  inbox-routes.ts, schemas.ts, inbox-memory.ts, outbox.ts, components, texts
  composition.ts
```

**Shared files of the savings mode that are touched, all in composition or texts:**

| File | Change |
| --- | --- |
| `automatic-replies/composition.ts` | In `createChatReplies`, `markSendStarted` and `settleReply` composed (5.9), for replies and takings at once; `settleReply` also in `applyConfiguredMessageStatus`; exports `readChatAttendance` |
| `composition/event-handlers.ts` | Registers `seller_send_due`; gives `hasSendLeaving` in the capabilities of `configuredChatReplies` |
| `composition/provider-statuses.ts` | Asks `applySendStatus` first |
| `automatic-replies/presentation/settings-texts.ts`, `orders/presentation/team-notice-texts.ts` | The two texts of the count |
| `orders/composition.ts` | Wires 5.10 and 5.11 |
| `messaging-connection/domain/outgoing-message.ts`, `infrastructure/meta/send-message.ts`, `meta-messaging-provider.ts` | The photo |

Its use cases, its domain and its tables are not touched. Its T5 added no migration, so the latest is still `20270102054703`.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `seller_send_accepted` | info | `acceptSellerMessage`, `sendOrderLink` | `["companyId","chatId","sendId","kind","orderId","repeated"]` |
| `seller_send_settled` | info; warn for `not_sent` and `in_doubt` | `advanceSellerSends` | `["companyId","chatId","sendId","kind","attempt","state","reason","acceptedToSettledMs"]` |
| `seller_send_status_applied` | info | `applySendStatus` | `["companyId","sendId","status","state","reason"]` |
| `seller_send_publish_failed` | error | `acceptSellerMessage`, `retrySellerMessage` | `["companyId","chatId","sendId","errorCode"]` |
| `seller_send_refused` | info | `acceptSellerMessage` | `["companyId","chatId","answer"]` |
| `buyer_reply_held_by_seller` | info | Composition of `markSendStarted` | `["companyId","chatId","replyId"]` |
| `inbox_read_slow` | warn, over 500 ms | Inbox routes | `["companyId","read","durationMs","rows"]` |
| `chat_order_saved` | info | `createCompleteOrder` with a chat | `["companyId","chatId","orderId","pendingsResolved","openForMessages"]` |
| `chat_order_conflict` | info | `createCompleteOrder` with a chat | `["companyId","chatId","existingOrderId"]` |

`provider_message_sent` and the count are logged by the exit, as today. Texts, captions, names, numbers, links, photos, searches and the provider's identifiers of a person are never logged. The share of seller messages sent from Yoyos, and the links sent through the provider, come from `SellerSend` against outgoing `ChatMessage` and `OrderLinkAction`.

## 14. Tests

**Unit, core**

- `test("a chat of the connected number is open until 24 hours after the buyer's last message")`
- `test("a number that moved from QR to the provider can answer its earlier chats")`
- `test("a linked number, a cut number and another number each close the chat with their own reason")`
- `test("a queued send past its limit reads as not sent and is not sent")`
- `test("a repeated id returns the stored state and sends nothing")`
- `test("a retry from an attempt already used changes nothing")`
- `test("a started send without a result becomes in doubt and is not repeated")`
- `test("a send that did not leave writes no chat message and lets Yoyos go on")`
- `test("a send in doubt writes the chat message and records the order link")`
- `test("a late failure leaves the send not sent and keeps the chat message")`
- `test("a status of an earlier attempt does not touch the new one")`
- `test("the month line says charged only past the free messages")`
- `test("audio, sticker and contact are kept as kind and time; reactions, edits and groups are dropped")`
- `test("a WebP and a photo over 5 MB become a JPEG the provider accepts")`
- `test("the outbox asks about a lost answer and holds the messages behind it")`
- `test("a page that does not touch the loaded ones asks for older pages")`
- `test("an order saved with its payment is never open for messages when payment closes it, and is open when dispatch does")`
- `test("a send waiting behind slow photos counts its limit from its turn")`
- `test("each answer state is accepted, refused or settled as the table says, and an unread connection settles nothing")`

**Integration, core**

- `test("lists chats by last activity with unread counts, only of the company")`
- `test("finds «nunez» and «987 654» and respects the unread filter")`
- `test("reads one page over the four sources without repeating or skipping at the limit")`
- `test("a message that arrives while the chat is marked read stays unread")`
- `test("a message delivered late leaves the opened chat with nothing unread, also outside the newest thirty")`
- `test("a read mark in the future does not hide the next message")`
- `test("a reply of Yoyos and its copy, also one that arrives before its id is saved, leave the chat unread and show once")`
- `test("an unshown message renews the 24 hours and never reaches the order reader")`
- `test("two people retrying at once send one message")`
- `test("the messages of a chat leave in order and a failed one does not stop the next")`
- `test("Yoyos does not claim its message while a seller's one is leaving")`
- `test("a web message pauses «Atiende solo», takes an order back and hands one over with the keyword")`
- `test("a taking sends nothing while a seller's message is leaving, and goes on when it did not leave")`
- `test("a web message the provider also reports is one item")`
- `test("a retried message is last in the conversation and in the list")`
- `test("a sale saved from a chat ends the pending it includes and «M» adds nothing")`
- `test("a sale saved from a chat writes no kind of choice the earlier version cannot read")`
- `test("an order made from a chat is taken by Yoyos when the seller hands the chat over")`
- `test("two presses of the order link with different ids leave one link")`
- `test("a sale stops once when a message created an order meanwhile")`
- `test("a pending outside a paid sale keeps waiting without an order")`
- `test("a retried order link carries the current link and is recorded once per attempt")`
- `test("a warehouse keeper and another company cannot read or send")`

**Component, web**

- `test("the box closes at the time and returns with what was written")`
- `test("Abrir WhatsApp empties the box only if the tab opened")`
- `test("a conversation that does not load shows no box and is not marked read")`
- `test("a confirmed review whose link does not leave stays confirmed and offers the link again")`
- `test("the order page shows the last link that did not leave, after a reload")`

**E2E, web (`tests/e2e/inbox.spec.ts`)**

- `test("a seller answers a buyer, sees it read, and sends the link of an order made from the chat")`

**Manual:** a real connected number, with text, photo, WebP, a card added after the limit and an audio received; 390 px on an Android phone with the keyboard open; dark mode; Portuguese.

## 15. Limits and checks during implementation

- **Assumption:** the provider accepts JPEG and PNG of up to 5 MB and captions of up to 1,024 characters. Its [image documentation](https://developers.facebook.com/docs/whatsapp/cloud-api/messages/image-messages/) says so; sources disagree on WebP, so it is always converted. To confirm with a real number in T3, which sends the photos.
- **Assumption:** the provider does not report as «written on the phone» what leaves through its API. The design does not depend on it: a copy of Yoyos's message is recognized when stored (5.4), and a copy of a person's message joins its send (5.7.1). The one case left is a photo in doubt whose copy arrives: both show until the provider confirms it.
- **Assumption:** edits and deletions arrive with a type of their own. If one arrives as an unsupported message, it would add a line; T1 checks it with a real number.
- **During the deploy,** a message stored by the earlier version between the migration and the start of the new one is in its chat, but it does not move it up or count as unread until the next message. The second fill of 7.1, run by whoever deploys, corrects it. The notices on the phone do not depend on this.
- **Load:** an open screen makes three reads every 4 seconds. With 20 people it is 15 per second. If it stops being enough, the list and the conversation can share one answer of «nothing changed» without touching the contract.
- **Equal text within 10 minutes:** while a message of Yoyos has no external id, the same text written by the seller on the phone is taken as its copy. It is not shown apart and does not mark the chat as read. It is the limit of the existing rule, and the text is on screen once.
- **List over 990 chats:** older chats are found by search.
- **Phone clocks:** a message of a linked phone with a wrong clock is placed by `LEAST(sentAt, receivedAt)`, never in the future.
- Left out: a socket, a sweep of stuck sends (6.1 makes it unnecessary), and the removal of photos whose message was never sent, as for any abandoned upload.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 chats kept and read        ‖  T2 order made from a chat
Wave 2:  T3 sending                    ‖  T4 screen: list and conversation
Wave 3:  T5 writing from the screen    ‖  T6 order panel and order link
```

T3 and T4 wait for T1. T5 waits for T3 and T4. T6 waits for T2, T3 and T4. Never more than two at once.

Six tasks. Not fewer, because each pair is apart by area or by size: T1 and T3 are both server but together pass 2,500 lines, and T4 needs only the first; T2 touches only `orders`; T4, T5 and T6 are one screen of some 4,000 lines, split by flow (read, write, sell), and T6 also changes the order page. There is no blocker task: T1 is a complete flow that others use.

Expected size in lines of code and tests, without generated migrations: T1 1,450; T2 1,150; T3 1,500; T4 1,350; T5 1,300; T6 1,400. T3 is the tightest: if it passes its size, the photo (the adapter and its tests) goes in a pull request of its own after the rest, and T5 waits for both.

T1 and T2 run together and both edit `prisma/schema.prisma` and `account-deletion/infrastructure/company-tables.ts`, in different models and entries. The second to merge brings in the first, and generates its migrations again if they sort before the ones already merged.

Every task runs its heavy commands with `flock /tmp/yoyos-heavy.lock <command>`, keeps user-facing texts in the `es` and `pt` catalogs, and uses the components of the design system.

### T1. Chats kept, counted and read
**Scope:** 5.1 to 5.4, 6.2 to 6.4, 7.1 with its second fill, 7.2, `copyOfReply` of 7.4, 7.5 and the reading routes of section 8. The conversation reads three sources; T3 adds its own. The order of each row is a port that answers nothing until T6.
**Out of scope:** `SellerSend`, orders, the screen.
**Acceptance criteria:**
1. A business with 300 chats migrates and none is unread; the newest is first.
2. Rosa writes: her chat is first with 1, and `unreadChats` adds one. Ana marks it read and Luis reads 0. A reply of Yoyos leaves it as it was.
3. Carmen's last text was 30 hours ago and she sends an audio: one `UnshownMessage`, `open` until tomorrow at that time, no `message_created`. Her reaction changes nothing.
4. «nunez» finds «Valeria Núñez»; «987 654» finds +51 987 654 321.
5. A chat of another business answers 404, and a warehouse keeper 403.
6. A is sent at 10:00 and received at 10:05; B is sent and received at 10:01. The chat is opened once and has nothing unread.
7. Yoyos answers Rosa and the provider brings back its own message: her chat stays unread and the conversation shows one.
**Tests:** the titles of section 14 about the answer state, the month line, unshown kinds, the list, the search, the page, the read mark and isolation.
**Files:** modifies `prisma/schema.prisma`, `chats/application/{register-provider-messages,store-mobile-message}.ts`, `chats/infrastructure/chat-repository.ts`, `chats/composition.ts`, `chats/domain/provider-message.ts`, `contacts/infrastructure/contact-repository.ts`, `messaging-connection/infrastructure/meta/message-mapping.ts`, `chats/{register-provider-messages,store-mobile-message}.ts` (the wiring, with `findOwnMessages`), `chats/infrastructure/message-copy-repository.ts`, `automatic-replies/composition.ts` (`settleReply`, `readChatAttendance`), `account-deletion/infrastructure/company-tables.ts`, `src/app.ts`; creates the migrations of 7.1, 7.2 and `copyOfReply` and the reading part of `features/inbox/`, `automatic-replies/application/read-chat-attendance.ts`; pattern: `features/orders/presentation/message-order-routes.ts`.
**Review:** own — company isolation and a migration that fills existing data.
**Depends on:** nothing.
**Implementation notes:** (1) The unread index is `Chat (companyId, lastActivityAt desc, id) WHERE unreadCount > 0`, in place of `Chat (companyId) WHERE unreadCount > 0`: it serves the count and the ordered page of «Sin leer». (2) `markChatRead` counts by `receivedAt`, which no index of 7.1 covers: add `ChatMessage (companyId, chatId, receivedAt) WHERE direction = 'incoming' AND NOT "fromHistory"`, `CONCURRENTLY` in its own migration. (3) The index of `UnshownMessage` uses the expression the page orders by, `LEAST(sentAt, receivedAt)`, not `sentAt`. (4) The list takes its `limit + 1` chats first and only then runs the lateral reads, so they never run for chats that are cut. (5) `ChatMessage` times are `timestamp` and the new ones `timestamptz`: convert the cursor to the type of each branch, never the indexed column. (6) Measure also the search, «Sin leer» and `limit` 990 in the `EXPLAIN` of 7.5, and the `BuyerReply` branch, which orders by a time that its `createdAt` index does not give. (7) `findOwnMessages` returns every message of Yoyos in the chat that has an external id, and a provider batch stores up to 100 messages with the contact locked: call it at most once per chat and transaction, only when there is an outgoing row that is not history, and compare the rows in memory. The same holds for the sends of T3.

### T2. Order made from a chat
**Scope:** 5.10, `SavedPending` of 7.4, `orders/new?chat=` with the customer filled in, the conflict with its two actions, and the return to `/messages/<chatId>` on saving or discarding.
**Out of scope:** the button in the inbox (T6).
**Acceptance criteria:**
1. Diego has no orders. The sale opens with him as customer; saved, it is an order of his chat, with the seller and branch of the sale, and nothing to review. «agrégame una gorra» goes to it and the next link asks for the review.
2. Lucía waits for a polo without a size. The sale is saved with the polo in M; she writes «M»: one polo, no second order, and the seller gets the existing notice.
3. A polo and a gorra wait; the business closes its orders with the payment, and the sale is saved with the polo and its payment: the gorra keeps waiting, without an order and with its same 7 days. In one that closes them with the dispatch, the gorra joins that order.
4. Yoyos creates #1007 while the sale is filled: nothing is saved, the sale stays whole, and the second save creates another order.
5. The seller hands the chat over: Yoyos takes that order.
6. A sale without a chat, and the sale of the installed app, work as before.
7. After the sale of criterion 2, no row of `PendingResolution` has a new kind: the earlier version reads every message of that chat.
**Tests:** the titles about sales from a chat and pendings.
**Files:** modifies `orders/application/{create-complete-order,create-order}.ts`, `orders/infrastructure/{pending-resolution,chat-pending}-repository.ts`, `orders/composition.ts`, `app/routes/order-new.tsx`, `orders/presentation/new-sale-outcome.ts` and its texts, `prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`; creates `orders/application/open-chat-sale.ts`, `orders/infrastructure/saved-pending-repository.ts` and the migration; pattern: `orders/application/resolve-pending.ts`.
**Review:** own — orders with payments, and locks shared with buyer messages.
**Depends on:** nothing.

### T3. Sending through the provider
**Scope:** 5.5 to 5.9, 6.1, 7.3, 7.4 (`ChatMessage.sellerSendId`), 9, 11, the sending routes and the fourth source of the conversation. It includes the kind `order_link` in the table and in the job, with its port to `orders`.
**Out of scope:** `sendOrderLink` and its route (T6); the screen.
**Acceptance criteria:**
1. A `POST` ends in one message of the provider and, with its statuses, in read. The same `POST` again sends nothing.
2. The provider does not answer: `in_doubt`, one `ChatMessage`, no retry allowed. A later «delivered» makes it delivered.
3. The process is stopped during a send: the next run leaves it in doubt and nothing goes twice.
4. With a number stopped at 1,000, a send is refused with `monthly_limit`; with a card added, the retry leaves and sending returns.
5. «Atiende solo» with a pause of 30 minutes: a web message at 10:00 and no message of Yoyos before 10:30. One that did not leave starts no pause.
6. Yoyos is taking an order and «yo te ayudo» is queued: Yoyos sends nothing; after it leaves, its saved message is cancelled and the order goes back to the seller. If it does not leave, Yoyos goes on with the order. «te paso con el asistente», also as the text of a photo, hands it over.
7. A 9 MB WebP arrives as one photo with its text.
8. A chat of a linked number answers 409 and saves nothing.
**Tests:** the titles about sends, retries, statuses, order, Yoyos waiting and photos.
**Files:** creates the sending part of `features/inbox/`, `src/composition/inbox.ts`, `messaging-connection/infrastructure/meta/outgoing-photo.ts` and the migrations; modifies `composition/{event-handlers,provider-statuses}.ts`, `automatic-replies/composition.ts` (`markSendStarted`), `messaging-connection/domain/outgoing-message.ts`, `messaging-connection/infrastructure/meta/{send-message,meta-messaging-provider}.ts`, `chats/composition.ts`, `chats/{register-provider-messages,store-mobile-message}.ts` (copies of a send), `prisma/schema.prisma`, `account-deletion/infrastructure/company-tables.ts`, `inbox/infrastructure/inbox-read-repository.ts`, `inbox/presentation/{inbox-routes,schemas}.ts`, `inbox/composition.ts`, `docs/event-bus.md`; pattern: `automatic-replies/application/advance-chat-replies.ts` and `apply-message-status.ts`.
**Review:** own — external integration, idempotency, locks and jobs.
**Depends on:** T1. Criterion 6 uses T5 of the savings mode, already merged into this branch.
**Implementation notes:** add to `SellerSend` the partial index `(companyId, chatId, queuedAt, id) WHERE state IN ('queued', 'sending')`. The job's oldest unfinished send and `hasSendLeaving`, which runs under the contact lock in every claim of Yoyos, then read only what is leaving and not the whole history of the chat.

### T4. Screen: list and conversation
**Scope:** the menu entry, the pages, the list with search, filter, pages and the line of free messages, the conversation with its items, the states that replace the box, live updates, the line of Yoyos at work, the read mark, the three widths, and the two texts of the count.
**Out of scope:** writing (the place of the box stays empty while the chat is open for answering), the panel.
**Acceptance criteria:**
1. Screens 2 and 4 are as approved, except the panel.
2. Rosa writes and within 5 seconds her chat goes up in bold with «1».
3. A business linked by QR reads its chats and sees «Contesta desde el celular vinculado».
4. The conversation fails: «No se pudo cargar la conversación.» and the chat stays unread. Older messages fail: what was there stays and **Reintentar** brings them.
5. At 390 px the list and the chat take the whole screen, and back returns to the same position.
6. With 880 messages: «Quedan 120 mensajes gratis este mes. Desde tu celular no gastas.»
**Tests:** the component titles about the conversation, and joining pages.
**Files:** modifies `app/routes.ts`, `app/routes/private-layout.tsx`, `automatic-replies/presentation/settings-texts.ts`, `orders/presentation/team-notice-texts.ts`; creates `app/routes/messages.tsx`, `inbox/presentation/{chat-list,conversation,chat-closed-notice}.tsx`, `inbox-memory.ts`, `inbox-client.ts` and its texts; pattern: `app/routes/order-list.tsx` and [frontend-development.md](../frontend-development.md).
**Review:** final.
**Depends on:** T1.

### T5. Writing from the screen
**Scope:** the composer with text and photo, drafts per chat, the outbox, the states of each message, **Reintentar**, **Comprobar de nuevo**, **Abrir WhatsApp** with the text, the warning before closing, and the E2E spec up to the message being read.
**Out of scope:** the order link.
**Acceptance criteria:**
1. Screen 1 is as approved, except the panel, with **Adjuntar foto** beside the box.
2. Without connection: «No se envió: revisa tu conexión.» and «Solo se ve en esta pestaña.»; another seller does not see it and **Reintentar** sends it once.
3. The answer is lost: «Verificando…» ends in the real state, and the message written after it waits.
4. A 14 MB photo is refused before sending and the text stays.
5. At 24 hours the box closes with what was written kept; **Abrir WhatsApp** opens with it and empties the box; if the browser blocks the tab, nothing is lost.
6. The draft and its photo survive changing chats and opening an order.
**Tests:** the component titles about the box and **Abrir WhatsApp**, the outbox, and the E2E.
**Files:** creates `inbox/presentation/{composer,sent-state}.tsx`, `outbox.ts` and `tests/e2e/inbox.spec.ts`; modifies `app/routes/messages.tsx`, `inbox/presentation/conversation.tsx`, `inbox-memory.ts`, `inbox-client.ts` and its texts; pattern: `app/components/ui/file-upload.tsx` and `orders/presentation/order-review-client.ts` (`untilAnswered`).
**Review:** final.
**Depends on:** T3, T4.

### T6. Order panel and order link
**Scope:** 5.11, 5.12, the order of each row of the list, the panel in its three widths, «Por resolver», «Compras anteriores», **Nuevo pedido**, **Enviar link** with the review, and **Enviar enlace** of the order page with its outcomes. It extends the E2E with the order and its link.
**Out of scope:** changing the review or the order page beyond the link.
**Acceptance criteria:**
1. Screens 1 and 3 are as approved.
2. In #1006 with a «Con duda» change, **Enviar link** opens the review, **Confirmar revisión** sends it once and the half-written text stays.
3. In the order page, pressed twice, Valeria receives one link. Three days after her last message it opens WhatsApp.
4. The page was open and the 24 hours passed: «No se envió el link: pasaron más de 24 horas.», the button changes, and the link is not recorded as taken. In doubt, the line is there after reloading and goes when the provider confirms.
5. #1006 is paid and a polo waits: «Polo básico: falta talla» with **Nuevo pedido**, and #1006 with **Enviar link**. With nothing waiting there is no **Nuevo pedido**.
6. The panel fails: «No se pudo cargar el pedido.» and the conversation keeps working.
7. An order of another customer cannot be sent to this chat.
**Tests:** the titles about the order link, the order page, and the end of the E2E.
**Files:** creates `orders/application/{read-chat-orders,find-orders-in-view}.ts`, `inbox/application/send-order-link.ts`, `inbox/presentation/order-panel.tsx`; modifies `orders/composition.ts`, `orders/presentation/{order-view-saved,order-review-session}.tsx`, `orders/presentation/order-link.ts`, `app/routes/{order-detail,messages}.tsx`, `inbox/application/list-inbox-chats.ts`, `inbox/composition.ts`, `src/composition/inbox.ts`, `inbox/presentation/{inbox-routes,schemas,inbox-client}.ts` and its texts, `inbox/presentation/chat-list.tsx`, `tests/e2e/inbox.spec.ts`; pattern: `orders/application/find-chat-orders.ts`.
**Review:** own — one link per press, when it counts as taken, and permissions of two features.
**Depends on:** T2, T3, T4.
**Implementation notes:** `findOrdersInView` runs every 4 seconds for up to 990 chats: each of its three choices is a lateral read with `LIMIT 1` that runs only when the one before found nothing, and it returns only what the row shows, never the aggregate. Measure it with 990 chats and forced RLS, like the reads of 7.5.

T5 and T6 both touch `app/routes/messages.tsx` and `inbox.spec.ts`. T5 merges first; T6 adds its part on top.

### Final verification

The 32 acceptance criteria of the product document on the whole branch, the manual checks of section 14 with a real number, and the installed app against this server: chats, orders, pendings and the order link work as before. The description of the final pull request carries the second fill of 7.1 and says that whoever deploys runs it. The permanent documents `whatsapp.md`, `automatic-replies.md`, `message-to-order.md`, `checkout.md`, `order-view.md`, `orders.md` and `access.md` take the rules, a new `inbox.md` takes the screen, and both drafts are deleted.

## 17. Questions decided by the review gate

To be confirmed by the founder in the final pull request. The design left no question open for the founder; these are the points the gate raised.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Where is it kept that a sale saved from the chat resolved a pending? | In a table of its own, `SavedPending` (5.10, 7.4) | Design reviewer, approved by the coordinator | The earlier version reads the choices of a chat with every buyer message and fails for good on a kind it does not know, in a deploy or after a rollback | A new kind in `PendingResolution` |
| 2. What happens when a message written by Yoyos comes back as a copy? | It is recognized when stored, never marks the chat as read and is not shown (5.4, 7.5) | Design reviewer, approved by the coordinator | The product says that what Yoyos writes never marks the chat as read | Assuming that the provider never sends it back |
| 3. What does opening a chat mark as read? | Everything it had received, by reception (5.2, 5.3) | Design reviewer, approved by the coordinator | The mark and the count need the same order, or a message delivered late keeps an opened chat unread | Up to the newest message of the page |
| 4. From when do the 5 minutes of a message that waits count? | From its turn (5.7) | Design reviewer, approved by the coordinator | Several slow photos would expire the last ones without an attempt | From when it was accepted |
| 5. Who completes the data of the chats after the deploy? | Whoever deploys, with the statements in the final pull request (7.1) | Design reviewer, approved by the coordinator | The earlier version stores messages during the deploy, and the step had no owner | Leaving it without an owner |
| 6. Is it accepted that the seller's same text, within 10 minutes of a message of Yoyos without an external id, is taken as its copy? | Yes, as a known limit (15) | Design reviewer, approved by the coordinator | It is rare and the text is on screen once | None raised |

**Decided unless objected:**

- New messages are found by asking every 4 seconds, not with a permanent connection.
- What a person sends from the web is kept apart from the chat's messages until it leaves or may have left.
- A message that could not start to leave within 5 minutes of its turn is «No se envió» and never leaves later by itself.
- If Yoyos's process stops in the middle of a send, the message is «Sin confirmar», even if it had not left.
- Yoyos waits while a seller's message is leaving. If its own was already on its way, that one arrives.
- Photos over 5 MB, and every WebP, are sent as JPEG with the longest side at 2,560 px. Yoyos keeps the original.
- Opening a chat reads everything it had received, also a message that was delivered late and sits among older ones.
- After a sale from the chat, a late «M» is recognized only by the new version; if Yoyos goes back to the earlier one, it is read as a new message.
- The list loads up to 990 chats; older ones are found by search.
- Only the newest 30 messages of the open chat update their state live; older ones do when the chat is opened again.
- A message that arrives in the minutes of the deploy is kept, but its chat may not go up or show as unread until the next message or the second fill.

The gate made no objection to this list.

## 18. Deferred items

None with real risk of loss, duplication or blocking. Improvements only, without a task: one shared answer of «nothing changed» for the reads of the screen if the load grows, and the removal of photos uploaded for a message that was never sent (15).
