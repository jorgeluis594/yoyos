import { act, cleanup, fireEvent, render } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { ReviewPoints } from "@mobile/features/orders/presentation/review-points";
import { loadChatPendings } from "@mobile/features/whatsapp/application/load-chat-pendings";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import ConversationScreen from "@mobile/features/whatsapp/presentation/conversation-screen";
import { currentPending, messageId, polos } from "@mobile/features/whatsapp/testing/pending-fixtures";
import i18n from "@mobile/i18n";

const sentAt = new Date(1_700_000_000_000);
const message = { id: "local-1", accountId: "1@lid", chatId: "123456@lid", arrivalSeq: 1, direction: "incoming", sentAt, content: { type: "text", text: "Quiero un polo" },
  sync: { state: "synced", coreMessageId: messageId, syncedAt: sentAt }, send: { kind: "sent" } };

const mockReplies = jest.fn();
const mockFeature = { value: true };
let mockPoint: object = {};
let mockCurrent = currentPending({ options: polos });
const drafts = { get: () => "", set: () => undefined, subscribe: () => () => undefined };
const mockRuntime = {
  links: { numberOfAccount: async () => ok(null) },
  drafts, supportsSending: () => true, reception: { connect: jest.fn() },
  loadChatOrders: async () => ok({ orders: { marks: new Map(), orderInProgress: null }, failed: new Set() }),
  loadChatPendings: loadChatPendings({ api: { read: async () => ok({ pendings: mockCurrent ? [{ id: mockCurrent.id, messageId }] : [], current: mockCurrent, resolutions: [] }) } }),
  loadChatReplies: (ids: readonly string[]) => mockReplies(ids),
  resolvePending: jest.fn(), refreshContactNames: async () => ok(undefined), viewImage: async () => ok({ uri: "file:///private/a.png" }), releaseImage: async () => ok(undefined),
  questions: { findOpenQuestions: async () => ok(new Map([[messageId, [{ id: "q1", text: "¿Qué talla?", about: "", ...mockPoint }]]])) },
  store: {
    listUnsentLinks: async () => ok([]), listMessages: async () => ok([message]), findByCoreMessageId: async () => ok(message), listFrom: async () => ok([message]),
    findConversationContact: async () => ok({ accountId: "1@lid", contact: { phone: null, username: null }, customerName: "Lucía Paredes" }),
  },
};

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), canGoBack: () => true, replace: jest.fn(), navigate: jest.fn() }), useLocalSearchParams: () => ({ chatId: "123456@lid" }), useIsFocused: () => true }));
jest.mock("@mobile/features/notifications/presentation/notices-provider", () => ({ useNoticeArrivals: () => undefined }));
jest.mock("@mobile/features/users/presentation/use-can", () => ({ useCan: () => true, useFeature: () => mockFeature.value }));
jest.mock("@mobile/features/orders/composition", () => ({ orders: { searchPickerCatalog: jest.fn() } }));
jest.mock("@mobile/features/orders/ui-composition", () => ({ meanwhileText: () => "", OrderReviewModal: () => null }));
jest.mock("@mobile/shared/infrastructure/is-online", () => ({ isOnline: async () => true }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000900" }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-image", () => ({ Image: jest.requireActual("react-native").View }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "c1" } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => ({ runtime: mockRuntime, status: { link: "linked", connection: "connected", accountId: "1@lid", unsynced: 0 }, refresh: jest.fn(), connection: { status: "off" }, reloadConnection: async () => undefined, messagesVersion: 0 }) }));

const reply = (id: string, state: ChatReply["state"], reason: ChatReply["reason"] = null): ChatReply =>
  ({ id, messageId, text: `Respuesta ${id}`, at: new Date(sentAt.getTime() + 60_000), state, reason });

beforeEach(async () => {
  mockReplies.mockReset().mockResolvedValue(ok([]));
  mockFeature.value = true; mockPoint = {}; mockCurrent = currentPending({ options: polos });
  await i18n.changeLanguage("es");
});
afterEach(() => { cleanup(); jest.useRealTimers(); });

test("a reply is told apart by its label and read as «Yoyos respondió»", async () => {
  mockReplies.mockResolvedValue(ok([reply("uno", "sending"), reply("dos", "sent"), reply("tres", "in_doubt")]));
  const screen = render(<ConversationScreen />);
  expect(await screen.findAllByText("Yoyos")).toHaveLength(3);
  expect(screen.getByLabelText(/^Yoyos respondió: Respuesta uno\. Enviando/)).toBeTruthy();
  expect(screen.getByLabelText(/^Yoyos respondió: Respuesta dos\. Enviado/)).toBeTruthy();
  expect(screen.getByLabelText(/^Yoyos respondió: Respuesta tres\. Sin confirmar/)).toBeTruthy();
  expect(mockReplies).toHaveBeenCalledWith([messageId]);
});

test("a reply not sent shows its reason and no retry", async () => {
  const reasons = ["window_closed", "unknown_time", "out_of_stock", "refused", "disconnected", "other"] as const;
  mockReplies.mockResolvedValue(ok(reasons.map((reason) => reply(reason, "not_sent", reason))));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText(/No se envió: pasaron más de 24 horas\./)).toBeTruthy();
  for (const text of [/no sabemos cuándo escribió el cliente/, /falta stock/, /WhatsApp no la aceptó/, /WhatsApp está desconectado/, /· No se envió\.$/])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
});

test("a chat whose replies cannot be read shows the rest and tries again in 30 seconds", async () => {
  jest.useFakeTimers();
  mockReplies.mockResolvedValueOnce(err({ code: "SERVER_ERROR", message: "x" })).mockResolvedValue(ok([reply("uno", "sent")]));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("Quiero un polo")).toBeTruthy();
  expect(screen.queryByTestId("reply-bubble")).toBeNull();
  await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
  expect(await screen.findByTestId("reply-bubble")).toBeTruthy();
});

test("the replies and their state show without any feature of the business", async () => {
  mockFeature.value = false;
  mockReplies.mockResolvedValue(ok([reply("uno", "not_sent")]));
  const screen = render(<ConversationScreen />);
  expect(await screen.findByTestId("reply-bubble")).toBeTruthy();
});

test("«Yoyos ya le preguntó» replaces the question in the four places until the buyer writes", async () => {
  // The chat box and the pending action.
  mockPoint = { askedByYoyos: true };
  mockCurrent = null as never;
  const box = render(<ConversationScreen />);
  expect(await box.findByText("Yoyos ya le preguntó")).toBeTruthy();
  expect(box.queryByText("¿Qué talla?")).toBeNull();
  box.unmount();

  mockCurrent = { ...currentPending({ options: polos }), askedByYoyos: true };
  const action = render(<ConversationScreen />);
  expect(await action.findByText("Yoyos ya le preguntó")).toBeTruthy();
  expect(action.queryByRole("button", { name: "Preguntar" })).toBeNull();
  expect(action.getByRole("button", { name: "No agregar" })).toBeTruthy();
  action.unmount();

  // The order detail and the review show their points with the same component.
  const point = { pendingId: "00000000-0000-4000-8000-000000000040", since: "2026-10-31T15:00:00.000Z", kind: "variant_missing" as const, product: "Polo básico", quantity: 1,
    missing: ["talla"], doubt: null, acknowledged: false, question: "¿En qué talla?" };
  const asked = render(<ReviewPoints points={[{ ...point, askedByYoyos: true }]} money={String} place={{ kind: "detail" }} />);
  expect(asked.getByText("Yoyos ya le preguntó")).toBeTruthy();
  expect(asked.queryByText("Copiar pregunta")).toBeNull();
  asked.unmount();

  // Once the buyer writes, core stops marking it.
  const offered = render(<ReviewPoints points={[point]} money={String} place={{ kind: "detail" }} />);
  expect(offered.getByText("Copiar pregunta")).toBeTruthy();
});

test("choosing another product offers Preguntar again", async () => {
  mockCurrent = { ...currentPending({ options: polos }), askedByYoyos: true };
  const screen = render(<ConversationScreen />);
  expect(await screen.findByText("Yoyos ya le preguntó")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: new RegExp(polos[0]!.name) }));
  expect(await screen.findByRole("button", { name: "Preguntar" })).toBeTruthy();
});
