import { act, cleanup, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState } from "react-native";
import i18n from "@mobile/i18n";
import { createFakeReader, ownerKey } from "../application/fakes";
import { PaymentReaderSettingsRow } from "./payment-reader-settings-row";
import { ReaderIndicator } from "./reader-indicator";

jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));

const active = { enabled: true, ownerKey, packages: ["pkg"], maxAgeMs: 3_600_000 };

beforeEach(async () => {
  jest.spyOn(AppState, "addEventListener").mockImplementation(() => ({ remove: jest.fn() }) as never);
  await i18n.changeLanguage("es");
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

test("hides the indicator after a deliberate turn-off", async () => {
  const { controller, environment } = createFakeReader({ enabled: false, ownerKey, packages: [] });
  environment.accessGranted = true;
  const view = render(<ReaderIndicator controller={controller} onPress={jest.fn()} />);
  await act(async () => undefined);
  expect(view.toJSON()).toBeNull();
});

test("hides the indicator when the reader was never turned on", async () => {
  const { controller } = createFakeReader();
  const view = render(<ReaderIndicator controller={controller} onPress={jest.fn()} />);
  await act(async () => undefined);
  expect(view.toJSON()).toBeNull();
});

test("announces the stopped status as text", async () => {
  const { controller } = createFakeReader(active);
  const onPress = jest.fn();
  render(<ReaderIndicator controller={controller} onPress={onPress} />);
  const row = await screen.findByRole("button", { name: "Lector de pagos detenido" });
  expect(row.props.accessibilityLabel).toBe("Lector de pagos detenido");
  fireEvent.press(row);
  expect(onPress).toHaveBeenCalled();
});

test("shows the healthy status with the last payment or without payments yet", async () => {
  const first = createFakeReader(active);
  first.environment.accessGranted = true;
  render(<ReaderIndicator controller={first.controller} onPress={jest.fn()} />);
  expect(await screen.findByText("Lector de pagos activo · sin pagos aún")).toBeTruthy();
});

test("shows the time of the last payment Yoyos received", async () => {
  const second = createFakeReader(active);
  second.environment.accessGranted = true;
  second.storeState.lastReceived.set(ownerKey, { at: new Date("2026-12-07T10:00:00Z"), provider: "yape" });
  render(<ReaderIndicator controller={second.controller} onPress={jest.fn()} />);
  expect(await screen.findByText("Lector de pagos activo · último pago hace 12 min")).toBeTruthy();
});

test("shows Lector de pagos: pagos sin enviar while read payments are unsent", async () => {
  const { controller, environment, native } = createFakeReader(active);
  environment.accessGranted = true;
  environment.online = false;
  native.state.queue = [{ id: "a", packageName: "p", title: "", text: "", postedAt: new Date("2026-12-07T10:05:00Z").getTime(), status: "pending" }];
  render(<ReaderIndicator controller={controller} onPress={jest.fn()} />);
  expect(await screen.findByRole("button", { name: "Lector de pagos: pagos sin enviar" })).toBeTruthy();
});

test("hides the settings row on iPhone and for a company outside Peru", () => {
  render(<PaymentReaderSettingsRow offered={false} onPress={jest.fn()} />);
  expect(screen.queryByText("Confirmación automática de pagos")).toBeNull();
});

test("shows the settings row with its description where the reader is offered", () => {
  const onPress = jest.fn();
  render(<PaymentReaderSettingsRow offered onPress={onPress} />);
  expect(screen.getByText("Confirma solo los pagos de Yape y Plin que llegan a este teléfono.")).toBeTruthy();
  fireEvent.press(screen.getByText("Confirmación automática de pagos"));
  expect(onPress).toHaveBeenCalled();
});
