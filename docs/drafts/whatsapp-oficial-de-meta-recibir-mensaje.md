# Receiving WhatsApp through the official connection: product definition

**Status:** draft with open questions, 31/12/2026. The official connection exists and carries no messages ([whatsapp.md, Official connection](../whatsapp.md#official-connection)); messages enter today only from the phone linked by QR. This document complements [whatsapp.md](../whatsapp.md), [message-to-order.md](../message-to-order.md) and [notifications.md](../notifications.md). Todoist task: 6jHGvrV6J374xpVV.

## Problem and situation

A store sells by WhatsApp with its number linked to Yoyos by QR. At 9 pm the seller closes the app and a buyer writes «quiero el polo negro en M»: Yoyos learns of it only when someone opens the app the next morning, because the link by QR receives with the app open. The official connection with Meta does not need the phone, but today connecting it makes things worse: Meta closes the link by QR, nothing brings the messages, no order is created and nobody is told. The app then offers **Volver a vincular**, which puts the number on two ways at once.

## Goal

A business connected through Meta receives its messages in Yoyos with the app closed, and they build orders exactly as those of the phone do. Changing from QR to Meta keeps each customer in the same chat with the open order.

Hypothesis: orders appear within a minute of the buyer's message at any hour. It would show in the time between the sending of a message and its storage in Yoyos.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer who writes to the store | Nothing changes | WhatsApp |
| Seller who answers from WhatsApp Business | The order is already made; what they write counts as context | WhatsApp Business; orders on web and app |
| Seller whose phone was linked by QR | To know why the link ended and not to scan again | App, **WhatsApp** |
| Administrator who connects the number | To connect once and lose neither chats nor orders | Web, «WhatsApp» |

## First-version scope

1. **Receive.** Texts and photos, with or without caption, of individual chats: the buyer's, and the seller's written in WhatsApp Business or WhatsApp Web.
2. **Change from QR to Meta.** The same chat and open order, the history, and no message counted twice.
3. **One way per number.** The app does not link by QR a number connected through Meta.
4. **Conditions before the first client,** brought up to date.

It applies only to a business with the feature `official_whatsapp`, which stays off for every business.

Meeting points left ready: the web inbox (6jHGxwx9CVcrRgpV) and the chats in the app (6jHGmjCCq339Xhv3) find Meta's messages in the same chats as the phone's.

## Out of this version

| Out | Until |
| --- | --- |
| Sending messages and the web inbox | 6jHGxwx9CVcrRgpV |
| Seeing Meta's chats in the app | 6jHGmjCCq339Xhv3 |
| Automatic replies through Meta | Sending exists; the setting still cannot be switched on |
| Audios, videos, documents, stickers, reactions, locations, groups, statuses, calls, edits and deletions | A task asks for them. They are not read today either |
| The address book and profile names that Meta offers | A feature needs them |
| Merging two chats that already exist, by hand or automatically | Separated customers are seen in real use |
| Following a buyer who changes their number | Same |
| **Real risk:** telling the business that Meta cut the connection. The web page shows «Desconectado», but nobody gets a push, and from this version on a cut means that orders stop | The founder asks for its task; recommended before the second client |

## Flow

### A message

1. The buyer writes. Meta sends the message to Yoyos, which checks Meta's signature and finds the business that has that number connected.
2. Yoyos stores it in the customer's chat. Only then does it tell Meta that it was received.
3. A photo is brought from Meta before it is read.
4. From there it follows [the path of a phone message](../message-to-order.md#flow): reader, order, pendings and notice.

What the seller writes in WhatsApp Business is stored as an outgoing message: context for the reader, never a request.

### From QR to Meta

1. The seller updates the app, opens it with WhatsApp linked and waits until nothing says «Sin sincronizar». The app tells Yoyos its own number.
2. The administrator presses **Conectar WhatsApp** on the web and finishes Meta's window. Meta closes the link by QR.
3. Yoyos asks Meta for the history at once, without anyone asking for it.
4. Carla, who had Pedido #1042 open, writes «agrega una gorra». The message enters her same chat and changes Pedido #1042.
5. The app shows that the number receives through Meta and does not offer to link it again.

## Screens

**Web, «WhatsApp»:** unchanged.

**App, WhatsApp, business connected through Meta and no live link on this phone:** this replaces «La sesión de WhatsApp venció. Vuelve a vincular la cuenta.» and **Volver a vincular**.

- Title «Conectado con Meta». Text «Yoyos recibe los mensajes de +51 987 654 321 aunque la app esté cerrada. Contesta desde WhatsApp Business.»
- **Ver conversaciones** while the phone keeps earlier chats, and «Sin sincronizar» while something is left to upload.
- **Vincular otro número**, secondary: the QR as today, for a different number.
- The notices banner with **Activar avisos** while they are off. The permission question of the first link is also asked the first time this state is shown. Reason: a phone that was never linked would otherwise never be asked.
- When it cannot be read: «No pudimos ver tu conexión con WhatsApp.» with **Reintentar**, and no QR.

**App, linking by QR.** After the scan, and before reading any message, the app checks its number with Yoyos.

| Result | What the seller sees |
| --- | --- |
| Not connected through Meta | Linked, as today |
| Connected through Meta in this business | The app unlinks by itself: «Este número ya recibe por Meta. No hace falta vincularlo.» |
| Connected through Meta in another business | The app unlinks by itself: «Este número ya está conectado en otro negocio de Yoyos.» |
| It could not be checked | It is not linked: «No pudimos comprobar el número. Inténtalo otra vez.» |

**App, a chat of the number now in Meta:** what the phone kept can be read. The band says «Este número se conectó con Meta. Contesta desde WhatsApp Business.», without **Volver a vincular**. **Enviar**, **Enviar link** and **Reintentar** are blocked and the text written stays. New messages do not appear there.

**Notice of a Meta message:** same titles and texts as today. It opens the chat's open order; without one, the WhatsApp screen with «Este chat está en tu WhatsApp Business.»

Portuguese texts: «Conectado com a Meta»; «O Yoyos recebe as mensagens de +55 … mesmo com o app fechado. Responda pelo WhatsApp Business.»; «Vincular outro número»; «Não conseguimos ver sua conexão com o WhatsApp.»; «Este número já recebe pela Meta. Não é preciso vinculá-lo.»; «Este número já está conectado em outra empresa do Yoyos.»; «Não conseguimos verificar o número. Tente de novo.»; «Este número foi conectado com a Meta. Responda pelo WhatsApp Business.»; «Esta conversa está no seu WhatsApp Business.»

## Rules

### Receiving

| Aspect | Behavior |
| --- | --- |
| Which business | The one that has the receiving number «Conectado» with the feature on. Any other message is dropped without storing or logging its content |
| New or history | Decided by how Meta delivers it, never by its date, as with the phone. A new message that arrives late still creates its order |
| Repeated | A message is stored once and affects the order once, however many times Meta sends it |
| Out of order | Messages are read as they reach Yoyos; those of one delivery, by send time. The context follows the send time. A text waits for an earlier photo of its chat that is still being brought, at most 2 minutes (initial value, adjustable) |
| Seller's messages | Stored as outgoing, also to someone who never wrote. They start no notice and change no order |
| Personal chats | They enter as they do from the phone, and what is not about sales is silent |
| Order | As any WhatsApp order: main branch, «Desde WhatsApp». Its seller is question 2 |
| After **Desconectar** or a cut | Nothing sent afterwards is received. A text sent before a cut that arrives late is still stored |

### Same customer

**The verified datum is the buyer's phone number, given by WhatsApp on both sides:** on the phone's side, the number of the verified pair that WhatsApp gives the linked phone; on Meta's side, the number Meta puts in the message. A number that someone typed, the username and the profile name join nothing.

A person of Meta and a contact of the phone are the same contact only when all of these hold:

1. Both belong to the same business.
2. Both wrote to the same store number: the linked phone reported its own number, and it is the one connected through Meta.
3. The buyer's number is identical in both.
4. Exactly one contact of that store number has it.

| Case | Result |
| --- | --- |
| All hold | Same contact, chat, customer and open order. It works in both directions: a phone message uploaded late enters the chat that Meta created |
| Something is missing (the buyer hides the number behind a username, the phone never reported a number) or two contacts have it | A separate chat. Nothing is guessed and nobody is asked |
| The missing number arrives later and both chats exist | They stay separate |
| Next messages of a person already known | Found by Meta's own identifier of that person, also when the number no longer comes |
| Meta gives that number with a different identifier than the one already joined | Another person: a separate chat. Reason: numbers are reassigned |

**What replaces the old rule.** «Two contacts with the same number are never merged» and «phone and Meta identities are never joined» become: *the number never joins two contacts of the phone, nor a contact with a customer; it joins a person of Meta with a phone contact only under the four conditions above.* The phone's identity is still its LID, and two chats that already exist are never merged.

### Same message by two ways

Meta does not document whether its message identifier matches the one the phone sees. Yoyos therefore recognizes the same message in two ways: by identifier if they match, and otherwise when **all** of these hold: same chat, same direction, same type, same text or caption, and send times at most 60 seconds apart (initial value, adjustable).

- The second test only compares a phone copy with a Meta copy, or a history copy with a new one. Two equal messages of the same way are two messages.
- Each copy pairs with one other: «uno más» written twice stays two.
- A message without a send time is recognized only by its identifier.
- The first copy stays. New wins over history: a history copy that later arrives as new is read once.

### History

| Aspect | Behavior |
| --- | --- |
| Request | Automatic right after each connection, for **every** business, also without the feature `whatsapp_history`. It is retried for the 24 hours Meta gives. The address book has the same deadline: it is requested too and never stored |
| Request with an unclear answer | Meta accepts it once. A later «already requested» counts as done |
| Not accepted in 24 hours | The number stays «Conectado» and keeps receiving. Yoyos's team sees an error and decides with the business when to connect again |
| Without `whatsapp_history` | What arrives is discarded without storing it, except as question 3 decides |
| With `whatsapp_history` | The 30 × 24 hours before the connection are stored, in both directions |
| The business declines sharing in Meta's window | No history. The connection is complete |
| Photos | Meta gives only those of about the last 14 days. An older one does not enter, nor its caption, as on the phone |
| Effect | Context only: it creates no order, pending, customer or notice, and costs no AI call |
| Priority | New messages never wait for it |
| Feature switched on after connecting | It does not bring the past; that needs connecting again. This differs from the phone, which keeps its history. The feature is switched on **before** connecting |

### One way per number

- A number «Conectado» through Meta is not linked by QR in any business. A business can still link a different number by QR.
- If a phone still has a live link of that number, the app ends it by itself when it learns of the connection. What it had received keeps uploading.
- A number that is not connected, or was cut, can be linked by QR. This is the way back.
- **App without this version.** It still offers the QR and does not report its number. While the business is connected through Meta, Yoyos does not accept from it messages sent after the connection: they wait on the phone, unlost, until the app is updated. Reason: without the number Yoyos cannot tell whether they are a second copy, and a second copy would make a second order.

### Interactions

- **Automatic replies.** Receiving does not enable them: the setting asks for a connection that can **send**. The greeting and away messages of WhatsApp Business arrive as written by the seller, which is still to be checked before that feature is given.
- **Phone that receives only with the app open.** What WhatsApp had not yet delivered to a closed app may never reach it once Meta closes the link; hence step 1 of the change.
- **«Chats nuevos».** A customer who could not be joined counts as new once more.

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| Yoyos cannot store the message | Nothing yet | Meta is told that it was not received and sends it again, for up to 7 days |
| The photo cannot be brought for now | Nothing yet | It is retried |
| The photo cannot be brought at all | «No pudimos revisar un mensaje» | The message stays in the chat without its photo and is not read. The seller sees it in WhatsApp Business |
| The reader fails | As today | As today |
| Meta delivers something unreadable | Nothing | It is dropped and Yoyos's team sees an error without its content |
| The connection is cut | «Desconectado» on the web; the app stops showing «Conectado con Meta» and offers the QR | What buyers write later stays only in WhatsApp Business |

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator | Connect and disconnect; everything a seller can | See Meta's access |
| Seller | See the orders and, per question 1, get the notices; see in the app which number receives through Meta | Connect or disconnect |
| Warehouse keeper | Nothing new | See chats, notices or the connection |

- Each business receives only what is sent to its number. Risk closed: one store reading another's chats.
- An unsigned delivery is refused without reading it. Risk closed: someone inventing orders.
- Meta's access never appears in logs or in the browser. Neither do texts, captions, numbers, usernames or Meta's identifiers of people.

## Information that is kept

| Information | Kept |
| --- | --- |
| Messages, photos, buyer's number and username | As those of the phone, in the same chats |
| Meta's identifier of the person | With the contact, only to recognize them. Never shown |
| Number of the phone linked by QR | With the business, only to know that both ways are the same number |
| History without acceptance, address book, profile names, types that are not read | Not stored |
| On **Desconectar** | The connection is deleted; chats, messages and orders stay |

## Vocabulary

- **Way:** how a number's messages reach Yoyos, by QR or through Meta. Interface: «vincular» for QR, «conectar» for Meta.
- **Echo:** Meta's copy of what the seller wrote in WhatsApp Business. Not visible.
- **History:** what Meta or WhatsApp delivers as history. Every other message is **new**.

## What Meta documents and what must be proved

Read on 31/12/2026 in Meta's pages on [onboarding][onb], [messages][msg], [echoes][echo], [history][hist], [contacts][sync], [person identifiers][bsuid], [notices][ovr] and [media][media].

| Documented | Consequence |
| --- | --- |
| 24 hours to request contacts and history, each once; otherwise the business must be removed and start again | Automatic request for everyone |
| The history request is accepted even if the business declined; a notice then says so (error 2593109) | Declining is not a failure |
| History covers up to 180 days, in parts that can arrive out of order, without groups; photos come apart and only for about 14 days | Yoyos cuts at 30 days and accepts any order |
| Echoes cover the app and linked devices, with text and photos, and also edits and deletions | Only text and photos are stored |
| Deliveries can be repeated, delayed or out of order, with retries for up to 7 days | Stored once |
| Every message has an identifier of the person, valid for one Meta business portfolio, which changes with the number. The number can be missing if the person uses a username | The number joins and the identifier recognizes |
| Photos: 7 days to bring them | Brought at once |
| All linked devices are closed on connecting; most can be linked again | Meta does not prevent the QR, so Yoyos must |

| Not documented | Safe behavior in both cases |
| --- | --- |
| Whether what is written during the change arrives as new or as history | As new, it creates its order. As history, question 3 |
| Whether the message identifiers match those of the phone | Both tests of [Same message](#same-message-by-two-ways) |
| Whether the send times of both ways match | 60 seconds of margin |
| Whether the connection really ends when the history is not requested | It is always requested |
| Whether a reconnection gives the history again | Whatever repeats is recognized |

## Before the first client

These conditions replace those of [whatsapp.md](../whatsapp.md#before-the-first-client) that this version makes obsolete. Meta's test number proves receiving texts and photos. It is not a WhatsApp Business app number, so the rest needs **a number of Yoyos's own**, with people doing it; no agent can. No customer is written to.

| Condition | How it is tried | If it fails |
| --- | --- | --- |
| Receiving works | With the app closed, another phone sends a text and a photo of a product: the order appears once and the notice arrives | The feature stays off |
| The seller's messages enter | Write from WhatsApp Business and from WhatsApp Web: both are in the chat and no order changes | The feature stays off |
| The change keeps the chat | With an open order by QR, connect through Meta and write «agrega una gorra»: same chat, same order | The feature stays off |
| **Messages during the change** | Another phone writes a numbered text every 10 seconds from before Meta's window opens until 5 minutes after it finishes. All must be in the chat, once. Note which arrived as new and which as history | One is missing: the feature stays off. Some came as history: the warning to the business stays |
| Same message by two ways | Compare identifiers and send times of the messages the phone uploaded with those of Meta's history: none is repeated | The margin is adjusted before any client |
| History | With `whatsapp_history`: 30 days enter and no order is created or changed. Without it: nothing is stored, and the number is still «Conectado» and receiving after 48 hours | The feature stays off |
| The QR is blocked | Scan the QR with that number: the app unlinks by itself | The feature stays off |
| The four notice types are subscribed | Messages, echoes, history and contacts arrive, besides the connection's | The Meta app is corrected |

Still valid as written: a real number connects as `+51…`, a retried notice keeps its first time, no late cut after connecting again, the access does not expire, connecting again after **Desconectar**, numbers from Peru, the way back, and Meta's approval of the permissions. **Replaced:** «lives with only `account_update` subscribed» and «stays without asking for the history».

### Switching it on for a business

1. The seller updates the app and opens it until nothing says «Sin sincronizar».
2. If the business accepts the history, `whatsapp_history` is switched on first.
3. The administrator receives this message and answers that they accept:

   > «Al conectar tu WhatsApp Business con Meta, Yoyos recibe tus mensajes aunque la app esté cerrada. Se cierran todos los dispositivos vinculados, también Yoyos, que entró con el código QR: no lo vuelvas a escanear para este número. Los chats nuevos ya no se ven en la app de Yoyos: contesta desde WhatsApp Business. Antes de conectar, abre Yoyos y espera a que no diga «Sin sincronizar». Al terminar, revisa en WhatsApp Business lo que te escribieron durante esos minutos y registra tú el pedido que falte. WhatsApp Web se vuelve a vincular, pero WhatsApp para Windows ya no se puede usar. Tus listas de difusión quedan solo para leer. Lo mismo pasa cada vez que vuelvas a conectar o cambies de número, así que guarda este mensaje.»

   In Portuguese:

   > «Ao conectar seu WhatsApp Business com a Meta, o Yoyos recebe suas mensagens mesmo com o app fechado. Todos os dispositivos conectados são desconectados, inclusive o Yoyos, que entrou pelo código QR: não escaneie de novo para este número. As conversas novas não aparecem mais no app do Yoyos: responda pelo WhatsApp Business. Antes de conectar, abra o Yoyos e espere até que não diga «Sem sincronizar». Ao terminar, veja no WhatsApp Business o que escreveram nesses minutos e registre você o pedido que faltar. O WhatsApp Web pode ser conectado de novo, mas o WhatsApp para Windows não pode mais ser usado. Suas listas de transmissão ficam só para leitura. O mesmo acontece sempre que você conectar de novo ou mudar de número, então guarde esta mensagem.»

4. `official_whatsapp` is switched on, the administrator connects, a test order is made and an administrator cancels it. If it fails, the way back.

## Closed decisions

| Decision | Why |
| --- | --- |
| One way per number: Meta for WhatsApp Business, QR for normal WhatsApp | Meta closes the link by QR on every connection |
| The block is per number, not per business | A business can have another number on normal WhatsApp, and connecting one must not switch the other off |
| Joined only by the number that WhatsApp verifies on both sides, for the same store number | A wrong join puts a buyer's request in another person's order |
| Meta's history never creates or changes orders | Those sales are usually closed |
| History is always requested and stored only with acceptance | Meta's deadline is technical; keeping the past is the business's choice |
| The web page and its approved screens do not change | Receiving needs no decision from the administrator |

## Accepted limits

- Until the inbox or the app's chats exist, Meta's chats are seen only in WhatsApp Business. The order still shows its «Por resolver» points with **Copiar pregunta**; an [unrecognized product](../message-to-order.md#unrecognized-products), which only the app's chat shows, is told by its notice and added by hand.
- Two messages that reach Yoyos in the wrong order are read in that order.
- Two different messages with the same text, one by each way and less than 60 seconds apart during the change, count as one.

## Acceptance criteria

1. App closed, 9 pm: a buyer writes «quiero el polo básico negro en M» to a connected number. An order with 1 × Polo básico · Negro · M appears without opening the app.
2. A buyer sends a photo of the Gorra trucker captioned «2 de estas». The order has two units.
3. A photo is followed by «en M» while the photo is still being brought. The text is read after the photo.
4. The seller writes «¿en qué talla?» in WhatsApp Business and the buyer answers «M». The question is in the chat and the answer completes the product.
5. Meta sends «uno más» three times. The quantity goes from 1 to 2.
6. An audio, a reaction, a document and a group message arrive. Nothing is stored and no notice goes out.
7. Kira Store and another store are connected. A message to Kira's number appears only in Kira's chats.
8. A delivery with a wrong signature creates nothing.
9. Carla has Pedido #1042 open by QR with her number verified, and the store connects through Meta. Her «agrega una gorra» changes Pedido #1042 in the same chat.
10. A buyer without a known number, or whose number two contacts have, writes through Meta. They get a separate chat and no existing order changes.
11. The phone uploaded «quiero 2 gorras» as new and Meta's history brings it with another identifier, 3 seconds apart. The chat shows it once and the order stays the same.
12. A phone uploads, after the connection, a message received before it that Meta had not sent. It enters the same chat and is read once.
13. A business without `whatsapp_history` connects. The history is requested within 24 hours and no message older than the change is stored.
14. A business with `whatsapp_history` connects. A message from 29 days before is stored, one from 31 days before is not, and no order is created.
15. The first history request fails and a later one within 24 hours succeeds. Nobody at the store does anything.
16. After connecting, the seller opens WhatsApp in the app. They see «Conectado con Meta» with the number, and **Volver a vincular** does not appear.
17. The seller scans the QR with the connected number. The app unlinks by itself, says why, and no message is uploaded.
18. The seller scans the QR with a different number. It is linked.
19. An app without this version links the connected number again. Its messages create no second order and stay on the phone.
20. A photo cannot be brought from Meta. The seller gets «No pudimos revisar un mensaje».
21. With the number connected, «Respuestas automáticas» still says «Aún no disponible» and nothing is sent to a buyer.
22. The administrator disconnects and scans the QR. The same buyer writes and stays in the same chat.

## Open items and questions

**Questions** (answer with the option number):

1. **Who gets the notices of a message that came through Meta?** Today only the phone that uploaded the message gets them, and here there is none.
   (1) Every phone with Yoyos signed in whose person attends chats (administrators and sellers). Recommended: nobody misses a sale, and the reason for a single phone was that the chat lived there. In a team of three, all three get each notice.
   (2) Only administrators. Fewer repeated notices, but the seller who attends does not learn of them.
   (3) A person chosen in settings. Adds a setting, and a notice is lost when that person is away.

2. **Who is the seller of an order created by a Meta message?** Today it is the person whose phone uploaded the message.
   (1) None, like catalog orders. Recommended: nobody is credited with a sale they did not make. The order shows no seller.
   (2) The administrator who connected the number. There is always a name, but every WhatsApp sale would be theirs, and who connected would have to be stored, which it is not today.

3. **If Meta delivers as history what buyers wrote during the change, what is done with it?** History never creates orders, and without acceptance it is not stored; both together would lose those messages.
   (1) Store what was sent from one hour before the connection onward, also without `whatsapp_history`, without creating orders; the business is told to review those minutes. Recommended: nothing is lost and history still never touches an order. It keeps up to one hour of chats of a business that did not accept the history.
   (2) Read them as new. The orders are created, but it breaks «history never creates orders» and could repeat a sale already recorded.
   (3) Discard them without acceptance. No exception, but those messages exist only in WhatsApp Business.

4. **Can the first real business be switched on before Yoyos shows Meta's chats?** A business that leaves the QR stops seeing new chats, answering and sending the link from the app.
   (1) Wait for the web inbox (6jHGxwx9CVcrRgpV). Recommended: the business loses nothing it uses daily. It delays the first client; this task is still finished and proved.
   (2) Switch it on as soon as receiving is proved. Earlier real use, but attending only from WhatsApp Business meanwhile.

**Decided unless objected:**

- The verified datum is the buyer's number given by WhatsApp on both sides, for the same store number and with a single match. If anything is missing, a separate chat, never merged later.
- The app reports its own number, which it does not do today. This needs a new app version, installed before the change.
- The QR block is per number: another number can still be linked by QR.
- An old app keeps on the phone what it receives after the connection, until it is updated.
- The same message by two ways is recognized by identifier or by equal content within 60 seconds.
- A text waits at most 2 minutes for an earlier photo.
- The address book is requested, because it shares the 24-hour deadline, and never stored.
- History without acceptance is discarded; accepting later requires connecting again.
- A notice opens the order; without an order, a screen that sends the seller to WhatsApp Business.
- A photo that cannot be brought gives «No pudimos revisar un mensaje».
- The web page does not change.
- Nobody gets a push when Meta cuts the connection. It is the deferred item with real risk.

[onb]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
[msg]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
[echo]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes
[hist]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/history
[sync]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_app_state_sync
[bsuid]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
[ovr]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
[media]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
