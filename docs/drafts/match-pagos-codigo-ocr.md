# Payment match by buyer name: product definition

**Status:** definition ready to implement. Reworked on 07/12/2026 after the founder checked real Yape notifications and approved by the product review gate (round 5); the founder's, reviewers' and coordinator's decisions are in «Questions decided by the review gate», pending the founder's confirmation in PR #508. Changes the matching of [payment reader](../payment-reader.md) (branch of PR #508, not yet in `main`): today a report is confirmed by a unique read payment of the same amount; with this feature it is confirmed when the name the buyer typed in the checkout matches the sender of exactly one read payment of the exact amount inside the hour. It also fixes the Peru parser so the reader recognizes the real Yape notification. Todoist task 6j7rcHPf2Mm5F9f3 (its decisions 1, 2, 3 and 5, built on a receipt code, are superseded; see «Closed decisions»). The filename keeps its earlier name.

## Problem and situation

A buyer pays S/ 25.00 by Yape, takes the screenshot and taps «Ya pagué». At 10:40 the seller has three orders of S/ 25.00 open from the same post, and two of them reported. The seller's phone read two Yape of S/ 25.00, from «Lucía Quispe Mamani» and «Ana Rojas Paz». With today's rule both reports have two candidates, so neither is confirmed and the seller opens each receipt and taps «Es este pago». The same rule has a hole: a buyer who edits an old screenshot to S/ 25.00 is confirmed whenever any unused read payment of S/ 25.00 is in the hour, for example a personal Yape the seller received. Both buyers typed their name in the checkout, and every Yape notification carries the sender's full name.

Two facts from the founder's real test payment (07/12/2026) shape the feature. The real Yape notification reads, title «Confirmación de Pago», text «Yape! Lucía Quispe Mamani te envió un pago por S/ 1» (invented name): full name, no code, not even expanded. The Yape receipt shows the recipient (the seller), not the payer, and no security code. So there is no code to compare, and the reader's current Yape pattern («Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482», provisional) does not recognize the real text: today the reader would send nothing.

## Goal

The reader recognizes real Yape notifications, and a report is confirmed automatically when the name the buyer typed matches the sender of exactly one read payment of the exact amount inside the hour. Anything else is reviewed by hand, as today.

Hypothesis: in stores that sell many orders at the same price, the share of Yape and Plin reports confirmed automatically rises, and sellers rarely void those confirmations. It shows in the share of reports confirmed by the system and in voided automatic confirmations. The measurement also counts reports left manual because the buyer name has one word, so the founder can decide with data whether «Nombre» in the checkout needs a hint. One part can fall against today's amount-only rule: a payment from someone else's account (a relative), or a buyer who typed one word or another name, now stays manual; that drop is accepted.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer who paid by Yape or Plin and uploads the screenshot from the order link | Report the payment without typing anything new | Checkout, unchanged |
| Seller with the reader on, selling several orders of the same price | Have each report paired with its own payment without opening receipts | Nothing to do; the order shows «Confirmado automáticamente» |
| Seller reviewing a report whose name matched a payment of another amount | Notice it before approving, and record what really arrived | Web «Pagos» card and «Comprobante de pago» dialog; mobile review sheet |

## First-version scope

- The Peru parser recognizes the real Yape notification: title «Confirmación de Pago», text «Yape! <sender> te envió un pago por S/ <amount>», with amounts with or without decimals («S/ 1», «S/ 25.50»), and no code. The provisional Yape pattern is removed. The Plin patterns stay provisional until real texts are recorded.
- The match by buyer name inside today's guards, with uniqueness both ways; otherwise no match.
- The notice «El nombre coincide, pero el monto no» on the seller's report, on web and mobile (see question 1).
- The updated «Accepted risk» of the payment reader, the reader screen copy and the Play paragraph, copy only.

Nothing reads the receipt: no OCR, no external processor. The receipt stays evidence only, as before this task. Matching runs, as today, when a report is created and when a read payment reaches Yoyos. The buyer flow, the hints by amount, «Es este pago», **Aprobar** and **Rechazar** do not change.

## Out of this version

- Reading the receipt (code, name, amount). The notification has no code and the receipt shows no payer, so there is nothing to compare. Trigger: a wallet whose notification and receipt share an identifier.
- Matching a one-word name, or any name other than the order's buyer name (a WhatsApp profile name that is not the order's buyer, for example). Trigger: many reports left manual because buyers type only a first name (counted, see Goal).
- Real Plin texts. **Real risk, flagged to the founder:** until a real Plin notification of each bank (BCP, Interbank, BBVA) is recorded, Plin payments may not be read at all and every Plin report stays manual.
- Server-side detection that the reader stopped recognizing a wallet's text (the case this task just found). Trigger: a second text change in production.

## Flow

1. The buyer types «Nombre» in the checkout's «Tus datos», as today; later uploads the screenshot and taps «Ya pagué». The report is recorded and the buyer sees «Recibimos tu comprobante», as today.
2. The seller's phone reads «Yape! Lucía Quispe Mamani te envió un pago por S/ 25» and sends it to Yoyos.
3. Whichever arrives second, the report or the read payment, triggers the evaluation, as today. Among the company's unused read payments inside the guards whose sender matches the order's buyer name:
   1. exactly one has the order's exact amount, and no other eligible report without the notice forms a name-matching pair with that payment (inside that report's own guards) with the same total → confirmed automatically («Confirmado automáticamente»);
   2. none has the exact amount, exactly one has another amount, no other eligible report forms a name-matching pair with that payment at any amount, and the payment confirms no report → the report stays pending with the notice «El nombre coincide, pero el monto no»;
   3. otherwise → no match: manual review, with today's hints when there are payments of the same amount.

Alternative paths:

- The worker is down: reports stay pending and the seller reviews them as today.
- The seller decides first: the decision wins; the later evaluation finds the report decided and does nothing.

## Screens

**Checkout:** unchanged. The buyer never sees which name was compared or that a confirmation was automatic.

**The notice** (same texts on web and mobile). Two lines, each fact once:

| es | pt-BR |
| --- | --- |
| «El nombre coincide, pero el monto no» | «O nome confere, mas o valor não» |
| «Recibiste S/ 20.00 por Yape · hoy 10:42. El pedido es de S/ 25.00.» | «Você recebeu S/ 20.00 por Yape · hoje 10:42. O pedido é de S/ 25.00.» |

- When the read payment has a code (a Plin pattern that carries one), « · Cód. 482» goes after the provider, as in the hints, reusing the existing code label and its spoken form for screen readers on each platform (`walletCode` / `walletCodeSpoken`), in es and pt-BR.
- The time is the read payment's time (when the notification arrived), not the report's, so the seller can find the payment in the wallet app. It uses the existing wallet formatter of each platform (web `walletWhen`, mobile `walletPaymentTime`), in America/Lima: «hoy 10:42» the same day, the date on later days, never a fixed «hoy».
- «El pedido es de …» is the order's current total when the order loads, never a copy kept with the report; the received amount, provider, code and time are the ones kept with the report. If the seller edits the order so its total equals the received amount, the notice is no longer shown (it would contradict itself); the report stays pending with its hints, and **Aprobar** keeps prefilling the received amount, which is now the balance. If the total changes again, the notice shows again.
- It reuses the existing warning block of each platform with its icon, so the meaning is in the words and the icon, never in color alone: on web the bordered `--warning` / `--warning-surface` block of the order status note with the `TriangleAlert` icon of the «Con duda» mark; on mobile the `warningSurface` block with a `SymbolView` icon used by the stock notice of the order detail. No new alert style. Plain text, no bullets.

**Web, «Pagos» card** (Orders → order → «Pagos»): the notice goes inside the existing report row, under «Pago reportado, pendiente de revisión». **Aprobar** opens the usual dialog with «Importe recibido» prefilled with the received amount (S/ 20.00) when it is below the order's current pending balance, and with the balance otherwise. The dialog keeps showing the pending balance and the existing partial-payment messages; no new copy. When the report also has same-amount hints, the notice goes first and «Pagos recibidos por S/ 25.00» after it, unchanged.

**Web, «Comprobante de pago» dialog:** for a pending report with the notice, the notice above **Rechazar** and **Aprobar**, next to the receipt, with the same prefill.

**Mobile, review sheet** (order detail → **Revisar comprobante**): the notice above the payment fields, also visible when the seller switches the sheet to **Rechazar**. The sheet's editable amount, today prefilled with the balance, is prefilled with the received amount under the same rule.

- The notice has no **Es este pago**; the seller records what arrived with **Aprobar** / «Confirmar pago». Neither uses up the read payment.
- The notice shows while the report is pending, also after the read payment is deleted at one hour, and disappears when the report is approved or rejected. No loading or error state of its own.
- **Automatic confirmations and hints:** «Confirmado automáticamente» and the hint lines («Yape · Lucía Quispe Mamani · 10:42») show no code for Yape, because the real notification has none; the existing no-code presentation is used. No new text.

**Reader screen copy** (mobile, «Confirmación automática de pagos»), replacing the current explanation:

| es | pt-BR |
| --- | --- |
| «Cuando un comprador reporta su pago, Yoyos busca entre los Yape y Plin que llegaron a este teléfono uno del mismo monto enviado por alguien con el nombre completo del pedido. Si encuentra uno solo, confirma el pedido por ti.» | «Quando um comprador informa seu pagamento, o Yoyos procura entre os Yape e Plin que chegaram a este telefone um do mesmo valor enviado por alguém com o nome completo do pedido. Se encontrar apenas um, confirma o pedido por você.» |

**Play listing** (Spanish only, pasted verbatim as today):

- Short description: unchanged, «Vende por WhatsApp e Instagram y confirma tus pagos de Yape y Plin al instante.»
- Full description, the sentence «Si hay un solo pago con el mismo monto, el pedido se confirma solo; si hay dudas, te muestra los pagos recibidos para que elijas.» becomes «Si el nombre de tu cliente y el monto coinciden con un solo Yape o Plin recibido, el pedido se confirma solo; si no, te muestra los pagos recibidos para que elijas.»
- If real Plin texts are not recorded by release, «y Plin» / «o Plin» is removed from both Play texts and the reader copy says «Yape» only, so nothing promises what the reader cannot read.

## Rules

| Aspect | Behavior |
| --- | --- |
| Evidence | Only a payment read on the seller's phone confirms. The buyer's name chooses which read payment; the amount recorded is the read payment's. The receipt is evidence for the seller only. |
| Compared names | The order's buyer name as it is at evaluation, whoever entered it: usually the buyer in the checkout, «Tus datos» → «Nombre» ([Checkout · Buyer and recipient](../checkout.md)), or the seller who set or edited the customer ([Checkout · Confirmation](../checkout.md)); against the read payment's sender. An order without a buyer name never matches. |
| Name match | Both names are lowercased, accents removed, a trailing asterisk dropped, and split by spaces. Particles never count as matching words: «de», «del», «la», «las», «los», «y», «e». The names match when at least two different words of the buyer's name, other than particles, match two different words of the sender's name, other than particles, in any order. A buyer name of one word never matches; the checkout requires no surname, so that buyer is reviewed by hand. |
| Word match | Two words match when they are equal; or when the sender's word was cut by the notification (ends in «*») and is the start of the buyer's word; or, for words of five letters or more, when they differ in at most one letter (one changed, missing or extra letter). Words shorter than five letters must be equal. The exact similarity algorithm and threshold are set in architecture, keeping these examples. |
| Name examples | «Lucia Quispe» ~ «Lucía Quispe Mamani» (match). «Carlos Gonzales» ~ «Carlos Alberto Gonzalez Ríos» (match: «gonzales» ~ «gonzalez», one letter). «Lucía Quispe» ~ «Lucía Quis*» (match: cut word). «Pérez María» ~ «María Torres Pérez» (match: order does not matter). «Ana Rojas» ~ «Anabel Rojas Paz» (no: «ana» is not cut, so only «rojas» matches). «Rosa» ~ «Rosa Huamán» (no: one word). «Ana María Rojas» ~ «Ana Lucía Torres» (no: one shared word). «María de la Cruz» ~ «Rosa de la Torre» (no: «de» and «la» are particles). «Ana María de la Cruz» ~ «Ana Lucía de la Torre» (no: only «ana» counts). «Mario Rojas» ~ «María Rosas» (match: one letter apart in each word; accepted near-name risk). |
| Guards | The read payment must be unused, read within the last hour, after the order was created, in the order's currency, as today. Outside them it counts for nothing. |
| Eligibility | Unchanged and the same for both outcomes: a pending report on a non-cancelled order with no confirmed, non-voided payment. A deposit report on such an order can get the notice (the prefill records the deposit); a later report for the balance is not eligible and is reviewed by hand, as today. |
| Confirmation | Exactly one name-matching payment inside the guards has the order's exact amount (to the cent), and no other eligible report without the notice forms a name-matching pair with that payment (the payment inside that report's own guards: read after that order was created, in its currency) with a total equal to the payment's amount → confirmed automatically, with the read payment's amount and provider, actor `system`, same effects as today. Two orders of the same buyer for the same amount → neither is confirmed; both show the hints. |
| Notice | No name-matching payment has the exact amount, exactly one has another amount, no other eligible report forms a name-matching pair with that payment (inside that report's own guards) at any amount, and the payment confirms no report → the notice, not confirmed. A payment that matches two reports by name with other amounts gives no notice to either (manual). A payment that confirms a report gives no notice to another. It keeps the payment's provider, amount, code if any, and time (not the sender). |
| After the notice | A report with the notice is never confirmed automatically later and never competes for a payment. The read payment behind it is not used up: it stays available for «Es este pago» and for another report whose buyer name and total match it. |
| No match | Anything else leaves the report pending as without the feature. Hints stay computed by amount, exactly as today, and do not depend on the name. |
| When it runs | As today: on `payment_reported` and on `wallet_payment_received`, both after commit; rejecting, picking, expiry and edits of the buyer name re-evaluate nothing. |
| Order of arrival | The result does not depend on which arrives first, except: when a buyer has two open orders and the payment for one is already read when the report of the other is evaluated, the other can get the notice (the first order's report was not yet there to compete). Accepted: the seller decides by hand. |
| Parser | The Peru module recognizes «Yape! <sender> te envió un pago por S/ <amount>» under the title «Confirmación de Pago»; amounts like «1», «25.5», «25.50» and «1,250.00» (thousands separator assumed, checked with a real payment over S/ 999 when one is recorded); code absent. A Yape notification that does not fit is ignored on the phone, as today. |
| Logs | The buyer's name, the sender's name and amounts never appear in logs, as today. |
| Existing reports | No business operates in production; no transition. |

To be resolved in implementation: matching now needs the read payment's sender name, which today is decrypted only to list candidates.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| The worker is down | Seller: a normal pending report, with hints if any. Buyer: «Recibimos tu comprobante» | Review by hand |
| A relative paid, or the buyer typed one word or another name | A normal pending report with the hint | **Es este pago** or **Aprobar** |
| Same buyer, two orders of the same amount | Both reports pending with the hints | **Es este pago** on each |
| Name matches, amount differs | The notice | **Aprobar** / «Confirmar pago» with the received amount, or **Rechazar** |
| The wallet changes its notification text | No payment is read; every report is manual, with no error | The phone's «Último pago recibido por Yoyos hace X» is the only signal |
| **Aprobar**, **Rechazar**, **Es este pago** | The four outcomes of [Orders · Payments](../orders.md#payments) and [payment reader](../payment-reader.md#what-sellers-see), unchanged | As today |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Buyer | Their receipts and their states, as today | Upload the receipt | See the compared name, the notice or that a confirmation was automatic |
| Seller of the company | The notice with the received amount, provider and time; the hints with sender names, as today | Approve, reject, pick, void | — |
| Another company | Nothing | Nothing | Pair its read payments with this company's reports |

## Information that is kept

- Nothing is read from the receipt; it is kept as today.
- The buyer's name is the order's, already kept. The sender's name is never copied to the order or the report.
- With a report that got the notice: the read payment's provider, amount, code if any, and time, so the notice survives the deletion of the read payment at one hour. The order's total is not copied; the notice shows the current one.
- Read payments keep their one-hour life and their erasure on use, unchanged.

## Vocabulary

- Buyer name: the «Nombre» the buyer typed in the checkout's «Tus datos», stored as the order's buyer.
- Sender: the name in the read payment's notification («Yape! Lucía Quispe Mamani te envió…»).
- Name match: at least two different words of the buyer name matching two different words of the sender, under the word match rule.
- Notice «El nombre coincide, pero el monto no»: how a pending report whose buyer name matched a read payment of another amount is shown. Not a payment state; the payment stays «reported».

## Changes to the permanent documents

On merge, [payment reader](../payment-reader.md) changes in place:

- Intro: core confirms a report when its buyer name matches the sender of exactly one read payment of the order's amount, and that payment matches no other report.
- Scope: «OCR of the buyer's receipt» stays in the «not part of the feature» list, with the reason (no code in the notification, no payer on the receipt).
- Read payments, «Trust»: the buyer's name pairs the report with the read payment; the read payment is still the only evidence. The Decisions row «Only a payment read on the seller's phone confirms; the code is a reference, not proof» is reworded: the name chooses, the phone proves. «Sender's name»: it is now also decrypted for matching, still never logged nor kept on the order. «Code»: absent in real Yape notifications.
- Matching: «Candidate» (`isCandidate`: amount and guards) stays as it is, because it still drives the hints, the candidates listing and the **Es este pago** re-check; a separate «Name-matching pair» (candidate plus name match) is added for the automatic confirmation and the notice; «Unique pair» counts only name-matching pairs, with the competitors defined above; «Matching never depends on the code» stays, and «Plin without code matches by amount and time» becomes «by amount, time and name»; «No stored hints and no re-evaluation» is rewritten for the notice; «Eligible report» gains that it applies to the notice too.
- What sellers see: the notice; examples drop «Cód. 482» for Yape («Confirmado automáticamente» without a code).
- Android reader, «Parsing and countries»: the real Yape text and title, amounts with or without decimals, no code; the provisional Yape pattern removed; Plin still provisional.
- Google Play and reader screen: the new sentence and explanation. The disclosure («amount, sender's name, code and time») says «code when there is one».
- «Accepted risk», first paragraph, rewritten as: «Any read payment nobody uses stays available for one hour. A fake receipt for the exact amount is confirmed automatically on an order whose checkout name matches, by two words, the sender of an unused read payment of that amount: a buyer who typed the name of someone who paid the seller in the last hour, a namesake (two shared words other than particles, for example two first names), or a near name that the one-letter tolerance accepts («Mario Rojas» and «María Rosas»). A buyer whose relative paid, or who typed one word or another name, stays in manual review. The notice can be false: a buyer with two open orders whose payment for one is read before that order is reported gets a notice on the other, and that report is then reviewed by hand even when its own exact payment arrives. The read payment behind a notice is not used up, in either order of events: if the seller approves the notice by hand first, the payment can still confirm another order whose name and total match it within the hour; if another order is confirmed with that payment first (automatically or by **Es este pago**), the notice still shows «Recibiste S/ 20.00…» and prefills S/ 20.00, so a seller who follows the prefill records the same payment on two orders. Recovery in both cases is voiding. Reason for accepting it: closing it needs bank data, out of scope; a wrong confirmation is undone by voiding.» The second paragraph (a wallet changing its text) stays, with the founder's finding as its example: the provisional Yape pattern never matched the real text.
- Decisions: add the closed decisions below; the rows «Only orders with a pending report count when deciding uniqueness» and «A report that once showed hints can be confirmed automatically only by a newly arriving payment…» are rewritten for name-matching pairs.

[Orders · Payments](../orders.md#payments) changes in place:

- The automatic confirmation bullet: a report is confirmed automatically when its buyer name and amount match one read payment, under the payment reader's rules.
- Web «Pagos» rows, «Comprobante de pago» dialog and mobile review sheet: the notice (also on the mobile **Rechazar** path) and the prefill with the received amount.

## Closed decisions

| Decision | Why |
| --- | --- |
| The match is by name: the checkout's «Nombre» against the read payment's sender, two different matching words, inside today's guards, with the exact amount and uniqueness both ways (founder, 07/12/2026). It supersedes the Todoist task's decisions 1, 2, 3 and 5 (receipt code by OCR as the base), the founder's «code only» decision and the «code first, then name» amendment of the same day | The real Yape notification has no code (not even expanded) and the receipt shows no payer and no code, so a code can never match; the name is in every notification and the buyer already typed it |
| No receipt reading, no OCR, no external processor; OpenAI is out (founder) | There is nothing on the receipt to compare |
| Word match tolerates a cut word and a one-letter typo; one shared word is not enough (founder: «si dos palabras hacen match y la hora coincide, todo ok») | Notifications and buyers write names slightly differently; one word identifies nobody |
| The exact amount and uniqueness both ways stay | A name alone would pair a buyer with any of their payments; two orders of the same buyer must go to the seller |
| Name matches and amount differs: the persisted notice, not confirmed (coordinator, pending founder confirmation) | Deposits and wrong amounts get the received amount prefilled instead of the balance |
| A report with the notice never competes and is never confirmed automatically later; the read payment behind it is not used up | The notice is for the seller to decide; the payment may belong to another order of the same buyer (coordinator, rounds 2-3) |
| The Peru parser recognizes the real Yape text in this task; Plin stays provisional (founder) | Without it the reader sends nothing |
| Matching runs on `payment_reported` and `wallet_payment_received`, as today | Nothing waits for a reading any more |
| Hints by amount and «Es este pago» unchanged | The seller remains the authority |
| The receipt's payer name is never read or kept | The receipt shows only the recipient |

## Acceptance criteria

1. The phone shows a notification titled «Confirmación de Pago» with «Yape! Lucía Quispe Mamani te envió un pago por S/ 25» → Yoyos receives a Yape of S/ 25.00 from «Lucía Quispe Mamani» without code. «… por S/ 1» is read as S/ 1.00 and «… por S/ 25.50» as S/ 25.50. The old text «Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482» is no longer read.
2. Order #1001 of S/ 25.00 created 10:30, buyer typed «Lucia Quispe»; read Yape S/ 25.00 from «Lucía Quispe Mamani» at 10:39; report at 10:40 → confirmed automatically, «Confirmado automáticamente» without code.
3. Same as 2 but the Yape is read at 10:41, after the report → confirmed at 10:41.
4. Typo: buyer typed «Carlos Gonzales»; read Yape from «Carlos Alberto Gonzalez Ríos», same amount → confirmed.
5. Cut word: buyer typed «Lucía Quispe»; read Plin from «Lucía Quis*», same amount → confirmed.
6. One shared word: buyer typed «Ana María Rojas»; read Yape from «Ana Lucía Torres», same amount → not confirmed; the hint shows and **Es este pago** confirms it.
7. One-word name: buyer typed «Rosa»; read Yape from «Rosa Huamán Díaz», same amount → not confirmed; the hint shows.
8. Relative paying: buyer typed «Lucía Quispe»; read Yape from «Pedro Quispe Mamani», same amount → not confirmed; the hint shows.
9. Two senders: two read Yape of S/ 25.00 from «Lucía Quispe Mamani» and «Ana Rojas Paz»; two reports whose buyers typed «Ana Rojas» and «Lucía Quispe» → each is confirmed with its own payment.
10. Same buyer, two orders: orders #1001 and #1002 of S/ 25.00, both with buyer «Lucía Quispe», both reported; one read Yape S/ 25.00 from «Lucía Quispe Mamani» → neither is confirmed; both show the hint.
11. Amount differs: order of S/ 25.00, buyer «Lucía Quispe»; read Yape S/ 20.00 from «Lucía Quispe Mamani» at 10:42, no other matching payment and no other report of that buyer → pending; web and mobile show «El nombre coincide, pero el monto no» and «Recibiste S/ 20.00 por Yape · hoy 10:42. El pedido es de S/ 25.00.» (pt-BR «O nome confere, mas o valor não» and «Você recebeu S/ 20.00 por Yape · hoje 10:42. O pedido é de S/ 25.00.»); **Aprobar** (web) and «Confirmar pago» in the mobile review sheet open with S/ 20.00; on mobile the notice stays on the **Rechazar** path; the next day it shows the date instead of «hoy»; editing the order to S/ 30.00 makes it say «El pedido es de S/ 30.00.»; editing it to S/ 20.00 hides the notice on web and mobile and leaves the report pending, with **Aprobar** (web) and «Confirmar pago» (mobile) prefilled with S/ 20.00.
12. Same as 11, then at 10:50 a Yape S/ 25.00 from «Lucía Quispe Mamani» is read → the report stays pending with the notice, not confirmed.
13. Report X (S/ 25.00) and report Y (S/ 20.00), both with buyer «Lucía Quispe», both pending without notice; then a Yape S/ 20.00 from «Lucía Quispe Mamani» is read → Y is confirmed with it (X does not compete: its total is not S/ 20.00); X gets no notice (the payment confirmed Y).
14. Reports X (S/ 25.00) and Z (S/ 30.00), both with buyer «Lucía Quispe», both pending; one Yape S/ 20.00 from «Lucía Quispe Mamani» is read → neither is confirmed and neither gets a notice; both stay manual.
15. Particles: buyer typed «María de la Cruz»; read Yape of the same amount from «Rosa de la Torre» → not confirmed; the hint shows.
16. Prefix without asterisk: buyer typed «Ana Rojas»; read Yape of the same amount from «Anabel Rojas Paz» → not confirmed («ana» is not cut, so only «rojas» matches); the hint shows.
17. Short-word typo: buyer typed «Ana Ruiz»; read Yape of the same amount from «Ana Ruis Paz» → not confirmed («ruiz» and «ruis» have four letters, so they must be equal); the hint shows.
18. Competitor outside its own guards: Yape S/ 20.00 from «Lucía Quispe Mamani» read 10:20; report X on an order of S/ 20.00 created 10:00 and report Y on an order of S/ 20.00 created 10:30, both buyer «Lucía Quispe» → X is confirmed (the payment predates Y's order, so Y does not compete).
19. The notice shows a received S/ 30.00 on an order of S/ 25.00 with nothing paid → **Aprobar** opens with S/ 25.00, the balance.
20. A matching payment outside the guards (read before the order, more than one hour ago, another currency) → no confirmation, no notice.
21. The worker is stopped → reports stay pending; **Aprobar**, **Rechazar** and **Es este pago** work.
22. The reader screen shows the new explanation in es and pt-BR; the payment reader doc carries the new Play sentence, the short description unchanged.
23. Logs contain no buyer name, sender name or amount; a read payment of company A never pairs with a report of company B.

## Questions decided by the review gate

Pending the founder's confirmation in PR #508.

1. **How a report is paired → by the buyer's name from the checkout against the read payment's sender.** Decided by the founder on 07/12/2026 in three steps: first «code only» (the receipt shows the recipient, not the payer, so no name from the receipt); then «code first, then the order's buyer name» with OpenAI reading the receipt; finally, after checking real Yape notifications (Android, expanded, and iPhone) and finding no code at all, «name only», with no receipt reading. Discarded: a code read from the receipt (the notification has none); the payer's name read from the receipt (it is not there).
2. **Does the mobile review sheet show the notice → yes, web and mobile, same texts.** Decided by both reviewers. Reason: every seller with the reader has the Android app; without it a mobile seller approves the balance when less arrived. Discarded: web only.
3. **Are the reader texts updated in this task → yes, copy only:** reader screen and Play paragraph, describing the name match; the short description stays. Decided by the product reviewer with the coordinator's agreement, adjusted to the founder's final decision. Discarded: a separate task.
4. **Does a report with the notice compete → no.** Decided by the coordinator (round 2), kept for the name notice. Reason: the payment behind it may belong to another order; the seller decides the notice report. Discarded: letting it block the other report.
5. **«One payment per code» (round 3) → superseded:** decided by the coordinator for the receipt-code match; there is no code. Uniqueness both ways among name-matching pairs takes its place (founder). Discarded: keeping a code rule for a code that never arrives.
6. **Is the receipt read (OCR, OpenAI) → no.** Decided by the founder on 07/12/2026, superseding the earlier founder decision to read the receipt with OpenAI. Reason: the real Yape notification carries no code (not even expanded) and the receipt shows no payer and no security code, so there is nothing on the receipt to compare; the receipt stays evidence only. Discarded: OCR of the code; OpenAI as an external processor.
7. **Is the notice «El nombre coincide, pero el monto no» kept → yes, as defined.** Decided by both reviewers (round 4). Reason: without it a deposit or short payment is approved with the balance prefilled, and the S/ 20.00 payment does not even show in the hints, which are by amount; the false case (two open orders of one buyer) ends in manual review, never in a wrong automatic confirmation, and is written into the accepted risk. Discarded: dropping the notice.
8. **Do particles count as matching words → no** («de», «del», «la», «las», «los», «y», «e»). Decided by the coordinator (round 4). Reason: «María de la Cruz» and «Rosa de la Torre» would match on «de» and «la»; particles identify nobody, like a single shared word. Discarded: counting every word.
9. **Which reports compete → for a confirmation, other eligible reports without the notice that form a name-matching pair with the payment (inside their own guards) with a total equal to its amount; for the notice, other eligible reports that form a name-matching pair with it at any amount, plus any report the payment confirms.** Decided by the coordinator (round 4), adopting the product reviewer's reading; the guards of the competing report were added in round 5 (product reviewer). Reason: a literal «matches no other report by name» blocked the exact-amount report of a buyer with two orders, and an exact-amount-only reading gave two notices for one payment. Discarded: those two readings.
10. **Is the Peru parser fixed in this task → yes.** Decided by the founder on 07/12/2026. Reason: the provisional Yape pattern does not recognize the real text («Confirmación de Pago», «Yape! … te envió un pago por S/ N»), so the reader would send nothing. Plin patterns stay provisional until real texts are recorded. Discarded: leaving the parser to another task.

## Routine decisions

Decided by the agent and not objected by the review gate:
- Particles («de», «del», «la», «las», «los», «y», «e») never count as matching words (coordinator decision).
- Word match: equal words; a word cut by the notification («Quis*») matches the start of the buyer's word; words of five letters or more tolerate one changed, missing or extra letter; shorter words must be equal; word order does not matter. «Ana» never matches «Anabel». The algorithm is set in architecture keeping these examples.
- The buyer name is the order's at the moment of evaluation, whoever entered it; editing it re-evaluates nothing; an order without a buyer name never matches.
- The notice is hidden while the order's current total equals the received amount.
- The notice and the hints show the read payment's time, not the report's.
- The notice needs exactly one name-matching payment of another amount, no exact-amount one, no other eligible report forming a name-matching pair with that payment at any amount, and the payment confirming no report; it keeps provider, amount, code if any, and time (not the sender), and stays until the report is decided.
- The notice has no «Es este pago»; «Aprobar» / «Confirmar pago» is prefilled with the received amount when below the balance.
- The read payment behind a notice is not used up; a report with the notice is never confirmed automatically later.
- The provisional Yape pattern is removed; amounts with a thousands separator are assumed «1,250.00» until a real payment over S/ 999 is recorded.
- If real Plin texts are not recorded by release, Plin is removed from the reader copy and both Play texts.
- Yape confirmations and hints show no code; the existing no-code presentation is reused.
- Real risk flagged: Plin is not read until real texts of each bank are recorded; a future wallet text change silently stops reading, as happened with the provisional Yape pattern.
