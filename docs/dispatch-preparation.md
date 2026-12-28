# Dispatch preparation

How a seller schedules, finds, labels and ships orders. Delivery data itself is described in [delivery.md](delivery.md). The work happens in **Sales in the mobile app** and, for labels, also in the **orders of the web panel**, reusing the order list and detail; there is no separate Dispatch section. Reason: sellers already find and open orders there.

## Dispatch status and dates

An order's delivery status is `pending`, `shipped` or `delivered`. It carries three dates:

| Date | Meaning |
| --- | --- |
| Sale date | When the order was created. |
| Scheduled dispatch date | Calendar day the order is planned to ship. Optional; chosen by the buyer in the checkout or set, changed or cleared by the seller, on web and mobile, while the order is pending dispatch and not cancelled. With an agreed transit time it also gives the [arrival date](delivery.md#dispatch-days-and-arrival). |
| Real dispatch date (`shippedAt`) | Recorded by the server clock when the order is marked shipped. |

- A scheduled date earlier than today is accepted, at creation and when rescheduling, to represent overdue orders. An overdue order keeps its date until the seller reschedules it.
- A pending order delivered directly gets a delivery date and no dispatch date. Reason: the system does not infer an event that was not recorded.
- Requesting the current status again keeps its original dates; concurrent shipments record the dispatch date once.
- `PATCH /api/orders/:id/shipping` accepts a scheduled date, a status (`shipped` or `delivered`, no going back) or both; `null` clears the schedule and omitted fields are kept. When both are sent, the schedule is applied first and the transition second, in one transaction; any failure reverts both. Changing only the date does not recalculate delivery, payments or stock. Clients cannot send `shippedAt`, `deliveredAt` or the derived order status. Contract: [`shared/contracts/orders.ts`](../shared/contracts/orders.ts).
- Shipping keeps its existing payment, stock and transition validations.

## Cancellation

- An order can be cancelled only before it ships. Cancelling keeps its payments.
- After the cancellation commits, an `order_cancelled` event is published; a transactional listener restores the stock if it was deducted, once per order, and in the same transaction deducts the waiting orders the restored units cover ([Orders · Stock deduction](orders.md#stock-deduction)). Repeating a cancellation does not publish again.
- There is no outbox: an event lost after the commit is an accepted limitation.
- Cancelled orders are excluded from the "to collect" and "to deliver" views.

## Finding orders to prepare

Sales keeps its customer and sale-date filters and adds:

- delivery status (cancelled orders never count as pending);
- courier, including couriers that only existing orders use;
- scheduled date range, or **Unscheduled** (cannot be combined with a scheduled range);
- real dispatch date range (upper bound exclusive).

Filters combine, stay within the current company and paginate in a stable order. The courier filter matches agency orders only, because home options have no courier.

## Labels

Each order gets **one** label; there are no copies or multi-package numbering.

- Only home and agency orders get labels. Store pickup, orders without delivery and cancelled orders are excluded with a visible reason.
- Payment status does not matter: orders with pending payments can be printed.
- Printing never changes order status or dates, and nothing about printing is stored on the order. Shipped and delivered orders can be reprinted.
- The label uses the order's stored delivery snapshot, never recomputed data. Only the sender is company data, read when the label is prepared. It is not an official courier waybill and does not list products, QR codes or a logo. Reason: a QR would confuse the courier, which uses its own codes.
- Web and mobile print the same label: building, classification and layout live in one shared module, [`shared/dispatch-label`](../shared/dispatch-label), with the text measurement injected by each platform (Skia on the phone, the PDF font on the server). Both measure with the Inter font, so "content exceeds the label space" excludes the same orders on both.
- The label's fixed text (headings, `Cel.`, `Ref:`, `Courier:`, document names, `Pedido #`) is always in Spanish, whatever the interface language. Reason: labels exist only for Peruvian home and agency delivery.

The label prints in black only, in sections separated by thin full-width rules. Each section except the footer sits under a small bold uppercase heading.

| Section | Content |
| --- | --- |
| **REMITENTE** | The company's dispatch sender: name, then `Cel. <phone>` when a phone is set. |
| **DESTINATARIO** | Name in bold and largest, then `Cel. <phone>` and the document when present. |
| **ENTREGA A DOMICILIO** or **RECOJO EN AGENCIA** | Agency: the agency name in bold first. Then the address, and the location in bold uppercase, district first (`MIRAFLORES · LIMA · LIMA`). Home adds `Ref: <reference>` when present. |
| Footer (no heading) | Pinned to the bottom: `Courier: <name>` (agency only), then `Pedido #<number>` in bold, followed by ` · dd/mm/yyyy` when a dispatch date is scheduled. |

- Parts written with ` · ` share a line while they fit and break at the separator otherwise. Reason: short data stays compact, and long data never splits mid-phone or mid-place.
- Headings, rules and bold mark where each block starts. Reason: without them the sender, recipient and destination read as one block of text.
- The district goes first and in bold. Reason: couriers sort packages by district.
- Black only, no gray or fills. Reason: the label printers are thermal and print no shades.
- On a 100 × 150 mm label the same content is laid out for the full size, not enlarged from 62 × 100 mm: 4 mm inner margin, base text from 18 pt down to 9 pt, headings at 0.8 of the base size (7.2 pt at the minimum) and the recipient's name at 1.5. Reason: the headings are fixed words, and a higher floor would exclude orders because of a heading.

### Sender

- The sender is configured per company in the web panel (see [delivery.md](delivery.md#settings-screen)). It has a name and an optional phone; there is no sender address or document. Reason: couriers register the sender at drop-off, and each extra line takes space from the recipient and the address.
- Both fields are trimmed free text: name up to 120 characters, phone up to 30 with no format rule. Reason: sellers write phones in many ways.
- The effective sender is the stored name, or the company's current name when the stored name is empty, plus the stored phone if any. Saving an empty name is valid and means "use the company name". Reason: an unconfigured sender never blocks printing.
- The sender is read live when labels are prepared and never stored on the order, so a change is reflected on the next label, on web and mobile.

Required data per method (missing optional data is omitted):

| Data | Home | Agency |
| --- | --- | --- |
| Recipient name and phone | Required | Required |
| Document | Optional | Required |
| Department, province, district | Required | Required |
| Address | Required (buyer) | Required (agency) |
| Courier and agency | Not applicable | Required |
| Reference | Optional | Optional |

- If the content does not fit after wrapping lines at word boundaries (a word longer than the line breaks by character, without hyphens) and shrinking the font to a legible minimum, the order is excluded with "content exceeds the label space"; information is never truncated. Lines break only at spaces, explicit line breaks in the address or reference are kept, and the printed characters are exactly the data's. Reason: words split at random («Lim / a») are misread by couriers. Product QR labels keep character wrapping.
- A pending order can complete its delivery data from its detail and become ready; after dispatch the destination stays locked.

## Selection and printing

### Mobile

**Imprimir** prints at once, without a review or a confirmation, for one or several orders. Reason: a review almost always says that everything is ready. It is in the order detail (**Imprimir rótulo**), in the Sales selection (**Imprimir rótulos**) and in the new sale («Rótulo · Imprimir», which saves the sale first and lands on the saved order), on Android and iPhone, on the [store's printer](#stores-printer).

- The selection survives paging and clears when filters or the company change; Select all affects only the visible page.
- Every **Imprimir** reads where the person is, the store's printer, the sender and the orders. A sender or printer saved on the phone, and the company's name, never stand in for a failed read. Reason: a configured value is never replaced by a wrong one. It then says «No pudimos leer los datos para imprimir. No se imprimió nada.» with **Reintentar**. Without connection to Yoyos nothing is printed; once the labels are prepared, sending does not need it.
- Orders that cannot be printed do not stop the rest and are told at the end, each with its reason. An order that could not be read is one of them («No se pudo leer el pedido.»).
- The order's data is checked first, then the printer, then whether each label fits its paper. A printer is asked for only if there is something to print.
- A second tap while a print is in progress starts nothing, and no other print of order labels starts until the batch is finished, or discarded and its summary closed. The order detail shows **Ver tanda de rótulos** instead, and the order list shows it beside a disabled **Imprimir rótulos**.

#### While it prints and when it ends

A card under the screen header, over any tab, shows the progress and leaves the app usable: «Preparando rótulos…», then «5 de 12 rótulos enviados» with the printer and, with branches on, the branch; on the first use of a Bluetooth printer, «Conectando con …. Acepta la vinculación si el teléfono la pide.». With several labels it has **Ver tanda** and **Detener tanda**. It stacks with the notice of a product label. Reason for the place: the tab bar, each screen's fixed bar and the keyboard are at the bottom. A screen reader announces progress, stop, need of attention and end.

- A batch with every order printed ends with a toast and no sheet: «12 rótulos enviados. Revisa que hayan salido.», or «12 rótulos impresos.» on the Brother.
- The batch sheet «Rótulos de despacho» appears by itself only when something waits for the person: an uncertain label, a failure, a read that failed, the branch to answer, or orders left out. Uncertain labels are listed first, so their buttons are in view; the sending order does not change.
- The setup dialog and the sheet open by themselves only while the person is on the screen where the print started and no other sheet is open. Elsewhere the card says «La impresión necesita tu atención.», or the final counts, with **Ver tanda**. Reason: they must not cover a message being written to a buyer.
- **Final summary** (orders left out, or a discarded batch): what was sent, how many orders were not printed and how many labels are uncertain, then one row per order without a label with its number and reason; tapping a row ends the print and opens the order. With nothing confirmed and something uncertain it does not say that nothing was printed. With a single order it shows «No se imprimió el rótulo del pedido #1003.» and the reason (only the uncertain text if the label is uncertain), with **Ver pedido** when the print did not start on that order's screen.
- The order selection clears when the first label is sent or left uncertain, and only then. Reason: a second tap can never repeat a label. If nothing was sent, the selection stays.

### Web panel

The web panel prints labels as a PDF generated on the server; it does not talk to the printer.

- **One order:** **Imprimir rótulo** in the order detail opens the print dialog for that order.
- **In bulk:** the order list has a checkbox per row and one to select the visible page. The selection survives paging and clears when filters, search, quick filters or company change.
  - Each selected order the list already knows will be skipped shows its reason in its row: «Falta dirección · se omitirá» (no delivery assigned), «Recojo en tienda · se omitirá» or «Cancelado · se omitirá». A cancelled order shows only the cancellation.
  - A bar shows the selected count and the skipped ones by reason (for example «3 pedidos seleccionados · 1 sin dirección no se imprimirá»), **Cancelar** and **Imprimir rótulos (N)**, where N excludes the skipped orders. The button is disabled when nothing is printable.
  - At most **100 orders** per print. With more selected, the bar says «Puedes imprimir hasta 100 rótulos a la vez» and printing is disabled; the server rejects larger requests. Reason: it bounds server time and PDF size while covering a seller's daily volume many times over.
- **Print dialog:** it shows the PDF preview, a size selector (**Etiqueta 62 × 100 mm** by default, or **A4**), the hint to print at 100 % without fitting to the page, a **Cambiar remitente** link to the sender settings, **Descargar PDF** and **Imprimir** (the browser's print dialog).
  - Changing the size regenerates the PDF with the same ready and excluded orders. The size is not remembered: every opening starts on 62 × 100 mm.
  - Orders the server excluded are listed under the preview with their number and reason, including those the list cannot predict ("missing data", "content exceeds the label space") and orders not found in the company; the PDF then has fewer labels than requested. When no order is ready, there is no PDF and only the reasons are shown.
  - Where the browser cannot show a PDF inline (phones and browsers without a PDF viewer), the dialog offers to open the PDF in a new tab instead of the preview, and **Imprimir** opens it there.
- **PDF formats:** both sizes use the same layout and exclusions; the fit check runs per size, so an order that overflows one size may fit the other.
  - 62 × 100 mm: one label per page, for the Brother roll, with a 2 mm inner padding and text starting at 12 pt.
  - A4: portrait sheets of 2 columns × 3 rows of 105 × 99 mm cells that fill the page (the common 6-up adhesive sheet), filled left to right and top to bottom in the order of the selection. Each cell keeps a 6 mm inner padding and text starts at 16 pt. Dashed cut lines are drawn only on the inner edges of used cells; the last sheet may be partly empty. Reason: sellers without a label printer print on plain paper or adhesive sheets, and the padding clears office printers' unprintable margin.
- Generating a PDF is read-only and keeps every rule in [Labels](#labels): it never changes the order.

## Courier upload files

The web panel exports the selected orders as one `.xlsx` that the seller uploads by hand to a courier's bulk upload (carga masiva). It is read-only: no order, date or state changes and nothing about the export is stored.

- **Where:** the selection bar of the order list, next to **Imprimir rótulos**, has **Exportar Excel**. It opens a dialog with the courier formats of the company's country (the first one preselected), **Descargar** and **Cancelar**. A company whose country has no formats sees no button. Only Peru has formats: Shalom, Olva and Dinsides.
- **Which orders:** every selected order goes into the file, in the selection order, with no filter by courier, delivery method, state or payment and no warning about missing data: a missing field stays empty or takes the format's default. Cancelled, pickup and unassigned orders are exported too; the seller is responsible for the selection. Ids of another company or unknown are skipped; if none belongs to the company, there is no file and the dialog says so. An order that changes between the list and the export goes out with its data at the moment of the read.
- **Recipient and destination:** the recipient comes from the order's delivery snapshot; an order with no snapshot uses the buyer's name and phone and no document. A home order exports its address, reference (the destination's instructions) and location. An agency order exports the agency's name and location, never the buyer's district. Pickup and unassigned orders have no destination. Reason: a format reads one neutral shape and never branches on how the order stores its delivery.
- **Limit:** at most **200 orders** per file (initial value, adjustable), separate from the 100 of labels. Reason: each limit protects its own operation, so they are set independently. With 101 to 200 selected, labels are disabled and **Exportar Excel** stays enabled; above 200 it is disabled with «Máximo 200 pedidos».
- **Formats:** they copy the LATAM5S bulk-upload files (sheet name, exact headers and order, fixed values and file name `CargaMasiva_<Courier>_<YYYY-MM-DD>.xlsx`, with the date in the sales time zone). They are not official courier templates: they are validated by a real upload to each portal, and a header or value a portal rejects is fixed in the country format only. Format names in the dialog are catalog values and are not translated.

| Courier | Sheet | Destination columns |
| --- | --- | --- |
| Shalom | `Hoja1` | The recipient's document (empty when none) and phone are always filled. `DESTINO` is the agency name (agency order) or the district (home order) in uppercase, keeping only the last three «/» segments; empty with no destination. Weight and dimensions are the number `0`, quantity the text `1`. |
| Olva | `InputData` | `Tipo de entrega` is «Recojo en Tienda» with the agency in `Tienda` for an agency order, otherwise «Entrega a domicilio». `Departamento` and `Provincia` are the home destination's or the agency location's, never a fixed LIMA, and empty with no destination (reason: an agency order goes to that agency, which can be in another location than the buyer's, and a fixed LIMA would misroute provincial orders). Home orders fill `Distrito`, `Dirección` (address plus « (reference)») and `Referencia`. Shipments are numbered by their position in the file. Fixed values are text: value 0, weight 1 kg, dimensions 10 cm, folios 0, no cargo return, packaging «Paquete», article type «VARIOS», description «MERCADERIA», document type DNI; the document is `00000000` when the recipient has none; the name splits into name, paternal and maternal surname with dots for missing ones. |
| Dinsides | `PEDIDOS` | `DISTRITO` is the home district up to «(», `DIRECCION DE ENTREGA` the address, `OBSERVACION` the reference; all empty for agency and unassigned orders. `CARGA` is `CARGAR`, the amount to collect the text `0.00` and the date `dd/mm/yyyy` of the scheduled dispatch, empty with none. |

- There is no cash on delivery: amounts to collect are `0` / `0.00`. Phones and documents are always text cells, so leading zeros and `+51` survive.
- One order with invalid stored data fails the whole file, as with labels. Reason: the orders are read in one query that fails as a unit.
- The request must carry between 1 and 200 distinct order ids and a format the company's country offers; otherwise it is rejected and no file is generated.
- **Design decisions:**
  - The export is a `POST` action of the API next to label printing, not a page route. Reason: a page route would need its own authentication wiring, and a `GET` with up to 200 ids is too long for a URL.
  - It is its own feature that reads orders through the orders composition. Reason: orders stays unaware of upload formats.
  - The formats live in the module of the company's country; the contract lists no courier names, so a new country adds formats without changing the contract. Reason: couriers and their file layouts are country-specific.
  - The spreadsheet is written with `exceljs`, server only. Rejected: `xlsx@0.18.5` from npm, because it is unmaintained and has unpatched vulnerabilities. `exceljs` stays although the audit flags its dependency `unzipper` (a flaw on archive extraction). Reason: the writer only writes workbooks and never extracts an archive; revisit if the library is ever used to read uploaded files.
  - The geography levels (district, province, department) are accepted in this feature's domain as plain strings, reusing what the orders snapshot already stores. Reason: it avoids duplicating orders' geography now; they leave the domain with the country-agnostic geography refactor, and until then the feature is not covered by the country-agnostic check.

## Printers and batch

This section is about the mobile app; the web panel prints the PDF through the browser.

### Printers

| Printer | Phone and connection | Prints |
| --- | --- | --- |
| Brother QL-810W | Android, Wi-Fi | Dispatch labels on 62 × 100 mm (DK-11202) and product QR labels on 62 × 29 mm (DK-1209) |
| Xprinter XP-420B and TPL TD402S | Android: classic Bluetooth or the home network (the printer on Wi-Fi or cable). iPhone: home network only | Dispatch labels on 100 × 150 mm |

- The XP-420B and the TD402S behave the same, with no code per model. Reason: both speak TSPL. The app sends the label as one image and sends no darkness or speed, so the printer keeps its own settings.
- The app talks to them over raw sockets, without the manufacturers' SDKs. Reason: that covers both models and iPhone without a license. The native part only moves bytes ([`printer-link`](../apps/mobile/modules/printer-link/README.md)).
- iPhone has no Bluetooth printing: iOS offers apps no classic Bluetooth, and Bluetooth Low Energy on these printers is not confirmed.
- The app tells which labels to load; it does not detect the roll or the size.
- Whoever can print dispatch labels can print on any of these printers; there is no separate permission.

### Store's printer

Order labels print on one printer per store, kept on the server and shared by every phone of that store: one per branch with [branches](branches.md) on, one for the business otherwise (it is the main branch's, so switching branches on or off moves nothing). Reason: it is set up once. Only the current printer is kept, without history.

- **Which branch:** the one where the person is, never the order's. Reason: the label has to come out next to the package. It is the branch remembered on the phone for «Nueva venta»; without one, the only one, or the main one for who has every branch; otherwise **Imprimir** asks «¿En qué sucursal estás?» once and remembers the answer. A remembered branch that is no longer the person's is forgotten. A seller without a branch prints nothing and reads «No tienes una sucursal asignada.».
- **Who sets it up:** whoever can print order labels (`orders.dispatch`), only for the branches where they sell. A warehouse keeper neither sees nor changes it. A branch of another business, unknown or not the person's gets the same refusal.
- The last save stays; there is no conflict warning between two phones and nothing tells the others, which use the new one on their next print.
- Only a printer in a local network is saved, and each phone checks the address again before sending. Reason: the label carries the buyer's data.
- A Brother found at a new address updates only the address of the store's printer, and only while the store still has that same Brother. Reason: a phone that refreshes an address can never undo a change of printer.
- The printer saved on a phone never prints order labels. The setup dialog and the printer screen offer it first («Usada en este teléfono: …», **Usar en la tienda**) only while the store has none and this phone can use it.
- An app published without the store's printer neither reads nor changes it: it prints on its phone's printer, after a review.
- Contracts: [`shared/contracts/label-printer.ts`](../shared/contracts/label-printer.ts) and the known printers in [`shared/label-printer.ts`](../shared/label-printer.ts). A new printer kind has to reach the phones before anybody saves one. Reason: an app that does not know it reads the printer as unreadable.

#### Setup dialog

**Impresora de la tienda** opens during a print only when the store's printer is not detected, and after saving a choice the pending labels are sent without another tap. A printer is not detected when the store has none, the phone cannot use it, or it did not connect and it is certain that nothing of the label left. An uncertain label, an open cover, missing labels and any other failure never open it.

| Cause | What the dialog says | Besides choosing another |
| --- | --- | --- |
| No printer | «Tu tienda (or the branch) todavía no tiene impresora. Elige una y se imprimirá lo pendiente.» | — |
| It does not respond | «No pudimos conectar con … Revisa que esté encendida, cerca y que no la esté usando otro teléfono.» On iPhone with a network printer it adds the local network permission and **Abrir ajustes** | **Reintentar** |
| Permission denied, Bluetooth off or pairing rejected | The text of that case, with **Abrir ajustes** for a permission | **Reintentar** |
| The phone cannot use it (iPhone with a Bluetooth printer or the Brother) | «La impresora de la tienda es … Un iPhone no puede usarla. …» | — |

- It always says that the chosen printer stays for the whole store or branch, which labels each row uses and to load them first. Reason: printing continues right after choosing.
- With several branches, **Cambiar** next to the branch name answers where the person is, is remembered for «Nueva venta» and continues on that branch's printer.
- Replacing a printer that the phone cannot use asks first («¿Cambiar la impresora de la tienda?», **Cambiar impresora** / **Conservar la actual**). Reason: it would leave the Android phones without the one they use.
- A choice is checked once and then saved. If saving fails, **Reintentar** saves the same printer without connecting or pairing again, and nothing is printed until it is saved. The dialog does not close while saving.
- Closing it saves nothing. If no label was sent or left uncertain, the print ends and the orders stay selected; otherwise the batch stays stopped.

#### Printer screen

Sees and changes the store's printer without printing: Configuración → «Impresora de la tienda» and, for whoever prints order labels, the printer icon in the Productos header on Android and iPhone. Reason for the icon: sellers set up the printer and do not see Configuración. It shows the printer, its connection and the labels to load, or «Tu tienda todavía no tiene impresora.». A failed read says «No pudimos leer la impresora de la tienda.» with **Reintentar**, never that there is none. With branches on, **Cambiar** (**¿De qué sucursal es la impresora?**) picks which branch's printer is seen and set up without moving the remembered branch; a person with several and none remembered is asked the same.

### Product labels

A product label uses the store's printer when it can print product labels from this phone (the Brother on Android), and otherwise the Brother saved on the phone. Reason: a QR label must never change where everybody's order labels come out.

- The phone's printer is used without reading the store's for who cannot print order labels, and also when the person's branch is unanswered or missing; it never asks for the branch nor opens the setup dialog.
- The product print sheet shows «Impresora de la tienda» with no control for the store's, and **Cambiar** or **Elegir impresora** for the phone's. That list has only Brothers and no typed address, and saves only on the phone; finding none, it says «No se encontró una Brother QL-810W. Revisa que esté encendida y en la misma red que este teléfono.» with **Buscar de nuevo**. On Android it also opens from a failed product label and, for who cannot print order labels, from the printer icon in Productos.
- Reading the store's printer has a limit of 3 seconds. Unread, the phone's Brother is used; without one it says «No pudimos leer la impresora de la tienda.» with **Reintentar**.
- A failed label offers **Elegir impresora** only when the phone's printer was used.

### Choosing a printer

- The phone keeps a printer only for product labels. It survives closing the app and signing out, and nothing about it is stored on the account.
- For the store (setup dialog and printer screen) the list has every printer found with its connection («Wi-Fi», «Red» or «Bluetooth»). A printer reachable over Bluetooth and the network appears once per connection, and the app never switches between them by itself. Two Bluetooth printers with the same name also show the last characters of their address.
- A search that fails or a denied permission does not hide the printers the other searches found.
- The network search connects to port 9100 on the phone's subnet (at most its /24) and **sends nothing**. Reason: a question could alter a receipt or office printer nobody chose. So a network printer is «Impresora sin identificar» until it is chosen.
- Over Bluetooth the list has paired and nearby devices whose name shows one of the two models, printers, and named devices of no known kind; headphones, phones, computers and other known kinds are hidden. A Bluetooth search slows an open connection, so while a Bluetooth print is in progress only paired devices are listed; the search never connects to the printer in use.
- Choosing a printer whose model is unknown first asks «¿Es una Xprinter XP-420B o una TPL TD402S?». A chosen or typed printer is asked its model only after it answers a status query; without a reported model it is named «Impresora de etiquetas», and a typed address asks the question above after that query.
- Choosing a Bluetooth printer connects to it at once, so Android's pairing dialog appears then and not on the first label. A failed or rejected pairing saves nothing and keeps the previous printer. A network printer found by the search is saved even if it does not answer at that moment.
- **Escribir dirección IP** is for the XP-420B and TD402S only, since the search may miss them. The address must belong to a local network (10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16), must answer before it is saved and cannot be the Brother's. Reason: a label carries the buyer's data and must not leave the local network.
- The app never looks for a new address for an XP-420B or TD402S; the seller searches again. Reason: these printers report no identity the app can trust.
- While a print is in progress an XP-420B or TD402S cannot be chosen («La impresora está ocupada con otra impresión.»); the Brother can, and applies to the next print.
- Bluetooth permissions are requested when searching and when printing on a Bluetooth printer, never when opening the app or Sales. The store shares which printer it is; each phone pairs with it on its first print, without searching, and announces the pairing only for a printer it has not paired or reached. Android 11 or earlier needs the location permission for the search and, with location off, lists only paired printers. The system asks for local network access on iPhone at the first connection.

### Sending and batch

- Only one print operation runs at a time across the app, QR included; another request fails as busy instead of queueing. The rest of the app stays usable.
- There is no queue between phones: two may print on one printer at once and their labels interleave. A refused second connection sends nothing and opens the setup dialog. Reason: retrying is enough.
- A batch sends labels one at a time and keeps the printer it started with. **Continuar** and **Reintentar** read the store's printer again, but not the orders or the sender.
- A change of printer never repeats a sent label. Labels not sent are checked against the new paper: those that no longer fit are left out, and one left out before is printed if it now fits.
- A branch refused in the middle of a batch is decided again once, and the pending labels go on there.
- **Detener tanda** opens the sheet from any screen, finishes the label in flight («Deteniendo. Se termina el rótulo actual.») and does not start the next. The stopped batch has **Continuar** and **Descartar tanda**; closing the sheet keeps it, with its card, if a label was sent or left uncertain, and ends the print otherwise. **Descartar tanda** asks no confirmation and lists the pending orders as «No enviado» in the summary.
- A failed label stops the batch; continuing skips the labels already sent. An uncertain result is never resent automatically: the seller checks the output and chooses **Ya salió** or **Reenviar**, and then **Continuar**. Reason: a duplicate label can end up on the wrong package.
- **Ya salió** on the last pending label ends the batch as finished, not as stopped by an error.
- A failure that keeps the printer (open cover, no labels, wrong roll, an image that could not be prepared, the printer busy with a product label) shows its cause with **Continuar**. The Brother names its cause («La impresora no tiene etiquetas.», «Cierra la tapa de la impresora.», «Coloca el rollo de 62 × 100 mm (DK-11202).»).
- The Brother's SDK confirms the print. The XP-420B and TD402S do not, so their batches say «enviados» and ask the seller to check that the labels came out; «Enviado» never means the paper came out. «Impresos» is said only when the printer is known to be a Brother, and not once a label was marked with **Ya salió**.
- A new-printer label is «No enviado» only when no byte of it left the phone (printer unreachable, Bluetooth permission missing, an image that could not be prepared, shown as «No se pudo preparar el rótulo.», or a reported open cover or missing labels). Any doubt is «Resultado incierto». Jams, pause and other reported conditions do not block it.
- Batch progress, a stopped batch included, lives in memory for the session. Closing the app loses it; the seller reselects pending orders. There is no persistent queue or background printing.
- The label image is deleted when each send ends, and leftovers are removed when the app opens. Logs carry codes only, never the label, the buyer, or the printer's address, identity or Bluetooth name. Reason: the label holds the buyer's personal data.

### When an XP-420B or TD402S counts a label as sent

«Enviado» needs a sign that the printer received the label. Reason: anything else claims more than is known.

| Printer behavior | Result |
| --- | --- |
| Answers the status query before the label (the app waits 1.5 s on the network, 2 s over Bluetooth) and again after it (10 s and 20 s) | Sent |
| Answers before the label and not after it | Uncertain |
| Never answers, network, Android | Sent when the system reports that no byte is left unacknowledged, with the connection still open or after the printer closed its side following the app's. On Android 7 only a printer that closes counts |
| Never answers, network, iPhone | Sent only when the printer closes its side after the app's; one that stays connected is uncertain |
| Never answers, Bluetooth | Uncertain: the end of the write only proves that the phone accepted the bytes |

A printer that gives no sign makes the batch stop at every label until the seller decides.

### Known limits

- Nothing has been tried on a physical XP-420B or TD402S, or on an iPhone: port 9100, classic Bluetooth, pairing, what each model answers, the position and darkness of the label, and the iPhone permission alert are unverified. Support for these printers is not announced to customers before that test.
- The phone's own hotspot is not supported: the network search needs the phone on a Wi-Fi or Ethernet network.
- An XP-420B or TD402S reports no identity. If the router gives its address to another device, or a phone prints from another network where a device has that address, the app cannot tell them apart and the label, with the buyer's data, may go there, from any phone of the store. The Brother is recognized by its identity.
- Some Bluetooth printers connect without pairing and never appear as paired, so the first print of each run of the app announces a pairing and connects once more. An unpaired printer that is off is told with the pairing text, which also asks to check that it is on and near.

## Not supported

Setting up the store's printer from the web panel, several printers per store, a store printer for product labels, printing once on another printer without changing the store's, removing the store's printer without choosing another, notifying other phones of a change, printing without connection to Yoyos, printing on the Brother from iPhone, Bluetooth printing from iPhone, product QR labels on the XP-420B or TD402S, receipts or tickets on label printers, other label sizes, configuring a printer's Wi-Fi from the app, direct printing from the web panel to a label printer (it prints the PDF through the browser), editing the sender in the mobile app, official courier waybills or courier integrations, automatic upload to a courier, courier upload files on mobile, a general report, filtering by courier or changing order state on export, batch status changes, products on the label and multiple packages per order.
