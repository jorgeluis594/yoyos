import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { releaseChatMessages, type ReleaseChatMessagesDependencies } from "@core/src/features/chats/application/release-chat-messages";
import type { CompanyId } from "@core/src/features/chats/domain/mobile-message";

const companyId = randomUUID() as CompanyId;
const at = new Date("2026-12-31T10:00:00.000Z");
const message = (id: string, ms: number, photoState: "pending" | null = null) => ({ id, receivedAt: new Date(at.getTime() + ms), sentAt: null, photoState });

function dependencies(messages: ReturnType<typeof message>[]) {
  return {
    findUnreleased: vi.fn<ReleaseChatMessagesDependencies["findUnreleased"]>(async () => ok(messages)),
    dispatch: vi.fn<ReleaseChatMessagesDependencies["dispatch"]>(async () => ok(undefined)),
    markDispatched: vi.fn<ReleaseChatMessagesDependencies["markDispatched"]>(async () => ok(undefined)),
    publishHeldDue: vi.fn<ReleaseChatMessagesDependencies["publishHeldDue"]>(async () => ok(undefined)),
    reportSkipped: vi.fn<ReleaseChatMessagesDependencies["reportSkipped"]>(),
    companyId: () => companyId,
    now: () => new Date(at.getTime() + 2000),
    waitMs: 120_000,
  };
}

const published = (deps: ReturnType<typeof dependencies>) => deps.dispatch.mock.calls.map(([payload]) => payload.messageId);

test("publishes in order, marks each one and looks back seven days", async () => {
  const deps = dependencies([message("a", 0), message("b", 1)]);
  expect(await releaseChatMessages({ chatId: "chat", messageId: "b" }, deps)).toEqual(ok({ released: 2 }));
  expect(published(deps)).toEqual(["a", "b"]);
  expect(deps.dispatch).toHaveBeenNthCalledWith(1, { companyId, chatId: "chat", messageId: "a" }, { eventId: "a", occurredAt: at.toISOString() });
  expect(deps.findUnreleased).toHaveBeenCalledWith({ chatId: "chat", messageId: "b", since: new Date(at.getTime() + 2000 - 7 * 86_400_000) });
  expect(deps.publishHeldDue).not.toHaveBeenCalled();
});

test("schedules the end of the wait for what a photo holds", async () => {
  const deps = dependencies([message("photo", 0, "pending"), message("text", 1000)]);
  expect(await releaseChatMessages({ chatId: "chat" }, deps)).toEqual(ok({ released: 0 }));
  expect(deps.publishHeldDue).toHaveBeenCalledExactlyOnceWith("chat", 118);
  deps.publishHeldDue.mockResolvedValue(err({ code: "EVENT_BUS_UNAVAILABLE", message: "Unavailable" }));
  expect(await releaseChatMessages({ chatId: "chat" }, deps)).toMatchObject({ success: false, error: { code: "EVENT_BUS_UNAVAILABLE" } });
});

test("a message refused for good is skipped, and only who brought it gets the error", async () => {
  const deps = dependencies([message("broken", 0), message("next", 1)]);
  deps.dispatch.mockImplementation(async (payload) => payload.messageId === "broken" ? err({ code: "INVALID_EVENT", message: "Invalid" }) : ok(undefined));
  expect(await releaseChatMessages({ chatId: "chat", messageId: "next" }, deps)).toEqual(ok({ released: 1 }));
  expect(deps.reportSkipped).toHaveBeenCalledWith({ companyId, chatId: "chat", messageId: "broken", errorCode: "INVALID_EVENT" });
  expect(await releaseChatMessages({ chatId: "chat", messageId: "broken" }, deps)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

test("an unavailable bus or database stops the release there", async () => {
  const deps = dependencies([message("a", 0), message("b", 1)]);
  deps.dispatch.mockResolvedValueOnce(err({ code: "EVENT_BUS_UNAVAILABLE", message: "Unavailable" }));
  expect(await releaseChatMessages({ chatId: "chat" }, deps)).toMatchObject({ success: false });
  expect(published(deps)).toEqual(["a"]);
  expect(deps.markDispatched).not.toHaveBeenCalled();
});
