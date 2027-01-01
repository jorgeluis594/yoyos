import { err, ok } from "@shared/functional";
import { createLinkedNumberCheck, type CheckLinkedNumberDeps } from "@mobile/features/whatsapp/application/check-linked-number";
import { createReceptionLifecycle } from "@mobile/features/whatsapp/application/reception-lifecycle";
import { createSqliteLinkStore } from "@mobile/features/whatsapp/infrastructure/sqlite-link-store";
import { createLocalSql } from "@mobile/features/whatsapp/infrastructure/local-sql";
import { migrateWhatsAppDatabase } from "@mobile/features/whatsapp/infrastructure/local-database";
import { openTestDatabase } from "@mobile/features/whatsapp/infrastructure/node-sqlite-database";
import type { CompanyId, LinkId, UserId, WhatsAppAccountId } from "@mobile/features/whatsapp/domain/ids";
import type { InboxEntry } from "@mobile/modules/whatsapp/types";

const account = "1@lid" as WhatsAppAccountId;
const number = "+51987654321";
const identity = { linkId: "link-1" as LinkId, accountId: account, phoneNumber: number };
const session = { companyId: "c1" as CompanyId, userId: "u1" as UserId, generation: 1 };

/** A real link store and reception over a fake phone: the inbox holds what WhatsApp left. */
async function setup(options: Readonly<{ answer?: "free" | "connected_here" | "connected_elsewhere" | "failed"; officialAllowed?: boolean; checked?: boolean }> = {}) {
  const database = openTestDatabase();
  await migrateWhatsAppDatabase(database);
  let ids = 0;
  const links = createSqliteLinkStore(createLocalSql(database), () => `link-${++ids}`);
  const started = await links.start(session.companyId, session.userId, new Date(1));
  if (!started.success) throw new Error("link not started");
  if (options.checked) await links.markNumberChecked(started.data.id, new Date(2));
  const calls: string[] = [];
  let inbox: InboxEntry[] = [{ sequence: 1, kind: "unreadable" }];
  const listeners = new Map<string, (payload: never) => void>();
  const drain = jest.fn(async () => {
    calls.push("drain");
    inbox = [];
    return ok({ read: 1, stored: 1, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more: false, resolution: null });
  });
  let answer = options.answer ?? "free";
  let logoutFails = false;
  const api = { reportLinkedNumber: jest.fn(async () => answer === "failed" ? err({ code: "NETWORK_ERROR" as const, message: "x" }) : ok(answer)) };
  const wakeSync = jest.fn();
  const reception = createReceptionLifecycle({
    whatsapp: {
      addListener: ((name: string, listener: (payload: never) => void) => { listeners.set(name, listener); return { remove: () => { listeners.delete(name); } }; }) as never,
      initialize: async () => ok(undefined), connect: async () => ok(undefined), disconnect: async () => ok(undefined),
      logout: async () => { calls.push("logout"); return logoutFails ? err({ code: "NATIVE_CALL_FAILED" as const, message: "x" }) : ok(undefined); },
    },
    links, session: () => session, drain, resolveIdentities: async () => ok({ resolved: 0, dropped: 0, remaining: 0 }),
    now: () => new Date(3), schedule: () => () => undefined, sync: { wake: jest.fn(), stop: jest.fn() },
    checkNumber: (connected) => { void check.run(connected); },
  });
  const check = createLinkedNumberCheck({
    links, api, session: () => session, officialAllowed: () => options.officialAllowed ?? true,
    logout: reception.logout,
    inbox: {
      readInbox: async () => ok(inbox),
      deleteInboxEntries: async () => { calls.push("empty"); inbox = []; return ok(undefined); },
    } as CheckLinkedNumberDeps["inbox"],
    drain, halted: reception.halted, resumeDraining: reception.requestDrain, wakeSync, now: () => new Date(4),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return {
    links, calls, check, reception, api, wakeSync, drain, settle, inbox: () => inbox, answer: (next: typeof answer) => { answer = next; }, failLogout: () => { logoutFails = true; },
    connect: async () => { listeners.get("connectionChanged")?.({ state: "connected", accountId: account, phoneNumber: number } as never); await settle(); },
  };
}

test("a new link is not drained until its number is checked", async () => {
  const phone = await setup();
  await phone.reception.start();
  await phone.settle();
  expect(phone.drain).not.toHaveBeenCalled();

  await phone.connect();
  expect(phone.api.reportLinkedNumber).toHaveBeenCalledWith(account, number);
  expect(phone.drain).toHaveBeenCalledTimes(1);
  expect(phone.wakeSync).toHaveBeenCalled();
  expect(await phone.links.active()).toMatchObject({ data: { phoneNumber: number, numberCheckedAt: new Date(4) } });
  expect(await phone.links.numberOfAccount(account)).toEqual({ success: true, data: number });
});

test.each(["connected_here", "connected_elsewhere"] as const)("a number %s is unlinked, its inbox emptied and the reason shown", async (answer) => {
  const phone = await setup({ answer });
  await phone.reception.start();
  await phone.connect();
  expect(phone.calls).toEqual(["logout", "empty"]);
  expect(phone.inbox()).toEqual([]);
  expect(phone.drain).not.toHaveBeenCalled();
  expect(await phone.links.active()).toEqual({ success: true, data: null });
  expect(phone.check.rejection()).toBe(answer);
});

test("a failed check stops the link only with the feature on", async () => {
  const withFeature = await setup({ answer: "failed" });
  await withFeature.check.run(identity);
  expect(await withFeature.links.active()).toEqual({ success: true, data: null });
  expect(withFeature.check.rejection()).toBe("not_checked");

  const without = await setup({ answer: "failed", officialAllowed: false });
  await without.check.run(identity);
  expect(await without.links.active()).toMatchObject({ data: { numberCheckedAt: new Date(4) } });
  expect(without.wakeSync).not.toHaveBeenCalled();
});

test("a check without the phone number counts as failed", async () => {
  const phone = await setup();
  await phone.check.run({ ...identity, phoneNumber: null });
  expect(phone.api.reportLinkedNumber).not.toHaveBeenCalled();
  expect(phone.check.rejection()).toBe("not_checked");
});

test("a link checked before the update stays when the check fails", async () => {
  const phone = await setup({ answer: "failed", checked: true });
  await phone.check.run(identity);
  expect(await phone.links.active()).toMatchObject({ data: { numberCheckedAt: new Date(2) } });
  expect(phone.calls).toEqual([]);
  expect(phone.check.rejection()).toBeNull();
});

test("a checked link whose number got connected is read once more and then unlinked", async () => {
  const phone = await setup({ answer: "connected_here", checked: true });
  await phone.check.run(identity);
  expect(phone.calls).toEqual(["logout", "drain"]);
  expect(await phone.links.active()).toEqual({ success: true, data: null });
  expect(phone.check.rejection()).toBe("connected_here");
});

test("a connection queued before unlinking does not check the next link", async () => {
  const phone = await setup();
  let answer: () => void = () => undefined;
  phone.api.reportLinkedNumber.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(ok("free")); }));
  const first = phone.check.run(identity);
  await phone.settle();
  await phone.check.run(identity);
  await phone.links.end(identity.linkId, new Date(5));
  await phone.links.start(session.companyId, session.userId, new Date(6));
  answer();
  await first;
  expect(phone.api.reportLinkedNumber).toHaveBeenCalledTimes(1);
  expect(await phone.links.active()).toMatchObject({ data: { id: "link-2", phoneNumber: null, numberCheckedAt: null } });
});

test("a checked link that got connected reads every batch and stays if one cannot be stored", async () => {
  const phone = await setup({ answer: "connected_here", checked: true });
  const batch = (more: boolean) => ok({ read: 1, stored: 1, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more, resolution: null });
  phone.drain.mockResolvedValueOnce(batch(true))
    .mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED", message: "x", stage: "store" }) as never);
  await phone.check.run(identity);
  expect(phone.drain).toHaveBeenCalledTimes(2);
  expect(await phone.links.active()).toMatchObject({ data: { id: "link-1" } });

  await phone.check.run(identity);
  expect(await phone.links.active()).toEqual({ success: true, data: null });
});

test("a rejected number that cannot be logged out says why and can be reconnected", async () => {
  const phone = await setup({ answer: "connected_here" });
  phone.failLogout();
  await phone.reception.start();
  await phone.connect();
  expect(phone.reception.status()).toMatchObject({ connection: "disconnected", lastError: { code: "NATIVE_CALL_FAILED" } });
  expect(await phone.links.active()).toMatchObject({ data: { id: "link-1" } });

  phone.answer("free");
  expect(await phone.reception.connect()).toMatchObject({ success: true });
  await phone.connect();
  expect(phone.reception.status()).toMatchObject({ connection: "connected", lastError: null });
  expect(await phone.links.active()).toMatchObject({ data: { numberCheckedAt: new Date(4) } });
});
