import { act, fireEvent, render } from "@testing-library/react-native";
import type { ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import { err, ok } from "@shared/functional";
import { replySettings } from "@mobile/features/automatic-replies/composition";
import ReplySettingsScreen from "@mobile/features/automatic-replies/presentation/reply-settings-screen";
import { rereadPauseMs } from "@mobile/features/automatic-replies/presentation/use-reply-settings";
import i18n from "@mobile/i18n";

const mockPush = jest.fn();
const mockToast = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
/** The effect of the screen in focus, to focus it again. */
let mockFocus: () => void = () => undefined;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (effect: () => void) => { mockFocus = effect; jest.requireActual("react").useEffect(effect, [effect]); },
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("@mobile/features/automatic-replies/composition", () => ({ replySettings: { get: jest.fn(), change: jest.fn(), getCount: jest.fn() } }));
jest.mock("@mobile/features/users/ui-composition", () => ({
  useAccess: () => ({ refresh: mockRefresh }),
}));
jest.mock("@mobile/components/ui/toast", () => ({ useToast: () => mockToast }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
const get = jest.mocked(replySettings.get);
const change = jest.mocked(replySettings.change);
const getCount = jest.mocked(replySettings.getCount);
const off: ReplySettingsResponse = { version: 1, mode: "off", modes: { takes_order: "not_connected", attends: "not_connected" }, keyword: null, pauseMinutes: 30 };
// The pause and the keyword show only under their option.
const attends: ReplySettingsResponse = { ...off, mode: "attends", modes: { takes_order: "disconnected", attends: "disconnected" } };
const connected: ReplySettingsResponse = { ...off, modes: { takes_order: "available", attends: "store_link_required" } };
beforeEach(() => { get.mockReset(); change.mockReset(); getCount.mockReset(); getCount.mockResolvedValue(ok(null)); mockToast.mockReset(); mockPush.mockReset(); mockRefresh.mockClear(); });
// The first render compiles the screen, which a loaded machine does slowly.
jest.setTimeout(20_000);
const find = { timeout: 5000 };

const option = (screen: ReturnType<typeof render>, name: string | RegExp) => screen.getByRole("radio", { name });

test("each option shows its own reason and «Apagado» is always available", async () => {
  get.mockResolvedValueOnce(ok(off));
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("Apagado", {}, find);
  expect(screen.getAllByText("Aún no disponible")).toHaveLength(2);
  expect(option(screen, "Apagado").props.accessibilityState.disabled).toBe(false);
  expect(option(screen, /Solo toma el pedido/).props.accessibilityState.disabled).toBe(true);
  expect(option(screen, /Atiende solo/).props.accessibilityState.disabled).toBe(true);
  expect(screen.queryByText("Ir a Apariencia de la tienda")).toBeNull();
});

test("without a store link only «Atiende solo» is blocked and offers to choose one, and choosing the other saves the default keyword", async () => {
  get.mockResolvedValueOnce(ok(connected));
  change.mockResolvedValueOnce({ success: true, data: { ...connected, mode: "takes_order", keyword: "asistente" } });
  const screen = render(<ReplySettingsScreen />);
  fireEvent.press(await screen.findByText("Ir a Apariencia de la tienda", {}, find));
  expect(mockPush).toHaveBeenCalledWith("/settings/appearance?focus=catalog");
  expect(option(screen, /Atiende solo/).props.accessibilityState.disabled).toBe(true);
  await act(async () => { fireEvent.press(option(screen, "Solo toma el pedido")); });
  expect(change).toHaveBeenCalledWith({ kind: "mode", mode: "takes_order", keyword: "asistente" });
  expect(screen.getByLabelText("Palabra clave").props.value).toBe("asistente");
});

test("the option in use with the number gone says so and «Apagado» can still be chosen", async () => {
  get.mockResolvedValueOnce(ok(attends));
  change.mockResolvedValueOnce({ success: true, data: off });
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("WhatsApp desconectado", {}, find);
  await act(async () => { fireEvent.press(option(screen, /Atiende solo/)); });
  expect(change).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(option(screen, "Apagado")); });
  expect(change).toHaveBeenCalledWith({ kind: "mode", mode: "off" });
});

test("an invalid keyword shows its error and keeps what was typed", async () => {
  get.mockResolvedValueOnce(ok({ ...connected, mode: "takes_order", keyword: "asistente" }));
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Palabra clave", {}, find);
  for (const [value, error] of [["mi asistente", "Usa una sola palabra, de 3 a 30 letras o números."], ["", "Escribe una palabra."]] as const) {
    fireEvent.changeText(field, value);
    fireEvent.press(screen.getByText("Guardar"));
    expect(screen.getByText(error)).toBeTruthy();
    expect(field.props.value).toBe(value);
  }
  expect(change).not.toHaveBeenCalled();
});

test("the count shows what is left, what was used up and that sending stopped", async () => {
  get.mockResolvedValue(ok(off));
  getCount.mockResolvedValueOnce(ok({ sent: 312, free: 1000, stopped: false }));
  const first = render(<ReplySettingsScreen />);
  await first.findByText("312 de 1,000 gratis", {}, find);
  expect(first.getByText("Te quedan 688")).toBeTruthy();
  first.unmount();
  getCount.mockResolvedValueOnce(ok({ sent: 1040, free: 1000, stopped: true }));
  const over = render(<ReplySettingsScreen />);
  await over.findByText("1,040 este mes", {}, find);
  expect(over.getByText("Ya usaste los 1,000 gratis")).toBeTruthy();
  expect(over.getByText("Yoyos dejó de enviar: agrega una tarjeta en Meta")).toBeTruthy();
  over.unmount();
  // Stopped and later failures gave messages back: nothing says there are some left.
  getCount.mockResolvedValueOnce(ok({ sent: 999, free: 1000, stopped: true }));
  const returned = render(<ReplySettingsScreen />);
  await returned.findByText("999 de 1,000 gratis", {}, find);
  expect(returned.queryByText("Te quedan 1")).toBeNull();
});

test("a count that cannot be read shows «No se pudo cargar.» and never zero", async () => {
  get.mockResolvedValueOnce(ok(off));
  getCount.mockResolvedValueOnce(err({ code: "SERVICE_UNAVAILABLE", message: "down", http: { status: 503, body: {} } }))
    .mockResolvedValueOnce(ok({ sent: 3, free: 1000, stopped: false }));
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("No se pudo cargar.", {}, find);
  expect(screen.queryByText(/de 1,000 gratis/)).toBeNull();
  expect(option(screen, "Apagado")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText("Reintentar")); });
  expect(screen.getByText("3 de 1,000 gratis")).toBeTruthy();
});

test("a pause out of range says so, keeps what was typed and saves nothing", async () => {
  get.mockResolvedValueOnce(ok(attends));
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  for (const value of ["0", "1.5", "1441"]) {
    fireEvent.changeText(field, value);
    fireEvent.press(screen.getByText("Guardar"));
    expect(screen.getByText("Elige entre 1 minuto y 24 horas.")).toBeTruthy();
    expect(field.props.value).toBe(value);
  }
  expect(change).not.toHaveBeenCalled();
});

test("a doubtful save blocks the controls until the state is read", async () => {
  get.mockResolvedValueOnce(ok(attends));
  change.mockResolvedValueOnce({ success: false, error: "no_response" });
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  jest.useFakeTimers();
  get.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" })).mockResolvedValueOnce(ok({ ...attends, pauseMinutes: 45 }));
  fireEvent.changeText(field, "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(screen.getByText("No sabemos si se guardó. Verificando…")).toBeTruthy();
  expect(field.props.editable).toBe(false);
  await act(async () => { jest.advanceTimersByTime(rereadPauseMs); });
  expect(screen.queryByText("No sabemos si se guardó. Verificando…")).toBeNull();
  expect(field.props).toMatchObject({ value: "45", editable: true });
  expect(mockToast).toHaveBeenCalledWith({ message: "Cambios guardados.", tone: "success" });
  expect(mockRefresh).not.toHaveBeenCalled();
  jest.useRealTimers();
});

test("a session that expires while verifying asks for the access and stops reading once gone", async () => {
  get.mockResolvedValueOnce(ok(attends));
  change.mockResolvedValueOnce({ success: false, error: "no_response" });
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  jest.useFakeTimers();
  get.mockResolvedValue(err({ code: "UNAUTHENTICATED", message: "expired" }));
  fireEvent.changeText(field, "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  // The access provider goes to sign in, which takes this screen away.
  screen.unmount();
  const reads = get.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(rereadPauseMs * 3); });
  expect(get).toHaveBeenCalledTimes(reads);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});

test("a save that never left keeps the typed pause and says it was not saved", async () => {
  get.mockResolvedValueOnce(ok(attends));
  change.mockResolvedValueOnce({ success: false, error: "not_sent" });
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  fireEvent.changeText(field, "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(screen.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(field.props.value).toBe("45");
});

test("without the feature «Atiende solo» is not there", async () => {
  get.mockResolvedValueOnce(ok({ ...off, mode: "takes_order", modes: { takes_order: "available" } }));
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("Apagado", {}, find);
  expect(screen.queryByText("Atiende solo")).toBeNull();
  expect(screen.getAllByRole("radio")).toHaveLength(2);
});

test("«Solo toma el pedido» in force says whether the number was never there or is gone", async () => {
  get.mockResolvedValueOnce(ok({ ...off, mode: "takes_order", modes: { takes_order: "not_connected" } }));
  const never = render(<ReplySettingsScreen />);
  await never.findByText("Aún no disponible", {}, find);
  expect(never.queryByText("WhatsApp desconectado")).toBeNull();
  never.unmount();
  get.mockResolvedValueOnce(ok({ ...off, mode: "takes_order", modes: { takes_order: "disconnected" } }));
  const gone = render(<ReplySettingsScreen />);
  await gone.findByText("WhatsApp desconectado", {}, find);
});

test("«Atiende solo» taken while the screen showed it says so and leaves the option out", async () => {
  get.mockResolvedValueOnce(ok({ ...off, mode: "takes_order", modes: { takes_order: "available", attends: "available" } }))
    .mockResolvedValueOnce(ok({ ...off, mode: "takes_order", modes: { takes_order: "available" } }));
  change.mockResolvedValueOnce({ success: false, error: "feature_off" });
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("Atiende solo", {}, find);
  await act(async () => { fireEvent.press(option(screen, "Atiende solo")); });
  expect(screen.getByText("Esta función no está activada en tu negocio.")).toBeTruthy();
  expect(screen.queryByText("Atiende solo")).toBeNull();
});

test("a save with an expired session checks the access and, still on the screen, says it was not saved", async () => {
  get.mockResolvedValueOnce(ok(attends));
  change.mockResolvedValueOnce({ success: false, error: "signed_out" });
  const screen = render(<ReplySettingsScreen />);
  fireEvent.changeText(await screen.findByLabelText("Pausa si escribes en el chat", {}, find), "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  // Still on the screen, because the check did not sign the person out: the save is told as not made.
  expect(screen.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
});

test("a refresh of the count that fails keeps it, and an older answer never replaces a newer one", async () => {
  get.mockResolvedValue(ok(off));
  getCount.mockResolvedValueOnce(ok({ sent: 3, free: 1000, stopped: false }));
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("3 de 1,000 gratis", {}, find);
  getCount.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }));
  await act(async () => { mockFocus(); });
  expect(screen.getByText("3 de 1,000 gratis")).toBeTruthy();

  let answerOld: () => void = () => undefined;
  getCount.mockReturnValueOnce(new Promise((resolve) => { answerOld = () => resolve(ok({ sent: 4, free: 1000, stopped: false })); }))
    .mockResolvedValueOnce(ok({ sent: 5, free: 1000, stopped: false }));
  await act(async () => { mockFocus(); });
  await act(async () => { mockFocus(); });
  await act(async () => { answerOld(); });
  expect(screen.getByText("5 de 1,000 gratis")).toBeTruthy();
});

test("with the interface in Portuguese the option saves «assistente»", async () => {
  const language = i18n.language;
  await i18n.changeLanguage("pt-BR");
  try {
    get.mockResolvedValueOnce(ok(connected));
    change.mockResolvedValueOnce({ success: true, data: { ...connected, mode: "takes_order", keyword: "assistente" } });
    const screen = render(<ReplySettingsScreen />);
    await screen.findByText("Desligado", {}, find);
    await act(async () => { fireEvent.press(screen.getAllByRole("radio")[1]); });
    expect(change).toHaveBeenCalledWith({ kind: "mode", mode: "takes_order", keyword: "assistente" });
  } finally {
    await act(async () => { await i18n.changeLanguage(language); });
  }
});
