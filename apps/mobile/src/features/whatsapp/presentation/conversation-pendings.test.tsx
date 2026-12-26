import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { afterFailedWrite, repeatWhileInDoubt } from "@mobile/features/orders/in-doubt-composition";
import { loadChatPendings } from "@mobile/features/whatsapp/application/load-chat-pendings";
import { resolvePending } from "@mobile/features/whatsapp/application/resolve-pending";
import type { ChatPendings } from "@mobile/features/whatsapp/domain/chat-pendings";
import ConversationScreen from "@mobile/features/whatsapp/presentation/conversation-screen";
import { basic, currentPending, messageId, polo, polos, uuid } from "@mobile/features/whatsapp/testing/pending-fixtures";
import i18n from "@mobile/i18n";

const order = { id: uuid(50), number: 1048, total: { amount: 25, currency: "PEN" }, paymentStatus: "pending", balanceDue: { amount: 25, currency: "PEN" } };
const message = { id: "local-1", accountId: "1@lid", arrivalSeq: 1, direction: "incoming", sentAt: new Date(1_700_000_000_000), content: { type: "text", text: "Quiero este también" },
  sync: { state: "synced", coreMessageId: messageId, syncedAt: new Date(1_700_000_000_000) }, send: { kind: "sent" } };
const other = uuid(3);

const mockApi = { read: jest.fn(), add: jest.fn(), decline: jest.fn(), ask: jest.fn(), undo: jest.fn() };
const mockOnline = jest.fn(async () => true);
const mockSupported = { value: true };
const mockDraftTexts = new Map<string, string>();
const mockListeners = new Set<() => void>();
const drafts = {
  get: (chatId: string) => mockDraftTexts.get(chatId) ?? "",
  set: (chatId: string, value: string) => { mockDraftTexts.set(chatId, value); for (const listener of [...mockListeners]) listener(); },
  subscribe: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; },
};
const mockRuntime = {
  drafts, supportsSending: () => mockSupported.value, reception: { connect: jest.fn() },
  loadChatOrders: async () => ok({ orders: { marks: new Map(), orderInProgress: order }, failed: new Set() }),
  loadChatPendings: loadChatPendings({ api: mockApi }),
  resolvePending: resolvePending({ api: mockApi, repeat: (attempt, options) => repeatWhileInDoubt(attempt, { ...options, wait: async () => undefined }), afterFailure: afterFailedWrite }),
  refreshContactNames: async () => ok(undefined),
  questions: { findOpenQuestions: async () => ok(new Map([[messageId, [{ id: "q1", text: "¿Qué talla?", about: "" }]]])) },
  store: {
    listUnsentLinks: async () => ok([]), listMessages: async () => ok([message]), findByCoreMessageId: async () => ok(message),
    findConversationContact: async () => ok({ accountId: "1@lid", contact: { phone: null, username: null }, customerName: "Lucía Paredes" }),
  },
};

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => ({ chatId: "123456@lid" }), useIsFocused: () => true }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNoticeArrivals: () => undefined }));
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useCan: () => true }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { searchPickerCatalog: async () => ({ success: true, data: [] }) } }));
jest.mock("@mobile/features/orders/ui-composition", () => ({ meanwhileText: () => "", OrderReviewModal: () => null }));
jest.mock("@mobile/shared/infrastructure/is-online", () => ({ isOnline: () => mockOnline() }));
jest.mock("expo-crypto", () => { let next = 0; return { randomUUID: () => `00000000-0000-4000-8000-${String(900 + next++).padStart(12, "0")}` }; });
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "c1" } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => ({ runtime: mockRuntime, status: { link: "linked", connection: "connected", accountId: "1@lid", unsynced: 0 }, refresh: jest.fn(), messagesVersion: 0 }) }));

/** What core holds: each read answers the pendings as they are now. */
let core: ChatPendings;
const resolving = (current = currentPending({ options: polos }), count = 1): ChatPendings =>
  ({ pendings: [{ id: current.id, messageId }, ...(count > 1 ? [{ id: other, messageId }] : [])], current, resolutions: [] });
const nothingLeft: ChatPendings = { pendings: [], current: null, resolutions: [] };
const variantPending = () => currentPending({ kind: "variant", options: [polo], known: { Color: "Negro" } });
const lost = err({ code: "NETWORK_ERROR", message: "lost" });

beforeEach(async () => {
  jest.clearAllMocks(); mockDraftTexts.clear(); mockSupported.value = true; mockOnline.mockResolvedValue(true);
  core = resolving();
  mockApi.read.mockImplementation(async () => ok(core));
  await i18n.changeLanguage("es");
});
afterEach(cleanup);

const sendLink = { name: "Enviar link del pedido 1048" };

test("shows the oldest product and the link only after the last one", async () => {
  core = resolving(variantPending(), 2);
  mockApi.add.mockImplementation(async () => { core = resolving(currentPending({ id: other, kind: "unrecognized" })); return ok(undefined); });
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("2 productos por resolver")).toBeTruthy();
  expect(screen.queryByRole("button", sendLink)).toBeNull();
  expect(screen.getByText("Producto por elegir")).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: /^M/ }));
  mockApi.decline.mockImplementation(async () => { core = nothingLeft; return ok(undefined); });
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("No reconocimos el producto")).toBeTruthy();
  expect(screen.getByText("1 producto por resolver")).toBeTruthy();
  expect(screen.queryByRole("button", sendLink)).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "No agregar" }));
  expect(await screen.findByRole("button", sendLink)).toBeTruthy();
  expect(screen.queryByTestId("pending-action")).toBeNull();
});

test("withholds the link and offers a retry when the pendings cannot be read", async () => {
  mockApi.read.mockResolvedValueOnce(err({ code: "SERVER_ERROR", message: "x" }));
  core = nothingLeft;
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("No pudimos revisar si falta algo.")).toBeTruthy();
  expect(screen.queryByRole("button", sendLink)).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("button", sendLink)).toBeTruthy();
});

test("a core without the feature leaves the chat as today", async () => {
  mockApi.read.mockResolvedValue(err({ code: "NOT_FOUND", message: "x" }));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByRole("button", sendLink)).toBeTruthy();
  expect(await screen.findByText("¿Qué talla?")).toBeTruthy();
  expect(screen.queryByTestId("pending-action")).toBeNull();
  expect(screen.queryByText("No pudimos revisar si falta algo.")).toBeNull();
});

test("hides question boxes of messages with a product to resolve", async () => {
  const screen = render(<ConversationScreen />);
  expect(await screen.findByTestId("pending-action")).toBeTruthy();
  await act(async () => undefined);
  expect(screen.queryByText("¿Qué talla?")).toBeNull();
});

test("offers the four options of a doubtful product", async () => {
  const four = [basic, polo, { ...polo, id: uuid(12), name: "Polo oversize" }, { ...polo, id: uuid(13), name: "Polo a rayas" }];
  core = resolving(currentPending({ options: four }));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("¿Cuál de estos quiere?")).toBeTruthy();
  for (const product of four) expect(screen.getByRole("button", { name: new RegExp(`^${product.name}, `) })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^Polo oversize/ }));
  expect(await screen.findByText("¿Color y talla?")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Cambiar" }));
  expect(screen.getByText("¿Cuál de estos quiere?")).toBeTruthy();
});

test("keeps the choices when the save was not sent", async () => {
  core = resolving(variantPending());
  mockOnline.mockResolvedValue(false);
  drafts.set("123456@lid", "Hola");
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(screen.getByRole("radio", { name: /^L/ }).props.accessibilityState.checked).toBe(true);
  expect(drafts.get("123456@lid")).toBe("Hola");
  expect(mockApi.add).not.toHaveBeenCalled();
});

test("two quick taps send one addition, and a lost answer is checked with the same id", async () => {
  core = resolving(variantPending());
  mockApi.add.mockResolvedValue(lost);
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^M/ }));
  const button = screen.getByRole("button", { name: /^Agregar/ });
  fireEvent.press(button);
  fireEvent.press(button);
  expect(await screen.findByText("No sabemos si se guardó.")).toBeTruthy();
  expect(mockApi.add).toHaveBeenCalledTimes(3);
  expect(screen.getByRole("button", { name: "No agregar" }).props.accessibilityState.disabled).toBe(true);
  mockApi.add.mockImplementation(async () => { core = nothingLeft; return ok(undefined); });
  fireEvent.press(screen.getByRole("button", { name: "Comprobar de nuevo" }));
  expect(await screen.findByRole("button", sendLink)).toBeTruthy();
  expect(new Set(mockApi.add.mock.calls.map(([input]) => input.resolutionId)).size).toBe(1);
});

test("shows the buyer's change and keeps the choices that still apply", async () => {
  core = resolving(variantPending());
  mockApi.add.mockImplementation(async () => {
    core = resolving({ ...variantPending(), revision: "2026-12-26T10:05:00.000Z", quantity: 3 });
    return err({ code: "PENDING_CHANGED", message: "x" });
  });
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("Cantidad de Polo premium").props.value).toBe("3"));
  expect(screen.getByRole("radio", { name: /^L/ }).props.accessibilityState.checked).toBe(true);
});

test("asking appends the question once and only after it was saved", async () => {
  drafts.set("123456@lid", "Hola Lucía");
  mockApi.ask.mockResolvedValueOnce(err({ code: "SERVICE_UNAVAILABLE", message: "x" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^Polo premium/ }));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  expect(await screen.findByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(drafts.get("123456@lid")).toBe("Hola Lucía");
  mockApi.ask.mockResolvedValue(ok({ question: "¿Qué talla?" }));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  await waitFor(() => expect(drafts.get("123456@lid")).toBe("Hola Lucía\n¿Qué talla?"));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  await waitFor(() => expect(mockApi.ask).toHaveBeenCalledTimes(3));
  expect(drafts.get("123456@lid")).toBe("Hola Lucía\n¿Qué talla?");
  expect(mockApi.ask.mock.calls[0]![0].productId).toBe(polo.id);
});

test("asking about the options saves nothing", async () => {
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Preguntar" }));
  expect(drafts.get("123456@lid")).toBe("¿Cuál de estos quieres?");
  expect(mockApi.ask).not.toHaveBeenCalled();
});

test("says which order stopped accepting products", async () => {
  core = resolving(variantPending());
  mockApi.add.mockImplementation(async () => { core = nothingLeft; return err({ code: "ORDER_CLOSED", message: "x", orderNumber: 1048 }); });
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^M/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("El pedido #1048 ya no acepta productos desde el chat.")).toBeTruthy();
  expect(screen.queryByTestId("pending-action")).toBeNull();
});

test("shows the undo or its reason under the message", async () => {
  const added = { productName: "Polo premium", values: ["Negro", "M"], quantity: 2, createdOrder: { id: order.id, number: 1048 } };
  core = { pendings: [], current: null, resolutions: [
    { id: uuid(60), messageId, byMe: true, added, undo: { kind: "available" } },
    { id: uuid(61), messageId, byMe: false, added: { ...added, quantity: 1, createdOrder: null }, undo: { kind: "refused", reason: "would_empty" } },
    { id: uuid(62), messageId, byMe: true, added: null, undo: { kind: "none" } },
  ] };
  mockApi.undo.mockImplementation(async () => { core = resolving(); return ok(undefined); });
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("Agregaste Polo premium · Negro · M · ×2")).toBeTruthy();
  expect(screen.getByText("Se agregó Polo premium · Negro · M")).toBeTruthy();
  expect(screen.getByText("Dejaría el pedido sin productos.")).toBeTruthy();
  expect(screen.getByText("No se agregó este producto.")).toBeTruthy();
  expect(screen.getByText("Creó el pedido #1048")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^Deshacer/ }));
  expect(await screen.findByText("¿Cuál de estos quiere?")).toBeTruthy();
  expect(mockApi.undo).toHaveBeenCalledWith(uuid(60));
});

test("without sending, asking copies the question", async () => {
  mockSupported.value = false;
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Preguntar" }));
  expect(await screen.findByText("Pregunta copiada")).toBeTruthy();
});

test("speaks Portuguese", async () => {
  await i18n.changeLanguage("pt-BR");
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("Qual destes o cliente quer?")).toBeTruthy();
  expect(screen.getByText("1 produto a resolver")).toBeTruthy();
});
