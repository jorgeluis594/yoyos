# Automatic confirmation of Yape and Plin payments: product definition

**Status:** draft with open questions. Today a buyer reports a payment from the checkout with a mandatory receipt and no amount, and the seller approves (typing amount and method) or rejects it by eye ([orders](../orders.md#payments), [checkout](../checkout.md#payment)). This draft adds a payment reader on the seller's Android phone and an automatic confirmation when a report matches exactly one payment the phone read. Todoist task 6j7hjcVhG5vh2H6V, 07/12/2026. The technical design lives in `docs/drafts/confirmacion-automatica-de-pagos-yape-pl-technical.md`.

## Problem and situation

At 9 pm a seller has four orders waiting with «Pago por revisar». For each one the seller opens the receipt, switches to Yape, scrolls to find S/ 25.00 from «Lucía Quispe», goes back to Yoyos and types S/ 25.00 to approve. Meanwhile the buyers ask in the chat whether their payment arrived. When two orders are S/ 25.00 they have to compare names and times by memory, and a well-edited fake screenshot passes because nobody cross-checks it against the wallet. Yape and Plin have no public API for received payments, but every received payment already arrives on their phone as a notification from Yape or from their bank's app, with amount, sender name and, for Yape, a security code.

## Goal

When a buyer reports a payment and the seller's phone already read exactly one matching Yape or Plin payment, the order is confirmed in seconds without the seller touching it. When the match is not unique, the seller sees the payments the phone read for that amount and decides at a glance. Hypothesis: the share of buyer reports confirmed without seller action rises, and the time from report to confirmation drops from minutes or hours to seconds; it shows in the share of confirmed payments whose actor is automatic and in the report-to-confirmation delay.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller turning on the reader on their own phone | Understand what is read and why, give access once, know it keeps working | Android app: Settings → «Confirmación automática de pagos», Home indicator |
| Seller checking orders | See which payments were confirmed automatically and undo a wrong one | Web order «Pagos» card, mobile order detail |
| Seller reviewing an ambiguous report | See which payments arrived for that amount and pick the right one | Web «Pagos» card and «Comprobante de pago» dialog, mobile review sheet |
| Buyer who paid by Yape or Plin from the checkout link | Report the payment as today | Checkout, unchanged |
| Seller on iPhone or web only | Keep validating by hand | Unchanged; the feature is not offered |

## First-version scope

- The reader on the seller's Android phone, only for notifications from the Yape app and from the Plin-receiving apps of BCP, Interbank and BBVA. Every other notification is ignored on the phone and never leaves it.
- From each payment notification it keeps: provider (Yape or Plin), amount, sender name, code when present, and the notification time; the phone sends it to Yoyos under the seller's session, for the company of that session.
- Automatic confirmation of a reported payment on a unique match; candidate hints on two or more; nothing new on zero.
- What the seller sees on an automatically confirmed payment, on web and mobile.
- Activation journey, permanent indicator, battery warning and how to turn it off, on Android.
- The Play listing texts, the in-app disclosure and the Data safety answers as a deliverable text (section [Play listing and Data safety](#play-listing-and-data-safety)); submitting them to the store is not part of the task.
- Only companies whose country is Peru; Yape and Plin are Peruvian wallets.
- The buyer flow does not change at all: the checkout, its fields and its texts are the same.

Meeting points left defined: the QR validation task («Mover la validación del QR de la billetera a un evento procesado por el worker») touches payment settings, this one touches payment reports; neither depends on the other. A future receipt OCR (phase 2) would only add a way to turn an ambiguous match into a unique one; the hints stay.

## Out of this version

| Item | Trigger |
| --- | --- |
| OCR of the buyer's receipt to break ambiguous matches | Phase 2, when ambiguous matches are frequent in real use |
| Bank transfers | They stay manual; a bank notification reader would be a new task |
| Other wallets (BIM, Lemon, Luqea) and Plin through Scotiabank or other banks | A real notification text of that app to build its fixture |
| Per-store time window (the 1 hour is fixed) | Sellers asking for longer windows |
| Server-side detection of a broken reader (format changed) | **Real risk:** if Yape changes its text, payments stop matching silently and fall back to manual. Mitigated in this version by «Último pago leído hace X» on the phone; the founder decides whether a task is created |
| iPhone | iOS does not let an app read other apps' notifications; no trigger |
| A push notice «Pago confirmado» to the seller | Sellers asking to learn of automatic confirmations without opening the order |
| A notice to the seller on a report with no matching payment | Evidence that sellers want it; today the report just stays pending as before |
| Real notification fixtures | **Real risk:** the parser is built on provisional texts. Before release the founder sends a real S/ 1 Yape (and Plin if possible) notification text and the fixtures are recorded again. It does not block construction |

## Flow

### Turning the reader on (Android)

1. Settings shows the row «Confirmación automática de pagos» with «Confirma solo los pagos de Yape y Plin que llegan a este teléfono.».
2. The row opens the reader screen in its «not active» presentation: the explanation, the prominent disclosure and the non-affiliation notice are all visible before any system screen opens. Main action **Activar lector**; secondary **Ahora no**.
3. **Activar lector** opens Android's Settings → «Acceso a notificaciones» with a short guide above the action: «Busca Yoyos en la lista y activa el acceso.».
4. On returning to Yoyos the screen checks the access:
   - Granted: the screen turns to «Lector activo» with «Aún no se leyó ningún pago en este teléfono.» and the suggested test «Para probarlo, pide que te yapeen S/ 1. Aparecerá aquí en segundos.».
   - Not granted: the screen stays in «not active» with «No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.» and **Activar lector** again.
5. If Android battery optimization applies to Yoyos, the active screen shows the battery warning (see [Screens](#screens)) with **Permitir en segundo plano**.
6. From then on the Home tab shows the reader indicator.

### A buyer reports a payment

1. The buyer pays S/ 25.00 by Yape and uploads the receipt as today.
2. Yoyos looks for the payments read on the company's phones in the last hour for exactly S/ 25.00, received after the order was created and not used by another payment.
3. Exactly one candidate for this report, and that payment is a candidate for no other pending report: the report becomes a confirmed payment of S/ 25.00, method digital wallet, provider Yape, actor «automático», with the code as reference. Stock deduction and every consequence of an approval happen as when the seller approves. The read payment is used up and deleted.
4. No candidate: the report stays «Pago reportado, pendiente de revisión», exactly as today.
5. Two or more candidates (two Yapes of S/ 25.00, or one Yape and two pending reports of S/ 25.00): nothing is confirmed; the seller sees the candidates under the report.

### The seller looks at an automatically confirmed payment

1. The order shows «Pagado»; the payment row shows the amount, «Yape», «Confirmado automáticamente», the time of the payment and «Cód. 482» when there is a code, plus «Ver captura» with the buyer's receipt.
2. If it is wrong, **Anular pago** works as for any confirmed payment; the seller then approves, rejects or records the right payment by hand.

### Turning the reader off

1. In the reader screen, **Desactivar lector** opens Android's «Acceso a notificaciones» with «Quita el acceso a Yoyos para dejar de leer pagos.».
2. On return without access the screen and the Home indicator show it stopped. Signing out of Yoyos also stops sending payments: notifications read without a session are ignored.

## Screens

**Settings (Android):** new row «Confirmación automática de pagos», description «Confirma solo los pagos de Yape y Plin que llegan a este teléfono.». Not shown on iPhone nor for companies outside Peru.

**Reader screen (Android), not active:**
- Title «Confirmación automática de pagos».
- Explanation: «Cuando un comprador reporta su pago, Yoyos lo compara con los Yape y Plin que llegaron a este teléfono. Si encuentra uno solo con el mismo monto, confirma el pedido por ti.».
- Prominent disclosure, as its own block before the button: «Para hacerlo, Yoyos lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin. De cada pago toma el monto, el nombre de quien pagó, el código y la hora, y los envía a Yoyos solo para confirmar tus pedidos. Se borran en 1 hora o al confirmar el pago. Las demás notificaciones se ignoran y no salen de tu teléfono.».
- Non-affiliation notice: «Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA. Nunca te pediremos tus claves.».
- **Activar lector** (main), **Ahora no** (returns to Settings, nothing changes).
- After a failed activation: «No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.».

**Reader screen (Android), active:**
- Status «Lector activo» and «Último pago leído hace 12 min» (Yape or Plin, without amount or name), or «Aún no se leyó ningún pago en este teléfono.» with the suggested test.
- Battery warning when battery optimization applies to Yoyos: «Para que el lector no se detenga, permite que Yoyos funcione en segundo plano.»; on Xiaomi, Redmi and POCO phones it adds «En tu Xiaomi, activa también el inicio automático de Yoyos.». **Permitir en segundo plano** opens the system battery setting. It disappears once allowed.
- The disclosure and non-affiliation notice stay readable under «Qué lee Yoyos».
- **Desactivar lector** (secondary).

**Reader screen (Android), stopped** (access was given before and is now missing): «El lector está detenido. Yoyos no tiene acceso a las notificaciones de este teléfono.» with **Activar lector**.

**Home indicator (Android):** only after the reader was turned on once on this phone. Active: «Lector de pagos activo · último pago hace 12 min» (or «· sin pagos aún»). Stopped: «Lector de pagos detenido» with the warning color and text, never color alone. Tapping opens the reader screen.

**Web «Pagos» card and mobile payments, confirmed automatically:** «Pago confirmado» row with amount and provider as today, plus «Confirmado automáticamente · Cód. 482» and the payment time («hoy 10:42»). Without code (Plin), «Confirmado automáticamente». «Ver captura» and **Anular pago** as for any confirmed payment. The code is shown complete, never truncated.

**Web «Pagos» card, «Comprobante de pago» dialog and mobile review sheet, ambiguous report:** under the pending report, «Pagos recibidos por S/ 25.00» and one line per candidate: «Yape · Lucía Quispe · Cód. 482 · 10:42» (without code when there is none). What each line lets the seller do depends on question 2. When the candidates expire (1 hour) or are used, the block disappears and the report is reviewed as today. The block never shows when there is no candidate.

## Rules

| Aspect | Behavior |
| --- | --- |
| What the phone reads | Only notifications from Yape and from the Plin-receiving apps of BCP, Interbank and BBVA that announce a received payment. Any other notification, and any notification of those apps that is not a received payment, is ignored on the phone and never sent. |
| Whose payment it is | The company of the Yoyos session open on the phone when the notification is read. Without a session the notification is ignored. |
| Several phones | Any number of a company's phones can have the reader on; all their payments feed the same company. The same payment read on two phones counts as two candidates, so it falls to the seller (rare: a wallet account lives on one phone). |
| Phone without connection | The phone keeps the read payments and sends them when connection returns; a payment read more than 1 hour ago is discarded instead of sent. |
| Who decides | A read payment is evidence the server trusts because it came from the seller's own phone, never from the buyer. The buyer never types a code; the code is only a reference. |
| Candidate | A read payment of the same company, not used, received in the last hour, whose time is after the order was created, and whose amount equals the order total to the cent (S/ 25.00 matches S/ 25.00, not S/ 25.10). |
| Which orders can match | Orders not cancelled, with a pending report and no confirmed payment yet (pending balance equals the total). An order with a partial payment is never confirmed automatically. |
| Unique match | The report has exactly one candidate and that payment is a candidate for no other pending report of the company. Only then is it confirmed automatically. Never an ambiguous one. |
| Zero matches | The report stays pending; the seller reviews it as today. No new message. |
| Two or more | Nothing is confirmed; the seller sees the candidates (provider, sender name, code, time). |
| Automatic confirmation | Same effects as an approval: the amount (the total), method digital wallet with provider Yape or Plin, stock deduction, completion. The buyer's receipt stays attached as evidence. |
| Correcting | A wrong automatic confirmation is voided by the seller like any confirmed payment; voiding is always by a person. The read payment is not restored. |
| Codes | Yape brings a security code; Plin does not always. The match never depends on the code. |
| Time window | 1 hour, fixed for every store. A read payment is deleted after 1 hour or as soon as it is used. |
| Logs | Names, amounts and codes of read payments never appear in logs. |
| Countries and platforms | Android, companies in Peru. iPhone and web-only sellers keep the manual review unchanged. |

## States

The payment states do not change: `reported`, `confirmed`, `rejected`, `voided` with the same transitions ([orders](../orders.md#payments)). A confirmation now records who confirmed it: a person (as today) or «automático» with the reference of the read payment. `reported → confirmed` by the automatic actor happens only from `reported` and only once; repeating it changes nothing. Payments confirmed before this feature keep a person as actor.

A read payment has a short life, not a user-facing state: available for up to 1 hour, then used or deleted. Nobody lists them except as candidates under a report.

The reader on a phone is shown as not active, active or stopped; this is a presentation of the phone's access and of whether it was turned on before, not a state of the account.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Automatic confirmation succeeds | The order shows «Pagado» and the row «Confirmado automáticamente» on the next load | Void if wrong |
| The order was cancelled, already paid, or the report was decided by the seller first | Nothing automatic happens; the seller's decision stands | — |
| The seller approves by hand while the automatic confirmation runs | Only one confirmation is recorded; the other gets «Este pago ya fue revisado.» and reloads, as today | — |
| The phone cannot send a read payment (no connection) | Nothing; it is sent when connection returns, if within 1 hour | — |
| The phone sent it but got no answer | It is sent again; the same notification is never counted twice | — |
| The phone's access is revoked or Android stops the reader | Home and the reader screen show «Lector de pagos detenido» | **Activar lector** |
| Android battery saving pauses the reader | «Último pago leído hace X» grows while payments arrive; the battery warning remains until allowed | **Permitir en segundo plano** |
| The wallet changes its notification text | Payments stop matching and stay manual; «Último pago leído» stops updating | Founder updates the reader; the seller keeps approving by hand |
| The payment notification arrives after the buyer reported | Depends on question 1 | — |

## Who sees and does what

Yoyos has no roles: every user of a company is a seller of that company.

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller on Android | Their phone's reader status, the last read time, automatic confirmations and candidates of their company | Turn the reader on and off on their own phone, void, approve, reject | See read payments of another company; see a list of read payments outside a report |
| Seller on iPhone or web | Automatic confirmations and candidates of their company | Void, approve, reject | Turn on a reader |
| Buyer | Their order's payment as today (confirmed once confirmed) | Report with receipt | See the code, sender name or that the confirmation was automatic |

Protection and the risk each one closes: payments are tied to the session's company, so one company's payments never confirm another's orders; only Yape and Plin apps are read, so no other private notification leaves the phone; the code is never typed by the buyer, so knowing a code does not confirm anything; ambiguous matches are never confirmed, so a fake receipt timed with someone else's equal payment does not confirm by itself in the ambiguous case.

## Information that is kept

- In the confirmed payment, fixed: method, provider, amount, payment time, code (when any), and the automatic actor. The sender name is not kept in the order.
- Read payments: deleted after 1 hour or when used. Never kept longer, never in logs.
- On the phone: whether the reader was turned on (to show «detenido») and the time of the last read payment; both belong to the account and are cleared on sign-out. Payments waiting for connection, at most 1 hour.
- Existing payments and orders are unchanged; there are no businesses in production, so no transition.

## Vocabulary

- lector de pagos: the part of the Android app that reads Yape and Plin notifications. UI: «Lector de pagos», screen «Confirmación automática de pagos».
- pago leído: a payment the reader read from a notification, alive for up to 1 hour. UI: «Pagos recibidos por S/ 25.00» under a report.
- confirmación automática: a report confirmed by Yoyos on a unique match. UI: «Confirmado automáticamente».
- candidato: a read payment that could belong to a report; shown only when there are two or more.

## Closed decisions

| Decision | Why |
| --- | --- |
| The buyer always uploads the receipt and never types a code; their flow stays identical | Zero new friction for the buyer |
| Read payments live 1 hour, fixed; used ones are deleted at once; the order keeps method, provider, amount, time and code | Minimum data kept, matches the Data safety declaration |
| Confirm automatically only on a unique match: amount equals total, payment after order creation, within the window; 0 stays manual; 2+ goes to the seller with hints | An ambiguous confirmation would move money to the wrong order |
| The code is a search key, not proof; only a payment read on the seller's phone confirms | The buyer controls the receipt, not the seller's phone |
| No names, amounts or codes of read payments in logs | Privacy |
| The match does not depend on the code; Plin falls to amount and time | Plin does not always bring a code |
| The reader is built on provisional texts and re-recorded with real notifications before release | No real notification yet |
| Only Yape and Plin apps are read, with prominent disclosure, non-affiliation notice, distribution only through Play, Data safety with 1-hour retention | Play policy for notification access |
| Voiding stays human; the receipt stays as evidence | The seller remains the authority over money |

## Play listing and Data safety

Deliverable text for the founder to paste into the Play Console. Submission is out of the task.

**Short description (80 characters max):** «Vende por WhatsApp e Instagram y confirma tus pagos de Yape y Plin al instante.»

**Full description, paragraph to add:** «Confirmación automática de pagos: activa el lector de pagos y Yoyos compara los Yape y Plin que llegan a tu teléfono con los pagos que reportan tus clientes. Si hay un solo pago con el mismo monto, el pedido se confirma solo; si hay dudas, te muestra los pagos recibidos para que elijas. Yoyos solo lee las notificaciones de Yape y de las apps de BCP, Interbank y BBVA que reciben Plin, las usa únicamente para confirmar tus pedidos y las borra en 1 hora. Yoyos no está afiliado a Yape, BCP, Plin, Interbank ni BBVA y nunca te pedirá tus claves.»

**Screenshot:** the reader screen active, and an order with «Confirmado automáticamente».

**In-app prominent disclosure:** the text of the reader screen above, shown before opening Android's notification access.

**Data safety answers:**

| Question | Answer |
| --- | --- |
| Data collected | Personal info → Name (sender of the payment); Financial info → Other financial info (amount, code, time of a received payment) |
| Shared with third parties | No |
| Processed ephemerally | No (kept up to 1 hour) |
| Required or optional | Optional: only when the seller turns on the reader |
| Purpose | App functionality (confirming the seller's order payments) and fraud prevention |
| Encrypted in transit | Yes |
| Deletion | Deleted automatically within 1 hour; the seller can stop collection by turning the reader off |

Assumption: notification access has no Play permission declaration form of its own; the review relies on the listing, the disclosure and Data safety. To verify when preparing the submission.

## Acceptance criteria

1. Lucía pays S/ 25.00 by Yape for Order #1001 (total S/ 25.00, created 10:30) and reports at 10:43; the seller's phone read «Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482» at 10:42 and nothing else of S/ 25.00 is pending. Within seconds the order shows «Pagado» and the payment «Confirmado automáticamente · Cód. 482», S/ 25.00, Yape; the read payment no longer exists; the buyer's checkout looks exactly as when a seller approves.
2. Same order, but the payment was read at 9:20 (more than 1 hour before): it no longer exists, the report stays «Pago reportado, pendiente de revisión».
3. A Plin of S/ 48.50 without code matches Order #1002 of S/ 48.50: confirmed automatically with «Confirmado automáticamente» and no code.
4. Orders #1003 and #1004 are both S/ 25.00 with pending reports and one Yape of S/ 25.00 was read: neither is confirmed; both show «Pagos recibidos por S/ 25.00» with «Yape · Lucía Quispe · Cód. 482 · 10:42».
5. Two Yapes of S/ 25.00 read and one pending report of S/ 25.00: not confirmed; both candidates are shown.
6. A Yape of S/ 25.00 read at 10:20 and Order #1005 of S/ 25.00 created at 10:25: no match; manual review.
7. A Yape of S/ 30.00 and Order #1006 of S/ 25.00: no match.
8. Order #1007 of S/ 25.00 already has a confirmed partial payment of S/ 10.00 and a new report: no automatic confirmation.
9. A Yape read on company A's phone never confirms or appears as candidate in an order of company B.
10. The seller voids an automatic confirmation: the order returns to its balance, the payment shows «Pago anulado», stock is not restored.
11. A WhatsApp notification, or a promotional notification from the Yape app, is ignored on the phone and nothing is sent.
12. On a new Android install, opening «Confirmación automática de pagos» shows the disclosure and the non-affiliation notice before any system screen; Android's notification access opens only after **Activar lector**.
13. The seller revokes access in Android: Home shows «Lector de pagos detenido» and the reader screen offers **Activar lector**.
14. An iPhone seller sees no «Confirmación automática de pagos» row; their reports behave exactly as today.
15. The same notification sent twice after a lost answer produces one read payment.
16. Logs of a full automatic confirmation contain no sender name, amount or code.

## Open items and questions

Questions (answer with the option number):

1. The payment notification can reach Yoyos after the buyer's report (phone dozing or briefly offline, buyer reporting right after paying). Is the match also tried when a read payment arrives?
   (1) Yes: a read payment arriving within the hour is matched against the company's pending reports with the same rules. Recommended: the usual race (pay, screenshot, upload) does not fall to manual, and criterion 4 (two reports, one payment) is reachable in either order.
   (2) No, only when the report is created. Simpler, but every report sent before the notification reaches Yoyos stays manual.

2. In an ambiguous report, what can the seller do with a candidate?
   (1) Each candidate has **Es este pago**, which confirms the report with that payment's amount, provider and code (actor the seller) and uses it up. Recommended: one tap instead of typing the amount, and the used payment cannot later confirm another report of the same amount by mistake.
   (2) Hints are only informative; the seller approves as today. Smaller, but the payment the seller already matched stays available for 1 hour and can automatically confirm a later report of the same amount with money that belonged to another order.

3. Which orders count to decide that a match is unique?
   (1) Only orders with a pending report. Recommended: matches the closed decision (one read payment for one report) and keeps automation high in stores with repeated prices; residual risk: a fake receipt for S/ 25.00 reported right after an honest buyer's S/ 25.00 payment arrives, before that buyer reports, is confirmed automatically (the seller sees it later when the honest report finds no payment, and voids).
   (2) Every unpaid, non-cancelled order of that total created before the payment. Closes that case, but abandoned unpaid orders of common prices (S/ 25.00) would block automatic confirmation for that amount; it would need an age limit on unpaid orders, a new rule.

Decided unless objected:
- The feature is offered only on Android and only to companies in Peru; on iPhone and web-only nothing changes and nothing is shown.
- Any user of the company can turn the reader on in their own phone; there are no roles. Payments go to the company of the session open on the phone; without a session nothing is read.
- Amount equals the total to the cent; orders with a partial confirmed payment are never confirmed automatically.
- The reader entry lives in Settings → «Confirmación automática de pagos»; a compact indicator on Home appears after it was turned on once.
- Turning off is done through Android's notification access (Yoyos cannot remove its own access); signing out also stops sending.
- The battery warning shows whenever Android battery optimization applies to Yoyos, with an extra line on Xiaomi, Redmi and POCO phones.
- «Último pago leído hace X» shows only the time and provider, never the amount or name, and belongs to the account on that phone (cleared on sign-out).
- The phone keeps read payments while offline and discards those older than 1 hour.
- No push notice for automatic confirmations and no message on reports without a match.
- The sender name is shown only in candidate hints and is not kept in the order.
- The automatic actor shows as «Confirmado automáticamente» to the seller; the buyer sees the same confirmed payment as with a manual approval.
- Plin is supported through the apps of BCP, Interbank and BBVA as the task lists; Scotiabank and other wallets wait for a real notification text.
