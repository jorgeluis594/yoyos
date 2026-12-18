import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import {
  defaultCadence, lockFor, startReceipt, type IssuedReceipt, type QueuedReceipt, type Receipt, type ReceiptDocument, type ReceiptId, type ReceiptNumber, type Series, type UnconfirmedReceipt,
} from "@core/src/features/invoicing/domain/receipt";
import type { SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { sendQueuedReceipt, type SendQueuedReceiptDeps } from "@core/src/features/invoicing/application/send-queued-receipt";
import { issuedOutcome, money } from "@core/src/features/invoicing/application/receipt-test-support";

const t0 = new Date("2026-12-01T15:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const newQueued = (overrides: Partial<QueuedReceipt> = {}): QueuedReceipt => ({
  ...(startReceipt({ id: "00000000-0000-4000-8000-000000000001" as ReceiptId, companyId: "company-1" as never, orderId: "order-1" as OrderId, receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, totals }, t0).receipt as QueuedReceipt),
  ...overrides,
});

type Setup = Readonly<{ receipt?: QueuedReceipt; now?: Date; outcome?: SendOutcome; markFails?: boolean; stored?: "queued" | "unconfirmed"; orderHeld?: boolean; saveFails?: boolean; xml?: "ok" | "fail" }>;

function createWorld(setup: Setup = {}) {
  const receipt = setup.receipt ?? newQueued();
  const clock = { now: setup.now ?? new Date(t0.getTime() + 20_000) };
  const state = { receipt: (setup.stored === "unconfirmed" ? { ...receipt, status: "unconfirmed", unconfirmedAt: t0 } : receipt) as Receipt, lock: { receiptId: receipt.id, status: "in_doubt" } as ReceiptLock | null,
    claimed: true, nextCheckAt: receipt.nextCheckAt as Date | null };
  const calls: string[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  const script = { outcome: setup.outcome ?? issuedOutcome, sendHook: null as null | (() => void) };
  const record = (level: string) => (fields: Readonly<Record<string, unknown>>) => { logs.push({ level, event: fields.event, fields: { ...fields } }); };
  const deps: SendQueuedReceiptDeps = {
    findReceipt: async () => ok({ receipt: state.receipt, document: { receiptKind: "consumer" } as unknown as ReceiptDocument }),
    markSending: async (sending) => {
      calls.push("mark");
      if (setup.markFails) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" } as PersistenceUnavailable);
      if (state.receipt.status !== "queued") return ok(false);
      state.receipt = sending;
      return ok(true);
    },
    sendReceipt: async () => { calls.push(`send:${state.receipt.status}`); script.sendHook?.(); return script.outcome; },
    transaction: async <T,>(_companyId: string, work: () => Promise<Result<T, PersistenceUnavailable>>) => { calls.push("tx"); return work(); },
    lockOrderReceiptLock: async () => {
      calls.push("lockOrder");
      return setup.orderHeld ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "lock timeout" } as PersistenceUnavailable) : ok(state.lock);
    },
    setReceiptLock: async (_orderId, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.lock = lock; return ok(null); },
    saveCheckResult: async ({ receipt: next, expected, sentAt }, options) => {
      calls.push(`save:${next.status}`);
      if (setup.saveFails) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" } as PersistenceUnavailable);
      if (!expected.includes(state.receipt.status) || (sentAt !== undefined && state.receipt.lastSentAt?.getTime() !== sentAt?.getTime())) return ok(false);
      state.receipt = next; state.claimed = options?.keepClaim === true; state.nextCheckAt = next.nextCheckAt; return ok(true);
    },
    deferCheck: async (_id, next) => { calls.push("defer"); state.claimed = false; state.nextCheckAt = next; return ok(null); },
    releaseClaim: async () => { calls.push("release"); state.claimed = false; return ok(null); },
    storeReceiptXml: async (issued) => {
      calls.push("xml");
      if (setup.xml === "fail") return err({ code: "XML_FETCH_FAILED" as const, message: "down" });
      const stored: IssuedReceipt = { ...issued, xmlStoredAt: clock.now, amountsCheck: "matches", nextCheckAt: null };
      state.receipt = stored; return ok(stored);
    },
    signalAfter: () => new AbortController().signal,
    limits: { sendTimeoutMs: 22_000, xmlFetchTimeoutMs: 5_000, lockedDeferMs: minute, overdueAfterMs: 24 * hour },
    cadence: defaultCadence,
    log: { info: record("info"), warn: record("warn"), error: record("error") },
    clock: () => clock.now,
  };
  return { state, calls, logs, script, deps, clock, receipt };
}
type World = ReturnType<typeof createWorld>;
const run = (world: World, trigger: "created" | "scheduled" = "created") => sendQueuedReceipt({ companyId: "company-1", receipt: world.receipt, trigger }, new AbortController().signal, world.deps);
const events = (world: World) => world.logs.map((entry) => entry.event);
const identity = { receiptId: "00000000-0000-4000-8000-000000000001", series: "B001", number: 124 };

describe("sendQueuedReceipt", () => {
  test("marks the document unconfirmed with its send time before calling the provider", async () => {
    const world = createWorld();
    world.script.sendHook = () => expect(world.state.receipt).toMatchObject({ status: "unconfirmed", lastSentAt: world.clock.now });
    await run(world);
    expect(world.calls.slice(0, 2)).toEqual(["mark", "send:unconfirmed"]);
  });
  test("sets the order lock to issued and stores the XML after a success", async () => {
    const world = createWorld();
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", receipt: { status: "issued", xmlStoredAt: world.clock.now } } });
    expect(world.state.lock).toEqual({ receiptId: world.receipt.id, status: "issued" });
    expect(world.calls).toEqual(["mark", "send:unconfirmed", "tx", "lockOrder", "save:issued", "setLock:issued", "xml", "release"]);
    expect(world.state.claimed).toBe(false);
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "electronic_receipt_issued", fields: expect.objectContaining({ ...identity, trigger: "created", result: "issued" }) }));
  });
  test("releases the order lock on a rejection", async () => {
    const world = createWorld({ outcome: { outcome: "rejected", reason: "provider_rejected", providerMessage: "RUC inválido", provider: null, providerStatusCode: 422 } });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", receipt: { status: "rejected", reason: "provider_rejected" } } });
    expect(world.state.lock).toBeNull();
    expect(world.calls).not.toContain("xml");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_rejected", fields: expect.objectContaining({ stage: "send", reason: "provider_rejected", providerStatusCode: 422 }) }));
  });
  test("number already used on the first send rejects it, and on a resend leaves it unconfirmed", async () => {
    const duplicate: SendOutcome = { outcome: "rejected", reason: "duplicate_number", providerMessage: "ya existe", provider: null, providerStatusCode: 200 };
    const first = createWorld({ outcome: duplicate });
    await run(first);
    expect(first.state.receipt).toMatchObject({ status: "rejected", reason: "duplicate_number" });
    const resend = createWorld({ outcome: duplicate, receipt: newQueued({ lastSentAt: t0 }) });
    await run(resend);
    expect(resend.state.receipt).toMatchObject({ status: "unconfirmed", lastSentAt: resend.clock.now });
    expect(resend.state.lock).toEqual({ receiptId: resend.receipt.id, status: "in_doubt" });
    expect(resend.calls).not.toContain("lockOrder");
    expect(resend.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_unconfirmed", fields: expect.objectContaining({ stage: "duplicate_on_resend", result: "unconfirmed" }) }));
  });
  test("puts the document back to queued with its previous send time when the provider certainly did not receive it", async () => {
    const world = createWorld({ outcome: { outcome: "not_reached", stage: "connection" }, receipt: newQueued({ lastSentAt: t0 }) });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "queued", lastSentAt: t0, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) } } });
    expect(world.state.claimed).toBe(false);
    expect(world.calls).not.toContain("lockOrder");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_not_sent", fields: expect.objectContaining({ stage: "connection", result: "queued" }) }));
  });
  test("token refused keeps the document queued and a later send issues it once the credentials work", async () => {
    const world = createWorld({ outcome: { outcome: "token_refused", probe: "status_code" } });
    await run(world);
    expect(world.state.receipt).toMatchObject({ status: "queued", lastSentAt: null });
    expect(world.logs).toContainEqual(expect.objectContaining({ event: "electronic_receipt_not_sent", fields: expect.objectContaining({ stage: "token_refused" }) }));
    world.script.outcome = issuedOutcome;
    world.clock.now = new Date(world.clock.now.getTime() + 5 * minute);
    await sendQueuedReceipt({ companyId: "company-1", receipt: world.state.receipt as QueuedReceipt, trigger: "scheduled" }, new AbortController().signal, world.deps);
    expect(world.state.receipt).toMatchObject({ status: "issued", series: "B001", number: 124 });
  });
  test("a send without verdict leaves the document unconfirmed and due at the delivery cadence", async () => {
    const world = createWorld({ outcome: { outcome: "unknown", stage: "deadline", providerStatusCode: null } });
    await run(world);
    expect(world.state.receipt).toMatchObject({ status: "unconfirmed", lastSentAt: world.clock.now, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
    expect(world.state.lock).toEqual({ receiptId: world.receipt.id, status: "in_doubt" });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_unconfirmed", fields: expect.objectContaining({ stage: "deadline" }) }));
  });
  test("sends nothing when marking the send fails or the receipt is no longer queued", async () => {
    const failing = createWorld({ markFails: true });
    expect(await run(failing)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(failing.calls).toEqual(["mark"]);
    const moved = createWorld({ stored: "unconfirmed" });
    expect(await run(moved)).toMatchObject({ success: true, data: { kind: "unchanged" } });
    expect(moved.calls.some((call) => call.startsWith("send"))).toBe(false);
    expect(moved.logs).toContainEqual(expect.objectContaining({ event: "electronic_receipt_send_skipped", fields: expect.objectContaining({ reason: "not_queued" }) }));
  });
  test("leaves the document unconfirmed for a lookup when the order row stays held past the lock timeout", async () => {
    const world = createWorld({ orderHeld: true });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state.receipt).toMatchObject({ status: "unconfirmed" });
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(world.clock.now.getTime() + minute) });
    expect(world.calls.filter((call) => call.startsWith("send"))).toHaveLength(1);
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "error", event: "electronic_receipt_result_not_saved", fields: expect.objectContaining({ stage: "order_lock_timeout", outcome: "issued" }) }));
  });
  test("a failed write of the verdict defers the unconfirmed document to a lookup", async () => {
    const world = createWorld({ saveFails: true });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state.receipt.status).toBe("unconfirmed");
    expect(world.calls).toContain("defer");
  });
  test("writes the verdict only for its own send", async () => {
    const world = createWorld();
    // Another actor requeued and sent the document again while this send was in flight: its send time differs.
    world.script.sendHook = () => { world.state.receipt = { ...world.state.receipt, lastSentAt: new Date(world.clock.now.getTime() + 1000) } as UnconfirmedReceipt; };
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "unchanged" } });
    expect(world.calls).not.toContain("setLock:issued");
    expect(world.calls).not.toContain("xml");
  });
  test("logs overdue once when a document still has no verdict after 24 hours", async () => {
    const world = createWorld({ outcome: { outcome: "unknown", stage: "deadline", providerStatusCode: null }, now: new Date(t0.getTime() + 25 * hour) });
    await run(world, "scheduled");
    expect(world.state.receipt).toMatchObject({ overdueLoggedAt: world.clock.now });
    const overdue = world.logs.filter((entry) => entry.event === "electronic_receipt_overdue");
    expect(overdue).toEqual([expect.objectContaining({ level: "error", fields: expect.objectContaining({ ...identity, status: "unconfirmed", stage: "send", reason: "deadline" }) })]);
    // The next send of the same document, still without verdict, does not log it again.
    world.state.receipt = { ...(world.state.receipt as UnconfirmedReceipt), status: "queued" } as Receipt;
    world.clock.now = new Date(world.clock.now.getTime() + hour);
    await sendQueuedReceipt({ companyId: "company-1", receipt: world.state.receipt as QueuedReceipt, trigger: "scheduled" }, new AbortController().signal, world.deps);
    expect(events(world).filter((event) => event === "electronic_receipt_overdue")).toHaveLength(1);
  });
  test("a lost XML leaves the document issued and rescheduled", async () => {
    const world = createWorld({ xml: "fail" });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "issued" } } });
    expect(world.state.receipt.status).toBe("issued");
    expect(lockFor(world.state.receipt)).toEqual({ status: "issued" });
  });
});
