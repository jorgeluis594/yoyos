import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { ok, err } from "@shared/functional";
import "@mobile/i18n";
import { AccessProvider, useAccess } from "@mobile/features/users/presentation/access-provider";
import { AccessDeactivatedScreen } from "@mobile/features/users/presentation/access-deactivated-screen";
import { pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
import { UnsentSales } from "@mobile/features/orders/presentation/unsent-sales";

const mockValues = new Map<string, string>();
let mockFailingWrites = 0;
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockValues.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    if (mockFailingWrites > 0) { mockFailingWrites -= 1; throw new Error("Cannot save"); }
    mockValues.set(key, value);
  },
  deleteItemAsync: async (key: string) => { mockValues.delete(key); },
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/composition/account-deletion", () => ({ accountDeletion: {} }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1);
const company = { id: companyId, name: "Kira Store", country: "PE" as const };
const user = { id: "u", name: "Ana", companyId };
const deactivated = { status: "deactivated" as const, user, company };
const sale = (n: number, extra = {}) => ({ version: 2 as const, companyId, id: id(n), shownTotal: { amount: 120, currency: "PEN" as const },
  request: { id: id(n), customer: { name: "Carla Ríos", phone: "+51977909427" }, items: [{ variantId: id(2), quantity: 2 }, { variantId: id(4), quantity: 1 }],
    payments: [{ paymentId: id(8), amount: { amount: 50, currency: "PEN" as const }, paymentMethodId: id(7), deductStockIfPartial: false },
      { paymentId: id(9), amount: { amount: 70, currency: "PEN" as const }, method: "bank_transfer" as const, deductStockIfPartial: false }] }, ...extra });
const named = { productNames: { [id(2)]: "Polo", [id(4)]: "Gorra" }, itemLabels: { [id(2)]: "M / Azul" }, paymentNames: { [id(8)]: "Yape tienda" } };

const held = async () => { await pendingOrderStore.hold(companyId); };
function Gate() {
  const { state } = useAccess();
  if (state.status !== "deactivated") return null;
  const { id: companyId, name } = state.company;
  return <AccessDeactivatedScreen companyName={name} unsentSales={attempt => <UnsentSales companyId={companyId} companyName={name} attempt={attempt} />} />;
}
function open(onDeactivated: (id: string) => Promise<void> = held) {
  const unused = jest.fn();
  return render(<AccessProvider operations={{ restoreSession: async () => ok(deactivated), signIn: unused, register: unused,
    requestVerification: unused, requestPasswordReset: unused, completeCompany: unused, signOut: unused,
    refreshAccess: async () => err({ code: "NETWORK_ERROR", message: "offline" }), onDeactivated }}><Gate /></AccessProvider>);
}
beforeEach(() => { mockValues.clear(); mockFailingWrites = 0; });

test("learning of the deactivation marks every kept sale before showing the screen", async () => {
  await pendingOrderStore.save(sale(3));
  await pendingOrderStore.save(sale(5));
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  open(async () => { await gate; await held(); });
  await act(async () => {});
  expect(screen.queryByText("Tu acceso a Kira Store está desactivado")).toBeNull();
  await act(async () => { release(); });
  await screen.findByText("No pudimos confirmar que estas 2 ventas llegaron a Kira Store");
  expect(await pendingOrderStore.list(companyId)).toMatchObject({ success: true, data: [
    { rejection: { code: "ACCESS_DEACTIVATED" } }, { rejection: { code: "ACCESS_DEACTIVATED" } }] });
});

test("the deactivated screen lists each sale with quantities, total and payments", async () => {
  await pendingOrderStore.save(sale(3, named));
  open();
  await screen.findByText("No pudimos confirmar que esta venta llegó a Kira Store");
  expect(screen.getByText("Muéstrasela a quien administra la tienda para que revise si está en Pedidos y, si falta, la registre.")).toBeTruthy();
  expect(screen.getByText("Carla Ríos · +51977909427")).toBeTruthy();
  expect(screen.getByText("2 × Polo · M / Azul")).toBeTruthy();
  expect(screen.getByText("1 × Gorra")).toBeTruthy();
  expect(screen.getByText(/S\/\s*120\.00/)).toBeTruthy();
  expect(screen.getByText("Pago · Yape tienda")).toBeTruthy();
  expect(screen.getByText(/S\/\s*50\.00/)).toBeTruthy();
  expect(screen.getByText("Pago · Transferencia bancaria")).toBeTruthy();
  expect(screen.getByText(/S\/\s*70\.00/)).toBeTruthy();
  expect(screen.queryByText("Descartar venta")).toBeNull();
  expect(screen.queryByText("Revisar venta")).toBeNull();
});

test("a missing name reads Producto 1", async () => {
  await pendingOrderStore.save(sale(3));
  open();
  await screen.findByText("2 × Producto 1");
  expect(screen.getByText("1 × Producto 2")).toBeTruthy();
  expect(screen.getByText("Pago")).toBeTruthy();
  expect(screen.getByText(/S\/\s*120\.00/)).toBeTruthy();
  expect(screen.getByText(/S\/\s*50\.00/)).toBeTruthy();
});

test("a failed mark is retried on Volver a intentar", async () => {
  await pendingOrderStore.save(sale(3));
  mockFailingWrites = 1;
  open();
  await screen.findByText("No pudimos confirmar que esta venta llegó a Kira Store");
  expect(await pendingOrderStore.read(companyId, id(3))).toEqual(ok(sale(3)));
  await pendingOrderStore.save(sale(5));
  await act(async () => { fireEvent.press(screen.getByText("Volver a intentar")); });
  await screen.findByText("No pudimos confirmar que estas 2 ventas llegaron a Kira Store");
  expect(await pendingOrderStore.read(companyId, id(3))).toMatchObject({ success: true, data: { rejection: { code: "ACCESS_DEACTIVATED" } } });
});

test("a kept sale of a branch names it, to register it by hand", async () => {
  await pendingOrderStore.save(sale(3, { branchName: "Surco" }));
  render(<UnsentSales companyId={companyId} companyName="Kira Store" attempt={0} />);
  await screen.findByText("Sucursal: Surco");
});
