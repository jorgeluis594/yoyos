# Payment match by receipt code: product definition

**Status:** definition ready to implement. Approved by the product review gate on 07/12/2026 (three rounds); its decisions and the founder's decision of 07/12/2026 are listed in «Questions decided by the review gate», pending the founder's confirmation in PR #508. Changes the matching of [payment reader](../payment-reader.md) (branch of PR #508, not yet in `main`): today a report is confirmed by a unique read payment of the same amount; with this feature a report is confirmed automatically only when the code read from the buyer's receipt equals the code of a read payment, and the amount is checked on top. Todoist task 6j7rcHPf2Mm5F9f3, 07/12/2026. The founder's closed decisions in that task are fixed, except decision 3 (name matching), replaced by the founder on 07/12/2026; the CTO addenda are adopted except the ones about names.

## Problem and situation

A buyer pays S/ 25.00 by Yape, takes the screenshot and taps «Ya pagué». At 10:40 the seller has three orders of S/ 25.00 open from the same post, and two of them reported. The seller's phone read two Yape of S/ 25.00 (codes 482 and 517). With today's rule both reports have two candidates, so neither is confirmed and the seller has to open each receipt, read the code and tap «Es este pago». The same rule has a hole in the opposite case: a buyer who edits an old screenshot to S/ 25.00 is confirmed automatically whenever any unused read payment of S/ 25.00 is in the hour, for example a personal Yape the seller received. The receipt already carries the code that identifies the payment; today nobody reads it.

## Goal

When the buyer's receipt shows the code that the seller's notification carries for that payment, the report is paired with that payment, and confirmed only if the amount is the order's. Anything else is reviewed by hand, as today.

Hypothesis: in stores that collect by Yape and sell many orders at the same price, the share of reports confirmed automatically rises, and no report is confirmed with a payment whose code differs from the receipt's. It is measured on Yape-to-Yape reports only: the share of them confirmed by the system, and how many confirmations sellers void. The share over all reports can fall in stores that collect by Plin, because Plin and Yape sent to Plin become manual by decision (see Scope); that drop is the accepted regression, not a failure of the feature.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer who paid by Yape and uploads the screenshot from the order link | Report the payment without typing anything | Checkout, unchanged |
| Seller with the reader on, selling several orders of the same price | Have each report paired with its own payment without opening receipts | Nothing to do; the order shows «Confirmado automáticamente» |
| Seller reviewing a report whose code matched a payment of another amount | Notice it before approving, and record what really arrived | Web «Pagos» card and «Comprobante de pago» dialog; mobile review sheet |

## First-version scope

- Reading the receipt every buyer report already carries (JPG, PNG or WEBP) to get its code and, when they appear, the amount and the date.
- The match by code (code and amount equal → confirmed; code equal and amount different → notice; otherwise no match), with the reader's existing window and confirmation.
- The notice «El código coincide, pero el monto no» on the seller's report, on web and mobile.
- The updated «Accepted risk» of the payment reader, the reader screen copy and the Play listing texts, copy only.

**Which payments can be confirmed automatically:** only those whose seller notification carries the same identifier the receipt shows. Per the current fixtures and the founder's real receipt, that is a Yape received in Yape (the notification's «Cód.» is the security code, which the Yape receipt is assumed to show). A Plin received in BCP, Interbank or BBVA carries no code in its notification, and a Yape sent to a Plin destination shows only a «Nro. de operación» the seller's Plin notification does not carry. Both stay in manual review, with today's hints and «Es este pago», while their notifications carry no such identifier. This is a regression against today's amount-only rule, which confirms them when the pair is unique; the founder accepted it with the decision to match by code only.

The receipt reading runs in the background after the report is recorded (CTO addendum; where it runs is resolved in implementation). Constraint for the technical draft: whether the reading may use an external processor is decided in architecture, which must justify it, because the receipt image (amount, the seller's name, a masked phone) would go to a third party with a cost per report. The buyer flow, the hints, «Es este pago», **Aprobar**, **Rechazar**, the Android reader and its parser do not change.

## Out of this version

- Matching by name. The Yape receipt shows the recipient (the seller), never the payer, so the receipt has no name to compare. Trigger: real receipts that show the payer, or many Plin reports left manual.
- Automatic confirmation of Plin and of Yape sent to Plin. Trigger: real BCP, Interbank or BBVA notifications that carry the operation number the receipt shows.
- Using the amount or the date read from the receipt in any decision. They are read and kept with the report, but only the read payment's amount counts (it comes from the seller's phone). Trigger: real receipts showing that the read amount helps tell a misread from an edited screenshot.
- Showing the seller what was read from the receipt. The seller already has «Ver captura». Trigger: sellers asking why a report was not paired.
- Re-reading a receipt or retrying the match by hand. A report that was not paired is reviewed by hand. Trigger: reports left manual because of a temporary reading failure becoming frequent.
- Exact receipt formats. **Real risk, flagged to the founder:** the patterns are built on provisional fixtures. Before release they are re-recorded from a real Yape-to-Yape receipt together with its notification on the seller's phone, a real Plin notification of each bank, and the founder's Yape-to-Plin receipt. Until then the code may not be read from real receipts and every report falls back to manual review (safe but useless); and if the Yape receipt turns out not to show the security code, nothing is confirmed automatically at all.

## Flow

1. The buyer uploads the screenshot and taps «Ya pagué». The report is recorded and the buyer sees «Recibimos tu comprobante» at once, as today. The reading of the receipt starts in the background.
2. The reading finishes, usually within seconds, with the receipt's code when the receipt shows it, or without code.
3. The report is evaluated against the company's unused read payments inside the guards. Only when exactly one of them carries the receipt's code:
   1. its amount equals the order total → the report is confirmed automatically, as today («Confirmado automáticamente · Cód. 482»), when no other report competes for the code (see Rules);
   2. its amount differs → the report stays pending and shows the notice «El código coincide, pero el monto no». It is not confirmed.
   3. Otherwise (no code on the receipt, no read payment with that code, or two or more with it) → no match: the report stays pending for manual review, with today's hints when there are payments of the same amount.
4. A read payment that arrives later is evaluated against the pending reports whose reading already finished, with the same rules.

Alternative paths:

- The reading is slow or the background work is down: the report stays pending and the seller reviews it as any report. Nothing waits for the reading except the automatic confirmation.
- The reading fails or finds no code: no match; the report is reviewed by hand with the usual hints.
- The seller decides before the reading ends: the decision wins. The later evaluation finds the report decided and does nothing.

## Screens

**Checkout:** unchanged. The buyer never sees the reading, its result or the code.

**The notice** (same texts on web and mobile). Two lines, each fact once:

| es | pt-BR |
| --- | --- |
| «El código coincide, pero el monto no» | «O código confere, mas o valor não» |
| «Recibiste S/ 20.00 por Yape · Cód. 482 · hoy 10:42. El pedido es de S/ 25.00.» | «Você recebeu S/ 20.00 por Yape · Cód. 482 · hoje 10:42. O pedido é de S/ 25.00.» |

- The time uses the existing wallet formatter of each platform (web `walletWhen`, mobile `walletPaymentTime`), in America/Lima: «hoy 10:42» the same day, the date on later days, never a fixed «hoy».
- «El pedido es de …» is the order's current total when the order loads, never a copy kept with the report; the received amount, provider, code and time are the ones kept with the report.
- It reuses the existing warning block of each platform with its icon, so the meaning is in the words and the icon, never in color alone: on web the bordered `--warning` / `--warning-surface` block of the order status note with the `TriangleAlert` icon of the «Con duda» mark; on mobile the `warningSurface` block with a `SymbolView` icon used by the stock notice of the order detail. No new alert style. Plain text, no bullets. Provider and code are read as labeled parts by screen readers («Cód.» read as «código»).

**Web, «Pagos» card** (Orders → order → «Pagos»): the notice goes inside the existing report row, under «Pago reportado, pendiente de revisión», not as a block of its own in the card. **Aprobar** and **Rechazar** stay. **Aprobar** opens the usual dialog with «Importe recibido» prefilled with the received amount (S/ 20.00) when it is below the order's current pending balance, and with the balance otherwise. The dialog keeps showing the pending balance and the existing partial-payment messages, so the seller sees that the order keeps a balance after approving S/ 20.00; no new copy. The partial stock box follows its existing rule. When the report also has same-amount hints, the notice goes first and «Pagos recibidos por S/ 25.00» after it, unchanged.

**Web, «Comprobante de pago» dialog:** for a pending report with the notice, the notice above **Rechazar** and **Aprobar**, next to the receipt, with the same prefill.

**Mobile, review sheet** (order detail → **Revisar comprobante**): the notice above the payment fields, and it stays visible when the seller switches the sheet to **Rechazar**, so it is seen before either decision. The sheet already has an editable amount prefilled with the balance; it is prefilled with the received amount under the same rule, and «Confirmar pago» stays.

- The notice line has no **Es este pago**: the received amount is not the order's, so the seller records what arrived with **Aprobar** / «Confirmar pago». Neither uses up the read payment.
- **States of the notice:** it shows as long as the report is pending, also after the read payment is deleted at one hour, because what it shows is kept with the report. It disappears when the report is approved or rejected; approved and rejected rows look as today. There is no loading or error state of its own: it comes with the order.

**Reader screen copy** (mobile, «Confirmación automática de pagos»), replacing the current explanation:

| es | pt-BR |
| --- | --- |
| «Cuando un comprador reporta su pago, Yoyos busca en su captura el código del Yape que llegó a este teléfono. Si coincide y el monto es el del pedido, lo confirma por ti. Los pagos sin código, como Plin, los revisas tú.» | «Quando um comprador informa seu pagamento, o Yoyos procura no comprovante o código do Yape que chegou a este telefone. Se coincidir e o valor for o do pedido, confirma por você. Pagamentos sem código, como Plin, você revisa.» |

**Play listing** (Spanish only, pasted verbatim as today):

- Short description: «Vende por WhatsApp e Instagram y confirma tus pagos de Yape al instante.»
- Full description, the sentence «Si hay un solo pago con el mismo monto, el pedido se confirma solo; si hay dudas, te muestra los pagos recibidos para que elijas.» becomes «Si el código de la captura de tu cliente coincide con un Yape recibido del mismo monto, el pedido se confirma solo; si no, te muestra los pagos recibidos para que elijas.» The rest of the paragraph stays.

All other strings are unchanged; amounts use the existing formatters.

## Rules

| Aspect | Behavior |
| --- | --- |
| Evidence | Only a payment read on the seller's phone confirms. The receipt's code chooses which read payment; the amount recorded is the read payment's. |
| Compared code | The identifier the seller's notification carries for that wallet: for a Yape received in Yape, the security code («Cód. 482»). From the receipt only the field that shows that same identifier is taken; a receipt that does not show it yields no code, never another number of the receipt (a «Nro. de operación», a phone). Compared as digits, spaces and separators ignored. |
| Guards | The read payment must be unused, inside the 1-hour window, read after the order was created and in the order's currency, as today. A read payment outside the guards counts for nothing: no confirmation, no notice. |
| Eligibility | Unchanged and the same for both outcomes: only a pending report on a non-cancelled order with no confirmed, non-voided payment gets a confirmation or a notice. So a deposit report (S/ 10.00 of a S/ 25.00 order, code matching) gets the notice, which is intended because the prefill records S/ 10.00; the later report for the balance is not eligible and is reviewed by hand without a notice, as today. |
| One payment per code | Every code outcome needs exactly one unused read payment inside the guards carrying the code at the moment the report is evaluated. With two or more (a 3-digit collision, or the same payment read on two phones) there is no code outcome: manual review with today's hints. A payment with the code that is already used gives nothing (its code was erased): manual review. |
| Code + amount | With that single payment: its amount equal to the order's current total to the cent → confirmed automatically (when no other report competes). Its amount different → the notice, not confirmed; the notice keeps that payment's provider, amount, code and time. Example: receipt «Cód. 482», read Yape S/ 20.00 code 482, order S/ 25.00 → notice. |
| Different codes | When the receipt and the read payment have different codes, that payment is never paired with that report. It can still appear as a hint if its amount matches, so a misread code ends in manual review, never in a wrong confirmation. |
| No code | A receipt without the code, or a read payment without code (Plin), is never paired automatically. The report keeps today's hints by amount. |
| Uniqueness by code | Confirmed only when, besides the single payment, exactly one pending report whose reading finished, whose order total equals that payment's amount and without the notice, carries it. A report with the notice never competes for its code. The same screenshot uploaded to two orders of the same total, both read before the Yape arrives, confirms neither. |
| When a report is evaluated | When its reading finishes (with or without code) and when a read payment arrives. A report whose reading has not finished is not evaluated and does not compete; it is evaluated when its reading finishes, against the payments unused at that moment. |
| Order of arrival | For one report, the result does not depend on whether the payment arrives before the report, between the report and the end of its reading, or after: the evaluation happens once both exist and the reading has finished. Example: report at 10:40, reading ends at 10:40:05, Yape read at 10:41 → evaluated at 10:41; Yape read at 10:39, report at 10:40 → evaluated when the reading ends. The only case that depends on order is one receipt uploaded to two orders of the same total: if the Yape is already read when the first reading ends, that report is confirmed and the second finds the payment used and goes to manual review. The seller undoes a wrong one by voiding. The same holds for one payment and two reports carrying its code with different totals (S/ 20.00 payment, orders of S/ 20.00 and S/ 25.00): if the S/ 25.00 report is evaluated first it gets the notice and the other is then confirmed; if the S/ 20.00 report is evaluated first it is confirmed, the payment is used and the S/ 25.00 report gets nothing. Accepted: either way the S/ 25.00 report is decided by hand. |
| Notice and later arrivals | A report with the notice is never confirmed automatically by a later read payment; the seller decides. |
| Read payment after the notice | The read payment behind a notice is not used up. It stays available for «Es este pago» and for another report whose receipt carries its code and whose order total is its amount (the buyer who uploaded the receipt to the wrong order and then to the right one: the right one is confirmed, the wrong one keeps the notice). |
| No re-evaluation | Unchanged otherwise: rejecting, picking and expiry re-evaluate nothing. |
| Hints | Computed by amount exactly as today, Plin included; «Es este pago» works as today. |
| Reading time | The reading runs in the background, retried on temporary failures. When it fails for good or exceeds its time limit (initial value, adjustable, set in implementation) it ends without code. Target: confirmation within 10 seconds of «Ya pagué» when the payment was already read (initial value, adjustable). |
| Never blocks | The buyer's «Ya pagué» never waits for the reading. **Aprobar**, **Rechazar** and **Es este pago** work in every reading state. |
| Confirmation | Same transaction, effects, actor (`system`) and records as today; every automatic confirmation now carries a code. |
| Logs | The receipt's code, amount, date and text never appear in logs, as for read payments. |
| Existing reports | No business operates in production. Reports created before the feature have no reading; they are never evaluated and are reviewed by hand. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| The reading or the background work is down | Seller: a normal pending report, with hints if any. Buyer: «Recibimos tu comprobante» | Review by hand |
| The receipt is blurry, cropped, a Plin or a bank transfer | Same as above | Review by hand, or **Es este pago** on a hint |
| The code was misread | The pair is excluded; the real payment appears as a hint when the amount matches | **Es este pago** or **Aprobar** |
| Code matches, amount differs | The notice on the report | **Aprobar** / «Confirmar pago» with the received amount, or **Rechazar** |
| The seller decided before the reading ended | The seller's decision; the later evaluation does nothing | — |
| **Aprobar**, **Rechazar**, **Es este pago** | The four outcomes of [Orders · Payments](../orders.md#payments) and [payment reader](../payment-reader.md#what-sellers-see), unchanged | As today |

The automatic evaluation has no visible failure: a failed evaluation leaves the report pending for manual review.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Buyer | Their receipts and their states, as today | Upload the receipt | See the reading, the code, the notice or that a confirmation was automatic |
| Seller of the company | The notice with the received amount, provider, code and time | Approve, reject, pick, void | See what was read from the receipt (not shown) |
| Another company | Nothing | Nothing | Pair its read payments with this company's reports |

## Information that is kept

- With the report: the code, amount and date read from the receipt, when they appear, as long as the report exists, like the receipt image they come from. No name is read or kept, and nothing is ever taken from the recipient line. Never shown to anyone and never logged.
- With a report that got the notice: the read payment's provider, amount, code and time, so the notice survives the deletion of the read payment at one hour. The sender's name is not kept. The order's total is not copied; the notice shows the current one.
- Read payments keep their one-hour life and their erasure on use, unchanged.

## Vocabulary

- Receipt reading: extracting the code, amount and date from the buyer's screenshot. Not visible to anyone.
- Receipt code: on the receipt, the identifier the seller's notification carries for that wallet (for Yape, the security code, «Cód.» in the interface). Not the «Nro. de operación».
- Notice «El código coincide, pero el monto no»: how a pending report whose code matched a read payment of another amount is shown. It is not a payment state; the payment stays «reported».

## Changes to the permanent documents

On merge, [payment reader](../payment-reader.md) changes in place:

- Intro: «When a buyer's report matches exactly one read payment, core confirms…» says that core confirms a report whose receipt shows the code of exactly one read payment of the order's amount.

- Scope: OCR of the buyer's receipt leaves the «not part of the feature» list (the bullet that names it is rewritten); it says that Plin and Yape sent to Plin are confirmed only by hand.
- Read payments, «Trust»: the code pairs the report with the read payment; the read payment is still the only evidence. The Decisions row «Only a payment read on the seller's phone confirms; the code is a reference, not proof» is reworded the same way.
- Matching: the candidate rule becomes the code rule above; «Matching never depends on the code» and «Plin without code matches by amount and time» are removed; `payment_reported` no longer evaluates by itself, the end of the reading does. The «Candidate» and «Unique pair» bullets are rewritten for the code rule (one payment per code, uniqueness among reports with the same total); «No stored hints and no re-evaluation» keeps «no stored hints» and is rewritten for the notice and for evaluation after the reading; «Eligible report» stays and gains that it applies to the notice too.
- What sellers see: the notice. Google Play: the new short description and sentence. Reader screen: the new explanation.
- «Accepted risk», first paragraph, rewritten as: «A receipt is paired only with a payment read on the seller's phone whose code it shows. A fake receipt is confirmed only if it shows the code and the exact amount of a real unused read payment, for example a copy of another buyer's receipt reported before that buyer; an edited amount ends in the notice, never confirmed. The Yape security code has three digits, so two payments of one hour can share it: an honest report can get a false notice, and is then reviewed by hand even when its own payment arrives; with the same amount too, it could be confirmed with the other buyer's payment. A read payment behind a notice that the seller approves by hand is not used up and stays available up to one hour, so it can still confirm automatically another order whose receipt carries its code and whose total is its amount (a copied receipt, or the buyer's upload to the right order after the seller approved the wrong one): one real payment then counts on two orders. Reason for accepting it: closing it needs bank data, out of scope; a wrong confirmation is undone by voiding.» The second paragraph (a wallet changing its notification text) stays, and gains: a wallet changing its receipt layout makes codes unreadable, and every report falls back to manual review without error.
- Decisions: add the closed decisions below. The rows «Only orders with a pending report count when deciding uniqueness» and «A report that once showed hints can be confirmed automatically only by a newly arriving payment…» describe the amount rule and are replaced by the code rows; the row «Matching is also tried when a read payment arrives» stays.

[Orders · Payments](../orders.md#payments) changes in place:

- The «Automatic confirmation and «Es este pago»» bullet: a report is confirmed automatically when its receipt's code matches, under the payment reader's rule, not «when it matches exactly one payment read».
- Web «Pagos» card rows and «Comprobante de pago» dialog: a pending report can show the notice, and **Aprobar** is prefilled with the received amount when it is below the balance.
- Mobile review sheet bullets: the notice, also on the **Rechazar** path, and the same prefill of the amount.

## Closed decisions

| Decision | Why |
| --- | --- |
| The match goes only by the receipt's code; the amount is checked on top. There is no name level (founder, 07/12/2026, replacing decision 3 of the task and the CTO name addenda) | The real Yape receipt shows the recipient (the seller), never the payer; amount alone is ambiguous at common prices and confirms fake receipts |
| Code matches and amount differs: notice, never confirmed | Sign of an edited screenshot or a code collision (founder) |
| No code, or no read payment with that code: no match, with today's hints | The seller remains the authority (founder) |
| Plin and Yape sent to Plin are confirmed only by hand while their notifications carry no identifier the receipt shows | Follows from matching by code only; accepted regression (founder) |
| The compared code is the identifier the seller's notification carries; no other number of the receipt is used | A different identifier would never match, with no error |
| The buyer types nothing; checkout does not change | The code comes from the screenshot (founder) |
| Only the read payment's amount is recorded; the receipt's amount decides nothing | The seller's phone is the evidence; the buyer controls the screenshot |
| Different codes exclude the pair | A misread code must end in manual review |
| A report is evaluated only after its reading ends | The result for a report does not depend on arrival order |
| A report with the notice does not compete for its code and is never confirmed automatically later | The buyer who uploaded to the wrong order and then the right one gets confirmed; the notice stays for the seller (coordinator) |
| Every code outcome needs exactly one unused read payment with the code; with two or more, manual review | A collision must never pick one payment's amount for the notice or the prefill (coordinator) |
| The notice keeps provider, amount, code and time with the report, not the sender; the order total is always the current one | It must survive the one-hour deletion; the total can change after the report |
| The notice line has no **Es este pago**; the amount is prefilled with the received amount when below the balance | The received amount is not the order's; approving records what arrived |
| The receipt's payer name is not read or kept | It decides nothing and the receipt shows only the recipient |
| An external reading processor is decided and justified in architecture | The receipt goes to a third party with a per-report cost |

## Acceptance criteria

1. Order #1001 of S/ 25.00 created 10:30; read Yape S/ 25.00 code 482 at 10:39; the buyer uploads a receipt showing security code 482 at 10:40 → within seconds the order shows «Pago confirmado» with «Confirmado automáticamente · Cód. 482».
2. Same as 1 but the Yape is read at 10:41, after the reading ended → confirmed at 10:41.
3. Orders #1001 and #1002, both S/ 25.00 and reported, with receipts showing 482 and 517; read Yape S/ 25.00 code 482 and S/ 25.00 code 517 → each order is confirmed with its own code.
4. Order of S/ 25.00; read Yape S/ 20.00 code 482 at 10:42; receipt showing 482 → the report stays pending; web and mobile show «El código coincide, pero el monto no» and «Recibiste S/ 20.00 por Yape · Cód. 482 · hoy 10:42. El pedido es de S/ 25.00.»; **Aprobar** (web) and the review sheet (mobile) open with S/ 20.00. In pt-BR the notice reads «O código confere, mas o valor não» and «Você recebeu S/ 20.00 por Yape · Cód. 482 · hoje 10:42. O pedido é de S/ 25.00.». On mobile, switching the sheet to **Rechazar** keeps the notice visible. The next day the notice still shows, with the date instead of «hoy».
5. Same as 4, and the seller then edits the order to S/ 30.00 → the notice says «El pedido es de S/ 30.00.».
6. Receipt without a readable code; read Plin S/ 25.00 without code; no other report of S/ 25.00 → not confirmed; the report shows «Pagos recibidos por S/ 25.00» with the Plin line, and **Es este pago** confirms it.
7. A Yape sent to Plin: the receipt shows only «Nro. de operación 123456»; read Plin S/ 35.00 without code → no code is taken from the receipt; not confirmed; the Plin shows as a hint.
8. Receipt code read as 432; read Yape S/ 25.00 code 482 → not confirmed; the Yape appears as a hint.
9. The same screenshot (code 482) uploaded to two orders of S/ 25.00 at 10:40 and 10:41; both readings finish; the Yape S/ 25.00 code 482 is read at 10:45 → neither is confirmed; both show the hint.
10. Report A on order #1001 (S/ 25.00) gets the notice with read Yape S/ 20.00 code 482; at 10:50 a Yape S/ 25.00 code 482 is read → A stays pending with the notice, not confirmed.
11. Report A on order #1001 (S/ 25.00) has the notice from the read Yape S/ 20.00 code 482, which is unused and is the only read payment with code 482 (the S/ 25.00 payment of criterion 10 was never read). Report B on order #1002 (S/ 20.00) is uploaded with the same receipt → when B's reading ends, B is confirmed with that Yape; A keeps the notice. In the same starting state, the seller instead taps **Es este pago** on that Yape under another pending report of S/ 20.00 → it confirms.
12. A receipt with code 482 on an order of S/ 25.00; the only read payment with code 482 is unused but read before the order was created, or more than one hour ago, or in another currency → no confirmation and no notice; manual review.
13. Two unused read payments carry code 482 (S/ 20.00 and S/ 25.00); a receipt with 482 on an order of S/ 25.00 is evaluated → neither confirmed nor notice; manual review with the S/ 25.00 payment as a hint.
14. The notice shows a received S/ 30.00 on an order of S/ 25.00 with nothing paid → **Aprobar** opens with «Importe recibido» S/ 25.00, the balance.
15. The reading fails on a blurry screenshot → the buyer saw «Recibimos tu comprobante»; the seller sees a normal pending report and approves it by hand.
16. The background work is stopped for an hour → reports stay pending; **Aprobar**, **Rechazar** and **Es este pago** work.
17. The seller approves the report before its reading ends → when the reading ends nothing changes and the read payment stays unused.
18. The reader screen shows the new explanation in es and pt-BR, and the payment reader doc carries the new Play short description and sentence.
19. Logs of a whole run contain no code, amount or receipt text; a read payment of company A never pairs with a report of company B.

## Questions decided by the review gate

Pending the founder's confirmation in PR #508.

1. **Which buyer name is compared at the name level → void; the match goes only by code.** Decided by the founder (07/12/2026) after seeing a real Yape receipt: no name level; code and amount equal → confirmed; code equal and amount different → the notice; no code on either side, or no read payment with the code → manual review with today's hints. Reason: the real Yape receipt shows the recipient (the seller), never the payer, so the receipt has no name to compare. It replaces closed decision 3 of the Todoist task and the CTO addenda about names. Discarded: the payer's name read from the receipt; that name or the order's buyer name.
2. **Does the mobile review sheet show the notice → yes, web and mobile, same texts.** Decided by both reviewers (product and UX). Reason: the reader exists only on Android, so every seller who gets the notice has the app, and without it a mobile seller approves the balance when less arrived. Discarded: web only.
3. **Are the reader texts updated in this task → yes, copy only:** reader screen, Play short description and Play paragraph, without promising automatic Plin confirmations. Decided by the product reviewer, with the coordinator's agreement. Reason: the old texts describe the amount rule and the Play listing is under review. Discarded: a separate task, leaving inaccurate texts in the listing.
4. **Does a report that already has the notice compete for its code → no** (round 2). Decided by the coordinator. Reason: a buyer who uploaded the receipt to the wrong order and then to the right one gets the right one confirmed, while the wrong one keeps the notice for the seller. Discarded: a pending report with the code blocks the other, which leaves the right order in manual review.
5. **What happens when two or more unused read payments carry the code → no code outcome («One payment per code»)** (round 3). Decided by the coordinator. Every code outcome, confirmation or notice, needs exactly one unused read payment inside the guards with the code at evaluation; with two or more, or an already used one, manual review with today's hints. Accepted order dependence: for one payment and two reports carrying its code with different totals, whether the wrong-total report gets the notice depends on which is evaluated first; either way it is decided by hand. Reason: a 3-digit collision must never pick one payment's amount for the notice or the prefill. Discarded: picking one payment for the notice; giving the notice from any payment with the code.

## Routine decisions

Decided by the agent and not objected by the review gate:
- The code rule keeps the 1-hour window, «read after the order», currency and unused-payment guards; only the amount uniqueness is replaced by the code.
- A report is evaluated only once its reading ends; until then it neither confirms nor competes.
- Hints stay computed by amount as today; the notice is shown first when both apply.
- The notice is given only when exactly one unused read payment inside the guards carries the code; it keeps that payment's provider, amount, code and time (not the sender) and stays until the report is decided.
- The notice line has no «Es este pago»; «Aprobar» / «Confirmar pago» is prefilled with the received amount when below the balance.
- The read payment behind a notice is not used up; a report with the notice is never confirmed automatically later.
- The receipt's amount and date are read and kept but decide nothing; nothing read from the receipt is shown to anyone.
- Target of 10 seconds from «Ya pagué» to confirmation when the payment was already read; reading time limit set in implementation; both initial values, adjustable.
- Reports created before the feature are never evaluated.
- Real risk flagged: until the receipt patterns are re-recorded from a real Yape-to-Yape receipt with its notification and real Plin notifications, codes may not be read and every report falls back to manual review; Plin and Yape-to-Plin stay manual by decision.
