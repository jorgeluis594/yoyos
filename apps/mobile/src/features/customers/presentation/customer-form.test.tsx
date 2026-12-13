import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { CustomerSheet } from "@mobile/features/customers/presentation/customer-sheet";
import i18n from "@mobile/i18n";

jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});

const carla = { id: "00000000-0000-4000-8000-000000000011", name: "Carla Ríos", phone: "+51977909427",
  document: { type: "national_id" as const, number: "45678912" }, lastBilling: null };
const noPhone = { ...carla, id: "00000000-0000-4000-8000-000000000012", name: "Luis Paredes", phone: null };
const search = jest.fn();
const conflicts = jest.fn();
const api = { search: (...args: unknown[]) => search(...args), conflicts: (...args: unknown[]) => conflicts(...args) } as never;

beforeEach(async () => { jest.useFakeTimers(); search.mockReset(); conflicts.mockReset(); await i18n.changeLanguage("es"); });
afterEach(() => { jest.useRealTimers(); });

const openNewCustomer = async (text: string) => {
  fireEvent.changeText(screen.getByLabelText(/Buscar por documento o celular/), text);
  await act(async () => { jest.advanceTimersByTime(250); });
  await screen.findByText(/No hay clientes con/);
  fireEvent.press(screen.getByText("Nuevo cliente"));
};

test("online duplicate shows Ya existe Carla Ríos con ese celular with Usar Carla Ríos", async () => {
  const onSelect = jest.fn();
  search.mockResolvedValueOnce(ok({ customers: [], truncated: false, hasCustomers: true })).mockResolvedValueOnce(ok({ customers: [carla], truncated: false, hasCustomers: true }));
  conflicts.mockResolvedValue(ok({ byPhone: { id: carla.id, name: "Carla Ríos" }, byDocument: null }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={onSelect} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("977909427");
  fireEvent.changeText(screen.getAllByLabelText(/Nombre/)[0], "Rosa Díaz");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(await screen.findByText("Ya existe Carla Ríos con ese celular.")).toBeTruthy();
  expect(conflicts).toHaveBeenCalledWith({ phone: "+51977909427", document: null });
  expect(onSelect).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByText("Usar Carla Ríos")); });
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith({ kind: "picked", customerId: carla.id, name: "Carla Ríos", phone: "+51977909427",
    document: carla.document, lastBilling: null }));
});

test("Usar cliente validates in place and a new customer without duplicates is returned as typed", async () => {
  const onSelect = jest.fn();
  search.mockResolvedValue(ok({ customers: [], truncated: false, hasCustomers: true }));
  conflicts.mockResolvedValue(ok({ byPhone: null, byDocument: null }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={onSelect} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("999888777");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(screen.getByText("Escribe el nombre del cliente.")).toBeTruthy();
  expect(conflicts).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getAllByLabelText(/Nombre/)[0], "Rosa Díaz");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(onSelect).toHaveBeenCalledWith({ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null });
});

test("a duplicate check that fails still returns the typed customer", async () => {
  const onSelect = jest.fn();
  search.mockResolvedValue(ok({ customers: [], truncated: false, hasCustomers: true }));
  conflicts.mockResolvedValue(err({ code: "REQUEST_FAILED", message: "offline" }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={onSelect} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("999888777");
  fireEvent.changeText(screen.getAllByLabelText(/Nombre/)[0], "Rosa Díaz");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(onSelect).toHaveBeenCalledWith({ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null });
});

test("8 digits typed in search go to the document of Nuevo cliente", async () => {
  search.mockResolvedValue(ok({ customers: [], truncated: false, hasCustomers: true }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={jest.fn()} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("45678912");
  expect(screen.getByLabelText(/Número/).props.value).toBe("45678912");
});

test("a picked customer without phone opens Completar cliente and keeps the data on the order only", async () => {
  const onSelect = jest.fn();
  search.mockResolvedValue(ok({ customers: [noPhone], truncated: false, hasCustomers: true }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={onSelect} onRemove={jest.fn()} onClose={jest.fn()} />);
  fireEvent.changeText(screen.getByLabelText(/Buscar por documento o celular/), "4567");
  await act(async () => { jest.advanceTimersByTime(250); });
  fireEvent.press(await screen.findByLabelText("Luis Paredes, DNI 45678912"));
  expect(screen.getByText("Completar cliente")).toBeTruthy();
  expect(screen.getAllByLabelText(/Nombre/)[0].props.value).toBe("Luis Paredes");
  expect(screen.getByText("DNI 45678912")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText(/Celular/), "911222333");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(conflicts).not.toHaveBeenCalled();
  expect(onSelect).toHaveBeenCalledWith({ kind: "picked", customerId: noPhone.id, name: "Luis Paredes", phone: "+51911222333", document: noPhone.document, lastBilling: null });
});

test("Usar Carla Ríos for a customer without phone opens Completar cliente with her name and sends it under her id", async () => {
  const onSelect = jest.fn();
  const carlaNoPhone = { ...carla, phone: null };
  search.mockResolvedValueOnce(ok({ customers: [], truncated: false, hasCustomers: true })).mockResolvedValueOnce(ok({ customers: [carlaNoPhone], truncated: false, hasCustomers: true }));
  conflicts.mockResolvedValue(ok({ byPhone: null, byDocument: { id: carla.id, name: "Carla Ríos" } }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={onSelect} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("45678912");
  fireEvent.changeText(screen.getAllByLabelText(/Nombre/)[0], "Rosa Díaz");
  fireEvent.changeText(screen.getByLabelText(/Celular/), "999888777");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(await screen.findByText("Ya existe Carla Ríos con ese documento.")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText("Usar Carla Ríos")); });
  expect(await screen.findByText("Completar cliente")).toBeTruthy();
  expect(screen.queryByText(/Ya existe/)).toBeNull();
  expect(screen.getAllByLabelText(/Nombre/)[0].props.value).toBe("Carla Ríos");
  fireEvent.changeText(screen.getByLabelText(/Celular/), "911222333");
  await act(async () => { fireEvent.press(screen.getByText("Usar cliente")); });
  expect(onSelect).toHaveBeenCalledWith({ kind: "picked", customerId: carla.id, name: "Carla Ríos", phone: "+51911222333", document: carla.document, lastBilling: null });
});

test("Volver a buscar keeps the typed Nuevo cliente and the search answer", async () => {
  search.mockResolvedValue(ok({ customers: [], truncated: false, hasCustomers: true }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={jest.fn()} onRemove={jest.fn()} onClose={jest.fn()} />);
  await openNewCustomer("999888777");
  fireEvent.changeText(screen.getAllByLabelText(/Nombre/)[0], "Rosa Díaz");
  fireEvent.press(screen.getByText("Volver a buscar"));
  expect(screen.getByText("No hay clientes con «999888777». Busca por documento o celular.")).toBeTruthy();
  expect(screen.queryByText("Buscando…")).toBeNull();
  fireEvent.press(screen.getByText("Nuevo cliente"));
  expect(screen.getAllByLabelText(/Nombre/)[0].props.value).toBe("Rosa Díaz");
  expect(screen.getByLabelText(/Celular/).props.value).toBe("999888777");
});

test("a search in flight when opening Completar cliente answers before going back", async () => {
  let answer: (value: unknown) => void = () => undefined;
  search.mockResolvedValueOnce(ok({ customers: [noPhone], truncated: false, hasCustomers: true }))
    .mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  render(<CustomerSheet customer={undefined} api={api} onSelect={jest.fn()} onRemove={jest.fn()} onClose={jest.fn()} />);
  fireEvent.changeText(screen.getByLabelText(/Buscar por documento o celular/), "4567");
  await act(async () => { jest.advanceTimersByTime(250); });
  await screen.findByLabelText("Luis Paredes, DNI 45678912");
  fireEvent.changeText(screen.getByLabelText(/Buscar por documento o celular/), "45678");
  await act(async () => { jest.advanceTimersByTime(250); });
  fireEvent.press(screen.getByLabelText("Luis Paredes, DNI 45678912"));
  expect(screen.getByText("Completar cliente")).toBeTruthy();
  await act(async () => { answer(ok({ customers: [noPhone], truncated: false, hasCustomers: true })); });
  fireEvent.press(screen.getByText("Volver a buscar"));
  expect(screen.queryByText("Buscando…")).toBeNull();
  expect(screen.getByLabelText("Luis Paredes, DNI 45678912")).toBeTruthy();
});
