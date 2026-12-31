import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ok } from "@shared/functional";
import ConversationsScreen from "@mobile/features/whatsapp/presentation/conversations-screen";
import i18n from "@mobile/i18n";

const mockPush = jest.fn();
const mockListConversations = jest.fn();
let mockParams: Record<string, string> = {};
let mockFocused = true;
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useFeature: () => mockFeature.value }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useLocalSearchParams: () => mockParams, useIsFocused: () => mockFocused }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "c1" } } }) }));
const mockRefreshNames = jest.fn(async () => ok(undefined));
const mockContext = { runtime: { store: { listConversations: (...args: unknown[]) => mockListConversations(...args) }, loadChatReplies: (ids: unknown) => mockReplies(ids), refreshContactNames: (...args: unknown[]) => (mockRefreshNames as (...a: unknown[]) => unknown)(...args) }, status: { unsynced: 0, connection: "connected" }, refresh: jest.fn(), messagesVersion: 0 };
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => mockContext }));

beforeEach(async () => { jest.clearAllMocks(); mockContext.messagesVersion = 0; mockFocused = true; mockParams = {}; mockFeature.value = false; await i18n.changeLanguage("es"); });
afterEach(cleanup);

const mockFeature = { value: false };
const mockReplies = jest.fn();
const summary = (chatId: string, overrides = {}) => ({
  chatId, accountId: "1@lid", contact: { phone: null, username: null }, customerName: null, lastMessage: { preview: "hola", type: "text", sentAt: new Date(1_700_000_000_000), direction: "incoming", send: { kind: "sent" } }, messageCount: 2, unsynced: 0, ...overrides,
});

test("lists conversations with their unsynced indicator and the abbreviated LID as name", async () => {
  mockListConversations.mockResolvedValue(ok([summary("51987654321@lid", { unsynced: 1 }), summary("5199999@lid")]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("…4321")).toBeTruthy();
  expect(screen.getByText("…9999")).toBeTruthy();
  expect(screen.getAllByText("Sin sincronizar")).toHaveLength(1);
  expect(mockListConversations).toHaveBeenCalledWith("c1");
});

test("shows 'Fecha desconocida' for a conversation whose last message has no date", async () => {
  mockListConversations.mockResolvedValue(ok([summary("123456@lid", { lastMessage: { preview: null, type: "image", sentAt: null, direction: "incoming", send: { kind: "sent" } } })]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("Fecha desconocida")).toBeTruthy();
});

test("opens a conversation by its chat id", async () => {
  mockListConversations.mockResolvedValue(ok([summary("123456@lid")]));
  const screen = render(<ConversationsScreen />);
  fireEvent.press(await screen.findByText("…3456"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/whatsapp/chats/[chatId]", params: { chatId: "123456@lid" } });
});

test("shows an empty state without conversations", async () => {
  mockListConversations.mockResolvedValue(ok([]));
  expect(await render(<ConversationsScreen />).findByText("Aún no hay conversaciones")).toBeTruthy();
});

test("offers retry when conversations cannot be read", async () => {
  mockListConversations.mockResolvedValueOnce({ success: false, error: { code: "LOCAL_STORAGE_FAILED", message: "x" } });
  mockListConversations.mockResolvedValueOnce(ok([summary("123456@lid")]));
  const screen = render(<ConversationsScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("…3456")).toBeTruthy();
});

test("reloads the list when stored messages change, without a connection change", async () => {
  mockListConversations.mockResolvedValueOnce(ok([summary("123456@lid")]));
  mockListConversations.mockResolvedValueOnce(ok([summary("123456@lid"), summary("777777@lid")]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("…3456")).toBeTruthy();
  mockContext.messagesVersion = 1;
  screen.rerender(<ConversationsScreen />);
  expect(await screen.findByText("…7777")).toBeTruthy();
  expect(mockListConversations).toHaveBeenCalledTimes(2);
});

test("says the chat of a notice is no longer on the phone when opened from a notice whose chat is missing", async () => {
  mockParams = { noticeChatMissing: "1" };
  mockListConversations.mockResolvedValue(ok([summary("123456@lid")]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("Este chat ya no está en este teléfono")).toBeTruthy();
  expect(screen.getByText("…3456")).toBeTruthy();
});

test("does not mention a missing chat when opened normally", async () => {
  mockListConversations.mockResolvedValue(ok([summary("123456@lid")]));
  const screen = render(<ConversationsScreen />);
  await screen.findByText("…3456");
  expect(screen.queryByText("Este chat ya no está en este teléfono")).toBeNull();
});

const day = (daysAgo: number, hour = 12, minute = 52) => { const date = new Date(); date.setDate(date.getDate() - daysAgo); date.setHours(hour, minute, 0, 0); return date; };

test("the row is read as one element: name, number, time, preview, unsynced", async () => {
  mockListConversations.mockResolvedValue(ok([summary("123456@lid", {
    customerName: "Lucía Paredes", contact: { phone: "+51987000114", username: null }, unsynced: 1,
    lastMessage: { preview: "Me separas la talla M porfa", type: "text", sentAt: day(0), direction: "incoming", send: { kind: "sent" } },
  })]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByRole("button", { name: "Lucía Paredes, +51 987 000 114, 12:52, Me separas la talla M porfa, sin sincronizar" })).toBeTruthy();
  expect(screen.getByText("Lucía Paredes")).toBeTruthy();
  expect(screen.getByText("+51 987 000 114")).toBeTruthy();
});

test("the row reads an outgoing preview with «Tú:» and an image with its caption or «Imagen»", async () => {
  mockListConversations.mockResolvedValue(ok([
    summary("1111@lid", { contact: { phone: null, username: "carla.rios" }, lastMessage: { preview: "Listo, te lo mando el jueves", type: "text", sentAt: day(1), direction: "outgoing", send: { kind: "sent" } } }),
    summary("2222@lid", { lastMessage: { preview: "¿La tienes en negro?", type: "image", sentAt: day(0, 11, 40), direction: "incoming", send: { kind: "sent" } } }),
    summary("3333@lid", { lastMessage: { preview: null, type: "image", sentAt: day(20), direction: "incoming", send: { kind: "sent" } } }),
  ]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByRole("button", { name: "@carla.rios, Ayer, Tú: Listo, te lo mando el jueves" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "2222, 11:40, Imagen: ¿La tienes en negro?" })).toBeTruthy();
  expect(screen.getByText("Imagen")).toBeTruthy();
});

test("asks core for the customer names of the listed conversations once, not on every reload", async () => {
  mockListConversations.mockResolvedValue(ok([summary("2@lid"), summary("3@lid")]));
  const screen = render(<ConversationsScreen />);
  await screen.findByText("3");
  await waitFor(() => expect(mockRefreshNames).toHaveBeenCalledTimes(1));
  expect(mockRefreshNames).toHaveBeenCalledWith([{ accountId: "1@lid", chatId: "2@lid" }, { accountId: "1@lid", chatId: "3@lid" }]);
  // A stored or synced message reloads the list but does not ask core again.
  mockContext.messagesVersion = 1;
  screen.rerender(<ConversationsScreen />);
  await waitFor(() => expect(mockListConversations).toHaveBeenCalledTimes(2));
  expect(mockRefreshNames).toHaveBeenCalledTimes(1);
});

test("asks for the names again when the list regains focus", async () => {
  mockListConversations.mockResolvedValue(ok([summary("2@lid")]));
  mockFocused = false;
  const screen = render(<ConversationsScreen />);
  await screen.findByText("2");
  expect(mockRefreshNames).not.toHaveBeenCalled();
  mockFocused = true;
  await act(async () => { screen.rerender(<ConversationsScreen />); });
  expect(mockRefreshNames).toHaveBeenCalledTimes(1);
});

test("the list says No se envió or Sin confirmar for a failed latest message", async () => {
  const failed = (preview: string, failure: string) => ({ preview, type: "text", sentAt: new Date(1_700_000_000_000), direction: "outgoing", send: { kind: "failed", failure } });
  mockListConversations.mockResolvedValue(ok([
    summary("1111@lid", { lastMessage: failed("Sí, tenemos en M", "not_connected") }),
    summary("2222@lid", { lastMessage: failed("Hola", "refused") }),
    summary("3333@lid", { lastMessage: failed("Te lo separo", "in_doubt") }),
  ]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("No se envió: Sí, tenemos en M")).toBeTruthy();
  expect(screen.getByText("No se envió: Hola")).toBeTruthy();
  expect(screen.getByText("Sin confirmar: Te lo separo")).toBeTruthy();
  expect(screen.getAllByTestId("preview-failed")).toHaveLength(3);
  expect(screen.getByRole("button", { name: /Sin confirmar: Te lo separo/ })).toBeTruthy();
  expect(screen.queryByText("Sin sincronizar")).toBeNull();
});

test("the list previews a reply later than the last message", async () => {
  mockFeature.value = true;
  mockListConversations.mockResolvedValue(ok([summary("123456@lid", { lastIncomingCoreId: "core-1" }), summary("777777@lid", { lastIncomingCoreId: "core-2" })]));
  mockReplies.mockResolvedValue(ok([
    { id: "r1", messageId: "core-1", text: "¿En qué talla?", at: new Date(1_700_000_060_000), state: "sent", reason: null },
    { id: "r2", messageId: "core-2", text: "Respuesta antigua", at: new Date(1_600_000_000_000), state: "sent", reason: null },
  ]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("Yoyos: ¿En qué talla?")).toBeTruthy();
  expect(screen.getByText("hola")).toBeTruthy();
  expect(mockReplies).toHaveBeenCalledTimes(1);
  expect(mockReplies).toHaveBeenCalledWith(["core-1", "core-2"]);
});

test.each(["sending", "not_sent", "in_doubt"])("the list does not preview a %s reply as said", async (state) => {
  mockFeature.value = true;
  mockListConversations.mockResolvedValue(ok([summary("123456@lid", { lastIncomingCoreId: "core-1" })]));
  mockReplies.mockResolvedValue(ok([{ id: "r1", messageId: "core-1", text: "¿En qué talla?", at: new Date(1_700_000_060_000), state, reason: state === "not_sent" ? "refused" : null }]));
  const screen = render(<ConversationsScreen />);
  await act(async () => {});
  expect(mockReplies).toHaveBeenCalled();
  expect(screen.getByText("hola")).toBeTruthy();
  expect(screen.queryByText("Yoyos: ¿En qué talla?")).toBeNull();
});

test("a row that previews a reply shows the time of the reply", async () => {
  mockFeature.value = true;
  mockListConversations.mockResolvedValue(ok([summary("123456@lid", { lastIncomingCoreId: "core-1", lastMessage: { preview: "hola", type: "text", sentAt: day(3), direction: "incoming", send: { kind: "sent" } } })]));
  mockReplies.mockResolvedValue(ok([{ id: "r1", messageId: "core-1", text: "¿En qué talla?", at: day(1), state: "sent", reason: null }]));
  const screen = render(<ConversationsScreen />);
  expect(await screen.findByText("Yoyos: ¿En qué talla?")).toBeTruthy();
  expect(screen.getByText("Ayer")).toBeTruthy();
});
