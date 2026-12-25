import { deliverySettings } from "@mobile/features/delivery-settings";
// Run by core/tests/e2e/mobile-order-creation.spec.ts against its isolated API/database.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { createOrderOperations } from "@mobile/features/orders/application/order-operations";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { createPendingOrderConfirmationStore } from "@mobile/features/orders/infrastructure/pending-order-confirmation";
import NewOrderScreen from "@mobile/features/orders/presentation/new-order-screen";
import "@mobile/i18n";
import type { ChoosablePaymentMethod } from "@mobile/features/orders/domain/payment-method-choice";
import { deliveryZonesSchema } from "@shared/contracts/delivery-settings";
import { getPeruDistrict, getPeruProvinces, peruDepartments } from "@shared/peru-geography";

const mockReplace = jest.fn();
let mockOrders: ReturnType<typeof createOrderOperations>;
let mockLoseResponse = false;
let mockOfflineRead = false;
let mockPosts = 0;
let directory: string;

// Native navigation/session are supplied by the harness; feature code and HTTP remain real.
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: mockReplace }), useNavigation: () => ({ dispatch: jest.fn() }) }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("expo-crypto", () => ({ randomUUID: () => jest.requireActual<typeof import("node:crypto")>("node:crypto").randomUUID() }));
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isConnected: true, isInternetReachable: true }),
  getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock("@mobile/features/orders/composition", () => {
  const { createPaymentMethodsLoader } = jest.requireActual<typeof import("@mobile/features/orders/application/load-payment-methods")>("@mobile/features/orders/application/load-payment-methods");
  const { createPaymentMethodsApi } = jest.requireActual<typeof import("@mobile/features/orders/infrastructure/payment-methods-api")>("@mobile/features/orders/infrastructure/payment-methods-api");
  // The company's list is read through the real API; the phone's copy lives in memory for the journey.
  const copies = new Map<string, readonly ChoosablePaymentMethod[]>();
  const cache = { read: async (companyId: string) => copies.get(companyId) ?? null,
    save: async (companyId: string, methods: readonly ChoosablePaymentMethod[]) => { copies.set(companyId, methods); }, clear: async (companyId: string) => { copies.delete(companyId); } };
  return { paymentMethods: createPaymentMethodsLoader({ api: createPaymentMethodsApi((path, init) => mockRequest(path, init)), cache }), orders: {
  discardPendingOrderConfirmation: (...args: Parameters<typeof mockOrders.discardPendingOrderConfirmation>) => mockOrders.discardPendingOrderConfirmation(...args),
  searchOrderCatalog: (...args: Parameters<typeof mockOrders.searchOrderCatalog>) => mockOrders.searchOrderCatalog(...args),
  completeOrder: (...args: Parameters<typeof mockOrders.completeOrder>) => mockOrders.completeOrder(...args),
  loadPendingOrderReview: (...args: Parameters<typeof mockOrders.loadPendingOrderReview>) => mockOrders.loadPendingOrderReview(...args),
  reviewPendingOrder: (...args: Parameters<typeof mockOrders.reviewPendingOrder>) => mockOrders.reviewPendingOrder(...args),
} }; });
// The queue is read from the real store; the harness sends it explicitly instead of on timers.
jest.mock("@mobile/features/orders/presentation/pending-order-sync-provider", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return { usePendingOrders: () => {
    const [pending, setPending] = React.useState<Awaited<ReturnType<typeof mockOrders.listPendingOrders>> | null>(null);
    const refresh = React.useCallback(async () => { setPending(await mockOrders.listPendingOrders(process.env.ORDER_JOURNEY_COMPANY!)); }, []);
    React.useEffect(() => { void refresh(); }, [refresh]);
    return { pending, refresh, trigger: () => {} };
  } };
});
jest.mock("@mobile/features/delivery-settings/composition", () => {
  const { createDeliverySettingsApi } = jest.requireActual<typeof import("@mobile/features/delivery-settings/infrastructure/delivery-settings-api")>("@mobile/features/delivery-settings/infrastructure/delivery-settings-api");
  const { createQuotationApi } = jest.requireActual<typeof import("@mobile/features/delivery-settings/infrastructure/quotation-api")>("@mobile/features/delivery-settings/infrastructure/quotation-api");
  return { deliverySettings: { get: () => createDeliverySettingsApi(mockRequest).get(),
    createQuotation: (districtCode: string) => createQuotationApi(mockRequest)(districtCode) } };
});
// The customer search is not part of this journey; the real composition would load the auth client.
jest.mock("@mobile/features/customers/composition", () => ({ customers: { search: jest.fn(), conflicts: jest.fn() } }));
jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children, onPressAction }: { children: React.ReactNode; onPressAction: (event: { nativeEvent: { event: string } }) => void }) =>
    <View {...{ onValueChange: (index: number) => onPressAction({ nativeEvent: { event: String(index) } }) }}>{children}</View> };
});
jest.mock("@expo/ui", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Picker = ({ children, testID, onValueChange }: { children: React.ReactNode; testID?: string; onValueChange: (value: number) => void }) =>
    <View testID={testID} accessible accessibilityRole="adjustable" {...{ onValueChange }}>{children}</View>;
  Picker.Item = function PickerItem() { return null; };
  return { Host: View, Picker };
});
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, company: { id: process.env.ORDER_JOURNEY_COMPANY, name: "Journey company", country: "PE" }, user: { id: "seller" },
} }) }));
jest.mock("@mobile/features/orders/presentation/order-draft-guard", () => ({ useOrderDraft: () => ({ dirty: false, setDirty: jest.fn(), discardVersion: 0 }) }));
jest.mock("@mobile/features/orders/presentation/order-result", () => ({ useOrderResult: () => ({ show: jest.fn() }) }));
jest.mock("@mobile/features/orders/presentation/dispatch-print-review", () => ({ useDispatchPrint: () => ({ open: jest.fn(), active: false, show: jest.fn() }) }));
jest.mock("react-native-screens/experimental", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

async function mockRequest(path: string, init: RequestInit = {}): Promise<Result<unknown, TransportError>> {
  if (mockOfflineRead && path.endsWith("/aggregate")) return err({ code: "NETWORK_ERROR", message: "Read unavailable" });
  const result = await new Promise<Result<unknown, TransportError>>((resolve) => {
    const outgoing = httpRequest(new URL(path, process.env.ORDER_JOURNEY_ORIGIN), {
      method: init.method ?? "GET", headers: { "content-type": "application/json", cookie: process.env.ORDER_JOURNEY_COOKIE! },
    }, incoming => {
      let raw = "";
      incoming.setEncoding("utf8");
      incoming.on("data", chunk => { raw += chunk; });
      incoming.on("end", () => {
        try {
          const body: unknown = JSON.parse(raw);
          resolve(incoming.statusCode! < 400 ? ok(body) : err({ code: "API_ERROR", message: "API rejected request", http: { status: incoming.statusCode!, body } }));
        } catch { resolve(err({ code: "INVALID_RESPONSE", message: "Invalid JSON" })); }
      });
    });
    outgoing.on("error", () => resolve(err({ code: "NETWORK_ERROR", message: "HTTP unavailable" })));
    outgoing.end(typeof init.body === "string" ? init.body : undefined);
  });
  if (path === "/api/orders" && init.method === "POST") {
    mockPosts++;
    if (mockLoseResponse) return err({ code: "NETWORK_ERROR", message: "Response lost after commit" });
  }
  return result;
}

function restartOperations() {
  const store = createPendingOrderConfirmationStore({
    getItemAsync: async key => {
      try { return readFileSync(join(directory, key), "utf8"); }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null; throw cause; }
    },
    setItemAsync: async (key, value) => { writeFileSync(join(directory, key), value); },
    deleteItemAsync: async key => { unlinkSync(join(directory, key)); },
  });
  mockOrders = createOrderOperations(createOrderApi(mockRequest), store);
}

beforeEach(() => {
  mockReplace.mockClear(); mockLoseResponse = false; mockOfflineRead = false; mockPosts = 0;
  directory = mkdtempSync(join(tmpdir(), "mobile-order-journey-"));
  restartOperations();
});
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

function openPayment(screen: ReturnType<typeof render>) {
  fireEvent.press(screen.getByRole("button", { name: /^(Registrar pago|Cobrar saldo)/ }));
}
function advance(screen: ReturnType<typeof render>, amount: string) {
  openPayment(screen);
  fireEvent.press(screen.getByRole("radio", { name: /Otro monto/ }));
  fireEvent.changeText(screen.getByLabelText(/Monto/), amount);
  fireEvent.press(screen.getByRole("button", { name: /^Registrar .*\d/ }));
}
function markDelivered(screen: ReturnType<typeof render>) {
  fireEvent.press(screen.getByRole("button", { name: /^Estado de entrega/ }));
  fireEvent.press(screen.getByRole("radio", { name: "Entregado" }));
}
async function review() {
  const screen = render(<NewOrderScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Agregar productos" }));
  await screen.findByText("Journey product");
  fireEvent.press(screen.getByRole("button", { name: /Journey product/ }));
  fireEvent.press(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  return screen;
}

test("mobile interface creates a pending order without payments or stock changes", async () => {
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const id = mockReplace.mock.calls[0][0].split("/").at(-1);
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: {
    status: "active", paymentStatus: "pending", deliveryStatus: "pending", payments: [], stockDeducted: false, completedAt: null,
  } });
  expect(mockPosts).toBe(1);
}, 15000);

test("mobile interface creates an immediate sale with payment, stock deduction and delivery", async () => {
  const screen = await review();
  advance(screen, "10");
  markDelivered(screen);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const id = mockReplace.mock.calls[0][0].split("/").at(-1);
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: {
    status: "completed", paymentStatus: "paid", deliveryStatus: "delivered", stockDeducted: true, completedAt: expect.any(String),
    payments: [expect.objectContaining({ status: "confirmed", amount: { amount: 10, currency: "PEN" } })],
  } });
  expect(mockPosts).toBe(1);
});

async function queuedAfterLostResponse(screen: Awaited<ReturnType<typeof review>>) {
  mockLoseResponse = true; mockOfflineRead = true;
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await screen.findByText(/Se enviará sola/);
  expect(mockReplace).not.toHaveBeenCalled();
  const saved = await mockOrders.listPendingOrders(process.env.ORDER_JOURNEY_COMPANY!);
  if (!saved.success || saved.data.length !== 1) throw new Error("Missing persisted attempt");
  screen.unmount();
  mockOfflineRead = false; mockLoseResponse = false;
  restartOperations();
  return saved.data[0];
}

test("mobile queues a sale after a lost response and the sync confirms it after restart without reposting", async () => {
  const saved = await queuedAfterLostResponse(await review());
  expect(saved).toMatchObject({ version: 2, request: { id: saved.id } });
  expect(await mockOrders.syncPendingOrders(process.env.ORDER_JOURNEY_COMPANY!)).toEqual({ waiting: 0 });
  expect(await mockOrders.loadOrder(saved.id)).toMatchObject({ success: true, data: {
    status: "active", payments: [], stockDeducted: false, deliveryStatus: "pending", completedAt: null,
  } });
  expect(mockPosts).toBe(1);
  expect(await mockOrders.listPendingOrders(process.env.ORDER_JOURNEY_COMPANY!)).toEqual(ok([]));
});

async function ratedReview(method: "home" | "agency" = "home", rateIndex = 0) {
  const screen = await review();
  fireEvent.press(screen.getByRole("button", { name: /^Envío: / }));
  fireEvent(screen.getByTestId("delivery-method"), "valueChange", method === "home" ? 1 : 2);
  const district = getPeruDistrict("150122")!;
  fireEvent(screen.getByTestId("delivery-department"), "valueChange", peruDepartments.findIndex(value => value.code === district.departmentCode));
  fireEvent(screen.getByTestId("delivery-province"), "valueChange", getPeruProvinces(district.departmentCode).findIndex(value => value.code === district.provinceCode));
  fireEvent.changeText(screen.getByLabelText("Buscar distrito"), district.code);
  fireEvent(screen.getByTestId("delivery-district"), "valueChange", 0);
  await screen.findByTestId("delivery-rate");
  fireEvent(screen.getByTestId("delivery-rate"), "valueChange", rateIndex);
  fireEvent.changeText(screen.getByLabelText(/Nombre del destinatario/), "Journey recipient");
  fireEvent.changeText(screen.getByLabelText(/Teléfono del destinatario/), "999123456");
  if (method === "home") fireEvent.changeText(screen.getByLabelText(/Dirección de entrega/), "Journey street");
  else {
    fireEvent(screen.getByTestId("delivery-document-type"), "valueChange", 0);
    fireEvent.changeText(screen.getByLabelText(/Número de documento/), "00123456");
  }
  return screen;
}

test("mobile creates a rated home order and payment atomically with the full selected charge", async () => {
  const screen = await ratedReview();
  expect(screen.getAllByText(/S\/\s18\.00/).length).toBeGreaterThan(0);
  advance(screen, "18");
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const id = mockReplace.mock.calls[0][0].split("/").at(-1);
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: {
    status: "active", paymentStatus: "paid", deliveryStatus: "pending", stockDeducted: true,
    itemsTotal: { amount: 10, currency: "PEN" }, deliveryCost: { amount: 8, currency: "PEN" },
    deliveryCharge: { amount: 8, currency: "PEN" }, total: { amount: 18, currency: "PEN" },
    delivery: { method: "home", destination: { districtCode: "150122" }, pricing: { rateId: expect.any(String) }, recordedBy: { kind: "seller" } },
    payments: [expect.objectContaining({ amount: { amount: 18, currency: "PEN" } })],
  } });
  expect(mockPosts).toBe(1);
});

test("mobile creates free rated agency delivery with the courier and catalog agency of the rate", async () => {
  const screen = await ratedReview("agency");
  expect(screen.queryByTestId("delivery-courier")).toBeNull();
  expect(screen.getByTestId("delivery-agency")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const id = mockReplace.mock.calls[0][0].split("/").at(-1);
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: {
    total: { amount: 10, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, stockDeducted: false,
    delivery: { method: "agency", courier: { name: "Shalom" }, agency: { name: "Journey branch" }, destination: { districtCode: "150122" },
      recipient: { identity: { kind: "document", document: "00123456" } }, pricing: { rateId: expect.any(String) } },
  } });
});

async function priceJourneyHomeAt10() {
  const configuration = await mockRequest("/api/delivery-settings/zones");
  if (!configuration.success) throw new Error("Cannot read zones");
  const { version, zones } = deliveryZonesSchema.parse(configuration.data);
  const saved = await mockRequest("/api/delivery-settings/zones", { method: "PUT", body: JSON.stringify({ expectedVersion: version,
    zones: zones.map(({ id, name, enabled, districtCodes, options }) => ({ kind: "existing", id, name, enabled, districtCodes,
      options: options.map(option => ({ kind: "existing", ...option, price: option.name === "Journey home" ? { amount: 10, currency: "PEN" } : option.price })) })),
  }) });
  expect(saved.success).toBe(true);
}

test("mobile price conflict leaves no order and preserves fields for explicit rate review", async () => {
  const screen = await ratedReview();
  await priceJourneyHomeAt10();
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await screen.findByText(/La tarifa cambió/);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(await mockOrders.listPendingOrders(process.env.ORDER_JOURNEY_COMPANY!)).toEqual(ok([]));
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Journey street");
  expect(screen.getByRole("button", { name: "Guardar pedido" })).toBeDisabled();
  await screen.findByTestId("delivery-rate");
  fireEvent(screen.getByTestId("delivery-rate"), "valueChange", 0);
  expect(screen.getAllByText(/S\/\s20\.00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar pedido" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1));
  const id = mockReplace.mock.calls[0][0].split("/").at(-1);
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: { total: { amount: 20, currency: "PEN" } } });
  expect(mockPosts).toBe(2);
});

test("rated mobile creation keeps the same charge through the queue after a lost response and restart", async () => {
  const saved = await queuedAfterLostResponse(await ratedReview("home", 1));
  expect(saved).toMatchObject({ version: 2, shownTotal: { amount: 22, currency: "PEN" },
    request: { delivery: { expectedPrice: { amount: 12, currency: "PEN" }, delivery: { method: "home", rateId: expect.any(String) } } } });
  const id = saved.id;
  expect(await mockOrders.syncPendingOrders(process.env.ORDER_JOURNEY_COMPANY!)).toEqual({ waiting: 0 });
  expect(await mockOrders.loadOrder(id)).toMatchObject({ success: true, data: {
    total: { amount: 22, currency: "PEN" }, deliveryCharge: { amount: 12, currency: "PEN" }, stockDeducted: false, payments: [],
  } });
  expect(mockPosts).toBe(1);
});

test("a refused saved sale opens on its page, reviews a current rate and saves the same order and payments through the real API", async () => {
  const catalog = await mockOrders.searchOrderCatalog("Journey product");
  if (!catalog.success || !catalog.data[0]?.variants[0]) throw new Error("Missing recovery product");
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const companyId = process.env.ORDER_JOURNEY_COMPANY!;
  const pending = { version: 2, companyId, id: orderId, shownTotal: { amount: 18, currency: "PEN" },
    request: { id: orderId, items: [{ variantId: catalog.data[0].variants[0].id, quantity: 1 }],
      payments: [{ paymentId, amount: { amount: 4.5, currency: "PEN" }, method: "bank_transfer", deductStockIfPartial: false }],
      delivery: { expectedPrice: { amount: 8, currency: "PEN" }, delivery: { method: "home", rateId: randomUUID(),
        recipient: { name: "Recovery recipient", phone: "999123456", identity: { kind: "absent" } },
        destination: { districtCode: "150122", address: "Recovery street", instructions: "Door 2" } } } },
    rejection: { code: "RATE_UNAVAILABLE", message: "Rate unavailable" } };
  // Written in the pre-queue format, which joins the queue when read.
  writeFileSync(join(directory, `yoyos_pending_order_${companyId}`), JSON.stringify(pending));
  restartOperations();
  const screen = render(<NewOrderScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Revisar venta" }));
  await screen.findByLabelText(/Dirección de entrega/);
  expect(screen.getByLabelText(/Dirección de entrega/)).toHaveProp("value", "Recovery street");
  const district = getPeruDistrict("150122")!;
  fireEvent(screen.getByTestId("delivery-department"), "valueChange", peruDepartments.findIndex(value => value.code === district.departmentCode));
  fireEvent(screen.getByTestId("delivery-province"), "valueChange", getPeruProvinces(district.departmentCode).findIndex(value => value.code === district.provinceCode));
  fireEvent.changeText(screen.getByLabelText("Buscar distrito"), district.code);
  fireEvent(screen.getByTestId("delivery-district"), "valueChange", 0);
  await screen.findByTestId("delivery-rate");
  fireEvent(screen.getByTestId("delivery-rate"), "valueChange", 1);
  expect(screen.getAllByText(/S\/\s22\.00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/orders/${orderId}`));
  expect(await mockOrders.loadOrder(orderId)).toMatchObject({ success: true, data: {
    total: { amount: 22, currency: "PEN" }, deliveryCharge: { amount: 12, currency: "PEN" }, stockDeducted: false,
    payments: [expect.objectContaining({ id: paymentId, amount: { amount: 4.5, currency: "PEN" } })],
  } });
  expect(mockPosts).toBe(1);
}, 20000);

test("a restarted rated attempt with a real HTTP price conflict saves a fresh rate on its page", async () => {
  const companyId = process.env.ORDER_JOURNEY_COMPANY!;
  await priceJourneyHomeAt10();
  const catalog = await mockOrders.searchOrderCatalog("Journey product");
  const quote = await deliverySettings.createQuotation("150122");
  if (!catalog.success || !catalog.data[0]?.variants[0] || !quote.success) throw new Error("Missing recovery fixtures");
  const rate = quote.data.rates.find(value => value.method === "home" && value.price?.amount === 10);
  if (!rate) throw new Error("Missing changed price rate");
  const orderId = randomUUID();
  const pending = { version: 2, companyId, id: orderId, shownTotal: { amount: 18, currency: "PEN" },
    request: { id: orderId, items: [{ variantId: catalog.data[0].variants[0].id, quantity: 1 }],
      delivery: { expectedPrice: { amount: 8, currency: "PEN" }, delivery: { method: "home", rateId: rate.id,
        recipient: { name: "Restart recipient", phone: "999123456", identity: { kind: "absent" } },
        destination: { address: "Restart street", districtCode: "150122", instructions: null } } } } };
  writeFileSync(join(directory, `yoyos_pending_order_${companyId}`), JSON.stringify(pending));
  restartOperations();
  expect(await mockOrders.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
  expect(await mockOrders.listPendingOrders(companyId)).toEqual(ok([{ ...pending, rejection: { code: "TOTAL_CHANGED", message: expect.any(String) } }]));
  const screen = render(<NewOrderScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Revisar venta" }));
  expect(await screen.findByLabelText(/Dirección de entrega/)).toHaveProp("value", "Restart street");
  const district = getPeruDistrict("150122")!;
  fireEvent(screen.getByTestId("delivery-department"), "valueChange", peruDepartments.findIndex(value => value.code === district.departmentCode));
  fireEvent(screen.getByTestId("delivery-province"), "valueChange", getPeruProvinces(district.departmentCode).findIndex(value => value.code === district.provinceCode));
  fireEvent.changeText(screen.getByLabelText("Buscar distrito"), district.code);
  fireEvent(screen.getByTestId("delivery-district"), "valueChange", 0);
  await screen.findByTestId("delivery-rate");
  fireEvent(screen.getByTestId("delivery-rate"), "valueChange", 1);
  expect(screen.getAllByText(/S\/\s22\.00/).length).toBeGreaterThan(0);
  fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/orders/${orderId}`), { timeout: 10000 });
  expect(await mockOrders.loadOrder(orderId)).toMatchObject({ success: true, data: {
    total: { amount: 22, currency: "PEN" }, deliveryCharge: { amount: 12, currency: "PEN" }, items: [expect.objectContaining({ quantity: 1 })],
  } });
  expect(mockPosts).toBe(2);
}, 20000);


test("restarted stock rejection of a paid delivered sale keeps the attempt editable and resends its original identities", async () => {
  const companyId = process.env.ORDER_JOURNEY_COMPANY!;
  const catalog = await mockOrders.searchOrderCatalog("Journey product");
  if (!catalog.success || !catalog.data[0]?.variants[0]) throw new Error("Missing catalog fixture");
  const variantId = catalog.data[0].variants[0].id;
  const orderId = randomUUID();
  const paymentId = randomUUID();
  const pending = { version: 2, companyId, id: orderId, shownTotal: { amount: 40, currency: "PEN" },
    request: { id: orderId, items: [{ variantId, quantity: 4 }], deliverImmediately: true,
      payments: [{ paymentId, amount: { amount: 10, currency: "PEN" }, method: "bank_transfer", deductStockIfPartial: false }] } };
  writeFileSync(join(directory, `yoyos_pending_order_${companyId}`), JSON.stringify(pending));
  restartOperations();
  expect(await mockOrders.syncPendingOrders(companyId)).toEqual({ waiting: 0 });
  expect(await mockOrders.listPendingOrders(companyId)).toEqual(ok([{ ...pending, rejection: { code: "INSUFFICIENT_STOCK", message: expect.any(String), variantId } }]));
  const screen = render(<NewOrderScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Revisar venta" }));
  await screen.findByRole("button", { name: "Guardar otra vez" });
  expect(screen.getByRole("button", { name: /^Quitar pago/ })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Editar productos" }));
  for (let count = 0; count < 3; count++) fireEvent.press(screen.getByRole("button", { name: "−" }));
  fireEvent.press(screen.getByRole("button", { name: "Continuar" }));
  fireEvent.press(screen.getByRole("button", { name: "Guardar otra vez" }));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/orders/${orderId}`), { timeout: 10000 });
  expect(await mockOrders.loadOrder(orderId)).toMatchObject({ success: true, data: {
    total: { amount: 10, currency: "PEN" }, stockDeducted: true, deliveryStatus: "delivered", paymentStatus: "paid",
    payments: [expect.objectContaining({ id: paymentId, amount: { amount: 10, currency: "PEN" } })],
    items: [expect.objectContaining({ variantId, quantity: 1 })],
  } });
  expect(mockPosts).toBe(2);
}, 20000);
