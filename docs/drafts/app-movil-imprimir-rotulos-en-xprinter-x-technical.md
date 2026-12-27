# Dispatch labels on Xprinter XP-420B and TPL TD402S on mobile: technical design

**Status:** design closed, pending implementation. Based on [the product definition](app-movil-imprimir-rotulos-en-xprinter-x.md). Base: branch `app-movil-imprimir-rotulos-en-xprinter-x`, commit `b76c989b8`.

## 1. Technical goal

The mobile app sends each ready dispatch label to a TSPL printer as one 100 × 150 mm bitmap, over the home network (Android and iPhone) or classic Bluetooth (Android). The printing feature gains a second adapter beside the Brother one. A new native module only moves bytes; the TSPL protocol, the image conversion and every rule live in TypeScript. Core, the web panel, the database and the JSON contracts do not change.

```text
review / batch (orders) ── purpose "dispatch" ──> printing operations ──> adapter of the chosen printer
        │ fit and render for the printer's paper            ├─ brother ─> brother-printer module (Android)
        └─ shared/dispatch-label layout                     └─ tspl ───> encoder ─> printer-link module
                                                                            network: Android, iPhone
                                                                            Bluetooth: Android
```

"TSPL printer" in this document means either new printer. The code has no branch per model.

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Adapter | One `tspl` adapter for both models, registered on Android and iOS. `brother` stays Android only. |
| Native code | New local Expo module `printer-link` with general operations: scan, open, exchange, write, finish, close. It knows no TSPL, label, model or order. No vendor SDK: raw sockets cover both models and iPhone without a license. |
| Network transport | TCP to port 9100 (initial value). Assumption: both models listen there; no store listing confirms it. |
| Bluetooth transport | Classic Bluetooth serial profile (RFCOMM). Assumption: both models offer it; a printer with Bluetooth Low Energy only would not work. |
| Network search | Connect to port 9100 on the addresses of the phone's own subnet, at most the 254 of its /24. No multicast or Bonjour: iOS restricts them with an entitlement and these printers are not known to announce themselves. |
| Identification | The status query goes first. The model query is sent only to a device that answered the status one, because a printer that does not speak TSPL could print the model query as text. |
| Unidentified Bluetooth device | A Bluetooth printer whose model is not reported follows the «Impresora sin identificar» flow, as a network one does. |
| Label image | The renderer still draws a PNG at the printer's profile. The adapter reads its pixels with Skia, converts them to 1 bit in a pure function and sends a `BITMAP`. |
| TSPL paper | 800 × 1200 dots at 203.2 dpi (8 dots/mm), gap 3 mm (initial value, adjustable). Darkness and speed are not sent, so the printer keeps its own settings. |
| Typography at 100 × 150 mm | Base 18 pt, minimum 9 pt, inner margin 4 mm (initial values). As at 62 × 100 mm, the numbers are the base size: headings are drawn at 0.8 of it and the recipient's name at 1.5. |
| Reported conditions | Cover open and no labels block the send; with both, the cover is reported first. Any other status sends, because the product defines no message for it. |
| Evidence of delivery | See [Outcome of a send](#outcome-of-a-send). |
| Printer during a batch | A reservation keeps the printer it started with. A printer chosen meanwhile applies to the next reservation. |
| Saved printer | Same key and version (`printing.printer.v1`); the locator differs per adapter. A saved Brother is read unchanged. |
| Changed address | The app never looks for the printer at another address: these printers are not known to report a stable identity. |
| Timeouts | Constants next to the adapter, marked as initial values. They are not environment variables: a phone build has no per-environment printer. |
| iPhone build check | The Swift part is compiled by a workflow started by hand on a macOS runner; there is no Mac in the development setup. |
| Order of work | Four tasks in two waves ([section 16](#16-implementation-plan)). |

## 3. Verified current state

Paths are relative to `apps/mobile/` unless they start with `shared/` or `docs/`.

| Piece | Location | State |
| --- | --- | --- |
| Printing types | `src/features/printing/domain/printing.ts` | `LabelFormat` admits 62 × 29 and 62 × 100 only; the receipt is always `sdk` |
| Adapter contract | `src/features/printing/application/contracts.ts` | `validateSelection`, `discover`, `resolve`, `send`; reused and extended |
| Operations | `src/features/printing/application/printing-operations.ts` | `discoverPrinters` stops at the first adapter that fails; `withPrinter` refuses a second operation as `PRINTER_BUSY`; the image is removed in a `finally` |
| Brother adapter and module | `src/features/printing/infrastructure/brother-adapter.ts`, `modules/brother-printer` | Android only |
| Preference | `src/features/printing/infrastructure/printer-preference.ts` | SecureStore, kept after signing out |
| Temporary images | `src/features/printing/infrastructure/temporary-documents.ts` | Removes only `yoyos-label-*.png` |
| Notice and chooser | `src/features/printing/presentation/print-provider.tsx` | One file; the chooser is a `Modal` with buttons, Android only; any selection made while a failed notice is visible resumes that print |
| Dispatch review and batch | `src/features/orders/presentation/dispatch-print-review.tsx`, `src/features/orders/application/{order-printing,dispatch-print-batch}.ts` | The fit uses the Brother paper always; failures show the raw technical message |
| Dispatch renderer | `src/features/orders/infrastructure/dispatch-label-renderer.ts` | Margin fixed at 2 mm, default typography; writes `yoyos-dispatch-label-<uuid>.png` |
| Label building and layout | `shared/dispatch-label/{build,layout}.ts` | Geometry and typography are already inputs; used by core too |
| Entry points | `order-history-screen.tsx`, `order-detail-screen.tsx`, `new-order-screen.tsx` in `src/features/orders/presentation` | Conditioned to `Platform.OS === "android"` |
| Product printing | `src/features/products/{application/product-printing,presentation/product-print-work,presentation/product-print-sheet}` | Uses the same operations and notice |
| iOS configuration | `app.config.js` | `infoPlist` only in development; no local network text |
| Android target | React Native 0.86.3 | Target SDK 36: a local network connection needs no runtime permission |
| Native module checks | `.github/workflows/notification-reader-native.yml` | Pattern of an isolated test app per module |

**Defect found by reading the code, not reproduced on a device:** the dispatch image is named `yoyos-dispatch-label-…`, while the Brother module accepts only `yoyos-label-…` and the cleanup removes only `yoyos-label-…`. As written, a dispatch label on the Brother is rejected before sending («Image is outside the print cache») and its image, with the buyer's data, stays on the phone. T0 fixes it, because acceptance criteria 14 and 15 depend on it.

## 4. Gaps this design closes

1. No transport reaches a printer without the Brother SDK, and none exists on iPhone (§10, T1).
2. The app does not speak TSPL (§6, T2).
3. One failing search hides the printers found by the others (§5.1).
4. The paper is fixed per type of label instead of depending on the printer (§5.4, §6).
5. The fit is decided once, for the Brother paper (§5.5).
6. Choosing a printer always resumes a failed notice, even from another screen (§5.6).
7. A printer chosen for a label it cannot print has no outcome of its own (§5.6).
8. A failure or a printer change does not offer the chooser and paper notice in the batch (§10).
9. The dispatch image is neither accepted by the Brother module nor deleted (§3).
10. iPhone shows no entry point and declares no local network text (§10).

## 5. Use cases

All of them belong to `printing` except §5.5. They run on the phone for the signed-in seller; there is no `access` parameter, because the printer belongs to the phone and no company data is read. Orders are still read through the existing authorized endpoints.

### 5.1 `discoverPrinters` (changes)

- **Input:** `onUpdate: (discovery: PrinterDiscovery) => void`.
- **Output:** `PrinterDiscovery`. It is not a `Result`: a search can find printers and fail in one source at the same time, so problems are data.

```ts
export type DiscoveryProblem = CodedError<
  | "BLUETOOTH_PERMISSION_DENIED" | "LOCATION_PERMISSION_DENIED" | "BLUETOOTH_OFF"
  | "PERMISSION_DENIED" | "NO_LOCAL_NETWORK" | "IDENTITY_NOT_REPORTED" | "DISCOVERY_FAILED" | "PRINTING_UNAVAILABLE">;
export type PrinterDiscovery = Readonly<{ printers: readonly PrinterSelection[]; problems: readonly DiscoveryProblem[] }>;
```

1. Run every adapter's search at the same time; the `tspl` adapter reports its Bluetooth and network sources separately.
2. After each source ends, merge and call `onUpdate`, so network printers do not wait for Bluetooth.
3. Merge: remove repeated printer ids; remove a TSPL network candidate whose address is that of a Brother found.
4. Problems: one per code, Bluetooth first. `NO_LOCAL_NETWORK` replaces the Brother's `DISCOVERY_FAILED`, which has the same cause.

`IDENTITY_NOT_REPORTED` replaces the current comparison against the text of the message. The Brother adapter returns its identified printers together with that problem.

### 5.2 `findPrinterAt` (new)

- **Input:** `{ address: string; found: readonly PrinterSelection[] }`.
- **Output:** `Result<PrinterSelection, FindPrinterError>`.
- **Errors:** `INVALID_ADDRESS`, `NOT_LOCAL_ADDRESS`, `OTHER_PRINTER_ADDRESS`, `PRINTER_NOT_RESPONDING`, `PRINTER_BUSY`.

1. Parse with `parseLocalPrinterAddress` (§6).
2. If a Brother in `found`, or the saved one, has that address, return `OTHER_PRINTER_ADDRESS` without connecting.
3. Connect through the adapter's `locate`, read status and model, close.
4. Return the candidate, with model `unknown` when it does not report one. Nothing is saved: the screen asks for confirmation when needed and then calls `selectPrinter`.

### 5.3 `selectPrinter` (changes)

- **Input:** `selection` and `isCurrent: () => boolean`.
- **Output:** the current `SelectionResult`. New errors: `BLUETOOTH_CONNECTION_FAILED`, `BLUETOOTH_PERMISSION_DENIED`, `PRINTER_BUSY`, `OPERATION_CANCELLED`.

1. Validate the selection.
2. Call the adapter's `prepare`. Bluetooth opens the connection, which makes Android show its pairing dialog, and closes it without sending a label. The other connections return at once.
3. If it fails, or `isCurrent()` is false because the chooser closed, return without touching the current printer or the preference.
4. Replace the printer in memory and save it, as today.

Preparing a Bluetooth printer takes the printer reservation: a printer accepts one Bluetooth connection, and a running batch must not lose it.

### 5.4 `withPrinter` and `printDocument` (change)

- `PrintRequest.format` becomes `purpose: "dispatch" | "product"`. The adapter decides the paper: `paperFor(purpose)`.
- `render` receives `(profile, format)`; the format selects margin and typography.
- `withPrinter` keeps the printer of its first `printDocument` until it ends. An address refreshed by the Brother updates that printer.
- When the adapter has no paper for the purpose, the result is `LABEL_NOT_SUPPORTED_BY_PRINTER` with outcome `not-sent`, before drawing anything.
- New `paperFor(selection, purpose): LabelPaper | null`, synchronous and without I/O, used by the review.

### 5.5 `prepareDispatchLabels` and `applyDispatchFit` (`orders`, change and new)

- `prepareDispatchLabels` stops receiving `fits` and returns each order classified with `classifyDispatchLabel`, or its read error.
- `applyDispatchFit(prepared, fits | null)` is pure and returns the ready and excluded orders. With `null` (no printer) nothing is excluded for `LABEL_CONTENT_OVERFLOW`.
- Changing the printer recalculates the list without reading the orders or the sender again.
- `prepareOrderDispatchLabel` stays in `shared/`, because core uses it.

`runDispatchBatch` keeps its states and rules; it only sends `purpose: "dispatch"`. A pending label that does not fit a new printer ends as `not-sent` with `LABEL_CONTENT_OVERFLOW`, from the renderer, as today.

### 5.6 Product label with a printer that cannot print it (change in `print-provider`)

`startAttempt` receives `{ purpose, run }`. The provider keeps, per attempt, whether an earlier result was uncertain; only the seller's confirmation clears it.

| Moment | Result |
| --- | --- |
| Printer chosen from the notice, compatible, no doubt | The attempt runs, as today |
| Printer chosen from the notice, compatible, earlier uncertain result | Asks to confirm the repetition, as today |
| Printer chosen from the notice, not compatible | It is saved; nothing runs; notice `incompatible` with **Elegir impresora** and **Cerrar**, plus the duplicate warning when there was doubt |
| Printer chosen from any other place | It is saved; no attempt is resumed |
| `run` answers `LABEL_NOT_SUPPORTED_BY_PRINTER` | Same `incompatible` notice |

The fourth row is a change: today a choice made in another screen resumes the failed product label. The product requires that choosing a printer in the review sends nothing.

## 6. Domain and typing

| Type | Why an existing one does not work |
| --- | --- |
| `LabelPurpose = "product" \| "dispatch"` | The size no longer identifies the label: a dispatch label has one size per printer |
| `LabelPaper = { format: LabelFormat; profile: RenderProfile }` | The fit needs both before a printer is resolved |
| `PrinterConnection` | The chooser shows the connection on its own line; today it is inside `displayName` |
| `PrinterDescription` | What screens show, derived from the selection and never stored |
| `LocalPrinterAddress` (brand) | An address accepted from the seller must be proven local before use |
| `PrinterDiscovery`, `DiscoveryProblem` | Partial results (§5.1) |

```ts
export type LabelFormat = Readonly<{ widthMm: 62; heightMm: 29 | 100 }> | Readonly<{ widthMm: 100; heightMm: 150 }>;
export type PrinterConnection =
  | Readonly<{ kind: "wifi" | "network"; address: string }>
  | Readonly<{ kind: "bluetooth"; address: string }>;
export type PrinterDescription = Readonly<{
  model: string | null;                       // null: the printer did not report it
  connection: PrinterConnection;
  completion: "printed" | "sent";             // what the texts may claim
}>;
export type PrintReceipt = Readonly<{ confirmation: "sdk" | "delivered" }>;

export type PrinterAdapter = Readonly<{
  id: AdapterId;
  maxCopies: number;
  validateSelection: (selection: PrinterSelection) => Result<void, ResolveError>;
  describe: (selection: PrinterSelection) => PrinterDescription;
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
  discover: (onUpdate: (discovery: PrinterDiscovery) => void) => Promise<PrinterDiscovery>;
  locate?: (address: LocalPrinterAddress) => Promise<Result<PrinterSelection, LocateError>>;
  prepare: (selection: PrinterSelection) => Promise<Result<void, PrepareError>>;
  resolve: (selection: PrinterSelection, purpose: LabelPurpose) => Promise<Result<ResolvedPrinter, ResolveError>>;
  send: (input: Readonly<{ printer: ResolvedPrinter; purpose: LabelPurpose; document: RenderedDocument; copies: CopyCount }>) => Promise<Result<PrintReceipt, SendError>>;
}>;
```

- `parseLocalPrinterAddress(text): Result<LocalPrinterAddress, { code: "INVALID_ADDRESS" | "NOT_LOCAL_ADDRESS" }>`: trims, reads a comma as a dot, requires four numbers from 0 to 255 without leading zeros, and accepts only 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16. The stored locator is validated with the same parser, so a label never goes to a public address.
- Network printer id: `tspl:network:<address>`; Bluetooth: `tspl:bluetooth:<address>`. A printer reachable both ways is therefore two rows.
- Locator of the `tspl` adapter, validated with Zod on read:

```ts
z.object({ version: z.literal(1), adapterId: z.literal("tspl"),
  model: z.enum(["XP-420B", "TD402S"]).nullable(),
  connection: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("network"), address: localAddressSchema }),
    z.object({ kind: z.literal("bluetooth"), address: bluetoothAddressSchema }),
  ]) });
```

- `printer.model` and `printer.displayName` cannot be empty in the stored format; without a reported model they store `unknown` and `TSPL`, which no screen shows.
- The model is recognized by comparing the reported name, in uppercase and without separators, with `XP420B` and `TD402S`. Anything else is not identified. The exact text these printers report is unknown until the physical test.
- `labelImageName(id)` in the printing domain is the only authority for the name of a temporary image (`yoyos-label-<uuid>.png`). Both renderers use it.
- New send errors: `PRINTER_NOT_RESPONDING`, `BLUETOOTH_CONNECTION_FAILED`, `BLUETOOTH_PERMISSION_DENIED`, `CONNECTION_LOST`.

### TSPL job

`infrastructure/tspl/tspl-protocol.ts` holds pure functions with no I/O: `encodeLabelJob(pixels, paper)`, `parseStatus(reply)`, `parseModel(reply)`.

```text
SIZE 100 mm,150 mm
GAP 3 mm,0 mm
DIRECTION 1
REFERENCE 0,0
CLS
BITMAP 0,0,100,1200,0,<120,000 bytes>
PRINT 1,1
```

- Lines end in CR LF. In the bitmap, bit 1 is white and bit 0 is black; a pixel is black when its luminance is under 128.
- **Bytes that look like a command.** TSPL printers act on `ESC !` (`1B 21`) and may act on `~!` (`7E 21`) at any time, so a drawing that contains them could restart the printer. The encoder turns the `21` that follows `1B` or `7E` into `23`, which whitens one dot.
- Status query `ESC ! ?` returns one byte: bit `01` is cover open, bit `04` is no labels. An empty or longer reply counts as "does not report".
- Model query `~!T` returns text.

Source: [TSPL/TSPL2 programming manual](https://fs.tscprinters.com/system/files/31-0000001-00_tspl_tspl2_programming_3_0.pdf) by TSC. The new printers are compatible, not made by TSC, so each reply is optional in the design.

### Outcome of a send

`send` opens one connection per label:

1. Check the Bluetooth permission when it applies. Convert the image. Open the connection.
2. Ask the status and wait up to 400 ms on the network or 800 ms on Bluetooth. Cover open or no labels ends here.
3. Write the job.
4. Obtain evidence of delivery and close.

| Situation | Result |
| --- | --- |
| Fails before the first write of the job | `not-sent` |
| Cover open or no labels reported in step 2 | `not-sent`, `COVER_OPEN` or `PAPER_EMPTY` |
| Error or timeout after the first write started | `unknown`, `CONNECTION_LOST` |
| The printer answered the status in step 2 and answers it again after the job | Sent. The connection keeps the order, so that reply comes after the last byte. |
| It answered in step 2 but not after the job | `unknown` |
| Network, it never answers: the app closes its sending side and the printer closes the connection | Sent |
| Network, it never answers nor closes: the system reports no undelivered data in 6 s, with a 5 s limit for unacknowledged data | Sent |
| Same, on Android 7, where that limit cannot be set | `unknown` |
| Bluetooth, it never answers: the write ended and the connection is still open 1.5 s later | Sent |
| Invalid or missing native reply once the write was requested | `unknown` |

The last Bluetooth case is the weakest evidence: Android does not say whether the printer received the last bytes. It is accepted because treating it as uncertain would stop the batch at every label on a printer that reports nothing. The physical test must cover it (§14).

## 7. Persistence

No database change. The preference keeps its key, version and schema; `isKnownSelection` in composition accepts what either adapter recognizes. Search results, labels, batch progress and history are not stored.

## 8. Contracts between applications

None changes. `POST /api/dispatch-labels` and the order and sender endpoints stay as they are.

## 9. Events and cross-feature integration

No events. `orders` and `products` use `printing` through `composition.ts` (operations and types) and `ui-composition.ts` (`usePrint` and `PrinterChooser`).

## 10. Mobile

### Native module `printer-link`

`modules/printer-link/index.ts` validates every native reply with Zod and returns `Result`, following `modules/brother-printer/index.ts`. It is the only file that touches the native side.

```ts
export type LinkTarget =
  | Readonly<{ kind: "network"; host: string; port: number }>
  | Readonly<{ kind: "bluetooth"; address: string }>;
scanNetwork(input: { port: number; connectTimeoutMs: number }): Promise<Result<readonly { host: string }[], LinkError<"NO_LOCAL_NETWORK" | "LOCAL_NETWORK_DENIED" | "SCAN_FAILED">>>
scanBluetooth(input: { durationMs: number }): Promise<Result<readonly { address: string; name: string | null; isPrinter: boolean }[], LinkError<"BLUETOOTH_OFF" | "PERMISSION_DENIED" | "UNAVAILABLE" | "SCAN_FAILED">>>
open(id: string, target: LinkTarget, timeoutMs: number): Promise<Result<void, LinkError<"CONNECT_FAILED" | "PERMISSION_DENIED" | "LOCAL_NETWORK_DENIED">>>
exchange(id: string, bytes: Uint8Array, replyTimeoutMs: number): Promise<Result<Uint8Array, LinkError<"CONNECTION_LOST">>>
write(id: string, bytes: Uint8Array): Promise<Result<void, LinkError<"CONNECTION_LOST"> & { started: boolean }>>
finish(id: string, timeoutMs: number): Promise<Result<{ delivered: boolean }, LinkError<"CONNECTION_LOST">>>
close(id: string): Promise<void>
```

- The caller creates the `id`, so `close` also cancels an `open` in progress. The module closes everything when it is destroyed.
- `started` is true from the first write handed to the system, even if it failed.
- `finish` applies the evidence rows of §6 that need the system: half close, end of connection, undelivered data and the Bluetooth wait.

| Platform | Notes |
| --- | --- |
| Android network | Sockets are created on the Wi-Fi or Ethernet network, so a home network without internet does not divert them to mobile data. Undelivered data: `TCP_USER_TIMEOUT` through `Os.setsockoptInt` (Android 8 or later). |
| Android Bluetooth | Paired devices plus an 8 s search (initial value). The search stops before connecting. Opening waits 40 s when choosing, to give time to pair, and 10 s when printing. |
| iPhone | `NWConnection` without cellular; `connectionDropTime` limits undelivered data. A connection in `waiting` with reason `localNetworkDenied` waits up to 20 s for the seller to answer the system alert, and then returns `LOCAL_NETWORK_DENIED`. `scanBluetooth` returns `UNAVAILABLE` and is never called. |

Source for iPhone: [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy).

**Android manifest of the module:** `INTERNET`, `ACCESS_NETWORK_STATE`, `BLUETOOTH_SCAN` with `neverForLocation`, `BLUETOOTH_CONNECT`; up to Android 11 only, `BLUETOOTH`, `BLUETOOTH_ADMIN`, `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`. Bluetooth is declared as not required, so the app still installs on a phone without it.

### Permissions

The `tspl` adapter asks for them with React Native's `PermissionsAndroid`, only inside `discover`. `send` and `prepare` check the permission; they never ask. On Android 11 or earlier a denied location permission still lists paired printers, together with the problem. iOS asks by itself on the first connection to the local network, which happens only in a search, a typed address or a print.

### Changes per file

| File | Change |
| --- | --- |
| `app.config.js` | `NSLocalNetworkUsageDescription` in every environment: «Yoyos usa tu red local para encontrar tu impresora de etiquetas e imprimir.» The development exception stays |
| `src/features/printing/domain/printing.ts`, `domain/printer-address.ts` | §6 |
| `src/features/printing/application/{contracts,printing-operations}.ts` | §5.1 to §5.4 |
| `src/features/printing/infrastructure/brother-adapter.ts` | New contract; its papers, texts, locator and sending do not change |
| `src/features/printing/infrastructure/tspl/{tspl-adapter,tspl-protocol,label-pixels}.ts` | New. `label-pixels.ts` reads the PNG with Skia |
| `src/features/printing/infrastructure/temporary-documents.ts` | Also removes leftovers named `yoyos-dispatch-label-*.png` from earlier versions |
| `src/features/printing/composition.ts` | Adapters: Android `[brother, tspl]`, iOS `[tspl]` |
| `src/features/printing/presentation/print-provider.tsx` | Session, notice (§5.6), chooser state; exposes `printer: PrinterDescription \| null`, `paperFor`, `startAttempt` and `showPrinterPicker` |
| `src/features/printing/presentation/printer-chooser.tsx`, `printer-text.ts` | New. Chooser content, and names, connections and failure reasons by `code` |
| `src/features/orders/application/order-printing.ts` | §5.5 |
| `src/features/orders/infrastructure/dispatch-label-renderer.ts` | Margin and typography by format; image name from `labelImageName` |
| `src/features/orders/composition-dispatch-printing.ts` | `createFit(paper)` |
| `src/features/orders/presentation/dispatch-print-review.tsx` | See below |
| `order-history-screen.tsx`, `order-detail-screen.tsx`, `new-order-screen.tsx` | Remove the Android condition of the label entry points |
| `src/features/products/…/{product-printing,product-print-work,product-print-sheet}` | `purpose: "product"`; compatibility messages |
| `translations.ts` of `printing`, `orders` and `products` | Texts in `es` and `pt-BR`; counts with `_one` and `_other` |

### Screens

- **Chooser inside the review.** The review is a `Modal`, and iOS does not reliably present a second one over it. `PrinterChooser` is therefore a plain component: the review shows it in place of its content, and `print-provider` wraps it in its own `Modal` for the other entry points. Closing it returns to the review as it was.
- **Rows.** `ListRow` per printer. Its accessible name joins printer, connection and "current". While a Bluetooth printer connects, its row says «Conectando…» and the others are disabled. The last four characters of the Bluetooth address appear only when two rows have the same name over Bluetooth.
- **Address field.** `decimal-pad` on iOS and `phone-pad` on Android, whose decimal keyboard allows a single dot.
- **Current printer.** A `null` model is «Impresora sin identificar» in the list and «Impresora de etiquetas» once chosen.
- **None found** shows only when there are no printers and no problems.
- **Review.** Printer row always visible; notice and fit from `paperFor`; **Imprimir** without a printer opens the chooser.
- **Batch.** **Elegir impresora** when it ended in `failed` or `selection-required`. After a change it shows the new paper notice and waits for **Continuar**. Its texts say "sent" when the current printer has `completion: "sent"` or any label has a `delivered` receipt, so a mixed batch never claims that everything was printed.
- **Failure reasons.** `printer-text.ts` translates by `code`: the new codes, `LABEL_CONTENT_OVERFLOW`, and `PAPER_EMPTY` or `COVER_OPEN` when the outcome is `not-sent`, which the Brother never returns for them. Other Brother failures keep their current text.

## 11. Transactions and concurrency

There are no writes in core. On the phone:

1. One reservation covers a batch, a product label, a typed address check or a Bluetooth connection check. The second one gets `PRINTER_BUSY`; nothing is queued.
2. Searching does not reserve. A network printer busy with a batch may be missing from that search.
3. A choice made while another is connecting is not possible in the screen; a late result is discarded by `isCurrent`.
4. Duplicates: no layer retries a write. Only the seller resends an uncertain label.

## 12. Code organization

- `printing/domain`: formats, purposes, addresses, image name. `printing/application`: contracts and operations. `printing/infrastructure/tspl`: protocol, pixels and adapter. `printing/presentation`: provider, chooser and texts.
- `orders` owns the content, the fit and the batch; `products` owns its label. Neither knows TSPL.
- `printer-link` can be used by another kind of printer without changes.
- `Brother`, `Xprinter` and `TPL` appear only in adapters, composition and identifying values.

## 13. Observability

The mobile app has no logging strategy ([logging.md](../logging.md)). The existing `reportDiagnostic` channel, which writes to the device console, is kept.

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `printer_discovery_failed` | warn | `discoverPrinters`, once per problem that is not a permission | `["code", "adapterId"]` |
| `label_send_failed` | warn | `printDocument` | `["code", "outcome", "adapterId", "connectionKind", "durationMs"]` |
| `print_document_cleanup_failed` | warn | `printDocument` | `["code"]` |

Never logged: label content or image, image path, order, buyer, printer address, or the text of a native exception.

## 14. Tests

**Mobile unit (Jest)**
- `test("accepts 192.168.1.50 and 192,168,1,50 as the same local address")`
- `test("rejects 192.168.1 as invalid and 8.8.8.8 as not local")`
- `test("rejects a stored printer whose address is not local")`
- `test("encodes a 100 x 150 mm label as an 800 x 1200 bitmap with black as zero bits")`
- `test("no bitmap contains the bytes of an immediate printer command")`
- `test("reads cover open before no labels when the printer reports both")`
- `test("treats an empty or long status reply as not reported")`
- `test("recognizes both models regardless of case and separators and leaves any other name unidentified")`

**Printing operations (fakes)**
- `test("network printers stay listed when the Bluetooth permission is denied")`
- `test("network printers are reported before the Bluetooth search ends")`
- `test("a Brother found by both searches appears once, as Brother")`
- `test("reports a missing Wi-Fi once when both network searches fail")`
- `test("typing the address of the Brother found does not connect to it")`
- `test("an address where nothing responds keeps the previous printer")`
- `test("a rejected pairing keeps the previous printer and saves nothing")`
- `test("closing the chooser while connecting saves nothing")`
- `test("a batch keeps its printer when another one is chosen midway")`
- `test("a product label on a printer without its paper is not drawn or sent")`
- `test("a Brother saved before the update is read without choosing it again")`
- `test("the image is removed after a sent, a rejected and an uncertain label")`

**TSPL adapter (fake link)**
- `test("asks the model only to a device that answered the status")`
- `test("lists a network device that answers nothing as unidentified")`
- `test("a printer that is off is not-sent and nothing is written")`
- `test("an open cover is not-sent and nothing is written")`
- `test("a connection lost after the write started is uncertain")`
- `test("a printer that stops answering after the label is uncertain")`
- `test("a silent printer that closes the connection counts as sent")`
- `test("a revoked Bluetooth permission is not-sent and does not ask again")`
- `test("searching on iPhone never uses Bluetooth")`

**Native module facade**
- `test("an invalid native reply to a write is uncertain")`
- `test("an unavailable module fails without sending")`

**Orders**
- `test("without a printer no order is excluded for space")`
- `test("changing to the Brother excludes the order that only fits 100 x 150 mm without reading orders again")`
- `test("short and long labels fill 800 x 1200 and stay inside the 4 mm margin")` (real Skia image)
- `test("the dispatch image has a name that printing accepts and deletes")`
- `test("Imprimir without a printer opens the chooser and sends nothing")`
- `test("choosing a printer in the review returns to it with the new paper notice and sends nothing")`
- `test("a batch on a new printer says sent and never printed")`
- `test("a batch with one label uses the singular texts")`
- `test("changing the printer of a stopped batch sends nothing until Continuar and skips sent labels")`
- `test("a lost connection leaves the label uncertain and the next one pending")`
- `test("iPhone offers label printing in Sales, the order and the new sale review")`
- `test("review, batch and failure reasons are in Portuguese and the label stays in Spanish")`

**Printing and product screens**
- `test("shows each printer with its connection and tells apart two of the same model over Bluetooth")`
- `test("asks once before using an unidentified printer and Elegir otra changes nothing")`
- `test("the address stays written after an error")`
- `test("an empty search on iPhone suggests the permission without stating that it was denied")`
- `test("choosing a printer from another screen does not resume a failed product label")`
- `test("a product label waits when the chosen printer cannot print it and prints its 3 copies on the Brother")`
- `test("an uncertain product label still asks for confirmation after going through an incompatible printer")`
- `test("the product sheet disables Imprimir with a new printer and on iPhone")`

**Shared:** no new test; the layout does not change.

**Manual checks, pending a physical printer.** Their steps go in the pull request.
1. Position, darkness, gap and black/white of the label on both models.
2. Port 9100 and classic Bluetooth on both models, and whether pairing asks for a code.
3. What each model answers to the status and model queries, with the cover open and without labels.
4. Printer switched off in the middle of a label, over network and over Bluetooth: never «Enviado». The Bluetooth case checks the weakest evidence of §6.
5. iPhone: system alert accepted, denied and changed later in Settings.
6. Brother: one dispatch label and one product label, because of the defect in §3.

## 15. Limits and checks during implementation

- Left out: everything in "Out of this version" of the product definition.
- The status query reaches any device that listens on port 9100 of the home network. An office printer should ignore it; a receipt printer may keep a larger font until its next reset. The model query, which could print text, is not sent to them.
- On Android 11 or earlier, Bluetooth search returns only paired printers when the phone's location is off.
- Check that Expo passes a 120 KB `Uint8Array` to Kotlin and Swift in an asynchronous function; if not, pass Base64.
- Check that `NWConnection` reports undelivered data as §6 requires. If it does not, a silent printer on iPhone is `unknown`, never sent.
- Check on the emulator that the keyboards of the address field show a dot.
- When the app targets Android 17 (SDK 37), the local network needs the `ACCESS_LOCAL_NETWORK` runtime permission.
- The native change alters the app's fingerprint: phones need the new APK, and updates stop for the previous one ([app-updates.md](../app-updates.md)).

**Deferred with real risk:** a label sent to another device that took the printer's address. Closing it needs the physical test to show a stable identity.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T0
Wave 2: T1, T2, T3 in parallel, all after T0
Final verification: after T1, T2 and T3
```

Four tasks, about 4,300 expected lines with tests. Not fewer because:

- T0 defines the printing contract and the facade of the native module that the other three need, and frees them to run at the same time.
- T1 is Kotlin and Swift in its own folder, with different checks.
- T2 and T3 are in different features (`printing` with `products`, and `orders`); together they exceed 1,500 lines.

### T0. Printing contract per printer, and the dispatch image name

**Scope:** §5.1, §5.3 and §5.4 for the Brother; types of §6 without the TSPL ones; `labelImageName` and cleanup; facade `modules/printer-link/index.ts` with its schemas, without native code; `PrinterChooser` extracted from the provider with its current look; `usePrint` with `printer` and `paperFor`; callers in `orders` and `products` adapted so that everything works as today; diagnostics of §13.
**Out of scope:** TSPL, new texts, chooser redesign, fit recalculation, iPhone.
**Acceptance criteria:**
1. A Brother saved before the change prints a dispatch label at 62 × 100 mm and a product label at 62 × 29 mm without choosing it again.
2. The dispatch image is named `yoyos-label-<uuid>.png` and does not remain after a sent, a rejected and an uncertain label; a leftover `yoyos-dispatch-label-…png` disappears when the app opens.
3. With two adapters, one failing, the search returns the printers of the other and the problem.
4. Choosing printer B during a batch on A: the batch ends on A and the next print uses B.
5. Green tests of §14: facade, saved Brother, image removal, image name, batch keeps its printer, product label without paper.

**Files:** modifies `src/features/printing/**`, `src/features/orders/{composition-dispatch-printing.ts,application/dispatch-print-batch.ts,infrastructure/dispatch-label-renderer.ts,presentation/dispatch-print-review.tsx}`, `src/features/products/{application/product-printing.ts,infrastructure/product-label-renderer.ts,presentation/product-print-sheet.tsx}`; creates `modules/printer-link/index.ts` and its test, `src/features/printing/presentation/printer-chooser.tsx`; pattern to follow: `modules/brother-printer/index.ts`.
**Review:** own — concurrency of the reservation, and the contract every print uses.
**Depends on:** nothing.

### T1. Native connection with the printer on Android and iPhone

**Scope:** `printer-link` in Kotlin and Swift (§10), Android manifest, `expo-module.config.json`, podspec, `NSLocalNetworkUsageDescription`, README, isolated test app and workflow: Android on pull requests that touch the module, iOS started by hand.
**Out of scope:** TSPL, screens, permission requests, changes to the facade's signature.
**Acceptance criteria:**
1. Against a test server on port 9100, Android scans, opens, exchanges, writes 120,000 bytes and finishes with `delivered: true`; the server receives the same bytes.
2. The server closes the connection halfway through the write: `CONNECTION_LOST` with `started: true`. Nothing listens: `CONNECT_FAILED`.
3. The server keeps the connection open and answers nothing: `finish` ends within its limit. If the server disappears, it never returns `delivered: true`.
4. `close` cancels an `open` in progress.
5. On Android 12 or later the app asks for no location permission. The iOS build contains the local network text and no Bluetooth text.
6. The Android and iOS jobs of the workflow finish correctly on the branch.

**Files:** creates `modules/printer-link/{expo-module.config.json,package.json,README.md,android/**,ios/**}`, `tests/printer-link-native-app/**`, `.github/workflows/printer-link-native.yml`; modifies `app.config.js` and `knip.ts`; pattern to follow: `modules/notification-reader`, its test app and its workflow; for the podspec, `modules/whatsapp/ios/WhatsApp.podspec`.
**Review:** own — external integration, with the outcome that avoids duplicate labels, and app permissions.
**Depends on:** T0.
**Implementation notes:** Scan the subnet with bounded concurrency (some 32 to 64 connections at a time), never one by one nor all 254 at once, with a limit for the whole scan, and close each socket as soon as it connects or fails.

### T2. Find, choose and use a TSPL printer

**Scope:** TSPL protocol and adapter, registration per platform, permissions, `findPrinterAt`, `prepare`, chooser redesign, address screen, `printer-text.ts`, notice of §5.6 and product sheet, texts in both languages.
**Out of scope:** review, batch and order screens; native code.
**Acceptance criteria:** product criteria 1 to 4, 6, 13, 18, 19, 21 (chooser part), 23, 26 and 27, and the persistence of criterion 5, with a fake link. Concrete ones:
1. Brother at 192.168.1.40, XP-420B at 192.168.1.50 and TD402S over Bluetooth: three rows, each with its connection.
2. `192.168.1`, `8.8.8.8` and an address without a printer show three different messages, the text stays and the previous printer remains.
3. A product label with 3 copies and an uncertain result on the Brother: choosing the XP-420B sends nothing; choosing the Brother again asks for confirmation before printing 3.
4. Every outcome row of §6 has its result in the adapter.
5. Green tests of §14: unit, printing operations not covered by T0, TSPL adapter, printing and product screens.

**Files:** creates `src/features/printing/infrastructure/tspl/**`, `src/features/printing/domain/printer-address.ts`, `src/features/printing/presentation/printer-text.ts`; modifies `src/features/printing/{composition.ts,application/**,presentation/**}`, `src/features/products/presentation/{product-print-sheet,product-print-work,translations}`; pattern to follow: `src/features/printing/infrastructure/brother-adapter.ts` and its test.
**Review:** own — external integration: protocol and send outcome.
**Depends on:** T0. It uses the facade, so it does not wait for T1.
**Implementation notes:** Query the hosts found in parallel with a small bound, so one silent device does not delay the rest. Avoid holding the whole label as RGBA (800 × 1200 × 4 is 3.84 MB): read the pixels in horizontal bands, or in a one-byte format if Skia's `readPixels` supports it (not checked), and pack them to 1 bit without a long block of the JavaScript thread.

### T3. Dispatch labels for the chosen printer, on Android and iPhone

**Scope:** `applyDispatchFit`, margin and typography per format, review with embedded chooser and paper notice, batch texts and **Elegir impresora**, failure reasons, entry points on iPhone, texts in both languages.
**Out of scope:** chooser content, adapters, `shared/dispatch-label`, core and web.
**Acceptance criteria:** product criteria 7 to 12, 16, 17, 20, 22, 24 and 25, with fake printers. Concrete ones:
1. 12 orders and no printer: **Imprimir** opens the chooser. With the Brother chosen, 11 are ready, one is excluded for space, the 62 × 100 mm notice shows and nothing was sent.
2. A batch of 3 on the Brother stops at label 2; with the TD402S chosen the 100 × 150 mm notice shows, and **Continuar** sends 2 and 3 only.
3. A batch of 3 on an XP-420B ends with «Tanda terminada. Revisa que hayan salido los 3 rótulos.» and no text says "impresos".
4. Two images of 800 × 1200, one with short data and one with long data, are complete and attached to the pull request.
5. On iPhone the three order entry points appear; the printer icon in Productos does not.
6. Green tests of §14: orders.

**Files:** modifies `src/features/orders/{application/order-printing.ts,composition-dispatch-printing.ts,infrastructure/dispatch-label-renderer.ts,presentation/{dispatch-print-review,order-history-screen,order-detail-screen,new-order-screen,translations}}`; pattern to follow: the current review and `dispatch-print-review.test.tsx`.
**Review:** final. The batch keeps its states and rules, and the send outcome is reviewed in T0 to T2.
**Depends on:** T0. It reads failure reasons through a function that T0 leaves in `printing/ui-composition.ts` and T2 completes.
**Implementation notes:** Calculate `applyDispatchFit` once per prepared list and paper, not on every render. Create the text measure once per paper and reuse each `Skia.Font` by size and weight: today every measurement creates a font, and an order can go through up to 19 sizes.

### Final verification

- Android emulator: search with a test server on port 9100 as printer, typed address, batch of 3 with a cut in the second, change of printer, Portuguese, and permissions denied. The emulator has no usable Bluetooth.
- Both jobs of the native workflow finish correctly.
- The pull request lists the manual checks of §14 as not tested, with their steps, and says that a new APK is needed.
- On merge, this draft and the product one are rewritten into [dispatch-preparation.md](../dispatch-preparation.md), [orders.md](../orders.md) and [products.md](../products.md), and deleted.

## Decided unless objected

- Raw sockets and one TSPL adapter, without the manufacturers' SDKs.
- The network search looks for port 9100 in the phone's subnet and sends each device found a status query.
- A Bluetooth printer that reports nothing counts as «Enviado» when the write ended and the connection is still open 1.5 s later.
- A printer that answered before the label and not after it is «Resultado incierto».
- Paper jam, pause or any other condition reported does not block the label; only cover open and no labels do.
- 18 and 9 pt are the base size, as at 62 × 100 mm; headings are drawn at 0.8 of it, so they reach 7.2 pt at the minimum.
- A Bluetooth printer without a reported model also asks «¿Es una Xprinter XP-420B o una TPL TD402S?».
- A batch keeps the printer it started with, even if another one is chosen from Productos.
- Choosing a printer from another screen no longer resumes a failed product label.
- The dispatch image name is corrected within this feature (T0).
- The iOS code is compiled in a workflow started by hand, because macOS runners cost more.
