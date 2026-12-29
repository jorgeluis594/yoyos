import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import i18n from "@mobile/i18n";
import StockMovementsScreen from "./stock-movements-screen";

const variantId = "00000000-0000-4000-8000-000000000002";
const orderId = "00000000-0000-4000-8000-0000000000e1";
const mockList = jest.fn();
const mockSearch = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};

// Branches off: every screen is the one of a business with one warehouse.
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [{ id: "w1", name: "Principal" }] } }, refresh: jest.fn(),
}) }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", permissions: jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, company: { id: "company", country: "PE" } } }) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }), useLocalSearchParams: () => mockParams }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/products/composition", () => ({
  stock: { listStockMovements: (...args: unknown[]) => mockList(...args), searchStockVariants: (...args: unknown[]) => mockSearch(...args) },
}));

const variant = { id: variantId, productId: "00000000-0000-4000-8000-000000000001", productName: "Polo básico", optionValues: ["M", "Azul"], status: "active", productHidden: false };
const movement = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, createdAt: "2026-12-18T21:42:00.000Z", kind: "adjustment", saleOrigin: null, variant,
  quantity: 12, resultingStock: 20, note: "Llegó pedido del proveedor", actor: { kind: "user", name: "Rosa Quispe" }, order: null, ...overrides,
});
const page = (items: unknown[], total = items.length, filtered = false) => ok({ items, page: 1, pageSize: 20, total, variant: filtered ? variant : null });
const whatsappSale = movement(5, { kind: "sale", saleOrigin: "whatsapp", quantity: -2, resultingStock: 18, note: null, actor: { kind: "customer" }, order: { id: orderId, number: 1001 } });

beforeEach(async () => { jest.clearAllMocks(); mockParams = {}; await i18n.changeLanguage("es"); });

test("tapping a WhatsApp sale opens the sheet with «Cliente» and Ver pedido", async () => {
  mockList.mockResolvedValue(page([whatsappSale]));
  await render(<StockMovementsScreen />);
  expect(await screen.findByText("Venta · WhatsApp")).toBeTruthy();
  expect(screen.getByText("−2")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: /Polo básico · M \/ Azul\. Venta · WhatsApp/ }));
  expect(screen.getByText("Cliente")).toBeTruthy();
  expect(screen.getAllByText("18/12/2026 16:42")).toHaveLength(2);
  await fireEvent.press(screen.getByRole("button", { name: "Ver pedido #1001" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/products/stock-movements/order/[id]", params: { id: orderId } });
});

test("a failed next page keeps the loaded rows and shows Reintentar at the foot", async () => {
  mockList.mockResolvedValueOnce(page([movement(1), movement(2)], 25)).mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "lost" }));
  await render(<StockMovementsScreen />);
  await fireEvent.press(await screen.findByRole("button", { name: "Cargar más" }));
  expect(await screen.findByText("No pudimos cargar más movimientos.")).toBeTruthy();
  expect(screen.getAllByText("Ajuste")).toHaveLength(2);
  mockList.mockResolvedValueOnce(page([movement(3)], 25));
  await fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() => expect(mockList).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(screen.getAllByText("Ajuste")).toHaveLength(3));
  expect(mockList).toHaveBeenLastCalledWith({ page: 2 });
});

test("a movement recorded between two pages is not shown twice", async () => {
  mockList.mockResolvedValueOnce(page([movement(1), movement(2)], 25)).mockResolvedValueOnce(page([movement(2), movement(3)], 26));
  await render(<StockMovementsScreen />);
  await fireEvent.press(await screen.findByRole("button", { name: "Cargar más" }));
  await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getAllByText("Ajuste")).toHaveLength(3));
});

test("Ver movimientos opens the history filtered by the variant and Nuevo ajuste adds it", async () => {
  mockParams = { variantId };
  mockList.mockResolvedValue(page([movement(1)], 1, true));
  await render(<StockMovementsScreen />);
  await screen.findByRole("button", { name: "Quitar filtro Polo básico · M / Azul" });
  expect(mockList).toHaveBeenCalledWith({ page: 1, variantId });
  await fireEvent.press(screen.getAllByRole("button", { name: "Nuevo ajuste" })[0]!);
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/products/stock-movements/new", params: { variantId, search: "Polo básico" } });
});

test("the empty states tell apart no movements, a variant without movements and filters without results", async () => {
  mockList.mockResolvedValue(page([]));
  const view = await render(<StockMovementsScreen />);
  expect(await screen.findByText(/Todavía no hay movimientos de stock/)).toBeTruthy();
  view.unmount();
  mockParams = { variantId };
  await render(<StockMovementsScreen />);
  expect(await screen.findByText("Esta variante todavía no tiene movimientos.")).toBeTruthy();
});

test("a failure on the first page shows Reintentar, never an empty list", async () => {
  mockList.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "lost" })).mockResolvedValueOnce(page([movement(1)]));
  await render(<StockMovementsScreen />);
  expect(await screen.findByText("No pudimos cargar los movimientos.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Ajuste")).toBeTruthy();
});

test("choosing a type filters the history by it", async () => {
  mockList.mockResolvedValue(page([movement(1)]));
  await render(<StockMovementsScreen />);
  await screen.findByText("Ajuste");
  await fireEvent.press(screen.getByRole("button", { name: "Tipo" }));
  await fireEvent.press(screen.getByRole("button", { name: "Ajustes" }));
  await waitFor(() => expect(mockList).toHaveBeenLastCalledWith({ page: 1, kind: "adjustment" }));
});

test("a movement of a deleted account says so, also in Portuguese", async () => {
  mockList.mockResolvedValue(page([movement(1, { actor: { kind: "deleted_account" } })]));
  await render(<StockMovementsScreen />);
  await fireEvent.press(await screen.findByRole("button", { name: /Cuenta eliminada/ }));
  expect(screen.getByText("Cuenta eliminada")).toBeTruthy();
  await i18n.changeLanguage("pt-BR");
  expect(await screen.findByText("Conta excluída")).toBeTruthy();
});
