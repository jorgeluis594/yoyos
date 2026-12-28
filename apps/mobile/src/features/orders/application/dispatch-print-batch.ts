import type { Result } from "@shared/result";
import { makeCopyCount } from "@mobile/features/printing/domain/printing";
import type { PrintReceipt } from "@mobile/features/printing/domain/printing";
import type { PrintExecution, PrintFailure, PrinterSession, PrintTarget, RenderDocument, SendError } from "@mobile/features/printing/application/contracts";
import type { DispatchLabel } from "@shared/dispatch-label/types";

type NotSent = PrintFailure & Readonly<{ outcome: "not-sent" }>;
type Unknown = SendError & Readonly<{ outcome: "unknown" }>;

export type DispatchPrintState =
  | Readonly<{ status: "pending" }>
  | Readonly<{ status: "sending" }>
  | Readonly<{ status: "confirmed"; receipt: PrintReceipt }>
  | Readonly<{ status: "not-sent"; error: NotSent }>
  | Readonly<{ status: "unknown"; error: Unknown }>
  | Readonly<{ status: "confirmed-by-user" }>
  /** Too much for the paper of the printer; another printer checks it again. */
  | Readonly<{ status: "does-not-fit" }>;

/** The prepared label is kept so a retry never rebuilds it from the order. */
export type DispatchPrintEntry = Readonly<{ orderId: string; label: DispatchLabel; state: DispatchPrintState }>;

export type PrinterReservation = <T>(target: PrintTarget, run: (session: PrinterSession) => Promise<T>) => Promise<Result<T, PrintFailure>>;
export type RenderDispatchLabel = (label: DispatchLabel, ...args: Parameters<RenderDocument>) => ReturnType<RenderDocument>;

/** Why the setup dialog opens. */
export type SetupReason = "no-printer" | "not-on-this-phone" | "not-responding" | "permission" | "bluetooth-off" | "pairing";

export type DispatchBatchEnd =
  | Readonly<{ kind: "completed" | "stopped" | "needs-decision" }>
  /** Nothing of the label left because the printer was not reached. */
  | Readonly<{ kind: "not-detected"; reason: SetupReason; error: NotSent }>
  | Readonly<{ kind: "failed"; error: NotSent }>;

const notDetected: Partial<Record<string, SetupReason>> = {
  BLUETOOTH_PERMISSION_DENIED: "permission", PERMISSION_DENIED: "permission",
  BLUETOOTH_OFF: "bluetooth-off",
  BLUETOOTH_PAIRING_FAILED: "pairing",
  PRINTER_NOT_RESPONDING: "not-responding", BLUETOOTH_CONNECTION_FAILED: "not-responding", CONNECTION_FAILED: "not-responding",
  PRINTER_NOT_FOUND: "not-responding", PRINTER_IDENTITY_MISMATCH: "not-responding",
};
const endOfNotSent = (error: NotSent): DispatchBatchEnd => {
  const reason = notDetected[error.code];
  return reason ? { kind: "not-detected", reason, error } : { kind: "failed", error };
};
const one = makeCopyCount(1);

/**
 * Connects once and sends the pending entries one at a time inside a single printer reservation. A failure stops
 * the batch; an uncertain entry keeps the batch from starting until the user decides.
 */
export async function runDispatchBatch(input: Readonly<{
  entries: readonly DispatchPrintEntry[];
  target: PrintTarget;
  reserve: PrinterReservation;
  render: RenderDispatchLabel;
  execution: PrintExecution;
  shouldStop: () => boolean;
  onChange: (entries: readonly DispatchPrintEntry[]) => void;
  onPairing: () => void;
}>): Promise<Readonly<{ entries: readonly DispatchPrintEntry[]; end: DispatchBatchEnd }>> {
  if (!one.success) throw new Error("Invalid copy count");
  const copies = one.data;
  let entries = [...input.entries];
  if (entries.some((entry) => entry.state.status === "unknown")) return { entries, end: { kind: "needs-decision" } };
  const set = (index: number, state: DispatchPrintState) => {
    entries = entries.map((entry, i) => (i === index ? { ...entry, state } : entry));
    input.onChange(entries);
  };
  // An observer that throws cannot break a print.
  const onPairing = () => { try { input.onPairing(); } catch { /* The print goes on. */ } };
  const reserved = await input.reserve(input.target, async (session): Promise<DispatchBatchEnd> => {
    let connected: Awaited<ReturnType<PrinterSession["connect"]>>;
    try {
      connected = await session.connect(onPairing);
    } catch {
      return { kind: "failed", error: { code: "COMMUNICATION_FAILED", message: "Printing failed unexpectedly", outcome: "not-sent" } };
    }
    if (!connected.success) return endOfNotSent({ ...connected.error, outcome: "not-sent" } as NotSent);
    for (let index = 0; index < entries.length; index++) {
      if (entries[index].state.status !== "pending") continue;
      if (input.shouldStop()) return { kind: "stopped" };
      set(index, { status: "sending" });
      const { label } = entries[index];
      let sent: Awaited<ReturnType<PrinterSession["printDocument"]>>;
      try {
        sent = await session.printDocument({ purpose: "dispatch", copies, render: (profile, format) => input.render(label, profile, format) }, input.execution);
      } catch {
        set(index, { status: "unknown", error: { code: "COMMUNICATION_FAILED", message: "Printing failed unexpectedly", outcome: "unknown" } });
        return { kind: "needs-decision" };
      }
      if (!sent.success) {
        if (sent.error.outcome === "unknown") {
          set(index, { status: "unknown", error: sent.error as Unknown });
          return { kind: "needs-decision" };
        }
        const end = endOfNotSent(sent.error as NotSent);
        set(index, end.kind === "not-detected" ? { status: "pending" } : { status: "not-sent", error: sent.error as NotSent });
        return end;
      }
      set(index, { status: "confirmed", receipt: sent.data.receipt });
    }
    return { kind: "completed" };
  });
  return { entries, end: reserved.success ? reserved.data : { kind: "failed", error: reserved.error as NotSent } };
}
