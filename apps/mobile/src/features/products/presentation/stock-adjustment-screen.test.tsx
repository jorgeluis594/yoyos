import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ok } from "@shared/functional";
import { ToastProvider } from "@mobile/components/ui/toast";
import i18n from "@mobile/i18n";
import StockAdjustmentScreen from "./stock-adjustment-screen";

const variantId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";
const mockSearch = jest.fn();
const mockRecord = jest.fn();
const mockDismissTo = jest.fn();
const mockDispatch = jest.fn();
const mockConfirm = jest.fn();
const mockUuid = jest.fn();
let mockParams: Record<string, string> = {};
let mockGuard: { active: boolean; handler: (event: { data: { action: unknown } }) => void } = { active: false, handler: () => {} };

// Branches off: every screen is the one of a business with one warehouse.
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [{ id: "w1", name: "Principal" }] } }, refresh: jest.fn(),
}) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ dismissTo: mockDismissTo, back: () => { if (mockGuard.active) mockGuard.handler({ data: { action: { type: "GO_BACK" } } }); } }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ dispatch: mockDispatch }),
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (active: boolean, handler: typeof mockGuard.handler) => { mockGuard = { active, handler }; } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => mockUuid() }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (options: unknown) => mockConfirm(options) }));
jest.mock("@mobile/features/products/composition", () => ({
  stock: { searchStockVariants: (...args: unknown[]) => mockSearch(...args), recordStockAdjustment: (...args: unknown[]) => mockRecord(...args) },
}));

const product = (id: string, name: string, optionValues: string[], stock: number) =>
  ({ id: `p-${id}`, name, hidden: false, hasOptions: optionValues.length > 0, variants: [{ id, optionValues, sku: null, stock, status: "active" }] });
const polo = product(variantId, "Polo básico", ["M", "Azul"], 20);

async function open() {
  await render(<ToastProvider><StockAdjustmentScreen /></ToastProvider>);
}
async function addVariant(products = [polo], label = "M / Azul · 20 en stock") {
  mockSearch.mockResolvedValue(ok(products));
  await fireEvent.press(screen.getByRole("button", { name: "Agregar variante" }));
  await fireEvent.changeText(screen.getByLabelText("Nombre o SKU"), "polo");
  await act(async () => { jest.advanceTimersByTime(350); });
  await fireEvent.press(await screen.findByRole("button", { name: label }));
}
const quantity = () => screen.getByLabelText("Cantidad para M / Azul");

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockParams = {};
  mockGuard = { active: false, handler: () => {} };
  mockUuid.mockReturnValue("00000000-0000-4000-8000-0000000000a1");
  await i18n.changeLanguage("es");
});
afterEach(() => { jest.useRealTimers(); });

test("tapping minus twice on «M / Azul» 20 reads «−2» and «20 → 18», and saving opens the history with the toast", async () => {
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  await open();
  await addVariant();
  await fireEvent.press(screen.getByRole("button", { name: "Restar 1 a M / Azul" }));
  await fireEvent.press(screen.getByRole("button", { name: "Restar 1 a M / Azul" }));
  expect(quantity().props.value).toBe("−2");
  expect(screen.getByText("20 → 18")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  expect(mockRecord).toHaveBeenCalledWith({ id: "00000000-0000-4000-8000-0000000000a1", lines: [{ variantId, quantity: -2 }], note: null });
  expect(await screen.findByText("Ajuste guardado: 1 variante actualizada.")).toBeTruthy();
  expect(mockDismissTo).toHaveBeenCalledWith(expect.objectContaining({ pathname: "/products/stock-movements" }));
});

test("a lost response locks the adjustment form with the in-doubt notice and Reintentar", async () => {
  mockRecord.mockResolvedValue({ status: "in_doubt" });
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  const notice = "No sabemos si el ajuste se guardó. Toca «Reintentar»: si ya se guardó, no se registra dos veces.";
  expect(await screen.findByText(notice)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Guardar ajuste" })).toBeNull();
  expect(screen.getByRole("button", { name: "Agregar variante" }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(quantity(), "9");
  expect(quantity().props.value).toBe("+5");
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(screen.queryByText("No sabemos si el ajuste se guardó.")).toBeNull();
  expect(screen.getByText(notice)).toBeTruthy();
});

test("Reintentar after in doubt resends the same id and shows «Este ajuste ya estaba guardado.» on 409", async () => {
  mockRecord.mockResolvedValueOnce({ status: "in_doubt" }).mockResolvedValueOnce({ status: "already_saved" });
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Este ajuste ya estaba guardado.")).toBeTruthy();
  expect(mockRecord).toHaveBeenCalledTimes(2);
  expect(mockRecord.mock.calls[1][0]).toEqual(mockRecord.mock.calls[0][0]);
  expect(mockDismissTo).toHaveBeenCalled();
});

test("a rejected adjustment marks the short row with «Quedan 3» and keeps every value", async () => {
  mockRecord.mockResolvedValue({ status: "rejected", reason: "insufficient_stock", lines: [{ variantId, available: 3 }] });
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "-5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  expect(await screen.findByText("Quedan 3")).toBeTruthy();
  expect(screen.getByText("No se guardó el ajuste: «Polo básico · M / Azul» tiene 3 y no puedes restar 5.")).toBeTruthy();
  expect(screen.getByText("Stock actual 3")).toBeTruthy();
  expect(quantity().props.value).toBe("−5");
  expect(screen.getByRole("button", { name: "Guardar ajuste" })).toBeTruthy();
});

test("offline before sending keeps the form editable", async () => {
  mockRecord.mockResolvedValue({ status: "not_sent" });
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  expect(await screen.findByText("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.")).toBeTruthy();
  await fireEvent.changeText(quantity(), "7");
  expect(quantity().props.value).toBe("+7");
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  await fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(mockRecord.mock.calls[1][0]).toEqual({ id: "00000000-0000-4000-8000-0000000000a1", lines: [{ variantId, quantity: 7 }], note: null });
});

test("a row with a subtraction larger than the stock shows «Quedan 20. No puedes restar 25.» and nothing is sent", async () => {
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "-25");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  expect(await screen.findByText("Quedan 20. No puedes restar 25.")).toBeTruthy();
  expect(mockRecord).not.toHaveBeenCalled();
});

test("Cancelar with rows added asks «¿Descartar ajuste?» and Seguir editando keeps rows and quantities", async () => {
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
  expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "¿Descartar ajuste?", description: "Se perderán las variantes y cantidades que agregaste.", confirmLabel: "Descartar", cancelLabel: "Seguir editando" }));
  expect(quantity().props.value).toBe("+5");
  expect(mockDispatch).not.toHaveBeenCalled();
  mockConfirm.mock.calls[0][0].onConfirm();
  expect(mockDispatch).toHaveBeenCalled();
});

test("Cancelar without rows leaves without asking", async () => {
  await open();
  expect(mockGuard.active).toBe(false);
});

test("Cancelar while in doubt asks with the «Puede que ya se haya guardado» message", async () => {
  mockRecord.mockResolvedValue({ status: "in_doubt" });
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  await screen.findByRole("button", { name: "Reintentar" });
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
  expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ description: "Puede que ya se haya guardado. Revisa «Movimientos de stock» antes de registrarlo otra vez." }));
});

test("a new form after discarding gets a new adjustment id", async () => {
  mockUuid.mockReturnValueOnce("00000000-0000-4000-8000-0000000000b1").mockReturnValueOnce("00000000-0000-4000-8000-0000000000b2");
  mockRecord.mockResolvedValue({ status: "not_sent" });
  for (let form = 0; form < 2; form++) {
    const view = await render(<ToastProvider><StockAdjustmentScreen /></ToastProvider>);
    await addVariant();
    await fireEvent.changeText(quantity(), "5");
    await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
    view.unmount();
  }
  expect(mockRecord.mock.calls.map((call) => call[0].id)).toEqual(["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2"]);
});

test("the search sheet marks a variant already in the adjustment and cannot add it twice", async () => {
  await open();
  await addVariant();
  mockSearch.mockResolvedValue(ok([polo, product(otherId, "Polo básico", ["L", "Azul"], 3)]));
  await fireEvent.press(screen.getByRole("button", { name: "Agregar variante" }));
  await fireEvent.changeText(screen.getByLabelText("Nombre o SKU"), "polo");
  await act(async () => { jest.advanceTimersByTime(350); });
  const taken = await screen.findByRole("button", { name: "M / Azul · 20 en stock. Ya está en el ajuste" });
  expect(taken.props.accessibilityState.disabled).toBe(true);
});

test("Nuevo ajuste from a variant's history opens with that variant already added", async () => {
  mockParams = { variantId, search: "Polo básico" };
  mockSearch.mockResolvedValue(ok([polo]));
  await open();
  await act(async () => {});
  expect(mockSearch).toHaveBeenCalledWith("Polo básico", undefined, undefined);
  expect(quantity()).toBeTruthy();
});

test("Cancelar while the adjustment is being sent asks with the «Puede que ya se haya guardado» message", async () => {
  mockRecord.mockReturnValue(new Promise(() => {}));
  await open();
  await addVariant();
  await fireEvent.changeText(quantity(), "5");
  await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" }));
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
  expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ description: "Puede que ya se haya guardado. Revisa «Movimientos de stock» antes de registrarlo otra vez." }));
});
