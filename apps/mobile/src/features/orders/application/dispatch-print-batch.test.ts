import { err, ok } from "@shared/functional";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, SendError } from "@mobile/features/printing/application/contracts";
import { type AdapterId, type CopyCount, type PrinterId, type PrinterLocator, type PrinterSelection } from "@mobile/features/printing/domain/printing";
import { runDispatchBatch, type DispatchPrintEntry } from "@mobile/features/orders/application/dispatch-print-batch";
import type { DispatchLabel } from "@shared/dispatch-label/types";

const chosen: PrinterSelection = { printer: { id: "p" as PrinterId, adapterId: "brother" as AdapterId, displayName: "Brother", model: "QL-810W" }, locator: "l" as PrinterLocator };
const profile = { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 };
const label: DispatchLabel = { sender: { name: "Yoyos", phone: null }, orderNumber: 1001, scheduledDate: null, method: "home", courier: null, recipient: { name: "Ana", phone: "999", document: null },
  destination: { address: "Calle 1", location: { department: "Lima", province: "Lima", district: "Miraflores" }, reference: null } };
const entries = (...ids: string[]): DispatchPrintEntry[] => ids.map((orderId) => ({ orderId, label, state: { status: "pending" } }));
const paper = { format: { widthMm: 62, heightMm: 100 }, profile } as const;
const shared = { id: "brother" as AdapterId, maxCopies: 99, reservesToPrepare: false, validateSelection: () => ok(undefined), paperFor: () => paper,
  describe: () => ({ model: "Brother QL-810W", connection: { kind: "wifi" as const, address: "192.168.1.40" }, completion: "printed" as const }), prepare: async (value: PrinterSelection) => ok(value),
  canConnect: () => true, toLabelPrinter: () => null, fromLabelPrinter: () => null } as const;
const target = { source: "phone" as const, selection: chosen };
const execution = { isSessionCurrent: () => true, onStage: () => undefined };
const failure = (outcome: SendError["outcome"]): SendError => ({ code: "DEVICE_ERROR", message: "boom", outcome });

function setup(sends: (() => Promise<unknown>)[] = [], connect: PrinterAdapter["connect"] = async () => ok(undefined)) {
  const send = jest.fn(async () => (sends.shift()?.() ?? ok({ confirmation: "sdk" as const })) as ReturnType<PrinterAdapter["send"]>);
  const adapter: PrinterAdapter = { ...shared, connect, discover: async () => ({ printers: [chosen], problems: [] }),
    resolve: async () => ok({ selection: chosen, profile }), send };
  const operations = createPrintingOperations({ adapters: [adapter], preferences: { read: async () => ok(chosen), write: async () => ok(undefined) }, refreshStoreAddress: async () => undefined,
    temporaryDocuments: { remove: async () => ok(undefined) }, reportDiagnostic: jest.fn() });
  const render = jest.fn(async () => ok({ uri: "file:///label.png", widthPx: 696, heightPx: 1109 }));
  const run = (list: readonly DispatchPrintEntry[], shouldStop = () => false, onPairing: () => void = jest.fn()) =>
    runDispatchBatch({ entries: list, target, reserve: operations.withPrinter, render, execution, shouldStop, onChange: jest.fn(), onPairing });
  return { operations, run, send, render };
}

test("sends every label in order and confirms them", async () => {
  const { run, send } = setup();
  const result = await run(entries("a", "b"));
  expect(result.end.kind).toBe("completed");
  expect(result.entries.map((entry) => entry.state.status)).toEqual(["confirmed", "confirmed"]);
  expect(send).toHaveBeenCalledTimes(2);
});

test("stop lets the label in progress finish and does not start the next", async () => {
  let stop = false;
  const { run, send } = setup([async () => { stop = true; return ok({ confirmation: "sdk" }); }]);
  const result = await run(entries("a", "b", "c"), () => stop);
  expect(result.end.kind).toBe("stopped");
  expect(result.entries.map((entry) => entry.state.status)).toEqual(["confirmed", "pending", "pending"]);
  expect(send).toHaveBeenCalledTimes(1);
});

test("an unreachable printer returns the label to pending and asks for a printer; an open cover does not", async () => {
  for (const [code, reason] of [["PRINTER_NOT_RESPONDING", "not-responding"], ["PRINTER_NOT_FOUND", "not-responding"],
    ["PRINTER_IDENTITY_MISMATCH", "not-responding"], ["CONNECTION_FAILED", "not-responding"], ["BLUETOOTH_PERMISSION_DENIED", "permission"]] as const) {
    const { run } = setup([async () => ok({ confirmation: "sdk" }), async () => err({ code, message: "x", outcome: "not-sent" })]);
    const result = await run(entries("a", "b", "c"));
    expect(result.end).toMatchObject({ kind: "not-detected", reason });
    expect(result.entries.map((entry) => entry.state.status)).toEqual(["confirmed", "pending", "pending"]);
  }
  const { run, send } = setup([async () => err({ code: "COVER_OPEN", message: "x", outcome: "not-sent" })]);
  const cover = await run(entries("a", "b"));
  expect(cover.end).toMatchObject({ kind: "failed", error: { code: "COVER_OPEN" } });
  expect(cover.entries.map((entry) => entry.state.status)).toEqual(["not-sent", "pending"]);
  expect(send).toHaveBeenCalledTimes(1);
});

test("a failed connection sends nothing and leaves every label as it was", async () => {
  for (const [code, reason] of [["BLUETOOTH_OFF", "bluetooth-off"], ["BLUETOOTH_PAIRING_FAILED", "pairing"]] as const) {
    const { run, send } = setup([], async () => err({ code, message: "x" }));
    const result = await run(entries("a", "b"));
    expect(result.end).toMatchObject({ kind: "not-detected", reason });
    expect(result.entries.map((entry) => entry.state.status)).toEqual(["pending", "pending"]);
    expect(send).not.toHaveBeenCalled();
  }
});

test("an observer of the pairing that throws cannot break the print", async () => {
  const { run } = setup([], async (_printer, onPairing) => { onPairing(); return ok(undefined); });
  const result = await run(entries("a"), () => false, () => { throw new Error("observer"); });
  expect(result.end.kind).toBe("completed");
});

test("sends only the pending entries", async () => {
  const { run, send } = setup();
  const [a, b, c] = entries("a", "b", "c");
  const result = await run([{ ...a, state: { status: "confirmed-by-user" } }, { ...b, state: { status: "does-not-fit" } }, c]);
  expect(result.entries.map((entry) => entry.state.status)).toEqual(["confirmed-by-user", "does-not-fit", "confirmed"]);
  expect(send).toHaveBeenCalledTimes(1);
});

test("an uncertain label waits for the seller and is never sent again by itself", async () => {
  const { run, send } = setup([async () => err(failure("unknown"))]);
  const first = await run(entries("a", "b"));
  expect(first.end.kind).toBe("needs-decision");
  expect(first.entries[0].state.status).toBe("unknown");
  expect((await run(first.entries)).end.kind).toBe("needs-decision");
  expect(send).toHaveBeenCalledTimes(1);
});

test("a QR print is refused as busy while the batch holds the printer, and the printer is released afterwards", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { operations, run } = setup([async () => { await gate; return ok({ confirmation: "sdk" }); }]);
  const batch = run(entries("a"));
  await new Promise((resolve) => setTimeout(resolve));
  const qr = await operations.withPrinter(target, (session) => session.printDocument({ purpose: "product", copies: 1 as CopyCount, render: async () => err({ code: "RENDER_FAILED", message: "x" }) }, execution));
  expect(qr).toMatchObject({ success: false, error: { code: "PRINTER_BUSY" } });
  release();
  await batch;
  expect((await operations.withPrinter(target, async () => "free")).success).toBe(true);
  expect((await run(entries("b"))).end.kind).toBe("completed");
});

test("a second batch while one is running ends as busy without sending", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const { run, send } = setup([async () => { await gate; return ok({ confirmation: "sdk" }); }]);
  const first = run(entries("a"));
  await new Promise((resolve) => setTimeout(resolve));
  expect((await run(entries("b"))).end).toMatchObject({ kind: "failed", error: { code: "PRINTER_BUSY" } });
  release();
  await first;
  expect(send).toHaveBeenCalledTimes(1);
});
