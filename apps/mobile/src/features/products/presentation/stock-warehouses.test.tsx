import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { ToastProvider } from "@mobile/components/ui/toast";
import i18n from "@mobile/i18n";
import { adminPermissions, sellerPermissions, warehouseKeeperPermissions } from "@mobile/features/users/application/permissions.fixture";
import type { Product } from "../domain/product";
import { ProductEditorProvider } from "./product-editor-state";
import ProductManagementScreen from "./product-management-screen";
import ProductReadOnlyScreen from "./product-read-only-screen";
import StockAdjustmentScreen from "./stock-adjustment-screen";
import StockMovementsScreen from "./stock-movements-screen";

const variantId = "00000000-0000-4000-8000-000000000002";
const principal = { id: "00000000-0000-4000-8000-0000000000c1", name: "Principal" };
const surco = { id: "00000000-0000-4000-8000-0000000000c2", name: "Surco" };
const mockSearch = jest.fn();
const mockRecord = jest.fn();
const mockList = jest.fn();
const mockStockRead = jest.fn();
const mockLoad = jest.fn();
const mockRefresh = jest.fn();
const mockSave = jest.fn();
let mockWarehouses = [principal, surco];
let mockPermissions: readonly string[] = warehouseKeeperPermissions;
let mockStatus: "loading" | "failed" | "ready" = "ready";
let mockEnabled = true;
let mockParams: Record<string, string> = { productId: "p1" };

jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: mockStatus === "ready" ? { status: mockStatus, workplaces: { enabled: mockEnabled, branches: [], warehouses: mockWarehouses } } : { status: mockStatus }, refresh: mockRefresh,
}) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ dismissTo: jest.fn(), back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (callback: () => void) => jest.requireActual("react").useEffect(callback, [callback]),
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: () => {} }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-0000000000a1" }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({ startAttempt: jest.fn() }) }));
jest.mock("@mobile/shared/infrastructure/is-online", () => ({ isOnline: async () => true }));
jest.mock("./use-product-navigation-guard", () => ({ useProductNavigationGuard: () => jest.fn() }));
jest.mock("./draft-guard", () => ({ useProductDraft: () => ({ dirty: false, discardVersion: 0, discard: jest.fn() }) }));
jest.mock("./product-photos-strip", () => ({ ProductPhotosStrip: () => null }));
jest.mock("./product-categories-card", () => ({ ProductCategoriesCard: () => null }));
jest.mock("@mobile/features/printing/composition", () => ({ makeCopyCount: jest.fn() }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", permissions: mockPermissions } }) }));
jest.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ actions, onPressAction, children }: { actions: { id: string; title: string }[]; onPressAction: (event: { nativeEvent: { event: string } }) => void; children: import("react").ReactNode }) => {
    const mockReact = jest.requireActual("react");
    const mockRN = jest.requireActual("react-native");
    return mockReact.createElement(mockReact.Fragment, null, children, ...actions.map((action) => mockReact.createElement(
      mockRN.Pressable, { key: action.id, accessibilityRole: "menuitem", accessibilityLabel: action.title, onPress: () => onPressAction({ nativeEvent: { event: action.id } }) })));
  },
}));
jest.mock("@mobile/features/products/composition", () => ({
  stock: {
    searchStockVariants: (...args: unknown[]) => mockSearch(...args), recordStockAdjustment: (...args: unknown[]) => mockRecord(...args),
    listStockMovements: (...args: unknown[]) => mockList(...args), readProductStock: (...args: unknown[]) => mockStockRead(...args),
  },
  products: { loadProduct: (...args: unknown[]) => mockLoad(...args), saveProduct: (...args: unknown[]) => mockSave(...args), loadCategories: async () => ({ success: true, data: [] }) },
}));

const polo = { id: "p1", name: "Polo", hidden: false, hasOptions: false, variants: [{ id: variantId, optionValues: [], sku: null, stock: 20, status: "active" }] };
const units = { warehouses: [principal, surco], variants: [{ variantId, units: [{ warehouseId: principal.id, quantity: 20 }, { warehouseId: surco.id, quantity: 3 }] }] };

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockWarehouses = [principal, surco];
  mockPermissions = warehouseKeeperPermissions;
  mockStatus = "ready";
  mockEnabled = true;
  mockParams = { productId: "p1" };
  mockStockRead.mockResolvedValue(ok(units));
  mockSearch.mockResolvedValue(ok([polo]));
  await i18n.changeLanguage("es");
});
afterEach(() => { jest.useRealTimers(); });

const openAdjustment = () => render(<ToastProvider><StockAdjustmentScreen /></ToastProvider>);
const choose = async (name: string) => { await fireEvent.press(screen.getByRole("menuitem", { name })); await act(async () => {}); };
async function addPolo() {
  await fireEvent.press(screen.getByRole("button", { name: "Agregar variante" }));
  await fireEvent.changeText(screen.getByLabelText("Nombre o SKU"), "polo");
  await act(async () => { jest.advanceTimersByTime(350); });
  await fireEvent.press(await screen.findByRole("button", { name: /Polo ·/ }));
}
const save = async () => { await fireEvent.press(screen.getByRole("button", { name: "Guardar ajuste" })); await act(async () => {}); };

test("an adjustment keeps its rows when the warehouse changes", async () => {
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  await openAdjustment();
  expect(screen.getByRole("button", { name: "Agregar variante" }).props.accessibilityState.disabled).toBe(true);
  await choose("Principal");
  await addPolo();
  expect(mockSearch).toHaveBeenCalledWith("polo", undefined, principal.id);
  await fireEvent.changeText(screen.getByLabelText("Cantidad para Polo"), "5");
  await choose("Surco");
  expect(screen.getByText("Stock actual 3")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad para Polo").props.value).toBe("+5");
  await save();
  expect(mockRecord).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: surco.id, lines: [{ variantId, quantity: 5 }] }));
});

test("the only warehouse comes chosen", async () => {
  mockWarehouses = [principal];
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  await openAdjustment();
  await addPolo();
  await fireEvent.changeText(screen.getByLabelText("Cantidad para Polo"), "5");
  await save();
  expect(mockRecord).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: principal.id }));
});

test("a warehouse lost while adjusting keeps the rows and says why", async () => {
  mockRecord.mockResolvedValue({ status: "rejected", reason: "warehouse_lost", lines: [] });
  await openAdjustment();
  await choose("Surco");
  await addPolo();
  await fireEvent.changeText(screen.getByLabelText("Cantidad para Polo"), "2");
  await save();
  expect(await screen.findByText("Ya no tienes acceso a este almacén.")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad para Polo").props.value).toBe("+2");
  expect(screen.queryByRole("menuitem", { name: "Surco" })).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar ajuste" }).props.accessibilityState.disabled).toBe(true);
  expect(mockRefresh).toHaveBeenCalled();
});

const product = {
  id: "p1", name: "Polo", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [], options: [],
  variants: [{ id: variantId, qrCode: "q", combination: [], salePrice: { amount: 35, currency: "PEN" }, volumePrices: [], stock: 23, status: "active", hasOrders: false, photoId: null }],
} as unknown as Product;

test("the stock by warehouse that fails to load shows a retry and no zero", async () => {
  mockPermissions = sellerPermissions;
  mockLoad.mockResolvedValue(ok(product));
  mockStockRead.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }));
  await render(<ProductReadOnlyScreen />);
  await act(async () => {});
  expect(screen.getByText("No pudimos cargar el stock por almacén.")).toBeTruthy();
  expect(screen.getByText("Stock: 23")).toBeTruthy();
  expect(screen.queryByText("0")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await act(async () => {});
  expect(screen.getByText("Surco")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
});

test("without a warehouse no stock is shown", async () => {
  mockWarehouses = [];
  mockLoad.mockResolvedValue(ok(product));
  await render(<ProductReadOnlyScreen />);
  await act(async () => {});
  expect(screen.getByText("No tienes un almacén asignado.")).toBeTruthy();
  expect(screen.queryByText(/Stock:/)).toBeNull();
  expect(mockStockRead).not.toHaveBeenCalled();
});

test("the history names each warehouse, filters by one, and an order is text without orders.view", async () => {
  mockList.mockResolvedValue(ok({ page: 1, pageSize: 20, total: 1, variant: null, items: [{
    id: "m1", createdAt: "2026-12-18T21:42:00.000Z", kind: "sale", saleOrigin: null, quantity: -2, resultingStock: 3, note: null, actor: { kind: "customer" },
    variant: { id: variantId, productId: "p1", productName: "Polo", optionValues: [], status: "active", productHidden: false },
    order: { id: "o1", number: 1042 }, warehouse: surco,
  }] }));
  await render(<StockMovementsScreen />);
  await act(async () => { jest.advanceTimersByTime(1); });
  await fireEvent.press(await screen.findByRole("button", { name: /Polo\. Venta\..*Surco/ }));
  expect(screen.getByText("Pedido #1042")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ver pedido #1042" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  await fireEvent.press(screen.getByRole("button", { name: "Almacén" }));
  // The row behind also reads «Surco»: the option of the sheet is the last one.
  await fireEvent.press(screen.getAllByRole("button", { name: "Surco" }).at(-1)!);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockList).toHaveBeenLastCalledWith({ page: 1, warehouseId: surco.id });
});

test("a count goes to the chosen warehouse and keeps what else was typed", async () => {
  mockPermissions = adminPermissions;
  mockLoad.mockResolvedValue(ok({ ...product, variants: [{ ...product.variants[0]!, stock: 20 }] }));
  mockSave.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
  await render(<ProductEditorProvider upload={jest.fn()}><ProductManagementScreen /></ProductEditorProvider>);
  await act(async () => {});
  expect(mockLoad).toHaveBeenCalledWith("p1", principal.id);
  await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
  await choose("Surco");
  expect(screen.getByLabelText("Stock").props.value).toBe("3");
  await fireEvent.changeText(screen.getByLabelText("Stock"), "4");
  expect(screen.getByText("Guarda o descarta los cambios primero.")).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Principal" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: surco.id, name: "Polo nuevo" }));
});

const productScreen = () => <ProductEditorProvider upload={jest.fn()}><ProductManagementScreen /></ProductEditorProvider>;
const saveProduct = async () => { await fireEvent.press(screen.getByRole("button", { name: "Guardar" })); await act(async () => {}); };

test.each([true, false])("reading the places again after a failure keeps what was typed in the product (branches %s)", async (enabled) => {
  mockPermissions = adminPermissions;
  mockEnabled = enabled;
  mockStatus = "failed";
  mockLoad.mockResolvedValue(ok(product));
  const view = await render(productScreen());
  await act(async () => {});
  await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
  for (const status of ["loading", "ready"] as const) {
    mockStatus = status;
    await view.rerender(productScreen());
    await act(async () => {});
  }
  expect(screen.getByLabelText("Nombre *").props.value).toBe("Polo nuevo");
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

test("a count typed before the places were known is saved in the warehouse chosen afterwards", async () => {
  mockPermissions = adminPermissions;
  mockStatus = "failed";
  mockLoad.mockResolvedValue(ok(product));
  mockSave.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
  const view = await render(productScreen());
  await act(async () => {});
  await fireEvent.changeText(screen.getByLabelText("Stock"), "7");
  mockStatus = "ready";
  await view.rerender(productScreen());
  await act(async () => {});
  await choose("Surco");
  expect(screen.getByLabelText("Stock").props.value).toBe("7");
  await saveProduct();
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: surco.id }));
  expect(mockSave.mock.calls[0]![0].draft.rows[0]).toMatchObject({ stock: 7, original: { stock: 3 } });
});

const searches = () => {
  const answers: ((stock: number) => Promise<void>)[] = [];
  mockSearch.mockImplementation(() => new Promise((resolve) => {
    answers.push(async (stock) => { await act(async () => { resolve(ok([{ ...polo, variants: [{ ...polo.variants[0]!, stock }] }])); }); });
  }));
  return answers;
};

test("a variant still being added follows the warehouse chosen meanwhile", async () => {
  mockParams = { variantId, search: "Polo", warehouseId: principal.id };
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  const answers = searches();
  await openAdjustment();
  await choose("Surco");
  expect(mockSearch).toHaveBeenLastCalledWith("Polo", undefined, surco.id);
  await answers[0]!(20);
  expect(screen.queryByLabelText("Cantidad para Polo")).toBeNull();
  await answers[1]!(3);
  expect(screen.getByText("Stock actual 3")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Cantidad para Polo"), "1");
  await save();
  expect(mockRecord).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: surco.id }));
});

test("a variant still being added appears when the first warehouse is chosen meanwhile", async () => {
  mockParams = { variantId, search: "Polo" };
  const answers = searches();
  await openAdjustment();
  await choose("Surco");
  await answers[0]!(23);
  await answers[1]!(3);
  expect(screen.getByText("Stock actual 3")).toBeTruthy();
});
