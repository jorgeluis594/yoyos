import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CurrentBranchAccess, PlacesUnreadable } from "@mobile/features/branches/application/read-current-branch";
import type { CurrentBranch } from "@mobile/features/branches/domain/current-branch";
import type { CodedError, PreferenceReadError, PrinterUsability, PrintTarget } from "@mobile/features/printing/application/contracts";
import type { StorePrinterReadError, StorePrinterState } from "@mobile/features/printing/application/store-printer";
import type { LabelPaper, LabelPurpose, PrinterSelection } from "@mobile/features/printing/domain/printing";

/** Who prints: what decides whether the store's printer is theirs to use. */
export type ProductPrinterAccess = Readonly<{ account: string | null; dispatches: boolean; everyBranch: boolean }>;
export type ProductPrinterError = CodedError<"STORE_PRINTER_UNREADABLE"> | PreferenceReadError;
/** Null when neither the store nor the phone has a printer for product labels. */
export type ProductPrinterChoice = Result<PrintTarget | null, ProductPrinterError>;
type Dependencies = Readonly<{
  readCurrentBranch: (access: CurrentBranchAccess) => Promise<Result<CurrentBranch, PlacesUnreadable>>;
  readStorePrinter: (branchId: string | null) => Promise<Result<StorePrinterState, StorePrinterReadError>>;
  phonePrinter: () => Promise<Result<PrinterSelection | null, PreferenceReadError>>;
  usability: (selection: PrinterSelection) => PrinterUsability;
  paperFor: (selection: PrinterSelection, purpose: LabelPurpose) => LabelPaper | null;
  /** Shared by both readings of the server; running out of it counts as unread. */
  limitMs?: number;
}>;
type StoreReading =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "unread" }>
  | Readonly<{ kind: "printer"; branchId: string | null; selection: PrinterSelection }>;

export function createChooseProductPrinter({ readCurrentBranch, readStorePrinter, phonePrinter, usability, paperFor, limitMs = 3000 }: Dependencies) {
  const readStore = async (account: string, everyBranch: boolean): Promise<StoreReading> => {
    const current = await readCurrentBranch({ account, everyBranch });
    if (!current.success) return { kind: "unread" };
    const where = current.data;
    if (where.kind === "ask" || where.kind === "none") return { kind: "none" };
    const branchId = where.kind === "at" ? where.branch.id : null;
    const read = await readStorePrinter(branchId);
    if (!read.success) return { kind: "unread" };
    return read.data.printer ? { kind: "printer", branchId, selection: read.data.printer } : { kind: "none" };
  };
  const readStoreInTime = async (account: string, everyBranch: boolean): Promise<StoreReading> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<StoreReading>((resolve) => { timer = setTimeout(() => resolve({ kind: "unread" }), limitMs); });
    try {
      return await Promise.race([readStore(account, everyBranch).catch((): StoreReading => ({ kind: "unread" })), expired]);
    } finally {
      clearTimeout(timer);
    }
  };

  /** The store's printer when it can print product labels from here, and the phone's own otherwise. */
  return async ({ account, dispatches, everyBranch }: ProductPrinterAccess): Promise<ProductPrinterChoice> => {
    const store: StoreReading = dispatches && account ? await readStoreInTime(account, everyBranch) : { kind: "none" };
    if (store.kind === "printer" && usability(store.selection) === "usable" && paperFor(store.selection, "product")) {
      return ok({ source: "store", branchId: store.branchId, selection: store.selection });
    }
    const saved = await phonePrinter();
    if (!saved.success) return saved;
    if (saved.data && paperFor(saved.data, "product")) return ok({ source: "phone", selection: saved.data });
    return store.kind === "unread" ? err({ code: "STORE_PRINTER_UNREADABLE", message: "Could not read the store's printer" }) : ok(null);
  };
}
