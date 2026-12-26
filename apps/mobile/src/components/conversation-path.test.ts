import { isConversationPath } from "@mobile/components/conversation-path";

test("hides the menu in a conversation and not in its order", () => {
  expect(isConversationPath("/whatsapp/chats/123456@lid")).toBe(true);
  expect(isConversationPath("/whatsapp/chats/order/o1")).toBe(false);
  expect(isConversationPath("/whatsapp/chats")).toBe(false);
  expect(isConversationPath("/whatsapp")).toBe(false);
});
