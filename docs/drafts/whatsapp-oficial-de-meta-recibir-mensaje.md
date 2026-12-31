# Receiving WhatsApp through the official connection: product definition

**Status:** definition ready to implement, 31/12/2026. The review gate answered the questions; the founder confirms them in the final pull request. The official connection exists and carries no messages ([whatsapp.md, Official connection](../whatsapp.md#official-connection)); messages enter today only from the phone linked by QR. This document complements [whatsapp.md](../whatsapp.md), [message-to-order.md](../message-to-order.md) and [notifications.md](../notifications.md). Todoist task: 6jHGvrV6J374xpVV.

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
| **Real risk:** telling the business that Meta cut the connection. The web page and the app's WhatsApp screen say it, but nobody gets a push, and from this version on a cut means that orders stop | The founder asks for its task; recommended before the second client |

## Flow

### A message

1. The buyer writes. Meta sends the message to Yoyos, which checks Meta's signature and finds the business that has that number connected.
2. Yoyos stores it in the customer's chat. Only then does it tell Meta that it was received.
3. A photo is brought from Meta before it is read.
4. From there it follows [the path of a phone message](../message-to-order.md#flow): reader, order, pendings and notice.

What the seller writes in WhatsApp Business is stored as an outgoing message: context for the reader, never a request.

### From QR to Meta

1. On **every** phone of the business that has WhatsApp linked, someone updates the app, opens it and waits until nothing says «Sin sincronizar». The app tells Yoyos its own number.
2. The administrator presses **Conectar WhatsApp** on the web and finishes Meta's window. Meta closes the link by QR.
3. Yoyos asks Meta for the history at once, without anyone asking for it.
4. Carla, who had Pedido #1042 open, writes «agrega una gorra». The message enters her same chat and changes Pedido #1042.
5. The app shows that the number receives through Meta and does not offer to link it again.

## Screens

**Web, «WhatsApp»:** unchanged.

**App, WhatsApp.** What it shows depends on this phone's own link, so the connection through Meta never hides that another number stopped.

| This phone | Shows | Action |
| --- | --- | --- |
| The business has no connection through Meta: it never connected, or pressed **Desconectar** | As today | As today |
| Has a live link of another number | As today, also while the state of Meta loads or when it cannot be read | As today |
| Its link ended and was of **another number** | As today: «La sesión de WhatsApp venció. Vuelve a vincular la cuenta.» | **Volver a vincular** |
| Its link ended and Yoyos **does not know its number** | As today, and below, only while «Conectado»: «Si es el +51 987 654 321, no lo vincules: ya recibe por Meta.» After a cut, below: «WhatsApp cortó la conexión de +51 987 654 321. Un administrador puede volver a conectarlo en la web, en WhatsApp.» | **Volver a vincular**; the check after the scan protects the number |
| Its link ended and was of the number **connected through Meta**, or it has no link | «Conectado con Meta», «Yoyos recibe los mensajes de +51 987 654 321 aunque la app esté cerrada. Contesta desde WhatsApp Business.» | **Vincular otro número**, secondary: the QR as today |
| Same as above, but Meta **cut** the connection | «WhatsApp desconectado», «WhatsApp cortó la conexión de +51 987 654 321. Yoyos no recibe sus mensajes. Un administrador puede volver a conectarlo en la web, en WhatsApp.» | **Vincular por QR**, secondary |

- **Ver conversaciones** stays while the phone keeps earlier chats, and «Sin sincronizar» while something is left to upload.
- With «Conectado con Meta» the notices banner with **Activar avisos** shows while they are off, and the permission question of the first link is asked the first time. Reason: a phone that was never linked would otherwise never be asked.
- The state is read when the screen opens and when returning to it. On a phone without a live link, loading shows the screen's usual indicator, without a QR or a link button, and when it cannot be read: «No pudimos ver tu conexión con WhatsApp.» with **Reintentar**, and no QR. A phone with a live link keeps its normal screen meanwhile. Reason: hiding a link that works would alarm the seller.
- A business without the feature `official_whatsapp` sees its screen exactly as today, without this loading or error.

**App, linking by QR.** After the scan, and before reading any message, the app checks its number with Yoyos.

| Result | What the seller sees |
| --- | --- |
| Not connected through Meta | Linked, as today |
| Connected through Meta in this business | The app unlinks by itself: «Este número ya recibe por Meta. No hace falta vincularlo.» |
| Connected through Meta in another business | The app unlinks by itself: «Este número ya está conectado en otro negocio de Yoyos.» |
| It could not be checked, business with the feature | It is not linked: «No pudimos comprobar el número. Inténtalo otra vez.» |
| It could not be checked, business without the feature | Linked, as today. Reason: a check that almost never applies must not stop those who only use the QR |

**App, a chat of the number now in Meta:** what the phone kept can be read. The band says «Este número se conectó con Meta. Contesta desde WhatsApp Business.», without **Volver a vincular**. **Enviar**, **Enviar link** and **Reintentar** are blocked and the text written stays. New messages do not appear there.

**Notice of a Meta message:** same titles and texts as today, without the buyer's data. A notice that opens an order today opens the same one. A notice that today opens the chat opens the chat's open order, whose title line already says who the buyer is ([Buyer label](../order-view.md#buyer-label)); without an open order, it opens «Mensaje de un cliente».

**App, «Mensaje de un cliente».** It says whom to look for in WhatsApp Business. It is not a chat: it shows neither the text nor the other messages.

- The buyer: the customer's name and number, or the username when there is no number («Carla Ríos · +51 988 111 222», «@carla.rios»).
- When the message was sent («Hoy, 9:04 p. m.») and whether it was a text or a photo.
- «Contesta desde WhatsApp Business.»
- **Ver pedido #1042** when the chat has an earlier order, the latest one, also closed. **Copiar número** when there is a number.
- Loading: the usual indicator. Error: «No pudimos cargar el mensaje.» with **Reintentar**. A message of another business or one that no longer exists: «Este mensaje ya no está disponible.»

Portuguese texts: «Conectado com a Meta»; «O Yoyos recebe as mensagens de +55 … mesmo com o app fechado. Responda pelo WhatsApp Business.»; «Vincular outro número»; «Não conseguimos ver sua conexão com o WhatsApp.»; «Este número já recebe pela Meta. Não é preciso vinculá-lo.»; «Este número já está conectado em outra empresa do Yoyos.»; «Não conseguimos verificar o número. Tente de novo.»; «Este número foi conectado com a Meta. Responda pelo WhatsApp Business.»; «Se for o +55 …, não vincule: ele já recebe pela Meta.»; «WhatsApp desconectado»; «O WhatsApp cortou a conexão de +55 …. Um administrador pode conectá-lo de novo na web, em WhatsApp.»; «O WhatsApp cortou a conexão de +55 …. O Yoyos não recebe suas mensagens. Um administrador pode conectá-lo de novo na web, em WhatsApp.»; «Vincular por QR»; «Mensagem de um cliente»; «Responda pelo WhatsApp Business.»; «Ver pedido #1042»; «Copiar número»; «Não conseguimos carregar a mensagem.»; «Esta mensagem não está mais disponível.»

## Rules

### Receiving

| Aspect | Behavior |
| --- | --- |
| Which business | The one that has the receiving number «Conectado» with the feature on. Any other message is dropped without storing or logging its content |
| New or history | Decided by how Meta delivers it, never by its date, as with the phone. A new message that arrives late still creates its order |
| Repeated | A message is stored once and affects the order once, however many times Meta sends it |
| Out of order | Messages are read as they reach Yoyos; those of one delivery, by send time. The context follows the send time. A text waits for an earlier photo of its chat that is still being brought, at most 2 minutes (initial value, adjustable); after that the text is read without it |
| Seller's messages | Stored as outgoing, also to someone who never wrote. They start no notice and change no order |
| Personal chats | They enter as they do from the phone, and what is not about sales is silent |
| Order | As any WhatsApp order: main branch, «Desde WhatsApp». It has **no seller**, like a catalog order. An order that a person creates by [resolving a product](../message-to-order.md#resolving-from-the-chat) keeps that person as its seller |
| Notices | Every phone with Yoyos signed in whose person has active access to that business and attends chats (administrators and sellers) gets the message's notice, once per phone. Warehouse keepers and other businesses get none. Messages of the phone keep their single recipient |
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

**Other recorded rules this version changes,** only for Meta's messages: «every order that is not from the catalog requires a seller» ([orders.md](../orders.md)) and «only the phone that registered the message gets its notice» ([notifications.md](../notifications.md#recipient)).

### Same message by two ways

Meta does not document whether its message identifier matches the one the phone sees.

| Compared | It is the same message when |
| --- | --- |
| Two copies of Meta, new or history | The identifier matches. Nothing else is compared |
| A phone copy and a Meta copy | The identifier matches, or the content does |
| Content of a **text** | Same chat, direction and text, and send times at most 60 seconds apart (initial value, adjustable) |
| Content of a **photo** | The same, and it is **the same image file**, with or without caption. The time and the caption are never enough: two photos in a row without caption are two messages |

- When in doubt they are two messages. For photos, counting one twice, which the seller sees in the order, is preferred to losing a product in silence; that WhatsApp gives the same file both ways is a [condition before the first client](#before-the-first-client).
- Each copy pairs with one other: «uno más» written twice stays two.
- A message without a send time is recognized only by its identifier.
- The first copy stays. New wins over history: a history copy that later arrives as new is read once.

### History

| Aspect | Behavior |
| --- | --- |
| Request | Automatic right after each connection, for **every** business, also without the feature `whatsapp_history`. It is retried for the 24 hours Meta gives. The address book has the same deadline: it is requested too and never stored |
| Request with an unclear answer | Meta accepts it once. A later «already requested» counts as done |
| Not accepted in 24 hours | The number stays «Conectado» and keeps receiving. Yoyos's team sees an error and decides with the business when to connect again |
| Without `whatsapp_history` | What arrives is discarded without storing it, except [the hour of the change](#the-hour-of-the-change) |
| With `whatsapp_history` | The 30 × 24 hours before the connection are stored, in both directions |
| Sent while another business held the number | It does not enter, not even within [the hour of the change](#the-hour-of-the-change) or when both businesses have the same owner |
| The business declines sharing in Meta's window | No history. The connection is complete |
| Photos | Meta gives only those of about the last 14 days. An older one does not enter, nor its caption, as on the phone |
| Effect | Context only: it creates no order, pending, customer or notice, and costs no AI call |
| Priority | New messages never wait for it |
| Feature switched on after connecting | It does not bring the past; that needs connecting again. This differs from the phone, which keeps its history. The feature is switched on **before** connecting |

### The hour of the change

If Meta delivers as history what was sent **from one hour before the connection onward**, it is stored for every business, also without `whatsapp_history`. It creates no order, pending, customer or notice, like all history. Reason: without this, what buyers write while the number changes ways would be lost.

The business accepts it before connecting, in [the message it receives](#switching-it-on-for-a-business); a business that does not accept it is not switched on. If the trial shows that Meta delivers those messages as new, this exception and its sentence in the message are removed.

### One way per number

- A number «Conectado» through Meta is not linked by QR in any business. A business can still link a different number by QR.
- If a phone still has a live link of that number, the app ends it by itself when it learns of the connection. What it had received keeps uploading.
- A number that is not connected, or was cut, can be linked by QR. This is the way back.
- **App without this version.** It still offers the QR and does not report its number. While the business is connected through Meta, Yoyos does not accept from it messages sent after the connection: they wait on the phone, unlost and shown as «Sin sincronizar», until the app is updated. This also holds back an old app linked to a different number, so every linked phone is updated before connecting. Reason: without the number Yoyos cannot tell whether they are a second copy, and a second copy would make a second order.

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
| The connection is cut | «Desconectado» on the web; the app says that WhatsApp cut it and who can connect it again | What buyers write later stays only in WhatsApp Business |

## Who sees and does what

| Actor | Can | Cannot |
| --- | --- | --- |
| Administrator | Connect and disconnect; everything a seller can | See Meta's access |
| Seller | See the orders and get the notices; see in the app which number receives through Meta | Connect or disconnect |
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
| History without acceptance | Not stored, except [the hour of the change](#the-hour-of-the-change), which stays like any other message |
| Address book, profile names, types that are not read | Not stored |
| Identifier Meta gives the number, and date the business stopped holding it | With the business, also after **Desconectar**, only so that a late message or history never enters the business that has the number now. Not the phone number nor Meta's access |
| On **Desconectar** | The connection is deleted, except the identifier and date of the row above; chats, messages and orders stay |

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
| Whether what is written during the change arrives as new or as history | As new, it creates its order. As history, it is stored without an order ([the hour of the change](#the-hour-of-the-change)) |
| Whether the message identifiers match those of the phone | Identifier or content, as in [Same message](#same-message-by-two-ways) |
| Whether the send times of both ways match | 60 seconds of margin |
| Whether both ways give the same image file | If not, the photo counts twice and is never lost; the condition fails and the feature stays off |
| Whether the connection really ends when the history is not requested | It is always requested |
| Whether a reconnection gives the history again | Whatever repeats is recognized |

## Before the first client

These conditions replace those of [whatsapp.md](../whatsapp.md#before-the-first-client) that this version makes obsolete. Meta's test number proves receiving texts and photos. It is not a WhatsApp Business app number, so the rest needs **a number of Yoyos's own**, with people doing it; no agent can. No customer is written to. These trials do not wait for the web inbox; the first client does.

| Condition | How it is tried | If it fails |
| --- | --- | --- |
| Receiving works | With the app closed, another phone sends a text and a photo of a product: the order appears once and the notice arrives at every phone of the team that attends chats | The feature stays off |
| The seller's messages enter | Write from WhatsApp Business and from WhatsApp Web: both are in the chat and no order changes | The feature stays off |
| The change keeps the chat | With an open order by QR, connect through Meta and write «agrega una gorra»: same chat, same order | The feature stays off |
| **Messages during the change** | Another phone writes a numbered text every 10 seconds from before Meta's window opens until 5 minutes after it finishes. All must be in the chat, once. Note which arrived as new and which as history | One is missing: the feature stays off. Some came as history: the exception of the hour stays. All came as new: the exception and its sentence are removed |
| Same message by two ways | Compare identifiers and send times of the messages the phone uploaded with those that Meta sends, including two photos in a row without caption: none is repeated and none is missing | The rule is corrected before any client |
| History | With `whatsapp_history`: 30 days enter and no order is created or changed. Without it: nothing is stored but the hour of the change, and the number is still «Conectado» and receiving after 48 hours | The feature stays off |
| The QR is blocked | Scan the QR with that number: the app unlinks by itself | The feature stays off |
| The four notice types are subscribed | Messages, echoes, history and contacts arrive, besides the connection's | The Meta app is corrected |
| Brazil, before its first business | Repeat the change and the QR block with a Brazilian number. The store's and the buyer's number must be written the same both ways; it is not verified whether some lines lack the ninth digit on one side | The feature stays off in Brazil |

Still valid as written: a real number connects as `+51…`, a retried notice keeps its first time, no late cut after connecting again, the access does not expire, connecting again after **Desconectar**, numbers from Peru, the way back, and Meta's approval of the permissions. **Added:** the web inbox (6jHGxwx9CVcrRgpV) exists. **Replaced:** «lives with only `account_update` subscribed» and «stays without asking for the history».

### Switching it on for a business

1. Every phone of the business with WhatsApp linked has the updated app and was opened until nothing says «Sin sincronizar».
2. If the business accepts the history, `whatsapp_history` is switched on first.
3. The administrator receives this message and answers that they accept:

   > «Al conectar tu WhatsApp Business con Meta, Yoyos recibe tus mensajes aunque la app esté cerrada. Se cierran todos los dispositivos vinculados, también Yoyos, que entró con el código QR: no lo vuelvas a escanear para este número. Los chats nuevos ya no se ven en la app de Yoyos: contesta desde WhatsApp Business o desde la web. Antes de conectar, actualiza y abre Yoyos en cada celular que lo tenga vinculado y espera a que no diga «Sin sincronizar». Yoyos guarda los mensajes desde una hora antes de conectar, aunque no hayas aceptado guardar tu historial; con ellos no crea pedidos. Si no estás de acuerdo, no conectes. Al terminar, revisa en WhatsApp Business lo que te escribieron durante esos minutos y registra tú el pedido que falte. WhatsApp Web se vuelve a vincular, pero WhatsApp para Windows ya no se puede usar. Tus listas de difusión quedan solo para leer. Lo mismo pasa cada vez que vuelvas a conectar o cambies de número, así que guarda este mensaje.»

   In Portuguese:

   > «Ao conectar seu WhatsApp Business com a Meta, o Yoyos recebe suas mensagens mesmo com o app fechado. Todos os dispositivos conectados são desconectados, inclusive o Yoyos, que entrou pelo código QR: não escaneie de novo para este número. As conversas novas não aparecem mais no app do Yoyos: responda pelo WhatsApp Business ou pela web. Antes de conectar, atualize e abra o Yoyos em cada celular que o tenha vinculado e espere até que não diga «Sem sincronizar». O Yoyos guarda as mensagens desde uma hora antes de conectar, mesmo que você não tenha aceitado guardar seu histórico; com elas não cria pedidos. Se não concordar, não conecte. Ao terminar, veja no WhatsApp Business o que escreveram nesses minutos e registre você o pedido que faltar. O WhatsApp Web pode ser conectado de novo, mas o WhatsApp para Windows não pode mais ser usado. Suas listas de transmissão ficam só para leitura. O mesmo acontece sempre que você conectar de novo ou mudar de número, então guarde esta mensagem.»

4. `official_whatsapp` is switched on, the administrator connects, a test order is made and an administrator cancels it. If it fails, the way back.

## Closed decisions

| Decision | Why |
| --- | --- |
| One way per number: Meta for WhatsApp Business, QR for normal WhatsApp | Meta closes the link by QR on every connection |
| The block is per number, not per business | A business can have another number on normal WhatsApp, and connecting one must not switch the other off |
| Joined only by the number that WhatsApp verifies on both sides, for the same store number | A wrong join puts a buyer's request in another person's order |
| Meta's history never creates or changes orders | Those sales are usually closed |
| History is always requested and stored only with acceptance; the hour of the change is accepted apart, by whoever connects | Meta's deadline is technical; keeping the past is the business's choice |
| Everyone who attends chats gets the notice | The chat no longer lives on one phone, and a missed sale costs more than a repeated notice |
| A Meta order has no seller | Nobody is credited with a sale they did not make |
| The first real business waits for the web inbox | Leaving the QR takes away reading, answering and sending the link from the app |
| The web page and its approved screens do not change | Receiving needs no decision from the administrator |

## Accepted limits

- In the app, Meta's chats are not seen until 6jHGmjCCq339Xhv3. The order still shows its «Por resolver» points with **Copiar pregunta**; an [unrecognized product](../message-to-order.md#unrecognized-products), which only the app's chat shows, is told by its notice, which says who wrote, and added by hand.
- Two messages that reach Yoyos in the wrong order are read in that order.
- Two different texts with the same words, one by each way and less than 60 seconds apart during the change, count as one. This does not apply to photos.
- A store that connects again under another Meta business portfolio gets new identifiers of its buyers, so those already joined get a separate chat, without their open order.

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
13. A business without `whatsapp_history` connects. The history is requested within 24 hours and of what Meta sends as history, only messages from one hour before the connection onward are stored: one from 40 minutes before is, one from 2 hours before is not. Neither creates an order.
14. A business with `whatsapp_history` connects. A message from 29 days before is stored, one from 31 days before is not, and no order is created.
15. The first history request fails and a later one within 24 hours succeeds. Nobody at the store does anything.
16. After connecting, the seller opens WhatsApp in the app. They see «Conectado con Meta» with the number, and **Volver a vincular** does not appear. On the phone of a second number whose session expired they see that it expired and **Volver a vincular**, not «Conectado con Meta».
17. The seller scans the QR with the connected number. The app unlinks by itself, says why, and no message is uploaded.
18. The seller scans the QR with a different number. It is linked.
19. An app without this version links the connected number again. Its messages create no second order and stay on the phone.
20. A photo cannot be brought from Meta. The seller gets «No pudimos revisar un mensaje».
21. With the number connected, «Respuestas automáticas» still says «Aún no disponible» and nothing is sent to a buyer.
22. The administrator disconnects and scans the QR. The same buyer writes and stays in the same chat.
23. Kira Store has an administrator, a seller and a warehouse keeper with the app signed in. A Meta message that needs a person gives one notice on the phones of the first two, none on the third and none in another store.
24. A buyer without an order sends a photo that is not recognized. Opening the notice shows «Carla Ríos · +51 988 111 222», the time and that it was a photo.
25. A buyer whose Pedido #1042 is already paid asks to remove a product. The notice opens «Mensaje de un cliente» with **Ver pedido #1042**.
26. The phone uploaded a photo without caption and 5 seconds later Meta brings another, different and also without caption. Both are in the chat and both are read.
27. A buyer writes «uno más» twice in 10 seconds through Meta. The quantity rises by 2.
28. A photo takes more than 2 minutes and «en M» came after it. The text is read without waiting longer, and the photo when it arrives.
29. A Meta message creates an order. It shows no seller.
30. In a business with the feature, the number cannot be checked after the scan. It is not linked and the app asks to try again. In one without the feature, it is linked as today.
31. Meta cuts the connection. The seller opens WhatsApp in the app and reads that it was cut and that an administrator can connect it again on the web.

## Questions decided by the review gate

To be confirmed by the founder in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| 1. Who gets the notices of a Meta message? | Every signed-in phone of administrators and sellers | Product reviewer, approved by the coordinator | The single phone was because the chat lived there; missing a sale costs more than a repeated notice | Only administrators: the seller who attends would not know. A chosen person: a setting, and lost notices when absent |
| 2. Who is the seller of the order? | Nobody, like catalog orders | Product reviewer, approved by the coordinator | Naming someone would be false data | The administrator who connected: every sale would be theirs |
| 3. What is done with messages of the change that arrive as history? | Stored from one hour before connecting, without orders, provided the message to the business says so and the administrator accepts | Product reviewer, approved by the coordinator | Nothing is lost and history never touches an order | Reading them as new: breaks that rule. Discarding them: loses them |
| 4. Can the first real business be switched on before Yoyos shows Meta's chats? | It waits for the web inbox; trials with Yoyos's own number do not | Product reviewer, approved by the coordinator | The business would lose reading, answering and sending the link | Switching on when receiving is proved |

**Decided unless objected:**

- The verified datum is the buyer's number given by WhatsApp on both sides, for the same store number and with a single match. If anything is missing, a separate chat, never merged later.
- The app reports its own number, which it does not do today. This needs a new app version on every linked phone before the change.
- The QR block is per number: another number can still be linked by QR.
- An old app keeps on the phone what it receives after the connection, until it is updated.
- By two ways, a text is the same by identifier or by equal words within 60 seconds; a photo, by identifier or by being the same file.
- A text waits at most 2 minutes for an earlier photo.
- The address book is requested, because it shares the 24-hour deadline, and never stored.
- History without acceptance is discarded, except the hour of the change; accepting later requires connecting again.
- Yoyos keeps the identifier Meta gives the number and the date the business stopped holding it, also after **Desconectar**.
- History sent while another business held the number does not enter, also when both have the same owner.
- A notice opens the open order; without one, a small screen that says who wrote and when.
- A photo that cannot be brought gives «No pudimos revisar un mensaje».
- The web page does not change.
- Nobody gets a push when Meta cuts the connection; the app's WhatsApp screen says it. **Declared risk for the founder:** until someone opens a screen, orders stop unnoticed; its own task is recommended before the second client.

[onb]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
[msg]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
[echo]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes
[hist]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/history
[sync]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_app_state_sync
[bsuid]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
[ovr]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
[media]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
