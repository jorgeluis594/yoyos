import type { DispatchLabel, DispatchLabelExclusion } from "@shared/dispatch-label/types";
import type { BranchOption } from "@mobile/features/branches/domain/current-branch";
import type { PrintFailure } from "@mobile/features/printing/application/contracts";
import type { PrinterSelection } from "@mobile/features/printing/domain/printing";
import type { DispatchBatchEnd, DispatchPrintEntry, SetupReason } from "@mobile/features/orders/application/dispatch-print-batch";

export type DispatchPrintPlace = Readonly<{ branch: BranchOption | null; options: readonly BranchOption[] }>;
export type DispatchPrintLeft = Readonly<{ orderId: string; reason: DispatchLabelExclusion | "unreadable" }>;
export type DispatchPrintBatch = Readonly<{
  /** The orders that have a label. */
  entries: readonly DispatchPrintEntry[];
  left: readonly DispatchPrintLeft[];
  /** A label was sent or left uncertain at some moment, even if it was resolved with Reenviar. */
  touched: boolean;
}>;
type StopCause = Readonly<{ kind: "requested" | "setup-closed" | "decision" }> | Readonly<{ kind: "failure"; error: PrintFailure }>;

export type DispatchPrintSession =
  /** `completed` is the batch that just ended with nothing left out, to say so once. */
  | Readonly<{ kind: "idle"; completed?: DispatchPrintBatch }>
  /** Reading the branch, the printer or the orders. Nothing can be on its way to a printer. */
  | Readonly<{ kind: "reading"; place: DispatchPrintPlace | null; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "asking-branch"; options: readonly BranchOption[]; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "no-branch"; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "read-failed"; place: DispatchPrintPlace | null; batch: DispatchPrintBatch | null }>
  | Readonly<{ kind: "setup"; reason: SetupReason; place: DispatchPrintPlace; printer: PrinterSelection | null; batch: DispatchPrintBatch; error?: PrintFailure }>
  | Readonly<{ kind: "running"; place: DispatchPrintPlace; printer: PrinterSelection; batch: DispatchPrintBatch; pairing: boolean; stopping: boolean }>
  | Readonly<{ kind: "stopped"; place: DispatchPrintPlace | null; printer: PrinterSelection | null; batch: DispatchPrintBatch; cause: StopCause }>
  | Readonly<{ kind: "summary"; batch: DispatchPrintBatch }>;

export type Reading = Extract<DispatchPrintSession, { kind: "reading" }>;
export type Attention = "decision" | "setup" | "read-failed" | "asking-branch" | "no-branch" | "failure" | "summary";

const isSent = ({ state }: DispatchPrintEntry) => state.status === "confirmed" || state.status === "confirmed-by-user";
export const sentCount = (batch: DispatchPrintBatch) => batch.entries.filter(isSent).length;
/** The labels the progress counts: the ones that fit the paper. */
export const fitCount = (batch: DispatchPrintBatch) => batch.entries.filter(({ state }) => state.status !== "does-not-fit").length;
export const hasUnknown = (batch: DispatchPrintBatch) => batch.entries.some(({ state }) => state.status === "unknown");
export const hasToSend = (batch: DispatchPrintBatch) => batch.entries.some(({ state }) => state.status === "pending" || state.status === "not-sent");

/** Checks against the paper of the printer every label not sent, also the ones it left out before. */
export function applyPaper(batch: DispatchPrintBatch, fits: (label: DispatchLabel) => boolean): DispatchPrintBatch {
  return { ...batch, entries: batch.entries.map((entry): DispatchPrintEntry => {
    const { status } = entry.state;
    if (status !== "pending" && status !== "not-sent" && status !== "does-not-fit") return entry;
    return { ...entry, state: { status: fits(entry.label) ? "pending" : "does-not-fit" } };
  }) };
}

/** The end of a batch with nothing else to send: the summary only when an order was left without a label. */
export const finished = (batch: DispatchPrintBatch): DispatchPrintSession =>
  batch.left.length || !batch.entries.every(isSent) ? { kind: "summary", batch } : { kind: "idle", completed: batch };

const reading = (place: DispatchPrintPlace | null, batch: DispatchPrintBatch | null): Reading => ({ kind: "reading", place, batch });
const withEntries = (batch: DispatchPrintBatch, entries: readonly DispatchPrintEntry[]): DispatchPrintBatch => ({
  ...batch, entries, touched: batch.touched || entries.some((entry) => isSent(entry) || entry.state.status === "unknown"),
});

// Every event is accepted only from the states of its row: from any other the session is returned as it was.

export const startPrint = (session: DispatchPrintSession): DispatchPrintSession =>
  session.kind === "idle" ? reading(null, null) : session;

export const continueBatch = (session: DispatchPrintSession): DispatchPrintSession =>
  session.kind === "stopped" && !hasUnknown(session.batch) && hasToSend(session.batch) ? reading(session.place, session.batch) : session;

export function retry(session: DispatchPrintSession): DispatchPrintSession {
  if (session.kind === "read-failed") return reading(session.place, session.batch);
  return session.kind === "setup" ? reading(session.place, session.batch) : session;
}

export function chooseBranch(session: DispatchPrintSession, place: DispatchPrintPlace): DispatchPrintSession {
  return session.kind === "asking-branch" || session.kind === "setup" ? reading(place, session.batch) : session;
}

/** A printer saved in the dialog: only its paper is left to check before sending. */
export const printerChosen = (session: DispatchPrintSession): DispatchPrintSession =>
  session.kind === "setup" ? reading(session.place, session.batch) : session;

/** The answer of a reading; one that was left behind changes nothing. */
export const readingEnded = (session: DispatchPrintSession, asked: Reading, result: DispatchPrintSession): DispatchPrintSession =>
  session === asked ? result : session;

export function stop(session: DispatchPrintSession): DispatchPrintSession {
  if (session.kind === "running") return { ...session, stopping: true };
  return session.kind === "reading" && session.batch
    ? { kind: "stopped", place: session.place, printer: null, batch: session.batch, cause: { kind: "requested" } } : session;
}

export const pairing = (session: DispatchPrintSession): DispatchPrintSession =>
  session.kind === "running" ? { ...session, pairing: true } : session;

export const progress = (session: DispatchPrintSession, entries: readonly DispatchPrintEntry[]): DispatchPrintSession =>
  session.kind === "running" ? { ...session, pairing: false, batch: withEntries(session.batch, entries) } : session;

export function batchEnded(session: DispatchPrintSession, end: DispatchBatchEnd, entries: readonly DispatchPrintEntry[]): DispatchPrintSession {
  if (session.kind !== "running") return session;
  const { place, printer } = session;
  const batch = withEntries(session.batch, entries);
  const stopped = (cause: StopCause): DispatchPrintSession => ({ kind: "stopped", place, printer, batch, cause });
  switch (end.kind) {
    case "completed": return finished(batch);
    case "stopped": return stopped({ kind: "requested" });
    case "needs-decision": return stopped({ kind: "decision" });
    case "failed": return stopped({ kind: "failure", error: end.error });
    case "not-detected": return { kind: "setup", reason: end.reason, place, printer, batch, error: end.error };
  }
}

/** The send failed unexpectedly: a stop the person can leave. A label on its way may have come out. */
export function sendBroke(session: DispatchPrintSession): DispatchPrintSession {
  if (session.kind !== "running") return session;
  const message = "Printing failed unexpectedly";
  const entries = session.batch.entries.map((entry): DispatchPrintEntry => entry.state.status === "sending"
    ? { ...entry, state: { status: "unknown", error: { code: "COMMUNICATION_FAILED", message, outcome: "unknown" } } } : entry);
  const end: DispatchBatchEnd = session.batch.entries.some(({ state }) => state.status === "sending")
    ? { kind: "needs-decision" } : { kind: "failed", error: { code: "COMMUNICATION_FAILED", message, outcome: "not-sent" } };
  return batchEnded(session, end, entries);
}

/** The seller saw the uncertain label come out (`printed`) or accepts a possible duplicate. */
export function resolve(session: DispatchPrintSession, orderId: string, printed: boolean): DispatchPrintSession {
  if (session.kind !== "stopped") return session;
  const entries = session.batch.entries.map((entry): DispatchPrintEntry => entry.orderId === orderId && entry.state.status === "unknown"
    ? { ...entry, state: { status: printed ? "confirmed-by-user" : "pending" } } : entry);
  const batch = withEntries(session.batch, entries);
  return hasUnknown(batch) || hasToSend(batch) ? { ...session, batch } : finished(batch);
}

/** The sheet or the setup dialog was closed. The session that stays is shown by the card. */
export function close(session: DispatchPrintSession): DispatchPrintSession {
  switch (session.kind) {
    case "setup": case "asking-branch": case "no-branch": {
      if (!session.batch?.touched) return { kind: "idle" };
      const place = session.kind === "setup" ? session.place : null;
      const printer = session.kind === "setup" ? session.printer : null;
      return { kind: "stopped", place, printer, batch: session.batch, cause: { kind: "setup-closed" } };
    }
    case "stopped": case "read-failed": return session.batch?.touched ? session : { kind: "idle" };
    default: return session;
  }
}

export function discard(session: DispatchPrintSession): DispatchPrintSession {
  switch (session.kind) {
    case "stopped": case "read-failed": case "asking-branch": case "no-branch":
      return session.batch ? { kind: "summary", batch: session.batch } : session;
    default: return session;
  }
}

/** Cerrar, or a row of the summary. */
export const dismiss = (session: DispatchPrintSession): DispatchPrintSession =>
  session.kind === "summary" ? { kind: "idle" } : session;

/** What waits for the person, if anything. */
export function attention(session: DispatchPrintSession): Attention | null {
  switch (session.kind) {
    case "setup": case "read-failed": case "asking-branch": case "no-branch": case "summary": return session.kind;
    case "stopped":
      if (hasUnknown(session.batch)) return "decision";
      return session.cause.kind === "failure" ? "failure" : null;
    default: return null;
  }
}
