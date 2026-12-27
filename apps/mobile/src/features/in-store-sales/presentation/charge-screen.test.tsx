import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, type AppStateStatus } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { LeaveGuardProvider, useConfirmLeave } from "@mobile/components/leave-guard";
import { ToastProvider } from "@mobile/components/ui/toast";
import { branchOf, gamarra, resetPlaces, setPlaces, surco } from "@mobile/features/branches/testing/places-mock";
import { keptCharges, resetCharges, server } from "../testing/composition-mock";
import { keptChargeOf, keptIn, saleOf } from "../testing/charge-fixtures";
import { bagProduct, mockId } from "../testing/sale-fixtures";
import { ChargeScreen } from "./charge-screen";
import { InStoreSaleProvider, useInStoreSale, type InStoreSale } from "./sale-provider";
import { SaleScreen } from "./sale-screen";
import "@mobile/i18n";

const mockRegister = jest.fn();
const mockMethods = jest.fn();
const mockOptions = jest.fn();
const mockConfirm = jest.fn();
/** The focus effects, to run them again as coming back to the screen does. */
const mockFocus = new Set<() => void>();
const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock("expo-secure-store", () => ({}));
jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: ["orders.sell"], features: ["in_store_sales"], company: { id: "company", country: "PE" }, user: { id: "seller", name: "Rosa" } } }) }));
jest.mock("@mobile/features/cash-register/ui-composition", () => ({
  readRegister: () => mockRegister(),
  // Keeps what is typed, as the real form does.
  OpenRegisterForm: ({ onOpened }: { onOpened: () => void }) => {
    const { useState } = jest.requireActual("react");
    const { Button, TextInput, View } = jest.requireActual("react-native");
    const [typed, setTyped] = useState("");
    return <View><TextInput accessibilityLabel="Monto inicial" value={typed} onChangeText={setTyped} /><Button title="Abrir caja" onPress={onOpened} /></View>;
  },
}));
jest.mock("@mobile/features/tickets/ui-composition", () => ({ TicketAction: () => null }));
jest.mock("../composition", () => ({ ...jest.requireActual("../testing/composition-mock"), saleApi: {
  catalog: async () => jest.requireActual("../testing/sale-fixtures").catalogPart([jest.requireActual("../testing/sale-fixtures").bagProduct]),
  stock: async () => ({ success: true, data: [] }),
  methods: () => mockMethods(),
  options: () => mockOptions(),
} }));
jest.mock("@mobile/features/customers/composition", () => ({ customers: { search: jest.fn(), conflicts: jest.fn() } }));
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter, useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (effect: () => void) => { const { useEffect } = jest.requireActual("react"); useEffect(effect, [effect]); mockFocus.add(effect); },
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: () => {} }));
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (...args: unknown[]) => mockConfirm(...args) }));
jest.mock("@expo/ui/community/menu", () => ({ MenuView: ({ children }: { children: React.ReactNode }) => children }));

const appListeners: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
  appListeners.push(listener as (state: AppStateStatus) => void);
  return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
});
const returnToApp = () => act(async () => { appListeners.forEach((listener) => listener("active")); });

const open = () => ok({ status: "open", shift: { id: mockId(2) } });
const closed = () => ok({ status: "closed" });
const cash = { id: mockId(60), name: "Efectivo", kind: "cash" as const };

beforeEach(() => {
  resetPlaces();
  resetCharges();
  appListeners.length = 0;
  mockFocus.clear();
  for (const mock of [mockRegister, mockMethods, mockOptions, mockConfirm, ...Object.values(mockRouter)]) mock.mockReset();
  mockRegister.mockResolvedValue(open());
  mockMethods.mockResolvedValue(ok([cash]));
  mockOptions.mockResolvedValue(ok({ people: [], voucherOptions: "all" }));
  server.requestVoucher.mockResolvedValue("issued");
});

/** The sale with the charge over it, as the stack draws them. */
let askNotice: () => Promise<boolean>;
function Screens() {
  const [charging, setCharging] = useState(false);
  const confirmLeave = useConfirmLeave();
  useEffect(() => { askNotice = confirmLeave; });
  mockRouter.push.mockImplementation((to: unknown) => { if (to === "/in-store-sale/charge") setCharging(true); });
  mockRouter.back.mockImplementation(() => setCharging(false));
  return <><SaleScreen />{charging ? <ChargeScreen /> : null}</>;
}
const renderSale = () => render(<ToastProvider><LeaveGuardProvider><InStoreSaleProvider><Screens /></InStoreSaleProvider></LeaveGuardProvider></ToastProvider>);
type View = ReturnType<typeof renderSale>;

async function addBag(view: View) {
  fireEvent.press(await view.findByRole("button", { name: /^Bolso tote,/ }));
}
async function openCharge(view: View) {
  await addBag(view);
  await act(async () => { fireEvent.press(view.getByRole("button", { name: /^Cobrar S/ })); });
}
const confirm = (view: View) => act(async () => { fireEvent.press(view.getByRole("button", { name: "Confirmar cobro" })); });

test("a sale paid with S/ 100 shows its change and one charge is sent", async () => {
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  const view = renderSale();
  await openCharge(view);
  fireEvent.changeText(view.getByLabelText("Recibido"), "100");
  await confirm(view);

  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
  expect(view.getByText(/51\.00/)).toBeOnTheScreen();
  expect(view.getByText("Nota de venta emitida.")).toBeOnTheScreen();
  expect(server.send).toHaveBeenCalledTimes(1);
  expect(server.send.mock.calls[0][0]).toMatchObject({ shiftId: mockId(2), sent: { total: { amount: 49 } } });
  expect(await keptIn(keptCharges, { companyId: "company", personId: "seller" })).toBeNull();

  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Nueva venta" })); });
  expect(view.getByText("0 productos")).toBeOnTheScreen();
});

test("a closed register shows its form over the same sale", async () => {
  server.send.mockResolvedValue({ kind: "refused", error: { code: "REGISTER_CLOSED" } });
  const view = renderSale();
  await openCharge(view);
  mockRegister.mockResolvedValue(closed());
  await confirm(view);

  expect(view.getByText("La caja se cerró. Ábrela para cobrar esta venta.")).toBeOnTheScreen();
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  expect(view.getByRole("button", { name: /^Cobrar S/ })).toBeDisabled();

  // A register that cannot be read hides the form without losing what was typed.
  fireEvent.changeText(view.getByLabelText("Monto inicial"), "100");
  mockRegister.mockResolvedValue(err({ kind: "lost", message: "lost" }));
  await returnToApp();
  expect(view.getByText("No pudimos revisar la caja.")).toBeOnTheScreen();
  expect(view.queryByLabelText("Monto inicial")).toBeNull();
  mockRegister.mockResolvedValue(closed());
  await returnToApp();
  expect(view.getByLabelText("Monto inicial").props.value).toBe("100");

  mockRegister.mockResolvedValue(open());
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Abrir caja" })); });
  expect(view.queryByLabelText("Monto inicial")).toBeNull();
  expect(view.getByRole("button", { name: /^Cobrar S/ })).toBeEnabled();
});

test("short stock returns to the sale and marks the line", async () => {
  server.send.mockResolvedValue({ kind: "refused", error: { code: "INSUFFICIENT_STOCK", lines: [{ variantId: bagProduct.variants[0]!.variantId, available: 0 }] } });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);

  expect(view.queryByRole("button", { name: "Confirmar cobro" })).toBeNull();
  expect(view.getByText("Solo hay 0 disponibles.")).toBeOnTheScreen();
});

test("a notice during an unanswered charge asks the question of the charge", async () => {
  let answer: (value: unknown) => void = () => {};
  server.send.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const view = renderSale();
  await openCharge(view);
  await confirm(view);

  let left: Promise<boolean> | undefined;
  act(() => { left = askNotice(); });
  expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: "No sabemos si la venta se registró",
    description: "La revisaremos cuando vuelvas a Venta en tienda.", confirmLabel: "Salir", cancelLabel: "Quedarme" });
  await act(async () => mockConfirm.mock.calls[0][0].onConfirm());
  await expect(left).resolves.toBe(true);
  await act(async () => answer({ kind: "lost" }));
  // Leaving abandons the request and keeps the charge.
  expect(server.readSale).not.toHaveBeenCalled();
  expect(await keptIn(keptCharges, { companyId: "company", personId: "seller" })).not.toBeNull();
});

test("a kept charge is verified before the catalog and comes back when it was not recorded", async () => {
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf());
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();

  expect((await view.findAllByText("La venta no se registró. Cobra de nuevo.")).length).toBeGreaterThan(0);
  expect(view.getByLabelText("Recibido").props.value).toBe("100");
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  await confirm(view);
  expect(server.send.mock.calls[0][0].attempt).toEqual(keptChargeOf().attempt);
  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
});

test("a kept charge that was recorded is shown as charged with its change", async () => {
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf());
  server.readSale.mockResolvedValue({ kind: "found", sale: saleOf(keptChargeOf()) });
  const view = renderSale();

  expect(await view.findByText("Venta #1042 cobrada")).toBeOnTheScreen();
  expect(view.getByText(/51\.00/)).toBeOnTheScreen();
  expect(server.send).not.toHaveBeenCalled();
});

test("discarding after a lost answer shows the recorded sale instead", async () => {
  server.send.mockResolvedValue({ kind: "lost" });
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());

  server.readSale.mockImplementation(async (orderId) => ({ kind: "found", sale: { orderId, number: 1042, total: { amount: 49, currency: "PEN" } } }));
  // Removing every product discards without asking.
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });
  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
});

test("methods that only answer through a slow good read never block the charge", async () => {
  let answerFirst: (value: unknown) => void = () => {};
  mockMethods.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve; })).mockResolvedValue(err({ code: "UNAVAILABLE", message: "No network" }));
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  const view = renderSale();
  await addBag(view);
  await returnToApp();
  await act(async () => answerFirst(ok([cash])));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: /^Cobrar S/ })); });
  expect(view.getByRole("button", { name: "Confirmar cobro" })).toBeEnabled();
});

test("a refused charge is deleted from the phone and keeps its ids on screen", async () => {
  server.send.mockResolvedValue({ kind: "refused", error: { code: "RATE_LIMITED" } });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  expect(await keptIn(keptCharges, { companyId: "company", personId: "seller" })).toBeNull();
  await confirm(view);
  expect(server.send.mock.calls[1][0].attempt).toEqual(server.send.mock.calls[0][0].attempt);
});

test("coming back to a sale whose verification was given up looks for it again", async () => {
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf());
  let answer: (value: unknown) => void = () => {};
  server.readSale.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; })).mockResolvedValue({ kind: "found", sale: saleOf(keptChargeOf()) });
  const view = renderSale();
  await view.findByText("No sabemos si la venta se registró. Verificando…");

  act(() => { void askNotice(); });
  await act(async () => mockConfirm.mock.calls[0][0].onConfirm());
  await act(async () => answer({ kind: "missing" }));
  await act(async () => { mockFocus.forEach((focus) => focus()); });
  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
});

test("accepting to leave once the answer has arrived keeps the person on the charged sale", async () => {
  let found: (value: unknown) => void = () => {};
  let issued: (value: unknown) => void = () => {};
  server.send.mockResolvedValue({ kind: "lost" });
  server.readSale.mockReturnValue(new Promise((resolve) => { found = resolve; }));
  server.requestVoucher.mockReturnValue(new Promise((resolve) => { issued = resolve; }));
  const view = renderSale();
  await openCharge(view);
  await confirm(view);

  let left: Promise<boolean> | undefined;
  act(() => { left = askNotice(); });
  await act(async () => found({ kind: "found", sale: saleOf(server.send.mock.calls[0][0]) }));
  await act(async () => mockConfirm.mock.calls[0][0].onConfirm());
  await expect(left).resolves.toBe(false);
  await act(async () => issued("issued"));
  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});

test("a charge screen left from a notice goes to Inicio when it is seen again", async () => {
  server.send.mockReturnValue(new Promise(() => {}));
  const held: { current: InStoreSale | null } = { current: null };
  function Charge() {
    const sale = useInStoreSale();
    const confirmLeave = useConfirmLeave();
    useEffect(() => { held.current = sale; askNotice = confirmLeave; });
    return sale.charge === "open" ? <ChargeScreen /> : null;
  }
  const view = render(<LeaveGuardProvider><InStoreSaleProvider><Charge /></InStoreSaleProvider></LeaveGuardProvider>);
  await waitFor(() => expect(held.current!.register.status).toBe("open"));
  await act(async () => { held.current!.pick(bagProduct.variants[0]!); });
  await act(async () => { held.current!.requestCharge(); });
  await confirm(view);

  act(() => { void askNotice(); });
  await act(async () => mockConfirm.mock.calls[0][0].onConfirm());
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  await act(async () => { mockFocus.forEach((focus) => focus()); });
  expect(mockRouter.dismissTo).toHaveBeenCalledWith("/");
});

test("emptying after a lost answer holds the sale until the kept charge is settled", async () => {
  server.send.mockResolvedValue({ kind: "lost" });
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());

  let answer: (value: unknown) => void = () => {};
  server.readSale.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });
  expect(view.queryByRole("button", { name: /^Bolso tote,/ })).toBeNull();
  await act(async () => answer({ kind: "missing" }));
  // The sheet the sale was emptied on does not come back over the next one.
  expect(view.queryByRole("button", { name: "Cerrar" })).toBeNull();

  server.send.mockReturnValue(new Promise(() => {}));
  await openCharge(view);
  await confirm(view);
  const [first, next] = server.send.mock.calls.map(([charge]) => charge.attempt.orderId);
  expect(next).not.toBe(first);
  expect((await keptIn(keptCharges, { companyId: "company", personId: "seller" }))?.orderId).toBe(next);
});

test("an older sale that turns out recorded is told while the new one is charged", async () => {
  server.send.mockResolvedValueOnce({ kind: "lost" });
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());
  // Thrown away while it cannot be read: the charge stays on the phone.
  server.readSale.mockResolvedValue({ kind: "unreadable", reason: "no_answer" });
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });

  server.readSale.mockImplementation(async (orderId) => ({ kind: "found", sale: { orderId, number: 1041, total: { amount: 49, currency: "PEN" } } }));
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  await openCharge(view);
  await confirm(view);
  expect(view.getByText("La venta anterior sí se registró: #1041.")).toBeOnTheScreen();
  expect(view.getByText("Venta #1042 cobrada")).toBeOnTheScreen();
});

test("the camera cannot be opened with the register closed", async () => {
  mockRegister.mockResolvedValue(closed());
  const view = renderSale();
  const scan = () => view.getByRole("button", { name: "Escanear código" });
  await view.findByLabelText("Monto inicial");
  expect(scan()).toBeDisabled();
  mockRegister.mockResolvedValue(open());
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Abrir caja" })); });
  expect(scan()).toBeEnabled();
});

test("a sale found on discard shows the change of the charge that was sent", async () => {
  server.send.mockResolvedValue({ kind: "lost" });
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  fireEvent.changeText(view.getByLabelText("Recibido"), "100");
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());
  // What is edited afterwards was never charged.
  await act(async () => { fireEvent.press(view.getByRole("button", { name: /^Cobrar S/ })); });
  fireEvent.changeText(view.getByLabelText("Recibido"), "200");
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Volver a la venta" })); });

  server.readSale.mockImplementation(async (orderId) => ({ kind: "found", sale: { orderId, number: 1042, total: { amount: 49, currency: "PEN" } } }));
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });
  expect(view.getByText(/51\.00/)).toBeOnTheScreen();
  expect(view.queryByText(/151\.00/)).toBeNull();
});

test("a restored charge takes its branch again", async () => {
  setPlaces([gamarra, surco]);
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf(0, { branch: { id: surco.id, name: surco.name } }));
  server.readSale.mockResolvedValue({ kind: "missing" });
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  const view = renderSale();
  await view.findByLabelText("Recibido");
  expect(await view.findByText("Cobrar en Surco")).toBeOnTheScreen();
  await confirm(view);
  expect(server.send.mock.calls[0][0].branch).toEqual({ id: surco.id, name: surco.name });
});

test("a seller refused by the branch is told by name", async () => {
  server.send.mockResolvedValue({ kind: "refused", error: { code: "SELLER_NOT_IN_BRANCH" } });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  expect(view.getByText("Rosa no vende en esta sucursal. Elige otro vendedor.")).toBeOnTheScreen();
});

test("a restored charge whose branch was lost says why and lets the person choose", async () => {
  setPlaces([gamarra, surco]);
  const lost = branchOf(63, "Miraflores");
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf(0, { branch: { id: lost.id, name: lost.name } }));
  server.readSale.mockResolvedValue({ kind: "missing" });
  server.send.mockImplementation(async (charge) => ({ kind: "recorded", sale: saleOf(charge) }));
  function Charge() {
    return useInStoreSale().charge === "open" ? <ChargeScreen /> : null;
  }
  const view = render(<LeaveGuardProvider><InStoreSaleProvider><Charge /></InStoreSaleProvider></LeaveGuardProvider>);

  expect(await view.findByText("Ya no vendes en esa sucursal. Elige otra sucursal.")).toBeOnTheScreen();
  expect(view.getByRole("button", { name: "Confirmar cobro" })).toBeDisabled();
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Surco" })); });
  expect(view.queryByText("Ya no vendes en esa sucursal. Elige otra sucursal.")).toBeNull();
  await confirm(view);
  expect(server.send.mock.calls[0][0].branch).toEqual({ id: surco.id, name: surco.name });
});

test("the vouchers are not said to have failed while they are being read", async () => {
  const failed = "No pudimos revisar los comprobantes.";
  let answer: (value: unknown) => void = () => {};
  mockOptions.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const view = renderSale();
  await openCharge(view);
  expect(view.queryByText(failed)).toBeNull();
  expect(view.getByText("Cargando…")).toBeOnTheScreen();
  expect(view.getByRole("button", { name: "Confirmar cobro" })).toBeDisabled();
  await act(async () => answer(err({ code: "UNAVAILABLE", message: "No network" })));
  expect(view.getAllByText(failed).length).toBeGreaterThan(0);
  mockOptions.mockResolvedValue(ok({ people: [], voucherOptions: "all" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Reintentar" })); });
  expect(view.queryByText(failed)).toBeNull();
  expect(view.getByRole("button", { name: "Confirmar cobro" })).toBeEnabled();
});

test("going back while an emptied sale is read leaves the charge to review", async () => {
  server.send.mockResolvedValue({ kind: "lost" });
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());

  let answer: (value: unknown) => void = () => {};
  server.readSale.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });
  view.unmount();
  await act(async () => answer({ kind: "found", sale: saleOf(server.send.mock.calls[0][0]) }));
  expect(await keptIn(keptCharges, { companyId: "company", personId: "seller" })).not.toBeNull();
});

/** A sale thrown away while it could not be read, and the next one confirmed while the old one is read again. */
async function confirmOverAnUnreadSale() {
  server.send.mockResolvedValueOnce({ kind: "lost" }).mockReturnValue(new Promise(() => {}));
  server.readSale.mockResolvedValue({ kind: "missing" });
  const view = renderSale();
  await openCharge(view);
  await confirm(view);
  await waitFor(() => expect(view.getByText("La venta no se registró. Cobra de nuevo.")).toBeOnTheScreen());
  server.readSale.mockResolvedValue({ kind: "unreadable", reason: "no_answer" });
  fireEvent.press(view.getByRole("button", { name: "Ver venta" }));
  await act(async () => { fireEvent.press(view.getByRole("button", { name: "Quitar Bolso tote" })); });

  let answer: (value: unknown) => void = () => {};
  server.readSale.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await openCharge(view);
  await confirm(view);
  expect(view.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
  let left: Promise<boolean> | undefined;
  act(() => { left = askNotice(); });
  await act(async () => mockConfirm.mock.calls[0][0].onConfirm());
  // Nothing is left to review yet: leaving waits, and the screen says so.
  expect(view.getByTestId("leaving-overlay")).toBeOnTheScreen();
  expect(view.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1);
  const older = server.send.mock.calls[0][0].attempt.orderId as string;
  return { view, left: left!, older, answer: (value: unknown) => act(async () => answer(value)) };
}

test("leaving before the new charge is kept waits for it", async () => {
  const { left, older, answer } = await confirmOverAnUnreadSale();
  await answer({ kind: "found", sale: { orderId: older, number: 1041, total: { amount: 49, currency: "PEN" } } });
  await expect(left).resolves.toBe(true);
  expect(server.send).toHaveBeenCalledTimes(2);
  const kept = await keptIn(keptCharges, { companyId: "company", personId: "seller" });
  expect(kept?.orderId).toBe(server.send.mock.calls[1][0].attempt.orderId);
});

test("leaving while the older sale cannot be read keeps the person on the new one", async () => {
  const { view, left, older, answer } = await confirmOverAnUnreadSale();
  await answer({ kind: "unreadable", reason: "no_answer" });
  await expect(left).resolves.toBe(false);
  expect(view.getAllByText("No se pudo cobrar. Revisa tu conexión e inténtalo de nuevo.").length).toBeGreaterThan(0);
  expect(view.getByText("1 producto")).toBeOnTheScreen();
  expect((await keptIn(keptCharges, { companyId: "company", personId: "seller" }))?.orderId).toBe(older);
  expect(server.send).toHaveBeenCalledTimes(1);
});

test.each([
  ["has no branch left", [branchOf(63, "Miraflores", false)], "No tienes una sucursal asignada."],
  ["cannot have the places read", { status: "failed" as const }, "No pudimos cargar tus sucursales."],
])("a restored charge of someone who %s says why it cannot be confirmed", async (_case, places, reason) => {
  setPlaces(places as Parameters<typeof setPlaces>[0]);
  await keptCharges.keep({ companyId: "company", personId: "seller" }, keptChargeOf(0, { branch: { id: surco.id, name: surco.name } }));
  server.readSale.mockResolvedValue({ kind: "missing" });
  function Charge() {
    return useInStoreSale().charge === "open" ? <ChargeScreen /> : null;
  }
  const view = render(<LeaveGuardProvider><InStoreSaleProvider><Charge /></InStoreSaleProvider></LeaveGuardProvider>);
  expect(await view.findByText(reason)).toBeOnTheScreen();
  expect(view.getByRole("button", { name: "Confirmar cobro" })).toBeDisabled();
});
