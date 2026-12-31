import { Platform } from "react-native";
import { SymbolView } from "expo-symbols";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import NewOrderScreen from "@mobile/features/orders/presentation/new-order-screen";
import { titleCase, type District } from "@shared/locations";
import { peruPlaces } from "@shared/countries/peru/places";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import i18n from "@mobile/i18n";
import { sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import { branchOf, gamarra, refreshPlaces, remembered, resetPlaces, setPlaces, surco } from "@mobile/features/branches/testing/places-mock";
import { loadedChoices, resetPaymentChoices, transferMethod, walletMethod } from "@mobile/features/orders/testing/payment-methods-fixtures";
const { getDistrict, getProvinces, departments, provinceLabel } = peruPlaces;

const mockId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const mockReplace = jest.fn();
const mockCompleteOrder = jest.fn();
const mockQuotation = jest.fn();
const mockSettingsGet = jest.fn();
let mockPending: unknown = ok([]);
const mockRefreshPending = jest.fn(async () => {});
const mockSyncPending = jest.fn();
const mockDiscardPending = jest.fn();
const mockLoadReview = jest.fn();
const mockReviewOrder = jest.fn();
const mockDiscardHeld = jest.fn();
const mockLoadCatalog = jest.fn();
let mockSearchedBranches: (string | undefined)[] = [];
let mockDirty = false;
let mockPermissions: readonly string[] | null = null;
let mockDiscountLimit: unknown = { kind: "none" };
let mockCountry = "PE";
let mockNextId = 3;
let mockDiscardVersion = 0;
let mockOffline = false;
let mockStock = 3;
let mockTiers: { minQuantity: number; unitPrice: number }[] = [];
let mockPromotions: { id: string; name: string; value: { kind: "percent"; percent: number } }[] = [];
const mockSetDirty = jest.fn((value: boolean) => { mockDirty = value; });
const mockDispatch = jest.fn();
const mockUsePreventRemove = jest.fn();
const mockShowConfirmation = jest.fn();
const mockShow = jest.fn();
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/orders/presentation/dispatch-print-provider", () => ({ useDispatchPrint: () => ({ open: jest.fn(), active: false, show: jest.fn() }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: mockReplace }),
  useNavigation: () => ({ dispatch: mockDispatch }) }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (...args: unknown[]) => mockUsePreventRemove(...args) }));
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (...args: unknown[]) => mockShowConfirmation(...args) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => mockId(mockNextId++) }));
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isConnected: !mockOffline, isInternetReachable: !mockOffline }),
  getNetworkStateAsync: async () => ({ isConnected: !mockOffline, isInternetReachable: !mockOffline }) }));
jest.mock("@mobile/features/customers/composition", () => ({ customers: { search: jest.fn(), conflicts: jest.fn() } }));
jest.mock("@mobile/features/orders/presentation/use-payment-methods", () => jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").usePaymentMethodsMock());
jest.mock("@mobile/features/orders/composition", () => ({ orders: {
  get loadOrderDetail() { return jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").detailOf(this); },
  discardPendingOrderConfirmation: (...args: unknown[]) => mockDiscardPending(...args),
  loadPendingOrderReview: (...args: unknown[]) => mockLoadReview(...args),
  reviewPendingOrder: (...args: unknown[]) => mockReviewOrder(...args),
  discardHeldSale: (...args: unknown[]) => mockDiscardHeld(...args),
  loadOrderCatalog: (...args: unknown[]) => mockLoadCatalog(...args),
  searchOrderCatalog: async (_search: string, branchId?: string) => (mockSearchedBranches.push(branchId), { success: true, data: [{ id: mockId(4), name: "Camisa", currency: "PEN", promotions: mockPromotions,
    variants: [{ id: mockId(2), attributes: { Talla: "M" }, sku: "CAM-M", price: 10, stock: mockStock, volumePrices: mockTiers }] }] }),
  completeOrder: (...args: unknown[]) => mockCompleteOrder(...args),
  discountLimit: async () => ({ success: true, data: mockDiscountLimit }),
} }));
jest.mock("@mobile/features/delivery-settings/composition", () => ({ deliverySettings: {
  get: (...args: unknown[]) => mockSettingsGet(...args), createQuotation: (...args: unknown[]) => mockQuotation(...args),
} }));
jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children, onPressAction }: { children: React.ReactNode; onPressAction: (event: { nativeEvent: { event: string } }) => void }) =>
    <View {...{ onValueChange: (index: number) => onPressAction({ nativeEvent: { event: String(index) } }) }}>{children}</View> };
});
jest.mock("@expo/ui/community/datetime-picker", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { DateTimePicker: ({ testID, onValueChange }: { testID?: string; onValueChange: (event: unknown, date: Date) => void }) =>
    <View testID={testID} {...{ onValueChange }} /> };
});
jest.mock("@expo/ui", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Picker = ({ onValueChange, children, testID, selectedValue }: { onValueChange: (value: number) => void; children: React.ReactNode; testID?: string; selectedValue: number }) => <View testID={testID} accessible accessibilityRole="adjustable" {...{ onValueChange, selectedValue }}>{children}</View>;
  Picker.Item = function PickerItem() { return null; };
  return { Host: View, Picker };
});
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: mockPermissions ?? jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions,
  company: { id: mockId(1), name: "Mi tienda", country: mockCountry }, user: { id: "seller" },
} }) }));
jest.mock("@mobile/features/orders/presentation/order-draft-guard", () => ({ useOrderDraft: () => ({
  dirty: mockDirty, setDirty: mockSetDirty, discardVersion: mockDiscardVersion,
}) }));
jest.mock("@mobile/features/orders/presentation/pending-order-sync-provider", () => ({ usePendingOrders: () => ({
  pending: mockPending, refresh: mockRefreshPending, trigger: mockSyncPending }) }));
jest.mock("@mobile/features/orders/presentation/order-result", () => ({ useOrderResult: () => ({ show: mockShow }) }));
jest.mock("react-native-screens/experimental", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const firstRate = { optionId: "00000000-0000-4000-8000-000000000060", id: mockId(30), method: "home" as const, name: "Standard", zoneName: "Lima", price: { amount: 8, currency: "PEN" as const } };
const secondRate = { ...firstRate, optionId: "00000000-0000-4000-8000-000000000061", name: "Express", id: mockId(31), price: { amount: 12, currency: "PEN" as const } };
const branch = { id: mockId(40), name: "Branch", address: "Av. Test 123", courier: { id: mockId(41), name: "Shalom" },
  location: { country: "PE" as const, districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" } };
const freeAgency = { ...firstRate, optionId: "00000000-0000-4000-8000-000000000062", name: "Courier", id: mockId(32), method: "agency" as const, price: { amount: 0, currency: "PEN" as const }, agencies: [branch] };
const quotation = { id: mockId(33), districtCode: "150122", rates: [firstRate, secondRate, freeAgency] };
const allMethods: DeliverySettingsResponse = { version: 1, home: { enabled: true }, agency: { enabled: true }, couriers: [],
  store: { enabled: true, pickupPoint: { name: "Pickup", address: "Current pickup", instructions: null } } };
const pickPlace = (screen: ReturnType<typeof render>, level: "department" | "province" | "district", name: string) => {
  fireEvent(screen.getByTestId(`delivery-${level}`), "focus");
  fireEvent.press(screen.getByRole("menuitem", { name }));
};
function pickDistrict(screen: ReturnType<typeof render>, district: District) {
  // Emptying first makes a repeated choice clear the levels below, so it quotes again.
  fireEvent.changeText(screen.getByTestId("delivery-department"), "");
  pickPlace(screen, "department", titleCase(departments.find(item => item.code === district.departmentCode)!.name));
  pickPlace(screen, "province", provinceLabel(district.provinceCode, getProvinces(district.departmentCode).find(item => item.code === district.provinceCode)!.name));
  pickPlace(screen, "district", titleCase(district.name));
}
function selectDistrict(screen: ReturnType<typeof render>, code = "150122") {
  const edit = screen.queryByRole("button", { name: /^Distrito:/ });
  if (edit) fireEvent.press(edit);
  const district = getDistrict(code)!;
  pickDistrict(screen, district);
}
const radio = (screen: ReturnType<typeof render>, name: RegExp) => screen.getByRole("radio", { name });
const choose = (screen: ReturnType<typeof render>, name: RegExp) => fireEvent.press(radio(screen, name));
async function chooseRate(screen: ReturnType<typeof render>, name: RegExp) {
  await screen.findByRole("radio", { name });
  choose(screen, name);
}
const pickup = () => new RegExp(`^${i18n.t("pickupStoreTitle")}`);
/** Pressing save with an incomplete delivery asks for what is missing and sends nothing. */
function expectNotSaved(screen: ReturnType<typeof render>, button = "Guardar pedido") {
  fireEvent.press(screen.getByRole("button", { name: button }));
  expect(mockCompleteOrder.mock.calls.length + mockReviewOrder.mock.calls.length).toBe(0);
}
function openPayment(screen: ReturnType<typeof render>) {
  fireEvent.press(screen.getByRole("button", { name: /^(Registrar pago|Cobrar saldo)/ }));
}
function advance(screen: ReturnType<typeof render>, amount: string, deductStock = false) {
  openPayment(screen);
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), amount);
  if (deductStock) fireEvent(screen.getByLabelText("Descontar stock con abono parcial"), "valueChange", true);
  fireEvent.press(screen.getByRole("button", { name: /^Registrar .*\d/ }));
}
function payFull(screen: ReturnType<typeof render>) {
  openPayment(screen);
  fireEvent.press(screen.getByRole("button", { name: /^Registrar .*\d/ }));
}
function markDelivered(screen: ReturnType<typeof render>) {
  fireEvent.press(screen.getByRole("button", { name: /^Estado de entrega/ }));
  fireEvent.press(screen.getByRole("radio", { name: "Entregado" }));
}
async function review() {
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  return screen;
}

test("review preserves payment and shows one save action", async () => {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 10, currency: "PEN" },
    order: { id: mockId(3) } }));
  const screen = await review();
  expect(screen.getByText("Productos (referencial)")).toBeTruthy();
  expect(screen.getByLabelText("Pendiente")).toBeTruthy();
  advance(screen, "5");
  expect(screen.getByLabelText(/^Pago parcial · falta S\/\s*5\.00$/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Guardar pedido" })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({
    payments: [expect.objectContaining({ amount: "5" })],
  }), mockId(1));
});

test("scheduled dispatch date is sent when chosen and omitted otherwise", async () => {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 10, currency: "PEN" },
    order: { id: mockId(3) } }));
  const withoutDay = await review();
  fireEvent.press(withoutDay.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockCompleteOrder.mock.calls[0][0]).not.toHaveProperty("scheduledDispatchDate");
  withoutDay.unmount();
  mockCompleteOrder.mockClear();
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Despacho: / }));
  fireEvent(screen.getByTestId("order-despacho-picker"), "valueChange", {}, new Date(2026, 9, 20, 12));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockCompleteOrder.mock.calls[0][0]).toEqual(expect.objectContaining({ scheduledDispatchDate: "2026-10-20" }));
});

test("products stay read-only on the form and returning preserves entered data", async () => {
  const screen = await review();
  expect(screen.queryByRole("button", { name: "+" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Artículos, 1 producto/ })).toHaveProp("accessibilityState", expect.objectContaining({ expanded: false }));
  fireEvent.press(screen.getByRole("button", { name: /^Artículos/ }));
  expect(screen.getByText("Talla: M")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Quitar" })).toBeNull();
  advance(screen, "10");
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  expect(screen.getByRole("button", { name: "Estado de entrega: Entrega pendiente" })).toBeTruthy();
  markDelivered(screen);
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Calle 1");
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  expect(screen.getByRole("button", { name: "+" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getByRole("button", { name: /^Quitar pago/ })).toBeTruthy();
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Calle 1");
  expect(screen.getByRole("button", { name: "Estado de entrega: Entregado" })).toBeTruthy();
});

test("delivered status explains missing payment and allows saving with a payment, even a partial one", async () => {
  const screen = await review();
  markDelivered(screen);
  expect(screen.getByText(/Registra al menos un pago/)).toHaveProp("accessibilityRole", "alert");
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  advance(screen, "10");
  expect(screen.queryByText(/Registra al menos un pago/)).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
});
beforeEach(() => { resetPlaces(); mockSearchedBranches = []; jest.clearAllMocks(); resetPaymentChoices(); mockQuotation.mockReset(); mockSettingsGet.mockReset();
  mockQuotation.mockResolvedValue(ok(quotation));
  mockSettingsGet.mockResolvedValue(ok({ version: 1, home: { enabled: true }, store: { enabled: false, pickupPoint: null }, agency: { enabled: false }, couriers: [] })); mockNextId = 3; mockCountry = "PE"; mockDirty = false; mockPermissions = null; mockDiscountLimit = { kind: "none" }; mockDiscardVersion = 0; mockOffline = false; mockPending = ok([]); mockStock = 3; mockTiers = []; mockPromotions = []; });

async function reviewWithQuantity(stock: number, quantity: number) {
  mockStock = stock;
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  for (let count = 1; count < quantity; count++) fireEvent.press(screen.getByRole("button", { name: "+" }));
  return screen;
}
const stockWarning = /disponibles?\. Puedes guardarlo y cobrarlo/;

test("line warning says how many units are available and what happens, only above the shown stock", async () => {
  const screen = await reviewWithQuantity(0, 4);
  expect(screen.getByText("Solo hay 0 disponibles. Puedes guardarlo y cobrarlo; si lo cobras, quedará esperando stock y no podrás enviarlo hasta que se descuente.")).toBeTruthy();
  screen.unmount();
  const single = await reviewWithQuantity(1, 2);
  expect(single.getByText(/^Solo hay 1 disponible\. Puedes guardar/)).toBeTruthy();
  single.unmount();
  const within = await reviewWithQuantity(3, 3);
  expect(within.queryByText(stockWarning)).toBeNull();
});

test("line warning renders as a note with the warning icon", async () => {
  const screen = await reviewWithQuantity(0, 4);
  expect(screen.getByText(stockWarning)).toBeTruthy();
  expect(screen.UNSAFE_getAllByType(SymbolView).some(node => node.props.name?.android === "warning")).toBe(true);
});

test("line warning is in Portuguese with the available count", async () => {
  try {
    const screen = await reviewWithQuantity(2, 3);
    await act(async () => { await i18n.changeLanguage("pt-BR"); });
    expect(screen.getByText("Só há 2 disponíveis. Você pode salvá-lo e cobrá-lo; se cobrar, ficará aguardando estoque e você não poderá enviá-lo até que seja descontado.")).toBeTruthy();
  } finally { await i18n.changeLanguage("es"); }
});

test("payment that covers the total with quantity above stock warns early and keeps Save enabled", async () => {
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  advance(screen, "40");
  expect(screen.getByText(/Falta stock: se guardará con los pagos y quedará esperando stock\./)).toHaveProp("accessibilityRole", "alert");
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: /^Quitar pago/ }));
  advance(screen, "5");
  expect(screen.queryByText(/Falta stock: se guardará con los pagos y quedará esperando stock\./)).toBeNull();
});

async function payFully(quantity: number) {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 40, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await reviewWithQuantity(3, quantity);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  payFull(screen);
  return screen;
}

test("saves a short-stock sale with every payment and no dialog", async () => {
  const screen = await payFully(4);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockShowConfirmation).not.toHaveBeenCalled();
  const sent = mockCompleteOrder.mock.calls[0][0];
  expect(sent.payments).toEqual([expect.objectContaining({ amount: "40.00" })]);
  expect(sent).not.toHaveProperty("deferStockDeduction");
  expect(mockCompleteOrder.mock.calls[0][1]).toBe(mockId(1));
});

test("a short-stock sale keeps a partial advance with its stock deduction option and sends it once", async () => {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 40, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  advance(screen, "10", true);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockShowConfirmation).not.toHaveBeenCalled();
  expect(mockCompleteOrder.mock.calls[0][0].payments).toEqual([expect.objectContaining({ amount: "10", deductStockIfPartial: true })]);
  expect(mockCompleteOrder.mock.calls[0][0]).not.toHaveProperty("deferStockDeduction");
});

test("labels the partial deduction box «Descontar stock con abono parcial» in every sheet", async () => {
  const screen = await reviewWithQuantity(3, 1);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  openPayment(screen);
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), "5");
  expect(screen.getByLabelText("Descontar stock con abono parcial")).toBeTruthy();
  expect(screen.queryByLabelText("Descontar stock ahora")).toBeNull();
  fireEvent.changeText(screen.getByLabelText(/Monto/), "10");
  expect(screen.getByText("No hace falta: al cubrir el saldo, el stock se descuenta solo.")).toBeTruthy();
});

test("Pagado with quantity within stock sends directly without a dialog", async () => {
  const screen = await payFully(3);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockShowConfirmation).not.toHaveBeenCalled();
});

test("Pagado sheet with quantity above stock shows the alert, and lowering the quantity removes it", async () => {
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  payFull(screen);
  expect(screen.getByText(/Falta stock: se guardará con los pagos y quedará esperando stock\./)).toHaveProp("accessibilityRole", "alert");
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  fireEvent.press(screen.getByRole("button", { name: "−" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.queryByText(/Falta stock: se guardará con los pagos y quedará esperando stock\./)).toBeNull();
});

test("keeps blocking a delivered sale with short stock", async () => {
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  advance(screen, "40");
  markDelivered(screen);
  expect(screen.getAllByRole("alert").filter(node => /cantidad/.test(String(node.props.children)))).toHaveLength(1);
  expect(screen.queryByText(/Falta stock:/)).toBeNull();
  expect(screen.getByText(/Reduce la cantidad para guardarlo como entregado\./)).toBeTruthy();
  expect(screen.queryByText(/deja el pago como pendiente/)).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  expect(mockShowConfirmation).not.toHaveBeenCalled();
});

test("delivered without payment still reports the stock need and blocks saving", async () => {
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  markDelivered(screen);
  expect(screen.getByText(/Reduce la cantidad para guardarlo como entregado\./)).toHaveProp("accessibilityRole", "alert");
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
});

test("pending order with quantity above stock still saves and is sent", async () => {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 40, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({
    items: [expect.objectContaining({ quantity: 4 })] }), mockId(1)));
});

test("stock warning texts exist in Spanish and Portuguese", () => {
  for (const language of ["es", "pt-BR"]) {
    for (const key of ["creationStockWarning", "paymentNeedsStock"]) {
      expect(i18n.getFixedT(language)(key, { count: 0 })).not.toBe(key);
    }
  }
});

test("Chile seller selects a variant, reviews the amount, and opens the completed sale", async () => {
  mockCountry = "CL";
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 10, currency: "PEN" },
    order: { id: mockId(3), total: 12 } }));
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getAllByText(/10[.,]00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ id: mockId(3) }), mockId(1)));
  expect(mockShow).toHaveBeenCalledWith({ id: mockId(3), shownTotal: { amount: 10, currency: "PEN" } });
  expect(mockReplace).toHaveBeenCalledWith(`/orders/${mockId(3)}`);
});

test("leaving with items asks to discard and reopening starts with an empty cart", async () => {
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  expect(mockSetDirty).toHaveBeenLastCalledWith(true);
  screen.rerender(<NewOrderScreen />);
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  const onLeave = mockUsePreventRemove.mock.lastCall?.[1];
  onLeave({ data: { action: { type: "GO_BACK" } } });
  expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "¿Descartar venta?" }));
  expect(mockDispatch).not.toHaveBeenCalled();
  mockShowConfirmation.mock.lastCall?.[0].onConfirm();
  expect(mockDispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
  screen.unmount();
  mockDirty = false;
  const reopened = render(<NewOrderScreen />);
  fireEvent.press(reopened.getByRole("button", { name: "Agregar productos" }));
  await reopened.findByText("Camisa");
  expect(reopened.getByRole("button", { name: "Continuar" })).toBeDisabled();
});

test("tab discard rearms draft protection for a new selection on the mounted screen", async () => {
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  expect(mockDirty).toBe(true);

  mockDirty = false;
  mockDiscardVersion += 1;
  screen.rerender(<NewOrderScreen />);
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  expect(mockDirty).toBe(false);

  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  fireEvent.press(await screen.findByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  expect(mockDirty).toBe(true);
  screen.rerender(<NewOrderScreen />);
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  mockUsePreventRemove.mock.lastCall?.[1]({ data: { action: { type: "GO_BACK" } } });
  expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "¿Descartar venta?" }));
  expect(mockDispatch).not.toHaveBeenCalled();
});

test("offline selection remains editable without a confirm action", async () => {
  mockOffline = true;
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Editar productos" })).toBeTruthy();
  expect(mockCompleteOrder).not.toHaveBeenCalled();
});

test('new sale translates selection and review actions to Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  try {
    const screen = render(<NewOrderScreen />);
    fireEvent.press(screen.getByRole("button", { name: "Adicionar produtos" }));
    await screen.findByText('Camisa');
    fireEvent.press(screen.getByRole('button', { name: /Camisa/ }));
    fireEvent.press(screen.getByRole('button', { name: 'Adicionar' }));
    fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('button', { name: 'Salvar pedido' })).toBeTruthy();
    expect(screen.getByText('Produtos (estimativa)')).toBeTruthy();
    screen.unmount();
  } finally {
    await i18n.changeLanguage('es');
  }
});

test("one save retains editable payments and delivery on rejection and prevents double taps", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "DELIVERY_UNAVAILABLE", message: "Unavailable" }));
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  // The buyer's payment includes the shipping, and the rate is not chosen yet: the total is not final, so nothing is refused.
  advance(screen, "5");
  advance(screen, "13");
  expect(screen.queryByText(/Este pago supera/)).toBeNull();
  choose(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  markDelivered(screen);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled());
  expect(mockCompleteOrder.mock.calls[0][0]).toMatchObject({ id: mockId(3), payments: [
    { paymentId: mockId(4), amount: "5" }, { paymentId: mockId(5), amount: "13" }],
    ratedDelivery: { expectedPrice: firstRate.price, delivery: { method: "home", rateId: firstRate.id,
      destination: { address: "Av. Lima 123", districtCode: "150122" }, recipient: { name: "Ana", phone: "+51999001" } } }, deliverImmediately: true });
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Av. Lima 123");
  expect(screen.getAllByRole("button", { name: /^Quitar pago/ })).toHaveLength(2);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(2));
  expect(mockCompleteOrder.mock.calls[1][0]).toEqual(mockCompleteOrder.mock.calls[0][0]);
});

test("decimal comma in an initial payment updates the summary and allows saving", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  openPayment(screen);
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), "1e309");
  expect(screen.getAllByRole("button", { name: /^Registrar/ }).at(-1)).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText(/Monto/), "5,50");
  fireEvent.press(screen.getByRole("button", { name: /^Registrar .*\d/ }));
  expect(screen.getAllByText(/5[.,]50/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({
    payments: [expect.objectContaining({ amount: "5.50" })],
  }), mockId(1)));
});

test("iPhone offers label printing in the new sale review", async () => {
  const platform = Platform.OS;
  Platform.OS = "ios";
  try {
    const screen = await review();
    fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
    expect(screen.getByRole("button", { name: /Rótulo/ })).toBeTruthy();
  } finally { Platform.OS = platform; }
});

test("new order selects one overlapping home rate and reviews the full charge without manual pricing", async () => {
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 22, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  expectNotSaved(screen);
  selectDistrict(screen);
  await chooseRate(screen, /^Express/);
  expect(screen.getAllByText(/S\/\s10\.00/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/S\/\s12\.00/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/S\/\s22\.00/).length).toBeGreaterThan(0);
  expect(screen.getByText("Saldo referencial")).toBeTruthy();
  expectNotSaved(screen);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Calle nueva");
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Recipient");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Calle nueva");
  expect(mockQuotation).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Cobrar el costo de entrega al cliente")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalled());
  expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ ratedDelivery: {
    expectedPrice: secondRate.price, delivery: { method: "home", rateId: secondRate.id,
      recipient: { name: "Recipient", phone: "+51999001", identity: { kind: "absent" } },
      destination: { districtCode: "150122", address: "Calle nueva", instructions: null } },
  } }), mockId(1));
});

test("the review summary marks a delivery paid at destination and the fee row, without adding them to the total", async () => {
  const fee = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment: "at_destination" as const };
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, deliveryPayment: "at_destination" as const, extraFee: fee }, secondRate] }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  expect(screen.getByText("Entrega · Pago en destino")).toBeTruthy();
  expect(screen.getByText("Embalaje · Pago en destino")).toBeTruthy();
  expect(screen.getAllByText(/S\/\s8\.00/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/S\/\s5\.00/).length).toBeGreaterThan(0);
  choose(screen, /^Express/);
  expect(screen.queryByText("Entrega · Pago en destino")).toBeNull();
});

test("new order rate list shows Se paga en destino and the estimate adds nothing", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, price: null, deliveryPayment: "at_destination" as const }, secondRate] }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  expect(screen.getAllByText(/Se paga en destino/).length).toBeGreaterThan(0);
});

test("price conflict preserves creation fields and requires explicit selection of refreshed rates", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "TOTAL_CHANGED", message: "Private", currentPrice: { amount: 10, currency: "PEN" } }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Preserved street");
  let finishSettings: ((result: ReturnType<typeof ok<DeliverySettingsResponse>>) => void) | undefined;
  mockSettingsGet.mockImplementationOnce(() => new Promise(resolve => { finishSettings = resolve; }));
  // Two rates: a single one would be selected without a click.
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, id: mockId(35), price: { amount: 10, currency: "PEN" } }, { ...secondRate, id: mockId(36), price: { amount: 11, currency: "PEN" } }] }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await screen.findByText(/La tarifa cambió/);
  expect(radio(screen, /^Standard/).props.accessibilityState.checked).toBe(false);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  await act(async () => { finishSettings?.(ok({ ...allMethods, store: { enabled: false, pickupPoint: null }, version: 2 })); });
  await waitFor(() => expect(mockQuotation).toHaveBeenCalledTimes(2));
  await screen.findByRole("radio", { name: /^Standard.*10\.00/ });
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  expect(mockCompleteOrder).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText(/Nombre del destinatario/)).toHaveProp("value", "Ana");
  expect(screen.queryByText("Private")).toBeNull();
  choose(screen, /^Standard/);
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Preserved street");
  expect(screen.getAllByText(/S\/\s20\.00/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
});

test("agency creation uses an explicit zero rate and requires identity without operational fields", async () => {
  mockSettingsGet.mockResolvedValue(ok(allMethods));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  selectDistrict(screen);
  await chooseRate(screen, /^Courier/);
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  expectNotSaved(screen);
  expect(radio(screen, /^Branch/).props.accessibilityState.checked).toBe(true);
  fireEvent(screen.getByTestId("delivery-document-type"), "valueChange", 0);
  fireEvent.changeText(screen.getByLabelText(/Número de documento/), "00123456");
  expect(screen.getAllByText(/S\/\s10\.00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ ratedDelivery: {
    expectedPrice: freeAgency.price, delivery: { method: "agency", rateId: freeAgency.id, districtCode: "150122", agencyId: branch.id,
      recipient: { name: "Ana", phone: "+51999001", identity: { kind: "document", documentType: "national_id", document: "00123456" } },
    },
  } }), mockId(1)));
});

test("quotation failure and empty coverage block creation while pickup remains explicitly free", async () => {
  mockSettingsGet.mockResolvedValue(ok(allMethods));
  mockQuotation.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "Offline" })).mockResolvedValue(ok({ ...quotation, rates: [] }));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await screen.findByText("No pudimos consultar los envíos.");
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await screen.findByText(/No hay envíos para/);
  // Store pickup is the only option left, so it is selected by itself.
  expect(screen.getByText("Current pickup")).toBeTruthy();
  expect(screen.getAllByText(/S\/\s0\.00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ ratedDelivery: {
    expectedPrice: { amount: 0, currency: "PEN" }, delivery: { method: "store", recipient: { name: "Ana", phone: "999001", identity: { kind: "absent" } } },
  } }), mockId(1)));
  expect(mockQuotation).toHaveBeenCalledTimes(2);
});

test("late destination quotations cannot restore another district or a shipping charge after pickup", async () => {
  mockSettingsGet.mockResolvedValue(ok(allMethods));
  let finish: ((result: ReturnType<typeof ok<typeof quotation>>) => void) | undefined;
  mockQuotation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(ok({ ...quotation, districtCode: "040110", rates: [secondRate] }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await waitFor(() => expect(mockQuotation).toHaveBeenCalledTimes(1));
  selectDistrict(screen, "040110");
  await chooseRate(screen, /^Express/);
  expect(screen.getAllByText(/S\/\s22\.00/).length).toBeGreaterThan(0);
  choose(screen, pickup());
  await act(async () => { finish?.(ok(quotation)); });
  expect(radio(screen, pickup()).props.accessibilityState.checked).toBe(true);
  expect(screen.getAllByText(/S\/\s10\.00/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
});

test("reselecting the same district generates new options and cannot revive an earlier selection", async () => {
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Street");
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  let finish: ((result: ReturnType<typeof ok<typeof quotation>>) => void) | undefined;
  mockQuotation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  selectDistrict(screen);
  await waitFor(() => expect(mockQuotation).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("radio", { name: /^Standard/ })).toBeNull();
  expect(screen.queryByText("Total")).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  await act(async () => { finish?.(ok({ ...quotation, rates: [{ ...firstRate, id: mockId(39) }, secondRate] })); });
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" })); });
  expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ ratedDelivery: expect.objectContaining({
    delivery: expect.objectContaining({ rateId: mockId(39) }) }) }), mockId(1));
});

test("disabled delivery after a rejection preserves the form and can be explicitly removed", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "DELIVERY_METHOD_DISABLED", message: "Disabled" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Preserved street");
  mockSettingsGet.mockResolvedValue(ok({ ...allMethods, version: 2, home: { enabled: false }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await screen.findAllByText(/no está habilitada/);
  await waitFor(() => expect(screen.queryByRole("radio", { name: /^Standard/ })).toBeNull());
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  expect(mockCompleteOrder).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole("button", { name: "Dejar por definir" }));
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
});

test("a seller is told to ask the administrator when the delivery mode is disabled", async () => {
  mockPermissions = sellerPermissions;
  const noMethods = { ...allMethods, version: 2, home: { enabled: false }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } };
  const askAdministrator = "La modalidad de entrega no está habilitada. Pídeselo a quien administra la tienda.";
  mockCompleteOrder.mockResolvedValue(err({ code: "TOTAL_CHANGED", message: "Changed" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Street");
  mockSettingsGet.mockResolvedValue(ok(noMethods));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  expect(await screen.findByText(askAdministrator)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Dejar por definir" }));
  expect(screen.getByText(askAdministrator)).toBeTruthy();
  expect(screen.queryByText(/Revisa la configuración/)).toBeNull();
});

test("a seller's save refused for a disabled delivery mode asks the administrator", async () => {
  mockPermissions = sellerPermissions;
  mockCompleteOrder.mockResolvedValue(err({ code: "DELIVERY_METHOD_DISABLED", message: "Disabled" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("La modalidad de entrega no está habilitada. Pídeselo a quien administra la tienda.");
  expect(screen.queryByText(/Revisa la configuración/)).toBeNull();
});

const stockRejection = { code: "INSUFFICIENT_STOCK", message: "No stock" };

test("an unreadable saved sale can be discarded without blocking a new sale", async () => {
  mockPending = err({ code: "INVALID_PENDING_DATA", message: "Invalid pending order" });
  mockDiscardPending.mockResolvedValue(ok(undefined));
  const screen = render(<NewOrderScreen />);
  await screen.findByText("No se pudo leer una venta guardada en el teléfono");
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Camisa");
  fireEvent.press(screen.getByRole("button", { name: "Descartar venta ilegible" }));
  await waitFor(() => expect(mockDiscardPending).toHaveBeenCalledWith(mockId(1)));
  expect(mockRefreshPending).toHaveBeenCalled();
});

test("a sale core cannot confirm yet waits on the phone and the page starts a new sale", async () => {
  const pending = { version: 2, companyId: mockId(1), id: mockId(3), shownTotal: { amount: 10, currency: "PEN" }, request: { id: mockId(3), items: [{ variantId: mockId(2), quantity: 1 }] } };
  mockCompleteOrder.mockResolvedValueOnce(ok({ kind: "queued", pending }));
  const screen = await review();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" })); });
  expect(screen.getByText(/Se enviará sola/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Guardar pedido" })).toBeNull();
  expect(screen.getByRole("button", { name: "Continuar" })).toBeDisabled();
  expect(screen.queryByText(/Comprobar|por verificar|Venta sin confirmar/)).toBeNull();
  expect(mockSyncPending).toHaveBeenCalled();
  expect(mockRefreshPending).toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  fireEvent.press(await screen.findByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  expect(screen.queryByText(/Se enviará sola/)).toBeNull();
});

test("a refused sale is reviewed on its page with its delivery and saved again under the same attempt", async () => {
  const delivery = { expectedPrice: { amount: 8, currency: "PEN" }, delivery: { method: "home", rateId: mockId(9),
    recipient: { name: "Ana", phone: "999001", identity: { kind: "absent" } }, destination: { districtCode: "150122", address: "Original street", instructions: null } } };
  const pending = { version: 2, companyId: mockId(1), id: mockId(3), shownTotal: { amount: 18, currency: "PEN" },
    request: { id: mockId(3), items: [{ variantId: mockId(2), quantity: 1 }], delivery }, rejection: { code: "TOTAL_CHANGED", message: "Changed" } };
  const draft = { kind: "items", id: pending.id, ratedDelivery: delivery, items: [{ variantId: mockId(2), quantity: 1, productName: "Camisa",
    variantAttributes: {}, sku: null, shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 3 }] };
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "Offline" }))
    .mockResolvedValue(ok({ kind: "review", pending, draft, unavailableVariantIds: [] }));
  mockReviewOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: pending.shownTotal, order: { id: pending.id, status: "active" } }));
  const screen = render(<NewOrderScreen />);
  await screen.findByText("Venta no guardada");
  expect(screen.getByText(/El precio de entrega cambió|cambió/)).toBeTruthy();
  expect(screen.getByText(/18[.,]00/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Revisar venta" })); });
  expect(screen.getByText(/No se pudo abrir la venta/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Revisar venta" })); });
  expect(mockLoadReview).toHaveBeenLastCalledWith(mockId(1), mockId(3), undefined);
  expect(screen.queryByText("Venta no guardada")).toBeNull();
  expectNotSaved(screen, "Guardar otra vez");
  selectDistrict(screen);
  await chooseRate(screen, /^Express/);
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Original street");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" })); });
  expect(mockReviewOrder).toHaveBeenCalledWith(mockId(1), expect.objectContaining({ id: pending.id,
    ratedDelivery: expect.objectContaining({ expectedPrice: secondRate.price }) }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/orders/${mockId(3)}`));
  expect(mockCompleteOrder).not.toHaveBeenCalled();
});

test("a seller corrects a refused sale's missing references and payments; a repeated refusal stays editable", async () => {
  const pending = { version: 2, companyId: mockId(1), id: mockId(3), shownTotal: { amount: 30, currency: "PEN" },
    request: { id: mockId(3), items: [{ variantId: mockId(2), quantity: 2 }, { variantId: mockId(6), quantity: 1 }],
      payments: [{ paymentId: mockId(8), amount: { amount: 4.5, currency: "PEN" }, method: "bank_transfer", deductStockIfPartial: false }] },
    rejection: stockRejection };
  const draft = { kind: "items", id: pending.id,
    items: [{ variantId: mockId(2), quantity: 2, productName: "Camisa", variantAttributes: {}, sku: null,
      shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 1 }],
    payments: [{ paymentId: mockId(8), amount: "4.5", method: "bank_transfer", deductStockIfPartial: false }] };
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValue(ok({ kind: "review", pending, draft, unavailableVariantIds: [mockId(6)] }));
  const screen = render(<NewOrderScreen />);
  await screen.findByText("Ya no hay stock suficiente. Corrige la cantidad y vuelve a confirmar.");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Revisar venta" })); });
  expect(screen.getByText(/Revisa los productos no disponibles/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Guardar otra vez" })).toBeDisabled();
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  expect(screen.getByText(/El producto guardado 1 ya no está disponible/)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Quitar producto no disponible 1" }));
  fireEvent.press(screen.getByRole("button", { name: "−" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  fireEvent.press(screen.getByRole("button", { name: /^Quitar pago/ }));
  advance(screen, "5.50");
  expect(screen.getByRole("button", { name: "Guardar otra vez" })).toBeEnabled();
  mockReviewOrder.mockResolvedValueOnce(err({ code: "INSUFFICIENT_STOCK", message: "No stock", issues: [{ field: "items", reason: "STOCK", variantId: mockId(2) }] }));
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" })); });
  expect(screen.getByRole("button", { name: /^Quitar pago/ })).toBeTruthy();
  expect(mockReviewOrder).toHaveBeenLastCalledWith(mockId(1), expect.objectContaining({ id: pending.id,
    items: [expect.objectContaining({ variantId: mockId(2), quantity: 1 })],
    payments: [expect.objectContaining({ amount: "5.50" })] }));
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  expect(screen.getByText("Revisa esta variante.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  mockReviewOrder.mockResolvedValueOnce(ok({ kind: "queued", pending }));
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" })); });
  expect(screen.getByText(/Se enviará sola/)).toBeTruthy();
  expect(mockCompleteOrder).not.toHaveBeenCalled();
});

test("a new-sale payment above what is left to collect shows the amount left and disables saving", async () => {
  const { OrderPaymentCard } = jest.requireActual<typeof import("@mobile/features/orders/presentation/order-payment-card")>("@mobile/features/orders/presentation/order-payment-card");
  const row = (n: number, amount: string) => ({ paymentId: mockId(n), amount, method: "bank_transfer" as const, deductStockIfPartial: false });
  const screen = render(<OrderPaymentCard payments={[row(4, "40"), row(5, "20")]} total={55} totalConfirmed currency="PEN" busy={false}
    format={amount => `S/ ${amount.toFixed(2)}`} onPaymentsChange={() => undefined} newId={() => mockId(6)} choices={{ state: { kind: "loaded", methods: [], source: "cache" }, retry: () => undefined }} />);
  expect(screen.getAllByText("Este pago supera lo que falta cobrar de la venta: S/ 15.00.")).toHaveLength(1);
  expect(screen.queryByText(/Cobrado de más/)).toBeNull();
});

test("a sale refused for exceeding the total says the payments add up to more than the total", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "PAYMENT_EXCEEDS_BALANCE", message: "x", balanceDue: { amount: 5, currency: "PEN" } }));
  const screen = await review();
  payFull(screen);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  expect(await screen.findByText("Los pagos suman más que el total de la venta. Revisa los montos de los pagos.")).toBeTruthy();
  expect(screen.queryByText(/No se pudo confirmar la venta/)).toBeNull();
});

test("a sale paid in full with shipping keeps the initial paid and estimated balance rows", async () => {
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  advance(screen, "5");
  advance(screen, "13");
  expect(screen.getByText("Pagos ingresados")).toBeTruthy();
  expect(screen.getByText("Saldo referencial")).toBeTruthy();
  expect(screen.getAllByText(/S\/\s*18\.00/).length).toBeGreaterThan(0);
});

test("a line of 12 shows 8.00 and 96.00; 9 shows 10.00 and 90.00", async () => {
  mockTiers = [{ minQuantity: 10, unitPrice: 8 }];
  const screen = await reviewWithQuantity(20, 9);
  expect(screen.getByText(/S\/\s?10\.00 × 9/)).toBeTruthy();
  for (let count = 9; count < 12; count++) fireEvent.press(screen.getByRole("button", { name: "+" }));
  expect(screen.getByText(/S\/\s?8\.00 × 12/)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  expect(screen.getAllByText(/96\.00/).length).toBeGreaterThan(0);
});

test("queues a sale with the chosen method id and labels the payment row with its name", async () => {
  const rosa = walletMethod(1, "Yape Rosa");
  const bcp = transferMethod(2, "BCP");
  resetPaymentChoices(loadedChoices([rosa, bcp]));
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 40, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  openPayment(screen);
  // The first method of the list is preset; the seller picks another.
  expect(screen.getByRole("radio", { name: "Yape Rosa" })).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
  expect(screen.queryByRole("radio", { name: "Plin" })).toBeNull();
  fireEvent.press(screen.getByRole("radio", { name: "BCP" }));
  fireEvent.press(screen.getByRole("button", { name: /^Registrar .*\d/ }));
  expect(screen.getByText("BCP")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  const [payment] = mockCompleteOrder.mock.calls[0][0].payments;
  expect(payment).toMatchObject({ amount: "40.00", paymentMethodId: bcp.id, deductStockIfPartial: false });
  expect(payment).not.toHaveProperty("method");
});

test("blocks Guardar pedido with a payment row while the method list loads and still saves without payments when it cannot be read", async () => {
  resetPaymentChoices(loadedChoices([walletMethod(1, "Yape Rosa")]));
  mockCompleteOrder.mockResolvedValue(ok({ kind: "completed", shownTotal: { amount: 40, currency: "PEN" }, order: { id: mockId(3) } }));
  const screen = await reviewWithQuantity(3, 4);
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  payFull(screen);
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  screen.unmount();
  resetPaymentChoices({ kind: "unavailable" });
  const failed = await reviewWithQuantity(3, 4);
  fireEvent.press(failed.getByRole("button", { name: "Continuar" }));
  expect(failed.getByRole("button", { name: "Guardar pedido" })).toBeEnabled();
  openPayment(failed);
  expect(failed.getByText("No se pudieron cargar tus medios de cobro.")).toBeTruthy();
  expect(failed.getByRole("button", { name: /^Registrar .*\d/ })).toBeDisabled();
  expect(failed.queryByRole("radio", { name: "Yape" })).toBeNull();
});

describe("a sale held by a deactivation", () => {
  const request = { id: mockId(20), items: [{ variantId: mockId(2), quantity: 1 }] };
  const held = (n: number) => ({ version: 2, companyId: mockId(1), id: mockId(n), shownTotal: { amount: 10, currency: "PEN" },
    request: { ...request, id: mockId(n) }, rejection: { code: "ACCESS_DEACTIVATED", message: "" } });
  const confirmDiscard = async () => {
    const [confirmation] = mockShowConfirmation.mock.calls.at(-1) as [{ onConfirm: () => void }];
    await act(async () => { confirmation.onConfirm(); });
  };

  test("another person of the company finds the same card", () => {
    mockPending = ok([held(20)]);
    const screen = render(<NewOrderScreen />);
    expect(screen.getByText("Venta sin confirmar")).toBeTruthy();
    expect(screen.getByText("Puede que ya esté registrada en Pedidos. Búscala antes de guardarla y, si ya está, descártala.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revisar venta" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descartar venta" })).toBeTruthy();
  });

  test("the notice stays next to the button that saves", async () => {
    mockPending = ok([held(20)]);
    mockLoadReview.mockResolvedValue(ok({ kind: "review", pending: held(20), unavailableVariantIds: [],
      draft: { kind: "items", id: mockId(20), items: [{ variantId: mockId(2), productName: "Camisa", variantAttributes: {}, sku: null,
        shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 3, quantity: 1 }] } }));
    mockDiscardHeld.mockResolvedValue(ok(undefined));
    const screen = render(<NewOrderScreen />);
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Revisar venta" })); });
    expect(screen.getByRole("button", { name: "Guardar otra vez" })).toBeTruthy();
    expect(screen.getByText("Puede que ya esté registrada en Pedidos. Búscala antes de guardarla y, si ya está, descártala.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Descartar venta" }));
    await confirmDiscard();
    expect(mockDiscardHeld).toHaveBeenCalledWith(mockId(1), mockId(20));
    expect(screen.queryByRole("button", { name: "Guardar otra vez" })).toBeNull();
    expect(screen.getByText("Venta descartada.")).toBeTruthy();
  });

  test("discarding asks first and removes only that sale", async () => {
    mockPending = ok([held(20), held(21)]);
    mockDiscardHeld.mockResolvedValueOnce(err({ code: "PENDING_STORAGE_UNAVAILABLE", message: "Cannot clear" })).mockResolvedValue(ok(undefined));
    const screen = render(<NewOrderScreen />);
    fireEvent.press(screen.getAllByRole("button", { name: "Descartar venta" })[1]!);
    expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "¿Descartar esta venta?",
      description: "Hazlo solo si ya está registrada en Pedidos.", confirmLabel: "Descartar venta", cancelLabel: "Conservar venta" }));
    expect(mockDiscardHeld).not.toHaveBeenCalled();
    await confirmDiscard();
    expect(screen.getByText("No pudimos descartar la venta. Inténtalo de nuevo.")).toBeTruthy();
    expect(screen.getAllByTestId("rejected-sale")).toHaveLength(2);
    await confirmDiscard();
    expect(mockDiscardHeld).toHaveBeenLastCalledWith(mockId(1), mockId(21));
    expect(screen.getByText("Venta descartada.")).toBeTruthy();
    expect(mockRefreshPending).toHaveBeenCalled();
  });

  test("other refused sales offer no discard", () => {
    mockPending = ok([{ ...held(20), rejection: { code: "INSUFFICIENT_STOCK", message: "No stock" } }]);
    const screen = render(<NewOrderScreen />);
    expect(screen.getByText("Venta no guardada")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Descartar venta" })).toBeNull();
  });
});

test("a sale with a promotion, 10 % on the order and a full payment is saved at the total shown", async () => {
  mockPromotions = [{ id: mockId(50), name: "Liquidación", value: { kind: "percent", percent: 20 } }];
  mockCompleteOrder.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "Offline" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: "Agregar descuento" }));
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "10");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  expect(screen.getByText(/^S\/\s?8\.00$/)).toBeTruthy();
  expect(screen.getByText(/−S\/\s?0\.80/)).toBeTruthy();
  payFull(screen);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockCompleteOrder).toHaveBeenCalledTimes(1));
  expect(mockCompleteOrder.mock.calls[0]![0]).toMatchObject({ orderDiscount: { value: { kind: "percent", percent: 10 } },
    payments: [{ amount: "7.20" }] });
});

test("an invalid discount offers to remove the discounts and keeps the sale", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_DISCOUNT", message: "Invalid" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "Revisa los descuentos", confirmLabel: "Quitar descuentos" })));
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeTruthy();
});

test("a seller without a cap sees no action to give a discount", async () => {
  mockPermissions = sellerPermissions;
  const screen = await review();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Agregar descuento" })).toBeNull());
});

test("a seller with a cap reads the maximum and cannot pass it, and a refusal says it", async () => {
  mockPermissions = sellerPermissions;
  mockDiscountLimit = { kind: "percent", percent: 10 };
  mockCompleteOrder.mockResolvedValue(err({ code: "SELLER_DISCOUNT_LIMIT", message: "Over",
    discountLimit: { cause: "given", maximum: null, discounts: { amount: 1, currency: "PEN" } } }));
  const screen = await review();
  fireEvent.press(await screen.findByRole("button", { name: "Agregar descuento" }));
  expect(screen.getByText(/^Tu máximo para este pedido: S\/\s?1\.00 en total\.$/)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "20");
  expect(screen.getByText(/^Supera tu máximo\. Tu máximo para este pedido: S\/\s?1\.00 en total\.$/)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "10");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "Ya no puedes dar descuentos", confirmLabel: "Quitar descuentos" })));
});

test("a seller whose cap is removed during a new sale reads that discounts can no longer be given", async () => {
  mockPermissions = sellerPermissions;
  mockDiscountLimit = { kind: "percent", percent: 10 };
  const screen = await review();
  fireEvent.press(await screen.findByRole("button", { name: "Agregar descuento" }));
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "10");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  mockDiscountLimit = { kind: "none" };
  fireEvent.press(screen.getByRole("button", { name: "Editar descuento" }));
  expect(await screen.findByText("Ya no puedes dar descuentos.")).toBeTruthy();
  expect(screen.queryByText("Solo puedes bajar o quitar este descuento.")).toBeNull();
  expect(screen.getByRole("button", { name: "Quitar descuento" })).toBeTruthy();
});

const account = "company:seller";
const catalogWith = (stock: number) => ok([{ id: mockId(4), name: "Camisa", currency: "PEN", promotions: [],
  variants: [{ id: mockId(2), attributes: { Talla: "M" }, sku: "CAM-M", price: 10, stock, volumePrices: [] }] }]);
const completed = ok({ kind: "completed", shownTotal: { amount: 10, currency: "PEN" }, order: { id: mockId(3) } });
let current: ReturnType<typeof render>;
const screen = () => current;
const save = () => act(async () => { fireEvent.press(screen().getByRole("button", { name: "Guardar pedido" })); });
async function open() {
  current = render(<NewOrderScreen />);
  await act(async () => {});
}
async function addLine() {
  fireEvent.press(screen().getByRole("button", { name: "Agregar productos" }));
  fireEvent.press(await screen().findByRole("button", { name: /Camisa/ }));
  fireEvent.press(screen().getByRole("button", { name: "Agregar" }));
}
async function addAndContinue() {
  await addLine();
  fireEvent.press(screen().getByRole("button", { name: "Continuar" }));
}

test("a new sale asks for the branch once and remembers it for the account", async () => {
  setPlaces([gamarra, surco]);
  mockCompleteOrder.mockResolvedValue(completed);
  await open();
  expect(screen().getByRole("header", { name: "¿En qué sucursal estás?" })).toBeTruthy();
  expect(screen().getByRole("button", { name: "Agregar productos" })).toBeDisabled();
  fireEvent.press(screen().getByRole("button", { name: "Surco" }));
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  expect(remembered.get(account)).toBe(surco.id);
  await addAndContinue();
  expect(mockSearchedBranches).toContain(surco.id);
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  await save();
  expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ branchId: surco.id, branchName: "Surco" }), mockId(1));
  current.unmount();
  await open();
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  expect(screen().queryByRole("header", { name: "¿En qué sucursal estás?" })).toBeNull();
});

test("a person with one branch has nothing to choose", async () => {
  setPlaces([surco, { ...gamarra, sellsHere: false }]);
  await open();
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  expect(screen().queryByRole("button", { name: "Cambiar" })).toBeNull();
});

test("a person without a branch is told so and cannot start a sale", async () => {
  setPlaces([{ ...gamarra, sellsHere: false }]);
  await open();
  expect(screen().getByText("No tienes una sucursal asignada.")).toBeTruthy();
  expect(screen().getByRole("button", { name: "Agregar productos" })).toBeDisabled();
});

test("places that cannot be read offer a retry and no sale starts", async () => {
  setPlaces({ status: "failed" });
  await open();
  expect(screen().getByText("No pudimos cargar tus sucursales.")).toBeTruthy();
  expect(screen().getByRole("button", { name: "Agregar productos" })).toBeDisabled();
  fireEvent.press(screen().getByRole("button", { name: "Reintentar" }));
  expect(refreshPlaces).toHaveBeenCalled();
});

test("with branches off the sale says nothing about them and sends none", async () => {
  mockCompleteOrder.mockResolvedValue(completed);
  await open();
  await addAndContinue();
  expect(screen().queryByText(/Sucursal/)).toBeNull();
  await save();
  expect(mockSearchedBranches.every(branchId => branchId === undefined)).toBe(true);
  expect(mockCompleteOrder.mock.calls[0]![0].branchId).toBeUndefined();
});

test("changing the branch reads the units of the new one for the lines", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, gamarra.id);
  mockLoadCatalog.mockResolvedValue(catalogWith(0));
  await open();
  await addLine();
  fireEvent.press(screen().getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Surco" })); });
  expect(mockLoadCatalog).toHaveBeenCalledWith([mockId(2)], surco.id);
  expect(screen().getByText(/Solo hay 0 disponibles/)).toBeTruthy();
});

test("a later read of the places neither moves a sale in progress nor takes back that its branch was lost", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, surco.id);
  mockCompleteOrder.mockResolvedValue(err({ code: "BRANCH_NOT_ALLOWED", message: "Refused" }));
  await open();
  await addAndContinue();
  await save();
  expect(refreshPlaces).toHaveBeenCalled();
  const lost = "Ya no vendes en Surco. Elige otra sucursal.";
  expect(screen().getByText(lost)).toBeTruthy();
  act(() => setPlaces([gamarra]));
  act(() => setPlaces({ status: "loading" }));
  act(() => setPlaces([gamarra, surco]));
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  expect(screen().getByText(lost)).toBeTruthy();
  fireEvent.press(screen().getByRole("button", { name: "Cambiar" }));
  act(() => { fireEvent.press(screen().getByRole("button", { name: "Gamarra" })); });
  expect(screen().getByText("Sucursal: Gamarra")).toBeTruthy();
  expect(screen().queryByText(lost)).toBeNull();
});

const keptSale = (request: object, rejection: { code: string; message: string }, branchName?: string) => ({ version: 2, companyId: mockId(1), id: mockId(3),
  shownTotal: { amount: 10, currency: "PEN" }, request: { id: mockId(3), items: [{ variantId: mockId(2), quantity: 1 }], ...request }, rejection,
  ...(branchName ? { branchName } : {}) });
const reviewOf = (pending: ReturnType<typeof keptSale>) => ok({ kind: "review", pending, unavailableVariantIds: [], draft: { kind: "items", id: mockId(3),
  items: [{ variantId: mockId(2), quantity: 1, productName: "Camisa", variantAttributes: {}, sku: null, shownUnitPrice: { amount: 10, currency: "PEN" }, shownStock: 3 }] } });

test("a kept sale whose branch was lost waits as not saved with its reason", async () => {
  setPlaces([gamarra, { ...surco, sellsHere: false }, branchOf(63, "Miraflores")]);
  const pending = keptSale({ branchId: surco.id }, { code: "BRANCH_NOT_ALLOWED", message: "Refused" }, "Surco");
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValue(reviewOf(pending));
  mockLoadCatalog.mockResolvedValue(catalogWith(5));
  mockReviewOrder.mockResolvedValue(completed);
  await open();
  expect(screen().getByText("Venta no guardada")).toBeTruthy();
  expect(screen().getByText("Ya no vendes en Surco. Elige otra sucursal.")).toBeTruthy();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Revisar venta" })); });
  expect(screen().getByRole("header", { name: "¿En qué sucursal estás?" })).toBeTruthy();
  expect(screen().getByRole("button", { name: "Guardar otra vez" })).toBeDisabled();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Gamarra" })); });
  expect(mockLoadCatalog).toHaveBeenCalledWith([mockId(2)], gamarra.id);
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Guardar otra vez" })); });
  expect(mockReviewOrder).toHaveBeenCalledTimes(1);
  expect(mockReviewOrder).toHaveBeenCalledWith(mockId(1), expect.objectContaining({ id: mockId(3), branchId: gamarra.id }));
});

test("a sale kept by an older app asks for the branch when reviewed", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, surco.id);
  const pending = keptSale({}, { code: "BRANCH_REQUIRED", message: "Required" });
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValue(reviewOf(pending));
  await open();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Revisar venta" })); });
  expect(mockLoadReview).toHaveBeenCalledWith(mockId(1), mockId(3), undefined);
  expect(screen().getByRole("header", { name: "¿En qué sucursal estás?" })).toBeTruthy();
  expect(screen().getByRole("button", { name: "Guardar otra vez" })).toBeDisabled();
});

const lostSurco = "Ya no vendes en Surco. Elige otra sucursal.";
const refusedBranch = err({ code: "BRANCH_NOT_ALLOWED", message: "Refused" });

test("changing to a branch that was lost says so and offers no retry", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, gamarra.id);
  mockLoadCatalog.mockResolvedValue(refusedBranch);
  await open();
  await addLine();
  fireEvent.press(screen().getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Surco" })); });
  expect(screen().getByText(lostSurco)).toBeTruthy();
  expect(refreshPlaces).toHaveBeenCalled();
  expect(screen().queryByText("No pudimos leer el stock de la sucursal.")).toBeNull();
  act(() => setPlaces([gamarra]));
  expect(screen().queryByText("Pídeselo a quien administra la tienda.")).toBeNull();
  fireEvent.press(screen().getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Gamarra" })); });
  expect(screen().queryByText(lostSurco)).toBeNull();
});

test("losing the only branch during a sale says who to ask", async () => {
  setPlaces([surco]);
  mockCompleteOrder.mockResolvedValue(refusedBranch);
  await open();
  await addAndContinue();
  await save();
  act(() => setPlaces([{ ...surco, sellsHere: false }]));
  expect(screen().getByText(lostSurco)).toBeTruthy();
  expect(screen().getByText("Pídeselo a quien administra la tienda.")).toBeTruthy();
});

test("a kept sale whose branch core refuses while it opens asks for another in the same tap", async () => {
  setPlaces([gamarra, surco, branchOf(63, "Miraflores")]);
  const pending = keptSale({ branchId: surco.id }, { code: "INSUFFICIENT_STOCK", message: "No stock" }, "Surco");
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValueOnce(refusedBranch).mockResolvedValue(reviewOf(pending));
  mockLoadCatalog.mockResolvedValue(catalogWith(5));
  mockReviewOrder.mockResolvedValue(completed);
  await open();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Revisar venta" })); });
  expect(mockLoadReview.mock.calls.map(call => call[2])).toEqual([surco.id, undefined]);
  expect(refreshPlaces).toHaveBeenCalled();
  expect(screen().getByText(lostSurco)).toBeTruthy();
  expect(screen().getByRole("header", { name: "¿En qué sucursal estás?" })).toBeTruthy();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Gamarra" })); });
  expect(screen().queryByText(lostSurco)).toBeNull();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Guardar otra vez" })); });
  expect(mockReviewOrder).toHaveBeenCalledTimes(1);
  expect(mockReviewOrder).toHaveBeenCalledWith(mockId(1), expect.objectContaining({ id: mockId(3), branchId: gamarra.id }));
});

test("a kept sale that opens in the only branch left says why", async () => {
  setPlaces([gamarra]);
  const pending = keptSale({ branchId: surco.id }, { code: "INSUFFICIENT_STOCK", message: "No stock" }, "Surco");
  mockPending = ok([pending]);
  mockLoadReview.mockResolvedValue(reviewOf(pending));
  await open();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Revisar venta" })); });
  expect(screen().getByText("Sucursal: Gamarra")).toBeTruthy();
  expect(screen().getByText(lostSurco)).toBeTruthy();
});

test("a kept sale is not opened while the places cannot be read", async () => {
  setPlaces({ status: "failed" });
  mockPending = ok([keptSale({ branchId: surco.id }, { code: "INSUFFICIENT_STOCK", message: "No stock" }, "Surco")]);
  await open();
  expect(screen().getByRole("button", { name: "Revisar venta" })).toBeDisabled();
});

test("store pickup is chosen without a district and a sale is saved with the delivery undefined", async () => {
  mockSettingsGet.mockResolvedValue(ok(allMethods));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" })); });
  expect(mockCompleteOrder.mock.calls[0][0].ratedDelivery).toBeUndefined();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  choose(screen, pickup());
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999001");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" })); });
  expect(mockCompleteOrder.mock.calls[1][0]).toMatchObject({ ratedDelivery: { delivery: { method: "store" } } });
  expect(mockQuotation).not.toHaveBeenCalled();
});

test("a sale delivered on saving hides the day", async () => {
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Despacho: / }));
  fireEvent(screen.getByTestId("order-despacho-picker"), "valueChange", {}, new Date(2026, 9, 20, 12));
  payFull(screen);
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  markDelivered(screen);
  expect(screen.queryByRole("button", { name: /^Despacho: / })).toBeNull();
  expect(screen.queryByText("Día de despacho")).toBeNull();
});

const openShipping = (screen: ReturnType<typeof render>) => fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));

test("a new sale with an empty recipient phone says so when saving", async () => {
  const screen = await review();
  openShipping(screen);
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  expectNotSaved(screen);
  expect(screen.getByText("Escribe un celular válido con su código de país.")).toBeTruthy();
});

test("an option selected by itself takes the phone with its country", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [firstRate] }));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  openShipping(screen);
  // Typed before any option, so without a country.
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "987654321");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" })); });
  expect(mockCompleteOrder.mock.calls[0]![0].ratedDelivery.delivery.recipient.phone).toBe("+51987654321");
});

test("leaving the delivery undefined does not bring back a day the seller cleared on the form", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, dispatch: { days: ["2026-12-28"], transitDays: 2 } }] }));
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Despacho: / }));
  fireEvent(screen.getByTestId("order-despacho-picker"), "valueChange", {}, new Date(2026, 11, 30, 12));
  openShipping(screen);
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  fireEvent.press(screen.getByText("Sin día"));
  fireEvent.press(screen.getByRole("button", { name: "Dejar por definir" }));
  expect(screen.queryByText(/30 dic/)).toBeNull();
});

const dispatching = (...days: string[]) => ({ ...firstRate, dispatch: { days, transitDays: 2 } });
const noteDay = (screen: ReturnType<typeof render>) => {
  fireEvent.press(screen.getByRole("button", { name: /^Despacho: / }));
  fireEvent(screen.getByTestId("order-despacho-picker"), "valueChange", {}, new Date(2026, 11, 30, 12));
};
function fillRecipient(screen: ReturnType<typeof render>, phone = "987654321") {
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Ana");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), phone);
}
const press = (screen: ReturnType<typeof render>, name: string) => act(async () => { fireEvent.press(screen.getByRole("button", { name })); });

test.each([1, 2])("choosing the same option after a refused sale keeps the picked day (%s)", async options => {
  const rates = (...days: string[]) => [dispatching(...days), secondRate].slice(0, options);
  mockQuotation.mockResolvedValueOnce(ok({ ...quotation, rates: rates("2026-12-29", "2026-12-31") }))
    .mockResolvedValue(ok({ ...quotation, rates: rates("2026-12-29") }));
  mockCompleteOrder.mockResolvedValueOnce(err({ code: "TOTAL_CHANGED", message: "Changed" }))
    .mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  openShipping(screen);
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  if (options > 1) choose(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  fillRecipient(screen);
  fireEvent.press(screen.getByText("jue 31 dic"));
  await press(screen, "Guardar pedido");
  await waitFor(() => expect(mockQuotation).toHaveBeenCalledTimes(2));
  await chooseRate(screen, /^Standard/);
  await press(screen, "Guardar pedido");
  expect(mockCompleteOrder.mock.calls[1]![0].scheduledDispatchDate).toBe("2026-12-31");
});

test("another option chosen after Sin día sends the new sale with its first day", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-29"), { ...secondRate, dispatch: { days: ["2026-12-28"], transitDays: 2 } }] }));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  const screen = await review();
  openShipping(screen);
  selectDistrict(screen);
  await chooseRate(screen, /^Standard/);
  fireEvent.press(screen.getByText("Sin día"));
  choose(screen, /^Express/);
  fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  fillRecipient(screen);
  await press(screen, "Guardar pedido");
  expect(mockCompleteOrder.mock.calls[0]![0].scheduledDispatchDate).toBe("2026-12-28");
});

test("the row of the day shows the whole day and arrival without cutting them", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-28")] }));
  const screen = await review();
  openShipping(screen);
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  const value = within(screen.getByRole("button", { name: /^Despacho: / })).getByText("lun 28 dic · llega aprox. mié 30 dic");
  expect(value.props.numberOfLines).toBeUndefined();
});

test("an option selected by itself announces that it moves the day noted in the row", async () => {
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-28")] }));
  const screen = await review();
  openShipping(screen);
  noteDay(screen);
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  expect(screen.getByText("El día de despacho cambia de mié 30 dic a lun 28 dic.")).toBeTruthy();
});

test.each([["picked in the form is dropped", false, undefined], ["noted in the row stays", true, "2026-12-30"]] as const)(
  "a day %s with store pickup", async (_name, noted, sent) => {
    mockSettingsGet.mockResolvedValue(ok(allMethods));
    mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-29", "2026-12-31"), secondRate] }));
    mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
    const screen = await review();
    openShipping(screen);
    if (noted) noteDay(screen);
    selectDistrict(screen);
    await chooseRate(screen, /^Standard/);
    if (!noted) fireEvent.press(screen.getByText("jue 31 dic"));
    choose(screen, pickup());
    fillRecipient(screen, "999001");
    await press(screen, "Guardar pedido");
    expect(mockCompleteOrder.mock.calls[0]![0].ratedDelivery.delivery.method).toBe("store");
    expect(mockCompleteOrder.mock.calls[0]![0].scheduledDispatchDate).toBe(sent);
  });

const dayRow = () => within(screen().getByRole("button", { name: /^Despacho: / }));
const changeBranch = async (name: string) => {
  fireEvent.press(screen().getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(screen().getByRole("button", { name })); });
};

test("the branch and the delivery with its day are chosen without moving each other", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, gamarra.id);
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-29", "2026-12-31"), secondRate] }));
  mockLoadCatalog.mockResolvedValue(catalogWith(5));
  mockCompleteOrder.mockResolvedValue(err({ code: "INVALID_ORDER", message: "Rejected" }));
  await open();
  await addAndContinue();
  openShipping(screen());
  selectDistrict(screen());
  await chooseRate(screen(), /^Standard/);
  fireEvent.changeText(screen().getByLabelText(/Dirección de entrega/), "Av. Lima 123");
  fillRecipient(screen());
  fireEvent.press(screen().getByText("jue 31 dic"));
  expect(screen().getByText("Sucursal: Gamarra")).toBeTruthy();

  await changeBranch("Surco");

  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  expect(screen().getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Av. Lima 123");
  expect(radio(screen(), /^Standard/).props.accessibilityState.checked).toBe(true);
  expect(dayRow().getByText(/jue 31 dic/)).toBeTruthy();
  expect(mockQuotation).toHaveBeenCalledTimes(1);
  await save();
  expect(mockCompleteOrder).toHaveBeenCalledWith(expect.objectContaining({ branchId: surco.id, scheduledDispatchDate: "2026-12-31",
    ratedDelivery: expect.objectContaining({ delivery: expect.objectContaining({ method: "home" }) }) }), mockId(1));
});

test("a refused sale comes back with its branch, its delivery and its day", async () => {
  setPlaces([gamarra, surco]);
  remembered.set(account, gamarra.id);
  const pending = keptSale({ branchId: surco.id, scheduledDispatchDate: "2026-12-31", delivery: { expectedPrice: firstRate.price,
    delivery: { method: "home", rateId: firstRate.id, recipient: { name: "Ana", phone: "+51987654321", identity: { kind: "absent" } },
      destination: { country: "PE", districtCode: "150122", address: "Original street" } } } }, { code: "INSUFFICIENT_STOCK", message: "No stock" }, "Surco");
  mockPending = ok([pending]);
  const opened = reviewOf(pending);
  mockLoadReview.mockResolvedValue(ok({ ...opened.data, draft: { ...opened.data.draft, scheduledDispatchDate: "2026-12-31" } }));
  mockQuotation.mockResolvedValue(ok({ ...quotation, rates: [dispatching("2026-12-29", "2026-12-31"), secondRate] }));
  mockReviewOrder.mockResolvedValue(completed);
  await open();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Revisar venta" })); });
  expect(screen().getByText("Sucursal: Surco")).toBeTruthy();
  selectDistrict(screen());
  await chooseRate(screen(), /^Standard/);
  expect(screen().getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Original street");
  expect(dayRow().getByText(/jue 31 dic/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen().getByRole("button", { name: "Guardar otra vez" })); });
  expect(mockReviewOrder).toHaveBeenCalledWith(mockId(1), expect.objectContaining({ branchId: surco.id, scheduledDispatchDate: "2026-12-31",
    ratedDelivery: expect.objectContaining({ delivery: expect.objectContaining({ method: "home" }) }) }));
});
