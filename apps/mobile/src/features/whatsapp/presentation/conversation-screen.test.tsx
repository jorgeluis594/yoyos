import { AccessibilityInfo, FlatList, StyleSheet } from "react-native";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import ConversationScreen, { mergeLatest } from "@mobile/features/whatsapp/presentation/conversation-screen";
import i18n from "@mobile/i18n";

let mockVersion = 0;
const mockListMessages = jest.fn();
const mockViewImage = jest.fn();
const mockReleaseImage = jest.fn(async () => ok(undefined));
const mockFind = jest.fn();
const mockListFrom = jest.fn();
const mockContact = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = { chatId: "123456@lid" };
let mockArrival: (destination: unknown) => void = () => undefined;
const mockFindQuestions = jest.fn();
const mockLoadOrders = jest.fn();
const mockRefreshNames = jest.fn();
const mockPush = jest.fn();
const mockSendText = jest.fn();
const mockRetry = jest.fn();
const mockConnect = jest.fn();
const mockSendLink = jest.fn();
const mockLoadReview = jest.fn();
const mockFindMessage = jest.fn();
const mockUnsentLinks = jest.fn();
let mockCanConfigure = true;
let mockSupported = true;
const mockDraftTexts = new Map<string, string>();
const mockDraftListeners = new Set<() => void>();
const drafts = {
  get: (chatId: string) => mockDraftTexts.get(chatId) ?? "",
  set: (chatId: string, value: string) => { mockDraftTexts.set(chatId, value); for (const listener of [...mockDraftListeners]) listener(); },
  subscribe: (listener: () => void) => { mockDraftListeners.add(listener); return () => { mockDraftListeners.delete(listener); }; },
};
const connected = { link: "linked", connection: "connected", accountId: "1@lid", unsynced: 0 };
let mockStatus: Record<string, unknown> = connected;
let mockConnection: unknown = { status: "off" };
const mockReloadConnection = jest.fn(async () => undefined);
const mockRuntime = { links: { numberOfAccount: async (account: string) => ({ success: true, data: account === "1@lid" ? "+51987654321" : null }) }, get drafts() { return drafts; }, supportsSending: () => mockSupported, sendText: (...args: unknown[]) => mockSendText(...args), retryMessage: (...args: unknown[]) => mockRetry(...args), sendOrderLink: (...args: unknown[]) => mockSendLink(...args), loadOrderForReview: (...args: unknown[]) => mockLoadReview(...args), reception: { connect: () => mockConnect() }, loadChatOrders: (...args: unknown[]) => mockLoadOrders(...args), refreshContactNames: (...args: unknown[]) => mockRefreshNames(...args), questions: { findOpenQuestions: (...args: unknown[]) => mockFindQuestions(...args) }, store: { findMessage: (...args: unknown[]) => mockFindMessage(...args), listUnsentLinks: (...args: unknown[]) => mockUnsentLinks(...args), listMessages: (...args: unknown[]) => mockListMessages(...args), findByCoreMessageId: (...args: unknown[]) => mockFind(...args), listFrom: (...args: unknown[]) => mockListFrom(...args), findConversationContact: (...args: unknown[]) => mockContact(...args) }, viewImage: (...args: unknown[]) => mockViewImage(...args), releaseImage: (...args: unknown[]) => mockReleaseImage(...(args as [])) };
let mockFocused = true;
let mockCompany = "c1";
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack, push: mockPush, canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => mockParams, useIsFocused: () => mockFocused }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNoticeArrivals: (listener: (destination: unknown) => void) => { mockArrival = listener; } }));
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useCan: () => mockCanConfigure, useFeature: () => false }));
// The action over a chat is tested in pending-action.test.tsx; this core has no products to resolve.
jest.mock("@mobile/features/orders/composition", () => ({ orders: {} }));
// The review itself is tested with the order detail; here it only confirms or closes.
jest.mock("@mobile/features/orders/ui-composition", () => {
  const { Text } = jest.requireActual("react-native");
  return { meanwhileText: () => "", OrderReviewModal: (props: { onClose: () => void; onConfirmed: (result: unknown, total: unknown) => void }) => (
    <>
      <Text onPress={props.onClose}>cerrar revisión</Text>
      <Text onPress={() => props.onConfirmed({ changedMeanwhile: [], total: { amount: 130, currency: "PEN" } }, { amount: 124, currency: "PEN" })}>confirmar revisión</Text>
    </>
  ) };
});
jest.mock("expo-image", () => ({ Image: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: mockCompany } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => ({ runtime: mockRuntime, status: mockStatus, refresh: jest.fn(), messagesVersion: mockVersion, connection: mockConnection, reloadConnection: mockReloadConnection }) }));

beforeEach(async () => { jest.clearAllMocks(); mockListMessages.mockReset(); mockListFrom.mockReset(); mockFind.mockReset(); mockContact.mockResolvedValue(ok({ accountId: "1@lid", contact: { phone: null, username: null }, customerName: null })); mockFindQuestions.mockResolvedValue(ok(new Map())); mockLoadOrders.mockReset(); mockLoadOrders.mockResolvedValue(ok({ orders: { marks: new Map(), orderInProgress: null }, failed: new Set() })); mockRefreshNames.mockResolvedValue(ok(undefined)); mockVersion = 0; mockFocused = true; mockCompany = "c1"; mockParams = { chatId: "123456@lid" }; mockSupported = true; mockStatus = connected; mockConnection = { status: "off" }; mockDraftTexts.clear(); mockUnsentLinks.mockResolvedValue(ok([])); mockFindMessage.mockResolvedValue(ok({ send: { kind: "sending" } })); mockCanConfigure = true; await i18n.changeLanguage("es"); });
afterEach(cleanup);

const text = (seq: number, sentAt: Date | null = new Date(1_700_000_000_000)) => ({
  id: `wa-message:v1:m${seq}`, accountId: "1@lid", arrivalSeq: seq, direction: "incoming", sentAt, content: { type: "text", text: `mensaje ${seq}` },
  sync: { state: "synced", coreMessageId: `core-${seq}`, syncedAt: new Date(1_700_000_000_000) }, send: { kind: "sent" },
});
const image = (seq: number) => ({ ...text(seq), content: { type: "image", caption: null, mimeType: "image/png", size: 1, reference: "wa-image:v1:x" } });

test("shows 'Fecha desconocida' for a message without date", async () => {
  mockListMessages.mockResolvedValue(ok([text(1, null)]));
  const screen = render(<ConversationScreen />);
  // The separator and the message's own time both say it.
  expect(await screen.findAllByText("Fecha desconocida")).toHaveLength(2);
  expect(screen.getByLabelText("Recibido, Fecha desconocida")).toBeTruthy();
});

test("loads older messages by send time", async () => {
  const firstPage = Array.from({ length: 30 }, (_, index) => text(60 - index));
  mockListMessages.mockResolvedValueOnce(ok(firstPage));
  mockListMessages.mockResolvedValueOnce(ok([text(30), text(29)]));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Cargar mensajes anteriores" }, { timeout: 5000 }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Cargar mensajes anteriores" })).toBeNull(), { timeout: 5000 });
  expect(mockListMessages).toHaveBeenNthCalledWith(1, "c1", "123456@lid", { before: null, limit: 30 });
  expect(mockListMessages).toHaveBeenNthCalledWith(2, "c1", "123456@lid", { before: { sortAt: 1_700_000_000_000, arrivalSeq: 31 }, limit: 30 });
}, 15_000);

test("loads an image on demand and releases it when leaving the screen", async () => {
  mockListMessages.mockResolvedValue(ok([image(1)]));
  mockViewImage.mockResolvedValue(ok({ uri: "file:///private/a.png", mimeType: "image/png", size: 1 }));
  const screen = render(<ConversationScreen />);
  expect(mockViewImage).not.toHaveBeenCalled();
  fireEvent.press(await screen.findByRole("button", { name: "Ver imagen" }));
  await waitFor(() => expect(screen.getByLabelText("Imagen")).toBeTruthy());
  expect(mockViewImage).toHaveBeenCalledWith("c1", "wa-message:v1:m1");
  screen.unmount();
  expect(mockReleaseImage).toHaveBeenCalledWith("wa-message:v1:m1");
});

test("offers retry for IMAGE_DOWNLOAD_FAILED and shows IMAGE_UNAVAILABLE as final", async () => {
  mockListMessages.mockResolvedValue(ok([image(1)]));
  mockViewImage.mockResolvedValueOnce(err({ code: "IMAGE_DOWNLOAD_FAILED", message: "x" }));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Ver imagen" }));
  expect(await screen.findByText("No se pudo descargar la imagen.")).toBeTruthy();
  mockViewImage.mockResolvedValueOnce(err({ code: "IMAGE_UNAVAILABLE", message: "x" }));
  fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("La imagen ya no está disponible en WhatsApp.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
  expect(mockReleaseImage).not.toHaveBeenCalled();
});

test("a message change keeps the older pages already loaded and adds the new message", async () => {
  const firstPage = Array.from({ length: 30 }, (_, index) => text(60 - index));
  mockListMessages.mockResolvedValueOnce(ok(firstPage));
  mockListMessages.mockResolvedValueOnce(ok([text(30), text(29)]));
  const screen = render(<ConversationScreen />);
  fireEvent.press(await screen.findByRole("button", { name: "Cargar mensajes anteriores" }));
  const shown = () => screen.UNSAFE_getByType(FlatList).props.data.map((message: { arrivalSeq: number }) => message.arrivalSeq);
  await waitFor(() => expect(shown()).toHaveLength(32));
  mockListMessages.mockResolvedValueOnce(ok([text(61), ...firstPage.slice(0, 29)]));
  mockVersion = 1;
  screen.rerender(<ConversationScreen />);
  await waitFor(() => expect(shown()).toHaveLength(33));
  expect(shown()).toEqual([61, ...Array.from({ length: 32 }, (_, index) => 60 - index)]);
});

test("mergeLatest updates an existing message in place without duplicating it", () => {
  const stale = { ...text(2), sync: { status: "pending" } } as never;
  const synced = { ...text(2), sync: { status: "synced" } } as never;
  const merged = mergeLatest([text(3), stale, text(1)] as never, [text(4), text(3), synced] as never);
  expect(merged.map((message) => message.arrivalSeq)).toEqual([4, 3, 2, 1]);
  expect(merged[2]).toBe(synced);
});

describe("opening a notice", () => {
  const coreMessageId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => text(to - index));
  const open = () => { mockParams = { chatId: "123456@lid", noticeMessageId: coreMessageId }; };
  const shownSeqs = (screen: ReturnType<typeof render>) => screen.UNSAFE_getByType(FlatList).props.data.map((message: { arrivalSeq: number }) => message.arrivalSeq);

  test("opens the chat on the notice's message loaded in one query from its position", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...text(30), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok(range(30, 100)));
    const scrollToIndex = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation(() => undefined);
    const screen = render(<ConversationScreen />);
    expect(screen.getByText("Buscando el mensaje del aviso…")).toBeTruthy();
    await waitFor(() => expect(shownSeqs(screen)).toHaveLength(71));
    expect(mockFind).toHaveBeenCalledWith("c1", coreMessageId);
    expect(mockListFrom).toHaveBeenCalledTimes(1);
    expect(mockListFrom).toHaveBeenCalledWith("c1", "123456@lid", { sortAt: 1_700_000_000_000, arrivalSeq: 30 }, 1000);
    expect(mockListMessages).not.toHaveBeenCalled();
    expect(screen.getAllByText("Aviso")).toHaveLength(1);
    fireEvent(screen.UNSAFE_getByType(FlatList), "contentSizeChange", 300, 4000);
    expect(scrollToIndex).toHaveBeenCalledWith(expect.objectContaining({ index: 70, animated: false }));
    scrollToIndex.mockRestore();
  });

  test("shows retry when loading fails while searching for the notice's message", async () => {
    open();
    mockFind.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED", message: "x" }));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("No se pudo cargar el mensaje del aviso")).toBeTruthy();
    mockFind.mockResolvedValue(ok({ ...text(3), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok(range(3, 5)));
    fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(shownSeqs(screen)).toEqual([5, 4, 3]));
    expect(screen.getAllByText("Aviso")).toHaveLength(1);
  });

  test("shows the message is no longer on the phone when it is not found", async () => {
    open();
    mockFind.mockResolvedValue(ok(null));
    mockListMessages.mockResolvedValue(ok([text(2), text(1)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("Ese mensaje ya no está en este teléfono")).toBeTruthy();
    expect(shownSeqs(screen)).toEqual([2, 1]);
    expect(screen.queryByText("Aviso")).toBeNull();
  });

  test("shows the chat is no longer on the phone when the chat is missing", async () => {
    open();
    mockFind.mockResolvedValue(ok(null));
    mockListMessages.mockResolvedValue(ok([]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("Este chat ya no está en este teléfono")).toBeTruthy();
  });

  test("marks the notice's message with the Aviso label and announces it to screen readers", async () => {
    open();
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok(range(2, 3)));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("Aviso")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Mensaje del aviso");
  });

  test("marks the message of a notice that arrives for the open chat without moving the scroll", async () => {
    mockListMessages.mockResolvedValue(ok(range(1, 3)));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    const scrollToIndex = jest.spyOn(FlatList.prototype, "scrollToIndex");
    const scrollToOffset = jest.spyOn(FlatList.prototype, "scrollToOffset");
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "123456@lid" }));
    await act(async () => { mockArrival({ v: 1, companyId: "c1", messageId: coreMessageId, target: "message" }); });
    expect(await screen.findByText("Aviso")).toBeTruthy();
    expect(mockFind).toHaveBeenCalledWith("c1", coreMessageId);
    expect(announce).toHaveBeenCalled();
    expect(scrollToIndex).not.toHaveBeenCalled();
    expect(scrollToOffset).not.toHaveBeenCalled();
    expect(mockListMessages).toHaveBeenCalledTimes(1);
  });

  test("ignores a notice that arrives for another chat or for an order", async () => {
    mockListMessages.mockResolvedValue(ok(range(1, 3)));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "999@lid" }));
    await act(async () => { mockArrival({ v: 1, companyId: "c1", messageId: coreMessageId, target: "message" }); });
    await act(async () => { mockArrival({ v: 1, companyId: "c1", messageId: coreMessageId, target: "order" }); });
    expect(screen.queryByText("Aviso")).toBeNull();
    expect(mockFind).toHaveBeenCalledTimes(1);
  });

  test("keeps the loaded messages with a progress indicator while older pages load, and hides the load more button", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...text(10), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok(range(1001, 2000)));
    let release: (value: unknown) => void = () => undefined;
    mockListMessages.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    mockListMessages.mockResolvedValue(ok([]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("mensaje 2000")).toBeTruthy();
    expect(screen.getByText("Buscando el mensaje del aviso…")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cargar mensajes anteriores" })).toBeNull();
    await act(async () => { release(ok(range(501, 1000).slice(0, 500))); });
    await act(async () => { await Promise.resolve(); });
  });

  test("keeps what was loaded when a page fails and Reintentar continues the search from where it stopped", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...text(10), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok(range(1001, 2000)));
    mockListMessages.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED", message: "x" }));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("No se pudo cargar el mensaje del aviso")).toBeTruthy();
    expect(screen.getByText("mensaje 2000")).toBeTruthy();
    mockListMessages.mockResolvedValueOnce(ok(range(10, 509).slice(0, 500)));
    fireEvent.press(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(shownSeqs(screen)).toHaveLength(1500));
    expect(screen.queryByText("No se pudo cargar el mensaje del aviso")).toBeNull();
    expect(mockFind).toHaveBeenCalledTimes(1);
    expect(mockListFrom).toHaveBeenCalledTimes(1);
    expect(mockListMessages).toHaveBeenLastCalledWith("c1", "123456@lid", { before: { sortAt: 1_700_000_000_000, arrivalSeq: 1001 }, limit: 500 });
  });

  test("tints the notice's message differently from incoming and outgoing bubbles", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok([{ ...text(3), direction: "outgoing" }, text(2)]));
    const screen = render(<ConversationScreen />);
    const notice = await screen.findByTestId("notice-message");
    const background = (node: { props: Record<string, unknown> }): unknown => (StyleSheet.flatten(node.props.style as never) as { backgroundColor?: string }).backgroundColor;
    const { Colors } = jest.requireActual("@mobile/constants/theme");
    expect(background(notice)).toBe(Colors.light.warningSurface);
    expect(background(notice)).not.toBe(Colors.light.backgroundElement);
    expect(background(notice)).not.toBe(Colors.light.backgroundSelected);
  });

  test("reads «Mensaje del aviso» with the message as one element for a text notice", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok([text(2)]));
    const screen = render(<ConversationScreen />);
    const notice = await screen.findByTestId("notice-message");
    expect(notice.props.accessible).toBe(true);
    expect(notice.props.accessibilityLabel).toMatch(/^Mensaje del aviso\. mensaje 2\./);
  });

  test("keeps the image of a notice reachable and still speaks «Mensaje del aviso» for its label", async () => {
    open();
    mockFind.mockResolvedValue(ok({ ...image(2), chatId: "123456@lid" }));
    mockListFrom.mockResolvedValue(ok([image(2)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByLabelText("Mensaje del aviso")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ver imagen" })).toBeTruthy();
  });

  test("does not announce a notice while the conversation is not focused but still marks it", async () => {
    mockListMessages.mockResolvedValue(ok(range(1, 3)));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    mockFocused = false;
    screen.rerender(<ConversationScreen />);
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    mockFind.mockResolvedValue(ok({ ...text(2), chatId: "123456@lid" }));
    await act(async () => { mockArrival({ v: 1, companyId: "c1", messageId: coreMessageId, target: "message" }); });
    expect(await screen.findByText("Aviso")).toBeTruthy();
    expect(announce).not.toHaveBeenCalled();
  });
});

const question = (id: string, questionText: string) => ({ id, text: questionText, about: "Polo básico" });

test("the chat view shows a question box with Usar pregunta under a message with an open point", async () => {
  mockListMessages.mockResolvedValue(ok([text(2), text(1)]));
  mockFindQuestions.mockResolvedValue(ok(new Map([["core-1", [question("p1", "Polo básico: ¿en qué talla, S, M o L?")]]])));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("Pregúntale al cliente:")).toBeTruthy();
  expect(screen.getByText("Polo básico: ¿en qué talla, S, M o L?")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Usar pregunta sobre Polo básico" })).toHaveLength(1);
  expect(mockFindQuestions).toHaveBeenCalledWith(["core-2", "core-1"]);
});

test("the chat view shows up to three boxes for a message with several points", async () => {
  mockListMessages.mockResolvedValue(ok([text(1)]));
  mockFindQuestions.mockResolvedValue(ok(new Map([["core-1", ["a", "b", "c", "d"].map((id) => question(id, `pregunta ${id}`))]])));
  const screen = render(<ConversationScreen />);
  expect(await screen.findAllByRole("button", { name: "Usar pregunta sobre Polo básico" })).toHaveLength(3);
  expect(screen.queryByText("pregunta d")).toBeNull();
});

test("asks core only for incoming messages core already has", async () => {
  mockListMessages.mockResolvedValue(ok([
    { ...text(3), direction: "outgoing" }, { ...text(2), sync: { state: "pending", attempts: 0, nextAttemptAt: new Date() } }, text(1),
  ]));
  render(<ConversationScreen />);
  await waitFor(() => expect(mockFindQuestions).toHaveBeenCalledWith(["core-1"]));
});

test("a lookup that fails leaves the chat as it is", async () => {
  mockListMessages.mockResolvedValue(ok([text(1)]));
  mockFindQuestions.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("mensaje 1")).toBeTruthy();
  expect(screen.queryByText("Pregúntale al cliente:")).toBeNull();
});

test("a box leaves the next time the questions load, when the seller returns to the screen", async () => {
  mockListMessages.mockResolvedValue(ok([text(1)]));
  mockFindQuestions.mockResolvedValueOnce(ok(new Map([["core-1", [question("p1", "¿Cuál quieres?")]]])));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("¿Cuál quieres?")).toBeTruthy();
  mockFocused = false;
  screen.rerender(<ConversationScreen />);
  expect(mockFindQuestions).toHaveBeenCalledTimes(1);
  mockFocused = true;
  screen.rerender(<ConversationScreen />);
  await waitFor(() => expect(mockFindQuestions).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText("¿Cuál quieres?")).toBeNull());
});

test("a refresh that fails removes the boxes and the next trigger retries", async () => {
  mockListMessages.mockResolvedValue(ok([text(1)]));
  mockFindQuestions.mockResolvedValueOnce(ok(new Map([["core-1", [question("p1", "¿Cuál quieres?")]]])));
  mockFindQuestions.mockResolvedValueOnce(err({ code: "NETWORK_ERROR", message: "offline" }));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("¿Cuál quieres?")).toBeTruthy();
  mockFocused = false;
  screen.rerender(<ConversationScreen />);
  mockFocused = true;
  screen.rerender(<ConversationScreen />);
  await waitFor(() => expect(mockFindQuestions).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText("¿Cuál quieres?")).toBeNull());
  mockFindQuestions.mockResolvedValueOnce(ok(new Map([["core-1", [question("p1", "¿Cuál quieres?")]]])));
  mockFocused = false;
  screen.rerender(<ConversationScreen />);
  mockFocused = true;
  screen.rerender(<ConversationScreen />);
  expect(await screen.findByText("¿Cuál quieres?")).toBeTruthy();
});

test("a foreground notice for the chat loads the questions again", async () => {
  mockListMessages.mockResolvedValue(ok([text(1)]));
  mockFind.mockResolvedValue(ok({ ...text(1), chatId: "123456@lid" }));
  const screen = render(<ConversationScreen />);
  await screen.findByText("mensaje 1");
  await waitFor(() => expect(mockFindQuestions).toHaveBeenCalledTimes(1));
  mockFindQuestions.mockResolvedValueOnce(ok(new Map([["core-1", [question("p1", "¿Cuál quieres?")]]])));
  await act(async () => { mockArrival({ target: "message", messageId: "00000000-0000-4000-8000-000000000001" }); });
  expect(await screen.findByText("¿Cuál quieres?")).toBeTruthy();
});

describe("chat layout", () => {
  const day = (daysAgo: number, hour = 12, minute = 45) => { const date = new Date(); date.setDate(date.getDate() - daysAgo); date.setHours(hour, minute, 0, 0); return date; };

  test("the chat opens on the newest message at the bottom with incoming bubbles on the left", async () => {
    mockListMessages.mockResolvedValue(ok([
      { ...text(3, day(0)), direction: "outgoing" }, text(2, day(0, 12, 30)), text(1, day(1)),
    ]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    // Newest first in an inverted list puts the newest at the bottom.
    expect(screen.UNSAFE_getByType(FlatList).props.inverted).toBe(true);
    expect(screen.UNSAFE_getByType(FlatList).props.data[0].arrivalSeq).toBe(3);
    const alignOf = (node: { props: Record<string, unknown> }) => (StyleSheet.flatten(node.props.style as never) as { alignSelf?: string }).alignSelf;
    expect(screen.getAllByTestId("incoming-message").map(alignOf)).toEqual(["flex-start", "flex-start"]);
    expect(screen.getAllByTestId("outgoing-message").map(alignOf)).toEqual(["flex-end"]);
  });

  test("shows the time inside each bubble and a separator for each day", async () => {
    mockListMessages.mockResolvedValue(ok([text(3, day(0)), text(2, day(0, 12, 30)), text(1, day(1, 18, 4))]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    expect(screen.getByText("18:04")).toBeTruthy();
    expect(screen.getByText("12:30")).toBeTruthy();
    expect(screen.getAllByText("12:45")).toHaveLength(1);
    expect(screen.getAllByText("Hoy")).toHaveLength(1);
    expect(screen.getAllByText("Ayer")).toHaveLength(1);
    expect(screen.getByLabelText("Recibido, 18:04")).toBeTruthy();
  });

  test("puts the messages without a date under their own separator after the dated ones", async () => {
    mockListMessages.mockResolvedValue(ok([text(3, null), text(2, null), text(1, day(0))]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 3");
    expect(screen.getAllByText("Fecha desconocida")).toHaveLength(3);
    expect(screen.getAllByText("Hoy")).toHaveLength(1);
  });

  test("the header shows the number with the username under it, read as one heading", async () => {
    mockContact.mockResolvedValue(ok({ accountId: "1@lid", contact: { phone: "+51987000114", username: "lucia.pt" }, customerName: null }));
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("+51 987 000 114")).toBeTruthy();
    expect(screen.getByText("@lucia.pt")).toBeTruthy();
    expect(screen.getByRole("header", { name: "+51 987 000 114, @lucia.pt" })).toBeTruthy();
  });

  test("the header shows the customer name with the number under it", async () => {
    mockContact.mockResolvedValue(ok({ accountId: "1@lid", contact: { phone: "+51987000114", username: null }, customerName: "Lucía Paredes" }));
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByRole("header", { name: "Lucía Paredes, +51 987 000 114" })).toBeTruthy();
  });

  test("the back arrow returns to the list", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Volver" }));
    expect(mockBack).toHaveBeenCalled();
  });
});

describe("order marks and strip", () => {
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const strip = (overrides = {}) => ({ id: "o-1048", number: 1048, total: money(124), paymentStatus: "pending" as const, balanceDue: money(124), ...overrides });
  const loaded = (marks: [string, "created" | "changed"][], orderInProgress: ReturnType<typeof strip> | null, failed: string[] = []) => ok({
    orders: { marks: new Map(marks.map(([coreId, kind]) => [coreId, { kind, orderId: "o-1048", number: 1048 }])), orderInProgress },
    failed: new Set(failed),
  });
  afterEach(() => { jest.useRealTimers(); });

  test("shows «Creó» and «Cambió» under the incoming messages and the strip under the header", async () => {
    mockListMessages.mockResolvedValue(ok([text(2), text(1)]));
    mockLoadOrders.mockResolvedValue(loaded([["core-1", "created"], ["core-2", "changed"]], strip()));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("Creó el pedido #1048")).toBeTruthy();
    expect(screen.getByText("Cambió el pedido #1048")).toBeTruthy();
    expect(screen.getByText("Pedido #1048")).toBeTruthy();
    expect(screen.getByText("Pago pendiente")).toBeTruthy();
    expect(mockLoadOrders).toHaveBeenCalledWith(["core-2", "core-1"]);
  });

  test("the strip reads Pago parcial · falta S/ 60.00 for a partial payment", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    mockLoadOrders.mockResolvedValue(loaded([], strip({ balanceDue: money(60) })));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText(/Pago parcial · falta/)).toBeTruthy();
    expect(screen.getByText("Pago parcial · falta S/\u00a060.00")).toBeTruthy();
  });

  test("the strip reads Pagado for a paid order", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    mockLoadOrders.mockResolvedValue(loaded([], strip({ paymentStatus: "paid", balanceDue: money(0) })));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByText("Pagado")).toBeTruthy();
  });

  test("tapping a mark or the strip opens the order over the chat in the WhatsApp tab", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    mockLoadOrders.mockResolvedValue(loaded([["core-1", "created"]], strip()));
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Creó el pedido 1048, abrir pedido" }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/whatsapp/chats/order/[id]", params: { id: "o-1048" } });
    fireEvent.press(screen.getByRole("button", { name: "Pedido 1048, Pago pendiente, total S/\u00a0124.00, abrir pedido" }));
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  test("a message without a mark and a chat without order show neither", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 1");
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalled());
    expect(screen.queryByText(/pedido #/)).toBeNull();
    expect(screen.queryByText("Pedido #1048")).toBeNull();
  });

  test("sends only the ids of incoming synced messages of the conversation's account", async () => {
    const outgoing = { ...text(3), direction: "outgoing" };
    const otherAccount = { ...text(2), accountId: "9@lid" };
    const unsynced = { ...text(4), sync: { state: "pending", attempts: 0, nextAttemptAt: new Date() } };
    mockListMessages.mockResolvedValue(ok([unsynced, outgoing, otherAccount, text(1)]));
    render(<ConversationScreen />);
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalledTimes(1));
    expect(mockLoadOrders).toHaveBeenCalledWith(["core-1"]);
  });

  test("asks nothing when no loaded message is synced", async () => {
    mockListMessages.mockResolvedValue(ok([{ ...text(1), sync: { state: "pending", attempts: 0, nextAttemptAt: new Date() } }]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 1");
    expect(mockLoadOrders).not.toHaveBeenCalled();
  });

  test("a failed refresh keeps the marks and the strip already shown", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    mockLoadOrders.mockResolvedValueOnce(loaded([["core-1", "created"]], strip()));
    mockLoadOrders.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "offline" }));
    const screen = render(<ConversationScreen />);
    await screen.findByText("Creó el pedido #1048");
    mockVersion = 1;
    mockListMessages.mockResolvedValue(ok([text(2), text(1)]));
    screen.rerender(<ConversationScreen />);
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Creó el pedido #1048")).toBeTruthy();
    expect(screen.getByText("Pedido #1048")).toBeTruthy();
  });

  test("marks refresh every 30 seconds while the chat is focused and stop when it loses focus", async () => {
    jest.useFakeTimers();
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(mockLoadOrders).toHaveBeenCalledTimes(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(mockLoadOrders).toHaveBeenCalledTimes(2);
    mockFocused = false;
    screen.rerender(<ConversationScreen />);
    await act(async () => { await jest.advanceTimersByTimeAsync(90_000); });
    expect(mockLoadOrders).toHaveBeenCalledTimes(2);
    mockFocused = true;
    screen.rerender(<ConversationScreen />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(mockLoadOrders).toHaveBeenCalledTimes(3);
  });

  test("a refresh asked while another runs waits and runs once after it", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    let finish: (value: unknown) => void = () => undefined;
    mockLoadOrders.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ConversationScreen />);
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalledTimes(1));
    mockVersion = 1;
    mockListMessages.mockResolvedValue(ok([text(2), text(1)]));
    screen.rerender(<ConversationScreen />);
    await screen.findByText("mensaje 2");
    expect(mockLoadOrders).toHaveBeenCalledTimes(1);
    await act(async () => { finish(loaded([], null)); });
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalledTimes(2));
    expect(mockLoadOrders).toHaveBeenLastCalledWith(["core-2", "core-1"]);
  });

  test("an answer that arrives after the company changed is not shown", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    let finish: (value: unknown) => void = () => undefined;
    mockLoadOrders.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ConversationScreen />);
    await waitFor(() => expect(mockLoadOrders).toHaveBeenCalledTimes(1));
    mockCompany = "c2";
    screen.rerender(<ConversationScreen />);
    await act(async () => { finish(loaded([["core-1", "created"]], strip())); });
    expect(screen.queryByText("Creó el pedido #1048")).toBeNull();
    expect(screen.queryByText("Pedido #1048")).toBeNull();
  });

  test("asks core for the customer name when the chat opens", async () => {
    mockListMessages.mockResolvedValue(ok([text(1)]));
    render(<ConversationScreen />);
    await waitFor(() => expect(mockRefreshNames).toHaveBeenCalledWith([{ accountId: "1@lid", chatId: "123456@lid" }]));
  });
});

describe("answering", () => {
  const box = (screen: ReturnType<typeof render>) => screen.getByLabelText("Escribe un mensaje");
  const sendButton = (screen: ReturnType<typeof render>) => screen.getByRole("button", { name: "Enviar" });
  const disabled = (element: { props: { accessibilityState?: { disabled?: boolean } } }) => element.props.accessibilityState?.disabled === true;
  const sent = (seq: number, send: Record<string, unknown> = { kind: "sent" }) => ({ ...text(seq), direction: "outgoing", send });
  const failed = (seq: number, failure = "not_connected") => sent(seq, { kind: "failed", failure });
  const open = async (messages: readonly unknown[] = [text(1)]) => {
    mockListMessages.mockResolvedValue(ok(messages));
    const screen = render(<ConversationScreen />);
    await screen.findByLabelText("Escribe un mensaje");
    return screen;
  };
  /** A call that stays pending until the test answers it. */
  const held = (mock: jest.Mock) => {
    let answer: (value: unknown) => void = () => undefined;
    mock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    return (value: unknown) => act(async () => { answer(value); });
  };

  test("the box empties when the message is stored and gets the text back when it is not", async () => {
    mockSendText.mockResolvedValueOnce(ok({ messageId: "m" }));
    const screen = await open();
    expect(disabled(sendButton(screen))).toBe(true);
    fireEvent.changeText(box(screen), "   ");
    expect(disabled(sendButton(screen))).toBe(true);
    fireEvent.changeText(box(screen), "Sí, tenemos en M");
    await act(async () => { fireEvent.press(sendButton(screen)); });
    expect(mockSendText).toHaveBeenCalledWith({ chatId: "123456@lid", text: "Sí, tenemos en M" });
    expect(box(screen).props.value).toBe("");

    const answer = held(mockSendText);
    fireEvent.changeText(box(screen), "Hola");
    fireEvent.press(sendButton(screen));
    // Written while the first one is being stored: it stays, below the text that comes back.
    fireEvent.changeText(box(screen), "otra cosa");
    await answer(err({ code: "LOCAL_STORAGE_FAILED", message: "x" }));
    expect(box(screen).props.value).toBe("Hola\notra cosa");
    expect(screen.getByText("No se pudo guardar el mensaje. Inténtalo de nuevo.")).toBeTruthy();
  });

  test("two quick taps on Enviar send one message", async () => {
    const answer = held(mockSendText);
    const screen = await open();
    fireEvent.changeText(box(screen), "Hola");
    const button = sendButton(screen);
    fireEvent.press(button);
    fireEvent.press(button);
    await answer(ok({ messageId: "m" }));
    expect(mockSendText).toHaveBeenCalledTimes(1);
  });

  test("the box keeps the draft of each chat when the screen is left", async () => {
    const first = await open();
    fireEvent.changeText(box(first), "Hola Carla");
    first.unmount();
    mockParams = { chatId: "999@lid" };
    const other = await open();
    expect(box(other).props.value).toBe("");
    other.unmount();
    mockParams = { chatId: "123456@lid" };
    expect(box(await open()).props.value).toBe("Hola Carla");
  });

  test("a long text stays whole and cannot be sent", async () => {
    const screen = await open();
    const long = "a".repeat(5000);
    fireEvent.changeText(box(screen), long);
    expect(box(screen).props.value).toBe(long);
    expect(disabled(sendButton(screen))).toBe(true);
    expect(screen.getByText("El mensaje es muy largo. Máximo 4000 caracteres.")).toBeTruthy();
    fireEvent.changeText(box(screen), "a".repeat(4000));
    expect(disabled(sendButton(screen))).toBe(false);
    expect(screen.queryByText(/muy largo/)).toBeNull();
  });

  test("Usar pregunta adds the question under what was written and never twice", async () => {
    const question = "Polo básico: ¿en qué talla, S, M o L?";
    mockFindQuestions.mockResolvedValue(ok(new Map([["core-1", [{ id: "p1", text: question, about: "Polo básico" }]]])));
    const screen = await open();
    fireEvent.changeText(box(screen), "Hola Carla");
    const use = await screen.findByRole("button", { name: "Usar pregunta sobre Polo básico" });
    fireEvent.press(use);
    expect(box(screen).props.value).toBe(`Hola Carla\n${question}`);
    fireEvent.press(use);
    expect(box(screen).props.value).toBe(`Hola Carla\n${question}`);
    expect(screen.queryByRole("button", { name: /Copiar pregunta/ })).toBeNull();
    expect(mockSendText).not.toHaveBeenCalled();
  });

  test("an outgoing message shows its state beside the time and an incoming one shows none", async () => {
    const screen = await open([sent(3, { kind: "sending", mayHaveArrived: false }), sent(2), text(1)]);
    expect(screen.getByTestId("send-sending")).toBeTruthy();
    expect(screen.getByLabelText("Enviando")).toBeTruthy();
    expect(screen.getAllByTestId("send-sent")).toHaveLength(1);
    expect(screen.getByLabelText(/^Enviado, /)).toBeTruthy();
    expect(screen.getByLabelText(/^Recibido, /)).toBeTruthy();
  });

  test("a failed message shows its reason and Reintentar", async () => {
    mockRetry.mockResolvedValue(ok(undefined));
    const screen = await open([failed(3, "in_doubt"), failed(2, "refused"), failed(1)]);
    expect(screen.getByText("No se envió: WhatsApp no está conectado.")).toBeTruthy();
    expect(screen.getByText("No se envió: WhatsApp no aceptó el mensaje.")).toBeTruthy();
    expect(screen.getByText("No pudimos confirmar si se envió. Si reintentas, no le llegará dos veces.").props.accessibilityRole).toBe("alert");
    expect(screen.getAllByTestId("send-failed")).toHaveLength(3);
    expect(screen.queryByLabelText(/^Enviado/)).toBeNull();
    await act(async () => { fireEvent.press(screen.getByRole("button", { name: "Reintentar: mensaje 1" })); });
    expect(mockRetry).toHaveBeenCalledWith({ messageId: "wa-message:v1:m1", reviewed: false });
  });

  test("two quick taps on Reintentar retry once", async () => {
    const answer = held(mockRetry);
    const screen = await open([failed(1)]);
    const button = screen.getByRole("button", { name: "Reintentar: mensaje 1" });
    fireEvent.press(button);
    fireEvent.press(button);
    await answer(ok(undefined));
    expect(mockRetry).toHaveBeenCalledTimes(1);
  });

  test("a retry that cannot start says why under its message", async () => {
    mockRetry.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED", message: "x" }));
    const screen = await open([failed(1)]);
    const button = () => screen.getByRole("button", { name: "Reintentar: mensaje 1" });
    await act(async () => { fireEvent.press(button()); });
    expect(screen.getByText("No se pudo guardar el mensaje. Inténtalo de nuevo.")).toBeTruthy();
    // A message of the number the chat had before.
    mockRetry.mockResolvedValueOnce(err({ code: "SENDING_UNAVAILABLE", message: "x" }));
    await act(async () => { fireEvent.press(button()); });
    expect(screen.getByText(/^Este chat es de otro número de WhatsApp/)).toBeTruthy();
    expect(screen.queryByText(/No se pudo guardar/)).toBeNull();
  });

  test.each([
    [{ ...connected, link: "none" }, "Vincula WhatsApp en este teléfono para responder.", "Ir a WhatsApp"],
    [{ ...connected, link: "otherCompany" }, "Vincula WhatsApp en este teléfono para responder.", "Ir a WhatsApp"],
    [{ ...connected, connection: "sessionExpired", accountId: null }, "La sesión de WhatsApp venció.", "Volver a vincular"],
    [{ ...connected, accountId: "2@lid" }, "Este chat es de otro número de WhatsApp. Vincula ese número para responder aquí.", null],
  ])("a blocked chat says why and keeps what was written: %#", async (status, notice, action) => {
    mockStatus = status;
    mockDraftTexts.set("123456@lid", "Hola Carla");
    const screen = await open([failed(1)]);
    await waitFor(() => expect(screen.getByText(notice)).toBeTruthy());
    expect(box(screen).props.value).toBe("Hola Carla");
    for (const button of [sendButton(screen), screen.getByRole("button", { name: "Reintentar: mensaje 1" })]) {
      expect(disabled(button)).toBe(true);
      expect(button.props.accessibilityHint).toBe(notice);
    }
    if (action !== null) {
      fireEvent.press(screen.getByRole("button", { name: action }));
      expect(mockPush).toHaveBeenCalledWith("/whatsapp");
    }
  });

  test("the chat of the connected number blocks sending and keeps the draft", async () => {
    mockConnection = { status: "ready", connection: { status: "connected", phoneNumber: "+51987654321" } };
    mockDraftTexts.set("123456@lid", "Hola Carla");
    const screen = await open([failed(1)]);
    const notice = "Este número se conectó con Meta. Contesta desde WhatsApp Business.";
    await waitFor(() => expect(screen.getByText(notice)).toBeTruthy());
    expect(box(screen).props.value).toBe("Hola Carla");
    for (const button of [sendButton(screen), screen.getByRole("button", { name: "Reintentar: mensaje 1" })]) {
      expect(disabled(button)).toBe(true);
      expect(button.props.accessibilityHint).toBe(notice);
    }
    expect(screen.queryByRole("button", { name: "Volver a vincular" })).toBeNull();
    expect(mockReloadConnection).toHaveBeenCalled();
    // After a cut the number can be linked by QR again, and the chat answers as before.
    mockConnection = { status: "ready", connection: { status: "cut", phoneNumber: "+51987654321" } };
    screen.rerender(<ConversationScreen />);
    expect(screen.queryByText(notice)).toBeNull();
  });

  test("a disconnected or connecting chat can still send, and reconnects from the band", async () => {
    mockStatus = { ...connected, connection: "disconnected", accountId: null };
    mockSendText.mockResolvedValue(ok({ messageId: "m" }));
    const screen = await open();
    expect(screen.getByText("WhatsApp está desconectado.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Reintentar conexión" }));
    expect(mockConnect).toHaveBeenCalled();
    fireEvent.changeText(box(screen), "Hola");
    await act(async () => { fireEvent.press(sendButton(screen)); });
    expect(mockSendText).toHaveBeenCalledTimes(1);
    mockStatus = { ...connected, accountId: null };
    screen.rerender(<ConversationScreen />);
    expect(screen.getByText("Conectando con WhatsApp…")).toBeTruthy();
    mockStatus = connected;
    screen.rerender(<ConversationScreen />);
    expect(screen.queryByText("Conectando con WhatsApp…")).toBeNull();
  });

  test("without native sending there is no box, the notice shows and the question is copied", async () => {
    mockSupported = false;
    mockFindQuestions.mockResolvedValue(ok(new Map([["core-1", [{ id: "p1", text: "¿Qué talla?", about: "Polo básico" }]]])));
    mockListMessages.mockResolvedValue(ok([text(1)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByRole("button", { name: "Copiar pregunta sobre Polo básico" })).toBeTruthy();
    expect(screen.getByText("Responder desde Yoyos aún no está disponible en iPhone. Contesta desde WhatsApp.")).toBeTruthy();
    expect(screen.queryByLabelText("Escribe un mensaje")).toBeNull();
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
  });

  test("the box is not shown in a chat without messages", async () => {
    mockListMessages.mockResolvedValue(ok([]));
    const screen = render(<ConversationScreen />);
    await screen.findByText("No hay mensajes en esta conversación.");
    expect(screen.queryByLabelText("Escribe un mensaje")).toBeNull();
  });

  test("a change also reloads the failed messages older than the newest page", async () => {
    const newest = Array.from({ length: 30 }, (_, index) => text(60 - index));
    mockListMessages.mockResolvedValueOnce(ok(newest));
    mockListMessages.mockResolvedValueOnce(ok([failed(30, "in_doubt"), text(29)]));
    const screen = render(<ConversationScreen />);
    fireEvent.press(await screen.findByRole("button", { name: "Cargar mensajes anteriores" }));
    const oldest = () => screen.UNSAFE_getByType(FlatList).props.data.find((message: { arrivalSeq: number }) => message.arrivalSeq === 30).send.kind;
    await waitFor(() => expect(oldest()).toBe("failed"));
    // Its delivery signal settled it.
    mockListMessages.mockResolvedValueOnce(ok(newest));
    mockListFrom.mockResolvedValue(ok([...newest, sent(30)]));
    mockVersion = 1;
    screen.rerender(<ConversationScreen />);
    await waitFor(() => expect(oldest()).toBe("sent"));
    expect(mockListFrom).toHaveBeenCalledWith("c1", "123456@lid", { sortAt: 1_700_000_000_000, arrivalSeq: 30 }, 62);
  });

  test("speaks Portuguese", async () => {
    await i18n.changeLanguage("pt-BR");
    mockStatus = { ...connected, connection: "disconnected" };
    mockListMessages.mockResolvedValue(ok([failed(1)]));
    const screen = render(<ConversationScreen />);
    expect(await screen.findByLabelText("Escreva uma mensagem")).toBeTruthy();
    expect(screen.getByText("Não foi enviada: o WhatsApp não está conectado.")).toBeTruthy();
    expect(screen.getByText("O WhatsApp está desconectado.")).toBeTruthy();
  });
});

describe("the order link", () => {
  const order = { id: "o1", number: 1042, total: { amount: 124, currency: "PEN" }, paymentStatus: "pending", balanceDue: { amount: 124, currency: "PEN" } };
  const synced = { ...text(1), sync: { state: "synced", coreMessageId: "core-1", syncedAt: new Date(0) } };
  const loaded = { order: { id: "o1" }, review: { loaded: {} } };
  const refused = (code: string) => err({ code, message: "x", order: { id: "o1", number: 1042 } });

  async function open(messages: unknown[] = [synced]) {
    mockListMessages.mockResolvedValue(ok(messages));
    mockLoadOrders.mockResolvedValue(ok({ orders: { marks: new Map(), orderInProgress: order }, failed: new Set() }));
    const screen = render(<ConversationScreen />);
    await screen.findByRole("button", { name: "Enviar link del pedido 1042" });
    return screen;
  }
  const tap = async (screen: ReturnType<typeof render>, name: string) => { await act(async () => { fireEvent.press(screen.getByRole("button", { name })); }); };

  test("Enviar link has its own row and pressing it does not open the order", async () => {
    mockSendLink.mockReturnValue(new Promise(() => undefined));
    const screen = await open();
    const button = screen.getByRole("button", { name: "Enviar link del pedido 1042" });
    await act(async () => { fireEvent.press(button); fireEvent.press(button); });
    expect(mockSendLink).toHaveBeenCalledTimes(1);
    expect(mockSendLink).toHaveBeenCalledWith({ chatId: "123456@lid", orderId: "o1", reviewed: false });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Enviar link del pedido 1042" }).props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  });

  test("the button stays busy while the message is sending and says «Link enviado» for a moment once sent", async () => {
    mockSendLink.mockResolvedValue(ok({ messageId: "m9" }));
    const screen = await open();
    await tap(screen, "Enviar link del pedido 1042");
    expect(screen.getByRole("button", { name: "Enviar link del pedido 1042" }).props.accessibilityState).toMatchObject({ busy: true });
    jest.useFakeTimers();
    mockFindMessage.mockResolvedValue(ok({ send: { kind: "sent" } }));
    mockVersion = 1;
    await act(async () => { screen.rerender(<ConversationScreen />); });
    expect(screen.getByText("Link enviado")).toBeTruthy();
    act(() => { jest.advanceTimersByTime(3000); });
    expect(screen.queryByText("Link enviado")).toBeNull();
    expect(screen.getByRole("button", { name: "Enviar link del pedido 1042" })).toBeTruthy();
    jest.useRealTimers();
  });

  test("Enviar link opens the review when it is due and sends once after confirming", async () => {
    mockSendLink.mockResolvedValueOnce(refused("REVIEW_DUE"));
    mockLoadReview.mockResolvedValue(loaded);
    const screen = await open();
    await tap(screen, "Enviar link del pedido 1042");
    await act(async () => { fireEvent.press(screen.getByText("cerrar revisión")); });
    expect(mockSendLink).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("cerrar revisión")).toBeNull();

    mockSendLink.mockResolvedValueOnce(refused("REVIEW_DUE"));
    await tap(screen, "Enviar link del pedido 1042");
    mockSendLink.mockResolvedValueOnce(ok({ messageId: "m9" }));
    await act(async () => { fireEvent.press(screen.getByText("confirmar revisión")); });
    expect(mockSendLink).toHaveBeenCalledTimes(3);
    expect(mockSendLink).toHaveBeenLastCalledWith({ chatId: "123456@lid", orderId: "o1", reviewed: true });
    expect(screen.getByText(/El total quedó en/)).toBeTruthy();
    expect(screen.queryByText("confirmar revisión")).toBeNull();
  });

  test("says why the link was not sent, and the next tap replaces it", async () => {
    mockSendLink.mockResolvedValueOnce(refused("STORE_LINK_REQUIRED")).mockResolvedValueOnce(refused("LINK_UNREADABLE")).mockResolvedValueOnce(refused("ORDER_CANCELLED"));
    const screen = await open();
    await tap(screen, "Enviar link del pedido 1042");
    expect(screen.getByText(/elige primero el link de tu tienda/)).toBeTruthy();
    await tap(screen, "Ir a Apariencia de la tienda");
    expect(mockPush).toHaveBeenCalledWith("/settings/appearance?focus=catalog");
    await tap(screen, "Enviar link del pedido 1042");
    expect(screen.queryByText(/elige primero el link/)).toBeNull();
    expect(screen.getByText("No se pudo obtener el enlace. Inténtalo de nuevo.")).toBeTruthy();
    const loads = mockLoadOrders.mock.calls.length;
    await tap(screen, "Enviar link del pedido 1042");
    expect(screen.getByText("El pedido #1042 está cancelado.")).toBeTruthy();
    expect(mockLoadOrders.mock.calls.length).toBeGreaterThan(loads);
  });

  test("someone who cannot change the store's link is told who can", async () => {
    mockCanConfigure = false;
    mockSendLink.mockResolvedValue(refused("STORE_LINK_REQUIRED"));
    const screen = await open();
    await tap(screen, "Enviar link del pedido 1042");
    expect(screen.getByText("Pídeselo a quien administra la tienda.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ir a Apariencia de la tienda" })).toBeNull();
  });

  test("a failed condition of Reintentar shows under its message, also without a strip", async () => {
    mockListMessages.mockResolvedValue(ok([{ ...text(1), direction: "outgoing", send: { kind: "failed", failure: "in_doubt" } }]));
    mockRetry.mockResolvedValueOnce(refused("ORDER_CANCELLED")).mockResolvedValueOnce(refused("LINK_NO_LONGER_WORKS"));
    const screen = render(<ConversationScreen />);
    await screen.findByText("mensaje 1");
    await tap(screen, "Reintentar: mensaje 1");
    expect(screen.getByText("El pedido #1042 está cancelado.")).toBeTruthy();
    await tap(screen, "Reintentar: mensaje 1");
    expect(screen.queryByText("El pedido #1042 está cancelado.")).toBeNull();
    expect(screen.getByText("El link de este mensaje ya no funciona. Envía el link actual desde el pedido #1042.")).toBeTruthy();
  });

  test("a blocked chat disables Enviar link, and without native sending there is no button", async () => {
    mockStatus = { link: "linked", connection: "sessionExpired", accountId: "1@lid", unsynced: 0 };
    const screen = await open();
    expect(screen.getByRole("button", { name: "Enviar link del pedido 1042" }).props.accessibilityState).toMatchObject({ disabled: true });
    screen.unmount();
    mockSupported = false;
    const without = render(<ConversationScreen />);
    await without.findByText("Pedido #1042");
    expect(without.queryByRole("button", { name: "Enviar link del pedido 1042" })).toBeNull();
  });
});
