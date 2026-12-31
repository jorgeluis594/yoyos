import { err, ok } from "@shared/functional";
import { createReceptionLifecycle } from "@mobile/features/whatsapp/application/reception-lifecycle";
import type { LinkStore, Session } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { WhatsAppErrorCode } from "@mobile/modules/whatsapp/types";
import type { DrainInboxOutcome } from "@mobile/features/whatsapp/application/drain-inbox";

const session: Session = { companyId: "c1" as CompanyId, userId: "u1" as UserId, generation: 1 };
const link = (companyId: string): WhatsAppLink => ({ id: "l1" as LinkId, companyId: companyId as CompanyId, linkedByUserId: "u1" as UserId, accountId: null, phoneNumber: null, numberCheckedAt: new Date(0), startedAt: new Date(0), endedAt: null });

function setup(options: { active?: WhatsAppLink | null; session?: Session | null; connectFails?: boolean; activeGate?: Promise<void>; emptyInbox?: Parameters<typeof createReceptionLifecycle>[0]["emptyInbox"] } = {}) {
  const calls: string[] = [];
  const listeners: Record<string, ((payload: never) => void)[]> = {};
  let removed = 0;
  const whatsapp = {
    addListener: ((name: string, listener: (payload: never) => void) => {
      calls.push(`listen:${name}`);
      (listeners[name] ??= []).push(listener);
      return { remove: () => { removed += 1; listeners[name] = (listeners[name] ?? []).filter((l) => l !== listener); } };
    }) as never,
    initialize: async () => { calls.push("initialize"); return ok(undefined); },
    connect: async () => { calls.push("connect"); return options.connectFails ? err({ code: "CONNECTION_FAILED" as const, message: "x" }) : ok(undefined); },
    disconnect: async () => { calls.push("disconnect"); return ok(undefined); },
    logout: async () => { calls.push("logout"); return ok(undefined); },
  };
  const activeLink = "active" in options ? options.active ?? null : link("c1");
  const links = { active: async () => { await options.activeGate; return ok(activeLink); } } as unknown as LinkStore;
  const sync = { wake: jest.fn(() => { calls.push("wake"); }), stop: jest.fn(() => { calls.push("stop-sync"); }) };
  const empty: DrainInboxOutcome = { read: 0, stored: 0, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more: false, resolution: null };
  const drain = jest.fn(async (): Promise<Awaited<ReturnType<Parameters<typeof createReceptionLifecycle>[0]["drain"]>>> => { calls.push("drain"); return ok(empty); });
  const resolveIdentities = jest.fn(async (_lookups: unknown) => { calls.push("resolve"); return ok({ resolved: 0, dropped: 0, remaining: 0 }); });
  const timers: (() => void)[] = [];
  const schedule = jest.fn((_ms: number, run: () => void) => { timers.push(run); return () => { timers.splice(timers.indexOf(run), 1); }; });
  const lifecycle = createReceptionLifecycle({
    whatsapp, links, session: () => "session" in options ? options.session ?? null : session, drain, resolveIdentities,
    now: () => new Date(0), schedule, sync, emptyInbox: options.emptyInbox,
  });
  const emit = (name: string, payload: unknown) => (listeners[name] ?? []).forEach((l) => l(payload as never));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { lifecycle, calls, emit, drain, resolveIdentities, schedule, timers, settle, empty, sync, listenerCount: (name: string) => (listeners[name] ?? []).length, removed: () => removed };
}

test("listens to the inbox before initialize and connect", async () => {
  const { lifecycle, calls } = setup();
  expect(await lifecycle.start()).toMatchObject({ success: true });
  expect(calls).toContain("listen:inboxChanged");
  expect(calls.indexOf("listen:inboxChanged")).toBeLessThan(calls.indexOf("initialize"));
  expect(calls.indexOf("initialize")).toBeLessThan(calls.indexOf("connect"));
});

test("does not connect without an active link", async () => {
  const { lifecycle, calls } = setup({ active: null });
  expect(await lifecycle.start()).toMatchObject({ success: false, error: { code: "NO_ACTIVE_LINK" } });
  expect(calls).toEqual([]);
});

test("does not connect when the active link belongs to another company", async () => {
  const { lifecycle, calls } = setup({ active: link("c2") });
  expect(await lifecycle.start()).toMatchObject({ success: false, error: { code: "LINK_OF_OTHER_COMPANY" } });
  expect(calls).toEqual([]);
});

test("does not connect without a Yoyos session", async () => {
  const { lifecycle, calls } = setup({ session: null });
  expect(await lifecycle.start()).toMatchObject({ success: false, error: { code: "NO_SESSION" } });
  expect(calls).toEqual([]);
});

test("registers the listeners only once per runtime across restarts", async () => {
  const { lifecycle, listenerCount } = setup();
  await lifecycle.start();
  await lifecycle.start();
  expect(listenerCount("inboxChanged")).toBe(1);
});

test("removes the listeners when connecting fails so it can be retried", async () => {
  const { lifecycle, listenerCount } = setup({ connectFails: true });
  expect(await lifecycle.start()).toMatchObject({ success: false, error: { code: "CONNECTION_FAILED" } });
  expect(listenerCount("inboxChanged")).toBe(0);
});

test("publishes connectionChanged and error events as status", async () => {
  const { lifecycle, emit } = setup();
  const seen: unknown[] = [];
  lifecycle.subscribe((status) => seen.push(status));
  await lifecycle.start();
  emit("connectionChanged", { state: "connected" });
  emit("error", { code: "CONNECTION_FAILED", message: "boom" });
  expect(lifecycle.status()).toEqual({ connection: "connected", accountId: null, qr: null, notice: null, lastError: { code: "CONNECTION_FAILED", message: "boom" } });
  expect(seen).toHaveLength(2);
});

test("keeps the connection for informational errors", async () => {
  const { lifecycle, emit } = setup();
  await lifecycle.start();
  emit("connectionChanged", { state: "connected" });
  for (const code of ["RECOVERY_BUFFER_FULL", "HISTORY_LIMIT_REACHED"] as WhatsAppErrorCode[]) {
    emit("error", { code, message: "m" });
    expect(lifecycle.status()).toMatchObject({ connection: "connected", notice: code, lastError: null });
  }
});

test("sign-out stops sync, removes the listeners and disconnects without logout or local deletion", async () => {
  const { lifecycle, calls, listenerCount } = setup();
  await lifecycle.start();
  expect(await lifecycle.signedOut()).toEqual({ success: true, data: undefined });
  expect(listenerCount("inboxChanged")).toBe(0);
  expect(calls).toContain("stop-sync");
  expect(calls[calls.length - 1]).toBe("disconnect");
  expect(calls).not.toContain("logout");
});

test("sign-in with the company of the active link starts reception and wakes sync", async () => {
  const { lifecycle, calls, sync } = setup();
  expect(await lifecycle.signedIn()).toMatchObject({ success: true });
  expect(calls).toContain("connect");
  expect(sync.wake).toHaveBeenCalledTimes(1);
});

test("sign-in with another company does not connect", async () => {
  const { lifecycle, calls, sync } = setup({ active: link("c2") });
  expect(await lifecycle.signedIn()).toMatchObject({ success: false, error: { code: "LINK_OF_OTHER_COMPANY" } });
  expect(calls).not.toContain("connect");
  expect(sync.wake).not.toHaveBeenCalled();
});

test("publishes the QR until the connection is established", async () => {
  const { lifecycle, emit } = setup();
  await lifecycle.start();
  emit("qr", { value: "qr-1", expiresAt: 123 });
  expect(lifecycle.status().qr).toEqual({ value: "qr-1", expiresAt: 123 });
  emit("connectionChanged", { state: "connected" });
  expect(lifecycle.status()).toMatchObject({ connection: "connected", qr: null });
});

test("concurrent starts share one attempt and register listeners once", async () => {
  const { lifecycle, calls, listenerCount } = setup();
  const [first, second] = await Promise.all([lifecycle.start(), lifecycle.start()]);
  expect(first).toMatchObject({ success: true });
  expect(second).toMatchObject({ success: true });
  for (const name of ["inboxChanged", "qr", "connectionChanged", "error"]) expect(listenerCount(name)).toBe(1);
  expect(calls.filter((call) => call === "initialize")).toHaveLength(1);
  expect(calls.filter((call) => call === "connect")).toHaveLength(1);
});

test("sign-out while start waits for the active link cancels it", async () => {
  let open = () => undefined as void;
  const activeGate = new Promise<void>((resolve) => { open = resolve; });
  const { lifecycle, calls, listenerCount } = setup({ activeGate });
  const starting = lifecycle.start();
  await lifecycle.signedOut();
  open();
  expect(await starting).toMatchObject({ success: false, error: { code: "CANCELLED" } });
  expect(listenerCount("inboxChanged")).toBe(0);
  expect(calls).not.toContain("connect");
  expect(calls).not.toContain("initialize");
});

test("logout after start stops reception, initializes and logs out", async () => {
  const { lifecycle, calls, listenerCount, sync } = setup();
  await lifecycle.start();
  calls.length = 0;
  expect(await lifecycle.logout()).toEqual({ success: true, data: undefined });
  expect(listenerCount("inboxChanged")).toBe(0);
  expect(calls).toEqual(["initialize", "logout"]);
  expect(sync.stop).not.toHaveBeenCalled();
});

test("logout without a previous start initializes before logging out", async () => {
  const { lifecycle, calls } = setup({ active: link("c2") });
  expect(await lifecycle.start()).toMatchObject({ success: false, error: { code: "LINK_OF_OTHER_COMPANY" } });
  expect(await lifecycle.logout()).toEqual({ success: true, data: undefined });
  expect(calls).toEqual(["initialize", "logout"]);
});

test("start after logout initializes and connects again", async () => {
  const { lifecycle, calls } = setup();
  await lifecycle.start();
  await lifecycle.logout();
  calls.length = 0;
  expect(await lifecycle.start()).toMatchObject({ success: true });
  expect(calls.filter((call) => call === "initialize" || call === "connect")).toEqual(["initialize", "connect"]);
});

test("clears the last error when the connection is established again", async () => {
  const { lifecycle, emit } = setup();
  await lifecycle.start();
  emit("error", { code: "CONNECTION_FAILED", message: "boom" });
  expect(lifecycle.status().lastError).not.toBeNull();
  emit("connectionChanged", { state: "connected" });
  expect(lifecycle.status().lastError).toBeNull();
});

test("a start right after stop runs its own attempt while the cancelled one gives up", async () => {
  let open = () => undefined as void;
  const activeGate = new Promise<void>((resolve) => { open = resolve; });
  const { lifecycle, calls, listenerCount } = setup({ activeGate });
  const first = lifecycle.start();
  lifecycle.stop();
  const second = lifecycle.start();
  open();
  expect(await first).toMatchObject({ success: false, error: { code: "CANCELLED" } });
  expect(await second).toMatchObject({ success: true });
  expect(calls.filter((call) => call === "initialize" || call === "connect")).toEqual(["initialize", "connect"]);
  for (const name of ["inboxChanged", "qr", "connectionChanged", "error"]) expect(listenerCount(name)).toBe(1);
});

const sevenEntries = (overrides: Partial<DrainInboxOutcome> = {}): DrainInboxOutcome => ({ read: 7, stored: 7, duplicates: 0, unresolved: 0, skipped: 0, settled: 0, more: false, resolution: null, ...overrides });

test("the lifecycle drains on start and on inboxChanged, one drain at a time", async () => {
  const { lifecycle, calls, emit, drain, settle } = setup();
  await lifecycle.start();
  await settle();
  expect(calls.indexOf("resolve")).toBeLessThan(calls.indexOf("drain"));
  expect(drain).toHaveBeenCalledTimes(1);
  expect(calls.filter((call) => call === "resolve")).toHaveLength(1);
  emit("inboxChanged", {});
  await settle();
  expect(drain).toHaveBeenCalledTimes(2);

  let finish: () => void = () => undefined;
  drain.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(ok(sevenEntries())); }));
  emit("inboxChanged", {});
  emit("inboxChanged", {});
  await settle();
  expect(drain).toHaveBeenCalledTimes(3);
  finish();
});

test("the lifecycle runs another drain when inboxChanged arrives during a drain", async () => {
  const { lifecycle, emit, drain, timers, schedule, settle } = setup();
  await lifecycle.start();
  await settle();
  drain.mockClear();
  let finish: () => void = () => undefined;
  drain.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(ok(sevenEntries())); }));
  emit("inboxChanged", {});
  emit("inboxChanged", {});
  await settle();
  expect(drain).toHaveBeenCalledTimes(1);
  finish();
  await settle();
  expect(schedule).toHaveBeenLastCalledWith(0, expect.any(Function));
  expect(drain).toHaveBeenCalledTimes(1); // the next run waits for the scheduler: the JavaScript thread yields
  timers.splice(0).forEach((run) => run());
  await settle();
  expect(drain).toHaveBeenCalledTimes(2);
});

test("a full batch schedules the next drain and stop cancels it", async () => {
  const { lifecycle, drain, timers, settle } = setup();
  drain.mockResolvedValueOnce(ok(sevenEntries({ read: 100, more: true })));
  await lifecycle.start();
  await settle();
  expect(timers).toHaveLength(1);
  lifecycle.stop();
  expect(timers).toHaveLength(0);
});

test("a failed drain is published as the last error with its stage and retried by the next inboxChanged", async () => {
  const { lifecycle, drain, emit, settle } = setup();
  drain.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED" as const, message: "Local storage failed", stage: "store" as const }));
  await lifecycle.start();
  await settle();
  expect(lifecycle.status().lastError).toEqual({ code: "LOCAL_STORAGE_FAILED", message: "Local storage failed" });
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().lastError).toBeNull();
});

const resolution = (remaining: number) => ok(sevenEntries({ unresolved: 1, resolution: { resolved: 0, dropped: 0, remaining } }));

test("the lifecycle shows IDENTITY_UNAVAILABLE while pending identities of the active link's account remain and clears it when they are resolved", async () => {
  const { lifecycle, drain, emit, settle } = setup();
  await lifecycle.start();
  await settle();
  drain.mockResolvedValueOnce(resolution(2));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBe("IDENTITY_UNAVAILABLE");
  drain.mockResolvedValueOnce(resolution(1));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBe("IDENTITY_UNAVAILABLE");
  drain.mockResolvedValueOnce(resolution(0));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBeNull();
});

test("no remaining pending identities for the active link never shows IDENTITY_UNAVAILABLE", async () => {
  // `remaining` is counted per account of the active link by resolvePendingIdentities: another account, no active link
  // and a link without account all report 0.
  const { lifecycle, drain, emit, settle } = setup();
  await lifecycle.start();
  await settle();
  drain.mockResolvedValueOnce(resolution(0));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBeNull();
});

test("starting recounts at start: the notice of an unlinked account does not survive", async () => {
  const { lifecycle, drain, emit, resolveIdentities, settle } = setup();
  await lifecycle.start();
  await settle();
  drain.mockResolvedValueOnce(resolution(1));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBe("IDENTITY_UNAVAILABLE");
  lifecycle.stop(); // unlinkAccount -> logout -> stop() publishes notice: null
  expect(lifecycle.status().notice).toBeNull();
  await lifecycle.start(); // linkAccount -> start(): resolves once and recounts for the new active link
  await settle();
  expect(resolveIdentities).toHaveBeenLastCalledWith(null);
  expect(lifecycle.status().notice).toBeNull();
});

test("the startup resolution publishes the notice when pending identities remain", async () => {
  const { lifecycle, resolveIdentities, settle } = setup();
  resolveIdentities.mockResolvedValueOnce(ok({ resolved: 1, dropped: 0, remaining: 3 }));
  await lifecycle.start();
  await settle();
  expect(lifecycle.status().notice).toBe("IDENTITY_UNAVAILABLE");
});

test("a library notice is kept and not replaced by the identity notice", async () => {
  const { lifecycle, drain, emit, settle } = setup();
  await lifecycle.start();
  await settle();
  emit("error", { code: "RECOVERY_BUFFER_FULL", message: "m" });
  drain.mockResolvedValueOnce(resolution(0));
  emit("inboxChanged", {});
  await settle();
  expect(lifecycle.status().notice).toBe("RECOVERY_BUFFER_FULL");
});

test("a native IDENTITY_UNAVAILABLE error is not a notice: the notice is derived from pending identities", async () => {
  const { lifecycle, emit } = setup();
  await lifecycle.start();
  emit("error", { code: "IDENTITY_UNAVAILABLE", message: "m" });
  expect(lifecycle.status().notice).toBeNull();
});

test("a resolve-stage failure after a full batch still schedules the next drain", async () => {
  const { lifecycle, drain, timers, settle } = setup();
  drain.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x", stage: "resolve" as const, more: true }) as never);
  await lifecycle.start();
  await settle();
  expect(lifecycle.status().lastError).toMatchObject({ code: "LOCAL_STORAGE_FAILED" });
  expect(timers).toHaveLength(1);
});

test("a store-stage failure does not schedule another drain", async () => {
  const { lifecycle, drain, timers, settle } = setup();
  drain.mockResolvedValueOnce(err({ code: "LOCAL_STORAGE_FAILED" as const, message: "x", stage: "store" as const }) as never);
  await lifecycle.start();
  await settle();
  expect(timers).toHaveLength(0);
});

const unchecked: WhatsAppLink = { ...link("c1"), numberCheckedAt: null };
const qr = (value: string) => ({ value, expiresAt: 100 });
const failedEmptying = err({ code: "NATIVE_CALL_FAILED" as const, message: "x" });

test("the QR of an unchecked link waits for the inbox to be emptied", async () => {
  let emptied: () => void = () => undefined;
  const emptyInbox = jest.fn(() => new Promise<ReturnType<typeof ok<undefined>>>((resolve) => { emptied = () => resolve(ok(undefined)); }));
  const { lifecycle, emit, settle } = setup({ active: unchecked, emptyInbox });
  await lifecycle.start();
  emit("qr", qr("first"));
  emit("qr", qr("latest"));
  await settle();
  expect(lifecycle.status().qr).toBeNull();
  emptied();
  await settle();
  expect(lifecycle.status().qr).toEqual(qr("latest"));
  emit("qr", qr("next"));
  expect(lifecycle.status().qr).toEqual(qr("next"));
  expect(emptyInbox).toHaveBeenCalledTimes(1);
});

test("a failed emptying keeps the QR hidden and the next QR tries again", async () => {
  const emptyInbox = jest.fn(async () => ok(undefined)).mockResolvedValueOnce(failedEmptying as never);
  const { lifecycle, emit, settle } = setup({ active: unchecked, emptyInbox });
  await lifecycle.start();
  emit("qr", qr("first"));
  await settle();
  expect(lifecycle.status()).toMatchObject({ qr: null, lastError: { code: "NATIVE_CALL_FAILED" } });
  emit("qr", qr("second"));
  await settle();
  expect(lifecycle.status().qr).toEqual(qr("second"));
});

test("stopping while the inbox is emptied publishes no QR", async () => {
  const { lifecycle, emit, settle } = setup({ active: unchecked, emptyInbox: async () => ok(undefined) });
  await lifecycle.start();
  emit("qr", qr("first"));
  lifecycle.stop();
  await settle();
  expect(lifecycle.status().qr).toBeNull();
});

test("a checked link shows its QR at once and never empties the inbox", async () => {
  const emptyInbox = jest.fn(async () => ok(undefined));
  const { lifecycle, emit } = setup({ emptyInbox });
  await lifecycle.start();
  emit("qr", qr("first"));
  expect(lifecycle.status().qr).toEqual(qr("first"));
  expect(emptyInbox).not.toHaveBeenCalled();
});
