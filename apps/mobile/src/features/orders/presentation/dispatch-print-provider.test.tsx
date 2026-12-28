import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Modal as NativeModal, Platform } from "react-native";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { Modal } from "@mobile/components/ui/modal";
import { DispatchPrintProvider, useDispatchPrint, type OpenDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-provider";
import { progressText } from "@mobile/features/orders/presentation/dispatch-print-text";
import { translations } from "@mobile/features/orders/presentation/translations";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, SendError } from "@mobile/features/printing/application/contracts";
import type { AdapterId, LabelPaper, PrinterId, PrinterLocator, PrinterSelection, PrintReceipt } from "@mobile/features/printing/domain/printing";
import i18n from "@mobile/i18n";

type Printing = ReturnType<typeof createPrintingOperations>;
let mockPrinting: Printing;
let mockPath = "/orders";
let mockUsability = "usable";
const mockPush = jest.fn();
const mockToast = jest.fn();
const mockDeps = {
  readCurrentBranch: jest.fn(), forgetBranch: jest.fn(async () => undefined), rememberBranch: jest.fn(async () => undefined),
  readStorePrinter: jest.fn(), readSender: jest.fn(), readOrder: jest.fn(),
};
let mockSends: Result<PrintReceipt, SendError>[] = [];
let mockSent: string[] = [];
/** Holds the next send until the test releases it. */
let mockGate: Promise<void> | null = null;

jest.mock("@mobile/features/orders/composition-dispatch-printing", () => ({ dispatchPrinting: {
  readCurrentBranch: (...args: unknown[]) => mockDeps.readCurrentBranch(...args),
  forgetBranch: (...args: unknown[]) => (mockDeps.forgetBranch as jest.Mock)(...args),
  rememberBranch: (...args: unknown[]) => (mockDeps.rememberBranch as jest.Mock)(...args),
  readStorePrinter: (...args: unknown[]) => mockDeps.readStorePrinter(...args),
  readSender: () => mockDeps.readSender(),
  readOrder: (...args: unknown[]) => mockDeps.readOrder(...args),
  usability: () => mockUsability,
  paperFor: (printer: PrinterSelection) => mockPrinting.paperFor(printer, "dispatch"),
  createFit: async () => () => true,
  reserve: (...args: Parameters<Printing["withPrinter"]>) => mockPrinting.withPrinter(...args),
  render: async (label: { orderNumber: number }, profile: { widthPx: number; heightPx: number }) =>
    ({ success: true, data: { uri: `file:///${label.orderNumber}`, widthPx: profile.widthPx, heightPx: profile.heightPx } }),
} }));
jest.mock("@mobile/features/printing/composition", () => ({ printing: { describe: (printer: PrinterSelection) => mockPrinting.describe(printer) } }));
jest.mock("@mobile/features/printing/ui-composition", () => {
  const { Pressable, Text, View } = jest.requireActual("react-native");
  return {
    ...jest.requireActual("@mobile/features/printing/presentation/printer-text"),
    PrintNoticeSlot: ({ children }: { children: unknown }) => children,
    StorePrinterPicker: ({ notice, onClose, branch }: { notice: (savePending: boolean) => React.ReactNode; onClose: (chosen: PrinterSelection | null) => void; branch: { name: string | null } }) => <View>
      <Text>Impresora de la tienda{branch.name ? ` de ${branch.name}` : ""}</Text>
      {notice(false)}
      <Pressable accessibilityRole="button" onPress={() => onClose(mockPrinter("b"))}><Text>Elegir otra</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => onClose(null)}><Text>Cancelar</Text></Pressable>
    </View>,
  };
});
jest.mock("@mobile/features/branches/ui-composition", () => jest.requireActual("@mobile/features/branches/presentation/place-sheet"));
jest.mock("@mobile/composition/branches", () => ({ useSignedInAccount: () => "c1:u1" }));
jest.mock("@mobile/features/users/ui-composition", () => ({ useCan: () => false }));
jest.mock("@mobile/components/ui/toast", () => ({ useToast: () => mockToast }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), usePathname: () => mockPath }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const mockPrinter = (id: string): PrinterSelection => ({ printer: { id: id as PrinterId, adapterId: "tspl" as AdapterId, displayName: id, model: "XP-420B" }, locator: id as PrinterLocator });
const paper: LabelPaper = { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203, dpiY: 203 } };
const adapter: PrinterAdapter = {
  id: "tspl" as AdapterId, maxCopies: 99, reservesToPrepare: false, validateSelection: () => ok(undefined), paperFor: () => paper,
  describe: (printer) => ({ model: "Xprinter XP-420B", connection: { kind: "network", address: printer.locator === "b" ? "192.168.1.60" : "192.168.1.50" }, completion: "sent" }),
  discover: async () => ({ printers: [], problems: [] }), prepare: async (value) => ok(value), canConnect: () => true, connect: async () => ok(undefined),
  toLabelPrinter: () => null, fromLabelPrinter: () => null, resolve: async (selection) => ok({ selection, profile: paper.profile }),
  send: async ({ printer, document }) => {
    await mockGate;
    const result = mockSends.shift() ?? ok({ confirmation: "delivered" as const });
    if (result.success) mockSent.push(`${printer.selection.locator}:${document.uri.slice("file:///".length)}`);
    return result;
  },
};
const surco = { id: "b1", name: "Surco" };
const miraflores = { id: "b2", name: "Miraflores" };
const order = (number: number, phone = "999") => ({ id: String(number), number, status: "active", cancelled: false, scheduledDispatchDate: null,
  delivery: { method: "home", recipient: { name: `Cliente ${number}`, phone, identity: { kind: "absent" } },
    destination: { address: "Av. 1", department: "Lima", province: "Lima", district: "Miraflores", instructions: null } } });
let asked: { id: string; number: number }[] = [];
let options: OpenDispatchPrint | undefined;
let otherSheet = false;
const select = (count: number, withoutPhone: number[] = []) => {
  asked = Array.from({ length: count }, (_, index) => ({ id: String(index + 1), number: index + 1 }));
  mockDeps.readOrder.mockImplementation(async (id: string) => ok(order(Number(id), withoutPhone.includes(Number(id)) ? "" : "999")));
};
const fail = (code: SendError["code"], outcome: SendError["outcome"] = "not-sent") => err<SendError>({ code, message: "technical", outcome });
const gate = () => {
  let release: () => void = () => undefined;
  mockGate = new Promise<void>((resolve) => { release = resolve; });
  return async () => { mockGate = null; await act(async () => { release(); }); };
};

function Screen() {
  const { open, show, active } = useDispatchPrint();
  const { Pressable, Text } = jest.requireActual("react-native");
  return <>
    <Pressable accessibilityRole="button" onPress={() => open(asked, options)}><Text>imprimir</Text></Pressable>
    <Pressable accessibilityRole="button" onPress={show}><Text>{active ? "activa" : "libre"}</Text></Pressable>
    <Modal visible={otherSheet}>{null}</Modal>
  </>;
}
const tree = () => <DispatchPrintProvider><Screen /></DispatchPrintProvider>;
const press = async (text: string) => { await act(async () => { fireEvent.press(screen.getByText(text)); }); };
const sheetOpen = () => screen.UNSAFE_getAllByType(NativeModal)[1].props.visible as boolean;
const card = () => screen.queryByTestId("dispatch-print-card");

const platform = Platform.OS;
beforeEach(async () => {
  jest.clearAllMocks(); mockSends = []; mockSent = []; mockGate = null; mockPath = "/orders"; mockUsability = "usable"; options = undefined; otherSheet = false;
  Platform.OS = "android";
  await i18n.changeLanguage("es");
  mockPrinting = createPrintingOperations({ adapters: [adapter], preferences: { read: async () => ok(null), write: async () => ok(undefined) },
    temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn() });
  mockDeps.readCurrentBranch.mockResolvedValue(ok({ kind: "off" }));
  mockDeps.readStorePrinter.mockResolvedValue(ok({ branch: null, printer: mockPrinter("a") }));
  mockDeps.readSender.mockResolvedValue(ok({ name: "Tienda", phone: null }));
  select(1);
});
afterEach(() => { cleanup(); Platform.OS = platform; });

test("prints on one tap and ends with the toast, without a sheet", async () => {
  select(12);
  render(tree());
  await press("imprimir");
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ tone: "success", message: "12 rótulos enviados. Revisa que hayan salido." }));
  expect(mockSent).toHaveLength(12);
  expect(sheetOpen()).toBe(false);
  expect(card()).toBeNull();
  expect(screen.getByText("libre")).toBeTruthy();
});

test("a second tap while printing starts nothing, and the card shows the progress and the printer", async () => {
  select(2);
  const release = gate();
  render(tree());
  await press("imprimir");
  await press("imprimir");
  expect(screen.getByText("0 de 2 rótulos enviados")).toBeTruthy();
  expect(screen.getByText("Xprinter XP-420B · 192.168.1.50")).toBeTruthy();
  await release();
  await waitFor(() => expect(mockSent).toEqual(["a:1", "a:2"]));
  expect(mockDeps.readSender).toHaveBeenCalledTimes(1);
});

test("clears the selection when the first label is sent, once", async () => {
  select(3);
  const onFirstLabel = jest.fn();
  options = { onFirstLabel };
  mockSends = [ok({ confirmation: "delivered" }), fail("COVER_OPEN")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Cierra la tapa de la impresora."));
  await press("Continuar");
  await waitFor(() => expect(mockSent).toHaveLength(3));
  expect(onFirstLabel).toHaveBeenCalledTimes(1);
});

test("keeps the selection when nothing was sent, and closing the dialog ends the print", async () => {
  const onFirstLabel = jest.fn();
  options = { onFirstLabel };
  mockSends = [fail("PRINTER_NOT_RESPONDING")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("No pudimos conectar con Xprinter XP-420B · 192.168.1.50. Revisa que esté encendida, cerca y que no la esté usando otro teléfono."));
  expect(sheetOpen()).toBe(true);
  await press("Cancelar");
  expect(card()).toBeNull();
  expect(screen.getByText("libre")).toBeTruthy();
  expect(onFirstLabel).not.toHaveBeenCalled();
});

test("Reintentar sends on the same printer, and another printer chosen in the dialog sends what is pending", async () => {
  select(3);
  mockSends = [ok({ confirmation: "delivered" }), fail("CONNECTION_FAILED"), fail("CONNECTION_FAILED")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Reintentar"));
  await press("Reintentar");
  await waitFor(() => screen.getByText("Reintentar"));
  expect(mockDeps.readStorePrinter).toHaveBeenCalledTimes(2);
  await press("Elegir otra");
  await waitFor(() => expect(mockSent).toEqual(["a:1", "b:2", "b:3"]));
  expect(mockDeps.readStorePrinter).toHaveBeenCalledTimes(2);
});

test("opens by itself on the screen of origin, and shows the card on another screen or over an open sheet", async () => {
  mockDeps.readStorePrinter.mockResolvedValue(ok({ branch: null, printer: null }));
  for (const elsewhere of [() => { mockPath = "/chats/1"; }, () => { otherSheet = true; }]) {
    mockPath = "/orders"; otherSheet = false;
    const release = (() => { let go: () => void = () => undefined; const wait = new Promise<void>((resolve) => { go = resolve; }); return { wait, go: () => go() }; })();
    mockDeps.readSender.mockImplementation(async () => { await release.wait; return ok({ name: "Tienda", phone: null }); });
    const view = render(tree());
    await press("imprimir");
    elsewhere();
    view.rerender(tree());
    await act(async () => { release.go(); });
    await waitFor(() => screen.getByText("La impresión necesita tu atención."));
    expect(sheetOpen()).toBe(false);
    await press("Ver tanda");
    expect(sheetOpen()).toBe(true);
    expect(screen.getByText("Tu tienda todavía no tiene impresora. Elige una y se imprimirá lo pendiente.")).toBeTruthy();
    view.unmount();
  }
});

test("from a new sale the saved order is the screen of origin", async () => {
  mockPath = "/orders/new";
  options = { origin: "/orders/1" };
  mockDeps.readStorePrinter.mockResolvedValue(ok({ branch: null, printer: null }));
  const view = render(tree());
  await press("imprimir");
  mockPath = "/orders/1";
  view.rerender(tree());
  await waitFor(() => expect(sheetOpen()).toBe(true));
});

test("tells the orders left out, and tapping a row ends the print and opens the order, which can be printed again", async () => {
  select(3, [2]);
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("2 rótulos enviados. Revisa que hayan salido."));
  expect(screen.getByText("1 pedido no se imprimió.")).toBeTruthy();
  expect(screen.getByText("Faltan datos: teléfono")).toBeTruthy();
  expect(mockToast).not.toHaveBeenCalled();
  await press("#2");
  expect(mockPush).toHaveBeenCalledWith("/orders/2");
  expect(screen.getByText("libre")).toBeTruthy();
  await press("imprimir");
  await waitFor(() => expect(mockSent).toHaveLength(4));
});

test("a single order that cannot be printed offers Ver pedido only from the list", async () => {
  select(1, [1]);
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("No se imprimió el rótulo del pedido #1."));
  expect(screen.getByText("Ver pedido")).toBeTruthy();
  await press("Cerrar");
  options = { origin: "/orders/1" };
  mockPath = "/orders/1";
  screen.rerender(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("No se imprimió el rótulo del pedido #1."));
  expect(screen.queryByText("Ver pedido")).toBeNull();
});

test("a printer that cannot be read after some labels were sent does not say that nothing was printed", async () => {
  select(2);
  mockSends = [ok({ confirmation: "delivered" }), fail("COVER_OPEN")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Continuar"));
  mockDeps.readStorePrinter.mockResolvedValueOnce(err({ code: "STORE_PRINTER_UNREADABLE", message: "x" }));
  await press("Continuar");
  await waitFor(() => screen.getByText("No pudimos leer los datos para imprimir."));
  await press("Reintentar");
  await waitFor(() => expect(mockSent).toHaveLength(2));
});

test("a failed read before anything says that nothing was printed", async () => {
  mockDeps.readSender.mockResolvedValue(err({ code: "NETWORK", message: "offline" }));
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("No pudimos leer los datos para imprimir. No se imprimió nada."));
  expect(screen.queryByText("Descartar tanda")).toBeNull();
});

test("asks for the branch once, remembers it and continues", async () => {
  mockDeps.readCurrentBranch.mockResolvedValue(ok({ kind: "ask", options: [surco, miraflores] }));
  mockDeps.readStorePrinter.mockResolvedValue(ok({ branch: surco, printer: mockPrinter("a") }));
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("¿En qué sucursal estás?"));
  await press("Surco");
  await waitFor(() => expect(mockSent).toEqual(["a:1"]));
  expect(mockDeps.rememberBranch).toHaveBeenCalledWith("c1:u1", "b1");
  expect(mockDeps.readStorePrinter).toHaveBeenCalledWith("b1");
});

test("a seller without a branch prints nothing and is told who can help", async () => {
  mockDeps.readCurrentBranch.mockResolvedValue(ok({ kind: "none" }));
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("No tienes una sucursal asignada."));
  expect(screen.getByText("Pídeselo a quien administra la tienda.")).toBeTruthy();
  expect(mockDeps.readOrder).not.toHaveBeenCalled();
  expect(mockSent).toEqual([]);
});

test("changing the branch in the setup dialog prints on that branch's printer", async () => {
  mockDeps.readCurrentBranch.mockResolvedValue(ok({ kind: "at", branch: miraflores, options: [surco, miraflores] }));
  mockDeps.readStorePrinter.mockImplementation(async (branchId: string) => ok(branchId === "b1"
    ? { branch: surco, printer: mockPrinter("a") } : { branch: miraflores, printer: null }));
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Miraflores todavía no tiene impresora. Elige una y se imprimirá lo pendiente."));
  await press("Cambiar");
  await press("Surco");
  await waitFor(() => expect(mockSent).toEqual(["a:1"]));
  expect(mockDeps.rememberBranch).toHaveBeenCalledWith("c1:u1", "b1");
});

test("Detener tanda opens the sheet from the card, and Continuar sends the rest", async () => {
  select(3);
  const release = gate();
  mockPath = "/orders";
  const view = render(tree());
  await press("imprimir");
  mockPath = "/products";
  view.rerender(tree());
  await press("Detener tanda");
  expect(sheetOpen()).toBe(true);
  expect(screen.getByText("Deteniendo. Se termina el rótulo actual.")).toBeTruthy();
  await release();
  await waitFor(() => screen.getByText("Tanda detenida."));
  expect(mockSent).toEqual(["a:1"]);
  await press("Continuar");
  await waitFor(() => expect(mockSent).toEqual(["a:1", "a:2", "a:3"]));
});

test("closing a stopped batch keeps the card, and Descartar tanda lists what was not sent", async () => {
  select(3);
  mockSends = [ok({ confirmation: "delivered" }), fail("COVER_OPEN")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Continuar"));
  await act(async () => { fireEvent.press(screen.getByTestId("dispatch-sheet-close")); });
  expect(screen.getByText("Tanda detenida. 1 de 3 rótulos enviados.")).toBeTruthy();
  await press("Ver tanda");
  await press("Descartar tanda");
  expect(screen.getByText("2 pedidos no se imprimieron.")).toBeTruthy();
  expect(screen.getAllByText("No enviado")).toHaveLength(2);
});

test("an uncertain label offers Ya salió and Reenviar and keeps Continuar off until decided", async () => {
  select(2);
  mockSends = [fail("CONNECTION_LOST", "unknown")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Resultado incierto"));
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  expect(screen.queryByText("Elegir otra")).toBeNull();
  await press("Ya salió");
  await press("Continuar");
  await waitFor(() => expect(mockSent).toEqual(["a:2"]));
});

test("a printer this phone cannot use is named in the dialog, without Reintentar", async () => {
  mockUsability = "not-on-this-phone";
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("La impresora de la tienda es Xprinter XP-420B. Un iPhone no puede usarla. Imprime desde un Android o elige otra impresora para la tienda."));
  expect(screen.queryByText("Reintentar")).toBeNull();
  expect(mockSent).toEqual([]);
});

test("a denied Bluetooth permission shows its text with Abrir ajustes and Reintentar, and nothing is sent", async () => {
  mockSends = [fail("BLUETOOTH_PERMISSION_DENIED" as SendError["code"])];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Permite el Bluetooth para encontrar impresoras cercanas."));
  expect(screen.getByText("Abrir ajustes")).toBeTruthy();
  expect(screen.getByText("Reintentar")).toBeTruthy();
  expect(mockSent).toEqual([]);
});

test("discarding a single uncertain label says it may have come out, never that it was not printed", async () => {
  mockSends = [fail("CONNECTION_LOST", "unknown")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Descartar tanda"));
  await press("Descartar tanda");
  expect(screen.getByText("1 rótulo con resultado incierto. Revisa si salió.")).toBeTruthy();
  expect(screen.queryByText(/No se imprimió/)).toBeNull();
  expect(screen.getByText("Ver pedido")).toBeTruthy();
});

test("several orders with none sent and one uncertain open the summary with what may have come out", async () => {
  select(2);
  mockSends = [fail("CONNECTION_LOST", "unknown")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Descartar tanda"));
  await press("Descartar tanda");
  expect(screen.queryByText("No se imprimió ningún rótulo.")).toBeNull();
  expect(screen.getByText("1 pedido no se imprimió.")).toBeTruthy();
  expect(screen.getByText("1 rótulo con resultado incierto. Revisa si salió.")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId("dispatch-sheet-close")); });
  expect(screen.getByText("1 pedido no se imprimió. 1 rótulo con resultado incierto. Revisa si salió.")).toBeTruthy();
});

test("on iPhone the sheet is not presented again until its dismissal ended", async () => {
  Platform.OS = "ios";
  mockSends = [fail("PRINTER_NOT_RESPONDING"), fail("PRINTER_NOT_RESPONDING"), fail("PRINTER_NOT_RESPONDING")];
  const dismissed = async () => { await act(async () => { screen.UNSAFE_getAllByType(NativeModal)[1].props.onDismiss(); }); };
  render(tree());
  await press("imprimir");
  await waitFor(() => expect(sheetOpen()).toBe(true));
  await press("Reintentar");
  await waitFor(() => screen.getByText("La impresión necesita tu atención."));
  expect(sheetOpen()).toBe(false);
  await dismissed();
  expect(sheetOpen()).toBe(true);
  expect(card()).toBeNull();
  // Without the end of the dismissal, Ver tanda still opens it.
  await press("Reintentar");
  await waitFor(() => screen.getByText("Ver tanda"));
  expect(sheetOpen()).toBe(false);
  await press("Ver tanda");
  expect(sheetOpen()).toBe(true);
});

test("a send that fails unexpectedly ends as a stop, and a label without a result is never sent again by itself", async () => {
  select(2);
  // The reservation breaks while the first label is on its way.
  jest.spyOn(mockPrinting, "withPrinter").mockImplementationOnce(async (_target, run) => {
    void run({ connect: async () => ok(undefined), printDocument: () => new Promise(() => undefined) });
    await Promise.resolve();
    throw new Error("native failure");
  });
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Resultado incierto"));
  expect(screen.getByText("No se pudo completar la impresión.")).toBeTruthy();
  expect(screen.queryByText(/failed|failure/)).toBeNull();
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  expect(mockSent).toEqual([]);
});

test.each([
  ["PAPER_EMPTY", "La impresora no tiene etiquetas."],
  ["COVER_OPEN", "Cierra la tapa de la impresora."],
  ["PAPER_MISMATCH", "Coloca el rollo de 62 × 100 mm (DK-11202)."],
] as const)("an uncertain %s names its cause and asks to check whether the label came out", async (code, cause) => {
  mockSends = [fail(code, "unknown")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText(cause));
  expect(screen.getByText("Resultado incierto")).toBeTruthy();
  expect(screen.getByText(/Revisa la salida de la impresora/)).toBeTruthy();
  expect(screen.queryByText(/No se imprimió|No enviado/)).toBeNull();
});

test("while reading and after a stop without a known printer, no label is called «impreso»", async () => {
  select(2);
  mockSends = [fail("COVER_OPEN")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Continuar"));
  mockDeps.readStorePrinter.mockImplementationOnce(() => new Promise(() => undefined));
  await press("Continuar");
  expect(screen.getByText("0 de 2 rótulos enviados")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId("dispatch-sheet-close")); });
  expect(card()).toHaveTextContent(/0 de 2 rótulos enviados/);
  expect(screen.queryByText(/impresos/)).toBeNull();
  await press("Detener tanda");
  expect(screen.getByText("0 de 2 rótulos enviados")).toBeTruthy();
  expect(screen.queryByText(/impresos/)).toBeNull();
});

test("a printer known to confirm the print keeps «impresos»", () => {
  const batch = { entries: [], left: [], touched: false };
  const printer = { model: "Brother QL-810W", connection: { kind: "network" as const, address: "192.168.1.40" } };
  expect(progressText(i18n.t, batch, { ...printer, completion: "printed" })).toBe("0 de 0 rótulos impresos");
  expect(progressText(i18n.t, batch, { ...printer, completion: "sent" })).toBe("0 de 0 rótulos enviados");
  expect(progressText(i18n.t, batch, null)).toBe("0 de 0 rótulos enviados");
});

test("the uncertain row comes first, and Continuar sends the pending labels in their order and never that one", async () => {
  select(4);
  mockSends = [ok({ confirmation: "delivered" }), fail("CONNECTION_LOST", "unknown")];
  render(tree());
  await press("imprimir");
  await waitFor(() => screen.getByText("Resultado incierto"));
  const rows = () => screen.getAllByText(/^#\d · Cliente/).map((title) => [title.props.children].flat(2).join("").slice(0, 2));
  expect(rows()).toEqual(["#2", "#1", "#3", "#4"]);
  await press("Ya salió");
  await press("Continuar");
  await waitFor(() => expect(mockSent).toEqual(["a:1", "a:3", "a:4"]));
});

test("every new text exists in Spanish and Portuguese", () => {
  const keys = (language: object) => Object.keys(language).filter((key) => key.startsWith("dispatch")).sort();
  expect(keys(translations["pt-BR"])).toEqual(keys(translations.es));
});
