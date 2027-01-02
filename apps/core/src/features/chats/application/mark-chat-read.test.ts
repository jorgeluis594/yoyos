import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { markChatRead, type MarkChatReadDependencies } from "@core/src/features/chats/application/mark-chat-read";

const latest = new Date("2027-01-02T10:05:00.000Z");

function dependencies(found = true) {
  return {
    lockChat: vi.fn<MarkChatReadDependencies["lockChat"]>(async () => ok(found)),
    findLatestReception: vi.fn<MarkChatReadDependencies["findLatestReception"]>(async () => ok(latest)),
    saveReadMark: vi.fn<MarkChatReadDependencies["saveReadMark"]>(async () => ok(null)),
    transaction: (async (operation: () => Promise<unknown>) => operation()) as MarkChatReadDependencies["transaction"],
  };
}

test("a read mark in the future is lowered to the latest reception", async () => {
  const deps = dependencies();
  await markChatRead({ chatId: "chat", upTo: new Date("2030-01-01T00:00:00.000Z") }, deps);
  expect(deps.saveReadMark).toHaveBeenCalledExactlyOnceWith("chat", latest);
});

test("a chat that does not exist is not marked", async () => {
  const deps = dependencies(false);
  expect(await markChatRead({ chatId: "chat", upTo: latest }, deps)).toMatchObject({ success: false, error: { code: "CHAT_NOT_FOUND" } });
  expect(deps.saveReadMark).not.toHaveBeenCalled();
});
