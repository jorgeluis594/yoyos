# WhatsApp history, last month on linking: product definition

**Status:** definition ready to implement; the review gate approved it in round 2 and answered its only question (the founder confirms it in the pull request). 2026-12-26. Todoist task 6jGHxq2QrMRmH87V, whose scope the founder approved on 2026-12-26 and which governs this document. It replaces the rule of 2026-10-21 that nothing from before the link is imported; the reason of that rule, a phone saturated by about 6,000 old messages, still applies.

Documents it changes when merged: [whatsapp.md](../whatsapp.md) (the decision «no age filter», receiving, syncing, identities), [message-to-order.md](../message-to-order.md) (messages that count, context), [access.md](../access.md) (the feature list), [social-publications.md](../social-publications.md) («History before the link» and the limitation «Messages sent before the link are never brought in», no longer true for every business), [whatsapp-go-library-architecture.md](../whatsapp-go-library-architecture.md) and the [module README](../../apps/mobile/modules/whatsapp/README.md) (history admission and its limits).

## Problem and situation

A store in Lima links its WhatsApp on a Friday. WhatsApp hands the phone old conversations together with the new ones, and Yoyos treats them all as new: a «quiero el polo negro en M» from three weeks ago, already delivered and paid, can create an order and send the seller a notice. The founder, who wants to understand how that store sells, cannot use those conversations without causing that damage.

What happens today, confirmed by reading the code of `main` (not run with real data):

| Claim of the task | Result |
| --- | --- |
| History enters the same inbox as new messages, without a mark or date cut, goes up to Yoyos and through the reader that creates orders | Confirmed. The phone asks WhatsApp for no limit of days. Messages go up in arrival order, so a new message waits behind all the history that arrived before it |
| A history batch that does not fit the phone's inbox is dropped whole | Confirmed, for a batch larger than the whole inbox (10 MiB by default). One that only lacks free space waits for it. A batch over the reading limits (for example 20,000 messages) is also refused whole |
| `docs/whatsapp.md` records «no age filter» as a decision | Confirmed. `docs/social-publications.md` says the opposite (that history from before the link is dropped), and the code does not do that |

The implementation starts with a test that shows the first two, and the pull request says the result.

## Goal

On linking WhatsApp, the last 30 days of a business's individual conversations enter Yoyos without creating orders, notices or AI cost. Hypothesis: the founder can read how a business that accepted sells from the day it links, and no order comes from an old message; it would show in zero orders and zero notices whose source is a history message.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller who just linked WhatsApp, with buyers writing | See the recent conversations in their place and keep receiving today's orders without delay | WhatsApp → Ver conversaciones (app) |
| Yoyos, preparing a business that accepted | Switch its history on or off | The existing features command |

## First-version scope

- Individual chats, text and photos, incoming and outgoing, as today. Android, where the current inbox works; the iPhone module is not changed.
- The last 30 days, on every link made by QR.
- One feature per business, «Historial de WhatsApp», key `whatsapp_history`, off for everyone and switched with the existing command.
- Meeting point with «Evals con chats reales por negocio» (6jGHxq7QVp5WWr53): history is stored in Yoyos as ordinary messages of the chat, distinguishable as history. Excluding personal conversations and masking data belong to that task.

## Out of this version

- Evals and reading audio: their own tasks.
- Asking WhatsApp for the history of a business already linked, without relinking. Trigger: a business that accepted and cannot relink.
- Receiving in parts a batch that does not fit even after the cut (6hhPmFpPgwRjVpRV). It is refused with today's notice. Trigger: seeing that notice in a business with 30 days.
- Deleting the history of a business that withdraws its acceptance. Trigger: the first one that asks.

Real risks, for the founder to decide whether they need a task:

| Risk | Trigger |
| --- | --- |
| **Sales written while the number is unlinked create no order and nobody is told.** This includes a session that expired by itself («La sesión de WhatsApp venció»), not only a seller who unlinks. Today those messages do create orders after relinking. It affects every business, with the feature on or off. | A seller loses a sale this way, or sessions expire in normal use |
| **A lone «en L» can change the wrong product** when the photo it answers is not in Yoyos ([What the reader has](#what-the-reader-has)). The change carries the «Con duda» mark, so it is not silent. | One such change seen in a real order. The fix would be for the phone to say, with the new message, that the chat has a photo Yoyos lacks; it touches the app, the contract and the reader, too much for this version |
| **A number linked before to another business on the same phone** keeps its messages under that earlier business, and they go up to it if someone signs in to it there. It happens today with new messages and with all the history; this version only reduces the history to 30 days. Task 6hqMJ8v8g9MhCPj3. | Already met; until it is fixed, step 1 of the flow avoids it |

## Flow

1. Before switching the feature on, whoever does it at Yoyos (today the founder):
   - Asks the business and tells it what it accepts: the month before the link goes up to Yoyos, even if it was written before accepting; the personal chats of that number are included; and the photos use the phone's mobile data. There is no screen for this, and the switch is the only record.
   - Checks that the app has this version and that the number was never linked to another business on that phone. If it was, the app's data is cleared first, which deletes what is only on the phone. Before that, someone signs in to the earlier business on that phone and checks that nothing says «Sin sincronizar». That warning covers new messages only: history of that business still waiting to go up is lost with the data.
2. The seller taps **Vincular WhatsApp** and scans the QR, as today.
3. The app asks WhatsApp for 30 days. From what arrives it drops what is older or has no date, before checking whether the batch fits and before storing it.
4. The conversations appear in the app, each message on its date.
5. New messages go up first and create orders as always. With the feature on, history goes up when no new message is waiting.

Alternative paths:

- Feature off: steps 2 to 4 are the same; the history stays on the phone.
- The seller closes the app or loses the connection midway: the upload continues later where it stopped, without duplicates.

## Screens

No screen, button or text is added. In existing ones:

- **Conversations and chat (app):** history appears like any other message, by send date, with no label. It carries no order mark, because it did nothing. An old conversation does not go to the top.
- **«Sin sincronizar» and «N mensajes sin sincronizar»:** count new messages only. With the feature off, history never goes up and the warning would never clear.
- **Link screen:** a batch that is refused keeps today's notices. «No se pudo identificar un mensaje reciente.» appears for new messages only.

## Rules

| Aspect | Behavior |
| --- | --- |
| What is history | What WhatsApp delivers as history. The mark comes from how the message arrived, never from its date, and goes with it from reception to Yoyos. A message sent on Tuesday while the phone was off and delivered on Thursday is new: it creates its order. |
| 30 days | 30 × 24 hours back from the moment of the link, by WhatsApp's time and not the phone's clock. Linked on 26/12/2026 at 10:00: a message of 26/11/2026 at 10:00 enters, one of 09:59 does not. All batches of one link use the same cut. The cut applies to history only. |
| No date | History without a valid date is dropped. A new message without a date is kept, as today. |
| What dropping does | A dropped message is not stored and does not count toward the inbox space or the limits on number of messages and memory. A batch of 20,001 messages with 300 within 30 days enters. The limits on the size of the download, compressed and open, still cover the whole batch, because the dates are only known after opening it. One old message that cannot be read does not make the rest fail. |
| Orders | History creates or changes no order or pending, creates no customer, sends no notice and calls no AI, whether it comes from the buyer or the seller. Its photos are not identified. |
| Context | History already in Yoyos serves as context for a new message of the same chat, under the current limits (12 messages, 48 hours). It is a help, not a guarantee: a new message never waits for it ([What the reader has](#what-the-reader-has)). |
| Seller's replies | A history message never counts as the seller having just answered a buyer, even if it reaches Yoyos today. |
| Same message, both ways | Stored once, and new wins in any order. If it was already in Yoyos as history when it arrives as new, it becomes new and is processed once: it can create its order. If it was new, history changes nothing. |
| Panel | History counts on the day it was sent, never on the day it arrived. In «Chats nuevos», a buyer who wrote on 10/12/2026 and writes again after the link of 26/12/2026 is not new on the 26th. The weeks up to the link week are still not shown. |
| Upload order | A new message goes before all waiting history; at most it waits for the one message already going up. This counts from when the message is in the app's chat. Before that it can be behind history the phone is still storing, and a full inbox pauses reception as today. |
| The app stays usable | While a month arrives and goes up, the seller opens chats, scrolls, writes and sends, and new messages keep appearing. History never blocks the screen nor shows a waiting state. With 6,000 messages, each of those actions responds within 400 ms, and storing the last 100 takes at most twice as long as the first 100 (initial values, adjustable). |
| Unidentified chats | A history message whose chat WhatsApp has not identified yet waits on the phone, as today, already cut and marked. When it is identified it is still history. |
| Photos | They go up like the others. If WhatsApp no longer has one, that message (photo and caption) is left out of Yoyos, stays in the phone's chat and the rest continues. |
| Who accepted | Yoyos stores history only of businesses with the feature on, and the server also refuses it otherwise. A refusal never turns history into a new message and never stops new ones. |
| Privacy | A business never sees another's history. The known exception is a number that changes business on the same phone, a defect that exists today and that step 1 of the flow avoids. Technical logs carry counts and codes, never text, phone numbers or names. |

### What the reader has

Just after linking, a buyer's new message is usually read before the history of its chat goes up.

| Case | The reader has | A lone «en L» after a photo of a jean sent before the link |
| --- | --- | --- |
| That history is already in Yoyos | The earlier texts and the photo, as one Yoyos did not recognize | It is asked to the seller and no other product changes, except when the chat has a live pending that L fits: the text completes it, as today. |
| It is still waiting to go up | Only what had gone up | As if there were no photo: see below. The history that goes up later corrects nothing already read. |
| WhatsApp no longer has the photo | The texts, not the photo nor its caption | As if there were no photo |
| Feature off | None of the history | As if there were no photo |

As if there were no photo means today's rules: with no open order and nothing pending, it is asked to the seller. If the chat has an open order and exactly one of its products fits, that product changes to L with the «Con duda» mark. If several fit, it is asked. An open order at that moment is mostly a case of relinking.

### Relinking

| Case | What happens |
| --- | --- |
| Same number, same business | 30 days are asked for again from the new link. What was already stored is not repeated and keeps what it was: a new message stays new, with its order. |
| Messages written while it was unlinked, by the seller or because the session expired | They arrive as history: they are seen in the chat and **create no orders**. The seller reviews them there. A phone that is only off or without signal is still linked, and its messages are new. |
| Another number | Its own conversations, with their own 30 days. |

### Switching the feature after linking

| Change | What happens |
| --- | --- |
| Off → on | The history the phone already keeps goes up, without relinking. A business linked before this version has no marked history and has to relink. |
| On → off | What has not gone up stays on the phone. What is already in Yoyos stays and keeps serving as context, as [access.md](../access.md) says of any feature's data. Nothing is deleted. |

The change applies the next time the app reads its access. Two consequences of switching it on late:

- The 30 days are those before the link, not before accepting. Months later that history is old and some of its photos will no longer be available.
- Weeks already seen in «Chats nuevos» can go down, because buyers counted as new move to their earlier date.

### Old app, old server

| App | Server | What happens |
| --- | --- | --- |
| Old | New | As today: its history arrives without a mark and **can create orders**, whether the feature is on or off. The server cannot tell it apart. That is why the app is updated before linking. |
| New | Old | History does not leave the phone and creates no orders. It goes up when the server knows the mark, if the feature is on. New messages work as always. |
| New | New | This document. |

Messages stored without a mark before the app was updated go up as today. The change needs a new APK. Order: server first, then the APK, then the feature for each business, then the link.

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| No connection or server down while history goes up | Nothing; the chats are complete on the phone | It is retried with today's waits, after new messages |
| The answer to an upload is lost | Nothing | It is repeated and recognized as already stored |
| The batch does not fit even with 30 days | Today's notice about temporary storage | The batch is lost; new messages keep arriving |
| The batch exceeds the reading limits | «Se alcanzó el límite del historial inicial; algunos mensajes antiguos no se importaron.» | Same |
| WhatsApp sends less than 30 days, or nothing | The conversations that arrived | Yoyos does not ask again |
| The server refuses history because the feature is off | Nothing | It stays waiting on the phone and goes up if the feature is switched on. New messages keep going up |
| The server refuses a history message as invalid | Nothing | It is not tried again and stays in the phone's chat. The rest keeps going up |

## Information that is kept

- **On the phone:** the history within 30 days, encrypted with the other messages, with the feature on or off.
- **In Yoyos:** only with the feature on, as messages of the chat, for as long as the others. It includes the personal chats of that number, as new messages do today.
- **Contact data:** the number and username WhatsApp reports keep reaching Yoyos only together with a message that goes up.

## Vocabulary

- **History message:** one WhatsApp delivered as history on linking. Not visible as a term to the seller.
- **New message:** any other, whatever its date.

## Closed decisions

| Decision | Why |
| --- | --- |
| 30 days, individual chats, off by default, without screens | Founder's scope, 2026-12-26 |
| The mark comes from how it arrived, not from the date | A message delayed by a phone that was off is a live sale |
| Old messages are dropped before counting and storing | A batch must not be lost, nor the phone saturated, because of messages nobody will use |
| A new message never waits for history, even for context | A buyer writing now is a sale; the context is a help |
| New wins over history | Losing an order is worse than reading a message once more |
| Without the mark, history does not go up | An old server would create orders from it |

## Acceptance criteria

1. With the feature on, linking brings «quiero el polo negro en M» of 05/12/2026: it appears in the chat on that date and in Yoyos; there is no order, pending, customer, notice or AI call.
2. The phone is off on Tuesday when a buyer asks for a polo; it is turned on Thursday: the order is created and the seller is notified.
3. Link of 26/12/2026 10:00: the message of 26/11/2026 10:00 enters; the one of 09:59 and one without a date do not, on the phone or in Yoyos.
4. A batch larger than the inbox whose last 30 days fit enters, and so does one of 20,001 messages with 300 within the cut; one that does not fit even so is refused with today's notice, and new messages keep arriving.
5. The same message arrives as new and then as history: one message, one order. In the reverse order, also when the history had already gone up: one message, one order.
6. Business with the feature off: the history is seen in the app, nothing of it reaches Yoyos, no order is created and no «Sin sincronizar» appears because of it. History sent anyway is refused by the server, and a new message sent next is registered and creates its order.
7. 500 history messages are waiting and a buyer writes: from when it is in the app's chat, the new message goes up after at most one history message.
8. One of three history photos is no longer in WhatsApp: the other two and the texts reach Yoyos.
9. Context, with an open order that has only a polo that exists in L, and a photo of a jean sent an hour before the link:
   - The photo is already in Yoyos, nothing is pending and the buyer writes «en L»: the polo does not change and the seller is asked.
   - The photo is still waiting, is no longer in WhatsApp, or the feature is off: «en L» is read at once, without waiting, and the polo changes to L with the «Con duda» mark. This is the accepted risk.
   - In the same three cases without an open order: nothing is created and the seller is asked.
   - The seller asked «¿En qué talla?» an hour before the link, that question is already in Yoyos and the buyer answers «M»: the reader receives it. If it is still waiting, «M» is read without it.
10. A buyer who wrote on 10/12/2026 and again after the link does not count in «Chats nuevos» of the week they wrote again.
11. The same number is relinked after two days unlinked: earlier messages are not repeated, their orders do not change, and those of the two days are seen without creating orders.
12. Old app with new server: messages are registered as today. New app with old server: new messages are registered, history stays on the phone and no order comes from it.
13. The feature is switched off halfway: the rest does not go up, what was stored stays and new messages continue. Switched on again: the rest goes up without relinking. An invalid history message in the middle is not retried and stops neither the history nor the new messages.
14. 6,000 synthetic messages, about a month, arrive and go up: opening a chat, scrolling, writing and sending respond within 400 ms, a new message appears and creates its order meanwhile, and the last 100 take at most twice as long to store as the first 100. The repeatable reference is the project's Android emulator (`pixel35`) with a release build when the repository allows it; the pull request says which build was measured.
15. A history message of an unidentified chat dated within the cut is identified later: it appears in the chat as history, creates no order and never showed the notice about a recent message.
16. The logs of all the above contain no text, phone number or name.

Only checkable with a real phone, so it stays written in the pull request: how many days WhatsApp really sends when asked for 30, how long old photos last, and whether the 400 ms hold on a seller's phone with a real month.

## To be resolved in implementation

- Where the cut happens: it has to be before the batch is measured against the inbox, so the earlier design note that places it when the app reads the inbox does not work.
- How the moment of the link is obtained in WhatsApp's time and kept for later batches, also for an account linked before this version.
- How a history message already registered becomes new exactly once.
- A history photo has no reading result, and today the reader treats such a photo as if there were none. It has to count as not recognized.
- A refusal because a feature is off stops the whole upload today, new messages included. For history it must not.

## Questions decided by the review gate

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. If a business accepts after linking, does the history its phone already keeps go up when the feature is switched on? | Yes, without relinking. | Reviewer (product gate, rounds 1 and 2) | Nothing leaves the phone before the business accepts, and relinking would lose the sales written in between. The scope excludes «traer historial de negocios ya vinculados sin volver a vincular»; it was read as not going back to WhatsApp for history that never arrived. This history came with its own link, already cut and marked. The founder confirms that reading in the pull request. | Sending only the history of links made with the feature on: it forces a relink and makes the app remember how the feature was. |

Decided unless objected (the gate accepted all of them in round 2; the founder can change any in the pull request):

- Messages written while the number was unlinked, also because the session expired, arrive as history and create no orders; the seller sees them in the chat.
- A new message never waits for the history of its chat, so just after linking the reader may lack context; a lone «en L» can then change the order's only fitting product, marked «Con duda».
- The feature is «Historial de WhatsApp», `whatsapp_history`. Yoyos asks the business and says what it accepts; no screen.
- Switching the feature off deletes nothing already in Yoyos, and it keeps serving as context.
- With the feature off, the history is still seen in the phone's chat.
- An old app keeps creating orders from history even with the new server; the app is updated before linking a business.
- The 30 days are counted from the link, by WhatsApp's time, and do not move while the history arrives.
- History carries no label in the chat and does not count as «Sin sincronizar» nor for the notice about an unidentified recent message.
- In «Chats nuevos», history counts on its send date. The help text of the panel does not change.
- A history photo that WhatsApp no longer has is left out of Yoyos with its caption.
- A history photo already in Yoyos counts as not recognized for a later «en L»: the seller is asked.
- The app stays usable with 6,000 messages: 400 ms per action, as an initial value.
- Android only; the iPhone module is not changed.
