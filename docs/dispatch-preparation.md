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

## Selection and print review

### Mobile

1. The seller filters Sales and selects one or more orders. The selection survives paging and clears when filters or the company change; Select all affects only the visible page.
2. Before printing, a review lists ready orders and excluded ones with what is missing (for example "8 labels ready; 2 orders need data"), each with a link to the order.
3. Only ready orders print; incomplete ones do not block the rest.
4. The review reads the effective sender every time it opens, never a value cached at login. If the read fails, it shows an error with **Reintentar**, reads no orders and prints nothing; it never falls back to the company name. Reason: the fallback applies only when the sender is not configured, so a configured sender is never replaced by a wrong one.
5. The review always shows the chosen printer, with **Elegir impresora** or **Cambiar**, and the notice of which labels to load. Whether a label fits is checked against that printer's paper, so changing the printer recalculates the lists without reading the orders again. Without a printer there is no notice and no order is excluded for space.
6. **Imprimir** without a printer opens the chooser and sends nothing; after choosing, the seller is back in the review and taps **Imprimir** again. Reason: the fit and the paper notice must be visible before anything is sent.

The same review opens from the Sales selection, the order detail and the new sale review, on Android and iPhone.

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

## Printer and batch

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

### Choosing a printer

- One printer per phone, for every kind of label. Choosing another replaces it, and it survives closing the app and signing out. Nothing about it is stored on the account or the order.
- The chooser opens from the review and a stopped batch and, on Android, also from the product print sheet, a failed product label and the printer icon in Productos.
- It lists every printer found with its connection («Wi-Fi», «Red» or «Bluetooth»). A printer reachable over Bluetooth and the network appears once per connection, and the app never switches between them by itself. Two Bluetooth printers with the same name also show the last characters of their address.
- A search that fails or a denied permission does not hide the printers the other searches found.
- The network search connects to port 9100 on the phone's subnet (at most its /24) and **sends nothing**. Reason: a question could alter a receipt or office printer nobody chose. So a network printer is «Impresora sin identificar» until it is chosen.
- Over Bluetooth the list has paired and nearby devices whose name shows one of the two models, printers, and named devices of no known kind; headphones, phones, computers and other known kinds are hidden. A Bluetooth search slows an open connection, so while a Bluetooth print is in progress only paired devices are listed; the search never connects to the printer in use.
- Choosing a printer whose model is unknown first asks «¿Es una Xprinter XP-420B o una TPL TD402S?». A chosen or typed printer is asked its model only after it answers a status query; without a reported model it is named «Impresora de etiquetas», and a typed address asks the question above after that query.
- Choosing a Bluetooth printer connects to it at once, so Android's pairing dialog appears then and not on the first label. A failed or rejected pairing saves nothing and keeps the previous printer. A network printer found by the search is saved even if it does not answer at that moment.
- **Escribir dirección IP** is for the XP-420B and TD402S only, since the search may miss them. The address must belong to a local network (10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16), must answer before it is saved and cannot be the Brother's. Reason: a label carries the buyer's data and must not leave the local network.
- The app never looks for a new address for an XP-420B or TD402S; the seller searches again. Reason: these printers report no identity the app can trust.
- While a print is in progress an XP-420B or TD402S cannot be chosen («La impresora está ocupada con otra impresión.»); the Brother can, and applies to the next print. A running batch keeps the printer it started with.
- Bluetooth permissions are requested only when searching, never when opening the app or Sales, and printing only checks them. Android 11 or earlier needs the location permission for the search and, with location off, lists only paired printers. The system asks for local network access on iPhone at the first connection.

### Sending and batch

- Only one print operation runs at a time across the app, QR included; another request fails as busy instead of queueing. The rest of the app stays usable.
- A batch sends labels one at a time. Stop finishes the label in flight and does not start the next.
- A failed label stops the batch; continuing skips the labels already sent. An uncertain result is never resent automatically: the seller checks the output and chooses **Ya salió** or **Reenviar**. Reason: a duplicate label can end up on the wrong package. There is no confirmation before each print.
- **Ya salió** on the last pending label ends the batch as finished, not as stopped by an error.
- A batch stopped by a failure offers **Elegir impresora**. After a change it shows the new paper notice and sends nothing until **Continuar**; a pending label that does not fit the new paper is not sent.
- The Brother's SDK confirms the print. The XP-420B and TD402S do not, so their batches say «enviados» and ask the seller to check that the labels came out; «Enviado» never means the paper came out.
- A new-printer label is «No enviado» only when no byte of it left the phone (printer unreachable, Bluetooth permission missing, an image that could not be prepared, shown as «No se pudo preparar el rótulo.», or a reported open cover or missing labels). Any doubt is «Resultado incierto». Jams, pause and other reported conditions do not block it.
- Batch progress lives in memory for the session. Closing the app loses it; the seller reselects pending orders. There is no persistent queue or background printing.
- The label image is deleted when each send ends, and leftovers are removed when the app opens. Logs carry codes only, never the label, the buyer or the printer address. Reason: the label holds the buyer's personal data.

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
- If the router gives the printer's address to another device, the app cannot tell them apart and the label may go to that device.

## Not supported

Printing on the Brother from iPhone, Bluetooth printing from iPhone, product QR labels on the XP-420B or TD402S, receipts or tickets on label printers, other label sizes, configuring a printer's Wi-Fi from the app, direct printing from the web panel to a label printer (it prints the PDF through the browser), editing the sender in the mobile app, official courier waybills or courier integrations, automatic upload to a courier, courier upload files on mobile, a general report, filtering by courier or changing order state on export, batch status changes, products on the label and multiple packages per order.
