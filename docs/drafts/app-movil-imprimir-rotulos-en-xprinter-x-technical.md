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
| Network search | Connect to port 9100 on the addresses of the phone's own subnet, at most the 254 of its /24. No multicast or Bonjour: iOS restricts them with an entitlement and these printers are not known to announce themselves. The search only opens and closes the connection: it sends no bytes to any device. |
| Identification | Only on a printer the seller chose: after accepting the question of a row, or after typing its address. The status query goes first and the model query follows only if it was answered, because a device that does not speak TSPL could print the model query as text. The Bluetooth name gives the model without sending anything. |
| Unidentified Bluetooth device | A Bluetooth printer whose model is not reported follows the «Impresora sin identificar» flow, as a network one does. |
| Label image | The renderer still draws a PNG at the printer's profile. The adapter reads its pixels with Skia, converts them to 1 bit in a pure function and sends a `BITMAP`. |
| TSPL paper | 800 × 1200 dots at 203.2 dpi (8 dots/mm), gap 3 mm (initial value, adjustable). Darkness and speed are not sent, so the printer keeps its own settings. |
| Typography at 100 × 150 mm | Base 18 pt, minimum 9 pt, inner margin 4 mm (initial values). As at 62 × 100 mm, the numbers are the base size: headings are drawn at 0.8 of it (7.2 pt at the minimum) and the recipient's name at 1.5. |
| Reported conditions | Cover open and no labels block the send; with both, the cover is reported first. Any other status sends, because the product defines no message for it. |
| Evidence of delivery | «Enviado» needs a sign that the printer received the label. Without it the label is uncertain, the batch stops and nothing is resent ([Outcome of a send](#outcome-of-a-send)). |
| Printer during a batch | A reservation keeps the printer it started with. A printer chosen meanwhile applies to the next reservation. |
| Saved printer | Same key and version (`printing.printer.v1`); the locator differs per adapter. A saved Brother is read unchanged. |
| Changed address | The app never looks for the printer at another address: these printers are not known to report a stable identity. |
| Timeouts | Constants next to the adapter, marked as initial values. They are not environment variables: a phone build has no per-environment printer. |
| iPhone build check | A macOS job of the module's workflow compiles the Swift code on every pull request that touches the module, the final one to `main` included. GitHub runs a `pull_request` workflow from the branch itself, so it does not need to exist on `main` first. |
| Order of work | Five tasks in two waves ([section 16](#16-implementation-plan)). |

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
- **Sends:** nothing to any device. Candidates have no model, except a Bluetooth name that shows it and the saved printer, matched by id over either connection, which keeps the model it reported.
- **Output:** `PrinterDiscovery`. It is not a `Result`: a search can find printers and fail in one source at the same time, so problems are data.

```ts
export type DiscoveryProblem = CodedError<
  | "BLUETOOTH_PERMISSION_DENIED" | "LOCATION_PERMISSION_DENIED" | "BLUETOOTH_OFF"
  | "PERMISSION_DENIED" | "NO_LOCAL_NETWORK" | "IDENTITY_NOT_REPORTED" | "DISCOVERY_FAILED" | "PRINTING_UNAVAILABLE">;
export type PrinterDiscovery = Readonly<{ printers: readonly PrinterSelection[]; problems: readonly DiscoveryProblem[] }>;
```

1. Run every adapter's search at the same time; the `tspl` adapter reports its Bluetooth and network sources separately.
2. After each source ends, merge and call `onUpdate`, so network printers do not wait for Bluetooth.
3. Merge: remove repeated printer ids; remove a TSPL network candidate whose address is that of a Brother found or saved.
4. Problems: one per code, Bluetooth first. `NO_LOCAL_NETWORK` replaces the Brother's `DISCOVERY_FAILED`, which has the same cause.
5. While a print is in progress, the search does not connect to the printer in use and lists it from the saved data. If that printer is Bluetooth, only paired devices are listed, because a Bluetooth search slows an open connection.

`IDENTITY_NOT_REPORTED` replaces the current comparison against the text of the message. The Brother adapter returns its identified printers together with that problem.

### 5.2 `findPrinterAt` (new)

- **Input:** `{ address: string; found: readonly PrinterSelection[] }`.
- **Output:** `Result<PrinterSelection, FindPrinterError>`.
- **Errors:** `INVALID_ADDRESS`, `NOT_LOCAL_ADDRESS`, `OTHER_PRINTER_ADDRESS`, `PRINTER_NOT_RESPONDING`, `PRINTER_BUSY`.

1. Parse with `parseLocalPrinterAddress` (§6).
2. If a Brother in `found`, or the saved one, has that address, return `OTHER_PRINTER_ADDRESS` without connecting.
3. Take the reservation. Connect through the adapter's `locate`, read status and model, close. The seller chose this device by typing its address.
4. Return the candidate, with model `unknown` when it does not report one. Nothing is saved: the screen asks for confirmation when needed and then calls `selectPrinter`.

### 5.3 `selectPrinter` (changes)

- **Input:** `selection` and `isCurrent: () => boolean`.
- **Output:** the current `SelectionResult`. New errors: `BLUETOOTH_CONNECTION_FAILED`, `BLUETOOTH_PERMISSION_DENIED`, `PRINTER_BUSY`, `OPERATION_CANCELLED`.

1. Validate the selection.
2. Call the adapter's `prepare`, which returns the selection, with the model when the printer reports it.
   - Bluetooth: opens the connection, which makes Android show its pairing dialog; asks status and model if the name did not show the model; closes. No label is sent.
   - Network: the same query, up to 2 s. A failure here does not reject the printer, which was found or answered a moment ago; it stays without a model.
   - Brother: returns at once.
3. If it fails, or `isCurrent()` is false because the chooser closed, return without touching the current printer or the preference.
4. Replace the printer in memory and save it, as today.

The adapter declares `reservesToPrepare`: true for `tspl`, false for `brother`. When it is true, `selectPrinter` takes the reservation around `prepare` and returns `PRINTER_BUSY` if it is taken, so that choosing does not interrupt a batch. When it is false, it does not reserve and the choice applies to the next reservation. On `PRINTER_BUSY` the chooser and the address screen show «La impresora está ocupada con otra impresión.» The screen asks the «sin identificar» question before calling `selectPrinter`, so a device chosen by mistake receives nothing.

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

`resolveUnknown` returns the entries and the end of the batch (§10). `runDispatchBatch` keeps its states and rules; it only sends `purpose: "dispatch"`. A pending label that does not fit a new printer ends as `not-sent` with `LABEL_CONTENT_OVERFLOW`, from the renderer, as today.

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
  | Readonly<{ kind: "bluetooth"; address: string; name: string | null }>;
export type PrinterDescription = Readonly<{
  model: string | null;                       // null: the printer did not report it
  connection: PrinterConnection;
  completion: "printed" | "sent";             // what the texts may claim
}>;
export type PrintReceipt = Readonly<{ confirmation: "sdk" | "delivered" }>;

export type PrinterAdapter = Readonly<{
  id: AdapterId;
  maxCopies: number;
  reservesToPrepare: boolean;                 // selectPrinter takes the reservation around prepare
  validateSelection: (selection: PrinterSelection) => Result<void, ResolveError>;
  describe: (selection: PrinterSelection) => PrinterDescription;
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
  discover: (input: Readonly<{ inUse: PrinterSelection | null; onUpdate: (discovery: PrinterDiscovery) => void }>) => Promise<PrinterDiscovery>;
  locate?: (address: LocalPrinterAddress) => Promise<Result<PrinterSelection, LocateError>>;
  prepare: (selection: PrinterSelection) => Promise<Result<PrinterSelection, PrepareError>>;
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
    z.object({ kind: z.literal("bluetooth"), address: bluetoothAddressSchema, name: z.string().nullable() }),
  ]) });
```

- `printer.model` and `printer.displayName` cannot be empty in the stored format; without a reported model they store `unknown` and `TSPL`, which no screen shows.
- The model is recognized when the reported text or the Bluetooth name, in uppercase and without separators, contains `XP420B` or `TD402S`, so a suffix does not matter. The exact text these printers report is unknown until the physical test.
- **Which Bluetooth devices are listed.** The native module classifies each device as `printer`, `other` (audio, phone, computer, watch, keyboard and the rest of the known classes) or `unknown`.

| Device | In the list |
| --- | --- |
| Name with a recognized model, whatever its class | With its model |
| `printer`, or `unknown` with a name | «Impresora sin identificar» |
| `other` without a recognized model, or `unknown` without a name | Hidden |
- `labelImageName(id)` in the printing domain is the only authority for the name of a temporary image (`yoyos-label-<uuid>.png`). Both renderers use it.
- New send errors: `PRINTER_NOT_RESPONDING`, `BLUETOOTH_CONNECTION_FAILED`, `BLUETOOTH_PERMISSION_DENIED`, `CONNECTION_LOST`, `DELIVERY_UNCONFIRMED`, `LABEL_IMAGE_UNREADABLE`.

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

- Lines end in CR LF, and the job starts with an empty one: a printer that does not know the status query would otherwise join its bytes to `SIZE`.
- In the bitmap, bit 1 is white and bit 0 is black; a pixel is black when its luminance is under 128.
- **Bytes that look like a command.** TSPL printers act on `ESC !` (`1B 21`) and may act on `~!` (`7E 21`) at any time, so a drawing that contains them could restart the printer. The encoder turns the `21` that follows `1B` or `7E` into `23`, which whitens one dot.
- Status query `ESC ! ?` returns one byte: bit `01` is cover open, bit `04` is no labels. An empty or longer reply counts as "does not report".
- Model query `~!T` returns text.

Source: [TSPL/TSPL2 programming manual](https://fs.tscprinters.com/system/files/31-0000001-00_tspl_tspl2_programming_3_0.pdf) by TSC. The new printers are compatible, not made by TSC, so each reply is optional in the design.

### Outcome of a send

`send` opens one connection per label:

1. Check the Bluetooth permission when it applies. Convert the image. Open the connection.
2. Ask the status. Cover open or no labels ends here.
3. Write the job.
4. Obtain evidence of delivery and close.

| Step | Limit (initial values) | Who applies it |
| --- | --- | --- |
| Open | 5 s network, 10 s Bluetooth | Native module |
| Status before the job | 1.5 s network, 2 s Bluetooth | Native module |
| Write of the whole job | 60 s | Native module: it closes the connection, which also releases a blocked write |
| Status after the job | 10 s network, 20 s Bluetooth, because the last bytes may still be queued | Native module |
| Closing evidence, network only | 6 s, with 5 s for unacknowledged data | Native module |

| Situation | Result |
| --- | --- |
| The image cannot be read | `not-sent`, `LABEL_IMAGE_UNREADABLE`; no connection is opened |
| Fails before any byte of the job leaves (open, status before, or a write that did not start) | `not-sent`, `PRINTER_NOT_RESPONDING` on the network and `BLUETOOTH_CONNECTION_FAILED` over Bluetooth. `CONNECTION_LOST` is always `unknown` |
| Cover open or no labels reported in step 2 | `not-sent`, `COVER_OPEN` or `PAPER_EMPTY` |
| Error, or limit reached, after the first write started | `unknown`, `CONNECTION_LOST` |
| It answered the status in step 2 and answers it again after the job | Sent. The connection keeps the order, so that reply comes after the last byte. |
| It answered in step 2 but not after the job | `unknown`, `DELIVERY_UNCONFIRMED` |
| Network, it never answers: the app closes its sending side and the printer closes the connection | Sent |
| Network, it never answers nor closes: the system confirms within the limit that no data is undelivered | Sent |
| Same, on Android 7, where the system cannot confirm it | `unknown`, `DELIVERY_UNCONFIRMED` |
| Bluetooth, it never answers | `unknown`, `DELIVERY_UNCONFIRMED` |
| It did not answer in step 2 and something arrives later | Ignored: it may be the late reply to the first question. The rows of "never answers" apply |
| Invalid or missing native reply once the write was requested | `unknown`, `CONNECTION_LOST` |

**A printer that gives no evidence.** The seller reads «La impresora no confirma si recibió el rótulo. Revisa si salió.» The batch follows the existing rule for uncertain labels: it stops, the seller chooses **Ya salió** or **Reenviar**, and **Continuar** sends the next one. On a Bluetooth printer that never answers this happens at every label. The end of a Bluetooth write proves only that the phone accepted the bytes, so no waiting time turns it into «Enviado».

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
scanNetwork(input: { port: number; skipHosts: readonly string[]; connectTimeoutMs: number; timeoutMs: number }): Promise<Result<readonly { host: string }[], LinkError<"NO_LOCAL_NETWORK" | "LOCAL_NETWORK_DENIED" | "SCAN_FAILED">>>
scanBluetooth(input: { durationMs: number })  // 0: paired devices only
 : Promise<Result<readonly { address: string; name: string | null; category: "printer" | "other" | "unknown" }[], LinkError<"BLUETOOTH_OFF" | "PERMISSION_DENIED" | "UNAVAILABLE" | "SCAN_FAILED">>>
open(id: string, target: LinkTarget, timeoutMs: number): Promise<Result<void, LinkError<"CONNECT_FAILED" | "PERMISSION_DENIED" | "LOCAL_NETWORK_DENIED">>>
exchange(id: string, bytes: Uint8Array, replyTimeoutMs: number): Promise<Result<Uint8Array, LinkError<"CONNECTION_LOST">>>
write(id: string, bytes: Uint8Array, timeoutMs: number): Promise<Result<void, LinkError<"CONNECTION_LOST"> & { started: boolean }>>
finish(id: string, timeoutMs: number): Promise<Result<{ delivered: boolean }, LinkError<"CONNECTION_LOST">>>
close(id: string): Promise<void>
```

- The caller creates the `id`, so `close` also cancels an `open` in progress. The module closes everything when it is destroyed.
- `started` is true from the first write handed to the system, even if it failed.
- **A late reply is never evidence.** After an `exchange` that returned no bytes, the facade answers every later `exchange` on that connection with no bytes and without sending. The adapter cannot take the late reply to the first question as the reply to the one after the label.
- `scanNetwork` opens and closes connections and sends nothing.
- `write` ends within `timeoutMs`; at the limit it closes the connection and returns `CONNECTION_LOST`.
- `finish` applies the closing evidence of §6 on the network: half close, end of connection and undelivered data. Over Bluetooth it waits up to 1 s, within `timeoutMs`, for the last bytes to leave the phone, closes and returns `delivered: false`.

| Platform | Notes |
| --- | --- |
| Android network | Sockets are created on the Wi-Fi or Ethernet network, so a home network without internet does not divert them to mobile data. Undelivered data: `TCP_USER_TIMEOUT` through `Os.setsockoptInt` (Android 8 or later), set by `finish` once the write ended. Set earlier, it could cut a healthy printer that pauses reading during the write. |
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
- **Rows.** `ListRow` per printer. Its accessible name joins printer, connection and "current". While a TSPL printer connects, over Bluetooth or the network, its row says «Conectando…» and the others are disabled. The last four characters of the Bluetooth address appear only when two Bluetooth rows have the same name, «Impresora sin identificar» included. An unidentified Bluetooth row shows the announced name in its connection line.
- **Address field.** `decimal-pad` on iOS and `phone-pad` on Android, whose decimal keyboard allows a single dot.
- **Current printer.** A `null` model is «Impresora sin identificar» in the list and «Impresora de etiquetas» once chosen.
- **None found** shows only when there are no printers and no problems.
- **Review.** Printer row always visible; notice and fit from `paperFor`; **Imprimir** without a printer opens the chooser.
- **Batch.** **Elegir impresora** when it ended in `failed` or `selection-required`. After a change it shows the new paper notice and waits for **Continuar**. Its texts say "sent" when the current printer has `completion: "sent"` or any label has a `delivered` receipt, so a mixed batch never claims that everything was printed. `resolveUnknown` also returns the end of the batch: with no label left to send it is `completed`, not `failed`. A batch with any `confirmed-by-user` label ends with «Tanda terminada. Revisa que hayan salido los 12 rótulos.» on every printer.
- **Failure reasons.** `printer-text.ts` translates by `code`: the new codes, `LABEL_CONTENT_OVERFLOW`, `RENDER_FAILED` (with the text of `LABEL_IMAGE_UNREADABLE`, «No se pudo preparar el rótulo.»), and `PAPER_EMPTY` or `COVER_OPEN` when the outcome is `not-sent`, which the Brother never returns for them. Other Brother failures keep their current text. The function returns the text and whether to offer **Abrir ajustes**: with a denied Bluetooth permission, and on iPhone when a network printer does not respond, whose text adds «Revisa también que Yoyos tenga permiso de red local.» T0 owns it, with every code and both languages.

## 11. Transactions and concurrency

There are no writes in core. On the phone:

1. One reservation covers a batch, a product label, a typed address check or the connection check of a TSPL printer, over Bluetooth or the network. Choosing a Brother does not reserve. The second one gets `PRINTER_BUSY`; nothing is queued.
2. Searching does not reserve, and it does not connect to the printer in use (§5.1).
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
- `test("choosing a printer that reserves during a print answers busy and saves nothing")`
- `test("choosing a printer that does not reserve during a print applies to the next one")`
- `test("loading the saved printer neither searches nor connects")`
- `test("a batch keeps its printer when another one is chosen midway")`
- `test("a product label on a printer without its paper is not drawn or sent")`
- `test("a Brother saved before the update is read without choosing it again")`
- `test("the image is removed after a sent, a rejected and an uncertain label")`

**TSPL adapter (fake link)**
- `test("a network search sends no bytes and lists what it finds as unidentified")`
- `test("a search during a batch does not connect to the printer in use")`
- `test("lists Bluetooth printers and unknown named devices, and hides headphones")`
- `test("reads the model from a Bluetooth name with a suffix")`
- `test("the saved Bluetooth printer keeps the model it reported")`
- `test("a late reply to the first status does not count as sent")`
- `test("asks the model only to a chosen printer that answered the status")`
- `test("a chosen network printer that does not answer is kept without a model")`
- `test("a printer that is off is not-sent and nothing is written")`
- `test("an open cover is not-sent and nothing is written")`
- `test("a connection lost after the write started is uncertain")`
- `test("a printer that stops answering after the label is uncertain")`
- `test("a network printer that never answers counts as sent when it closes or the system confirms the data")`
- `test("a network printer that never answers is uncertain when the system cannot confirm the data, as on Android 7")`
- `test("a Bluetooth printer that answers after the label counts as sent")`
- `test("a Bluetooth printer that never answers is uncertain, also when it was switched off midway")`
- `test("a write that stalls is uncertain at its limit")`
- `test("a revoked Bluetooth permission is not-sent and does not ask again")`
- `test("searching on iPhone never uses Bluetooth")`
- `test("asks for the Bluetooth permission only when searching")`
- `test("a TSPL printer added by address is still chosen after closing the app and signing out")`

**Native module facade**
- `test("an invalid native reply to a write is uncertain")`
- `test("an unavailable module fails without sending")`
- `test("after an exchange without reply, a later exchange on that connection sends nothing and returns nothing")`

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
- `test("a printer that is off leaves the label not sent and Continuar sends the whole batch")`
- `test("a printer that never confirms stops the batch at each label and resends nothing by itself")`
- `test("Ya salió on the last label ends the batch as finished, without the error text")`
- `test("a Brother batch finished with Ya salió does not say that the SDK confirmed the sends")`
- `test("a label that is not sent shows the open cover reason")`
- `test("on iPhone a printer that does not respond suggests the local network permission with Abrir ajustes")`
- `test("iPhone offers label printing in Sales, the order and the new sale review")`
- `test("review, batch and failure reasons are in Portuguese and the label stays in Spanish")`

**Printing and product screens**
- `test("shows each printer with its connection and tells apart two of the same model over Bluetooth")`
- `test("asks once before using an unidentified printer and Elegir otra changes nothing")`
- `test("the address stays written after an error")`
- `test("opening the app, Sales or an order neither searches nor asks for a permission")`
- `test("a network printer shows Conectando and disables the other rows while it is checked")`
- `test("an unidentified Bluetooth printer shows the name it announces")`
- `test("a printer in use shows the busy text in the chooser and in the address screen")`
- `test("every failure code of a TSPL printer has its text in Spanish and Portuguese")`
- `test("an empty search on iPhone suggests the permission without stating that it was denied")`
- `test("choosing a printer from another screen does not resume a failed product label")`
- `test("a product label waits when the chosen printer cannot print it and prints its 3 copies on the Brother")`
- `test("an uncertain product label still asks for confirmation after going through an incompatible printer")`
- `test("the product sheet disables Imprimir with a new printer and on iPhone")`

**Shared:** no new test; the layout does not change.

**Where each product criterion is checked.** "Physical" means that the automated test covers the app's behavior and the printer's part is in the manual checks.

| Criterion | Checked by |
| --- | --- |
| 1 | T2: network search sends no bytes, Bluetooth name; T3: rows and connection. Physical 3 |
| 2, 3 | T0: network printers with Bluetooth denied; T2: iPhone never uses Bluetooth |
| 4 | T0: loading the saved printer; T2: permission only when searching; T3: opening the app, Sales or an order |
| 5 | T2: typed printer still chosen |
| 6 | T0: addresses, previous printer; T3: text stays |
| 7, 8, 9 | T4: sent texts, lost connection, printer off; T2: outcomes. Physical 4 |
| 10 | T2: printer off is `not-sent`; T4: change of printer keeps the batch |
| 11, 12 | T4: images at 800 × 1200, change to the Brother. Physical 1 |
| 13, 18, 26, 27 | T3: product label tests |
| 14 | T0: saved Brother. Physical 6 |
| 15 | T0: image removed; T2: `test("diagnostics carry only codes, outcome, adapter, connection kind and duration")` |
| 16 | T4: iPhone entry points |
| 17, 25 | T4: Imprimir without a printer, change of printer in a stopped batch |
| 19 | T0: rejected pairing. Physical 2 |
| 20 | T2: Bluetooth outcomes; T4: printer that never confirms. Physical 4 |
| 21 | T3: unidentified printer; T2: kept without a model |
| 22 | T2: open cover; T4: its reason. Physical 3 |
| 23 | T3: empty search on iPhone. Physical 5 |
| 24 | T0: failure texts; T3: `test("the chooser and the address screen are in Portuguese")`; T4: review and batch |
| 28 | T4: Ya salió on the last label |
| 29 | T0: a printer that reserves answers busy, a batch keeps its printer; T3: busy text |

**Manual checks, pending a physical printer.** Their steps go in the pull request.
1. Position, darkness, gap and black/white of the label on both models.
2. Port 9100 and classic Bluetooth on both models, and whether pairing asks for a code.
3. What each model answers to the status and model queries, with the cover open and without labels, over each connection; its Bluetooth name and class, which decide whether it is listed. If a network printer neither answers nor closes, measure the time per label: it can be some 6 s, 72 s for 12.
4. Printer switched off in the middle of a label, over network and over Bluetooth: never «Enviado». Also a normal batch of 2 over Bluetooth, which must end «Enviado» if the printer answers.
5. iPhone: whether a printer that never answers ends «Enviado» or «Resultado incierto»; system alert accepted, denied and changed later in Settings.
6. Brother: one dispatch label and one product label, because of the defect in §3.

## 15. Limits and checks during implementation

- Left out: everything in "Out of this version" of the product definition.
- The status query reaches only a printer the seller chose or typed. If the seller confirms by mistake a receipt printer as one of these models, that printer may keep a larger font until its next reset.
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
Wave 2: T1, T2, T3, T4 in parallel, all after T0
Final verification: after T1, T2, T3 and T4
```

| Task | Expected lines, code and tests |
| --- | --- |
| T0 | 1,400 |
| T1 | 1,300 |
| T2 | 1,400 |
| T3 | 1,350 |
| T4 | 1,100 |

Five tasks, about 6,550 lines. Not fewer because:

- Four tasks cannot hold them under the limit of some 1,500 lines each.
- T0 holds what the other four share, so that they run at the same time and each one's tests pass without its siblings.
- T1 is Kotlin and Swift. T2 talks to the printer, T3 is the screens to choose it and T4 is the feature `orders`; joining any two exceeds the limit.

**Owners of what is shared.** T0 leaves these finished; the others use them and do not change their signature: the adapter contract and operations (§5.1 to §5.4), `parseLocalPrinterAddress`, the `printer-link` facade, `usePrint`, the properties of `PrinterChooser`, and `printer-text.ts` with every failure text. After T0, `printing/composition.ts` and `printing-operations.ts` belong to T2; `printing/presentation/**` to T3; `orders/**` to T4.

### T0. Printing contract per printer, and the dispatch image name

**Scope:** §5.1 to §5.4 complete, tested with fake adapters; types of §6 and `parseLocalPrinterAddress`; `labelImageName`; facade `modules/printer-link/index.ts` with its schemas, without native code; `printer-text.ts` with names, connections and every failure text in both languages, exported in `ui-composition.ts`; `PrinterChooser` extracted from the provider with its current look; `usePrint` with `printer`, `paperFor` and `startAttempt({ purpose, run })`; Brother adapter on the new contract; callers in `orders` and `products` adapted so that everything works as today.
**Out of scope:** TSPL, chooser and address screens, notice of §5.6, fit recalculation, iPhone, diagnostics, cleanup of images from earlier versions.
**Acceptance criteria:**
1. A Brother saved before the change prints a dispatch label at 62 × 100 mm and a product label at 62 × 29 mm without choosing it again.
2. The dispatch image is named `yoyos-label-<uuid>.png` and does not remain after a sent, a rejected and an uncertain label.
3. With two adapters, one failing, the search returns the printers of the other and the problem.
4. Choosing Brother B during a batch on Brother A: the batch ends on A and the next print uses B. Choosing a printer whose adapter has `reservesToPrepare` answers `PRINTER_BUSY` and saves nothing.
5. After an `exchange` without reply, the facade sends nothing more through `exchange` on that connection.
6. Green tests of §14: addresses (accepted, rejected, stored), printing operations, native module facade, name of the dispatch image, failure texts in both languages.

**Files:** modifies `src/features/printing/{domain/printing.ts,application/**,infrastructure/brother-adapter.ts,presentation/{print-provider.tsx,translations.ts},ui-composition.ts}`, `src/features/orders/{composition-dispatch-printing.ts,application/dispatch-print-batch.ts,infrastructure/dispatch-label-renderer.ts,presentation/dispatch-print-review.tsx}`, `src/features/products/{application/product-printing.ts,infrastructure/product-label-renderer.ts,presentation/{product-print-sheet.tsx,product-print-work.ts}}`; creates `modules/printer-link/index.ts` and its test, `src/features/printing/domain/printer-address.ts`, `src/features/printing/presentation/{printer-chooser.tsx,printer-text.ts}`; pattern to follow: `modules/brother-printer/index.ts`.
**Review:** own — concurrency of the reservation, and the contract every print uses.
**Depends on:** nothing.

### T1. Native connection with the printer on Android and iPhone

**Scope:** `printer-link` in Kotlin and Swift (§10), Android manifest, `expo-module.config.json`, podspec, `NSLocalNetworkUsageDescription`, README, isolated test app and workflow with an Android and a macOS job, both on `pull_request` for the module, its test app and the workflow file; a new push cancels the previous run.
**Out of scope:** TSPL, screens, permission requests, changes to the facade's signature.
**Acceptance criteria:**
1. Against a test server on port 9100, Android scans, opens, exchanges, writes 120,000 bytes and finishes with `delivered: true`; the server receives the same bytes.
2. The server closes the connection halfway through the write: `CONNECTION_LOST` with `started: true`. Nothing listens: `CONNECT_FAILED`. The server stops reading: `write` ends at its limit with `started: true`. A scan delivers no bytes to the server and skips the hosts it is told to skip.
3. The server keeps the connection open and answers nothing: `finish` ends within its limit. If the server disappears, it never returns `delivered: true`.
4. `close` cancels an `open` in progress.
5. On Android 12 or later the app asks for no location permission. The resolved Expo configuration for iOS contains the local network text and no Bluetooth text.
6. The workflow has an Android and a macOS job on `pull_request`, and the macOS one compiles the Swift code of the module. The implementer runs the Android build. The coordinator checks that both jobs are green on the pull request of this task before merging it; the implementer and the reviewer do not wait for them.

**Files:** creates `modules/printer-link/{expo-module.config.json,package.json,README.md,android/**,ios/**}`, `tests/printer-link-native-app/**`, `.github/workflows/printer-link-native.yml`; modifies `app.config.js` and `knip.ts`; pattern to follow: `modules/notification-reader`, its test app and its workflow; for the podspec, `modules/whatsapp/ios/WhatsApp.podspec`.
**Review:** own — external integration, with the outcome that avoids duplicate labels, and app permissions.
**Depends on:** T0.
**Implementation notes:** Scan the subnet with bounded concurrency (some 32 to 64 connections at a time), never one by one nor all 254 at once, with a limit for the whole scan, and close each socket as soon as it connects or fails.

### T2. Talk to the TSPL printer

**Scope:** TSPL protocol, pixels and adapter with every outcome of §6; Bluetooth list rule; permissions; registration per platform; diagnostics of §13; cleanup of `yoyos-dispatch-label-*.png` left by earlier versions.
**Out of scope:** screens and texts, native code, changes to the contract of T0.
**Acceptance criteria:** with a fake link:
1. A search with devices at 192.168.1.40 and 192.168.1.50 writes no bytes to either and lists them without a model.
2. Each outcome row of §6 gives its result, each limit and the late reply included.
3. A TD402S named `TD402S-1A2B` over Bluetooth is listed as «TPL TD402S»; headphones are not listed.
4. A printer added at 192.168.1.50 is still chosen when the app opens again with another account.
5. A leftover `yoyos-dispatch-label-…png` disappears when the app opens.
6. Green tests of §14: TSPL encoding, status and model, TSPL adapter, content of the diagnostics.

**Files:** creates `src/features/printing/infrastructure/tspl/**`; modifies `src/features/printing/{composition.ts,application/printing-operations.ts (diagnostics only),infrastructure/temporary-documents.ts}`; pattern to follow: `src/features/printing/infrastructure/brother-adapter.ts` and its test.
**Review:** own — external integration: protocol and send outcome.
**Depends on:** T0. It uses the facade, so it does not wait for T1.

**Implementation notes:** Query the hosts found in parallel with a small bound, so one silent device does not delay the rest. Avoid holding the whole label as RGBA (800 × 1200 × 4 is 3.84 MB): read the pixels in horizontal bands, or in a one-byte format if Skia's `readPixels` supports it (not checked), and pack them to 1 bit without a long block of the JavaScript thread. The first sentence applies only if a later version queries during the search: this design sends nothing to the hosts found.

### T3. Find and choose a printer, and product labels that need the Brother

**Scope:** chooser redesign, question of the unidentified printer, address screen, notice of §5.6, product print sheet, texts in both languages.
**Out of scope:** adapters and operations, review and batch, failure texts, properties of `PrinterChooser`.
**Acceptance criteria:** with fake operations:
1. A Brother at 192.168.1.40, a network printer at 192.168.1.50 and a TD402S over Bluetooth: three rows with the names and connections of product criterion 1.
2. `192.168.1`, `8.8.8.8` and an address without a printer show three different messages and the text stays.
3. **Elegir otra** calls no operation. **Usar esta impresora** chooses the printer once.
4. A product label with 3 copies and an uncertain result on the Brother: choosing the XP-420B sends nothing; choosing the Brother again asks for confirmation before printing 3.
5. Green tests of §14: printing and product screens, except the failure texts, which belong to T0.

**Files:** modifies `src/features/printing/presentation/{print-provider.tsx,printer-chooser.tsx,translations.ts}`, `src/features/products/presentation/{product-print-sheet.tsx,product-print-work.ts,translations.ts}`; creates `src/features/printing/presentation/printer-address-form.tsx`; pattern to follow: `src/components/ui/list-row.tsx` and `print-provider.test.tsx`.
**Review:** final. Sending and duplicates are decided in T0 and T2.
**Depends on:** T0.

### T4. Dispatch labels for the chosen printer, on Android and iPhone

**Scope:** `applyDispatchFit`, margin and typography per format, review with embedded chooser and paper notice, batch texts and **Elegir impresora**, failure reasons shown with the function of T0, entry points on iPhone, texts in both languages.
**Out of scope:** chooser content, adapters, `shared/dispatch-label`, core and web.
**Acceptance criteria:** product criteria 7 to 12, 16, 17, 20, 22, 24, 25 and 28, with fake printers. Concrete ones:
1. 12 orders and no printer: **Imprimir** opens the chooser. With the Brother chosen, 11 are ready, one is excluded for space, the 62 × 100 mm notice shows and nothing was sent.
2. A batch of 3 on the Brother stops at label 2; with the TD402S chosen the 100 × 150 mm notice shows, and **Continuar** sends 2 and 3 only.
3. A batch of 3 on an XP-420B ends with «Tanda terminada. Revisa que hayan salido los 3 rótulos.» and no text says "impresos".
4. Two images of 800 × 1200, one with short data and one with long data, are complete and attached to the pull request.
5. A printer that never confirms: label 1 is «Resultado incierto», label 2 stays pending, and after **Ya salió** and **Continuar** only label 2 is sent. **Ya salió** on label 2 ends the batch as finished, without «La tanda se detuvo por un error.»
6. On iPhone the three order entry points appear; the printer icon in Productos does not.
7. Green tests of §14: orders, except the name of the dispatch image, which belongs to T0.

**Files:** modifies `src/features/orders/{application/{order-printing,dispatch-print-batch}.ts,composition-dispatch-printing.ts,infrastructure/dispatch-label-renderer.ts,presentation/{dispatch-print-review,order-history-screen,order-detail-screen,new-order-screen,translations}}`; pattern to follow: the current review and `dispatch-print-review.test.tsx`.
**Review:** final. The batch keeps its states and rules, except the end of a batch the seller resolved, and the send outcome is reviewed in T0 and T2.
**Depends on:** T0.
**Implementation notes:** Calculate `applyDispatchFit` once per prepared list and paper, not on every render. Create the text measure once per paper and reuse each `Skia.Font` by size and weight: today every measurement creates a font, and an order can go through up to 19 sizes.

### Final verification

- Android emulator: search with a test server on port 9100 as printer, typed address, batch of 3 with a cut in the second, change of printer, Portuguese, and permissions denied. The emulator has no usable Bluetooth.
- The Android and macOS jobs of the native workflow are green on the last commit of the pull request to `main`. Without them it is not merged.
- The pull request lists the manual checks of §14 as not tested, with their steps, and says that a new APK is needed.
- On merge, this draft and the product one are rewritten into [dispatch-preparation.md](../dispatch-preparation.md), [orders.md](../orders.md) and [products.md](../products.md), and deleted.

## Questions decided by the review gate

The writer raised no question for the founder. These answers settle the objections of the gate; the founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Do headings count for the 9 pt minimum? | No: 18 and 9 pt are the base size and headings are drawn at 0.8 of it, down to 7.2 pt | Architecture reviewer (round 1), confirmed by the coordinator | Headings are fixed words and the scale is the one of the reviewed layout | Raising the floor, which would exclude orders because of a heading |
| May the search query the devices it finds? | No: it sends nothing. Status and model are asked only to a printer the seller chose or typed | Architecture reviewer (round 1) and coordinator | The query can change the font of a receipt printer nobody chose, and it reached the Brother | Querying every device on port 9100 to show the model in the list |
| When is a label «Enviado» on a printer that never answers? | Only with a sign that it arrived; otherwise it is «Resultado incierto» and the batch stops | Product reviewer, with the rule of the coordinator | Anything else claims more than is known | Counting it as sent 1.5 s after the write; one check at the end of the batch, which goes to the founder only if the physical test shows a silent printer |
| How is the Swift code compiled before reaching `main`? | A macOS job on `pull_request`, required green before the final merge | Architecture reviewer (round 1) and coordinator | A new workflow started by hand must already exist on `main` | A workflow started by hand |
| How does the contract say that choosing a printer takes the reservation? | `reservesToPrepare` in the adapter | Architecture reviewer (round 2); shape chosen by the writer | The Brother can be chosen during a batch and a TSPL printer cannot | Reserving for every printer |
| Can a late reply count as evidence? | No: after an unanswered question the facade asks nothing else on that connection | Architecture reviewer (round 2); mechanism chosen by the writer | It would give a false «Enviado» | Leaving it to each adapter |

## Routine decisions accepted by the review gate

- Raw sockets and one TSPL adapter, without the manufacturers' SDKs.
- The network search looks for port 9100 in the phone's subnet and sends nothing. A network printer shows its model only after being chosen.
- A printer that gives no evidence of having received the label is «Resultado incierto». A Bluetooth one that never answers stops the batch at every label.
- Bluetooth devices of a known class other than printer are hidden; those without a class are listed.
- While a print is in progress, a TSPL printer cannot be chosen; a Brother can, for the next print.
- A printer that answered before the label and not after it is «Resultado incierto».
- Paper jam, pause or any other condition reported does not block the label; only cover open and no labels do.
- A Bluetooth printer without a reported model also asks «¿Es una Xprinter XP-420B o una TPL TD402S?».
- A batch keeps the printer it started with, even if another one is chosen from Productos.
- Choosing a printer from another screen no longer resumes a failed product label.
- The dispatch image name is corrected within this feature (T0).
- The macOS job runs on every pull request that touches the module. The repository is public, so its standard runners have no cost per minute.
