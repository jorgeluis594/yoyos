import { useRef, useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AccessibilityInfo, Alert, Linking, Modal, Platform, ScrollView, StyleSheet, type AlertButton } from "react-native";
import { err, ok } from "@shared/functional";
import { Button } from "@mobile/components/ui/button";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import type { PrinterAdapter, PrinterDiscovery } from "@mobile/features/printing/application/contracts";
import type { AdapterId, PrinterConnection, PrinterId, PrinterLocator, PrinterSelection } from "@mobile/features/printing/domain/printing";
import { PrinterChooser, type PrinterChooserHandle } from "@mobile/features/printing/presentation/printer-chooser";
import { PrintProvider, usePrint, type PrintWork } from "@mobile/features/printing/presentation/print-provider";
import i18n from "@mobile/i18n";

const mockOperations: { current: ReturnType<typeof createPrintingOperations> | null } = { current: null };
jest.mock("@mobile/features/printing/composition", () => ({
  printing: new Proxy({}, { get: (_, key) => (mockOperations.current as unknown as Record<string | symbol, unknown>)[key] }),
  cleanOldPrintDocuments: async () => undefined,
}));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({
  useAccess: () => ({ state: { status: "ready", user: { id: "user" }, company: { id: "company" } } }),
}));

type Fake = PrinterSelection & { model: string | null; connection: PrinterConnection };
const fake = (id: string, adapterId: "brother" | "tspl", model: string | null, connection: PrinterConnection): Fake =>
  ({ printer: { id: id as PrinterId, adapterId: adapterId as AdapterId, displayName: id, model: model ?? "unknown" }, locator: id as PrinterLocator, model, connection });

const brother = fake("brother", "brother", "Brother QL-810W", { kind: "wifi", address: "192.168.1.40" });
const network = fake("network", "tspl", null, { kind: "network", address: "192.168.1.50" });
const bluetooth = fake("bluetooth", "tspl", "TPL TD402S", { kind: "bluetooth", address: "00:11:22:33:AA:BB", name: "TD402S-1A2B" });

function setup({ found = [brother, network, bluetooth], problems = [], tspl = {} }: { found?: Fake[]; problems?: PrinterDiscovery["problems"]; tspl?: Partial<PrinterAdapter> } = {}) {
  const discover = jest.fn();
  const adapter = (id: "brother" | "tspl", overrides: Partial<PrinterAdapter> = {}): PrinterAdapter => ({
    id: id as AdapterId,
    maxCopies: 99,
    reservesToPrepare: id === "tspl",
    validateSelection: () => ok(undefined),
    describe: (selection) => {
      const { model, connection } = selection as Fake;
      return { model, connection, completion: id === "tspl" ? "sent" : "printed" };
    },
    paperFor: (purpose) => id === "brother" || purpose === "dispatch"
      ? { format: { widthMm: 62, heightMm: 29 }, profile: { widthPx: 1, heightPx: 1, dpiX: 1, dpiY: 1 } } : null,
    discover: async () => {
      discover(id);
      return { printers: found.filter(({ printer }) => printer.adapterId === id), problems: id === "tspl" ? problems : [] };
    },
    prepare: async (selection) => ok(selection),
    canConnect: () => true,
    connect: async () => ok(undefined),
    toLabelPrinter: () => null,
    fromLabelPrinter: () => null,
    resolve: async (selection) => ok({ selection, profile: { widthPx: 1, heightPx: 1, dpiX: 1, dpiY: 1 } }),
    send: async () => ok({ confirmation: "sdk" }),
    ...overrides,
  });
  const write = jest.fn(async () => ok(undefined));
  const locate = jest.fn(async () => ok<PrinterSelection>(network));
  const prepare = jest.fn(async (selection: PrinterSelection) => ok(selection));
  mockOperations.current = createPrintingOperations({
    adapters: [adapter("brother"), adapter("tspl", { locate, prepare, ...tspl })],
    preferences: { read: async () => ok(null), write },
    temporaryDocuments: { remove: async () => ok(undefined) },
    reportDiagnostic: jest.fn(),
    refreshStoreAddress: async () => undefined,
  });
  return { discover, write, locate, prepare };
}

function renderProvider(work?: PrintWork) {
  function Controls() {
    const print = usePrint();
    const [choosing, setChoosing] = useState(false);
    const chooser = useRef<PrinterChooserHandle>(null);
    return <>
      <Button onPress={() => setChoosing(true)}>Choose</Button>
      <Modal visible={choosing} onRequestClose={() => { if (!chooser.current?.goBack()) setChoosing(false); }}>
        {choosing ? <PrinterChooser ref={chooser} purpose="dispatch" allowsAddress {...print.phoneChooser} onClose={() => setChoosing(false)} /> : null}
      </Modal>
      {work ? <Button onPress={() => print.startAttempt({ purpose: "product", run: work })}>Print</Button> : null}
      {print.printer ? null : <Button onPress={() => {}}>No printer</Button>}
    </>;
  }
  render(<PrintProvider><Controls /></PrintProvider>);
}
const open = async () => {
  fireEvent.press(screen.getByText("Choose"));
  await screen.findByText("Buscar de nuevo");
  await gone("Buscando impresoras…");
};
/** Waits without printing the element: formatting it would use up the waiting time. */
const gone = (text: string) => waitFor(() => expect(Boolean(screen.queryByText(text))).toBe(false));
const row = (label: RegExp) => screen.getByRole("button", { name: label });
/** Presses a button of the system dialog that asks about an unidentified printer. */
const answer = async (alert: jest.SpyInstance, text: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  await act(async () => buttons.find((button) => button.text === text)!.onPress!());
};
/** A print on the Brother's product paper, so the chosen printer decides whether it can run. */
const productWork = (outcomes: ("unknown" | "not-sent" | "completed" | "selection-required")[]) => jest.fn<ReturnType<PrintWork>, Parameters<PrintWork>>(async () => {
  const outcome = outcomes.shift()!;
  return outcome === "completed" || outcome === "selection-required" ? { status: outcome } : { status: "failed", message: "Falló", outcome };
});

const originalPlatform = Platform.OS;
let alert: jest.SpyInstance;
beforeEach(() => {
  Platform.OS = "android";
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => { Platform.OS = originalPlatform; jest.restoreAllMocks(); });

test("opening the app, Sales or an order neither searches nor asks for a permission", async () => {
  const { discover } = setup();
  renderProvider();
  await act(async () => {});
  expect(discover).not.toHaveBeenCalled();
});

test("shows each printer with its connection and tells apart two of the same model over Bluetooth", async () => {
  const twin = fake("twin", "tspl", "TPL TD402S", { kind: "bluetooth", address: "00:11:22:33:CC:DD", name: "TD402S-9Z" });
  setup({ found: [brother, network, bluetooth, twin] });
  renderProvider();
  await open();
  expect(row(/^Brother QL-810W, Wi-Fi · 192\.168\.1\.40$/)).toBeTruthy();
  expect(row(/^Impresora sin identificar, Red · 192\.168\.1\.50$/)).toBeTruthy();
  expect(row(/^TPL TD402S, Bluetooth · AABB$/)).toBeTruthy();
  expect(row(/^TPL TD402S, Bluetooth · CCDD$/)).toBeTruthy();
});

test("an unidentified Bluetooth printer shows the name it announces", async () => {
  setup({ found: [fake("unknown", "tspl", null, { kind: "bluetooth", address: "00:11:22:33:EE:FF", name: "BT-Printer" })] });
  renderProvider();
  await open();
  expect(screen.getByText("Bluetooth · BT-Printer")).toBeTruthy();
});

test("the chosen printer is announced as the current one", async () => {
  setup();
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  renderProvider();
  await open();
  expect(announce).toHaveBeenCalledWith("3 impresoras encontradas");
  fireEvent.press(row(/^Brother/));
  await gone("Buscar de nuevo");
  await open();
  expect(row(/^Brother QL-810W, Wi-Fi · 192\.168\.1\.40, impresora actual$/)).toBeTruthy();
  expect(screen.getByText("Actual: Brother QL-810W · 192.168.1.40")).toBeTruthy();
});

test("asks once before using an unidentified printer and Elegir otra changes nothing", async () => {
  const { prepare, write } = setup();
  renderProvider();
  await open();
  fireEvent.press(row(/sin identificar/));
  expect(alert).toHaveBeenCalledWith("Impresora sin identificar", "¿Es una Xprinter XP-420B o una TPL TD402S? En otra impresora el rótulo saldrá mal.", expect.anything(), expect.anything());
  await answer(alert, "Elegir otra");
  expect(prepare).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();

  fireEvent.press(row(/sin identificar/));
  await answer(alert, "Usar esta impresora");
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(prepare).toHaveBeenCalledTimes(1);
});

test("a network printer shows Conectando and disables the other rows while it is checked", async () => {
  let finish!: () => void;
  const { write } = setup({ tspl: { prepare: (selection) => new Promise((resolve) => { finish = () => resolve(ok(selection)); }) } });
  renderProvider();
  await open();
  fireEvent.press(row(/sin identificar/));
  await answer(alert, "Usar esta impresora");
  const connecting = row(/Conectando…/);
  expect(within(connecting).getByText("Conectando…")).toBeTruthy();
  for (const name of [/^Brother/, /^TPL/, /^Buscar de nuevo/, /^Escribir/]) expect(screen.getByRole("button", { name }).props.accessibilityState.disabled).toBe(true);
  await act(async () => finish());
  expect(write).toHaveBeenCalledTimes(1);
});

test("a printer in use shows the busy text in the chooser and in the address screen", async () => {
  const { write } = setup();
  let release!: () => void;
  void mockOperations.current!.withPrinter({ source: "phone", selection: brother }, () => new Promise<void>((resolve) => { release = resolve; }));
  renderProvider();
  await open();
  fireEvent.press(row(/^TPL/));
  await screen.findByText("La impresora está ocupada con otra impresión.");
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192.168.1.50");
  fireEvent.press(screen.getByText("Usar esta impresora"));
  await screen.findByText("La impresora está ocupada con otra impresión.");
  expect(write).not.toHaveBeenCalled();
  release();
});

test("the address stays written after an error", async () => {
  const { locate, write } = setup({ found: [brother] });
  locate.mockResolvedValue(err({ code: "PRINTER_NOT_RESPONDING", message: "silent" }) as never);
  renderProvider();
  await open();
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  const field = () => screen.getByLabelText("Dirección IP de la impresora");
  for (const [address, text] of [
    ["192.168.1", "Escribe una dirección como 192.168.1.50."],
    ["8.8.8.8", "Esa dirección no es de tu red local."],
    ["192.168.1.40", "Esa es la Brother. Elígela en la lista."],
    ["192.168.1.60", "Ninguna impresora respondió en 192.168.1.60. Revisa la dirección y que esté encendida."],
  ]) {
    fireEvent.changeText(field(), address);
    fireEvent.press(screen.getByText("Usar esta impresora"));
    await screen.findByText(text);
    expect(field().props.value).toBe(address);
  }
  expect(write).not.toHaveBeenCalled();
});

test("a typed address becomes the chosen printer after the question", async () => {
  const { write } = setup({ found: [] });
  renderProvider();
  await open();
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192,168,1,50");
  fireEvent.press(screen.getByText("Usar esta impresora"));
  await waitFor(() => expect(alert).toHaveBeenCalled());
  await answer(alert, "Usar esta impresora");
  await gone("Dirección IP de la impresora");
  expect(write).toHaveBeenCalledWith(network);
});

test("leaving the address screen while it connects saves nothing", async () => {
  let finish!: () => void;
  const { write } = setup({ found: [], tspl: { locate: () => new Promise((resolve) => { finish = () => resolve(ok(network)); }) } });
  renderProvider();
  await open();
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192.168.1.50");
  fireEvent.press(screen.getByText("Usar esta impresora"));
  await act(async () => {});
  fireEvent.press(screen.getByText("Volver a la lista"));
  await act(async () => finish());
  expect(alert).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

test("Android back returns from the address screen to the list, and closes the chooser on the list", async () => {
  const { discover } = setup();
  renderProvider();
  await open();
  const searches = discover.mock.calls.length;
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  fireEvent(screen.getByLabelText("Dirección IP de la impresora"), "requestClose");
  expect(screen.queryByLabelText("Dirección IP de la impresora")).toBeNull();
  expect(row(/^Brother/)).toBeTruthy();
  expect(discover).toHaveBeenCalledTimes(searches);
  fireEvent(screen.getByText("Buscar de nuevo"), "requestClose");
  await gone("Buscar de nuevo");
});

test("the chooser keeps the top space of a screen of its own", async () => {
  setup();
  renderProvider();
  await open();
  const paddingTop = () => StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle).paddingTop;
  expect(paddingTop()).toBe(64);
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  expect(paddingTop()).toBe(64);
});

test("an empty search on iPhone suggests the permission without stating that it was denied", async () => {
  Platform.OS = "ios";
  const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
  setup({ found: [] });
  renderProvider();
  await open();
  expect(screen.getByText("No se encontraron impresoras. Revisa que esté encendida y en la misma red que este teléfono.")).toBeTruthy();
  expect(screen.getByText("Revisa también que Yoyos tenga permiso de red local.")).toBeTruthy();
  expect(screen.queryByText(/Permite el acceso/)).toBeNull();
  fireEvent.press(screen.getByText("Abrir ajustes"));
  expect(settings).toHaveBeenCalled();
});

test("a search problem keeps the printers found and offers the settings", async () => {
  setup({ problems: [{ code: "BLUETOOTH_PERMISSION_DENIED", message: "denied" }] });
  renderProvider();
  await open();
  expect(screen.getByText("Permite el Bluetooth para encontrar impresoras cercanas.")).toBeTruthy();
  expect(screen.getByText("Abrir ajustes")).toBeTruthy();
  expect(row(/^Brother/)).toBeTruthy();
  expect(screen.queryByText(/No se encontraron impresoras/)).toBeNull();
});

test("the chooser and the address screen are in Portuguese", async () => {
  await i18n.changeLanguage("pt-BR");
  try {
    setup({ found: [] });
    renderProvider();
    fireEvent.press(screen.getByText("Choose"));
    await screen.findByText("Nenhuma impressora encontrada. Verifique se ela está ligada, e perto ou na mesma rede deste telefone.");
    fireEvent.press(screen.getByText("Digitar endereço IP"));
    fireEvent.changeText(screen.getByLabelText("Endereço IP da impressora"), "8.8.8.8");
    fireEvent.press(screen.getByText("Usar esta impressora"));
    await screen.findByText("Esse endereço não é da sua rede local.");
    expect(screen.getByText("Voltar à lista")).toBeTruthy();
  } finally {
    await i18n.changeLanguage("es");
  }
});

test("choosing a printer from another screen does not resume a failed product label", async () => {
  setup();
  const work = productWork(["not-sent"]);
  renderProvider(work);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Falló");
  await open();
  fireEvent.press(row(/^Brother/));
  await gone("No printer");
  expect(work).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Falló")).toBeTruthy();
});

test("the chooser of a product label offers only the Brother and no address, and choosing it prints the label", async () => {
  setup();
  const work = productWork(["selection-required", "completed"]);
  renderProvider(work);
  fireEvent.press(screen.getByText("Print"));
  await screen.findByRole("button", { name: /^Brother/ });
  expect(screen.queryByRole("button", { name: /^TPL/ })).toBeNull();
  expect(screen.queryByText("Escribir dirección IP")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: /^Brother/ }));
  await screen.findByText("Impresión enviada");
  expect(work).toHaveBeenCalledTimes(2);
});

test("a product search without a Brother says so", async () => {
  setup({ found: [network] });
  renderProvider(productWork(["selection-required"]));
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("No se encontró una Brother QL-810W. Revisa que esté encendida y en la misma red que este teléfono.");
  expect(screen.getByText("Buscar de nuevo")).toBeTruthy();
});

test("a label that answers it is not supported shows the incompatible notice", async () => {
  setup();
  renderProvider(async () => ({ status: "incompatible" }));
  fireEvent.press(screen.getByText("Print"));
  await screen.findByText("Esta etiqueta necesita la Brother QL-810W.");
  expect(screen.queryByText("Reintentar")).toBeNull();
  fireEvent.press(screen.getByText("Cerrar"));
  expect(screen.queryByText("Esta etiqueta necesita la Brother QL-810W.")).toBeNull();
});

/** Types the address of the unidentified printer and waits for the question about it. */
async function typeAddress() {
  fireEvent.press(screen.getByText("Escribir dirección IP"));
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192.168.1.50");
  await act(async () => { fireEvent.press(screen.getByText("Usar esta impresora")); });
}
const answerQuestion = async () => {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  await act(async () => { buttons.find(({ text }) => text === "Usar esta impresora")!.onPress!(); });
};
const leaveWith = {
  "Volver a la lista": () => fireEvent.press(screen.getByText("Volver a la lista")),
  "Android back": () => fireEvent(screen.getByLabelText("Dirección IP de la impresora"), "requestClose"),
};
const listUsable = () => {
  expect(row(/^Brother/).props.accessibilityState).toMatchObject({ disabled: false });
  expect(screen.getByRole("button", { name: "Buscar de nuevo" }).props.accessibilityState).toMatchObject({ disabled: false });
  expect(screen.getByRole("button", { name: "Escribir dirección IP" }).props.accessibilityState).toMatchObject({ disabled: false });
};

test("a typed printer that cannot be prepared leaves the list usable", async () => {
  setup();
  renderProvider();
  await open();
  await typeAddress();
  // Another print takes the reservation while the question is on screen.
  void mockOperations.current!.withPrinter({ source: "phone", selection: brother }, () => new Promise(() => {}));
  await answerQuestion();
  await screen.findByText("La impresora está ocupada con otra impresión.");
  leaveWith["Volver a la lista"]();
  listUsable();
});

test.each(["Volver a la lista", "Android back"] as const)("%s during the question about a typed printer saves nothing", async (way) => {
  const { write, prepare } = setup();
  renderProvider();
  await open();
  await typeAddress();
  leaveWith[way]();
  await answerQuestion();
  expect(prepare).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  listUsable();
});

test.each(["Volver a la lista", "Android back"] as const)("%s while a typed printer is prepared saves nothing", async (way) => {
  let finish!: () => void;
  const { write } = setup({ tspl: { prepare: (selection) => new Promise((resolve) => { finish = () => resolve(ok(selection)); }) } });
  renderProvider();
  await open();
  await typeAddress();
  await answerQuestion();
  leaveWith[way]();
  await act(async () => finish());
  expect(write).not.toHaveBeenCalled();
  listUsable();
});
