import { cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ok } from "@shared/functional";
import WhatsAppLinkScreen from "@mobile/features/whatsapp/presentation/whatsapp-link-screen";
import { initialWhatsAppStatus, type WhatsAppStatus } from "@mobile/features/whatsapp/presentation/whatsapp-status";
import { NoticesProvider } from "@mobile/features/notifications/presentation/notices-provider";
import type { NoticesController } from "@mobile/features/notifications/application/notices-controller";
import i18n from "@mobile/i18n";
import type { ConnectionView } from "@mobile/features/whatsapp/domain/screen-state";

let mockStatus: WhatsAppStatus = initialWhatsAppStatus;
const mockRefresh = jest.fn(async () => undefined);
const mockRuntime = {
  linkAccount: jest.fn(),
  unlinkAccount: jest.fn(),
  reception: { connect: jest.fn() },
};
let mockConnection: ConnectionView = { status: "off" };
const mockReload = jest.fn(async () => undefined);
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", permissions: jest.requireActual("@mobile/features/users/application/permissions.fixture").adminPermissions, company: { id: "company", country: "PE" } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({
  useWhatsApp: () => ({ runtime: mockRuntime, status: mockStatus, refresh: mockRefresh, connection: mockConnection, reloadConnection: mockReload }),
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const linked = (overrides: Partial<WhatsAppStatus> = {}): WhatsAppStatus => ({ ...initialWhatsAppStatus, link: "linked", ...overrides });

beforeEach(async () => {
  jest.clearAllMocks();
  mockStatus = initialWhatsAppStatus;
  mockConnection = { status: "off" };
  mockRuntime.linkAccount.mockResolvedValue(ok({}));
  mockRuntime.unlinkAccount.mockResolvedValue(ok({ remoteLogoutConfirmed: true }));
  mockRuntime.reception.connect.mockResolvedValue(ok(undefined));
  await i18n.changeLanguage("es");
});
afterEach(cleanup);

test("offers linking when no account is linked", async () => {
  const screen = render(<WhatsAppLinkScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Vincular WhatsApp" }));
  await waitFor(() => expect(mockRuntime.linkAccount).toHaveBeenCalledTimes(1));
  expect(mockRefresh).toHaveBeenCalled();
});

test("shows the QR with its countdown while linking", () => {
  mockStatus = linked({ connection: "awaitingQr", qr: { value: "qr-value", expiresAt: Date.now() + 30_000 } });
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByLabelText("Escanea el código QR desde WhatsApp > Dispositivos vinculados.")).toBeTruthy();
  expect(screen.getByText(/El código vence en \d+ s/)).toBeTruthy();
});

test("requests a new QR when the current one expires", async () => {
  mockStatus = linked({ connection: "awaitingQr", qr: { value: "qr-value", expiresAt: Date.now() - 1 } });
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByText("El código venció. Solicita uno nuevo.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Nuevo código QR" }));
  await waitFor(() => expect(mockRuntime.reception.connect).toHaveBeenCalledTimes(1));
});

test("shows success when the connection becomes connected", () => {
  mockStatus = linked({ connection: "connected", unsynced: 2 });
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByText("WhatsApp conectado")).toBeTruthy();
  expect(screen.getByText("2 mensajes sin sincronizar")).toBeTruthy();
});

test("offers relinking when the session expires", async () => {
  mockStatus = linked({ connection: "sessionExpired" });
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByText("La sesión de WhatsApp venció. Vuelve a vincular la cuenta.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Volver a vincular" }));
  await waitFor(() => expect(mockRuntime.linkAccount).toHaveBeenCalledTimes(1));
  expect(mockRuntime.unlinkAccount.mock.invocationCallOrder[0]).toBeLessThan(mockRuntime.linkAccount.mock.invocationCallOrder[0] ?? 0);
});

test("shows the other-company notice and offers only unlinking", () => {
  mockStatus = { ...initialWhatsAppStatus, link: "otherCompany" };
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByText(/vinculado a otra empresa/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Desvincular" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Vincular WhatsApp" })).toBeNull();
});

test("shows non-blocking notices for RECOVERY_BUFFER_FULL, HISTORY_LIMIT_REACHED and IDENTITY_UNAVAILABLE", () => {
  for (const [code, text] of [["RECOVERY_BUFFER_FULL", /almacenamiento temporal/], ["HISTORY_LIMIT_REACHED", /límite del historial/], ["IDENTITY_UNAVAILABLE", /identificar un mensaje/]] as const) {
    mockStatus = linked({ connection: "connected", notice: code });
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText("WhatsApp conectado")).toBeTruthy();
    screen.unmount();
  }
});

test("shows LOCAL_STORAGE_FAILED as a visible error", () => {
  mockStatus = linked({ connection: "connected", lastError: { code: "LOCAL_STORAGE_FAILED", message: "x" } });
  expect(render(<WhatsAppLinkScreen />).getByText(/No se pudo guardar un mensaje/)).toBeTruthy();
});

test("warns that the device may stay linked after REMOTE_LOGOUT_UNCONFIRMED", async () => {
  mockStatus = linked({ connection: "connected" });
  mockRuntime.unlinkAccount.mockResolvedValue(ok({ remoteLogoutConfirmed: false }));
  const screen = render(<WhatsAppLinkScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Desvincular" }));
  expect(await screen.findByText(/seguir visible/)).toBeTruthy();
});

test("shows an error when linking fails", async () => {
  mockRuntime.linkAccount.mockResolvedValue({ success: false, error: { code: "CONNECTION_FAILED", message: "x" } });
  const screen = render(<WhatsAppLinkScreen />);
  fireEvent.press(screen.getByRole("button", { name: "Vincular WhatsApp" }));
  expect(await screen.findByText("No se pudo vincular WhatsApp. Vuelve a intentar.")).toBeTruthy();
});

test("shows the library error code and offers to reconnect after an unexpected disconnect", async () => {
  mockStatus = linked({ connection: "disconnected", lastError: { code: "INVALID_INPUT", message: "x" } });
  const screen = render(<WhatsAppLinkScreen />);
  expect(screen.getByText(/se desconectó por un error \(INVALID_INPUT\)/)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Reintentar conexión" }));
  await waitFor(() => expect(mockRuntime.reception.connect).toHaveBeenCalledTimes(1));
});

test("does not offer reconnecting when disconnected without an error", () => {
  mockStatus = linked({ connection: "disconnected" });
  expect(render(<WhatsAppLinkScreen />).queryByRole("button", { name: "Reintentar conexión" })).toBeNull();
});

function fakeController(permission: "granted" | "denied" | "undetermined") {
  const state = { permission, prompts: 0, enables: 0 };
  const controller: NoticesController = {
    session: () => null,
    setSession: () => {},
    permission: async () => state.permission,
    promptOnConnected: async () => { state.prompts++; return state.permission; },
    enable: async () => { state.enables++; state.permission = "granted"; return state.permission; },
    sync: async () => "unchanged",
    flushPending: async () => false,
    onTokenChange: () => () => {},
    watchResponses: () => () => {},
    hasUnhandledResponse: async () => false,
    watchArrivals: () => () => {},
    decideForeground: async () => "show",
  };
  return { controller, state };
}

const loadReady = async () => ok("ready" as const);
const renderWithNotices = (controller: NoticesController, state: "no_active_products" | "all_products_hidden" | "no_searchable_photos" | "ready" = "ready") =>
  render(<NoticesProvider controller={controller} companyId="company-1" loadCatalogReadiness={async () => ok(state)}><WhatsAppLinkScreen /></NoticesProvider>);

test("asks for notification permission once when the WhatsApp link first becomes connected", async () => {
  const { controller, state } = fakeController("undetermined");
  mockStatus = linked({ connection: "connecting" });
  const screen = renderWithNotices(controller);
  await waitFor(() => expect(screen.getByText("Conectando…")).toBeTruthy());
  expect(state.prompts).toBe(0);

  mockStatus = linked({ connection: "connected" });
  screen.rerender(<NoticesProvider controller={controller} companyId="company-1" loadCatalogReadiness={loadReady}><WhatsAppLinkScreen /></NoticesProvider>);
  await waitFor(() => expect(state.prompts).toBe(1));
  screen.rerender(<NoticesProvider controller={controller} companyId="company-1" loadCatalogReadiness={loadReady}><WhatsAppLinkScreen /></NoticesProvider>);
  expect(state.prompts).toBe(1);
});

test("does not ask for permission after an expired QR", async () => {
  const { controller, state } = fakeController("undetermined");
  mockStatus = linked({ connection: "awaitingQr", qr: { value: "qr-value", expiresAt: Date.now() - 1 } });
  const screen = renderWithNotices(controller);
  await waitFor(() => expect(screen.getByText("El código venció. Solicita uno nuevo.")).toBeTruthy());
  expect(state.prompts).toBe(0);
});

test("shows the notices-off banner and removes it once the permission is granted", async () => {
  const { controller, state } = fakeController("undetermined");
  mockStatus = linked({ connection: "disconnected" });
  const screen = renderWithNotices(controller);
  await waitFor(() => expect(screen.getByText(/Los avisos están desactivados/)).toBeTruthy());

  fireEvent.press(screen.getByRole("button", { name: "Activar avisos" }));
  await waitFor(() => expect(state.enables).toBe(1));
  await waitFor(() => expect(screen.queryByText(/Los avisos están desactivados/)).toBeNull());
});

test("hides the notices-off banner while permission is granted", async () => {
  const { controller } = fakeController("granted");
  mockStatus = linked({ connection: "connected" });
  const screen = renderWithNotices(controller);
  await waitFor(() => expect(screen.getByText("WhatsApp conectado")).toBeTruthy());
  expect(screen.queryByText(/Los avisos están desactivados/)).toBeNull();
});

test("shows the catalog hint for no products and for products without searchable photos", async () => {
  const { controller } = fakeController("granted");
  mockStatus = linked({ connection: "connected" });

  const noProducts = renderWithNotices(controller, "no_active_products");
  await waitFor(() => expect(noProducts.getByText(/Aún no tienes productos/)).toBeTruthy());
  fireEvent.press(noProducts.getByRole("button", { name: "Ir a Productos" }));
  expect(mockPush).toHaveBeenCalledWith("/products");
  noProducts.unmount();

  const noPhotos = renderWithNotices(controller, "no_searchable_photos");
  await waitFor(() => expect(noPhotos.getByText(/todavía no puede reconocer fotos/)).toBeTruthy());
  noPhotos.unmount();

  const ready = renderWithNotices(controller, "ready");
  await waitFor(() => expect(ready.getByText("WhatsApp conectado")).toBeTruthy());
  expect(ready.queryByText("Ir a Productos")).toBeNull();
});

test("the WhatsApp hint shows the all hidden text with Ir a Productos", async () => {
  const { controller } = fakeController("granted");
  mockStatus = linked({ connection: "connected" });
  mockPush.mockClear();
  const hidden = renderWithNotices(controller, "all_products_hidden");
  await waitFor(() => expect(hidden.getByText("Tus productos a la venta están ocultos. Muestra alguno en Productos para que Yoyos arme pedidos con los mensajes de tus clientes")).toBeTruthy());
  fireEvent.press(hidden.getByRole("button", { name: "Ir a Productos" }));
  expect(mockPush).toHaveBeenCalledWith("/products");
});

const meta = "+51987654321";
const official = (status: "connected" | "cut"): ConnectionView => ({ status: "ready", connection: { status, phoneNumber: meta } });
const expired = (linkNumber: string | null) => linked({ connection: "sessionExpired", linkNumber });
const receives = "Yoyos recibe los mensajes de +51 987 654 321 aunque la app esté cerrada. Contesta desde WhatsApp Business.";
const cut = "WhatsApp cortó la conexión de +51 987 654 321. Yoyos no recibe sus mensajes. Un administrador puede volver a conectarlo en la web, en WhatsApp.";
const sessionExpired = "La sesión de WhatsApp venció. Vuelve a vincular la cuenta.";

describe("each row of the WhatsApp screen table shows its text and action", () => {
  test("without a connection through Meta, the screen is as today", () => {
    mockConnection = { status: "ready", connection: { status: "none" } };
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByRole("button", { name: "Vincular WhatsApp" })).toBeTruthy();
    expect(screen.queryByText("Conectado con Meta")).toBeNull();
  });

  test("a live link of another number is as today, also while Meta loads or cannot be read", () => {
    for (const connection of [official("connected"), { status: "loading" }, { status: "error" }] as const) {
      mockConnection = connection;
      mockStatus = linked({ connection: "connected", linkNumber: "+51911111111" });
      const screen = render(<WhatsAppLinkScreen />);
      expect(screen.getByText("WhatsApp conectado")).toBeTruthy();
      expect(screen.queryByText("Conectado con Meta")).toBeNull();
      expect(screen.queryByText("No pudimos ver tu conexión con WhatsApp.")).toBeNull();
      screen.unmount();
    }
  });

  test("an ended link of another number offers linking it again", () => {
    mockConnection = official("connected");
    mockStatus = expired("+51911111111");
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText(sessionExpired)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Volver a vincular" })).toBeTruthy();
    expect(screen.queryByText("Conectado con Meta")).toBeNull();
  });

  test.each([
    ["connected", "Si es el +51 987 654 321, no lo vincules: ya recibe por Meta."],
    ["cut", "WhatsApp cortó la conexión de +51 987 654 321. Un administrador puede volver a conectarlo en la web, en WhatsApp."],
  ] as const)("an ended link of an unknown number warns which one, %s", (status, hint) => {
    mockConnection = official(status);
    mockStatus = expired(null);
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText(sessionExpired)).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Volver a vincular" })).toBeTruthy();
  });

  test("the connected number says Yoyos receives it and offers linking another one", async () => {
    mockConnection = official("connected");
    mockStatus = expired(meta);
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText("Conectado con Meta")).toBeTruthy();
    expect(screen.getByText(receives)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Volver a vincular" })).toBeNull();
    expect(screen.queryByText(sessionExpired)).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Vincular otro número" }));
    await waitFor(() => expect(mockRuntime.linkAccount).toHaveBeenCalledTimes(1));
    expect(mockRuntime.unlinkAccount).toHaveBeenCalledTimes(1);
    expect(mockReload).toHaveBeenCalled();
  });

  test("without a link it shows the connection, keeping the chats and what is left to upload", async () => {
    mockConnection = official("connected");
    mockStatus = { ...initialWhatsAppStatus, hasChats: true, unsynced: 2 };
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText(receives)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver conversaciones" })).toBeTruthy();
    expect(screen.getByText("2 mensajes sin sincronizar")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Vincular otro número" }));
    await waitFor(() => expect(mockRuntime.linkAccount).toHaveBeenCalledTimes(1));
    expect(mockRuntime.unlinkAccount).not.toHaveBeenCalled();
  });

  test("a cut connection says so and offers the QR", () => {
    mockConnection = official("cut");
    const screen = render(<WhatsAppLinkScreen />);
    expect(screen.getByText("WhatsApp desconectado")).toBeTruthy();
    expect(screen.getByText(cut)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vincular por QR" })).toBeTruthy();
  });

  test("without a live link, loading and an unreadable connection offer no QR", () => {
    mockConnection = { status: "loading" };
    const loading = render(<WhatsAppLinkScreen />);
    expect(loading.getByRole("progressbar")).toBeTruthy();
    expect(loading.queryByRole("button", { name: "Vincular WhatsApp" })).toBeNull();
    loading.unmount();
    mockConnection = { status: "error" };
    const failed = render(<WhatsAppLinkScreen />);
    expect(failed.getByText("No pudimos ver tu conexión con WhatsApp.")).toBeTruthy();
    expect(failed.queryByRole("button", { name: "Vincular WhatsApp" })).toBeNull();
    mockReload.mockClear();
    fireEvent.press(failed.getByRole("button", { name: "Reintentar" }));
    expect(mockReload).toHaveBeenCalledTimes(1);
  });
});

test.each([
  ["connected_here", "Este número ya recibe por Meta. No hace falta vincularlo."],
  ["connected_elsewhere", "Este número ya está conectado en otro negocio de Yoyos."],
  ["not_checked", "No pudimos comprobar el número. Inténtalo otra vez."],
] as const)("says why the app ended the link: %s", (numberNotice, text) => {
  mockStatus = { ...initialWhatsAppStatus, numberNotice };
  expect(render(<WhatsAppLinkScreen />).getByText(text)).toBeTruthy();
});

test("a phone that never linked is asked for notices when the business is connected through Meta", async () => {
  const { controller, state } = fakeController("undetermined");
  mockConnection = official("connected");
  const screen = renderWithNotices(controller);
  await waitFor(() => expect(state.prompts).toBe(1));
  expect(screen.getByRole("button", { name: "Activar avisos" })).toBeTruthy();
});
