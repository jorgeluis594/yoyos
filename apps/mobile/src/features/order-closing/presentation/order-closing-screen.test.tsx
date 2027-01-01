import { act, fireEvent, render } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { orderClosing } from "@mobile/features/order-closing/composition";
import OrderClosingScreen from "@mobile/features/order-closing/presentation/order-closing-screen";
import { rereadPauseMs } from "@mobile/features/order-closing/presentation/use-order-closing";
import "@mobile/i18n";

const mockToast = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
const mockPreventRemove = jest.fn();
jest.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ actions, onPressAction, children }: { actions: { id: string; title: string }[]; onPressAction: (event: { nativeEvent: { event: string } }) => void; children: import("react").ReactNode }) => {
    const react = jest.requireActual("react");
    const native = jest.requireActual("react-native");
    return react.createElement(react.Fragment, null, children, ...actions.map((action) => react.createElement(native.Pressable,
      { key: action.id, accessibilityRole: "menuitem", accessibilityLabel: action.title, onPress: () => onPressAction({ nativeEvent: { event: action.id } }) })));
  },
}));
jest.mock("expo-router", () => ({
  useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (effect: () => void) => { jest.requireActual("react").useEffect(effect, [effect]); },
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (dirty: boolean) => mockPreventRemove(dirty) }));
jest.mock("@mobile/features/order-closing/composition", () => ({ orderClosing: { get: jest.fn(), change: jest.fn() } }));
jest.mock("@mobile/features/users/ui-composition", () => ({ useAccess: () => ({ refresh: mockRefresh }) }));
jest.mock("@mobile/components/ui/toast", () => ({ useToast: () => mockToast }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
const get = jest.mocked(orderClosing.get);
const change = jest.mocked(orderClosing.change);
const stored = (closing: "confirmation_or_payment" | "dispatch") => ({ version: 1 as const, closing });
// The first render compiles the screen, which a loaded machine does slowly.
jest.setTimeout(20_000);
const find = { timeout: 5000 };

test("the closing screen on mobile loads, saves, fails and verifies", async () => {
  get.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" })).mockResolvedValueOnce(ok(stored("confirmation_or_payment")));
  change.mockResolvedValueOnce({ success: false, error: "not_sent" }).mockResolvedValueOnce({ success: false, error: "no_response" });
  const screen = render(<OrderClosingScreen />);
  expect(await screen.findByText("No se pudo cargar.", {}, find)).toBeTruthy();
  expect(screen.queryByTestId("order-closing-options")).toBeNull();
  fireEvent.press(screen.getByText("Reintentar"));
  await screen.findByTestId("order-closing-options", {}, find);
  const selector = () => screen.getByTestId("order-closing-options").props.accessibilityLabel;
  expect(selector()).toBe("¿Cuándo se cierra un pedido?: Al confirmar o pagar");
  expect(screen.getByText("Cada compra va por separado. Si tu cliente quiere algo más después de confirmar o pagar, se crea otro pedido.")).toBeTruthy();
  const save = () => act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  await save();
  expect(change).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("menuitem", { name: "Al despachar" }));
  expect(screen.getByText(/márcalo como enviado/)).toBeTruthy();
  expect(mockPreventRemove).toHaveBeenLastCalledWith(true);
  await save();
  expect(screen.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(selector()).toBe("¿Cuándo se cierra un pedido?: Al despachar");

  jest.useFakeTimers();
  get.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" })).mockResolvedValueOnce(ok(stored("dispatch")));
  await save();
  expect(screen.getByText("No sabemos si se guardó. Verificando…")).toBeTruthy();
  expect(screen.getByTestId("order-closing-options").props.accessibilityState).toEqual({ disabled: true });
  await act(async () => { jest.advanceTimersByTime(rereadPauseMs); });
  expect(screen.queryByText("No sabemos si se guardó. Verificando…")).toBeNull();
  expect(mockToast).toHaveBeenCalledWith({ message: "Cierre de pedidos guardado.", tone: "success" });
  expect(mockPreventRemove).toHaveBeenLastCalledWith(false);
  jest.useRealTimers();
});
