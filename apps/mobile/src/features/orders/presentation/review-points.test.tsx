import { fireEvent, render } from "@testing-library/react-native";
import { ReviewPoints } from "@mobile/features/orders/presentation/review-points";
import { ChatOfMessageProvider } from "@mobile/features/orders/presentation/chat-of-message";
import "@mobile/i18n";

const mockNavigate = jest.fn();
const mockFindChat = jest.fn();
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-router", () => ({ useRouter: () => ({ navigate: mockNavigate }) }));
jest.mock("@mobile/features/users/ui-composition", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "company" } } }) }));

const point = { pendingId: "00000000-0000-4000-8000-000000000040", since: "2026-10-31T15:00:00.000Z", kind: "variant_missing" as const, product: "Polo básico", quantity: 2,
  missing: ["talla"], doubt: null, acknowledged: false, question: "¿En qué talla?", messageId: "00000000-0000-4000-8000-000000000041" };
const points = [point];

test("goes to the chat from a point or names the other phone", async () => {
  mockFindChat.mockResolvedValue("chat-1");
  const screen = render(<ChatOfMessageProvider value={mockFindChat}><ReviewPoints points={points} money={String} place={{ kind: "detail" }} /></ChatOfMessageProvider>);
  fireEvent.press(await screen.findByRole("button", { name: "Ir al chat" }));
  expect(mockFindChat).toHaveBeenCalledWith("company", point.messageId);
  expect(mockNavigate).toHaveBeenCalledWith({ pathname: "/whatsapp/chats/[chatId]", params: { chatId: "chat-1", noticeMessageId: point.messageId } });
  expect(screen.getByText(/Resuélvelo en el chat\. Si lo agregas aquí, seguirá por resolver\./)).toBeTruthy();
  screen.unmount();

  mockFindChat.mockResolvedValue(null);
  const other = render(<ChatOfMessageProvider value={mockFindChat}><ReviewPoints points={points} money={String} place={{ kind: "detail" }} /></ChatOfMessageProvider>);
  expect(await other.findByText(/Resuélvelo desde el teléfono que tiene este chat\./)).toBeTruthy();
  expect(other.queryByRole("button", { name: "Ir al chat" })).toBeNull();
});
