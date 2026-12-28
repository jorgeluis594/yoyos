import { choosePhonePrinter } from "@mobile/features/printing/testing/phone-choice";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { Linking, Platform, StyleSheet } from "react-native";
import { layoutDispatchLabel } from "@shared/dispatch-label/layout";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { DispatchPrintProvider, useDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-review";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, SendError } from "@mobile/features/printing/application/contracts";
import type { AdapterId, LabelPaper, PrinterDescription, PrinterId, PrinterLocator, PrinterSelection, PrintReceipt } from "@mobile/features/printing/domain/printing";
import i18n from "@mobile/i18n";
import type { DispatchLabel } from "@shared/dispatch-label/types";

const mockReadSender = jest.fn();
const mockGetOrder = jest.fn();
const mockRendered: DispatchLabel[] = [];
type Printing = ReturnType<typeof createPrintingOperations>;
let mockPrinting: Printing;
let mockChosen: PrinterSelection | null = null;
let mockSends: Result<PrintReceipt, SendError>[] = [];
/** Order number of every label handed to a printer, with the printer that got it. */
let mockSent: string[] = [];

const mockChoose = (operations: Printing, selection: PrinterSelection) => choosePhonePrinter(operations, selection);

jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { get: (...args: unknown[]) => mockGetOrder(...args) } }));
jest.mock("@mobile/features/orders/composition-dispatch-printing", () => ({ dispatchPrinting: {
  readSender: () => mockReadSender(),
  // Only the order with the long name is too much for the 62 mm roll.
  createFit: async ({ format }: LabelPaper) => (label: DispatchLabel) => format.widthMm === 100 || label.recipient.name !== "Largo",
  phonePrinter: () => mockPrinting.phonePrinter(),
  reserve: (...args: Parameters<Printing["withPrinter"]>) => mockPrinting.withPrinter(...args),
  render: async (label: DispatchLabel, profile: { widthPx: number; heightPx: number }) => {
    mockRendered.push(label);
    return { success: true, data: { uri: `file:///${label.orderNumber}.png`, widthPx: profile.widthPx, heightPx: profile.heightPx } };
  },
} }));
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({
  printer: mockChosen ? mockPrinting.describe(mockChosen) : null,
  paperFor: (purpose: "dispatch") => (mockChosen ? mockPrinting.paperFor(mockChosen, purpose) : null),
}) }));
jest.mock("@mobile/features/printing/presentation/printer-chooser", () => ({
  PrinterChooser: ({ onClose }: { onClose: (chosen: PrinterSelection | null) => void }) => {
    const { Pressable, Text } = jest.requireActual("react-native");
    const choose = (adapterId: string) => {
      const selection = mockSelection(adapterId);
      void mockChoose(mockPrinting, selection).then(() => { mockChosen = selection; onClose(selection); });
    };
    return <>
      <Pressable accessibilityRole="button" onPress={() => choose("brother")}><Text>Elegir Brother</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => choose("tspl")}><Text>Elegir TSPL</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => onClose(null)}><Text>Salir</Text></Pressable>
    </>;
  },
}));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", user: { id: "u1" }, company: { id: "c1", name: "Mi tienda", country: "PE" } } }) }));

const mockSelection = (adapterId: string): PrinterSelection => ({ printer: { id: adapterId as PrinterId, adapterId: adapterId as AdapterId, displayName: adapterId, model: "m" }, locator: "l" as PrinterLocator });
function adapter(id: string, paper: LabelPaper, description: PrinterDescription): PrinterAdapter {
  return {
    id: id as AdapterId, maxCopies: 99, reservesToPrepare: false, validateSelection: () => ok(undefined), describe: () => description, paperFor: () => paper,
    discover: async () => ({ printers: [], problems: [] }), toLabelPrinter: () => null, fromLabelPrinter: () => null, prepare: async (value) => ok(value), canConnect: () => true, connect: async () => ok(undefined),
    resolve: async (selection) => ok({ selection, profile: paper.profile }),
    send: async ({ document }) => {
      mockSent.push(`${id}:${document.uri.slice("file:///".length, -".png".length)}`);
      return mockSends.shift() ?? ok({ confirmation: id === "brother" ? "sdk" : "delivered" });
    },
  };
}
const brother = adapter("brother", { format: { widthMm: 62, heightMm: 100 }, profile: { widthPx: 696, heightPx: 1109, dpiX: 300, dpiY: 300 } },
  { model: "Brother QL-810W", connection: { kind: "wifi", address: "192.168.1.40" }, completion: "printed" });
const tspl = adapter("tspl", { format: { widthMm: 100, heightMm: 150 }, profile: { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2 } },
  { model: "Xprinter XP-420B", connection: { kind: "network", address: "192.168.1.50" }, completion: "sent" });

const order = (number: number, name: string) => ({ id: String(number), number, status: "active", cancelled: false, scheduledDispatchDate: null,
  delivery: { method: "home", recipient: { name, phone: "999111222", identity: { kind: "absent" } },
    destination: { address: "Av. Ejemplo 123", department: "Lima", province: "Lima", district: "Miraflores", instructions: null } } });
let selected: { id: string; number: number }[] = [];
function select(...names: string[]) {
  selected = names.map((_, index) => ({ id: String(index + 1), number: index + 1 }));
  mockGetOrder.mockImplementation(async (id: string) => ok(order(Number(id), names[Number(id) - 1])));
}

function Trigger() {
  const { open } = useDispatchPrint();
  const { Pressable, Text } = jest.requireActual("react-native");
  return <Pressable accessibilityRole="button" onPress={() => open(selected)}><Text>abrir</Text></Pressable>;
}
const press = async (text: string) => { await act(async () => { fireEvent.press(screen.getByText(text)); }); };
async function openReview(chosen: "brother" | "tspl" | null) {
  mockChosen = chosen ? mockSelection(chosen) : null;
  mockPrinting = createPrintingOperations({ adapters: [brother, tspl], preferences: { read: async () => ok(mockChosen), write: async () => ok(undefined) },
    temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn() });
  render(<DispatchPrintProvider><Trigger /></DispatchPrintProvider>);
  await press("abrir");
  await waitFor(() => screen.getByRole("summary"));
}
const failure = (code: SendError["code"], outcome: SendError["outcome"]) => err<SendError>({ code, message: "technical", outcome });
const notice100 = "Coloca etiquetas de 100 × 150 mm antes de imprimir. La app no detecta el tamaño.";
const notice62 = "Coloca el rollo de 62 × 100 mm (DK-11202) antes de imprimir. La app no detecta el rollo.";
const stoppedByError = "La tanda se detuvo por un error.";
const states = () => screen.queryAllByText(/^(Pendiente|Enviado|No enviado|Resultado incierto|Confirmado por ti)$/).map((node) => node.props.children);

const platform = Platform.OS;
beforeEach(async () => {
  jest.clearAllMocks(); mockRendered.length = 0; mockSends = []; mockSent = [];
  Platform.OS = "android";
  await i18n.changeLanguage("es");
  mockReadSender.mockResolvedValue(ok({ name: "Fantastidog", phone: "977000111" }));
  select("Ana");
});
afterEach(() => { cleanup(); Platform.OS = platform; });

test("every label of the review carries the configured sender name and phone", async () => {
  await openReview("brother");
  await press("Imprimir 1 rótulo");
  await waitFor(() => expect(mockRendered).toHaveLength(1));
  expect(mockRendered[0].sender).toEqual({ name: "Fantastidog", phone: "977000111" });
});

test("a failed sender read shows Reintentar, prints nothing and never falls back to the company name", async () => {
  mockReadSender.mockResolvedValue(err({ message: "offline" }));
  render(<DispatchPrintProvider><Trigger /></DispatchPrintProvider>);
  await press("abrir");
  await waitFor(() => screen.getByText("Reintentar"));
  expect(screen.getByText(i18n.t("dispatchSenderError"))).toBeTruthy();
  expect(screen.queryByText("Imprimir 1 rótulo")).toBeNull();
  expect(mockGetOrder).not.toHaveBeenCalled();
  expect(mockRendered).toHaveLength(0);
});

test("Reintentar reads the sender again and a later change shows in the next review", async () => {
  mockReadSender.mockResolvedValueOnce(err({ message: "offline" })).mockResolvedValueOnce(ok({ name: "Antes", phone: null })).mockResolvedValue(ok({ name: "Después", phone: "955" }));
  mockChosen = mockSelection("brother");
  mockPrinting = createPrintingOperations({ adapters: [brother], preferences: { read: async () => ok(mockChosen), write: async () => ok(undefined) },
    temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn() });
  render(<DispatchPrintProvider><Trigger /></DispatchPrintProvider>);
  await press("abrir");
  await waitFor(() => screen.getByText("Reintentar"));
  await press("Reintentar");
  await waitFor(() => screen.getByText("Imprimir 1 rótulo"));
  fireEvent.press(screen.getAllByLabelText(i18n.t("close"))[0]);
  await press("abrir");
  await waitFor(() => screen.getByText("Imprimir 1 rótulo"));
  await press("Imprimir 1 rótulo");
  await waitFor(() => expect(mockRendered[0]?.sender).toEqual({ name: "Después", phone: "955" }));
});

test("Imprimir without a printer opens the chooser and sends nothing", async () => {
  select("Ana", "Bea", "Largo");
  await openReview(null);
  expect(screen.getByText("3 rótulos listos; 0 pedidos requieren completar datos")).toBeTruthy();
  expect(screen.queryByText(notice62)).toBeNull();
  expect(screen.queryByText(notice100)).toBeNull();
  await press("Imprimir 3 rótulos");
  expect(screen.getByText("Elegir Brother")).toBeTruthy();
  expect(mockSent).toEqual([]);
  await press("Salir");
  expect(screen.getByText("Imprimir 3 rótulos")).toBeTruthy();
});

test("choosing a printer in the review returns to it with the new paper notice and sends nothing", async () => {
  select(...Array.from({ length: 11 }, (_, index) => `Cliente ${index}`), "Largo");
  await openReview(null);
  await press("Imprimir 12 rótulos");
  await press("Elegir Brother");
  await waitFor(() => screen.getByText("Imprimir 11 rótulos"));
  expect(screen.getByText(notice62)).toBeTruthy();
  expect(screen.getByText("El contenido no cabe en el rótulo")).toBeTruthy();
  expect(screen.getByText("Brother QL-810W · 192.168.1.40")).toBeTruthy();
  expect(mockSent).toEqual([]);
});

test("changing to the Brother excludes the order that only fits 100 x 150 mm without reading orders again", async () => {
  select("Ana", "Largo");
  await openReview("tspl");
  await waitFor(() => screen.getByText("Imprimir 2 rótulos"));
  expect(screen.getByText(notice100)).toBeTruthy();
  await press("Cambiar");
  await press("Elegir Brother");
  await waitFor(() => screen.getByText("Imprimir 1 rótulo"));
  expect(screen.getByText("El contenido no cabe en el rótulo")).toBeTruthy();
  expect(mockGetOrder).toHaveBeenCalledTimes(2);
  expect(mockReadSender).toHaveBeenCalledTimes(1);
});

test("the printer row stays when no order fits, so the seller can change back", async () => {
  select("Largo");
  await openReview("brother");
  await waitFor(() => screen.getByText("0 rótulos listos; 1 pedidos requieren completar datos"));
  expect(screen.queryByText(/^Imprimir/)).toBeNull();
  await press("Cambiar");
  await press("Elegir TSPL");
  await waitFor(() => screen.getByText("Imprimir 1 rótulo"));
});

test("a batch on a new printer says sent and never printed", async () => {
  select("Ana", "Bea", "Carla");
  await openReview("tspl");
  await press("Imprimir 3 rótulos");
  await waitFor(() => screen.getByText("Tanda terminada. Revisa que hayan salido los 3 rótulos."));
  expect(screen.getByText("3 de 3 rótulos enviados")).toBeTruthy();
  expect(states()).toEqual(["Enviado", "Enviado", "Enviado"]);
  expect(screen.queryByText(/impres(o|os)\b|SDK/)).toBeNull();
  expect(mockSent).toEqual(["tspl:1", "tspl:2", "tspl:3"]);
});

test("a batch with one label uses the singular texts", async () => {
  await openReview("tspl");
  await press("Imprimir 1 rótulo");
  await waitFor(() => screen.getByText("Tanda terminada. Revisa que haya salido el rótulo."));
  expect(screen.getByText("1 de 1 rótulo enviado")).toBeTruthy();
});

test("a Brother batch keeps its texts", async () => {
  await openReview("brother");
  await press("Imprimir 1 rótulo");
  await waitFor(() => screen.getByText("Tanda terminada. El SDK confirmó los envíos."));
  expect(screen.getByText("1 de 1 rótulo impreso")).toBeTruthy();
});

test("changing the printer of a stopped batch sends nothing until Continuar and skips sent labels", async () => {
  select("Ana", "Bea", "Carla");
  mockSends = [ok({ confirmation: "sdk" }), failure("CONNECTION_FAILED", "not-sent")];
  await openReview("brother");
  await press("Imprimir 3 rótulos");
  await waitFor(() => screen.getByText(stoppedByError));
  await press("Elegir impresora");
  await press("Elegir TSPL");
  await waitFor(() => screen.getByText(notice100));
  expect(mockSent).toEqual(["brother:1", "brother:2"]);
  await press("Continuar");
  await waitFor(() => screen.getByText("Tanda terminada. Revisa que hayan salido los 3 rótulos."));
  expect(mockSent).toEqual(["brother:1", "brother:2", "tspl:2", "tspl:3"]);
});

test("a lost connection leaves the label uncertain and the next one pending", async () => {
  select("Ana", "Bea", "Carla");
  mockSends = [ok({ confirmation: "delivered" }), failure("CONNECTION_LOST", "unknown")];
  await openReview("tspl");
  await press("Imprimir 3 rótulos");
  await waitFor(() => screen.getByText("Se perdió la conexión mientras se enviaba. El rótulo pudo salir."));
  expect(states()).toEqual(["Enviado", "Resultado incierto", "Pendiente"]);
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  expect(mockSent).toEqual(["tspl:1", "tspl:2"]);
});

test("the text of an uncertain label takes the width of the row, with its two buttons below", async () => {
  select("Ana", "Bea");
  mockSends = [failure("CONNECTION_LOST", "unknown")];
  await openReview("tspl");
  await press("Imprimir 2 rótulos");
  let row = await screen.findByText("Se perdió la conexión mientras se enviaba. El rótulo pudo salir.");
  while (StyleSheet.flatten(row.props.style)?.paddingHorizontal === undefined) row = row.parent!;
  expect(StyleSheet.flatten(row.props.style).flexDirection).toBeUndefined();
  expect(within(row).getByRole("button", { name: "Ya salió" })).toBeTruthy();
  expect(within(row).getByRole("button", { name: "Reenviar" })).toBeTruthy();
});

test("a printer that is off leaves the label not sent and Continuar sends the whole batch", async () => {
  select("Ana", "Bea", "Carla");
  mockSends = [failure("PRINTER_NOT_RESPONDING", "not-sent")];
  await openReview("tspl");
  await press("Imprimir 3 rótulos");
  await waitFor(() => screen.getByText("La impresora no responde. Puede estar apagada o haber cambiado de dirección."));
  expect(states()).toEqual(["No enviado", "Pendiente", "Pendiente"]);
  expect(screen.queryByText("Abrir ajustes")).toBeNull();
  await press("Continuar");
  await waitFor(() => expect(states()).toEqual(["Enviado", "Enviado", "Enviado"]));
  expect(mockSent).toEqual(["tspl:1", "tspl:1", "tspl:2", "tspl:3"]);
});

test("a printer that never confirms stops the batch at each label and resends nothing by itself", async () => {
  select("Ana", "Bea");
  mockSends = [failure("DELIVERY_UNCONFIRMED", "unknown"), failure("DELIVERY_UNCONFIRMED", "unknown")];
  await openReview("tspl");
  await press("Imprimir 2 rótulos");
  await waitFor(() => screen.getByText("La impresora no confirma si recibió el rótulo. Revisa si salió."));
  expect(states()).toEqual(["Resultado incierto", "Pendiente"]);
  await press("Ya salió");
  expect(mockSent).toEqual(["tspl:1"]);
  await press("Continuar");
  await waitFor(() => screen.getByText("Ya salió"));
  expect(mockSent).toEqual(["tspl:1", "tspl:2"]);
});

test("Ya salió on the last label ends the batch as finished, without the error text", async () => {
  select("Ana", "Bea");
  mockSends = [ok({ confirmation: "delivered" }), failure("DELIVERY_UNCONFIRMED", "unknown")];
  await openReview("tspl");
  await press("Imprimir 2 rótulos");
  await waitFor(() => screen.getByText(stoppedByError));
  await press("Ya salió");
  expect(screen.getByText("Tanda terminada. Revisa que hayan salido los 2 rótulos.")).toBeTruthy();
  expect(screen.queryByText(stoppedByError)).toBeNull();
  expect(screen.queryByText("Continuar")).toBeNull();
  expect(screen.queryByText("Elegir impresora")).toBeNull();
});

test("a Brother batch finished with Ya salió does not say that the SDK confirmed the sends", async () => {
  mockSends = [failure("COMMUNICATION_FAILED", "unknown")];
  await openReview("brother");
  await press("Imprimir 1 rótulo");
  await waitFor(() => screen.getByText("technical"));
  await press("Ya salió");
  expect(screen.getByText("Tanda terminada. Revisa que haya salido el rótulo.")).toBeTruthy();
  expect(screen.queryByText(/SDK/)).toBeNull();
});

test("a label that is not sent shows the open cover reason", async () => {
  mockSends = [failure("COVER_OPEN", "not-sent")];
  await openReview("tspl");
  await press("Imprimir 1 rótulo");
  await waitFor(() => screen.getByText("Cierra la tapa de la impresora."));
  expect(screen.queryByText("technical")).toBeNull();
});

test("on iPhone a printer that does not respond suggests the local network permission with Abrir ajustes", async () => {
  Platform.OS = "ios";
  const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  mockSends = [failure("PRINTER_NOT_RESPONDING", "not-sent")];
  await openReview("tspl");
  await press("Imprimir 1 rótulo");
  await waitFor(() => screen.getByText("La impresora no responde. Puede estar apagada o haber cambiado de dirección. Revisa también que Yoyos tenga permiso de red local."));
  await press("Abrir ajustes");
  expect(settings).toHaveBeenCalledTimes(1);
});

test("review, batch and failure reasons are in Portuguese and the label stays in Spanish", async () => {
  await i18n.changeLanguage("pt-BR");
  mockSends = [failure("PRINTER_NOT_RESPONDING", "not-sent")];
  await openReview("tspl");
  expect(screen.getByText("Coloque etiquetas de 100 × 150 mm antes de imprimir. O app não detecta o tamanho.")).toBeTruthy();
  await press("Imprimir 1 etiqueta");
  await waitFor(() => screen.getByText("A impressora não responde. Ela pode estar desligada ou ter mudado de endereço."));
  expect(screen.getByText("0 de 1 etiqueta enviada")).toBeTruthy();
  await press("Continuar");
  await waitFor(() => screen.getByText("Lote concluído. Verifique se a etiqueta saiu."));
  const layout = layoutDispatchLabel(mockRendered[0], { widthPx: 800, heightPx: 1200, dpiX: 203.2, dpiY: 203.2, paddingMm: 4 }, () => 10);
  expect(layout.success && layout.data.lines.map((line) => line.text)).toEqual(expect.arrayContaining(["ENTREGA A DOMICILIO", "DESTINATARIO"]));
});
