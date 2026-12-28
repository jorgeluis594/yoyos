import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";
import { err, ok } from "@shared/functional";
import type { LabelPrinter } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import { ToastProvider } from "@mobile/components/ui/toast";
import { DispatchPrinterSetup, type DispatchPrintActions } from "@mobile/features/orders/presentation/dispatch-print-sheet";
import { createPrintingOperations } from "@mobile/features/printing/application/printing-operations";
import { createStorePrinter } from "@mobile/features/printing/application/store-printer";
import { tsplAdapter } from "@mobile/features/printing/infrastructure/tspl/tspl-adapter";
import { PrintProvider } from "@mobile/features/printing/presentation/print-provider";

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
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const xprinter: LabelPrinter = { adapter: "tspl", model: "XP-420B", connection: { kind: "network", address: "192.168.1.50" as LocalNetworkAddress } };
const permission = "Permite el Bluetooth para encontrar impresoras cercanas.";

/** The setup dialog with the real store chooser; the server refuses every save. */
function setup(reason: "not-responding" | "permission" | "bluetooth-off", problems: { code: "BLUETOOTH_PERMISSION_DENIED" | "BLUETOOTH_OFF"; message: string }[] = []) {
  mockPrinting.current = createPrintingOperations({
    adapters: [{ ...tsplAdapter, prepare: async (selection) => ok(selection), discover: async () => ({ printers: [tsplAdapter.fromLabelPrinter(xprinter)!], problems }) }],
    preferences: { read: async () => ok(null), write: async () => ok(undefined) },
    temporaryDocuments: { remove: async () => ok(undefined) }, refreshStoreAddress: async () => undefined, reportDiagnostic: jest.fn(),
  });
  mockPrinting.store = createStorePrinter({
    api: { read: jest.fn(), save: async () => err({ code: "NETWORK_ERROR", message: "offline" }), updateAddress: jest.fn() },
    toLabelPrinter: mockPrinting.current.toLabelPrinter, fromLabelPrinter: mockPrinting.current.fromLabelPrinter, reportDiagnostic: jest.fn(),
  });
  const actions = { retry: jest.fn(), close: jest.fn(), printerChosen: jest.fn() } as unknown as DispatchPrintActions;
  render(<ToastProvider><PrintProvider><DispatchPrinterSetup actions={actions} onChangeBranch={jest.fn()} chooser={null}
    session={{ kind: "setup", reason, place: { branch: null, options: [] }, printer: tsplAdapter.fromLabelPrinter(xprinter)!, batch: { entries: [], left: [], touched: false } }} />
  </PrintProvider></ToastProvider>);
  return actions;
}
const platform = Platform.OS;
beforeEach(() => { Platform.OS = "android"; });
afterEach(() => { Platform.OS = platform; });

test("after a failed save the only Reintentar is the one that saves the chosen printer", async () => {
  const actions = setup("not-responding");
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  expect(screen.getAllByText("Reintentar")).toHaveLength(1);
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: /^Xprinter XP-420B/ })); });
  await screen.findByText("No se pudo guardar la impresora de la tienda.");
  expect(screen.getAllByText("Reintentar")).toHaveLength(1);
  await act(async () => { fireEvent.press(screen.getByText("Reintentar")); });
  expect(actions.retry).not.toHaveBeenCalled();
});

test("with the Bluetooth permission denied the text and Abrir ajustes appear once", async () => {
  setup("permission", [{ code: "BLUETOOTH_PERMISSION_DENIED", message: "denied" }]);
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  expect(screen.getAllByText(permission)).toHaveLength(1);
  expect(screen.getAllByText(/Abrir ajustes/)).toHaveLength(1);
});

test("with Bluetooth off the text appears once", async () => {
  setup("bluetooth-off", [{ code: "BLUETOOTH_OFF", message: "off" }]);
  await screen.findByRole("button", { name: /^Xprinter XP-420B/ });
  expect(screen.getAllByText("Activa el Bluetooth para encontrar impresoras cercanas.")).toHaveLength(1);
});
