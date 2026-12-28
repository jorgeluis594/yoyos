# Store printer and direct label printing on mobile: technical design

**Status:** design closed, pending implementation. The review gate answered the questions (section 17). Based on [the product definition](app-movil-imprimir-rotulos-en-xprinter-x.md). Base: branch `app-movil-imprimir-rotulos-en-xprinter-x`, commit `16650ac73`. It designs only the change over the code of that branch; what it does not mention stays as [dispatch-preparation.md](../dispatch-preparation.md) describes.

## 1. Technical goal

Core keeps one label printer per branch. Mobile reads it on every **Imprimir** of order labels, together with the sender and the orders, and sends the labels without a review. When nothing of a label left because no printer was reached, a setup dialog saves another printer for the store and the same batch continues. Product labels use the store's printer when it can print them and the phone's own otherwise.

```text
Imprimir ─▶ where the person is (GET /api/workplaces + remembered branch)
         ─▶ store printer (GET /api/label-printer) + sender + orders
         ─▶ classify ─▶ fit per paper ─▶ reservation ─▶ PrinterAdapter ─▶ paper
                                              │ not detected
                                              ▼
                       setup dialog ─▶ PUT /api/label-printer ─▶ same batch, pending labels
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where the printer is kept | Table `BranchLabelPrinter`, at most one row per branch. Without branches, or with them switched off, the row is the main branch's, so switching the feature on or off moves nothing |
| Own table, not columns of `Branch` | It is written by sellers on its own, while `Branch` is edited by administrators as a whole; a branch edit can never touch it |
| Shape | One `LabelPrinter` value: `adapter`, `model` and a `connection` union. It is stored as one JSONB, parsed on write and read. It is not the phone's opaque locator, because core has to check the address |
| Known printers | `shared/label-printer.ts` lists the adapters (`brother`, `tspl`), with the connections and models of each. They are identifying values: core does not branch on them, it only looks them up in the table |
| Address rule | One function in `shared/`, used by the contract, by core's use case and by the phone before sending. Local networks only: 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16. It also applies to the Brother when it is the store's |
| Two phones save at once | One atomic upsert; the last commit stays. No version and no conflict error: the product asks for it |
| Brother with a new address | A separate conditional update that changes only the address, and only if the stored printer still has that identity. A phone that refreshes an address can never undo a change of printer |
| Permission | `orders.dispatch`, plus the branch checked by `saleBranch`, which already decides where a person sells |
| Installed apps | No existing route, contract or stored value changes. They never call the new route |
| Printer of a print | It is given explicitly to `withPrinter`. The printing operations keep no "chosen printer" any more |
| Phone's printer | The key `printing.printer.v1` and its format stay. From now on only the product label chooser writes it |
| Printer this phone cannot use | It is described by the same adapter code without being usable: on iPhone the Brother adapter only describes |
| First use over Bluetooth | Told from the paired devices of the phone; nothing new is stored |
| Print notice position | Both cards are stacked under the header of the screen, not at the bottom. Reason: the tab bar is native and each screen has its own fixed bar and keyboard, so nothing at the bottom can be avoided without measuring every screen, the ones of PR #758 included |
| "Another sheet open" | A shared `Modal` wrapper counts the open ones. The screens where a print can start use it |
| Printer screen | One route, `/label-printer`, above the tabs, opened from Configuración and from Productos. It cannot live under `/settings`, which requires `settings.manage` |
| Batch, reservation, native module, `PrinterAdapter` registry, single TSPL integration | Reused. The review is removed |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Where a person works | core `features/branches/{domain/workplaces.ts,composition.ts}`: `branches.loadWorkplaces`, `saleBranch(named, workplaces)` | Reused. With the feature off it answers the main branch, whatever was named |
| Refusal of a branch | core `features/branches/http-composition.ts`: `isPlaceRefusal`, `reportPlaceRefused` | Reused |
| Precedent of a small company setting | core `features/dispatch-sender/**`, `CompanyDispatchSender`, `shared/contracts/dispatch-sender.ts` | Pattern to follow; unchanged |
| Permission coverage | `apps/core/src/composition/route-permissions.integration.test.ts` | Gets the new routes |
| Printing operations | mobile `features/printing/application/printing-operations.ts` | One phone-wide `selection`, used by every print; `withPrinter` reserves; `selectPrinter` prepares, sets and stores it |
| Adapters | `features/printing/infrastructure/{brother-adapter.ts,tspl/tspl-adapter.ts}` | Android has both; iPhone only `tspl`. `resolve` of the Brother finds a changed address by identity |
| Bluetooth permission | `tspl/bluetooth-access.ts` | Requested by the search only; `canConnectBluetooth` checks |
| Chooser | `features/printing/presentation/{printer-chooser,printer-address-form,print-provider}.tsx`, `chooser-session.ts` | Always lists every printer and saves on the phone |
| Review and batch | `features/orders/presentation/dispatch-print-review.tsx`; `application/{order-printing,dispatch-print-batch}.ts` | Provider, review, sheet and batch in one file. `prepareDispatchLabels`, `applyDispatchFit`, `runDispatchBatch` and `resolveUnknown` are pure of UI |
| Callers of the review | `order-detail-screen.tsx:692`, `order-history-screen.tsx:184`, `new-order-screen.tsx:287` | `open`, `active` and `show` of `useDispatchPrint` |
| Remembered branch | mobile `features/branches/presentation/use-sale-branch.ts`, `composition/branches.ts` | The rule of the starting branch is inside the hook. `workplaces.refresh` hides a failed read when an older answer exists |
| Product labels | `features/products/{composition.ts,application/product-printing.ts,presentation/{product-print-sheet.tsx,product-print-work.ts}}` | Use the phone's printer through `withPrinter` |
| Icon in Productos | `features/products/presentation/catalog-screen.tsx:149` | Android only; opens the chooser |
| Toast, notice of a product label | `components/ui/toast.tsx`; `print-provider.tsx` | The product notice is fixed at the bottom and covers the tab bar |

PR #758 (open) changes `order-detail-screen.tsx`, `app/_layout.tsx`, `i18n.ts`, core `app.ts`, `route-permissions.integration.test.ts` and `shared/contracts/registration.ts`. This design does not touch `i18n.ts`, `registration.ts` or `app/_layout.tsx`'s provider order, and does not depend on that branch.

## 4. Gaps this design closes

1. Core has nowhere to keep a store's printer (§5.1 to §5.3, §7, §8).
2. The local address rule lives only in the phone (§6).
3. A print uses the phone's only printer; it cannot be told which one (§5.5).
4. An iPhone cannot name a printer that it cannot use (§5.5).
5. Nothing asks for the Bluetooth permission or pairs outside the search (§5.5).
6. The rule of the branch where the person is cannot be used outside «Nueva venta», nor be read fresh with its failure (§5.4).
7. The chooser has one meaning; now it saves for the store or for the phone (§10).
8. The review stands before every print, and a failure waits for a manual **Continuar** (§5.6, §5.7).
9. There is no notice of a running batch, no final summary and no way to know whether opening a sheet would cover something (§10).
10. A product label cannot prefer the store's printer (§5.8).

## 5. Use cases

### 5.1 `readLabelPrinter` (core, new, feature `label-printer`)

```ts
export type LabelPrinterAccess = WorkplaceAccess; // companyId, userId, permissions, features
export type LabelPrinterState = Readonly<{ branch: Readonly<{ id: BranchId; name: string }> | null; printer: LabelPrinter | null }>;
export type LabelPrinterFailure = BranchRefusal | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReadLabelPrinterDependencies = Readonly<{
  /** `saleBranch` over the person's workplaces. */
  branchFor: (named: BranchId | null, access: LabelPrinterAccess) => Promise<Result<Readonly<{ id: BranchId; name: string; enabled: boolean }>, LabelPrinterFailure>>;
  find: (branchId: BranchId) => Promise<Result<LabelPrinter | null, LabelPrinterFailure>>;
}>;
export function readLabelPrinter(input: Readonly<{ branchId: BranchId | null }>, access: LabelPrinterAccess, deps: ReadLabelPrinterDependencies): Promise<Result<LabelPrinterState, LabelPrinterFailure>>;
```

Flow: resolve the branch; read its printer; answer. `branch` is `null` with the feature off, so no client names a branch then. A store without a printer is `printer: null`; a row that does not parse is `INVALID_STORED_DATA`, never an absent printer.

### 5.2 `saveLabelPrinter` (core, new)

Input `{ branchId: BranchId | null; printer: LabelPrinter }`; same access; `deps` adds `save(branchId, printer): Promise<Result<null, …>>`; errors add `INVALID_LABEL_PRINTER`.

Flow: check the printer with `checkLabelPrinter` (§6); resolve the branch; upsert; answer the saved state. Repeating it saves the same value.

### 5.3 `refreshLabelPrinterAddress` (core, new)

Input `{ branchId: BranchId | null; identity: PrinterIdentity; address: LocalNetworkAddress }`; `deps` adds `updateAddress(branchId, identity, address): Promise<Result<boolean, …>>`. It answers `{ updated: false }`, a success, when the store has another printer or none by now.

### 5.4 `readCurrentBranch` (mobile, new, feature `branches`)

The branch where the person is, by the same rule «Nueva venta» uses.

```ts
export type BranchOption = Readonly<{ id: string; name: string }>;
export type CurrentBranch =
  | Readonly<{ kind: "off" }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "ask"; options: readonly BranchOption[] }>
  | Readonly<{ kind: "at"; branch: BranchOption; options: readonly BranchOption[] }>;
/** Pure. Remembered, else the only one, else the main one for who has every branch, else ask. */
export function currentBranch(places: Workplaces, rememberedId: string | null, everyBranch: boolean): CurrentBranch;
export function readCurrentBranch(access: Readonly<{ account: string; everyBranch: boolean }>, deps: Readonly<{
  readPlaces: (account: string) => Promise<Result<Workplaces, AppError>>;
  readRemembered: (account: string) => Promise<string | null>;
  forgetRemembered: (account: string) => Promise<void>;
}>): Promise<Result<CurrentBranch, Readonly<{ code: "PLACES_UNREADABLE"; message: string }>>>;
```

- `Workplaces` is a plain domain type of the mobile feature with the fields the rule uses; `WorkplacesResponse` already satisfies it.
- `readPlaces` is a new `readNow` of the workplaces store: it reads again, updates every screen and **answers the failure** instead of hiding it behind an older answer.
- A remembered branch that is no longer the person's is forgotten.
- `useSaleBranch` takes its starting branch from `currentBranch`, and its `reset` reads the remembered branch again, so «Nueva venta» starts in the branch answered while printing. Nothing else of that hook changes.

### 5.5 Printing operations (mobile, change)

```ts
export type PrintTarget =
  | Readonly<{ source: "store"; branchId: string | null; selection: PrinterSelection }>
  | Readonly<{ source: "phone"; selection: PrinterSelection }>;
export type PrinterSession = Readonly<{
  /** Once per reservation, before the first label: asks the permission and pairs. Sends nothing of a label. */
  connect: (onPairing: () => void) => Promise<Result<void, ConnectError>>;
  printDocument: (request: PrintRequest, execution: PrintExecution) => Promise<Result<PrintOutcome, PrintFailure>>;
}>;
```

| Operation | Change |
| --- | --- |
| `withPrinter(target, run)` | Takes the printer. `PrintOutcome` loses `selection-required`: who prints without a printer finds out before reserving. The reservation is the same: one per app, refused and never queued |
| `printDocument` | With `source: "store"`, after `resolve` it checks that a Wi-Fi or network address is local and otherwise fails with `PRINTER_NOT_FOUND`, `not-sent`. When `resolve` returns another address, the reservation keeps it; a store target reports it to `refreshStoreAddress` without waiting, a phone target writes the preference as today |
| `discoverPrinters({ purpose, known, onUpdate })` | Searches only with adapters that have paper for `purpose`, so the product list neither scans port 9100 nor asks for Bluetooth. `known` is the current printer and replaces the saved one in `mergeDiscoveries` |
| `findPrinterAt({ address, found, known })` | `known` instead of the saved printer |
| `prepareChoice(selection, isCurrent)` | The old `selectPrinter` without saving: validates, prepares inside the reservation when the adapter asks for it, and returns the printer with its model |
| `savePhonePrinter`, `loadPhonePrinter` | The preference, unchanged |
| `usability(selection)` | `"usable"` or `"not-on-this-phone"` |
| `describe`, `paperFor` | Also answer for a printer that this phone can only describe |

Changes of `PrinterAdapter`:

```ts
/** Closed list: the only failures before the first label. All of them mean that nothing was sent. */
export type ConnectError = CodedError<"BLUETOOTH_PERMISSION_DENIED" | "BLUETOOTH_OFF" | "BLUETOOTH_PAIRING_FAILED">;
/** False when this phone cannot reach it: Bluetooth on iPhone. */
canConnect: (selection: PrinterSelection) => boolean;
/** Permission and pairing before a print. A network printer answers ok at once. */
connect: (selection: PrinterSelection, onPairing: () => void) => Promise<Result<void, ConnectError>>;
/** Its value for the store and back; null when the value is not one of this adapter. */
toLabelPrinter: (selection: PrinterSelection) => LabelPrinter | null;
fromLabelPrinter: (printer: LabelPrinter) => PrinterSelection | null;
```

`createPrintingOperations` also receives `describeOnly: readonly PrinterAdapter[]`: `[brotherAdapter]` on iPhone, empty on Android. They are used by `describe`, `paperFor` and the two conversions, never to search or print.

`connect` of the TSPL adapter over Bluetooth:

1. Request `BLUETOOTH_CONNECT` (Android 12 or later). Denied: `BLUETOOTH_PERMISSION_DENIED`.
2. Read the paired devices (`scanBluetooth({ durationMs: 0 })`). Bluetooth off: `BLUETOOTH_OFF`. Permission refused: `BLUETOOTH_PERMISSION_DENIED`. Any other failure to read them ends in ok: the label's own connection decides, and it fails as `not-sent`.
3. If the address is paired, or was already connected in this run of the app, end.
4. Otherwise call `onPairing`, open with the pairing limit (40 s) and close. A failure is `BLUETOOTH_PAIRING_FAILED`.

### 5.6 `prepareDispatchPrint` and `resumeDispatchPrint` (mobile `orders`, new; replace the review)

One rule separates them: **the orders and the sender are read only while there is no batch.** Once the batch exists, nothing rebuilds it: every later step receives it and returns it with the same sent and uncertain labels.

`access`: `{ account, everyBranch }`. Dependencies: `readCurrentBranch`, `forgetBranch`, `readStorePrinter`, `readSender`, `readOrder`, `usability`, `paperFor`, `createFit`. Both return the next state of the session (§6).

`prepareDispatchPrint(orders, place | null)`, without a batch:

1. Without a place, read the current branch. Failure: `read-failed`. `none`: `no-branch`. `ask`: `asking-branch`.
2. Read at once the store's printer for that branch, the sender and the orders (`prepareDispatchLabels`, unchanged, at most four at a time).
3. Sender not read: `read-failed`, still without a batch.
4. The batch exists from here. No order with a label: `summary`, without looking at the printer. Otherwise go to `startOnPrinter` with the printer already read.

`resumeDispatchPrint(batch, place | null)`, for **Continuar**, **Reintentar**, a branch answered or changed:

1. Without a place, read the current branch, with the same three results, now carrying the batch.
2. Read the store's printer for that place and go to `startOnPrinter`.

`startOnPrinter(batch, place, printer)`, common to both; a printer just chosen in the dialog enters here without another reading:

1. `BRANCH_NOT_ALLOWED`: forget the remembered branch and call `resumeDispatchPrint(batch, null)`, once per tap. The second time, `read-failed`.
2. Any other failure to read the printer: `read-failed` with the batch and the place.
3. No printer: `setup` with `no-printer`. One this phone cannot use: `setup` with `not-on-this-phone`.
4. `applyPaper` (§6). A label is `pending`: `running`. None is: the same end as `completed`.

### 5.7 `runDispatchBatch` (mobile `orders`, change)

- `reserve` receives the target. Before the first label it calls `session.connect(onPairing)`; if it fails, no label changes state.
- It sends only `pending` entries, and does not start with an `unknown` one.
- `DispatchBatchEnd` becomes `completed | stopped | needs-decision | not-detected | failed`, the last two with their error; `selection-required` disappears and a busy reservation is `failed` with `PRINTER_BUSY`.
- `not-detected` needs `outcome: "not-sent"` and one of these codes; the label returns to `pending`:

| Reason in the dialog | Codes |
| --- | --- |
| `permission` | `BLUETOOTH_PERMISSION_DENIED`, `PERMISSION_DENIED` |
| `bluetooth-off`, with the current text of that case | `BLUETOOTH_OFF` |
| `pairing` | `BLUETOOTH_PAIRING_FAILED` |
| `not-responding` | `PRINTER_NOT_RESPONDING`, `BLUETOOTH_CONNECTION_FAILED`, `CONNECTION_FAILED`, `PRINTER_NOT_FOUND`, `PRINTER_IDENTITY_MISMATCH` |

- Any other `not-sent` is `failed` (cover, labels, image, busy, printing unavailable) and leaves the label `not-sent`; any `unknown` is `needs-decision`. What an adapter reports as `not-sent` or `unknown` does not change.

### 5.8 `chooseProductPrinter` (mobile `printing`, new)

For every product label, before reserving:

1. Without `orders.dispatch`, or with the current branch in `ask`, `none` or unread: the phone's printer.
2. Read the store's printer. If this phone can use it and it has paper for `product`: the store's.
3. Otherwise the phone's printer, if it has paper for `product`; a phone with another printer saved counts as without one.
4. Without either: `STORE_PRINTER_UNREADABLE` when the store's could not be read, `null` when it has none that serves.

No code asks for a Brother by name: it is the printer with paper for `product`. It never asks for the branch nor opens the setup dialog.

Who the person is (`account`, `orders.dispatch`, every branch) comes from `PrintProvider`, which gives the attempt a function that chooses the printer: `PrintWork = (execution, choosePrinter) => …`. `products` passes the result to `withPrinter`; it reads no access and no branch.

## 6. Domain and typing

### Shared

```ts
// shared/local-network-address.ts, moved from the phone's rule
export type LocalNetworkAddress = string & { readonly __brand: "LocalNetworkAddress" };
export function parseLocalNetworkAddress(text: string): Result<LocalNetworkAddress, Readonly<{ code: "INVALID_ADDRESS" | "NOT_LOCAL_ADDRESS"; message: string }>>;

// shared/label-printer.ts, without Zod and without importing contracts
export type PrinterIdentity = Readonly<{ kind: "serial" | "mac"; value: string }>;
export type LabelPrinterConnection =
  | Readonly<{ kind: "wifi"; address: LocalNetworkAddress; identity: PrinterIdentity }>
  | Readonly<{ kind: "network"; address: LocalNetworkAddress }>
  | Readonly<{ kind: "bluetooth"; address: string; name: string | null }>;
export type LabelPrinter = Readonly<{ adapter: LabelPrinterAdapter; model: string | null; connection: LabelPrinterConnection }>;
/** Whether the adapter has that connection and model. */
export function checkLabelPrinter(printer: LabelPrinter): Result<LabelPrinter, Readonly<{ code: "INVALID_LABEL_PRINTER"; message: string }>>;
```

| `adapter` | Connections | `model` |
| --- | --- | --- |
| `brother` | `wifi` | `QL-810W` |
| `tspl` | `network`, `bluetooth` | `XP-420B`, `TD402S` or `null` when it reported none |

- `parseLocalNetworkAddress` accepts only the canonical form. The phone's `parseLocalPrinterAddress` keeps reading what a person types (spaces, comma) and delegates the rule.
- `LabelPrinter` is new because `PrinterSelection` is the phone's: its `locator` is text that only an adapter reads. The name shown («Xprinter XP-420B») comes from the adapter's `describe`, not from the stored value.
- Limits: identity value 1 to 64 characters, Bluetooth name up to 248, Bluetooth address `AA:BB:CC:DD:EE:FF` in uppercase (the adapter converts it).

### Session of a print of order labels

```ts
export type DispatchPrintPlace = Readonly<{ branch: BranchOption | null; options: readonly BranchOption[] }>;
export type DispatchPrintBatch = Readonly<{
  entries: readonly DispatchPrintEntry[];          // the ones with a label
  left: readonly Readonly<{ orderId: string; reason: DispatchLabelExclusion | "unreadable" }>[];
  /** A label was sent or left uncertain at some moment, even if it was resolved with Reenviar. */
  touched: boolean;
}>;
export type DispatchPrintSession =
  | Readonly<{ kind: "idle" }>
  /** Reading the branch, the printer or the orders. Nothing can be on its way to a printer. */
  | Readonly<{ kind: "reading"; place: DispatchPrintPlace | null; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "asking-branch"; options: readonly BranchOption[]; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "no-branch"; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "read-failed"; place: DispatchPrintPlace | null; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "setup"; reason: SetupReason; place: DispatchPrintPlace; printer: PrinterSelection | null; batch: DispatchPrintBatch }>
  | Readonly<{ kind: "running"; place: DispatchPrintPlace; printer: PrinterSelection; batch: DispatchPrintBatch; pairing: boolean; stopping: boolean }>
  | Readonly<{ kind: "stopped"; place: DispatchPrintPlace | null; printer: PrinterSelection | null; batch: DispatchPrintBatch; cause: Readonly<{ kind: "requested" | "setup-closed" | "decision" }> | Readonly<{ kind: "failure"; error: PrintFailure }> }>
  | Readonly<{ kind: "summary"; batch: DispatchPrintBatch }>;
```

- `DispatchPrintState` gains `does-not-fit`. Such an entry keeps its label, so a change of printer checks it again: a label left out for 62 × 100 mm prints on 100 × 150 mm.
- `applyPaper(batch, fits)` replaces `applyDispatchFit` and runs before every start. Each label that is `pending`, `not-sent` or `does-not-fit` becomes `pending` if it fits and `does-not-fit` if not. `confirmed`, `confirmed-by-user` and `unknown` never change. So a label stopped by an open cover is also checked against the paper of a new printer.
- No state that can send holds an `unknown` label: a batch that has one waits in `stopped`, and **Continuar** is refused until the person resolves it. **Descartar tanda** takes such labels to `summary`, which lists them as «Resultado incierto» and cannot send.
- The count «5 de 12» is over the entries that fit.
- The orders asked for, the origin and `onFirstLabel` live next to the session, from the tap until `idle`; **Reintentar** without a batch prepares from them.

Transitions, pure, in `application/dispatch-print-session.ts`:

| Event | From | To |
| --- | --- | --- |
| **Imprimir** | `idle` | `reading`, without place or batch |
| **Continuar** | `stopped` without an `unknown` label and with something to send | `reading` with its place and batch |
| **Reintentar** | `read-failed`, `setup` | `reading` with what it had |
| Branch answered or changed | `asking-branch`, `setup` | `reading` with that place and the batch |
| Printer chosen and saved | `setup` | `running`, or as `completed` if no label fits |
| Reading ends | `reading` | What §5.6 returns |
| **Detener tanda** | `reading` with a batch | `stopped` with `requested`; the answer of the reading is dropped |
| | `running` | The same, `stopping`, until the current label ends |
| `completed`, nothing left out | `running` | `idle` with the final toast |
| `completed`, something left out | `running` | `summary` |
| `not-detected` | `running` | `setup` with the reason |
| `needs-decision`, `failed`, `stopped` | `running` | `stopped` with its cause |
| A decision leaves nothing to send | `stopped` | As `completed` |
| The sheet or the dialog closes, `touched` | `setup`, `asking-branch`, `no-branch` | `stopped` with `setup-closed`; the card stays |
| | `stopped`, `read-failed` | The same, hidden; the card stays |
| The sheet closes, `touched` or not | `reading`, `running`, `summary` | The same, hidden; the card stays |
| The sheet or the dialog closes, not `touched` | `setup`, `stopped`, `read-failed`, `asking-branch`, `no-branch` | `idle` |
| **Descartar tanda** | `stopped`, and `read-failed`, `asking-branch` or `no-branch` with a batch | `summary`: `pending` and `not-sent` as «No enviado», `unknown` as «Resultado incierto», plus `does-not-fit` and `left` with their reasons |
| **Cerrar**, or a row tapped, which also opens its order | `summary` | `idle` |

Two rules keep a label from being sent twice:

1. **An event is accepted only from the states of its row.** The provider keeps the session in a reference and applies the transition in the same call as the tap, before any wait. The second tap of **Continuar** finds `reading` or `running` and does nothing: it starts neither a reading nor a send.
2. **The results of a send are never dropped while the session lives.** `running` ends only with the end of its own batch, so no other step can replace it. Only readings carry a step number, and only the answer of a reading that was left behind is dropped. When the user or the company changes the whole session dies, as today, and there is no batch left to resume.

- `active` of `useDispatchPrint` is every state but `idle`.
- While it resumes, the card and the sheet say «Preparando rótulos…» with the count of what was sent, the list of labels and **Detener tanda**.
- `read-failed` with a `touched` batch says only «No pudimos leer los datos para imprimir.»; otherwise it adds «No se imprimió nada.».
- `attention(session)` says what waits for the person: `decision`, `setup`, `read-failed`, `asking-branch`, `no-branch`, `failure` or `summary`. The provider opens the sheet by itself, once, when it appears and the person is on the screen of origin without another sheet; otherwise the card shows it.

| Layer | Types and authority |
| --- | --- |
| Core | `LabelPrinter` checked by the contract and by the use case; the branch by `saleBranch` |
| Phone, infrastructure | The answer parsed with the contract; the adapter turns `LabelPrinter` into its own `PrinterSelection` or rejects it, which is an unreadable printer |
| Phone, application | `PrintTarget` and the session; no contract type |

## 7. Persistence

```prisma
/// The label printer every phone of the branch uses. No row: none was set up.
model BranchLabelPrinter {
  companyId String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company   Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  branchId  String   @db.Uuid
  branch    Branch   @relation(fields: [companyId, branchId], references: [companyId, id], onDelete: Cascade, onUpdate: NoAction)
  printer   Json
  updatedAt DateTime @updatedAt @db.Timestamptz(3)

  @@id([companyId, branchId])
}
```

- Migration `add_branch_label_printer`, generated with `prisma migrate dev --create-only` following the [database-migrations](../../.agents/skills/database-migrations/SKILL.md) skill. The generated SQL is wrapped in `BEGIN; SET LOCAL lock_timeout = '5s'; … COMMIT;` so that the table and its isolation appear together: `ENABLE` and `FORCE ROW LEVEL SECURITY` and the policy `branch_label_printer_company_isolation`, with `USING` and `WITH CHECK` on `companyId`.
- The composite foreign key makes a row of one company on another company's branch impossible, also for a wrong query.
- No grant is needed: the default privileges of `provision-role.sql` give `core_app` only DML. No existing row changes and there is nothing to backfill: every store starts without a printer.
- `printer` is parsed with `labelPrinterSchema` when writing and reading. The table has no `CHECK` on its content: the list of printers belongs to the code.
- `save` is a single `INSERT … ON CONFLICT ("companyId", "branchId") DO UPDATE`. `updateAddress` is a single `UPDATE … SET printer = jsonb_set(printer, '{connection,address}', …)` with `WHERE` the branch, `kind = 'wifi'` and the same `identity`; it also sets `updatedAt`, which Prisma does not do in raw SQL. The affected rows say `updated`.
- On the phone nothing new is stored. `printing.printer.v1` keeps its format.

## 8. Contracts between applications

`shared/contracts/label-printer.ts`, all `z.strictObject`; `labelPrinterSchema satisfies z.ZodType<LabelPrinter>` and refined with `checkLabelPrinter`.

| Route | Request | Answer |
| --- | --- | --- |
| `GET /api/label-printer?branchId=` | `branchId` optional UUID | `{ branch: { id, name } \| null, printer: LabelPrinter \| null }` |
| `PUT /api/label-printer` | `{ branchId: uuid \| null, printer }` | The same, already saved |
| `PATCH /api/label-printer/address` | `{ branchId: uuid \| null, identity, address }` | `{ updated: boolean }` |

All three require `orders.dispatch` and answer `Cache-Control: no-store`.

| Case | Answer |
| --- | --- |
| Without the permission (warehouse keeper) | `403 PERMISSION_DENIED` |
| Address outside a local network, unknown adapter, connection or model, extra field | `400 INVALID_INPUT` |
| Several branches and none named | `400 BRANCH_REQUIRED` |
| Branch of another company, that does not exist or is not the person's | `409 BRANCH_NOT_ALLOWED`, the same body for the three |
| Database unavailable | `503 SERVICE_UNAVAILABLE` |
| Stored value that does not parse, or no main branch | `500 INTERNAL_ERROR` |

- No new error code: `apiErrorCodeSchema` does not change, so an installed app reads nothing new.
- The phone always names the branch when the feature is on. With it off core ignores the name.
- The server is deployed before the app. An app that reached an older server would read `404` as an unreadable printer and print nothing.
- A printer kind added later has to reach the phones before anybody saves one: an older app would read it as «No pudimos leer…», not as another printer.

## 9. Events and cross-feature integration

No events and no jobs. Core's `label-printer` uses `branches.loadWorkplaces`, `saleBranch` and `reportPlaceRefused` through the compositions of `branches`, as `cash-register` does. On mobile, `printing` receives `readCurrentBranch` through `composition/branches.ts`, and `orders` and `products` reach the store's printer through `printing/composition.ts`.

## 10. Mobile

### Printing for the store and for the phone

`PrinterChooser` stops knowing where a choice is saved. `ChooserSessionContext` is removed and the component receives:

| Property | Store | Phone (product labels) |
| --- | --- | --- |
| `purpose` | `dispatch`: every printer | `product`: only printers with that paper |
| `known` | The store's printer | The phone's printer |
| `allowsAddress` | Yes | No |
| `save` | `PUT /api/label-printer` | The preference |
| `emptyText`, `intro` | Current text; labels to load above the list | The Brother text of the product definition; none |

`StorePrinterPicker` wraps it for the setup dialog and the printer screen, so both have the same rules:

- The phone's saved printer goes first, with **Usar en la tienda**, only while the store has none and this phone can use it.
- Each row adds the labels its printer uses, from `paperFor("dispatch")`.
- On a phone that cannot use the store's current printer, `showConfirmation` asks before preparing the new one.
- A choice is prepared once (`prepareChoice`), its address is checked, and then it is saved. If saving fails or gets no answer, **Reintentar** saves the same prepared printer, without connecting or pairing again.
- Closing during the preparation cancels it and saves nothing. While the `PUT` is on its way the dialog does not close, so «nothing is saved» is always true for a closed dialog.

### Setup dialog, sheet and card

- One `Modal` belongs to the provider and shows either the batch sheet or the setup dialog as its content, as today with the chooser: iOS does not reliably present a modal over another. For the same reason the list of branches is content of that sheet and not `PlaceSheet`; both share the list of options.
- **Cambiar** of the branch in the setup dialog remembers it (`selectedBranch.save`) and continues with `resumeDispatchPrint`, the same batch and the new branch.
- The provider records the origin when a print starts: `usePathname()`, or `/orders/<id>` when it comes from a new sale. `open(orders, { origin?, onFirstLabel? })`. In `new-order-screen.tsx`, `openPrint` is called after `router.replace`.
- `components/ui/modal.tsx` exports a `Modal` with the properties of React Native's that counts the visible ones; `isAnotherSheetOpen()` reads it. The sheets of the order detail and the order list import it instead of React Native's: a change of one import per file and none in `order-detail-screen.tsx`.
- `onFirstLabel` runs once, when `touched` becomes true. The order list clears its selection there, through a reference to the latest `clear`, because the filters may have changed since the tap.
- Final toast and texts «enviados» or «impresos» follow the existing rule: one label merely delivered, or marked with **Ya salió**, keeps the whole batch from saying «impresos».
- `PrintNoticeStack`, rendered by `PrintProvider`, holds both cards under the safe area and the header height (`layout.appHeaderMinHeight`), with `pointerEvents="box-none"`, so what is around the cards stays usable. `orders` places its card with `PrintNoticeSlot`. The live region of the card announces progress, stop, attention and end.

### Changes per file

Paths under `apps/mobile/src`.

| File | Change |
| --- | --- |
| `features/branches/domain/current-branch.ts`, `application/read-current-branch.ts` | New (§5.4) |
| `features/branches/presentation/{workplaces-store.ts,use-sale-branch.ts,place-sheet.tsx}` | `readNow`; starting branch and `reset`; list of options extracted |
| `composition/branches.ts` | Exposes `readCurrentBranch` |
| `features/printing/domain/printer-address.ts` | Delegates the rule to `shared/` |
| `features/printing/application/{contracts,discovery,printing-operations}.ts` | §5.5 |
| `features/printing/application/{store-printer,choose-product-printer}.ts` | New: read, save and refresh of the store's printer; §5.8 |
| `features/printing/infrastructure/label-printer-api.ts` | New: HTTP adapter of §8 |
| `features/printing/infrastructure/{brother-adapter.ts,tspl/tspl-adapter.ts,tspl/bluetooth-access.ts}` | New members of the adapter; `requestBluetoothConnect` |
| `features/printing/presentation/{printer-chooser,printer-address-form,print-provider}.tsx` | Properties above; the provider keeps only the phone's printer and product labels |
| `features/printing/presentation/{store-printer-picker,store-printer-screen,print-notice-stack}.tsx`, `use-store-printer.ts` | New |
| `features/printing/presentation/chooser-session.ts` | Removed |
| `app/label-printer.tsx` | New route with `RequirePermission permission="orders.dispatch"` |
| `app/(tabs)/settings/index.tsx` | Row «Impresora de la tienda» |
| `features/products/presentation/catalog-screen.tsx` | Icon by person and platform |
| `features/products/{composition.ts,application/product-printing.ts}`, `presentation/{product-print-sheet.tsx,product-print-work.ts}` | §5.8 |
| `features/orders/application/order-printing.ts` | Keeps `prepareDispatchLabels`; `applyDispatchFit` goes |
| `features/orders/application/{dispatch-print-batch,dispatch-print-session,prepare-dispatch-print}.ts` | §5.6, §5.7, §6; the last two are new |
| `features/orders/composition-dispatch-printing.ts` | Dependencies of §5.6 |
| `features/orders/presentation/dispatch-print-review.tsx` | Removed. `dispatch-print-provider.tsx`, `dispatch-print-sheet.tsx` and `dispatch-print-card.tsx` take its place; `useDispatchPrint` keeps `open`, `active` and `show` |
| `features/orders/presentation/{order-history-screen,new-order-screen,order-detail-screen}.tsx`, `app/_layout.tsx` | Import path; `onFirstLabel`; origin. In the order detail, only the import line |
| `features/{printing,orders,products}/presentation/translations.ts` | New texts in Spanish and Portuguese; the review's are removed |
| `components/ui/modal.tsx` | New |

### Retries

| Situation | Decision |
| --- | --- |
| Reading the branch, the printer or the sender fails | No automatic retry. **Reintentar** repeats the whole reading, or only the printer when there is a batch, and the branch too if it was the one that failed |
| An order fails to read | Left out; it does not stop the rest |
| `PUT` fails or is lost | **Reintentar** repeats it; it is idempotent |
| `PATCH` of the address fails | Logged and ignored: the next print finds the Brother again by its identity |
| A label fails | The rules of `dispatch-preparation.md`: never by itself after an uncertain result |

## 11. Transactions and concurrency

1. `PUT`: the middleware sets the company; `saleBranch` decides the branch; one upsert in its own transaction. No other lock: no decision depends on the stored printer.
2. Two phones save at once, the first printer of the store included: the unique key orders the two statements and the last commit stays. Both answers are successes, and each phone goes on with the printer its person chose.
3. A phone refreshes the address of the Brother while another replaces the printer: the refresh waits for the row, checks its condition again over the committed value and changes nothing. In the other order, the replacement overwrites the address.
4. An assignment removed between the check and the write lets that one write through, as in the other operations by branch. It changes a printer, nothing else, and the next request is refused.
5. **Continuar** tapped twice, or tapped while the first tap is still reading: one transition is accepted, so there is one reading and one send (§6).
6. On the phone, one reservation covers `connect` and every label of a batch. It is released before the setup dialog opens, so choosing a printer can take it. A product label started meanwhile makes **Continuar** answer busy, with nothing sent.
7. Two phones on one printer: a refused second connection is `not-sent`, so it opens the dialog and **Reintentar** cannot repeat a label.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| The `PUT` commits and its answer is lost | The store has the printer; nothing was printed | «No se pudo guardar…»; **Reintentar** saves the same and prints |
| The app dies after saving and before printing | The store has the printer; the batch is lost | The orders are selected again |
| The branch is taken from the person in the middle of a batch | The batch is kept and the branch is decided again | Goes on in the only branch left, or asks; if none is left, **Descartar tanda** lists what was not printed |
| The printer changes in the middle of a batch | The batch keeps its own | The next **Imprimir**, **Continuar** or **Reintentar** uses the new one |

## 12. Code organization

| Place | Content |
| --- | --- |
| `shared/` | `local-network-address.ts`, `label-printer.ts`, `contracts/label-printer.ts` |
| core `features/label-printer/` | `application/label-printer.ts` (the three use cases), `infrastructure/label-printer-repository.ts`, `presentation/api-routes.ts`, `composition.ts` |
| core `app.ts` | Mounts `/api/label-printer` after `requireApiCompany` and adds it to `isFeatureRequest` |
| mobile `branches` | Where the person is |
| mobile `printing` | Printers, the store's and the phone's, reservation, chooser, printer screen, stack of notices |
| mobile `orders` | Session, batch, sheet and card of the order labels |
| mobile `products` | The product label and its sheet |

`printing/composition.ts` exposes `printing`, `storePrinter` and `chooseProductPrinter`; `printing/ui-composition.ts`, `usePrint`, `StorePrinterPicker`, `PrintNoticeSlot` and the texts. The vendor names stay in the adapters, in the table of `shared/label-printer.ts` and in the texts.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `label_printer_saved` | info | core, composition, after the write | `["companyId","userId","branchId","adapter","connectionKind"]` |
| `label_printer_address_updated` | info | core, composition, only when `updated` | `["companyId","userId","branchId","adapter"]` |
| `label_printer_read_failed`, `label_printer_save_failed` | error | core, repository | `["companyId","branchId","errorCode","err"]` |
| `label_printer_stored_data_invalid` | error | core, repository | `["companyId","branchId","errorCode"]` |
| `place_refused` (existing) | info | core, route; `operation` is `read_label_printer`, `save_label_printer` or `refresh_label_printer_address` | As today |
| `store_printer_request_failed` | warn | phone, printing diagnostics | `["operation","code"]` |
| `label_send_failed` (existing) | warn | phone | Adds `source`: `store` or `phone` |

Never logged: the address, the identity or the Bluetooth name of the printer, the label, the buyer, or the body of these requests. `err` of a failed write must not carry the statement's parameters; the repository logs its code when it does.

## 14. Tests

**Shared (Vitest in core)**

- `test("accepts the three private IPv4 ranges and refuses public, loopback, link-local and malformed addresses")`
- `test("refuses a printer whose connection or model does not belong to its adapter")`

**Core unit**

- `test("answers no printer, not an error, for a store that never set one up")`
- `test("does not save a printer with a public address, even when the caller skips the contract")`

**Core integration (`label-printer/presentation/api-routes.integration.test.ts`)**

- `test("a seller saves the printer of their branch and another seller of that branch reads it")`
- `test("keeps a different printer for each branch")`
- `test("without branches the printer is the main branch's, and it stays there when branches are switched on and off")`
- `test("refuses with the same answer a branch of another company, an unknown one and one the seller is not assigned to, and writes nothing")`
- `test("asks for the branch when the person has several and names none")`
- `test("an administrator reads and saves the printer of any branch")`
- `test("a warehouse keeper cannot read or save the store's printer")`
- `test("refuses a public address and an unknown printer kind and keeps the previous printer")`
- `test("two first saves at once both succeed and leave one of the two printers")`
- `test("updates the address of the same Brother and leaves a printer that replaced it untouched")`
- `test("refuses an address update for another company's or an unassigned branch, or with a public address, and leaves the address as it was")`
- `test("a stored printer that cannot be read is an error, not a store without a printer")`

`route-permissions.integration.test.ts` gets the three routes. RLS has no test of its own per table, as the migrations skill says; the cross-company case above goes through the route.

**Mobile, branches**

- `test("takes the remembered branch, else the only one, else the main one for an administrator, and otherwise asks")`
- `test("forgets a remembered branch that is no longer the person's")`
- `test("a failed fresh read of the places is a failure even when an older answer is on screen")`
- `test("Nueva venta starts in the branch answered while printing")`

**Mobile, printing operations and adapters**

- `test("prints on the printer it is given and never on the phone's saved one")`
- `test("does not send a store label to an address outside the local network, also after the Brother moved")`
- `test("keeps the Brother's new address for the batch and reports it for the store, or saves it on the phone, by where the printer came from")`
- `test("the batch goes on when reporting the new address fails")`
- `test("a printer goes to the store's value and back without losing its connection, for every adapter")`
- `test("a store value of an unknown adapter is unreadable, never an absent printer")`
- `test("an iPhone names the Brother and a Bluetooth printer but cannot use them")`
- `test("asks for the Bluetooth permission and announces the pairing only on the first use of an unpaired printer")`
- `test("a rejected pairing or permission, or Bluetooth switched off, sends nothing and says which of the three it was")`
- `test("a paired list that cannot be read does not stop the print")`
- `test("a network printer asks for no permission")`
- `test("the search for product labels uses only printers that can print them")`

**Mobile, store printer and chooser**

- `test("choosing saves for the store and leaves the phone's printer as it was")`
- `test("a failed save keeps the dialog open, and Reintentar saves the same printer without connecting again")`
- `test("offers the phone's printer first only while the store has none")`
- `test("on an iPhone, replacing a printer it cannot use asks first, and keeping it saves nothing")`
- `test("each row says which labels to load")`
- `test("the printer screen tells a failed read from a store without a printer")`
- `test("changing the branch in the printer screen does not change the remembered one")`
- `test("the icon in Productos opens the printer screen for who prints order labels and the phone's chooser for a warehouse keeper on Android")`

**Mobile, order labels: session and batch (without UI)**

- `test("with nothing to print it ends in the summary without asking for a printer")`
- `test("without a reading of the branch, the printer or the sender it prints nothing")`
- `test("a refused branch is forgotten and the branch is decided again once")`
- `test("a branch refused on Continuar keeps the batch: 1 to 4 stay sent, the orders are not read again and 5 to 12 go on")`
- `test("when that new decision asks for a branch or finds none, the batch can still be continued or discarded with its summary")`
- `test("two taps on Continuar make one reading and one send, and every result stays in the batch")`
- `test("Detener tanda while it resumes sends nothing and keeps the batch")`
- `test("a label stopped by an open cover is checked against the paper of a new printer")`
- `test("an unreachable printer returns the label to pending and asks for a printer; an open cover does not")`
- `test("an uncertain label waits for the seller and never opens the setup dialog")`
- `test("continues at label 5 on another printer without repeating 1 to 4")`
- `test("after a change of paper checks again only the labels not sent, and recovers one that now fits")`
- `test("closing before anything was sent ends the print; after a sent or uncertain label keeps the batch stopped")`
- `test("a label resolved with Reenviar still counts as touched")`
- `test("discarding lists the pending, the one stopped by an open cover, the uncertain and the left out orders")`
- `test("a late answer of a reading left behind, or of an earlier session, changes nothing")`

**Mobile, order labels: screens (`dispatch-print-provider.test.tsx`)**

- `test("prints on one tap and ends with the toast, without a sheet")`
- `test("a second tap while printing starts nothing")`
- `test("clears the selection when the first label is sent, once, also after the filters changed")`
- `test("keeps the selection when nothing was sent")`
- `test("opens by itself on the screen of origin, and shows the card on another screen or over an open sheet")`
- `test("Ver tanda opens what was waiting")`
- `test("a printer that cannot be read after some labels were sent does not say that nothing was printed")`
- `test("tapping a row of the summary ends the print and opens the order, which can be printed again")`
- `test("asks for the branch once and continues")`
- `test("a seller without a branch prints nothing and is told who can help")`
- `test("changing the branch in the setup dialog prints on that branch's printer")`
- `test("from a new sale the saved order is the screen of origin")`
- `test("Detener tanda opens the sheet from any tab and Continuar sends the rest")`
- `test("every new text exists in Spanish and Portuguese")`

**Mobile, product labels**

- `test("uses the store's printer when it can print product labels, without offering to change it")`
- `test("uses the phone's Brother when the store has another printer, none, or cannot be read")`
- `test("without a Brother on the phone and with the store unread, offers Reintentar and no chooser")`
- `test("a phone with another printer saved is treated as without one")`
- `test("a warehouse keeper never asks the server for the store's printer")`

**Web E2E:** none. The web has no change; the mobile journeys have no E2E.

**Where each product criterion is checked**

| Criteria | Task |
| --- | --- |
| 14 (confirmation), 15 (offer), 17 (saving), 19, 22 (Configuración), 36, 43 | T3; 19 also in T1 |
| 21, 22 (Productos), 23, 28, 41, 42 | T4 |
| 1 to 18 (what depends on a pending print), 20, 24, 29 to 35, 37 to 40 | T5; the sending side of 20 and 35 also in T2 |
| 27 | T1 for core, T2 for the send and T3 for the address typed |
| 26 | T3, T4 and T5, each with its texts |
| 25 | No change in what an installed app uses: review of T1 |

**Manual checks, pending devices.** On the Android emulator: position of both cards on the order list, the order detail with its fixed bar, a chat with the keyboard open and Productos. With a physical printer and an iPhone: permission and pairing on the first print, the time between closing the pairing connection and opening the one of the label, a second phone while the first holds the connection, and a Brother whose address changed.

## 15. Limits and checks during implementation

- **Left out:** the items of "Out of this version" of the product definition; a history or author of the stored printer; telling other phones about a change; keeping the store's printer on the phone for offline use.
- **Not proved:** some Bluetooth printers accept a connection without pairing. They never appear as paired, so the first print of each run of the app shows «Conectando con…» and makes one extra connection.
- **Check:** that `usePathname()` in the provider gives the path of the saved order after `router.replace`. If it is still the old one when the first attention appears, the origin already holds `/orders/<id>` and only the comparison has to wait for the navigation.
- **Check:** that `printing/composition.ts` importing `composition/branches.ts` creates no cycle (`no-circular` of dependency-cruiser). If it does, the wiring goes to `src/composition/label-printing.ts`.
- **First print on an unpaired printer:** the native module gives one code for any failed connection, so a printer that is off is told with the current pairing text, which also asks to check that it is on and near. From the first successful connection it is «No pudimos conectar con…». Telling them apart needs a native change and is left out.
- **Check:** `.dependency-cruiser-known-violations.json` names files that this work removes. New files import printing from `printing/ui-composition.ts`, so no entry is added.
- **Deferred with real risk:** the risk the product definition records about an address that belongs to another device on another network. The local address check does not close it.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1   T1 store printer on the server      ┐ in parallel, disjoint files
         T2 printing on a given printer      ┘
Wave 2   T3 setting up the store's printer
Wave 3   T4 product labels                   ┐ in parallel, disjoint files
         T5 order labels                     ┘
```

5 tasks in 3 waves, two workers at most at once. T5 is at the size limit and says what moves out if it grows. Expected lines, code and tests: T1 900, T2 700, T3 1,300, T4 600, T5 1,500. Why not fewer: T1 is another application; T2 and T3 are two flows and together go over the 1,500 lines, and T2 needs nothing of T1, so it does not lengthen the plan; T4 and T5 run in parallel in different features, and either of them with T3 goes over the limit. Why no contract task before T1: only T3 waits for it.

**Owners of what is shared**

| Files | Owner |
| --- | --- |
| `apps/core/src/**`, `apps/core/prisma/**`, `shared/**`, mobile `printing/domain/printer-address.ts` | T1 |
| `printing/application/**`, `printing/infrastructure/**`, `printing/composition.ts` | T2, then T3. In wave 3 only T4, to add `choose-product-printer.ts` and its export |
| `printing/presentation/**` | T3, then T4. T2 changes only two of its tests, before T3 starts; T5 does not touch it |
| `features/products/**`, `apps/core/tests/e2e/mobile-product-printing.spec.ts` | T2, then T4 |
| `features/orders/**` | T2, then T3 for one file, then T5 |
| `components/ui/modal.tsx`, `features/customers/**`, `app/_layout.tsx`, mobile `.dependency-cruiser-known-violations.json` | T5. An entry that T4 makes obsolete stays, which breaks no check, and the coordinator removes it after wave 3 |

If a task needs a change in the files of another of its wave, it asks the coordinator.

**PR #758.** T1 touches `app.ts` and `route-permissions.integration.test.ts`; T5 the import lines of `order-detail-screen.tsx` and `app/_layout.tsx`. They are one or two lines each, and whoever merges second resolves them.

### T1. The store's printer on the server

**Scope:** §5.1 to §5.3, §6 "Shared", §7, §8, the core part of §13; the address rule moved to `shared/` with the phone's parser delegating to it.
**Out of scope:** any other mobile file, web screens.
**Acceptance criteria:**
1. Rosa, a seller of Surco, saves an XP-420B at 192.168.1.50 without a branch name; Luis, also of Surco, reads the same printer.
2. Rosa asks for Miraflores, which is not hers, and for a branch of another company: both answers are the same `409` and nothing is written.
3. An administrator saves a printer with branches off; with the feature switched on it is the one of «Principal».
4. A printer at 8.8.8.8 is refused with `400` and the previous one stays.
5. Two phones save the first printer at once: both get `200` and one of the two is stored.
6. Rosa sends an address update for Miraflores: `409`, and the address there does not change. The store changed from a Brother to a TD402S; a late address update of the Brother answers `updated: false` and changes nothing.
7. The existing mobile and core tests pass without changing what an installed app calls.

**Tests:** "Shared", "Core unit" and "Core integration" of §14.
**Files:** creates `shared/{local-network-address,label-printer}.ts`, `shared/contracts/label-printer.ts`, `apps/core/src/features/label-printer/**` and the migration; modifies `apps/core/prisma/schema.prisma`, `apps/core/src/app.ts`, `apps/core/src/composition/route-permissions.integration.test.ts`, `apps/mobile/src/features/printing/domain/printer-address.ts`; patterns to follow: `apps/core/src/features/dispatch-sender/**` for the feature and `branchOf` in `cash-register/composition.ts` for the branch.
**Review:** own — migration with company isolation, permission by branch, and the contract between web and mobile.
**Depends on:** nothing.

### T2. Printing on a given printer

**Scope:** the print path of §5.5: `PrintTarget`, `withPrinter(target, run)`, `PrintOutcome` without `selection-required`, `PrinterSession.connect`, `ConnectError`, `canConnect` and `connect` in both adapters, the check of the address of a store target, and where a new address goes (`refreshStoreAddress` is a dependency; until T3 no store target exists and composition passes one that does nothing). Nothing changes for the person: both callers pass the phone's printer.
**Out of scope:** chooser, search, conversions to the store's value, any text or screen, calling `connect` from the batch.
**How the callers keep working until wave 3:**
- Order labels: `runDispatchBatch` receives `target: PrintTarget | null`; `null` ends in the current `selection-required` without reserving. The review passes the printer it already shows.
- Product labels: `createProductPrintingOperations` receives `phonePrinter`; without one it answers its own `selection-required` with its `retry`, as today.

**Acceptance criteria:**
1. The phone has a Brother saved and a print is given an XP-420B: the label goes to the XP-420B and the preference does not change.
2. A store target at 8.8.8.8, or a Brother found again at a non-local address: nothing is sent, `PRINTER_NOT_FOUND`, `not-sent`.
3. A Brother found at a new local address prints on it for the rest of the reservation; for a store target it is reported once and a failure to report stops nothing.
4. An unpaired TD402S on Android 12: `connect` asks the permission, announces the pairing and connects; the next print announces nothing.
5. Bluetooth off, permission denied and pairing rejected give three different codes and nothing is sent.
6. The review and the product labels print, and without a printer ask for one, as before.

**Tests:** of "printing operations and adapters" in §14, all but the conversions to the store's value, the iPhone and the search.
**Files:** modifies `features/printing/application/{contracts,printing-operations}.ts`, `features/printing/infrastructure/{brother-adapter.ts,tspl/tspl-adapter.ts,tspl/bluetooth-access.ts}`, `features/printing/composition.ts`, `features/orders/{composition-dispatch-printing.ts,application/dispatch-print-batch.ts,presentation/dispatch-print-review.tsx}`, `features/products/{composition.ts,application/product-printing.ts}`; `product-print-work.ts` only if the types of its result change. Tests: `printing-operations.test.ts`, `brother-adapter.test.ts`, `tspl-adapter.test.ts`, `dispatch-print-batch.test.ts`, `dispatch-print-review.test.tsx`, `dispatch-print-review-chooser.test.tsx`, `product-printing.test.ts`, `print-provider.test.tsx`, `printer-chooser.test.tsx` (the last two only their use of `withPrinter`) and `apps/core/tests/e2e/mobile-product-printing.spec.ts`. Pattern to follow: `printing-operations.ts` and its test.
**Review:** own — it decides to which device a label with the buyer's data goes and changes the reservation every print uses.
**Depends on:** nothing.

### T3. Setting up the store's printer

**Scope:** §5.4; the rest of §5.5 (`discoverPrinters`, `findPrinterAt`, `prepareChoice`, `usability`, `describeOnly`, `toLabelPrinter`, `fromLabelPrinter`); HTTP adapter and `store-printer.ts`, with the real `refreshStoreAddress`; store and phone modes of the chooser; `StorePrinterPicker`; printer screen and its row in Configuración; `PrintNoticeStack` with the product notice inside it; texts in both languages.
**Out of scope:** the batch and session of order labels, the product print sheet, the icon in Productos.
**Acceptance criteria:**
1. With branches on, Rosa opens the printer screen in Surco, chooses an XP-420B and reads «Impresora guardada para Surco.»; nothing is printed and the phone's saved Brother stays.
2. She changes the screen to Miraflores: she sees its printer, and «Nueva venta» still starts in Surco.
3. A seller with two branches and none remembered opens the screen: it asks «¿De qué sucursal es la impresora?» and remembers nothing.
4. The save fails: the message stays, and **Reintentar** saves the same printer without a new connection.
5. On an iPhone of a store with a Bluetooth TD402S, the screen names it and says it cannot be used; choosing another asks first, and **Conservar la actual** sends no `PUT`.
6. A store without a printer and a phone with a Brother saved: it is the first row, and **Usar en la tienda** saves it.
7. Without connection the screen says that the printer could not be read, never that there is none.
8. The review and the product labels keep choosing and printing on the phone's printer.

**Tests:** "branches", what T2 left of "printing operations and adapters", and "store printer and chooser" of §14, except the one of the icon.
**Files:** creates `features/branches/{domain/current-branch,application/read-current-branch}.ts`, `features/printing/{application/store-printer.ts,infrastructure/label-printer-api.ts}`, `features/printing/presentation/{store-printer-picker.tsx,store-printer-screen.tsx,print-notice-stack.tsx,use-store-printer.ts}`, `app/label-printer.tsx` and their tests; modifies `features/branches/presentation/{workplaces-store.ts,use-sale-branch.ts,place-sheet.tsx}`, `composition/branches.ts`, `features/printing/application/{contracts,discovery,printing-operations}.ts`, `features/printing/infrastructure/{brother-adapter.ts,tspl/tspl-adapter.ts}`, `features/printing/{composition,ui-composition}.ts`, `features/printing/presentation/{printer-chooser.tsx,printer-address-form.tsx,print-provider.tsx,printer-text.ts,translations.ts}`, `app/(tabs)/settings/index.tsx`, `features/orders/presentation/dispatch-print-review.tsx` with its two tests, only where the removed `chooser-session.ts` forces it, and the existing tests of the files above. Pattern to follow: `printer-chooser.tsx` and its test, and `branches/infrastructure/workplaces-api.ts` for the HTTP adapter.
**Review:** own — it consumes the contract between web and mobile and decides the printer of the whole store.
**Depends on:** T1 and T2.

### T4. Product labels with the store's printer

**Scope:** §5.8, product print sheet, notice of a failed product label, icon in Productos, texts in both languages.
**Out of scope:** order labels, printing operations.
**Acceptance criteria:**
1. The store has an XP-420B and Rosa's Android a Brother saved: her product label comes out on the Brother, and changing it in the sheet writes only her phone.
2. The store has the Brother: a phone that never chose a printer prints on it, and the sheet shows «Impresora de la tienda» without **Cambiar**.
3. The store's printer cannot be read: with a Brother saved it prints there; without one, the notice says so with **Reintentar** and no **Elegir impresora**.
4. With only an XP-420B turned on, the list says that no Brother was found and offers neither it nor an address.
5. A warehouse keeper on Android taps the icon and chooses their phone's printer, with no request to `/api/label-printer`; on iPhone there is no icon. A seller on either phone goes to the printer screen.

**Tests:** "product labels" and the one of the icon in §14.
**Files:** creates `features/printing/application/choose-product-printer.ts` and its test; modifies `features/printing/composition.ts` (its export), `features/products/{composition.ts,application/product-printing.ts,presentation/{product-print-sheet.tsx,product-print-work.ts,catalog-screen.tsx,translations.ts}}`, `features/printing/presentation/{print-provider.tsx,translations.ts}`; tests `product-printing.test.ts`, `print-provider.test.tsx`, the screen tests of `products` that replace `usePrint`, and `apps/core/tests/e2e/mobile-product-printing.spec.ts`; pattern to follow: the current `product-print-sheet.tsx` and `print-provider.test.tsx`.
**Review:** final. The outcomes of a send and the reservation are reviewed in T2.
**Depends on:** T3.
**Implementation notes:** the two readings of §5.8 (branches, then the store's printer) share one short time limit, some 3 seconds, and running out of it counts as unread. `api-client.ts` sets no limit, and today the label of a saved product makes no request before printing.

### T5. Order labels printed without a review

**Scope:** §5.6, §5.7, §6 "Session", batch sheet, setup dialog, card, final summary, selection, origin from the new sale, removal of the review and of its texts, texts in both languages.
**Out of scope:** chooser content, adapters, product labels, any change of layout in the order detail.
**Acceptance criteria:** the product criteria assigned to T5 in §14, with fake printers. Concrete ones:
1. Of 12 orders, #1003 has no phone and #1007 does not fit: 10 labels are sent on one tap and the summary shows both reasons.
2. The printer stops responding at label 5 of 12: the dialog opens; with a Brother chosen, 5 to 12 are sent and 1 to 4 are not.
3. The connection drops in label 2 of 3: the sheet opens with «Resultado incierto», no dialog, and nothing is sent until the seller decides.
4. The same failure while the person writes in a chat: nothing opens; the card says «La impresión necesita tu atención.» and **Ver tanda** opens it.
5. The printer is off and the dialog is closed before any label: no card remains and the 12 orders stay selected.
6. 13 orders with #1003 left out, stopped at 4 of 12 and discarded: the summary lists 8 «No enviado» and #1003, and no order is selected.
7. «Rótulo · Imprimir» in the new sale with no printer: the sale is saved, the order opens and the dialog opens over it.
8. Stopped at 4 of 12, the administrator moves Rosa to Miraflores and she taps **Continuar**: 5 to 12 print there, 1 to 4 are not sent and no order is read again. If she was left without a branch, she sees that text and **Descartar tanda** lists the 8.
9. Two quick taps on **Continuar** at 4 of 12: labels 5 to 12 are sent once each.
10. Label 5 stops by an open cover on the XP-420B and the store changes to a Brother: 5 is checked against the 62 × 100 mm roll before sending. If the batch is discarded instead, #5 is in the summary as «No enviado».

**Tests:** both "order labels" groups of §14.
**Files:** creates `features/orders/application/{dispatch-print-session,prepare-dispatch-print}.ts`, `features/orders/presentation/{dispatch-print-provider,dispatch-print-sheet,dispatch-print-card}.tsx`, `components/ui/modal.tsx` and their tests; removes `dispatch-print-review.tsx`, `dispatch-print-review.test.tsx` and `dispatch-print-review-chooser.test.tsx`; modifies:
- `features/orders/composition-dispatch-printing.ts`, `features/orders/application/{dispatch-print-batch,order-printing}.ts` and their tests; `null` as a target leaves `runDispatchBatch`;
- `features/orders/presentation/{order-history-screen,new-order-screen,order-detail-screen}.tsx`, `features/orders/presentation/translations.ts`, `app/_layout.tsx`;
- the import of `Modal` in `features/orders/presentation/{discount-sheet,order-delivery-parts,order-detail-dialogs,order-history-screen,order-payment-parts,order-review-modal,product-search-sheet}.tsx`, `features/orders/presentation/delivery-form/agency-list.tsx` and `features/customers/presentation/customer-sheet.tsx`;
- the replaced module in `new-order-screen.{test,integration}.tsx`, `order-history-screen.test.tsx`, `pending-sale-review.test.tsx` and `order-detail-{screen,addition,review,wallet}.test.tsx`;
- `apps/mobile/.dependency-cruiser-known-violations.json`.

Pattern to follow: `dispatch-print-review.tsx` for the sheet and `dispatch-print-batch.test.ts` for the session.
**If it goes over some 1,500 lines:** what moves out, to a T6 that follows T5 with `Review: final`, is not covering what the person is doing: `components/ui/modal.tsx` with its nine imports, `isAnotherSheetOpen()`, the origin of the print and criterion 4. Until T6 the sheet opens by itself wherever the person is. The session, resuming, the batch, the discard and the summary stay together in T5, because they decide what is sent again.
**Review:** own — it decides which labels are sent again, so a mistake duplicates a label or sends one nobody asked for.
**Depends on:** T3.

### Final verification

The manual checks of §14 on the Android emulator, `scripts/ci.sh`, and the promotion of both drafts to [dispatch-preparation.md](../dispatch-preparation.md), [products.md](../products.md), [branches.md](../branches.md) and [access.md](../access.md), done by the coordinator after wave 3, with the obsolete entries of `.dependency-cruiser-known-violations.json`. The checks with a physical printer and an iPhone stay pending and are named in the pull request.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| What a stopped batch says when **Continuar** cannot read the store's printer and some labels were already sent | Only «No pudimos leer los datos para imprimir.» | Design reviewer, confirmed by the coordinator | «No se imprimió nada.» would be false and invites repeating labels | Always the full text |
| What happens to the final summary when a row is tapped | The print ends and the order opens | Design reviewer, confirmed by the coordinator | Another print cannot start until the summary is closed, and the row exists to complete the order and print it | Keeping the card with **Ver tanda** |
| Which branch the printer screen shows to a seller with several and none remembered | It asks «¿De qué sucursal es la impresora?», without remembering the answer | Design reviewer, confirmed by the coordinator | Nobody is assumed to be in a branch, and a wrong guess changes another store's printer | Starting in the first of their branches |

**Decided without objections from the review gate**

- The printer of a store without branches is the main branch's row.
- The last save stays; there is no conflict warning between two phones.
- A Brother that changed address updates only the address, and never undoes a change of printer.
- The Brother is also held to local network addresses when it is the store's.
- The cards of a print go under the header of the screen, not at the bottom.
- After a change of paper, a label left out for space is checked again and printed if it now fits.
- The branch is decided before the orders are read, so a seller without a branch sees that text even if no order could be printed.
- The author of the last change is only in the logs.
- With Bluetooth switched off, the setup dialog opens with the current text of that case and **Reintentar**.
- A branch taken away in the middle of a batch does not end it: the branch is decided again and the rest goes on there.
