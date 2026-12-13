import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, AppState } from "react-native";
import i18n from "@mobile/i18n";
import { createFakeReader, ownerKey } from "../application/fakes";
import { PaymentReaderScreen } from "./payment-reader-screen";

jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("react-native-reanimated", () => ({ __esModule: true, default: { View: jest.requireActual("react-native").View }, FadeIn: { duration: () => undefined } }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const active = { enabled: true, ownerKey, packages: ["pkg"], maxAgeMs: 3_600_000 };
let appStateHandler: (state: string) => void = () => undefined;

beforeEach(async () => {
  appStateHandler = () => undefined;
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, handler) => {
    appStateHandler = handler as (state: string) => void;
    return { remove: jest.fn() } as never;
  });
  await i18n.changeLanguage("es");
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

const comeBack = () => act(async () => { appStateHandler("active"); });

test("shows the disclosure and non-affiliation notice before the buttons", async () => {
  const { controller } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText("Activar lector");
  const tree = JSON.stringify(screen.toJSON());
  const position = (text: string) => tree.indexOf(text);
  expect(position("Para hacerlo, Yoyos lee las notificaciones")).toBeGreaterThan(-1);
  expect(position("Yoyos no está afiliado a Yape")).toBeGreaterThan(position("Para hacerlo, Yoyos lee las notificaciones"));
  expect(position("Activar lector")).toBeGreaterThan(position("Yoyos no está afiliado a Yape"));
  expect(position("Ahora no")).toBeGreaterThan(position("Activar lector"));
});

test("opens Android notification access only after Activar lector", async () => {
  const { controller, environment } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByText("Busca Yoyos en la lista y activa el acceso.")).toBeTruthy();
  expect(environment.opened).toEqual([]);
  fireEvent.press(screen.getByRole("button", { name: "Activar lector" }));
  await waitFor(() => expect(environment.opened).toEqual(["access"]));
});

test("falls back to the app settings page when notification access cannot open", async () => {
  const { controller, environment } = createFakeReader();
  environment.accessOutcome = "fallback_opened";
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  fireEvent.press(await screen.findByRole("button", { name: "Activar lector" }));
  await waitFor(() => expect(environment.opened).toEqual(["access"]));
  await comeBack();
  expect(await screen.findByText("Entra a Notificaciones y activa el acceso a notificaciones de Yoyos.")).toBeTruthy();
  expect(screen.getByText("No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Activar lector" })).toBeTruthy();
  expect(screen.queryByText("Busca Yoyos en la lista y activa el acceso.")).toBeNull();
});

test("shows the failure text, not a guide, when no Android screen could open", async () => {
  const { controller, environment } = createFakeReader();
  environment.accessOutcome = "unavailable";
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  fireEvent.press(await screen.findByRole("button", { name: "Activar lector" }));
  expect(await screen.findByText("No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.")).toBeTruthy();
  expect(screen.queryByText("Entra a Notificaciones y activa el acceso a notificaciones de Yoyos.")).toBeNull();
});

test("turns the reader on directly when Android already gives access", async () => {
  const { controller, environment, native } = createFakeReader();
  environment.accessGranted = true;
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  const activate = await screen.findByRole("button", { name: "Activar lector" });
  expect(screen.queryByText("Busca Yoyos en la lista y activa el acceso.")).toBeNull();
  fireEvent.press(activate);
  expect(await screen.findByText("Lector activo")).toBeTruthy();
  expect(environment.opened).toEqual([]);
  expect(native.state.configuration.enabled).toBe(true);
});

test("shows Revisando el acceso… and then the active status when access was granted", async () => {
  const { controller, environment } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText("Busca Yoyos en la lista y activa el acceso.");
  fireEvent.press(screen.getByRole("button", { name: "Activar lector" }));
  await waitFor(() => expect(environment.opened).toEqual(["access"]));
  environment.accessGranted = true;
  await comeBack();
  expect(await screen.findByText("Lector activo")).toBeTruthy();
  expect(screen.getByText("Aún no llega ningún pago a Yoyos desde este teléfono.")).toBeTruthy();
  expect(screen.getByText("Para probarlo, pide que te yapeen S/ 1. Cuando Yoyos lo reciba, verás aquí la hora.")).toBeTruthy();
});

test("shows the failure text and Activar lector again when access was not granted", async () => {
  const { controller, environment } = createFakeReader();
  const controllerOpened = () => environment.opened.length;
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText("Busca Yoyos en la lista y activa el acceso.");
  fireEvent.press(screen.getByRole("button", { name: "Activar lector" }));
  await waitFor(() => expect(controllerOpened()).toBe(1));
  await comeBack();
  expect(await screen.findByText("No se activó el acceso. Sin él, Yoyos no puede leer tus pagos.")).toBeTruthy();
  expect(screen.getByText("Busca Yoyos en la lista y activa el acceso.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Activar lector" })).toBeTruthy();
});

test("Ahora no goes back and changes nothing", async () => {
  const onClose = jest.fn();
  const { controller, native } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={onClose} />);
  fireEvent.press(await screen.findByRole("button", { name: "Ahora no" }));
  expect(onClose).toHaveBeenCalled();
  expect(native.state.configuration.enabled).toBe(false);
});

test("shows the battery warning with the Xiaomi line on a Xiaomi phone", async () => {
  const fresh = createFakeReader(active);
  fresh.environment.accessGranted = true;
  fresh.environment.batteryRestricted = true;
  fresh.environment.xiaomi = true;
  render(<PaymentReaderScreen controller={fresh.controller} onClose={jest.fn()} />);
  expect(await screen.findByText("Para que el lector no se detenga, permite que Yoyos funcione en segundo plano.")).toBeTruthy();
  expect(screen.getByText("En tu Xiaomi, activa también el inicio automático de Yoyos.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Permitir en segundo plano" }));
  await waitFor(() => expect(fresh.environment.opened).toEqual(["battery"]));
});

test("hides the battery warning once Yoyos is allowed to run in the background", async () => {
  const { controller, environment } = createFakeReader(active);
  environment.accessGranted = true;
  environment.batteryRestricted = true;
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText("Permitir en segundo plano");
  expect(screen.queryByText("En tu Xiaomi, activa también el inicio automático de Yoyos.")).toBeNull();
  environment.batteryRestricted = false;
  await comeBack();
  await waitFor(() => expect(screen.queryByText("Permitir en segundo plano")).toBeNull());
});

test("asks for confirmation before turning the reader off", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const { controller, environment, native } = createFakeReader(active);
  environment.accessGranted = true;
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  fireEvent.press(await screen.findByRole("button", { name: "Desactivar lector" }));
  expect(native.state.configuration.enabled).toBe(true);
  expect(alert).toHaveBeenCalledWith("¿Desactivar el lector de pagos?", "Yoyos dejará de leer tus pagos de Yape y Plin en este teléfono.", expect.any(Array), expect.anything());
  const buttons = alert.mock.calls[0]![2]!;
  expect(buttons.map((button) => button.text)).toEqual(["Mantener activo", "Desactivar lector"]);
  await act(async () => { buttons[1]!.onPress?.(); });
  expect(await screen.findByText("Si quieres, quita también el acceso de Yoyos en Android.")).toBeTruthy();
  expect(native.state.configuration.enabled).toBe(false);
  fireEvent.press(screen.getByRole("button", { name: "Abrir acceso a notificaciones" }));
  await waitFor(() => expect(environment.opened).toEqual(["access"]));
});

test("shows the stopped text with Activar lector when Android removed the access", async () => {
  const { controller } = createFakeReader(active);
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByText("El lector está detenido. Yoyos no tiene acceso a las notificaciones de este teléfono.")).toBeTruthy();
  expect(screen.getByText("Busca Yoyos en la lista y activa el acceso.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Activar lector" })).toBeTruthy();
});

test("shows the last received payment from Yoyos with its provider", async () => {
  const { controller, environment, storeState } = createFakeReader(active);
  environment.accessGranted = true;
  storeState.lastReceived.set(ownerKey, { at: new Date("2026-12-07T10:00:00Z"), provider: "yape" });
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByText("Último pago recibido por Yoyos hace 12 min · Yape")).toBeTruthy();
});

test("refreshes the status without calling core", async () => {
  const { controller, environment, storeState, drained } = createFakeReader(active);
  environment.accessGranted = true;
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText("Aún no llega ningún pago a Yoyos desde este teléfono.");
  storeState.lastReceived.set(ownerKey, { at: new Date("2026-12-07T10:11:00Z"), provider: "plin" });
  await comeBack();
  expect(await screen.findByText("Último pago recibido por Yoyos hace 1 min · Plin")).toBeTruthy();
  expect(drained.count).toBe(0);
});

test("names the cause of payments not sent and retries a refused send", async () => {
  const { controller, environment, native, drained } = createFakeReader(active);
  environment.accessGranted = true;
  native.state.queue = [{ id: "a", packageName: "p", title: "", text: "", postedAt: new Date("2026-12-07T10:05:00Z").getTime(), status: "refused" }];
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByText("Yoyos no pudo recibir 1 pago leído.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  await waitFor(() => expect(drained.count).toBe(1));
  expect(native.state.queue[0]!.status).toBe("pending");
});

test("tells the seller offline payments will be sent when the connection returns", async () => {
  const { controller, environment, native } = createFakeReader(active);
  environment.accessGranted = true;
  environment.online = false;
  native.state.queue = ["a", "b", "c"].map((id) => ({ id, packageName: "p", title: "", text: "", postedAt: new Date("2026-12-07T10:05:00Z").getTime(), status: "pending" as const }));
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByText("3 pagos leídos aún no llegan a Yoyos. Se enviarán cuando vuelva la conexión.")).toBeTruthy();
});

test("shows the texts in Portuguese", async () => {
  await i18n.changeLanguage("pt-BR");
  const { controller } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  expect(await screen.findByRole("button", { name: "Ativar leitor" })).toBeTruthy();
});

test("tells the seller when the reader could not be turned off", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const { controller, environment, native } = createFakeReader(active);
  environment.accessGranted = true;
  (native.reader as { configure: unknown }).configure = async () => ({ success: false, error: { code: "NATIVE_CALL_FAILED", message: "x" } });
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  fireEvent.press(await screen.findByRole("button", { name: "Desactivar lector" }));
  await act(async () => { alert.mock.calls[0]![2]![1]!.onPress?.(); });
  expect(await screen.findByText("No se pudo desactivar el lector. Inténtalo de nuevo.")).toBeTruthy();
  expect(screen.getByText("Lector activo")).toBeTruthy();
});

test.each([
  ["es", "uno del mismo monto enviado por alguien con el nombre completo del pedido", "el código si lo hay y la hora"],
  ["pt-BR", "um do mesmo valor enviado por alguém com o nome completo do pedido", "o código, se houver, e o horário"],
])("the reader screen shows the new explanation and disclosure in %s", async (language, explanation, disclosure) => {
  await i18n.changeLanguage(language);
  const { controller } = createFakeReader();
  render(<PaymentReaderScreen controller={controller} onClose={jest.fn()} />);
  await screen.findByText(i18n.t("paymentReaderActivate"));
  expect(screen.getByText(new RegExp(explanation))).toBeTruthy();
  expect(screen.getByText(new RegExp(disclosure))).toBeTruthy();
});
