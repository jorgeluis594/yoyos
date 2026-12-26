import { Alert, Pressable } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { ToastProvider } from "@mobile/components/ui/toast";
import i18n from "@mobile/i18n";
import { adminPermissions, sellerPermissions, warehouseKeeperPermissions } from "@mobile/features/users/application/permissions.fixture";
import type { Product } from "../domain/product";
import { ProductEditorProvider, useProductEditor } from "./product-editor-state";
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
/** The selector of the product screens: opens it and presses the row of a warehouse, or of all. */
const pick = async (name: string) => {
  await fireEvent.press(screen.getByTestId("warehouse-picker"));
  await fireEvent.press(screen.getByRole("button", { name: new RegExp(`^${name}: \\d+$`) }));
  await act(async () => {});
};
const picked = () => screen.getByTestId("warehouse-picker").props.accessibilityLabel;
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

test("the only warehouse comes chosen and is not asked", async () => {
  mockWarehouses = [principal];
  mockRecord.mockResolvedValue({ status: "saved", variants: 1 });
  await openAdjustment();
  expect(screen.queryByText("Almacén")).toBeNull();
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
  expect(screen.getByText("Stock total: 23")).toBeTruthy();
  expect(screen.queryByText("0")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await act(async () => {});
  await pick("Surco");
  expect(screen.getByText("Stock en Surco: 3")).toBeTruthy();
  expect(screen.getByText("23 en todos los almacenes")).toBeTruthy();
});

test.each([["one warehouse", true], ["branches off", false]])("with %s the product reads as before branches", async (_name, enabled) => {
  mockPermissions = sellerPermissions;
  mockEnabled = enabled;
  if (enabled) mockWarehouses = [principal];
  mockLoad.mockResolvedValue(ok(product));
  await render(<ProductReadOnlyScreen />);
  await act(async () => {});
  expect(screen.getByText("Stock: 23")).toBeTruthy();
  expect(screen.queryByTestId("warehouse-picker")).toBeNull();
  expect(mockStockRead).not.toHaveBeenCalled();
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

const productScreen = () => <ProductEditorProvider upload={jest.fn()}><ProductManagementScreen /></ProductEditorProvider>;
const saveProduct = async () => { await fireEvent.press(screen.getByRole("button", { name: "Guardar" })); await act(async () => {}); };

/** The body of the last save, as the draft of the operation: which count it carries and for which warehouse. */
const sent = () => { const { warehouseId, draft } = mockSave.mock.calls.at(-1)![0]; return { warehouseId, stock: draft.rows[0].stock, original: draft.rows[0].original.stock }; };
const openProduct = async () => {
  mockPermissions = adminPermissions;
  mockLoad.mockResolvedValue(ok(product));
  mockSave.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
  const view = await render(productScreen());
  await act(async () => {});
  return view;
};
const dialog = async (alert: jest.SpyInstance, answer: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  await act(async () => buttons.find((button) => button.text === answer)!.onPress?.());
};

test("the product opens in the sum of all the warehouses, which writes no count", async () => {
  await openProduct();
  expect(mockLoad).toHaveBeenCalledWith("p1", undefined);
  expect(picked()).toBe("Almacén: Todos los almacenes");
  expect(screen.getByLabelText("Stock total").props.value).toBe("23");
  expect(screen.getByLabelText("Stock total").props.editable).toBe(false);
  expect(screen.getByText("Elige un almacén para cambiarlo")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
  await saveProduct();
  expect(sent()).toEqual({ warehouseId: undefined, stock: 23, original: 23 });
});

test("a count goes to the chosen warehouse and keeps what else was typed", async () => {
  await openProduct();
  await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
  await pick("Surco");
  expect(screen.getByLabelText("Stock en Surco").props.value).toBe("3");
  expect(screen.getByText("23 en todos los almacenes")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Stock en Surco"), "4");
  await saveProduct();
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Polo nuevo" }));
  expect(sent()).toEqual({ warehouseId: surco.id, stock: 4, original: 3 });
});

test("another warehouse with an unsaved count asks: it stays with its warehouse or is discarded, never carried over", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    await openProduct();
    await pick("Surco");
    await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
    await fireEvent.changeText(screen.getByLabelText("Stock en Surco"), "4");
    await pick("Principal");
    expect(alert.mock.calls[0]!.slice(0, 2)).toEqual(["¿Descartar el stock sin guardar?", "El stock que escribiste para Surco no se guardó y se va a descartar. Lo demás que cambiaste se conserva."]);
    await dialog(alert, "Seguir editando");
    expect(screen.getByLabelText("Stock en Surco").props.value).toBe("4");
    await pick("Principal");
    await dialog(alert, "Descartar y cambiar");
    expect(screen.getByLabelText("Stock en Principal").props.value).toBe("20");
    expect(screen.getByLabelText("Nombre *").props.value).toBe("Polo nuevo");
    await saveProduct();
    expect(sent()).toEqual({ warehouseId: principal.id, stock: 20, original: 20 });
  } finally { alert.mockRestore(); }
});

test("a save that writes no stock keeps the counts of the chosen warehouse", async () => {
  await openProduct();
  await pick("Surco");
  await fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo nuevo");
  // Core answers with the units of every warehouse.
  mockSave.mockResolvedValue(ok({ product: { ...product, name: "Polo nuevo" }, catalogEmptied: false }));
  await saveProduct();
  expect(picked()).toBe("Almacén: Surco");
  expect(screen.getByLabelText("Stock en Surco").props.value).toBe("3");
});

test("a warehouse lost while editing keeps its count, says why and sends it nowhere else", async () => {
  const view = await openProduct();
  await pick("Surco");
  await fireEvent.changeText(screen.getByLabelText("Stock en Surco"), "4");
  mockSave.mockResolvedValue(err({ code: "WAREHOUSE_NOT_ALLOWED", message: "x" }));
  await saveProduct();
  expect(screen.getByText("Ya no tienes acceso a este almacén.")).toBeTruthy();
  expect(mockRefresh).toHaveBeenCalled();
  mockWarehouses = [principal];
  await view.rerender(productScreen());
  await act(async () => {});
  expect(picked()).toBe("Almacén: Surco");
  expect(screen.getByLabelText("Stock en Surco").props.value).toBe("4");
  await saveProduct();
  expect(sent()).toMatchObject({ warehouseId: surco.id, stock: 4 });
});

test("someone with one of the warehouses sees no selector and the save names it", async () => {
  mockWarehouses = [surco];
  await openProduct();
  expect(mockLoad).toHaveBeenCalledWith("p1", surco.id);
  expect(screen.queryByTestId("warehouse-picker")).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("Stock"), "9");
  await saveProduct();
  expect(sent()).toMatchObject({ warehouseId: surco.id, stock: 9 });
});

test("the open selector searches the warehouses ignoring accents and case", async () => {
  mockWarehouses = [principal, { ...surco, name: "Almacén Júpiter" }];
  await openProduct();
  await fireEvent.press(screen.getByTestId("warehouse-picker"));
  expect(screen.getByRole("button", { name: "Todos los almacenes: 23" })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Buscar almacén"), "jupi");
  expect(screen.getByRole("button", { name: "Almacén Júpiter: 3" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Principal: 20" })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("Buscar almacén"), "zzz");
  expect(screen.getByText("Ningún almacén con ese nombre")).toBeTruthy();
});

test("figures that fail to load show a retry, and no warehouse can be chosen as if it had 0", async () => {
  mockStockRead.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }));
  await openProduct();
  expect(screen.getByText("No pudimos cargar el stock por almacén.")).toBeTruthy();
  await fireEvent.press(screen.getByTestId("warehouse-picker"));
  expect(screen.getByRole("button", { name: "Surco" }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getAllByRole("button", { name: "Reintentar" })[0]!);
  await act(async () => {});
  expect(screen.getByRole("button", { name: "Surco: 3" })).toBeTruthy();
});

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
  await pick("Surco");
  expect(screen.getByLabelText("Stock en Surco").props.value).toBe("7");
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

const variants = [3, 4].map((stock, index) => ({ id: `${variantId.slice(0, -1)}${index + 5}`, qrCode: `q${index}`, combination: [{ optionId: "o1", valueId: `v${index}` }], salePrice: { amount: 35, currency: "PEN" }, volumePrices: [], stock, status: "active", hasOrders: false, photoId: null }));
const shirt = { ...product, options: [{ id: "o1", name: "Talla", values: [{ id: "v0", name: "S" }, { id: "v1", name: "M" }] }], variants } as unknown as Product;

test("the summary of the variants names the chosen warehouse, not the sum of all", async () => {
  mockStockRead.mockResolvedValue(ok({ warehouses: [principal, surco], variants: variants.map((variant) => ({ variantId: variant.id, units: [{ warehouseId: principal.id, quantity: variant.stock - 1 }, { warehouseId: surco.id, quantity: 1 }] })) }));
  mockPermissions = adminPermissions;
  mockLoad.mockResolvedValue(ok(shirt));
  const Choose = () => { const editor = useProductEditor(); return <Pressable accessibilityRole="button" accessibilityLabel="elegir Surco" onPress={() => { editor.recount(() => 1, false); editor.setWarehouse(surco); }} />; };
  await render(<ProductEditorProvider upload={jest.fn()}><ProductManagementScreen /><Choose /></ProductEditorProvider>);
  await act(async () => {});
  expect(screen.getByText(/^7 en stock · desde /)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "elegir Surco" }));
  expect(screen.getByText(/^2 en Surco · desde /)).toBeTruthy();
});

test.each([["one warehouse", true], ["branches off", false]])("with %s the summary of the variants names no warehouse", async (_name, enabled) => {
  mockPermissions = adminPermissions;
  mockEnabled = enabled;
  if (enabled) mockWarehouses = [principal];
  mockLoad.mockResolvedValue(ok(shirt));
  await render(productScreen());
  await act(async () => {});
  expect(screen.getByText(/^7 en stock · desde /)).toBeTruthy();
});

test("someone who sees some warehouses is offered only those, and «Todos los almacenes» sums only them", async () => {
  // The company also has «Callao», which this person does not see: neither the places nor the figures carry it.
  const lima = { id: "00000000-0000-4000-8000-0000000000c3", name: "Lima" };
  mockWarehouses = [surco, lima];
  mockStockRead.mockResolvedValue(ok({ warehouses: [surco, lima], variants: [{ variantId, units: [{ warehouseId: surco.id, quantity: 3 }, { warehouseId: lima.id, quantity: 5 }] }] }));
  mockPermissions = sellerPermissions;
  mockLoad.mockResolvedValue(ok({ ...product, variants: [{ ...product.variants[0]!, stock: 8 }] }));
  await render(<ProductReadOnlyScreen />);
  await act(async () => {});
  expect(screen.getByText("Stock total: 8")).toBeTruthy();
  await fireEvent.press(screen.getByTestId("warehouse-picker"));
  expect(screen.getAllByRole("button", { name: /: \d+$/ }).map((option) => option.props.accessibilityLabel).filter((label) => !label.startsWith("Almacén:")))
    .toEqual(["Todos los almacenes: 8", "Surco: 3", "Lima: 5"]);
});
