# WhatsApp

Yoyos reads the seller's WhatsApp conversations on the seller's phone and lets the seller answer them ([Answering](#answering)). A business may also have an [official connection](#official-connection) with Meta, made on the web, which carries no messages. A number goes [one way only](#rules): a WhatsApp Business number through Meta, a normal WhatsApp number by QR. The mobile app links a WhatsApp account by QR, receives text and image messages, keeps them in an encrypted local database and registers each one in core, where other features consume them: [message-to-order](message-to-order.md) turns them into order changes, and [notifications](notifications.md) tells the seller when a message needs them.

Where each part is documented:

- Native module API, configuration, guarantees and build: [`apps/mobile/modules/whatsapp/README.md`](../apps/mobile/modules/whatsapp/README.md).
- Internal architecture of the Go library and its native storage: [`whatsapp-go-library-architecture.md`](whatsapp-go-library-architecture.md).
- Contracts: [`shared/contracts/whatsapp-messages.ts`](../shared/contracts/whatsapp-messages.ts) (core API), [`apps/mobile/modules/whatsapp/types.ts`](../apps/mobile/modules/whatsapp/types.ts) (native module).

## Flow

```text
WhatsApp ⇄ whatsmeow (Go) ⇄ Kotlin/Swift (state.db with a sealed inbox) ⇄ client.ts (Zod, Result)
                                   │ inboxChanged (no payload); readInbox(100) / deleteInboxEntries(sequences)
                                   ▼
apps/mobile/src/features/whatsapp: drainInbox → one SQLite transaction per batch → delete exactly that batch → wake sync
                                   ▼
sync worker: upload image (POST /api/images) → POST /api/messages → mark synced
                                   ▼
core (features/chats): Contact → Chat → ChatMessage, then dispatch message_created
```

## Decisions

| Decision | Reason |
| --- | --- |
| With the link by QR, the WhatsApp session, decryption and reception live only on the phone. Core never receives WhatsApp on the phone's behalf, and receives no message through the official connection either. Seller notices are display-only pushes drawn by the operating system: they never wake the app, start reception or receive messages. | The seller's credentials and conversations stay in the seller's custody. |
| The library receives, and sends one thing: a text to an individual chat (Android). No groups, statuses, media, audio, documents or stickers. | The seller needs to answer the buyer; anything else adds risk to the number. |
| Every send from the phone starts with a tap of the seller. The phone sends nothing alone, not even when the connection returns, and a message without connection fails instead of waiting in a queue. [Automatic replies](automatic-replies.md) are the one exception to the seller writing: core writes them and only the [official connection](#official-connection) may send them, which carries no messages yet, so none leaves. | A late answer can arrive when it no longer applies, and automatic sends from the seller's phone put the number at risk. |
| The phone links by QR only. One active WhatsApp account and one native client per installation. | Keeps one session and one durable queue per phone; changing account is `logout()` then a new QR. |
| Yoyos sends messages through the linked device on the phone, never through an official API or from core. The library is not official and WhatsApp may block the number: accepted, because nothing is sent in bulk or automatically. | The session and conversations stay in the seller's custody. |
| Yoyos receives with the app open. On Android the connection ends 5 s after the app leaves the screen, on iOS when it is suspended; opening the app reconnects with the saved session, without a QR, and WhatsApp delivers what arrived meanwhile. | Google Play asks to declare and film a foreground service, and the founder chose to publish without one (2026-12-30). The 5 s cover a quick app switch or picking a photo; ending the connection, instead of leaving it to Android, avoids reopening on a dead one while the payment reader keeps the process alive. |
| Reception is at-least-once and idempotent: WhatsApp is acknowledged once the decrypted entry is durable in the native inbox, without waiting for JavaScript. The app drains the inbox in batches of 100, stores each batch in one local transaction and only then deletes exactly those entries. It deduplicates by `message.id`. | A crash at any point never loses a message; duplicates are cheap to drop; the cost per message does not grow with the number of waiting entries. |
| Three roles. Go is only a bridge: connection, QR linking, Signal, decryption, normalization to the public JSON shape and history decompression; it keeps no queue and decides nothing. The one thing Go decides is the [30-day cut of history](#history). Kotlin (Swift) is a dumb inbox: it stores what Go hands over in the same transaction as the Signal changes, reads the next entries in order and deletes given sequences, never loading the whole inbox. TypeScript holds all logic: pending LID resolution, what is stored in `yoyos-whatsapp.db`, delivery to the app and sync to core. | The cost per message must not depend on how many entries wait (a 6,800-entry backlog made every delivery take seconds and app start take minutes), and business rules belong in TypeScript. The Signal session stays native because Go needs it to connect while JavaScript is not running. |
| Messages the app has not drained yet, for example because Android ended it halfway, wait in the native inbox until it starts and drains them; a full inbox pauses reception without losing anything. | The inbox is the only durable handoff that works without JavaScript. |
| There is no migration of an earlier native store format: it is discarded and the seller links again by QR. | No installation holds data worth converting. |
| The Android native module is on the inbox model; the iOS Swift module still uses the previous storage and delivery API. | iOS is implemented separately from the Android change. |
| Local custody and core sync are independent states. Deleting inbox entries never waits for the network. | If deletion depended on core, the native inbox would fill (`RECOVERY_BUFFER_FULL`) whenever the phone is offline. |
| A message whose chat LID is not known yet is acknowledged, kept in the inbox and then in the local database (`whatsapp_pending_identities`), and completed by Go (`completeMessages`) when a verified PN→LID mapping of the same account is known. The mappings are kept per account (`whatsapp_identity_mappings`). Pending identities never expire. | Go keeps building message IDs and image references, so there is one encoder; TypeScript decides when and with which LID. |
| Of the history WhatsApp delivers on linking, only the 30 days before the link enter, marked as [history](#history): they create no order, notice or AI call. History and new messages share the same identity and path. | The recent conversations show how a business sells, but reading them as new creates orders already delivered and paid, and a month of chats can be thousands of messages that saturate the phone. Rejected: no age filter. |
| The canonical identity is the LID. Phone numbers and usernames never identify a chat or a contact. | WhatsApp addresses users by LID; a phone number is not always available and must not be invented. |
| The verified number and the username of the other party are synced to core as contact data and shown to the company's sellers (order identification and the order link action, see [Checkout · Send link](checkout.md#send-link)). Go keeps `Conversation.username` and the conversation's LID from history batches and emits a `contactProfiles` inbox entry (at most 500 profiles per entry, staged in the same history transaction as the mappings; only conversations whose LID is known produce one); the inbox contract version stays 2, and an old app reading the new kind drops it, losing only usernames. Android only: the iOS Swift module is not changed. | Sending the link needs the number in core, on web too. |
| Messages are registered in core through `POST /api/messages`, a Yoyos API route named after the concept, not after the channel. | The message is created through the Yoyos API, not through a channel webhook. |
| Conversations are mobile only: messages stay on the phone, and core supplies only two read-only projections (customer names and order marks). Message content never goes to core in a new way. | The conversations and the WhatsApp session live only on the linked phone; the web has no conversations screen (device-capability exception, not a web gap). |
| The customer of a conversation is the one its `Contact` is linked to (`Contact.customerId`), never found by comparing phone numbers. | Numbers do not identify: two contacts with the same number stay two contacts. |
| «Creó el pedido» versus «Cambió el pedido» is derived, not stored: a message created the order when it wrote the order's lowest `OrderItemChange.seq`. | `seq` is assigned under the order lock, the creating message always writes the first item rows and rows are never deleted, so it survives undo and works on existing orders with no migration (rejected: `OrderMessage.createdAt`, an application clock; a stored flag, which needs a backfill). |
| Conversations need no storage of their own in core: marks and strip read what `apply-chat-message` and the undo write. Only the seller's choices on pendings add records ([message-to-order](message-to-order.md#resolving-from-the-chat)). | One source for what a message did. |

## Message content

| WhatsApp content | What the app receives |
| --- | --- |
| Text | The full text, never trimmed or modified. |
| Image, with or without caption | An image reference; the caption, if any, in `text`. MIME type and size may be missing. |
| Quoted or forwarded message | Its own content only, without the quoted message or forwarding metadata. |
| Edit or deletion event | Excluded. An earlier delivery is never replaced or deleted. |
| Disappearing message | Kept as a normal text or image; Yoyos does not delete it later. |
| View-once image, reaction or any other type | Excluded. |

An empty text without an image is never delivered.

**Unknown dates.** [History](#history) without a valid date is dropped. When the timestamp of a new message is missing or invalid (zero, negative, beyond year 9999), the message has an unknown date: it is stored, drained and registered without `timestamp`. It is never replaced by `0` or by the reception time. The app shows "Fecha desconocida" for it; in the conversations a message without a date sorts after every dated one, in arrival order, and never sets a conversation's time or position ([Conversations](#conversations)).

## History

History is what WhatsApp delivers as history when the number is linked. Every other message is new, whatever its date: one that waited while the phone was off creates its order. Reason: the mark comes from how the message arrived, never from its date, because a delayed message is a live sale.

It covers what Yoyos receives (individual chats, text and photos, both directions) on Android. The iOS module never marks, so its messages are all new. No screen, button or text belongs to history: it shows in the conversations on its send date, without an order mark.

### What is admitted

| Aspect | Rule |
| --- | --- |
| 30 days | 30 × 24 hours back from the link, inclusive, by WhatsApp's server time and never the phone's clock. Pairing also asks WhatsApp for 30 days, only as a hint. |
| Link moment | The server time of the first history notification of the linked session, a few seconds after the scan. It is kept in the native session and never replaced, so every batch of a link has the same cut. A batch counts from the earlier of the link moment and its own notification's server time: a notification captured before the moment was recorded keeps its own. |
| Dropped | Older history, and history without a valid date. It is not stored and counts toward neither the inbox budget nor the message and memory limits; the limits on download size, inflated size and conversations still cover the whole batch, because dates are known only after opening it. |
| Where | In Go, before the batch is measured. Reason: a batch must not be refused because of messages nobody will use. |

### On the phone

The admitted history is stored encrypted with the other messages, whether the feature is on or not. It does not count as «Sin sincronizar» nor for the notice about an unidentified recent message. A history message whose chat is not identified yet waits like any other and is still history when identified.

### Upload

History reaches core only for a business with the feature `whatsapp_history` ([Access](access.md#business-features)); the app sends it only while its last access read lists it, and core refuses it otherwise. Reason: the business must have accepted, and a server that declares the feature is one that knows the mark.

| Situation | Behavior |
| --- | --- |
| Order | Every due new message, then the order links the seller sent, then one history message, and again. A new message waits for at most the one already going up. |
| No connection, a server error or a proxy's error page | History stops for that run and new messages keep their own rules. A message that core always answers with a server error holds the rest of the history until something else wakes the sync (a new message, opening the app). |
| Refused (`FEATURE_OFF`, or `UNKNOWN_FIELD` from a server that does not know the mark) | The message stays pending without an attempt; new messages continue. |
| Feature, session or company changes while its photo downloads or uploads | What has not left stays on the phone. |
| Photo WhatsApp no longer has | The message and its caption stay out of core and remain in the phone's chat; the rest continues. |
| Feature switched off | What has not gone up stays on the phone. What is already in core stays and keeps serving as context. |
| Feature switched on | The history the phone already keeps goes up, without relinking. |

### Same message as history and as new

It is stored once and new wins, in either order, on the phone and in core. History that arrives as new is sent again as new and processed once: it can create its order. In core the text, image and date of the stored copy stay; the reception time and the session become those of the new delivery. History never changes a new message.

### Relinking

A new link asks for its own 30 days. What is already stored is not repeated and keeps what it was. Messages written while the number was unlinked, also because the session expired, arrive as history: they are seen in the chat and create no order.

### Switching it on for a business

The features command ([Access](access.md#business-features)) switches it; the switch is the only record that the business accepted. In this order: core, then the app on the seller's phone, then the feature, then the link. An app without the mark sends its history as new and it creates orders, whether the feature is on or off. An app with the mark on an older server keeps history on the phone.

1. Tell the business what it accepts: the month before the link goes up to Yoyos, even if written before accepting; the personal chats of that number are included; and the photos use the phone's mobile data.
2. Check that the number was never linked to another business on that phone. If it was, sign in to that business there, check that nothing says «Sin sincronizar», and clear the app's data: this deletes what is only on the phone, including that business's history not yet uploaded. Reason: the phone keeps those messages under the earlier business and would send them to it.
3. Link by QR.

Switching it on late keeps the 30 days counted from the link, so some photos may be gone, and weeks already shown in [«Chats nuevos»](social-publications.md#chats-nuevos-and-chatfirstincomingat) can go down.

### Accepted limits

- Sales written while the number is unlinked or the session expired create no order, and nobody is told. This affects every business, with the feature on or off.
- At most one history photo per switch-off can reach core without its message, and stay stored, before the app reads its access again.
- Context is best effort: a new message never waits for the history of its chat, so just after linking it is usually read without it ([message-to-order](message-to-order.md#context-and-reading)). Reason: a buyer writing now is a sale.
- A batch that does not fit even after the cut is refused with the usual notice. Relinking is the only way to ask for history again.

## Identities

| Field | Rule |
| --- | --- |
| `accountId` | LID of the linked account (`<digits>@lid`), without device component. Kept with every pending message even after logout or an account change. |
| `chatId` | LID of the other party of the individual chat. A message whose chat LID is not yet known is kept as a pending identity and stored once WhatsApp provides a verified PN→LID mapping (`IDENTITY_UNAVAILABLE` meanwhile, counting only the pending identities of the account of the active link). |
| `whatsappMessageId` | Protocol message ID, unchanged. |
| `message.id` | `wa-message:v1:` + Base64url of `[accountId, chatId, whatsappMessageId]`. Deterministic; the deduplication key on the phone. |
| `sequence` | Position of an entry in the native inbox. Identifies the entry to delete, never the message. |
| `phoneId` | `<digits>@s.whatsapp.net`. Lookup key of a pending identity and source of the contact number; never identifies a chat. The raw `phoneId` is never synced: only the verified number in international format travels, as contact data (below). |
| Contact number | `+<digits>` (international format), derived on the phone from a verified PN→LID pair of the chat's LID; when a LID has two phones, the latest mapping wins. Sent only when it matches `internationalPhonePattern`. Contact data, never identity: two contacts with the same number stay two contacts and are never merged. |
| Contact username | The WhatsApp username of the other party, 1–64 UTF-8 bytes, no whitespace, no leading «@». It comes only from history conversations (live messages bring none), so many contacts never have one. |
| `draft` | `wa-draft:v1:…`, opaque Go content of a message waiting for its chat LID; TypeScript never reads inside it. |

The image reference (`wa-image:v1:…`) contains the media decryption key. It is sensitive: it stays in the phone's encrypted database, is never logged and is never sent to core.

## Mobile app (`apps/mobile/src/features/whatsapp`)

The feature receives the native client as a `WhatsAppGateway` port and never imports the module directly; `src/composition/whatsapp.ts` is the only place that creates the client.

### Links and company isolation

- Each link belongs to one Yoyos company and to the user who linked it (`whatsapp_links`). At most one link is active per installation. The account is assigned to the link with its first message, because the library exposes `accountId` only inside messages.
- WhatsApp connects only if the active link belongs to the company of the current Yoyos session. Reason: core assigns the company from the session, so the phone must never send company A's messages with company B's session.
- A message is placed under the link already assigned to its account (even an ended one), otherwise under the active link without account. A message of an account with no link is stored as `orphaned` and never sent.
- Signing out of Yoyos stops sync and reception and calls `disconnect()`, never `logout()`, and deletes nothing local. Signing in with another company does not connect and only offers unlinking.
- Unlinking calls `logout()` and ends the link. Pending messages of that link keep syncing while the session belongs to the same company. `REMOTE_LOGOUT_UNCONFIRMED` still ends the link and warns that the phone may still list the device.

### Receiving a message

`drainInbox` runs one at a time: when the app starts and on every `inboxChanged` (a change during a run schedules one more run; a full batch schedules the next one through `schedule(0)` so the JavaScript thread yields).

1. Read the next 100 inbox entries (`readInbox(100)`).
2. Map each entry to the domain, keeping the [history](#history) mark: a message, an unresolved message (no chat LID yet) or a list of verified PN→LID mappings. An entry that can never be valid (unreadable, empty message, invalid id) is counted and deleted with its batch, because it would block the inbox forever.
3. Place the messages under links: one placement per account of the batch, and only the account that takes the active link claims it, once per batch.
4. Store the whole batch in **one** local transaction: upsert the mappings, insert the messages not stored yet (duplicates are dropped by `message.id`, except that new replaces history) and keep the unresolved messages.
5. Only then delete exactly the entries read (`deleteInboxEntries`). If the transaction fails nothing is deleted and the next drain finds the same entries; if the delete fails the next drain stores them as duplicates.
6. Wake the sync worker right after the commit of step 4 (before the delete of step 5, so a failed delete or a failed later step never leaves committed messages waiting for another wake; the resolution wakes it again after each page it commits), and resolve the pending identities of the (account, phone) pairs the batch brought. At reception start every pending identity is checked once, which covers a crash between steps.

The `IDENTITY_UNAVAILABLE` notice is derived here, never reported by the library: it shows while the account of the active link has pending identities and clears when it has none (none while there is no active link or it has no account yet). Unlinking and linking recount through `stop()` and `start()`.

This path makes no network call and never logs text, drafts, image references, phone IDs, sequences or full LIDs; the debug events carry counts and durations only.

### Syncing with core

Each stored message has a sync state: `pending`, `synced`, `rejected` or `orphaned` (the last three are terminal).

- One run at a time; up to 20 due new messages of the session's company, sent one by one in arrival order, with [history](#upload) after them. Before each request the worker checks that the message belongs to the session's company and that the session did not change.
- A photo not yet in core is taken up only while WhatsApp is connected, and each connection wakes the worker. Reason: right after opening the app there is no connection yet, and a failed download would delay the photo with a backoff.
- An image is downloaded from WhatsApp once, uploaded to core with its real MIME type (`POST /api/images`), and its core image ID is stored; the local file is deleted afterwards. The message is then registered with that `imageId`. A 404 on registration (the image is unknown to core) clears the stored image ID so the next run uploads it again.
- Classification (`domain/sync-policy.ts`): `201 stored` and `200 duplicate` → `synced`; invalid input, payload too large, unsupported media type or an expired WhatsApp image → `rejected`; authentication or company errors stop the worker without touching messages; network, rate-limit, server and invalid-response errors retry with backoff `min(2^attempts, 300)` seconds and ±20 % jitter. Network and rate-limit errors also stop the current run. History has [its own stops](#upload).
- Retrying is safe because core deduplicates by company, chat and protocol message ID.
- **Contact data:** each registration carries an optional `contact` object (`phone`, `username`) built at sync time from the phone's current local data: the chat's latest mapped number and its stored username. Only the fields that are known and valid are sent; an invalid one is omitted and the message still goes. A message synced before the chat's mapping is known goes without number, and a later message of the chat carries it. Reason: core stores the contact in the same transaction as the message and the phone already retries that request, so no route or job of its own is needed (rejected: a separate contact sync).

### Local database

`yoyos-whatsapp.db` is SQLCipher-encrypted; its key is in `expo-secure-store`. The schema and migrations are in [`local-database.ts`](../apps/mobile/src/features/whatsapp/infrastructure/local-database.ts). Schema v5 adds `whatsapp_pending_identities` (messages waiting for their chat LID, by account, phone and protocol message ID) and `whatsapp_identity_mappings` (verified PN→LID pairs per account; a newer mapping replaces the old one, and each row records when it was mapped). Schema v6 adds `whatsapp_contact_profiles` (username per account and chat LID, last value wins; a profile for a chat without messages yet is kept and used by its first message). Pending identities, mappings and profiles survive logout and account change. Schema v7 adds the index `whatsapp_messages_chat_sort (company_id, chat_id, COALESCE(sent_at, 253402300800000), arrival_seq)` (year 10000 in ms is the sort key of undated messages); queries must write the same expression so SQLite uses it. Schema v8 adds `whatsapp_contact_names` (customer name per company, account and chat LID; only non-empty names are stored). Names are scoped by company and survive sign-out, logout and unlinking. A batch is written with a fixed number of statements, not one set per message. Conversations are derived from messages; there is no local chat table because core owns `Contact` and `Chat`. Schema v9 adds the state of a message sent from this phone (`send_state` and who sent it; a message being sent or failed is not registered in core) and the table `whatsapp_link_messages`. Schema v10 adds the history mark to messages and pending identities, and puts it in the index of the messages waiting to be sent, so the next new message is found without walking the waiting history. A build that only knows an earlier version refuses to open the database. The web build has no WhatsApp feature.

### Screens

The link screen shows the connection state, the QR with its expiry (a new `connect()` requests a new QR), and non-blocking notices for `RECOVERY_BUFFER_FULL`, `HISTORY_LIMIT_REACHED` and `IDENTITY_UNAVAILABLE`. It also hosts the notification permission prompt and the notices-off banner ([notifications](notifications.md#permission)), and a catalog hint loaded on focus from `GET /api/products/search-readiness`: with no active products, «Aún no tienes productos…»; with active products but none whose photo Yoyos can search yet, «Yoyos todavía no puede reconocer fotos de tus productos…»; both with **Ir a Productos**. Reason: in those states photo misses send no notice, so the hint is the only warning. Conversations and messages are read from the local database, ordered by send time ([Conversations](#conversations)). Images are downloaded on demand and released when leaving the screen. A message whose decision carries a suggested question shows it under the message in a box with **Usar pregunta** (**Copiar pregunta** on a phone that cannot send), loaded from core for the messages shown when the chat opens, when a foreground notice for that chat arrives and when the seller returns to the screen ([message-to-order](message-to-order.md#suggested-questions)); nothing is stored on the phone. A message with a product to resolve shows no box: the action above the text box resolves it ([message-to-order](message-to-order.md#resolving-from-the-chat)). A chat opened from a notice scrolls to the notice's message and marks it ([notifications](notifications.md#opening-a-notice)); messages are found by their core message ID through the index `(company_id, core_message_id)`.

## Conversations

**WhatsApp → Ver conversaciones** lists the individual chats of the active link's company; a chat opens as in a messaging app, with a box to answer and, while something is pending, the action that resolves it ([message-to-order](message-to-order.md#resolving-from-the-chat)). The bottom menu is hidden inside a conversation and returns on leaving it; an order opened from the chat keeps it. Reason: the action and the text box need the height. Out of scope: writing to a new number, sending media, search, unread counts, avatars and a web screen. Chats are scoped to the session's company as messages are ([Security](#security)).

### Contact label

A conversation is named, in this order, by the customer's name, the number, the `@username` and, when nothing is known, the abbreviated LID («…0228»). With a name the number is always shown (beside it in the list, under it in the chat header), or the username when there is no number; a nameless contact with a number shows its username under it when it has one. A customer without a name (the empty customer every contact starts with) counts as no name. A long name takes one line and ends in «…»; the number, the username and the order number are never cut. Numbers use the order views' format for every country («+51 987 000 114», «+55 119 876 543 21»); one that format does not recognize is shown as received. Reason: sellers know buyers by name and by number, and names repeat.

The name is the customer's current name, cached on the phone: the list refreshes the names of all its conversations (batches of 500) when it mounts or regains focus, and a chat refreshes its own when it opens; never on every store change, which during a history sync would send a request per synced message. A refresh that fails changes nothing and shows no error; a `null` name from core deletes the cached one; a contact core does not know leaves the cache untouched; an answer that arrives after the session changed is dropped. The cached name is never shown to another company's session. Numbers and usernames stay on the phone as described in [Identities](#identities).

### List and chat

- **Order.** The list is ordered by the send time of each conversation's latest dated message, newest first; ties keep arrival order. An undated message never sets the row's time or position; a conversation whose messages all lack a date shows «Fecha desconocida» and goes last. Reason: a history batch must not push an old chat to the top.
- **Row.** Contact label, time of the latest message («12:52», «Ayer», weekday within 7 days, «10 dic», with the year when it is another year), preview in one line («Tú: » for the seller's own messages, an image icon with the caption or «Imagen»; a failed latest message shows an error icon and «No se envió: …» when it certainly did not leave or «Sin confirmar: …» when it is in doubt), and «Sin sincronizar» when messages are not yet in core. The row is one screen-reader element. The list updates in place without moving the seller's scroll position, and keeps it when coming back from a chat. No pagination in the list.
- **Chat.** Newest message at the bottom, incoming on the left and outgoing on the right, the time inside each bubble (the screen reader still reads «Recibido» or «Enviado»; an outgoing bubble also shows its state, [Answering](#answering)), centered day separators («Hoy», «Ayer», «14 dic», with the year when it is another year; read to the screen reader as a heading with the full date). Undated messages sit last in arrival order under «Fecha desconocida». Days and times follow the phone's time zone.
- **Paging.** Messages are paged by send time (page of 30, cursor `{ sortAt, arrivalSeq }`): the chat opens on the newest page and **Cargar mensajes anteriores** (a button at the top, no load on scroll) only adds older ones above, so a history batch that arrived last never appears above «Hoy». A history message dated inside a range already loaded appears only after reopening the chat.
- Under a buyer message: its order mark, then its «Pregúntale al cliente:» boxes. A new message while the seller is at the bottom scrolls to show it; while reading older messages nothing jumps.
- **Reading position.** The chat is an inverted `FlatList`. Marks, the strip, older pages and each refresh never move the message the seller is reading: a chat opened at the bottom follows the bottom (also a chat opened on a notice of one of the newest messages); a chat opened on a notice elsewhere keeps the notice's message in place; a seller reading older messages keeps the message at the top of the screen. The position is held by `reading-anchor.ts`: it is corrected in the same commit in which a mark appears, and settling corrects the residue. Reason: `maintainVisibleContentPosition` alone does not hold the position when marks add height.

### Answering

Android only. A phone whose native module cannot send (today iPhone) has no box, shows «Responder desde Yoyos aún no está disponible en iPhone. Contesta desde WhatsApp.» and keeps **Copiar pregunta**.

- **Box.** Fixed at the bottom of a chat that has messages, growing to five lines (one line while the pending action is expanded over the keyboard). **Enviar** is disabled while it is empty or has only spaces, and over 4000 characters, where the text stays whole and a notice says so. It empties on the tap; if the message cannot be stored on the phone, the text comes back above whatever was written meanwhile. Sending or retrying brings the chat to its last message.
- **Drafts.** Text not sent is kept per chat in memory while the app is open, and dropped on sign-out. Nothing but the seller erases it.
- **Suggested question.** **Usar pregunta** puts it in the box, below what was written and never twice, and opens the keyboard. In the order detail and the order review the button stays **Copiar pregunta**, since they have no box.
- **State.** Every outgoing message shows a clock while it is being sent, a check once WhatsApp has it (also those written in WhatsApp) or an error icon with the reason and **Reintentar** under the bubble. A message in doubt says it could not be confirmed and that a retry does not reach the buyer twice. A sent message is never shown as delivered or read. A screen reader reads «Enviando», «Enviado» with the time, or the reason of a failure as an alert, and each **Reintentar** with the start of its message.
- **Connection notice.** A band above the box, in this order of precedence: not linked or linked to another company, session expired, disconnected, connecting (also while the connected number is not known), chat of another number. It blocks **Enviar**, **Enviar link** and **Reintentar** when no retry could leave from the right number: not linked, expired and other number. Disconnected and connecting only warn; a message sent then fails at once and can be retried. Blocked buttons stay focusable as disabled, with the band's text as their reason, and what was written stays in the box.
- **Order link.** **Enviar link** on the order strip sends the order's link through the same send ([checkout](checkout.md#send-link-from-the-chat)). It is absent while a product is to be resolved.

| Band | Action |
| --- | --- |
| «Vincula WhatsApp en este teléfono para responder.» | **Ir a WhatsApp**, to the link screen |
| «La sesión de WhatsApp venció.» | **Volver a vincular**, to the link screen |
| «WhatsApp está desconectado.» | **Reintentar conexión** |
| «Conectando con WhatsApp…» | — |
| «Este chat es de otro número de WhatsApp. Vincula ese número para responder aquí.» | — |

The connected number is the one WhatsApp reports on connecting, not the one of the link's first message, so linking the same number again lets the seller answer at once.

### Sending rules

They are enforced below the screen, in `application/send-message.ts` and `send-order-link.ts`; the screen only shows and disables. How the library sends and classifies an attempt is in [`whatsapp-go-library-architecture.md`](whatsapp-go-library-architecture.md#45-sending-a-text).

| Rule | Behavior | Reason |
| --- | --- | --- |
| Company | A send or retry needs the phone's active link to belong to the session's company; otherwise nothing is stored or sent. It needs no permission beyond `chats.attend` (the order link also asks `orders.sell`). | The native module compares the number, not the company, and a screen is not a barrier. |
| Never twice | The message and its identity are stored on the phone before the first attempt, and every retry sends the same identity. A double tap starts one attempt. Two equal texts sent twice are two messages. | A retry, a double tap or a crash must not reach the buyer twice. |
| One at a time | Messages leave in the order they were sent, one attempt at a time; one failing does not stop the next. Each attempt has 30 seconds. | The seller's order is the order the buyer reads. |
| No queue for later | A message without connection fails, and waits for **Reintentar**. | A late answer can arrive when it no longer applies. |
| Time and place | A message takes the time of its latest attempt and, once accepted, WhatsApp's time. It goes after the chat's latest dated message even when the phone's clock is slow. A retry moves it to the end of the chat and its chat up in the list. | That is when the buyer reads it, and the chat, the list and the reader go by send time. |
| Who sent it | The message keeps who first sent it, also when another person retries it. | It records the author of the message, not of each attempt. |
| Previous number | A message of a number the chat no longer uses is not retried. | A retry would give the chat that number again. |
| Text | Sent as written, without the blank space at its start and end, without a link preview card. | — |
| Order | Sending never changes the order; the message is context for the reader, like any outgoing one. | The seller's messages are not orders. |
| What reaches core | Only sent messages, once each. A message being sent or failed stays on the phone and survives closing the app. A text also goes out while core is unreachable and is registered later. | The history and the order reader must hold only what WhatsApp has. |

| State | Meaning | Leaves it |
| --- | --- | --- |
| Sending | An attempt is under way | To sent or failed |
| Sent | WhatsApp has it; not that it was delivered or read | Final |
| Failed: not connected, or refused by WhatsApp | It certainly did not leave | **Reintentar** |
| Failed: in doubt | It may have arrived: no answer came, or the app closed during the attempt | **Reintentar**, or the buyer's delivery signal |

- **In doubt.** It is shown as failed, with its own text, because «sent» needs evidence that WhatsApp has it. WhatsApp does not return to this phone what this phone sent. An accepted retry settles it, as does the signal that the buyer's phone received it, which keeps the time of the latest attempt. A retry that fails leaves it in doubt, even one that certainly did not leave, because the earlier attempt may have arrived.
- **Closed app.** A message left as sending becomes in doubt when the app starts or returns to the foreground, or sent when its delivery signal already arrived. A signal that comes while JavaScript is not running waits in the inbox.
- **Storage failure.** When the message cannot be stored on the phone, nothing is sent and the screen says «No se pudo guardar el mensaje. Inténtalo de nuevo.».
- **Accepted limits.** A failed message cannot be edited or deleted, so a seller who already answered from WhatsApp and then taps **Reintentar** sends that answer again. A buyer's device that asks for a message again after the app process ended gets no answer and keeps waiting for it, while the seller sees it as sent. Each linked installation knows only what it sent.

### Order marks and strip

Both are read from core with the Yoyos session, never stored on the phone, and show the order's current data.

- **Mark.** A line under a buyer message with a bag icon, «Creó el pedido #N» or «Cambió el pedido #N» and a chevron, opening that order. Only a buyer message Yoyos read gets one: the one that created the order and each one that added, removed or changed items (any `OrderItemChange` kind, including a mentioned price, because it changes the item and the total, and **Deshacer** reverts it). Seller messages, manual orders and messages that only touched a «Por resolver» point get none. A message whose changes were undone loses its mark, and nothing says it was undone; if the creating message is undone, the next one shows «Cambió». A mark stays while the order exists, whatever its state.
- **Strip.** A fixed band under the header with «Pedido #N», the payment status and the total, opening that order. The order is the chat's order in progress: created from this chat (`Order.chatId`), neither cancelled nor completed, also when already paid; with two, only the most recently created (`createdAt DESC, number DESC`). Reason: it matches one strip line, and the older one is reached through its mark and **Ventas**. Payment status uses the order list's terms and `getPaymentSummary`: «Pago pendiente», «Pago parcial · falta S/ 60.00», «Pagado». While something is to be resolved, its count takes the place of the payment status.
- **Which ids are asked.** Mobile sends the core ids of the loaded incoming messages that are synced and whose account is the conversation's account (that of its latest message), newest first, in batches of 100; the strip comes from the first batch. Outgoing messages are never marked and every chat order has an incoming message, so they are skipped. A chat whose loaded messages are all outgoing, or all unsynced, shows no strip; a conversation that mixed two WhatsApp accounts maps to one core chat through its latest account.
- **Refresh.** On opening the chat, on regaining focus (returning from an order, another tab or the background), when the set of loaded core ids changes, and every 30 s while the chat is focused and the app active (`chatOrdersRefreshMs`). Only one request is in flight per chat, triggers that arrive meanwhile collapse into one follow-up, and only the answer to the latest request is applied. A failure keeps what is shown and never clears it.
- **Without connection.** Names and numbers show while the app stays open, with the last known names; marks and strip are not shown and nothing says they are missing; what was loaded stays until the seller leaves the chat. A cold start without connection stops at the access gate, which conversations did not change.
- No placeholder or spinner while marks and strip load. A message not yet synced or still being read has no mark until the next refresh after Yoyos records the change.
- **Opening an order.** Marks and strip open the existing order detail on the route `/whatsapp/chats/order/[id]`, inside the WhatsApp tab, so **WhatsApp** stays selected and **Ventas** is untouched; going back returns to the chat at the same position and refreshes marks and strip. Exception: the order's delivery form still opens in the **Ventas** stack, as it does from stock movements.

### Automatic replies

With the feature `automatic_replies`, a chat also shows the replies Yoyos wrote, read from core, and the list can preview them ([automatic-replies](automatic-replies.md#in-the-apps)).

## Core: reading chat data for conversations

Both routes require the Yoyos session of an active person of the company with `chats.attend` ([Access](access.md)), rechecked while the socket is open, run in the request's tenant transaction, answer `Cache-Control: no-store` and use strict Zod contracts, version 1.

| Route | Contract | Behavior |
| --- | --- | --- |
| `POST /api/messages/orders` ([`message-order-routes.ts`](../apps/core/src/features/orders/presentation/message-order-routes.ts), use case `findChatOrders`) | [`shared/contracts/message-orders.ts`](../shared/contracts/message-orders.ts) | 1–100 message ids that must all belong to one chat (else 400 `INVALID_INPUT`). Returns the marks (`created` or `changed` with the order id and number) and the order in progress with total, payment status and balance due. No known message gives no marks and no order. |
| `POST /api/contacts/names` ([`contact-name-routes.ts`](../apps/core/src/features/contacts/presentation/contact-name-routes.ts), use case `findContactNames`) | [`shared/contracts/contact-names.ts`](../shared/contracts/contact-names.ts) | 1–500 contacts by account and chat LID. Returns the customer's name, or `null` without a customer or with a nameless one (the contract never sends an empty string). Contacts core does not know are absent. |

Cross-feature reads go through capabilities: `contacts` reads names through `customers.findCustomerNames` and never the customers table. Neither route logs names, numbers, usernames, LIDs or amounts. Mobile validates each response with the same schema; an invalid one counts as a failed refresh.

## Core: registering a message

`POST /api/messages` ([`mobile-message-routes.ts`](../apps/core/src/features/chats/presentation/mobile-message-routes.ts), use case [`register-mobile-message.ts`](../apps/core/src/features/chats/application/register-mobile-message.ts)). Request and response shapes and limits are in [`shared/contracts/whatsapp-messages.ts`](../shared/contracts/whatsapp-messages.ts).

- A message sent from Yoyos carries who sent it (`sentFromApp`), because another person of the company may be the one who registers it. A core that does not know the field answers `UNKNOWN_FIELD`; the phone then keeps the message pending and retries, so it is delayed and never lost. The field is accepted only on an outgoing text. A sender who is not a user of the company never blocks the message: it is stored without the mark and a warning is logged. The mark is not shown in the bubble; it measures how much sellers answer from Yoyos.
- One message per request, authenticated with the Yoyos session. `companyId`, the uploading user and the registering session come only from the session; the body cannot choose them. The registering session (`registeredBySessionId`, first write wins) is the only recipient of the message's notices. `accountId` is declared provenance, not proof of control of the WhatsApp account.
- The body is strict JSON of at most 100 KiB: unknown fields, duplicate keys and compressed bodies are rejected; `message.id` must decode to exactly its three identity fields. Responses use `Cache-Control: no-store`.
- An image message must reference an image already uploaded to core (`imageId`); otherwise the response is 404 `IMAGE_NOT_FOUND`.
- A history message carries `history: true`, needs `timestamp` and excludes `sentFromApp` (else 400 `INVALID_INPUT`). Without the feature `whatsapp_history` it is refused with 403 `FEATURE_OFF` before anything is written. It is stored as `ChatMessage.fromHistory`, and `message_created` is not published for it, so no order, notice, photo reading or AI call follows ([History](#history)).
- The message is stored as `Contact` (unique per company, account LID and chat LID) → `Chat` → `ChatMessage` (unique per company, chat and protocol message ID) in one transaction. The first write wins: a repetition never changes content, direction or dates. The one exception: a history row registered again without the mark becomes new ([Same message](#same-message-as-history-and-as-new)). A `Contact` is not a customer; it may reference one. It also holds the current number and username the phone reported (`Contact.phone`, `Contact.username`): a reported value replaces the stored one, an absent value never erases it, and a duplicate POST refreshes them too. The update runs in the message transaction right after the contact is ensured, so the lock order stays Contact → Chat; a persistence failure rolls the whole message back (503, the phone retries). An invalid `contact` is a 400 `INVALID_INPUT`. The number and username stay inside the company like customer phones and are never logged, on the phone or in core. In the same transaction, a newly stored incoming message lowers `Chat.firstIncomingAt` (its send time, never later than the time core stored it) when it is earlier than the current value; outgoing messages never set it. It is how the [weekly view](social-publications.md#chats-nuevos-and-chatfirstincomingat) counts a contact's first message.
- After the commit of a new message, core dispatches `message_created` (`{ companyId, chatId, messageId }`, with the core chat ID as the per-chat ordering key; event ID = message ID, occurred at = first reception in core) and records `eventDispatchedAt`. `201 stored` means this request created the row; `200 duplicate` means it already existed. If the dispatch or its marker fails, the response is 503 and the row is kept; repeating the same POST completes the dispatch with the same event ID. Without another POST a pending dispatch is not recovered (no relay). Reason: no extra worker or outbox for this flow; the phone already retries until it gets 200/201.
- Error responses carry only codes and static field paths, never received values or content.

## Official connection

A business administrator connects the number of its WhatsApp Business app to Yoyos through Meta, from the web, and keeps using the app on the phone. The business is «Conectado» or it is not, with one number. It exists for features that must work without the phone, because the link by QR stops when the app is not open and WhatsApp may block the number.

Vocabulary: the **official connection** is this one, between Meta and Yoyos, «WhatsApp» in the interface; the **link by QR** is the one of the phone app. The app says «vincular» and the web «conectar», so the two are not confused. A **cut** is a connection ended outside Yoyos.

It has a state and nothing else: no message, chat, contact or history is received, stored or sent through it, and no order comes from it. The mobile app does not show it. Meta charges for messages sent through its API and may require a payment method on the business's Meta account; connecting sends nothing.

### States and screen

One web page, «WhatsApp» (`/settings/messaging`), in the menu between «Publicaciones en redes» and «Modalidades de entrega», in Spanish and Portuguese. Only an administrator of a business with the feature `official_whatsapp` sees and uses it ([Access](access.md#business-features)), because it gives access to all the business's chats.

| State | Shows | Action |
| --- | --- | --- |
| Not connected: there is no connection | «Conecta tu WhatsApp Business», «Lo sigues usando en tu celular como siempre.» | **Conectar WhatsApp** |
| Connected: Meta confirmed and Yoyos saved the access | The number, «Conectado», the business's name and «Conectado el 30 dic 2026» | **Desconectar** |
| Disconnected: there was a connection and it was cut | The number, «Desconectado», «WhatsApp cortó la conexión el 14 ene 2027» | **Volver a conectar** |
| Could not be read | «No pudimos ver tu conexión con WhatsApp.» Never shown as not connected | **Reintentar** |

- The only way to «Conectado» is finishing Meta's window. **Desconectar** returns to not connected, not to «Desconectado», which would claim that WhatsApp cut it. «Desconectado» has no way to remove the number from the screen.
- The number is shown complete. Dates are the store's day.
- While Meta's window is open or Yoyos is finishing, the button says «Conectando…» and cannot be pressed again. The change of state is the only confirmation of success.
- An open screen does not refresh by itself.
- **Desconectar** asks first: «¿Desconectar WhatsApp?», «Yoyos dejará de usar este número. Para quitar también el permiso, en tu celular entra a WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas, elige Yoyos y toca Desconectar.», with **Desconectar WhatsApp** and **Mantener conectado**. Yoyos deletes its access at once and does not call Meta, which offers no way for Yoyos to end this kind of connection: only the phone removes the permission.
- State changes are announced to screen readers and errors are alerts. Focus goes to the button of the new state, or back to the one pressed after a failure or a cancellation.

Connecting: the administrator presses the button, signs in to Facebook in Meta's window, chooses the business, enters the number already used in WhatsApp Business and confirms on the phone, from the message of Meta's official account (Meta also has a variant with a QR scanned from the phone, which needs a second screen). Those steps and their texts belong to Meta.

| Situation | What the person sees |
| --- | --- |
| Meta's window does not open (blocked, or its script does not load) | «No pudimos abrir la ventana de Meta. Inténtalo otra vez.»; pressing again loads it again |
| The window is closed or cancelled, also after an error Meta explained in it | The screen as it was, without a message |
| The number is connected in another Yoyos business | «Este número ya está conectado en otro negocio de Yoyos.» |
| Meta finished and Yoyos could not complete or save it, or the number is not one of the WhatsApp Business app | «No pudimos conectar tu WhatsApp. Inténtalo otra vez.»; the previous state stays |
| The answer is lost | The screen reads the real state again: «Conectado» without an error, or the error above |
| Disconnecting fails | «No pudimos desconectar WhatsApp. Inténtalo otra vez.»; it stays «Conectado» |

If Meta answers that the number is already registered, its window says to disconnect it on the phone and wait 15 minutes.

### Rules

- **One number per business.** To use another, disconnect and connect the new one; from «Desconectado», connecting another number replaces the previous one.
- **One business per number while «Conectado».** The database enforces it, so two businesses finishing at once leave one connected and refuse the other. A number that is not connected anywhere can be connected by any business, because Meta asks for authorization on that phone. A refused business learns only that the number is taken.
- **A notice from Meta never connects, it only cuts.** A cut is final until the administrator finishes Meta's window again, also when Meta reports that the account came back: that report can come from another Yoyos business connecting the number, which would leave one number in two businesses.
- A cut counts only when it is newer than the connection, so a late or repeated notice of an old cut changes nothing (see the [limit of a retried notice](#accepted-limits-of-the-official-connection)). A repeated cut keeps the first date.
- **Feature off:** no menu entry, connecting and disconnecting are refused and notices are not applied. The connection is kept, its number stays held, and it returns when the feature is switched on.
- **One way per number.** A WhatsApp Business number goes through Meta and a normal WhatsApp number by QR; a number connected through Meta is not linked by QR again. Reason: every connection through Meta [closes the linked devices](#what-connecting-changes-on-the-phone), Yoyos's included (rejected: linking by QR again, to use both on one number).
- The code does not enforce it: the two links are independent, neither reads, changes or replaces the other, and nothing prevents or detects linking by QR a number connected through Meta. That block belongs to the work that [receives messages through Meta](#before-the-first-client).

**Freeing a number held by another business** (feature off, or a false «Conectado»): an administrator of the business that holds it presses **Desconectar**; if its feature is off, Yoyos switches it on for that moment and off again. Without an administrator of that business who can enter, the number is freed only when Yoyos deletes the business.

### What connecting changes on the phone

Meta's rules, on every connection, reconnection and change of number ([onboarding of WhatsApp Business app users][onboarding]):

- **Every linked device is unlinked**, so Yoyos's link by QR stops, and it is [not scanned again](#rules) for that number. The official connection brings no messages, so what buyers write creates no order in Yoyos and nobody is told. If the number goes [back to the QR](#before-the-first-client), what was written while it was unlinked arrives as [history](#history).
- WhatsApp Web closes and can be linked again. WhatsApp for Windows and for watches cannot.
- Broadcast lists become read-only and no new ones can be created. Disappearing messages, view once and live location are turned off in individual chats.
- Groups, calls, labels, catalog and statuses keep working on the phone.
- It needs WhatsApp Business 2.24.17 or later.

### Cuts

| Cause | Screen |
| --- | --- |
| The seller removes Yoyos on the phone (Settings → Account → Business Platform → Disconnect Account), or in Meta's business settings | «Desconectado» |
| Number changed, registered on another phone, or moved to the personal WhatsApp app | «Desconectado» |
| The phone goes about 14 days without using WhatsApp Business, or a linked device about 30 | «Desconectado» |
| Meta deletes or disables the WhatsApp account; a disabled one is treated as cut because the number cannot be used | «Desconectado» |
| Meta reports that the account came back, warns, or limits sending for some days | No change |

Sources: Meta's [account notices][notices] and [policy enforcement][policy]. The text on screen is the same for every cut, also when the seller made it.

A cut that Yoyos never learned about, because the feature was off or the notice did not arrive, leaves a **false «Conectado»**. It is corrected by hand: on the phone, WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas shows whether Yoyos is still there; if not, the administrator presses **Desconectar** and then **Conectar WhatsApp**, which closes every linked device again.

### Data kept

Only the current connection, without history: the number, its identifiers at Meta, the access (encrypted, only while «Conectado»), the state and the date of connection or cut. Who connected it is not stored. **Desconectar** deletes all of it; a cut deletes the access and keeps the number and date; [deleting the business](access.md#account-deletion) deletes it all, and the permission on the phone is removed there. The access is never logged or sent to the browser, because whoever has it could read and write as the business. Logs carry no number, code, identifier of Meta, secret or notice body.

### Design

Feature: [`apps/core/src/features/messaging-connection/`](../apps/core/src/features/messaging-connection/). Core only; `apps/mobile` and `shared/contracts` do not take part. The model is `MessagingConnection` in [`schema.prisma`](../apps/core/prisma/schema.prisma).

```text
web page ─▶ Meta's window ─▶ { code, account, number } ─▶ page action
        exchange code ▶ read number ▶ seal access ▶ subscribe to notices ▶ save
Meta ─▶ /messaging-channel/notices ─▶ prove signature ▶ keep only cuts ▶ cut if newer than the connection
```

| Decision | Reason |
| --- | --- |
| Named by role (`MessagingConnection`, provider, signup window, notice, cut); Meta appears only in `infrastructure/meta/`, the `META_*` variables, composition, tests and text | The rules do not depend on the provider |
| Embedded Signup v5 with coexistence | Coexistence is on by default in it |
| The browser's account and number only say what to look for: both are read from Meta with the new access, and a number not in the WhatsApp Business app is refused | What a browser sends is not trusted, and v5 documents no way to limit the window to app numbers |
| Seal, then subscribe to notices, then save, which is the only write | A wrong key leaves nothing at Meta, and a «Conectado» without notices cannot exist. A failed attempt changes nothing in Yoyos; nothing is undone at Meta, because the subscription is per account and may serve the business that holds the number |
| The connection is dated when core receives the finished signup, before calling Meta | The time of a notice is compared with it |
| Uniqueness is a partial unique index on the number while connected | A previous check across businesses would not close the race |
| The access is sealed with its own key and only written | Nothing reads or renews it yet |
| Notices are handled in the request, without a queue | They are single-row updates, and answering `503` makes Meta retry for days |

**Notices.** `GET /messaging-channel/notices` answers Meta's address check with the challenge only for the right verify token. `POST` takes the raw body up to 3 MB and refuses compressed bodies, because the signature (HMAC-SHA256 with the app secret) is over the bytes sent.

| Case | Answer |
| --- | --- |
| Signature missing or wrong, or no app secret configured | `403`; the body is not parsed |
| Proven, every cut applied or not applicable | `200` |
| Proven, a cut could not be read or saved, also when the database connection is lost during a query | `503`, so Meta retries. The other businesses of the account are still cut |
| Proven and not readable | `200` and an error log, since a retry brings the same body |

Only `account_update` cuts: `PARTNER_REMOVED`, `PARTNER_APP_UNINSTALLED` of our app, `ACCOUNT_OFFBOARDED`, `ACCOUNT_DELETED` and `DISABLED_UPDATE` with `DISABLE`. Every other event and notice type is ignored, without reading the content of the latter.

Logs: `messaging_connection_connected`, `_rejected`, `_connect_failed`, `_read_failed`, `_disconnected`, `_disconnect_failed`, `_cut`, `_cut_skipped`, `_cut_failed`, `messaging_notice_refused`, `messaging_notice_invalid` and `messaging_connection_token_key_invalid`. A run of `_cut_skipped` with `no_connection` while businesses still see «Conectado» means the account is being read wrong from the notices.

Tests use a fake Meta server; the real window needs HTTPS and is not tried on `localhost`.

### Configuration

Variables of the `web` service only; the worker does not use them. In production they are set on the Coolify application.

| Variable | Use |
| --- | --- |
| `META_APP_ID`, `META_SIGNUP_CONFIGURATION_ID` | Public; Meta's window. The app id is `1859541281966345` |
| `META_APP_SECRET` | Code exchange and notice signature |
| `META_NOTICE_VERIFY_TOKEN` | Address check of the notices |
| `MESSAGING_CONNECTION_TOKEN_KEY` | Seals the access: 32 bytes in base64 |
| `META_API_URL`, `META_API_VERSION`, `META_TIMEOUT_MS` | Optional; default `https://graph.facebook.com`, `v27.0`, `10000` per operation |

An empty variable counts as missing and only leaves connecting unconfigured. A malformed `META_*` value stops the startup; a malformed `MESSAGING_CONNECTION_TOKEN_KEY` only logs an error and leaves this feature unconfigured, because a badly pasted key of an optional feature must not stop Yoyos.

**Meta app setup:**

- A Facebook Login for Business configuration of the «WhatsApp Embedded Signup» variation, with `whatsapp_business_management` and `whatsapp_business_messaging` and an access that does not expire (Meta's quick template expires in 60 days).
- `app.yoyos.lat` in the allowed domains and in the redirect addresses.
- The notice address `https://app.yoyos.lat/messaging-channel/notices` with its verify token, subscribed only to `account_update`, so Meta sends Yoyos no buyer's message.
- Meta's approval of the permissions, without which clients' numbers cannot be connected.

### Before the first client

**The feature is switched on for no real business until Yoyos receives its messages and makes its orders through Meta, tried with a number of Yoyos's own.** This does not exist yet: it belongs to the later work that receives messages through the official connection. The way back and every condition of the first table below must also pass, and Meta must have approved the app's permissions. Until then only Yoyos's own accounts use it.

Meta's documentation does not settle the conditions below and the fake server cannot. They are tried with Yoyos's own number and the production app, except the retried notice, which uses a test app.

**The way back.** The QR remains only to leave the official connection. With the number linked by QR and then connected through Meta:

1. **Desconectar**, remove Yoyos on the phone, scan the QR and switch the feature off.
2. With Yoyos open on that phone, another phone writes a text and sends a photo of a product: both arrive complete and create the order.
3. A message answered from the app reaches the buyer.
4. The next day, without linking again, step 2 still works.

| Condition | How it is tried | If it fails |
| --- | --- | --- |
| A real number connects and is stored complete, as `+51…` | Finish the window and compare the screen with the phone | The reading of Meta's answer is corrected; the log's `stage` and `errorCode` say which part |
| A retried notice keeps its first time (Meta's pages disagree on whether `entry.time` is when it happened or when it was sent) | With a test app whose notice address points to a capture of our own: connect Yoyos's number through that app, because a cut reaches only the app that holds the connection, remove it on the phone, answer `503` and compare `entry.time` of the first delivery and the retry, keeping no bodies | The feature stays off; the founder decides between accepting the limit and a design that asks Meta before cutting |
| Connecting again is not followed by a late cut of the previous permission | After **Volver a conectar**, «Conectado» is still there an hour and a day later | As above |
| The connection lives with only `account_update` subscribed (Meta asks for four types) | «Conectado» and the notices still work the next day | Subscribe the four; core already ignores the others, but with today's code buyers' messages would reach it and be dropped |
| The access does not expire | `accessExpires` is `false` in the log of the connection | Correct the configuration in Meta and connect again |

These also change what Yoyos tells the business, or the order of later work:

| Check | If the answer is bad |
| --- | --- |
| Connecting again after **Desconectar**, and after Meta finished and Yoyos failed, without removing the permission on the phone. Meta rejects numbers already registered or connected to «another product» without saying whether that includes Yoyos ([errors][errors]) | The seller removes it on the phone first, as the confirmation says. Meta asks to wait 15 minutes, sometimes more than a day; the message of the procedure adds it |
| The connection stays without asking for the history. Meta gives 24 hours to ask for it, once, or the business must be removed and complete the flow again ([onboarding][onboarding]) | If the connection ends after 24 hours, the feature waits until history is brought |
| A number from Peru is accepted. Meta rejects some regions and numbers with little activity without publishing the list ([errors][errors]) | The feature stays off in Peru until Meta accepts them |

History is not requested, so a business connected today must connect again to bring it.

### Switching the official connection on for a business

Whoever at Yoyos runs the [features command](access.md#business-features) follows this, once [everything above](#before-the-first-client) has passed. The switch is the only record that the business accepted.

1. **Send the administrator this message**, ask them to share it with whoever has Yoyos linked to the number, often a seller, and to answer that they accept:

   > «Al conectar tu WhatsApp Business con Meta se cierran todos los dispositivos vinculados, también Yoyos, que entró con el código QR. No vuelvas a escanear el código QR de Yoyos para este número en ningún celular. WhatsApp Web se vuelve a vincular, pero WhatsApp para Windows ya no se puede usar. Tus listas de difusión quedan solo para leer. Lo mismo pasa cada vez que vuelvas a conectar o cambies de número, así que guarda este mensaje.»

   In Portuguese:

   > «Ao conectar seu WhatsApp Business com a Meta, todos os dispositivos conectados são desconectados, inclusive o Yoyos, que entrou pelo código QR. Não escaneie de novo o código QR do Yoyos para este número em nenhum celular. O WhatsApp Web pode ser conectado de novo, mas o WhatsApp para Windows não pode mais ser usado. Suas listas de transmissão ficam só para leitura. O mesmo acontece sempre que você conectar de novo ou mudar de número, então guarde esta mensagem.»

2. **Switch `official_whatsapp` on.** The administrator connects from the web.
3. **Test it.** Someone writes to the number asking for a product and the order appears. An administrator cancels that test order, so it is not dispatched or counted as a sale.
4. **If the test fails,** take [the way back](#before-the-first-client): **Desconectar**, remove Yoyos on the phone, scan the QR and switch the feature off. Record by hand what buyers wrote while the number was not linked, and switch the feature on for no one else until the cause is known.

Later connections happen without Yoyos: the message of step 1 says what to expect. A phone that had the number linked shows «La sesión de WhatsApp venció. Vuelve a vincular la cuenta.» when its WhatsApp screen is opened, and the app does not say that a number connected through Meta must not be linked. Switching the feature on again for a business that had a connection also asks for the check of a [false «Conectado»](#cuts).

### Accepted limits of the official connection

- **A retried cut stamped with the time of sending.** If Meta retried an old cut with a new time after the business had connected again, it would cut the live connection and delete its access: a false «Desconectado», and connecting again closes every linked device. Core cannot tell it from a real cut. It needs Meta to be retrying while the business connects again, and is accepted only if the condition above passes.
- A cut in the seconds between finishing the window and saving leaves a false «Conectado».
- Two tabs of one business connecting leave the last one. If both are its first connection at the same instant, one can very rarely read that the number is taken, while the screen shows «Conectado».
- The notice route has no request limit: an unproven request costs one hash and no database access.
- A business that reconnects through the screen gets no warning there that every linked device closes; the message of the procedure is the warning.

[onboarding]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
[notices]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update
[policy]: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement
[errors]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors

## Security

- Credentials, decrypted content and image references never leave the phone except the message content and image bytes registered in core.
- Every local read and sync filters by the company of the current session; the company is never inferred from content.
- The text, number, link, chat and protocol ids of a sent message are never logged, on the phone, in Go or in core.
