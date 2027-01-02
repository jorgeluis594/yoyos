import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { MenuView as mockMenuView } from "@mobile/features/orders/testing/menu-mock";
import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import { fixtureId } from "@mobile/features/orders/testing/order-review-fixtures";

// A cold run (empty transform cache) loads the screen's modules lazily during the first renders, which outlasts the 1 s wait and 5 s test defaults.
configure({ asyncUtilTimeout: 8000 });
jest.setTimeout(30000);

const mockOrderId = "00000000-0000-4000-8000-000000000003";
const mockAdd = jest.fn();
const mockClear = jest.fn();
let mockOrder: OrderAggregateResponse;
const mockStored = new Map<string, string>();
jest.mock("@mobile/features/tickets/composition", () => ({ tickets: { prepare: jest.fn(), print: jest.fn(), share: jest.fn() } }));
jest.mock("expo-secure-store", () => ({ getItemAsync: async (key: string) => mockStored.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockStored.set(key, value); }, deleteItemAsync: async (key: string) => { mockStored.delete(key); } }));
jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock("@expo/ui/community/menu", () => ({ get MenuView() { return mockMenuView; } }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
let mockUuid = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(1000 + ++mockUuid).padStart(12, "0")}` }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useNavigation: () => ({ dispatch: jest.fn() }),
  useLocalSearchParams: () => ({ id: mockOrderId }),
  useFocusEffect: (callback: () => void) => { jest.requireActual("react").useEffect(callback, [callback]); } }));
jest.mock("@mobile/features/orders/presentation/use-payment-methods", () => jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").usePaymentMethodsMock());
jest.mock("@mobile/features/orders/tax-document-composition", () => ({ orderTaxDocuments: { read: async () => ({ success: false }), markHandedOver: jest.fn() } }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: {
  get loadOrderDetail() { return jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").detailOf(this); },
  findVariantPrices: async () => ({ success: true, data: new Map() }),
  loadOrderAggregate: async () => ({ success: true, data: mockOrder }),
  loadOrderReview: async () => ({ success: true, data: jest.requireActual("@mobile/features/orders/testing/order-review-fixtures").emptyReview() }),
  searchPickerCatalog: async () => ({ success: true, data: [{ id: "00000000-0000-4000-8000-000000000050", name: "Gorra trucker", currency: "PEN", photoUrl: null,
    variants: [{ id: "00000000-0000-4000-8000-000000000051", attributes: { Color: "Negro" }, sku: null, price: 20, stock: 5, volumePrices: [] }] }] }),
  itemPhotos: async () => ({ success: true, data: new Map() }),
  addOrderItem: (...args: unknown[]) => mockAdd(...args),
} }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, user: { id: "seller" }, company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" },
} }) }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNotices: () => ({ watchArrivals: () => jest.fn() }) }));
jest.mock("@mobile/features/orders/presentation/dispatch-print-provider", () => ({ useDispatchPrint: () => ({ open: jest.fn(), active: false, show: jest.fn() }) }));
jest.mock("@mobile/features/orders/presentation/order-result", () => ({ useOrderResult: () => ({ notice: null, clear: mockClear }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const polera = { id: fixtureId(5), variantId: fixtureId(105), productName: "Polera gris", variantAttributes: { Talla: "M" }, sku: null, quantity: 1, unitPrice: pen(59), subtotal: pen(59), mentionedPrice: null };
const baseOrder: OrderAggregateResponse = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1001, id: mockOrderId, companyId: "00000000-0000-4000-8000-000000000001", sellerId: "seller",
  buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, createdAt: "2026-10-31T11:00:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null,
  cancelledAt: null, stockDeductedAt: null, status: "active", paymentStatus: "pending", paidAmount: pen(0), balanceDue: pen(59), overpaidAmount: pen(0), cancelled: false, delivery: null,
  deliveryStatus: "pending", stockDeducted: false, stockDue: null, itemsTotal: pen(59), deliveryCost: pen(0), deliveryCharge: pen(0), extraFeeCharge: pen(0), total: pen(59), payments: [], items: [polera] };
const saved = { success: true, data: { order: baseOrder, revisions: baseOrder.revisions, applied: ["items"], stockDue: null } };
const lost = { success: false, error: { code: "NETWORK_ERROR", message: "lost" } };

beforeEach(() => { mockOrder = baseOrder; mockStored.clear(); mockAdd.mockReset(); mockAdd.mockResolvedValue(saved); });

type Screen = ReturnType<typeof render>;
const open = async (screen: Screen) => {
  const button = await screen.findByRole("button", { name: "Agregar producto" });
  await waitFor(() => expect(button.props.accessibilityState?.disabled).toBeFalsy());
  fireEvent.press(button);
  fireEvent.press(await screen.findByText("Gorra trucker"));
  return screen.findByRole("button", { name: /^Agregar · / });
};
const sentId = (call: number) => mockAdd.mock.calls[call]![1].additionId as string;

test("adds a product from the detail and hides the row while editing", async () => {
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await open(screen));
  await screen.findByText(/Se agregó/);
  expect(mockAdd).toHaveBeenCalledWith(mockOrderId, { additionId: expect.any(String), variantId: "00000000-0000-4000-8000-000000000051", quantity: 1 });
  expect(screen.queryByText("Buscar producto")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  expect(screen.queryByRole("button", { name: "Agregar producto" })).toBeNull();
});

test("two quick taps send one addition", async () => {
  const screen = render(<OrderDetailScreen />);
  const add = await open(screen);
  await act(async () => { fireEvent.press(add); fireEvent.press(add); });
  await screen.findByText(/Se agregó/);
  expect(mockAdd).toHaveBeenCalledTimes(1);
});

test("checking again repeats the same addition, also after closing the sheet or the app", async () => {
  mockAdd.mockResolvedValue(lost);
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await open(screen));
  const check = await screen.findByRole("button", { name: "Comprobar de nuevo" });
  const id = sentId(0);
  fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  expect(screen.getByRole("button", { name: "Agregar producto" }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Comprobar de nuevo" })).toBeTruthy();
  expect(check).toBeTruthy();
  screen.unmount();

  // The app opened again: the attempt comes from the phone.
  mockAdd.mockReset(); mockAdd.mockResolvedValue(saved);
  const again = render(<OrderDetailScreen />);
  fireEvent.press(await again.findByRole("button", { name: "Comprobar de nuevo" }));
  await again.findByText(/Se agregó/);
  expect(mockAdd).toHaveBeenCalledTimes(1);
  expect(sentId(0)).toBe(id);
  expect(mockStored.size).toBe(0);
});

test("a new addition gets a new id only after the previous one is confirmed", async () => {
  mockAdd.mockResolvedValue(lost);
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await open(screen));
  await screen.findByRole("button", { name: "Comprobar de nuevo" });
  const first = sentId(0);
  mockAdd.mockReset(); mockAdd.mockResolvedValue(saved);
  fireEvent.press(screen.getByRole("button", { name: "Comprobar de nuevo" }));
  await screen.findByText(/Se agregó/);
  expect(sentId(0)).toBe(first);
  fireEvent.press(await open(screen));
  await waitFor(() => expect(mockAdd).toHaveBeenCalledTimes(2));
  expect(sentId(1)).not.toBe(first);
});

const refusedWith = (code: string) => ({ success: false, error: { code, message: code } });
/** An addition whose answer was lost, left with the doubt on screen. */
const lostAddition = async (screen: Screen) => {
  mockAdd.mockResolvedValue(lost);
  fireEvent.press(await open(screen));
  await screen.findByRole("button", { name: "Comprobar de nuevo" });
  const id = sentId(0);
  mockAdd.mockReset();
  return id;
};

test("says which variant is no longer available when checking again after reopening the app", async () => {
  const first = render(<OrderDetailScreen />);
  const id = await lostAddition(first);
  first.unmount();
  mockAdd.mockResolvedValue(refusedWith("VARIANT_NOT_FOUND"));
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Comprobar de nuevo" }));
  await screen.findByText("Negro ya no está disponible.");
  expect(screen.queryByText("No sabemos si se guardó.")).toBeNull();
  expect(sentId(0)).toBe(id);
  expect(mockStored.size).toBe(0);
  expect(screen.getByRole("button", { name: "Agregar producto" }).props.accessibilityState.disabled).toBeFalsy();
});

test("says that the product was not added when the sheet is closed, until it is opened again or the products are edited", async () => {
  const screen = render(<OrderDetailScreen />);
  for (const next of ["Agregar producto", "Editar productos"]) {
    await lostAddition(screen);
    fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
    mockAdd.mockResolvedValue(refusedWith("INVALID_INPUT"));
    fireEvent.press(screen.getByRole("button", { name: "Comprobar de nuevo" }));
    await screen.findByText("No se pudo agregar el producto.");
    fireEvent.press(screen.getByRole("button", { name: next }));
    expect(screen.queryByText("No se pudo agregar el producto.")).toBeNull();
    if (next === "Agregar producto") fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
    mockAdd.mockReset();
  }
});
