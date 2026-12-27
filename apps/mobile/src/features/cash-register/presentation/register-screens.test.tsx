import { Alert, Text } from "react-native";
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
// Branches off.
jest.mock("@mobile/features/branches/sale-ui-composition", () => ({
  useSaleBranch: () => ({ kind: "off", branch: null, lost: false, ready: true, refuse: jest.fn() }), SaleBranchLine: () => null }));
jest.mock("@mobile/features/branches/ui-composition", () => ({
  useWorkplaces: () => ({ state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [] } } }) }));
const mockRegister = { readRegister: jest.fn(), listShifts: jest.fn(), closeRegister: jest.fn(), verifyClose: jest.fn(), newShiftId: jest.fn(), openRegister: jest.fn() };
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
