import type { LabelPrinter, PrinterIdentity } from "@shared/label-printer";
import { err, ok } from "@shared/functional";
import { parseLocalNetworkAddress, type LocalNetworkAddress } from "@shared/local-network-address";
import type { Result } from "@shared/result";
import type { CodedError, PrintingDiagnostic } from "@mobile/features/printing/application/contracts";
import type { PrinterSelection } from "@mobile/features/printing/domain/printing";

export type StoreBranch = Readonly<{ id: string; name: string }>;
/** `branch` is null with branches off; `printer` is null when the store never set one up. */
export type StorePrinterState = Readonly<{ branch: StoreBranch | null; printer: PrinterSelection | null }>;
export type StorePrinterReadError = CodedError<"STORE_PRINTER_UNREADABLE" | "BRANCH_NOT_ALLOWED">;
export type StorePrinterSaveError = CodedError<"STORE_PRINTER_NOT_SAVED" | "BRANCH_NOT_ALLOWED">;

export type StorePrinterApiError = Readonly<{ code: string; message: string }>;
export type StoredLabelPrinter = Readonly<{ branch: StoreBranch | null; printer: LabelPrinter | null }>;
export type StorePrinterApi = Readonly<{
  read: (branchId: string | null) => Promise<Result<StoredLabelPrinter, StorePrinterApiError>>;
  save: (branchId: string | null, printer: LabelPrinter) => Promise<Result<StoredLabelPrinter, StorePrinterApiError>>;
  updateAddress: (input: Readonly<{ branchId: string | null; identity: PrinterIdentity; address: LocalNetworkAddress }>) => Promise<Result<boolean, StorePrinterApiError>>;
}>;
type Dependencies = Readonly<{
  api: StorePrinterApi;
  toLabelPrinter: (selection: PrinterSelection) => LabelPrinter | null;
  fromLabelPrinter: (printer: LabelPrinter) => PrinterSelection | null;
  reportDiagnostic: (diagnostic: PrintingDiagnostic) => void;
}>;

export function createStorePrinter({ api, toLabelPrinter, fromLabelPrinter, reportDiagnostic }: Dependencies) {
  const report = (operation: "read" | "save" | "refresh_address", code: string) => {
    try { reportDiagnostic({ event: "store_printer_request_failed", operation, code }); } catch { /* Diagnostics change nothing. */ }
  };
  /** A printer this app does not know is unreadable, never a store without a printer. */
  const stateOf = ({ branch, printer }: StoredLabelPrinter): StorePrinterState | null => {
    if (!printer) return { branch, printer: null };
    const selection = fromLabelPrinter(printer);
    return selection ? { branch, printer: selection } : null;
  };

  const read = async (branchId: string | null): Promise<Result<StorePrinterState, StorePrinterReadError>> => {
    const answered = await api.read(branchId);
    const state = answered.success ? stateOf(answered.data) : null;
    if (state) return ok(state);
    const code = answered.success ? "UNKNOWN_PRINTER" : answered.error.code;
    report("read", code);
    return err({ code: code === "BRANCH_NOT_ALLOWED" ? code : "STORE_PRINTER_UNREADABLE", message: "Could not read the store's printer" });
  };

  /** Only a printer in a local network is saved; repeating a save stores the same value. */
  const save = async (branchId: string | null, selection: PrinterSelection): Promise<Result<StorePrinterState, StorePrinterSaveError>> => {
    const printer = toLabelPrinter(selection);
    const answered = printer ? await api.save(branchId, printer) : err({ code: "INVALID_LABEL_PRINTER", message: "Not a printer a store can keep" });
    const state = answered.success ? stateOf(answered.data) : null;
    if (state) return ok(state);
    const code = answered.success ? "UNKNOWN_PRINTER" : answered.error.code;
    report("save", code);
    return err({ code: code === "BRANCH_NOT_ALLOWED" ? code : "STORE_PRINTER_NOT_SAVED", message: "Could not save the store's printer" });
  };

  /** Tells the store where its Brother is now. Only a printer known by identity has an address to follow. */
  const refreshAddress = async ({ branchId, selection }: Readonly<{ branchId: string | null; selection: PrinterSelection }>): Promise<void> => {
    const connection = toLabelPrinter(selection)?.connection;
    if (connection?.kind !== "wifi") return;
    const address = parseLocalNetworkAddress(connection.address);
    if (!address.success) return;
    const answered = await api.updateAddress({ branchId, identity: connection.identity, address: address.data });
    if (!answered.success) report("refresh_address", answered.error.code);
  };

  return { read, save, refreshAddress };
}
