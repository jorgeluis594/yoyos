import { StyleSheet } from "react-native";
import { cleanup, render as renderOnce } from "@testing-library/react-native";
import { OrderMark } from "@mobile/features/whatsapp/presentation/order-mark";
import { OrderStrip } from "@mobile/features/whatsapp/presentation/order-strip";
import { Colors } from "@mobile/constants/theme";
import i18n from "@mobile/i18n";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = (overrides = {}) => ({ id: "o1", number: 1048, total: money(124), paymentStatus: "pending" as const, balanceDue: money(124), ...overrides });
let mounted: { unmount: () => void } | null = null;
/** One screen at a time: the previous one is unmounted first. */
const render = (element: Parameters<typeof renderOnce>[0]) => { mounted?.unmount(); mounted = renderOnce(element); return mounted as ReturnType<typeof renderOnce>; };
const colorOf = (node: Parameters<typeof StyleSheet.flatten>[0]) => StyleSheet.flatten(node).color;

beforeEach(async () => { await i18n.changeLanguage("es"); });
afterEach(() => { mounted = null; cleanup(); });

describe("order strip", () => {
  test("the status of an unpaid or partly paid order keeps the muted text colour and a paid one is green", () => {
    const pending = render(<OrderStrip order={order()} onPress={jest.fn()} />);
    expect(colorOf(pending.getByText("Pago pendiente").props.style)).toBe(Colors.light.textSecondary);
    const partial = render(<OrderStrip order={order({ balanceDue: money(60) })} onPress={jest.fn()} />);
    expect(colorOf(partial.getByText(/Pago parcial/).props.style)).toBe(Colors.light.textSecondary);
    const paid = render(<OrderStrip order={order({ paymentStatus: "paid", balanceDue: money(0) })} onPress={jest.fn()} />);
    expect(colorOf(paid.getByText("Pagado").props.style)).toBe(Colors.light.success);
  });

  test("a screen reader reads the number, status, total and the action", async () => {
    expect(render(<OrderStrip order={order()} onPress={jest.fn()} />).getByRole("button", { name: "Pedido 1048, Pago pendiente, total S/\u00a0124.00, abrir pedido" })).toBeTruthy();
    await i18n.changeLanguage("pt-BR");
    expect(render(<OrderStrip order={order()} onPress={jest.fn()} />).getByRole("button", { name: /^Pedido 1048, Pagamento pendente, total R\$|^Pedido 1048, Pagamento pendente, total S\// })).toBeTruthy();
  });
});

describe("order mark", () => {
  test("a screen reader reads each kind of mark with the order number and the action, in both languages", async () => {
    const created = { kind: "created" as const, orderId: "o1", number: 1048 };
    const changed = { kind: "changed" as const, orderId: "o1", number: 1048 };
    expect(render(<OrderMark mark={created} onPress={jest.fn()} />).getByRole("button", { name: "Creó el pedido 1048, abrir pedido" })).toBeTruthy();
    expect(render(<OrderMark mark={changed} onPress={jest.fn()} />).getByRole("button", { name: "Cambió el pedido 1048, abrir pedido" })).toBeTruthy();
    await i18n.changeLanguage("pt-BR");
    expect(render(<OrderMark mark={created} onPress={jest.fn()} />).getByRole("button", { name: "Criou o pedido 1048, abrir pedido" })).toBeTruthy();
    expect(render(<OrderMark mark={changed} onPress={jest.fn()} />).getByRole("button", { name: "Alterou o pedido 1048, abrir pedido" })).toBeTruthy();
  });
});
