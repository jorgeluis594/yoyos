import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, Platform, type AlertButton } from "react-native";
import { err, ok } from "@shared/functional";
import type { LabelPrinter } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import { ToastProvider } from "@mobile/components/ui/toast";
import { gamarra, remembered, resetPlaces, setPlaces, surco } from "@mobile/features/branches/testing/places-mock";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import { createStorePrinter, type StorePrinterApi } from "@mobile/features/printing/application/store-printer";
import type { PrinterSelection } from "@mobile/features/printing/domain/printing";
import { brotherAdapter } from "@mobile/features/printing/infrastructure/brother-adapter";
import { tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";
import { PrintProvider } from "@mobile/features/printing/presentation/print-provider";
import { StorePrinterScreen } from "@mobile/features/printing/presentation/store-printer-screen";
import { StorePrinterSettingsRow } from "@mobile/features/printing/presentation/store-printer-settings-row";
import i18n from "@mobile/i18n";

type Operations = ReturnType<typeof createPrintingOperations>;
const mockPrinting: { current: Operations | null; store: ReturnType<typeof createStorePrinter> | null } = { current: null, store: null };
jest.mock("@mobile/features/printing/composition", () => ({
  printing: new Proxy({}, { get: (_, key) => (mockPrinting.current as unknown as Record<string | symbol, unknown>)[key] }),
  storePrinter: new Proxy({}, { get: (_, key) => (mockPrinting.store as unknown as Record<string | symbol, unknown>)[key] }),
  cleanOldPrintDocuments: async () => undefined,
}));
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/users/ui-composition", () => ({ useCan: () => false }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({
  useAccess: () => ({ state: { status: "ready", user: { id: "user" }, company: { id: "company" } } }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn() }),
  useFocusEffect: (effect: () => void) => { jest.requireActual("react").useEffect(effect, [effect]); },
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const address = (value: string) => value as LocalNetworkAddress;
const brother: LabelPrinter = { adapter: "brother", model: "QL-810W", connection: { kind: "wifi", address: address("192.168.1.40"), identity: { kind: "serial", value: "E1" } } };
const xprinter: LabelPrinter = { adapter: "tspl", model: "XP-420B", connection: { kind: "network", address: address("192.168.1.50") } };
const tpl: LabelPrinter = { adapter: "tspl", model: "TD402S", connection: { kind: "bluetooth", address: "00:11:22:33:AA:BB", name: null } };

/** Printers of the branches in the server, and the phone with what it saved and what its search finds. */
function setup({ stored = {}, saved = null, found = [xprinter], ios = false, api = {}, locate }: {
  stored?: Record<string, LabelPrinter>; saved?: LabelPrinter | null; found?: LabelPrinter[]; ios?: boolean; api?: Partial<StorePrinterApi>; locate?: typeof tsplAdapter.locate;
} = {}) {
  const prepare = jest.fn(async (selection: PrinterSelection) => ok(selection));
  const send = jest.fn();
  const write = jest.fn(async () => ok(undefined));
  const real = [brotherAdapter, tsplAdapter];
  const fakes = real.map((adapter) => ({
    ...adapter, prepare, send, ...(locate && adapter.id === "tspl" ? { locate } : {}),
    discover: async () => ({ printers: found.filter(({ adapter: id }) => id === adapter.id).map((printer) => adapter.fromLabelPrinter(printer)!), problems: [] }),
  }));
  const savedSelection = saved ? real.find(({ id }) => id === saved.adapter)!.fromLabelPrinter(saved) : null;
  mockPrinting.current = createPrintingOperations({
    adapters: ios ? [fakes[1]] : fakes, describeOnly: ios ? [fakes[0]] : [],
    preferences: { read: async () => ok(savedSelection), write },
    temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn(),
  });
  const branchOf = (id: string | null) => [gamarra, surco].find((branch) => branch.id === id) ?? gamarra;
  const answer = (branchId: string | null) => ok({ branch: { id: branchOf(branchId).id, name: branchOf(branchId).name }, printer: stored[branchOf(branchId).id] ?? null });
  const read = jest.fn(async (branchId: string | null) => answer(branchId));
  const save = jest.fn(async (branchId: string | null, printer: LabelPrinter) => { stored[branchOf(branchId).id] = printer; return answer(branchId); });
  const server: StorePrinterApi = { read, save, updateAddress: jest.fn(), ...api };
  mockPrinting.store = createStorePrinter({
    api: server, toLabelPrinter: mockPrinting.current.toLabelPrinter, fromLabelPrinter: mockPrinting.current.fromLabelPrinter, reportDiagnostic: jest.fn(),
  });
  render(<ToastProvider><PrintProvider><StorePrinterScreen /></PrintProvider></ToastProvider>);
  return { server, prepare, send, write, stored };
}

const press = async (text: string | RegExp) => { await act(async () => { fireEvent.press(screen.getByText(text)); }); };
const row = async (name: RegExp) => { await act(async () => { fireEvent.press(screen.getByRole("button", { name })); }); };
let alert: jest.SpyInstance;
const answerAlert = async (label: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  await act(async () => { buttons.find(({ text }) => text === label)!.onPress!(); });
};

const platform = Platform.OS;
beforeEach(() => {
  Platform.OS = "android";
  resetPlaces();
  setPlaces([gamarra, surco]);
  remembered.set("company:seller", surco.id);
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(async () => { Platform.OS = platform; jest.restoreAllMocks(); await i18n.changeLanguage("es"); });

test("choosing saves for the store and leaves the phone's printer as it was", async () => {
  const { server, write, send } = setup({ saved: brother });
  await screen.findByText("Tu tienda todavía no tiene impresora.");
  expect(screen.getByText("Sucursal: Surco")).toBeTruthy();
  await press("Elegir impresora");
  await screen.findByText("La impresora que elijas queda para Surco.");
  await row(/^Xprinter XP-420B/);
  await screen.findByText("Impresora guardada para Surco.");
  expect(server.save).toHaveBeenCalledWith(surco.id, xprinter);
  expect(screen.getByText("Cambiar impresora")).toBeTruthy();
  expect(write).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("a failed save keeps the dialog open, and Reintentar saves the same printer without connecting again", async () => {
  const save = jest.fn().mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }))
    .mockResolvedValue(ok({ branch: { id: surco.id, name: "Surco" }, printer: xprinter }));
  const { prepare } = setup({ api: { save } });
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  await row(/^Xprinter XP-420B/);
  await screen.findByText("No se pudo guardar la impresora de la tienda.");
  await press("Reintentar");
  await screen.findByText("Impresora guardada para Surco.");
  expect(save.mock.calls).toEqual([[surco.id, xprinter], [surco.id, xprinter]]);
  expect(prepare).toHaveBeenCalledTimes(1);
});

test("offers the phone's printer first only while the store has none", async () => {
  const { server } = setup({ saved: brother });
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByText("Usada en este teléfono: Brother QL-810W · 192.168.1.40");
  await press("Usar en la tienda");
  await screen.findByText("Impresora guardada para Surco.");
  expect(server.save).toHaveBeenCalledWith(surco.id, brother);
  await press("Cambiar impresora");
  await screen.findByText("Buscar de nuevo");
  expect(screen.queryByText("Usar en la tienda")).toBeNull();
});

test("on an iPhone, replacing a printer it cannot use asks first, and keeping it saves nothing", async () => {
  Platform.OS = "ios";
  const { server, prepare } = setup({ ios: true, stored: { [surco.id]: tpl } });
  await screen.findByText("TPL TD402S");
  expect(screen.getByText("Un iPhone no puede usarla.")).toBeTruthy();
  await press("Cambiar impresora");
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  await row(/^Xprinter XP-420B/);
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual(["¿Cambiar la impresora de la tienda?",
    "Todos los teléfonos dejarán de usar TPL TD402S · Bluetooth y usarán Xprinter XP-420B · 192.168.1.50."]);
  await answerAlert("Conservar la actual");
  expect(server.save).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await row(/^Xprinter XP-420B/);
  await answerAlert("Cambiar impresora");
  await screen.findByText("Impresora guardada para Surco.");
  expect(server.save).toHaveBeenCalledWith(surco.id, xprinter);
});

test("each row says which labels to load", async () => {
  setup({ found: [brother, xprinter] });
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByRole("button", { name: /^Xprinter XP-420B.*Etiquetas de 100 × 150 mm/ });
  expect(screen.getByRole("button", { name: /^Brother QL-810W.*Rollo de 62 × 100 mm \(DK-11202\)/ })).toBeTruthy();
  expect(screen.getByText("Coloca antes las etiquetas que indica tu impresora. La app no detecta el tamaño.")).toBeTruthy();
});

test("the printer screen tells a failed read from a store without a printer", async () => {
  const read = jest.fn().mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }))
    .mockResolvedValue(ok({ branch: null, printer: null }));
  setup({ api: { read } });
  await screen.findByText("No pudimos leer la impresora de la tienda.");
  expect(screen.queryByText("Tu tienda todavía no tiene impresora.")).toBeNull();
  await press("Reintentar");
  await screen.findByText("Tu tienda todavía no tiene impresora.");
});

test("changing the branch in the printer screen does not change the remembered one", async () => {
  setup({ stored: { [gamarra.id]: brother, [surco.id]: xprinter } });
  await screen.findByText("Xprinter XP-420B");
  await press("Cambiar");
  expect(screen.getByText("¿De qué sucursal es la impresora?")).toBeTruthy();
  await press("Gamarra");
  await screen.findByText("Brother QL-810W");
  expect(screen.getByText("Sucursal: Gamarra")).toBeTruthy();
  expect(remembered.get("company:seller")).toBe(surco.id);
});

test("a seller with several branches and none remembered is asked, and nothing is remembered", async () => {
  remembered.clear();
  const { server } = setup({ stored: { [surco.id]: xprinter } });
  await screen.findByText("¿De qué sucursal es la impresora?");
  expect(server.read).not.toHaveBeenCalled();
  await press("Surco");
  await screen.findByText("Xprinter XP-420B");
  expect(remembered.size).toBe(0);
});

test("the printer screen is in Portuguese", async () => {
  await i18n.changeLanguage("pt-BR");
  setup();
  await screen.findByText("Sua loja ainda não tem impressora.");
  await press("Escolher impressora");
  await waitFor(() => expect(screen.getByText("A impressora que você escolher fica para Surco.")).toBeTruthy());
});

test("the Settings row is described by the store's printer", async () => {
  setup({ stored: { [surco.id]: xprinter } });
  await screen.findByText("Xprinter XP-420B");
  render(<StorePrinterSettingsRow onPress={jest.fn()} />);
  await screen.findByText("Xprinter XP-420B · 192.168.1.50");
});

/** Opens the picker and types the address of the printer the search finds. */
async function typeXprinter() {
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  await press("Escribir dirección IP");
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192.168.1.50");
  await press("Usar esta impresora");
}
const located = async () => ok(tsplAdapter.fromLabelPrinter(xprinter)!);

test("a typed printer whose save fails returns to the list, and Reintentar saves the same one", async () => {
  const save = jest.fn().mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }))
    .mockResolvedValue(ok({ branch: { id: surco.id, name: "Surco" }, printer: xprinter }));
  const { prepare } = setup({ api: { save }, found: [brother, xprinter], locate: located });
  await typeXprinter();
  await screen.findByText("No se pudo guardar la impresora de la tienda.");
  expect(screen.getByRole("button", { name: "Buscar de nuevo" }).props.accessibilityState).toMatchObject({ disabled: false });
  expect(screen.getByRole("button", { name: /^Brother/ }).props.accessibilityState).toMatchObject({ disabled: false });
  await press("Reintentar");
  await screen.findByText("Impresora guardada para Surco.");
  expect(save.mock.calls).toEqual([[surco.id, xprinter], [surco.id, xprinter]]);
  expect(prepare).toHaveBeenCalledTimes(1);
});

test("the address form stays open while its printer is being saved", async () => {
  let finish!: () => void;
  const save = jest.fn(() => new Promise<Awaited<ReturnType<StorePrinterApi["save"]>>>((resolve) => {
    finish = () => resolve(ok({ branch: { id: surco.id, name: "Surco" }, printer: xprinter }));
  }));
  setup({ api: { save }, found: [brother], locate: located });
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByRole("button", { name: /^Brother/ });
  await press("Escribir dirección IP");
  fireEvent.changeText(screen.getByLabelText("Dirección IP de la impresora"), "192.168.1.50");
  await press("Usar esta impresora");
  expect(screen.getByRole("button", { name: "Volver a la lista" }).props.accessibilityState).toMatchObject({ disabled: true });
  await press("Volver a la lista");
  await act(async () => { fireEvent(screen.getByLabelText("Dirección IP de la impresora"), "requestClose"); });
  expect(screen.getByLabelText("Dirección IP de la impresora")).toBeTruthy();
  await act(async () => finish());
  await screen.findByText("Impresora guardada para Surco.");
});

test("the offered printer says that it is connecting", async () => {
  setup({ saved: brother });
  await screen.findByText("Elegir impresora");
  await press("Elegir impresora");
  await screen.findByRole("button", { name: "Usar en la tienda" });
  // Never resolves: the phone stays connecting.
  jest.spyOn(mockPrinting.current!, "prepareChoice").mockReturnValue(new Promise(() => {}));
  await press("Usar en la tienda");
  expect(screen.getByRole("button", { name: "Conectando…" }).props.accessibilityState).toMatchObject({ disabled: true });
});
