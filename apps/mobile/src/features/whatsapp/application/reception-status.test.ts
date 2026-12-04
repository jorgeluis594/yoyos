import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { createReceptionLifecycle, type ReceptionStatus } from "@mobile/features/whatsapp/application/reception-lifecycle";
import type { LinkStore, Session } from "@mobile/features/whatsapp/application/ports";
import type { CompanyId, LinkId, UserId } from "@mobile/features/whatsapp/domain/ids";
import type { WhatsAppLink } from "@mobile/features/whatsapp/domain/link";
import type { WhatsAppEvents } from "@mobile/modules/whatsapp/types";

const session: Session = { companyId: "c1" as CompanyId, userId: "u1" as UserId, generation: 1 };
const link: WhatsAppLink = { id: "l1" as LinkId, companyId: "c1" as CompanyId, linkedByUserId: "u1" as UserId, accountId: null, startedAt: new Date(0), endedAt: null };
const gate = () => { let open: () => void = () => {}; const promise = new Promise<void>((resolve) => { open = resolve; }); return { promise, open }; };
const flush = () => new Promise((resolve) => setImmediate(resolve));

type Options = {
  session?: Session | null;
  active?: Result<WhatsAppLink | null, { code: "STORAGE_ERROR"; message: string }>;
  initialize?: () => Promise<Result<void, { code: "NOT_INITIALIZED"; message: string }>>;
  connect?: () => Promise<Result<void, { code: "CONNECTION_FAILED"; message: string }>>;
  receive?: () => Promise<Result<{ status: "stored" }, { code: "STORAGE_ERROR"; message: string }>>;
};

function setup(options: Options = {}) {
  const listeners: Record<string, ((payload: never) => void)[]> = {};
  let removed = 0;
  const connect = jest.fn(options.connect ?? (async () => ok(undefined)));
  const whatsapp = {
    addListener: ((name: string, listener: (payload: never) => void) => {
      (listeners[name] ??= []).push(listener);
      return { remove: () => { removed += 1; listeners[name] = (listeners[name] ?? []).filter((l) => l !== listener); } };
    }) as never,
    initialize: jest.fn(options.initialize ?? (async () => ok(undefined))),
    connect,
    disconnect: jest.fn(async () => ok(undefined)),
    logout: jest.fn(async () => ok(undefined)),
  };
  const links = { active: async () => options.active ?? ok(link) } as unknown as LinkStore;
  const sync = { wake: jest.fn(), stop: jest.fn() };
  const debug = jest.fn();
  const receive = jest.fn(options.receive ?? (async () => ok({ status: "stored" as const })));
  const lifecycle = createReceptionLifecycle({ whatsapp, links, session: () => "session" in options ? options.session ?? null : session, receive: receive as never, sync, debug });
  const emit = (name: string, payload: unknown) => (listeners[name] ?? []).forEach((l) => l(payload as never));
  const count = () => Object.values(listeners).reduce((sum, list) => sum + list.length, 0);
  return { lifecycle, whatsapp, emit, debug, receive, count, removed: () => removed };
}

const message = (overrides: Record<string, unknown> = {}) => ({ message: { direction: "inbound", ...overrides } }) as unknown as WhatsAppEvents["messageReceived"];

describe("start errors", () => {
  test("each reason for not starting is reported with its code and message", async () => {
    expect(await setup({ session: null }).lifecycle.start()).toEqual(err({ code: "NO_SESSION", message: "No Yoyos session" }));
    expect(await setup({ active: ok(null) }).lifecycle.start()).toEqual(err({ code: "NO_ACTIVE_LINK", message: "No active WhatsApp link" }));
    expect(await setup({ active: ok({ ...link, companyId: "c2" as CompanyId }) }).lifecycle.start()).toEqual(err({ code: "LINK_OF_OTHER_COMPANY", message: "WhatsApp is linked to another company" }));
    const storage = { code: "STORAGE_ERROR" as const, message: "db" };
    const { lifecycle, whatsapp } = setup({ active: err(storage) });
    expect(await lifecycle.start()).toEqual(err(storage));
    expect(whatsapp.initialize).not.toHaveBeenCalled();
  });

  test("an initialization failure is returned, removes the consumer and lets the next start retry", async () => {
    const failure = { code: "NOT_INITIALIZED" as const, message: "native" };
    let fail = true;
    const { lifecycle, whatsapp, count, debug } = setup({ initialize: async () => (fail ? err(failure) : ok(undefined)) });
    expect(await lifecycle.start()).toEqual(err(failure));
    expect(whatsapp.connect).not.toHaveBeenCalled();
    expect(count()).toBe(0);
    expect(debug).toHaveBeenCalledWith("initialize", { ok: false, errorCode: "NOT_INITIALIZED" });
    fail = false;
    expect(await lifecycle.start()).toMatchObject({ success: true });
    expect(count()).toBe(4);
  });

  test("a connection failure is returned with its code in diagnostics and removes the consumer", async () => {
    const failure = { code: "CONNECTION_FAILED" as const, message: "offline" };
    const { lifecycle, count, debug } = setup({ connect: async () => err(failure) });
    expect(await lifecycle.start()).toEqual(err(failure));
    expect(count()).toBe(0);
    expect(debug).toHaveBeenCalledWith("connect", { ok: false, errorCode: "CONNECTION_FAILED" });
  });

  test("stopping while initialization is pending cancels the start and leaves no consumer", async () => {
    const pending = gate();
    const { lifecycle, whatsapp, count } = setup({ initialize: async () => { await pending.promise; return ok(undefined); } });
    const starting = lifecycle.start();
    await flush();
    lifecycle.stop();
    pending.open();
    expect(await starting).toEqual(err({ code: "CANCELLED", message: "Reception was stopped while starting" }));
    expect(whatsapp.connect).not.toHaveBeenCalled();
    expect(count()).toBe(0);
  });

  test("stopping while the connection is pending cancels the start", async () => {
    const pending = gate();
    const { lifecycle, count } = setup({ connect: async () => { await pending.promise; return ok(undefined); } });
    const starting = lifecycle.start();
    await flush();
    lifecycle.stop();
    pending.open();
    expect(await starting).toMatchObject({ success: false, error: { code: "CANCELLED" } });
    expect(count()).toBe(0);
  });

  test("a cancelled attempt does not remove the consumer registered by the start that replaced it", async () => {
    const pending = gate();
    let first = true;
    const { lifecycle, count } = setup({ initialize: async () => { if (first) { first = false; await pending.promise; } return ok(undefined); } });
    const cancelled = lifecycle.start();
    await flush();
    lifecycle.stop();
    const replacement = lifecycle.start();
    await flush();
    pending.open();
    expect((await cancelled).success).toBe(false);
    expect((await replacement).success).toBe(true);
    expect(count()).toBe(4);
  });
});

describe("start lifecycle", () => {
  test("a second start while running returns the same stoppable handle without reconnecting", async () => {
    const { lifecycle, whatsapp, count } = setup();
    await lifecycle.start();
    const again = await lifecycle.start();
    expect(whatsapp.connect).toHaveBeenCalledTimes(1);
    if (!again.success) throw new Error("expected success");
    again.data.stop();
    expect(count()).toBe(0);
  });

  test("the handle returned by start stops reception", async () => {
    const { lifecycle, count } = setup();
    const started = await lifecycle.start();
    if (!started.success) throw new Error("expected success");
    started.data.stop();
    expect(count()).toBe(0);
    expect(lifecycle.status().connection).toBe("disconnected");
  });

  test("a failed attempt is forgotten so the next start begins a new one", async () => {
    let calls = 0;
    const { lifecycle, whatsapp } = setup({ connect: async () => { calls += 1; return calls === 1 ? err({ code: "CONNECTION_FAILED" as const, message: "x" }) : ok(undefined); } });
    expect((await lifecycle.start()).success).toBe(false);
    expect((await lifecycle.start()).success).toBe(true);
    expect(whatsapp.connect).toHaveBeenCalledTimes(2);
  });

  test("a successful start clears the previous error", async () => {
    const { lifecycle, emit } = setup();
    emit("error", {});
    await lifecycle.start();
    emit("error", { code: "AUTH_FAILED", message: "bad" });
    expect(lifecycle.status().lastError).toEqual({ code: "AUTH_FAILED", message: "bad" });
    lifecycle.stop();
    expect(lifecycle.status().lastError).toBeNull();
  });

  test("the library error raised during connecting is cleared once connecting succeeds", async () => {
    const pending = gate();
    const handle = setup({ connect: async () => { await pending.promise; return ok(undefined); } });
    const starting = handle.lifecycle.start();
    await flush();
    handle.emit("error", { code: "AUTH_FAILED", message: "bad" });
    expect(handle.lifecycle.status().lastError).not.toBeNull();
    pending.open();
    await starting;
    expect(handle.lifecycle.status().lastError).toBeNull();
  });

  test("connect asks the library for a new connection attempt", async () => {
    const { lifecycle, whatsapp } = setup();
    expect(await lifecycle.connect()).toEqual(ok(undefined));
    expect(whatsapp.connect).toHaveBeenCalledTimes(1);
  });
});

describe("status", () => {
  test("starts disconnected with no QR, notice or error, and stop returns to that state", async () => {
    const empty: ReceptionStatus = { connection: "disconnected", qr: null, notice: null, lastError: null };
    const { lifecycle, emit } = setup();
    expect(lifecycle.status()).toEqual(empty);
    await lifecycle.start();
    emit("qr", { value: "qr", expiresAt: 5 });
    emit("connectionChanged", { state: "connecting" });
    emit("error", { code: "RECOVERY_BUFFER_FULL", message: "full" });
    lifecycle.stop();
    expect(lifecycle.status()).toEqual(empty);
  });

  test("a connected state clears the QR and error, other states keep them", async () => {
    const { lifecycle, emit } = setup();
    await lifecycle.start();
    emit("qr", { value: "qr", expiresAt: 5 });
    emit("error", { code: "AUTH_FAILED", message: "bad" });
    emit("connectionChanged", { state: "connecting" });
    expect(lifecycle.status()).toMatchObject({ connection: "connecting", qr: { value: "qr", expiresAt: 5 }, lastError: { code: "AUTH_FAILED", message: "bad" } });
    emit("connectionChanged", { state: "connected" });
    expect(lifecycle.status()).toMatchObject({ connection: "connected", qr: null, lastError: null });
  });

  test("subscribers are notified of each change until they unsubscribe", async () => {
    const { lifecycle, emit } = setup();
    await lifecycle.start();
    const seen: string[] = [];
    const unsubscribe = lifecycle.subscribe((status) => seen.push(status.connection));
    emit("connectionChanged", { state: "connecting" });
    unsubscribe();
    emit("connectionChanged", { state: "connected" });
    expect(seen).toEqual(["connecting"]);
  });

  test("a message that fails to store is the last error and a later success clears it, without publishing when there was none", async () => {
    const failure = { code: "STORAGE_ERROR" as const, message: "db" };
    let result: Result<{ status: "stored" }, typeof failure> = err(failure);
    const { lifecycle, emit } = setup({ receive: async () => result });
    await lifecycle.start();
    const seen: unknown[] = [];
    emit("messageReceived", message());
    await flush();
    expect(lifecycle.status().lastError).toEqual(failure);
    result = ok({ status: "stored" });
    lifecycle.subscribe((status) => seen.push(status.lastError));
    emit("messageReceived", message());
    await flush();
    emit("messageReceived", message());
    await flush();
    expect(seen).toEqual([null]);
  });
});

describe("diagnostics", () => {
  test("events are reported by name with codes and shape only, never content", async () => {
    const failure = { code: "STORAGE_ERROR" as const, message: "db" };
    let result: Result<{ status: "stored" }, typeof failure> = ok({ status: "stored" });
    const { lifecycle, emit, debug } = setup({ receive: async () => result });
    await lifecycle.start();
    emit("messageReceived", message({ text: "secret", timestamp: 1 }));
    await flush();
    result = err(failure);
    emit("messageReceived", message({ direction: "outbound", image: {} }));
    await flush();
    emit("qr", { value: "qr", expiresAt: 9 });
    emit("connectionChanged", { state: "connecting" });
    emit("error", { code: "AUTH_FAILED", message: "bad" });
    expect(debug.mock.calls).toEqual(expect.arrayContaining([
      ["message_received", { direction: "inbound", hasText: true, hasImage: false, hasTimestamp: true }],
      ["message_processed", { status: "stored" }],
      ["message_received", { direction: "outbound", hasText: false, hasImage: true, hasTimestamp: false }],
      ["message_processed", { errorCode: "STORAGE_ERROR" }],
      ["qr", { expiresAt: 9 }],
      ["connection_changed", { state: "connecting" }],
      ["library_error", { code: "AUTH_FAILED" }],
      ["initialize", { ok: true, errorCode: null }],
      ["connect", { ok: true, errorCode: null }],
    ]));
    expect(JSON.stringify(debug.mock.calls)).not.toContain("secret");
  });
});

describe("sign-out and logout", () => {
  test("logout stops reception, and an initialization failure is returned without logging out", async () => {
    const failure = { code: "NOT_INITIALIZED" as const, message: "native" };
    const { lifecycle, whatsapp } = setup({ initialize: async () => err(failure) });
    expect(await lifecycle.logout()).toEqual(err(failure));
    expect(whatsapp.logout).not.toHaveBeenCalled();
  });

  test("signing in with a failed start does not wake sync", async () => {
    const { lifecycle, whatsapp } = setup({ session: null });
    expect(await lifecycle.signedIn()).toMatchObject({ success: false });
    expect(whatsapp.connect).not.toHaveBeenCalled();
  });
});
