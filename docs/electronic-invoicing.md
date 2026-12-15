# Electronic invoicing

A company in Peru issues boletas and facturas from its orders through its own company in [Factpro](https://docs.factpro.la), which Yoyos creates for it with the founder's Factpro account token when the business first saves its fiscal data (see «Business onboarding at the provider»). Yoyos is not a PSE: each business issues with its own company token, and Yoyos issues on nobody's behalf. The seller never enters a token and never sees the provider's name. Issuing, viewing and downloading are web only; mobile reads the receipt state only for the cancel line and checkout never sees the receipt.

Code: `apps/core/src/features/invoicing` (profile, series, receipts, Factpro adapter, checks). Orders owns `Order.receiptLock` ([Orders](orders.md#orders-with-a-receipt)). Contracts and schemas: `shared/contracts/orders.ts` (`receiptLock`), the Prisma schema and `features/invoicing/presentation/schemas.ts`.

## Vocabulary

- **boleta o factura:** the electronic receipt issued from an order; copy names the type («la boleta B001-124») when known; the generic noun is «comprobante electrónico».
- **comprobante:** the word of the order header's receipt button («Emitir comprobante», «Imprimir comprobante», «Comprobante») for the boleta or factura. The buyer's payment proof is «captura» in the payment rows («Ver captura»). Reason: the header needs one short word for either type, and the payment proof is a screenshot of the transfer. The payment dialogs that say «Comprobante de pago» are unchanged.
- **datos de facturación:** two meanings, kept apart by place. The company's fiscal profile is the page «Facturación electrónica» and the link **Configurar facturación**. The buyer's billing data on an order (document, number, name or razón social, fiscal address) is «Datos de facturación» in **Editar cliente** ([Order view · Billing data](order-view.md#billing-data)).
- **live:** «Pendiente», «Emitida» or «Sin confirmar». A live receipt does not freeze the order. Internal term, never shown.
- **«Sin confirmar»:** Yoyos does not know whether Factpro issued it. Not a failure.
- **«SUNAT: por confirmar»:** an issued receipt SUNAT has not confirmed; it can already be sent to the buyer.
- **«Clientes Varios»:** the buyer of a boleta issued without a document.
- `boleta` and `factura` are Peru's names for the two receipt kinds of the general model, `consumer` and `business` (field `receiptKind`); the Peru module and the Factpro adapters map them, and the visible texts keep saying «Boleta» and «Factura» through i18n.

## Scope

In: the fiscal profile per company (Peru only); one boleta or factura per order from the core web order view; buyer data typed per receipt and prefilled from the order's billing data; a visible state with PDF and XML; the save confirmation of an order with a receipt; company isolation.

Out, each with its trigger to revisit:

- **Any issuing, viewing or downloading on mobile.** Trigger: sellers asking to issue from the phone. A seller on the phone uses the web in the phone's browser; the header button and the dialog work at phone width.
- **Retenciones, percepciones, invoicing per payment.**
- **Exonerated businesses (Amazonía), IGV rates other than 18 %, Nuevo RUS restrictions.** Trigger: a business in one of those regimes signs up.
- **Free-transfer lines for gifts at S/ 0.00** (left out of the receipt), **currencies other than soles, credit sales.**
- **Sending the receipt by email from Factpro, looking up the buyer's razón social from the RUC, billing data remembered per contact or reused across orders (trigger: sellers asking to reuse it), writing the buyer typed in the issue dialog back to the order, a receipts list or a «Sin boleta ni factura» filter, a «Nota de venta» item in the receipt menu (when the founder defines it).** The seller sends the PDF in the chat.
- **Deleting the profile, key rotation of the token encryption key** (changing the key makes saved company tokens unreadable; there is no screen to enter one again, so the founder reconnects the business by hand), **linking a RUC that already exists in Factpro** (founder decision 2026-12-04: it is refused, not linked), **updating the company's data at the provider after the first save** (the legal and trade name are sent once), a change of the RUC or of the establishment code after the setup (it is not sent to the provider: the business keeps the company it was created with), the SUNAT SOL user and the production environment (set by hand by the founder in the Factpro panel; Yoyos never asks for or stores SOL credentials).
- **Concurrent checks.** One run checks sequentially (about 45 checks a minute in total). The warn log `electronic_receipt_checks_run` with `budgetExhausted: true` on consecutive runs is the signal to revisit.

Deferred with real risk (to become Todoist tasks if the founder asks):

- **Credit notes and voiding.** A mistaken receipt, or one of a cancelled order, is voided in the Factpro panel and Yoyos keeps showing it as «Emitida», with no way to record the voiding. A receipt Factpro reports as voided keeps its state and shows «SUNAT: anulada» with Factpro's text.
- **Daily summary of boletas.** If Factpro requires it and nobody sends it, boletas are never confirmed by SUNAT and stay «SUNAT: por confirmar».

## Business onboarding at the provider

**Decision (founder, 2026-12-04):** Yoyos creates each business's company in Factpro with the founder's **account (user) token**, and Factpro disappears from the seller's screens. Code: the neutral port `application/provider-onboarding.ts`, the use case `application/save-fiscal-profile.ts` and the adapter `infrastructure/countries/peru/factpro/factpro-onboarding.ts`.

- **Flow.** Saving the fiscal profile stores it first, in its own transaction; only then the provider is called, so a provider failure never loses what the seller typed. With no company token yet: `POST {base}/empresas` with the account token `{ ruc, nombre_empresa, tipo_api: "1" }` answers `{ success, message, token }` (the company token, sealed and stored at once); `PUT {base}/empresas` with the company token `{ razon_social, nombre_comercial, entorno_sunat: "Demo", soap_usuario: "", soap_clave: "", cdr: "true" }`; `POST {base}/establecimientos` `{ codigo, nombre_establecimiento, telefono, correo_electronico, departamento, provincia, distrito, direccion }` (the place names come from the district code through `@shared/peru-geography`); and, per receipt kind, `POST {base}/series/{establishment id}` `{ tipo_documento: "BOLETA ELECTRÓNICA" | "FACTURA ELECTRÓNICA", numero }` (the establishment id comes from `GET {base}/establecimientos`, matched by `codigo`).
- **State.** The minimum that tells a retry what is missing: the company token (`FiscalProfile.providerToken`, null until the company exists), `providerDataSent` and `providerEstablishmentCreated` on the profile, and `providerCreated` on each series. A step is recorded in its own transaction as it finishes. A failure leaves the profile saved without a connection; the next save retries only the missing steps. Saving again with nothing missing calls nothing.
- **Changing a series later** resets that series' `providerCreated`, so the next step creates the new series at the provider. The next number is only Yoyos's: documents carry their own `numero`.
- **Environment.** The company's environment stays «Demo» and its SUNAT SOL user empty. The founder sets the SOL user and the production environment by hand in the Factpro panel; Yoyos never asks for or stores SOL credentials. The data is sent once: sending it again would put the environment back to «Demo».
- **An existing RUC** is a clear error in the form («Este RUC ya tiene facturación electrónica con otro sistema. Escríbenos para revisarlo.»), with no linking of existing accounts. The profile stays saved.
- **A refused account token, a missing one** (`FACTPRO_ACCOUNT_TOKEN` empty; logged once at startup as `invoicing_account_token_missing`), **a server error, a deadline** (`INVOICING_ONBOARDING_TIMEOUT_MS`, 8 s per call) **or an unreadable stored token** are the same retryable «setup unfinished» answer, never the existing-RUC one.
- **API version.** Onboarding always speaks v2 (`/empresas`, `/establecimientos`, `/series`); with `FACTPRO_API_VERSION=v3` every save ends in the unfinished-setup answer. Production is v2 by founder decision.
- **Secrecy.** The account token is an environment variable read only by the Factpro adapter; it is never stored in the database, returned or logged, and the token-secrecy CI test covers it together with each company token. No body, token or provider message is logged: only the step, the HTTP status and the transport kind.

Assumptions (the archived v2 docs do not document them; every answer is read as data and none can throw). All are on the final manual check against the real API:

| # | Assumption | If it is wrong |
|---|---|---|
| O1 | A RUC that already has a company answers `success: false` (not 401/403/5xx) on `POST /empresas` | A validation failure is shown as «Este RUC ya tiene…»; the founder reads it in the logs (`invoicing_provider_company_refused`) |
| O2 | `GET /establecimientos` answers `{ success, data: [{ id, codigo }] }` and the establishment's own creation answer is not needed | The series step fails as unavailable and the next save retries it |
| O3 | `telefono` and `correo_electronico` may be empty; `numero` of a series is accepted as text | The establishment or series step fails as unavailable |
| O4 | A `success: false` whose message says «ya existe» for an establishment or series means it is already there | An already existing series keeps failing; the founder fixes it in the panel |
| O5 | Two simultaneous first saves do not both create the company: the form disables **Guardar** while it saves, but no lock is held across the provider calls | The second one meets the existing-RUC answer and the first one's company is kept; the next save finds every step done |
| O6 | The company token is lost when Factpro creates the company but the answer never gets stored: the database down right after it, or the 8 s deadline ending after Factpro already created it (the likelier case) | Every later save answers «Este RUC ya tiene facturación electrónica con otro sistema», which is not true for the seller, and no screen recovers it. The founder reconnects the business by hand, which today means writing a sealed company token to `FiscalProfile.providerToken` in the database (and marking the other steps done). A «company requested» marker that turns that answer into the neutral setup error would be a follow-up only if the founder asks |

## Factpro API versions: v2 is the one Yoyos issues through

**Decision (founder, 2026-12-02):** Yoyos issues through Factpro **API v2**, with the same Factpro credential, host and version lorito-killer uses in production. Reason: lorito-killer moved to v3 on 2026-06-13 and went back to v2 three days later, because Factpro has no migration path from v2 to v3, the move needed manual steps and did not work well; v2 is the version proven in production. `FACTPRO_API_VERSION` (`v2` default, or `v3`) picks the adapter behind the `ReceiptProvider` port (`application/receipt-provider.ts`: `send`, `lookup`, `openFile`, `fetchXml`); `FACTPRO_API_URL` is the base URL used as given, default in `compose.prod.yaml` `https://dev.factpro.la/api/v2` (lorito-killer's production value). Local development never reaches a provider: `compose.yaml` defaults to a dead loopback address and `.env.example` leaves it empty, because that host is production for the shared credential. A startup warning (`invoicing_provider_version_mismatch`) is logged when `FACTPRO_API_VERSION` does not match the URL's `/api/<version>`. The v3 adapter (`infrastructure/countries/peru/factpro/v3/`) stays as the second implementation of the port, with its own tests against the v3 side of the fake server; the v2 adapter is `infrastructure/countries/peru/factpro/v2/`.

**Former risk, removed: shared numbering with lorito-killer (founder decision 2026-12-04).** The host and version are still lorito-killer's, but each business now has its own Factpro company, created through the account token, so its series live in that company and cannot collide with lorito-killer's numbering. The series help text still tells the seller to use series only Yoyos issues from, because a business that already issued with the same series in another system must type the next number.

**Open question:** lorito-killer's production `FACTPRO_URL` is `https://dev.factpro.la/api/v2` (its deploy doc). Whether `https://api.factpro.la/api/v2` exists was not confirmed; the base URL is fully configurable for that reason.

v2 endpoints used, after the archived v2 documentation (docs.factpro.la, Wayback Machine snapshot of Dec 2024: «Factura al contado», «Boleta Gravada», «Consultar documentos», «Estados de documentos») and lorito-killer's `src/document/factpro/gateway.ts`:

- `POST {base}/documentos`, Bearer token. The body is lorito-killer's v2 body field for field (`tipo_documento` `01`/`03`, `serie`, `numero` as a string, `tipo_operacion` `0101`, `fecha_de_emision` and `hora_de_emision` in America/Lima, `datos_del_emisor.codigo_establecimiento`, `cliente` with SUNAT codes: 6 RUC, 1 DNI, 4 carné de extranjería, 7 passport, «Clientes Varios» as type 1 number 11111111, explicit `totales` and per-item values), except the gravado IGV fields: items `tipo_tax` `10`, `porcentaje_tax` 18, `total_base_tax` and `total_tax` from the domain's cents split, `precio_unitario` the unit price with IGV, `valor_unitario` the line base over its quantity; `totales.total_gravadas` = taxable, `total_tax` = IGV, `total_venta` = total, everything else 0. The adapter never recomputes the IGV: the totals are the sum of the lines. Answer `{ success, data: { number, filename, external_id, hash, qr, number_to_letter }, links: { xml, pdf, cdr }, response?: { code, description } }`.
- `POST {base}/consulta { tipo_documento, serie, numero }`, answer `{ success, message, data: { number, state_type_id, state_description, hash, qr }, links, sunat_information }`; `state_type_id` is the same 01/03/05/09/11/13/19 list as v3's `tipo_estado`. The document type comes from the series prefix (B → `03`, F → `01`).
- **No token probe.** The archived v2 docs show no token check, so the `GET /empresas` probe does not exist in v2: only a 401/403 on `/documentos` is `token_refused`, and `success: false` is a rejection (`duplicate_number` when its message says so).

Assumptions of the v2 adapter, unverified against a real v2 account (each is also noted next to the code):

| # | Assumption | If false |
| --- | --- | --- |
| A-v2-1 | The archived docs and lorito-killer's gateway describe the answers of the production host as they are today; `data.filename` is missing from the lookup, so the receipt's own `SERIE-NÚMERO` stands in | Adjust the schema in `factpro-v2-response.ts`; an unreadable body is «Sin confirmar», never a rejection |
| A-v2-2 | `data.number` is the full `SERIE-NÚMERO` (the archived examples show `F001-5`); a zero-padded number is the same document | A different shape is `number_mismatch`: the receipt stays «Sin confirmar» with its checks stopped |
| A-v2-3 | `response.code` is SUNAT's CDR code: 0 accepted, 2000–3999 rejected, 4000 and above accepted with observations; no `response` (absent, `null` or `[]`) means not answered yet | Any other code is logged and the receipt stays «SUNAT: por confirmar»; the lookup's `state_type_id` settles it |
| A-v2-4 | `links` may be relative paths (`pdf/<id>?type=a4`) and an empty `cdr` is none; relative ones are resolved against the API's origin | A wrong link makes the PDF or XML download fail with the usual message; the stored XML is fetched again by the checks |
| A-v2-5 | A missing document answers `/consulta` with `success: false` and a message about the document; a bare 404 is never read as «not found» (it is `unknown`) | «Not found» can never be concluded, and the receipt stays «Sin confirmar» until its checks stop |
| A-v2-6 | The token is checked only by `/documentos` (401/403) | A refused token seen only as `success: false` is shown as a rejection with Factpro's text |
| A-v2-7 | The v2 body takes `hora_de_emision` taken from the clock at send time (the document carries the date only), `valor_unitario` with up to 10 decimals, and an explicit `numero` | Adjust the payload mapping only |

The v3 assumptions A1–A11 below apply to the v3 adapter only.

## Factpro v3 assumptions not yet verified

The v3 documentation does not settle these. Each has a fallback that never creates a second valid receipt; the only integration point is the Factpro adapter. All are on the final manual check against a real account or sandbox.

| # | Assumption | Fallback if false |
| --- | --- | --- |
| A1 | An explicit `numero` in `/documentos` is honored, and a success or `/consulta` «found» answer carries `data.numero` equal to the full id `SERIE-NÚMERO` (`B001-124`) | An answer with another id leaves the receipt «Sin confirmar» with its checks stopped and the text «revísala en Factpro»; the adapter then switches to Factpro's numbering |
| A2 | A missing document answers `/consulta` with an identifiable «not found» (`exito: false` message or HTTP 404), and one still missing 10 minutes after it was sent never appears | If «not found» cannot be told apart, a check never concludes «not registered»; the receipt stays «Sin confirmar» until its checks stop |
| A3 | `exito: false` on `/documentos` means Factpro did not register it; a duplicate number has an identifiable message; `mensaje` can be `null` | A document answered `exito: false` that turns out registered is classified in doubt; an unidentifiable duplicate shows as a plain rejection with Factpro's text; a `null` message omits the «Detalle de Factpro:» line |
| A4 | A refused token answers HTTP 401 or 403 on `/documentos` | See «Token refused» below |
| A5 | Factpro takes boletas to SUNAT by itself and `tipo_estado` reaches `05` or `09` | Boletas stay «SUNAT: por confirmar» after 3 days of checks; the daily-summary item above applies |
| A6 | A factura without a buyer address is accepted; `cliente_direccion` is sent as `"-"` | The address becomes required in the dialog |
| A7 | `archivos.pdf` and `archivos.xml` can be fetched server-side without the token, and the XML is plain text | With the token added when Factpro answers 401/403; a zipped XML is extracted |
| A8 | The issuer of the signed document is the Factpro company that owns the token and its RUC equals the profile's | A difference is logged (`electronic_receipt_issuer_differs`) and the receipt stays issued |
| A9 | Factpro computes each line's base as the line total divided by 1.18, rounded half up, and sums the lines | The signed XML's amounts replace the stored base and IGV, and the difference is logged |
| A10 | «Clientes Varios» is client document type `1`, number `00000000` | Document type `2` (DNI) with `00000000`, changed in the payload mapping only |
| A11 | `/documentos` takes the document type from the series prefix and accepts a body without `tipo_documento` and `cliente.codigo_pais` | The mapping adds `tipo_documento` (`03` boleta, `01` factura) and `codigo_pais` `PE` |

Manual check list: one real boleta and one real factura (A11, A1, A9 with 3 × S/ 29.90, A8, PDF download and stored XML, A10); Factpro's answers to a wrong token, a duplicated number, a `/consulta` for a number that does not exist, and `tipo_estado` of a boleta after 1 hour and 1 day (A4, A3, A2, A5); a factura without address (A6); the header button and the dialog at phone width; the mobile cancel line on a device.

## Fiscal profile

Per company, only for companies whose country is Peru (any other answers `INVOICING_UNAVAILABLE`, 404, and the settings page and the receipt button do not exist). Every company user edits it (Yoyos has no roles).

- **Complete profile:** RUC (11 digits, starts with 1 or 2), razón social (1–200), dirección fiscal (1–200), ubigeo (from the same department/province/district pickers as delivery addresses; never typed), código de establecimiento (4 digits, prefilled «0000»), one boleta series (`B` + 3 letters or digits) and one factura series (`F` + 3), each with its next number. Nombre comercial (≤ 200) is optional. Without a complete profile, and a business set up at the provider, nothing can be issued, from the screen or the API.
- **Next number:** it can be raised at any time and never set at or below the last number Yoyos used in that series. Changing the series starts from the number typed. Reason: a business that already issued with its series in Factpro does not collide on its first receipt (rejected: always starting at 1). The seller is told to use series only Yoyos issues with; if they also issue with it in Factpro, Factpro rejects the duplicate and the seller raises the number.
- **Company token:** the seller never sees or types one. Factpro answers it when Yoyos creates the company; it is sealed with AES-256-GCM under `INVOICING_TOKEN_KEY` (32 bytes, base64, one per environment) and opened only inside the Factpro adapter right before a request. No screen, API response, log line, mobile app, assistant or MCP response contains it, not even partially, and neither does the founder's **account token** (`FACTPRO_ACCOUNT_TOKEN`, read only by the Factpro adapter, never stored in the database); a CI test guards both. Reason: they let anyone issue in the business's name. A missing or malformed key makes every invoicing operation answer `INVOICING_MISCONFIGURED` (503).
- Issued receipts keep the issuer data, series and number they were issued with; editing the profile never changes them.

**Configuración → Facturación electrónica** (`settings/invoicing`, next to «Medios de cobro»): cards «Datos del negocio» and «Series», one **Guardar** (a form, not autosave: the data only makes sense complete).

- No token field and no provider name anywhere on the page.
- Errors sit next to each field and keep what was typed; **Guardar** with errors sends nothing, shows «No se guardó: revisa N campos marcados.» and focuses the first one. «Próximo número» at or below the last used shows «Debe ser mayor que 123, el último que emitiste con B001.».
- States: loading, never configured («Aún no puedes emitir boletas ni facturas. Completa tus datos y guarda.»), complete («Listo para emitir boletas y facturas.»), saved but not active («Guardamos tus datos, pero la facturación electrónica aún no está activa.»), load error with **Reintentar**, saved («Datos guardados.», announced politely), save failed (form intact), save with the setup unfinished («Guardamos tus datos, pero no pudimos activar la facturación electrónica. Inténtalo de nuevo en unos minutos.»; the next save retries) or refused because the RUC already has a company («Este RUC ya tiene facturación electrónica con otro sistema. Escríbenos para revisarlo.»; the data stays saved), save in doubt («No sabemos si se guardaron tus datos. Verificando…»: the page reads the profile again and compares it with what was sent; repeating a save is harmless).
- Leaving with unsaved changes asks «¿Descartar los cambios?».

## Issuing

### When it can be issued

Issuing is the business's decision (founder, 2026-12-03). Only missing data or a live receipt blocks: the order must have something to invoice (at least one line and a total above S/ 0.00), the company must have a complete fiscal profile, the order must have no live or in-doubt receipt (the guard against a double issue), and the view must have no unsaved changes (the receipt must match the saved order). The business must also be set up at the provider (company, establishment and both series created): a saved profile that is not yet connected gets the neutral «La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.» (`TOKEN_REFUSED`, no configure button) before any number is taken, nothing is sent and an info line `electronic_receipt_not_connected` is logged; a retried receipt id still returns the stored attempt. Payments, delivery and cancellation never block. The receipt covers the current items and delivery charge, so an order in «Entrega por definir» gets no «Entrega» line. The rule order is already live → nothing to invoice. Payments are not an input of the rules: invoicing does not read the payment status.

**Confirmation before the dialog.** When any of these applies, **Boleta** or **Factura** in the receipt menu first opens a small confirmation modal «¿Emitir de todos modos?» listing each one that applies: confirmed payments do not cover the total («Los pagos confirmados (S/ 40.00) no cubren el total del pedido (S/ 89.00). La boleta o factura se emite por el total.»); delivery is «Entrega por definir» («El pedido no tiene entrega definida; el comprobante no incluirá entrega.»); the order is cancelled («El pedido está cancelado; la boleta o factura se emitirá igual.»). Buttons **Emitir de todos modos** (continues to the issue dialog) and **Volver** (cancels; Esc does the same and focus returns to the button). With none of them there is no confirmation. It is a web-only warning: no server flag, and the server never re-checks these conditions.

### One live receipt per order

An order has at most one live receipt, of either type («una orden, un comprobante»; deliberately stricter than one per type). A «Rechazada» one is not live: the seller can issue again with the same or the other type. A partial unique index on live receipts and the order row lock serialize two simultaneous issues; the loser answers `409 RECEIPT_ALREADY_LIVE` («Este pedido ya tiene una boleta o factura.»).

### Content of the receipt

- **Lines:** one per order item (product name and combination joined by « · », quantity, unit price with IGV, line total) plus a line «Entrega» when the delivery charge is above S/ 0.00 and a line with the extra fee's name (kind service, taxed like «Entrega») when the fee is paid in the checkout and above S/ 0.00; a fee paid at destination never appears. The dialog's «Detalle» lists the fee line under the same condition. Items at S/ 0.00 are left out (a taxed line at S/ 0.00 would be rejected). Everything at IGV 18 %, in soles, paid in cash («Contado»), dated today in Lima time.
- **Amounts:** the order's stored amounts are the only authority; issuing never changes them, and every price already includes IGV. Through v3 Yoyos sends IGV-inclusive `precio` with `incluye_tax: true` and no totals; through v2 it sends the same split as explicit item and document values (never recomputed in the adapter), so in both the total equals the order total to the cent. Its own split per line is `base = round half up(total × 100 / 118)`, `igv = total − base` (S/ 89.00 → 75.42 + 13.58; 3 × 29.90 plus 10.00 delivery → total 99.70 = 84.49 + 15.21). That split is the preview and the stored value until the signed XML is stored; then the XML's document-level amounts are compared: equal → `matches`; same payable but different base or IGV (and they add up) → the XML's values become the stored ones (`tax_adjusted`, warn log); a payable different from the order total → stored values kept (`total_differs`, error log; the receipt stays issued). Reason: the signed XML is the fiscal record and Factpro's rounding is undocumented (A9).
- **Buyer**, typed per receipt and kept with it; it never changes the order's «Cliente», contact or recipient, and the dialog never writes it back to the order. The only prefill is the order's **billing data** ([Order view · Billing data](order-view.md#billing-data)), and only into the matching type: **Boleta** takes a DNI, carné de extranjería or pasaporte; **Factura** takes a RUC with its razón social and fiscal address. Data of the other kind leaves the dialog empty as before («Clientes Varios» for a boleta). Changing the billing data after the receipt was issued does not change the receipt. Boleta: type DNI (8 digits, preselected), carné de extranjería or pasaporte (1–12 letters or digits), number and name; both empty issue to «Clientes Varios»; only one of them is incomplete; above S/ 700.00 (exactly S/ 700.00 does not) both are required (SUNAT rule). Factura: RUC and razón social required, dirección fiscal optional (A6).
- **What the seller saw:** the preview returns a digest of the lines, totals and type; issuing sends it back, core rebuilds the document under the order lock and, if it differs, answers `409 ORDER_CHANGED` with the fresh preview and nothing is issued.

### Numbering

- Each series numbers on its own from the seller's «Próximo número»; the number is taken under a row lock in the issue transaction, so two simultaneous issues get consecutive numbers. A unique index on `(companyId, series, number)` guards integrity.
- Yoyos sends `numero` explicitly. The number is consumed when the attempt is recorded, before Factpro is called. Two outcomes delete the attempt and give the number back only if it is still the last one taken (otherwise the gap stays): a refused token and a failure certainly before reaching Factpro.
- Every attempt that reached Factpro keeps its number, rejected or not; **Emitir de nuevo** takes the next free one (B001-125 after a rejected B001-124). A number never appears on two attempts. Gaps are normal and not filled.

### The issue request

1. Transaction 1 under the order row lock: rules, document and digest, number, pending attempt (`nextCheckAt` 60 s ahead), `Order.receiptLock = in_doubt`.
2. The Factpro `POST /documentos` call, outside any transaction. The whole answer must fit in 28 s (under the product's 30 s): the send deadline is `min(22 s, 28 s − elapsed − 4 s)`.
3. Transaction 2 (order row lock only, then the receipt; conditional on the stored status) records the outcome and the lock.
4. If it was issued, the signed XML is fetched and stored within the remaining budget.

| Factpro answer | Receipt | Order lock | Seller sees |
| --- | --- | --- | --- |
| Success with the expected id | `issued` | `issued` | «Emitida» |
| `exito: false` (a duplicate number or another refusal) while the `/empresas` probe succeeds or is unreachable | `rejected` | none | «Rechazada» with reason |
| 401/403 on `/documentos`, or `exito: false` and the `/empresas` probe fails authentication | deleted, number returned | none | Dialog alert «La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.», with no link |
| Failure certainly before the request was written | deleted, number returned | none | «No se pudo enviar…», nothing recorded |
| Deadline, connection cut after writing, 5xx, 429, unreadable body, another id | `unconfirmed` | `in_doubt` | «Sin confirmar» |

**Token refused (v3):** in v2 only a 401 or 403 on `/documentos` is a refused token and no probe exists. In v3, a 401 or 403 on `/documentos` is `token_refused` directly. The `GET /empresas` probe (3 s deadline, same token) runs only after an `exito: false` answer, to tell a refused token from a fiscal rejection: an authentication failure there is `token_refused`; a success or an unreachable probe leaves it a rejection. Reason: Factpro's failure answer does not say whether the token or the data was at fault (A4).

**Idempotency:** the browser generates the receipt id once per dialog attempt. A repeat with the same id returns the stored attempt in whatever state it has (an automatic replay after a lost answer); another id while one is live answers `409 RECEIPT_ALREADY_LIVE`; an id that exists in another company answers `RECEIPT_ID_CONFLICT`; **Emitir de nuevo** generates a new id.

**Token missing or refused:** a business whose setup at the provider never finished has no company token, and a company token the provider refuses is a refused token: both show the same neutral text, with no configure button, because the seller cannot fix either (the founder does).

### Receipt states

| State | Meaning | Trigger | What can be done |
| --- | --- | --- | --- |
| Pendiente | Sent to Factpro, waiting for its answer (up to 30 s) | **Emitir** | Wait |
| Emitida | Factpro issued it, with number, PDF and XML | Factpro's success, or a check that finds it | Download and send; **Comprobar en SUNAT** while SUNAT has not confirmed |
| Rechazada | Factpro or SUNAT refused it, or Factpro definitively never registered it; not valid | Factpro's error, SUNAT's later rejection, a definitive check | **Emitir de nuevo** |
| Sin confirmar | It reached Factpro (or may have) and no answer arrived | Timeout, cut connection, unreadable answer | **Comprobar ahora**; issuing again is blocked |

Transitions: Pendiente → Emitida | Rechazada | Sin confirmar; Sin confirmar → Emitida | Rechazada; Emitida → Rechazada only when SUNAT rejects it. Rechazada is final for that attempt; a new attempt is a new record, the header shows the latest and rejected ones are kept with their reason. Factpro's success makes it «Emitida» at once; SUNAT's confirmation is a line on it, not a state.

### Resolving doubt

- An attempt in doubt keeps its series and number and is resolved only by the provider's lookup (`POST /consulta`: v2 `{ tipo_documento, serie, numero }`, v3 `{ serie, numero }`), never by issuing another one. A lookup that fails, is unreachable or is not definitive leaves it «Sin confirmar»; no fallback re-sends the document or allows a new number, so doubt can never produce a second valid receipt.
- «Not registered» (→ `rejected`, «No se registró esta boleta. Puedes emitirla de nuevo.») is definitive only for an identifiable «not found» at least 10 minutes after sending (A2).
- A pending older than 60 s (a crash between the two transactions, a lost Tx2) is treated as in doubt and looked up.
- A found document moves to `issued` with the tax authority's answer taken from the adapter's mapped state (the Factpro adapters map `tipo_estado` and `state_type_id`; the core never reads the code): `05` accepted, `09` rejected (releases the order), `11`/`13` voided in Factpro (the receipt stays issued and SUNAT checks stop), `01`, `03`, `19` pending; an unknown code is logged (`electronic_receipt_tax_authority_unknown_state`) and stored as pending with code `19` for an unconfirmed receipt, and leaves an issued receipt unchanged.
- **Scheduled job** `check-electronic-receipts` (worker, every minute, no retry, 58 s expiry): stops starting checks after 45 s or when its signal aborts, caps every call so the run ends by 52 s, rotates the first company per run, gives each company up to 5 checks per round, claims each receipt with a 2-minute lease before calling Factpro (so overlapping runs and **Comprobar ahora** never look up the same receipt twice; the loser answers `CHECK_IN_PROGRESS`, «No pudimos comprobarlo. Inténtalo en unos minutos.»), and locks the order row with `SKIP LOCKED` only when the order lock changes, deferring one minute if a seller holds it.
- **Cadence** (initial values, all adjustable through `INVOICING_*` environment variables read in `invoicing-env.ts`; the tax authority's are `INVOICING_TAX_AUTHORITY_FIRST_CHECK_SECONDS`, `_SLOW_SECONDS` and `_GIVE_UP_SECONDS`): «Sin confirmar» every 5 min for 1 h then hourly to 24 h; SUNAT confirmation first 10 min after issue (Factpro sends to SUNAT every 5 min) then hourly for 3 days; missing XML every 5 min for 1 h then hourly for 3 days. After giving up, only **Comprobar ahora** works and the menu says so.

### Files

- **XML:** the signed XML of every issued receipt is stored once in Yoyos (`ElectronicReceiptXml`, never updated or deleted, as a fiscal record) after checking it is the receipt's own document (UTF-8, ≤ 2 MB, `cbc:ID` equals the series-number). If the first fetch fails the receipt stays «Emitida» and checks keep fetching it; **Descargar XML** serves the stored copy and, if missing, fetches, stores and serves it.
- **PDF:** not copied. **Imprimir comprobante** downloads it, streaming it from Factpro's stored link (10 s first byte, 15 s idle). If Factpro deletes the files it fails with «No se pudo descargar el PDF. Inténtalo de nuevo.» while the XML keeps working. Reason: the XML is the legal document; the PDF is its printable rendering.
- Factpro's links, hash, QR, the payload, the XML content and the buyer's data never reach the browser's receipt projection or the logs.

## Orders with a receipt

While an order has a live receipt, `Order.receiptLock` is `{ receiptId, status: "issued" | "in_doubt" }` (`in_doubt` covers «Pendiente» and «Sin confirmar»), written only by invoicing through the orders capability `setReceiptLock` under the order lock; it carries no type, series or buyer. Invoicing uses it for one live receipt per order and to refuse issuing while one is in doubt; orders does not refuse any edit because of it (founder decision of 2026-12-03, replacing the earlier freeze; see [Orders · Orders with a receipt](orders.md#orders-with-a-receipt)). A rejected receipt clears it; cancelling does not (the receipt stays live).

Changing the products or the delivery of an order that already has a receipt does not change the receipt. The only reaction is on the web saved order: **Guardar cambios** asks first, when the save changes the products or replaces the delivery (method, district, rate or agency), with a small dialog that names the document and says the receipt does not change; customer, recipient and address changes do not ask ([Order view](order-view.md#what-can-change-when)). Voiding or correcting the receipt after such a change is not built yet.

Cancelling is allowed and does not void the receipt: its number stays in the header line and **Imprimir comprobante** and **Descargar XML** keep working on the cancelled order. The cancel confirmation says that cancelling does not void it; the order view adds no other note. Payments are their own process: approving, rejecting or voiding one never touches the receipt, even if the order stops being covered.

**Mobile** reads `receiptLock: { status } | null` from the order aggregate it already loads, only to add the cancel line («boleta o factura», varying by state). Mobile does not call invoicing and does not issue receipts. **Checkout** never sees the receipt.

## Order view

Issuing prints at once: when the issue answers «Emitida» or «Sin confirmar», the view downloads the PDF Yoyos has for it, and **Imprimir comprobante** prints it again later. A «Sin confirmar» receipt has no PDF yet, because the PDF comes from Factpro once it confirms the receipt: printing it does nothing and shows no error until then. The only server point that decides which PDF is served is `download-receipt-file.ts` (`not_issued` when there is no provider link).

The receipt lives in the header of «Pedido #1042» ([Order view](order-view.md#saved-order-header)): one button, its items in **Más acciones**, its number in the info line and its notices under the header. There is no receipt card. Issuing is blocked by unsaved changes the way every immediate action is: while the view has them the header shows the save buttons instead of the receipt button. Unpaid, «Entrega por definir» and cancelled orders keep the issue items enabled and ask for confirmation first (see «When it can be issued»).

**Receipt button** (next to **Imprimir rótulo**; below 640 px it reads **Comprobante**):

| Situation | Button | What it offers |
| --- | --- | --- |
| Invoicing off or company outside Peru | Not shown | — |
| No complete fiscal profile | **Emitir comprobante** ▾ | «Completa tus datos de facturación para emitir.» and **Configurar facturación** |
| Nothing issued, or the last attempt «Rechazada» | **Emitir comprobante** ▾ | **Boleta** and **Factura**, each opening the issue dialog on that tab (with «¿Emitir de todos modos?» first when it applies). Total S/ 0.00: both disabled with «Este pedido no tiene importe para emitir.» |
| «Pendiente» | **Emitiendo…**, disabled | — |
| «Sin confirmar» | **Imprimir comprobante**, as for «Emitida» | Nothing to wait on: the seller sees and prints it like an issued receipt while Yoyos keeps checking it in the background |
| «Emitida» | **Imprimir comprobante** | Downloads the PDF |
| The receipt could not be read | **Emitir comprobante** ▾ | «No pudimos cargar la boleta o factura.» and **Reintentar**, never «no tiene boleta ni factura» |

- **Más acciones** adds **Descargar XML** to an «Emitida» receipt, **Comprobar en SUNAT** while SUNAT has not confirmed it (pending, or after its checks stopped); a «Sin confirmar» receipt adds nothing.
- **Number in the info line**, only for «Emitida» and «Sin confirmar»: «Boleta B001-00012» for both; a receipt SUNAT voided adds «· anulada en SUNAT». SUNAT pending or accepted adds nothing. The number is always complete.
- **«Rechazada»:** under the header, a warning alert with the plain reason and its remedy and below «Detalle del rechazo: <verbatim>» (omitted when the message is `null`): data refused («No se pudo emitir la boleta. Corrige los datos y emítela de nuevo.»), number used («Ese número ya se usó. Sube el próximo número en Configurar facturación y emítela de nuevo.», with the link), SUNAT rejected an issued one («SUNAT rechazó la boleta B001-124 después de emitida. No es válida: avísale al comprador y emite una nueva.»), never registered. The text stays until a new attempt replaces it. **Emitir comprobante** reopens the dialog on the previous type with its buyer (the other type takes the order's billing data), with the same confirmation when it applies.
- A receipt in doubt is never shown as issued and issuing again is not offered.
- **Refresh:** every 10 s while «Pendiente», «Sin confirmar» or SUNAT pending, and on opening; paused while the tab is hidden and run once when shown. A live receipt's refresh reads one indexed row, without the document, provider data or the order. Changes are announced: politely for «Emitida» and SUNAT acceptance, as an alert for «Rechazada».
- **Cancelled order with a live receipt:** the number stays in the info line and the PDF and XML stay available; the view adds no note.

**Dialog «Emitir boleta o factura»** (modal; full screen below 640 px): tabs **Boleta** (default, «Clientes Varios») and **Factura**, which keep what was typed until the dialog closes; a «Comprador» block with the rules above, prefilled as described in «Content of the receipt»; a read-only «Detalle» (lines, «Entrega», «Op. gravada», «IGV (18 %)», «Total», «Se emitirá con la serie B001.», «Fecha de emisión»). **Emitir boleta** / **Emitir factura** shows «Emitiendo…» and disables **Cancelar**, Esc and the close icon, because closing would not stop the issue. After issuing, focus returns to the receipt button and «Boleta emitida.» is announced (a rejection as an alert). Closing before issuing keeps nothing.

| Situation in the dialog | What the seller sees |
| --- | --- |
| Missing buyer data (an empty tax id or name, or only one of document and name) | Field marked; nothing sent |
| Buyer data the country's rules refuse (formats) | The server answers `INVALID_BUYER` with its field issues and the dialog marks the same fields; the browser applies no country rule |
| Order changed since opening | Stays open with buyer data intact, «Detalle» refreshed and «El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.»; the buyer block is marked if the total crosses S/ 700.00 |
| No amount to invoice any more | «Este pedido no tiene importe para emitir.» |
| Order already has a live receipt | Closes; «Este pedido ya tiene una boleta o factura.»; the header refreshes |
| Token missing or refused | Stays open; «La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.», no configure button; no attempt recorded |
| Rejected | Closes; the rejection alert under the header, announced as an alert |
| Never left the browser | «No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.»; issuing again never creates two |
| In doubt | The button reads **Comprobante** ▾ with the «Sin confirmar» text and **Comprobar ahora** |
| **Comprobar ahora** cannot reach Factpro or the answer is not definitive | «No pudimos comprobarlo. Inténtalo en unos minutos.» under the header; stays «Sin confirmar» |

Only the answer to the visible attempt changes the dialog; a late answer only refreshes the header. A PDF or XML download that fails shows «No se pudo descargar el PDF. Inténtalo de nuevo.» (or «el XML») under the header.

**Save confirmation** (web, texts name the real type and number; «boleta B001-124» stands for either) and the cancel lines are specified in [Order view](order-view.md#what-can-change-when) and [Orders](orders.md#orders-with-a-receipt).

## Configuration: the INVOICING_ENABLED switch

**Decision (founder, 2026-12-04):** electronic invoicing sits behind one environment variable so the feature can be merged and deployed with it off. `INVOICING_ENABLED` is read once in `invoicing-env.ts` and is on only when its value is exactly `true`; anything else, or nothing, is off. One boolean for the whole deployment: no per-company flag and no screen to toggle it.

- **Defaults.** Off everywhere unless set: `compose.prod.yaml` and `compose.yaml` (local development) both set `${INVOICING_ENABLED:-false}` for `web` and `worker`, and `apps/core/.env.example` shows `INVOICING_ENABLED=false`. Only the test and E2E setups (`scripts/run-tests.sh`) export `true`; to work on invoicing locally, set `INVOICING_ENABLED=true` in the root `.env`.
- **Off, on the web.** The switch is checked in `invoicingCountryOf` (composition), the same place that makes a company outside Peru «unavailable»: with it off every company is. So there is no «Facturación electrónica» entry in Configuración or the sidebar, `settings/invoicing` answers not found, the order view shows no receipt button and reads no profile or receipt for it, and the routes `orders/:orderId/receipt` (card, preview, issue), `receipt/check` and `receipt/:receiptId/:file` answer `INVOICING_UNAVAILABLE` (404), also saving the fiscal profile. Domain and application know nothing of the switch. The mobile app has no invoicing entry point, so it needs nothing.
- **Off, in the worker.** The `check-electronic-receipts` schedule is not registered and the worker does not warn about missing invoicing variables (`invoicing_checks_unconfigured`, `invoicing_account_token_missing`, `invoicing_provider_version_mismatch`); it logs `invoicing_disabled` at info level once at startup.
- **On,** everything works as described in this document.

## Transport and structure

- React Router routes, no `/api` JSON endpoints for invoicing: page `settings/invoicing` (loader/action) and resource routes `orders/:orderId/receipt` (read, preview, issue), `orders/:orderId/receipt/check` and `orders/:orderId/receipt/:receiptId/:file`. Every response is validated with its schema before sending; a receipt or profile of another company answers as if it did not exist.
- **Country-agnostic domain.** `domain/` and `application/` name the general concepts (`tax`, `taxId`, `receiptKind` = `consumer` | `business`, a `currency` taken from the order and checked against the country's, buyer document types `national_id` | `foreign_id` | `passport`, series `{ consumer, business }`, `buyerRequiredAbove`) and declare the interface `InvoicingCountryRules` (`domain/receipt-rules.ts`: `currency`, `splitTaxIncluded`, `parseReceiptBuyer`, `buyerRequiredAbove`, `parseSeries`, `maxReceiptNumber`, `parseFiscalProfile`, `issueDateOf`). Everything Peru-specific lives in `features/invoicing/infrastructure/countries/peru/` (the tax split of 18 %, the RUC and DNI formats, the S/ 700.00 limit, the series format, the time zone, the signed-XML reader) and, under it, `factpro/` (`v3/` and `v2/` adapters, behind the `ReceiptProvider` port, and `factpro-state.ts`). Factpro's code table (`tipo_estado`) lives only in the adapters and the receipt stores a neutral `taxAuthorityStatus` (`pending`, `accepted`, `voided`) with the provider's code and text kept as opaque `taxAuthorityCode` and `taxAuthorityDescription`, following «Naming External Parties» in `docs/architecture.md`. The country is chosen only in `invoicing/composition.ts` (`invoicingCountryOf`) and `receipt-composition.ts`; dependency-cruiser forbids any other import of a `countries/` folder and `scripts/ci.sh` greps `domain/` and `application/` for country names. Browser code imports nothing from a country module: the settings form and the issue dialog check only presence and show the server's field issues. The tables hold `receiptKind`, `taxAmount` and a `currency` column, and every CHECK on them is a general bound with no country format: the series is 1 to 8 capitals or digits, the tax id and the district code 1 to 20 characters, the establishment code 1 to 10, and the numbers at least 1. The formats and the 8-digit limit belong to the country module (`parseFiscalProfile`, `parseSeries`, `maxReceiptNumber`). Invoicing depends on orders' public capabilities (`findOrderForReceipt`, `lockOrderReceiptLock`, `setReceiptLock`); orders never imports invoicing.
- The worker runs the `check-electronic-receipts` cron, so the `worker` service carries the same `INVOICING_TOKEN_KEY`, `FACTPRO_API_URL` and `FACTPRO_API_VERSION` as `web` in both compose files, plus `FACTPRO_ACCOUNT_TOKEN` (empty default in `compose.prod.yaml`, a dead default in `compose.yaml`; a test asserts it); a worker without them logs `invoicing_checks_unconfigured` once at startup and the job does nothing.
- The Factpro base URL is `FACTPRO_API_URL` and the adapter `FACTPRO_API_VERSION` (`v2` default; see «Factpro API versions»). Integration and E2E tests run against a scripted fake Factpro HTTP server that serves both versions (the E2E and the composition tests issue through v2; the v3 adapter tests use the v3 side); CI makes no real network call.
- Company isolation is tested at route level; new tenant tables carry the standard RLS policy.

## Privacy and observability

- Buyer RUC, DNI, name and address are personal data: never written to logs, never sent to the assistants or MCP, which keep omitting receipts.
- Never logged: the tokens (the account token, each company token, clear or sealed) and `Authorization`, the payload, the XML, Factpro's response body or message, the buyer's data, links, QR, hash and amounts. Only the HTTP status of Factpro is logged.
- Events carry the `electronic_receipt_*` and `fiscal_profile_*` names in `features/invoicing`; business refusals (`RECEIPT_ALREADY_LIVE`, `ORDER_CHANGED`, `CHECK_IN_PROGRESS`, invalid buyer or profile) return a `Result` without a log.

## Known limits

- An order changed after its receipt was issued disagrees with the document until the receipt is voided, which Yoyos does not do yet: the seller sees the confirmation, and the correction is made by writing to Yoyos, who voids it in Factpro.
