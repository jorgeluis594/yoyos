import { AccessibilityInfo, Alert, Linking, Platform, ScrollView, Share, StyleSheet } from "react-native";
import { sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import * as Clipboard from "expo-clipboard";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { cashMethod, loadedChoices, paymentNames, resetPaymentChoices, walletMethod } from "@mobile/features/orders/testing/payment-methods-fixtures";
import { MenuView as mockMenuView } from "@mobile/features/orders/testing/menu-mock";
import OrderDetailScreen from "@mobile/features/orders/presentation/order-detail-screen";
import i18n from "@mobile/i18n";

// A cold run (empty transform cache) loads the screen's modules lazily during the first renders, which outlasts the 1 s wait and 5 s test defaults.
configure({ asyncUtilTimeout: 8000 });
jest.setTimeout(30000);

const mockId = "00000000-0000-4000-8000-000000000003";
let mockNotice: { id: string; shownTotal: { amount: number; currency: string } } | null = null;
let mockCountry = "PE";
const mockClear = jest.fn();
const mockPush = jest.fn();
const mockDispatch = jest.fn();
const mockUsePreventRemove = jest.fn();
let mockFocus: () => void;
let mockLoadFailed = false;
let mockLoads = 0;
/** The order of the link, when it is not `mockId`. */
let mockOpenId: string | null = null;
let mockNoticeAt: string | null = null;
let mockArrival: (destination: unknown) => void = () => undefined;
const mockStopArrivals = jest.fn();
const mockLoadCustomer = jest.fn();
const mockRegisterPayment = jest.fn();
const mockVoidPayment = jest.fn();
const mockRejectPayment = jest.fn();
const mockEnableCheckout = jest.fn();
const mockShip = jest.fn();
const mockDeliver = jest.fn();
const mockCancel = jest.fn();
const mockUpdateShipping = jest.fn();
const mockEditItems = jest.fn();
const mockFindPrices = jest.fn();
const mockCheckCancellation = jest.fn();
let mockUserId = "seller";
const mockPrint = { open: jest.fn(), active: false, show: jest.fn() };
jest.mock("@mobile/features/tickets/composition", () => ({ tickets: { prepare: jest.fn(), print: jest.fn(), share: jest.fn() } }));
jest.mock("@expo/ui/community/menu", () => ({ get MenuView() { return mockMenuView; } }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
const initialOrder: OrderAggregateResponse = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, number: 1001, id: mockId, companyId: "00000000-0000-4000-8000-000000000001", sellerId: "seller",
  buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, createdAt: "2026-09-29T11:00:00.000Z", deliveredAt: "2026-09-29T12:00:00.000Z", deliveredBy: null, shippedByVoucher: null, completedAt: "2026-09-29T12:00:00.000Z", cancelledAt: null, stockDeductedAt: null,
  status: "completed", paymentStatus: "paid", paidAmount: { amount: 12, currency: "PEN" },
  balanceDue: { amount: 0, currency: "PEN" }, overpaidAmount: { amount: 0, currency: "PEN" }, cancelled: false,
  delivery: null, deliveryStatus: "delivered", stockDeducted: true, stockDue: null, itemsTotal: { amount: 12, currency: "PEN" },
  deliveryCost: { amount: 0, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, extraFeeCharge: { amount: 0, currency: "PEN" }, total: { amount: 12, currency: "PEN" },
  payments: [{ id: "00000000-0000-4000-8000-000000000006", orderId: mockId, amount: { amount: 12, currency: "PEN" },
    method: "digital_wallet", status: "confirmed", data: { confirmedAt: "2026-09-29T12:00:00.000Z", confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } }],
  items: [{ id: "00000000-0000-4000-8000-000000000005", variantId: "00000000-0000-4000-8000-000000000002",
    productName: "Camisa", variantAttributes: { Talla: "M" }, sku: null, quantity: 1,
    unitPrice: { amount: 12, currency: "PEN" }, subtotal: { amount: 12, currency: "PEN" }, mentionedPrice: null }] };
let mockOrder = initialOrder;
beforeEach(() => { mockPrint.open.mockReset(); mockPrint.show.mockReset(); mockPrint.active = false; paymentNames.current = null; resetPaymentChoices(); mockLoadCustomer.mockReset(); mockLoadCustomer.mockResolvedValue({ success: true, data: { customer: null } }); mockEditItems.mockReset(); mockFindPrices.mockReset(); mockFindPrices.mockResolvedValue({ success: true, data: new Map() }); mockUserId = "seller"; mockCancel.mockReset(); mockCheckCancellation.mockReset(); mockOrder = initialOrder; mockNotice = null; mockCountry = "PE"; mockPush.mockReset(); mockLoadFailed = false; mockLoads = 0; mockNoticeAt = null; mockStopArrivals.mockReset(); mockEnableCheckout.mockReset(); mockEnableCheckout.mockResolvedValue({ success: true, data: { url: linkUrl } }); mockShip.mockReset(); mockDeliver.mockReset(); mockRegisterPayment.mockReset(); mockRejectPayment.mockReset(); mockVoidPayment.mockReset(); jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true); });

jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (...args: unknown[]) => mockUsePreventRemove(...args) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: mockPush }), useNavigation: () => ({ dispatch: mockDispatch }),
  useLocalSearchParams: () => ({ id: mockOpenId ?? mockId, ...(mockNoticeAt === null ? {} : { noticeAt: mockNoticeAt }) }),
  useFocusEffect: (callback: () => void) => { mockFocus = callback; jest.requireActual("react").useEffect(callback, [callback]); } }));
jest.mock("@mobile/features/orders/presentation/use-payment-methods", () => jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").usePaymentMethodsMock());
jest.mock("@mobile/features/orders/composition", () => ({ orders: {
  get loadOrderDetail() { return jest.requireActual("@mobile/features/orders/testing/payment-methods-fixtures").detailOf(this); },
  loadOrderCustomer: (...args: unknown[]) => mockLoadCustomer(...args),
  updateOrderShipping: (...args: unknown[]) => mockUpdateShipping(...args),
  editOrderItems: (...args: unknown[]) => mockEditItems(...args),
  findVariantPrices: (...args: unknown[]) => mockFindPrices(...args),
  discountLimit: async () => ({ success: true, data: { kind: "none" } }),
  cancelOrder: (...args: unknown[]) => mockCancel(...args),
  checkCancellation: (...args: unknown[]) => mockCheckCancellation(...args),
  ship: (...args: unknown[]) => mockShip(...args),
  deliver: (...args: unknown[]) => mockDeliver(...args),
  enableOrderCheckout: (...args: unknown[]) => mockEnableCheckout(...args),
  loadOrderReview: async () => ({ success: true, data: { version: 1, status: { openForMessages: false, toReview: false, doubtfulCount: 0, pointCount: 0, entry: "none", hasPreviousReview: false },
    doubtful: [], points: [], products: [], removedSinceLastReview: [], messageRows: [], moreRows: 0, loaded: { changesThrough: 0, changeIds: [], points: [], itemsRevision: "A".repeat(43) } } }),
  loadOrderAggregate: async () => (mockLoads++, mockLoadFailed) ? ({ success: false, error: { code: "NETWORK_ERROR" } }) : ({ success: true, data: mockOrder }),
  clearPendingOrderConfirmation: async () => ({ success: true, data: undefined }),
  registerPayment: (...args: unknown[]) => mockRegisterPayment(...args),
  voidPayment: (...args: unknown[]) => mockVoidPayment(...args),
  rejectPayment: (...args: unknown[]) => mockRejectPayment(...args),
  listWalletCandidates: async () => ({ success: true, data: [] }),
  receiptUrl: async () => ({ success: true, data: "https://images.example/receipt.jpg" }),
} }));
const noTaxDocument = { version: 1 as const, document: null, send: null, notIssued: null, preparing: false };
const mockReadTaxDocument = jest.fn();
const mockMarkHandedOver = jest.fn();
beforeEach(() => { mockReadTaxDocument.mockReset(); mockReadTaxDocument.mockResolvedValue({ success: true, data: noTaxDocument }); mockMarkHandedOver.mockReset(); mockMarkHandedOver.mockResolvedValue({ success: true, data: null }); });
jest.mock("@mobile/features/orders/tax-document-composition", () => ({ orderTaxDocuments: {
  read: (...args: unknown[]) => mockReadTaxDocument(...args), markHandedOver: (...args: unknown[]) => mockMarkHandedOver(...args),
} }));
let mockPermissions: readonly string[] | null = null;
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: mockPermissions ?? jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, user: { id: mockUserId }, company: { id: "00000000-0000-4000-8000-000000000001", country: mockCountry },
} }) }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({
  useNotices: () => ({ watchArrivals: (listener: (destination: unknown) => void) => { mockArrival = listener; return mockStopArrivals; } }),
}));
jest.mock("@mobile/features/orders/presentation/dispatch-print-provider", () => ({ useDispatchPrint: () => mockPrint }));
jest.mock("@mobile/features/orders/presentation/order-result", () => ({ useOrderResult: () => ({ notice: mockNotice, clear: mockClear }) }));
jest.mock("@mobile/features/orders/presentation/order-day-field", () => ({ OrderDayField: ({ value, onChange }: { value: string; onChange: (day: string) => void }) => {
  const { Text } = jest.requireActual("react-native");
  return <><Text>{`day:${value}`}</Text><Text onPress={() => onChange("2026-10-20")}>pick</Text><Text onPress={() => onChange("")}>clear</Text></>;
} }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

test("immediate result shows the amount difference; history detail shows only the recorded total", async () => {
  mockCountry = "CL";
  mockNotice = { id: mockId, shownTotal: { amount: 10, currency: "PEN" } };
  const immediate = render(<OrderDetailScreen />);
  await immediate.findByText("Revisa el importe cobrado");
  expect(immediate.getByText(/Diferencia:/)).toBeTruthy();
  immediate.unmount();
  mockNotice = null;
  const history = render(<OrderDetailScreen />);
  await history.findByText("Completado");
  expect(history.queryByText("Revisa el importe cobrado")).toBeNull();
});

test("the order says that a message of the buyer delivered it", async () => {
  const pickedUp: OrderAggregateResponse = { ...initialOrder, delivery: { method: "store", recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" } }, pickupPoint: { name: "Store", address: "Address", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } };
  mockOrder = { ...pickedUp, deliveredBy: "buyer_message" };
  const byMessage = render(<OrderDetailScreen />);
  await byMessage.findByText(/^Entregado el .+ · por un mensaje del cliente$/);
  byMessage.unmount();
  mockOrder = pickedUp;
  const onScreen = render(<OrderDetailScreen />);
  await onScreen.findByText(/^Entregado el /);
  expect(onScreen.queryByText(/por un mensaje/)).toBeNull();
});

test("the order says that a voucher shipped it", async () => {
  mockOrder = { ...initialOrder, shippedAt: "2026-09-29T12:00:00.000Z", deliveryStatus: "shipped", shippedByVoucher: { courier: "Shalom" } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText(/^Enviado el .+ · por el voucher de Shalom$/);
});

test("pending detail shows the actual balance, stock and creation date", async () => {
  mockOrder = { ...mockOrder, status: "active", paymentStatus: "pending", completedAt: null,
    paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" },
    deliveryStatus: "pending", stockDeducted: false };
  mockNotice = null;
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByText("Saldo")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Detalles internos" }));
  expect(screen.getByText("Stock pendiente")).toBeTruthy();
  expect(screen.queryByText(/Completada el/)).toBeNull();
});

test("only opening the internal details moves the page, not a later change of the content above them", async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, "scrollTo").mockImplementation(() => undefined);
  const frame = jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation(run => { run(0); return 0; });
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Detalles internos" }));
  const layout = (y: number) => fireEvent(screen.getByRole("header", { name: "Detalles internos" }), "layout", { nativeEvent: { layout: { y } } });
  layout(700); layout(900);
  expect(scrollTo.mock.calls).toEqual([[{ y: 700, animated: true }]]);
  scrollTo.mockRestore(); frame.mockRestore();
});

test("opening another order drops the product edit of the one before", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending" };
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Editar productos" }));
  expect(screen.getByText("Editando productos")).toBeTruthy();
  mockOpenId = "00000000-0000-4000-8000-000000000077";
  screen.rerender(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Editar productos" });
  expect(screen.queryByText("Editando productos")).toBeNull();
  mockOpenId = null;
});

test("catalog order detail shows «Desde el catálogo» and no seller", async () => {
  mockOrder = { ...mockOrder, source: "catalog", sellerId: null };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Desde el catálogo");
  fireEvent.press(screen.getByRole("button", { name: "Detalles internos" }));
  expect(screen.getByText("Stock descontado")).toBeTruthy();
  expect(screen.queryByText(/Vendedor:/)).toBeNull();
});

test("seller confirms a reported partial amount from the mobile order", async () => {
  const reportId = "00000000-0000-4000-8000-000000000099";
  mockOrder = { ...initialOrder, status: "active", paymentStatus: "pending", completedAt: null,
    paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 12, currency: "PEN" },
    deliveryStatus: "pending", stockDeducted: false,
    payments: [{ id: reportId, orderId: mockId, status: "reported", currency: "PEN", amount: null, method: null,
      data: { receiptImageId: "00000000-0000-4000-8000-000000000098", reportedAt: "2026-09-29T11:30:00.000Z", amountMismatch: null } }] };
  mockRegisterPayment.mockResolvedValue({ success: true, data: { order: { ...mockOrder, paidAmount: { amount: 4.5, currency: "PEN" } } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  expect(screen.queryByLabelText(/Importe recibido/)).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  const inputs = screen.getAllByLabelText(/Importe recibido/);
  fireEvent.changeText(inputs[0], "4.50");
  fireEvent.press(screen.getAllByRole("button", { name: "Confirmar pago" })[0]);
  await waitFor(() => expect(mockRegisterPayment).toHaveBeenCalledWith(mockId, {
    paymentId: reportId, source: "buyer_report", amount: { amount: 4.5, currency: "PEN" },
    method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false,
  }));
  await screen.findByText("Pago registrado.");
  expect(screen.queryByText(/No hay stock suficiente/)).toBeNull();
});

test("never labels a rejected payment as confirmed", async () => {
  const rejectedId = "00000000-0000-4000-8000-000000000097";
  mockOrder = { ...initialOrder, status: "active", paymentStatus: "pending", completedAt: null,
    paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 12, currency: "PEN" },
    deliveryStatus: "pending", stockDeducted: false,
    payments: [{ id: rejectedId, orderId: mockId, status: "rejected", currency: "PEN", amount: null, method: null,
      data: { report: { receiptImageId: "00000000-0000-4000-8000-000000000098", reportedAt: "2026-09-29T11:30:00.000Z" },
        rejectedAt: "2026-09-29T12:00:00.000Z", rejectedBy: "seller", reason: "No coincide" } }] };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText(/Rechazado/)).toBeTruthy();
  expect(screen.queryByText(/Pago confirmado/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Anular pago" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Revisar comprobante" })).toBeNull();
});

test("voiding a payment asks for confirmation and cancelling keeps it", async () => {
  mockVoidPayment.mockResolvedValue({ success: true, data: { ...initialOrder, payments: [] } });
  mockOrder = { ...initialOrder, number: 1006, buyer: { name: "Ana Pérez", phone: "+51987654321", contactId: null } };
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Completado");
  fireEvent.press(screen.getByRole("button", { name: "Anular pago" }));
  const [title, description, buttons] = alert.mock.calls[0];
  expect((title as string).replace(/\s/g, " ")).toBe("¿Anular el pago de S/ 12.00?");
  expect(description).toBe("Pedido #1006 · Ana Pérez. El monto vuelve al saldo pendiente.");
  expect(buttons?.map(button => [button.text, button.style])).toEqual([["Mantener pago", "cancel"], ["Anular pago", "destructive"]]);
  act(() => buttons?.[0]?.onPress?.());
  expect(mockVoidPayment).not.toHaveBeenCalled();
  expect(screen.getByText("Completado")).toBeTruthy();
  act(() => buttons?.[1]?.onPress?.());
  await waitFor(() => expect(mockVoidPayment).toHaveBeenCalledWith(mockId, initialOrder.payments[0].id));
  alert.mockRestore();
});

test("the void confirmation of an order without buyer names only the order", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Completado");
  fireEvent.press(screen.getByRole("button", { name: "Anular pago" }));
  expect(alert.mock.calls[0][1]).toBe("Pedido #1001. El monto vuelve al saldo pendiente.");
  alert.mockRestore();
});

test("manual payment opens on demand, validates input and updates the summary after confirmation", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, paymentStatus: "pending", payments: [],
    paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 12, currency: "PEN" } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.queryByRole("radio", { name: /Pago completo/ })).toBeNull();
  expect(screen.queryByText("Stock descontado")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Registrar pago" }));
  expect(screen.getByRole("radio", { name: /Pago completo \(S\/\s*12\.00\)/ })).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), "0");
  expect(screen.getAllByRole("button", { name: /^Registrar/ }).at(-1)).toBeDisabled();
  expect(mockRegisterPayment).not.toHaveBeenCalled();
  mockRegisterPayment.mockResolvedValue({ success: true, data: { order: initialOrder } });
  fireEvent.press(screen.getByRole("radio", { name: /Pago completo/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Registrar S/ }));
  await screen.findByText(/^(Pagado|Completado)$/);
  expect(screen.queryByRole("radio", { name: /Pago completo/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Registrar pago" })).toBeNull();
  expect(screen.getByLabelText(/Pago confirmado/)).toBeTruthy();
  expect(mockRegisterPayment).toHaveBeenCalledWith(mockId, expect.objectContaining({
    source: "manual", amount: { amount: 12, currency: "PEN" },
  }));
});

test("closing the payment form does not register a payment and cancelled orders cannot open it", async () => {
  mockOrder = { ...initialOrder, status: "active", paymentStatus: "pending", balanceDue: { amount: 12, currency: "PEN" } };
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^(Registrar pago|Cobrar saldo)/ }));
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), "4");
  fireEvent.press(screen.getAllByRole("button", { name: "Cerrar" }).at(-1)!);
  expect(screen.queryByRole("radio", { name: /Otro monto/ })).toBeNull();
  expect(mockRegisterPayment).not.toHaveBeenCalled();
  screen.unmount();
  mockOrder = { ...mockOrder, cancelled: true, status: "cancelled" };
  const cancelled = render(<OrderDetailScreen />);
  await cancelled.findByText("Cancelado");
  expect(cancelled.queryByRole("button", { name: "Registrar pago" })).toBeNull();
});

test('order detail translates amounts and labels to Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  mockOrder = { ...initialOrder, status: 'active', completedAt: null, paymentStatus: 'pending',
    balanceDue: { amount: 8, currency: 'PEN' }, deliveryStatus: 'pending', stockDeducted: false };
  mockNotice = { id: mockId, shownTotal: { amount: 10, currency: 'PEN' } };
  try {
    const detail = render(<OrderDetailScreen />);
    await detail.findByText('Confira o valor cobrado');
    expect(detail.getByText(/Diferença:/)).toBeTruthy();
    expect(detail.getByText('Público geral')).toBeTruthy();
    expect(detail.getByText('A entregar')).toBeTruthy();
    expect(detail.getByText('Saldo')).toBeTruthy();
    fireEvent.press(detail.getByRole('button', { name: 'Detalhes internos' }));
    expect(detail.getByText('Estoque pendente')).toBeTruthy();
    expect(detail.queryByText(/Concluído em/)).toBeNull();
    detail.unmount();
  } finally {
    await i18n.changeLanguage('es');
  }
});

 test("pending details open assignment, while immediate sales keep null delivery presentation", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending" };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Por definir");
  fireEvent.press(screen.getByText("Asignar datos"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/orders/delivery", params: { id: mockId } });
  screen.unmount(); mockOrder = initialOrder;
  const completed = render(<OrderDetailScreen />);
  await completed.findByText("Completado");
  expect(completed.queryByText("Por definir")).toBeNull();
  expect(completed.queryByText("Asignar datos")).toBeNull();
 });
 test("saved pickup detail shows historic destination, author and absorbed delivery cost", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending", deliveryCost: { amount: 3, currency: "PEN" },
    delivery: { method: "store", recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" } }, pickupPoint: { name: "Historic store", address: "Historic address", instructions: "Historic instructions" }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "second-seller" } } };
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Detalles internos" }));
  expect(screen.getByText("Historic instructions")).toBeTruthy();
  expect(screen.getByText(/Registrada por vendedor: second-seller/)).toBeTruthy();
  expect(screen.getByText(/Costo de entrega:/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Editar entrega" })).toBeTruthy();
 });
 test.each(["shipped", "delivered"] as const)("%s details hide assignment", async deliveryStatus => {
   mockOrder = { ...initialOrder, status: "active", deliveryStatus };
   const screen = render(<OrderDetailScreen />); await screen.findByText("Productos");
   expect(screen.queryByText("Asignar datos")).toBeNull();
 });

test("a failed refetch after returning hides obsolete details and offers retry", async () => {
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Completado");
  mockLoadFailed = true;
  await act(async () => { mockFocus(); });
  await screen.findByText("No se pudo abrir la venta");
  expect(screen.queryByText("Completado")).toBeNull();
  mockLoadFailed = false;
  fireEvent.press(screen.getByText("Reintentar"));
  await screen.findByText("Completado");
});

test("home details show historical address, district, instructions and seller alongside cost and charge", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending", deliveryCost: { amount: 3, currency: "PEN" },
    delivery: { method: "home", recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" } }, destination: { address: "Historic destination", country: "PE" as const, districtCode: "150101", province: "Lima", department: "Lima", district: "Historic district", instructions: "Historic instructions" }, pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId: "second-seller" } } };
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Detalles internos" }));
  expect(screen.getByText("Historic district, Lima")).toBeTruthy();
  expect(screen.getByText("Historic instructions")).toBeTruthy();
  expect(screen.getByText(/Registrada por vendedor: second-seller/)).toBeTruthy();
  expect(screen.getByText(/Costo de entrega:/)).toBeTruthy();
});

test("order detail shows Entrega: Se paga en destino", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending", deliveryCost: null, deliveryCharge: { amount: 0, currency: "PEN" },
    delivery: { method: "home", recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" } }, destination: { address: "Street", country: "PE" as const, districtCode: "150101", province: "Lima", department: "Lima", district: "Lima", instructions: null },
      pricing: { quotationId: mockId, rateId: mockId, optionId: mockId, settingsVersion: 3, deliveryPayment: "at_destination" as const, extraFee: null }, recordedBy: { kind: "seller", userId: "second-seller" } } };
  const screen = render(<OrderDetailScreen />);
  // The cost row of Pago and Costo interno of Entrega; neither shows an amount.
  expect(await screen.findAllByText("Se paga en destino")).toHaveLength(2);
  expect(screen.getByLabelText("Costo interno: Se paga en destino")).toBeTruthy();
});

test("a delivery paid at destination shows its cost with the paid-at-destination label and does not charge it", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending", deliveryCost: { amount: 12, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" },
    delivery: { method: "home", recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" } }, destination: { address: "Street", country: "PE" as const, districtCode: "150101", province: "Lima", department: "Lima", district: "Lima", instructions: null },
      pricing: { quotationId: mockId, rateId: mockId, optionId: mockId, settingsVersion: 3, deliveryPayment: "at_destination" as const, extraFee: null }, recordedBy: { kind: "seller", userId: "second-seller" } } };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findAllByText("Pago en destino")).toHaveLength(2);
  expect(screen.getByLabelText(/^Costo interno: S\/\s*12\.00, Pago en destino$/)).toBeTruthy();
  expect(screen.getByText(/^Total$/)).toBeTruthy();
});

test("shows the fee line in the order detail after the delivery row, with its mark when paid at destination", async () => {
  const delivery = (payment: "prepaid" | "at_destination") => ({ method: "home" as const, recipient: { name: "Recipient", phone: "555", identity: { kind: "absent" as const } },
    destination: { address: "Street", country: "PE" as const, districtCode: "150101", province: "Lima", department: "Lima", district: "Lima", instructions: null },
    pricing: { quotationId: mockId, rateId: mockId, optionId: mockId, settingsVersion: 3, deliveryPayment: "prepaid" as const,
      extraFee: { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment }, }, recordedBy: { kind: "seller" as const, userId: "second-seller" } });
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending", deliveryCost: { amount: 12, currency: "PEN" }, deliveryCharge: { amount: 12, currency: "PEN" },
    extraFeeCharge: { amount: 5, currency: "PEN" }, total: { amount: 29, currency: "PEN" }, delivery: delivery("prepaid") };
  const first = render(<OrderDetailScreen />);
  expect(await first.findByText("Embalaje")).toBeTruthy();
  expect(first.getByText(/S\/\s*5\.00/)).toBeTruthy();
  expect(first.queryByText("Pago en destino")).toBeNull();
  first.unmount();
  mockOrder = { ...mockOrder, extraFeeCharge: { amount: 0, currency: "PEN" }, total: { amount: 24, currency: "PEN" }, delivery: delivery("at_destination") };
  const second = render(<OrderDetailScreen />);
  expect(await second.findByText("Embalaje")).toBeTruthy();
  expect(second.getByText("Pago en destino")).toBeTruthy();
});

const linkUrl = `https://fantasio.yoyos.lat/checkout/${mockId}`;

test("the link actions show when the screen opens, without the URL or a card", async () => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", completedAt: null, deliveredAt: null };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pendiente de confirmación del comprador");
  await screen.findByRole("button", { name: "Copiar enlace" });
  expect(screen.queryByText(linkUrl)).toBeNull();
  expect(screen.queryByText("Enlace del pedido")).toBeNull();
  expect(mockEnableCheckout).toHaveBeenCalledTimes(1);
  expect(mockEnableCheckout).toHaveBeenCalledWith(mockId);
});

test("copy announces politely, share and open use the link, and a refused copy shows the link to select by hand", async () => {
  const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Copiar enlace" });
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false);
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Copiar enlace" })));
  expect(screen.queryByText("Enlace copiado")).toBeNull();
  expect(screen.getByRole("alert", { name: "No se pudo copiar. Mantén presionado el enlace para copiarlo." })).toBeTruthy();
  expect(screen.getByText(linkUrl).props.selectable).toBe(true);
  jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error("denied"));
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Copiar enlace" })));
  expect(screen.queryByText("Enlace copiado")).toBeNull();
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Copiar enlace" })));
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(linkUrl);
  expect(screen.queryByText(linkUrl)).toBeNull();
  expect(screen.getByText("Enlace copiado").props.accessibilityLiveRegion).toBe("polite");
  fireEvent.press(screen.getByRole("button", { name: "Compartir enlace" }));
  fireEvent.press(screen.getByRole("button", { name: "Abrir enlace" }));
  expect(share).toHaveBeenCalledWith({ message: linkUrl });
  expect(open).toHaveBeenCalledWith(linkUrl);
  share.mockRestore(); open.mockRestore();
});

test("the two buttons are at least 48 points tall", async () => {
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Copiar enlace" });
  for (const name of ["Copiar enlace", "Compartir enlace"]) {
    const style = StyleSheet.flatten(screen.getByRole("button", { name }).props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
  }
});

test("a confirmed order says so and still shows its link", async () => {
  mockOrder = { ...initialOrder, number: 10000, checkoutEnabledAt: "2026-10-05T00:00:00.000Z", checkoutConfirmedAt: "2026-10-05T01:00:00.000Z", buyer: { name: "Ana", phone: "+51987654321", contactId: null } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Confirmado por el comprador");
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
});

test("without a subdomain the screen explains and leads to Apariencia de la tienda", async () => {
  mockEnableCheckout.mockResolvedValue({ success: false, error: { code: "SUBDOMAIN_REQUIRED", message: "Choose the catalog link" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Para compartir este pedido, elige primero el link de tu tienda en Apariencia de la tienda.");
  expect(screen.queryByText(linkUrl)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copiar enlace" })).toBeNull();
  expect(screen.queryByText("No se pudo obtener el enlace. Inténtalo de nuevo.")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Ir a Apariencia de la tienda" }));
  expect(mockPush).toHaveBeenCalledWith("/settings/appearance?focus=catalog");
});

test("other failures keep the retryable error and show no link", async () => {
  mockEnableCheckout.mockResolvedValueOnce({ success: false, error: { code: "SERVICE_UNAVAILABLE" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("No se pudo obtener el enlace. Inténtalo de nuevo.");
  expect(screen.queryByText(linkUrl)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copiar enlace" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(mockEnableCheckout).toHaveBeenCalledTimes(2);
});

test("a rejected request shows the same error", async () => {
  mockEnableCheckout.mockRejectedValueOnce(new Error("boom"));
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("No se pudo obtener el enlace. Inténtalo de nuevo.");
});

test("a cancelled order offers no link action and never asks for the link", async () => {
  mockOrder = { ...initialOrder, cancelled: true, status: "cancelled", checkoutEnabledAt: "2026-10-05T00:00:00.000Z" };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Cancelado");
  expect(mockEnableCheckout).not.toHaveBeenCalled();
  expect(screen.queryByText(linkUrl)).toBeNull();
  for (const name of ["Copiar enlace", "Compartir enlace", "Abrir enlace", "Ir a Apariencia de la tienda"]) expect(screen.queryByRole("button", { name })).toBeNull();
});

test("returning to the screen asks for the link again so a new subdomain shows", async () => {
  mockEnableCheckout.mockResolvedValueOnce({ success: false, error: { code: "SUBDOMAIN_REQUIRED", message: "x" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Para compartir este pedido, elige primero el link de tu tienda en Apariencia de la tienda.");
  await act(async () => { mockFocus(); });
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
});


test.each([null, "store"] as const)("seller delivers a shipped order with %s delivery and keeps payments", async method => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "shipped", deliveredAt: null, completedAt: null,
    delivery: method === "store" ? { method, recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
      pickupPoint: { name: "Tienda", address: "Lima", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } : null };
  mockDeliver.mockResolvedValue({ success: true, data: { ...mockOrder, status: "completed", deliveryStatus: "delivered", completedAt: initialOrder.completedAt, deliveredAt: initialOrder.deliveredAt } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Marcar como entregado" }));
  await screen.findByText("Pedido marcado como entregado.");
  expect(screen.getByText("Completado")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Detalles internos" }));
  expect(screen.getByText(/Completada el/)).toBeTruthy();
  expect(screen.getAllByText(/^(Pagado|Completado)$/).length).toBeTruthy();
  expect(mockDeliver).toHaveBeenCalledWith(mockId);
  expect(mockShip).not.toHaveBeenCalled();
  expect(mockRegisterPayment).not.toHaveBeenCalled();
  expect(mockVoidPayment).not.toHaveBeenCalled();
});

test("a partial confirmed payment enables delivering a store pickup that still has a balance", async () => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", deliveredAt: null, completedAt: null, stockDeducted: false,
    paymentStatus: "pending", paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" },
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, pickupPoint: { name: "Store", address: "Lima", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } };
  mockDeliver.mockResolvedValue({ success: true, data: { ...mockOrder, status: "active", deliveryStatus: "delivered", stockDeducted: true, deliveredAt: initialOrder.deliveredAt, completedAt: null } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Marcar como entregado" }));
  await screen.findByText("Pedido marcado como entregado.");
  expect(mockDeliver).toHaveBeenCalledWith(mockId);
  expect(screen.queryByText("Completado")).toBeNull();
});

test("reloads the order when delivering meets short stock and names delivering", async () => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", deliveredAt: null, completedAt: null, stockDeducted: false,
    paymentStatus: "pending", paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" },
    delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, pickupPoint: { name: "Store", address: "Lima", instructions: null }, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } };
  mockDeliver.mockResolvedValue({ success: false, error: { code: "INSUFFICIENT_STOCK" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  const loads = mockLoads;
  fireEvent.press(screen.getByRole("button", { name: "Marcar como entregado" }));
  await screen.findByText("No hay stock suficiente para entregar este pedido.");
  await waitFor(() => expect(mockLoads).toBeGreaterThan(loads));
});

test("seller ships then delivers and sees an updated state after each operation", async () => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", deliveredAt: null, completedAt: null };
  mockShip.mockResolvedValue({ success: true, data: { ...mockOrder, deliveryStatus: "shipped" } });
  mockDeliver.mockResolvedValue({ success: true, data: initialOrder });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  await screen.findByText("Pedido marcado como enviado.");
  expect(screen.getAllByText(/^(Pagado|Completado)$/).length).toBeTruthy();
  expect(screen.getByText("Enviado")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Marcar como enviado" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Marcar como entregado" }));
  await screen.findByText("Pedido marcado como entregado.");
  expect(screen.getByText("Completado")).toBeTruthy();
  expect(mockShip).toHaveBeenCalledWith(mockId);
  expect(mockRegisterPayment).not.toHaveBeenCalled();
  expect(mockVoidPayment).not.toHaveBeenCalled();
});

test.each([
  { paymentStatus: "pending", paidAmount: { amount: 0, currency: "PEN" }, stockDeducted: true, cancelled: false, deliveryStatus: "pending", reason: "Se puede enviar cuando haya un pago confirmado." },
  { paymentStatus: "paid", stockDeducted: true, cancelled: true, deliveryStatus: "pending", reason: "El pedido está cancelado; no se puede enviar ni entregar." },
  { paymentStatus: "paid", stockDeducted: true, cancelled: false, deliveryStatus: "delivered", reason: "Solo se puede enviar desde pendiente y entregar desde pendiente o enviado." },
] as const)("fulfillment is blocked and explained: $reason", async ({ reason, ...state }) => {
  mockOrder = { ...initialOrder, ...state };
  const screen = render(<OrderDetailScreen />);
  if (state.cancelled) {
    await screen.findByText(/Pedido cancelado. Los pagos se conservan/);
    expect(screen.queryByRole("button", { name: "Marcar como enviado" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Marcar como entregado" })).toBeNull();
    return;
  }
  if (state.deliveryStatus === "delivered") {
    await screen.findByText("Completado");
    expect(screen.queryByText(reason)).toBeNull();
  } else {
    await screen.findByText(reason);
    expect(screen.getAllByText(reason)).toHaveLength(1);
  }
  for (const name of ["Marcar enviado", "Marcar entregado"]) {
    expect(screen.queryByRole("button", { name })).toBeNull();
  }
  expect(mockShip).not.toHaveBeenCalled();
  expect(mockDeliver).not.toHaveBeenCalled();
});

test("fulfillment errors remain visible and requests can be retried without changing payments", async () => {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", deliveredAt: null, completedAt: null };
  let resolve: (result: unknown) => void = () => {};
  mockShip.mockImplementationOnce(() => new Promise(result => { resolve = result; }));
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeDisabled();
  await act(async () => resolve({ success: false, error: { code: "PAYMENT_REQUIRED" } }));
  await screen.findByText("Se requiere al menos un pago para enviar.");
  expect(screen.getByText("Productos")).toBeTruthy();
  mockShip.mockRejectedValueOnce(new Error("Network failure"));
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  await screen.findByText("No se pudo actualizar el pedido. Inténtalo de nuevo.");
  mockShip.mockResolvedValue({ success: true, data: { ...mockOrder, deliveryStatus: "shipped" } });
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  await screen.findByText("Pedido marcado como enviado.");
  expect(mockRegisterPayment).not.toHaveBeenCalled();
  expect(mockVoidPayment).not.toHaveBeenCalled();
});

test('rated agency delivery shows its courier and catalog agency', async () => {
  await i18n.changeLanguage('es');
  mockOrder = { ...initialOrder, delivery: { method: 'agency',
    recipient: { name: 'Ana', phone: '999', identity: { kind: 'document', documentType: 'national_id', document: '12345678' } },
    destination: { country: 'PE', districtCode: '150122', district: 'Miraflores', province: 'Lima', department: 'Lima' },
    pricing: { quotationId: mockId, rateId: mockId, optionId: mockId, settingsVersion: 3, deliveryPayment: "prepaid" as const, extraFee: null },
    courier: { id: mockId, name: 'Shalom' },
    agency: { id: mockId, name: 'Sucursal Miraflores', address: 'Av. Test 123', location: { country: 'PE', districtCode: '150122', district: 'Miraflores', province: 'Lima', department: 'Lima' } },
    recordedBy: { kind: 'buyer' } } };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByText('Shalom · Sucursal Miraflores')).toBeTruthy();
  expect(screen.getByText('Av. Test 123, Miraflores, Lima')).toBeTruthy();
  expect(screen.getByLabelText('Modalidad: Agencia')).toBeTruthy();
  expect(screen.getByLabelText('Recibe: Ana, 999, Documento de identidad 12345678')).toBeTruthy();
});

function pendingCancellationOrder() {
  mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", deliveredAt: null, completedAt: null };
  return mockOrder;
}
function acceptCancellation(screen: ReturnType<typeof render>) {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
  const buttons = alert.mock.calls.at(-1)?.[2];
  act(() => buttons?.[1]?.onPress?.());
  alert.mockRestore();
}

test("native confirmation preserves the order on dismissal and only accepts an explicit confirmation", async () => {
  pendingCancellationOrder();
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
  const [title, description, buttons, options] = alert.mock.calls[0];
  expect(title).toBe("¿Cancelar este pedido?");
  expect(description).toContain("no realiza un reembolso");
  expect(options?.cancelable).toBe(true);
  act(() => buttons?.[0]?.onPress?.());
  expect(mockCancel).not.toHaveBeenCalled();
  expect(screen.getByText("Productos")).toBeTruthy();
  alert.mockRestore();
});

test("confirmation survives detail refresh failure and keeps recorded payments visible", async () => {
  const original = pendingCancellationOrder();
  mockCancel.mockResolvedValue({ success: true, data: { kind: "cancelled", order: {
    id: mockId, status: "cancelled", cancelled: true, deliveryStatus: "pending", stockDeducted: true, deliveredAt: null, completedAt: null,
  } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  mockLoadFailed = true;
  acceptCancellation(screen);
  await screen.findByText("No pudimos actualizar el detalle. El estado confirmado se conserva.");
  expect(screen.getByText(/Pedido cancelado. Los pagos se conservan/)).toBeTruthy();
  expect(screen.queryByText("Por entregar")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Marcar como enviado" })).toBeNull();
  expect(screen.getAllByText(/Adelanto|confirmado/i).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Anular pago" })).toBeNull();
  expect(mockCancel).toHaveBeenCalledTimes(1);
  mockOrder = { ...original, status: "cancelled", cancelled: true };
  mockLoadFailed = false;
  mockCheckCancellation.mockResolvedValue({ success: true, data: { kind: "cancelled", order: mockOrder } });
  fireEvent.press(screen.getByRole("button", { name: "Consultar estado" }));
  await waitFor(() => expect(screen.queryByText("No pudimos actualizar el detalle. El estado confirmado se conserva.")).toBeNull());
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(mockCheckCancellation).toHaveBeenCalledWith(mockId);
});

test.each(["NETWORK_ERROR", "RATE_LIMITED"])("%s uncertainty blocks writes and manual consultation resolves the dispatched conflict", async code => {
  pendingCancellationOrder();
  mockCancel.mockResolvedValue({ success: true, data: { kind: "uncertain", orderId: mockId, cause: { code, message: "Unable to verify" } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  acceptCancellation(screen);
  await screen.findByText(/No pudimos confirmar si se canceló/);
  for (const name of ["Cancelar pedido", "Anular pago"]) expect(screen.queryByRole("button", { name })).toBeNull();
  for (const name of ["Marcar como enviado", "Asignar datos"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
    fireEvent.press(screen.getByRole("button", { name }));
  }
  expect(mockVoidPayment).not.toHaveBeenCalled(); expect(mockShip).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
  mockOrder = { ...mockOrder, deliveryStatus: "shipped" };
  mockCheckCancellation.mockResolvedValue({ success: true, data: { kind: "dispatched", order: { id: mockId, cancelled: false, status: "active", deliveryStatus: "shipped" } } });
  fireEvent.press(screen.getByRole("button", { name: "Consultar estado" }));
  await screen.findByText("El pedido ya fue enviado o entregado y no se puede cancelar.");
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).toBeNull();
  expect(mockCancel).toHaveBeenCalledTimes(1);
});

test("repeated acceptance writes once and a response from the previous session is discarded", async () => {
  pendingCancellationOrder();
  let resolve!: (value: unknown) => void;
  mockCancel.mockReturnValue(new Promise(done => { resolve = done; }));
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
  const accept = alert.mock.calls[0][2]?.[1]?.onPress;
  act(() => { accept?.(); accept?.(); });
  expect(mockCancel).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeDisabled();
  mockUserId = "another-seller";
  screen.rerender(<OrderDetailScreen />);
  await screen.findByText("Productos");
  await act(async () => resolve({ success: true, data: { kind: "cancelled", order: { id: mockId, status: "cancelled", cancelled: true, deliveryStatus: "pending", stockDeducted: true, deliveredAt: null, completedAt: null } } }));
  expect(screen.queryByText(/Pedido cancelado. Los pagos se conservan/)).toBeNull();
  expect(screen.getByText("Productos")).toBeTruthy();
  alert.mockRestore();
});


test.each([0, 4, 12])("mobile cancellation retains received amount %s after refreshing the detail", async received => {
  pendingCancellationOrder();
  mockOrder = { ...mockOrder, paidAmount: { amount: received, currency: "PEN" },
    balanceDue: { amount: 12 - received, currency: "PEN" }, paymentStatus: received === 12 ? "paid" : "pending", payments: received ? initialOrder.payments : [] };
  mockCancel.mockImplementation(async () => {
    mockOrder = { ...mockOrder, status: "cancelled", cancelled: true };
    return { success: true, data: { kind: "cancelled", order: mockOrder } };
  });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  acceptCancellation(screen);
  await screen.findByText("Cancelado");
  if (received) expect(screen.getAllByText(new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(received)).length).toBeGreaterThan(0);
  else expect(screen.queryByText("Recibido")).toBeNull();
  expect(screen.queryByText("Por entregar")).toBeNull();
  expect(mockCancel).toHaveBeenCalledTimes(1);
});

test("Portuguese cancellation explains preservation and offers a safe exit", async () => {
  await i18n.changeLanguage("pt-BR");
  try {
    pendingCancellationOrder();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Produtos");
    fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
    expect(alert.mock.calls[0][1]).toContain("não realiza um reembolso");
    expect(alert.mock.calls[0][2]?.[0].text).toBe("Manter pedido");
    expect(mockCancel).not.toHaveBeenCalled();
    screen.unmount(); alert.mockRestore();
  } finally { await i18n.changeLanguage("es"); }
});

// @ts-expect-error An in-flight cancellation requires an order identity.
const missingCancellationId: import("@mobile/features/orders/presentation/order-detail-screen").CancellationUiState = { kind: "submitting" };
void missingCancellationId;


test("a known cancellation failure restores the permitted interaction and translates the error", async () => {
  await i18n.changeLanguage("pt-BR");
  try {
    pendingCancellationOrder();
    mockCancel.mockResolvedValue({ success: false, error: { code: "UNAUTHENTICATED", message: "Expired" } });
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Produtos");
    acceptCancellation(screen);
    await screen.findByText("Entre na sua conta para continuar.");
    expect(screen.getByRole("button", { name: "Cancelar pedido" })).not.toBeDisabled();
    expect(mockCheckCancellation).not.toHaveBeenCalled();
    expect(screen.queryByText(/Os pagamentos são mantidos/)).toBeNull();
    screen.unmount();
  } finally { await i18n.changeLanguage("es"); }
});

test("pending order reschedules and clears the dispatch date; shipped order has no editor", async () => {
  const pending = { ...initialOrder, status: "active" as const, completedAt: null, deliveredAt: null, deliveryStatus: "pending" as const, scheduledDispatchDate: "2026-10-15" };
  mockOrder = pending;
  mockUpdateShipping.mockImplementation(async (_id: string, input: { scheduledDispatchDate: string | null }) => ({ success: true, data: { ...pending, scheduledDispatchDate: input.scheduledDispatchDate } }));
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("day:2026-10-15");
  fireEvent.press(screen.getByText("pick"));
  await screen.findByText("day:2026-10-20");
  expect(mockUpdateShipping).toHaveBeenLastCalledWith(mockId, { scheduledDispatchDate: "2026-10-20" });
  fireEvent.press(screen.getByText("clear"));
  await screen.findByText("day:");
  expect(mockUpdateShipping).toHaveBeenLastCalledWith(mockId, { scheduledDispatchDate: null });
  screen.unmount();
  mockOrder = { ...pending, deliveryStatus: "shipped", shippedAt: "2026-10-16T15:00:00.000Z" };
  const shipped = render(<OrderDetailScreen />);
  await shipped.findByText(/Enviado el/);
  expect(shipped.queryByText("pick")).toBeNull();
  expect(shipped.getByLabelText(/^Despacho: jue 15 oct/)).toBeTruthy();
});

describe("WhatsApp orders", () => {
  const withBuyer = (buyer: { contactId: null; name: string | null; phone: string | null }) => { mockOrder = { ...initialOrder, source: "whatsapp", buyer }; };

  test("shows the WhatsApp icon with the accessible label \"WhatsApp\" for chat orders", async () => {
    withBuyer({ contactId: null, name: "Ana", phone: "999" });
    const screen = render(<OrderDetailScreen />);
    await screen.findByLabelText("WhatsApp");
    mockOrder = initialOrder;
  });

  test("shows the buyer as name or phone and hides a missing phone", async () => {
    withBuyer({ contactId: null, name: null, phone: "999111222" });
    const screen = render(<OrderDetailScreen />);
    await screen.findByLabelText("Comprador: 999111222");
    expect(screen.getByRole("link", { name: "Llamar a 999111222" })).toBeTruthy();
    screen.unmount();
    withBuyer({ contactId: null, name: "Ana", phone: null });
    const named = render(<OrderDetailScreen />);
    await named.findByLabelText("Comprador: Ana");
    expect(named.queryByRole("link")).toBeNull();
    expect(named.queryByText("—")).toBeNull();
  });

  test("shows only the icon when the buyer has no name or phone", async () => {
    withBuyer({ contactId: null, name: null, phone: null });
    const screen = render(<OrderDetailScreen />);
    await screen.findByLabelText("WhatsApp");
    expect(screen.queryByText("—")).toBeNull();
    expect(screen.queryByText("Público general")).toBeNull();
  });
});

describe("item accessibility label", () => {
  const withItem = (variantAttributes: Record<string, string>, sku: string | null) => {
    mockOrder = { ...initialOrder, items: [{ ...initialOrder.items[0], variantAttributes, sku, quantity: 1, unitPrice: { amount: 25, currency: "PEN" }, subtotal: { amount: 25, currency: "PEN" }, mentionedPrice: null }] };
  };

  test("has no empty slot when the item has neither variant attributes nor SKU", async () => {
    withItem({}, null);
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    expect(screen.getByLabelText(/^Camisa, 1 × S\/\s?25\.00, S\/\s?25\.00$/)).toBeTruthy();
  });

  test("speaks the variant and the SKU when both are present", async () => {
    withItem({ Talla: "M" }, "CAM-M");
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    expect(screen.getByLabelText(/^Camisa, Talla: M, SKU CAM-M, 1 × /)).toBeTruthy();
  });
});

describe("mentioned price", () => {
  const withMentioned = (amount: number, units: number, quantity = 3) => {
    const item = initialOrder.items[0];
    mockOrder = { ...initialOrder, items: [{ ...item, quantity, unitPrice: { amount: 25, currency: "PEN" }, subtotal: { amount: 25 * quantity, currency: "PEN" },
      mentionedPrice: { amount: { amount, currency: "PEN" }, units } }] };
  };

  test("shows the mentioned price note under the unit price and in the item's accessibility label", async () => {
    withMentioned(50, 3);
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("El cliente mencionó S/ 50.00 por 3");
    expect(screen.getByLabelText(/Camisa.*3 × S\/\s?25\.00.*El cliente mencionó S\/\s?50\.00 por 3/)).toBeTruthy();
  });

  test("says «por unidad» for one unit and translates the note to Portuguese", async () => {
    withMentioned(20, 1, 1);
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("El cliente mencionó S/ 20.00 por unidad");
    screen.unmount();
    await i18n.changeLanguage("pt-BR");
    try {
      const portuguese = render(<OrderDetailScreen />);
      await portuguese.findByText(/^O cliente mencionou \D*20,00 por unidade$/);
      portuguese.unmount();
    } finally {
      await i18n.changeLanguage("es");
    }
  });

  test("shows no note when the mentioned price equals the catalog price for the same units", async () => {
    withMentioned(75, 3);
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    expect(screen.queryByText(/El cliente mencionó/)).toBeNull();
  });
});

describe("notices arriving while the order is open", () => {
  const notice = { v: 1, companyId: "00000000-0000-4000-8000-000000000001", messageId: "7c9e6679-7425-40de-944b-e07fc1f90ae7", target: "order" };
  afterEach(() => { jest.useRealTimers(); });

  test("reloads the focused order detail once for a burst of notices", async () => {
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    jest.useFakeTimers();
    const loadsBefore = mockLoads;
    act(() => { mockArrival(notice); mockArrival(notice); mockArrival(notice); });
    act(() => { jest.advanceTimersByTime(1999); });
    expect(mockLoads).toBe(loadsBefore);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(mockLoads).toBe(loadsBefore + 1);
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(mockLoads).toBe(loadsBefore + 1);
  });

  test("shows the refreshed order without replacing the screen by the loading state", async () => {
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    jest.useFakeTimers();
    mockOrder = { ...initialOrder, items: [{ ...initialOrder.items[0], productName: "Gorra" }] };
    act(() => { mockArrival(notice); });
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(screen.queryByText("Cargando venta")).toBeNull();
    expect(await screen.findByText("Gorra")).toBeTruthy();
  });

  test("reloads the order when a notice is tapped while that same order is already open", async () => {
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    const loadsBefore = mockLoads;
    mockOrder = { ...initialOrder, items: [{ ...initialOrder.items[0], productName: "Gorra" }] };
    mockNoticeAt = "1000";
    screen.rerender(<OrderDetailScreen />);
    expect(await screen.findByText("Gorra")).toBeTruthy();
    expect(mockLoads).toBe(loadsBefore + 1);
    mockNoticeAt = "1000";
    screen.rerender(<OrderDetailScreen />);
    expect(mockLoads).toBe(loadsBefore + 1);
  });

  test("stops listening and cancels a pending reload when the screen loses focus", async () => {
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Camisa");
    jest.useFakeTimers();
    const loadsBefore = mockLoads;
    act(() => { mockArrival(notice); });
    screen.unmount();
    expect(mockStopArrivals).toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(mockLoads).toBe(loadsBefore);
  });
});

const reportId = "00000000-0000-4000-8000-000000000099";
const saleDocumentId = "00000000-0000-4000-8000-000000000098";
const report = { receiptImageId: saleDocumentId, reportedAt: "2026-09-29T11:30:00.000Z" };
const reportedOrder = (overrides: Partial<OrderAggregateResponse> = {}): OrderAggregateResponse => ({ ...initialOrder, status: "active", paymentStatus: "pending",
  completedAt: null, paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 12, currency: "PEN" }, deliveryStatus: "pending", stockDeducted: false,
  payments: [{ id: reportId, orderId: mockId, status: "reported", currency: "PEN", amount: null, method: null, data: { ...report, amountMismatch: null } }], ...overrides });

test("labels a rejected payment as Pago rechazado with its reason and Ver captura", async () => {
  mockOrder = reportedOrder({ payments: [{ id: reportId, orderId: mockId, status: "rejected", currency: "PEN", amount: null, method: null,
    data: { report, rejectedAt: "2026-09-29T12:00:00.000Z", rejectedBy: "seller", reason: "El monto no coincide" } }] });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText(/Rechazado/)).toBeTruthy();
  expect(screen.getByText("El monto no coincide")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Ver captura/ })).toBeTruthy();
  expect(screen.queryByText(/Pago confirmado/)).toBeNull();
  expect(screen.queryByText("Pago por revisar")).toBeNull();
});

test("rejects a report from the review sheet with an optional reason", async () => {
  const rejected = reportedOrder({ payments: [{ id: reportId, orderId: mockId, status: "rejected", currency: "PEN", amount: null, method: null,
    data: { report, rejectedAt: "2026-09-29T12:00:00.000Z", rejectedBy: "seller", reason: "El monto no coincide" } }] });
  mockRejectPayment.mockResolvedValueOnce({ kind: "already_reviewed" }).mockResolvedValueOnce({ kind: "rejected", order: rejected });
  mockOrder = reportedOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.press(screen.getByRole("button", { name: "Rechazar" }));
  expect(screen.getByText("¿Rechazar este comprobante?")).toBeTruthy();
  expect(screen.getByText("El saldo seguirá pendiente y el comprador podrá enviar otro comprobante.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Motivo (opcional, lo verá el comprador)"), "  El monto no coincide ");
  fireEvent.press(screen.getByRole("button", { name: "Rechazar comprobante" }));
  await screen.findByText("Este pago ya fue revisado.");
  expect(mockRejectPayment).toHaveBeenLastCalledWith(mockId, reportId, "El monto no coincide");
  await waitFor(() => expect(screen.getByRole("button", { name: "Rechazar comprobante" })).toBeEnabled());
  mockOrder = rejected;
  fireEvent.press(screen.getByRole("button", { name: "Rechazar comprobante" }));
  await waitFor(() => expect(mockRejectPayment).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText("¿Rechazar este comprobante?")).toBeNull(), { timeout: 5000 });
  expect(screen.getByText(/Rechazado/)).toBeTruthy();
  expect(screen.getByText("El monto no coincide")).toBeTruthy();
});

test("rejecting without a reason sends null and Volver returns to the review step", async () => {
  mockRejectPayment.mockResolvedValue({ kind: "unknown" });
  mockOrder = reportedOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.press(screen.getByRole("button", { name: "Rechazar" }));
  fireEvent.press(screen.getByRole("button", { name: "Volver" }));
  expect(screen.getByRole("button", { name: "Confirmar pago" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Rechazar" }));
  fireEvent.press(screen.getByRole("button", { name: "Rechazar comprobante" }));
  await screen.findByText("No sabemos si se guardó. Revisa el pedido antes de repetir.");
  expect(mockRejectPayment).toHaveBeenCalledWith(mockId, reportId, null);
});

test("shows the partial stock box only when the amount is below the balance", async () => {
  mockOrder = reportedOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  expect(screen.queryByLabelText("Descontar stock con abono parcial")).toBeNull();
  fireEvent.changeText(screen.getByLabelText(/Importe recibido/), "4.50");
  expect(screen.getByLabelText("Descontar stock con abono parcial")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Importe recibido/), "12");
  expect(screen.queryByLabelText("Descontar stock con abono parcial")).toBeNull();
});

test("hides the partial stock box when stock was already deducted", async () => {
  mockOrder = reportedOrder({ stockDeducted: true });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.changeText(screen.getByLabelText(/Importe recibido/), "4.50");
  expect(screen.queryByLabelText("Descontar stock con abono parcial")).toBeNull();
});

test("shows Pago por revisar while a report is pending", async () => {
  mockOrder = reportedOrder();
  const pending = render(<OrderDetailScreen />);
  await pending.findByText("Total");
  expect(pending.getByText("Pago por revisar")).toBeTruthy();
  pending.unmount();
  mockOrder = reportedOrder({ cancelled: true, status: "cancelled" });
  const cancelled = render(<OrderDetailScreen />);
  await cancelled.findByText("Total");
  expect(cancelled.queryByText("Pago por revisar")).toBeNull();
});

test.each([
  ["PAYMENT_CONFLICT", "Este pago ya fue revisado."],
  ["INVALID_TRANSITION", "Este pago ya fue revisado."],
  ["NETWORK_ERROR", "No sabemos si se guardó. Revisa el pedido antes de repetir."],
])("confirming from the review sheet answers %s with its message and reloads the order", async (code, message) => {
  const decided = reportedOrder({ payments: [{ id: reportId, orderId: mockId, status: "rejected", currency: "PEN", amount: null, method: null,
    data: { report, rejectedAt: "2026-09-29T12:00:00.000Z", rejectedBy: "seller", reason: "El monto no coincide" } }] });
  // Somebody else decided the report meanwhile: only a reload of the order can show it.
  mockRegisterPayment.mockImplementation(async () => { mockOrder = decided; return { success: false, error: { code } }; });
  mockOrder = reportedOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.press(screen.getByRole("button", { name: "Confirmar pago" }));
  await screen.findByText(message);
  await screen.findByText(/Rechazado/);
  expect(mockRegisterPayment).toHaveBeenCalledTimes(1);
});

test("while the link loads the card says so instead of looking empty", async () => {
  let release: (value: unknown) => void = () => undefined;
  mockEnableCheckout.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByText("Cargando enlace…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copiar enlace" })).toBeNull();
  await act(async () => release({ success: true, data: { url: linkUrl } }));
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(screen.queryByText("Cargando enlace…")).toBeNull();
});

test("a completed order the buyer never confirmed shows no pending state, like the history", async () => {
  mockOrder = { ...initialOrder, checkoutEnabledAt: "2026-10-05T00:00:00.000Z" };
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Copiar enlace" });
  expect(screen.queryByText("Pendiente de confirmación del comprador")).toBeNull();
  expect(screen.queryByText("Confirmado por el comprador")).toBeNull();
});

test("the copy confirmation is also announced for VoiceOver", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Copiar enlace" });
  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Copiar enlace" })));
  expect(announce).toHaveBeenCalledWith("Enlace copiado");
  announce.mockRestore();
});

const shortItem: OrderAggregateResponse["items"][number] = { id: "00000000-0000-4000-8000-000000000015", variantId: "00000000-0000-4000-8000-000000000012", productName: "Polo",
  variantAttributes: { Talla: "L", Color: "Azul" }, sku: null, quantity: 2, unitPrice: { amount: 12, currency: "PEN" }, subtotal: { amount: 24, currency: "PEN" }, mentionedPrice: null };
const camisaId = initialOrder.items[0]!.variantId;
const waitingOrder = (overrides: Partial<OrderAggregateResponse> = {}): OrderAggregateResponse => ({ ...initialOrder, status: "active", completedAt: null, deliveredAt: null,
  deliveryStatus: "pending", stockDeducted: false, items: [{ ...initialOrder.items[0]!, quantity: 4 }, shortItem],
  stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }, { variantId: shortItem.variantId, available: 0 }] }, ...overrides });
const storePickup = { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, pickupPoint: { name: "Store", address: "Lima", instructions: null },
  settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } as unknown as OrderAggregateResponse["delivery"];

test("shows the waiting notice after the heading block with each short item", async () => {
  mockOrder = waitingOrder();
  const screen = render(<OrderDetailScreen />);
  const title = await screen.findByRole("header", { name: "Esperando stock" });
  expect(title).toBeTruthy();
  expect(screen.getByText("Camisa (Talla: M): 4 en el pedido, hay 3.")).toBeTruthy();
  expect(screen.getByText("Polo (Talla: L · Color: Azul): 2 en el pedido, hay 0.")).toBeTruthy();
  expect(screen.getByText("Se descontará solo cuando haya stock suficiente. Hasta entonces no se puede enviar ni entregar.")).toBeTruthy();
  expect(screen.queryByRole("alert", { name: /Esperando stock/ })).toBeNull();
  const headers = screen.getAllByRole("header").map(node => String(node.props.children));
  expect(headers.indexOf("Esperando stock")).toBeGreaterThan(headers.indexOf("Pedido #1001"));
  expect(headers.indexOf("Esperando stock")).toBeLessThan(headers.findIndex(text => text.startsWith("Productos")));
});

test("a short item without a matching order item leaves no empty line nor an empty reason", async () => {
  mockOrder = waitingOrder({ stockDue: { kind: "waiting", shortItems: [{ variantId: "00000000-0000-4000-8000-0000000000ff", available: 0 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("header", { name: "Esperando stock" });
  expect(screen.queryByText(/en el pedido, hay/)).toBeNull();
  expect(screen.getByText("Para enviar falta stock.")).toBeTruthy();
  expect(screen.queryByText(/falta stock de \./)).toBeNull();
});

test("the Portuguese blocked-ship reason reads like the new-sale one", async () => {
  await i18n.changeLanguage("pt-BR");
  mockOrder = waitingOrder({ items: [{ ...initialOrder.items[0]!, quantity: 4 }],
    stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Falta estoque de Camisa (Talla: M) para enviar.");
  await i18n.changeLanguage("es");
});

test("lists only the items that are short, and a product without options by its name", async () => {
  mockOrder = waitingOrder({ items: [{ ...initialOrder.items[0]!, variantAttributes: {}, quantity: 4 }, shortItem],
    stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 1 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Camisa: 4 en el pedido, hay 1.");
  expect(screen.queryByText(/Polo \(/)).toBeNull();
});

test("shows the deducting notice when every item fits", async () => {
  mockOrder = waitingOrder({ stockDue: { kind: "deducting" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("header", { name: "Descontando stock" });
  expect(screen.getByText("Ya hay stock para este pedido; se descontará en menos de un minuto.")).toBeTruthy();
  expect(screen.queryByText(/en el pedido, hay/)).toBeNull();
});

test("shows no notice for deducted or not due orders", async () => {
  mockOrder = waitingOrder({ stockDue: null, stockDeducted: true });
  const deducted = render(<OrderDetailScreen />);
  await deducted.findByText("Productos");
  expect(deducted.queryByRole("header", { name: "Esperando stock" })).toBeNull();
  expect(deducted.queryByRole("header", { name: "Descontando stock" })).toBeNull();
  deducted.unmount();
  mockOrder = waitingOrder({ stockDue: null, paidAmount: { amount: 0, currency: "PEN" }, paymentStatus: "pending" });
  const notDue = render(<OrderDetailScreen />);
  await notDue.findByText("Productos");
  expect(notDue.queryByRole("header", { name: "Esperando stock" })).toBeNull();
});

test("shows the four internal stock line values", async () => {
  const cases: [Partial<OrderAggregateResponse>, string][] = [
    [{ stockDeducted: true, stockDue: null }, "Stock descontado"],
    [{ stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }] } }, "Esperando stock"],
    [{ stockDue: { kind: "deducting" } }, "Descontando stock"],
    [{ stockDue: null }, "Stock pendiente"],
  ];
  for (const [overrides, label] of cases) {
    mockOrder = waitingOrder(overrides);
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Productos");
    fireEvent.press(screen.getByRole("button", { name: "Detalles internos" }));
    expect(screen.getAllByText(label).filter(node => node.props.accessibilityRole !== "header").length).toBeGreaterThan(0);
    screen.unmount();
  }
});

test("disables the next fulfillment action with the short items", async () => {
  mockOrder = waitingOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeDisabled();
  expect(screen.getByText("Para enviar falta stock de Camisa (Talla: M) y Polo (Talla: L · Color: Azul).")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  expect(mockShip).not.toHaveBeenCalled();
});

test("joins three short items as a list", async () => {
  const third = { ...shortItem, id: "00000000-0000-4000-8000-000000000016", variantId: "00000000-0000-4000-8000-000000000017", productName: "Short", variantAttributes: { Talla: "S" } };
  mockOrder = waitingOrder({ items: [{ ...initialOrder.items[0]!, quantity: 4 }, shortItem, third],
    stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }, { variantId: shortItem.variantId, available: 0 }, { variantId: third.variantId, available: 0 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Para enviar falta stock de Camisa (Talla: M), Polo (Talla: L · Color: Azul) y Short (Talla: S).");
});

test("a store-pickup order being deducted can still be delivered, because delivering deducts the stock itself", async () => {
  mockOrder = waitingOrder({ delivery: storePickup, stockDue: { kind: "deducting" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByRole("button", { name: "Marcar como entregado" })).not.toBeDisabled();
  expect(screen.queryByText(/podrás entregarlo en menos de un minuto/)).toBeNull();
});

test("a waiting store-pickup order explains the short item for delivering", async () => {
  mockOrder = waitingOrder({ delivery: storePickup, items: [{ ...initialOrder.items[0]!, quantity: 4 }],
    stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByRole("button", { name: "Marcar como entregado" })).toBeDisabled();
  expect(screen.getByText("Para entregar falta stock de Camisa (Talla: M).")).toBeTruthy();
});

test("an order being deducted keeps shipping enabled", async () => {
  mockOrder = waitingOrder({ stockDue: { kind: "deducting" } });
  mockShip.mockResolvedValue({ success: true, data: { ...mockOrder, deliveryStatus: "shipped", stockDeducted: true, stockDue: null } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeEnabled();
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  await waitFor(() => expect(mockShip).toHaveBeenCalledWith(mockId));
});

test("reloads the order when dispatching meets short stock", async () => {
  mockOrder = waitingOrder({ stockDue: null, paymentStatus: "pending", paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" } });
  mockShip.mockResolvedValue({ success: false, error: { code: "INSUFFICIENT_STOCK" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  const loads = mockLoads;
  fireEvent.press(screen.getByRole("button", { name: "Marcar como enviado" }));
  await screen.findByText("No hay stock suficiente para enviar este pedido.");
  await waitFor(() => expect(mockLoads).toBeGreaterThan(loads));
});

test("a partially paid order with short stock shows no notice and ships as before", async () => {
  mockOrder = waitingOrder({ stockDue: null, paymentStatus: "pending", paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.queryByRole("header", { name: "Esperando stock" })).toBeNull();
  expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeEnabled();
});

test("a catalog order's notice never says pediste", async () => {
  mockOrder = waitingOrder({ source: "catalog", sellerId: null });
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("header", { name: "Esperando stock" });
  expect(screen.queryByText(/pediste/i)).toBeNull();
  await i18n.changeLanguage("pt-BR");
  expect(screen.queryByText(/pediu/i)).toBeNull();
  await i18n.changeLanguage("es");
});

test("shows the notice in Portuguese", async () => {
  await i18n.changeLanguage("pt-BR");
  mockOrder = waitingOrder();
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("header", { name: "Aguardando estoque" });
  expect(screen.getByText("Camisa (Talla: M): 4 no pedido, há 3.")).toBeTruthy();
  expect(screen.getByText("Será descontado automaticamente quando houver estoque suficiente. Até lá, não é possível enviar nem entregar.")).toBeTruthy();
  await i18n.changeLanguage("es");
});

const managerOrder = () => reportedOrder({ items: [{ ...initialOrder.items[0]!, quantity: 4 }] });
test("announces the payment status line once and clears it on the next action", async () => {
  mockOrder = managerOrder();
  const covered: OrderAggregateResponse = { ...mockOrder, paymentStatus: "paid" as const, paidAmount: { amount: 12, currency: "PEN" }, balanceDue: { amount: 0, currency: "PEN" },
    stockDue: { kind: "waiting" as const, shortItems: [{ variantId: camisaId, available: 3 }] } };
  mockRegisterPayment.mockResolvedValue({ success: true, data: { order: covered } });
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.press(screen.getByRole("button", { name: "Confirmar pago" }));
  const line = await screen.findByText("Pago registrado. El pedido queda esperando stock.");
  expect(line.props.accessibilityLiveRegion).toBe("polite");
  expect(announce).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith("Pago registrado. El pedido queda esperando stock.");
  // The waiting variant is not painted as a success.
  const plain = StyleSheet.flatten(screen.getByText("Pago").props.style)?.color;
  expect(StyleSheet.flatten(line.props.style)?.color).toBe(plain);
  // A refreshed order does not clear it; only leaving the screen or another action does.
  mockOrder = covered;
  jest.useFakeTimers();
  act(() => { mockArrival({}); });
  await act(async () => { jest.advanceTimersByTime(2000); });
  jest.useRealTimers();
  expect(screen.getByText("Pago registrado. El pedido queda esperando stock.")).toBeTruthy();
  expect(screen.getAllByText("Pago registrado. El pedido queda esperando stock.")).toHaveLength(1);
  expect(screen.queryByText(/No hay stock suficiente/)).toBeNull();
  expect(screen.getByRole("header", { name: "Esperando stock" })).toBeTruthy();
  // Starting another action clears it.
  mockUpdateShipping.mockResolvedValue({ success: true, data: covered });
  fireEvent.press(screen.getByText("pick"));
  await waitFor(() => expect(screen.queryByText("Pago registrado. El pedido queda esperando stock.")).toBeNull());
  announce.mockRestore();
});

test("says only «Pago registrado.» when the order ends deducted", async () => {
  mockOrder = managerOrder();
  mockRegisterPayment.mockResolvedValue({ success: true, data: { order: { ...mockOrder, paymentStatus: "paid", paidAmount: { amount: 12, currency: "PEN" },
    balanceDue: { amount: 0, currency: "PEN" }, stockDeducted: true, stockDue: null } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Pago por revisar");
  fireEvent.press(screen.getByRole("button", { name: "Revisar pago" }));
  fireEvent.press(screen.getByRole("button", { name: "Confirmar pago" }));
  await screen.findByText("Pago registrado.");
  expect(screen.queryByText(/esperando stock\./)).toBeNull();
});

test("labels the partial deduction box «Descontar stock con abono parcial» in the register sheet", async () => {
  mockOrder = reportedOrder({ payments: [] });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  fireEvent.press(screen.getByRole("button", { name: "Registrar pago" }));
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), "4.50");
  expect(screen.getByLabelText("Descontar stock con abono parcial")).toBeTruthy();
  expect(screen.queryByLabelText("Descontar stock ahora")).toBeNull();
});

const poloItemId = "00000000-0000-4000-8000-0000000000a1";
const gorraItemId = "00000000-0000-4000-8000-0000000000a2";
const poloVariantId = "00000000-0000-4000-8000-0000000000b1";
const gorraVariantId = "00000000-0000-4000-8000-0000000000b2";
const loadedRevision = "L".repeat(43);
const savedRevision = "S".repeat(43);
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const line = (id: string, variantId: string, productName: string, quantity: number, price: number) => ({ id, variantId, productName, variantAttributes: {}, sku: null, quantity,
  unitPrice: money(price), subtotal: money(price * quantity), mentionedPrice: null });
/** An open WhatsApp order: «Polo básico» ×3 at 30 and «Gorra trucker» ×1 at 20. */
function editableOrder(): OrderAggregateResponse {
  return { ...initialOrder, source: "whatsapp", status: "active", paymentStatus: "pending", completedAt: null, deliveredAt: null, deliveryStatus: "pending", stockDeducted: false,
    paidAmount: money(0), balanceDue: money(110), itemsTotal: money(110), total: money(110), payments: [], revisions: { items: loadedRevision },
    items: [line(poloItemId, poloVariantId, "Polo básico", 3, 30), line(gorraItemId, gorraVariantId, "Gorra trucker", 1, 20)] };
}
const loweredOrder = (): OrderAggregateResponse => ({ ...editableOrder(), itemsTotal: money(60), total: money(60), balanceDue: money(60), revisions: { items: savedRevision },
  items: [line(poloItemId, poloVariantId, "Polo básico", 2, 30)] });
const savedItems = () => ({ success: true, data: { order: loweredOrder(), revisions: { items: savedRevision, customer: "C".repeat(43), delivery: "D".repeat(43) }, applied: ["items"], stockDue: null } });
async function startEditing() {
  mockOrder = editableOrder();
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Editar productos" }));
  return screen;
}
const confirmAlert = (alert: jest.SpyInstance, index = 1) => act(() => { alert.mock.calls.at(-1)?.[2]?.[index]?.onPress?.(); });

test("edit mode lowers a quantity and removes an item and saves them with the base revision", async () => {
  mockEditItems.mockResolvedValue(savedItems());
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
  fireEvent.press(screen.getByRole("button", { name: "Quitar Gorra trucker" }));
  expect(screen.getByText("Cambios sin guardar")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  await waitFor(() => expect(mockEditItems).toHaveBeenCalledWith(mockId, { base: loadedRevision, lines: [{ variantId: poloVariantId, quantity: 2 }], freeDeliveryLoss: "refuse" }));
  expect(await screen.findByText("Cambios guardados.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Guardar cambios" })).toBeNull();
  expect(screen.queryByText("Gorra trucker")).toBeNull();
  expect(screen.getAllByText(/60\.00/).length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: "Editar productos" })).toBeTruthy();
});

test("edit mode refuses removing the last item with its message", async () => {
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Quitar Gorra trucker" }));
  expect(screen.getByRole("button", { name: "Quitar Polo básico" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Quitar Polo básico" }).props.accessibilityHint).toBe("El pedido necesita al menos un producto. Si ya no va, cancélalo.");
  expect(screen.getByText("El pedido necesita al menos un producto. Si ya no va, cancélalo.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Quitar Polo básico" }));
  expect(screen.getByLabelText("Cantidad de Polo básico")).toBeTruthy();
});

test("a shipped order offers no Editar productos", async () => {
  mockOrder = { ...editableOrder(), deliveryStatus: "shipped", shippedAt: "2026-09-29T13:00:00.000Z" };
  const shipped = render(<OrderDetailScreen />);
  await shipped.findByText("Polo básico");
  expect(shipped.queryByRole("button", { name: "Editar productos" })).toBeNull();
  expect(shipped.getByText("El pedido ya se envió; los productos ya no se pueden cambiar.")).toBeTruthy();
  shipped.unmount();
  mockOrder = initialOrder;
  const completed = render(<OrderDetailScreen />);
  await completed.findByText("Camisa");
  expect(completed.queryByRole("button", { name: "Editar productos" })).toBeNull();
  expect(completed.getByText("El pedido ya se entregó; los productos ya no se pueden cambiar.")).toBeTruthy();
});

test("leaving edit mode with changes asks to discard them", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Descartar cambios" }));
  expect(alert).not.toHaveBeenCalled();
  expect(screen.queryByText("Cambios sin guardar")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  fireEvent.press(screen.getByRole("button", { name: "Aumentar cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Descartar cambios" }));
  expect(alert.mock.calls[0].slice(0, 2)).toEqual(["¿Descartar los cambios?", undefined]);
  expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(["Seguir editando", "Descartar cambios"]);
  act(() => alert.mock.calls[0][2]?.[0]?.onPress?.());
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("4");
  fireEvent.press(screen.getByRole("button", { name: "Descartar cambios" }));
  confirmAlert(alert);
  expect(screen.queryByLabelText("Cantidad de Polo básico")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("3");
  alert.mockRestore();
});

test("every way out of the screen asks before dropping unsaved edits", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockDispatch.mockReset();
  const screen = await startEditing();
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
  fireEvent.press(screen.getByRole("button", { name: "Aumentar cantidad de Polo básico" }));
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  const onLeave = mockUsePreventRemove.mock.lastCall?.[1];
  act(() => onLeave({ data: { action: { type: "GO_BACK" } } }));
  expect(alert.mock.calls[0].slice(0, 2)).toEqual(["¿Descartar los cambios?", undefined]);
  expect(mockDispatch).not.toHaveBeenCalled();
  confirmAlert(alert);
  expect(mockDispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
  alert.mockRestore();
});

test("a refusal that is not about the connection does not blame it", async () => {
  mockEditItems.mockResolvedValueOnce({ success: false, error: { code: "INVALID_INPUT", message: "bad" } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("No se pudieron guardar los cambios. Inténtalo de nuevo.")).toBeTruthy();
  expect(screen.queryByText(/Revisa tu conexión/)).toBeNull();
});

test("link actions, Revisar pedido and Deshacer are disabled with their reason while editing", async () => {
  const screen = await startEditing();
  await screen.findByRole("button", { name: "Copiar enlace" });
  for (const name of ["Copiar enlace", "Compartir enlace"]) expect(screen.getByRole("button", { name })).toBeDisabled();
  expect(screen.getAllByText("Guarda o descarta los cambios primero.").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Revisar pedido" })).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Descartar cambios" }));
  for (const name of ["Copiar enlace", "Compartir enlace", "Abrir enlace"]) expect(screen.getByRole("button", { name })).toBeEnabled();
});

test("a message that changed the items meanwhile answers the conflict and keeps the edits", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockEditItems.mockResolvedValue({ success: false, error: { code: "ORDER_CHANGED", message: "The order changed" } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("Este pedido cambió mientras lo editabas. Tus cambios siguen aquí; recarga para ver la versión actual.")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
  mockOrder = { ...editableOrder(), revisions: { items: savedRevision }, items: [line(poloItemId, poloVariantId, "Polo básico", 3, 30), line(gorraItemId, gorraVariantId, "Gorra trucker", 2, 20)] };
  await waitFor(() => expect(screen.getByRole("button", { name: "Recargar pedido" })).toBeEnabled());
  fireEvent.press(screen.getByRole("button", { name: "Recargar pedido" }));
  expect(alert.mock.calls.at(-1)?.[0]).toBe("¿Descartar tus cambios y ver la versión actual?");
  confirmAlert(alert);
  await waitFor(() => expect(screen.queryByText("Cambios sin guardar")).toBeNull());
  expect(screen.queryByLabelText("Cantidad de Polo básico")).toBeNull();
  expect(screen.getByText(/2 × /)).toBeTruthy();
  alert.mockRestore();
});

test("a save without connection keeps the edits and a lost answer is checked by reading the order", async () => {
  mockEditItems.mockResolvedValueOnce({ success: false, error: { code: "SERVICE_UNAVAILABLE", message: "down" } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Quitar Gorra trucker" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("No se pudieron guardar los cambios. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
  // The answer is lost but the edit went through: reading the order shows the lines that were sent.
  mockEditItems.mockResolvedValueOnce({ success: false, error: { code: "NETWORK_ERROR", message: "lost" } });
  mockOrder = loweredOrder();
  await waitFor(() => expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeEnabled());
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" })); });
  expect(await screen.findByText("Cambios guardados.")).toBeTruthy();
  expect(screen.queryByLabelText("Cantidad de Polo básico")).toBeNull();
});

test("a lost answer on an order that did not change keeps the edits", async () => {
  mockEditItems.mockResolvedValue({ success: false, error: { code: "NETWORK_ERROR", message: "lost" } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  mockLoadFailed = false;
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("No se pudieron guardar los cambios. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
});

test("a save refused because the order shipped meanwhile reloads it and leaves edit mode", async () => {
  mockEditItems.mockResolvedValue({ success: false, error: { code: "DELIVERY_LOCKED", message: "locked" } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  mockOrder = { ...editableOrder(), deliveryStatus: "shipped", shippedAt: "2026-09-29T13:00:00.000Z" };
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("El pedido ya se envió; no se guardaron los cambios.")).toBeTruthy();
  expect(screen.queryByLabelText("Cantidad de Polo básico")).toBeNull();
  expect(screen.queryByRole("button", { name: "Editar productos" })).toBeNull();
});

test("a deactivated product keeps the edits and names the reason", async () => {
  mockEditItems.mockResolvedValue({ success: false, error: { code: "VARIANT_NOT_FOUND", message: "gone", variantId: poloVariantId } });
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("Este producto ya no se vende; puedes bajar la cantidad o quitarlo.")).toBeTruthy();
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
});

test("an empty or invalid quantity blocks saving with its message", async () => {
  const screen = await startEditing();
  fireEvent.changeText(screen.getByLabelText("Cantidad de Polo básico"), "0");
  expect(screen.getByText("Ingresa una cantidad de 1 a 9999.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
  fireEvent.changeText(screen.getByLabelText("Cantidad de Polo básico"), "3");
  expect(screen.queryByText("Ingresa una cantidad de 1 a 9999.")).toBeNull();
  expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();
});

const openOrderOf60 = () => { mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveredAt: null, paymentStatus: "pending", payments: [], total: { amount: 60, currency: "PEN" },
  paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 60, currency: "PEN" }, deliveryStatus: "pending", stockDeducted: false }; };

test("the disabled register button explains empty, non-numeric, zero and over-balance amounts", async () => {
  openOrderOf60();
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Registrar pago" }));
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  const register = () => screen.getAllByRole("button", { name: /^Registrar/ }).at(-1)!;
  for (const [typed, text] of [["", "Escribe el importe del pago."], ["abc", "Escribe solo números, con hasta dos decimales."], ["0", "El importe debe ser mayor que cero."],
    ["999", "Supera el saldo pendiente de S/ 60.00"]] as const) {
    fireEvent.changeText(screen.getByLabelText(/Monto/), typed);
    expect(screen.getByText(text)).toBeTruthy();
    expect(register()).toBeDisabled();
    expect(register().props.accessibilityHint.replace(/\s/g, " ")).toBe(text);
  }
  fireEvent.changeText(screen.getByLabelText(/Monto/), "60");
  expect(register()).toBeEnabled();
  expect(mockRegisterPayment).not.toHaveBeenCalled();
});

test("the register sheet exposes one close control to screen readers", async () => {
  openOrderOf60();
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Registrar pago" }));
  expect(screen.getAllByRole("button", { name: "Cerrar" })).toHaveLength(1);
});

test("an over-balance rejection shows the pending balance", async () => {
  openOrderOf60();
  mockRegisterPayment.mockResolvedValue({ success: false, error: { code: "PAYMENT_EXCEEDS_BALANCE", message: "x", balanceDue: { amount: 40, currency: "PEN" } } });
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Registrar pago" }));
  fireEvent.press(screen.getByRole("button", { name: /^Registrar S/ }));
  expect(await screen.findByText("El pago supera el saldo pendiente de S/ 40.00. Se actualizó el pedido.")).toBeTruthy();
  // The sheet closes, so it cannot offer to register the balance that no longer exists.
  expect(screen.queryByRole("radio", { name: /Pago completo/ })).toBeNull();
});

const reportOn = (balance: number) => { const reportId = "00000000-0000-4000-8000-000000000099";
  mockOrder = { ...initialOrder, status: "active", paymentStatus: balance > 0 ? "pending" : "paid", completedAt: null, total: { amount: 60, currency: "PEN" },
    paidAmount: { amount: 60 - balance, currency: "PEN" }, balanceDue: { amount: balance, currency: "PEN" }, deliveryStatus: "pending", stockDeducted: false,
    payments: [{ id: reportId, orderId: mockId, status: "reported", currency: "PEN", amount: null, method: null,
      data: { receiptImageId: "00000000-0000-4000-8000-000000000098", reportedAt: "2026-09-29T11:30:00.000Z", amountMismatch: null } }] }; };

test("approving a report above the balance shows the balance and disables «Confirmar pago»", async () => {
  reportOn(60);
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Revisar pago" }));
  fireEvent.changeText(screen.getAllByLabelText(/Importe recibido/)[0], "999");
  expect(screen.getByText("Supera el saldo pendiente de S/ 60.00")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Confirmar pago" })[0]).toBeDisabled();
  fireEvent.changeText(screen.getAllByLabelText(/Importe recibido/)[0], "60");
  expect(screen.getAllByRole("button", { name: "Confirmar pago" })[0]).toBeEnabled();
});

test("a report on a paid order cannot be approved, says to reject a repeated receipt, and can still be rejected", async () => {
  reportOn(0);
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Revisar pago" }));
  expect(screen.getByText("Este pedido ya está pagado. Si el comprobante repite un pago que ya registraste, recházalo: el motivo que escribas lo verá el comprador.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Confirmar pago" })[0]).toBeDisabled();
  expect(screen.getByRole("button", { name: "Rechazar" })).toBeEnabled();
});

const activeOrder = () => { mockOrder = { ...initialOrder, status: "active", deliveryStatus: "pending", completedAt: null, deliveredAt: null, checkoutEnabledAt: "2026-10-05T00:00:00.000Z" }; };
const noLinkCopy = "Para compartir este pedido, elige primero el link de tu tienda en Apariencia de la tienda.";

test("shows the link from the order without requesting checkout-link", async () => {
  activeOrder();
  mockOrder = { ...mockOrder, checkoutLink: { kind: "ready", url: linkUrl, sendUrl: null } };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(mockEnableCheckout).not.toHaveBeenCalled();
});

test("without a store link shows the one-sentence copy and no checkout-link request", async () => {
  activeOrder();
  mockOrder = { ...mockOrder, checkoutLink: { kind: "subdomain_required" } };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByText(noLinkCopy)).toBeTruthy();
  expect(screen.queryByText("Pendiente de confirmación del comprador")).toBeNull();
  expect(screen.getByRole("button", { name: "Ir a Apariencia de la tienda" })).toBeTruthy();
  for (let open = 0; open < 4; open++) await act(async () => { mockFocus(); });
  expect(mockEnableCheckout).not.toHaveBeenCalled();
});

test("after the store chooses its link in Apariencia, returning to the order shows the link without reopening it", async () => {
  activeOrder();
  mockOrder = { ...mockOrder, checkoutLink: { kind: "subdomain_required" } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText(noLinkCopy);
  mockOrder = { ...mockOrder, checkoutLink: { kind: "ready", url: linkUrl, sendUrl: null } };
  await act(async () => { mockFocus(); });
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(screen.queryByText(noLinkCopy)).toBeNull();
  expect(mockEnableCheckout).not.toHaveBeenCalled();
});

test("a write answer without the link keeps the last known one", async () => {
  activeOrder();
  mockOrder = { ...mockOrder, paymentStatus: "pending", balanceDue: { amount: 12, currency: "PEN" }, paidAmount: { amount: 0, currency: "PEN" }, payments: [], checkoutLink: { kind: "ready", url: linkUrl, sendUrl: null } };
  mockRegisterPayment.mockResolvedValue({ success: true, data: { order: { ...initialOrder, checkoutLink: undefined, status: "active", completedAt: null } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("button", { name: "Copiar enlace" });
  fireEvent.press(screen.getByRole("button", { name: "Registrar pago" }));
  fireEvent.press(screen.getByRole("button", { name: /^Registrar S/ }));
  await screen.findByText("Pago registrado.");
  expect(screen.getByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(mockEnableCheckout).not.toHaveBeenCalled();
});

test("requests checkout-link only when the order does not say whether there is a link", async () => {
  activeOrder();
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(mockEnableCheckout).toHaveBeenCalledTimes(1);
});

test("shows «Venta guardada.» after a new sale opens its detail", async () => {
  mockNotice = { id: mockId, shownTotal: { amount: 12, currency: "PEN" } };
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByText("Venta guardada.")).toBeTruthy();
  expect(announce.mock.calls.filter(([text]) => text === "Venta guardada.")).toHaveLength(1);
  screen.unmount();
  mockNotice = null;
  const history = render(<OrderDetailScreen />);
  await history.findByText("Completado");
  expect(history.queryByText("Venta guardada.")).toBeNull();
  announce.mockRestore();
});

test("a partly paid order reads «Por cobrar S/ 60.00» with what was received and the balance", async () => {
  mockOrder = { ...initialOrder, status: "active", completedAt: null, paymentStatus: "pending", total: { amount: 90, currency: "PEN" },
    paidAmount: { amount: 30, currency: "PEN" }, balanceDue: { amount: 60, currency: "PEN" }, deliveryStatus: "pending", stockDeducted: false };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByLabelText(/^Estado del pedido: Por cobrar S\/\s*60\.00, Por entregar$/)).toBeTruthy();
  expect(screen.getByText("Recibido")).toBeTruthy();
  expect(screen.getByText("Saldo")).toBeTruthy();
});

describe("state labels", () => {
  test.each([
    ["paid and pending", { status: "active", deliveryStatus: "pending" }, "Pagado, Por entregar"],
    ["paid and shipped", { status: "active", deliveryStatus: "shipped" }, "Pagado, Enviado"],
    ["completed alone", {}, "Completado"],
    ["cancelled alone", { status: "cancelled", cancelled: true, deliveryStatus: "pending" }, "Cancelado"],
  ] as const)("%s", async (_name, change, labels) => {
    mockOrder = { ...initialOrder, ...change };
    const screen = render(<OrderDetailScreen />);
    expect(await screen.findByLabelText(`Estado del pedido: ${labels}`)).toBeTruthy();
  });
});

describe("the fixed bar", () => {
  const paidHome = (change: Partial<OrderAggregateResponse> = {}): OrderAggregateResponse => ({ ...initialOrder, status: "active", completedAt: null, deliveredAt: null, deliveryStatus: "pending", ...change });

  test("a paid order marks the shipment next to what was paid", async () => {
    mockOrder = paidHome();
    const screen = render(<OrderDetailScreen />);
    expect(await screen.findByLabelText(/^Pagado: S\/\s*12\.00$/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Marcar como enviado" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Cobrar saldo" })).toBeNull();
  });

  test("a partly paid order ships from the bar and collects the balance from the Pago card", async () => {
    mockOrder = paidHome({ paymentStatus: "pending", paidAmount: { amount: 4, currency: "PEN" }, balanceDue: { amount: 8, currency: "PEN" }, stockDeducted: false });
    const screen = render(<OrderDetailScreen />);
    expect(await screen.findByLabelText(/^Falta cobrar: S\/\s*8\.00$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marcar como enviado" })).toBeEnabled();
    fireEvent.press(screen.getByRole("button", { name: "Cobrar saldo" }));
    expect(screen.getByRole("radio", { name: /Otro monto/ })).toBeTruthy();
  });

  test("with two reports the bar reviews the oldest and the other keeps its action in its row", async () => {
    const newer = "00000000-0000-4000-8000-000000000096";
    const pending = (paymentId: string, reportedAt: string) => ({ id: paymentId, orderId: mockId, status: "reported" as const, currency: "PEN" as const, amount: null, method: null,
      data: { receiptImageId: saleDocumentId, reportedAt, amountMismatch: null } });
    mockOrder = reportedOrder({ payments: [pending(newer, "2026-09-29T12:30:00.000Z"), pending(reportId, "2026-09-29T11:30:00.000Z")] });
    mockRejectPayment.mockResolvedValue({ kind: "unknown" });
    const screen = render(<OrderDetailScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Revisar pago" }));
    fireEvent.press(screen.getByRole("button", { name: "Rechazar" }));
    fireEvent.press(screen.getByRole("button", { name: "Rechazar comprobante" }));
    await waitFor(() => expect(mockRejectPayment).toHaveBeenCalledWith(mockId, reportId, null));
    screen.unmount();
    const again = render(<OrderDetailScreen />);
    await again.findByRole("button", { name: "Revisar pago" });
    fireEvent.press(again.getByRole("button", { name: "Revisar comprobante" }));
    fireEvent.press(again.getByRole("button", { name: "Rechazar" }));
    fireEvent.press(again.getByRole("button", { name: "Rechazar comprobante" }));
    await waitFor(() => expect(mockRejectPayment).toHaveBeenLastCalledWith(mockId, newer, null));
  });

  test("completed and cancelled orders have no bar", async () => {
    const completed = render(<OrderDetailScreen />);
    await completed.findByText("Completado");
    expect(completed.queryByLabelText(/^(Pagado|Falta cobrar|Por revisar): /)).toBeNull();
    completed.unmount();
    mockOrder = reportedOrder({ cancelled: true, status: "cancelled" });
    const cancelled = render(<OrderDetailScreen />);
    await cancelled.findByText("Cancelado");
    expect(cancelled.queryByLabelText(/^(Pagado|Falta cobrar|Por revisar): /)).toBeNull();
    expect(cancelled.queryByRole("button", { name: /^Revisar/ })).toBeNull();
  });

  test("editing the products replaces the bar and shows the estimate in Pago", async () => {
    const screen = await startEditing();
    expect(screen.queryByLabelText(/^Falta cobrar: /)).toBeNull();
    expect(screen.queryByRole("button", { name: "Registrar pago" })).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Quitar Gorra trucker" }));
    expect(screen.getByText("Subtotal · 3 unidades")).toBeTruthy();
    expect(screen.getByText("El total final se calcula al guardar con los precios vigentes.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Descartar cambios" }));
  });
});

describe("the ⋮ menu and the two buttons", () => {
  const ready = { kind: "ready" as const, url: linkUrl, sendUrl: "https://wa.me/51987654321?text=x" };
  const labelled = { method: "home", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, destination: { address: "Av. 1", country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima", instructions: null },
    pricing: { quotationId: mockId, rateId: mockId, optionId: mockId, settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null }, recordedBy: { kind: "buyer" } } as unknown as OrderAggregateResponse["delivery"];
  const active = { ...initialOrder, status: "active" as const, completedAt: null, deliveredAt: null, deliveryStatus: "pending" as const, checkoutLink: ready, buyerContact: { phone: "+51987654321", username: null } };
  const linkNames = (screen: ReturnType<typeof render>) => screen.getAllByRole("button").map(button => String(button.props.accessibilityLabel)).filter(name => /enlace|rótulo|internos|Cancelar/i.test(name));
  const platform = Platform.OS;
  afterEach(() => { Platform.OS = platform; });

  test("the menu adds share, open, internal details and cancel to Enviar and Copiar", async () => {
    mockOrder = active;
    const screen = render(<OrderDetailScreen />);
    await screen.findByRole("button", { name: "Copiar enlace" });
    expect(linkNames(screen)).toEqual(["Compartir enlace", "Abrir enlace", "Detalles internos", "Cancelar pedido", "Enviar enlace por WhatsApp a +51 987 654 321", "Copiar enlace"]);
  });

  test.each(["android", "ios"] as const)("on %s a home delivery prints the label first and Copiar moves to the menu", async (os) => {
    Platform.OS = os;
    mockOrder = { ...active, delivery: labelled };
    const screen = render(<OrderDetailScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Imprimir rótulo" }));
    expect(mockPrint.open).toHaveBeenCalledWith([{ id: mockId, number: 1001 }]);
    expect(linkNames(screen)).toEqual(["Copiar enlace", "Compartir enlace", "Abrir enlace", "Detalles internos", "Cancelar pedido", "Imprimir rótulo", "Enviar enlace por WhatsApp a +51 987 654 321"]);
  });

  test("a batch being printed reopens from the same button", async () => {
    Platform.OS = "android";
    mockPrint.active = true;
    mockOrder = { ...active, delivery: labelled };
    const screen = render(<OrderDetailScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Ver tanda de rótulos" }));
    expect(mockPrint.show).toHaveBeenCalled();
    expect(mockPrint.open).not.toHaveBeenCalled();
  });

  test("a shipped order cannot be cancelled from the menu", async () => {
    mockOrder = { ...active, deliveryStatus: "shipped" };
    const screen = render(<OrderDetailScreen />);
    await screen.findByRole("button", { name: "Detalles internos" });
    expect(screen.queryByRole("button", { name: "Cancelar pedido" })).toBeNull();
  });
});

test("the customer's phone calls them", async () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  mockOrder = { ...initialOrder, buyer: { name: "Ana", phone: "+51987654321", contactId: null } };
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("link", { name: "Llamar a +51 987 654 321" }));
  expect(open).toHaveBeenCalledWith("tel:+51987654321");
  open.mockRestore();
});

describe("an order with a live sale document", () => {
  test("keeps Editar productos available: a sale document does not freeze the products", async () => {
    mockOrder = { ...editableOrder(), taxSubmissionLock: { status: "issued" } };
    const screen = render(<OrderDetailScreen />);
    expect(await screen.findByRole("button", { name: "Editar productos" })).toBeTruthy();
    expect(screen.queryByText(/boleta o factura; los productos/)).toBeNull();
  });
  test("a shipped order shows its own note", async () => {
    mockOrder = { ...editableOrder(), taxSubmissionLock: { status: "issued" }, deliveryStatus: "shipped", shippedAt: "2026-09-29T13:00:00.000Z" };
    const screen = render(<OrderDetailScreen />);
    expect(await screen.findByText("El pedido ya se envió; los productos ya no se pueden cambiar.")).toBeTruthy();
  });
  test.each([
    ["issued", "Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla."],
    ["in_doubt", "Este pedido tiene boleta o factura. Cancelarlo no la anula. Escríbenos si necesitas anularla."],
  ] as const)("the cancel confirmation shows the same sale document line for issued and in doubt (%s)", async (status, line) => {
    mockOrder = { ...pendingCancellationOrder(), taxSubmissionLock: { status } };
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Productos");
    fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
    expect(alert.mock.calls.at(-1)?.[1]).toContain(`reabrir este pedido.\n\n${line}`);
    alert.mockRestore();
  });
  test("without a sale document the cancel confirmation has no sale document line", async () => {
    pendingCancellationOrder();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const screen = render(<OrderDetailScreen />);
    await screen.findByText("Productos");
    fireEvent.press(screen.getByRole("button", { name: "Cancelar pedido" }));
    expect(alert.mock.calls.at(-1)?.[1]).not.toContain("Factpro");
    alert.mockRestore();
  });
});

const pricingOf = (sale: number, tiers: [number, number][]) => ({ salePrice: money(sale), volumePrices: tiers.map(([minQuantity, price]) => ({ minQuantity, unitPrice: money(price) })) });
const stepUp = (screen: Awaited<ReturnType<typeof startEditing>>, times: number) => { for (let i = 0; i < times; i++) fireEvent.press(screen.getByRole("button", { name: "Aumentar cantidad de Polo básico" })); };

test("Editar productos estimates the tier price for a changed line and shows the estimate note", async () => {
  mockFindPrices.mockResolvedValue({ success: true, data: new Map([[poloVariantId, pricingOf(30, [[10, 24]])]]) });
  const screen = await startEditing();
  await waitFor(() => expect(mockFindPrices).toHaveBeenCalledWith([poloVariantId, gorraVariantId]));
  await act(async () => {});
  expect(screen.queryByText("El total final se calcula al guardar con los precios vigentes.")).toBeNull();
  stepUp(screen, 9);
  expect(screen.getByText(/12 × S\/\s?24\.00 = S\/\s?288\.00/)).toBeTruthy();
  expect(screen.getByText("El total final se calcula al guardar con los precios vigentes.")).toBeTruthy();
});

test("a line of a variant without tiers changed from 3 to 4 keeps its stored price in the estimate", async () => {
  mockFindPrices.mockResolvedValue({ success: true, data: new Map([[poloVariantId, pricingOf(35, [])]]) });
  const screen = await startEditing();
  await act(async () => {});
  stepUp(screen, 1);
  expect(screen.getByText(/4 × S\/\s?30\.00 = S\/\s?120\.00/)).toBeTruthy();
});

test("a line lowered from 12 to 5 of an inactive variant with a 10 tier estimates the sale price", async () => {
  mockOrder = { ...editableOrder(), items: [line(poloItemId, poloVariantId, "Polo básico", 12, 24), line(gorraItemId, gorraVariantId, "Gorra trucker", 1, 20)] };
  mockFindPrices.mockResolvedValue({ success: true, data: new Map([[poloVariantId, pricingOf(30, [[10, 24]])]]) });
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Editar productos" }));
  await act(async () => {});
  for (let i = 0; i < 7; i++) fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  expect(screen.getByText(/5 × S\/\s?30\.00 = S\/\s?150\.00/)).toBeTruthy();
});

test("a line whose tiers were removed keeps its stored price when lowered, and a failed prices read keeps stored prices", async () => {
  mockOrder = { ...editableOrder(), items: [line(poloItemId, poloVariantId, "Polo básico", 12, 24), line(gorraItemId, gorraVariantId, "Gorra trucker", 1, 20)] };
  mockFindPrices.mockResolvedValue({ success: false, error: { code: "SERVICE_UNAVAILABLE" } });
  const screen = render(<OrderDetailScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Editar productos" }));
  await act(async () => {});
  for (let i = 0; i < 7; i++) fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  expect(screen.getByText(/5 × S\/\s?24\.00 = S\/\s?120\.00/)).toBeTruthy();
  mockEditItems.mockResolvedValue({ success: true, data: { order: { ...editableOrder(), items: [line(poloItemId, poloVariantId, "Polo básico", 5, 24), line(gorraItemId, gorraVariantId, "Gorra trucker", 1, 20)], itemsTotal: money(140), total: money(140) },
    revisions: { items: savedRevision, customer: "C".repeat(43), delivery: "D".repeat(43) }, applied: ["items"], stockDue: null } });
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("Cambios guardados.")).toBeTruthy();
});

test("after saving, the notice names the stored total when it differs", async () => {
  mockFindPrices.mockResolvedValue({ success: true, data: new Map([[poloVariantId, pricingOf(30, [[10, 24]])]]) });
  const stored = { ...editableOrder(), items: [line(poloItemId, poloVariantId, "Polo básico", 12, 21), line(gorraItemId, gorraVariantId, "Gorra trucker", 1, 20)], itemsTotal: money(272), total: money(272) };
  mockEditItems.mockResolvedValue({ success: true, data: { order: stored, revisions: { items: savedRevision, customer: "C".repeat(43), delivery: "D".repeat(43) }, applied: ["items"], stockDue: null } });
  const screen = await startEditing();
  await act(async () => {});
  stepUp(screen, 9);
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  expect(await screen.findByText("Cambios guardados. El total quedó en S/ 272.00 con los precios vigentes.")).toBeTruthy();
});

test("shows Datos actuales del cliente when the current phone differs and sin celular when it is missing", async () => {
  mockOrder = { ...initialOrder, buyer: { name: "Rosa Díaz", phone: "+51977909427", contactId: null } };
  const customer = { id: mockId, name: "Carla Ríos", phone: "+51977909427", document: null };
  mockLoadCustomer.mockResolvedValue({ success: true, data: { customer } });
  const differs = render(<OrderDetailScreen />);
  expect(await differs.findByText("Datos actuales del cliente: Carla Ríos · +51 977 909 427")).toBeTruthy();
  expect(mockLoadCustomer).toHaveBeenCalledWith(mockId);
  differs.unmount();
  mockLoadCustomer.mockResolvedValue({ success: true, data: { customer: { ...customer, phone: null } } });
  const missing = render(<OrderDetailScreen />);
  expect(await missing.findByText("Datos actuales del cliente: Carla Ríos · sin celular")).toBeTruthy();
  missing.unmount();
  mockLoadCustomer.mockResolvedValue({ success: true, data: { customer: { ...customer, name: "Rosa Díaz" } } });
  const same = render(<OrderDetailScreen />);
  await same.findByLabelText("Comprador: Rosa Díaz");
  await waitFor(() => expect(mockLoadCustomer).toHaveBeenCalledTimes(3));
  expect(same.queryByText(/Datos actuales del cliente/)).toBeNull();
});

test("does not request the current customer for a Público general order", async () => {
  mockOrder = { ...initialOrder, buyer: null };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Público general");
  expect(mockLoadCustomer).not.toHaveBeenCalled();
});

test("a failed current customer request leaves the detail without the line", async () => {
  mockOrder = { ...initialOrder, buyer: { name: "Rosa Díaz", phone: "+51977909427", contactId: null } };
  mockLoadCustomer.mockResolvedValue({ success: false, error: { code: "NETWORK_ERROR" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByLabelText("Comprador: Rosa Díaz");
  await waitFor(() => expect(mockLoadCustomer).toHaveBeenCalled());
  expect(screen.queryByText(/Datos actuales del cliente/)).toBeNull();
});

test("labels payment rows with the method name and falls back to today's label when names cannot be read", async () => {
  const paymentId = "00000000-0000-4000-8000-000000000006";
  paymentNames.current = new Map([[paymentId, { kind: "cash", name: "Efectivo" }]]);
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByText("Efectivo")).toBeTruthy();
  expect(screen.queryByText("Billetera digital")).toBeNull();
  screen.unmount();
  // A payment without a method, or a names read that failed, keeps the label the aggregate gives.
  paymentNames.current = new Map([[paymentId, { kind: "digital_wallet", name: null }]]);
  const withoutMethod = render(<OrderDetailScreen />);
  expect(await withoutMethod.findByText("Billetera digital")).toBeTruthy();
  withoutMethod.unmount();
  paymentNames.current = null;
  const failed = render(<OrderDetailScreen />);
  expect(await failed.findByText("Billetera digital")).toBeTruthy();
});

test("registers a payment with the chosen method id, shows its name and keeps the open sheet when the request fails", async () => {
  const efectivo = cashMethod(1);
  const rosa = walletMethod(2, "Yape Rosa");
  resetPaymentChoices(loadedChoices([efectivo, rosa]));
  mockOrder = { ...initialOrder, status: "active", completedAt: null, paymentStatus: "pending", payments: [],
    paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 12, currency: "PEN" } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  fireEvent.press(screen.getByRole("button", { name: "Registrar pago" }));
  expect(screen.getByRole("radio", { name: "Efectivo" })).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
  fireEvent.press(screen.getByRole("radio", { name: "Yape Rosa" }));
  mockRegisterPayment.mockResolvedValueOnce({ success: false, error: { code: "NETWORK_ERROR", message: "off" } });
  fireEvent.press(screen.getByRole("button", { name: /^Registrar S/ }));
  await waitFor(() => expect(mockRegisterPayment).toHaveBeenCalledTimes(1));
  expect(mockRegisterPayment.mock.calls[0][1]).toMatchObject({ source: "manual", paymentMethodId: rosa.id, amount: { amount: 12, currency: "PEN" } });
  expect(mockRegisterPayment.mock.calls[0][1]).not.toHaveProperty("method");
  // The sheet stays open with the chosen method.
  expect(screen.getByRole("radio", { name: "Yape Rosa" })).toHaveProp("accessibilityState", expect.objectContaining({ checked: true }));
  const paidOrder = { ...mockOrder, status: "completed" as const, paymentStatus: "paid" as const, paidAmount: { amount: 12, currency: "PEN" as const }, balanceDue: { amount: 0, currency: "PEN" as const },
    payments: [{ id: "00000000-0000-4000-8000-000000001000", orderId: mockId, amount: { amount: 12, currency: "PEN" as const }, method: "digital_wallet" as const, walletProvider: "yape" as const, status: "confirmed" as const,
      data: { confirmedAt: "2026-09-29T12:00:00.000Z", confirmedBy: { kind: "legacy" as const }, evidence: { kind: "manual" as const } } }] };
  mockRegisterPayment.mockResolvedValueOnce({ success: true, data: { order: paidOrder } });
  fireEvent.press(screen.getByRole("button", { name: /^Registrar S/ }));
  expect(await screen.findByText("Yape Rosa")).toBeTruthy();
});

test("the order hides cancel and void and says who can void", async () => {
  mockPermissions = sellerPermissions;
  mockOrder = { ...initialOrder, status: "active", completedAt: null, deliveryStatus: "pending" };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Total");
  expect(screen.getByText("Si un pago tiene un error, pide a quien administra la tienda que lo anule.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Anular pago" })).toBeNull();
  expect(screen.queryByText("Anular pago")).toBeNull();
  expect(screen.queryByText("Cancelar pedido")).toBeNull();
  mockPermissions = null;
});

test("the payment card rows add up to the total with an order discount", async () => {
  mockOrder = { ...initialOrder, total: money(10.8), discounts: { lines: [], freeDelivery: null,
    order: { value: { kind: "percent", percent: 10 }, reason: null, givenBy: { userId: "seller", name: "Ana" }, amount: money(1.2) } } };
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  expect(screen.getByText(/−S\/\s?1\.20/)).toBeTruthy();
  expect(screen.getAllByText(/S\/\s?12\.00/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/S\/\s?10\.80/).length).toBeGreaterThan(0);
});

test("an edit refused for an invalid discount offers to remove the discounts", async () => {
  mockEditItems.mockResolvedValue({ success: false, error: { code: "INVALID_DISCOUNT" } });
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const screen = await startEditing();
  fireEvent.press(screen.getByRole("button", { name: "Disminuir cantidad de Polo básico" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar cambios" }));
  await waitFor(() => expect(alert).toHaveBeenCalled());
  expect(alert.mock.calls.at(-1)?.[0]).toBe("Revisa los descuentos");
  expect(alert.mock.calls.at(-1)?.[2]?.[1]?.text).toBe("Quitar descuentos");
  expect(screen.getByLabelText("Cantidad de Polo básico").props.value).toBe("2");
  alert.mockRestore();
});

const place = { branch: { id: "00000000-0000-4000-8000-0000000000e1", name: "Miraflores" },
  warehouse: { id: "00000000-0000-4000-8000-0000000000e2", name: "Surco" } };

test("a waiting order names its warehouse", async () => {
  mockOrder = waitingOrder({ place, items: [{ ...initialOrder.items[0]!, quantity: 4 }],
    stockDue: { kind: "waiting", shortItems: [{ variantId: camisaId, available: 3 }] } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByRole("header", { name: "Esperando stock en el almacén Surco" });
  expect(screen.getByText("Para enviar falta stock de Camisa (Talla: M) en el almacén Surco.")).toBeTruthy();
  expect(screen.getByText("Sale del almacén Surco")).toBeTruthy();
  expect(screen.getByText("· Miraflores")).toBeTruthy();
});

test("a deducted order says where its units left from, and one deducting where they are", async () => {
  mockOrder = waitingOrder({ place, stockDue: null, stockDeducted: true });
  const deducted = render(<OrderDetailScreen />);
  await deducted.findByText("Stock descontado del almacén Surco");
  deducted.unmount();
  mockOrder = waitingOrder({ place, stockDue: { kind: "deducting" } });
  const deducting = render(<OrderDetailScreen />);
  await deducting.findByText("Ya hay stock en el almacén Surco para este pedido; se descontará en menos de un minuto.");
});

test("an in-store order offers its ticket and the copy link", async () => {
  mockOrder = { ...initialOrder, inStore: true };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByRole("button", { name: "Copiar enlace" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Imprimir o compartir" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Imprimir o compartir" }));
  expect(screen.getByRole("button", { name: "Imprimir" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Compartir" })).toBeTruthy();
});

test("a cancelled in-store order still offers its ticket, and no link", async () => {
  mockOrder = { ...initialOrder, inStore: true, status: "cancelled", cancelled: true, cancelledAt: "2026-09-29T13:00:00.000Z" };
  const screen = render(<OrderDetailScreen />);
  expect(await screen.findByRole("button", { name: "Imprimir o compartir" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copiar enlace" })).toBeNull();
});

const chatUrl = "https://wa.me/51999?text=boleta";
const issuedDocument = { ...noTaxDocument, document: { kind: "consumer" as const, number: "B001-124", status: "issued" as const, voided: false },
  send: { line: "to_send" as const, at: null, sendUrl: chatUrl } };

test("the block and the button appear only for a document Yoyos issued", async () => {
  const opened = jest.spyOn(Linking, "openURL").mockRejectedValueOnce(new Error("no app")).mockResolvedValue(true);
  mockReadTaxDocument.mockResolvedValue({ success: true, data: issuedDocument });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Boleta B001-124");
  expect(screen.getByText("Envíale la boleta a tu cliente.")).toBeTruthy();

  // WhatsApp did not open: nothing is recorded.
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Enviar boleta" })); });
  expect(mockMarkHandedOver).not.toHaveBeenCalled();
  expect(screen.getByText("Envíale la boleta a tu cliente.")).toBeTruthy();

  mockReadTaxDocument.mockResolvedValue({ success: true, data: { ...issuedDocument, send: { ...issuedDocument.send, line: null } } });
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Enviar boleta" })); });
  expect(opened).toHaveBeenLastCalledWith(chatUrl);
  expect(mockMarkHandedOver).toHaveBeenCalledWith(mockId);
  expect(screen.queryByText("Envíale la boleta a tu cliente.")).toBeNull();
  expect(screen.getByRole("button", { name: "Enviar boleta" })).toBeTruthy();
  screen.unmount();

  // A document issued by hand, or none at all: the order as it was.
  mockReadTaxDocument.mockResolvedValue({ success: true, data: noTaxDocument });
  const manual = render(<OrderDetailScreen />);
  await manual.findByText("Productos");
  await waitFor(() => expect(mockReadTaxDocument).toHaveBeenCalled());
  expect(manual.queryByRole("button", { name: /^Enviar (boleta|factura)/ })).toBeNull();
  opened.mockRestore();
});

test.each([
  ["buyer_document_missing", "consumer", "No se emitió la boleta: el pedido pasa de S/ 700 y falta el documento del cliente. Emítela en la web."],
  ["business_data_missing", "business", "No se emitió la factura: falta el RUC o la razón social. Emítela en la web."],
  ["invoicing_unavailable", "consumer", "No se emitió la boleta: revisa tu facturación electrónica. Emítela en la web."],
  ["failed", "consumer", "No se pudo emitir la boleta. Emítela en la web."],
] as const)("each reason shows its line and its action: %s", async (reason, kind, line) => {
  mockReadTaxDocument.mockResolvedValue({ success: true, data: { ...noTaxDocument, notIssued: { kind, reason } } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText(line);
  expect(screen.queryByRole("button", { name: /^Enviar (boleta|factura)/ })).toBeNull();
});

test("an order whose document cannot be read is shown without it", async () => {
  mockReadTaxDocument.mockResolvedValue({ success: false, error: { code: "UNAVAILABLE", message: "offline" } });
  const screen = render(<OrderDetailScreen />);
  await screen.findByText("Productos");
  await waitFor(() => expect(mockReadTaxDocument).toHaveBeenCalledWith(mockId));
  expect(screen.queryByText(/boleta|factura/i)).toBeNull();
});

test("an order that is not delivered and a person who cannot see documents ask for none", async () => {
  mockOrder = { ...mockOrder, deliveryStatus: "pending" };
  const pending = render(<OrderDetailScreen />);
  await pending.findByText("Productos");
  pending.unmount();
  mockOrder = initialOrder;
  mockPermissions = sellerPermissions.filter((permission) => permission !== "sale_documents.issue");
  const without = render(<OrderDetailScreen />);
  await without.findByText("Productos");
  expect(mockReadTaxDocument).not.toHaveBeenCalled();
  mockPermissions = null;
});
