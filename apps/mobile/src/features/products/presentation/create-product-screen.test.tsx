import { useEffect, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import CreateProductScreen from "@mobile/features/products/presentation/create-product-screen";
import OptionsScreen from "@mobile/features/products/presentation/options-screen";
import VariantsScreen from "@mobile/features/products/presentation/variants-screen";
import VolumePricesScreen from "@mobile/features/products/presentation/volume-prices-screen";
import { ProductEditorProvider } from "@mobile/features/products/presentation/product-editor-state";
import i18n from '@mobile/i18n';

let mockOnline = true;
const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockBack = jest.fn();
let mockOpen: (route: string | null) => void = () => {};
let mockParams: Record<string, string> = {};
let mockUuid = 0;
const renderScreen = () => render(<ProductEditorProvider upload={jest.fn() as never}><CreateProductScreen /></ProductEditorProvider>);

/** The create screen with the screens that open above it: push shows one, back returns to the form. */
function Flow() {
  const [route, setRoute] = useState<string | null>(null);
  useEffect(() => { mockOpen = setRoute; }, []);
  return <>
    <CreateProductScreen />
    {route === "/products/new/options" ? <OptionsScreen /> : null}
    {route === "/products/new/variants" ? <VariantsScreen /> : null}
    {route === "/products/new/volume-prices" ? <VolumePricesScreen /> : null}
  </>;
}
const renderFlow = () => render(<ProductEditorProvider upload={jest.fn() as never}><Flow /></ProductEditorProvider>);
const mockGuard = jest.fn();
const mockCreate = jest.fn();
const mockLoadCategories = jest.fn();
const mockStartAttempt = jest.fn();
const productId = "00000000-0000-4000-8000-000000000001";

// Branches off unless a test turns them on: every screen is the one of a business with one warehouse.
const branchesOff = { enabled: false, branches: [] as unknown[], warehouses: [{ id: "w1", name: "Principal" }] };
let mockPlaces = branchesOff;
const mockRefresh = jest.fn();
jest.mock("@mobile/composition/auth", () => ({ request: jest.fn() }));
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: mockPlaces }, refresh: mockRefresh,
}) }));
jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: mockOnline, isInternetReachable: mockOnline }) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: (target: string | { pathname: string; params?: Record<string, string> }) => {
    mockPush(target); mockParams = typeof target === "string" ? {} : target.params ?? {}; mockOpen(typeof target === "string" ? target : target.pathname);
  }, canGoBack: () => false, back: () => { mockBack(); mockOpen(null); } }),
  useNavigation: () => ({ dispatch: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(1000 + ++mockUuid).padStart(12, "0")}` }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({
  useAccess: () => ({ state: { status: "ready", company: { country: "PE" } } }),
}));
jest.mock("@mobile/features/products/composition", () => ({
  products: { createProduct: (...args: unknown[]) => mockCreate(...args), loadCategories: (...args: unknown[]) => mockLoadCategories(...args), uploadImage: jest.fn() },
}));
jest.mock("@mobile/features/printing/presentation/print-provider", () => ({ usePrint: () => ({ startAttempt: mockStartAttempt }) }));
jest.mock("@mobile/features/products/presentation/use-product-navigation-guard", () => ({ useProductNavigationGuard: (dirty: boolean) => { mockGuard(dirty); return jest.fn(); } }));
jest.mock("@mobile/features/products/presentation/draft-guard", () => ({ useProductDraft: () => ({ discardVersion: 0 }) }));

const fillForm = () => {
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Camisa");
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "20");
};

beforeEach(() => { jest.clearAllMocks(); mockLoadCategories.mockResolvedValue(ok([{ id: "00000000-0000-4000-8000-0000000000c2", name: "Liquidación" }])); mockUuid = 0; mockOnline = true; mockParams = {}; mockPlaces = branchesOff; });

test("save waits for confirmed creation, then opens the persisted product without printing", async () => {
  let confirm!: (value: ReturnType<typeof ok<string>>) => void;
  mockCreate.mockReturnValue(new Promise((resolve) => { confirm = resolve; }));
  renderScreen();
  fillForm();
  expect(screen.queryByRole("button", { name: "Imprimir etiqueta" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => confirm(ok(productId)));
  expect(mockReplace).toHaveBeenCalledWith({ pathname: "/products/[productId]", params: { productId, created: "1" } });
  expect(mockStartAttempt).not.toHaveBeenCalled();
});

test("creation offline says it was not sent, keeps the draft and never calls core", async () => {
  mockOnline = false;
  renderScreen();
  fillForm();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await screen.findByText("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.");
  expect(mockCreate).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Nombre *").props.value).toBe("Camisa");
  expect(screen.queryByRole("button", { name: "Imprimir etiqueta" })).toBeNull();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockStartAttempt).not.toHaveBeenCalled();
});

test("creation sent whose answer is lost is in doubt, keeps the draft and retries with the same id", async () => {
  mockCreate.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "lost" })).mockResolvedValueOnce(ok(productId));
  renderScreen();
  fillForm();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await screen.findByText("No se pudo confirmar si se creó este producto. Revisa el catálogo antes de iniciar otra creación.");
  expect(screen.getByLabelText("Nombre *").props.value).toBe("Camisa");
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(mockCreate.mock.calls[1][0].id).toBe(mockCreate.mock.calls[0][0].id);
});

test("an offline retry after an in-doubt creation keeps the in-doubt warning and the same id", async () => {
  mockCreate.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "lost" })).mockResolvedValueOnce(ok(productId));
  renderScreen();
  fillForm();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await screen.findByText("No se pudo confirmar si se creó este producto. Revisa el catálogo antes de iniciar otra creación.");
  mockOnline = false;
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(screen.getByText(/No se pudo confirmar si se creó este producto/)).toBeTruthy();
  expect(mockCreate).toHaveBeenCalledTimes(1);
  mockOnline = true;
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar" })); });
  expect(mockCreate.mock.calls[1][0].id).toBe(mockCreate.mock.calls[0][0].id);
});

test('new product form and validation are translated to Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  try {
    const form = renderScreen();
    expect(screen.getByText('Novo produto')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Informe o nome do produto.')).toBeTruthy();
    form.unmount();
  } finally {
    await i18n.changeLanguage('es');
  }
});

test("stock stepper adjusts the initial stock sent on creation", async () => {
  mockCreate.mockResolvedValue(ok(productId));
  renderScreen();
  fillForm();
  const decrease = screen.getByRole("button", { name: "Restar uno al stock" });
  expect(decrease.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByRole("button", { name: "Sumar uno al stock" }));
  fireEvent.press(screen.getByRole("button", { name: "Sumar uno al stock" }));
  fireEvent.press(decrease);
  expect(screen.getByLabelText("Stock inicial").props.value).toBe("1");
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ base: expect.objectContaining({ stock: 1, salePrice: 20 }) }) }));
});

test("creating with the switch on sends the product hidden", async () => {
  mockCreate.mockResolvedValue(ok(productId));
  renderScreen();
  fillForm();
  expect(screen.getByLabelText("Ocultar producto").props.value).toBe(false);
  fireEvent(screen.getByLabelText("Ocultar producto"), "valueChange", true);
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ hidden: true }));
});

test("close returns to the catalog", () => {
  renderScreen();
  fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  expect(mockReplace).toHaveBeenCalledWith("/products");
});

const typeOption = (name: string, values: string[]) => {
  fireEvent.changeText(screen.getByLabelText("Nombre de la opción"), name);
  for (const value of values) fireEvent.changeText(screen.getByLabelText("Agregar otro valor"), value);
  fireEvent.press(screen.getByRole("button", { name: "Confirmar" }));
};
const buildPolo = () => {
  renderFlow();
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Polo básico");
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "39.90");
  fireEvent.changeText(screen.getByLabelText("Stock inicial"), "4");
  fireEvent.press(screen.getByRole("button", { name: "Agregar opciones como talla o color" }));
  typeOption("Talla", ["S", "M", "L"]);
  fireEvent.press(screen.getByRole("button", { name: "Agregar otra opción" }));
  typeOption("Color", ["Negro", "Azul"]);
  fireEvent.press(screen.getAllByRole("button", { name: "Listo" })[0]);
};

test("adding Talla and Color shows six combinations with the copied price and the stock on the first one", async () => {
  buildPolo();
  expect(mockPush).toHaveBeenCalledWith("/products/new/options");
  expect(screen.getByText("6 variantes")).toBeTruthy();
  expect(screen.getByText(/4 en stock · desde S\/\s?39\.90/)).toBeTruthy();
  expect(screen.queryByLabelText(/Precio de venta/)).toBeNull();
  expect(screen.getByText("Suma del stock de las variantes.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Ver variantes" }));
  const labels = screen.getAllByRole("checkbox").map((box) => box.props.accessibilityLabel);
  expect(labels).toEqual(["S / Negro", "S / Azul", "M / Negro", "M / Azul", "L / Negro", "L / Azul"].map((name) => `Seleccionar ${name}`));
  expect(screen.getAllByText(/^S\/\s?39\.90$/)).toHaveLength(6);
  mockCreate.mockResolvedValue(ok(productId));
  fireEvent.press(screen.getByRole("button", { name: "Volver" }));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));
  const sent = mockCreate.mock.calls[0][0] as { draft: { rows: unknown[]; options: unknown[] } };
  expect(sent.draft.options).toHaveLength(2);
  expect(sent.draft.rows).toHaveLength(6);
});

test("chip L selects both L variants and tapping it again deselects them", () => {
  buildPolo();
  fireEvent.press(screen.getByRole("button", { name: "Ver variantes" }));
  const checked = (name: string) => screen.getByRole("checkbox", { name: `Seleccionar ${name}` }).props.accessibilityState.checked;
  fireEvent.press(screen.getByRole("button", { name: "L" }));
  expect([checked("L / Negro"), checked("L / Azul"), checked("S / Negro"), checked("M / Azul")]).toEqual([true, true, false, false]);
  expect(screen.getByRole("button", { name: "L" }).props.accessibilityState.selected).toBe(true);
  expect(screen.getAllByText("2 seleccionadas").length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "L" }));
  expect([checked("L / Negro"), checked("L / Azul")]).toEqual([false, false]);
});

const addTier = (min: string, price: string) => {
  fireEvent.press(screen.getByRole("link", { name: /precios por volumen/i }));
  fireEvent.changeText(screen.getByLabelText("Desde, tramo 1"), min);
  fireEvent.changeText(screen.getByLabelText("Precio por unidad, tramo 1"), price);
  fireEvent.press(screen.getByRole("button", { name: "Listo" }));
};

test("only the grey link appears under Precio de venta, and it counts the applied tiers", () => {
  renderFlow();
  expect(screen.getByRole("link", { name: "Agregar precios por volumen" })).toBeTruthy();
  expect(screen.getByText("+ Precios por volumen")).toBeTruthy();
  fillForm();
  addTier("10", "8");
  expect(screen.getByRole("link", { name: "Precios por volumen, 1 tramo" })).toBeTruthy();
  expect(screen.getByText("Precios por volumen · 1 tramo")).toBeTruthy();
});

test("the tiers go in the create request with the typed base values", async () => {
  mockCreate.mockResolvedValue(ok(productId));
  renderFlow();
  fillForm();
  addTier("10", "8");
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockCreate.mock.calls[0][0].draft.base).toMatchObject({ salePrice: 20, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] });
});

test("tiers applied before the price survive opening Opciones", () => {
  renderFlow();
  addTier("10", "8");
  fillForm();
  fireEvent.press(screen.getByRole("button", { name: /Agregar opciones/ }));
  fireEvent.press(screen.getByRole("button", { name: "Listo" }));
  expect(screen.getByText("Precios por volumen · 1 tramo")).toBeTruthy();
});

test("saving with a sale price below a tier sends nothing and marks the price and the link", async () => {
  renderFlow();
  fillForm();
  addTier("10", "8");
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "7");
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockCreate).not.toHaveBeenCalled();
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" })).toBeTruthy();
  expect(screen.getByText("Precios por volumen · revisa 1 tramo")).toBeTruthy();
});

test("core refusing a sale price not above a tier marks the price with the refused tier and the link", async () => {
  mockCreate.mockResolvedValue(err({ code: "VALIDATION_ERROR", message: "x", issues: [
    { scope: "newVariant", index: 0, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minQuantity: 10, minimum: 8 }] }));
  renderFlow();
  fillForm();
  addTier("10", "8");
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockCreate).toHaveBeenCalled();
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toBeTruthy();
  expect(screen.getByText("Precios por volumen · revisa 1 tramo")).toBeTruthy();
});

test("looking at the tiers and leaving without changes keeps the review marks; confirming new tiers clears them", async () => {
  renderFlow();
  fillForm();
  addTier("10", "8");
  fireEvent.changeText(screen.getByLabelText(/Precio de venta/), "7");
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  fireEvent.press(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" }));
  fireEvent.press(screen.getAllByRole("button", { name: "Cerrar" }).at(-1)!);
  expect(screen.getByText("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).")).toBeTruthy();
  expect(screen.getByText("Precios por volumen · revisa 1 tramo")).toBeTruthy();
  fireEvent.press(screen.getByRole("link", { name: "Precios por volumen, revisa 1 tramo" }));
  fireEvent.changeText(screen.getByLabelText("Precio por unidad, tramo 1"), "6");
  fireEvent.press(screen.getByRole("button", { name: "Listo" }));
  expect(screen.getByText("Precios por volumen · 1 tramo")).toBeTruthy();
  expect(screen.queryByText(/Debe ser mayor que el precio desde/)).toBeNull();
});

test("a new product saves its chips and opens its page with them", async () => {
  mockCreate.mockResolvedValue(ok(productId));
  renderScreen();
  fillForm();
  expect(screen.getByRole("header", { name: "Categorías" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Agregar categoría" }));
  await act(async () => {});
  fireEvent.press(screen.getByRole("button", { name: "Liquidación" }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar categoría" }));
  fireEvent.changeText(screen.getByLabelText("Buscar o crear categoría"), "polos");
  fireEvent.press(screen.getByRole("button", { name: "Crear «polos»" }));
  expect(screen.getByText("Liquidación")).toBeTruthy();
  expect(screen.getByText("polos")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockLoadCategories).toHaveBeenCalledTimes(1);
  expect(mockCreate.mock.calls[0][0].categories).toEqual([{ id: "00000000-0000-4000-8000-0000000000c2", name: "Liquidación" }, { id: null, name: "polos" }]);
  expect(mockReplace).toHaveBeenCalledWith({ pathname: "/products/[productId]", params: { productId, created: "1" } });
});

test("a product without chips is created without categories and a category refusal reads under the chips", async () => {
  mockCreate.mockResolvedValueOnce(err({ code: "VALIDATION_ERROR", message: "x", issues: [{ field: "categories", reason: "CATEGORY_LIMIT_REACHED", maximum: 100 }] }));
  renderScreen();
  fillForm();
  fireEvent.press(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {});
  expect(mockCreate.mock.calls[0][0].categories).toEqual([]);
  expect(screen.getByRole("alert", { name: /Llegaste al máximo de 100 categorías/ })).toBeTruthy();
  expect(screen.queryByText("Revisa los datos del producto.")).toBeNull();
});

test("choosing a category makes the form dirty", async () => {
  renderScreen();
  expect(mockGuard).toHaveBeenLastCalledWith(false);
  fireEvent.press(screen.getByRole("button", { name: "Agregar categoría" }));
  await act(async () => {});
  fireEvent.press(screen.getByRole("button", { name: "Liquidación" }));
  expect(mockGuard).toHaveBeenLastCalledWith(true);
});

const surco = { id: "w2", name: "Surco" };
const gamarra = { id: "w3", name: "Gamarra" };
const mainBranch = (warehouse: { id: string; name: string }) => ({ id: "b1", name: warehouse.name, isMain: true, sellsHere: true, warehouse });
const save = () => act(async () => fireEvent.press(screen.getByRole("button", { name: "Guardar" })));

test("the initial stock starts in the main branch's warehouse and is saved in the one chosen", async () => {
  mockPlaces = { enabled: true, branches: [mainBranch(gamarra)], warehouses: [surco, gamarra] };
  mockCreate.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "x" }));
  renderScreen();
  fillForm();
  fireEvent.changeText(await screen.findByLabelText("Stock en Gamarra"), "6");
  await save();
  expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseId: gamarra.id }));
  fireEvent.press(screen.getByTestId("warehouse-picker"));
  // Nothing is saved yet: there is no sum of all to look at.
  expect(screen.queryByRole("button", { name: "Todos los almacenes" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Surco" }));
  expect(screen.getByLabelText("Stock en Surco").props.value).toBe("6");
  await save();
  expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseId: surco.id }));
});

test("without access to the main branch's warehouse it starts in the first of the person's; with one there is no selector", async () => {
  mockPlaces = { enabled: true, branches: [mainBranch({ id: "w9", name: "Central" })], warehouses: [surco, gamarra] };
  const several = renderScreen();
  expect(await screen.findByLabelText("Stock en Surco")).toBeTruthy();
  several.unmount();
  mockPlaces = { ...mockPlaces, warehouses: [gamarra] };
  mockCreate.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "x" }));
  renderScreen();
  fillForm();
  expect(screen.queryByTestId("warehouse-picker")).toBeNull();
  expect(screen.getByText("Stock inicial")).toBeTruthy();
  await save();
  expect(mockCreate).toHaveBeenLastCalledWith(expect.objectContaining({ warehouseId: gamarra.id }));
});

test("a warehouse lost while creating stays named with its initial stock until another is chosen", async () => {
  mockPlaces = { enabled: true, branches: [mainBranch(gamarra)], warehouses: [surco, gamarra] };
  mockCreate.mockResolvedValue(err({ code: "WAREHOUSE_NOT_ALLOWED", message: "x" }));
  renderScreen();
  fillForm();
  fireEvent.changeText(await screen.findByLabelText("Stock en Gamarra"), "6");
  mockPlaces = { ...mockPlaces, warehouses: [surco] };
  await save();
  expect(screen.getByText("Ya no tienes acceso a este almacén.")).toBeTruthy();
  expect(mockRefresh).toHaveBeenCalled();
  expect(screen.getByLabelText("Stock en Gamarra").props.value).toBe("6");
  await save();
  expect(mockCreate.mock.calls.map(([input]) => input.warehouseId)).toEqual([gamarra.id, gamarra.id]);
});
