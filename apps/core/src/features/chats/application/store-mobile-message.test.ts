import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { storeMobileMessage, type StoreMobileMessageDependencies } from "@core/src/features/chats/application/store-mobile-message";
import type { ChatMessageId, MobileMessage, NewMobileMessage } from "@core/src/features/chats/domain/mobile-message";
import type { ContactReport, ContactUsername, WhatsAppContact } from "@core/src/features/contacts";

const sentAt = new Date("2026-11-09T04:50:00.000Z");
const receivedAt = new Date("2026-11-09T05:20:00.000Z");
const input = { id: "m1" as ChatMessageId, companyId: "company", accountId: "account", remoteChatId: "remote", direction: "incoming", sentAt, receivedAt, contact: {}, content: { type: "text", text: "Hola" } } as unknown as NewMobileMessage;
const stored = { ...input, chatId: "chat-1" } as unknown as MobileMessage;

function dependencies(created: boolean) {
  return {
    ensureContact: vi.fn<StoreMobileMessageDependencies["ensureContact"]>(async () => ok({ id: "contact-1" } as WhatsAppContact)),
    recordContactDetails: vi.fn<StoreMobileMessageDependencies["recordContactDetails"]>(async () => ok({ changed: true })),
    ensureChat: vi.fn<StoreMobileMessageDependencies["ensureChat"]>(async () => ok({ id: "chat-1", contactId: "contact-1", createdAt: receivedAt })),
    lockContact: vi.fn<StoreMobileMessageDependencies["lockContact"]>(async () => ok(null)),
    storeCopy: vi.fn<StoreMobileMessageDependencies["storeCopy"]>(async () => ok({ created, becameNew: false, filledPhoto: false, message: stored })),
    now: () => receivedAt,
    findReplyCopies: vi.fn<StoreMobileMessageDependencies["findReplyCopies"]>(async () => ok([])),
    markCopiesOfReply: vi.fn<StoreMobileMessageDependencies["markCopiesOfReply"]>(async () => ok(null)),
    recordChatActivity: vi.fn<StoreMobileMessageDependencies["recordChatActivity"]>(async () => ok(null)),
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
  deps.storeCopy.mockResolvedValue(ok({ created: true, becameNew: false, filledPhoto: false, message: { ...stored, direction: "outgoing" } as unknown as MobileMessage }));
  expect(await storeMobileMessage(outgoing, deps)).toMatchObject({ success: true });
  expect(deps.recordIncomingTime).not.toHaveBeenCalled();
});

test("fails the store when recording the incoming time fails", async () => {
  const deps = dependencies(true);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unavailable" };
  deps.recordIncomingTime.mockResolvedValue(err(failure));
  expect(await storeMobileMessage(input, deps)).toEqual(err(failure));
});

const report: ContactReport = { username: "carla.rios" as ContactUsername };

test("storeMobileMessage records the reported contact details before the chat is ensured", async () => {
  const deps = dependencies(true);
  const calls: string[] = [];
  deps.recordContactDetails.mockImplementation(async () => { calls.push("record"); return ok({ changed: true }); });
  deps.ensureChat.mockImplementation(async () => { calls.push("chat"); return ok({ id: "chat-1", contactId: "contact-1", createdAt: receivedAt }); });
  await storeMobileMessage({ ...input, contact: report }, deps);
  expect(deps.recordContactDetails).toHaveBeenCalledExactlyOnceWith("contact-1", report);
  expect(calls).toEqual(["record", "chat"]);
});

test("storeMobileMessage does not touch the contact when the message reports nothing", async () => {
  const deps = dependencies(true);
  await storeMobileMessage(input, deps);
  expect(deps.recordContactDetails).not.toHaveBeenCalled();
});

test("storeMobileMessage rolls the message back when the contact details cannot be recorded", async () => {
  const deps = dependencies(true);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unavailable" };
  deps.recordContactDetails.mockResolvedValue(err(failure));
  expect(await storeMobileMessage({ ...input, contact: report }, deps)).toEqual(err(failure));
  expect(deps.ensureChat).not.toHaveBeenCalled();
  expect(deps.storeCopy).not.toHaveBeenCalled();
});
