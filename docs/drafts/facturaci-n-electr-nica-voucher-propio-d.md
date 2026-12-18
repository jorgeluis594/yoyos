# Nota de venta and the sale document: product definition

**Status:** definition ready to implement, 2026-12-18. Founder change to PR #596 (integration branch `facturaci-n-electr-nica-voucher-propio-d`, Todoist 6jCMGg6H5FwCJqqV). It extends what [Electronic invoicing](../electronic-invoicing.md) describes today (own boleta and factura issued from the order, Yoyos's own PDF, delivery to Factpro in the background with 3 retries, states «Enviando a SUNAT», «Sin confirmar», «Emitida», «Rechazada», no error notices to the seller). Everything that document says about boletas and facturas stays unless this draft says otherwise.

## Problem and situation

A small business that sells through WhatsApp closes a sale and the buyer asks for «algo que diga lo que compré»: a paper with the products, the total and the business's name. Many of these businesses have no RUC with electronic invoicing, or do not want to issue a boleta for every sale; today they write the nota de venta by hand in a talonario, or make it in Word, or send a screenshot of the order. The numbering is kept in the seller's head and the paper does not match the order in Yoyos. Businesses that do issue boletas often hand a nota de venta at delivery and issue the boleta or factura later, when the buyer asks for it; in Yoyos that order can only have a boleta or factura, so the nota de venta lives outside.

## Goal

The seller issues a numbered nota de venta from the order in Yoyos, prints its PDF at once and sends it in the chat, without needing electronic invoicing, and can still issue a boleta or factura for the same order later.

Hypothesis: if it works, businesses without electronic invoicing start issuing notas de venta from Yoyos instead of a talonario; it would show in the number of notas de venta per active business per week.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller closing a sale in the chat, the buyer asking for a paper | Issue the nota de venta in seconds and send the PDF | Core web, saved order view (also in the phone's browser) |
| Seller who gave a nota de venta and is later asked for a boleta or factura | Issue the tax document for the same order | Core web, saved order view |
| Seller setting up the business | Choose the nota de venta series and its next number | Core web, Configuración → Facturación electrónica |
| Buyer | Receive the PDF in the chat | Outside Yoyos (the seller sends it) |

## First-version scope

- One common concept, the **sale document**, with three kinds: boleta, factura and nota de venta. Boleta and factura are **tax documents**; the nota de venta is not.
- Everything about SUNAT and the provider (states, delivery in the background, retries, lookups, SUNAT's answer, XML, **Comprobar en SUNAT**, **Comprobar ahora**, **Descargar XML**) applies only to tax documents. A nota de venta is never sent anywhere.
- Issuing a nota de venta from the saved order view on the web, with Yoyos's own PDF printed at once and a frozen copy of what it says.
- A nota de venta series with its next number, per company, configurable in Configuración → Facturación electrónica, with a default that works without configuring anything.
- An order can have at most one nota de venta and at most one tax document; the nota de venta comes first.
- The existing boletas and facturas, including the ones issued in production, become sale documents of their kind with all their data, states, numbers and PDFs. Nothing is deleted and nothing changes for the seller.

## Out of this version

- **Voiding a nota de venta.** Allowed in the business; it arrives with voiding in general. Trigger: the founder schedules voiding (credit notes for tax documents, voiding for notas de venta). Until then a mistaken nota de venta stays on the order.
- **Editing a nota de venta.** Never: like boletas and facturas, a document is voided and issued again, not edited.
- **Issuing, viewing or downloading on mobile.** Same trigger as boletas and facturas: sellers asking to issue from the phone.
- **Converting a nota de venta into a boleta or factura** (copying its buyer or content). The boleta or factura is issued from the order as usual.
- **A list of documents, filters by document, reports of notas de venta.**
- **More than one nota de venta series per company, a ticket (80 mm) format, sending the PDF from Yoyos.**

## Flow

Usual path, nota de venta:

1. The seller opens «Pedido #1042» (saved, not cancelled, with something to invoice) and presses **Emitir comprobante** ▾ → **Nota de venta**.
2. If confirmed payments do not cover the total or the delivery is «Entrega por definir», the existing confirmation «¿Emitir de todos modos?» opens first with the same reasons; its payment line says «La nota de venta se emite por el total.».
3. The dialog «Emitir nota de venta» opens with «Cliente» prefilled with the order customer's name and the read-only «Detalle».
4. **Emitir nota de venta**: Yoyos saves the document with the next number of the series, the dialog closes and the PDF downloads. The info line shows «Nota de venta NV01-15».
5. The seller sends the PDF in the chat.

Later boleta or factura for the same order:

1. The buyer asks for a boleta. The seller opens the order; the receipt button still offers **Boleta** and **Factura**.
2. The boleta is issued exactly as today. The nota de venta stays on the order, unchanged.

Alternative paths:

- Abandoning the dialog: nothing is kept and no number is taken.
- Uncertain answer: the view reads the order again before offering to repeat (see «When something fails»).

## Screens

**Saved order view → header** ([Order view](../order-view.md#saved-order-header)). There is still no receipt card: the documents live in the receipt button, **Más acciones** and the info line.

| Documents of the order | Receipt button | What it offers |
| --- | --- | --- |
| None, order not cancelled | **Emitir comprobante** ▾ | **Boleta**, **Factura** and **Nota de venta**. Total S/ 0.00: the three disabled with «Este pedido no tiene importe para emitir.». Without a complete fiscal profile, **Boleta** and **Factura** are replaced by «Completa tus datos de facturación para emitir boleta o factura.» and **Configurar facturación**; **Nota de venta** stays enabled |
| None, order cancelled | **Emitir comprobante** ▾ | The three disabled with «El pedido está cancelado: no se puede emitir un comprobante.» |
| Only a nota de venta, order not cancelled | **Emitir comprobante** ▾ | **Boleta** and **Factura** as in the first row, plus **Imprimir nota de venta** |
| Only a nota de venta, order cancelled | **Imprimir nota de venta** | Downloads its PDF |
| A boleta or factura (with or without a nota de venta) | **Imprimir comprobante** | Downloads the boleta or factura, unchanged |
| The documents could not be read | **Emitir comprobante** ▾ | «No pudimos cargar los comprobantes.» and **Reintentar** |

- **Más acciones** adds **Imprimir nota de venta** when the order has a nota de venta and a boleta or factura. The tax items (**Descargar XML**, **Comprobar en SUNAT**, **Comprobar ahora**) are unchanged and never appear for a nota de venta.
- **Info line:** «Nota de venta NV01-15», complete, never with a state. With a later tax document both appear, tax document first: «Boleta B001-124 · enviando a SUNAT · Nota de venta NV01-15». Below 640 px they wrap as the rest of the line, a separator never starting a line.
- **Refresh:** a nota de venta has nothing to wait for; the 10 s refresh runs only for a tax document that needs it, as today.
- Unsaved changes hide the receipt button as today, so no document is issued from an unsaved order.

**Dialog «Emitir nota de venta»** (modal; full screen below 640 px). A separate dialog from «Emitir boleta o factura», because it has no tabs, no buyer document rules and no IGV.

- «Cliente» (optional, up to 200 characters): prefilled with the order customer's name; empty prints «Público general». Help text: «Así aparecerá en la nota de venta.».
- «Detalle», read-only: the same lines as a boleta (one per item, «Entrega» and the paid-in-checkout fee when above S/ 0.00, items at S/ 0.00 left out), then «Total», «Se emitirá con la serie NV01.» and «Fecha de emisión». No «Op. gravada» and no «IGV».
- **Emitir nota de venta** shows «Emitiendo…» and disables **Cancelar**, Esc and the close icon until Yoyos answers. After issuing: the dialog closes, the PDF downloads, focus returns to the receipt button and «Nota de venta NV01-15 lista.» is announced.
- Closing before issuing keeps nothing.

**Configuración → Facturación electrónica.** A new card «Nota de venta», below «Series», with its own **Guardar**, because it does not depend on the business data: a business without RUC changes its series without filling the rest.

- Fields «Serie» (prefilled «NV01») and «Próximo número» (prefilled with the next number of the series).
- Help text: «La serie y el número con los que Yoyos numera tus notas de venta.».
- Errors next to the field, typed values kept: «La serie tiene 4 letras o números y no empieza con B ni F.»; «Debe ser mayor que 15, la última que emitiste con NV01.».
- Saved: «Serie de nota de venta guardada.». Save failed: form intact, «No se guardó. Inténtalo de nuevo.». Save in doubt: the card reads the series again and compares; repeating a save is harmless.
- Leaving with unsaved changes in either card asks «¿Descartar los cambios?», as today.
- The page's state messages about boletas and facturas («Aún no puedes emitir boletas ni facturas…») are unchanged; they do not concern the nota de venta.

**Nota de venta PDF** (A4, Spanish, Yoyos's own, the same drawing approach as the boleta):

- Header: nombre comercial or razón social, RUC and fiscal address when the fiscal profile has them; otherwise the business name in Yoyos alone.
- Box «NOTA DE VENTA» with the number «NV01-15».
- «Fecha de emisión», «Cliente» («Público general» when empty).
- Lines «Cant.», «Descripción», «P. unit.», «Importe»; «Total» and «Son: ochenta y nueve con 00/100 soles».
- Footer: «Este documento no es un comprobante de pago.».
- No QR, no hash, no IGV breakdown, no «Representación impresa…» text.

**Save confirmation on the saved order** ([Order view](../order-view.md#what-can-change-when)): when the save changes the products or replaces the delivery and the order has a nota de venta but no live tax document, the same dialog asks, naming it: «Este pedido ya tiene la nota de venta NV01-15» / «Si guardas los cambios, la nota de venta no cambia.». With a live tax document it names the tax document, as today.

## Rules

| Aspect | Behavior |
| --- | --- |
| Kinds | A sale document is a boleta, a factura or a nota de venta. Boleta and factura are tax documents; the nota de venta is not. |
| Tax part | States, background delivery, retries, lookups, SUNAT's answer, XML, the order's receipt lock and every provider check apply only to tax documents. A nota de venta has no state and is never sent to SUNAT or the provider. |
| How many per order | At most one nota de venta and at most one tax document (boleta or factura, any state, «Rechazada» included). |
| Order between kinds | A nota de venta can be issued only while the order has no document. A boleta or factura can be issued whether or not the order has a nota de venta. Example: «Pedido #1042» gets NV01-15 on Monday and B001-124 on Wednesday; «Pedido #1043» with F001-37 offers no **Nota de venta**. |
| When it can be issued | The order is saved without unsaved changes, not cancelled, and has something to invoice (at least one line and a total above S/ 0.00). Checked in the order: existing document → cancelled → nothing to invoice. Payments and delivery do not block; they only trigger «¿Emitir de todos modos?». |
| Configuration needed | None beyond what makes the receipt button exist (invoicing switched on and a company in Peru). A nota de venta needs neither the fiscal profile nor the provider connection. |
| Series | One per company. Four letters or digits, not starting with B or F (those mark boletas and facturas). Every company starts with «NV01» and next number 1. Changing the series starts from the number typed. |
| Numbering | Each nota de venta takes the next number of the series when it is saved; two simultaneous issues get consecutive numbers. A number is never reused or given back; gaps are not filled. «Próximo número» can be raised at any time, never set at or below the last one used in that series. |
| Content (frozen) | Issuer (as described for the PDF), «Cliente» typed in the dialog, lines with quantity, unit price and line total, total, currency (soles), issue date, series and number. Editing the order, the customer, the fiscal profile or the business name afterwards changes nothing in the nota de venta or its PDF. |
| Issue date | The day it is saved, in Lima time. |
| Amounts | The order's stored amounts; issuing never changes them. The lines are a boleta's, so the total equals the order total paid in the checkout (a fee paid at destination never appears). |
| Relation to a later tax document | None. The boleta or factura is issued from the order as it is then, with its own buyer data (prefilled from the order's billing data, as today), number and content. The nota de venta is neither voided nor modified. |
| Cancelling the order | Allowed; the nota de venta stays, keeps its number in the info line and stays printable. The cancel confirmation adds no line for it (nothing is sent anywhere). A cancelled order gets no new document of any kind. |
| Editing the order | Allowed; the nota de venta does not change. The web save asks first as described under «Screens». |
| Editing a nota de venta | Never. |
| Existing documents | Every existing boleta and factura becomes a sale document of its kind with the same data, state, number, PDF source and XML; their behavior does not change. No existing order has a nota de venta. |

## States

A nota de venta has no lifecycle in this version: it exists from the moment it is saved and is final. Voiding, when it arrives, will add the only transition. Tax documents keep the four states of [Electronic invoicing · Receipt states](../electronic-invoicing.md#receipt-states) unchanged.

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| Success | Dialog closes, PDF downloads, «Nota de venta NV01-15 lista.»; info line shows the number | Send the PDF; **Imprimir nota de venta** later |
| Order already has a nota de venta | Dialog closes; «Este pedido ya tiene una nota de venta.»; the header refreshes; no number taken | **Imprimir nota de venta** |
| Order got a boleta or factura while the dialog was open | Dialog closes; «Este pedido ya tiene una boleta o factura.»; the header refreshes; no number taken | **Imprimir comprobante** |
| Order cancelled while the dialog was open | Dialog closes; «El pedido está cancelado: no se puede emitir un comprobante.»; no number taken | Nothing |
| Order changed since opening | Dialog stays open with «Cliente» intact, «Detalle» refreshed and «El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.» | Issue again |
| No amount to invoice any more | «Este pedido no tiene importe para emitir.» | Close |
| Never left the browser | «No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.» | Issue again; never creates two |
| Left the browser, no answer | «No sabemos si se creó la nota de venta. Verificando…»; the view reads the order again: with a nota de venta it shows it and **Imprimir nota de venta**; without one the dialog stays | Issue again with the same dialog attempt returns the same document |
| PDF download fails | «No se pudo descargar el PDF. Inténtalo de nuevo.» under the header | **Imprimir nota de venta** again |
| Saving the series fails or is refused | See the settings card above | Correct and save again |

Only the answer to the visible attempt changes the dialog; a late answer only refreshes the header.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Any user of the company (Yoyos has no roles) | The company's documents and series | Issue, print, change the series | See or act on another company's documents (answers as if they did not exist) |
| Buyer | The PDF the seller sends in the chat | — | See documents in checkout or through any link |
| Mobile app | Nothing about the nota de venta | — | Issue or print any document |

The nota de venta's «Cliente» is personal data: never logged and never sent to the assistants or MCP, like the buyer of a boleta.

## Information that is kept

- **Frozen with the nota de venta:** issuer, «Cliente», lines, total, currency, issue date, series and number (what was agreed with the buyer). Its PDF is drawn from that copy on every download and never stored.
- **Shown current:** nothing; the series and next number shown in settings are configuration, not part of an issued document.
- **Per company:** the nota de venta series and its next number, created with «NV01» and 1 for every company, including those that already exist.
- **Existing data:** every boleta and factura already issued, in production included, is converted into a sale document of its kind and keeps all its data. Nothing is deleted.
- How the common sale document and the tax-only part are stored: [technical design](facturaci-n-electr-nica-voucher-propio-d-technical.md).

## Vocabulary

- **sale document:** internal name of the common concept (boleta, factura or nota de venta). Never shown; the interface always names the kind and number.
- **tax document:** a boleta or a factura, the kinds that go to SUNAT. Never shown.
- **nota de venta:** an internal sale document Yoyos numbers and prints; not a comprobante de pago. Shown as «Nota de venta NV01-15».
- **comprobante:** the header button's word («Emitir comprobante», «Imprimir comprobante», «Comprobante» below 640 px) for any kind; **Imprimir comprobante** prints the tax document.

## Closed decisions

| Decision | Why |
| --- | --- |
| One common concept, the sale document, with kinds boleta, factura and nota de venta; only boleta and factura are tax documents | Founder decision 2026-12-18: one model, the tax part where it applies |
| SUNAT and the provider apply only to tax documents | The nota de venta is internal |
| At most one tax document per order, any state; a nota de venta does not count toward it | Founder decision 2026-12-18, keeping «una orden, un comprobante» for tax documents |
| The nota de venta has its own configurable series and numbering | Founder decision 2026-12-18 |
| Issued from the order, own PDF, frozen copy, no editing | Same guarantees as boleta and factura: the paper prints the same every time |
| A cancelled order gets no new document | Founder decision, extended to the nota de venta |
| No error notices to the seller | Founder decision 2026-12-18; a nota de venta has no failure after it is saved |
| Existing boletas and facturas are converted, never deleted | Production has issued documents |
| Voiding a nota de venta is out of this version | Founder decision 2026-12-18 |

## Acceptance criteria

1. «Pedido #1042», total S/ 89.00, no documents, company without fiscal profile: **Emitir comprobante** ▾ shows **Nota de venta** enabled and the «Completa tus datos de facturación para emitir boleta o factura.» line; issuing with «Cliente» «Carla Ríos» downloads a PDF «NOTA DE VENTA NV01-1» with the business name, «Carla Ríos», the lines, «Total S/ 89.00» and «Este documento no es un comprobante de pago.», and no IGV, QR or hash.
2. The same order then gets a boleta: **Boleta** opens the usual dialog, B001-124 is issued and sent as today, the info line reads «Boleta B001-124 · enviando a SUNAT · Nota de venta NV01-1», **Imprimir comprobante** prints the boleta and **Más acciones** → **Imprimir nota de venta** prints the nota de venta unchanged.
3. «Pedido #1043» with F001-37: the receipt button is **Imprimir comprobante** and no **Nota de venta** is offered anywhere.
4. «Pedido #1044» with NV01-2 and no tax document: **Emitir comprobante** ▾ offers **Boleta**, **Factura** and **Imprimir nota de venta**, not **Nota de venta**.
5. Two tabs issue a nota de venta for «Pedido #1045» at the same time: one gets NV01-3, the other closes with «Este pedido ya tiene una nota de venta.» and NV01-4 is still free for the next order.
6. A cancelled order without documents: the three items disabled with «El pedido está cancelado: no se puede emitir un comprobante.». A cancelled order with NV01-5: **Imprimir nota de venta** still downloads it; cancelling it showed no nota de venta line.
7. After issuing NV01-6 with «Carla Ríos», the seller changes the order's products, confirms «Este pedido ya tiene la nota de venta NV01-6», and renames the business: printing NV01-6 again gives the same PDF as the first time.
8. The seller sets the series to «NV02» with next number 50 and saves only that card: the next nota de venta is NV02-50. Typing «B002» shows «La serie tiene 4 letras o números y no empieza con B ni F.»; typing 10 for NV02 after NV02-50 was issued shows «Debe ser mayor que 50, la última que emitiste con NV02.».
9. The issue answer is lost after Yoyos saved NV01-7: the dialog shows «No sabemos si se creó la nota de venta. Verificando…», then the header shows **Imprimir nota de venta**; pressing **Emitir nota de venta** again with the same attempt returns NV01-7, never NV01-8.
10. A nota de venta never appears in the provider delivery, the SUNAT checks, the order's receipt lock or the mobile cancel line; no log of SUNAT delivery is written for it.
11. After the release, every boleta and factura issued before keeps its number, state, PDF and XML, and the order view shows them exactly as before.
12. With invoicing switched off, or a company outside Peru, no receipt button and no «Nota de venta» card exist.

## Questions decided by the review gate

The founder confirms these in the final pull request.

1. **Can a nota de venta be issued for an order that already has a boleta or factura?** Answer: no; a nota de venta only while the order has no document (option 1). Decided by the review gate (coordinator), 2026-12-18. Reason: the boleta or factura already is the buyer's paper, and the header has one combination less to show. Discarded: allowing it in any order, which added **Nota de venta** next to **Imprimir comprobante** for orders with a tax document and one more combination in the header and info line.

Approved by the founder as written (formerly «Decided unless objected»):


- At most one nota de venta per order.
- A cancelled order gets no nota de venta; an existing one stays printable and the cancel confirmation adds no line for it.
- A nota de venta needs no fiscal profile and no provider connection; it exists wherever the receipt button exists (invoicing switched on, company in Peru).
- Default series «NV01» starting at 1 for every company, existing ones included; the series is four letters or digits not starting with B or F, and is changed in its own card «Nota de venta» with its own **Guardar** in Configuración → Facturación electrónica.
- The PDF header uses the fiscal profile's data when there is one, otherwise the business name in Yoyos; it carries no IGV breakdown, QR or hash, and the footer «Este documento no es un comprobante de pago.».
- The dialog asks only «Cliente» (optional, prefilled with the order customer's name, «Público general» when empty); no buyer document.
- No receipt card: the nota de venta lives in the header. The receipt button offers **Nota de venta** next to **Boleta** and **Factura**; with only a nota de venta it keeps offering **Boleta** and **Factura** plus **Imprimir nota de venta**; with a tax document **Imprimir comprobante** prints the tax document and **Más acciones** adds **Imprimir nota de venta**. The info line shows both numbers, tax document first.
- «¿Emitir de todos modos?» also precedes a nota de venta, with «La nota de venta se emite por el total.».
- The web save confirmation also names a nota de venta when the order has no live tax document.
- The cancelled-order text of the menu becomes «El pedido está cancelado: no se puede emitir un comprobante.» because it now covers the three kinds.
- The nota de venta has the same lines as a boleta (items at S/ 0.00 left out) so both papers of one order show the same detail.
