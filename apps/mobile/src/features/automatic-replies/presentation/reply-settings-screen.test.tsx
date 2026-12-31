import { act, fireEvent, render } from "@testing-library/react-native";
import type { ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import { err, ok } from "@shared/functional";
import { replySettings } from "@mobile/features/automatic-replies/composition";
import ReplySettingsScreen from "@mobile/features/automatic-replies/presentation/reply-settings-screen";
import { rereadPauseMs } from "@mobile/features/automatic-replies/presentation/use-reply-settings";
import "@mobile/i18n";

const mockPush = jest.fn();
const mockToast = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
let mockFeature = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (effect: () => void) => { jest.requireActual("react").useEffect(effect, [effect]); },
}));
jest.mock("expo-router/react-navigation", () => ({ usePreventRemove: jest.fn() }));
jest.mock("@mobile/features/automatic-replies/composition", () => ({ replySettings: { get: jest.fn(), change: jest.fn() } }));
jest.mock("@mobile/features/users/ui-composition", () => ({
  useFeature: () => mockFeature,
  useAccess: () => ({ refresh: mockRefresh }),
}));
jest.mock("@mobile/components/ui/toast", () => ({ useToast: () => mockToast }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
const get = jest.mocked(replySettings.get);
const change = jest.mocked(replySettings.change);
const off: ReplySettingsResponse = { version: 1, on: false, availability: "not_connected", pauseMinutes: 30 };
beforeEach(() => { get.mockReset(); change.mockReset(); mockToast.mockReset(); mockPush.mockReset(); mockRefresh.mockClear(); mockFeature = true; });
// The first render compiles the screen, which a loaded machine does slowly.
jest.setTimeout(20_000);
const find = { timeout: 5000 };

test("the switch shows its reason and cannot be moved without a connection", async () => {
  get.mockResolvedValueOnce(ok(off));
  const screen = render(<ReplySettingsScreen />);
  await screen.findByText("Aún no disponible", {}, find);
  expect(screen.getByRole("switch").props.disabled).toBe(true);
  expect(screen.queryByText("Ir a Apariencia de la tienda")).toBeNull();
});

test("without a store link it offers to choose one", async () => {
  get.mockResolvedValueOnce(ok({ ...off, availability: "store_link_required" }));
  const screen = render(<ReplySettingsScreen />);
  fireEvent.press(await screen.findByText("Ir a Apariencia de la tienda", {}, find));
  expect(mockPush).toHaveBeenCalledWith("/settings/appearance?focus=catalog");
  expect(screen.getByRole("switch").props.disabled).toBe(true);
});

test("a pause out of range says so, keeps what was typed and saves nothing", async () => {
  get.mockResolvedValueOnce(ok(off));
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
  get.mockResolvedValueOnce(ok(off));
  change.mockResolvedValueOnce({ success: false, error: "no_response" });
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  jest.useFakeTimers();
  get.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" })).mockResolvedValueOnce(ok({ ...off, pauseMinutes: 45 }));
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
  get.mockResolvedValueOnce(ok(off));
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
  get.mockResolvedValueOnce(ok(off));
  change.mockResolvedValueOnce({ success: false, error: "not_sent" });
  const screen = render(<ReplySettingsScreen />);
  const field = await screen.findByLabelText("Pausa si escribes en el chat", {}, find);
  fireEvent.changeText(field, "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(screen.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(field.props.value).toBe("45");
});

test("says the feature is off when the business no longer has it", () => {
  mockFeature = false;
  const screen = render(<ReplySettingsScreen />);
  expect(screen.getByText("Esta función no está activada en tu negocio.")).toBeTruthy();
});

test("a save with an expired session checks the access and, still on the screen, says it was not saved", async () => {
  get.mockResolvedValueOnce(ok(off));
  change.mockResolvedValueOnce({ success: false, error: "signed_out" });
  const screen = render(<ReplySettingsScreen />);
  fireEvent.changeText(await screen.findByLabelText("Pausa si escribes en el chat", {}, find), "45");
  await act(async () => { fireEvent.press(screen.getByText("Guardar")); });
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  // Still on the screen, because the check did not sign the person out: the save is told as not made.
  expect(screen.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
});
