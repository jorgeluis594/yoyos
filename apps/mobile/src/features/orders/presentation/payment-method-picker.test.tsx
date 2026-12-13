import "@mobile/i18n";
import { StyleSheet } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { selectionOfMethod } from "@mobile/features/orders/domain/payment-selection";
import { PaymentMethodPicker } from "@mobile/features/orders/presentation/payment-method-picker";
import type { PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";
import { transferMethod, walletMethod } from "@mobile/features/orders/testing/payment-methods-fixtures";

jest.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ actions, onPressAction, children }: { actions: { id: string; title: string }[]; onPressAction: (event: { nativeEvent: { event: string } }) => void; children: import("react").ReactNode }) => {
    const mockReact = jest.requireActual("react");
    const mockRN = jest.requireActual("react-native");
    return mockReact.createElement(mockReact.Fragment, null, children, ...actions.map(action => mockReact.createElement(
      mockRN.Pressable, { key: action.id, accessibilityRole: "menuitem", accessibilityLabel: action.title, onPress: () => onPressAction({ nativeEvent: { event: action.id } }) })));
  },
}));

const loaded = (count: number): PaymentChoiceState => ({ kind: "loaded", source: "server",
  methods: Array.from({ length: count }, (_, n) => n % 2 === 0 ? walletMethod(n + 1, `Yape ${n + 1}`) : transferMethod(n + 1, `BCP ${n + 1}`)) });

test("uses chips up to four methods and the option selector above four", () => {
  const change = jest.fn();
  const four = render(<PaymentMethodPicker state={loaded(4)} value={null} onChange={change} onRetry={jest.fn()} />);
  expect(four.getAllByRole("radio").map(chip => chip.props.accessibilityLabel)).toEqual(["Yape 1", "BCP 2", "Yape 3", "BCP 4"]);
  expect(four.queryByRole("menuitem")).toBeNull();
  fireEvent.press(four.getByRole("radio", { name: "BCP 2" }));
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ paymentMethodId: expect.any(String), methodName: "BCP 2" }));
  four.unmount();
  const six = render(<PaymentMethodPicker state={loaded(6)} value={null} onChange={change} onRetry={jest.fn()} />);
  expect(six.queryByRole("radio")).toBeNull();
  // Every method in the list's order, and no empty choice.
  expect(six.getAllByRole("menuitem").map(item => item.props.accessibilityLabel)).toEqual(["Yape 1", "BCP 2", "Yape 3", "BCP 4", "Yape 5", "BCP 6"]);
});

test("draws every chip with a border, the icon beside the label on one row and the minimum touch target", () => {
  const picked = loaded(4);
  const view = render(<PaymentMethodPicker state={picked} value={selectionOfMethodFor(picked, 0)} onChange={jest.fn()} onRetry={jest.fn()} />);
  for (const chip of view.getAllByRole("radio")) {
    const style = StyleSheet.flatten(chip.props.style);
    expect(style).toEqual(expect.objectContaining({ borderWidth: 1, flexDirection: "row", alignItems: "center", minHeight: 48 }));
  }
  const [selected, other] = view.getAllByRole("radio").map(chip => StyleSheet.flatten(chip.props.style));
  expect(selected.backgroundColor).not.toBe("transparent");
  expect(other.backgroundColor).toBe("transparent");
});

test("offers the country catalog with the configuration hint only when the list is known empty, and nothing when it is unknown", () => {
  const empty = render(<PaymentMethodPicker state={{ kind: "loaded", methods: [], source: "server" }} value={null} onChange={jest.fn()} onRetry={jest.fn()} />);
  expect(empty.getAllByRole("radio").map(chip => chip.props.accessibilityLabel)).toEqual(["Yape", "Plin", "Transferencia bancaria"]);
  expect(empty.getByText("Configura tus medios de cobro en la web, en Configuración → Medios de cobro.")).toBeTruthy();
  empty.unmount();
  const retry = jest.fn();
  const unavailable = render(<PaymentMethodPicker state={{ kind: "unavailable" }} value={null} onChange={jest.fn()} onRetry={retry} />);
  expect(unavailable.getByText("No se pudieron cargar tus medios de cobro.")).toBeTruthy();
  expect(unavailable.queryByRole("radio")).toBeNull();
  expect(unavailable.queryByText(/Configura tus medios/)).toBeNull();
  fireEvent.press(unavailable.getByRole("button", { name: "Reintentar" }));
  expect(retry).toHaveBeenCalledTimes(1);
  unavailable.unmount();
  const loading = render(<PaymentMethodPicker state={{ kind: "loading" }} value={null} onChange={jest.fn()} onRetry={jest.fn()} />);
  expect(loading.getByText("Cargando medios de cobro…")).toBeTruthy();
  expect(loading.queryByRole("radio")).toBeNull();
});

function selectionOfMethodFor(state: PaymentChoiceState, index: number) {
  if (state.kind !== "loaded") throw new Error("loaded state expected");
  return selectionOfMethod(state.methods[index]);
}
