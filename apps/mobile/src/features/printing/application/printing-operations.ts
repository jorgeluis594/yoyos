import { err, ok } from "@shared/functional";
import type { LabelPrinter } from "@shared/label-printer";
import type { Result } from "@shared/result";
import { localAddressSchema, parseLocalPrinterAddress } from "@mobile/features/printing/domain/printer-address";
import { makeCopyCount } from "@mobile/features/printing/domain/printing";
import type { LabelPaper, LabelPurpose, PrinterConnection, PrinterDescription, PrinterSelection } from "@mobile/features/printing/domain/printing";
import type { ConnectError, FindPrinterError, PrintExecution, PrintFailure, PrintOutcome, PrinterDiscovery, PrintingDiagnostic, PrinterSession, PrintRequest, PrintTarget, PrinterAdapter, PrintingDependencies, PreferenceReadError, PrinterUsability, SelectPrinterError, SelectionResult } from "@mobile/features/printing/application/contracts";
import { mergeDiscoveries, type AdapterDiscovery } from "@mobile/features/printing/application/discovery";

const cancelled: PrintFailure = { code: "OPERATION_CANCELLED", message: "Printing session ended", outcome: "not-sent" };
const busyMessage = "Printer is busy with another print operation";
// A denied permission is the seller's answer, not a failure of the search.
const permissionProblems: readonly string[] = ["BLUETOOTH_PERMISSION_DENIED", "LOCATION_PERMISSION_DENIED", "PERMISSION_DENIED"];

const isPublic = (connection: PrinterConnection) =>
  connection.kind !== "bluetooth" && !localAddressSchema.safeParse(connection.address).success;

/** The single printer reservation; a print keeps in it the printer it started with. */
type Reservation = { printer: PrinterSelection | null };

export function createPrintingOperations({ adapters, describeOnly = [], preferences, temporaryDocuments, refreshStoreAddress, reportDiagnostic }: PrintingDependencies) {
  const known = [...adapters, ...describeOnly];
  if (new Set(known.map((adapter) => adapter.id)).size !== known.length) throw new Error("Duplicate printer adapter ID");
  let selection: PrinterSelection | null = null;
  let loaded = false;
  let revision = 0;
  let reservation: Reservation | null = null;
  let writeTail: Promise<void> = Promise.resolve();
  const writePreference = (value: PrinterSelection) => {
    const result = writeTail.then(() => preferences.write(value));
    writeTail = result.then(() => undefined, () => undefined);
    return result;
  };
  const adapterFor = (value: PrinterSelection): PrinterAdapter | undefined => adapters.find((adapter) => adapter.id === value.printer.adapterId);
  const describerFor = (value: PrinterSelection): PrinterAdapter | undefined => known.find((adapter) => adapter.id === value.printer.adapterId);
  const diagnostic = (entry: PrintingDiagnostic) => {
    try { reportDiagnostic(entry); } catch { /* Diagnostics cannot change a print outcome. */ }
  };
  // One reservation covers a whole operation; a second caller is refused, never queued.
  const reserve = async <T>(run: (held: Reservation) => Promise<T>): Promise<Readonly<{ busy: true }> | Readonly<{ busy: false; value: T }>> => {
    if (reservation) return { busy: true };
    const held: Reservation = { printer: null };
    reservation = held;
    try {
      return { busy: false, value: await run(held) };
    } finally {
      reservation = null;
    }
  };
  const stage = (execution: PrintExecution, value: "resolving" | "rendering" | "sending") => {
    try { execution.onStage(value); } catch { diagnostic({ event: "printing_observer_failed", code: "PROGRESS_OBSERVER_FAILED" }); }
  };

  const loadPhonePrinter = async (): Promise<Result<PrinterSelection | null, PreferenceReadError>> => {
    const startedAt = revision;
    const result = await preferences.read();
    if (result.success && revision === startedAt) {
      selection = result.data;
      loaded = true;
    }
    return result;
  };

  const describe = (value: PrinterSelection): PrinterDescription | null => describerFor(value)?.describe(value) ?? null;
  const paperFor = (value: PrinterSelection, purpose: LabelPurpose): LabelPaper | null => describerFor(value)?.paperFor(purpose) ?? null;
  const usability = (value: PrinterSelection): PrinterUsability => adapterFor(value)?.canConnect(value) ? "usable" : "not-on-this-phone";
  const toLabelPrinter = (value: PrinterSelection): LabelPrinter | null => describerFor(value)?.toLabelPrinter(value) ?? null;
  const fromLabelPrinter = (printer: LabelPrinter): PrinterSelection | null => known.find((adapter) => adapter.id === printer.adapter)?.fromLabelPrinter(printer) ?? null;
  /** The printer of this phone, as chosen in this run of the app or else as saved. */
  const phonePrinter = async (): Promise<Result<PrinterSelection | null, PreferenceReadError>> => {
    if (!loaded) {
      const stored = await loadPhonePrinter();
      if (!stored.success && !loaded) return stored;
    }
    return ok(selection);
  };
  /** Searches for the printers that have paper for the purpose; `known` is the current one of whoever chooses. */
  const discoverPrinters = async ({ purpose, known: current, onUpdate = () => undefined }: Readonly<{
    purpose: LabelPurpose; known: PrinterSelection | null; onUpdate?: (discovery: PrinterDiscovery) => void;
  }>): Promise<PrinterDiscovery> => {
    if (!adapters.length) return { printers: [], problems: [{ code: "PRINTING_UNAVAILABLE", message: "Printing is unavailable on this platform" }] };
    const searching = adapters.filter((adapter) => adapter.paperFor(purpose));
    const results: AdapterDiscovery[] = searching.map((adapter) => ({ adapter, discovery: { printers: [], problems: [] } }));
    const description = current && describe(current);
    const merged = () => mergeDiscoveries(results, current && description ? { selection: current, description } : null);
    const update = (index: number, discovery: PrinterDiscovery) => {
      results[index] = { adapter: searching[index], discovery };
      try { onUpdate(merged()); } catch { diagnostic({ event: "printing_observer_failed", code: "PROGRESS_OBSERVER_FAILED" }); }
    };
    await Promise.all(searching.map(async (adapter, index) => {
      try {
        update(index, await adapter.discover({ inUse: reservation?.printer ?? null, onUpdate: (partial) => update(index, partial) }));
      } catch {
        update(index, { printers: results[index].discovery.printers, problems: [{ code: "DISCOVERY_FAILED", message: "Could not search for printers" }] });
      }
    }));
    const discovery = merged();
    for (const problem of discovery.problems) {
      const { code } = problem;
      // The merge keeps the problem of one adapter: that same object tells which one failed.
      const source = results.find((result) => result.discovery.problems.includes(problem));
      if (source && !permissionProblems.includes(code)) diagnostic({ event: "printer_discovery_failed", code, adapterId: source.adapter.id });
    }
    return discovery;
  };

  const findPrinterAt = async ({ address, found, known: current }: Readonly<{
    address: string; found: readonly PrinterSelection[]; known: PrinterSelection | null;
  }>): Promise<Result<PrinterSelection, FindPrinterError>> => {
    const parsed = parseLocalPrinterAddress(address);
    if (!parsed.success) return parsed;
    const taken = [...found, ...(current ? [current] : [])].some((candidate) => {
      const connection = describe(candidate)?.connection;
      return connection?.kind === "wifi" && connection.address === parsed.data;
    });
    if (taken) return err({ code: "OTHER_PRINTER_ADDRESS", message: "The address belongs to another printer" });
    const locate = adapters.find((adapter) => adapter.locate)?.locate;
    if (!locate) return err({ code: "PRINTING_UNAVAILABLE", message: "No printer can be reached by address" });
    const located = await reserve(() => locate(parsed.data));
    return located.busy ? err({ code: "PRINTER_BUSY", message: busyMessage }) : located.value;
  };

  /** Checks a printer the seller chose, without saving it anywhere, and returns it with its model. */
  const prepareChoice = async (value: PrinterSelection, isCurrent: () => boolean): Promise<Result<PrinterSelection, SelectPrinterError>> => {
    const adapter = adapterFor(value);
    if (!adapter) return err({ code: "PRINTING_UNAVAILABLE", message: "Printer adapter is unavailable" });
    const validated = adapter.validateSelection(value);
    if (!validated.success) return validated;
    let prepared: Awaited<ReturnType<PrinterAdapter["prepare"]>>;
    if (adapter.reservesToPrepare) {
      const held = await reserve(() => adapter.prepare(value));
      if (held.busy) return err({ code: "PRINTER_BUSY", message: busyMessage });
      prepared = held.value;
    } else prepared = await adapter.prepare(value);
    if (!prepared.success) return prepared;
    if (!isCurrent()) return err({ code: "OPERATION_CANCELLED", message: "The choice was abandoned" });
    return prepared;
  };

  /** Makes the printer the one of this phone; it works for this run of the app even when it could not be saved. */
  const savePhonePrinter = async (chosen: PrinterSelection): Promise<SelectionResult> => {
    selection = chosen;
    loaded = true;
    revision++;
    const saved = await writePreference(chosen);
    return { selection: chosen, persistence: saved.success ? { status: "saved" } : { status: "session-only", error: saved.error } };
  };

  /** A new address found while printing is kept where the printer came from. */
  const keepAddress = async (target: PrintTarget, previous: PrinterSelection, found: PrinterSelection) => {
    if (target.source === "store") {
      void Promise.resolve().then(() => refreshStoreAddress({ branchId: target.branchId, selection: found })).catch(() => undefined);
      return;
    }
    // The refreshed address replaces the choice only if the seller has not chosen another printer meanwhile.
    if (selection?.printer.id !== previous.printer.id || selection.locator !== previous.locator) return;
    selection = found;
    revision++;
    const saved = await writePreference(found);
    if (!saved.success) diagnostic({ event: "printer_preference_write_failed", code: saved.error.code });
  };

  const connect = async (held: Reservation, onPairing: () => void): Promise<Result<void, ConnectError>> => {
    const adapter = held.printer && adapterFor(held.printer);
    // Without an adapter there is nothing to ask for: the label itself fails as unavailable.
    return held.printer && adapter ? adapter.connect(held.printer, onPairing) : ok(undefined);
  };

  const printDocument = async (held: Reservation, target: PrintTarget, request: PrintRequest, execution: PrintExecution): Promise<Result<PrintOutcome, PrintFailure>> => {
    if (!execution.isSessionCurrent()) return err(cancelled);
    if (!adapters.length) return err({ code: "PRINTING_UNAVAILABLE", message: "Printing is unavailable on this platform", outcome: "not-sent" });
    const copies = makeCopyCount(request.copies);
    if (!copies.success) return err({ ...copies.error, outcome: "not-sent" });
    const chosen = held.printer ?? target.selection;
    const adapter = adapterFor(chosen);
    if (!adapter) return err({ code: "PRINTING_UNAVAILABLE", message: "Printer adapter is unavailable", outcome: "not-sent" });
    if (copies.data > adapter.maxCopies) return err({ code: "INVALID_COPIES", message: `Printer supports at most ${adapter.maxCopies} copies`, outcome: "not-sent" });
    const paper = adapter.paperFor(request.purpose);
    if (!paper) return err({ code: "LABEL_NOT_SUPPORTED_BY_PRINTER", message: "The chosen printer cannot print this label", outcome: "not-sent" });
    const startedAt = Date.now();
    const sendFailed = (code: PrintFailure["code"], outcome: "not-sent" | "unknown") => diagnostic({
      event: "label_send_failed", code, outcome, adapterId: adapter.id, connectionKind: adapter.describe(chosen).connection.kind, durationMs: Date.now() - startedAt, source: target.source,
    });
    stage(execution, "resolving");
    const resolved = await adapter.resolve(chosen, request.purpose);
    if (!resolved.success) {
      sendFailed(resolved.error.code, "not-sent");
      return err({ ...resolved.error, outcome: "not-sent" });
    }
    const { profile } = resolved.data;
    if (![profile.widthPx, profile.heightPx].every((value) => Number.isSafeInteger(value) && value > 0) ||
      ![profile.dpiX, profile.dpiY].every((value) => Number.isFinite(value) && value > 0)) {
      return err({ code: "INVALID_NATIVE_RESPONSE", message: "Printer returned an invalid render profile", outcome: "not-sent" });
    }
    if (target.source === "store" && isPublic(adapter.describe(resolved.data.selection).connection)) {
      sendFailed("PRINTER_NOT_FOUND", "not-sent");
      return err({ code: "PRINTER_NOT_FOUND", message: "The printer is not in a local network", outcome: "not-sent" });
    }
    if (resolved.data.selection.locator !== chosen.locator) {
      held.printer = resolved.data.selection;
      await keepAddress(target, chosen, resolved.data.selection);
    }
    if (!execution.isSessionCurrent()) return err(cancelled);
    stage(execution, "rendering");
    const rendered = await request.render(profile, paper.format);
    if (!rendered.success) return err({ ...rendered.error, outcome: "not-sent" });
    const document = rendered.data;
    try {
      if (!document.uri.startsWith("file://") || document.widthPx !== profile.widthPx || document.heightPx !== profile.heightPx) {
        return err({ code: "RENDER_FAILED", message: "Renderer returned an invalid document", outcome: "not-sent" });
      }
      if (!execution.isSessionCurrent()) return err(cancelled);
      stage(execution, "sending");
      const sent = await adapter.send({ printer: resolved.data, purpose: request.purpose, document, copies: copies.data });
      if (sent.success) return ok({ status: "completed", printer: resolved.data.selection.printer, receipt: sent.data });
      sendFailed(sent.error.code, sent.error.outcome);
      return sent;
    } finally {
      try {
        const removed = await temporaryDocuments.remove(document);
        if (!removed.success) diagnostic({ event: "print_document_cleanup_failed", code: removed.error.code });
      } catch {
        diagnostic({ event: "print_document_cleanup_failed", code: "CLEANUP_FAILED" });
      }
    }
  };

  const withPrinter = async <T>(target: PrintTarget, run: (session: PrinterSession) => Promise<T>): Promise<Result<T, PrintFailure>> => {
    const held = await reserve((current) => {
      current.printer = target.selection;
      return run({
        connect: (onPairing) => connect(current, onPairing),
        printDocument: (request, execution) => printDocument(current, target, request, execution),
      });
    });
    return held.busy ? err({ code: "PRINTER_BUSY", message: busyMessage, outcome: "not-sent" }) : ok(held.value);
  };

  return {
    loadPhonePrinter, phonePrinter, savePhonePrinter, discoverPrinters, findPrinterAt, prepareChoice, withPrinter,
    describe, paperFor, usability, toLabelPrinter, fromLabelPrinter,
  };
}
