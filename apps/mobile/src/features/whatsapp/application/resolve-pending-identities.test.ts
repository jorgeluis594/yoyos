import { err, ok } from "@shared/functional";
import { resolvePendingIdentities, type ResolveIdentitiesDependencies } from "@mobile/features/whatsapp/application/resolve-pending-identities";
import type { ResolvableIdentity } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";

const link = (accountId: string | null, ended = false): WhatsAppLink => ({ id: "l1" as LinkId, companyId: "c1" as CompanyId, linkedByUserId: "u1" as UserId, accountId: accountId as never, phoneNumber: null, numberCheckedAt: new Date(0), startedAt: new Date(0), endedAt: ended ? new Date(1) : null });
const item = (n: number): ResolvableIdentity => ({ key: { accountId: "1@lid", phoneId: "51999@s.whatsapp.net", whatsappMessageId: `P${n}` } as never, draft: `wa-draft:v1:d${n}` as never, chatId: "7@lid" as never, history: false });
const received = (n: number) => ({ id: `wa-message:v1:m${n}`, accountId: "1@lid", whatsappMessageId: `P${n}`, chatId: "7@lid", direction: "incoming" as const, timestamp: 1000, text: `late ${n}` });

function setup(pages: ResolvableIdentity[][], links: WhatsAppLink[] = [link("1@lid")]) {
  const queue = [...pages];
  const saveResolved = jest.fn(async (_resolved: unknown, _dropped: unknown, _placements: unknown, _now: Date) => ok({ stored: 1, duplicates: 0, settled: 0, pendingSync: 1, promoted: 0 }));
  const deps = {
    store: {
      nextResolvable: jest.fn(async (_lookups: unknown, _limit: number) => ok(queue.shift() ?? [])),
      saveResolved, countPendingIdentities: jest.fn(async (_account: unknown) => ok(4)),
    },
    links: { all: async () => ok(links) },
    whatsapp: { completeMessages: jest.fn(async (items: readonly unknown[]) => ok(items.map((_, i) => received(i + 1)))) },
    now: () => new Date(9),
    wakeSync: jest.fn(),
  } satisfies ResolveIdentitiesDependencies;
  return { deps, saveResolved };
}

test("stores the completed messages, deletes their pending rows and wakes sync", async () => {
  const { deps, saveResolved } = setup([[item(1), item(2)]]);
  const result = await resolvePendingIdentities(deps)([{ accountId: "1@lid" as never, phoneId: "51999@s.whatsapp.net" as never }]);
  expect(result).toEqual(ok({ resolved: 2, dropped: 0, remaining: 4 }));
  expect(saveResolved.mock.calls[0]?.[0]).toHaveLength(2);
  expect(deps.wakeSync).toHaveBeenCalledTimes(1);
  expect(deps.store.countPendingIdentities).toHaveBeenCalledWith("1@lid");
});

test("resolvePendingIdentities drops a pending identity whose draft Go rejects", async () => {
  const { deps, saveResolved } = setup([[item(1), item(2)]]);
  deps.whatsapp.completeMessages.mockResolvedValueOnce(ok([received(1), null]) as never);
  expect(await resolvePendingIdentities(deps)(null)).toMatchObject({ success: true, data: { resolved: 1, dropped: 1 } });
  expect(saveResolved.mock.calls[0]?.[1]).toEqual([item(2).key]);
});

test("a completed message that is not a valid message is dropped too", async () => {
  const { deps } = setup([[item(1)]]);
  deps.whatsapp.completeMessages.mockResolvedValueOnce(ok([{ ...received(1), text: "" }]) as never);
  expect(await resolvePendingIdentities(deps)(null)).toMatchObject({ success: true, data: { resolved: 0, dropped: 1 } });
});

test("resolvePendingIdentities leaves pending identities without a mapping untouched", async () => {
  const { deps, saveResolved } = setup([]);
  expect(await resolvePendingIdentities(deps)(null)).toEqual(ok({ resolved: 0, dropped: 0, remaining: 4 }));
  expect(deps.whatsapp.completeMessages).not.toHaveBeenCalled();
  expect(saveResolved).not.toHaveBeenCalled();
  expect(deps.wakeSync).not.toHaveBeenCalled();
});

test("keeps reading pages while a full page comes back", async () => {
  const full = Array.from({ length: 100 }, (_, i) => item(i + 1));
  const { deps, saveResolved } = setup([full, [item(101)]]);
  deps.whatsapp.completeMessages.mockImplementation(async (items: readonly unknown[]) => ok(items.map((_, i) => received(i + 1))) as never);
  const result = await resolvePendingIdentities(deps)(null);
  expect(result).toMatchObject({ success: true, data: { resolved: 101 } });
  expect(saveResolved).toHaveBeenCalledTimes(2);
  expect(deps.wakeSync).toHaveBeenCalledTimes(2); // once per committed page
});

test("remaining is 0 without an active link or while it has no account, and never counts an ended link", async () => {
  for (const links of [[], [link(null)], [link("1@lid", true)]]) {
    const { deps } = setup([], links);
    expect(await resolvePendingIdentities(deps)(null)).toEqual(ok({ resolved: 0, dropped: 0, remaining: 0 }));
    expect(deps.store.countPendingIdentities).not.toHaveBeenCalled();
  }
});

test("errors of Go or the store stop the resolution and keep the pending rows", async () => {
  const goFails = setup([[item(1)]]);
  goFails.deps.whatsapp.completeMessages.mockResolvedValueOnce(err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) as never);
  expect(await resolvePendingIdentities(goFails.deps)(null)).toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED" } });
  expect(goFails.saveResolved).not.toHaveBeenCalled();
  const storeFails = setup([[item(1)]]);
  storeFails.saveResolved.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x" }) as never);
  expect(await resolvePendingIdentities(storeFails.deps)(null)).toMatchObject({ success: false, error: { code: "LOCAL_STORAGE_FAILED" } });
});

test("sync is woken after each committed page, even when a later page fails", async () => {
  const full = Array.from({ length: 100 }, (_, i) => item(i + 1));
  const { deps, saveResolved } = setup([full, [item(101)]]);
  deps.whatsapp.completeMessages.mockImplementation(async (items: readonly unknown[]) => ok(items.map((_, i) => received(i + 1))) as never);
  saveResolved.mockResolvedValueOnce(ok({ stored: 100, duplicates: 0, settled: 0, pendingSync: 100, promoted: 0 }));
  saveResolved.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x" }) as never);
  expect(await resolvePendingIdentities(deps)(null)).toMatchObject({ success: false });
  expect(deps.wakeSync).toHaveBeenCalledTimes(1);
});
