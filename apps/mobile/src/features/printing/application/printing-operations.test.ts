import { err, ok } from "@shared/functional";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, PrintingDependencies, PrintRequest } from "@mobile/features/printing/application/contracts";
import { type AdapterId, type CopyCount, type PrinterId, type PrinterLocator, type PrinterSelection } from "@mobile/features/printing/domain/printing";

const chosen: PrinterSelection = { printer: { id: "serial-1" as PrinterId, adapterId: "brother" as AdapterId, displayName: "Brother", model: "QL-810W" }, locator: "first" as PrinterLocator };
const profile = { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 };
const document = { uri: "file:///cache/label.png", widthPx: 696, heightPx: 271 };
const current = () => true;
const execution = { isSessionCurrent: () => true, onStage: jest.fn() };
const paper = { format: { widthMm: 62, heightMm: 29 }, profile } as const;
const request = (render: PrintRequest["render"] = async () => ok(document)): PrintRequest => ({ purpose: "product", copies: 1 as CopyCount, render });

const reservedPrint = async (operations: ReturnType<typeof createPrintingOperations>, ...args: Parameters<Awaited<Parameters<ReturnType<typeof createPrintingOperations>["withPrinter"]>[0] extends (s: infer S) => unknown ? S : never>["printDocument"]>) => {
  const reserved = await operations.withPrinter((session) => session.printDocument(...args));
  return reserved.success ? reserved.data : reserved;
};

function setup() {
  const send = jest.fn(async () => ok({ confirmation: "sdk" as const }));
  const remove = jest.fn(async () => ok(undefined));
  const read = jest.fn(async () => ok(null as PrinterSelection | null));
  const write = jest.fn(async () => ok(undefined));
  const deps: PrintingDependencies = {
    adapters: [{ id: "brother" as AdapterId, maxCopies: 99, reservesToPrepare: false, describe: () => ({ model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.40" }, completion: "printed" }), paperFor: () => paper, prepare: async (value) => ok(value), validateSelection: (value) => value.locator === chosen.locator ? ok(undefined) : err({ code: "PRINTER_IDENTITY_MISMATCH" as const, message: "Invalid printer" }), discover: async () => ({ printers: [chosen], problems: [] }), resolve: async (value) => ok({ selection: value, profile }), send }],
    preferences: { read, write }, temporaryDocuments: { remove }, reportDiagnostic: jest.fn(),
  };
  return { operations: createPrintingOperations(deps), send, remove, read, write, deps };
}

test("rejects an invalid printer before making it the active selection", async () => {
  const { operations, write } = setup();
  const invalid = { ...chosen, locator: "bad" as PrinterLocator };
  expect(await operations.selectPrinter(invalid, current)).toMatchObject({ success: false, error: { code: "PRINTER_IDENTITY_MISMATCH" } });
  expect(write).not.toHaveBeenCalled();
  expect(await reservedPrint(operations, request(), execution)).toEqual(ok({ status: "selection-required" }));
});

test("without a platform adapter, printing stops before rendering or reading preferences", async () => {
  const { deps, read } = setup();
  const operations = createPrintingOperations({ ...deps, adapters: [] });
  const render = jest.fn(async () => ok(document));
  expect(await operations.discoverPrinters()).toMatchObject({ printers: [], problems: [{ code: "PRINTING_UNAVAILABLE" }] });
  expect(await reservedPrint(operations, request(render), execution)).toMatchObject({ success: false, error: { code: "PRINTING_UNAVAILABLE", outcome: "not-sent" } });
  expect(render).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

test("asks for a printer before rendering, then sends and removes the image", async () => {
  const { operations, send, remove } = setup();
  const render = jest.fn(async () => ok(document));
  expect(await reservedPrint(operations, request(render), execution)).toEqual(ok({ status: "selection-required" }));
  expect(render).not.toHaveBeenCalled();
  await operations.selectPrinter(chosen, current);
  expect(await reservedPrint(operations, request(render), execution)).toEqual(ok({ status: "completed", printer: chosen.printer, receipt: { confirmation: "sdk" } }));
  expect(render).toHaveBeenCalledWith(profile, paper.format);
  expect(send).toHaveBeenCalledWith({ printer: { selection: chosen, profile }, purpose: "product", document, copies: 1 });
  expect(remove).toHaveBeenCalledWith(document);
});

test("does not send invalid images and still removes them", async () => {
  const { operations, send, remove } = setup();
  await operations.selectPrinter(chosen, current);
  const result = await reservedPrint(operations, request(async () => ok({ ...document, widthPx: 695 })), execution);
  expect(result).toMatchObject({ success: false, error: { code: "RENDER_FAILED", outcome: "not-sent" } });
  expect(send).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledTimes(1);
});

test("rejects an unsupported copy count before rendering", async () => {
  const { operations, send } = setup();
  const render = jest.fn(async () => ok(document));
  await operations.selectPrinter(chosen, current);
  expect(await reservedPrint(operations, { ...request(render), copies: 100 as CopyCount }, execution)).toMatchObject({ success: false, error: { code: "INVALID_COPIES", outcome: "not-sent" } });
  expect(render).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("preserves an uncertain send failure and does not resend", async () => {
  const { deps, remove } = setup();
  const send = jest.fn(async () => err({ code: "COMMUNICATION_FAILED" as const, message: "Connection lost", outcome: "unknown" as const }));
  const operations = createPrintingOperations({ ...deps, adapters: [{ ...deps.adapters[0], send }] });
  await operations.selectPrinter(chosen, current);
  expect(await reservedPrint(operations, request(), execution)).toMatchObject({ success: false, error: { code: "COMMUNICATION_FAILED", outcome: "unknown" } });
  expect(send).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledTimes(1);
});

test("a second operation is refused as busy while the first holds the printer, then the reservation is released", async () => {
  const { deps, remove } = setup();
  let finishFirst!: () => void;
  const firstSend = new Promise<void>((resolve) => { finishFirst = resolve; });
  const send = jest.fn(async () => { await firstSend; return ok({ confirmation: "sdk" as const }); });
  const operations = createPrintingOperations({ ...deps, adapters: [{ ...deps.adapters[0], send }] });
  await operations.selectPrinter(chosen, current);
  const first = reservedPrint(operations, request(), execution);
  const render = jest.fn(async () => ok(document));
  expect(await reservedPrint(operations, request(render), execution)).toMatchObject({ success: false, error: { code: "PRINTER_BUSY", outcome: "not-sent" } });
  expect(render).not.toHaveBeenCalled();
  finishFirst();
  expect(await first).toMatchObject({ success: true, data: { status: "completed" } });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(await reservedPrint(operations, request(), execution)).toMatchObject({ success: true });
});

test("a batch keeps one reservation across several sends and releases it when the callback throws", async () => {
  const { operations, send } = setup();
  await operations.selectPrinter(chosen, current);
  const batch = await operations.withPrinter(async (session) => {
    await session.printDocument(request(), execution);
    await session.printDocument(request(), execution);
    return operations.withPrinter(async () => "nested");
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(batch).toMatchObject({ success: true, data: { success: false, error: { code: "PRINTER_BUSY" } } });
  await expect(operations.withPrinter(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(await operations.withPrinter(async () => "free")).toEqual(ok("free"));
});

test("a thrown cleanup failure cannot turn a confirmed send into a retryable error", async () => {
  const { operations, send, remove, deps } = setup();
  remove.mockRejectedValueOnce(new Error("cache unavailable"));
  await operations.selectPrinter(chosen, current);
  expect(await reservedPrint(operations, request(), execution)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(send).toHaveBeenCalledTimes(1);
  expect(deps.reportDiagnostic).toHaveBeenCalledWith(expect.objectContaining({ code: "CLEANUP_FAILED" }));
});

test("a late preference read cannot replace a new selection", async () => {
  const { deps } = setup();
  let finishRead!: (value: ReturnType<typeof ok<PrinterSelection | null>>) => void;
  const read = () => new Promise<ReturnType<typeof ok<PrinterSelection | null>>>((resolve) => { finishRead = resolve; });
  const operations = createPrintingOperations({ ...deps, preferences: { ...deps.preferences, read } });
  const pending = operations.loadPrinterPreference();
  await operations.selectPrinter(chosen, current);
  finishRead(ok(null));
  await pending;
  const render = jest.fn(async () => ok(document));
  expect(await reservedPrint(operations, request(render), execution)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(render).toHaveBeenCalled();
});

test("quick selections persist in order so the last printer remains saved", async () => {
  const { deps } = setup();
  const second = { ...chosen, locator: "second" as PrinterLocator };
  let finishFirst!: () => void;
  const firstWrite = new Promise<void>((resolve) => { finishFirst = resolve; });
  let persisted: PrinterSelection | null = null;
  const write = jest.fn(async (value: PrinterSelection) => {
    if (value === chosen) await firstWrite;
    persisted = value;
    return ok(undefined);
  });
  const operations = createPrintingOperations({
    ...deps,
    adapters: [{ ...deps.adapters[0], validateSelection: () => ok(undefined) }],
    preferences: { ...deps.preferences, write },
  });
  const first = operations.selectPrinter(chosen, current);
  const latest = operations.selectPrinter(second, current);
  await new Promise((resolve) => setImmediate(resolve));
  expect(write).toHaveBeenCalledTimes(1);
  finishFirst();
  await Promise.all([first, latest]);
  expect(persisted).toBe(second);
});

const printerOf = (id: string, adapterId: string, locator = id): PrinterSelection =>
  ({ printer: { id: id as PrinterId, adapterId: adapterId as AdapterId, displayName: id, model: "unknown" }, locator: locator as PrinterLocator });

/** A second kind of printer, reached by address and checked when it is chosen. */
function otherAdapter(overrides: Partial<PrinterAdapter> = {}): PrinterAdapter {
  return {
    id: "other" as AdapterId, maxCopies: 1, reservesToPrepare: true,
    validateSelection: () => ok(undefined),
    describe: (value) => ({ model: null, connection: { kind: "network", address: value.printer.id.split(":")[1] }, completion: "sent" }),
    paperFor: (purpose) => (purpose === "product" ? null : { format: { widthMm: 100, heightMm: 150 }, profile }),
    discover: async () => ({ printers: [], problems: [] }),
    locate: jest.fn(async (address) => ok(printerOf(`other:${address}`, "other"))),
    prepare: jest.fn(async (value) => ok(value)),
    resolve: async (value) => ok({ selection: value, profile }),
    send: jest.fn(async () => ok({ confirmation: "delivered" as const })),
    ...overrides,
  };
}
function twoAdapters(overrides: Partial<PrinterAdapter> = {}) {
  const base = setup();
  const other = otherAdapter(overrides);
  const operations = createPrintingOperations({ ...base.deps, adapters: [{ ...base.deps.adapters[0], validateSelection: () => ok(undefined) }, other] });
  return { ...base, operations, other };
}
const held = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

test("with one adapter failing, the search returns the printers of the other and the problem", async () => {
  const { operations } = twoAdapters({ discover: async () => { throw new Error("boom"); } });
  const updates: number[] = [];
  const result = await operations.discoverPrinters((discovery) => updates.push(discovery.printers.length));
  expect(result.printers).toEqual([chosen]);
  expect(result.problems).toMatchObject([{ code: "DISCOVERY_FAILED" }]);
  expect(updates.length).toBe(2);
});

test("network printers are reported before the Bluetooth search ends, with Bluetooth problems first", async () => {
  const slow = held();
  const network = printerOf("other:192.168.1.50", "other");
  const { operations } = twoAdapters({ discover: async ({ onUpdate }) => {
    onUpdate({ printers: [network], problems: [{ code: "PERMISSION_DENIED", message: "x" }] });
    await slow.promise;
    return { printers: [network], problems: [{ code: "PERMISSION_DENIED", message: "x" }, { code: "BLUETOOTH_PERMISSION_DENIED", message: "x" }] };
  } });
  const seen: string[][] = [];
  const pending = operations.discoverPrinters((discovery) => seen.push(discovery.printers.map(({ printer }) => printer.id)));
  await new Promise((resolve) => setImmediate(resolve));
  expect(seen.flat()).toContain("other:192.168.1.50");
  slow.release();
  expect((await pending).problems.map(({ code }) => code)).toEqual(["BLUETOOTH_PERMISSION_DENIED", "PERMISSION_DENIED"]);
});

test("a Brother found by both searches appears once, as Brother", async () => {
  const { operations } = twoAdapters({ discover: async () => ({ printers: [printerOf("other:192.168.1.40", "other"), printerOf("other:192.168.1.50", "other")], problems: [] }) });
  expect((await operations.discoverPrinters()).printers.map(({ printer }) => printer.id)).toEqual([chosen.printer.id, "other:192.168.1.50"]);
});

test("reports a missing Wi-Fi once when both searches fail", async () => {
  const base = setup();
  const brother = { ...base.deps.adapters[0], discover: async () => ({ printers: [], problems: [{ code: "DISCOVERY_FAILED" as const, message: "x" }] }) };
  const other = otherAdapter({ discover: async () => ({ printers: [], problems: [{ code: "NO_LOCAL_NETWORK" as const, message: "x" }] }) });
  const operations = createPrintingOperations({ ...base.deps, adapters: [brother, other] });
  expect((await operations.discoverPrinters()).problems.map(({ code }) => code)).toEqual(["NO_LOCAL_NETWORK"]);
});

test("the saved printer keeps the model it reported when a search finds it again", async () => {
  const saved = printerOf("other:192.168.1.50", "other", "saved");
  const base = setup();
  base.read.mockResolvedValue(ok(saved));
  const other = otherAdapter({
    describe: (value) => ({ model: value.locator === "saved" ? "TPL TD402S" : null, connection: { kind: "network", address: "192.168.1.50" }, completion: "sent" }),
    discover: async () => ({ printers: [printerOf("other:192.168.1.50", "other")], problems: [] }),
  });
  const operations = createPrintingOperations({ ...base.deps, adapters: [other] });
  expect((await operations.discoverPrinters()).printers).toEqual([saved]);
});

test("typing the address of the Brother found does not connect to it", async () => {
  const { operations, other } = twoAdapters();
  expect(await operations.findPrinterAt({ address: "192.168.1.40", found: [chosen] })).toMatchObject({ success: false, error: { code: "OTHER_PRINTER_ADDRESS" } });
  expect(await operations.findPrinterAt({ address: "8.8.8.8", found: [] })).toMatchObject({ success: false, error: { code: "NOT_LOCAL_ADDRESS" } });
  expect(other.locate).not.toHaveBeenCalled();
});

test("a typed address is located without saving, and is busy during a print", async () => {
  const { operations, other, write } = twoAdapters();
  expect(await operations.findPrinterAt({ address: " 192,168,1,50 ", found: [] })).toMatchObject({ success: true, data: { printer: { id: "other:192.168.1.50" } } });
  expect(write).not.toHaveBeenCalled();
  await operations.withPrinter(async () => {
    expect(await operations.findPrinterAt({ address: "192.168.1.51", found: [] })).toMatchObject({ success: false, error: { code: "PRINTER_BUSY" } });
  });
  expect(other.locate).toHaveBeenCalledTimes(1);
});

test("an address where nothing responds keeps the previous printer", async () => {
  const { operations, write } = twoAdapters({ locate: async () => err({ code: "PRINTER_NOT_RESPONDING", message: "x" }) });
  await operations.selectPrinter(chosen, current);
  expect(await operations.findPrinterAt({ address: "192.168.1.50", found: [] })).toMatchObject({ success: false, error: { code: "PRINTER_NOT_RESPONDING" } });
  expect(write).toHaveBeenCalledTimes(1);
});

test("a rejected pairing keeps the previous printer and saves nothing", async () => {
  const { operations, write, send } = twoAdapters({ prepare: async () => err({ code: "BLUETOOTH_CONNECTION_FAILED", message: "x" }) });
  await operations.selectPrinter(chosen, current);
  expect(await operations.selectPrinter(printerOf("other:192.168.1.50", "other"), current)).toMatchObject({ success: false, error: { code: "BLUETOOTH_CONNECTION_FAILED" } });
  expect(write).toHaveBeenCalledTimes(1);
  await reservedPrint(operations, request(), execution);
  expect(send).toHaveBeenCalledTimes(1);
});

test("closing the chooser while connecting saves nothing", async () => {
  const connecting = held();
  const { operations, write } = twoAdapters({ prepare: async (value) => { await connecting.promise; return ok(value); } });
  let open = true;
  const pending = operations.selectPrinter(printerOf("other:192.168.1.50", "other"), () => open);
  open = false;
  connecting.release();
  expect(await pending).toMatchObject({ success: false, error: { code: "OPERATION_CANCELLED" } });
  expect(write).not.toHaveBeenCalled();
});

test("choosing a printer that reserves during a print answers busy and saves nothing", async () => {
  const { operations, write, other } = twoAdapters();
  await operations.withPrinter(async () => {
    expect(await operations.selectPrinter(printerOf("other:192.168.1.50", "other"), current)).toMatchObject({ success: false, error: { code: "PRINTER_BUSY" } });
  });
  expect(write).not.toHaveBeenCalled();
  expect(other.prepare).not.toHaveBeenCalled();
});

test("a batch keeps its printer when another one is chosen midway, and the next print uses the new one", async () => {
  const { operations, send } = twoAdapters();
  const second = printerOf("serial-2", "brother", "second");
  await operations.selectPrinter(chosen, current);
  await operations.withPrinter(async (session) => {
    await session.printDocument(request(), execution);
    expect(await operations.selectPrinter(second, current)).toMatchObject({ success: true });
    await session.printDocument(request(), execution);
  });
  await reservedPrint(operations, request(), execution);
  expect(send.mock.calls.map((call) => (call as unknown as [{ printer: { selection: PrinterSelection } }])[0].printer.selection.printer.id))
    .toEqual([chosen.printer.id, chosen.printer.id, second.printer.id]);
});

test("the search receives the printer of the print in progress", async () => {
  const discover = jest.fn(async () => ({ printers: [], problems: [] }));
  const { operations } = twoAdapters({ discover });
  await operations.selectPrinter(chosen, current);
  await operations.withPrinter(async (session) => {
    await session.printDocument(request(), execution);
    await operations.discoverPrinters();
  });
  await operations.discoverPrinters();
  expect(discover.mock.calls.map(([input]: unknown[]) => (input as { inUse: unknown }).inUse)).toEqual([chosen, null]);
});

test("a product label on a printer without its paper is not drawn or sent", async () => {
  const { operations, other } = twoAdapters();
  await operations.selectPrinter(printerOf("other:192.168.1.50", "other"), current);
  const render = jest.fn(async () => ok(document));
  expect(await reservedPrint(operations, request(render), execution)).toMatchObject({ success: false, error: { code: "LABEL_NOT_SUPPORTED_BY_PRINTER", outcome: "not-sent" } });
  expect(render).not.toHaveBeenCalled();
  expect(other.send).not.toHaveBeenCalled();
});

test("loading the saved printer neither searches nor connects", async () => {
  const discover = jest.fn(async () => ({ printers: [], problems: [] }));
  const { operations, other, read } = twoAdapters({ discover });
  read.mockResolvedValue(ok(printerOf("other:192.168.1.50", "other")));
  await operations.loadPrinterPreference();
  expect(discover).not.toHaveBeenCalled();
  expect(other.locate).not.toHaveBeenCalled();
  expect(other.prepare).not.toHaveBeenCalled();
});

test.each([
  ["sent", ok({ confirmation: "sdk" as const })],
  ["rejected", err({ code: "PRINTER_REJECTED" as const, message: "x", outcome: "not-sent" as const })],
  ["uncertain", err({ code: "CONNECTION_LOST" as const, message: "x", outcome: "unknown" as const })],
])("the image is removed after a %s label", async (_name, outcome) => {
  const { deps, remove } = setup();
  const operations = createPrintingOperations({ ...deps, adapters: [{ ...deps.adapters[0], send: async () => outcome }] });
  await operations.selectPrinter(chosen, current);
  await reservedPrint(operations, request(), execution);
  expect(remove).toHaveBeenCalledWith(document);
});

test("the address refreshed during a print replaces the saved one", async () => {
  const { deps, write } = setup();
  const refreshed = { ...chosen, locator: "refreshed" as PrinterLocator };
  const operations = createPrintingOperations({ ...deps, adapters: [{ ...deps.adapters[0], resolve: async () => ok({ selection: refreshed, profile }) }] });
  await operations.selectPrinter(chosen, current);
  await reservedPrint(operations, request(), execution);
  expect(write).toHaveBeenLastCalledWith(refreshed);
});

test("diagnostics carry only codes, outcome, adapter, connection kind and duration", async () => {
  const { deps } = setup();
  const reportDiagnostic = jest.fn();
  const [brother] = deps.adapters;
  const operations = createPrintingOperations({ ...deps, reportDiagnostic,
    adapters: [{ ...brother,
      discover: async () => ({ printers: [], problems: [{ code: "DISCOVERY_FAILED", message: "native text at 192.168.1.40" }, { code: "BLUETOOTH_PERMISSION_DENIED", message: "denied" }] }),
      send: async () => err({ code: "CONNECTION_LOST", message: "native text at 192.168.1.40", outcome: "unknown" }),
    }],
    temporaryDocuments: { remove: async () => err({ code: "CLEANUP_FAILED", message: "file:///cache/yoyos-label-1.png" }) },
  });
  await operations.discoverPrinters();
  await operations.selectPrinter(chosen, current);
  await reservedPrint(operations, request(), execution);
  expect(reportDiagnostic.mock.calls.map(([entry]) => entry)).toEqual([
    { event: "printer_discovery_failed", code: "DISCOVERY_FAILED", adapterId: "brother" },
    { event: "label_send_failed", code: "CONNECTION_LOST", outcome: "unknown", adapterId: "brother", connectionKind: "wifi", durationMs: expect.any(Number) },
    { event: "print_document_cleanup_failed", code: "CLEANUP_FAILED" },
  ]);
});

test("the discovery diagnostic names the adapter whose problem is reported", async () => {
  const { deps } = setup();
  const reportDiagnostic = jest.fn();
  const [brother] = deps.adapters;
  const failing = (id: string, ...codes: ("DISCOVERY_FAILED" | "NO_LOCAL_NETWORK")[]) => ({ ...brother, id: id as AdapterId,
    discover: async () => ({ printers: [], problems: codes.map((code) => ({ code, message: code })) }) });
  const operations = createPrintingOperations({ ...deps, reportDiagnostic, adapters: [failing("brother", "DISCOVERY_FAILED"), failing("tspl", "DISCOVERY_FAILED", "NO_LOCAL_NETWORK")] });
  await operations.discoverPrinters();
  expect(reportDiagnostic.mock.calls.map(([{ code, adapterId }]) => [code, adapterId])).toEqual([["DISCOVERY_FAILED", "tspl"], ["NO_LOCAL_NETWORK", "tspl"]]);
});
