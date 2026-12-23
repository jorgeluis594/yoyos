import { fireEvent, render } from "@testing-library/react-native";
import { DiscountSheet } from "@mobile/features/orders/presentation/discount-sheet";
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
