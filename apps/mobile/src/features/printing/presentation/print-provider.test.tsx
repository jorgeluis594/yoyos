import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Platform } from "react-native";
import { err, ok } from "@shared/functional";
import { Button } from "@mobile/components/ui/button";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrintingDependencies } from "@mobile/features/printing/application/contracts";
import { type AdapterId, type CopyCount, type PrinterId, type PrinterLocator, type PrinterSelection, type RenderProfile } from "@mobile/features/printing/domain/printing";
import { PrintProvider, usePrint, type PrintWork } from "@mobile/features/printing/presentation/print-provider";
import { Colors } from "@mobile/constants/theme";
import i18n from '@mobile/i18n';

const mockDiscover = jest.fn();
const mockPrepare = jest.fn();
const mockSave = jest.fn();
const mockLoad = jest.fn();
const mockClean = jest.fn();
const mockFind = jest.fn();
const mockDescribe = jest.fn();
const mockPaperFor = jest.fn();
const mockPrinter = { model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.40" }, completion: "printed" } as const;
let mockAccessState = { status: "ready", user: { id: "user" }, company: { id: "company" } };
let mockScheme: "light" | "dark" = "light";
jest.mock("@mobile/hooks/use-color-scheme", () => ({ useColorScheme: () => mockScheme }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({
  useAccess: () => ({ state: mockAccessState }),
}));
jest.mock("@mobile/composition/branches", () => ({ useSignedInAccount: () => "company:user" }));
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useCan: (permission: string) => permission === "orders.dispatch" }));
const mockChoose = jest.fn();
jest.mock("@mobile/features/printing/composition", () => ({
  chooseProductPrinter: (...args: unknown[]) => mockChoose(...args),
  printing: {
    loadPhonePrinter: (...args: unknown[]) => mockLoad(...args),
    discoverPrinters: (...args: unknown[]) => mockDiscover(...args),
    prepareChoice: (...args: unknown[]) => mockPrepare(...args),
    savePhonePrinter: (...args: unknown[]) => mockSave(...args),
    findPrinterAt: (...args: unknown[]) => mockFind(...args),
    describe: (selection: unknown) => mockDescribe(selection),
    paperFor: (...args: unknown[]) => mockPaperFor(...args),
  },
  cleanOldPrintDocuments: (...args: unknown[]) => mockClean(...args),
}));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

const attempt = (run: PrintWork) => ({ run });

const originalPlatform = Platform.OS;
beforeEach(() => { Platform.OS = "android"; mockScheme = "light"; mockDiscover.mockReset(); mockPrepare.mockReset().mockImplementation(async (value) => ({ success: true, data: value })); mockSave.mockReset().mockImplementation(async (selection) => ({ selection, persistence: { status: "saved" } })); mockLoad.mockReset().mockResolvedValue({ success: true, data: null }); mockClean.mockReset().mockResolvedValue({ success: true, data: undefined }); mockFind.mockReset(); mockDescribe.mockReset().mockImplementation((selection: PrinterSelection) => ({ ...mockPrinter, model: selection.printer.displayName })); mockPaperFor.mockReset().mockReturnValue({ format: { widthMm: 62, heightMm: 29 } }); mockAccessState = { status: "ready", user: { id: "user" }, company: { id: "company" } }; });
afterEach(() => { Platform.OS = originalPlatform; });

test("print failure notice uses the active card color", async () => {
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(async () => ({ status: "failed", message: "Sin conexión", outcome: "unknown", printerSource: "phone" })))}>Print</Button>;
  }
  const view = render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Sin conexión");
  expect(screen.getByTestId("print-notice").props.style[0].backgroundColor).toBe(Colors.light.backgroundElement);
  mockScheme = "dark";
  view.rerender(<PrintProvider><Controls /></PrintProvider>);
  expect(screen.getByTestId("print-notice").props.style[0].backgroundColor).toBe(Colors.dark.backgroundElement);
});

test('print notice translates its actions to Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(async () => ({ status: 'failed', message: 'Falha', outcome: 'unknown', printerSource: 'phone' })))}>Print</Button>;
  }
  try {
    const view = render(<PrintProvider><Controls /></PrintProvider>);
    fireEvent.press(screen.getByText('Print'));
    await screen.findByText('A impressão não foi concluída');
    expect(screen.getByRole('button', { name: 'Escolher impressora' })).toBeTruthy();
    view.unmount();
  } finally {
    await i18n.changeLanguage('es');
  }
});

test("cleans old documents once at app startup, not on a session change", async () => {
  const { rerender } = render(<PrintProvider><Button onPress={() => {}}>Ready</Button></PrintProvider>);
  expect(mockClean).toHaveBeenCalledTimes(1);
  mockAccessState = { ...mockAccessState, company: { id: "second" } };
  rerender(<PrintProvider><Button onPress={() => {}}>Ready</Button></PrintProvider>);
  expect(mockClean).toHaveBeenCalledTimes(1);
});

test("a late earlier result cannot replace the latest print notice", async () => {
  const older = deferred<Awaited<ReturnType<PrintWork>>>();
  const newer = deferred<Awaited<ReturnType<PrintWork>>>();
  function Controls() {
    const print = usePrint();
    return <><Button onPress={() => print.startAttempt(attempt(() => older.promise))}>Older</Button><Button onPress={() => print.startAttempt(attempt(() => newer.promise))}>Newer</Button></>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Older"));
  fireEvent.press(screen.getByText("Newer"));
  await act(async () => newer.resolve({ status: "completed" }));
  expect(screen.getByText("Impresión enviada")).toBeTruthy();
  await act(async () => older.resolve({ status: "failed", message: "old failure", outcome: "unknown", printerSource: "phone" }));
  expect(screen.queryByText("old failure")).toBeNull();
  expect(screen.getByText("Impresión enviada")).toBeTruthy();
});

test("signing out invalidates pending work and discards its late result", async () => {
  const pending = deferred<Awaited<ReturnType<PrintWork>>>();
  let execution!: Parameters<PrintWork>[0];
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt((current) => { execution = current; return pending.promise; }))}>Print</Button>;
  }
  const { rerender } = render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  expect(execution.isSessionCurrent()).toBe(true);
  mockAccessState = { ...mockAccessState, status: "signed-out" };
  rerender(<PrintProvider><Controls /></PrintProvider>);
  expect(execution.isSessionCurrent()).toBe(false);
  await act(async () => pending.resolve({ status: "failed", message: "old failure", outcome: "unknown", printerSource: "phone" }));
  mockAccessState = { ...mockAccessState, status: "ready" };
  rerender(<PrintProvider><Controls /></PrintProvider>);
  expect(screen.queryByText("old failure")).toBeNull();
  expect(screen.queryByText("Reintentar")).toBeNull();
});

test("navigation preserves a pending print and dismissing its notice ignores a late result", async () => {
  const first = deferred<Awaited<ReturnType<PrintWork>>>();
  const second = deferred<Awaited<ReturnType<PrintWork>>>();
  function Screen({ route }: { route: string }) {
    const print = usePrint();
    return <>
      <Button onPress={() => print.startAttempt(attempt(() => first.promise))}>{route}</Button>
      <Button onPress={() => print.startAttempt(attempt(() => second.promise))}>Another print</Button>
    </>;
  }
  const { rerender } = render(<PrintProvider><Screen route="Catalog" /></PrintProvider>);
  fireEvent.press(screen.getByText("Catalog"));
  expect(screen.getByText("Preparando impresión")).toBeTruthy();
  rerender(<PrintProvider><Screen route="Detail" /></PrintProvider>);
  expect(screen.getByText("Detail")).toBeTruthy();
  expect(screen.getByText("Preparando impresión")).toBeTruthy();
  await act(async () => first.resolve({ status: "completed" }));
  expect(screen.getByText("Impresión enviada")).toBeTruthy();
  fireEvent.press(screen.getByText("Another print"));
  fireEvent.press(screen.getByText("Cerrar"));
  await act(async () => second.resolve({ status: "failed", message: "late failure", outcome: "unknown", printerSource: "phone" }));
  expect(screen.queryByText("late failure")).toBeNull();
  expect(screen.queryByText("Reintentar")).toBeNull();
});

test("choosing a discovered printer resumes the pending print", async () => {
  const candidate = { printer: { id: "serial:1", displayName: "Brother QL-810W", adapterId: "brother", model: "QL-810W" }, locator: "locator" };
  mockDiscover.mockResolvedValue({ printers: [candidate], problems: [] });
  const work = jest.fn<ReturnType<PrintWork>, Parameters<PrintWork>>()
    .mockResolvedValueOnce({ status: "selection-required" })
    .mockResolvedValueOnce({ status: "completed" });
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(work))}>Print</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  await waitFor(() => expect(screen.getByText("Brother QL-810W")).toBeTruthy());
  fireEvent.press(screen.getByText("Brother QL-810W"));
  await waitFor(() => expect(screen.getByText("Impresión enviada")).toBeTruthy());
  expect(work).toHaveBeenCalledTimes(2);
});

test("changing printer after an uncertain failure waits for duplicate confirmation", async () => {
  const candidate = { printer: { id: "serial:1", displayName: "Brother QL-810W", adapterId: "brother", model: "QL-810W" }, locator: "locator" };
  mockDiscover.mockResolvedValue({ printers: [candidate], problems: [] });
  const work = jest.fn<ReturnType<PrintWork>, Parameters<PrintWork>>()
    .mockResolvedValueOnce({ status: "failed", message: "Connection lost", outcome: "unknown", printerSource: "phone" })
    .mockResolvedValueOnce({ status: "completed" });
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(work))}>Print</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Connection lost");
  fireEvent.press(screen.getByText("Elegir impresora"));
  await screen.findByText("Brother QL-810W");
  fireEvent.press(screen.getByText("Brother QL-810W"));
  await waitFor(() => expect(screen.getByText("Confirma que deseas repetir aunque podrían salir duplicados.")).toBeTruthy());
  expect(work).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText("Confirmar repetición"));
  await screen.findByText("Impresión enviada");
  expect(work).toHaveBeenCalledTimes(2);
});

test("selection and printer change preserve the label and copies while rendering for each profile", async () => {
  const first: PrinterSelection = { printer: { id: "serial:1" as PrinterId, adapterId: "brother" as AdapterId, displayName: "Brother A", model: "QL-810W" }, locator: "first" as PrinterLocator };
  const second: PrinterSelection = { printer: { id: "serial:2" as PrinterId, adapterId: "brother" as AdapterId, displayName: "Brother B", model: "QL-810W" }, locator: "second" as PrinterLocator };
  const firstProfile = { widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 };
  const secondProfile = { widthPx: 928, heightPx: 361, dpiX: 400, dpiY: 400 };
  const send = jest.fn(async ({ printer }: Parameters<PrintingDependencies["adapters"][number]["send"]>[0]) =>
    printer.selection.printer.id === first.printer.id
      ? err({ code: "COMMUNICATION_FAILED" as const, message: "Connection lost", outcome: "unknown" as const })
      : ok({ confirmation: "sdk" as const }));
  const dependencies: PrintingDependencies = {
    adapters: [{ id: "brother" as AdapterId, maxCopies: 99, reservesToPrepare: false, validateSelection: () => ok(undefined), describe: () => mockPrinter, prepare: async (value) => ok(value), canConnect: () => true, connect: async () => ok(undefined), toLabelPrinter: () => null, fromLabelPrinter: () => null,
      paperFor: () => ({ format: { widthMm: 62, heightMm: 29 }, profile: firstProfile }), discover: async () => ({ printers: [first, second], problems: [] }), resolve: async (selection) => ok({ selection, profile: selection.printer.id === first.printer.id ? firstProfile : secondProfile }), send }],
    preferences: { read: async () => ok(null), write: async () => ok(undefined) },
    temporaryDocuments: { remove: async () => ok(undefined) }, reportDiagnostic: jest.fn(), refreshStoreAddress: async () => undefined,
  };
  const operations = createPrintingOperations(dependencies);
  mockLoad.mockImplementation(operations.loadPhonePrinter);
  mockDescribe.mockImplementation((selection: PrinterSelection) => ({ ...mockPrinter, model: selection.printer.displayName }));
  mockPaperFor.mockImplementation(operations.paperFor);
  mockDiscover.mockImplementation(operations.discoverPrinters);
  mockPrepare.mockImplementation(operations.prepareChoice);
  mockSave.mockImplementation(operations.savePhonePrinter);
  const label = "saved variant QR";
  const renderDocument = jest.fn(async (_content: string, profile: RenderProfile) => ok({ uri: `file:///label-${profile.widthPx}.png`, widthPx: profile.widthPx, heightPx: profile.heightPx }));
  const work: PrintWork = async (execution) => {
    const saved = await operations.phonePrinter();
    if (!saved.success || !saved.data) return { status: "selection-required" };
    const reserved = await operations.withPrinter({ source: "phone", selection: saved.data }, (session) => session.printDocument({ purpose: "product", copies: 3 as CopyCount, render: (profile) => renderDocument(label, profile) }, execution));
    if (!reserved.success) return { status: "failed", message: reserved.error.message, outcome: reserved.error.outcome, printerSource: "phone" };
    const result = reserved.data;
    if (!result.success) return { status: "failed", message: result.error.message, outcome: result.error.outcome, printerSource: "phone" };
    return { status: "completed" };
  };
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(work))}>Print</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  fireEvent.press(await screen.findByText("Brother A"));
  await screen.findByText("Connection lost");
  expect(screen.getByText("Es posible que hayan salido algunas etiquetas. Revisa la impresora antes de repetir.")).toBeTruthy();
  fireEvent.press(screen.getByText("Elegir impresora"));
  fireEvent.press(await screen.findByText("Brother B"));
  await screen.findByText("Confirma que deseas repetir aunque podrían salir duplicados.");
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText("Confirmar repetición"));
  await screen.findByText("Impresión enviada");
  expect(renderDocument.mock.calls).toEqual([[label, firstProfile], [label, secondProfile]]);
  expect(send.mock.calls.map(([request]) => [request.printer.selection.printer.id, request.copies, request.document.widthPx])).toEqual([[first.printer.id, 3, 696], [second.printer.id, 3, 928]]);
});

test("a late preference read cannot replace a newly selected printer", async () => {
  const pending = deferred<{ success: false; error: { code: string; message: string } }>();
  mockLoad.mockReturnValue(pending.promise);
  const candidate = { printer: { id: "serial:1", displayName: "Brother QL-810W", adapterId: "brother", model: "QL-810W" }, locator: "locator" };
  mockDiscover.mockResolvedValue({ printers: [candidate], problems: [] });
  function Controls() {
    const print = usePrint();
    return <Button onPress={print.showPrinterPicker}>Choose</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Choose"));
  fireEvent.press(await screen.findByText("Brother QL-810W"));
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith(candidate));
  await act(async () => { await Promise.resolve(); });
  await act(async () => pending.resolve({ success: false, error: { code: "PREFERENCE_READ_FAILED", message: "old read" } }));
  fireEvent.press(screen.getByText("Choose"));
  await waitFor(() => expect(mockDiscover).toHaveBeenCalledTimes(2));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByText("Actual: Brother QL-810W · 192.168.1.40")).toBeTruthy();
  expect(screen.queryByText("No se pudo recuperar la impresora guardada. Puedes elegirla de nuevo.")).toBeNull();
});

test("an old printer search cannot replace a newer picker result", async () => {
  const older = { printer: { id: "serial:old", displayName: "Brother vieja", adapterId: "brother", model: "QL-810W" }, locator: "old" };
  const newer = { printer: { id: "serial:new", displayName: "Brother nueva", adapterId: "brother", model: "QL-810W" }, locator: "new" };
  const first = deferred<{ printers: typeof older[]; problems: never[] }>();
  const second = deferred<{ printers: typeof newer[]; problems: never[] }>();
  mockDiscover.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  function Controls() {
    const print = usePrint();
    return <Button onPress={print.showPrinterPicker}>Choose</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Choose"));
  fireEvent.press(screen.getByText("Cancelar"));
  fireEvent.press(screen.getByText("Choose"));
  await act(async () => second.resolve({ printers: [newer], problems: [] }));
  expect(screen.getByText("Brother nueva")).toBeTruthy();
  await act(async () => first.resolve({ printers: [older], problems: [] }));
  expect(screen.getByText("Brother nueva")).toBeTruthy();
  expect(screen.queryByText("Brother vieja")).toBeNull();
});

test.each(["store", null] as const)("a failed label of the %s printer is retried without offering to choose one", async (printerSource) => {
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(async () => ({ status: "failed", message: "Sin conexión", outcome: "not-sent", printerSource })))}>Print</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Sin conexión");
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Elegir impresora" })).toBeNull();
});

test("a label asks for the printer of the person who prints it", async () => {
  mockChoose.mockResolvedValue({ success: true, data: null });
  function Controls() {
    const print = usePrint();
    return <Button onPress={() => print.startAttempt(attempt(async (_execution, choosePrinter) => { await choosePrinter(); return { status: "completed" }; }))}>Print</Button>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Impresión enviada");
  expect(mockChoose).toHaveBeenCalledWith({ account: "company:user", dispatches: true, everyBranch: false });
});
