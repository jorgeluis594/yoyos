# Boleta and factura printed by Yoyos, sent to SUNAT in the background: product definition

**Status:** definition ready to implement; approved by the product review gate in round 3, questions decided by the review gate (founder confirms in the final pull request). Changes the issuing, printing and receipt states of [Electronic invoicing](../electronic-invoicing.md) (rules of 2026-12-03 and 2026-12-04) on the core web order view; the fiscal profile, series, XML, «Comprobar en SUNAT» and the scheduled checks stay. Todoist task 6jCMGg6H5FwCJqqV, founder decisions of 2026-12-18. 18/12/2026.

## Problem and situation

A seller in the store sells S/ 89.00 of clothes to Carla, who asks for a boleta to take with the bag. The seller opens «Pedido #1042», presses **Emitir comprobante** → **Boleta** → **Emitir boleta** and waits: Yoyos sends the boleta to the provider and only answers when the provider does, up to 28 s. If the provider is slow the boleta stays «Sin confirmar», and a «Sin confirmar» boleta has no PDF: **Imprimir comprobante** does nothing until the provider confirms it, sometimes minutes later. Carla leaves without the paper and the seller ends up sending the PDF through WhatsApp later, if they remember. The paper the buyer gets is always the provider's PDF, so Yoyos cannot hand it over when the provider is down.

## Goal

When the seller issues a boleta or factura from the order, Yoyos creates the document with its series and number at once and the seller prints Yoyos's own PDF in the same second, whatever the provider does; the document reaches SUNAT in the background and the order shows how that went.

Hypothesis: if it works, sellers print the boleta right after issuing instead of coming back to the order later; it would show as PDF downloads within one minute of the document's creation in nearly every document, and in no documents without a PDF.

## Users and surfaces

| User | Need | Surface |
|---|---|---|
| Seller with the buyer in front of them or waiting in the chat | Hand over or send the boleta or factura right now | Core web order view, at desk or phone width |
| Seller reviewing an order later | Know whether the document reached SUNAT and, if not, what to do | Core web order view |
| Seller cancelling an order from the phone | Know that cancelling does not void the document | Mobile cancel confirmation (text only) |
| Founder (Jorge) | Find documents that failed at the provider and resolve them by hand | Structured logs and the provider's panel; alerting is another task |

## First-version scope

- Boleta and factura issued from the saved order on the core web, as today; Peru only.
- On **Emitir boleta** / **Emitir factura**, Yoyos validates everything it can check itself, reserves the next number of the configured series, saves the document with a frozen copy of what was agreed and makes its PDF. The dialog does not wait for the provider.
- Yoyos's own PDF is the one printed, downloaded and handed over, for every new document. It carries the QR and the hash once the provider returns them.
- Delivery to the provider and SUNAT happens in the background, never creating a second document: a send that certainly did not reach the provider is retried up to 3 times, and a document that got no answer is looked up until there is a verdict; the verdict and its reason are recorded on the document.
- The order view shows the document from the first moment and its state with the provider and SUNAT.
- An order has at most one boleta or factura, whatever its state, and a cancelled order gets no new document.
- Meeting point with the «nota de venta» task: an order with a nota de venta will be able to get its boleta or factura later. This task leaves «at most one boleta or factura per order» as the rule; a nota de venta is a different kind of document and does not count toward it. The nota de venta task only adds its own item to the receipt menu and its own PDF.
- Meeting point with the observability task («Observabilidad de boletas y facturas que fallan, para actuar rápido»): every provider failure, every rejection and every document still without verdict after 24 hours leaves a structured log line with company, order, document, number, stage, result and reason. That task only adds the alert.

## Out of this version

- **Nota de venta.** Its own task, after this one.
- **Issuing a replacement through Yoyos after a rejection.** A rejected document stays the order's document and Jorge issues the replacement outside Yoyos (see «A rejected document»). **Real risk, flagged for a Todoist task if the founder asks:** every rejection leaves a real sale whose valid boleta or factura exists only in the provider's panel and in the chat, not in Yoyos, and depends on Jorge acting by hand. Trigger: rejections becoming frequent enough that manual handling does not scale, or credit notes and voiding being built.
- **Alerts on failures.** Trigger: the observability task. Until then nobody is warned automatically; the seller sees the notice in the order and writes to Yoyos.
- **Credit notes, voiding, daily summary of boletas, sending the document by email or WhatsApp from Yoyos.** Real risk, already flagged in [Electronic invoicing](../electronic-invoicing.md#scope) and in the Todoist task «Evaluar notas de crédito, anulación y resumen diario de boletas en facturación».
- **Automatic issue when the order is paid, issuing from mobile, RUC lookup, SOL credentials.** Unchanged from today.
- **Redrawing documents issued before this change.** They keep their provider PDF.

## Flow

1. The seller opens «Pedido #1042» (saved, not cancelled, without a boleta or factura) and presses **Emitir comprobante** → **Boleta**. If confirmed payments do not cover the total or the delivery is «Entrega por definir», «¿Emitir de todos modos?» appears first, as today.
2. The dialog «Emitir boleta o factura» opens on **Boleta** with the buyer prefilled from the order's billing data and the read-only «Detalle», as today.
3. The seller presses **Emitir boleta**. The button reads «Emitiendo…» for about a second, not 28.
4. Yoyos checks what it can check itself (fiscal profile, business connected to the provider, series, buyer document format, amounts, the order unchanged since the preview, no other boleta or factura, order not cancelled). Any failure keeps the dialog open with the typed data and the field marked.
5. Yoyos reserves B001-124, saves the document with its frozen copy and makes its PDF. The dialog closes, the PDF downloads at once for printing, and «Boleta B001-124 lista. La estamos enviando a SUNAT.» is announced.
6. The header shows **Imprimir comprobante** and the info line «Boleta B001-124 · enviando a SUNAT».
7. In the background the document is sent to the provider. When the provider accepts it, the info line reads «Boleta B001-124» and the PDF the seller prints from then on carries the QR and the hash. SUNAT's confirmation follows as today («Comprobar en SUNAT» while it is pending).

Alternative paths:

- **Provider slow or down:** the document stays «Enviando a SUNAT» and Yoyos retries the send up to 3 times, a few seconds apart; the seller already has the PDF and does nothing. If the 3 retries fail, Yoyos stops sending: the document stays printable and the warning notice asks the seller to write to Yoyos right away; Jorge fixes the cause and resolves it by hand (see «Sending»).
- **Provider received it but did not answer:** the document is «Sin confirmar»; Yoyos asks the provider whether it has it before sending again, and never sends a second document. **Comprobar ahora** works as today.
- **Provider or SUNAT rejects it:** the document stays, with «Rechazada» and the reason under the header; nothing else can be issued for the order. The seller writes to Yoyos and Jorge issues the replacement outside Yoyos (see «A rejected document»).
- **The seller closes the tab right after pressing Emitir:** the document either exists (on return the header shows it and **Imprimir comprobante**) or it does not (the header still offers **Emitir comprobante**). Never two.

## Screens

**Order view → header → receipt button** (next to **Imprimir rótulo**; **Comprobante** below 640 px):

| Situation | Button | What it offers |
|---|---|---|
| Invoicing off or company outside Peru | Not shown | — |
| No complete fiscal profile | **Emitir comprobante** ▾ | «Completa tus datos de facturación para emitir.» and **Configurar facturación** |
| No boleta or factura, order not cancelled | **Emitir comprobante** ▾ | **Boleta** and **Factura**. Total S/ 0.00: both disabled with «Este pedido no tiene importe para emitir.» |
| No boleta or factura, order cancelled | **Emitir comprobante** ▾ | **Boleta** and **Factura** disabled with «El pedido está cancelado: no se puede emitir boleta ni factura.» |
| A document in any state | **Imprimir comprobante** | Downloads Yoyos's PDF of that document |
| A document issued before this change | **Imprimir comprobante** | Downloads the provider's PDF, exactly as today |
| The document could not be read | **Emitir comprobante** ▾ | «No pudimos cargar la boleta o factura.» and **Reintentar**; never «no tiene boleta ni factura» |

- **Más acciones** keeps **Descargar XML** for an «Emitida» document and **Comprobar en SUNAT** while SUNAT has not confirmed it; **Comprobar ahora** for «Sin confirmar», as today. «Enviando a SUNAT» and «Rechazada» add nothing.
- **Info line**, the number always complete, followed by the state when it is not plain «Emitida»: «Boleta B001-124 · enviando a SUNAT», «Boleta B001-124 · sin confirmar», «Boleta B001-124» (issued, SUNAT pending or accepted), «Boleta B001-124 · anulada en SUNAT», «Boleta B001-124 · rechazada». A factura reads «Factura F001-37 · …» the same way.
- **Notices under the header.** Every text names the real type and number («la boleta B001-124», «la factura F001-37»); the examples use a boleta. A notice present when the order opens is not announced; one that appears while the order is open is announced politely when it is info and as an alert when it is a warning.
  - **«Rechazada»**, warning alert with the plain reason and the remedy, then «Detalle del rechazo: <provider's text verbatim>» (omitted when there is no text). It stays for good: the order keeps its rejected document.
    - Data refused by the provider or SUNAT: «SUNAT no aceptó la boleta B001-124. No es válida: no la entregues como comprobante. Escríbenos y te enviaremos la boleta que la reemplaza.»
    - Number already used by another system: «El número B001-124 ya estaba usado. Sube el próximo número en Configurar facturación para los siguientes pedidos y escríbenos: te enviaremos la boleta que la reemplaza.», with the **Configurar facturación** link.
    - SUNAT rejected it after it was issued: «SUNAT rechazó la boleta B001-124 después de emitida. No es válida: avísale al comprador y escríbenos: te enviaremos la boleta que la reemplaza.»
  - **No verdict after 24 hours, or sending given up** (document still «Enviando a SUNAT» or «Sin confirmar» 24 hours after it was saved; initial value, adjustable; or Yoyos stopped sending after the last retry, at once, whatever the age), warning alert: «No pudimos enviar la boleta B001-124 a SUNAT. Escríbenos para revisarla.» It is the seller's only signal and carries the remedy. It disappears when the document gets a verdict; a document still «Sin confirmar» keeps being looked up meanwhile.
- **Refresh:** every 10 s while the document is «Enviando a SUNAT», «Sin confirmar» or SUNAT pending, and on opening; paused while the tab is hidden, as today. Changes are announced politely («Boleta B001-124 emitida.»), a rejection or the 24-hour notice as an alert.
- **Dialog «Emitir boleta o factura»:** tabs, buyer block, «Detalle», texts and local errors as today. «Emitiendo…» lasts until Yoyos saves the document, not until the provider answers. After success it closes, focus returns to **Imprimir comprobante**, the PDF downloads and «Boleta B001-124 lista. La estamos enviando a SUNAT.» is announced.
- **«¿Emitir de todos modos?»** keeps the payments and «Entrega por definir» lines; the cancelled-order line disappears, because a cancelled order cannot be issued.
- **Cancel confirmation** (web and mobile): one text for every state except «Rechazada», deliberately, because the document now exists in Yoyos and will be sent whatever its state: web «Este pedido tiene la boleta B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla.»; mobile, which has no type or number, «Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla.». The «sin confirmar… Si se emitió…» variants of today disappear. A «Rechazada» document adds no line.
- **Save confirmation** «Este pedido ya tiene la boleta B001-124» applies to every state except «Rechazada», as today for live receipts.

**Yoyos's PDF** (A4, one page for up to about 25 lines, more pages when needed, Spanish):

- Header: nombre comercial when there is one, razón social, RUC, dirección fiscal; a box with «BOLETA DE VENTA ELECTRÓNICA» or «FACTURA ELECTRÓNICA», the issuer's RUC and «B001-124».
- «Fecha de emisión: 18/12/2026», «Moneda: Soles», «Forma de pago: Contado».
- Buyer: «Cliente: Carla Rojas», «DNI: 45678912» (boleta), or «Razón social», «RUC» and «Dirección» when typed (factura); «Clientes Varios» for a boleta without a buyer.
- Lines: «Cant.», «Unidad», «Descripción», «P. unit.», «Importe». The unit is the one already sent to the provider today: «Unidad» for products and «Servicio» for «Entrega» and the extra fee line, which follow the same rules as today.
- Totals: «Op. gravada S/ 75.42», «IGV (18 %) S/ 13.58», «Total S/ 89.00» and the amount in words «Son: ochenta y nueve con 00/100 soles».
- Footer: «Representación impresa de la boleta de venta electrónica.»; with the provider's answer, the QR and the hash. Without it, no QR, no hash and no placeholder.
- Assumption: these fields cover SUNAT's required content for the printed representation (issuer, type, series and number, date, buyer, quantity, unit, description, unit value, taxable base, IGV, total, amount in words, QR or hash). It is checked against SUNAT's rules in implementation before the first PDF ships; a missing field is added there, not deferred.

## Rules

| Aspect | Behavior |
|---|---|
| Who issues | Any user of the business, from the saved order on the core web. Never automatic. |
| One per order | An order has at most one boleta or factura in any state, «Rechazada» included. Once it exists, **Boleta** and **Factura** are no longer offered. Two simultaneous issues of the same order create one; the other gets «Este pedido ya tiene una boleta o factura.» |
| Cancelled order | Cannot get a new boleta or factura. A document created before the cancellation keeps being sent and stays printable; cancelling does not void it. |
| What blocks issuing | Missing fiscal profile, business not connected to the provider, total S/ 0.00, invalid buyer data, the order changed since the dialog opened, unsaved changes in the view, an existing document, a cancelled order. Payments and «Entrega por definir» only ask for confirmation. |
| Number | Reserved from the series' «Próximo número» when the document is saved; consecutive between simultaneous issues; never reused, never given back once the document exists, never changed by a resend. A document refused before it is saved takes no number. |
| What the document carries | A copy, frozen when it is saved, of the issuer (RUC, razón social, nombre comercial, dirección fiscal), the buyer typed in the dialog, the lines, base, IGV, total, currency, issue date, type, series and number. Editing the order, the billing data or the fiscal profile afterwards changes nothing in the document or its PDF. |
| Issue date | The day the document is saved, in Lima time. Sending it to the provider later does not change it: B001-124 saved at 23:58 on 18/12/2026 and accepted at 00:03 on 19/12/2026 is dated 18/12/2026. |
| Amounts | The order's stored amounts as today: S/ 89.00 → 75.42 + 13.58. If the provider's signed XML has a different base and IGV for the same total, the XML's values replace the stored ones as today; the PDF printed from then on shows them. |
| Which PDF | Every new document prints Yoyos's PDF, in every state. The provider's PDF is never offered for them. Documents issued before this change keep the provider's PDF. |
| QR and hash | Added to the PDF when the provider returns them; a paper printed before keeps no QR. This is accepted. |
| Verdict | Recorded on the document: accepted («Emitida», with SUNAT's state as today) or rejected («Rechazada», with the reason). A rejection never hides or deletes the document. |
| XML, SUNAT checks | **Descargar XML**, **Comprobar en SUNAT** and the scheduled checks of SUNAT's state and missing XML stay as today. |
| Editing the order after issuing | Unchanged: allowed; **Guardar cambios** asks first when it changes products or delivery, for a document in any state except «Rechazada». |

### Sending

| Aspect | Behavior |
|---|---|
| First send | Right after the document is saved, in the background. A failure that certainly happened before the provider received anything (no connection, provider refusing the business's credentials, provider down before accepting the request) is retried up to 3 times, a few seconds apart (initial values, adjustable), with the same number; the document stays «Enviando a SUNAT». Only sends count as attempts. |
| A send without verdict | A deadline, a cut connection or an unreadable answer after the request may have reached the provider makes the document «Sin confirmar». From then on nothing is sent again until the provider's lookup decides. |
| When «not found» allows a resend | Only when the provider's lookup gives an identifiable «not found» for that series and number at least 10 minutes after the last send that may have reached it (initial value, adjustable; the same grace as today). A failed, unreachable or ambiguous lookup, or one sooner than 10 minutes, never allows a resend: the document stays «Sin confirmar» and is looked up again. The resend carries the same document and number; the document goes back to «Enviando a SUNAT». |
| Lookup finds it | The document becomes «Emitida», as today. If the signed XML's total later differs from the document's, it is logged as today and the document stays «Emitida». |
| «Number already used» on the first send | Only possible if another system used the number: «Rechazada», number already used. |
| «Number already used» on a resend | Never a rejection, because it may be Yoyos's own earlier send registered late. The document becomes «Sin confirmar» and the lookup decides as above: found → «Emitida»; not found → looked up again, with no further resend until 10 minutes after this one. |
| Retries and end | Sends are retried at most 3 times (initial value, adjustable), then Yoyos stops sending: the document stays «Enviando a SUNAT» and printable, with no new state and no button; the warning notice appears at once and one error log line is written. Jorge fixes the cause (provider credentials, an outage) and resolves it by hand. A document «Sin confirmar» is different: the provider may already have it, so Yoyos keeps looking it up until there is a verdict, often during the first day (initial value: every 5 minutes), then hourly (initial value, adjustable), with no time limit, and sends it again only after an identifiable «not found» as above; that resend is again a send with its own 3 retries. 24 hours after it was saved, a document still without verdict shows the same notice and logs an error line once. A send that reaches SUNAT outside its deadline ends in «Rechazada» and its manual remedy. This replaces today's rule that «Sin confirmar» checks give up after 24 hours; the permanent doc drops that rule when this draft is promoted. |

### A rejected document

The order keeps its rejected document for good: «Rechazada» in the info line, the warning notice under the header and **Imprimir comprobante** still printing it as the record. Nothing else can be issued for the order through Yoyos.

The manual remedy, with the tools that exist today:

1. The seller sees the notice and writes to Yoyos with the order number. Jorge also finds it in the logs.
2. Jorge reads the reason and gets the corrected data from the seller when the data was at fault (for example the right RUC).
3. Jorge issues the replacement boleta or factura in the provider's panel, inside the business's own company, with a series Yoyos never uses for that business (for example B900 or F900, created there once). Reason: a series Yoyos also uses would take a number Yoyos is about to issue and the next Yoyos document would be rejected as a duplicate.
4. Jorge sends the replacement's PDF to the seller, who hands it to the buyer in the chat.

End state: in Yoyos the order shows the rejected document and its notice indefinitely; the valid replacement exists only in the provider's panel and in the chat. Yoyos does not record it. For a «number already used» rejection the seller also raises «Próximo número» in **Configurar facturación** so the next orders do not collide.

## States

| State | Meaning | What triggers it | What can be done | What the seller sees |
|---|---|---|---|---|
| Enviando a SUNAT | Yoyos created the document; the provider has not received it, or is about to receive a resend | **Emitir boleta** / **Emitir factura**; a resend allowed by the lookup | Print; Yoyos retries the send up to 3 times, then stops | «· enviando a SUNAT»; the warning notice after 24 h, or at once when Yoyos stopped sending |
| Sin confirmar | A send may have reached the provider and no verdict arrived | A send without verdict; «number already used» on a resend | Print; **Comprobar ahora** | «· sin confirmar»; after 24 h the warning notice |
| Emitida | The provider accepted it, with QR, hash and XML | Provider's success, or a lookup that finds it | Print, **Descargar XML**, **Comprobar en SUNAT** while SUNAT is pending | The number alone, or «· anulada en SUNAT» |
| Rechazada | The provider or SUNAT refused it; it is not valid | Provider's refusal (including «number already used» on the first send), SUNAT's later rejection | Print (the record); write to Yoyos | «· rechazada» and the warning notice with the reason |

Transitions: Enviando a SUNAT → Sin confirmar | Emitida | Rechazada; Sin confirmar → Enviando a SUNAT (identifiable «not found» after 10 minutes) | Emitida | Rechazada; Emitida → Rechazada only when SUNAT rejects it. Rechazada is final. SUNAT's confirmation is a line on «Emitida», not a state. «Pendiente» disappears: nothing waits for the provider in front of the seller.

While a send is in flight (normally under 2 seconds, at most about 22) the document is already «Sin confirmar», because that send may reach the provider; a refresh in that moment shows «· sin confirmar» before «Boleta B001-124». It is true and it keeps the rule that nothing is sent again without a lookup.

«Enviando a SUNAT» and «Sin confirmar» stay separate because the task asks the order to show both («en cola» and «por confirmar»): the first means the provider does not have it, the second that it may, and only the second offers **Comprobar ahora**.

Documents that existed before this change keep their provider PDF and are shown with these states: a «Pendiente» one is looked up as today after 60 s and becomes «Sin confirmar», «Emitida» or «Rechazada»; a «Rechazada» one counts as the order's document, **Emitir de nuevo** is not offered and it shows the new rejection notices of «Screens» (today's «…emítela de nuevo» and «…emite una nueva» disappear, since that action no longer exists). Reason they exist: the task (founder, 2026-12-18) states there are issued receipts in production.

## When something fails

| Situation | What the seller sees | What they can do |
|---|---|---|
| Document saved (success) | Dialog closes, PDF downloads, «Boleta B001-124 lista. La estamos enviando a SUNAT.» | Print again with **Imprimir comprobante** |
| Buyer data, fiscal profile or series refused by Yoyos | Dialog open, typed data intact, the field marked with its message, as today | Correct and emit again |
| Business not connected to the provider | Dialog open; «La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.»; no number taken | Write to Yoyos |
| Order changed while issuing | Dialog open, buyer intact, «Detalle» refreshed and «El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.» | Review and emit again |
| Order already has a boleta or factura | Dialog closes; «Este pedido ya tiene una boleta o factura.»; the header refreshes | Print the existing one |
| Order cancelled while the dialog was open | Dialog closes; «El pedido está cancelado: no se puede emitir boleta ni factura.»; no number taken | — |
| Request never left the browser | «No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.», dialog intact | Emit again; never two documents |
| Request left, no answer from Yoyos (in doubt) | «No sabemos si se creó la boleta. Verificando…»; the view reads the order again: with a document it shows it and **Imprimir comprobante**; without one the dialog stays with **Emitir boleta** | Emitting again with the same dialog attempt returns the same document |
| Document saved but its PDF download fails | The document exists; «No se pudo descargar el PDF. Inténtalo de nuevo.» under the header | **Imprimir comprobante** |
| Provider slow, down or refusing the business's credentials | «· enviando a SUNAT»; once the 3 retries fail «No pudimos enviar la boleta B001-124 a SUNAT. Escríbenos para revisarla.» | Print; write to Yoyos; Yoyos stops sending and Jorge resolves it by hand |
| Provider received it but did not answer | «· sin confirmar» | **Comprobar ahora**; «No pudimos comprobarlo. Inténtalo en unos minutos.» when the check fails |
| A resend answered «number already used» | «· sin confirmar», never «rechazada» | **Comprobar ahora** |
| Provider or SUNAT rejects it | «· rechazada» and the warning notice with reason | Write to Yoyos; Jorge issues the replacement outside Yoyos |

While a document exists, in any state, nothing else can be issued for the order. A late answer only refreshes the header.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
|---|---|---|---|
| Any user of the business on the web | The document, its PDF, XML and state, of its own company only | Issue, print, download, check | See another company's documents; see the provider's name, tokens, links or payload; issue a second document for the order |
| Seller on mobile | The cancel line only | Cancel the order | Issue, print or see the number |
| Buyer | Nothing in Yoyos; receives the PDF from the seller | — | See the document in the checkout |
| Founder | Structured logs with company, order, document, number, stage, result and reason; the provider's panel of each business | Issue a replacement outside Yoyos; fix the cause of a document still sending after 24 hours | Record the replacement in Yoyos |

Logs never contain tokens, the payload, the buyer's name or document, links, QR, hash or amounts. A document of another company answers as if it did not exist.

## Information that is kept

- **Copied and fixed when the document is saved:** issuer data, buyer typed in the dialog, lines with their unit, base, IGV, total, currency, issue date, type, series and number. Later changes to the order, its billing data or the fiscal profile never reach it.
- **Added later, once:** the provider's verdict, QR, hash, signed XML and SUNAT's state and code. The base and IGV may be replaced by the signed XML's, as today.
- **The PDF** is Yoyos's rendering of that copy plus the QR and hash when they exist. Assumption: it is drawn again each time it is printed rather than stored, since the copy does not change; to be resolved in implementation.
- **Not kept:** the provider's PDF for new documents; any record of a replacement Jorge issues outside Yoyos.
- **What already existed:** documents issued before this change are not redrawn or converted; they keep the provider's PDF.

## Vocabulary

- **boleta o factura / comprobante:** unchanged from [Electronic invoicing](../electronic-invoicing.md#vocabulary).
- **«Enviando a SUNAT»:** the document exists in Yoyos, is printable and the provider does not have it yet. The interface says SUNAT, never the provider's name.
- **«Sin confirmar»:** unchanged meaning: Yoyos does not know whether the provider has it. Not a failure.
- **«Rechazada»:** the provider or SUNAT refused it; the document stays as a record, not valid.
- **replacement:** the boleta or factura Jorge issues outside Yoyos for an order whose document was rejected. Never shown in Yoyos.
- **document:** used in this draft for the boleta or factura Yoyos creates; never shown.

## Closed decisions

| Decision | Why |
|---|---|
| Issuing is started by the seller from the order, never on payment | Founder, 2026-12-18 |
| Yoyos generates every PDF; the provider's PDF is no longer printed, downloaded or handed over | Founder, 2026-12-18: the seller hands it over at once |
| An order has at most one boleta or factura; once it exists, no other is issued (the later nota de venta is another document) | Founder, 2026-12-18 |
| Issuing does not wait for the provider; delivery is in the background; what Yoyos can check is refused in the dialog; provider failures go to structured logs | Founder, 2026-12-18 |
| The PDF is handed over without QR until the provider returns it; reprints include it | Founder, 2026-12-18 |
| The document's copy of the order freezes when it is issued | Founder, 2026-12-03 and 2026-12-18 |
| Cancelling does not void a document; a cancelled order gets no new one | Founder, 2026-12-18 |
| XML, «Comprobar en SUNAT» and the scheduled checks stay | Founder, 2026-12-18 |
| Supersedes the 2026-12-03 rules that a cancelled order can be issued after «¿Emitir de todos modos?» and that a rejected receipt is not live and can be issued again with the next number (**Emitir de nuevo**) | Founder decisions 3 and 7 of 2026-12-18 |
| Supersedes the 2026-12-01 rule that a receipt in doubt is never sent again: it is resent with the same number only after an identifiable «not found» at least 10 minutes after the last send | The document now exists in Yoyos before any send; a lookup before every resend and a never-changing number keep one valid document |
| A rejected document stays the order's only one; the replacement is issued by Jorge outside Yoyos | Review gate round 1, within decision 3 |
| Lookups of a «Sin confirmar» document never stop until a verdict, replacing the 24-hour give-up of those checks; after 24 hours the seller sees a warning that asks them to write | Review gate round 2: no extra state or button for a rare multi-day outage |
| Sends are retried at most 3 times by the event job system; when the last retry fails Yoyos stops sending, shows the warning notice at once, logs one error line and Jorge resolves it by hand. Supersedes the gate's «no end» for sends (not for lookups) | Founder, 2026-12-18 |

## Questions decided by the review gate

1. **A document the provider or SUNAT rejects: does the order stay with it as its only boleta or factura?** Answer: option (1), the rejected document stays as the order's only one and **Emitir de nuevo** disappears; conditional on the manual remedy and end state, now written in «A rejected document». Decided by: reviewer, review gate round 1. Reason: it is what decision 3 and the task's out-of-scope say, it keeps «one per order» simple to check, and re-issuing with a new number belongs with credit notes and voiding. Discarded: (2) a rejection frees the order and the seller issues again with the next number, as on 2026-12-03; it contradicts decision 3 and brings re-issuing into scope.
2. **The PDF of a «Rechazada» document: is it marked as not valid?** Answer: option (1), same PDF, no mark; the order view says it is not valid. Decided by: reviewer, review gate round 1. Reason: the buyer already got the paper at issue time, before any rejection, so a mark on reprints does not prevent the real risk; the notice next to **Imprimir comprobante** already says it is not valid. Discarded: (2) «No válido: rechazado por SUNAT» across reprints; one more PDF variant that protects little.

Both answers were confirmed by the reviewer when the gate approved the draft in round 3, with no objections to the agent's decisions below.

### Agent decisions accepted by the review gate

- New visible state «Enviando a SUNAT» for a document the provider does not have yet; «Pendiente» disappears.
- Sending and lookups never stop until a verdict, every 5 minutes the first day and hourly after; no extra state or button.
- A resend is allowed only after an identifiable «not found» at least 10 minutes after the last send; «number already used» on a resend is «Sin confirmar», never a rejection; a document found by the lookup is «Emitida», as today.
- The replacement for a rejected document is issued by Jorge in the provider's panel with a series Yoyos never uses for that business; the order keeps «Rechazada» for good.
- The 24-hour notice is a warning, «No pudimos enviar la boleta B001-124 a SUNAT. Escríbenos para revisarla.», for a document still «Enviando a SUNAT» or «Sin confirmar»; «Rechazada» is also a warning.
- The PDF lines carry a unit column («Unidad» for products, «Servicio» for delivery and the fee).
- The info line always shows the number, with «· enviando a SUNAT», «· sin confirmar» or «· rechazada» after it.
- Yoyos's PDF is A4, like the provider's today, with the amount in words and «Representación impresa de la boleta de venta electrónica.».
- **Imprimir comprobante** works in every state, «Rechazada» included.
- The business's credentials refused by the provider leave the document «Enviando a SUNAT» and are logged; the seller sees no different message.
- The issue date is the day the document is saved, not the day the provider accepts it.
- The cancel confirmations (web and mobile) use one text for every state except «Rechazada»; a «Rechazada» document adds no line.
- The save confirmation «Este pedido ya tiene la boleta B001-124» applies to every state except «Rechazada».
- Documents issued before this change keep the provider's PDF; **Emitir de nuevo** disappears and a legacy «Rechazada» shows the new rejection notices.

### Deferred items with real risk

To become Todoist tasks only if the founder asks:

- **Issuing a replacement through Yoyos after a rejection.** Every rejection leaves a sale whose valid boleta or factura exists only in the provider's panel and the chat, and depends on Jorge acting by hand.
- **Alerts on failures** (Todoist «Observabilidad de boletas y facturas que fallan, para actuar rápido»). Until then a rejection or a document without verdict after 24 hours is known only when the seller writes or Jorge reads the logs.
- **Credit notes, voiding and the daily summary of boletas** (Todoist «Evaluar notas de crédito, anulación y resumen diario de boletas en facturación»).

## Acceptance criteria

1. «Pedido #1042» (S/ 89.00, Carla Rojas, DNI 45678912 in its billing data) without a boleta: the seller presses **Emitir boleta** with the provider not answering; within 2 s the dialog closes, a PDF downloads with «BOLETA DE VENTA ELECTRÓNICA», «B001-124», 18/12/2026, Carla Rojas, DNI 45678912, each line with quantity, unit and description, «Op. gravada S/ 75.42», «IGV (18 %) S/ 13.58», «Total S/ 89.00», the amount in words, no QR, and the info line reads «Boleta B001-124 · enviando a SUNAT».
2. The provider then accepts B001-124: the info line reads «Boleta B001-124» and **Imprimir comprobante** downloads Yoyos's PDF now with the QR and the hash; the provider's PDF is never downloaded.
3. After issuing B001-124, the seller changes the order to S/ 120.00 and edits the fiscal address; **Imprimir comprobante** still shows S/ 89.00 and the old address.
4. Two tabs press **Emitir boleta** and **Emitir factura** on «Pedido #1042» at the same time: one document is created; the other tab gets «Este pedido ya tiene una boleta o factura.» and no number is taken for it.
5. The provider times out on B001-124: the document is «Sin confirmar»; a lookup 3 minutes later that answers «not found» does not resend; a lookup 10 minutes after the send that finds it makes it «Emitida» without a second send; one that answers an identifiable «not found» resends it as B001-124, never as B001-125.
6. The resend of B001-124 gets «number already used» because the first send registered late: the document becomes «Sin confirmar», never «Rechazada»; the next lookup finds it and it becomes «Emitida».
7. The first send of B001-125 gets «number already used» because another system issued B001-125: «Rechazada» with «El número B001-125 ya estaba usado…» and the **Configurar facturación** link.
8. The provider is down for a few seconds only: the send is retried, B001-124 becomes «Emitida» and there is a single document at the provider.
9. The provider refuses the business's credentials, or is down, through all 3 retries: Yoyos stops sending; B001-124 stays «Enviando a SUNAT» and printable, with no button; at once the order shows «No pudimos enviar la boleta B001-124 a SUNAT. Escríbenos para revisarla.» and one error log line is written. A document «Sin confirmar» at the same time keeps being looked up and becomes «Emitida» when the lookup finds it. Jorge resolves B001-124 by hand.
10. The provider refuses F001-37 for an inactive RUC: the info line reads «Factura F001-37 · rechazada», the notice shows «SUNAT no aceptó la factura F001-37… te enviaremos la factura que la reemplaza.» and «Detalle del rechazo: …», **Imprimir comprobante** still works, **Emitir comprobante** is not offered, and a log line carries company, order, document, number, stage, result and reason without the buyer's name or document. A week later the order still shows the same.
11. A boleta above S/ 700.00 without a buyer: the dialog marks the buyer fields, nothing is created and no number is taken.
12. «Pedido #1043» is cancelled: **Boleta** and **Factura** are disabled with «El pedido está cancelado: no se puede emitir boleta ni factura.». The seller had the dialog of «Pedido #1044» open when someone else cancelled it: **Emitir boleta** closes the dialog with the same text and no number is taken. «Pedido #1042», cancelled after B001-124 was created, keeps sending and printing it, and its cancel confirmation read «Este pedido tiene la boleta B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla.» while it was «Sin confirmar».
13. B001-124 saved at 23:58 on 18/12/2026 and accepted at 00:03 on 19/12/2026 shows «Fecha de emisión: 18/12/2026» on every PDF.
14. The seller presses **Emitir boleta** and the connection drops before the answer: after reloading, the order shows B001-124 and **Imprimir comprobante**, or **Emitir comprobante** if nothing was created; pressing **Emitir boleta** again in the same dialog never creates B001-125.
15. An order with a boleta issued before this change keeps showing its number and downloads the provider's PDF; an older order whose receipt was «Rechazada» does not offer **Emitir de nuevo** and shows the new rejection notice.
16. **Descargar XML**, **Comprobar en SUNAT** and the scheduled checks work on documents created through the new flow.
