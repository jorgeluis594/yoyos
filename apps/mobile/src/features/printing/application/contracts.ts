import type { Result } from "@shared/result";
import type { LocalPrinterAddress } from "@mobile/features/printing/domain/printer-address";
import type { AdapterId, CopyCount, LabelFormat, LabelPaper, LabelPurpose, Printer, PrinterConnection, PrinterDescription, PrinterSelection, RenderedDocument, RenderProfile, ResolvedPrinter, PrintReceipt } from "@mobile/features/printing/domain/printing";

export type CodedError<C extends string> = Readonly<{ code: C; message: string }>;
export type PreferenceReadError = CodedError<"PREFERENCE_READ_FAILED" | "INVALID_PREFERENCE">;
export type PreferenceWriteError = CodedError<"PREFERENCE_WRITE_FAILED">;
export type DiscoveryProblem = CodedError<
  | "BLUETOOTH_PERMISSION_DENIED" | "LOCATION_PERMISSION_DENIED" | "BLUETOOTH_OFF"
  | "PERMISSION_DENIED" | "NO_LOCAL_NETWORK" | "IDENTITY_NOT_REPORTED" | "DISCOVERY_FAILED" | "PRINTING_UNAVAILABLE">;
/** A search can find printers and fail in one source at the same time, so problems are data. */
export type PrinterDiscovery = Readonly<{ printers: readonly PrinterSelection[]; problems: readonly DiscoveryProblem[] }>;
export type ResolveError = CodedError<"PRINTING_UNAVAILABLE" | "PERMISSION_DENIED" | "PRINTER_NOT_FOUND" | "PRINTER_IDENTITY_MISMATCH" | "CONNECTION_FAILED" | "UNSUPPORTED_FORMAT" | "INVALID_NATIVE_RESPONSE">;
export type LocateError = CodedError<"PRINTER_NOT_RESPONDING">;
export type PrepareError = CodedError<"BLUETOOTH_CONNECTION_FAILED" | "BLUETOOTH_PERMISSION_DENIED" | "PRINTING_UNAVAILABLE">;
export type FindPrinterError = CodedError<"INVALID_ADDRESS" | "NOT_LOCAL_ADDRESS" | "OTHER_PRINTER_ADDRESS" | "PRINTER_NOT_RESPONDING" | "PRINTER_BUSY" | "PRINTING_UNAVAILABLE">;
export type SelectPrinterError = ResolveError | PrepareError | CodedError<"PRINTER_BUSY" | "OPERATION_CANCELLED">;
export type RenderError = CodedError<"LABEL_CONTENT_OVERFLOW" | "RENDER_FAILED" | "UNSUPPORTED_FORMAT">;
export type SendError = CodedError<
  | "INVALID_COPIES" | "PAPER_EMPTY" | "PAPER_MISMATCH" | "COVER_OPEN" | "PRINTER_REJECTED" | "DEVICE_ERROR" | "CONNECTION_FAILED" | "COMMUNICATION_FAILED" | "INVALID_NATIVE_RESPONSE"
  | "PRINTER_NOT_RESPONDING" | "BLUETOOTH_CONNECTION_FAILED" | "BLUETOOTH_PERMISSION_DENIED" | "CONNECTION_LOST" | "DELIVERY_UNCONFIRMED" | "LABEL_IMAGE_UNREADABLE"
> & Readonly<{ outcome: "not-sent" | "unknown" }>;
export type PrintFailure = (PreferenceReadError | ResolveError | RenderError | CodedError<"INVALID_COPIES" | "OPERATION_CANCELLED" | "PRINTER_BUSY" | "LABEL_NOT_SUPPORTED_BY_PRINTER">) & Readonly<{ outcome: "not-sent" }> | SendError;
export type PrinterPreferenceStore = Readonly<{
  read: () => Promise<Result<PrinterSelection | null, PreferenceReadError>>;
  write: (selection: PrinterSelection) => Promise<Result<void, PreferenceWriteError>>;
}>;
export type PrinterAdapter = Readonly<{
  id: AdapterId;
  maxCopies: number;
  /** True when `prepare` talks to the printer: `selectPrinter` then takes the reservation around it. */
  reservesToPrepare: boolean;
  validateSelection: (selection: PrinterSelection) => Result<void, ResolveError>;
  describe: (selection: PrinterSelection) => PrinterDescription;
  /** Null when this kind of printer cannot print the purpose. Returns the same object on every call. */
  paperFor: (purpose: LabelPurpose) => LabelPaper | null;
  /**
   * Searches without sending anything to any device. Each `onUpdate` carries everything this adapter found so far
   * and replaces its previous one; the resolved value is the final one. `inUse` is the printer of the print in
   * progress, of any adapter: the search must not connect to it.
   */
  discover: (input: Readonly<{ inUse: PrinterSelection | null; onUpdate: (discovery: PrinterDiscovery) => void }>) => Promise<PrinterDiscovery>;
  /** Only for adapters that reach a printer by a typed address. */
  locate?: (address: LocalPrinterAddress) => Promise<Result<PrinterSelection, LocateError>>;
  /** Checks a printer the seller chose and returns it, with its model when the printer reports it. */
  prepare: (selection: PrinterSelection) => Promise<Result<PrinterSelection, PrepareError>>;
  resolve: (selection: PrinterSelection, purpose: LabelPurpose) => Promise<Result<ResolvedPrinter, ResolveError>>;
  send: (input: Readonly<{ printer: ResolvedPrinter; purpose: LabelPurpose; document: RenderedDocument; copies: CopyCount }>) => Promise<Result<PrintReceipt, SendError>>;
}>;
export type TemporaryDocuments = Readonly<{
  remove: (document: RenderedDocument) => Promise<Result<void, CodedError<"CLEANUP_FAILED">>>;
}>;
export type PrintStage = "resolving" | "rendering" | "sending";
export type PrintExecution = Readonly<{ isSessionCurrent: () => boolean; onStage: (stage: PrintStage) => void }>;
export type RenderDocument = (profile: RenderProfile, format: LabelFormat) => Promise<Result<RenderedDocument, RenderError>>;
export type PrintRequest = Readonly<{ purpose: LabelPurpose; copies: CopyCount; render: RenderDocument }>;
export type PrinterSession = Readonly<{ printDocument: (request: PrintRequest, execution: PrintExecution) => Promise<Result<PrintOutcome, PrintFailure>> }>;
export type PrintOutcome = Readonly<{ status: "selection-required" }> | Readonly<{ status: "completed"; printer: Printer; receipt: PrintReceipt }>;
export type SelectionResult = Readonly<{ selection: PrinterSelection; persistence: Readonly<{ status: "saved" }> | Readonly<{ status: "session-only"; error: PreferenceWriteError }> }>;
/** What may be logged: never label content, image path, order, buyer, printer address or native exception text. */
export type PrintingDiagnostic =
  | Readonly<{ event: "printer_discovery_failed"; code: DiscoveryProblem["code"]; adapterId: AdapterId }>
  | Readonly<{ event: "label_send_failed"; code: PrintFailure["code"]; outcome: "not-sent" | "unknown"; adapterId: AdapterId; connectionKind: PrinterConnection["kind"]; durationMs: number }>
  | Readonly<{ event: "print_document_cleanup_failed" | "printer_preference_write_failed" | "printing_observer_failed"; code: string }>;
export type PrintingDependencies = Readonly<{
  adapters: readonly PrinterAdapter[];
  preferences: PrinterPreferenceStore;
  temporaryDocuments: TemporaryDocuments;
  reportDiagnostic: (diagnostic: PrintingDiagnostic) => void;
}>;
