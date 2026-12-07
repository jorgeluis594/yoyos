# Automatic confirmation of Yape and Plin payments: product definition

**Status:** definition ready to implement. Today a buyer reports a payment from the checkout with a mandatory receipt and no amount, and the seller approves it by eye (typing amount and method) or rejects it ([orders](../orders.md#payments), [checkout](../checkout.md#payment)). This draft adds a payment reader on the seller's Android phone. When a report matches exactly one payment the phone read, the payment is confirmed automatically. Todoist task 6j7hjcVhG5vh2H6V, 07/12/2026. The technical design lives in `docs/drafts/confirmacion-automatica-de-pagos-yape-pl-technical.md`.

## Problem and situation

At 9 pm a seller has four orders waiting with «Pago por revisar». For each one the seller opens the receipt, switches to Yape, scrolls to find S/ 25.00 from «Lucía Quispe», goes back to Yoyos and types S/ 25.00 to approve. Meanwhile the buyers ask in the chat whether their payment arrived. When two orders are S/ 25.00, the seller has to compare names and times from memory. A well-edited fake screenshot passes, because nobody checks it against the wallet. Yape and Plin have no public API for received payments. But every received payment already arrives on the seller's phone as a notification from Yape or from their bank's app, with the amount, the sender's name and, for Yape, a security code.

## Goal

A buyer reports a payment, and the seller's phone has read exactly one matching Yape or Plin payment. In that case the order is confirmed in seconds, without the seller touching it. When the match is not unique, the seller sees the payments the phone read for that amount and picks the right one with one tap.

Hypothesis: more buyer reports end up confirmed without the seller typing anything, and the time from report to confirmation drops from minutes or hours to seconds. It would show in two numbers: the share of confirmed payments whose actor is automatic, and the delay between report and confirmation.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller turning the reader on in their own phone | Understand what is read and why, give access once, know Yoyos is receiving the payments | Android app: Settings → «Confirmación automática de pagos», Home indicator |
| Seller checking orders | See which payments were confirmed automatically, and undo a wrong one | Web order «Pagos» card, mobile order detail |
| Seller reviewing an ambiguous report | See which payments arrived for that amount and pick the right one | Web «Pagos» card and «Comprobante de pago» dialog, mobile review sheet |
| Buyer who paid by Yape or Plin from the checkout link | Report the payment as today | Checkout, unchanged |
| Seller on iPhone or web only | Keep validating payments by hand | Unchanged; the feature is not offered |

## First-version scope

- **The reader.** It runs on the seller's Android phone. It reads only notifications from the Yape app and from the Plin-receiving apps of BCP, Interbank and BBVA. Every other notification is ignored on the phone and never leaves it.
- **What it keeps from a payment notification.** The provider (Yape or Plin), the amount, the sender's name, the code when there is one, and the time of the notification. The phone sends this to Yoyos under the seller's session, for the company of that session.
- **Matching.** It runs when a report arrives and also when a read payment arrives. A unique match confirms automatically. With two or more candidates, the seller gets hints and a one-tap **Es este pago**. With no candidate, nothing changes.
- **What the seller sees** on a payment confirmed automatically or with **Es este pago**, on web and on mobile.
- **On Android:** the activation journey, the permanent indicator (which reports delivery to Yoyos, not only reading), the battery warning, and turning the reader off.
- **Play texts.** The Play listing texts, the in-app disclosure and the Data safety answers, as text to paste (section [Play listing and Data safety](#play-listing-and-data-safety)). Submitting them to the store is not part of the task.
- **Who gets it.** Only companies whose country is Peru, because Yape and Plin are Peruvian wallets.
- **The buyer flow does not change at all.** The checkout keeps the same fields and the same texts.
- **Languages.** New interface strings go into the existing es and pt-BR catalogs of web and mobile; nothing is hardcoded. Relative times («hace 12 min»), dates and times («hoy 10:42»), plurals and amounts («S/ 25.00») use the formatters already in use, never string concatenation. The Play texts are Spanish only.

Meeting points left defined:
- **QR validation task** («Mover la validación del QR de la billetera a un evento procesado por el worker»). It touches payment settings and this one touches payment reports, so neither depends on the other.
- **OCR of the buyer's receipt (phase 2).** It would only add a way to turn an ambiguous match into a unique one, by checking the code. The hints stay.
- **Server-side reader health.** It would only add a warning for the seller. The indicator defined here stays.

## Out of this version

| Item | Trigger |
| --- | --- |
| OCR of the buyer's receipt to break ambiguous matches and to check the code | Phase 2, when ambiguous matches or the accepted risk below show up in real use |
| Bank transfers | They stay manual. A reader for bank notifications would be a new task |
| Other wallets (BIM, Lemon, Luqea), and Plin through Scotiabank or other banks | A real notification text from that app, to build its fixture |
| A time window per store (the 1 hour is fixed) | Sellers asking for a longer window |
| Server-side detection of a broken reader (the wallet changed its text) | **Real risk:** if Yape changes its text, payments stop matching without any error and every report falls back to manual review. In this version the phone's «Último pago recibido por Yoyos hace X» is the only signal. The founder decides whether a task is created |
| iPhone | iOS does not let an app read other apps' notifications. No trigger |
| A push notice «Pago confirmado» to the seller | Sellers asking to learn about automatic confirmations without opening the order |
| A notice to the seller when a report has no matching payment | Evidence that sellers want it. Until then the report just stays pending, as today |
| Re-evaluating an ambiguous match when it later becomes unique | Sellers finding the hints too slow. Until then the hint stays and the seller decides |
| Real notification fixtures | **Real risk:** the parser is built on provisional texts. Before release, the founder sends the text of a real S/ 1 Yape notification (and a Plin one if possible) and the fixtures are recorded again. This does not block construction |

**Accepted risk: an unclaimed payment of the same amount plus a fake receipt.** Any read payment that nobody uses stays a candidate for 1 hour. The usual sources are:
- a payment the seller recorded by hand («Agregar Yape»), because the order was paid in the chat;
- a buyer who paid but never reported;
- a personal Yape received on a seller's phone;
- an honest buyer whose payment arrived but who has not reported yet.

A fake S/ 25.00 receipt reported inside that hour, for an order of S/ 25.00, is confirmed automatically. In the last case the seller notices later, because the honest report finds no payment. In the other three cases nothing warns the seller, and the order can ship. This follows from the closed matching rule (amount and time window, no code). It is accepted for v1: a wrong confirmation is undone by voiding. The meeting points that would close it are the phase 2 OCR (checking the code on the receipt) and the reader-health item. The founder should see this risk.

## Flow

### Turning the reader on (Android)

1. Settings shows the row «Confirmación automática de pagos», with «Confirma solo los pagos de Yape y Plin que llegan a este teléfono.».
2. The row opens the reader screen in its «not active» presentation. The explanation, the prominent disclosure and the non-affiliation notice all come before the buttons; see [Screens](#screens). The main action is **Activar lector** and the secondary one is **Ahora no**.
3. If Android already gives Yoyos notification access (for example, the seller turned the reader off earlier but left the access on), **Activar lector** turns the reader on directly. Otherwise it opens Android's «Acceso a notificaciones». The screen first explains: «Busca Yoyos en la lista y activa el acceso.». If that system screen cannot open on this phone, Yoyos opens its own app page in Android's settings instead, with «Entra a Notificaciones y activa el acceso a notificaciones de Yoyos.».
4. When the seller comes back to Yoyos, the screen shows «Revisando el acceso…» for a moment, then:
   - **Access granted:** «Lector activo», with «Aún no llega ningún pago a Yoyos desde este teléfono.» and the suggested test «Para probarlo, pide que te yapeen S/ 1. Cuando Yoyos lo reciba, verás aquí la hora.».
   - **Access not granted:** the screen stays «not active», with «No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.» and **Activar lector** again.
5. If Android battery optimization applies to Yoyos, the active screen also shows the battery warning, with **Permitir en segundo plano**.
6. From then on, the Home tab shows the reader indicator.

### A buyer reports a payment, or a read payment arrives

Matching runs on two moments: when a report is created, and when a read payment reaches Yoyos. The same rules apply both ways, so the result does not depend on which came first.

1. The buyer pays S/ 25.00 by Yape and uploads the receipt, as today.
2. Yoyos looks for possible pairs:
   - **The payments it can use:** payments read on the company's phones, received in the last hour, for exactly S/ 25.00, received after the order was created, and not used by another payment.
   - **The reports it can confirm:** orders of the company with a pending report.
3. **Exactly one pair.** The report has exactly one candidate, and that payment is a candidate for no other pending report. The report becomes a confirmed payment:
   - amount S/ 25.00, method digital wallet, provider Yape;
   - actor «automático», with the code as reference;
   - stock deduction and every other consequence of an approval happen as when the seller approves;
   - the read payment is used up and deleted.
4. **No candidate.** The report stays «Pago reportado, pendiente de revisión», exactly as today.
5. **Two or more candidates** (two Yapes of S/ 25.00, or one Yape and two pending reports of S/ 25.00). Nothing is confirmed, and the seller sees the candidates under each report involved.

When a pending report already has hints, nothing re-evaluates it later, even if its match becomes unique (for example, the seller rejects the other report). The hint stays and the seller decides.

### The seller picks a candidate

1. Under the pending report the seller sees «Pagos recibidos por S/ 25.00» and one line per candidate, each with **Es este pago**.
2. Tapping it confirms the report, with that payment's amount, provider and code. The actor is the seller, so the row reads «Pago confirmado» with «Cód. 482». The read payment is used up.
3. The card says «Pago confirmado. El pedido está pagado.», or «Pago registrado. El pedido queda esperando stock.» when stock is short (the same text as any recorded payment). On mobile the sheet closes and that line shows in the «Pagos» card, the same way as after any recorded payment.
4. The other report that shared this candidate no longer lists it the next time it loads. If it has no candidates left, its block disappears and it is reviewed by hand, as today. It is not confirmed automatically.
5. **Aprobar** and **Rechazar** stay next to the candidates, exactly as today: the receipt may be for a bank transfer, or for a payment the phone did not read. **Aprobar** does not use up any read payment.

### The seller looks at an automatically confirmed payment

1. The order shows «Pagado». The payment row shows the amount, «Yape», «Confirmado automáticamente», the payment time and «Cód. 482» when there is a code, plus «Ver captura» with the buyer's receipt.
2. If it is wrong, **Anular pago** works as for any confirmed payment. The seller then approves, rejects or records the right payment by hand.

### Turning the reader off

1. In the reader screen, **Desactivar lector** asks first, with the native confirmation: «¿Desactivar el lector de pagos?», «Yoyos dejará de leer tus pagos de Yape y Plin en este teléfono.». The buttons are **Desactivar lector** and **Mantener activo**.
2. Once confirmed, the phone stops reading and sending right away. Payments that were waiting to be sent are discarded. The Home indicator disappears and the screen returns to «not active», with an optional line: «Si quieres, quita también el acceso de Yoyos en Android.» and **Abrir acceso a notificaciones**.
3. Signing out of Yoyos also stops sending: notifications read without a session are ignored, and payments waiting to be sent are discarded.
4. A session that ends on its own (it expired, and the app asks to sign in again) is not a sign-out. The reader stays on for that account and keeps the payments it reads (at most 1 hour old). When the same account signs in again, they are sent and the reader continues. If another account signs in on that phone, the queue is discarded and the reader starts off for that account.

## Screens

The new texts below are the Spanish (es) versions; each one also gets its pt-BR version in the same catalogs.

**Settings (Android).** A new row «Confirmación automática de pagos», with the description «Confirma solo los pagos de Yape y Plin que llegan a este teléfono.». It is not shown on iPhone, and not shown for companies outside Peru.

**Reader screen (Android), common layout.**
- The content scrolls.
- **Activar lector** and **Ahora no** come after the disclosure and the non-affiliation notice, so on a small phone the seller scrolls past both before reaching the buttons. The buttons are not fixed over the text.
- Every block is plain text, with no bullets.
- Any action that opens an Android screen falls back to Yoyos' own app page in Android's settings when that screen cannot open, so a button never does nothing.

**Reader screen, not active** (never turned on, or turned off by the seller).
- Title «Confirmación automática de pagos».
- Explanation: «Cuando un comprador reporta su pago, Yoyos lo compara con los Yape y Plin que llegaron a este teléfono. Si encuentra uno solo con el mismo monto, confirma el pedido por ti.».
- Prominent disclosure, as its own block: «Para hacerlo, Yoyos lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin. De cada pago toma el monto, el nombre de quien pagó, el código y la hora, y los envía a Yoyos solo para confirmar tus pedidos. Se borran en 1 hora o al confirmar el pago. Las demás notificaciones se ignoran y no salen de tu teléfono.».
- Non-affiliation notice: «Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA. Nunca te pediremos tus claves.».
- **Activar lector** is the main action. **Ahora no** goes back to Settings and changes nothing.
- After a failed activation: «No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.».
- After a deliberate turn-off: «Si quieres, quita también el acceso de Yoyos en Android.», with **Abrir acceso a notificaciones**.

**Reader screen, checking.** «Revisando el acceso…», shown for a moment when coming back from Android's settings.

**Reader screen, active.**
- Status «Lector activo», with «Último pago recibido por Yoyos hace 12 min · Yape». The time counts only from when Yoyos confirmed it received the payment, never from the moment the phone read it. Before the first payment arrives, the status reads «Aún no llega ningún pago a Yoyos desde este teléfono.», followed by the suggested S/ 1 test.
- **Payments not sent.** When read payments have not reached Yoyos, a notice replaces the healthy status. Its text names the cause:
  - no connection: «1 pago leído aún no llega a Yoyos. Se enviará cuando vuelva la conexión.» (plural: «3 pagos leídos…»);
  - Yoyos refused the send or the send failed: «Yoyos no pudo recibir 1 pago leído.», with **Reintentar**.
  When both causes apply, the refusal text wins, because it needs the seller's action. A payment read more than 1 hour ago is dropped from the count, because it can no longer match. An ended session shows no notice here: the app asks to sign in, as today, and the reader resumes after signing in (see [Flow](#turning-the-reader-off)).
- **Battery warning**, when Android battery optimization applies to Yoyos: «Para que el lector no se detenga, permite que Yoyos funcione en segundo plano.». On Xiaomi, Redmi and POCO phones it adds «En tu Xiaomi, activa también el inicio automático de Yoyos.». **Permitir en segundo plano** opens the system battery setting. The warning disappears once Yoyos is allowed.
- The disclosure and the non-affiliation notice stay readable under «Qué lee Yoyos».
- **Desactivar lector** is a secondary action.

**Reader screen, stopped.** The reader is on, but Android removed the access or the seller revoked it from Android: «El lector está detenido. Yoyos no tiene acceso a las notificaciones de este teléfono.», with **Activar lector**.

**Home indicator (Android).**
- It shows only while the reader is on, meaning it was turned on and not turned off from Yoyos. It is a row with a touch target of at least 48 dp, and screen readers announce its status as text, never by color alone.
- The texts:
  - healthy: «Lector de pagos activo · último pago hace 12 min» (or «· sin pagos aún»);
  - payments not sent: «Lector de pagos: pagos sin enviar»;
  - stopped: «Lector de pagos detenido», in the warning style.
- Tapping it opens the reader screen. After a deliberate turn-off it is hidden, not shown as a warning.

**Web «Pagos» card and mobile payments, confirmed automatically.**
- A «Pago confirmado» row with the amount and the provider, as today, plus «Confirmado automáticamente · Cód. 482» and the payment time («hoy 10:42»).
- Without a code (some Plin payments), the row says only «Confirmado automáticamente».
- «Ver captura» and **Anular pago** work as for any confirmed payment.
- The code is shown complete, never truncated. Screen readers read «Cód.» as «código».

**Web «Pagos» card, «Comprobante de pago» dialog and mobile review sheet, ambiguous report.**
- **Heading and lines.** Under the pending report: «Pagos recibidos por S/ 25.00», then one line per candidate, for example «Yape · Lucía Quispe · Cód. 482 · 10:42» (without the code when there is none). Each line has **Es este pago**.
- **Screen readers.** Each line reads as labeled parts («Yape, de Lucía Quispe, código 482, recibido a las 10:42»). Its button's accessible name includes the sender and the time, so two lines never share a name.
- **Loading:** «Buscando pagos recibidos…».
- **Load error:** «No se pudieron cargar los pagos recibidos.», with **Reintentar**.
- **No candidates:** the block does not show at all.
- **The report stays decidable by hand.** In every state of the block, **Aprobar** and **Rechazar** work.
- **After expiry or use.** When the candidates expire (after 1 hour) or are used, the block disappears on the next load.
- **Outcomes of Es este pago:**
  - **Confirmed:** «Pago confirmado. El pedido está pagado.» (with short stock, «Pago registrado. El pedido queda esperando stock.», as for any recorded payment).
  - **Payment no longer available** (used by another order, or older than 1 hour): «Este pago ya no está disponible: se usó en otro pedido o pasó más de 1 hora.». The block reloads. The report stays pending, with its remaining candidates or by hand.
  - **Report already decided** (automatically, or from another tab or device): «Este pago ya fue revisado.», then the order reloads, as today.
  - **Order cancelled, or the balance changed:** the same messages as **Aprobar** today.
  - **Not sent:** «No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.». The candidates stay as they were.
  - **No answer:** «No sabemos si se confirmó. Actualizando el pedido…». The order reloads, and the result shown is whatever the order now says. While that is unresolved, every **Es este pago**, **Aprobar** and **Rechazar** of that report stays disabled. If that reload fails, the order shows its existing load error with **Reintentar**, and the actions stay disabled until the order loads. Pressing **Es este pago** again on the same report and payment never confirms twice.

## Rules

| Aspect | Behavior |
| --- | --- |
| What the phone reads | Only notifications from Yape and from the Plin-receiving apps of BCP, Interbank and BBVA that announce a received payment. Every other notification, including notifications from those same apps that are not a received payment, is ignored on the phone and never sent. |
| Whose payment it is | The company of the Yoyos session open on the phone when the notification is read. After a sign-out, or with the reader turned off, the notification is ignored. A session that ended on its own keeps the reader on for that account: payments are kept (at most 1 hour) and sent when the same account signs in again. |
| Several phones | Any number of a company's phones can have the reader on, and all their payments go to the same company. The same payment read on two phones counts as two candidates, so it goes to the seller. This is rare, because a wallet account lives on one phone. |
| Phone without connection | The phone keeps the read payments and sends them when the connection returns. A payment read more than 1 hour ago is discarded instead of sent. |
| What is shown as working | The phone says Yoyos is receiving only once Yoyos confirmed it received a payment. A payment that was read but not sent is never shown as received. |
| Who is trusted | A read payment counts as evidence because it came from the seller's own phone, never from the buyer. The buyer never types a code; the code is only a reference. |
| Candidate | A read payment that meets all of these: same company; not used; received in the last hour; its time is after the order was created; its amount equals the order total to the cent (S/ 25.00 matches S/ 25.00, not S/ 25.10). «±centavos» in the closed decision is read as «compared to the cent», not as a tolerance. |
| Which orders can match | Orders that are not cancelled, have a pending report and have no confirmed payment yet (so the pending balance equals the total). Unpaid orders without a report never count. An order with a partial payment is never confirmed automatically. |
| When matching runs | When a report is created, and when a read payment reaches Yoyos. Never again afterwards: an ambiguous report is not re-evaluated. |
| Unique match | The report has exactly one candidate, and that payment is a candidate for no other pending report. Only then is it confirmed automatically. An ambiguous match is never confirmed automatically. |
| Zero matches | The report stays pending and the seller reviews it as today. No new message. |
| Two or more | Nothing is confirmed. The seller sees the candidates (provider, sender's name, code, time) and can pick one with **Es este pago**. |
| Automatic confirmation | It has the same effects as an approval: the amount is the total, the method is digital wallet with provider Yape or Plin, and stock deduction and completion follow. The buyer's receipt stays attached as evidence. |
| Es este pago | It confirms the report with that payment's amount, provider and code, with the seller as actor, and uses up the payment. It follows the balance limit, the cancelled-order rule and the repeated-decision rules of an approval. |
| Aprobar | Unchanged. It never uses up a read payment. |
| Manual decision wins | If the seller approves or rejects a report before the matching runs (or while it runs), the matching finds the report already decided and does nothing. Only one confirmation is ever recorded. |
| Correcting | A wrong confirmation, automatic or picked, is voided by the seller like any confirmed payment; voiding is always done by a person. The read payment is not restored. |
| Codes | Yape brings a security code; Plin does not always. Matching never depends on the code. |
| Time window | 1 hour, fixed for every store. A read payment is deleted after 1 hour, or as soon as it is used. |
| Logs | Names, amounts and codes of read payments never appear in logs. |
| Countries and platforms | Android, and companies in Peru only. Sellers on iPhone or web only keep the manual review, unchanged. |

## States

The payment states do not change: `reported`, `confirmed`, `rejected` and `voided`, with the same transitions ([orders](../orders.md#payments)). A confirmation now also records who confirmed it:
- a person, as today, with the reference of the read payment when it came from **Es este pago**;
- «automático», with the reference of the read payment.

The automatic `reported → confirmed` happens only from `reported`, and only once; repeating it changes nothing. Payments confirmed before this feature keep a person as actor.

A read payment has a short life, not a state the user sees. It is available for up to 1 hour, then it is either used or deleted. Nobody sees a list of read payments, except as candidates under a report.

The reader on a phone is shown as one of:
- not active (never turned on, or turned off by the seller);
- active, healthy;
- active, with payments not sent;
- stopped (on in Yoyos, but without Android access).

These are presentations of the phone: of its access, of the seller's on or off choice, and of its sending. They are not states of the account.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Automatic confirmation succeeds | On the next load, the order shows «Pagado» and the row «Confirmado automáticamente» | Void it if it is wrong |
| Automatic matching fails or runs late (for example, the worker is down) | The report stays «Pago reportado, pendiente de revisión» | Approve or reject by hand; that decision wins |
| The order was cancelled, was already paid, or the seller decided the report first | Nothing automatic happens; the seller's decision stands | — |
| The seller approves by hand while the automatic confirmation runs | Only one confirmation is recorded. If the automatic one won, the dialog or sheet shows «Este pago ya fue revisado.», closes, and the reloaded row reads «Confirmado automáticamente» | — |
| **Es este pago** outcomes | As listed in [Screens](#screens): confirmed, no longer available, already decided, not sent, or no answer (verified by reloading, never repeated automatically) | Pick another candidate, or decide by hand |
| The candidates fail to load | «No se pudieron cargar los pagos recibidos.» | **Reintentar**, or **Aprobar** or **Rechazar** |
| The phone cannot send a read payment (no connection) | «… aún no llega a Yoyos. Se enviará cuando vuelva la conexión.» | Nothing; it is sent if still within 1 hour |
| The phone sent a payment but got no answer | The payment is sent again. The same notification is never counted twice | — |
| The session ended on its own | The app asks to sign in, as today | Sign in with the same account; the kept payments (at most 1 hour old) are sent |
| Yoyos refused the send | «Yoyos no pudo recibir…» | **Reintentar** |
| Android removes the access, or the seller revokes it from Android | Home and the reader screen show «Lector de pagos detenido» | **Activar lector** |
| Android battery saving pauses the reader | The battery warning stays until Yoyos is allowed; «último pago hace X» keeps growing | **Permitir en segundo plano** |
| An Android settings screen cannot open | Yoyos' own app page in Android's settings opens instead, with the guide text | Follow the guide |
| The wallet changes its notification text | Payments stop matching and stay manual, and «Último pago recibido por Yoyos» stops updating | The founder updates the reader; the seller keeps approving by hand |
| The payment notification reaches Yoyos after the buyer reported | Matching runs again when it arrives; the same rules apply | — |

## Who sees and does what

Yoyos has no roles: every user of a company is a seller of that company.

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller on Android | The status of their own phone's reader, the last time Yoyos received a payment from it, and their company's automatic confirmations and candidates | Turn the reader on and off on their own phone; **Es este pago**; void, approve and reject | See read payments of another company; see a list of read payments outside a report |
| Seller on iPhone or web | Their company's automatic confirmations and candidates | **Es este pago**; void, approve and reject | Turn on a reader |
| Buyer | Their order's payment, as today (shown as confirmed once it is confirmed) | Report a payment with a receipt | See the code or the sender's name, or know that the confirmation was automatic |

Each protection and the risk it closes:
- Payments are tied to the session's company, so one company's payments never confirm another company's orders.
- Only Yape and Plin apps are read, so no other private notification leaves the phone.
- The buyer never types the code, so knowing a code confirms nothing.
- Ambiguous matches are never confirmed automatically.

The remaining exposure is the accepted risk described under [Out of this version](#out-of-this-version).

## Information that is kept

- **In the confirmed payment, fixed:** the method, the provider, the amount, the payment time, the code (when there is one), and the actor. The sender's name is not kept in the order.
- **Read payments:** deleted after 1 hour or when used. They are never kept longer and never logged.
- **On the phone:** whether the reader is on, the time of the last payment Yoyos received, and the read payments waiting to be sent (at most 1 hour old). All of it belongs to the account, and it is cleared on sign-out or when the reader is turned off. A session that ends on its own does not clear it; another account signing in on the phone does.
- **Existing payments and orders** do not change. There are no businesses in production yet, so no transition is needed.

## Vocabulary

- **lector de pagos:** the part of the Android app that reads Yape and Plin notifications. UI: «Lector de pagos»; the screen is «Confirmación automática de pagos».
- **pago leído:** a payment the reader read from a notification, alive for up to 1 hour. UI: «Pagos recibidos por S/ 25.00», under a report.
- **confirmación automática:** a report confirmed by Yoyos on a unique match. UI: «Confirmado automáticamente».
- **candidato:** a read payment that could belong to a report. It is shown only when there are two or more.

## Closed decisions

| Decision | Why |
| --- | --- |
| The buyer always uploads the receipt and never types a code. Their flow stays identical | No new friction for the buyer |
| Read payments live 1 hour, fixed, and used ones are deleted at once. The order keeps the method, provider, amount, time and code | Minimum data kept; it matches the Data safety declaration |
| Confirm automatically only on a unique match: the amount equals the total, the payment is after the order was created, and it is inside the window. With 0 matches the review stays manual; with 2 or more the seller gets hints | An ambiguous confirmation would move money to the wrong order |
| The code is a search key, not proof. Only a payment read on the seller's phone confirms | The buyer controls the receipt, not the seller's phone |
| No names, amounts or codes of read payments in logs | Privacy |
| Matching does not depend on the code; Plin falls back to amount and time | Plin does not always bring a code |
| The reader is built on provisional texts, and re-recorded with real notifications before release | No real notification is available yet |
| Only Yape and Plin apps are read. There is a prominent disclosure and a non-affiliation notice, distribution is only through Play, and Data safety declares 1-hour retention | Play policy for notification access |
| Voiding stays human, and the receipt stays as evidence | The seller remains the authority over money |

## Play listing and Data safety

Text for the founder to paste into the Play Console. Submitting it is not part of this task.

**Short description (80 characters at most):** «Vende por WhatsApp e Instagram y confirma tus pagos de Yape y Plin al instante.»

**Full description, paragraph to add:** «Confirmación automática de pagos: activa el lector de pagos y Yoyos compara los Yape y Plin que llegan a tu teléfono con los pagos que reportan tus clientes. Si hay un solo pago con el mismo monto, el pedido se confirma solo; si hay dudas, te muestra los pagos recibidos para que elijas. Yoyos solo lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin, las usa únicamente para confirmar tus pedidos y las borra en 1 hora. Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA y nunca te pedirá tus claves.»

**Screenshots:** the reader screen while active, and an order with «Confirmado automáticamente».

**In-app prominent disclosure:** the text of the reader screen above. It is shown before Android's notification access opens.

**Data safety answers:**

| Question | Answer |
| --- | --- |
| Data collected | Personal info → Name (the sender of the payment); Financial info → Other financial info (amount, code and time of a received payment) |
| Shared with third parties | No |
| Processed ephemerally | No (kept up to 1 hour) |
| Required or optional | Optional: only when the seller turns on the reader |
| Purpose | App functionality (confirming the seller's order payments) and fraud prevention |
| Encrypted in transit | Yes |
| Deletion | Deleted automatically within 1 hour. The seller can stop the collection by turning the reader off |

Assumption: notification access has no Play permission declaration form of its own, so the review relies on the listing, the disclosure and Data safety. This is checked when the submission is prepared.

## Acceptance criteria

1. **Usual automatic confirmation.** Lucía pays S/ 25.00 by Yape for Order #1001 (total S/ 25.00, created at 10:30). At 10:42 the seller's phone reads «Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482». At 10:43 Lucía reports, and nothing else of S/ 25.00 is pending. Within seconds the order shows «Pagado» and the payment shows «Confirmado automáticamente · Cód. 482», S/ 25.00, Yape. The read payment no longer exists. The buyer's checkout looks exactly as when a seller approves.
2. **Payment read after the report.** Same as criterion 1, but Lucía reports at 10:42 and the phone's payment reaches Yoyos at 10:44. The order is confirmed automatically when the payment arrives.
3. **Payment older than 1 hour.** Same order, but the payment was read at 9:20. It no longer exists, and the report stays «Pago reportado, pendiente de revisión».
4. **Plin without code.** A Plin of S/ 48.50 without a code matches Order #1002 of S/ 48.50. The order is confirmed automatically, with «Confirmado automáticamente» and no code.
5. **Two reports, one payment.** Orders #1003 and #1004 are both S/ 25.00 with pending reports, and one Yape of S/ 25.00 was read. Neither order is confirmed. Both show «Pagos recibidos por S/ 25.00» with «Yape · Lucía Quispe · Cód. 482 · 10:42» and **Es este pago**.
6. **Picking a candidate.** In criterion 5, the seller taps **Es este pago** on #1003. #1003 shows «Pago confirmado. El pedido está pagado.» and a «Pago confirmado» row with «Cód. 482», with the seller as actor. When #1004 reloads it shows no candidates, stays pending, and is not confirmed automatically.
7. **A candidate that is no longer available.** In criterion 5, #1003 is confirmed from a second tab. Then **Es este pago** is tapped on #1004's stale screen. It shows «Este pago ya no está disponible: se usó en otro pedido o pasó más de 1 hora.», and #1004 stays pending, decidable by hand.
8. **No answer to Es este pago.** **Es este pago** gets no answer. The screen shows «No sabemos si se confirmó. Actualizando el pedido…», keeps the report's actions disabled, and shows the order's real state after reloading. If the reload fails, the order's load error with **Reintentar** shows and the actions stay disabled until it loads. Tapping again never records two payments.
9. **No re-evaluation.** In criterion 5, the seller rejects #1004. #1003 keeps its hint and is not confirmed automatically.
10. **Aprobar next to candidates.** The seller approves #1003 with **Aprobar** for S/ 25.00 while a candidate is shown. The read payment stays available until it is used or expires.
11. **Two payments, one report.** Two Yapes of S/ 25.00 were read and there is one pending report of S/ 25.00. Nothing is confirmed, and both candidates are shown.
12. **Payment before the order.** A Yape of S/ 25.00 read at 10:20, and Order #1005 of S/ 25.00 created at 10:25: no match; manual review.
13. **Different amount.** A Yape of S/ 30.00 and Order #1006 of S/ 25.00: no match.
14. **Partial payment.** Order #1007 of S/ 25.00 already has a confirmed partial payment of S/ 10.00 and a new report: no automatic confirmation.
15. **Manual approval races the automatic one.** The seller approves #1001 by hand while the automatic confirmation runs. Exactly one confirmed payment is recorded. If the automatic one won, the dialog shows «Este pago ya fue revisado.» and the row reads «Confirmado automáticamente».
16. **Matching down.** With matching stopped, a report stays pending, and **Aprobar** confirms it as today.
17. **Company isolation.** A Yape read on company A's phone never confirms an order of company B and never appears as a candidate there.
18. **Voiding.** The seller voids an automatic confirmation. The order returns to its balance, the payment shows «Pago anulado», and stock is not restored.
19. **Other notifications.** A WhatsApp notification, or a promotional notification from the Yape app, is ignored on the phone, and nothing is sent.
20. **Disclosure first.** On a new Android install, opening «Confirmación automática de pagos» shows the disclosure and the non-affiliation notice before the buttons, and before any system screen. Android's notification access opens only after **Activar lector**.
21. **S/ 1 test.** The seller turns the reader on and receives a S/ 1 Yape. Once Yoyos receives it, the screen shows «Último pago recibido por Yoyos hace 1 min · Yape».
22. **Payments not sent.** A payment is read while the phone has no connection. The screen shows «1 pago leído aún no llega a Yoyos…», and Home shows «Lector de pagos: pagos sin enviar». When the connection returns, it is sent and the healthy status comes back.
23. **Sign-out.** The seller signs out of Yoyos and then receives a Yape. Nothing is sent, and the payment waiting to be sent is discarded.
24. **Session ended on its own.** The seller's session expires while a S/ 25.00 Yape arrives. After the same account signs in again within the hour, the payment reaches Yoyos and the reader shows it as received; the reader was never turned off.
25. **Revoked access.** The seller revokes access in Android. Home shows «Lector de pagos detenido», and the reader screen offers **Activar lector**.
26. **Deliberate turn-off.** The seller taps **Desactivar lector** and confirms. The Home indicator disappears, the screen shows «not active», and no payment is sent from that phone, even though Android access is still granted.
27. **Battery warning.** On a phone with battery optimization for Yoyos, the active screen shows the battery warning. After the seller allows Yoyos to run in the background, it disappears.
28. **iPhone.** An iPhone seller sees no «Confirmación automática de pagos» row, and their reports behave exactly as today.
29. **Company outside Peru.** An Android seller of a company outside Peru sees no «Confirmación automática de pagos» row.
30. **No duplicates.** The same notification sent twice after a lost answer produces one read payment.
31. **Logs.** The logs of a full automatic confirmation contain no sender name, amount or code.

## Questions decided by the review gate

The founder confirms these in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| A payment notification can reach Yoyos after the buyer's report. Is matching also tried when a read payment arrives? | Yes: a read payment arriving within the hour is matched against the company's pending reports, with the same rules | Review gate, both reviewers (UX/UI and product), round 1; confirmed in round 2 | The usual race (pay, screenshot, upload) often beats the notification, especially on a dozing phone | Only when the report is created: every report sent before the notification reaches Yoyos would stay manual, and much of the value would go to manual review |
| In an ambiguous report, what can the seller do with a candidate? | **Es este pago** confirms the report with that payment's amount, provider and code, with the seller as actor, and uses up the payment | Review gate, both reviewers, round 1; confirmed in round 2 | One tap instead of typing the amount, and the used payment cannot later confirm another report of the same amount | Informative hints only: the matched payment would stay available for 1 hour and could automatically confirm a later report with another order's money |
| Which orders count to decide that a match is unique? | Only orders with a pending report | Review gate, both reviewers, round 1; confirmed in round 2 | It reads closed decision 3 (one read payment for one report) and keeps automation useful at common prices. The residual risk is written down as the accepted risk | Every unpaid order of that total: it needs a new age rule for unpaid orders, and abandoned orders at common prices would block automation |
