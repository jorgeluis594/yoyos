# Official WhatsApp connection on the web: product definition

**Status:** definition ready to implement, 30/12/2026. Todoist task `6jHGhJhFJrqMRwmV`. Complements [WhatsApp](../whatsapp.md) (today's link by QR) and [Access](../access.md) (roles, business features, deletion). Approved screens: `wa-oficial-1-sin-conectar.png`, `wa-oficial-2-conectado.png` and `wa-oficial-3-desconectado.png`, in the founder's folder `yoyos-tmp/whatsapp-oficial/`.

## Problem and situation

A seller attends buyers on WhatsApp Business on their phone. Yoyos reads those chats only through the seller's phone, linked by QR as one more device with an unofficial library: if Android stops the app, messages wait, and WhatsApp may block the number. Features that must work without the phone, such as Yoyos answering a buyer alone, need Meta's official connection. Today a business has no way to give it.

## Goal

An administrator connects the business's WhatsApp Business number to Yoyos through Meta from the web, keeps using WhatsApp Business on the phone, and can see at any time whether the connection is alive.

Hypothesis: with the message and the company of Yoyos the first time, a business finishes the connection in one session and keeps it. It would show in the share of businesses with the feature on that reach «Conectado» the same day and are still connected after 30 days.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator setting up the business, with the phone at hand | Connect the number and know it worked | Web, «WhatsApp» |
| Administrator checking why something stopped | See that the connection was cut and connect again | Web, «WhatsApp» |

## First-version scope

- One screen, «WhatsApp», in the web menu, with three states: not connected, connected, disconnected.
- Connecting a number already in use in the WhatsApp Business app, through Meta's window (Embedded Signup with coexistence).
- Disconnecting from Yoyos, and showing a cut made by Meta or from the phone.
- One number per business.
- Spanish and Portuguese, like the rest of the web.

Meeting point for later tasks: a business is «Conectado» or it is not, with one number. Receiving, answering and sending ask only that.

## Out of this version

| Deferred | Trigger |
| --- | --- |
| Receiving messages and creating orders | Its own task. Until then a message that arrives through Meta is neither stored nor processed |
| Seeing and answering chats, sending | Their own tasks. Meta charges for messages sent through its API and may require a payment method on the business's Meta account; connecting sends nothing |
| Bringing the history. **Real risk**, see [Checks](#checks-before-the-first-client) | Its own task |
| Mobile app | When the app needs to show this connection |
| Retiring the link by QR, or avoiding duplicates between both | When the official connection receives messages reliably |

## Flow

1. Yoyos prepares the business and switches the feature on ([procedure](#switching-it-on-for-a-business)). An administrator sees «WhatsApp» in the menu.
2. The administrator opens it and presses **Conectar WhatsApp**. Meta's window opens over Yoyos.
3. In Meta's window the administrator signs in to Facebook, chooses their business and enters the number they already use in WhatsApp Business.
4. WhatsApp Business on the phone receives a message from Meta's official account. The administrator taps to connect, confirms, and completes the code in Meta's window. Meta also documents a variant with a QR scanned from the phone. These steps, their texts and the choice about sharing chats belong to Meta and may change.
5. On finishing, the window closes and the screen shows the number with «Conectado».
6. Every phone that had Yoyos linked by QR to that number scans the QR again.

Alternatives:

- **The window is closed before finishing:** the screen stays as it was, with its button. No message.
- **Meta rejects the number:** Meta's window explains why. On closing it, the screen is as before.
- **Meta finishes and Yoyos cannot complete it:** nothing is shown as connected; the screen gives an error and the same button.
- **The connection is cut later:** the screen shows «Desconectado» and **Volver a conectar**, which repeats steps 2 to 6.

## Screens

**WhatsApp:** menu entry «WhatsApp», between «Publicaciones en redes» and «Modalidades de entrega». Path «<business> › WhatsApp». The approved images are the design guide: current components, no text beyond theirs except the failures and the confirmation below.

| State | Content | Action |
| --- | --- | --- |
| Not connected | «Conecta tu WhatsApp Business», «Lo sigues usando en tu celular como siempre.» | **Conectar WhatsApp** (main) |
| Connected | Number «+51 900 000 100», «Conectado»; «Tienda Demo · Conectado el 30 dic 2026» | **Desconectar** (secondary) |
| Disconnected | Number, «Desconectado»; «WhatsApp cortó la conexión el 14 ene 2027» | **Volver a conectar** (main) |
| Loading | The web's usual loading state | None |
| Could not load | «No pudimos ver tu conexión con WhatsApp.» Never shown as not connected | **Reintentar** |

- «Tienda Demo» is the business's name in Yoyos.
- The number is shown complete, never truncated.
- While Meta's window is open or Yoyos is finishing, the button says «Conectando…» and cannot be pressed again.
- There is no success notice: the change to «Conectado» is the confirmation.
- The state shown is the one saved when the screen opens. An open screen is not refreshed by itself.
- In a narrow window the number, the badge, the date and the button stack in that order, with the button full width.
- The screen is meant for a computer with the phone at hand. It also works in the phone's browser when Meta asks for the code; Meta's variant with a QR needs a second screen.
- The change of state after connecting or disconnecting is announced politely to screen readers, and errors as alerts. Focus goes to the button of the new state, or back to the one pressed if it failed or was cancelled. Buttons have touch targets of at least 44 px. Same rules as the TikTok connection.

**Confirmation of Desconectar** (dialog, same pattern as TikTok):

- Title «¿Desconectar WhatsApp?»
- Text «Yoyos dejará de usar este número. Para quitar también el permiso, en tu celular entra a WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas, elige Yoyos y toca Desconectar.»
- **Desconectar WhatsApp** and **Mantener conectado**; «Desconectando…» while it runs. Yoyos deletes its access at once, whether or not the seller removes the permission.

The Spanish names of the phone's menu are checked on a real phone before writing the final text; Meta documents them in English.

Texts in both languages:

| Spanish | Portuguese |
| --- | --- |
| «Conecta tu WhatsApp Business» | «Conecte seu WhatsApp Business» |
| «Lo sigues usando en tu celular como siempre.» | «Você continua usando no celular como sempre.» |
| «Conectar WhatsApp», «Conectando…» | «Conectar WhatsApp», «Conectando…» |
| «Conectado», «Conectado el 30 dic 2026» | «Conectado», «Conectado em 30 dez 2026» |
| «Desconectado», «WhatsApp cortó la conexión el 14 ene 2027» | «Desconectado», «O WhatsApp encerrou a conexão em 14 jan 2027» |
| «Desconectar», «Volver a conectar», «Reintentar» | «Desconectar», «Conectar novamente», «Tentar novamente» |
| «¿Desconectar WhatsApp?» | «Desconectar o WhatsApp?» |
| «Yoyos dejará de usar este número. Para quitar también el permiso, en tu celular entra a WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas, elige Yoyos y toca Desconectar.» | «O Yoyos deixará de usar este número. Para remover também a permissão, no celular entre em WhatsApp Business → Configurações → Conta → Plataforma para empresas, escolha Yoyos e toque em Desconectar.» |
| «Desconectar WhatsApp», «Mantener conectado», «Desconectando…» | «Desconectar WhatsApp», «Manter conectado», «Desconectando…» |
| «No pudimos ver tu conexión con WhatsApp.» | «Não conseguimos ver sua conexão com o WhatsApp.» |
| «No pudimos abrir la ventana de Meta. Inténtalo otra vez.» | «Não conseguimos abrir a janela da Meta. Tente novamente.» |
| «Este número ya está conectado en otro negocio de Yoyos.» | «Este número já está conectado em outro negócio do Yoyos.» |
| «No pudimos conectar tu WhatsApp. Inténtalo otra vez.» | «Não conseguimos conectar seu WhatsApp. Tente novamente.» |
| «No pudimos desconectar WhatsApp. Inténtalo otra vez.» | «Não conseguimos desconectar o WhatsApp. Tente novamente.» |

## Rules

| Aspect | Behavior |
| --- | --- |
| Activation | A business feature, «WhatsApp oficial», off for every business and switched only by Yoyos's command. There is no other switch |
| Feature off | No menu entry, and connecting and disconnecting are refused. What was connected is kept and returns when switched on, as with every feature |
| Numbers per business | One. To use another number, the administrator disconnects and connects the new one. From «Desconectado», connecting a different number replaces the previous one |
| A number belongs to one business | The only way to «Conectado» is that an administrator of that business finishes Meta's window while no other business has the number «Conectado». See [below](#one-number-one-business) |
| When it is connected | Only after Meta confirmed and Yoyos saved the access |
| Date shown | The day of the current connection, or of the cut, in the store's time |
| Meta's notices | Accepted only when proven to come from Meta. A repeated one changes nothing. A late one never undoes something newer: a cut from 10:00 that arrives after a new connection at 10:05 leaves «Conectado». A notice can only cut a connection, never create or restore one |
| Notices used | Only those that report a cut. Messages are not stored and create no order |
| Link by QR | Independent. Neither connection reads, changes or replaces the other in Yoyos, and duplicates are not avoided. Meta does affect it once, see below |

### One number, one business

**A notice from Meta never connects.** A cut is final: the business stays «Desconectado» until its administrator finishes Meta's window again, also when Meta reports that the account came back. That notice is ignored, because Meta documents it for «the business re-onboards to the same partner» ([onboarding][onboarding]), which can be another Yoyos business connecting the number.

| Order of events | Result |
| --- | --- |
| Tienda Demo is «Conectado»; business B tries the same number | B is refused; Tienda Demo is not touched |
| Tienda Demo is cut or disconnects; B connects the number | B «Conectado». If Tienda Demo was cut, it stays «Desconectado» with its number and date |
| Then Meta reports that the account came back | Nothing changes in either |
| Then Tienda Demo presses **Volver a conectar** with that number | Refused while B is «Conectado» |
| Then the notice of Tienda Demo's old cut arrives, or arrives again | B stays «Conectado»: the cut is older than its connection |
| Both finish Meta's window at the same time | The first one saved keeps the number; the other is refused |

A number that is not «Conectado» anywhere can be connected by any business, because Meta already asks for authorization on that phone.

**Freeing a number held by another business.** A business with the feature off, or with a [false «Conectado»](#what-cuts-the-connection), still holds its number, and the business that wants it is refused. An administrator of the business that holds it presses **Desconectar**; if its feature is off, Yoyos switches it on for that moment with the features command and off again afterwards. Accepted limit: without an administrator of that business who can enter, the number is freed only when Yoyos deletes the business.

### What connecting changes on the phone

Meta's rules, not Yoyos's ([onboarding of WhatsApp Business app users][onboarding]):

- **Every linked device is unlinked**: «all companion apps will be unlinked from the account, and the business can then re-link any supported companion apps». Yoyos's link by QR is a linked device, so it is expected to stop. Meta does not say whether an unofficial one like Yoyos's can be linked again: that is [check 1](#checks-before-the-first-client).
- **While the link by QR is down, orders are lost.** What buyers write in that time creates no order and nobody is told; after linking again it arrives as history and still creates none ([accepted limits](../whatsapp.md#accepted-limits)). This version does not receive those messages through Meta either.
- WhatsApp Web closes and can be linked again. WhatsApp for Windows and for watches cannot.
- Broadcast lists become read-only and no new ones can be created. Disappearing messages, view once and live location are turned off in individual chats.
- Groups, calls, labels, catalog and statuses keep working on the phone.
- It needs WhatsApp Business 2.24.17 or later.

This happens on every connection: the first one, **Volver a conectar** and a change of number.

### What cuts the connection

| Cause | Source | Screen |
| --- | --- | --- |
| The seller removes it on the phone: Settings → Account → Business Platform → Disconnect Account | [Onboarding][onboarding] | «Desconectado» |
| Number changed, registered on another phone, or moved to the personal WhatsApp app | [Account notices][notices] | «Desconectado» |
| The phone goes about 14 days without using WhatsApp Business, or a linked device about 30 | [Account notices][notices] | «Desconectado» |
| The WhatsApp account is deleted or disabled by Meta | [Account notices][notices], [policy enforcement][policy] | «Desconectado» |
| Meta reports that the account came back | [Account notices][notices] | No change: «Desconectado» until **Volver a conectar** |
| Meta warns, or limits sending for some days | [Policy enforcement][policy] | No change: the number is still connected and Yoyos sends nothing |

The text is the same for every cut, «WhatsApp cortó la conexión el…», also when the seller made it. Meta does not state that a disabled account ends the connection; Yoyos treats it as cut because the number cannot be used.

A cut that Yoyos never learned about, because the feature was off or the notice did not arrive, leaves a false «Conectado». It is corrected by hand: on the phone, WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas shows whether Yoyos is still there; if it is not, the administrator presses **Desconectar** and then **Conectar WhatsApp**. Connecting unlinks the QR again, so steps 2, 4 and 5 of the [procedure](#switching-it-on-for-a-business) are repeated, message included. Yoyos asks for this check whenever it switches the feature on again for a business that had a connection.

## Switching it on for a business

The person of Yoyos who runs the features command follows this, in order, once the [checks](#checks-before-the-first-client) have passed. The switch is the only record that the business accepted.

1. **Find every phone with Yoyos linked to the number.** Ask the administrator who has the Yoyos app linked by QR; it is often a seller's phone, not the administrator's. Agree on a time with few chats when the WhatsApp Business phone and all those phones are together, each signed in to Yoyos by its own person.
2. **Send the administrator this message**, and ask them to share it with those people and to answer that they accept:

   > «Al conectar tu WhatsApp Business con Meta se cierran todos los dispositivos vinculados, también Yoyos. Apenas termines, vuelve a escanear el código QR en cada celular que usa Yoyos: lo que te escriban antes de escanear no crea pedidos y Yoyos no te avisa, así que regístralo a mano. WhatsApp Web se vuelve a vincular, pero WhatsApp para Windows ya no se puede usar. Tus listas de difusión quedan solo para leer. Lo mismo pasa cada vez que vuelvas a conectar o cambies de número, así que guarda este mensaje.»

   In Portuguese:

   > «Ao conectar seu WhatsApp Business com a Meta, todos os dispositivos conectados são desconectados, inclusive o Yoyos. Assim que terminar, escaneie de novo o código QR em cada celular que usa o Yoyos: o que escreverem para você antes de escanear não cria pedidos e o Yoyos não avisa, então registre à mão. O WhatsApp Web pode ser conectado de novo, mas o WhatsApp para Windows não pode mais ser usado. Suas listas de transmissão ficam só para leitura. O mesmo acontece sempre que você conectar de novo ou mudar de número, então guarde esta mensagem.»

3. **Switch the feature on.** The administrator connects from the web.
4. **Link by QR again at once**, on every phone from step 1: in the app, WhatsApp → **Volver a vincular**.
5. **Test each one.** Someone writes to the number asking for a product, and the order appears in Yoyos. An administrator then cancels that test order, so it is not dispatched or counted as a sale. Record by hand what buyers wrote between steps 3 and 4.
6. **If a phone does not link again or does not read the test,** go back: the administrator presses **Desconectar**, removes Yoyos on the phone, and scans the QR again. Yoyos switches the feature off and does not switch it on for anyone else until it knows why.

**Later connections** happen without Yoyos present: **Volver a conectar**, or a change of number. The message of step 2 says what to do, and the administrator tells the sellers whose phones are linked. If they forget, each linked phone shows «La sesión de WhatsApp venció. Vuelve a vincular la cuenta.» only when its WhatsApp screen is opened. Accepted limit while Yoyos switches on business by business; a notice in the screen is considered when businesses start connecting without Yoyos's help.

**Switching on again** a business that had a connection: also ask for the check of a [false «Conectado»](#what-cuts-the-connection).

## States

| State | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Not connected | There is no connection | Start, or **Desconectar** in Yoyos | Connect |
| Connected | Meta confirmed and Yoyos has the access | Finishing Meta's window, and nothing else | Disconnect |
| Disconnected | There was a connection and it was not ended from Yoyos | A cut from the table above | Connect again |

Transitions: not connected → connected; connected → not connected (from Yoyos) or disconnected (from outside); disconnected → connected. Closing Meta's window changes no state. «Connecting» is not a state: it lives only while the button is busy. «Desconectado» has no way to remove the number from the screen: it is an accepted limit of the approved design, and Yoyos no longer has access by then.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Meta's window does not open (blocked by the browser, no internet) | «No pudimos abrir la ventana de Meta. Inténtalo otra vez.» | Press the button again |
| They close the window or cancel | The screen as it was, without a message | Press the button again |
| Meta rejects the number: not eligible yet, connected to another product, old app version | Meta's explanation in its window | What Meta says; then try again |
| Number connected in another Yoyos business | «Este número ya está conectado en otro negocio de Yoyos.» | Disconnect it there, or use another number |
| Meta finished and Yoyos could not complete or save it | «No pudimos conectar tu WhatsApp. Inténtalo otra vez.» The previous state stays | Press the button again. If Meta answers that the number is already registered, its window says to disconnect it on the phone and wait 15 minutes ([errors][errors], 3441049) |
| No answer arrives after finishing in Meta | The screen reads the real state again: «Conectado», or the error above | Press the button again if it is not connected |
| Disconnecting fails | «No pudimos desconectar WhatsApp. Inténtalo otra vez.» It stays «Conectado» | Try again |
| The page is closed halfway | On returning, the real state | Connect if it is not connected |

Errors appear next to the button, and trying again never leaves two connections. A failure while connecting again keeps «Desconectado» with its number and date.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrator | The screen and the number | Connect, disconnect, connect again | See the access Meta gives |
| Seller, warehouse keeper | Nothing: no menu entry; by address, «No tienes acceso a esta sección» | — | Connect or disconnect. A seller still links WhatsApp by QR as today |
| Buyer, AI assistants | Nothing | — | — |
| Another business | Only that a number is already connected, when it tries to connect that same number | — | Know which business has it |

| Protection | Risk it closes |
| --- | --- |
| The access Meta gives is stored encrypted, never logged and never sent to the browser | Whoever has it could read and write as the business |
| Notices are checked to come from Meta | A stranger could mark a business as disconnected |

## Information that is kept

- Of the business: the number, its identifiers in Meta, the access (encrypted, only while «Conectado»), the state and the date of connection or cut. Only the current connection; there is no history.
- **Desconectar** deletes the connection, access included. A cut from outside deletes the access and keeps the number and date, to show them until the business connects again.
- Who connected it is not kept, so deleting one person's account changes nothing here.
- Deleting the business deletes its connection and access. The permission on the phone belongs to WhatsApp and is removed there, as with messages in WhatsApp today.
- Messages, contacts and history that Meta may send are not kept.

## Vocabulary

- **Official connection:** the one this document defines, between Meta and Yoyos. In the interface, «WhatsApp».
- **Link by QR:** today's one, from the app on the phone. In the interface the app keeps «vincular» and the web says «conectar», so the two are not confused.
- **Cut:** the connection ended outside Yoyos.

## How this fits with the WhatsApp document

[WhatsApp](../whatsapp.md) says that core never receives WhatsApp for the phone and that Yoyos never sends through an official API. Both stay true for the link by QR and for all messages. This feature adds one exception: a business may also have an official connection, which today only has a state. On merge, `docs/whatsapp.md` narrows those two decisions to the link by QR and gains a section on the official connection with the procedure for switching it on, and `docs/access.md` gains the feature and who may use the screen. Later tasks change the rule for messages when they arrive.

## Checks before the first client

Meta's documentation does not settle these. They do not block building, and are tried with Yoyos's own number and the production app.

**Check 1, mandatory: linking by QR again after connecting.** The feature is not switched on for any client until it passes. With the number linked by QR and then connected through Meta:

1. The app shows that the link ended, and scanning the QR links it again.
2. Another phone writes a text and sends a photo of a product: both arrive complete and create the order, as before connecting. Meta shows a placeholder instead of the message on unsupported devices ([onboarding][onboarding]), so it is not enough that the phone says it is linked.
3. A message answered from the app reaches the buyer.
4. The next day, without touching anything, the link and «Conectado» are still there and step 2 works again.
5. **Desconectar**, removing Yoyos on the phone and scanning the QR leave the business as it was before. This is the way back that the procedure uses.

**If it fails**, the feature stays off for every client: they would exchange their only source of orders for a screen that shows a state. The link by QR stays as it is, the work built is kept, and the founder decides whether to wait until orders arrive through the official connection. The founder's decision that both live together depends on this check.

The others change what Yoyos tells the business, or the order of later tasks:

| Check | If the answer is bad |
| --- | --- |
| **Connecting again after Desconectar**, and after Meta finished and Yoyos failed, without removing the permission on the phone. Meta does not let a provider end this kind of connection ([registration][registration]) and rejects numbers already registered or connected to «another product», without saying whether that includes the same one ([errors][errors]) | The seller removes it on the phone first, as the confirmation says. Meta asks to wait 15 minutes, and in some cases «from a few minutes to more than a day». Step 2's message adds it |
| **Staying connected without asking for the history.** Meta gives 24 hours to ask for contacts and history, once; «otherwise they must be offboarded and complete the flow again» ([onboarding][onboarding]) | If the connection ends after 24 hours, the feature waits for the history task. In any case, businesses connected with this version must connect again to bring their history |
| **A number from Peru.** Meta rejects some regions and numbers with little activity, without publishing the list ([errors][errors]) | The feature stays off in Peru until Meta accepts them |

External dependency: clients' numbers can be connected only once Meta approves the app's permissions ([overview][overview]). Until then it is built and tried with Yoyos's own accounts, and the feature stays off for clients.

## Closed decisions

| Decision | Why |
| --- | --- |
| Three states and the approved screens, without added text | Defined by the founder |
| Coexists with the link by QR, duplicates not avoided | Defined by the founder; depends on [check 1](#checks-before-the-first-client) |
| A notice from Meta never connects a business | One number could end up in two businesses |
| The access is deleted on any cut | Nothing uses it any more: connecting again gives a new one |
| **Desconectar** deletes the access at once and says how to remove the permission on the phone | Only the phone can remove it in Meta |
| Switched on per business with the existing features | It already does what the task asks |
| Only the administrator connects and disconnects | Defined by the founder; it gives access to all the business's chats |
| One number per business | It is what the screens show |
| **Desconectar** returns to not connected, not to «Desconectado» | «WhatsApp cortó la conexión» would be false |
| Limits on sending do not change the state | The number is still connected |
| Messages that arrive are dropped | Receiving is another task |

## Acceptance criteria

1. Tienda Demo has the feature off: its administrator sees no «WhatsApp» in the menu, and by address reads «Esta función no está activada en tu negocio.».
2. With the feature on, the administrator completes Meta's window with +51 900 000 100 on 30/12/2026: the screen shows the number, «Conectado» and «Tienda Demo · Conectado el 30 dic 2026».
3. The administrator closes Meta's window while entering the number: the screen shows **Conectar WhatsApp**, without an error, and pressing it opens the window again.
4. Meta finishes but Yoyos cannot save: «No pudimos conectar tu WhatsApp. Inténtalo otra vez.», the business stays not connected and nothing of the attempt is kept.
5. +51 900 000 100 is connected in Tienda Demo and another business tries to connect it: it reads «Este número ya está conectado en otro negocio de Yoyos.» and Tienda Demo stays «Conectado».
6. The seller removes the connection on the phone on 14/01/2027: on opening the screen it shows «Desconectado», «WhatsApp cortó la conexión el 14 ene 2027» and **Volver a conectar**.
7. From there the administrator completes Meta's window: «Conectado» with the new date. If they close it, «Desconectado» stays the same.
8. The notice of a cut arrives twice: the screen shows one cut with its first date. If it arrives after a newer connection, «Conectado» stays.
9. A notice that does not come from Meta changes nothing.
10. Meta limits the number's sending for three days: it stays «Conectado».
11. The administrator presses **Desconectar** and confirms: the screen returns to **Conectar WhatsApp** and Yoyos no longer has the access. With **Mantener conectado** nothing changes.
12. A seller does not see «WhatsApp» in the web menu and cannot connect or disconnect by any path; they still link by QR from the app.
13. A buyer writes to the connected number: Yoyos stores no message and creates no order through this connection.
14. The access Meta gives appears neither in what the browser receives nor in the logs.
15. Yoyos deletes Tienda Demo: its connection and access disappear, and another business can connect the number.
16. Tienda Demo is cut and business B connects +51 900 000 100. Meta then reports that the account came back: B stays «Conectado» and Tienda Demo «Desconectado». Tienda Demo tries **Volver a conectar** and reads «Este número ya está conectado en otro negocio de Yoyos.».
17. Tienda Demo is cut, no other business connects the number, and Meta reports that the account came back: Tienda Demo stays «Desconectado» until its administrator finishes Meta's window.
18. Two businesses finish Meta's window with the same number at the same time: one is «Conectado» and the other reads that the number is in another business.
19. After a cut, Yoyos no longer has the access Meta gave; the number and the date are still shown.

## Questions decided by the review gate

For the founder to confirm in the final pull request.

1. **How does the business find out that connecting unlinks WhatsApp Web and the link by QR?** Yoyos tells them by hand before switching the feature on, following the [procedure](#switching-it-on-for-a-business). Reason: it keeps the approved screens without added text, and nobody reaches the button without that conversation. Decided by: product reviewer. Discarded: a notice before Meta's window, which adds a step to every connection.
2. **What does Desconectar do, if only the phone can remove the permission in Meta?** Yoyos deletes its access at once and the confirmation says where to remove the permission. Reason: the button does what it says and the seller knows what is left. Decided by: product reviewer. Discarded: saying nothing about the phone, which hides a step that can block connecting again; and only giving instructions, which leaves a button that disconnects nothing.

Routine decisions, accepted by the product reviewer:

- Disconnecting from Yoyos returns to the first screen; «Desconectado» is only for cuts from outside.
- The cut text is the same for every cause, also when the seller made it on the phone.
- After a cut, only finishing Meta's window again connects the business; Meta reporting that the account came back changes nothing.
- A limit on sending imposed by Meta is not shown.
- An account disabled by Meta is shown as «Desconectado».
- Closing Meta's window shows no message, and connecting shows no success notice.
- A number whose connection was cut can be connected by another Yoyos business.
- History is not requested now, so businesses connected before that task will have to connect again to bring it.
- While the feature is off, Meta's notices are not processed; a false «Conectado» is corrected by hand when it is switched on again.
- Sellers do not see the screen, not even to look at the state.

[onboarding]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
[notices]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update
[policy]: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement
[registration]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration
[errors]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors
[overview]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
