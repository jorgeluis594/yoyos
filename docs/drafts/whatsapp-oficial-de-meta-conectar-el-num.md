# Official WhatsApp connection on the web: product definition

**Status:** draft with open questions, 30/12/2026. Todoist task `6jHGhJhFJrqMRwmV`. Complements [WhatsApp](../whatsapp.md) (today's link by QR) and [Access](../access.md) (roles, business features, deletion). Approved screens: `wa-oficial-1-sin-conectar.png`, `wa-oficial-2-conectado.png` and `wa-oficial-3-desconectado.png`, in the founder's folder `yoyos-tmp/whatsapp-oficial/`.

## Problem and situation

A seller attends buyers on WhatsApp Business on their phone. Yoyos reads those chats only through the seller's phone, linked by QR as one more device with an unofficial library: if Android stops the app, messages wait, and WhatsApp may block the number. Features that must work without the phone, such as Yoyos answering a buyer alone, need Meta's official connection. Today a business has no way to give it.

## Goal

An administrator connects the business's WhatsApp Business number to Yoyos through Meta from the web, keeps using WhatsApp Business on the phone, and can see at any time whether the connection is alive.

Hypothesis: a seller can finish the connection without help from Yoyos. It would show in the share of businesses with the feature on that reach «Conectado».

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
| Bringing the history. **Real risk**, see [Risks](#risks-to-check-before-a-client-connects) | Its own task |
| Mobile app | When the app needs to show this connection |
| Retiring the link by QR, or avoiding duplicates between both | When the official connection receives messages reliably |

## Flow

1. Yoyos switches the feature on for the business. An administrator sees «WhatsApp» in the menu.
2. The administrator opens it and presses **Conectar WhatsApp**. Meta's window opens over Yoyos.
3. In Meta's window the administrator signs in to Facebook, chooses their business and enters the number they already use in WhatsApp Business.
4. WhatsApp Business on the phone receives a message from Meta's official account. The administrator taps to connect, confirms, and completes the code in Meta's window. Meta also documents a variant with a QR scanned from the phone. These steps, their texts and the choice about sharing chats belong to Meta and may change.
5. On finishing, the window closes and the screen shows the number with «Conectado».

Alternatives:

- **The window is closed before finishing:** the screen stays as it was, with its button. No message.
- **Meta rejects the number:** Meta's window explains why. On closing it, the screen is as before.
- **Meta finishes and Yoyos cannot complete it:** nothing is shown as connected; the screen gives an error and the same button.
- **The connection is cut later:** the screen shows «Desconectado» and **Volver a conectar**, which repeats steps 2 to 5.

## Screens

**WhatsApp:** menu entry «WhatsApp», between «Publicaciones en redes» and «Modalidades de entrega». Path «<business> › WhatsApp». The approved images are the design guide: current components, no text beyond theirs except the failures and the confirmation below.

| State | Content | Action |
| --- | --- | --- |
| Not connected | «Conecta tu WhatsApp Business», «Lo sigues usando en tu celular como siempre.» | **Conectar WhatsApp** (main) |
| Connected | Number «+51 900 000 100», «Conectado»; «Tienda Demo · Conectado el 30 dic 2026» | **Desconectar** (secondary) |
| Disconnected | Number, «Desconectado»; «WhatsApp cortó la conexión el 14 ene 2027» | **Volver a conectar** (main) |
| Loading | The web's usual loading state | None |
| Could not load | «No pudimos ver tu conexión de WhatsApp.» Never shown as not connected | **Reintentar** |

- «Tienda Demo» is the business's name in Yoyos.
- The number is shown complete, never truncated.
- While Meta's window is open or Yoyos is finishing, the button is busy and cannot be pressed again.
- There is no success notice: the change to «Conectado» is the confirmation.
- The state is the current one each time the screen opens. An open screen is not refreshed by itself.

**Confirmation of Desconectar** (dialog, same pattern as TikTok; its text depends on question 2):

- Title «¿Desconectar WhatsApp?»
- Text «Yoyos dejará de usar este número. Para quitar también el permiso, en tu celular entra a WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas.»
- **Desconectar WhatsApp** and **Mantener conectado**.

The Spanish names of the phone's menu are checked on a real phone before writing the final text; Meta documents them in English.

Portuguese follows the same content: «Conecte seu WhatsApp Business», «Você continua usando no celular como sempre.», **Conectar WhatsApp**, «Conectado», «Conectado em 30 dez 2026», **Desconectar**, «Desconectado», «O WhatsApp encerrou a conexão em 14 jan 2027», **Conectar novamente**.

## Rules

| Aspect | Behavior |
| --- | --- |
| Activation | A business feature, «WhatsApp oficial», off for every business and switched only by Yoyos's command. There is no other switch |
| Feature off | No menu entry, and connecting and disconnecting are refused. What was connected is kept and returns when switched on, as with every feature |
| Numbers per business | One. To use another number, the administrator disconnects and connects the new one. From «Desconectado», connecting a different number replaces the previous one |
| A number belongs to one business | A number «Conectado» in one Yoyos business cannot be connected in another. The second is refused and the first is not touched. A number not «Conectado» can be connected by any business, because Meta already asks for authorization on that phone |
| Who decides the state | Meta. Yoyos shows «Conectado» only after Meta confirmed and Yoyos saved the access |
| Date shown | The day of the current connection, or of the cut, in the store's time |
| Meta's notices | Accepted only when proven to come from Meta. A repeated one changes nothing. A late one never undoes something newer: a cut from 10:00 that arrives after a new connection at 10:05 leaves «Conectado» |
| Notices used | Only those about the state of the connection. Messages are not stored and create no order |
| Link by QR | Independent. Neither connection reads, changes or replaces the other in Yoyos, and duplicates are not avoided. Meta does affect it once, see below |

### What connecting changes on the phone

Meta's rules, not Yoyos's ([onboarding of WhatsApp Business app users][onboarding]):

- **Every linked device is unlinked**: «all companion apps will be unlinked from the account», and the business can link the supported ones again. WhatsApp Web closes. Yoyos's link by QR is a linked device too, so it is expected to stop until the seller scans the QR again in the app, which already shows this and offers **Volver a vincular**. See question 1.
- Broadcast lists become read-only, and disappearing messages, view once and live location are turned off in individual chats.
- Groups, calls, labels, catalog and statuses keep working on the phone.
- It needs WhatsApp Business 2.24.17 or later.

### What cuts the connection

| Cause | Source | Screen |
| --- | --- | --- |
| The seller removes it on the phone: Settings → Account → Business Platform → Disconnect Account | [Onboarding][onboarding] | «Desconectado» |
| Number changed, registered on another phone, or moved to the personal WhatsApp app | [Account notices][notices] | «Desconectado» |
| The phone goes about 14 days without using WhatsApp Business | [Account notices][notices] | «Desconectado» |
| The WhatsApp account is deleted or disabled by Meta | [Account notices][notices], [policy enforcement][policy] | «Desconectado» |
| Meta reports that the same connection came back | [Account notices][notices] | «Conectado» again, without the seller doing anything in Yoyos |
| Meta warns, or limits sending for some days | [Policy enforcement][policy] | No change: the number is still connected and Yoyos sends nothing |

The text is the same for every cut, «WhatsApp cortó la conexión el…», also when the seller made it. Meta does not state that a disabled account ends the connection; Yoyos treats it as cut because the number cannot be used.

## States

| State | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Not connected | There is no connection | Start, or **Desconectar** in Yoyos | Connect |
| Connected | Meta confirmed and Yoyos has the access | Finishing Meta's window; Meta reporting it came back | Disconnect |
| Disconnected | There was a connection and it was not ended from Yoyos | A cut from the table above | Connect again |

Transitions: not connected → connected; connected → not connected (from Yoyos) or disconnected (from outside); disconnected → connected. Closing Meta's window changes no state. «Connecting» is not a state: it lives only while the button is busy.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Meta's window does not open (blocked by the browser, no internet) | «No pudimos abrir la ventana de Meta. Vuelve a intentar.» | Press the button again |
| They close the window or cancel | The screen as it was, without a message | Press the button again |
| Meta rejects the number: not eligible yet, connected to another product, old app version | Meta's explanation in its window | What Meta says; then try again |
| Number connected in another Yoyos business | «Este número ya está conectado en otro negocio de Yoyos.» | Disconnect it there, or use another number |
| Meta finished and Yoyos could not complete or save it | «No pudimos conectar tu WhatsApp. Vuelve a intentar.» The previous state stays | Press the button again |
| No answer arrives after finishing in Meta | The screen reads the real state again: «Conectado», or the error above | Press the button again if it is not connected |
| Disconnecting fails | «No pudimos desconectar WhatsApp. Vuelve a intentar.» It stays «Conectado» | Try again |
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

- Of the business: the number, its identifiers in Meta, the access (encrypted), the state and the date of connection or cut. Only the current connection; there is no history.
- **Desconectar** deletes the connection, access included. A cut from outside keeps the number and date, to show them; the access may be kept while Meta can report that the connection came back, and is replaced on connecting again.
- Who connected it is not kept, so deleting one person's account changes nothing here.
- Deleting the business deletes its connection and access. The permission on the phone belongs to WhatsApp and is removed there, as with messages in WhatsApp today.
- Messages, contacts and history that Meta may send are not kept.

## Vocabulary

- **Official connection:** the one this document defines, between Meta and Yoyos. In the interface, «WhatsApp».
- **Link by QR:** today's one, from the app on the phone. In the interface the app keeps «vincular» and the web says «conectar», so the two are not confused.
- **Cut:** the connection ended outside Yoyos.

## How this fits with the WhatsApp document

[WhatsApp](../whatsapp.md) says that core never receives WhatsApp for the phone and that Yoyos never sends through an official API. Both stay true for the link by QR and for all messages. This feature adds one exception: a business may also have an official connection, which today only has a state. On merge, `docs/whatsapp.md` narrows those two decisions to the link by QR and gains a section on the official connection, and `docs/access.md` gains the feature and who may use the screen. Later tasks change the rule for messages when they arrive.

## Risks to check before a client connects

Meta's documentation does not settle these. They are checked with Yoyos's own number, and none blocks building.

1. **Connecting again after Desconectar in Yoyos.** Meta does not let a provider end this kind of connection; only the phone does ([registration][registration]). It also rejects numbers «already connected to another product» ([errors][errors]) and does not say what happens when the product is the same. If it is rejected, the seller must remove the permission on the phone first, which Meta says can take «from a few minutes to more than a day». The same check covers trying again after Meta finished and Yoyos failed.
2. **History later.** Meta gives 24 hours after connecting to ask for contacts and history, once; «otherwise they must be offboarded and complete the flow again» ([onboarding][onboarding]). Businesses connected with this version will have to remove the connection on the phone and connect again when the history task arrives. It is also checked that the connection stays alive after those 24 hours without asking.
3. **Eligibility.** Meta rejects numbers with little activity and from some regions without publishing the list ([errors][errors]). A number from Peru is tried first.
4. **The link by QR** stops on connecting and works again after scanning the QR.

External dependency: clients' numbers can be connected only once Meta approves the app's permissions ([overview][overview]). Until then it is built and tried with Yoyos's own accounts, and the feature stays off for clients.

## Closed decisions

| Decision | Why |
| --- | --- |
| Three states and the approved screens, without added text | Defined by the founder |
| Coexists with the link by QR, duplicates not avoided | Defined by the founder |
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
4. Meta finishes but Yoyos cannot save: «No pudimos conectar tu WhatsApp. Vuelve a intentar.», the business stays not connected and nothing of the attempt is kept.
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

## Open items and questions

Questions (answer with the option number):

1. Meta unlinks every linked device when connecting, so WhatsApp Web and today's link by QR stop until they are linked again. How does the business find out?
   (1) Yoyos tells them by hand when switching the feature on, as with the WhatsApp history. Recommended: it keeps the approved screens, and Yoyos chooses each business anyway.
   (2) A notice before opening Meta's window. It reaches everyone without depending on Yoyos, but adds a step and a text the screens do not have.

2. Yoyos cannot remove the permission in Meta; only the seller can, on their phone. What does **Desconectar** do?
   (1) Yoyos deletes its access at once and the confirmation says where to remove the permission on the phone. Recommended: it works immediately and tells the truth. It adds one dialog.
   (2) The same without mentioning the phone. Less text, but the seller will still see Yoyos connected on the phone, and connecting again may be rejected without them knowing why.
   (3) It only explains how to do it on the phone, and the screen changes when Meta reports it. Both sides always agree, but the button disconnects nothing by itself.

Decided unless objected:

- Disconnecting from Yoyos returns to the first screen; «Desconectado» is only for cuts from outside.
- The cut text is the same for every cause, also when the seller made it on the phone.
- If Meta reports that the connection came back, the screen returns to «Conectado» by itself.
- A limit on sending imposed by Meta is not shown.
- An account disabled by Meta is shown as «Desconectado».
- Closing Meta's window shows no message, and connecting shows no success notice.
- A number whose connection was cut can be connected by another Yoyos business.
- History is not requested now, so businesses connected before that task will have to connect again to bring it.
- While the feature is off, Meta's notices are not processed: if there was a cut in that time, the screen may still say «Conectado» when it is switched on again.
- Sellers do not see the screen, not even to look at the state.

[onboarding]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
[notices]: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update
[policy]: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement
[registration]: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration
[errors]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/errors
[overview]: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
