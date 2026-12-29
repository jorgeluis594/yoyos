import { err, ok } from "@shared/functional";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DispatchLabel } from "@shared/dispatch-label/types";
import type { CurrentBranch } from "@mobile/features/branches/domain/current-branch";
import { runDispatchBatch } from "@mobile/features/orders/application/dispatch-print-batch";
import {
  attention, batchEnded, close, continueBatch, discard, printerChosen, progress, readingEnded, resolve, retry, startPrint, stop,
  type DispatchPrintSession, type Reading,
} from "@mobile/features/orders/application/dispatch-print-session";
import { prepareDispatchPrint, resumeDispatchPrint, startOnPrinter, type DispatchPrintDependencies } from "@mobile/features/orders/application/prepare-dispatch-print";
import type { PrinterAdapter, SendError } from "@mobile/features/printing/application/contracts";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { AdapterId, LabelPaper, PrinterId, PrinterLocator, PrinterSelection } from "@mobile/features/printing/domain/printing";

const access = { account: "c1:u1", everyBranch: false };
const surco = { id: "b1", name: "Surco" };
const miraflores = { id: "b2", name: "Miraflores" };
const at = (branch: typeof surco): CurrentBranch => ({ kind: "at", branch, options: [branch] });
const sheet: LabelPaper = { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203, dpiY: 203 } };
const roll: LabelPaper = { format: { widthMm: 62, heightMm: 100 }, profile: { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 } };
const printerOf = (id: "tspl" | "brother"): PrinterSelection => ({
  printer: { id: id as PrinterId, adapterId: id as AdapterId, displayName: id, model: "m" }, locator: id as PrinterLocator,
});
const order = (number: number, name: string, phone = "999111222") => ({ id: String(number), number, status: "active", cancelled: false, scheduledDispatchDate: null,
  delivery: { method: "home", recipient: { name, phone, identity: { kind: "absent" } },
    destination: { address: "Av. 1", department: "Lima", province: "Lima", district: "Miraflores", instructions: null } } }) as unknown as OrderAggregateResponse;

/** A store with a fake printer of each kind; the label named «Largo» only fits 100 × 150 mm. */
function setup(count: number, options: Readonly<{ names?: Record<number, string>; withoutPhone?: readonly number[] }> = {}) {
  const sent: string[] = [];
  const sends: (SendError | undefined)[] = [];
  const adapter = (id: "tspl" | "brother", paper: LabelPaper): PrinterAdapter => ({
    id: id as AdapterId, maxCopies: 99, reservesToPrepare: false, validateSelection: () => ok(undefined),
    describe: () => ({ model: id, connection: { kind: "network", address: "192.168.1.50" }, completion: "sent" }),
    paperFor: () => paper, discover: async () => ({ printers: [], problems: [] }), prepare: async (value) => ok(value),
    canConnect: () => true, connect: async () => ok(undefined), toLabelPrinter: () => null, fromLabelPrinter: () => null,
    resolve: async (selection) => ok({ selection, profile: paper.profile }),
    send: async ({ document }) => {
      const failure = sends.shift();
      if (failure) return err(failure);
      sent.push(`${id}:${document.uri.slice("file:///".length)}`);
      return ok({ confirmation: "delivered" });
    },
  });
  const operations = createPrintingOperations({ adapters: [adapter("tspl", sheet), adapter("brother", roll)],
    preferences: { read: async () => ok(null), write: async () => ok(undefined) }, refreshStoreAddress: async () => undefined,
    temporaryDocuments: { remove: async () => ok(undefined) }, reportDiagnostic: jest.fn() });
  const deps = {
    readCurrentBranch: jest.fn<ReturnType<DispatchPrintDependencies["readCurrentBranch"]>, []>(async () => ok(at(surco))),
    forgetBranch: jest.fn(async () => undefined),
    readStorePrinter: jest.fn<ReturnType<DispatchPrintDependencies["readStorePrinter"]>, [string | null]>(async () => ok({ branch: surco, printer: printerOf("tspl") })),
    readSender: jest.fn<ReturnType<DispatchPrintDependencies["readSender"]>, []>(async () => ok({ name: "Tienda", phone: null })),
    readOrder: jest.fn(async (id: string) => ok(order(Number(id), options.names?.[Number(id)] ?? "Ana", options.withoutPhone?.includes(Number(id)) ? "" : "999"))),
    usability: () => "usable" as const,
    paperFor: (printer: PrinterSelection) => operations.paperFor(printer, "dispatch"),
    createFit: async ({ format }: LabelPaper) => (label: DispatchLabel) => format.widthMm === 100 || label.recipient.name !== "Largo",
  } satisfies DispatchPrintDependencies;
  const ids = Array.from({ length: count }, (_, index) => String(index + 1));

  let session: DispatchPrintSession = { kind: "idle" };
  const apply = (event: (from: DispatchPrintSession) => DispatchPrintSession) => {
    const next = event(session);
    const changed = next !== session;
    session = next;
    return changed ? next : null;
  };
  /** What the provider does with a session just entered: finishes its reading and sends. */
  const advance = async (entered: DispatchPrintSession | null) => {
    if (entered?.kind !== "reading") return;
    const result = entered.batch ? await resumeDispatchPrint(entered.batch, entered.place, access, deps)
      : await prepareDispatchPrint(ids, entered.place, access, deps);
    await send(apply((from) => readingEnded(from, entered, result)));
  };
  const send = async (running: DispatchPrintSession | null) => {
    if (running?.kind !== "running") return;
    const { end, entries } = await runDispatchBatch({
      entries: running.batch.entries, target: { source: "store", branchId: running.place.branch?.id ?? null, selection: running.printer },
      reserve: operations.withPrinter, render: async (label, profile) => ok({ uri: `file:///${label.orderNumber}`, widthPx: profile.widthPx, heightPx: profile.heightPx }),
      execution: { isSessionCurrent: () => true, onStage: () => undefined }, onPairing: () => undefined,
      shouldStop: () => session.kind === "running" && session.stopping,
      onChange: (changed) => { apply((from) => progress(from, changed)); },
    });
    apply((from) => batchEnded(from, end, entries));
  };
  const statuses = () => "batch" in session && session.batch ? session.batch.entries.map((entry) => entry.state.status) : [];
  return {
    deps, sent, sends, apply, advance, send, statuses,
    print: () => advance(apply(startPrint)),
    resume: () => advance(apply(continueBatch)),
    session: () => session,
  };
}
const notSent = (code: SendError["code"]): SendError => ({ code, message: "x", outcome: "not-sent" });
const lost: SendError = { code: "CONNECTION_LOST", message: "x", outcome: "unknown" };
/** Makes the send of the label at that position fail; the ones before it go out. */
const failAt = (sends: (SendError | undefined)[], position: number, failure: SendError) => { sends.push(...Array(position - 1).fill(undefined), failure); };
const tspl = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `tspl:${from + index}`);

test("prints every label on the store's printer and ends without anything to tell", async () => {
  const { print, session, sent, deps } = setup(3);
  await print();
  expect(sent).toEqual(tspl(1, 3));
  expect(session()).toMatchObject({ kind: "idle", completed: { touched: true } });
  expect(deps.readStorePrinter).toHaveBeenCalledWith("b1");
});

test("tells at the end which orders were left out, with why", async () => {
  const { print, session, sent, deps, statuses } = setup(12, { withoutPhone: [3], names: { 7: "Largo" } });
  deps.readStorePrinter.mockResolvedValue(ok({ branch: surco, printer: printerOf("brother") }));
  await print();
  expect(sent).toHaveLength(10);
  expect(statuses().filter((status) => status === "does-not-fit")).toHaveLength(1);
  expect(session()).toMatchObject({ kind: "summary", batch: { left: [{ orderId: "3", reason: { code: "MISSING_DATA" } }] } });
});

test("with nothing to print it ends in the summary without asking for a printer", async () => {
  const { print, session, deps, sent } = setup(1, { withoutPhone: [1] });
  deps.readStorePrinter.mockResolvedValue(ok({ branch: surco, printer: null }));
  await print();
  expect(session().kind).toBe("summary");
  expect(sent).toEqual([]);
});

test("without a reading of the branch, the printer or the sender it prints nothing", async () => {
  const failures = [
    (deps: ReturnType<typeof setup>["deps"]) => deps.readCurrentBranch.mockResolvedValue(err({ code: "PLACES_UNREADABLE", message: "x" })),
    (deps: ReturnType<typeof setup>["deps"]) => deps.readStorePrinter.mockResolvedValue(err({ code: "STORE_PRINTER_UNREADABLE", message: "x" })),
    (deps: ReturnType<typeof setup>["deps"]) => deps.readSender.mockResolvedValue(err({ code: "NETWORK", message: "x" })),
  ];
  for (const fail of failures) {
    const { print, session, deps, sent } = setup(2);
    fail(deps);
    await print();
    expect(session().kind).toBe("read-failed");
    expect(sent).toEqual([]);
  }
});

test("a refused branch is forgotten and the branch is decided again once", async () => {
  const { print, session, deps } = setup(2);
  deps.readStorePrinter.mockResolvedValue(err({ code: "BRANCH_NOT_ALLOWED", message: "x" }));
  await print();
  expect(deps.forgetBranch).toHaveBeenCalledTimes(1);
  expect(deps.readStorePrinter).toHaveBeenCalledTimes(2);
  expect(session().kind).toBe("read-failed");
});

test("a branch refused on Continuar keeps the batch: 1 to 4 stay sent, the orders are not read again and 5 to 12 go on", async () => {
  const { print, resume, session, deps, sends, sent } = setup(12);
  failAt(sends, 5, notSent("COVER_OPEN"));
  await print();
  deps.readStorePrinter.mockResolvedValueOnce(err({ code: "BRANCH_NOT_ALLOWED", message: "x" }))
    .mockResolvedValue(ok({ branch: miraflores, printer: printerOf("tspl") }));
  deps.readCurrentBranch.mockResolvedValue(ok(at(miraflores)));
  await resume();
  expect(sent).toEqual(tspl(1, 12));
  expect(deps.readOrder).toHaveBeenCalledTimes(12);
  expect(deps.readSender).toHaveBeenCalledTimes(1);
  expect(deps.readStorePrinter).toHaveBeenLastCalledWith("b2");
  expect(session().kind).toBe("idle");
});

test("when that new decision asks for a branch or finds none, the batch can still be continued or discarded with its summary", async () => {
  for (const where of [{ kind: "ask", options: [surco, miraflores] }, { kind: "none" }] as const) {
    const { print, resume, apply, session, deps, sends, statuses } = setup(3);
    failAt(sends, 2, notSent("COVER_OPEN"));
    await print();
    deps.readStorePrinter.mockResolvedValue(err({ code: "BRANCH_NOT_ALLOWED", message: "x" }));
    deps.readCurrentBranch.mockResolvedValue(ok(where));
    await resume();
    expect(session().kind).toBe(where.kind === "ask" ? "asking-branch" : "no-branch");
    expect(statuses()).toEqual(["confirmed", "not-sent", "pending"]);
    apply(discard);
    expect(session().kind).toBe("summary");
  }
});

test("two taps on Continuar make one reading and one send, and every result stays in the batch", async () => {
  const { print, advance, apply, session, deps, sends, sent } = setup(12);
  failAt(sends, 5, notSent("COVER_OPEN"));
  await print();
  deps.readStorePrinter.mockClear();
  const first = apply(continueBatch);
  expect(apply(continueBatch)).toBeNull();
  await advance(first);
  expect(deps.readStorePrinter).toHaveBeenCalledTimes(1);
  expect(sent).toEqual(tspl(1, 12));
  expect(session()).toMatchObject({ kind: "idle", completed: { entries: expect.arrayContaining([expect.objectContaining({ orderId: "1" })]) } });
});

test("Detener tanda while it resumes sends nothing and keeps the batch", async () => {
  const { print, advance, apply, session, sends, sent, statuses } = setup(3);
  failAt(sends, 2, notSent("COVER_OPEN"));
  await print();
  const reading = apply(continueBatch);
  apply(stop);
  await advance(reading);
  expect(session()).toMatchObject({ kind: "stopped", cause: { kind: "requested" } });
  expect(statuses()).toEqual(["confirmed", "not-sent", "pending"]);
  expect(sent).toEqual(["tspl:1"]);
});

test("continues at label 5 on another printer without repeating 1 to 4", async () => {
  const { print, send, apply, session, deps, sends, sent } = setup(12);
  failAt(sends, 5, notSent("PRINTER_NOT_RESPONDING"));
  await print();
  expect(session()).toMatchObject({ kind: "setup", reason: "not-responding" });
  const reading = apply(printerChosen) as Reading;
  const result = await startOnPrinter(reading.batch!, reading.place!, ok({ branch: surco, printer: printerOf("brother") }), access, deps);
  apply((from) => readingEnded(from, reading, result));
  expect(session()).toMatchObject({ kind: "running", printer: printerOf("brother") });
  // The printer was already read when it was saved.
  expect(deps.readStorePrinter).toHaveBeenCalledTimes(1);
  await send(session());
  expect(sent).toEqual([...tspl(1, 4), ...Array.from({ length: 8 }, (_, index) => `brother:${index + 5}`)]);
});

test("a label stopped by an open cover is checked against the paper of a new printer", async () => {
  const { print, resume, session, deps, sends, sent, statuses } = setup(3, { names: { 2: "Largo" } });
  failAt(sends, 2, notSent("COVER_OPEN"));
  await print();
  deps.readStorePrinter.mockResolvedValue(ok({ branch: surco, printer: printerOf("brother") }));
  await resume();
  expect(sent).toEqual(["tspl:1", "brother:3"]);
  expect(statuses()).toEqual(["confirmed", "does-not-fit", "confirmed"]);
  expect(session().kind).toBe("summary");
});

test("after a change of paper checks again only the labels not sent, and recovers one that now fits", async () => {
  const { print, resume, deps, sends, sent, statuses } = setup(3, { names: { 1: "Largo", 2: "Largo" } });
  deps.readStorePrinter.mockResolvedValueOnce(ok({ branch: surco, printer: printerOf("brother") }));
  failAt(sends, 1, notSent("COVER_OPEN"));
  await print();
  expect(statuses()).toEqual(["does-not-fit", "does-not-fit", "not-sent"]);
  await resume();
  expect(sent).toEqual(tspl(1, 3));
});

test("an uncertain label waits for the seller and never opens the setup dialog", async () => {
  const { print, resume, apply, session, sends, sent } = setup(3);
  failAt(sends, 2, lost);
  await print();
  expect(session()).toMatchObject({ kind: "stopped", cause: { kind: "decision" } });
  expect(attention(session())).toBe("decision");
  await resume();
  expect(sent).toEqual(["tspl:1"]);
  apply((from) => resolve(from, "2", false));
  await resume();
  expect(sent).toEqual(tspl(1, 3));
});

test("Ya salió on the last label ends the batch", async () => {
  const { print, apply, session, sends } = setup(1);
  failAt(sends, 1, lost);
  await print();
  apply((from) => resolve(from, "1", true));
  expect(session()).toMatchObject({ kind: "idle", completed: { touched: true } });
});

test("closing before anything was sent ends the print; after a sent or uncertain label keeps the batch stopped", async () => {
  const before = setup(2);
  before.deps.readStorePrinter.mockResolvedValue(ok({ branch: surco, printer: null }));
  await before.print();
  expect(before.session()).toMatchObject({ kind: "setup", reason: "no-printer" });
  before.apply(close);
  expect(before.session()).toEqual({ kind: "idle" });

  const after = setup(2);
  failAt(after.sends, 2, notSent("PRINTER_NOT_RESPONDING"));
  await after.print();
  after.apply(close);
  expect(after.session()).toMatchObject({ kind: "stopped", cause: { kind: "setup-closed" } });

  const uncertain = setup(2);
  failAt(uncertain.sends, 1, lost);
  await uncertain.print();
  uncertain.apply(close);
  expect(uncertain.session().kind).toBe("stopped");

  const cover = setup(2);
  failAt(cover.sends, 1, notSent("COVER_OPEN"));
  await cover.print();
  cover.apply(close);
  expect(cover.session().kind).toBe("idle");
});

test("a label resolved with Reenviar still counts as touched", async () => {
  const { print, apply, session, sends } = setup(1);
  failAt(sends, 1, lost);
  await print();
  apply((from) => resolve(from, "1", false));
  apply(close);
  expect(session()).toMatchObject({ kind: "stopped", batch: { touched: true } });
});

test("discarding lists the pending, the one stopped by an open cover, the uncertain and the left out orders", async () => {
  const { print, apply, session, sends, statuses } = setup(5, { withoutPhone: [5] });
  failAt(sends, 2, notSent("COVER_OPEN"));
  await print();
  apply(discard);
  expect(session()).toMatchObject({ kind: "summary", batch: { left: [{ orderId: "5" }] } });
  expect(statuses()).toEqual(["confirmed", "not-sent", "pending", "pending"]);
  const uncertain = setup(2);
  failAt(uncertain.sends, 1, lost);
  await uncertain.print();
  uncertain.apply(discard);
  expect(uncertain.statuses()).toEqual(["unknown", "pending"]);
  expect(uncertain.session().kind).toBe("summary");
});

test("a late answer of a reading left behind, or of an earlier session, changes nothing", async () => {
  const { apply, advance, session, sent, deps } = setup(1);
  const reading = apply(startPrint) as Reading;
  const stale: DispatchPrintSession = { kind: "read-failed", place: null, batch: null };
  apply(() => ({ kind: "idle" }));
  apply(startPrint);
  apply((from) => readingEnded(from, reading, stale));
  expect(session().kind).toBe("reading");
  expect(sent).toEqual([]);
  expect(deps.readSender).not.toHaveBeenCalled();
  await advance(session());
  expect(sent).toEqual(["tspl:1"]);
  expect(apply(retry)).toBeNull();
});
