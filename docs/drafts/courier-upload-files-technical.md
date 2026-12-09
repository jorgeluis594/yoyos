# Courier upload files: technical design

**Status:** design closed, pending implementation. Based on Todoist task «Exportar Excel de carga masiva por courier (Shalom, Olva, Dinsides) desde Ventas en web» (id `6hqMfvc578FR42FV`); there is no product draft. Base: `main` at `e31fbb44`.

## 1. Technical goal

In the web panel, the seller selects orders in Sales, presses **Exportar Excel**, picks a courier format and downloads one `.xlsx` that they upload by hand to that courier's bulk upload. Core reads the selected orders of the current company, turns each one into a row of the chosen format and returns the file. The operation is read-only: no order, date or state changes and nothing about the export is stored.

```text
order-list.tsx (selection bar) ──POST /api/courier-upload-files { format, orderIds }──▶ courier-upload-files feature
        ▲                                                                                     │ orders.getAggregatesByIds (company scope)
        └──────────── .xlsx (Content-Disposition: attachment) ◀── format of the company's country ┘ + spreadsheet writer
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Web panel only (`apps/core`). Mobile, automatic upload to the courier, a general report, Marvisur, new filters, counts per courier and state changes on export are out of scope (founder, 2026-10-23). |
| Formats | Three formats, Shalom, Olva and Dinsides, copied from LATAM5S: sheet name, exact headers and order, fixed values and file name. The column mapping is the Todoist task's, with the per-variant rules in §6. They are not official courier templates. They are implemented as defined and validated afterwards by a real upload to each portal; a rejected header or value is fixed in the country format only (founder, 2026-12-09). |
| Department and province in Olva | The order's real department and province: for home, the destination's; for agency, the agency's location, because «Recojo en Tienda» sends the package to that agency, which can be in another district than the buyer's (`docs/delivery.md`); empty for an order with no destination. LATAM5S fixes LIMA, which would send a provincial order with the wrong location (founder, 2026-12-09). |
| Which orders | Every selected order goes into the file of the chosen format, in the selection order. There is no filter by courier, method, state or payment and no warning or validation of missing data: missing fields stay empty or take the format's default. Cancelled, pickup and unassigned orders are exported too. |
| Cash on delivery | None: amounts to collect are `0` / `0.00`. |
| Transport | `POST /api/courier-upload-files`, an Express API route next to `POST /api/dispatch-labels`, behind the same `loadApiAccess` + `requireApiCompany` middleware (tenant isolation already open). This is a deliberate departure from the task, which asked for a React Router resource route in `app/routes.ts`. Reason: label printing, which came after the task, set this pattern for an action on a selection of orders. A resource route would need its own authentication wiring, and a GET with up to 200 ids in the URL is too long. |
| Feature | A new feature, `courier-upload-files`. This is a deliberate departure from the task, which put the row mapping in `src/features/orders`. Reason: like `dispatch-labels`, it consumes orders through orders' composition. Orders stays unaware of upload formats, and the formats live in a country module of their own feature. |
| Response | On success, the file bytes with `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="CargaMasiva_<Format>_<YYYY-MM-DD>.xlsx"` and `Cache-Control: no-store`. On failure, the usual JSON `apiError`. |
| Limit | At most **200** orders per file (founder, 2026-10-23; initial value, adjustable). This is separate from the 100 of labels: each limit protects its own operation. |
| Ids of another company or unknown | They are skipped and never exported. If none of the requested ids belongs to the company, the response is `404 ORDERS_NOT_FOUND` and no file is generated. |
| Invalid stored order | One order with invalid stored data fails the whole file with `INVALID_STORED_DATA`, as with labels. Reason: `getAggregatesByIds` reads all the orders in one query and fails as a unit. |
| Country | The formats belong to the Peru country module. The order list offers only the formats of the company's country; with none, there is no **Exportar Excel** button. |
| Spreadsheet library | `exceljs`, server only, behind one small writer function. `xlsx@0.18.5` from npm is excluded: it is unmaintained and has unpatched vulnerabilities. |
| File date | Today in the sales time zone: `today: () => DispatchDate`, wired in composition as `() => limaCalendarDay(new Date())` from `shared/orders-date.ts`. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Order selection in the web list | `apps/core/app/routes/order-list.tsx:76-144`, `src/features/orders/presentation/order-label-selection.ts`, `use-order-label-selection.ts` | Exists. Checkbox per row and per page. The selection survives paging and clears when the scope (filters, search, view, company) changes. `SelectedOrder` = `{ id, number, deliveryMethod, status }`. Reused as is. |
| Selection bar | `src/features/orders/presentation/order-label-selection-bar.tsx` | Exists with **Cancelar** and **Imprimir rótulos (N)**. `summarizeSelection` returns `printableIds` and `overLimit`, which is true above the label limit of 100 (`@shared/contracts/dispatch-labels`); `selectionBarText` then shows that limit. A slot for an extra action is added here (§12). |
| Label printing (reference pattern) | `src/features/dispatch-labels/` (`composition.ts`, `application/create-dispatch-labels.ts`, `presentation/api-routes.ts`, `dispatch-labels-client.ts`), registered at `src/app.ts:129` | Read-only POST over a selection of orders. Ids missing from the company go to `notFound`. Logs `dispatch_labels_created` / `dispatch_labels_failed` without customer data. Its use case takes no `access`: the company is closed over in composition. |
| Loading orders by id | `src/features/orders/composition.ts:839` `orders.getAggregatesByIds(ids, companyId)` → `OrderAggregate[]`; repository `order-repository.ts:318-333` | Exists. One query, scoped to the company. It requires the tenant context and hides unconfirmed catalog orders. Errors are `INVALID_ORDER` and `PERSISTENCE_UNAVAILABLE`. It logs `unable_to_load_orders_by_ids`. Reused as is. |
| Delivery snapshot | `src/features/orders/domain/order-state-machine.ts:33-38` | Three shapes. `home` has a recipient and a destination with address, instructions and location. `agency` has a recipient with a required document, a `destination` (the buyer's district), a `courier { id, name }` and an `agency { name, address, location }`. `store` (pickup) has a recipient and a pickup point. |
| Buyer | `src/features/orders/domain/checkout.ts:13` `OrderBuyer = { contactId, name, phone }` (nullable fields) | Exists; used when the order has no snapshot. |
| Company country in the API | `response.locals.auth.company` is `ReadyAccess.company: Company` (`users/application/user-access.ts:10`), with `country: Country` (`companies/domain/company.ts:6`) | Exists. |
| API error codes | `shared/contracts/registration.ts:38-58` `apiErrorCodeSchema` | Exists. `apiError` validates the code against it, so new codes must be added. |
| Spreadsheet library | `apps/core/package.json` | None installed. Only `pdfkit` exists for documents. |
| Country modules | `src/features/orders/infrastructure/countries/peru/`, `invoicing/.../countries/peru/`, `wallet-payments/.../countries/peru/` | The pattern exists. There is no `shared/countries/`. |
| UI texts | `apps/core/app/locales.ts` (`es`, `pt`); namespace `dispatchLabels` | Exists. |
| Country debt in what this design touches | `shared/orders-date.ts` (`salesTimeZone = "America/Lima"`, `limaCalendarDay`); `order-state-machine.ts:9,31-32` (`PeruDeliveryDistrict`, `@shared/peru-geography`) | The orders domain and `shared` still carry Peru geography and time-zone names. Fixing that is task C of the country-agnostic plan, outside this scope. This design uses them as they are: composition wires `limaCalendarDay`, and its domain copies the snapshot's district, province and department. |

## 4. Gaps this design closes

1. No operation turns orders into a courier bulk-upload row (§5, §6).
2. No country module declares the courier upload formats (§6, §12).
3. No route returns an `.xlsx` (§8, §12).
4. The selection bar has no export action, and no dialog lets the seller pick a format (§12).
5. No spreadsheet writer exists in core (§12, §15).

## 5. Use cases

### `createCourierUploadFile` (new, feature `courier-upload-files`)

```ts
export type CreateCourierUploadFileInput = Readonly<{ format: string; orderIds: readonly OrderId[] }>;
export type CreateCourierUploadFileError = Readonly<{
  code: "FORMAT_NOT_AVAILABLE" | "ORDERS_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "SPREADSHEET_WRITE_FAILED";
  message: string;
}>;
export type CreateCourierUploadFileDependencies = Readonly<{
  /** Formats of the company's country, chosen in composition; empty when the country has none. */
  formats: readonly CourierUploadFormat[];
  /** The company's orders among these ids, in one query; ids of another company or unknown are absent. */
  loadOrders: (ids: readonly OrderId[]) => Promise<Result<readonly OrderAggregate[], CreateCourierUploadFileError>>;
  writeSpreadsheet: (sheet: SpreadsheetSheet) => Promise<Result<Buffer, CreateCourierUploadFileError>>;
  /** Today's calendar date in the sales time zone. */
  today: () => DispatchDate;
}>;
export type CourierUploadFile = Readonly<{ fileName: string; bytes: Buffer; requested: number; exported: number; notFound: number }>;

export async function createCourierUploadFile(
  input: CreateCourierUploadFileInput, deps: CreateCourierUploadFileDependencies,
): Promise<Result<CourierUploadFile, CreateCourierUploadFileError>>
```

There is no `access` parameter, as in `createDispatchLabels`: composition closes `loadOrders` over the company id from the API session, and row-level isolation enforces it in the query.

Flow:

1. Find the format by `id` in `deps.formats`. If it is missing, return `FORMAT_NOT_AVAILABLE`.
2. Load the orders with `loadOrders(input.orderIds)` in one query. Composition maps `INVALID_ORDER` from orders to `INVALID_STORED_DATA` and keeps `PERSISTENCE_UNAVAILABLE`.
3. If none was found, return `ORDERS_NOT_FOUND`.
4. Walk `input.orderIds` in order and skip the absent ones. Turn each found order into a `CourierUploadOrder` with `toCourierUploadOrder` (domain), then into a row with `format.row(order, position)`, where `position` starts at 1 and counts only exported rows.
5. Write the sheet `{ name: format.sheetName, headers: format.headers, rows }` with `writeSpreadsheet`.
6. Return the file with `fileName = format.fileName(deps.today())` and the counts. Nothing is written to the database.

### Available formats (composition only)

There is no use case. `courierUploadFiles.formats(country)` in composition returns `{ id, name }[]` from the country module, or an empty list for countries without one. The order-list loader calls it to show or hide the button and to fill the dialog.

## 6. Domain and typing

```ts
/** Neutral view of an order for any upload format. It hides the snapshot shapes and the buyer fallback from the country formats. */
export type CourierUploadOrder = Readonly<{
  recipient: Readonly<{ name: string | null; phone: string | null; document: string | null }>;
  destination:
    | Readonly<{ kind: "home"; address: string; reference: string | null; district: string; province: string; department: string }>
    | Readonly<{ kind: "agency"; agencyName: string; district: string; province: string; department: string }>
    | Readonly<{ kind: "none" }>;
  scheduledDispatchDate: DispatchDate | null;
}>;

/** A number stays numeric in the cell and a string stays text. */
export type CourierUploadCell = string | number;
export type CourierUploadFormat = Readonly<{
  id: string;          // stable identifier, e.g. the courier code; never shown
  name: string;        // name shown in the dialog
  sheetName: string;
  headers: readonly string[];
  row: (order: CourierUploadOrder, position: number) => readonly CourierUploadCell[];
  fileName: (today: DispatchDate) => string;
}>;

export type SpreadsheetSheet = Readonly<{ name: string; headers: readonly string[]; rows: readonly (readonly CourierUploadCell[])[] }>;
```

- `CourierUploadOrder` is new because the formats need one stable shape with the recipient already resolved. If the formats read `OrderAggregate` directly, each country format would branch on the snapshot shapes and on the missing-snapshot case.
  - It uses the geography levels the orders snapshot already stores (district, province, department), copied as plain strings. Decoupling geography from the country is a separate refactor, deferred by the founder (2026-12-09); see §15.
  - It carries only what some column uses. The order number and the courier name feed no column.
- `toCourierUploadOrder(order: OrderAggregate): CourierUploadOrder` is pure domain:
  - `home` → `kind: "home"` with `destination.address`, `destination.instructions` as `reference`, and the destination's district, province and department.
  - `agency` → `kind: "agency"` with `agency.name` and the district, province and department of `agency.location`. The buyer's `destination` is not used.
  - `store` or no snapshot → `kind: "none"`.
  - The recipient comes from the snapshot. With no snapshot it is the buyer's name and phone with no document. The document is `identity.document` when `kind === "document"`, otherwise `null`.
- `CourierUploadFormat` is the interface the country implements. `row` returns the cells in the order of `headers`; a unit test checks the lengths match.
- `DispatchDate` (the existing `YYYY-MM-DD` brand) is reused for "today"; no new date type is created.
- The use case does not parse `format`: it is an opaque id checked against `deps.formats`. The contract does not list format names, so a new country adds formats without changing the contract.

### Per-variant values of the Peru formats

The column tables of the Todoist task apply as written. These rules close what the task leaves open for each destination kind:

| Format · column | home | agency | none (pickup or no delivery) |
| --- | --- | --- | --- |
| Shalom `DESTINATARIO (DOC)` / `TELF. DESTINATARIO` | recipient document (empty if none) / phone | same | same; the buyer's when there is no snapshot |
| Shalom `DESTINO` | district in uppercase | agency name in uppercase | empty |
| Olva `Tipo de entrega` | «Entrega a domicilio» | «Recojo en Tienda» | «Entrega a domicilio» |
| Olva `Departamento` / `Provincia` | destination's | agency location's | empty |
| Olva `Distrito` / `Dirección` | district / address + « (reference)» when there is one | empty / empty | empty / empty |
| Olva `Tienda` | empty | agency name | empty |
| Olva `Referencia` | reference or empty | empty | empty |
| Dinsides `DISTRITO` / `DIRECCION DE ENTREGA` | district up to «(», trimmed / address | empty / empty | empty / empty |
| Dinsides `OBSERVACION` | reference or empty | empty | empty |

The «/» rule of Shalom `DESTINO` (keep the last three segments joined by «/») applies to both the district and the agency name.

Fixed cells, with their cell type:
- **Olva:** `Valor del Envío (S/.)` `"0"`, `Peso (kg)` `"1"`, `Largo`/`Ancho`/`Alto (cm)` `"10"` and `# Folios` `"0"` are text. `¿Retorno de Cargo?` is `NO`, `Tipo Empaque` `Paquete`, `Tipo Artículo` `VARIOS`, `Descripción de Artículo` `MERCADERIA` and `Tipo Documento` `DNI`.
- **Shalom:** `ALTO`, `ANCHO`, `LARGO` and `PESO` are the number `0`; `CANTIDAD` is the text `"1"`.
- **Dinsides:** `CARGA` is `CARGAR`; `MONTO A COBRAR …` is the text `"0.00"`.

Phones and documents are always text.

| Layer | Types and authority |
| --- | --- |
| Domain (`courier-upload-files/domain/`) | `CourierUploadOrder`, `CourierUploadFormat`, `CourierUploadCell`, `SpreadsheetSheet`, `toCourierUploadOrder`. |
| Country module (`infrastructure/countries/peru/`) | The three formats: headers, fixed values, transforms (uppercase, «/» segments, name split, `dd/mm/yyyy`) and file name. |
| Application | `createCourierUploadFile`: format membership, row order, counts. |
| Presentation | Request schema, HTTP mapping, response headers, button and dialog. |

## 8. Contracts between applications

Mobile does not consume the route, so the request schema lives in `src/features/courier-upload-files/presentation/schemas.ts`, not in `shared/contracts`.

```ts
export const courierUploadMaxOrders = 200; // initial value, adjustable
export const createCourierUploadFileRequestSchema = z.strictObject({
  format: z.string().min(1).max(40),
  orderIds: z.array(z.uuid()).min(1).max(courierUploadMaxOrders)
    .refine((ids) => new Set(ids).size === ids.length, "Duplicate order ids"),
});
```

`FORMAT_NOT_AVAILABLE` and `ORDERS_NOT_FOUND` are added to `apiErrorCodeSchema` in `shared/contracts/registration.ts`.

| Situation | HTTP | Body |
| --- | --- | --- |
| File generated | 200 | `.xlsx` bytes with the headers in §2 |
| Not JSON | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| Invalid body (empty, more than 200 or duplicate ids, missing format) | 400 | `INVALID_INPUT` |
| Format not offered for the company's country | 400 | `FORMAT_NOT_AVAILABLE` |
| No requested order belongs to the company | 404 | `ORDERS_NOT_FOUND` |
| Database unavailable | 503 | `SERVICE_UNAVAILABLE` |
| Invalid stored data or writer failure | 500 | `INTERNAL_ERROR` |

## 9. Events and cross-feature integration

There are no events. `courier-upload-files` uses `orders.getAggregatesByIds` from `features/orders/composition.ts` and imports `OrderAggregate` and the snapshot types from the file that defines them. Orders imports nothing from `courier-upload-files`: the bar in orders receives the export button as a slot, and `app/routes/order-list.tsx`, which is not a feature, composes both features.

## 11. Transactions and concurrency

There is one read: one query, under the tenant isolation the API middleware already opened. There is no transaction or lock, because nothing is written. Two simultaneous exports are independent. An order that changes between the list and the export goes out with its data at the moment of the read.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/src/features/courier-upload-files/domain/courier-upload-order.ts` | `CourierUploadOrder`, `CourierUploadFormat`, `CourierUploadCell`, `SpreadsheetSheet`, `toCourierUploadOrder`. |
| `.../application/create-courier-upload-file.ts` | Use case and its types. |
| `.../infrastructure/countries/peru/shalom-format.ts`, `olva-format.ts`, `dinsides-format.ts` | One format per file, implementing `CourierUploadFormat` and its pure transforms. |
| `.../infrastructure/countries/peru/formats.ts` | `peruCourierUploadFormats: readonly CourierUploadFormat[]`. |
| `.../infrastructure/spreadsheet-writer.ts` | `writeSpreadsheet(sheet)` with `exceljs`: one worksheet, header row and data rows, number cells as numbers and string cells as text. Library errors become `SPREADSHEET_WRITE_FAILED`. |
| `.../composition.ts` | Selects the formats by company country (`PE` → Peru module, otherwise `[]`), wires `loadOrders` to `orders.getAggregatesByIds` with the error mapping in §5, `today` with `limaCalendarDay` and the writer, and logs the outcome. Exports `courierUploadFiles = { create, formats }`. |
| `.../presentation/schemas.ts` | Request schema and `courierUploadMaxOrders`. |
| `.../presentation/api-routes.ts` | `POST /`: validates JSON and body, takes the company id and country from `response.locals.auth.company`, maps codes to HTTP and sends the bytes with the headers. |
| `.../presentation/courier-upload-files-client.ts` | `requestCourierUploadFile({ format, orderIds })`: `fetch` POST same-origin, 30 s timeout. On 200 it returns the blob and the name from `Content-Disposition`; otherwise it returns the error `code`. |
| `.../presentation/courier-upload-button.tsx` | **Exportar Excel** button (outline) for the selected ids. It is disabled above `courierUploadMaxOrders`, with the visible hint «Máximo 200 pedidos» next to it. It opens the dialog. |
| `.../presentation/courier-upload-dialog.tsx` | Dialog (`ui/dialog`, `ui/radio-group`) with the formats from the loader, the first one preselected, **Descargar** and **Cancelar**. On success it downloads the file through an `<a download>` with an object URL and closes. On error it shows a message and keeps the dialog open. |
| `apps/core/src/app.ts` | `app.use("/api/courier-upload-files", courierUploadFileRoutes)` next to dispatch labels. |
| `shared/contracts/registration.ts` | `FORMAT_NOT_AVAILABLE` and `ORDERS_NOT_FOUND` in `apiErrorCodeSchema`. |
| `src/features/orders/presentation/order-label-selection.ts` | `summarizeSelection` adds `ids`: every selected id, in selection order. Label fields and `overLimit` do not change. |
| `src/features/orders/presentation/order-label-selection-bar.tsx` | Optional `extraAction?: ReactNode` prop, rendered before **Imprimir rótulos**. The bar's text does not change: its counts and its limit message refer to labels only. |
| `apps/core/app/routes/order-list.tsx` | The loader adds `courierUploadFormats` (from `courierUploadFiles.formats(company.country)`) to its schema. When the list has formats, the page passes `<CourierUploadButton orderIds={summary.ids} formats={…} />` as `extraAction`. |
| `apps/core/app/locales.ts` | `courierUploads` namespace in `es` and `pt`: button, limit hint, dialog title, description, download, error messages per code. Format names come from the country module, not from i18n. |
| `apps/core/package.json` / lockfile | `exceljs`, added with pnpm and the frozen lockfile. |
| `docs/dispatch-preparation.md` | On merge: remove «courier upload spreadsheets» from «Not supported» and add a «Courier upload files» section with the rules in §2 and §6. |

Behavior of the bar by number of selected orders:

| Selected | Bar text | Imprimir rótulos | Exportar Excel |
| --- | --- | --- | --- |
| 1–100 | unchanged (counts and skipped orders for labels) | enabled if any is printable | enabled |
| 101–200 | «Puedes imprimir hasta 100 rótulos a la vez» | disabled | enabled |
| over 200 | «Puedes imprimir hasta 100 rótulos a la vez» | disabled | disabled, with «Máximo 200 pedidos» |

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `courier_upload_file_created` | info | `composition.ts` after the use case | `["event", "format", "requested", "exported", "notFound", "durationMs"]` |
| `courier_upload_file_rejected` | warn | `composition.ts` | `["event", "format", "requested", "errorCode"]` for `FORMAT_NOT_AVAILABLE` and `ORDERS_NOT_FOUND` |
| `courier_upload_file_failed` | error | `composition.ts` | `["event", "format", "requested", "errorCode", "stage"]` with `stage` = `load_orders` or `write_spreadsheet` |

- `courier_upload_file_failed` is the operation's summary. With `stage: load_orders`, the technical cause is already in the repository's `unable_to_load_orders_by_ids` and is not repeated.
- The company is already bound to the request log by `bindCompanyToRequest`.
- Order ids, names, phones, documents, addresses and the file bytes are never logged. `format` is the format id (a catalog value), not a state.

## 14. Tests

### Core unit

Domain (`courier-upload-order.test.ts`):
- `test("maps a home order to a home destination with the instructions as reference and the destination location")`
- `test("maps an agency order to the agency name with the agency location, not the buyer's district")`
- `test("maps a pickup order to no destination")`
- `test("uses the buyer name and phone without document when the order has no delivery")`
- `test("leaves the document empty when the recipient has no document")`

Shalom (`shalom-format.test.ts`):
- `test("shalom format has sheet Hoja1 and its thirteen headers in the exact order")`
- `test("shalom writes the recipient document and phone, empty document when there is none")`
- `test("shalom destination is the agency name in uppercase, or the district in uppercase for home")`
- `test("shalom destination keeps only the last three segments when the name has slashes")`
- `test("shalom destination is empty for an order with no destination")`
- `test("shalom dimensions and weight are numeric zero and quantity is the text 1")`

Olva (`olva-format.test.ts`):
- `test("olva format has sheet InputData and its twenty-six headers in the exact order")`
- `test("olva numbers shipments by position in the file")`
- `test("olva agency order is store pickup with the agency name and no district or address")`
- `test("olva home order joins the address and the reference in parentheses")`
- `test("olva pickup and unassigned orders are home delivery with empty location and address")`
- `test("olva takes department and province from the home destination or the agency location")`
- `test("olva leaves department and province empty for an order with no destination")`
- `test("olva writes its fixed values as text: value 0, weight 1, dimensions 10, folios 0, return NO, document type DNI")`
- `test("olva uses 00000000 when the recipient has no document")`
- `test("olva splits a one-word name with dots for both surnames")`
- `test("olva splits a two-word name into name and paternal surname with a dot for maternal")`
- `test("olva splits a name of three or more words keeping the rest as maternal surname")`

Dinsides (`dinsides-format.test.ts`):
- `test("dinsides format has sheet PEDIDOS and its twelve headers in the exact order")`
- `test("dinsides writes CARGAR and the text 0.00 as amount to collect")`
- `test("dinsides district drops everything from the opening parenthesis")`
- `test("dinsides leaves district and address empty for agency and unassigned orders")`
- `test("dinsides writes the scheduled dispatch date as dd/mm/yyyy and leaves it empty when there is none")`
- `test("dinsides puts the reference in the observation column")`

All formats:
- `test("every format returns as many cells per row as headers")`
- `test("file name is CargaMasiva_<Format>_<YYYY-MM-DD>.xlsx with today's date")`

Use case (`create-courier-upload-file.test.ts`, with fakes):
- `test("exports one row per found order in the requested order")`
- `test("skips ids the company does not have and reports them as not found")`
- `test("rejects a format the company's country does not offer")`
- `test("fails with orders not found when no requested order belongs to the company")`
- `test("exports cancelled, pickup and unassigned orders like any other")`
- `test("propagates persistence unavailable without writing a file")`
- `test("fails the whole file with invalid stored data when an order cannot be read")`
- `test("propagates a spreadsheet writer failure")`

Selection and bar:
- `test("summary lists every selected id for export, including orders skipped for labels")`
- `test("export button is enabled with 150 selected while label printing is disabled")`
- `test("export button is disabled with the 200 hint above 200 selected")`
- `test("bar renders no export button when the list has no formats")`

### Core integration

`spreadsheet-writer.integration.test.ts`:
- `test("writes a workbook that reads back with the sheet name, headers, numeric and text cells")`

`api-routes.integration.test.ts`:
- `test("returns an xlsx attachment with the format's file name and one row per order")` (reads the file back)
- `test("never exports orders of another company")`
- `test("rejects an unknown format with 400")`
- `test("rejects an empty selection, duplicate ids and more than 200 ids with 400")`
- `test("answers 404 when no requested order belongs to the company")`
- `test("leaves the orders unchanged after exporting")`
- `test("requires an authenticated company")`

### Web E2E (`tests/e2e/courier-upload-files.spec.ts`)

- `test("seller selects orders, exports the Olva format and downloads an xlsx with those orders")`

### Pending manual checks

- Upload a Shalom file generated by Yoyos to Shalom Pro's bulk upload, and an Olva file to Olva's. Note which columns each portal accepts, rejects or asks to complete. Results go in the pull request.
- Open the file in Excel and in Google Sheets and confirm the text cells (`"1"`, `"0"`, `00000000`, phones) are not turned into numbers.

## 15. Limits and checks during implementation

- `exceljs`: check that the current version installs on Node 24 and that `pnpm audit` reports no high vulnerabilities. If it does, use the official SheetJS tarball behind the same `writeSpreadsheet`.
- Phones and documents are written as text cells, so a leading zero or a `+51` is not lost.
- Download in the browser: use `URL.createObjectURL` plus `<a download>`, and revoke the URL after the click. Check it on mobile Safari and Chrome.
- The format names in the dialog are catalog values from the country module. They are not translated.
- Geography levels in the domain: `CourierUploadOrder` names district, province and department, which goes against rule 5.7 of the architecture guide. This is accepted by the founder (2026-12-09) to reuse what orders already stores; it moves to the country-agnostic geography refactor together with orders (task C of the country-agnostic plan). `courier-upload-files` is not added to `scripts/check-country-agnostic.sh` until then.
- `exceljs` stays although `pnpm audit` flags its dependency `unzipper` (zip-slip on extraction only). The writer only writes workbooks and never extracts an archive, so the flaw is not reachable; revisit if the dependency is ever used to read uploaded files.
- Out of scope, with no risk of loss: mobile, official templates, a general report, automatic upload, filtering by courier and marking orders as shipped on export.

## 16. Implementation plan

### Order and parallelism

T1 and T2 run in parallel. T3 depends on both.

### T1. Formats and use case (no HTTP)

**Scope:** domain `courier-upload-order.ts`, the three Peru formats and `formats.ts`, `create-courier-upload-file.ts`, `spreadsheet-writer.ts` with `exceljs` (dependency added), unit tests for the domain, formats and use case, and the writer integration test.
**Out of scope:** route, UI.
**Acceptance criteria:**
1. An agency order for «Juan Pérez Rojas», DNI 45678912, at agency «Shalom Arequipa Centro» in Arequipa produces an Olva row with:
   - `Tipo de entrega` = «Recojo en Tienda» and `Tienda` = the agency name;
   - `Departamento` = `Provincia` = «AREQUIPA»;
   - `Nombres` = «Juan», `Apellido Paterno` = «Pérez», `Apellido Materno` = «Rojas».
2. The same order in Shalom has `DESTINO` = «SHALOM AREQUIPA CENTRO», `ALTO` = `0` (number) and `CANTIDAD` = `"1"` (text).
3. A home order without a scheduled date has an empty `FECHA DE ENTREGA` in Dinsides.
4. A written workbook reads back with the sheet name, the headers and the cell types.
**Depends on:** nothing.

### T2. Export from the order list (UI against a stubbed client)

**Scope:** `summarizeSelection` (`ids`), the `extraAction` slot of the bar, `courier-upload-button.tsx`, `courier-upload-dialog.tsx`, `courier-upload-files-client.ts`, `courierUploads` texts in `es` and `pt`, and the selection and bar unit tests.
**Out of scope:** route, formats.
**Acceptance criteria:**
1. With 3 orders selected, one of them pickup, **Exportar Excel** is enabled and the dialog sends all 3 ids.
2. With 150 selected, **Imprimir rótulos** is disabled with the 100 message and **Exportar Excel** is enabled.
3. With 201 selected, **Exportar Excel** is disabled and shows «Máximo 200 pedidos».
4. With no formats in the loader, the button does not appear.
**Depends on:** nothing (the loader field and the client contract are fixed in §8 and §12).

### T3. Route, loader and end to end

**Scope:** `presentation/schemas.ts`, `api-routes.ts`, the new error codes in `apiErrorCodeSchema`, wiring in `app.ts`, `composition.ts` with logs, the order-list loader with `courierUploadFormats`, route integration tests, the E2E test, and the update to `docs/dispatch-preparation.md`.
**Out of scope:** new formats, mobile.
**Acceptance criteria:**
1. Selecting 2 orders of the company and 1 id of another company, then exporting Olva, downloads `CargaMasiva_Olva_<today>.xlsx` with 2 data rows.
2. An export leaves `updatedAt`, state and dates of the orders unchanged.
3. Posting `format: "fedex"` answers 400 `FORMAT_NOT_AVAILABLE`.
**Depends on:** T1, T2.

### Final verification

The manual checks in §14: real uploads to Shalom Pro and Olva, and opening the file in Excel and Google Sheets. Their results go in the pull request.
