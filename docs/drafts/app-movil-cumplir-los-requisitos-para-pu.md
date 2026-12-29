# Google Play publication requirements: product definition

**Status:** definition ready to implement, with points for the founder to confirm before publishing, 2026-12-28. Todoist task [6jGpvR9VW2wPQFQV](https://app.todoist.com/app/task/6jGpvR9VW2wPQFQV). No account or business deletion exists today. It adds an exception to [Access](../access.md) and extends the material in [Payment reader · Google Play](../payment-reader.md#google-play) and the policy described in [Landing · Privacy policy](../landing.md#privacy-policy). The technical draft holds the design of the deletion, the permission clean-up and the 16 KB fix.

## Problem and situation

A seller in Peru receives the Yoyos APK by WhatsApp, taps it and Android blocks the installation, because the app includes the payment reader. The way out is Google Play, and Play does not accept the app as it is: a person who creates an account in the app cannot delete it, the public privacy policy says it does not cover the app, the app asks for permissions it never uses, and the Go WhatsApp library does not support 16 KB memory pages.

## Goal

Yoyos meets what Google Play asks to publish the Android app openly, and the founder can fill in Play Console by copying and pasting. Any person can delete their account from the app or from the web, and the last administrator who does it deletes the whole business.

Hypothesis: once published, a new seller installs Yoyos without Android's block. It would show in new businesses that link WhatsApp without the founder's help to install.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Only active administrator who stops using Yoyos | Delete the business with all its data | App, public web page |
| Administrator who leaves a business that others keep running | Delete their own account | App, public web page |
| Seller or warehouse keeper («Almacenero») who leaves the team | Delete their own account without touching the store | App, public web page |
| Person with an account and no business, or with deactivated access | Delete their account | App, public web page |
| Person who already uninstalled the app | Ask for the same without installing it again | Public web page |
| Buyer, or anyone reading what Yoyos does with data | Read the policy | Public page, opened also from the app |
| Founder | Fill in Play Console | Document with texts to copy |

## Google's requirements

Read on the official pages on 2026-12-28. None shows a last-updated date, so the date is the day it was read.

| Requirement | What it means for Yoyos | Source |
| --- | --- | --- |
| An app that lets people create an account must offer deletion inside the app and through a web link. Deactivating or freezing does not count | «Desactivar» does not comply; there are two entries to deletion | [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111), [User Data](https://support.google.com/googleplay/android-developer/answer/10144311) |
| The web link must load, name the app or the developer, show the way to ask prominently, state any previous steps and not send the person back to the app | The page names Yoyos, explains and starts the request itself | [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111) |
| The data associated with the account is deleted too, in a «reasonably quick» time. Keeping some for security, fraud or legal reasons is allowed if people are told. No number of days is set | Yoyos sets and publishes its own term | [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111) |
| Privacy policy linked in Play Console and inside the app; public URL, not geofenced, not a PDF; names the app or developer; says what is accessed, collected, used and shared, how it is protected, how long it is kept, how it is deleted, and gives a contact | `/privacidad` must cover the app and open from it | [User Data](https://support.google.com/googleplay/android-developer/answer/10144311), [Prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455) |
| Sensitive access needs an in-app disclosure before it starts, apart from the policy, accepted by the person | The payment reader already does it and does not change | [User Data](https://support.google.com/googleplay/android-developer/answer/10144311) |
| Only the permissions the app needs | Unused ones leave the final app | [Permissions](https://support.google.com/googleplay/android-developer/answer/9888170) |
| Data safety form: what leaves the phone, with whom it is shared, encryption in transit, how to ask for deletion. A provider that works on Yoyos's instructions is not «sharing» | Answers for the whole app, not only the reader | [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) |
| Each foreground service type is declared with its function, what happens if it is deferred or interrupted, a video of the person starting it, and a use case. For `remoteMessaging` the case is «Relay text communication to another device»; Google's example is linking by scanning a QR | Justification and video script of WhatsApp in the background | [Foreground services](https://support.google.com/googleplay/android-developer/answer/13392821), [Device and Network Abuse](https://support.google.com/googleplay/android-developer/answer/16273414), [service types](https://developer.android.com/develop/background-work/services/fgs/service-types) |
| From 2027-02-01 an update without 16 KB support on 64-bit devices cannot be released | The two 64-bit architectures, `arm64-v8a` and `x86_64` | [Page sizes](https://developer.android.com/guide/practices/page-sizes) |
| New apps target Android 16 (API 36) since 2026-08-31 | Already met: the last release build targets 36 | [Target API level](https://support.google.com/googleplay/android-developer/answer/11926878) |
| Name up to 30 characters, short description 80, full description 4,000; icon 512 × 512, graphic 1024 × 500, 2 to 8 phone screenshots; contact email | Listing texts and list of images | [Create your app](https://support.google.com/googleplay/android-developer/answer/9859152), [preview assets](https://support.google.com/googleplay/android-developer/answer/9866151) |
| App content: access for reviewers, ads, audience, content rating, financial features (also for apps without any), health, government | An answer ready for each | [Prepare your app for review](https://support.google.com/googleplay/android-developer/answer/9859455), [financial features](https://support.google.com/googleplay/android-developer/answer/13849271), [health](https://support.google.com/googleplay/android-developer/answer/12261419), [government](https://support.google.com/googleplay/android-developer/answer/9514050) |

Google's pages do not say what to do with team members' accounts, nor have a declaration of their own for notification access.

## First-version scope

1. **Delete the account from the app,** for every person who can sign in, in Spanish and Portuguese.
2. **Delete the account from the web,** with a public page of Yoyos, in Spanish and Portuguese.
3. **Delete the business** when the only active administrator deletes their account.
4. **Privacy policy** that covers the app, opened from it.
5. **Permissions:** only those in use (acceptance criteria here, design in the technical draft).
6. **16 KB pages** in the Go WhatsApp library, with an automatic check (same split).
7. **Play Console material,** ready to copy.

The change is native and needs a new version of the app. This task neither publishes it nor changes its number: it leaves the app ready for that release.

## Out of this version

- Creating the Play Console account, uploading the app and recording the video: the founder does it by hand with the material.
- Moving WhatsApp to Meta's official API, and publishing on iPhone: separate decisions.
- Undoing a deletion, a grace period, or downloading all the business's data first: when a business asks for it.
- Deleting only part of the data, or one buyer's data from a screen: handled by the privacy contact, as today.
- The policy in Portuguese: when Yoyos is offered in Brazil. The landing is only in Spanish.

## Flow

**From the app**

1. The person opens **Cuenta** and taps **Eliminar mi cuenta**.
2. The screen says what will be deleted in their case (only their account, or the whole business), that it cannot be recovered and in what term.
3. They type their password and tap **Eliminar mi cuenta** or **Eliminar cuenta y negocio**. Whoever forgot it taps «¿Olvidaste tu contraseña?», which sends the usual recovery email; after choosing a new one in the browser they return, sign in again if asked, and continue.
4. The app ends the session, clears what Yoyos keeps on that phone and shows the confirmation.

**From the web**

1. The person opens the public page, without a session. It names Yoyos and explains what is deleted and when.
2. They tap **Iniciar sesión para continuar** and sign in with the email and password of the account. Whoever forgot the password uses «¿Olvidaste tu contraseña?» and returns to the page.
3. From there it is steps 2 to 4 of the app. With a session already open, the page goes straight to them and shows whose account it is.

Signing in is what proves that the request comes from the owner of the account. There is no form for people without a session. Whoever cannot sign in, because they lost the email or mistyped it when registering and could never verify it, writes to the privacy contact shown on the page, which checks who they are before deleting anything.

## Screens

**Cuenta (app):** name and email, **Política de privacidad** and **Eliminar mi cuenta**, the last one in the destructive style.

- Administrators open it from Configuración → Cuenta. Sellers and warehouse keepers have no Configuración tab, so they open it from Inicio → Cuenta, next to **Cerrar sesión**. Both entries lead to the same screen.
- A person without a business (company form, invitations) and one with deactivated access see **Eliminar mi cuenta** and **Política de privacidad** under **Cerrar sesión** on the screen they already have. The access screen shows **Política de privacidad** before an account is created.
- **Política de privacidad** opens the public page in the browser. Without connection: «No se pudo abrir la política. Revisa tu conexión e inténtalo de nuevo.»

**Eliminar mi cuenta (app and web, same texts):** plain paragraphs, without bullets. At the top, «Cuenta: rosa@example.com» / «Conta: rosa@example.com» and, on the web, «¿No es tu cuenta?» / «Não é a sua conta?» with **Cerrar sesión**.

| Who | Text (es) | Text (pt-BR) | Button |
| --- | --- | --- | --- |
| Person whose business continues | «Se eliminarán tu nombre, tu correo, tu contraseña y tu acceso a Kira Store. Lo que registraste sigue en la tienda, sin tu nombre. No podrás recuperar tu cuenta.» | «Seu nome, e-mail, senha e acesso à Kira Store serão excluídos. O que você registrou continua na loja, sem o seu nome. Não será possível recuperar sua conta.» | **Eliminar mi cuenta** / **Excluir minha conta** |
| Person without a business | «Se eliminarán tu nombre, tu correo y tu contraseña. No podrás recuperar tu cuenta.» | «Seu nome, e-mail e senha serão excluídos. Não será possível recuperar sua conta.» | The same |
| Only active administrator | «Eres la única persona que administra Kira Store: al eliminar tu cuenta se elimina todo el negocio. Se borrarán chats, fotos, compradores, productos, pedidos y pagos. Nadie podrá recuperarlos.» | «Você é a única pessoa que administra a Kira Store: ao excluir sua conta, todo o negócio é excluído. Conversas, fotos, compradores, produtos, pedidos e pagamentos serão apagados. Ninguém poderá recuperá-los.» | **Eliminar cuenta y negocio** / **Excluir conta e negócio** |

Lines added below, each only when it applies:

| When | Text (es) | Text (pt-BR) |
| --- | --- | --- |
| Administrator, with another active administrator | «Kira Store seguirá abierta con quienes la administran. Si quieres eliminar el negocio, no elimines tu cuenta todavía: primero desactiva en Equipo, desde la web, a las demás personas que administran.» | «A Kira Store continuará aberta com quem a administra. Se quiser excluir o negócio, não exclua sua conta ainda: primeiro desative em Equipe, pela web, as outras pessoas que administram.» |
| Person who attends chats, in a business that continues | «Si el WhatsApp de la tienda está vinculado en tu teléfono, los chats dejarán de llegar a Yoyos. Pide antes a otra persona que lo vincule en el suyo.» | «Se o WhatsApp da loja está vinculado no seu telefone, as conversas deixarão de chegar ao Yoyos. Antes, peça a outra pessoa que o vincule no telefone dela.» |
| Administrator in a country with payment reader, in a business that continues | «Si tu teléfono lee los pagos de Yape y Plin, dejará de hacerlo. Otra persona que administre puede activar el lector en el suyo.» | «Se o seu telefone lê os pagamentos de Yape e Plin, ele deixará de fazer isso. Outra pessoa que administre pode ativar o leitor no telefone dela.» |
| Administrator with AI assistants connected, in a business that continues | «Tus asistentes de IA se desconectarán.» | «Seus assistentes de IA serão desconectados.» |
| Only administrator | «El acceso termina al confirmar y los datos se borran en un máximo de 30 días.» | «O acesso termina ao confirmar e os dados são apagados em até 30 dias.» |
| Only administrator, with other people in the team | «También se eliminarán las cuentas de tu equipo: avísales antes. Si quieres que el negocio siga, primero nombra a otra persona administradora en Equipo, desde la web.» | «As contas da sua equipe também serão excluídas: avise antes. Se quiser que o negócio continue, primeiro torne outra pessoa administradora em Equipe, pela web.» |
| Only administrator, with boletas or facturas | «También se borrarán tus boletas y facturas, y la SUNAT puede pedírtelas. Para guardarlas, entra a Yoyos desde la web, abre cada pedido en Ventas y toca Imprimir comprobante; el XML está en Más acciones.» | «Suas boletas e facturas também serão apagadas, e a SUNAT pode solicitá-las. Para guardá-las, entre no Yoyos pela web, abra cada pedido em Vendas e toque em Imprimir comprovante; o XML está em Mais ações.» |
| Only administrator, with boletas or facturas «Enviando a SUNAT» or «Sin confirmar» | «2 boletas o facturas todavía no están confirmadas. Si eliminas el negocio ahora, Yoyos dejará de enviarlas. Si son recientes, puedes esperar y volver más tarde. Si siguen igual, escríbenos.» | «2 boletas ou facturas ainda não estão confirmadas. Se você excluir o negócio agora, o Yoyos deixará de enviá-las. Se forem recentes, você pode esperar e voltar mais tarde. Se continuarem assim, fale conosco.» |
| App, person with active access, with sales or messages of the phone not yet sent | «Este teléfono tiene ventas o mensajes sin enviar a Yoyos. Conéctate a internet y espera a que se envíen, o se perderán.» | «Este telefone tem vendas ou mensagens não enviadas ao Yoyos. Conecte-se à internet e espere o envio, ou elas serão perdidas.» |
| App, person with deactivated access, with unsent sales on the phone | «Este teléfono tiene ventas que no llegaron a Yoyos y no se enviarán solas. Muéstraselas antes a quien administra la tienda, o se perderán.» | «Este telefone tem vendas que não chegaram ao Yoyos e não serão enviadas sozinhas. Mostre-as antes a quem administra a loja, ou elas serão perdidas.» |

The names of menus and buttons in these texts are the ones each language of the interface already uses. The WhatsApp and payment lines speak in conditional, and counts agree in singular and plural. The conditional is because Yoyos does not check which phone carries them, as in the [deactivation dialog](../access.md#team).

Field «Tu contraseña» / «Sua senha» with «¿Olvidaste tu contraseña?» / «Esqueceu sua senha?» under it, and the secondary action **Conservar mi cuenta** / **Manter minha conta**. The destructive button works once there is a password.

States: loading «Cargando tu cuenta…»; load error «No pudimos cargar tu cuenta.» with **Reintentar**; sending «Eliminando…» with both buttons disabled.

**Confirmation (app and web):** for an account, «Tu cuenta fue eliminada.»; for a business, «Kira Store fue eliminada. Terminaremos de borrar sus datos en un máximo de 30 días.». Portuguese: «Sua conta foi excluída.» and «A Kira Store foi excluída. Terminaremos de apagar os dados em até 30 dias.». When WhatsApp did not confirm the unlinking of that phone, it adds the notice the app already shows for that case. One button returns to the start.

**Public deletion page (web):** title «Eliminar tu cuenta de Yoyos» / «Excluir sua conta do Yoyos». Without a session it says:

- who can ask, and that signing in is needed;
- what is deleted in each case: a person's account at once, and a business within 30 days;
- that whoever cannot enter because the store was deleted no longer has an account, and can create another with the same email;
- what is not deleted, from [Information that is kept](#information-that-is-kept): records without the person's name, the copies of SUNAT and the invoicing provider, what is in WhatsApp and TikTok, what other phones saved, and what Yoyos holds as the seller's vendor (sales record and sales conversations), with the email and WhatsApp to ask for that to be deleted.

Main action **Iniciar sesión para continuar** / **Entrar para continuar**. It is linked from the privacy policy and it is the URL given to Play Console. The web panel does not link it: Google does not ask for it, and the policy and the page are public.

**Privacy policy (`/privacidad`):** the current page, extended. See [Privacy policy content](#privacy-policy-content).

## Rules

| Aspect | Behavior |
| --- | --- |
| Who can delete a business | «Dueño» is not a role. It is the only active administrator of the business, whoever created it: Yoyos does not store who did. Example: Rosa and Luis administer Kira Store; if Rosa deletes her account, Kira Store continues with Luis. If Luis then deletes his, the business is deleted |
| Several administrators | None deletes the business while another is active: each deletes only their own account, and the screen says so and how to delete the business. To do it, first the others leave or are deactivated in «Equipo» |
| Seller, warehouse keeper | They delete only their own account, also when they are the last person besides the administrator |
| Deactivated person | Deletes only their own account, also if they were an administrator. A deactivated administrator does not count as active |
| Account without a business | Is deleted whole. Pending invitations to that email belong to the inviting business and expire as usual |
| Unverified email | The person verifies the email first, as for signing in. If the address was mistyped, the way out is the privacy contact |
| Proof | The password is asked when confirming, in the app and on the web. It closes the risk of someone with an unlocked phone deleting a business |
| What decides the case | Yoyos checks it when confirming, not when the screen opened. If it changed, nothing is deleted and the new text is shown |
| Deleting an account | The person's name, email, password, sessions, notices on their devices and AI assistant connections are deleted at once. What they recorded stays, with «Cuenta eliminada» / «Conta excluída» wherever Yoyos shows or prints the name: orders, stock movements, discounts, register shifts open and closed, expenses, and «Atendido por» on a ticket printed again |
| What the store keeps | Orders, payments, totals, stock and the access of the others do not change |
| What stops for the store | Only what ran on that person's phone or account: the WhatsApp linked there, the payment reader there and their AI assistants. The person is warned before confirming. The store receives no notice; the remedy is the usual one: another person links WhatsApp, activates the reader or connects the assistant |
| Two deleted people | Both read «Cuenta eliminada» and cannot be told apart. Accepted limit |
| Deleting a business | At once: the accounts of the whole team are deleted, like a person's account; the public catalog and the checkout links answer as if they did not exist; no notice is sent and nothing more runs for the business. Then its data is deleted, in at most 30 days |
| While the data is being deleted | Nobody can enter or see the business. An open session of the team ends at its next action and shows the sign-in screen. Signing in answers «Correo o contraseña incorrectos.», like any email without an account, so it reveals nothing; the administrator warns the team and the public page explains it |
| Using the email again | From the moment the account is deleted, also while the data of its business is still being deleted. It creates a new account, empty and unrelated to the previous business |
| Boletas and facturas not confirmed | Deleting the business stops sending and checking the ones «Enviando a SUNAT» or «Sin confirmar». The screen says how many there are and suggests waiting for the recent ones and writing to Yoyos about those that stay the same, without promising that they settle; it does not block, because one that never settles would prevent deleting. The ones «Emitida» are already with the provider, which takes them to SUNAT |
| What a business includes | Chats, messages, photos (also the files), what the AI kept of the messages, contacts, buyers, products, stock, orders, payments, read payments, boletas, facturas and notas de venta, register, discounts, branches, settings, invoicing data, TikTok connection, AI assistants, invitations and the accounts of its team |
| Isolation | Only the data of that business is deleted. Shared catalogs (couriers and agencies) and other businesses are never touched |
| Daily use | Payments are still voided and never deleted, people are still deactivated from «Equipo», nobody deactivates themselves, and a closed shift does not change. This deletion is the only exception to those rules and to records keeping the person's name. On merge it is written in [Access](../access.md) and [Cash register](../cash-register.md), and in the repository memory that says people are never deleted |
| Undoing | There is none. The founder does not restore a business either |

The 30 days are an initial value, adjustable. The term leaves room to repeat what fails.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Success | The confirmation and the start screen | — |
| Wrong password | «La contraseña no es correcta.» next to the field; nothing is deleted | Correct it, check the account shown at the top, or recover it with «¿Olvidaste tu contraseña?» |
| Too many attempts | «Demasiados intentos. Espera un momento y vuelve a intentar.» | Wait |
| They became the only administrator, or stopped being it, meanwhile | «Tu equipo cambió. Revisa qué se eliminará.» with the new text; nothing is deleted | Confirm again or keep the account |
| No connection | «Sin conexión. Tu cuenta no se eliminó.», only when the request never left | Retry |
| No answer | «No sabemos si tu cuenta se eliminó.» with **Comprobar**; confirming again stays blocked | **Comprobar**: if the account no longer exists it shows the confirmation; if it does, it returns to the screen |
| They close the app midway | Before confirming, nothing happened. After, the next opening asks them to sign in and the account no longer exists | — |
| Deleting the business's data fails halfway | Nothing: nobody can enter any more | Yoyos repeats it by itself; if it keeps failing, the founder is alerted before the 30 days |
| Clearing the phone fails | «No pudimos borrar los datos de este teléfono. Desinstala la app para quitarlos.» | Uninstall |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Only active administrator | What will be deleted | Delete account and business | Delete the account and leave the business without an administrator |
| Another administrator, seller, warehouse keeper, deactivated person | What will be deleted of theirs | Delete their account | Delete the business or another person's account |
| Rest of the team, once the business is deleted | The sign-in screen; the public page explains what happened | Create another account with the same email | Stop it or recover anything |
| Buyer | A checkout link of a deleted business answers as if it did not exist | Ask for their data through the privacy contact | Delete anything from Yoyos |
| Person without a session | The explanation | Sign in | Learn whether an email has an account |

## Information that is kept

| What | Until when |
| --- | --- |
| Records of a store that a deleted person made | While the store exists, without the person's name or email |
| Diagnostic logs | They hold internal identifiers, never names, phones or messages. Their term is a [point for the founder](#open-items) |
| Database copies | None may outlive the 30 days. Three copies and an old volume of 2026-12-12 are still on the server: see [Open items](#open-items) |
| What Yoyos holds as the seller's vendor: their record in the sales system (Twenty) and the sales conversations by WhatsApp and TikTok | Deleting the account does not touch it: it is not data of the app. Is deleted by asking at the privacy email or WhatsApp. The term of a customer's record is not confirmed, so the policy states none |
| Boletas and facturas already sent | SUNAT and the invoicing provider keep their own copy under their rules. Yoyos deletes its own |
| Messages in WhatsApp, videos in TikTok | They stay in those accounts: Yoyos never deletes there |
| What is on the phone used to ask in the app | Cleared at once: chats, WhatsApp link, read payments, unsent sales and session |
| What is on the team's other phones, or on the phone when it was asked from the web | The app stops receiving at its next contact with Yoyos and asks to sign in. What it had saved stays encrypted and out of view until the app is uninstalled; the policy and the public page say so |

## Privacy policy content

`/privacidad` keeps what it says of the landing and the demo and adds the app. It replaces «El uso de la app de Yoyos tiene sus propias condiciones.», and `/terminos` stops saying that the policy covers only the web. It is written in Spanish for the seller, names Yoyos and its responsible person, and distinguishes two roles: Yoyos answers for the data of whoever has an account, and handles buyers' data on the store's behalf.

What it must declare, checked in the code of 2026-12-28:

| Data | Origin and use | How long |
| --- | --- | --- |
| Name, email, password (stored only in protected form), IP and browser or device of the session | The account; signing in and security | While the account exists; a session lasts 30 days |
| Chats with buyers: text and photos of individual chats, number and username, sent and received | The WhatsApp the seller links; showing the chats and building orders. On linking, up to 30 days back enter the phone, and reach Yoyos only for businesses with that feature on. Groups, audio, documents and statuses are not read | While the business exists |
| What the AI read of each message, with phones partly hidden | Reviewing why an order was built that way | 90 days |
| Buyers: name, phone, document, address, billing data, purchases | What the buyer writes in the checkout, the seller records or WhatsApp reports | While the business exists. An unconfirmed catalog order, 7 days |
| Payments read from the notifications of Yape and of the BCP, Interbank and BBVA apps: amount, sender, code if there is one, time | Only with the reader on; confirming orders. Other notifications are ignored on the phone | 1 hour. When it confirms an order the read sender is deleted at once, and the order keeps amount, wallet, code and time while the business exists. When the name matches and the amount does not, the reported payment keeps them until it is approved or rejected |
| Payment receipts, amounts and methods | Buyer or seller; recording the payment | While the business exists |
| Photos from the camera or the gallery | Only the ones the seller takes or picks for products and the logo | While the business exists |
| Notice identifier of the phone | Sending notices, with permission | Until signing out |
| Bluetooth and local network | Finding the label printer. On Android 11 or earlier Android calls it location; Yoyos neither calculates nor sends the location | Not stored |

The policy says that uploaded photos are served from public addresses that are not listed anywhere, because whoever has the address can open the photo. It also says that Yoyos shows no ads, does not sell data, encrypts it in transit, and does not read the phone's contacts, microphone or location.

| Who receives it | What | Why |
| --- | --- | --- |
| OpenAI | Text and photos of buyers' messages, with recent chat context; of products, the name, photos, category and characteristics, options and variants, prices and whether they are for sale; and of the chat's open order, its products, variants, quantities and prices, and what is still to be defined | Reading orders and recognizing products |
| Cloudflare | Photos | Storing and serving them |
| Expo and Google | Notice identifier and text of the notice, without the buyer's message or phone; requests for app updates | Notices and updates |
| Resend | Email and text of the emails | Verification, password and invitations |
| New Relic | Technical logs with internal identifiers | Diagnosis |
| Factpro and SUNAT | Data of the boleta or factura, with the buyer's | Only when the seller issues one |
| TikTok | The connection the seller authorizes | Reading their list of videos |
| AI assistant the administrator connects | Orders, buyers' names, last 3 digits of the phone, products | Only if they authorize it |
| Contabo, server in the United States | Everything stored by Yoyos except the photo files | Hosting |

It closes with deletion: how to ask, from the app and with the link to the public page; what is deleted; and what is not, with the same list as that page, naming the sales system and the sales conversations and how to ask for their deletion.

The page would show two terms, so it says how they relate: whoever deletes from the app or the web loses access at once and the business's data is gone within 30 days; whoever writes to the privacy contact gets an answer within the 10 business days section 7 already states.

The changed policy moves `consent_text_version` of the demo form, as [Landing](../landing.md#privacy-policy) asks. FAQ 6 of the landing stays hidden: publishing it is another task.

## Play Console material

One document in Spanish, with each text next to the field where it is pasted. It extends what [Payment reader](../payment-reader.md#google-play) has and never promises what the app does not do. The [copy rules](../landing.md#copy-rules) of the landing apply.

| Block | Content |
| --- | --- |
| Listing | Name; the short description that exists (79 characters); full description with the reader's paragraph; category; contact email; policy URL; list of images and which screens to capture |
| Data safety | Answer to each question for the whole app: name, email, user identifiers, phone, address, other personal information (document), purchase history and other financial information, messages in the app, photos, other content, device identifiers. Each with purpose, optional or required, and the deletion URL. «Shared: no» only where the receiver is a provider of Yoyos or the person starts the transfer, with that reason noted |
| WhatsApp in the background | Function, use case «Relay text communication to another device», and impact: if Android defers or interrupts it, the buyer's messages arrive late and the order is not built while the customer waits. The person starts it by linking with the QR, sees its permanent notification and stops it by unlinking or signing out |
| Video script | Under a minute: open WhatsApp in Yoyos, scan the QR, see the link and the permanent notification, leave the app, receive a buyer's message, open the chat, stop it by unlinking. With test data, no real buyer |
| Notification access | The disclosure and answers that exist, checked against the app. If Plin is not proven with real notifications before release, «Plin» leaves the texts, as Payment reader already states |
| App content | Access for reviewers (a test account the founder creates; its password never goes in Git), ads: no, audience: adults, answers for the content rating, financial features, health and government |
| By hand | What only the founder can do, in order |

## Vocabulary

- **Eliminar la cuenta** («Excluir a conta»): the person's account stops existing. Different from **Desactivar**, which only removes access and keeps the person.
- **Eliminar el negocio** («Excluir o negócio»): the account of the only administrator and everything of the business are deleted. The interface never says «cerrar», which next to **Cerrar sesión** reads as reversible.
- **Cuenta eliminada** («Conta excluída»): what a store's records show instead of the name of a deleted person.

## Closed decisions

| Decision | Why |
| --- | --- |
| Deleting a business deletes everything, payments included (founder, 2026-12-28) | It is the only exception to never deleting payments, which stays the same in daily use |
| Only the owner deletes the business; a seller deletes only their own access (founder) | A seller must not affect the orders or the team |
| The payment reader of Yape and Plin stays, with its current disclosure (founder) | It is part of the product and already asks before starting |
| The web request is fulfilled only after proving who asks (founder); signing in is the proof | It needs no manual review or new kind of verification |
| Deletion is a request, not instantaneous (founder) | Google asks for a reasonable time |
| The app has its own screen instead of opening the web page | Google allows the link, but the app can also clear the phone and unlink WhatsApp |
| Deactivating is not presented as deletion | Google excludes it expressly |
| The accounts of a deleted business disappear at once, not at the end of the 30 days | One rule for every account, no intermediate state to explain, and the email is free at once |
| Unconfirmed boletas and facturas warn and do not block | Blocking could last forever; keeping the sending alive needs a business half deleted |

## Acceptance criteria

**Deletion**

1. Kira Store has one administrator, Rosa, and a seller, Luis. Luis deletes his account in the app: he cannot sign in, his 12 orders are still in Kira Store with the same totals and «Cuenta eliminada», also on a ticket printed again and in the shift he left open. Before confirming he read that the store's chats stop if WhatsApp is linked on his phone.
2. A warehouse keeper opens Inicio → Cuenta, deletes their account, and the stock and its movements do not change.
3. Rosa and Marta are active administrators. Rosa reads that Kira Store stays open, how to delete the business instead, and what stops on her phone, her Yape reading and her connected assistant included. She deletes her account and Kira Store continues with Marta.
4. Rosa is the only active administrator and Marta is deactivated. Rosa sees the business's text with **Eliminar cuenta y negocio**.
5. Rosa confirms: at once Luis's open session ends and signing in answers «Correo o contraseña incorrectos.»; he registers with the same email that day, verifies it and gets an empty account without Kira Store. The catalog and an earlier checkout link answer as if they did not exist.
6. When the deletion finishes, nothing of Kira Store is left: no record in any table, no photo file and no account of its team. Every record and file of another business with the same kind of data, and the shared couriers and agencies, are identical to before.
7. Kira Store has issued boletas and one «Enviando a SUNAT». Rosa reads where to download them and that 1 is not confirmed; she can continue, and after it Yoyos sends nothing more for the business. In a business of one person without boletas, neither those lines nor the team's appear. A business with voided payments, issued boletas, closed shifts and connected assistants is also deleted whole.
8. The deletion is interrupted halfway: it resumes without help, ends the same and never touches another business.
9. Rosa opens the screen as one of two administrators and Marta deletes her account meanwhile. Rosa confirms: nothing is deleted and she sees that it will now delete the business.
10. Two last administrators confirm at the same time: one account is deleted and the other person sees «Tu equipo cambió. Revisa qué se eliminará.».
11. With a wrong password nothing is deleted and the message is next to the field.
12. The connection drops after confirming: the app does not say it was deleted, **Comprobar** finds out, and nothing is deleted twice.
13. A person without a business and one with deactivated access delete their account from the app and from the web. The deactivated one, with an unsent sale on the phone, reads that it will not be sent by itself and to show it to the administrator.
14. Someone without the app opens the public page without a session, reads what is deleted and the term, signs in and deletes their account without installing anything. An administrator can also delete the business there. The page names what is not deleted, the sales system and sales conversations included, and how to ask for it.
15. Without signing in, nobody can start a deletion or learn whether an email has an account.
16. After deleting from the app, that phone has no chats, read payments or unsent sales, and WhatsApp is not linked to it.
17. In Portuguese, every text of the flow is in Portuguese, on app and web.

**Policy**

18. `/privacidad` opens without a session, declares every row of the two tables above and links the deletion page. Each statement matches the code of the delivered version.
19. An administrator, a seller, a warehouse keeper and someone without an account open the policy from the app.

**Permissions**

20. The final release app does not ask for display over other apps (`SYSTEM_ALERT_WINDOW`) or microphone (`RECORD_AUDIO`).
21. Starting with the phone (`RECEIVE_BOOT_COMPLETED`), biometrics and fingerprint, and the launcher badge permissions come from libraries. Each leaves if notices, the saved session and printing still work without it; otherwise it stays with its reason.
22. Building the release app checks its merged manifest, not the source, without anybody running a check: the build fails, naming it, if a permission outside the approved list appears. The pull request lists each remaining permission with its reason.
23. Taking and choosing product photos, notices with the app closed, WhatsApp in the background, the payment reader and Bluetooth printing work as before.
24. The app does not hand its chats and session to Android's automatic backup. The last release build has it allowed.

**16 KB**

25. Every native library of `arm64-v8a` and `x86_64` in the final app supports 16 KB pages, and building the release app fails, naming the library, if one does not.
26. On an emulator or phone that reports 16,384-byte pages, the app opens, links WhatsApp and receives a message. If it could not be tested, the pull request says so.

**Material**

27. The founder can fill in every section of Play Console by copying from one document. Names and descriptions are within Google's limits, and no answer contradicts the policy or the code.
28. The pull request says what is left to do by hand and carries the legal point below.

## Questions decided by the review gate

Answered in the product gate, approved in its second round on 2026-12-28, for the founder to confirm in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Who can delete a business with several administrators? | Only the last active administrator; the others delete only their own account | Product reviewer | It fits «Solo el dueño» with what Yoyos stores: nobody erases the others' work and there is no new role | Any administrator: someone who is not the owner could delete everything. Whoever created it: Yoyos does not store it, and it fails when that person has left |
| What happens to the team's accounts? | They are deleted too, with the warning before confirming | Product reviewer | One account belongs to one business, and it matches «se borra todo» | Leaving them without a business: Yoyos would keep names and emails of a deleted business |
| What does the store see of a person who deleted their account? | «Cuenta eliminada» | Product reviewer | Orders, amounts and stock do not change, and it is the simplest to declare to Google | Keeping the name: it would have to be justified in the policy and the form |

**Decided unless objected**

- A business's data is deleted within 30 days at most. The accounts, of one person or of the whole team, are deleted at once and their emails can be used again from then.
- There is no way to undo it and no grace period.
- The password is asked when confirming, in the app and on the web.
- «Cuenta» is opened from Configuración by administrators and from Inicio by sellers and warehouse keepers, who have no Configuración. The web panel links neither the page nor the policy.
- The web request is made by signing in on the public page; there is no form for people without a session. Whoever cannot sign in writes to the privacy contact.
- Boletas and facturas are downloaded one by one from the web, and the screen says where. Neither having them nor having unconfirmed ones blocks the deletion; the unconfirmed ones stop being sent.
- The team is not emailed: the screen asks the administrator to warn them, and the public page explains why they cannot enter.
- The team's other phones stop receiving, but what they had saved is removed by uninstalling the app.
- The sales system and the sales conversations are not deleted with the account; they are deleted by asking.
- The policy and the Play listing are only in Spanish; the deletion screens and page, also in Portuguese.

## Open items

**Legal points for the final pull request (not decided here)**

- **Boletas and facturas.** The founder's decision stands: everything is deleted, including the issued ones and their signed XML, which Yoyos keeps today as a fiscal record. In Peru, taxpayers must keep their tax documents for five years or until the tax expires, whichever is longer (Código Tributario, art. 87; SUNAT, [Informe 023-2019](https://www.sunat.gob.pe/legislacion/oficios/2019/informe-oficios/i023-2019-7T0000.pdf), found by search on 2026-12-28 and not read in full). It appears to bind the business that issued them and not Yoyos, but no lawyer or accountant has confirmed it. If Yoyos had to keep something, Google allows it when the policy says so. A business with many documents has no quick way to download them.
- **Term.** `/privacidad` states 10 business days to answer a cancellation request. Whether deleting within 30 days respects that term is for a lawyer to confirm; if not, the 30 days are lowered.

**By hand before publishing the policy**

- Delete from the server the three database copies in `/root/yoyos-backups` and the volume of the old database, left from the 2026-12-12 move. They hold business data, and while they exist the 30-day promise is false. This task does not delete them.

**Facts nobody could confirm (for the founder)**

- Whether the Coolify panel has a database backup configured, and how long it keeps it. None was found on the server, but the panel could not be checked. If one lasts more than 30 days, the backup or the term changes.
- How long New Relic keeps the logs, and whether it and the notices are on in production.
- How long OpenAI keeps what it receives with storage off, on its own page.
- What Factpro keeps of a deleted business, and that it takes to SUNAT by itself what it already accepted.
- How long the sales record of someone who did become a customer is kept. `/privacidad` sends it to «las condiciones del servicio», and `/terminos` states no term. Recommended: the same 12 months from the last contact.

The policy states none of these until it is confirmed.

**Deferred with real risk:** Google may reject the background use of WhatsApp or the notification access. The material reduces the risk but does not remove it, and the only way to know is to submit the app.
