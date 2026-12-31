import { err, ok } from "@shared/functional";
import type { InboxEntry } from "@mobile/modules/whatsapp/types";
import { drainInbox, INBOX_BATCH_SIZE, type DrainInboxDependencies } from "@mobile/features/whatsapp/application/drain-inbox";
import type { LinkStore, MessageStore } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";

const link = (accountId: string | null): WhatsAppLink => ({ id: "l1" as LinkId, companyId: "c1" as CompanyId, linkedByUserId: "u1" as UserId, accountId: accountId as never, phoneNumber: null, numberCheckedAt: new Date(0), startedAt: new Date(0), endedAt: null });
const message = (n: number, accountId = "1@lid"): InboxEntry => ({
  sequence: n, kind: "message",
  message: { id: `wa-message:v1:m${n}`, accountId, whatsappMessageId: `W${n}`, chatId: "2@lid", direction: "incoming", timestamp: 1000, text: `hi ${n}` },
});
const unresolved = (n: number): InboxEntry => ({ sequence: n, kind: "unresolvedMessage", message: { accountId: "1@lid", phoneId: "51999@s.whatsapp.net", whatsappMessageId: `P${n}`, draft: `wa-draft:v1:d${n}` } });
const mappings = (n: number): InboxEntry => ({ sequence: n, kind: "identityMappings", accountId: "1@lid", mappings: [{ phoneId: "51999@s.whatsapp.net", lid: "7@lid" }] });

function setup(entries: readonly InboxEntry[], options: { links?: readonly WhatsAppLink[] } = {}) {
  const calls: string[] = [];
  const saveInboxBatch = jest.fn(async (_batch: unknown, _placements: unknown, _now: Date) => { calls.push("save"); return ok({ stored: 0, duplicates: 0, pendingSync: 0, settled: 0, promoted: 0 }); });
  const deps = {
    inbox: {
      readInbox: jest.fn(async (_limit: number) => { calls.push("read"); return ok(entries); }),
      deleteInboxEntries: jest.fn(async (_sequences: readonly number[]) => { calls.push("delete"); return ok(undefined); }),
    },
    links: { all: async () => ok(options.links ?? [link(null)]) } as unknown as Pick<LinkStore, "all">,
    store: { saveInboxBatch } as unknown as Pick<MessageStore, "saveInboxBatch">,
    resolveIdentities: jest.fn(async (_lookups: unknown) => { calls.push("resolve"); return ok({ resolved: 0, dropped: 0, remaining: 0 }); }),
    now: () => new Date(5),
    wakeSync: jest.fn(() => { calls.push("wake"); }),
  } satisfies DrainInboxDependencies;
  return { deps, calls, saveInboxBatch };
}

test("an empty inbox reads once and does nothing else", async () => {
  const { deps, calls } = setup([]);
  expect(await drainInbox(deps)).toEqual(ok({ read: 0, stored: 0, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more: false, resolution: null }));
  expect(calls).toEqual(["read"]);
  expect(deps.inbox.readInbox).toHaveBeenCalledWith(INBOX_BATCH_SIZE);
});

test("drainInbox stores a batch of 100 in one transaction, then deletes exactly those sequences", async () => {
  const entries = Array.from({ length: 100 }, (_, i) => message(i + 1));
  const { deps, calls, saveInboxBatch } = setup(entries);
  saveInboxBatch.mockImplementationOnce(async () => { calls.push("save"); return ok({ stored: 100, duplicates: 0, pendingSync: 100, settled: 0, promoted: 0 }); });
  const result = await drainInbox(deps);
  expect(result).toMatchObject({ success: true, data: { read: 100, stored: 100, more: true } });
  expect(calls).toEqual(["read", "save", "wake", "delete"]);
  expect((saveInboxBatch.mock.calls[0]?.[0] as { messages: unknown[] }).messages).toHaveLength(100);
  expect(deps.inbox.deleteInboxEntries).toHaveBeenCalledWith(entries.map((entry) => entry.sequence));
});

test("drainInbox does not delete the batch when the local transaction fails", async () => {
  const { deps, calls, saveInboxBatch } = setup([message(1)]);
  saveInboxBatch.mockImplementationOnce(async () => { calls.push("save"); return err({ code: "LOCAL_STORAGE_FAILED" as const, message: "Local storage failed" }) as never; });
  expect(await drainInbox(deps)).toEqual(err({ code: "LOCAL_STORAGE_FAILED", message: "Local storage failed", stage: "store" }));
  expect(calls).toEqual(["read", "save"]);
});

test("sync is woken right after the commit even when the delete fails", async () => {
  const { deps, saveInboxBatch } = setup([message(1)]);
  saveInboxBatch.mockResolvedValueOnce(ok({ stored: 1, duplicates: 0, pendingSync: 1, settled: 0, promoted: 0 }));
  deps.inbox.deleteInboxEntries.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await drainInbox(deps)).toMatchObject({ success: false, error: { stage: "delete" } });
  expect(deps.wakeSync).toHaveBeenCalledTimes(1);
});

test("a resolution failure after a full batch keeps more so the next batch is not stalled", async () => {
  const full = setup([...Array.from({ length: 99 }, (_, i) => message(i + 1)), mappings(100)]);
  full.deps.resolveIdentities.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await drainInbox(full.deps)).toMatchObject({ success: false, error: { stage: "resolve", more: true } });
  const short = setup([mappings(1)]);
  short.deps.resolveIdentities.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await drainInbox(short.deps)).toMatchObject({ success: false, error: { stage: "resolve", more: false } });
});

test("a failed read or delete reports its stage", async () => {
  const read = setup([message(1)]);
  read.deps.inbox.readInbox.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await drainInbox(read.deps)).toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED", stage: "read" } });
  const del = setup([message(1)]);
  del.deps.inbox.deleteInboxEntries.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await drainInbox(del.deps)).toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED", stage: "delete" } });
  expect(del.deps.wakeSync).not.toHaveBeenCalled();
});

test("drainInbox deletes unreadable and empty entries without storing them", async () => {
  const empty: InboxEntry = { sequence: 2, kind: "message", message: { id: "wa-message:v1:e", accountId: "1@lid", whatsappMessageId: "E", chatId: "2@lid", direction: "incoming", timestamp: 1 } };
  const badId: InboxEntry = { sequence: 4, kind: "message", message: { ...(message(4) as Extract<InboxEntry, { kind: "message" }>).message, id: "nope" } };
  const { deps, saveInboxBatch } = setup([message(1), empty, { sequence: 3, kind: "unreadable" }, badId]);
  const result = await drainInbox(deps);
  expect(result).toMatchObject({ success: true, data: { read: 4, skipped: 3 } });
  expect((saveInboxBatch.mock.calls[0]?.[0] as { messages: unknown[] }).messages).toHaveLength(1);
  expect(deps.inbox.deleteInboxEntries).toHaveBeenCalledWith([1, 2, 3, 4]);
});

test("a message of an unknown account gets an orphan placement and the first account claims the active link", async () => {
  const { deps, saveInboxBatch } = setup([message(1, "1@lid"), message(2, "9@lid")]);
  await drainInbox(deps);
  const placements = saveInboxBatch.mock.calls[0]?.[1] as Map<string, { kind: string; claim?: boolean }>;
  expect(placements.get("1@lid")).toMatchObject({ kind: "linked", claim: true });
  expect(placements.get("9@lid")).toEqual({ kind: "orphan" });
});

test("pending identity resolution looks only at the pairs of the batch and runs after the delete", async () => {
  const { deps, calls } = setup([unresolved(1), unresolved(2), mappings(3)]);
  const result = await drainInbox(deps);
  expect(deps.resolveIdentities).toHaveBeenCalledWith([{ accountId: "1@lid", phoneId: "51999@s.whatsapp.net" }]);
  expect(calls).toEqual(["read", "save", "delete", "resolve"]);
  expect(result).toMatchObject({ success: true, data: { unresolved: 2, resolution: { remaining: 0 } } });
});

test("a failed resolution is reported after the batch was deleted", async () => {
  const { deps, calls } = setup([mappings(1)]);
  deps.resolveIdentities.mockImplementationOnce(async () => { calls.push("resolve"); return err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never; });
  expect(await drainInbox(deps)).toMatchObject({ success: false, error: { stage: "resolve", code: "NATIVE_CALL_FAILED" } });
  expect(calls).toEqual(["read", "save", "delete", "resolve"]);
});

test("drainInbox reports more only when it read a full batch", async () => {
  expect(await drainInbox(setup(Array.from({ length: 99 }, (_, i) => message(i + 1))).deps)).toMatchObject({ data: { more: false } });
  expect(await drainInbox(setup(Array.from({ length: 100 }, (_, i) => message(i + 1))).deps)).toMatchObject({ data: { more: true } });
});

test("an inbox entry without the mark is new", async () => {
  const marked = [{ ...message(2), history: true as const }, { ...unresolved(4), history: true as const }] as InboxEntry[];
  const { deps, saveInboxBatch } = setup([message(1), marked[0]!, unresolved(3), marked[1]!]);
  await drainInbox(deps);
  const batch = saveInboxBatch.mock.calls[0]?.[0] as { messages: { history: boolean }[]; unresolved: { history: boolean }[] };
  expect(batch.messages.map((item) => item.history)).toEqual([false, true]);
  expect(batch.unresolved.map((item) => item.history)).toEqual([false, true]);
});
