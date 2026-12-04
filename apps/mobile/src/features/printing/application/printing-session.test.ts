import { err, ok } from "@shared/functional";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, PrintExecution, PrintingDependencies, PrintRequest, RenderDocument } from "@mobile/features/printing/application/contracts";
import { productLabelFormat, type AdapterId, type CopyCount, type PrinterId, type PrinterLocator, type PrinterSelection } from "@mobile/features/printing/domain/printing";

const chosen: PrinterSelection = { printer: { id: "serial-1" as PrinterId, adapterId: "brother" as AdapterId, displayName: "Brother", model: "QL-810W" }, locator: "first" as PrinterLocator };
const moved: PrinterSelection = { ...chosen, locator: "second" as PrinterLocator };
const profile = { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 };
const document = { uri: "file:///cache/label.png", widthPx: 696, heightPx: 271 };
const request = (render: RenderDocument = async () => ok(document), copies = 1): PrintRequest => ({ format: productLabelFormat, copies: copies as CopyCount, render });
const liveExecution = (): PrintExecution => ({ isSessionCurrent: () => true, onStage: jest.fn() });

function setup(overrides: Partial<PrinterAdapter> = {}, stored: PrinterSelection | null = chosen) {
  const send = jest.fn(async () => ok({ confirmation: "sdk" as const }));
  const remove = jest.fn(async (_document: unknown) => ok(undefined));
  const read = jest.fn(async () => ok(stored));
  const write = jest.fn(async (_value: PrinterSelection) => ok(undefined));
  const reportDiagnostic = jest.fn();
  const adapter: PrinterAdapter = {
    id: "brother" as AdapterId, maxCopies: 3, validateSelection: () => ok(undefined), discover: async () => ok([chosen]),
    resolve: async () => ok({ selection: chosen, profile }), send, ...overrides,
  };
  const deps = { adapters: [adapter], preferences: { read, write }, temporaryDocuments: { remove }, reportDiagnostic } as PrintingDependencies;
  const operations = createPrintingOperations(deps);
  const print = async (req: PrintRequest, execution: PrintExecution = liveExecution(), ops = operations) => {
    const reserved = await ops.withPrinter((session) => session.printDocument(req, execution));
    if (!reserved.success) return reserved;
    return reserved.data.success ? reserved.data.data : reserved.data;
  };
  return { operations, print, send, remove, read, write, reportDiagnostic, deps };
}

test("two adapters with the same ID are a programming error", () => {
  const { deps } = setup();
  expect(() => createPrintingOperations({ ...deps, adapters: [deps.adapters[0], deps.adapters[0]] })).toThrow("Duplicate printer adapter ID");
});

describe("printer preference", () => {
  test("loading stores the saved printer so printing does not read the preference again", async () => {
    const { operations, print, read } = setup();
    expect(await operations.loadPrinterPreference()).toEqual(ok(chosen));
    expect(await print(request())).toMatchObject({ status: "completed" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  test("printing loads the saved printer once and reuses it for later prints", async () => {
    const { print, read, send } = setup();
    await print(request());
    await print(request());
    expect(read).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("a preference that cannot be read stops printing before rendering and reports not-sent", async () => {
    const failure = { code: "PREFERENCE_READ_FAILED" as const, message: "unreadable" };
    const { deps, print } = setup();
    const operations = createPrintingOperations({ ...deps, preferences: { read: async () => err(failure), write: async () => ok(undefined) } });
    const render = jest.fn(async () => ok(document));
    expect(await print(request(render), liveExecution(), operations)).toEqual(err({ ...failure, outcome: "not-sent" }));
    expect(render).not.toHaveBeenCalled();
  });

  test("a failed preference read is returned by loading and does not mark the preference as loaded", async () => {
    const failure = { code: "INVALID_PREFERENCE" as const, message: "bad" };
    let attempts = 0;
    const { deps } = setup();
    const read = jest.fn(async () => { attempts++; return attempts === 1 ? err(failure) : ok(chosen); });
    const operations = createPrintingOperations({ ...deps, preferences: { read, write: async () => ok(undefined) } });
    expect(await operations.loadPrinterPreference()).toEqual(err(failure));
    const reserved = await operations.withPrinter((session) => session.printDocument(request(), liveExecution()));
    expect(reserved).toMatchObject({ success: true, data: { success: true, data: { status: "completed" } } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("a saved printer with no matching adapter cannot print", async () => {
    const orphan = { ...chosen, printer: { ...chosen.printer, adapterId: "other" as AdapterId } };
    const { print, send } = setup({}, orphan);
    expect(await print(request())).toEqual(err({ code: "PRINTING_UNAVAILABLE", message: "Printer adapter is unavailable", outcome: "not-sent" }));
    expect(send).not.toHaveBeenCalled();
  });

  test("selecting a printer without an adapter is refused and not saved", async () => {
    const { operations, write } = setup();
    const orphan = { ...chosen, printer: { ...chosen.printer, adapterId: "other" as AdapterId } };
    expect(await operations.selectPrinter(orphan)).toEqual(err({ code: "PRINTING_UNAVAILABLE", message: "Printer adapter is unavailable" }));
    expect(write).not.toHaveBeenCalled();
  });

  test("selecting a printer saves it and reports persistence, or session-only when saving fails", async () => {
    const { operations, write, read, print, send } = setup({}, null);
    expect(await operations.selectPrinter(chosen)).toEqual(ok({ selection: chosen, persistence: { status: "saved" } }));
    expect(write).toHaveBeenCalledWith(chosen);
    expect(await print(request())).toMatchObject({ status: "completed" });
    expect(read).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);

    const failure = { code: "PREFERENCE_WRITE_FAILED" as const, message: "disk full" };
    const failing = createPrintingOperations({ ...setup().deps, preferences: { read: async () => ok(null), write: async () => err(failure) } });
    expect(await failing.selectPrinter(chosen)).toEqual(ok({ selection: chosen, persistence: { status: "session-only", error: failure } }));
  });
});

describe("printer discovery", () => {
  test("printers from every adapter are listed in adapter order", async () => {
    const { deps } = setup();
    const other = { ...deps.adapters[0], id: "other" as AdapterId, discover: async () => ok([moved]) };
    const operations = createPrintingOperations({ ...deps, adapters: [deps.adapters[0], other] });
    expect(await operations.discoverPrinters()).toEqual(ok([chosen, moved]));
  });

  test("the first adapter failure ends discovery and is returned", async () => {
    const failure = { code: "PERMISSION_DENIED" as const, message: "bluetooth" };
    const second = jest.fn(async () => ok([moved]));
    const { deps } = setup({ discover: async () => err(failure) });
    const operations = createPrintingOperations({ ...deps, adapters: [deps.adapters[0], { ...deps.adapters[0], id: "other" as AdapterId, discover: second }] });
    expect(await operations.discoverPrinters()).toEqual(err(failure));
    expect(second).not.toHaveBeenCalled();
  });
});

describe("print request checks", () => {
  test("an ended session stops printing before anything is read or rendered", async () => {
    const { print, read, send } = setup();
    const render = jest.fn(async () => ok(document));
    const result = await print(request(render), { isSessionCurrent: () => false, onStage: jest.fn() });
    expect(result).toEqual(err({ code: "OPERATION_CANCELLED", message: "Printing session ended", outcome: "not-sent" }));
    expect([read, render, send].map((fn) => fn.mock.calls.length)).toEqual([0, 0, 0]);
  });

  test.each([0, -1, 1.5, Number.NaN])("%s copies are rejected as not-sent before any printer work", async (copies) => {
    const { print, read } = setup();
    expect(await print(request(undefined, copies))).toMatchObject({ success: false, error: { code: "INVALID_COPIES", outcome: "not-sent" } });
    expect(read).not.toHaveBeenCalled();
  });

  test("copies equal to the printer maximum are sent and more than the maximum are refused", async () => {
    const { print, send } = setup();
    expect(await print(request(undefined, 3))).toMatchObject({ status: "completed" });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ copies: 3 }));
    expect(await print(request(undefined, 4))).toEqual(err({ code: "INVALID_COPIES", message: "Printer supports at most 3 copies", outcome: "not-sent" }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("each point where the session ends mid-print cancels without sending, and cleans up the rendered image", async () => {
    const cancelledAt = async (checks: number) => {
      const { print, send, remove } = setup();
      let calls = 0;
      const result = await print(request(), { isSessionCurrent: () => ++calls <= checks, onStage: jest.fn() });
      return { result, sent: send.mock.calls.length, removed: remove.mock.calls.length };
    };
    const cancelled = err({ code: "OPERATION_CANCELLED", message: "Printing session ended", outcome: "not-sent" });
    expect(await cancelledAt(0)).toEqual({ result: cancelled, sent: 0, removed: 0 });
    expect(await cancelledAt(1)).toEqual({ result: cancelled, sent: 0, removed: 0 });
    expect(await cancelledAt(2)).toEqual({ result: cancelled, sent: 0, removed: 0 });
    expect(await cancelledAt(3)).toEqual({ result: cancelled, sent: 0, removed: 1 });
  });
});

describe("resolving and rendering", () => {
  test("a printer that cannot be resolved is reported as not-sent and nothing is rendered", async () => {
    const failure = { code: "PRINTER_NOT_FOUND" as const, message: "off" };
    const { print } = setup({ resolve: async () => err(failure) });
    const render = jest.fn(async () => ok(document));
    expect(await print(request(render))).toEqual(err({ ...failure, outcome: "not-sent" }));
    expect(render).not.toHaveBeenCalled();
  });

  test.each([
    ["width", { ...profile, widthPx: 0 }], ["fractional width", { ...profile, widthPx: 10.5 }],
    ["height", { ...profile, heightPx: -1 }], ["fractional height", { ...profile, heightPx: 3.2 }],
    ["horizontal dpi", { ...profile, dpiX: 0 }], ["vertical dpi", { ...profile, dpiY: Number.NaN }],
    ["infinite dpi", { ...profile, dpiX: Number.POSITIVE_INFINITY }],
  ])("a render profile with an invalid %s is rejected before rendering", async (_name, bad) => {
    const { print } = setup({ resolve: async () => ok({ selection: chosen, profile: bad }) });
    const render = jest.fn(async () => ok(document));
    expect(await print(request(render))).toEqual(err({ code: "INVALID_NATIVE_RESPONSE", message: "Printer returned an invalid render profile", outcome: "not-sent" }));
    expect(render).not.toHaveBeenCalled();
  });

  test("the renderer receives the resolved profile and its failure is returned as not-sent", async () => {
    const failure = { code: "LABEL_CONTENT_OVERFLOW" as const, message: "too long" };
    const { print, send, remove } = setup();
    const render = jest.fn(async () => err(failure));
    expect(await print(request(render))).toEqual(err({ ...failure, outcome: "not-sent" }));
    expect(render).toHaveBeenCalledWith(profile);
    expect([send, remove].map((fn) => fn.mock.calls.length)).toEqual([0, 0]);
  });

  test.each([
    ["a remote uri", { ...document, uri: "https://x/label.png" }],
    ["a different width", { ...document, widthPx: 695 }],
    ["a different height", { ...document, heightPx: 272 }],
  ])("a rendered document with %s is rejected and removed", async (_name, bad) => {
    const { print, send, remove } = setup();
    expect(await print(request(async () => ok(bad)))).toEqual(err({ code: "RENDER_FAILED", message: "Renderer returned an invalid document", outcome: "not-sent" }));
    expect(send).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(bad);
  });

  test("a printer whose connection moved is remembered at its new location", async () => {
    const { print, write, reportDiagnostic } = setup({ resolve: async () => ok({ selection: moved, profile }) });
    expect(await print(request())).toMatchObject({ status: "completed", printer: chosen.printer });
    expect(write).toHaveBeenCalledWith(moved);
    expect(reportDiagnostic).not.toHaveBeenCalled();
  });

  test("a printer at an unchanged location is not saved again", async () => {
    const { print, write } = setup();
    await print(request());
    expect(write).not.toHaveBeenCalled();
  });

  test("a failure saving the moved location is only a diagnostic and printing continues", async () => {
    const failure = { code: "PREFERENCE_WRITE_FAILED" as const, message: "disk full" };
    const { deps, print, reportDiagnostic } = setup({ resolve: async () => ok({ selection: moved, profile }) });
    const operations = createPrintingOperations({ ...deps, preferences: { read: async () => ok(chosen), write: async () => err(failure) } });
    expect(await print(request(), liveExecution(), operations)).toMatchObject({ status: "completed" });
    expect(reportDiagnostic).toHaveBeenCalledWith(failure);
  });

  test("a printer selected while resolving is not overwritten by the older resolved location", async () => {
    let finishResolve: () => void = () => {};
    const gate = new Promise<void>((resolve) => { finishResolve = resolve; });
    const { operations, write } = setup({ resolve: async () => { await gate; return ok({ selection: moved, profile }); } });
    await operations.loadPrinterPreference();
    const printing = operations.withPrinter((session) => session.printDocument(request(), liveExecution()));
    await Promise.resolve();
    await operations.selectPrinter(chosen);
    finishResolve();
    await printing;
    expect(write.mock.calls).toEqual([[chosen]]);
  });
});

describe("sending and cleanup", () => {
  test("progress is reported as resolving, rendering and sending, and a completed print returns the printer and receipt", async () => {
    const { print } = setup();
    const stages: string[] = [];
    const result = await print(request(), { isSessionCurrent: () => true, onStage: (stage) => stages.push(stage) });
    expect(stages).toEqual(["resolving", "rendering", "sending"]);
    expect(result).toEqual({ status: "completed", printer: chosen.printer, receipt: { confirmation: "sdk" } });
  });

  test("the adapter receives the resolved printer, format, document and copies", async () => {
    const { print, send } = setup();
    await print(request(undefined, 2));
    expect(send).toHaveBeenCalledWith({ printer: { selection: chosen, profile }, format: productLabelFormat, document, copies: 2 });
  });

  test("a progress observer that throws is reported as a diagnostic and does not stop the print", async () => {
    const { print, reportDiagnostic } = setup();
    const result = await print(request(), { isSessionCurrent: () => true, onStage: () => { throw new Error("ui gone"); } });
    expect(result).toMatchObject({ status: "completed" });
    expect(reportDiagnostic).toHaveBeenCalledTimes(3);
    expect(reportDiagnostic).toHaveBeenCalledWith({ code: "PROGRESS_OBSERVER_FAILED", message: "Error: ui gone" });
  });

  test("a diagnostic reporter that throws never changes the print outcome", async () => {
    const { deps, print } = setup();
    const operations = createPrintingOperations({ ...deps, reportDiagnostic: () => { throw new Error("log down"); } });
    const result = await print(request(), { isSessionCurrent: () => true, onStage: () => { throw new Error("ui gone"); } }, operations);
    expect(result).toMatchObject({ status: "completed" });
  });

  test("a send failure is returned as is and the rendered image is still removed", async () => {
    const failure = { code: "PAPER_EMPTY" as const, message: "no paper", outcome: "not-sent" as const };
    const { print, remove } = setup({ send: async () => err(failure) });
    expect(await print(request())).toEqual(err(failure));
    expect(remove).toHaveBeenCalledWith(document);
  });

  test("a cleanup error result is reported as a diagnostic while the print still completes", async () => {
    const failure = { code: "CLEANUP_FAILED" as const, message: "locked" };
    const { deps, print, reportDiagnostic } = setup();
    const operations = createPrintingOperations({ ...deps, temporaryDocuments: { remove: async () => err(failure) } });
    expect(await print(request(), liveExecution(), operations)).toMatchObject({ status: "completed" });
    expect(reportDiagnostic).toHaveBeenCalledWith(failure);
  });

  test("a cleanup that throws is reported as a CLEANUP_FAILED diagnostic", async () => {
    const { deps, print, reportDiagnostic } = setup();
    const operations = createPrintingOperations({ ...deps, temporaryDocuments: { remove: async () => { throw new Error("gone"); } } });
    expect(await print(request(), liveExecution(), operations)).toMatchObject({ status: "completed" });
    expect(reportDiagnostic).toHaveBeenCalledWith({ code: "CLEANUP_FAILED", message: "Error: gone" });
  });

  test("a busy printer refuses a second operation with PRINTER_BUSY", async () => {
    const { operations } = setup();
    let release: () => void = () => {};
    const first = operations.withPrinter(() => new Promise<void>((resolve) => { release = resolve; }));
    expect(await operations.withPrinter(async () => "second")).toEqual(err({ code: "PRINTER_BUSY", message: "Printer is busy with another print operation", outcome: "not-sent" }));
    release();
    await first;
    expect(await operations.withPrinter(async () => "third")).toEqual(ok("third"));
  });
});
