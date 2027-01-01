import { err, ok } from "@shared/functional";
import { linkAccount, unlinkAccount } from "@mobile/features/whatsapp/application/link-account";
import type { LinkStore, Session } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";

const session: Session = { companyId: "c1" as CompanyId, userId: "u1" as UserId, generation: 1 };
const now = new Date(7);
const link = (id = "l1"): WhatsAppLink => ({ id: id as LinkId, companyId: "c1" as CompanyId, linkedByUserId: "u1" as UserId, accountId: null, phoneNumber: null, numberCheckedAt: now, startedAt: now, endedAt: null });

const drained = (more = false) => ok({ read: 1, stored: 1, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more, resolution: null });
const emptyDrain = async () => drained();

const emptyInboxFake = { readInbox: async () => ok([]), deleteInboxEntries: async () => ok(undefined) };

function setup(options: { active?: WhatsAppLink | null } = {}) {
  const calls: string[] = [];
  const links = {
    active: async () => ok(options.active ?? null),
    start: async (companyId: CompanyId, userId: UserId) => { calls.push(`start:${companyId}:${userId}`); return ok(link("new")); },
    end: async (id: LinkId, at: Date) => { calls.push(`end:${id}:${at.getTime()}`); return ok(undefined); },
  } as unknown as LinkStore;
  return { links, calls };
}

test("starts a link for the session company and user and connects", async () => {
  const { links, calls } = setup();
  const startReception = jest.fn(async () => { calls.push("reception"); return ok({ stop: () => undefined }); });
  const result = await linkAccount({ links, session: () => session, now: () => now, startReception })();
  expect(result).toMatchObject({ success: true, data: { id: "new" } });
  expect(calls).toEqual(["start:c1:u1", "reception"]);
});

test("returns NO_SESSION without a session", async () => {
  const { links, calls } = setup();
  expect(await linkAccount({ links, session: () => null, now: () => now, startReception: jest.fn() })()).toMatchObject({ success: false, error: { code: "NO_SESSION" } });
  expect(calls).toEqual([]);
});

test("returns ALREADY_LINKED when an active link exists", async () => {
  const { links, calls } = setup({ active: link() });
  expect(await linkAccount({ links, session: () => session, now: () => now, startReception: jest.fn() })()).toMatchObject({ success: false, error: { code: "ALREADY_LINKED" } });
  expect(calls).toEqual([]);
});

test("ends the new link when initialize or connect fails so linking can be retried", async () => {
  const { links, calls } = setup();
  const startReception = async () => err({ code: "CONNECTION_FAILED" as const, message: "x" });
  expect(await linkAccount({ links, session: () => session, now: () => now, startReception })()).toMatchObject({ success: false, error: { code: "CONNECTION_FAILED" } });
  expect(calls).toEqual(["start:c1:u1", "end:new:7"]);
});

test("logs out and then ends the active link", async () => {
  const { links, calls } = setup({ active: link() });
  const logout = async () => { calls.push("logout"); return ok(undefined); };
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain: emptyDrain, logout, now: () => now })()).toEqual({ success: true, data: { remoteLogoutConfirmed: true } });
  expect(calls).toEqual(["logout", "end:l1:7"]);
});

test("ends the link and reports REMOTE_LOGOUT_UNCONFIRMED when remote logout is not confirmed", async () => {
  const { links, calls } = setup({ active: link() });
  const logout = async () => err({ code: "REMOTE_LOGOUT_UNCONFIRMED" as const, message: "x" });
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain: emptyDrain, logout, now: () => now })()).toEqual({ success: true, data: { remoteLogoutConfirmed: false } });
  expect(calls).toEqual(["end:l1:7"]);
});

test("keeps the link when logout fails for another reason", async () => {
  const { links, calls } = setup({ active: link() });
  const logout = async () => err({ code: "NATIVE_CALL_FAILED" as const, message: "x" });
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain: emptyDrain, logout, now: () => now })()).toMatchObject({ success: false, error: { code: "NATIVE_CALL_FAILED" } });
  expect(calls).toEqual([]);
});

test("returns NOT_LINKED when there is no active link", async () => {
  const { links } = setup();
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain: emptyDrain, logout: jest.fn(), now: () => now })()).toMatchObject({ success: false, error: { code: "NOT_LINKED" } });
});

test("linking again after unlinking starts reception again", async () => {
  const { links } = setup({ active: link() });
  let running = false;
  const startReception = jest.fn(async () => { running = true; return ok({ stop: () => undefined }); });
  const logout = async () => { running = false; return ok(undefined); };
  await unlinkAccount({ links, inbox: emptyInboxFake, drain: emptyDrain, logout, now: () => now })();
  expect(running).toBe(false);
  (links as { active: unknown }).active = async () => ok(null);
  await linkAccount({ links, session: () => session, now: () => now, startReception })();
  expect(startReception).toHaveBeenCalledTimes(1);
  expect(running).toBe(true);
});

test("unlinking a link whose number was never checked empties the inbox before ending it", async () => {
  const { links, calls } = setup({ active: { ...link(), numberCheckedAt: null } });
  let entries = [{ sequence: 1, kind: "unreadable" as const }, { sequence: 2, kind: "unreadable" as const }];
  const inbox = {
    readInbox: async () => ok(entries),
    deleteInboxEntries: async (sequences: readonly number[]) => { calls.push(`delete:${sequences.join(",")}`); entries = []; return ok(undefined); },
  };
  const logout = async () => { calls.push("logout"); return ok(undefined); };
  await unlinkAccount({ links, inbox, drain: emptyDrain, logout, now: () => now })();
  expect(calls).toEqual(["logout", "delete:1,2", "end:l1:7"]);
});

test("a checked link ends only after its inbox is read completely, also past a failed identity resolution", async () => {
  const { links, calls } = setup({ active: link() });
  const batches = [drained(true), err({ code: "NATIVE_CALL_FAILED" as const, message: "x", stage: "resolve" as const, more: true }), drained()];
  const drain = async () => { calls.push("drain"); return batches.shift()!; };
  await unlinkAccount({ links, inbox: emptyInboxFake, drain, logout: async () => ok(undefined), now: () => now })();
  expect(calls).toEqual(["drain", "drain", "drain", "end:l1:7"]);
});

test("a failed identity resolution on the last batch does not keep the link", async () => {
  const { links, calls } = setup({ active: link() });
  const drain = async () => err({ code: "NATIVE_CALL_FAILED" as const, message: "x", stage: "resolve" as const, more: false });
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain, logout: async () => ok(undefined), now: () => now })()).toMatchObject({ success: true });
  expect(calls).toEqual(["end:l1:7"]);
});

test.each(["read", "store", "delete"] as const)("keeps the link when the inbox cannot be read at stage %s", async (stage) => {
  const { links, calls } = setup({ active: link() });
  const drain = async () => err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x", stage });
  expect(await unlinkAccount({ links, inbox: emptyInboxFake, drain, logout: async () => ok(undefined), now: () => now })()).toMatchObject({ success: false, error: { stage } });
  expect(calls).toEqual([]);
});
