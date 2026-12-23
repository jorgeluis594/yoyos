import { fireEvent, render } from "@testing-library/react-native";
import { DiscountSheet } from "@mobile/features/orders/presentation/discount-sheet";
import { sellerCapOf } from "@shared/discount-cap";
import "@mobile/i18n";

jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const format = ({ amount }: { amount: number }) => `S/ ${amount.toFixed(2)}`;

test("the sheet shows what it takes off and what remains", () => {
  const onApply = jest.fn();
  const screen = render(<DiscountSheet target={{ kind: "order", products: pen(80) }} current={null} format={format}
    onApply={onApply} onRemove={jest.fn()} onClose={jest.fn()} />);
  expect(screen.queryByText(/Rebaja/)).toBeNull();
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "10");
  expect(screen.getByText("Rebaja S/ 8.00. Quedan S/ 72.00.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  expect(onApply).toHaveBeenCalledWith({ value: { kind: "percent", percent: 10 }, reason: null });
});

const line = (key: string, price: number, percent: number | null) => ({ key, regularUnitPrice: pen(price), quantity: 1, promotions: [],
  manual: percent === null ? null : { kind: "percent" as const, percent } });

test("a cap already used up shows what the others take and refuses a new value", () => {
  const onApply = jest.fn();
  const cap = sellerCapOf({ percent: 10, target: null, saved: null, order: null, lines: [line("a", 100, 10)] });
  const screen = render(<DiscountSheet target={{ kind: "order", products: pen(90) }} current={null} cap={cap} format={format}
    onApply={onApply} onRemove={jest.fn()} onClose={jest.fn()} />);
  expect(screen.getByText("Tu máximo para este pedido: S/ 10.00 en total. Ya hay S/ 10.00 en otros descuentos.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "5");
  expect(screen.getByText("Supera tu máximo. Tu máximo para este pedido: S/ 10.00 en total. Ya hay S/ 10.00 en otros descuentos.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  expect(onApply).not.toHaveBeenCalled();
});

test("without a cap the stored discount is lowered and not raised", () => {
  const onApply = jest.fn();
  const current = { value: { kind: "percent" as const, percent: 30 }, reason: null };
  const cap = sellerCapOf({ percent: null, target: null, saved: current.value, order: current.value, lines: [line("a", 100, null)] });
  const screen = render(<DiscountSheet target={{ kind: "order", products: pen(100) }} current={current} cap={cap} format={format}
    onApply={onApply} onRemove={jest.fn()} onClose={jest.fn()} />);
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "31");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByText("Solo puedes bajar o quitar este descuento.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Porcentaje de descuento/), "20");
  fireEvent.press(screen.getByRole("button", { name: "Aplicar descuento" }));
  expect(onApply).toHaveBeenCalled();
});
