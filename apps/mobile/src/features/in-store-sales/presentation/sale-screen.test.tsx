import { AppState, FlatList, type AppStateStatus } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import * as saleLines from "@shared/in-store-sale-lines";
import { LeaveGuardProvider } from "@mobile/components/leave-guard";
import { gamarra, resetPlaces, setPlaces, surco } from "@mobile/features/branches/testing/places-mock";
import { bag, bagProduct, catalogPart, mockId, poloBlackM, poloProduct, soldOutProduct } from "../testing/sale-fixtures";
import { InStoreSaleProvider } from "./sale-provider";
import { SaleScreen } from "./sale-screen";
import "@mobile/i18n";

const mockCatalog = jest.fn();
const mockStock = jest.fn();
const mockMethods = jest.fn();
const mockConfirm = jest.fn();
const mockRegister = jest.fn();
const mockDispatch = jest.fn();
let mockPermissions: readonly string[] = ["orders.sell"];
let mockPreventing = false;
let mockHeld: ((event: { data: { action: unknown } }) => void) | null = null;
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: mockPermissions, features: ["in_store_sales"], company: { id: "company", country: "PE" }, user: { id: "seller", name: "Rosa" } } }) }));
jest.mock("@mobile/features/cash-register/ui-composition", () => ({
  readRegister: (branchId: string | null) => mockRegister(branchId), OpenRegisterForm: () => null }));
jest.mock("@mobile/features/tickets/ui-composition", () => ({ TicketAction: () => null }));
jest.mock("../composition", () => ({ ...jest.requireActual("../testing/composition-mock"), saleApi: {
  catalog: (...args: unknown[]) => mockCatalog(...args),
  stock: (...args: unknown[]) => mockStock(...args),
  methods: () => mockMethods(),
  options: async () => ({ success: true, data: { people: [{ id: "seller", name: "Rosa" }, { id: "other", name: "Luis" }], voucherOptions: "all" } }),
} }));
jest.mock("@mobile/features/customers/composition", () => ({ customers: { search: jest.fn(), conflicts: jest.fn() } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useNavigation: () => ({ dispatch: mockDispatch }), useFocusEffect: () => {} }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (prevent: boolean, callback: (event: { data: { action: unknown } }) => void) => { mockPreventing = prevent; mockHeld = callback; } }));
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (...args: unknown[]) => mockConfirm(...args) }));
jest.mock("@expo/ui/community/menu", () => ({ MenuView: ({ children }: { children: React.ReactNode }) => children }));

const appListeners: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
  appListeners.push(listener as (state: AppStateStatus) => void);
  return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
});
const returnToApp = () => act(async () => { appListeners.forEach((listener) => listener("active")); });

beforeEach(() => {
  resetPlaces();
  appListeners.length = 0;
  mockPermissions = ["orders.sell"];
  for (const mock of [mockCatalog, mockStock, mockMethods, mockConfirm, mockDispatch, mockRegister]) mock.mockReset();
  mockRegister.mockResolvedValue(ok({ status: "open", shift: { id: "shift" } }));
  mockCatalog.mockResolvedValue(catalogPart([bagProduct, poloProduct, soldOutProduct]));
  mockMethods.mockResolvedValue(ok([{ id: mockId(60), name: "Efectivo", kind: "cash" }]));
  mockStock.mockResolvedValue(ok([]));
});

const renderScreen = () => render(<LeaveGuardProvider><InStoreSaleProvider><SaleScreen /></InStoreSaleProvider></LeaveGuardProvider>);
const amount = (text: string) => text.replace(/\s/g, " ");
const chargeButton = (view: ReturnType<typeof renderScreen>) => view.getByRole("button", { name: /^Cobrar/ });

async function addBag(view: ReturnType<typeof renderScreen>) {
  fireEvent.press(await view.findByRole("button", { name: /^Bolso tote,/ }));
}

test("a product with one variant goes in with one tap and a sold-out one cannot", async () => {
  const view = renderScreen();
  await view.findByRole("button", { name: "Ver venta" });
  expect(chargeButton(view)).toBeDisabled();
  await addBag(view);
  expect(amount(chargeButton(view).props.accessibilityLabel)).toBe("Cobrar S/ 49.00");
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  expect(view.getByRole("button", { name: /^Bolso agotado,/ })).toBeDisabled();
});

test("sizes and colors are chosen on a sheet, where what does not exist is a dash", async () => {
  const view = renderScreen();
  fireEvent.press(await view.findByRole("button", { name: /^Polo oversize,/ }));
  expect(view.getByRole("button", { name: "Negro · S: Agotado" })).toBeDisabled();
  expect(view.getByRole("button", { name: "Blanco · S: No existe" })).toBeDisabled();
  fireEvent.press(view.getByRole("button", { name: "Negro · M: 4 en stock" }));
  expect(view.queryByRole("button", { name: "Negro · M: 4 en stock" })).toBeNull();
  expect(view.getByText("1 producto")).toBeOnTheScreen();
});

test("the sale shows the seller, the customer and the lines", async () => {
  const view = renderScreen();
  fireEvent.press(await view.findByRole("button", { name: "Ver venta" }));
  expect(view.getByText("Toca o escanea un producto para agregarlo.")).toBeOnTheScreen();
  expect(view.getByText("Público general")).toBeOnTheScreen();
  expect(view.getByText("Rosa")).toBeOnTheScreen();
  fireEvent.press(view.getByRole("button", { name: "Cerrar" }));
  await addBag(view);
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  fireEvent.press(view.getByRole("button", { name: "Agregar una unidad de Bolso tote" }));
  expect(view.getAllByText("2 productos")).toHaveLength(2);
  fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" }));
  expect(view.getByText("Toca o escanea un producto para agregarlo.")).toBeOnTheScreen();
});

test("leaving a sale with products asks first", async () => {
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  expect(mockPreventing).toBe(false);
  await addBag(view);
  expect(mockPreventing).toBe(true);

  act(() => mockHeld!({ data: { action: "back" } }));
  expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: "¿Descartar esta venta?", description: "Los productos de esta venta no se guardan.",
    confirmLabel: "Descartar venta", cancelLabel: "Seguir vendiendo" });
  await act(async () => mockConfirm.mock.calls[0][0].onCancel());
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  expect(mockDispatch).not.toHaveBeenCalled();

  act(() => mockHeld!({ data: { action: "back" } }));
  await act(async () => mockConfirm.mock.calls[1][0].onConfirm());
  expect(mockDispatch).toHaveBeenCalledWith("back");
  expect(view.getByText("0 productos")).toBeOnTheScreen();
  expect(mockPreventing).toBe(false);
});

test("changing the branch reads its register and units and keeps the lines", async () => {
  setPlaces([gamarra, surco]);
  mockPermissions = ["orders.sell", "branches.manage"];
  mockStock.mockResolvedValue(ok([{ variantId: bag.variantId, available: 0 }]));
  // Each branch has its own register: the one of Surco is closed.
  mockRegister.mockImplementation(async (branchId: string) => ok(branchId === surco.id ? { status: "closed" } : { status: "open", shift: { id: "shift" } }));
  const view = renderScreen();
  await addBag(view);
  expect(chargeButton(view)).toBeEnabled();
  fireEvent.press(view.getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Surco" })); });

  expect(mockRegister).toHaveBeenLastCalledWith(surco.id);
  expect(chargeButton(view)).toBeDisabled();
  expect(mockStock).toHaveBeenCalledWith(surco.id, [bag.variantId]);
  await waitFor(() => expect(mockCatalog).toHaveBeenLastCalledWith(expect.objectContaining({ branchId: surco.id }), expect.anything()));
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  expect(view.getByText("Solo hay 0 disponibles.")).toBeOnTheScreen();
});

test("without payment methods it says so and nothing is charged until one is read on returning", async () => {
  mockMethods.mockResolvedValue(ok([]));
  const view = renderScreen();
  expect(await view.findByText("Agrega tus medios de cobro para vender en tienda.")).toBeOnTheScreen();
  expect(view.getByText("Pídeselo a quien administra la tienda.")).toBeOnTheScreen();
  await addBag(view);
  expect(chargeButton(view)).toBeDisabled();
  mockMethods.mockResolvedValue(ok([{ id: mockId(60), name: "Efectivo", kind: "cash" }]));
  await returnToApp();
  expect(view.queryByText("Agrega tus medios de cobro para vender en tienda.")).toBeNull();
  expect(chargeButton(view)).toBeEnabled();
});

test("returning to the app reads the units of the lines and of the products on screen once", async () => {
  const view = renderScreen();
  await addBag(view);
  const list = view.getByTestId("sale-catalog");
  act(() => list.props.onViewableItemsChanged({ viewableItems: [{ item: bagProduct }], changed: [] }));
  mockStock.mockResolvedValue(ok([{ variantId: bag.variantId, available: 0 }]));
  await returnToApp();
  expect(mockStock).toHaveBeenCalledTimes(1);
  expect(mockStock).toHaveBeenCalledWith(null, [bag.variantId]);
  expect(view.getByRole("button", { name: /^Bolso tote,.*Agotado/ })).toBeDisabled();
});

test("the next part is asked once and what failed can be asked again", async () => {
  mockCatalog.mockResolvedValueOnce(catalogPart([bagProduct], mockId(70))).mockResolvedValueOnce(err({ code: "UNAVAILABLE", message: "No network" }))
    .mockResolvedValue(catalogPart([poloProduct]));
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  const list = view.getByTestId("sale-catalog");
  await act(async () => { list.props.onEndReached(); list.props.onEndReached(); });
  expect(mockCatalog).toHaveBeenCalledTimes(2);
  expect(mockCatalog.mock.calls[1][0]).toMatchObject({ after: mockId(70) });
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Reintentar" })); });
  expect(view.getByRole("button", { name: /^Polo oversize,/ })).toBeOnTheScreen();
  expect(view.getByRole("button", { name: /^Bolso tote,/ })).toBeOnTheScreen();
});

test("a search waits for the typing to stop, stays after a tap and says when nothing matches", async () => {
  jest.useFakeTimers();
  const view = renderScreen();
  await addBag(view);
  mockCatalog.mockResolvedValue(catalogPart([]));
  fireEvent.changeText(view.getByLabelText("Busca por nombre o código"), "pol");
  fireEvent.changeText(view.getByLabelText("Busca por nombre o código"), "polo");
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(mockCatalog).toHaveBeenCalledTimes(2);
  expect(mockCatalog.mock.calls[1][0]).toMatchObject({ text: "polo" });
  expect(view.getByText("No encontramos productos con «polo».")).toBeOnTheScreen();
  expect(view.getByRole("radio", { name: "Ropa" })).toBeOnTheScreen();
  jest.useRealTimers();
});

test("a catalog that cannot be read says so and can be asked again", async () => {
  mockCatalog.mockResolvedValueOnce(err({ code: "UNAVAILABLE", message: "No network" }));
  const view = renderScreen();
  expect(await view.findByText("No pudimos cargar los productos. Revisa tu conexión.")).toBeOnTheScreen();
  await act(async () => { fireEvent.press(view.getByRole("button", { name: /Reintentar/ })); });
  expect(view.getByRole("button", { name: /^Bolso tote,/ })).toBeOnTheScreen();
});

test("a cleared quantity still shows and adds to the units of the line", async () => {
  const view = renderScreen();
  await addBag(view);
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  const field = () => view.getByLabelText("Cantidad de Bolso tote");
  fireEvent.changeText(field(), "5");
  for (const typed of ["", "0"]) {
    fireEvent.changeText(field(), typed);
    expect(field().props).toMatchObject({ value: "", placeholder: "5" });
    expect(view.getAllByText("5 productos")).toHaveLength(2);
  }
  fireEvent.press(view.getByRole("button", { name: "Agregar una unidad de Bolso tote" }));
  expect(view.getAllByText("6 productos")).toHaveLength(2);
});

test("returning to the app updates the units of the open sizes sheet", async () => {
  const view = renderScreen();
  const card = await view.findByRole("button", { name: /^Polo oversize,/ });
  act(() => view.getByTestId("sale-catalog").props.onViewableItemsChanged({ viewableItems: [{ item: poloProduct }], changed: [] }));
  fireEvent.press(card);
  mockStock.mockResolvedValue(ok([{ variantId: poloBlackM.variantId, available: 0 }]));
  await returnToApp();
  const combination = view.getByRole("button", { name: "Negro · M: Agotado" });
  expect(combination).toBeDisabled();
  fireEvent.press(combination);
  expect(view.getByText("0 productos")).toBeOnTheScreen();
});

test("the sizes sheet closes when its product leaves the catalog and does not open again by itself", async () => {
  setPlaces([gamarra, surco]);
  mockPermissions = ["orders.sell", "branches.manage"];
  const view = renderScreen();
  fireEvent.press(await view.findByRole("button", { name: /^Polo oversize,/ }));
  mockCatalog.mockResolvedValue(catalogPart([bagProduct]));
  fireEvent.press(view.getByRole("button", { name: "Cambiar" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Surco" })); });
  expect(view.queryByRole("button", { name: "Negro · M: 4 en stock" })).toBeNull();
  mockCatalog.mockResolvedValue(catalogPart([bagProduct, poloProduct]));
  await act(async () => { view.getByTestId("sale-catalog").props.refreshControl.props.onRefresh(); });
  expect(view.getByRole("button", { name: /^Polo oversize,/ })).toBeOnTheScreen();
  expect(view.queryByRole("button", { name: "Negro · M: 4 en stock" })).toBeNull();
});

test("another search or category starts the list at the top", async () => {
  const scroll = jest.spyOn(FlatList.prototype, "scrollToOffset");
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  scroll.mockClear();
  await act(async () => { fireEvent.press(view.getByRole("radio", { name: "Ropa" })); });
  expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: false });
  scroll.mockClear();
  jest.useFakeTimers();
  fireEvent.changeText(view.getByLabelText("Busca por nombre o código"), "polo");
  await act(async () => { jest.advanceTimersByTime(250); });
  expect(scroll).toHaveBeenCalledWith({ offset: 0, animated: false });
  jest.useRealTimers();
  scroll.mockRestore();
});

test("typing does not draw the cards again", async () => {
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  const drawn = jest.spyOn(saleLines, "priceRange");
  jest.useFakeTimers();
  fireEvent.changeText(view.getByLabelText("Busca por nombre o código"), "b");
  fireEvent.changeText(view.getByLabelText("Busca por nombre o código"), "bo");
  expect(drawn).not.toHaveBeenCalled();
  jest.useRealTimers();
  drawn.mockRestore();
});

test("methods that answer late do not replace the ones read on returning", async () => {
  let answerFirst: (value: unknown) => void = () => {};
  mockMethods.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; }));
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  await returnToApp();
  await act(async () => answerFirst(ok([])));
  expect(view.queryByText("Agrega tus medios de cobro para vender en tienda.")).toBeNull();
});

test("a next part given up by a pull that fails can be asked again", async () => {
  mockCatalog.mockResolvedValueOnce(catalogPart([bagProduct], mockId(70))).mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValueOnce(err({ code: "UNAVAILABLE", message: "No network" })).mockResolvedValue(catalogPart([poloProduct]));
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  const list = () => view.getByTestId("sale-catalog").props;
  await act(async () => { list().onEndReached(); });
  await act(async () => { list().refreshControl.props.onRefresh(); });
  await act(async () => { list().onEndReached(); });
  expect(view.getByRole("button", { name: /^Polo oversize,/ })).toBeOnTheScreen();
});

test("no further part is asked while the list is being read again", async () => {
  mockCatalog.mockResolvedValueOnce(catalogPart([bagProduct], mockId(70))).mockReturnValueOnce(new Promise(() => {}));
  const view = renderScreen();
  await view.findByRole("button", { name: /^Bolso tote,/ });
  const list = () => view.getByTestId("sale-catalog").props;
  await act(async () => { list().refreshControl.props.onRefresh(); });
  await act(async () => { list().onEndReached(); });
  expect(mockCatalog).toHaveBeenCalledTimes(2);
});
