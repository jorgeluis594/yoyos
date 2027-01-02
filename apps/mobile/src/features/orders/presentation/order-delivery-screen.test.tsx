import { sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import { StyleSheet } from "react-native";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ok, err } from "@shared/functional";
import { orders } from "@mobile/features/orders/composition";
import { deliverySettings } from "@mobile/features/delivery-settings/composition";
import OrderDeliveryScreen from "@mobile/features/orders/presentation/order-delivery-screen";
import i18n from "@mobile/i18n";
import { titleCase, type District } from "@shared/locations";
import { peruPlaces } from "@shared/countries/peru/places";
const { getDistrict, getProvinces, departments, provinceLabel } = peruPlaces;
const mockId = "00000000-0000-4000-8000-000000000003";
const mockBack = jest.fn();
const mockPush = jest.fn();
let mockFocus: () => void;
const mockShowConfirmation = jest.fn();
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (...args: unknown[]) => mockShowConfirmation(...args) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack, push: mockPush }), useLocalSearchParams: () => ({ id: mockId }),
  useFocusEffect: (callback: () => void) => { mockFocus = callback; jest.requireActual("react").useEffect(callback, [callback]); } }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { loadOrderAggregate: jest.fn(), setDelivery: jest.fn() } }));
jest.mock("@mobile/features/delivery-settings/composition", () => ({ deliverySettings: { get: jest.fn(), createQuotation: jest.fn() } }));
let mockPermissions: readonly string[] | null = null;
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", permissions: mockPermissions ?? jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, company: { id: "company", country: "PE" } } }) }));
jest.mock("react-native-screens/experimental", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children, onPressAction }: { children: React.ReactNode; onPressAction: (event: { nativeEvent: { event: string } }) => void }) =>
    <View {...{ onValueChange: (index: number) => onPressAction({ nativeEvent: { event: String(index) } }) }}>{children}</View> };
});
jest.mock("@expo/ui", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Picker = ({ onValueChange, children, testID }: { onValueChange: (value: number) => void; children: React.ReactNode; testID?: string }) => <View testID={testID} accessible accessibilityRole="adjustable" {...{ onValueChange }}>{children}</View>;
  Picker.Item = function PickerItem() { return null; };
  return { Host: View, Picker };
});
const initialOrder: OrderAggregateResponse = { revisions: { items: "A".repeat(43) }, taxSubmissionLock: null, id: mockId, companyId: "00000000-0000-4000-8000-000000000001", sellerId: "seller",
  number: 1001, buyerContact: null, buyer: null, source: "manual", checkoutEnabledAt: null, checkoutConfirmedAt: null, scheduledDispatchDate: null, shippedAt: null, deliveredAt: "2026-09-29T12:00:00.000Z", deliveredBy: null, shippedByVoucher: null, createdAt: "2026-09-29T11:00:00.000Z", completedAt: "2026-09-29T12:00:00.000Z", cancelledAt: null, stockDeductedAt: null,
  status: "completed", paymentStatus: "paid", paidAmount: { amount: 12, currency: "PEN" },
  balanceDue: { amount: 0, currency: "PEN" }, overpaidAmount: { amount: 0, currency: "PEN" }, cancelled: false,
  delivery: null, deliveryStatus: "delivered", stockDeducted: true, stockDue: null, itemsTotal: { amount: 12, currency: "PEN" },
  deliveryCost: { amount: 0, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, extraFeeCharge: { amount: 0, currency: "PEN" }, total: { amount: 12, currency: "PEN" },
  payments: [{ id: "00000000-0000-4000-8000-000000000006", orderId: mockId, amount: { amount: 12, currency: "PEN" },
    status: "confirmed", method: "digital_wallet", data: { confirmedAt: "2026-09-29T12:00:00.000Z", confirmedBy: { kind: "seller", userId: "seller" }, evidence: { kind: "manual" } } }],
  items: [{ id: "00000000-0000-4000-8000-000000000005", variantId: "00000000-0000-4000-8000-000000000002",
    productName: "Camisa", variantAttributes: { Talla: "M" }, sku: null, quantity: 1,
    unitPrice: { amount: 12, currency: "PEN" }, subtotal: { amount: 12, currency: "PEN" }, mentionedPrice: null }] };

const load = jest.mocked(orders.loadOrderAggregate);
const save = jest.mocked(orders.setDelivery);
const getSettings = jest.mocked(deliverySettings.get);
const quote = jest.mocked(deliverySettings.createQuotation);
const firstRate = { optionId: "00000000-0000-4000-8000-000000000060", id: "00000000-0000-4000-8000-000000000030", method: "home" as const, name: "Standard", zoneName: "Lima", price: { amount: 8, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null };
const secondRate = { ...firstRate, optionId: "00000000-0000-4000-8000-000000000061", name: "Express", id: "00000000-0000-4000-8000-000000000031", price: { amount: 12, currency: "PEN" as const } };
const agencyRate = { ...firstRate, optionId: "00000000-0000-4000-8000-000000000062", name: "Courier", id: "00000000-0000-4000-8000-000000000032", method: "agency" as const, price: { amount: 0, currency: "PEN" as const },
  agencies: [{ id: "00000000-0000-4000-8000-000000000040", name: "Branch", address: "Av. Test 123", courier: { id: "00000000-0000-4000-8000-000000000041", name: "Shalom" },
    location: { country: "PE" as const, districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" } }] };
const quotation = { id: "00000000-0000-4000-8000-000000000033", districtCode: "150122", rates: [firstRate, secondRate, agencyRate] };
const point = { name: "Pickup", address: "Current address", instructions: "Ask for Ana" };
const pending: OrderAggregateResponse = { ...initialOrder, status: "active", deliveryStatus: "pending", completedAt: null,
  buyer: { contactId: "00000000-0000-4000-8000-000000000004", name: "Customer", phone: "555001" } };
beforeEach(() => {
  mockPermissions = null;
  mockShowConfirmation.mockReset();
  load.mockReset(); save.mockReset(); getSettings.mockReset(); quote.mockReset(); quote.mockResolvedValue(ok(quotation)); mockBack.mockReset(); mockPush.mockReset();
  load.mockResolvedValue(ok(pending)); getSettings.mockResolvedValue(ok({ version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: point } }));
});
const pickPlace = (screen: ReturnType<typeof render>, level: "department" | "province" | "district", name: string) => {
  fireEvent(screen.getByTestId(`delivery-${level}`), "focus");
  fireEvent.press(screen.getByRole("menuitem", { name }));
};
function pickDistrict(screen: ReturnType<typeof render>, district: District) {
  // Emptying first makes a repeated choice clear the levels below, so it quotes again.
  fireEvent.changeText(screen.getByTestId("delivery-department"), "");
  pickPlace(screen, "department", titleCase(departments.find(item => item.code === district.departmentCode)!.name));
  pickPlace(screen, "province", provinceLabel(district.provinceCode, getProvinces(district.departmentCode).find(item => item.code === district.provinceCode)!.name));
  pickPlace(screen, "district", titleCase(district.name));
}
test("recipient can differ from buyer; unavailable save preserves data and confirmed aggregate returns to detail", async () => {
  save.mockResolvedValueOnce(err({ code: "DELIVERY_UNAVAILABLE", message: "private" })).mockResolvedValueOnce(ok({ ...pending,
    delivery: { method: "store", recipient: { name: "Recipient", phone: "555002", identity: { kind: "absent" } }, pickupPoint: point, settingsVersion: 1, recordedBy: { kind: "seller", userId: "server-author" } },
    deliveryCost: { amount: 3, currency: "PEN" }, deliveryCharge: { amount: 3, currency: "PEN" }, total: { amount: 15, currency: "PEN" } }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  expect(screen.getByLabelText("Nombre del destinatario *").props.value).toBe("Customer");
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
  fireEvent.changeText(screen.getByLabelText("Teléfono del destinatario *"), "555002");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await screen.findByText(/No se pudo determinar/);
  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Nombre del destinatario *").props.value).toBe("Recipient");
  expect(screen.queryByText("private")).toBeNull();
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenLastCalledWith(mockId, { delivery: { method: "store", recipient: { name: "Recipient", phone: "555002", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" }, freeDeliveryLoss: "refuse", scheduledDispatchDate: null });
});
test("saving a covering delivery with short stock returns to the detail without any stock message (the detail shows the notice)", async () => {
  const waiting: OrderAggregateResponse = { ...pending, stockDeducted: false, paymentStatus: "paid",
    stockDue: { kind: "waiting", shortItems: [{ variantId: pending.items[0]!.variantId, available: 0 }] },
    delivery: { method: "store", recipient: { name: "Customer", phone: "555001", identity: { kind: "absent" } }, pickupPoint: point, settingsVersion: 1, recordedBy: { kind: "seller", userId: "seller" } } };
  save.mockResolvedValueOnce(ok(waiting));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/No hay stock suficiente/)).toBeNull();
  expect(screen.queryByText(/Ya no hay stock suficiente/)).toBeNull();
});

test("validation requires recipient and selected document; values preserve leading zeros and language changes", async () => {
  save.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), " ");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await screen.findByText(/Completa el nombre/);
  expect(screen.getByLabelText("Nombre del destinatario *").props.accessibilityHint).toMatch(/Completa el nombre/);
  expect(save).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
  fireEvent(screen.getByTestId("delivery-document-type"), "valueChange", 2);
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(screen.getByLabelText("Número de documento *").props.accessibilityHint).toMatch(/Completa el nombre/));
  expect(save).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText("Número de documento *"), "00-A123");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await screen.findByText(/No se pudo guardar la entrega/);
  expect(screen.getByLabelText("Nombre del destinatario *").props.accessibilityHint).toBeUndefined();
  expect(screen.getByLabelText("Número de documento *").props.accessibilityHint).toBeUndefined();
  expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ delivery: expect.objectContaining({ recipient: expect.objectContaining({ identity: { kind: "document", documentType: "passport", document: "00-A123" } }) }) }));
  await act(async () => { await i18n.changeLanguage("pt-BR"); });
  try {
    expect(screen.getByText(/Não foi possível salvar a entrega/)).toBeTruthy();
    expect(screen.getByLabelText("Número do documento *").props.value).toBe("00-A123");
    expect(load).toHaveBeenCalledTimes(1);
  } finally { screen.unmount(); await act(async () => { await i18n.changeLanguage("es"); }); }
});
test("pending save guards duplicate taps, and a state race locks edits without navigating", async () => {
  let finish: ((result: Awaited<ReturnType<typeof orders.setDelivery>>) => void) | undefined;
  save.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  fireEvent.press(screen.getByText("Guardar entrega")); fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("button", { name: "Guardar entrega" }).props.accessibilityState.disabled).toBe(true);
  await act(async () => { finish?.(err({ code: "DELIVERY_LOCKED", message: "already shipped" })); });
  expect(screen.queryByText("Guardar entrega")).toBeNull();
  expect(screen.getAllByText(/ya no se puede editar/).length).toBeGreaterThan(0);
  expect(mockBack).not.toHaveBeenCalled();
});
test.each(["shipped", "delivered"] as const)("direct route to %s order exposes no delivery editor", async deliveryStatus => {
  load.mockResolvedValue(ok({ ...pending, deliveryStatus }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByText(/ya no se puede editar/);
  expect(screen.queryByText("Guardar entrega")).toBeNull(); expect(save).not.toHaveBeenCalled();
});
test("disabled store points to configuration and failed settings read never becomes editable defaults", async () => {
  getSettings.mockResolvedValueOnce(ok({ version: 0, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false, pickupPoint: null } }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByText(/no está habilitad/);
  expect(screen.queryByText("Guardar entrega")).toBeNull();
  fireEvent.press(screen.getByText("Configurar modalidades")); expect(mockPush).toHaveBeenCalledWith("/settings/delivery");
  screen.unmount();
  getSettings.mockResolvedValueOnce(err({ code: "INVALID_RESPONSE", message: "malformed" }));
  const failed = render(<OrderDeliveryScreen />);
  await failed.findByText("No se pudo cargar la entrega");
  expect(failed.queryByText("Configurar modalidades")).toBeNull();
  expect(failed.queryByText("Guardar entrega")).toBeNull();
});

test("cancelled orders expose no editor even when delivery remains pending", async () => {
  load.mockResolvedValue(ok({ ...pending, status: "cancelled", cancelled: true }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByText(/ya no se puede editar/);
  expect(screen.queryByText("Guardar entrega")).toBeNull(); expect(save).not.toHaveBeenCalled();
});

test("returning from configuration refreshes availability and point without erasing recipient draft", async () => {
  getSettings.mockResolvedValueOnce(ok({ version: 0, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: false, pickupPoint: null } }))
    .mockResolvedValueOnce(ok({ version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: point } }))
    .mockResolvedValueOnce(ok({ version: 2, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: { ...point, address: "Updated" } } }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByText("Configurar modalidades");
  await act(async () => { mockFocus(); });
  await screen.findByText("Guardar entrega");
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "My draft");
  await act(async () => { mockFocus(); });
  await screen.findByText("Updated");
  expect(screen.getByLabelText("Nombre del destinatario *").props.value).toBe("My draft");
  expect(load).toHaveBeenCalledTimes(1);
});

const allMethods = { version: 1, agency: { enabled: true }, couriers: [{ id: "00000000-0000-4000-8000-000000000011", courierId: "00000000-0000-4000-8000-000000000101", name: "Courier", enabled: true }],
  home: { enabled: true }, store: { enabled: true as const, pickupPoint: point } };
const radio = (screen: ReturnType<typeof render>, name: RegExp) => screen.getByRole("radio", { name });
const choose = (screen: ReturnType<typeof render>, name: RegExp) => fireEvent.press(radio(screen, name));
const saveButton = (screen: ReturnType<typeof render>) => screen.getByRole("button", { name: "Guardar entrega" });
const pickup = () => new RegExp(`^${i18n.t("pickupStoreTitle")}`);
function selectDistrict(screen: ReturnType<typeof render>, code = "150122") {
  const edit = screen.queryByRole("button", { name: /^Distrito:/ });
  if (edit) fireEvent.press(edit);
  const district = getDistrict(code)!;
  pickDistrict(screen, district);
}

test("shows the fee line in the delivery assignment footer and the total with a prepaid fee", async () => {
  const fee = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment: "prepaid" as const };
  quote.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, extraFee: fee }, { ...secondRate, extraFee: { ...fee, payment: "at_destination" as const } }] }));
  getSettings.mockResolvedValue(ok(allMethods));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  choose(screen, /^Standard/);
  const lines = screen.getByTestId("delivery-footer-amounts");
  expect(StyleSheet.flatten(lines.props.style).flexDirection).toBeUndefined();
  expect(within(lines).getByText(/Entrega:\sS\/\s8\.00/)).toBeTruthy();
  expect(within(lines).getByText(/Embalaje:\sS\/\s5\.00$/)).toBeTruthy();
  expect(screen.getByText(/Total:\sS\/\s25\.00/)).toBeTruthy();
  choose(screen, /^Express/);
  expect(within(lines).getByText(/Embalaje:\sS\/\s5\.00 · Pago en destino/)).toBeTruthy();
  expect(screen.getByText(/Total:\sS\/\s24\.00/)).toBeTruthy();
});

test("each option shows only its amount on the right, whole, and how it is paid under its name", async () => {
  const fee = { name: "Embalaje", amount: { amount: 5, currency: "PEN" as const }, payment: "at_destination" as const };
  const terms = { id: mockId, name: "Gratis desde 10", minimum: { amount: 10, currency: "PEN" as const }, zones: { kind: "all" as const } };
  quote.mockResolvedValue(ok({ ...quotation, freeDeliveries: [terms], rates: [
    { ...firstRate, deliveryPayment: "at_destination" as const, extraFee: fee, dispatch: { days: ["2026-12-28"], transitDays: 2 } }, secondRate,
    { ...firstRate, optionId: "00000000-0000-4000-8000-000000000063", id: "00000000-0000-4000-8000-000000000034", name: "Por cotizar", price: null, deliveryPayment: "at_destination" as const }] } as never));
  getSettings.mockResolvedValue(ok(allMethods));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  const standard = within(await screen.findByRole("radio", { name: /^Standard/ }));
  const amount = standard.getByText(/^S\/\s8\.00$/);
  expect(amount.props.numberOfLines).toBe(1);
  expect(StyleSheet.flatten(amount.props.style).flexShrink).toBe(0);
  expect(standard.getByText("Pago en destino")).toBeTruthy();
  expect(standard.getByText(/^Embalaje.*S\/\s5\.00.*destino/)).toBeTruthy();
  expect(radio(screen, /^Standard/).props.accessibilityLabel).toMatch(/^Standard.*S\/\s8\.00.*Pago en destino.*Embalaje/);
  const express = within(radio(screen, /^Express/));
  expect(express.getByText("Gratis")).toBeTruthy();
  expect(express.getByText(/^Antes S\/\s12\.00$/)).toBeTruthy();
  expect(within(radio(screen, /^Por cotizar/)).getByText("Se paga en destino")).toBeTruthy();
});

test("seller chooses one home rate, sees products plus one charge, and editing recipient or street does not requote", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  save.mockResolvedValue(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  expect(quote).not.toHaveBeenCalled();
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Express/ });
  choose(screen, /^Express/);
  expect(screen.getByText(/Productos:\sS\/\s12\.00/)).toBeTruthy();
  expect(screen.getByText(/Entrega:\sS\/\s12\.00/)).toBeTruthy();
  expect(screen.getByText(/Total:\sS\/\s24\.00/)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Final street");
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
  fireEvent.changeText(screen.getByLabelText("Indicaciones de entrega (opcional)"), "Side door");
  expect(quote).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Cobrar el costo de entrega al cliente")).toBeNull();
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(mockId, { delivery: { method: "home", rateId: secondRate.id,
    recipient: { name: "Recipient", phone: "555001", identity: { kind: "absent" } },
    destination: { districtCode: "150122", address: "Final street", instructions: "Side door" } }, expectedPrice: secondRate.price, freeDeliveryLoss: "refuse", scheduledDispatchDate: null });
});

test("agency selects district and explicit zero rate without operational fields, and still requires identity", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  save.mockResolvedValue(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Courier/ });
  choose(screen, /^Courier,/);
  fireEvent.press(screen.getByText("Guardar entrega"));
  await screen.findByText("Escribe el documento de quien recibe.");
  expect(save).not.toHaveBeenCalled();
  fireEvent(screen.getByTestId("delivery-document-type"), "valueChange", 1);
  fireEvent.changeText(screen.getByLabelText("Número de documento *"), "00-A001");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  // A rate with a single eligible agency selects it.
  expect(save).toHaveBeenCalledWith(mockId, { delivery: { method: "agency", districtCode: "150122", rateId: agencyRate.id, agencyId: agencyRate.agencies[0].id,
    recipient: { name: "Customer", phone: "555001", identity: { kind: "document", documentType: "passport", document: "00-A001" } } }, expectedPrice: agencyRate.price, freeDeliveryLoss: "refuse", scheduledDispatchDate: null });
});

test("an agency rate with several agencies requires choosing one before saving", async () => {
  const second = { ...agencyRate.agencies[0], id: "00000000-0000-4000-8000-000000000042", name: "Second branch" };
  quote.mockResolvedValueOnce(ok({ ...quotation, rates: [{ ...agencyRate, agencies: [agencyRate.agencies[0], second] }] }));
  getSettings.mockResolvedValue(ok(allMethods));
  save.mockResolvedValue(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Courier/ });
  choose(screen, /^Courier,/);
  fireEvent(screen.getByTestId("delivery-document-type"), "valueChange", 1);
  fireEvent.changeText(screen.getByLabelText("Número de documento *"), "00-A001");
  fireEvent.press(screen.getByText("Guardar entrega"));
  expect(save).not.toHaveBeenCalled();
  choose(screen, /^Second branch/);
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ delivery: expect.objectContaining({ method: "agency", agencyId: second.id }) })));
});

test("a late shipping quotation cannot restore a charge after switching to pickup", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  let finish: ((value: Awaited<ReturnType<typeof deliverySettings.createQuotation>>) => void) | undefined;
  quote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByText("Consultando envíos…");
  choose(screen, pickup());
  await act(async () => { finish?.(ok(quotation)); });
  expect(radio(screen, pickup()).props.accessibilityState.checked).toBe(true);
  expect(screen.getByText(/Entrega:\sS\/\s0\.00/)).toBeTruthy();
  expect(screen.getByText(/Total:\sS\/\s12\.00/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Guardar entrega" }).props.accessibilityState.disabled).toBe(false);
});

test("missing coverage and technical failure never display a free shipping charge and allow explicit retry", async () => {
  getSettings.mockResolvedValue(ok({ ...allMethods, store: { enabled: false, pickupPoint: null } }));
  quote.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "private" })).mockResolvedValueOnce(ok({ ...quotation, rates: [] }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByText("No pudimos consultar los envíos.");
  expect(screen.queryByText(/Entrega:\sS\/\s0\.00/)).toBeNull();
  expect(screen.queryByText("private")).toBeNull();
  fireEvent.press(screen.getByText("Reintentar"));
  await screen.findByText(/No hay envíos para/);
  expect(screen.queryByText(/Entrega:\sS\/\s0\.00/)).toBeNull();
  fireEvent.press(saveButton(screen));
  expect(screen.getByText("Elige un envío.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

test("saving without a district and without store pickup asks to choose a delivery", async () => {
  getSettings.mockResolvedValue(ok({ ...allMethods, store: { enabled: false, pickupPoint: null } }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  fireEvent.press(saveButton(screen));
  expect(screen.getByText("Elige un envío.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

test("a changed price preserves the form and requires a new rate choice before reconfirming", async () => {
  getSettings.mockResolvedValueOnce(ok(allMethods)).mockResolvedValue(ok({ ...allMethods, version: 2 }));
  quote.mockResolvedValueOnce(ok(quotation)).mockResolvedValueOnce(ok({ ...quotation, rates: [{ ...firstRate,
    id: "00000000-0000-4000-8000-000000000034", price: { amount: 10, currency: "PEN" } }, { ...secondRate, id: "00000000-0000-4000-8000-000000000035", price: { amount: 11, currency: "PEN" } }] }));
  save.mockResolvedValueOnce(err({ code: "TOTAL_CHANGED", message: "private", currentPrice: { amount: 10, currency: "PEN" } })).mockResolvedValueOnce(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  choose(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Preserved");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await screen.findByText(/La tarifa cambió/);
  await waitFor(() => expect(quote).toHaveBeenCalledTimes(2));
  await screen.findByRole("radio", { name: /^Standard.*10\.00/ });
  expect(radio(screen, /^Standard/).props.accessibilityState.checked).toBe(false);
  choose(screen, /^Standard/);
  expect(screen.getByLabelText("Dirección de entrega *").props.value).toBe("Preserved");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenLastCalledWith(mockId, expect.objectContaining({ expectedPrice: { amount: 10, currency: "PEN" } }));
});

test("a late quotation for the previous district cannot replace current options", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  let finish: ((value: Awaited<ReturnType<typeof deliverySettings.createQuotation>>) => void) | undefined;
  quote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(ok({ ...quotation, districtCode: "040110", rates: [secondRate] }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByText("Consultando envíos…");
  selectDistrict(screen, "040110");
  await screen.findByRole("radio", { name: /^Express/ });
  choose(screen, /^Express/);
  await act(async () => { finish?.(ok(quotation)); });
  expect(screen.getByText(/Entrega:\sS\/\s12\.00/)).toBeTruthy();
  expect(screen.getByText("MIRAFLORES · AREQUIPA · AREQUIPA")).toBeTruthy();
  expect(quote).toHaveBeenCalledTimes(2);
});

test("reselecting the destination requires fresh rates instead of reviving an older quotation", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  save.mockResolvedValue(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  choose(screen, /^Standard/);
  fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Street");
  let finish: ((result: Awaited<ReturnType<typeof deliverySettings.createQuotation>>) => void) | undefined;
  quote.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  selectDistrict(screen);
  await waitFor(() => expect(quote).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("radio", { name: /^Standard/ })).toBeNull();
  expect(saveButton(screen)).toBeDisabled();
  const fresh = { ...firstRate, id: "00000000-0000-4000-8000-000000000039" };
  await act(async () => { finish?.(ok({ ...quotation, rates: [fresh, secondRate] })); });
  fireEvent.press(saveButton(screen));
  await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ delivery: expect.objectContaining({ rateId: fresh.id }) })));
});

test("chosen district collapses to an editable summary without losing the selected rate or recipient", async () => {
  getSettings.mockResolvedValue(ok(allMethods));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Courier/ });
  choose(screen, /^Courier,/);
  expect(screen.queryByTestId("delivery-department")).toBeNull();
  expect(screen.getByRole("button", { name: /^Distrito:/ })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^Distrito:/ }));
  expect(screen.getByTestId("delivery-department")).toBeTruthy();
  expect(screen.getByLabelText("Nombre del destinatario *").props.value).toBe("Customer");
  expect(screen.getByRole("button", { name: "Guardar entrega" })).toBeEnabled();
  expect(quote).toHaveBeenCalledTimes(1);
});

test("a single rate for the district is selected", async () => {
  getSettings.mockResolvedValue(ok({ ...allMethods, store: { enabled: false, pickupPoint: null } }));
  save.mockResolvedValue(ok(pending));
  quote.mockResolvedValue(ok({ ...quotation, rates: [firstRate] }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await waitFor(() => expect(screen.getByText(/Entrega:\sS\/\s8\.00/)).toBeTruthy());
  fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Final street");
  fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ expectedPrice: firstRate.price, delivery: expect.objectContaining({ rateId: firstRate.id }) }));
});

describe("an order with a live sale document", () => {
  const withSaleDocument: OrderAggregateResponse = { ...pending, taxSubmissionLock: { status: "issued" } };
  test("keeps the whole delivery editable and quotes it again: a sale document does not freeze the order", async () => {
    load.mockResolvedValue(ok(withSaleDocument)); getSettings.mockResolvedValue(ok(allMethods));
    quote.mockResolvedValue(ok({ ...quotation, rates: [firstRate] }));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByLabelText("Nombre del destinatario *");
    expect(screen.queryByText(/boleta o factura/)).toBeNull();
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard/ });
    expect(radio(screen, /^Standard/).props.accessibilityState.disabled).toBe(false);
    expect(quote).toHaveBeenCalled();
  });
  test("an order issued without a delivery gets one and saves it with the new quote", async () => {
    load.mockResolvedValue(ok({ ...withSaleDocument, delivery: null, deliveryCost: { amount: 0, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" } }));
    getSettings.mockResolvedValue(ok(allMethods)); save.mockResolvedValue(ok(withSaleDocument));
    quote.mockResolvedValue(ok({ ...quotation, rates: [firstRate] }));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByText("Asignar entrega");
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard/ });
    choose(screen, /^Standard/);
    await waitFor(() => expect(screen.getByText(/Entrega:\sS\/\s8\.00/)).toBeTruthy());
    fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Final street");
    fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
    fireEvent.press(screen.getByText("Guardar entrega"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ expectedPrice: firstRate.price, delivery: expect.objectContaining({ rateId: firstRate.id }) }));
  });
});

test("a seller is told the delivery mode is not enabled and to ask the administrator, also on a refused save", async () => {
  mockPermissions = sellerPermissions;
  const text = "La modalidad de entrega no está habilitada. Pídeselo a quien administra la tienda.";
  const settings = { version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true, pickupPoint: point } };
  const none = { ...settings, version: 2, store: { enabled: false as const, pickupPoint: null } };
  save.mockResolvedValue(err({ code: "DELIVERY_METHOD_DISABLED", message: "Disabled" }));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  getSettings.mockResolvedValue(ok(none));
  fireEvent.press(screen.getByRole("button", { name: "Guardar entrega" }));
  await waitFor(() => expect(screen.getAllByText(text)).toHaveLength(2));
  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(screen.queryByText(/Revisa la configuración/)).toBeNull();
});

test("losing the free delivery asks before saving", async () => {
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  save.mockResolvedValueOnce(err({ code: "FREE_DELIVERY_LOST", message: "private", freeDeliveryLoss: { reason: "minimum",
    minimum: pen(20), products: pen(12), deliveryCharge: pen(8), total: pen(20) } })).mockResolvedValueOnce(ok(pending));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  fireEvent.press(screen.getByText("Guardar entrega"));
  await waitFor(() => expect(mockShowConfirmation).toHaveBeenCalledTimes(1));
  expect(mockBack).not.toHaveBeenCalled();
  expect(save).toHaveBeenLastCalledWith(mockId, expect.objectContaining({ freeDeliveryLoss: "refuse" }));
  const question = mockShowConfirmation.mock.calls[0]![0] as { title: string; confirmLabel: string; onConfirm: () => void };
  expect(question).toMatchObject({ title: "Este pedido pierde la entrega gratis", confirmLabel: "Guardar y cobrar entrega" });
  act(() => question.onConfirm());
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenLastCalledWith(mockId, expect.objectContaining({ freeDeliveryLoss: "accept" }));
});

test("the rows add up to the total with an order discount", async () => {
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  load.mockResolvedValue(ok({ ...pending, total: pen(10.8), discounts: { lines: [], freeDelivery: null,
    order: { value: { kind: "percent", percent: 10 }, reason: null, givenBy: { userId: "seller", name: "Ana" }, amount: pen(1.2) } } }));
  quote.mockResolvedValue(ok({ ...quotation, rates: [firstRate] }));
  getSettings.mockResolvedValue(ok(allMethods));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: /^Standard/ });
  choose(screen, /^Standard/);
  const amounts = within(screen.getByTestId("delivery-footer-amounts"));
  expect(amounts.getByText(/12\.00/)).toBeTruthy();
  expect(amounts.getByText(/−S\/\s?1\.20/)).toBeTruthy();
  expect(amounts.getByText(/8\.00/)).toBeTruthy();
  expect(screen.getByText(/18\.80/)).toBeTruthy();
});

describe("Delivery of an order", () => {
  const days = { days: ["2026-12-28", "2026-12-29"] as [string, ...string[]], transitDays: 2 as const };
  const dated = { ...firstRate, dispatch: days };
  const other = { ...secondRate, dispatch: days };
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  const recipient = { name: "Customer", phone: "555001", identity: { kind: "absent" as const } };
  const home: OrderAggregateResponse["delivery"] = { method: "home", recipient,
    destination: { address: "Saved street", country: "PE", districtCode: "150122", province: "LIMA METROPOLITANA", department: "LIMA", district: "MIRAFLORES", instructions: null },
    pricing: { quotationId: mockId, rateId: firstRate.id, optionId: firstRate.optionId, settingsVersion: 1, deliveryPayment: "prepaid", extraFee: null },
    recordedBy: { kind: "seller", userId: "seller" } };
  const delivered: OrderAggregateResponse = { ...pending, delivery: home, deliveryCost: pen(7), deliveryCharge: pen(7), total: pen(19),
    scheduledDispatchDate: "2026-12-31", deliveryTransitDays: 2 };
  const open = async (order: OrderAggregateResponse, rates: readonly unknown[] = [dated, other]) => {
    load.mockResolvedValue(ok(order));
    getSettings.mockResolvedValue(ok(allMethods));
    quote.mockResolvedValue(ok({ ...quotation, rates } as typeof quotation));
    save.mockResolvedValue(ok(order));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByLabelText("Nombre del destinatario *");
    return screen;
  };

  test("the form keeps the district when the option changes", async () => {
    const screen = await open(pending);
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard/ });
    choose(screen, /^Standard/);
    choose(screen, /^Express/);
    choose(screen, pickup());
    choose(screen, /^Express/);
    expect(screen.getByRole("button", { name: /^Distrito: MIRAFLORES/ })).toBeTruthy();
    expect(quote).toHaveBeenCalledTimes(1);
  });

  test("correcting only the recipient sends an amendment and quotes nothing", async () => {
    const screen = await open(delivered);
    await screen.findByRole("radio", { name: /^Standard/ });
    expect(quote).toHaveBeenCalledWith(peruPlaces, "150122", firstRate.optionId);
    fireEvent.changeText(screen.getByLabelText("Nombre del destinatario *"), "Recipient");
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, { amendment: { method: "home",
      recipient: { ...recipient, name: "Recipient" }, address: "Saved street", instructions: null } }));
    expect(quote).toHaveBeenCalledTimes(1);
  });

  test("a delivery no longer offered is shown first at its agreed price and can be corrected", async () => {
    const screen = await open(delivered, [other]);
    await screen.findByRole("radio", { name: /^Express/ });
    const first = screen.getAllByRole("radio")[0]!;
    expect(first.props.accessibilityLabel).toMatch(/S\/\s?7\.00.*Ya no se ofrece/);
    expect(first.props.accessibilityState.checked).toBe(true);
    fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Corrected street");
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, { amendment: { method: "home", recipient, address: "Corrected street", instructions: null } }));
  });

  test("choosing another option shows its price and the new total before saving", async () => {
    const screen = await open(delivered);
    await screen.findByRole("radio", { name: /^Express/ });
    expect(screen.getByText(/Total:\sS\/\s19\.00/)).toBeTruthy();
    choose(screen, /^Express/);
    expect(screen.getByText(/Entrega:\sS\/\s12\.00/)).toBeTruthy();
    expect(screen.getByText(/Total:\sS\/\s24\.00/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  test("the form announces the day that will be cleared and keeps a noted one", async () => {
    const screen = await open(delivered);
    await screen.findByRole("radio", { name: /^Express/ });
    choose(screen, pickup());
    expect(screen.getByText("Se quitará el día de despacho: jue 31 dic.")).toBeTruthy();
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ scheduledDispatchDate: null })));
    screen.unmount();
    save.mockClear();
    const noted = await open({ ...delivered, deliveryTransitDays: undefined });
    await noted.findByRole("radio", { name: /^Express/ });
    choose(noted, pickup());
    expect(noted.queryByText(/Se quitará el día/)).toBeNull();
    fireEvent.press(saveButton(noted));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ scheduledDispatchDate: "2026-12-31" })));
  });

  test("Sin día saves the delivery without a day", async () => {
    const screen = await open(pending);
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard/ });
    choose(screen, /^Standard/);
    expect(screen.getByText("Llega aproximadamente el mié 30 dic")).toBeTruthy();
    fireEvent.press(screen.getByText("Sin día"));
    fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Street");
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ scheduledDispatchDate: null })));
  });

  test("another option chosen after Sin día is saved with its first day", async () => {
    const screen = await open(delivered);
    await screen.findByRole("radio", { name: /^Express/ });
    fireEvent.press(screen.getByText("Sin día"));
    choose(screen, /^Express/);
    expect(screen.getByRole("radio", { name: "lun 28 dic" }).props.accessibilityState.checked).toBe(true);
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, expect.objectContaining({ scheduledDispatchDate: "2026-12-28" })));
  });

  test("an order without delivery shows its day and clears it", async () => {
    const screen = await open({ ...pending, scheduledDispatchDate: "2026-12-31" });
    expect(screen.getByText("jue 31 dic")).toBeTruthy();
    fireEvent.press(screen.getByText("Sin día"));
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, { scheduledDispatchDate: null }));
  });

  test.each(["pending", "failed"] as const)("a day chosen for the saved delivery is saved while its options cannot be read (%s)", async state => {
    load.mockResolvedValue(ok(delivered)); getSettings.mockResolvedValue(ok(allMethods)); save.mockResolvedValue(ok(delivered));
    quote.mockResolvedValueOnce(ok({ ...quotation, rates: [dated] } as typeof quotation));
    if (state === "pending") quote.mockReturnValue(new Promise(() => {}));
    else quote.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "private" }));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByText("lun 28 dic");
    fireEvent.press(screen.getByText("lun 28 dic"));
    await act(async () => { mockFocus(); });
    await waitFor(() => expect(quote).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("radio", { name: "lun 28 dic" }).props.accessibilityState.checked).toBe(true);
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, { scheduledDispatchDate: "2026-12-28" }));
  });

  test("another agency of the saved option shows what is charged today in its row", async () => {
    const branch = agencyRate.agencies[0]!;
    const saved = { method: "agency" as const, recipient: { ...recipient, identity: { kind: "document" as const, documentType: "national_id" as const, document: "1" } },
      courier: branch.courier, agency: branch,
      destination: { country: "PE", districtCode: "150122", province: "LIMA METROPOLITANA", department: "LIMA", district: "MIRAFLORES" }, 
      pricing: { quotationId: mockId, rateId: agencyRate.id, optionId: agencyRate.optionId, settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller" as const, userId: "seller" } } as unknown as OrderAggregateResponse["delivery"];
    const screen = await open({ ...delivered, delivery: saved }, [{ ...agencyRate, price: pen(9), dispatch: days,
      agencies: [branch, { ...branch, id: "00000000-0000-4000-8000-000000000042", name: "Second branch" }] }]);
    await screen.findByRole("radio", { name: /^Second branch/ });
    expect(screen.getByRole("radio", { name: /^Courier.*7\.00/ })).toBeTruthy();
    choose(screen, /^Second branch/);
    expect(screen.getByRole("radio", { name: /^Courier.*9\.00/ })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /^Courier.*7\.00/ })).toBeNull();
  });

  const storeOnly = { version: 1, agency: { enabled: false }, couriers: [], home: { enabled: false }, store: { enabled: true as const, pickupPoint: point } };

  test("a store with only pickup clears the day of an order without delivery", async () => {
    load.mockResolvedValue(ok({ ...pending, scheduledDispatchDate: "2026-12-31" })); save.mockResolvedValue(ok(pending));
    getSettings.mockResolvedValue(ok(storeOnly));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByText("Sin día");
    expect(radio(screen, pickup()).props.accessibilityState.checked).toBe(false);
    fireEvent.press(screen.getByText("Sin día"));
    fireEvent.press(saveButton(screen));
    await waitFor(() => expect(save).toHaveBeenCalledWith(mockId, { scheduledDispatchDate: null }));
  });

  test("Sin día with a district typed asks to choose a delivery", async () => {
    const screen = await open({ ...pending, scheduledDispatchDate: "2026-12-31" });
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard/ });
    expect(screen.getByRole("button", { name: "Dejar por definir" })).toBeTruthy();
    fireEvent.press(screen.getByText("Sin día"));
    fireEvent.press(saveButton(screen));
    expect(screen.getByText("Elige un envío.")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});

test.each([["TOTAL_CHANGED", "orderDeliveryPriceChanged"], ["RATE_UNAVAILABLE", "orderDeliveryRateUnavailable"]] as const)(
  "a refused save keeps its message when the only option is selected by itself (%s)", async (code, message) => {
    getSettings.mockResolvedValue(ok({ ...allMethods, store: { enabled: false, pickupPoint: null } }));
    quote.mockResolvedValueOnce(ok({ ...quotation, rates: [firstRate] }))
      .mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, id: "00000000-0000-4000-8000-000000000034", price: { amount: 10, currency: "PEN" } }] }));
    save.mockResolvedValueOnce(err({ code, message: "private", currentPrice: { amount: 10, currency: "PEN" } }));
    const screen = render(<OrderDeliveryScreen />);
    await screen.findByLabelText("Nombre del destinatario *");
    selectDistrict(screen);
    await screen.findByRole("radio", { name: /^Standard.*8\.00/ });
    fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Street");
    fireEvent.press(saveButton(screen));
    await screen.findByRole("radio", { name: /^Standard.*10\.00/ });
    expect(screen.getByText(i18n.t(message))).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText("Dirección de entrega *"), "Other street");
    expect(screen.queryByText(i18n.t(message))).toBeNull();
  });

test.each([["2026-12-30"], [null]])("emptying the district sends no automatic day of an order without delivery (saved day %s)", async saved => {
  load.mockResolvedValue(ok({ ...pending, scheduledDispatchDate: saved }));
  getSettings.mockResolvedValue(ok({ ...allMethods, store: { enabled: false, pickupPoint: null } }));
  quote.mockResolvedValue(ok({ ...quotation, rates: [{ ...firstRate, dispatch: { days: ["2026-12-28"], transitDays: 2 } }] } as unknown as typeof quotation));
  const screen = render(<OrderDeliveryScreen />);
  await screen.findByLabelText("Nombre del destinatario *");
  selectDistrict(screen);
  await screen.findByRole("radio", { name: "lun 28 dic" });
  await waitFor(() => expect(screen.getByRole("radio", { name: "lun 28 dic" }).props.accessibilityState.checked).toBe(true));
  fireEvent.press(screen.getByRole("button", { name: /^Distrito:/ }));
  pickPlace(screen, "department", "Arequipa");
  fireEvent.press(saveButton(screen));
  expect(save).not.toHaveBeenCalled();
});
