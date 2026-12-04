import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { registerMobileMessage } from "@core/src/features/chats/application/register-mobile-message";
import { storeMobileMessage } from "@core/src/features/chats/application/store-mobile-message";
import { incomingMessageTime } from "@core/src/features/chats/domain/mobile-message";
import { getDispatchSender, saveDispatchSender } from "@core/src/features/dispatch-sender/application/dispatch-sender";
import { parseDispatchSender, resolveDispatchSender } from "@core/src/features/dispatch-sender/domain/dispatch-sender";

const down = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
const received = new Date("2026-12-01T10:00:00Z");
const context = { companyId: "co", uploadedByUserId: "u1", registeredBySessionId: "s1" } as never;

describe("registering a mobile message", () => {
  const stored = (overrides: Record<string, unknown> = {}) => ({ created: true, message: { id: "m1", companyId: "co", chatId: "ch", receivedAt: received, eventDispatchedAt: null, ...overrides } });
  const deps = (overrides: Record<string, unknown> = {}) => ({
    findImage: vi.fn(async () => ok(true)), storeOnce: vi.fn(async () => ok(stored())), markEventDispatched: vi.fn(async () => ok(undefined)),
    dispatchMessageRecorded: vi.fn(async () => ok(undefined)), newMessageId: () => "m1", now: () => received, ...overrides }) as never as Parameters<typeof registerMobileMessage>[2] & Record<string, ReturnType<typeof vi.fn>>;
  const image = { content: { type: "image", imageId: "i1" } } as never;

  test("refuses an unavailable image before storing anything and passes on a failed image lookup", async () => {
    const missing = deps({ findImage: vi.fn(async () => ok(false)) });
    expect(await registerMobileMessage(image, context, missing)).toEqual({ success: false, error: { code: "IMAGE_NOT_FOUND", message: "Image is unavailable" } });
    expect(missing.storeOnce).not.toHaveBeenCalled();
    const broken = deps({ findImage: vi.fn(async () => err(down)) });
    expect(await registerMobileMessage(image, context, broken)).toEqual({ success: false, error: down });
    expect(broken.storeOnce).not.toHaveBeenCalled();
  });

  test("refuses a stored message that belongs to another company", async () => {
    const foreign = deps({ storeOnce: vi.fn(async () => ok(stored({ companyId: "other" }))) });
    expect(await registerMobileMessage({ content: { type: "text" } } as never, context, foreign)).toEqual({ success: false, error: { code: "INVALID_STORED_DATA", message: "Invalid stored message" } });
    expect(foreign.dispatchMessageRecorded).not.toHaveBeenCalled();
  });

  test("dispatches the event of a new message once, marks it, and does not dispatch again for a duplicate already dispatched", async () => {
    const fresh = deps();
    expect(await registerMobileMessage({ content: { type: "text" } } as never, context, fresh)).toEqual({ success: true,
      data: { status: "stored", messageId: "m1", eventId: "m1", receivedAt: received } });
    expect(fresh.dispatchMessageRecorded).toHaveBeenCalledWith({ companyId: "co", chatId: "ch", messageId: "m1" }, { eventId: "m1", occurredAt: received.toISOString() });
    expect(fresh.markEventDispatched).toHaveBeenCalledWith("co", "m1", received);
    const duplicate = deps({ storeOnce: vi.fn(async () => ok({ ...stored({ eventDispatchedAt: received }), created: false })) });
    expect(await registerMobileMessage({ content: { type: "text" } } as never, context, duplicate)).toMatchObject({ success: true, data: { status: "duplicate" } });
    expect(duplicate.dispatchMessageRecorded).not.toHaveBeenCalled();
    const lost = deps({ dispatchMessageRecorded: vi.fn(async () => err(down)) });
    expect(await registerMobileMessage({ content: { type: "text" } } as never, context, lost)).toEqual({ success: false, error: down });
    expect(lost.markEventDispatched).not.toHaveBeenCalled();
  });
});

describe("storing a mobile message", () => {
  const message = (direction: string, sentAt: Date | null) => ({ direction, sentAt, receivedAt: received });
  const deps = (outcome: unknown, overrides: Record<string, unknown> = {}) => ({
    ensureContact: vi.fn(async () => ok({ id: "k1" })), ensureChat: vi.fn(async () => ok({ id: "ch" })), insertAndRead: vi.fn(async () => ok(outcome)),
    recordIncomingTime: vi.fn(async () => ok(null)), transaction: async (work: () => Promise<unknown>) => work(), ...overrides }) as never as Parameters<typeof storeMobileMessage>[1] & Record<string, ReturnType<typeof vi.fn>>;
  const input = { companyId: "co", accountId: "1@lid", remoteChatId: "2@lid" } as never;

  test("maps the account and remote chat to the contact and stops at the first failure", async () => {
    const d = deps({ created: true, message: message("incoming", null) });
    await storeMobileMessage(input, d);
    expect(d.ensureContact).toHaveBeenCalledWith({ companyId: "co", whatsappAccountId: "1@lid", whatsappLid: "2@lid" });
    const noContact = deps({}, { ensureContact: vi.fn(async () => err(down)) });
    expect(await storeMobileMessage(input, noContact)).toEqual({ success: false, error: down });
    expect(noContact.ensureChat).not.toHaveBeenCalled();
    const noChat = deps({}, { ensureChat: vi.fn(async () => err(down)) });
    expect(await storeMobileMessage(input, noChat)).toEqual({ success: false, error: down });
    expect(noChat.insertAndRead).not.toHaveBeenCalled();
  });

  test("records the first incoming time only for a newly stored incoming message", async () => {
    const incoming = deps({ created: true, message: message("incoming", new Date("2026-12-01T09:00:00Z")) });
    await storeMobileMessage(input, incoming);
    expect(incoming.recordIncomingTime).toHaveBeenCalledWith("ch", new Date("2026-12-01T09:00:00Z"));
    for (const outcome of [{ created: false, message: message("incoming", null) }, { created: true, message: message("outgoing", null) }]) {
      const d = deps(outcome);
      await storeMobileMessage(input, d);
      expect(d.recordIncomingTime).not.toHaveBeenCalled();
    }
    const failing = deps({ created: true, message: message("incoming", null) }, { recordIncomingTime: vi.fn(async () => err(down)) });
    expect(await storeMobileMessage(input, failing)).toEqual({ success: false, error: down });
  });

  test("an incoming message is dated by its send time unless that is not earlier than its arrival", () => {
    const early = new Date("2026-12-01T09:00:00Z");
    expect(incomingMessageTime({ sentAt: early, receivedAt: received })).toBe(early);
    expect(incomingMessageTime({ sentAt: null, receivedAt: received })).toBe(received);
    expect(incomingMessageTime({ sentAt: new Date(received.getTime()), receivedAt: received })).toBe(received);
    expect(incomingMessageTime({ sentAt: new Date(received.getTime() + 1), receivedAt: received })).toBe(received);
  });
});

describe("dispatch sender", () => {
  test("blank configured values fall back to the company name and trimmed values are kept", () => {
    expect(resolveDispatchSender("  Kira  ", null)).toEqual({ configured: { name: null, phone: null }, effective: { name: "Kira", phone: null } });
    expect(resolveDispatchSender("Kira", { name: "  ", phone: " 999 " })).toEqual({ configured: { name: null, phone: "999" }, effective: { name: "Kira", phone: "999" } });
    expect(resolveDispatchSender("Kira", { name: "Rosa", phone: null })).toEqual({ configured: { name: "Rosa", phone: null }, effective: { name: "Rosa", phone: null } });
  });

  test("refuses unknown fields and over-long values with the exact error", () => {
    const invalid = { success: false, error: { code: "INVALID_DISPATCH_SENDER", message: "Invalid dispatch sender" } };
    expect(parseDispatchSender({ name: "x".repeat(121), phone: null })).toEqual(invalid);
    expect(parseDispatchSender({ name: null, phone: "9".repeat(31) })).toEqual(invalid);
    expect(parseDispatchSender({ name: null, phone: null, extra: 1 })).toEqual(invalid);
    expect(parseDispatchSender({ name: " Rosa ", phone: "" })).toEqual({ success: true, data: { name: "Rosa", phone: null } });
  });

  test("reads and saves through the store, reporting a missing company", async () => {
    const load = vi.fn(async () => ok({ companyName: "Kira", sender: null }));
    const save = vi.fn(async () => ok(null));
    expect(await getDispatchSender("co", { load: async () => ok(null) })).toEqual({ success: false, error: { code: "COMPANY_NOT_FOUND", message: "Company not found" } });
    expect(await saveDispatchSender("co", { name: "Rosa", phone: null }, { load, save })).toMatchObject({ success: true, data: { effective: { name: "Kira" } } });
    expect(save).toHaveBeenCalledWith("co", { name: "Rosa", phone: null });
    expect(await saveDispatchSender("co", { name: 5 }, { load, save: vi.fn() as never })).toMatchObject({ success: false, error: { code: "INVALID_DISPATCH_SENDER" } });
    expect(await saveDispatchSender("co", { name: null, phone: null }, { load, save: async () => err(down) })).toEqual({ success: false, error: down });
  });
});
