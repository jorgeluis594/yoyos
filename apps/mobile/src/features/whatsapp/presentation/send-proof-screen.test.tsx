import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import { createSendProof } from "@mobile/features/whatsapp/application/send-proof";
import SendProofScreen from "@mobile/features/whatsapp/presentation/send-proof-screen";
import i18n from "@mobile/i18n";

const mockContact = jest.fn();
let mockChatId = "123456@lid";
const runtime = { store: { findConversationContact: (...args: unknown[]) => mockContact(...args) } };
let mockProof: ReturnType<typeof createSendProof>;
jest.mock("@mobile/composition/send-proof", () => ({ get sendProof() { return mockProof; } }));
jest.mock("@mobile/composition/send-proof-phone", () => ({ sendProofPhone: "51999888777" }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useLocalSearchParams: () => ({ chatId: mockChatId }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "c1" } } }) }));
jest.mock("@mobile/features/whatsapp/presentation/whatsapp-provider", () => ({ useWhatsApp: () => ({ runtime }) }));

const client = {
  supportsSending: jest.fn(() => true),
  newOutgoingMessage: jest.fn(),
  sendText: jest.fn(),
};
let stored: string | null;
const createProof = () => createSendProof({ client, storage: { read: async () => stored, write: async (value) => { stored = value; } }, now: () => new Date(1_700_000_000_000) });
const chatNumber = (phone: string | null) => mockContact.mockResolvedValue(ok({ accountId: "1@lid", contact: { phone, username: null }, customerName: null }));
const button = (screen: ReturnType<typeof render>, name: string) => screen.getByRole("button", { name });

beforeEach(async () => {
  jest.clearAllMocks();
  stored = null;
  mockChatId = "123456@lid";
  mockProof = createProof();
  client.newOutgoingMessage.mockResolvedValue(ok({ whatsappMessageId: "3EB0AAAAAAAAAAAAAAAAAA" }));
  client.sendText.mockResolvedValue(ok({ kind: "accepted", timestamp: 1 }));
  chatNumber("+51999888777");
  await i18n.changeLanguage("es");
});
afterEach(cleanup);

test.each([["unknown", null], ["a different one", "+51999000000"]])("cannot send when the chat's number is %s", async (_, phone) => {
  stored = JSON.stringify({ chatId: "123456@lid", accountId: "1@lid", whatsappMessageId: "3EB0BB", text: "x", number: 1 });
  chatNumber(phone);
  const screen = render(<SendProofScreen />);
  await act(async () => {});
  fireEvent.press(button(screen, "Enviar nuevo"));
  fireEvent.press(button(screen, "Reenviar el mismo"));
  expect(screen.getByText("Este chat no es el número de prueba: no se puede enviar.")).toBeTruthy();
  expect(client.newOutgoingMessage).not.toHaveBeenCalled();
  expect(client.sendText).not.toHaveBeenCalled();
});

test.each([
  ["still loading", () => new Promise(() => {})],
  ["not found", async () => ok(null)],
  ["failed to load", async () => err({ code: "STORE_FAILED", message: "no" })],
])("cannot send after switching to a chat whose number is %s", async (_, lookup) => {
  stored = JSON.stringify({ chatId: "777777@lid", accountId: "1@lid", whatsappMessageId: "3EB0BB", text: "x", number: 1 });
  const screen = render(<SendProofScreen />);
  await waitFor(() => expect(button(screen, "Enviar nuevo")).toBeEnabled());

  mockContact.mockImplementation(lookup);
  mockChatId = "777777@lid";
  screen.rerender(<SendProofScreen />);
  await act(async () => {});
  fireEvent.press(button(screen, "Enviar nuevo"));
  fireEvent.press(button(screen, "Reenviar el mismo"));
  await act(async () => {});
  expect(client.newOutgoingMessage).not.toHaveBeenCalled();
  expect(client.sendText).not.toHaveBeenCalled();
});

test("sends numbered texts and resends the same one after the app was closed", async () => {
  const first = render(<SendProofScreen />);
  await waitFor(() => expect(button(first, "Enviar nuevo")).toBeEnabled());
  fireEvent.press(button(first, "Enviar nuevo"));
  expect(await first.findByText("Aceptado: Mensaje de prueba 1 (3EB0AAAAAAAAAAAAAAAAAA)")).toBeTruthy();
  first.unmount();

  mockProof = createProof();
  client.sendText.mockResolvedValue(ok({ kind: "unconfirmed" }));
  const reopened = render(<SendProofScreen />);
  await waitFor(() => expect(button(reopened, "Reenviar el mismo")).toBeEnabled());
  fireEvent.press(button(reopened, "Reenviar el mismo"));
  expect(await reopened.findByText("Sin confirmar: Mensaje de prueba 1 (3EB0AAAAAAAAAAAAAAAAAA)")).toBeTruthy();
  expect(client.sendText.mock.calls[1]).toEqual(client.sendText.mock.calls[0]);
  expect(client.newOutgoingMessage).toHaveBeenCalledTimes(1);

  await waitFor(() => expect(button(reopened, "Enviar nuevo")).toBeEnabled());
  fireEvent.press(button(reopened, "Enviar nuevo"));
  expect(await reopened.findByText(/Mensaje de prueba 2/)).toBeTruthy();
});

test("lists each delivery signal once", async () => {
  const screen = render(<SendProofScreen />);
  const entry = { sequence: 7, kind: "messageDelivery" as const, accountId: "1@lid", chatId: "123456@lid", whatsappMessageIds: ["3EB0CC"] };
  await act(async () => {
    await mockProof.watchInbox(Promise.resolve(ok([entry])));
    await mockProof.watchInbox(Promise.resolve(ok([entry])));
  });
  expect(screen.getAllByText("Señal de entrega: 3EB0CC")).toHaveLength(1);
});
