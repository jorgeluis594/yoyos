import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { storeMobileMessage, type StoreMobileMessageDependencies } from "@core/src/features/chats/application/store-mobile-message";
import type { ChatMessageId, MobileMessage, NewMobileMessage } from "@core/src/features/chats/domain/mobile-message";
import type { WhatsAppContact } from "@core/src/features/contacts";

const sentAt = new Date("2026-11-09T04:50:00.000Z");
const receivedAt = new Date("2026-11-09T05:20:00.000Z");
const input = { id: "m1" as ChatMessageId, companyId: "company", accountId: "account", remoteChatId: "remote", direction: "incoming", sentAt, receivedAt } as unknown as NewMobileMessage;
const stored = { ...input, chatId: "chat-1" } as unknown as MobileMessage;

function dependencies(created: boolean) {
  return {
    ensureContact: vi.fn<StoreMobileMessageDependencies["ensureContact"]>(async () => ok({ id: "contact-1" } as WhatsAppContact)),
    ensureChat: vi.fn<StoreMobileMessageDependencies["ensureChat"]>(async () => ok({ id: "chat-1", contactId: "contact-1", createdAt: receivedAt })),
    insertAndRead: vi.fn<StoreMobileMessageDependencies["insertAndRead"]>(async () => ok({ created, message: stored })),
    recordIncomingTime: vi.fn<StoreMobileMessageDependencies["recordIncomingTime"]>(async () => ok(null)),
    transaction: (async (operation: () => Promise<unknown>) => operation()) as StoreMobileMessageDependencies["transaction"],
  };
}

test("records the incoming time only for a newly stored incoming message", async () => {
  const created = dependencies(true);
  await storeMobileMessage(input, created);
  expect(created.recordIncomingTime).toHaveBeenCalledExactlyOnceWith("chat-1", sentAt);
  const duplicate = dependencies(false);
  await storeMobileMessage(input, duplicate);
  expect(duplicate.recordIncomingTime).not.toHaveBeenCalled();
});

test("does not record an incoming time for an outgoing message", async () => {
  const deps = dependencies(true);
  const outgoing = { ...input, direction: "outgoing" } as unknown as NewMobileMessage;
  deps.insertAndRead.mockResolvedValue(ok({ created: true, message: { ...stored, direction: "outgoing" } as unknown as MobileMessage }));
  expect(await storeMobileMessage(outgoing, deps)).toMatchObject({ success: true });
  expect(deps.recordIncomingTime).not.toHaveBeenCalled();
});

test("fails the store when recording the incoming time fails", async () => {
  const deps = dependencies(true);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unavailable" };
  deps.recordIncomingTime.mockResolvedValue(err(failure));
  expect(await storeMobileMessage(input, deps)).toEqual(err(failure));
});
