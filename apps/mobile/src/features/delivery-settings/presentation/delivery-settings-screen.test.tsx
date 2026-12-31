import { peruPlaces } from "@shared/countries/peru/places";
import { TextInput } from "react-native";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import type { DeliveryOptionsResponse } from "@shared/contracts/delivery-settings";
import { deliverySettings } from "@mobile/features/delivery-settings/composition";
import DeliverySettingsScreen from "@mobile/features/delivery-settings/presentation/delivery-settings-screen";
import "@mobile/i18n";

// A reload re-renders the whole screen; on a loaded host it exceeds the 1 s default of findBy/waitFor and the 5 s of a test.
configure({ asyncUtilTimeout: 5000 });
jest.setTimeout(15000);

jest.mock("@mobile/features/delivery-settings/composition", () => ({ deliverySettings: { get: jest.fn(), save: jest.fn(), getOptions: jest.fn(),
  saveZone: jest.fn(), createOption: jest.fn(), saveOption: jest.fn() } }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "company", country: "PE" } } }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@expo/ui/community/menu", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return { MenuView: ({ children, ...props }: { children: React.ReactNode }) => <View testID="menu" {...props}>{children}</View> };
});
const mockUsePreventRemove = jest.fn();
const mockShowConfirmation = jest.fn();
jest.mock("expo-router", () => ({ useNavigation: () => ({ dispatch: jest.fn() }) }));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: (...args: unknown[]) => mockUsePreventRemove(...args) }));
jest.mock("@mobile/components/ui/show-confirmation", () => ({ showConfirmation: (...args: unknown[]) => mockShowConfirmation(...args) }));

const get = jest.mocked(deliverySettings.get);
const save = jest.mocked(deliverySettings.save);
const getOptions = jest.mocked(deliverySettings.getOptions);
const saveZone = jest.mocked(deliverySettings.saveZone);
const createOption = jest.mocked(deliverySettings.createOption);
const saveOption = jest.mocked(deliverySettings.saveOption);

const shalom = { id: "00000000-0000-4000-8000-000000000101", name: "Shalom", selectable: true, departmentCodes: ["15"] };
const olva = { id: "00000000-0000-4000-8000-000000000102", name: "Olva", selectable: false, departmentCodes: [] };
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const home = { id: "00000000-0000-4000-8000-000000000011", method: "home" as const, name: "Motorizado", enabled: true, price: money(8), deliveryPayment: "prepaid" as const,
  extraFee: null, dispatch: null };
const agency = { id: "00000000-0000-4000-8000-000000000012", method: "agency" as const, name: "Shalom", enabled: true, price: money(12), deliveryPayment: "prepaid" as const,
  extraFee: null, dispatch: { weekdays: [2 as const, 4 as const], transitDays: 4 as const }, courierId: shalom.id };
const zone = { id: "00000000-0000-4000-8000-000000000010", name: "Provincias", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150122"], options: [home, agency] };
const point = { name: "Tienda", address: "Av. Lima 1", instructions: null };
const settings = { version: 5, home: { enabled: true }, agency: { enabled: true }, couriers: [], store: { enabled: false as const, pickupPoint: point } };
const options: DeliveryOptionsResponse = { version: 5, currency: "PEN", home: { enabled: true }, agency: { enabled: true }, couriers: [shalom, olva], zones: [zone] };
const offline = err({ code: "NETWORK_ERROR" as const, message: "Private detail" });
const stale = err({ code: "DELIVERY_SETTINGS_CONFLICT" as const, message: "Private detail" });

beforeEach(() => {
  jest.clearAllMocks();
  get.mockResolvedValue(ok(settings));
  getOptions.mockResolvedValue(ok(options));
});

const open = async () => {
  const screen = render(<DeliverySettingsScreen />);
  await screen.findByText("Provincias");
  return screen;
};
const row = (screen: ReturnType<typeof render>, name: string) => screen.getByLabelText(new RegExp(`^${name}\\. `));
const price = (screen: ReturnType<typeof render>) => screen.getByLabelText("Tarifa (S/) *");
const choose = (screen: ReturnType<typeof render>, index: number, choice: number) =>
  fireEvent(screen.getAllByTestId("menu")[index]!, "pressAction", { nativeEvent: { event: String(choice) } });

test("a row says its method, days, transit time and price, in words for a screen reader", async () => {
  const screen = await open();
  expect(screen.getByText("Agencia · M J · Llega en 4 días")).toBeTruthy();
  expect(screen.getByText("Domicilio · Sin días de despacho")).toBeTruthy();
  expect(screen.getByLabelText("Shalom. Agencia · Martes, Jueves · Llega en 4 días. S/ 12.00")).toBeTruthy();
});

test("saving an option sends only that option and keeps the draft on a conflict", async () => {
  saveOption.mockResolvedValueOnce(stale).mockResolvedValueOnce(ok({ ...options, version: 8, zones: [{ ...zone, options: [home, { ...agency, price: money(14) }] }] }));
  getOptions.mockResolvedValueOnce(ok(options)).mockResolvedValueOnce(ok({ ...options, version: 7 }));
  get.mockResolvedValueOnce(ok(settings)).mockResolvedValueOnce(ok({ ...settings, version: 7 }));
  const screen = await open();
  fireEvent.press(row(screen, "Shalom"));
  fireEvent.changeText(price(screen), "14");
  fireEvent.press(screen.getByText("Guardar envío"));
  await screen.findByText("La configuración cambió mientras editabas. Revisa los datos actuales y guarda de nuevo.");
  await waitFor(() => expect(getOptions).toHaveBeenCalledTimes(2));
  expect(price(screen).props.value).toBe("14");
  expect(screen.queryByText("Private detail")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: "Guardar envío" }).props.accessibilityState.disabled).toBe(false));
  fireEvent.press(screen.getByText("Guardar envío"));
  await waitFor(() => expect(screen.queryByText("Guardar envío")).toBeNull());
  expect(saveOption).toHaveBeenLastCalledWith(peruPlaces, agency.id, { expectedVersion: 7, courierId: shalom.id, enabled: true, price: money(14), deliveryPayment: "prepaid",
    extraFee: null, dispatch: { weekdays: [2, 4], transitDays: 4 } });
  expect(screen.getByText("S/ 14.00")).toBeTruthy();
  expect(saveZone).not.toHaveBeenCalled();
  expect(createOption).not.toHaveBeenCalled();
});

test("a lost answer offers a retry and blocks any other save", async () => {
  saveOption.mockResolvedValueOnce(offline).mockResolvedValueOnce(ok({ ...options, version: 6 }));
  const screen = await open();
  fireEvent.press(row(screen, "Shalom"));
  fireEvent.changeText(price(screen), "14");
  fireEvent.press(screen.getByText("Guardar envío"));
  await screen.findByText("No pudimos confirmar si se guardó.");
  expect(screen.getByRole("button", { name: "Guardar envío" }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByLabelText("Ofrecer entrega a domicilio").props.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Agregar zona" }).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(screen.getByText("Reintentar"));
  await waitFor(() => expect(screen.queryByText("Guardar envío")).toBeNull());
  expect(saveOption.mock.calls[1]).toEqual(saveOption.mock.calls[0]);
});

test("giving up an unanswered save reads what was stored before saving again", async () => {
  save.mockResolvedValueOnce(offline);
  const screen = await open();
  fireEvent(screen.getByLabelText("Ofrecer entrega a domicilio"), "valueChange", false);
  await screen.findByText("No pudimos confirmar si se guardó.");
  expect(screen.getByLabelText("Ofrecer entrega a domicilio").props.value).toBe(true);
  expect(screen.getByLabelText("Ofrecer envío a agencia").props.disabled).toBe(true);
  fireEvent.press(screen.getByText("Recargar configuración"));
  await waitFor(() => expect(screen.getByLabelText("Ofrecer envío a agencia").props.disabled).toBe(false));
  expect(getOptions).toHaveBeenCalledTimes(2);
});

test("a method switch saves at once and the next save uses the answered version", async () => {
  save.mockResolvedValueOnce(ok({ ...settings, version: 6, home: { enabled: false } }));
  saveZone.mockResolvedValueOnce(ok({ ...options, version: 7, home: { enabled: false } }));
  const screen = await open();
  fireEvent(screen.getByLabelText("Ofrecer entrega a domicilio"), "valueChange", false);
  expect(screen.getByText("Guardando…")).toBeTruthy();
  await screen.findByText("Guardado");
  expect(save).toHaveBeenCalledWith({ expectedVersion: 5, home: { enabled: false }, agency: { enabled: true }, store: settings.store });
  fireEvent.press(screen.getByLabelText("Editar zona Provincias"));
  fireEvent.press(screen.getByText("Guardar zona"));
  await waitFor(() => expect(saveZone).toHaveBeenCalledWith(peruPlaces, zone.id, { expectedVersion: 6, name: "Provincias", enabled: true, departmentCodes: [], provinceCodes: [],
    districtCodes: ["150122"] }));
});

test("opening another editor with unsaved changes asks first", async () => {
  const screen = await open();
  fireEvent.press(screen.getByLabelText("Editar recojo en tienda"));
  fireEvent.changeText(screen.getByLabelText("Dirección *"), "Calle 9");
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  fireEvent.press(row(screen, "Shalom"));
  expect(mockShowConfirmation).toHaveBeenCalledWith(expect.objectContaining({ title: "Tienes cambios sin guardar", confirmLabel: "Descartar cambios", cancelLabel: "Seguir editando" }));
  expect(screen.queryByText("Guardar envío")).toBeNull();
  act(() => mockShowConfirmation.mock.lastCall![0].onConfirm());
  expect(screen.getByText("Guardar envío")).toBeTruthy();
  expect(screen.queryByLabelText("Dirección *")).toBeNull();
  // Nothing changed in the option, so going on from it asks nothing.
  mockShowConfirmation.mockClear();
  fireEvent.press(screen.getByLabelText("Editar zona Provincias"));
  expect(mockShowConfirmation).not.toHaveBeenCalled();
  expect(screen.getByText("Guardar zona")).toBeTruthy();
});

test("an option whose courier has no agencies says so and one without courier cannot be turned on", async () => {
  const lost = { ...agency, id: "00000000-0000-4000-8000-000000000013", name: "Olva vieja", courierId: olva.id };
  const orphan = { ...agency, id: "00000000-0000-4000-8000-000000000014", name: "Sin courier", courierId: null, enabled: false };
  getOptions.mockResolvedValue(ok({ ...options, couriers: [{ ...shalom }, olva], zones: [{ ...zone, options: [lost, orphan] }] }));
  const screen = await open();
  expect(screen.getByText(/Sin agencias disponibles/)).toBeTruthy();
  // A note that is a sentence does not leave «..» in what a screen reader says.
  expect(screen.queryByLabelText(/\.\./)).toBeNull();
  fireEvent.press(row(screen, "Sin courier"));
  fireEvent(screen.getByLabelText("Activo"), "valueChange", true);
  expect(screen.getByText("Elige un courier.")).toBeTruthy();
  expect(screen.getByLabelText("Activo").props.value).toBe(false);
  // Olva, without agencies, is not a choice.
  expect(screen.getAllByTestId("menu")[0]!.props.actions.map((action: { title: string }) => action.title)).toEqual(["Shalom"]);
  choose(screen, 0, 0);
  fireEvent(screen.getByLabelText("Activo"), "valueChange", true);
  expect(screen.getByLabelText("Activo").props.value).toBe(true);
});

test("store pickup without a saved point turns on only when the point is saved", async () => {
  get.mockResolvedValue(ok({ ...settings, store: { enabled: false, pickupPoint: null } }));
  save.mockResolvedValueOnce(ok({ ...settings, version: 6, store: { enabled: true, pickupPoint: point } }));
  const screen = await open();
  fireEvent.press(screen.getByLabelText("Editar recojo en tienda"));
  fireEvent.changeText(screen.getByLabelText("Nombre del punto de recojo *"), "Tienda");
  fireEvent(screen.getByLabelText("Ofrecer recojo en tienda"), "valueChange", true);
  expect(mockShowConfirmation).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Nombre del punto de recojo *").props.value).toBe("Tienda");
  fireEvent.changeText(screen.getByLabelText("Nombre del punto de recojo *"), "");
  expect(screen.getByText("Completa el nombre y la dirección para activar el recojo.")).toBeTruthy();
  expect(screen.getByLabelText("Ofrecer recojo en tienda").props.value).toBe(false);
  fireEvent.press(screen.getByText("Guardar"));
  expect(screen.getAllByText("Completa este campo.")).toHaveLength(2);
  expect(save).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText("Nombre del punto de recojo *"), "Tienda");
  fireEvent.changeText(screen.getByLabelText("Dirección *"), "Av. Lima 1");
  fireEvent.press(screen.getByText("Guardar"));
  await waitFor(() => expect(screen.getByLabelText("Ofrecer recojo en tienda").props.value).toBe(true));
  expect(save).toHaveBeenCalledWith({ expectedVersion: 5, home: { enabled: true }, agency: { enabled: true }, store: { enabled: true, pickupPoint: point } });
  expect(screen.getByText("Tienda · Av. Lima 1")).toBeTruthy();
});

test("a method turned on without coverage shows its warning", async () => {
  getOptions.mockResolvedValue(ok({ ...options, zones: [] }));
  const screen = render(<DeliverySettingsScreen />);
  await screen.findByText("Falta una opción de domicilio activa con cobertura");
  expect(screen.getByText("Falta una opción de agencia activa con cobertura")).toBeTruthy();
  expect(screen.getAllByText("Ir a zonas y envíos")).toHaveLength(2);
  expect(screen.getByText("Aún no tienes zonas. Agrega una para definir a dónde envías y cuánto cuesta.")).toBeTruthy();
});

test("each day button announces its full name and whether it is selected", async () => {
  const screen = await open();
  fireEvent.press(row(screen, "Shalom"));
  const selected = () => ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]
    .filter(name => screen.getByRole("button", { name }).props.accessibilityState.selected);
  expect(selected()).toEqual(["Martes", "Jueves"]);
  fireEvent.press(screen.getByRole("button", { name: "Lunes" }));
  fireEvent.press(screen.getByRole("button", { name: "Martes" }));
  expect(selected()).toEqual(["Lunes", "Jueves"]);
});

test("a new agency option names its courier and starts on working days", async () => {
  createOption.mockResolvedValueOnce(ok({ ...options, version: 6 }));
  getOptions.mockResolvedValue(ok({ ...options, zones: [{ ...zone, options: [] }] }));
  const screen = await open();
  expect(screen.getByText("Esta zona aún no tiene envíos.")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Agregar envío en Provincias"));
  fireEvent.press(screen.getByRole("radio", { name: "Agencia" }));
  fireEvent.changeText(price(screen), "12");
  choose(screen, 1, 3);
  fireEvent.press(screen.getByText("Guardar envío"));
  await waitFor(() => expect(createOption).toHaveBeenCalledWith(peruPlaces, zone.id, { method: "agency", expectedVersion: 5, courierId: shalom.id, enabled: true, price: money(12),
    deliveryPayment: "prepaid", extraFee: null, dispatch: { weekdays: [1, 2, 3, 4, 5], transitDays: 3 } }));
});

test("a name core finds taken is shown next to it and the draft stays", async () => {
  saveOption.mockResolvedValueOnce(err({ code: "INVALID_DELIVERY_OPTION", field: "name", reason: "name_taken", message: "Private detail" }));
  const screen = await open();
  fireEvent.press(row(screen, "Motorizado"));
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Taxi");
  fireEvent.press(screen.getByText("Guardar envío"));
  await screen.findByText("Esta zona ya tiene un envío con el nombre Taxi.");
  expect(screen.getByLabelText("Nombre *").props.value).toBe("Taxi");
  expect(screen.getByRole("button", { name: "Guardar envío" }).props.accessibilityState.disabled).toBe(false);
});

test("a district is found by its exact name, and by its province when many share it", async () => {
  saveZone.mockResolvedValueOnce(ok({ ...options, version: 6 }));
  const screen = await open();
  fireEvent.press(screen.getByText("Agregar zona"));
  fireEvent.changeText(screen.getByLabelText("Nombre de la zona *"), "Norte");
  const search = screen.getByPlaceholderText("Buscar departamento, provincia o distrito");
  fireEvent.changeText(search, "ate");
  expect(screen.getByText("Ate · distrito, Lima")).toBeTruthy();
  fireEvent.changeText(search, "santa rosa lima");
  fireEvent.press(screen.getByText("Santa Rosa · distrito, Lima"));
  fireEvent.press(screen.getByText("Guardar zona"));
  await waitFor(() => expect(saveZone).toHaveBeenCalledWith(peruPlaces, null, { expectedVersion: 5, name: "Norte", enabled: true, departmentCodes: [], provinceCodes: [], districtCodes: ["150139"] }));
});

test("places are found by two letters, say what they are and are removed by their chip", async () => {
  saveZone.mockResolvedValueOnce(ok({ ...options, version: 6 }));
  const screen = await open();
  fireEvent.press(screen.getByText("Agregar zona"));
  fireEvent.press(screen.getByText("Guardar zona"));
  expect(screen.getByText("Escribe un nombre.")).toBeTruthy();
  expect(screen.getByText("Agrega al menos un lugar.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Nombre de la zona *"), "Sur");
  const search = screen.getByPlaceholderText("Buscar departamento, provincia o distrito");
  fireEvent.changeText(search, "m");
  expect(screen.queryByText("Sin resultados")).toBeNull();
  fireEvent.changeText(search, "xq");
  expect(screen.getByText("Sin resultados")).toBeTruthy();
  fireEvent.changeText(search, "miraflores");
  fireEvent.press(screen.getByText("Miraflores · distrito, Lima"));
  expect(screen.getByText("Comparte 1 distrito con Provincias. Esos distritos recibirán las tarifas de ambas zonas.")).toBeTruthy();
  fireEvent.changeText(search, "arequipa");
  fireEvent.press(screen.getByText("Arequipa · departamento"));
  fireEvent.press(screen.getByLabelText("Quitar Miraflores · distrito, Lima"));
  fireEvent.press(screen.getByText("Guardar zona"));
  await waitFor(() => expect(saveZone).toHaveBeenCalledWith(peruPlaces, null, { expectedVersion: 5, name: "Sur", enabled: true, departmentCodes: ["04"], provinceCodes: [], districtCodes: [] }));
});

test("a load failure offers Reintentar and is never an empty list", async () => {
  getOptions.mockResolvedValueOnce(err({ code: "SERVER_ERROR", message: "Private detail" }));
  const screen = render(<DeliverySettingsScreen />);
  await screen.findByText("No se pudo cargar la configuración");
  expect(screen.queryByText("Agregar zona")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: /Reintentar/ }));
  await screen.findByText("Provincias");
});

test("Cancelar leaves the editor without asking and keeps nothing", async () => {
  const screen = await open();
  const focus = jest.spyOn(TextInput.prototype, "focus");
  fireEvent.press(row(screen, "Shalom"));
  fireEvent.changeText(price(screen), "99");
  fireEvent.press(screen.getByText("Cancelar"));
  expect(mockShowConfirmation).not.toHaveBeenCalled();
  fireEvent.press(row(screen, "Shalom"));
  expect(price(screen).props.value).toBe("12");
  expect(focus).not.toHaveBeenCalled();
});

test("choosing a courier with agencies removes the notice of the saved one", async () => {
  const andes = { id: "00000000-0000-4000-8000-000000000103", name: "Andes", selectable: true, departmentCodes: ["15"] };
  getOptions.mockResolvedValue(ok({ ...options, couriers: [{ ...shalom, selectable: false, departmentCodes: [] }, andes] }));
  const screen = await open();
  fireEvent.press(row(screen, "Shalom"));
  expect(screen.getByText("Sin agencias disponibles")).toBeTruthy();
  const actions = screen.getAllByTestId("menu")[0]!.props.actions.map((action: { title: string }) => action.title);
  choose(screen, 0, actions.indexOf("Andes"));
  expect(screen.queryByText("Sin agencias disponibles")).toBeNull();
});

const addZone = async (answer: DeliveryOptionsResponse) => {
  saveZone.mockResolvedValueOnce(offline).mockResolvedValueOnce(stale);
  getOptions.mockResolvedValueOnce(ok(options)).mockResolvedValueOnce(ok(answer));
  get.mockResolvedValueOnce(ok(settings)).mockResolvedValueOnce(ok({ ...settings, version: answer.version }));
  const screen = await open();
  fireEvent.press(screen.getByText("Agregar zona"));
  fireEvent.changeText(screen.getByLabelText("Nombre de la zona *"), "Sur");
  const search = screen.getByPlaceholderText("Buscar departamento, provincia o distrito");
  fireEvent.changeText(search, "arequipa");
  fireEvent.press(screen.getByText("Arequipa · departamento"));
  fireEvent.press(screen.getByText("Guardar zona"));
  await screen.findByText("No pudimos confirmar si se guardó.");
  fireEvent.press(screen.getByText("Reintentar"));
  return screen;
};
const south = { ...zone, id: "00000000-0000-4000-8000-000000000020", name: "Sur", departmentCodes: ["04"], districtCodes: [], options: [] };

test("retrying a new zone that had been stored closes its editor instead of offering to create it again", async () => {
  const screen = await addZone({ ...options, version: 6, zones: [zone, south] });
  await waitFor(() => expect(screen.queryByText("Guardar zona")).toBeNull());
  expect(screen.getByText("Sur")).toBeTruthy();
  expect(screen.queryByText("La configuración cambió mientras editabas. Revisa los datos actuales y guarda de nuevo.")).toBeNull();
});

test("retrying a new zone that was not stored keeps the draft and says the settings changed", async () => {
  const screen = await addZone({ ...options, version: 7 });
  await screen.findByText("La configuración cambió mientras editabas. Revisa los datos actuales y guarda de nuevo.");
  expect(screen.getByLabelText("Nombre de la zona *").props.value).toBe("Sur");
});

test("a valid extra fee is sent and shown in its row", async () => {
  const extraFee = { name: "Embalaje", amount: money(2.5), payment: "prepaid" as const };
  saveOption.mockResolvedValueOnce(ok({ ...options, version: 6, zones: [{ ...zone, options: [{ ...home, price: money(0), extraFee }, agency] }] }));
  const screen = await open();
  fireEvent.press(row(screen, "Motorizado"));
  fireEvent.press(screen.getByText("Cargo adicional"));
  fireEvent.changeText(screen.getByLabelText("Nombre del cargo"), "Embalaje");
  fireEvent.changeText(screen.getByLabelText("Monto del cargo (S/)"), "2.50");
  fireEvent.changeText(price(screen), "0");
  fireEvent.press(screen.getByText("Guardar envío"));
  await waitFor(() => expect(saveOption).toHaveBeenCalledWith(peruPlaces, home.id, expect.objectContaining({ price: money(0), extraFee })));
  expect(await screen.findByText("Embalaje · S/ 2.50")).toBeTruthy();
  expect(screen.getByText("Gratis")).toBeTruthy();
});

test("a zone says which enabled zones share its places and ignores disabled ones", async () => {
  const off = { ...zone, id: south.id, name: "Apagada", enabled: false, options: [] };
  getOptions.mockResolvedValue(ok({ ...options, zones: [off] }));
  const screen = render(<DeliverySettingsScreen />);
  await screen.findByText("Apagada");
  fireEvent.press(screen.getByText("Agregar zona"));
  fireEvent.changeText(screen.getByPlaceholderText("Buscar departamento, provincia o distrito"), "miraflores");
  fireEvent.press(screen.getByText("Miraflores · distrito, Lima"));
  expect(screen.queryByText(/^Comparte/)).toBeNull();
});

test("core's refusal goes away when the option is edited", async () => {
  saveOption.mockResolvedValueOnce(err({ code: "INVALID_DELIVERY_OPTION", field: "name", reason: "name_taken", message: "Private detail" }));
  const screen = await open();
  fireEvent.press(row(screen, "Motorizado"));
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Taxi");
  fireEvent.press(screen.getByText("Guardar envío"));
  await screen.findByText("Esta zona ya tiene un envío con el nombre Taxi.");
  fireEvent.changeText(screen.getByLabelText("Nombre *"), "Taxi Sur");
  expect(screen.queryByText(/Esta zona ya tiene un envío/)).toBeNull();
});

test("unmarking a day and marking it again is not a change", async () => {
  const screen = await open();
  fireEvent.press(row(screen, "Shalom"));
  fireEvent.press(screen.getByRole("button", { name: "Martes" }));
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  fireEvent.press(screen.getByRole("button", { name: "Martes" }));
  expect(mockUsePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
});
