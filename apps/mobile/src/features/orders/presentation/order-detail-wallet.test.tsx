import { configure, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { MenuView as mockMenuView } from "@mobile/features/orders/testing/menu-mock";
import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import { fixtureId } from "@mobile/features/orders/testing/order-review-fixtures";
import { cashMethod, loadedChoices, paymentNames, resetPaymentChoices, transferMethod, walletMethod } from "@mobile/features/orders/testing/payment-methods-fixtures";

configure({ asyncUtilTimeout: 8000 });
jest.setTimeout(30000);

const mockOrderId = "00000000-0000-4000-8000-000000000003";
const mockListCandidates = jest.fn();
const mockPick = jest.fn();
const mockRegister = jest.fn();
const mockReject = jest.fn();
const mockLoadOrder = jest.fn();
const mockClear = jest.fn();
jest.mock("@mobile/features/tickets/composition", () => ({ tickets: { prepare: jest.fn(), print: jest.fn(), share: jest.fn() } }));
jest.mock("@expo/ui/community/menu", () => ({ get MenuView() { return mockMenuView; } }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000001000" }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useNavigation: () => ({ dispatch: jest.fn() }),
  useLocalSearchParams: () => ({ id: mockOrderId }),
  useFocusEffect: (callback: () => void) => { jest.requireActual("react").useEffect(callback, [callback]); } }));
jest.mock("@mobile/features/orders/presentation/use-payment-methods", () => jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").usePaymentMethodsMock());
jest.mock("@mobile/features/orders/tax-document-composition", () => ({ orderTaxDocuments: { read: async () => ({ success: false }), markHandedOver: jest.fn() } }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: {
  get loadOrderDetail() { return jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").detailOf(this); },
  loadOrderAggregate: (...args: unknown[]) => mockLoadOrder(...args),
  loadOrderReview: async () => ({ success: true, data: jest.requireActual("@mobile/features/orders/testing/order-review-fixtures").emptyReview() }),
  listWalletCandidates: (...args: unknown[]) => mockListCandidates(...args),
  confirmWithWalletPayment: (...args: unknown[]) => mockPick(...args),
  registerPayment: (...args: unknown[]) => mockRegister(...args),
  rejectPayment: (...args: unknown[]) => mockReject(...args),
  receiptUrl: async () => ({ success: true, data: "https://images.example/receipt.jpg" }),
  clearPendingOrderConfirmation: async () => ({ success: true, data: undefined }),
} }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, user: { id: "seller" }, company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" },
} }) }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNotices: () => ({ watchArrivals: () => jest.fn() }) }));
jest.mock("@mobile/features/orders/presentation/dispatch-print-provider", () => ({ useDispatchPrint: () => ({ open: jest.fn(), active: false, show: jest.fn() }) }));
jest.mock("@mobile/features/orders/presentation/order-result", () => ({ useOrderResult: () => ({ notice: null, clear: mockClear }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const reportId = fixtureId(99);
const reportedPayment = { id: reportId, orderId: mockOrderId, status: "reported" as const, currency: "PEN" as const, amount: null, method: null,
  data: { receiptImageId: fixtureId(98), reportedAt: "2026-12-07T15:43:00.000Z", amountMismatch: null } };
const baseOrder: OrderAggregateResponse = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1003, id: mockOrderId, companyId: fixtureId(1), sellerId: "seller",
  buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, createdAt: "2026-12-07T15:30:00.000Z", deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null,
  cancelledAt: null, stockDeductedAt: null, status: "active", paymentStatus: "pending", paidAmount: pen(0), balanceDue: pen(25), overpaidAmount: pen(0), cancelled: false, delivery: null,
  deliveryStatus: "pending", stockDeducted: false, stockDue: null, itemsTotal: pen(25), deliveryCost: pen(0), deliveryCharge: pen(0), extraFeeCharge: pen(0), total: pen(25), payments: [reportedPayment],
  items: [{ id: fixtureId(5), variantId: fixtureId(105), productName: "Polera gris", variantAttributes: { Talla: "M" }, sku: null, quantity: 1, unitPrice: pen(25), subtotal: pen(25), mentionedPrice: null }] };
const paidOrder = (walletPayment: { id: string; code: string | null; occurredAt: string }, by: { kind: "system" } | { kind: "seller"; userId: string }): OrderAggregateResponse => ({ ...baseOrder,
  status: "completed", paymentStatus: "paid", paidAmount: pen(25), balanceDue: pen(0),
  payments: [{ id: reportId, orderId: mockOrderId, status: "confirmed", amount: pen(25), method: "digital_wallet", walletProvider: "yape",
    data: { confirmedAt: "2026-12-07T15:43:05.000Z", confirmedBy: by, walletPayment, evidence: { kind: "buyer_report", report: reportedPayment.data } } }] });
const lucia = { id: fixtureId(7), provider: "yape" as const, amount: pen(25), senderName: "Lucía Quispe", code: "482", occurredAt: "2026-12-07T15:42:00.000Z" };
const carlos = { id: fixtureId(8), provider: "plin" as const, amount: pen(25), senderName: "Carlos Rojas", code: null, occurredAt: "2026-12-07T15:40:00.000Z" };
let mockOrder: OrderAggregateResponse;

beforeEach(() => {
  resetPaymentChoices(); paymentNames.current = null;
  mockOrder = baseOrder;
  for (const mock of [mockListCandidates, mockPick, mockRegister, mockReject, mockLoadOrder]) mock.mockReset();
  mockLoadOrder.mockImplementation(async () => ({ success: true, data: mockOrder }));
  mockListCandidates.mockResolvedValue({ success: true, data: [lucia, carlos] });
});

async function openReview(screen: ReturnType<typeof render>) {
  fireEvent.press(await screen.findByRole("button", { name: "Revisar pago" }));
}
const pickButton = (screen: ReturnType<typeof render>, name: RegExp) => screen.getByRole("button", { name });

test("shows Confirmado automáticamente with the code on an automatic confirmation", async () => {
  const now = new Date().toISOString();
  mockOrder = paidOrder({ id: lucia.id, code: "482", occurredAt: now }, { kind: "system" });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText(/Confirmado automáticamente · Cód\. 482/)).toBeTruthy();
  expect(screen.getByText(/hoy \d{2}:\d{2}/)).toBeTruthy();
  expect(screen.getByLabelText(/Confirmado automáticamente, código 482/)).toBeTruthy();
  expect(screen.queryByText(/Pago por revisar/)).toBeNull();
});

test("shows Confirmado automáticamente without a code for a Plin payment and the day for an older one", async () => {
  mockOrder = paidOrder({ id: carlos.id, code: null, occurredAt: "2026-12-01T15:40:00.000Z" }, { kind: "system" });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText(/Confirmado automáticamente/)).toBeTruthy();
  expect(screen.queryByText(/Cód\./)).toBeNull();
  expect(screen.queryByText(/hoy/)).toBeNull();
  expect(screen.getByText(/1 dic.*10:40/)).toBeTruthy();
});

test("keeps the row of a payment confirmed with Es este pago with its code and no automatic label", async () => {
  mockOrder = paidOrder({ id: lucia.id, code: "482", occurredAt: lucia.occurredAt }, { kind: "seller", userId: "seller" });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText(/Cód\. 482/)).toBeTruthy();
  expect(screen.queryByText(/Confirmado automáticamente/)).toBeNull();
});

test("lists the candidates of a pending report with distinct accessible names", async () => {
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText("Pagos recibidos por S/ 25.00")).toBeTruthy();
  expect(mockListCandidates).toHaveBeenCalledWith(mockOrderId, reportId);
  expect(screen.getByText("Yape · Lucía Quispe · Cód. 482 · 10:42")).toBeTruthy();
  expect(screen.getByText("Plin · Carlos Rojas · 10:40")).toBeTruthy();
  expect(screen.getByLabelText("Yape, de Lucía Quispe, código 482, recibido a las 10:42")).toBeTruthy();
  const buttons = screen.getAllByRole("button", { name: /^Es este pago/ });
  expect(buttons.map(button => button.props.accessibilityLabel)).toEqual([
    "Es este pago: Yape de Lucía Quispe, 10:42", "Es este pago: Plin de Carlos Rojas, 10:40"]);
});

test("shows no block at all without candidates and keeps Confirmar pago and Rechazar", async () => {
  mockListCandidates.mockResolvedValue({ success: true, data: [] });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await waitFor(() => expect(mockListCandidates).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText("Buscando pagos recibidos…")).toBeNull());
  expect(screen.queryByText(/Pagos recibidos por/)).toBeNull();
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
});

test("keeps Confirmar pago and Rechazar enabled while candidates load or fail and retries the load", async () => {
  let release: (value: unknown) => void = () => undefined;
  mockListCandidates.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText("Buscando pagos recibidos…")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Rechazar" })).toBeEnabled();
  release({ success: false, error: { code: "NETWORK_ERROR", message: "Offline" } });
  expect(await screen.findByText("No se pudieron cargar los pagos recibidos.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Rechazar" })).toBeEnabled();
  fireEvent.press(within(screen.getByTestId("wallet-candidates")).getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Pagos recibidos por S/ 25.00")).toBeTruthy();
});

test("confirms with Es este pago and shows Pago confirmado. El pedido está pagado.", async () => {
  const confirmed = paidOrder({ id: lucia.id, code: "482", occurredAt: lucia.occurredAt }, { kind: "seller", userId: "seller" });
  mockPick.mockResolvedValue({ kind: "confirmed", order: confirmed });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  fireEvent.press(await screen.findByRole("button", { name: "Es este pago: Yape de Lucía Quispe, 10:42" }));
  await waitFor(() => expect(mockPick).toHaveBeenCalledWith(mockOrderId, reportId, lucia.id));
  expect(await screen.findByText("Pago confirmado. El pedido está pagado.")).toBeTruthy();
  expect(screen.queryByText("Pagos recibidos por S/ 25.00")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirmar pago" })).toBeNull();
});

test("says the order waits for stock when the picked payment leaves it short", async () => {
  const confirmed = { ...paidOrder({ id: lucia.id, code: "482", occurredAt: lucia.occurredAt }, { kind: "seller", userId: "seller" }),
    stockDue: { kind: "waiting" as const, shortItems: [{ variantId: fixtureId(105), available: 0 }] } };
  mockPick.mockResolvedValue({ kind: "confirmed", order: confirmed });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  fireEvent.press(await screen.findByRole("button", { name: /^Es este pago: Yape/ }));
  expect(await screen.findByText("Pago registrado. El pedido queda esperando stock.")).toBeTruthy();
});

test("shows Este pago ya no está disponible and reloads the candidates", async () => {
  mockPick.mockResolvedValue({ kind: "unavailable" });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("Pagos recibidos por S/ 25.00");
  mockListCandidates.mockResolvedValue({ success: true, data: [carlos] });
  fireEvent.press(pickButton(screen, /Es este pago: Yape/));
  expect(await screen.findByText("Este pago ya no está disponible: se usó en otro pedido o pasó más de 1 hora.")).toBeTruthy();
  await waitFor(() => expect(mockListCandidates).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText("Yape · Lucía Quispe · Cód. 482 · 10:42")).toBeNull());
  expect(screen.getByText("Plin · Carlos Rojas · 10:40")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
});

test("shows the not sent text and leaves the candidates as they were", async () => {
  mockPick.mockResolvedValue({ kind: "not_sent" });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  fireEvent.press(await screen.findByRole("button", { name: /^Es este pago: Yape/ }));
  expect(await screen.findByText("No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.")).toBeTruthy();
  expect(mockListCandidates).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Yape · Lucía Quispe · Cód. 482 · 10:42")).toBeTruthy();
});

test("shows Este pago ya fue revisado. when the report was decided automatically", async () => {
  mockPick.mockResolvedValue({ kind: "already_reviewed" });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  mockOrder = paidOrder({ id: lucia.id, code: "482", occurredAt: lucia.occurredAt }, { kind: "system" });
  fireEvent.press(await screen.findByRole("button", { name: /^Es este pago: Yape/ }));
  expect(await screen.findByText("Este pago ya fue revisado.")).toBeTruthy();
  await waitFor(() => expect(screen.getByText(/Confirmado automáticamente · Cód\. 482/)).toBeTruthy());
});

test("disables the report actions while an Es este pago answer is unknown", async () => {
  mockPick.mockResolvedValue({ kind: "unknown" });
  const reload: { resolve: (value: unknown) => void } = { resolve: () => undefined };
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("Pagos recibidos por S/ 25.00");
  mockLoadOrder.mockReturnValueOnce(new Promise(resolve => { reload.resolve = resolve; }));
  fireEvent.press(pickButton(screen, /Es este pago: Yape/));
  expect(await screen.findByText("No sabemos si se confirmó. Actualizando el pedido…")).toBeTruthy();
  for (const name of [/^Es este pago: Yape/, /^Es este pago: Plin/, /^Confirmar pago$/, /^Rechazar$/]) expect(screen.getByRole("button", { name })).toBeDisabled();
  reload.resolve({ success: true, data: baseOrder });
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled());
  expect(screen.getByRole("button", { name: /^Es este pago: Yape/ })).toBeEnabled();
  expect(screen.queryByText("No sabemos si se confirmó. Actualizando el pedido…")).toBeNull();
});

test("shows the result the order now says after an unknown answer", async () => {
  mockPick.mockResolvedValue({ kind: "unknown" });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  fireEvent.press(await screen.findByRole("button", { name: /^Es este pago: Yape/ }));
  mockOrder = paidOrder({ id: lucia.id, code: "482", occurredAt: lucia.occurredAt }, { kind: "seller", userId: "seller" });
  await waitFor(() => expect(screen.getByText(/Cód\. 482/)).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Confirmar pago" })).toBeNull();
});

test("keeps the report actions disabled and shows the order load error when the reload after no answer fails", async () => {
  mockPick.mockResolvedValue({ kind: "unknown" });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  const button = await screen.findByRole("button", { name: /^Es este pago: Yape/ });
  mockLoadOrder.mockResolvedValue({ success: false, error: { code: "NETWORK_ERROR", message: "Offline" } });
  fireEvent.press(button);
  expect(await screen.findByText("No se pudo abrir la venta")).toBeTruthy();
  mockLoadOrder.mockImplementation(async () => ({ success: true, data: baseOrder }));
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled());
  expect(screen.queryByText("No sabemos si se confirmó. Actualizando el pedido…")).toBeNull();
});

const noticeOf = (amount: number, occurredAt: string, code: string | null = null) => ({ provider: "yape" as const, amount: pen(amount), code, occurredAt });
const withNotice = (notice: ReturnType<typeof noticeOf>, total = 25): OrderAggregateResponse => ({ ...baseOrder, total: pen(total), itemsTotal: pen(total), balanceDue: pen(total),
  payments: [{ ...reportedPayment, data: { ...reportedPayment.data, amountMismatch: notice } }] });
const amountField = (screen: ReturnType<typeof render>) => screen.getAllByLabelText(/Importe recibido/).map(node => node.props.value).find(value => typeof value === "string");

test("the review sheet shows the notice above the payment fields and keeps it on Rechazar", async () => {
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText("El nombre coincide, pero el monto no")).toBeTruthy();
  expect(screen.getByText(/^Recibiste S\/ 20\.00 por Yape · hoy \d{2}:\d{2}\. El pedido es de S\/ 25\.00\.$/)).toBeTruthy();
  const tree = JSON.stringify(screen.toJSON());
  expect(tree.indexOf("El nombre coincide")).toBeLessThan(tree.indexOf("Confirmar pago"));
  fireEvent.press(screen.getByRole("button", { name: "Rechazar" }));
  expect(await screen.findByText("El nombre coincide, pero el monto no")).toBeTruthy();
  expect(screen.getByText("¿Rechazar este comprobante?")).toBeTruthy();
});

test("prefills the amount with the received amount when below the balance", async () => {
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(amountField(screen)).toBe("20.00");
});

test("prefills the balance when the received amount is above it", async () => {
  mockOrder = withNotice(noticeOf(30, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(amountField(screen)).toBe("25.00");
});

test("hides the notice when the current total equals the received amount", async () => {
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()), 20);
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByRole("button", { name: "Confirmar pago" });
  expect(screen.queryByText("El nombre coincide, pero el monto no")).toBeNull();
  expect(amountField(screen)).toBe("20.00");
});

test("shows the notice with the order's current total after an edit", async () => {
  mockOrder = withNotice(noticeOf(20, new Date().toISOString(), "482"), 30);
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText(/Recibiste S\/ 20\.00 por Yape · hoy \d{2}:\d{2} · Cód\. 482\. El pedido es de S\/ 30\.00\./)).toBeTruthy();
});

test("shows the date instead of hoy on a later day", async () => {
  mockOrder = withNotice(noticeOf(20, "2026-12-01T15:42:00.000Z"));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText(/Recibiste S\/ 20\.00 por Yape · 1 dic.*10:42\. El pedido es de S\/ 25\.00\./)).toBeTruthy();
  expect(screen.queryByText(/hoy/)).toBeNull();
});

const selectedMethod = (screen: ReturnType<typeof render>, name: string) => screen.getByRole("radio", { name });

test("presets the notice provider's single wallet in the review sheet", async () => {
  const bcp = transferMethod(1, "BCP");
  const rosa = walletMethod(2, "Yape Rosa");
  resetPaymentChoices(loadedChoices([bcp, rosa, cashMethod(3)]));
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()));
  mockRegister.mockResolvedValue({ success: true, data: { order: mockOrder } });
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(selectedMethod(screen, "Yape Rosa")).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
  fireEvent.press(screen.getByRole("button", { name: "Confirmar pago" }));
  await waitFor(() => expect(mockRegister).toHaveBeenCalledWith(mockOrderId, expect.objectContaining({ source: "buyer_report", paymentMethodId: rosa.id, deductStockIfPartial: false })));
  expect(mockRegister.mock.calls[0][1]).not.toHaveProperty("method");
});

test("keeps Confirmar pago disabled with Elige el medio de pago when nothing is preset", async () => {
  resetPaymentChoices(loadedChoices([cashMethod(1), transferMethod(2, "BCP", false)]));
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeDisabled();
  expect(screen.getByText("Elige el medio de pago.")).toBeTruthy();
  fireEvent.press(selectedMethod(screen, "Efectivo"));
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
  expect(screen.queryByText("Elige el medio de pago.")).toBeNull();
});

test("disables Confirmar pago while the list loads and shows the load error with Reintentar", async () => {
  resetPaymentChoices({ kind: "loading" });
  mockOrder = withNotice(noticeOf(20, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeDisabled();
  expect(screen.getAllByLabelText(/Medio de pago/).length).toBeGreaterThan(0);
  screen.unmount();
  resetPaymentChoices({ kind: "unavailable" });
  const failed = render(<OrderDetailScreen />);
  await openReview(failed);
  expect(await failed.findByText("No se pudieron cargar tus medios de cobro.")).toBeTruthy();
  expect(failed.getByRole("button", { name: "Confirmar pago" })).toBeDisabled();
  expect(failed.queryByRole("radio", { name: "Yape" })).toBeNull();
  fireEvent.press(failed.getAllByRole("button", { name: "Reintentar" }).at(-1)!);
  const { paymentChoices } = jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures");
  expect(paymentChoices.retry).toHaveBeenCalledTimes(1);
});

const explanation = "Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.";
const afterAddition = (notice: ReturnType<typeof noticeOf> | null): OrderAggregateResponse => ({ ...baseOrder, total: pen(120), itemsTotal: pen(120), balanceDue: pen(120),
  payments: [{ ...reportedPayment, data: { ...reportedPayment.data, amountMismatch: notice, productsAddedAfterReport: true } }] });

test("the approval opens empty with its explanation after a chat addition", async () => {
  mockOrder = afterAddition(null);
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  expect(await screen.findByText(explanation)).toBeTruthy();
  expect(amountField(screen)).toBe("");
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeDisabled();
  expect(screen.queryByText("Escribe el importe del pago.")).toBeNull();
  fireEvent.changeText(screen.getAllByLabelText(/Importe recibido/).find((node) => typeof node.props.value === "string")!, "95");
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeEnabled();
});

test("the approval opens with the received amount even after a chat addition", async () => {
  mockOrder = afterAddition(noticeOf(95, new Date().toISOString()));
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByText("El nombre coincide, pero el monto no");
  expect(amountField(screen)).toBe("95.00");
  expect(screen.queryByText(explanation)).toBeNull();
});

test("the approval opens with the balance without additions", async () => {
  mockOrder = baseOrder;
  const screen = render(<OrderDetailScreen />);
  await openReview(screen);
  await screen.findByRole("button", { name: "Confirmar pago" });
  expect(amountField(screen)).toBe(baseOrder.balanceDue.amount.toFixed(2));
  expect(screen.queryByText(explanation)).toBeNull();
});
