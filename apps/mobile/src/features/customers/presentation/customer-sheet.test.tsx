import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { OrderCustomerCard } from "@mobile/features/orders/presentation/order-customer-card";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";
import i18n from "@mobile/i18n";

const mockSearch = jest.fn();
const mockConflicts = jest.fn();
const mockAnnounceFocus = jest.fn();
jest.mock("@mobile/features/products/presentation/announce-focus", () => ({ announceFocus: (...args: unknown[]) => mockAnnounceFocus(...args) }));
jest.mock("@mobile/features/customers/composition", () => ({ customers: {
  search: (...args: unknown[]) => mockSearch(...args), conflicts: (...args: unknown[]) => mockConflicts(...args) } }));
jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});

const carla = { id: "00000000-0000-4000-8000-000000000011", name: "Carla Ríos", phone: "+51977909427",
  document: { type: "national_id" as const, number: "45678912" },
  lastBilling: { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: null } };
const found = (customers: unknown[], extra: Record<string, unknown> = {}) => ok({ customers, truncated: false, hasCustomers: true, ...extra });

function Host({ initial }: Readonly<{ initial?: DraftCustomer }>) {
  const [customer, setCustomer] = useState<DraftCustomer | undefined>(initial);
  return <OrderCustomerCard customer={customer} busy={false} onChange={setCustomer} />;
}
const typeAndWait = async (text: string) => {
  fireEvent.changeText(screen.getByLabelText(/Buscar por documento o celular/), text);
  await act(async () => { jest.advanceTimersByTime(250); });
};

beforeEach(async () => { jest.useFakeTimers(); mockSearch.mockReset(); mockConflicts.mockReset(); mockAnnounceFocus.mockReset(); await i18n.changeLanguage("es"); });
afterEach(() => { jest.useRealTimers(); });

test("searching 4567 lists Carla with DNI and phone and picking fills the card", async () => {
  mockSearch.mockResolvedValue(found([carla]));
  render(<Host />);
  expect(screen.getByText("Sin cliente: la venta queda como Público general.")).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  await typeAndWait("4567");
  expect(mockSearch).toHaveBeenCalledWith("4567", expect.any(AbortSignal));
  const row = await screen.findByLabelText("Carla Ríos, DNI 45678912, celular +51 977 909 427");
  expect(screen.getByText("DNI 45678912 · +51 977 909 427")).toBeTruthy();
  fireEvent.press(row);
  expect(screen.getByLabelText("Cliente · opcional: Carla Ríos · +51 977 909 427")).toBeTruthy();
  expect(screen.getByText("DNI 45678912")).toBeTruthy();
  expect(screen.getByText("Facturación: RUC 20601234567 · Comercial Kira S.A.C.")).toBeTruthy();
  expect(screen.queryByLabelText(/Buscar por documento o celular/)).toBeNull();
});

test("shows Escribe al menos 3 caracteres below three characters", async () => {
  render(<Host />);
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  expect(screen.getByText("Busca por documento o celular.")).toBeTruthy();
  await typeAndWait("45");
  expect(screen.getByText("Escribe al menos 3 caracteres.")).toBeTruthy();
  expect(mockSearch).not.toHaveBeenCalled();
});

test("no results offers Nuevo cliente with 999888777 in Celular", async () => {
  mockSearch.mockResolvedValue(found([]));
  render(<Host />);
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  await typeAndWait("999888777");
  expect(await screen.findByText("No hay clientes con «999888777». Busca por documento o celular.")).toBeTruthy();
  fireEvent.press(screen.getByText("Nuevo cliente"));
  expect(screen.getByLabelText(/Celular/).props.value).toBe("999888777");
  expect(screen.getByLabelText("País del celular")).toBeTruthy();
});

test("a new search aborts the previous request", async () => {
  mockSearch.mockImplementation(() => new Promise(() => undefined));
  render(<Host />);
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  await typeAndWait("4567");
  const first = mockSearch.mock.calls[0][1] as AbortSignal;
  expect(first.aborted).toBe(false);
  await typeAndWait("45678");
  expect(first.aborted).toBe(true);
  expect((mockSearch.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
});

test("a failed search shows the error with Reintentar and Nuevo cliente, and retrying searches again", async () => {
  mockSearch.mockResolvedValueOnce(err({ code: "REQUEST_FAILED", message: "offline" })).mockResolvedValueOnce(found([carla]));
  render(<Host />);
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  await typeAndWait("977909");
  expect(await screen.findByText("No se pudo buscar. Revisa tu conexión.")).toBeTruthy();
  expect(screen.getByText("Nuevo cliente")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText("Reintentar")); });
  await waitFor(() => expect(screen.getByLabelText("Carla Ríos, DNI 45678912, celular +51 977 909 427")).toBeTruthy());
});

test("a business without customers says so and a full page says it shows the first 20", async () => {
  mockSearch.mockResolvedValueOnce(found([], { hasCustomers: false })).mockResolvedValueOnce(found([carla], { truncated: true }));
  render(<Host />);
  fireEvent.press(screen.getByLabelText(/Agregar cliente/));
  await typeAndWait("4567");
  expect(await screen.findByText("Todavía no tienes clientes. Se crean solos con cada venta.")).toBeTruthy();
  await typeAndWait("45678");
  expect(await screen.findByText("Mostrando los primeros 20. Escribe más para afinar.")).toBeTruthy();
});

test("a picked customer offers Cambiar cliente and Quitar cliente, and a new customer shows Nuevo cliente as second line", async () => {
  render(<Host initial={{ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null }} />);
  expect(screen.getByText("Nuevo cliente")).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/Cliente · opcional/));
  expect(screen.getByText("Cambiar cliente")).toBeTruthy();
  fireEvent.press(screen.getByText("Quitar cliente"));
  expect(screen.getByText("Sin cliente: la venta queda como Público general.")).toBeTruthy();
});

test("closing the sheet keeps the sale's customer and hands focus back to the card row", async () => {
  render(<Host initial={{ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null }} />);
  fireEvent.press(screen.getByLabelText(/Cliente · opcional/));
  fireEvent.press(screen.getByText("Cerrar"));
  act(() => { jest.runOnlyPendingTimers(); });
  expect(mockAnnounceFocus).toHaveBeenCalledTimes(1);
  expect(mockAnnounceFocus.mock.calls[0][0]).toBeTruthy();
  expect(screen.queryByLabelText(/Buscar por documento o celular/)).toBeNull();
  expect(screen.getByLabelText("Cliente · opcional: Rosa Díaz · +51 999 888 777")).toBeTruthy();
});
