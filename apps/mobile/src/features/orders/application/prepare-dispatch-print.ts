import { ok } from "@shared/functional";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DispatchLabel, DispatchLabelSender } from "@shared/dispatch-label/types";
import type { AppError, Result } from "@shared/result";
import type { CurrentBranchAccess } from "@mobile/features/branches/application/read-current-branch";
import type { BranchOption, CurrentBranch } from "@mobile/features/branches/domain/current-branch";
import type { PrinterUsability } from "@mobile/features/printing/application/contracts";
import type { StorePrinterReadError, StorePrinterState } from "@mobile/features/printing/application/store-printer";
import type { LabelPaper, PrinterSelection } from "@mobile/features/printing/domain/printing";
import { applyPaper, finished, type DispatchPrintBatch, type DispatchPrintPlace, type DispatchPrintSession } from "@mobile/features/orders/application/dispatch-print-session";
import { prepareDispatchLabels } from "@mobile/features/orders/application/order-printing";

export type DispatchPrintDependencies = Readonly<{
  readCurrentBranch: (access: CurrentBranchAccess) => Promise<Result<CurrentBranch, AppError>>;
  forgetBranch: (account: string) => Promise<void>;
  readStorePrinter: (branchId: string | null) => Promise<Result<StorePrinterState, StorePrinterReadError>>;
  /** Fresh read of the configured sender on every call; a failure is never replaced by the company name. */
  readSender: () => Promise<Result<DispatchLabelSender, AppError>>;
  readOrder: (orderId: string) => Promise<Result<OrderAggregateResponse, AppError>>;
  usability: (printer: PrinterSelection) => PrinterUsability;
  paperFor: (printer: PrinterSelection) => LabelPaper | null;
  createFit: (paper: LabelPaper) => Promise<(label: DispatchLabel) => boolean>;
}>;
type StorePrinterRead = Result<StorePrinterState, StorePrinterReadError>;
type Place = Readonly<{ place: DispatchPrintPlace }> | Readonly<{ state: DispatchPrintSession }>;

/** Where the person is, or the state that says why nothing can be read yet. */
async function placeOf(
  named: DispatchPrintPlace | null, batch: DispatchPrintBatch | null, access: CurrentBranchAccess, deps: DispatchPrintDependencies,
): Promise<Place> {
  if (named) return { place: named };
  const read = await deps.readCurrentBranch(access);
  if (!read.success) return { state: { kind: "read-failed", place: null, batch } };
  const where = read.data;
  if (where.kind === "none") return { state: { kind: "no-branch", batch } };
  if (where.kind === "ask") return { state: { kind: "asking-branch", options: where.options, batch } };
  const at: Readonly<{ branch: BranchOption | null; options: readonly BranchOption[] }> =
    where.kind === "off" ? { branch: null, options: [] } : { branch: where.branch, options: where.options };
  return { place: at };
}

/**
 * Common end of both: decides what the printer of the place lets the batch do. `retried` says that a refused branch
 * was already decided again, which happens once per tap.
 */
export async function startOnPrinter(
  batch: DispatchPrintBatch, place: DispatchPrintPlace, printer: StorePrinterRead,
  access: CurrentBranchAccess, deps: DispatchPrintDependencies, retried = false,
): Promise<DispatchPrintSession> {
  const readFailed: DispatchPrintSession = { kind: "read-failed", place, batch };
  if (!printer.success) {
    if (printer.error.code !== "BRANCH_NOT_ALLOWED" || retried) return readFailed;
    await deps.forgetBranch(access.account);
    return resume(batch, null, access, deps, true);
  }
  const selection = printer.data.printer;
  if (!selection) return { kind: "setup", reason: "no-printer", place, printer: null, batch };
  if (deps.usability(selection) !== "usable") return { kind: "setup", reason: "not-on-this-phone", place, printer: selection, batch };
  const paper = deps.paperFor(selection);
  if (!paper) return readFailed;
  const checked = applyPaper(batch, await deps.createFit(paper));
  return checked.entries.some((entry) => entry.state.status === "pending")
    ? { kind: "running", place, printer: selection, batch: checked, pairing: false, stopping: false }
    : finished(checked);
}

async function resume(
  batch: DispatchPrintBatch, named: DispatchPrintPlace | null, access: CurrentBranchAccess, deps: DispatchPrintDependencies, retried: boolean,
): Promise<DispatchPrintSession> {
  const where = await placeOf(named, batch, access, deps);
  if ("state" in where) return where.state;
  const printer = await deps.readStorePrinter(where.place.branch?.id ?? null);
  return startOnPrinter(batch, where.place, printer, access, deps, retried);
}

/** For Continuar, Reintentar and a branch answered or changed: the orders and the sender are not read again. */
export const resumeDispatchPrint = (
  batch: DispatchPrintBatch, place: DispatchPrintPlace | null, access: CurrentBranchAccess, deps: DispatchPrintDependencies,
): Promise<DispatchPrintSession> => resume(batch, place, access, deps, false);

/** A print without a batch yet: reads the place, the printer, the sender and the orders, and builds the batch. */
export async function prepareDispatchPrint(
  orderIds: readonly string[], named: DispatchPrintPlace | null, access: CurrentBranchAccess, deps: DispatchPrintDependencies,
): Promise<DispatchPrintSession> {
  const where = await placeOf(named, null, access, deps);
  if ("state" in where) return where.state;
  const { place } = where;
  const readLabels = async () => {
    const sender = await deps.readSender();
    if (!sender.success) return sender;
    return ok(await prepareDispatchLabels(orderIds, { sender: sender.data, readOrder: deps.readOrder }));
  };
  const [printer, labels] = await Promise.all([deps.readStorePrinter(place.branch?.id ?? null), readLabels()]);
  if (!labels.success) return { kind: "read-failed", place, batch: null };
  const batch: DispatchPrintBatch = {
    entries: labels.data.flatMap((result) => result.status === "ready" ? [{ orderId: result.orderId, label: result.label, state: { status: "pending" as const } }] : []),
    left: labels.data.flatMap((result) => result.status === "ready" ? []
      : [{ orderId: result.orderId, reason: result.status === "read-error" ? "unreadable" as const : result.exclusion }]),
    touched: false,
  };
  // With nothing to print no printer is asked for.
  if (!batch.entries.length) return { kind: "summary", batch };
  return startOnPrinter(batch, place, printer, access, deps);
}
