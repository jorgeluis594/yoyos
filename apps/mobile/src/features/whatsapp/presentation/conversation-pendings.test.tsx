import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import { DeviceEventEmitter, FlatList, ScrollView, StyleSheet } from "react-native";
import { err, ok } from "@shared/functional";
import { afterFailedWrite, repeatWhileInDoubt } from "@mobile/features/orders/in-doubt-composition";
import { loadChatPendings } from "@mobile/features/whatsapp/application/load-chat-pendings";
import { resolvePending } from "@mobile/features/whatsapp/application/resolve-pending";
import { ownChangeHoldMs } from "@mobile/features/whatsapp/presentation/use-pending-action";
import type { ChatPendings } from "@mobile/features/whatsapp/domain/chat-pendings";
import ConversationScreen from "@mobile/features/whatsapp/presentation/conversation-screen";
import { basic, currentPending, messageId, polo, polos, uuid } from "@mobile/features/whatsapp/testing/pending-fixtures";
import i18n from "@mobile/i18n";

const order = { id: uuid(50), number: 1048, total: { amount: 25, currency: "PEN" }, paymentStatus: "pending", balanceDue: { amount: 25, currency: "PEN" } };
const message = { id: "local-1", accountId: "1@lid", chatId: "123456@lid", arrivalSeq: 1, direction: "incoming", sentAt: new Date(1_700_000_000_000), content: { type: "text", text: "Quiero este también" },
  sync: { state: "synced", coreMessageId: messageId, syncedAt: new Date(1_700_000_000_000) }, send: { kind: "sent" } };
const other = uuid(3);

const mockApi = { read: jest.fn(), add: jest.fn(), decline: jest.fn(), ask: jest.fn(), undo: jest.fn() };
const mockFind = jest.fn();
const mockRelease = jest.fn(async (_id: string) => ok(undefined));
const mockPicker = jest.fn();
const mockOnline = jest.fn(async () => true);
const mockSupported = { value: true };
const mockVersion = { value: 0 };
const mockDraftTexts = new Map<string, string>();
const mockListeners = new Set<() => void>();
const drafts = {
  get: (chatId: string) => mockDraftTexts.get(chatId) ?? "",
  set: (chatId: string, value: string) => { mockDraftTexts.set(chatId, value); for (const listener of [...mockListeners]) listener(); },
  subscribe: (listener: () => void) => { mockListeners.add(listener); return () => { mockListeners.delete(listener); }; },
};
const mockRuntime = {
  links: { numberOfAccount: async () => ok(null) },
  drafts, supportsSending: () => mockSupported.value, reception: { connect: jest.fn() },
  loadChatOrders: async () => ok({ orders: { marks: new Map(), orderInProgress: order }, failed: new Set() }),
  loadChatPendings: loadChatPendings({ api: mockApi }),
  resolvePending: resolvePending({ api: mockApi, repeat: (attempt, options) => repeatWhileInDoubt(attempt, { ...options, wait: async () => undefined }), afterFailure: afterFailedWrite }),
  refreshContactNames: async () => ok(undefined),
  viewImage: async () => ok({ uri: "file:///private/a.png" }), releaseImage: mockRelease,
  questions: { findOpenQuestions: async () => ok(new Map([[messageId, [{ id: "q1", text: "¿Qué talla?", about: "" }]]])) },
  store: {
    listUnsentLinks: async () => ok([]), listMessages: async () => ok([message]), findByCoreMessageId: (...args: unknown[]) => mockFind(...args), listFrom: async () => ok([message]),
    findConversationContact: async () => ok({ accountId: "1@lid", contact: { phone: null, username: null }, customerName: "Lucía Paredes" }),
  },
};

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => ({ chatId: "123456@lid" }), useIsFocused: () => true }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNoticeArrivals: () => undefined }));
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useCan: () => true, useFeature: () => false }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { searchPickerCatalog: (...args: unknown[]) => mockPicker(...args) } }));
jest.mock("@mobile/features/orders/ui-composition", () => ({ meanwhileText: () => "", OrderReviewModal: () => null }));
jest.mock("@mobile/shared/infrastructure/is-online", () => ({ isOnline: () => mockOnline() }));
jest.mock("expo-crypto", () => { let next = 0; return { randomUUID: () => `00000000-0000-4000-8000-${String(900 + next++).padStart(12, "0")}` }; });
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "c1" } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => ({ runtime: mockRuntime, status: { link: "linked", connection: "connected", accountId: "1@lid", unsynced: 0 }, refresh: jest.fn(), connection: { status: "off" }, reloadConnection: async () => undefined, messagesVersion: mockVersion.value }) }));

/** What core holds: each read answers the pendings as they are now. */
let core: ChatPendings;
const resolving = (current = currentPending({ options: polos }), count = 1): ChatPendings =>
  ({ pendings: [{ id: current.id, messageId }, ...(count > 1 ? [{ id: other, messageId }] : [])], current, resolutions: [] });
const nothingLeft: ChatPendings = { pendings: [], current: null, resolutions: [] };
const variantPending = () => currentPending({ kind: "variant", options: [polo], known: { Color: "Negro" } });
const lost = err({ code: "NETWORK_ERROR", message: "lost" });

beforeEach(async () => {
  jest.clearAllMocks(); mockDraftTexts.clear(); mockSupported.value = true; mockVersion.value = 0; mockOnline.mockResolvedValue(true);
  core = resolving();
  mockFind.mockResolvedValue(ok(message));
  mockPicker.mockResolvedValue({ success: true, data: [basic] });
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
  await waitFor(() => expect(screen.getByRole("button", { name: "Preguntar" }).props.accessibilityState.disabled).toBe(false));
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

/** The keyboard opens for a field: the field takes the focus and the system reports the keyboard. */
const keyboard = (event: "keyboardDidShow" | "keyboardDidHide") => act(() => { DeviceEventEmitter.emit(event, {}); });
const box = (screen: ReturnType<typeof render>) => screen.getByLabelText("Escribe un mensaje");

test("shrinks for the keyboard of the text box, expands on demand and comes back when it closes", async () => {
  const screen = render(<ConversationScreen />);
  await screen.findByTestId("pending-action");
  fireEvent(box(screen), "focus");
  keyboard("keyboardDidShow");
  expect(screen.queryByTestId("pending-action")).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Elegir producto" }));
  expect(screen.getByTestId("pending-action")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Ocultar la acción" }));
  expect(screen.queryByTestId("pending-action")).toBeNull();
  keyboard("keyboardDidHide");
  expect(screen.getByTestId("pending-action")).toBeTruthy();
});

test("expanding over the keyboard stays expanded after it closes, also when the seller had shrunk it", async () => {
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Ocultar la acción" }));
  fireEvent(box(screen), "focus");
  keyboard("keyboardDidShow");
  fireEvent.press(screen.getByRole("button", { name: "Elegir producto" }));
  keyboard("keyboardDidHide");
  expect(screen.getByTestId("pending-action")).toBeTruthy();
});

test("the keyboard of the quantity or of the search leaves the action and the search in place", async () => {
  core = resolving(variantPending());
  const screen = render(<ConversationScreen />);
  const quantity = await screen.findByLabelText("Cantidad de Polo premium");
  fireEvent(box(screen), "focus");
  fireEvent(box(screen), "blur");
  fireEvent(quantity, "focus");
  keyboard("keyboardDidShow");
  expect(screen.getByTestId("pending-action")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Cantidad de Polo premium"), "3");
  expect(screen.getByLabelText("Cantidad de Polo premium").props.value).toBe("3");
  expect(screen.getByRole("button", { name: "Preguntar" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Cambiar" }));
  keyboard("keyboardDidShow");
  expect(await screen.findByText("Buscar producto")).toBeTruthy();
});

test("a search open for one pending closes when another takes its place", async () => {
  jest.useFakeTimers();
  try {
    core = resolving(currentPending({ kind: "unrecognized" }));
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Buscar" }));
    expect(screen.getByText("Buscar producto")).toBeTruthy();
    core = resolving(currentPending({ id: other, kind: "unrecognized" }));
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(screen.queryByText("Buscar producto")).toBeNull();
    expect(screen.getByRole("button", { name: "Buscar" })).toBeTruthy();
  } finally { jest.useRealTimers(); }
});

test("holds the action until a saved question is read back, and blames nobody for it", async () => {
  let release: () => void = () => undefined;
  mockApi.ask.mockImplementation(async () => {
    const saved = resolving({ ...variantPending(), known: {}, revision: "2026-12-26T10:05:00.000Z" });
    mockApi.read.mockImplementation(() => new Promise((resolve) => { release = () => resolve(ok(saved)); }));
    return ok({ question: "¿Qué talla?" });
  });
  mockApi.add.mockImplementation(async () => { core = nothingLeft; return ok(undefined); });
  core = resolving(currentPending({ options: polos }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^Polo premium/ }));
  fireEvent.press(screen.getByRole("radio", { name: /^Negro/ }));
  fireEvent.press(screen.getByRole("radio", { name: /^M/ }));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  await waitFor(() => expect(drafts.get("123456@lid")).toBe("¿Qué talla?"));
  expect(screen.getByRole("button", { name: /^Agregar/ }).props.accessibilityState.disabled).toBe(true);
  await act(async () => { release(); });
  await waitFor(() => expect(screen.getByRole("button", { name: /^Agregar/ }).props.accessibilityState.disabled).toBe(false));
  expect(screen.queryByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeNull();
});

test("a core rolled back shows the question boxes again and nothing of the feature", async () => {
  const added = { productName: "Polo premium", values: [], quantity: 1, createdOrder: null };
  core = { ...resolving(), resolutions: [{ id: uuid(60), messageId, byMe: true, added, undo: { kind: "available" } }] };
  mockApi.decline.mockImplementation(async () => { mockApi.read.mockResolvedValue(err({ code: "NOT_FOUND", message: "x" })); return err({ code: "NOT_FOUND", message: "x" }); });
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "No agregar" }));
  expect(await screen.findByText("¿Qué talla?")).toBeTruthy();
  expect(screen.queryByText("Producto por elegir")).toBeNull();
  expect(screen.queryByText("Agregaste Polo premium")).toBeNull();
});

test("Ver mensaje says when the message is on another phone", async () => {
  core = resolving(currentPending({ messageId: uuid(77) as never }));
  mockFind.mockResolvedValue(ok(null));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Ver mensaje" }));
  expect(await screen.findByText("Resuélvelo desde el teléfono que tiene este chat.")).toBeTruthy();
});

test("the other phone note goes away when the message reaches this phone", async () => {
  core = resolving(currentPending({ messageId: uuid(77) as never }));
  mockFind.mockResolvedValue(ok(null));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Ver mensaje" }));
  expect(await screen.findByText("Resuélvelo desde el teléfono que tiene este chat.")).toBeTruthy();
  mockFind.mockResolvedValue(ok(message));
  mockVersion.value = 1;
  // The lookup and the render it causes end inside act: a `waitFor` here spends its whole second printing the note it still finds.
  await act(async () => { screen.rerender(<ConversationScreen />); });
  expect(screen.queryByText("Resuélvelo desde el teléfono que tiene este chat.")).toBeNull();
});

test.each([["Preguntar", "ask", "No se pudo guardar la pregunta."], ["No agregar", "decline", "No se pudo descartar el producto."]] as const)(
  "a refused %s names that action", async (button, call, text) => {
    core = resolving(currentPending({ kind: "unrecognized" }));
    mockApi[call].mockResolvedValue(err({ code: "PERMISSION_DENIED", message: "x" }));
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: button }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

test("a product that stopped being sold is named, and the option announces its stock", async () => {
  mockApi.ask.mockResolvedValue(err({ code: "PRODUCT_NOT_FOUND", message: "x" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^Polo premium, S\/.49\.00, 8 en stock$/ }));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  expect(await screen.findByText("Polo premium ya no está disponible.")).toBeTruthy();
});

test("closing the search keeps the downloaded photo until the chat is left", async () => {
  mockFind.mockResolvedValue(ok({ ...message, content: { type: "image", caption: null, mimeType: "image/png", size: 1, reference: "wa-image:v1:x" } }));
  core = resolving(currentPending({ kind: "unrecognized" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Buscar" }));
  expect(await screen.findByLabelText("Foto del cliente")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Cerrar" }));
  expect(mockRelease).not.toHaveBeenCalled();
  screen.unmount();
  expect(mockRelease).toHaveBeenCalledWith("local-1");
});

test("an undo in doubt does not say it is still checking", async () => {
  const added = { productName: "Polo premium", values: [], quantity: 1, createdOrder: null };
  core = { pendings: [], current: null, resolutions: [{ id: uuid(60), messageId, byMe: true, added, undo: { kind: "available" } }] };
  mockApi.undo.mockResolvedValue(lost);
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^Deshacer/ }));
  expect(await screen.findByText("No sabemos si se deshizo.")).toBeTruthy();
});

const askThenFailTheRead = () => {
  mockApi.ask.mockImplementation(async () => {
    mockApi.read.mockResolvedValue(err({ code: "SERVER_ERROR", message: "x" }));
    return ok({ question: "¿Qué talla?" });
  });
};

test("a refusal while the saved question is still unread does not blame the connection", async () => {
  jest.useFakeTimers();
  core = resolving(currentPending({ options: polos }));
  askThenFailTheRead();
  mockApi.add.mockResolvedValue(err({ code: "PENDING_CHANGED", message: "x" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: /^Polo premium/ }));
  fireEvent.press(screen.getByRole("radio", { name: /^Negro/ }));
  fireEvent.press(screen.getByRole("radio", { name: /^M/ }));
  fireEvent.press(screen.getByRole("button", { name: "Preguntar" }));
  await waitFor(() => expect(drafts.get("123456@lid")).toBe("¿Qué talla?"));
  // The action is held for a while, then offered again with the revision the question replaced.
  await act(async () => { jest.advanceTimersByTime(ownChangeHoldMs); });
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("No se pudo agregar el producto.")).toBeTruthy();
  expect(screen.queryByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.")).toBeNull();
  jest.useRealTimers();
});

test("what the buyer wrote is no longer said once the seller presses again", async () => {
  core = resolving(variantPending());
  mockApi.add.mockImplementationOnce(async () => {
    core = resolving({ ...variantPending(), revision: "2026-12-26T10:05:00.000Z", quantity: 3 });
    return err({ code: "PENDING_CHANGED", message: "x" });
  }).mockResolvedValueOnce(err({ code: "VARIANT_NOT_FOUND", message: "x" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("Cantidad de Polo premium").props.value).toBe("3"));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText(/ya no está disponible/)).toBeTruthy();
  expect(screen.queryByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeNull();
});

test("while the seller writes, the messages give their room to the text box", async () => {
  const screen = render(<ConversationScreen />);
  await screen.findByTestId("pending-action");
  const minHeight = () => StyleSheet.flatten(screen.UNSAFE_getByType(FlatList).props.style).minHeight;
  expect(minHeight()).toBeGreaterThan(0);
  fireEvent(screen.getByLabelText("Escribe un mensaje"), "focus");
  expect(minHeight()).toBe(0);
});

test("with the keyboard open the title of the expanded action scrolls with its content", async () => {
  const screen = render(<ConversationScreen />);
  await screen.findByTestId("pending-action");
  const scrolls = () => screen.UNSAFE_getAllByType(ScrollView).some((scroll) => within(scroll).queryByRole("header", { name: "¿Cuál de estos quiere?" }) !== null);
  expect(scrolls()).toBe(false);
  act(() => { DeviceEventEmitter.emit("keyboardDidShow", {}); });
  expect(scrolls()).toBe(true);
});

test("the other phone note stays when the message is under another chat", async () => {
  core = resolving(currentPending({ messageId: uuid(77) as never }));
  mockFind.mockResolvedValue(ok(null));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Ver mensaje" }));
  expect(await screen.findByText("Resuélvelo desde el teléfono que tiene este chat.")).toBeTruthy();
  mockFind.mockResolvedValue(ok({ ...message, chatId: "999@lid" }));
  mockVersion.value = 1;
  screen.rerender(<ConversationScreen />);
  await act(async () => undefined);
  expect(screen.getByText("Resuélvelo desde el teléfono que tiene este chat.")).toBeTruthy();
});

test("a press that sends nothing keeps what the buyer wrote", async () => {
  core = resolving(variantPending());
  mockApi.add.mockImplementationOnce(async () => {
    core = resolving({ ...variantPending(), revision: "2026-12-26T10:05:00.000Z", quantity: 3 });
    return err({ code: "PENDING_CHANGED", message: "x" });
  });
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("Cantidad de Polo premium").props.value).toBe("3"));
  mockOnline.mockResolvedValue(false);
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  expect(await screen.findByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.")).toBeTruthy();
  expect(screen.getByText("El cliente escribió mientras elegías. Revisa y agrega de nuevo.")).toBeTruthy();
});

test("with the keyboard open a message scrolls with the values and Agregar stays outside", async () => {
  core = resolving(variantPending());
  mockOnline.mockResolvedValue(false);
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  act(() => { DeviceEventEmitter.emit("keyboardDidShow", {}); });
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  await screen.findByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.");
  const scrolled = () => screen.UNSAFE_getAllByType(ScrollView).map((scroll) => within(scroll));
  expect(scrolled().some((scroll) => scroll.queryByText("No se guardó. Revisa tu conexión e inténtalo de nuevo.") !== null)).toBe(true);
  expect(scrolled().some((scroll) => scroll.queryByRole("button", { name: /^Agregar/ }) !== null)).toBe(false);
});

test("over the quantity keyboard the messages give up their room and a draft takes one line", async () => {
  drafts.set("123456@lid", "una pregunta larga");
  core = resolving(variantPending());
  const screen = render(<ConversationScreen />);
  await screen.findByTestId("pending-action");
  const minHeight = () => StyleSheet.flatten(screen.UNSAFE_getByType(FlatList).props.style).minHeight;
  const boxHeight = () => StyleSheet.flatten(screen.getByLabelText("Escribe un mensaje").props.style).maxHeight;
  const grown = boxHeight();
  expect(minHeight()).toBeGreaterThan(0);
  act(() => { DeviceEventEmitter.emit("keyboardDidShow", {}); });
  expect(minHeight()).toBe(0);
  expect(boxHeight()).toBeLessThan(grown);
  act(() => { DeviceEventEmitter.emit("keyboardDidHide", {}); });
  expect(minHeight()).toBeGreaterThan(0);
  expect(boxHeight()).toBe(grown);
});

const conflictText = "El cliente escribió mientras elegías. Revisa y agrega de nuevo.";
const notSentText = "No se guardó. Revisa tu conexión e inténtalo de nuevo.";
/** Picks a size, adds it and meets what the buyer wrote in the meantime. */
const addIntoConflict = async () => {
  core = resolving(variantPending());
  mockApi.add.mockImplementationOnce(async () => {
    core = resolving({ ...variantPending(), revision: "2026-12-26T10:05:00.000Z", quantity: 3 });
    return err({ code: "PENDING_CHANGED", message: "x" });
  });
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("radio", { name: /^L/ }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  await screen.findByText(conflictText);
  await waitFor(() => expect(screen.getByLabelText("Cantidad de Polo premium").props.value).toBe("3"));
  return screen;
};

test("the action scrolls to the top for a message that appears, not for one that goes away", async () => {
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, "scrollTo");
  const screen = await addIntoConflict();
  mockOnline.mockResolvedValue(false);
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  await screen.findByText(notSentText);
  expect(scrollTo).toHaveBeenCalled();
  scrollTo.mockClear();
  fireEvent.press(screen.getByRole("radio", { name: /^M/ }));
  expect(screen.queryByText(notSentText)).toBeNull();
  expect(screen.getByText(conflictText)).toBeTruthy();
  expect(scrollTo).not.toHaveBeenCalled();
  scrollTo.mockRestore();
});

test("a write that never reached core keeps what the buyer wrote", async () => {
  const screen = await addIntoConflict();
  mockApi.add.mockResolvedValueOnce(err({ code: "RATE_LIMITED", message: "x" }));
  fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
  await screen.findByText(notSentText);
  expect(screen.getByText(conflictText)).toBeTruthy();
});

test("what the buyer added while the seller searched is a conflict, said once before adding another", async () => {
  jest.useFakeTimers();
  try {
    const seen = { orderId: order.id, seq: 1 };
    const later = { orderId: order.id, seq: 2 };
    const unmatched = (at: typeof seen) => resolving(currentPending({ kind: "unrecognized", seen: at }));
    core = unmatched(seen);
    // Each read parses new objects, so a refusal is followed by a new one even with nothing else to tell.
    mockApi.add.mockImplementationOnce(async () => { core = unmatched(later); return err({ code: "PENDING_CHANGED", message: "x" }); })
      .mockImplementation(async () => { core = nothingLeft; return ok(undefined); });
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Buscar" }));
    core = unmatched(later);
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(screen.queryByText(conflictText)).toBeNull();
    fireEvent.press(await screen.findByRole("button", { name: /^Polo básico/ }));
    fireEvent.press(screen.getByRole("radio", { name: /^M/ }));
    fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
    expect(await screen.findByText(conflictText)).toBeTruthy();
    expect(mockApi.add.mock.calls[0]![0].seen).toEqual(seen);
    fireEvent.press(screen.getByRole("button", { name: /^Agregar/ }));
    expect(await screen.findByRole("button", sendLink)).toBeTruthy();
    expect(mockApi.add.mock.calls[1]![0].seen).toEqual(later);
  } finally { jest.useRealTimers(); }
});
