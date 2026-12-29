import { Alert, AppState, RefreshControl, Text } from "react-native";
import { router, Stack, type Href } from "expo-router";
import { act, fireEvent, renderRouter, screen } from "expo-router/testing-library";
import { err, ok } from "@shared/functional";
import i18n from "@mobile/i18n";
import { LeaveGuardProvider } from "@mobile/components/leave-guard";
import { adminPermissions, sellerPermissions } from "@mobile/features/users/application/permissions.fixture";
import ShiftsRoute from "@mobile/app/cash-register/shifts/index";
import CloseScreen from "./close-screen";
import { RegisterFlowProvider } from "./register-flow";
import RegisterScreen from "./register-screen";

// The router's query parser requires this package, which ships only ES modules that Jest does not transform here.
jest.mock("decode-uri-component", () => (value: string) => decodeURIComponent(value));
let mockPermissions: readonly string[] = [];
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: {
  status: "ready", permissions: mockPermissions, features: ["in_store_sales"], user: { id: "user" }, company: { id: "company", country: "PE" } } }) }));
const mockBranches = [{ id: "a", name: "Miraflores" }, { id: "b", name: "Surco" }];
/** Branches are off while `start` is null. `move` is the app taking another branch by itself. */
const mockSale: { start: string | null; move: (id: string) => void; refused: jest.Mock } = { start: null, move: () => {}, refused: jest.fn() };
jest.mock("@mobile/features/branches/sale-ui-composition", () => {
  const React = jest.requireActual("react");
  const native = jest.requireActual("react-native");
  return {
    useSaleBranch: () => {
      const [held, setHeld] = React.useState({ id: mockSale.start, lost: false });
      const choose = React.useCallback((id: string) => setHeld({ id, lost: false }), []);
      const refuse = React.useCallback(() => { mockSale.refused(); setHeld((value: object) => ({ ...value, lost: true })); }, []);
      mockSale.move = choose;
      const branch = mockBranches.find((option) => option.id === held.id) ?? null;
      return { kind: branch ? "branches" : "off", branch, lost: held.lost, ready: true, refuse, choose };
    },
    SaleBranchLine: ({ sale, disabled }: { sale: { branch: unknown; choose: (id: string) => void }; disabled?: boolean }) =>
      sale.branch ? <native.Pressable accessibilityRole="button" disabled={disabled} onPress={() => sale.choose("b")}><native.Text>Cambiar a Surco</native.Text></native.Pressable> : null,
  };
});
jest.mock("@mobile/features/branches/ui-composition", () => ({
  useWorkplaces: () => ({ state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [] } } }) }));
const mockRegister = { readRegister: jest.fn(), listShifts: jest.fn(), closeRegister: jest.fn(), verifyClose: jest.fn(), newShiftId: jest.fn(), openRegister: jest.fn(),
  prepareExpense: jest.fn(), voidExpense: jest.fn() };
jest.mock("@mobile/features/cash-register/composition", () => ({ get cashRegister() { return mockRegister; } }));

const money = (amount: number) => ({ amount, currency: "PEN" });
const summary = { salesCount: 2, soldAmount: money(94), byMethod: [], bySeller: [], expenses: [], cash: { opening: money(100), received: money(74), expenses: money(0), expected: money(174) } };
const open = { status: "open", shift: { id: "shift", openingAmount: money(100), openedAt: "2026-12-27T13:00:00.000Z", openedByName: "Rosa" }, summary };

const renderRegister = () => renderRouter({
  _layout: () => <LeaveGuardProvider><Stack /></LeaveGuardProvider>,
  index: () => <Text>home</Text>,
  "cash-register/_layout": () => <RegisterFlowProvider><Stack screenOptions={{ headerShown: false }} /></RegisterFlowProvider>,
  "cash-register/index": RegisterScreen,
  "cash-register/close": CloseScreen,
  "cash-register/shifts/index": ShiftsRoute,
});
const go = async (path: string) => { await act(async () => { router.push(path as Href); }); };

beforeEach(async () => {
  jest.restoreAllMocks(); jest.clearAllMocks();
  mockPermissions = sellerPermissions;
  mockSale.start = null;
  mockRegister.readRegister.mockResolvedValue(ok(open));
  await i18n.changeLanguage("es");
});

const typeCounted = async (value: string) => {
  await go("/cash-register");
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Cerrar caja" })); });
  await act(async () => { fireEvent.changeText(screen.getByLabelText("Efectivo contado"), value); });
};

test("a register that cannot be read is not shown as closed", async () => {
  mockRegister.readRegister.mockResolvedValue(err({ kind: "lost", message: "lost" }));
  renderRegister();
  await go("/cash-register");
  expect(screen.getByText("No pudimos cargar la caja.")).toBeTruthy();
  expect(screen.queryByText("La caja está cerrada")).toBeNull();
  mockRegister.readRegister.mockResolvedValue(ok({ status: "closed" }));
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Reintentar" })); });
  expect(screen.getByText("La caja está cerrada")).toBeTruthy();
});

test("the expected cash that changed keeps the counted amount", async () => {
  mockRegister.closeRegister.mockResolvedValue({ status: "changed", expectedCash: money(219) });
  renderRegister();
  await typeCounted("169");
  expect(screen.getByText("Faltan S/ 5.00")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getAllByRole("button", { name: "Cerrar caja" }).at(-1)!); });
  expect(screen.getByText("El efectivo esperado cambió mientras contabas. Ahora es S/ 219.00.")).toBeTruthy();
  expect(screen.getByLabelText("Efectivo contado").props.value).toBe("169");
  expect(screen.getByText("Faltan S/ 50.00")).toBeTruthy();
});

test("leaving a closing with a counted amount asks first", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const app = renderRegister();
  await typeCounted("169");

  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Seguir vendiendo" })); });
  expect(alert).toHaveBeenCalledWith("¿Descartar cambios?", expect.anything(), expect.anything(), expect.anything());
  expect(app.getPathname()).toBe("/cash-register/close");

  await act(async () => { (alert.mock.calls[0]![2] as { onPress: () => void }[])[1]!.onPress(); });
  expect(app.getPathname()).toBe("/cash-register");
});

test("a closing that succeeds returns to «Caja» with its final summary", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockRegister.closeRegister.mockResolvedValue({ status: "closed", shift: { id: "shift", openedAt: "2026-12-27T13:00:00.000Z", openedByName: "Rosa",
    closedAt: "2026-12-27T23:00:00.000Z", closedByName: "Rosa", countedAmount: money(169), difference: money(-5), summary } });
  const app = renderRegister();
  await typeCounted("169");
  await act(async () => { fireEvent.press(screen.getAllByRole("button", { name: "Cerrar caja" }).at(-1)!); });
  expect(app.getPathname()).toBe("/cash-register");
  expect(screen.getByRole("header", { name: "Turno cerrado" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Abrir caja" })).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test("earlier shifts load twenty more and are only for who may void", async () => {
  const shift = (n: number) => ({ id: `shift-${n}`, branch: { id: "b", name: "Principal" }, openedAt: "2026-12-26T13:00:00.000Z", openedByName: `Rosa ${n}`,
    closedAt: "2026-12-26T23:00:00.000Z", closedByName: "Luis", soldAmount: money(10), difference: money(0) });
  mockRegister.listShifts.mockResolvedValueOnce(ok({ page: 1, pageSize: 20, total: 21, shifts: Array.from({ length: 20 }, (_, index) => shift(index + 1)) }))
    .mockResolvedValueOnce(ok({ page: 2, pageSize: 20, total: 21, shifts: [shift(21)] }));
  const app = renderRegister();
  await go("/cash-register");
  expect(screen.queryByRole("button", { name: "Turnos anteriores" })).toBeNull();
  await go("/cash-register/shifts");
  expect(app.getPathname()).toBe("/cash-register");
  expect(mockRegister.listShifts).not.toHaveBeenCalled();

  mockPermissions = adminPermissions;
  await go("/cash-register/shifts");
  await act(async () => { jest.advanceTimersByTime(10); });
  expect(screen.getByText(/Rosa 1 ?$|Apertura: .*Rosa 1$/)).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Cargar más" })); });
  expect(mockRegister.listShifts).toHaveBeenLastCalledWith(2, null);
  expect(mockRegister.listShifts).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull();
});

test("a shift of a deleted account says so wherever its name shows", async () => {
  mockRegister.readRegister.mockResolvedValue(ok({ ...open, shift: { ...open.shift, openedByName: "" },
    summary: { ...summary, bySeller: [{ userId: "gone", name: "", salesCount: 1, amount: money(10) }] } }));
  mockRegister.closeRegister.mockResolvedValue({ status: "closed_by_other", name: "" });
  renderRegister();
  await go("/cash-register");
  expect(screen.getByText(/^Abierta por Cuenta eliminada /)).toBeTruthy();
  expect(screen.getByText("Cuenta eliminada")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Cerrar caja" })); });
  await act(async () => { fireEvent.changeText(screen.getByLabelText("Efectivo contado"), "174"); });
  await act(async () => { fireEvent.press(screen.getAllByRole("button", { name: "Cerrar caja" }).at(-1)!); });
  expect(screen.getByText("Cuenta eliminada ya cerró la caja.")).toBeTruthy();
});

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
};
const press = async (name: string) => { await act(async () => { fireEvent.press(screen.getAllByRole("button", { name }).at(-1)!); }); };
const closed = ok({ status: "closed" });
const openOf = (expected: number, expenses: object[] = []) => ok({ ...open, summary: { ...summary, expenses, cash: { ...summary.cash, expected: money(expected) } } });
const readsByBranch = (answers: Record<string, unknown>) => mockRegister.readRegister.mockImplementation(async (id: string) => answers[id]);
const startInMiraflores = async () => { mockSale.start = "a"; renderRegister(); await go("/cash-register"); };
const openRegisterWith = async (amount: string) => {
  await act(async () => { fireEvent.changeText(screen.getByLabelText("Monto inicial"), amount); });
  await press("Abrir caja");
};

test("an earlier expense that cannot be checked is said before another is typed", async () => {
  mockRegister.prepareExpense.mockResolvedValue({ status: "unverified" });
  renderRegister();
  await go("/cash-register");
  await press("Registrar gasto");
  expect(screen.getByText("No sabemos si el gasto anterior se guardó. Toca Registrar gasto para verificarlo de nuevo.")).toBeTruthy();
  expect(screen.queryByLabelText("Monto")).toBeNull();
  expect(mockRegister.readRegister).toHaveBeenCalledTimes(1);
});

test("an expense prepared for one branch does not open over another", async () => {
  const prepared = deferred<object>();
  mockRegister.prepareExpense.mockReturnValue(prepared.promise);
  readsByBranch({ a: openOf(174), b: openOf(300) });
  await startInMiraflores();
  await press("Registrar gasto");
  await act(async () => { mockSale.move("b"); });
  await act(async () => { prepared.resolve({ status: "ready", expenseId: "expense" }); });
  expect(screen.queryByLabelText("Monto")).toBeNull();
  expect(screen.getByRole("header", { name: "Caja · Surco" })).toBeTruthy();
});

test("an opening answered after changing branch leaves the other register as it was read", async () => {
  const opening = deferred<object>();
  mockRegister.openRegister.mockReturnValue(opening.promise);
  readsByBranch({ a: closed, b: openOf(300) });
  await startInMiraflores();
  await openRegisterWith("100");
  await press("Cambiar a Surco");
  await act(async () => { opening.resolve({ status: "opened" }); });
  expect(screen.getByText("S/ 300.00")).toBeTruthy();
  expect(screen.queryByText("Cargando la caja")).toBeNull();
});

test("a refused read of the previous branch does not mark the new one as lost", async () => {
  const opening = deferred<object>();
  mockRegister.openRegister.mockReturnValue(opening.promise);
  const answers: Record<string, unknown> = { a: closed, b: openOf(300) };
  readsByBranch(answers);
  await startInMiraflores();
  await openRegisterWith("100");
  await press("Cambiar a Surco");
  answers.a = err({ kind: "refused", message: "no", refusal: { code: "BRANCH_NOT_ALLOWED" } });
  await act(async () => { opening.resolve({ status: "opened" }); });
  expect(mockSale.refused).not.toHaveBeenCalled();
  expect(screen.getByText("S/ 300.00")).toBeTruthy();
});

test("the branch cannot be changed while an expense is prepared or voided", async () => {
  const prepared = deferred<object>();
  const voided = deferred<object>();
  mockRegister.prepareExpense.mockReturnValue(prepared.promise);
  mockRegister.voidExpense.mockReturnValue(voided.promise);
  mockPermissions = adminPermissions;
  readsByBranch({ a: openOf(174, [{ id: "expense", amount: money(20), motive: "Taxi", recordedByName: "Rosa", recordedAt: "2026-12-27T14:00:00.000Z", voided: null }]) });
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  await startInMiraflores();
  const line = () => screen.getByRole("button", { name: "Cambiar a Surco" });
  await press("Registrar gasto");
  expect(line().props.accessibilityState).toMatchObject({ disabled: true });
  await act(async () => { prepared.resolve({ status: "stored_earlier" }); });
  expect(line().props.accessibilityState).not.toMatchObject({ disabled: true });
  await press("Anular gasto: Taxi");
  await act(async () => { (alert.mock.calls[0]![2] as { onPress: () => void }[])[1]!.onPress(); });
  expect(line().props.accessibilityState).toMatchObject({ disabled: true });
  await act(async () => { voided.resolve({ status: "voided" }); });
});

test("a read that fails keeps the opening being typed without showing the register as closed", async () => {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => { listeners.push(listener as (state: string) => void); return { remove: () => {} } as never; });
  mockRegister.newShiftId.mockReturnValueOnce("first").mockReturnValue("second");
  mockRegister.openRegister.mockResolvedValue({ status: "unverified" });
  mockRegister.readRegister.mockResolvedValue(closed);
  renderRegister();
  await go("/cash-register");
  await openRegisterWith("100");

  mockRegister.readRegister.mockResolvedValue(err({ kind: "lost", message: "lost" }));
  await act(async () => { listeners.forEach((listener) => listener("active")); });
  expect(screen.getByText("No pudimos cargar la caja.")).toBeTruthy();
  expect(screen.queryByText("La caja está cerrada")).toBeNull();

  mockRegister.readRegister.mockResolvedValue(closed);
  await press("Reintentar");
  expect(screen.getByLabelText("Monto inicial").props.value).toBe("100");
  await press("Abrir caja");
  expect(mockRegister.openRegister.mock.calls.map(([input]) => input.shiftId)).toEqual(["first", "first"]);
});

test("the reason for a lost branch stays when the app takes another one by itself", async () => {
  mockRegister.closeRegister.mockResolvedValue({ status: "branch_lost" });
  readsByBranch({ a: openOf(174), b: openOf(300) });
  mockSale.start = "a";
  renderRegister();
  await typeCounted("174");
  await press("Cerrar caja");
  await act(async () => { mockSale.move("b"); });
  expect(screen.getByText("Ya no vendes en esa sucursal. Elige otra sucursal.")).toBeTruthy();
});

test("Cargar más waits for a refresh of the earlier shifts", async () => {
  mockPermissions = adminPermissions;
  const shift = (n: number) => ({ id: `shift-${n}`, branch: { id: "a", name: "Principal" }, openedAt: "2026-12-26T13:00:00.000Z", openedByName: "Rosa",
    closedAt: "2026-12-26T23:00:00.000Z", closedByName: "Luis", soldAmount: money(10), difference: money(0) });
  const refreshed = deferred<object>();
  mockRegister.listShifts.mockResolvedValueOnce(ok({ page: 1, pageSize: 20, total: 21, shifts: [shift(1)] })).mockReturnValueOnce(refreshed.promise);
  renderRegister();
  await go("/cash-register/shifts");
  await act(async () => { jest.advanceTimersByTime(10); });
  await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
  await press("Cargar más");
  expect(mockRegister.listShifts).toHaveBeenCalledTimes(2);
});
