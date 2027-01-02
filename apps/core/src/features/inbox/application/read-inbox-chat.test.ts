import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { conversationPageSize, readInboxChat, type ConversationRow, type ReadInboxChatDependencies } from "@core/src/features/inbox/application/read-inbox-chat";
import { resolveAnswerState } from "@core/src/features/inbox/application/resolve-answer-state";

const row = (index: number): ConversationRow => ({ from: "buyer", id: `m${index}`, at: new Date(Date.UTC(2027, 0, 2, 10, 60 - index)), text: "hola", photo: null });

function dependencies(rows: readonly ConversationRow[]) {
  return {
    findInboxChat: vi.fn<ReadInboxChatDependencies["findInboxChat"]>(async () => ok({ id: "chat", name: "Rosa", phone: null, username: null, lidSuffix: null })),
    findConversation: vi.fn<ReadInboxChatDependencies["findConversation"]>(async () => ok(rows)),
    findLatestReception: vi.fn<ReadInboxChatDependencies["findLatestReception"]>(async () => ok(new Date(0))),
    resolvePhotos: vi.fn<ReadInboxChatDependencies["resolvePhotos"]>(async () => ok(new Map())),
    findOrderMarks: vi.fn<ReadInboxChatDependencies["findOrderMarks"]>(async () => ok(new Map())),
    resolveAnswerState: vi.fn<ReadInboxChatDependencies["resolveAnswerState"]>(async () => ok({ kind: "never_wrote" as const })),
    readChatAttendance: vi.fn<ReadInboxChatDependencies["readChatAttendance"]>(async () => ok(null)),
  };
}

test("a page is oldest first and says where the older ones end", async () => {
  const rows = Array.from({ length: conversationPageSize + 1 }, (_, index) => row(index + 1));
  const result = await readInboxChat({ chatId: "chat", before: null }, dependencies(rows));
  if (!result.success) throw new Error("Expected a page");
  expect(result.data.items).toHaveLength(conversationPageSize);
  expect([result.data.items[0]!.id, result.data.items.at(-1)!.id]).toEqual([`m${conversationPageSize}`, "m1"]);
  expect(result.data.nextCursor).toEqual({ at: rows[conversationPageSize - 1]!.at, id: `m${conversationPageSize}` });
});

test("an older page reads only its items", async () => {
  const deps = dependencies([row(1)]);
  const result = await readInboxChat({ chatId: "chat", before: { at: new Date(), id: "x" } }, deps);
  expect(result).toMatchObject({ success: true, data: { head: null, nextCursor: null } });
  expect(deps.findLatestReception).not.toHaveBeenCalled();
  expect(deps.resolveAnswerState).not.toHaveBeenCalled();
});

test("a connection that cannot be read gives an unknown answer state and not a failure", async () => {
  const state = await resolveAnswerState("chat", {
    readConnection: async () => ({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "Down" } }),
    chatNumberOf: vi.fn(), findLastBuyerMessage: vi.fn(), clock: () => new Date(),
  });
  expect(state).toEqual(ok({ kind: "unknown" }));
});
