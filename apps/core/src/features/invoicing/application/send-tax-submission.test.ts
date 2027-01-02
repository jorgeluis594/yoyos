import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import { defaultCadence, lockFor, startTaxSubmission, type IssuedTaxSubmission, type QueuedTaxSubmission, type TaxSubmission, type UnconfirmedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type TaxSnapshot, type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import { sendTaxSubmission, type SendTaxSubmissionDeps } from "@core/src/features/invoicing/application/send-tax-submission";
import { checkTaxSubmission, type CheckTaxSubmissionDeps } from "@core/src/features/invoicing/application/check-tax-submission";
import { issuedOutcome, money } from "@core/src/features/invoicing/application/sale-document-test-support";

const t0 = new Date("2026-12-01T15:00:00Z");
const minute = 60_000;
const hour = 60 * minute;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const newQueued = (overrides: Partial<QueuedTaxSubmission> = {}): QueuedTaxSubmission => ({
  ...(startTaxSubmission({ companyId: "company-1" as never, document: { id: "00000000-0000-4000-8000-000000000001" as SaleDocumentId, orderId: "order-1" as OrderId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber, totals } }, t0).submission as QueuedTaxSubmission),
  ...overrides,
});

type Setup = Readonly<{ submission?: QueuedTaxSubmission; now?: Date; outcome?: SendOutcome; markFails?: boolean; stored?: "queued" | "unconfirmed"; orderHeld?: boolean; saveFails?: boolean; xml?: "ok" | "fail" }>;

function createWorld(setup: Setup = {}) {
  const submission = setup.submission ?? newQueued();
  const clock = { now: setup.now ?? new Date(t0.getTime() + 20_000) };
  const state = { submission: (setup.stored === "unconfirmed" ? { ...submission, status: "unconfirmed", unconfirmedAt: t0 } : submission) as TaxSubmission, lock: { saleDocumentId: submission.saleDocumentId, status: "in_doubt" } as TaxSubmissionLock | null,
    claimed: true, nextCheckAt: submission.nextCheckAt as Date | null };
  const calls: string[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  const script = { outcome: setup.outcome ?? issuedOutcome, sendHook: null as null | (() => void) };
  const record = (level: string) => (fields: Readonly<Record<string, unknown>>) => { logs.push({ level, event: fields.event, fields: { ...fields } }); };
  const deps: SendTaxSubmissionDeps = {
    findTaxSubmission: async () => ok({ submission: state.submission, document: { kind: "consumer" } as unknown as TaxSnapshot }),
    markSending: async (sending) => {
      calls.push("mark");
      if (setup.markFails) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" } as PersistenceUnavailable);
      if (state.submission.status !== "queued") return ok(false);
      state.submission = sending;
      return ok(true);
    },
    sendTaxSubmission: async () => { calls.push(`send:${state.submission.status}`); script.sendHook?.(); return script.outcome; },
    transaction: async <T,>(_companyId: string, work: () => Promise<Result<T, PersistenceUnavailable>>) => { calls.push("tx"); return work(); },
    lockOrderTaxSubmissionLock: async () => {
      calls.push("lockOrder");
      return setup.orderHeld ? err({ code: "PERSISTENCE_UNAVAILABLE", message: "lock timeout" } as PersistenceUnavailable) : ok(state.lock);
    },
    setTaxSubmissionLock: async (_orderId, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.lock = lock; return ok(null); },
    saveCheckResult: async ({ submission: next, expected, sentAt }, options) => {
      calls.push(`save:${next.status}`);
      if (setup.saveFails) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" } as PersistenceUnavailable);
      if (!expected.includes(state.submission.status) || (sentAt !== undefined && state.submission.lastSentAt?.getTime() !== sentAt?.getTime())) return ok(false);
      state.submission = next; state.claimed = options?.keepClaim === true; state.nextCheckAt = next.nextCheckAt; return ok(true);
    },
    noteVerdict: async () => undefined,
    deferCheck: async (_id, next) => { calls.push("defer"); state.claimed = false; state.nextCheckAt = next; return ok(null); },
    releaseClaim: async () => { calls.push("release"); state.claimed = false; return ok(null); },
    storeTaxSubmissionXml: async (issued) => {
      calls.push("xml");
      if (setup.xml === "fail") return err({ code: "XML_FETCH_FAILED" as const, message: "down" });
      const stored: IssuedTaxSubmission = { ...issued, xmlStoredAt: clock.now, amountsCheck: "matches", nextCheckAt: null };
      state.submission = stored; return ok(stored);
    },
    signalAfter: () => new AbortController().signal,
    limits: { sendTimeoutMs: 22_000, xmlFetchTimeoutMs: 5_000, lockedDeferMs: minute, overdueAfterMs: 24 * hour },
    cadence: defaultCadence,
    log: { info: record("info"), warn: record("warn"), error: record("error") },
    clock: () => clock.now,
  };
  return { state, calls, logs, script, deps, clock, submission };
}
type World = ReturnType<typeof createWorld>;
const run = (world: World, trigger: "created" | "scheduled" = "created") => sendTaxSubmission({ companyId: "company-1", submission: world.submission, trigger }, new AbortController().signal, world.deps);
const events = (world: World) => world.logs.map((entry) => entry.event);
const identity = { saleDocumentId: "00000000-0000-4000-8000-000000000001", series: "B001", number: 124 };

describe("sendTaxSubmission", () => {
  test("a send without an answer stores why, and a later inconclusive check keeps that reason", async () => {
    const world = createWorld({ outcome: { outcome: "unknown", stage: "deadline", providerStatusCode: null } });
    await run(world);
    expect(world.state.submission).toMatchObject({ status: "unconfirmed", failureReason: "no_response" });
    const checkDeps = { ...world.deps, countryOf: () => ({}), transaction: (companyId: string, _trigger: string, work: Parameters<SendTaxSubmissionDeps["transaction"]>[1]) => world.deps.transaction(companyId, work),
      lookupTaxSubmission: async () => ({ outcome: "unknown" as const, stage: "http_status" as const, providerStatusCode: 500 }),
      limits: { claimLeaseMs: minute, lookupTimeoutMs: 1000, xmlFetchTimeoutMs: 1000, notFoundGraceMs: 10 * minute, lockedDeferMs: minute, overdueAfterMs: 24 * hour } } as unknown as CheckTaxSubmissionDeps;
    await checkTaxSubmission({ trigger: "scheduled", companyId: "company-1", submission: world.state.submission }, new AbortController().signal, checkDeps);
    expect(world.state.submission).toMatchObject({ status: "unconfirmed", failureReason: "no_response" });
    // With none stored (the verdict of the send could not be written), the lookup says why.
    await checkTaxSubmission({ trigger: "scheduled", companyId: "company-1", submission: { ...world.state.submission, failureReason: null } }, new AbortController().signal, checkDeps);
    expect(world.state.submission).toMatchObject({ status: "unconfirmed", failureReason: "error_response" });
  });
  test("starting a resend clears the reason of the previous doubt", async () => {
    const world = createWorld({ submission: newQueued({ lastSentAt: t0, failureReason: "no_connection" }) });
    world.script.sendHook = () => expect(world.state.submission).toMatchObject({ status: "unconfirmed", failureReason: null });
    await run(world);
    expect(world.calls).toContain("send:unconfirmed");
    expect(world.state.submission).toMatchObject({ status: "issued", failureReason: null });
  });
  test.each([
    [{ outcome: "not_reached", stage: "connection" }, "no_connection"], [{ outcome: "not_reached", stage: "unreadable_token" }, "access_unreadable"],
    [{ outcome: "token_refused", probe: "status_code" }, "access_refused"], [{ outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 }, "other_number"],
  ] as const)("a send that ends without a verdict keeps %o as %s", async (outcome, reason) => {
    const world = createWorld({ outcome });
    await run(world);
    expect(world.state.submission).toMatchObject({ failureReason: reason });
  });
  test("marks the document unconfirmed with its send time before calling the provider", async () => {
    const world = createWorld();
    world.script.sendHook = () => expect(world.state.submission).toMatchObject({ status: "unconfirmed", lastSentAt: world.clock.now });
    await run(world);
    expect(world.calls.slice(0, 2)).toEqual(["mark", "send:unconfirmed"]);
  });
  test("sets the order lock to issued and stores the XML after a success", async () => {
    const world = createWorld();
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", submission: { status: "issued", xmlStoredAt: world.clock.now } } });
    expect(world.state.lock).toEqual({ saleDocumentId: world.submission.saleDocumentId, status: "issued" });
    expect(world.calls).toEqual(["mark", "send:unconfirmed", "tx", "lockOrder", "save:issued", "setLock:issued", "xml", "release"]);
    expect(world.state.claimed).toBe(false);
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "tax_submission_issued", fields: expect.objectContaining({ ...identity, trigger: "created", result: "issued" }) }));
  });
  test("releases the order lock on a rejection", async () => {
    const world = createWorld({ outcome: { outcome: "rejected", reason: "provider_rejected", providerMessage: "RUC inválido", provider: null, providerStatusCode: 422 } });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", submission: { status: "rejected", reason: "provider_rejected" } } });
    expect(world.state.lock).toBeNull();
    expect(world.calls).not.toContain("xml");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_rejected", fields: expect.objectContaining({ stage: "send", reason: "provider_rejected", providerStatusCode: 422 }) }));
  });
  test("number already used on the first send rejects it, and on a resend leaves it unconfirmed", async () => {
    const duplicate: SendOutcome = { outcome: "rejected", reason: "duplicate_number", providerMessage: "ya existe", provider: null, providerStatusCode: 200 };
    const first = createWorld({ outcome: duplicate });
    await run(first);
    expect(first.state.submission).toMatchObject({ status: "rejected", reason: "duplicate_number" });
    const resend = createWorld({ outcome: duplicate, submission: newQueued({ lastSentAt: t0 }) });
    await run(resend);
    expect(resend.state.submission).toMatchObject({ status: "unconfirmed", lastSentAt: resend.clock.now });
    expect(resend.state.lock).toEqual({ saleDocumentId: resend.submission.saleDocumentId, status: "in_doubt" });
    expect(resend.calls).not.toContain("lockOrder");
    expect(resend.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_unconfirmed", fields: expect.objectContaining({ stage: "duplicate_on_resend", result: "unconfirmed" }) }));
  });
  test("puts the document back to queued with its previous send time when the provider certainly did not receive it", async () => {
    const world = createWorld({ outcome: { outcome: "not_reached", stage: "connection" }, submission: newQueued({ lastSentAt: t0 }) });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "queued", lastSentAt: t0, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) } } });
    expect(world.state.claimed).toBe(false);
    expect(world.calls).not.toContain("lockOrder");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_not_sent", fields: expect.objectContaining({ stage: "connection", result: "queued" }) }));
  });
  test("token refused keeps the document queued and a later send issues it once the credentials work", async () => {
    const world = createWorld({ outcome: { outcome: "token_refused", probe: "status_code" } });
    await run(world);
    expect(world.state.submission).toMatchObject({ status: "queued", lastSentAt: null });
    expect(world.logs).toContainEqual(expect.objectContaining({ event: "tax_submission_not_sent", fields: expect.objectContaining({ stage: "token_refused" }) }));
    world.script.outcome = issuedOutcome;
    world.clock.now = new Date(world.clock.now.getTime() + 5 * minute);
    await sendTaxSubmission({ companyId: "company-1", submission: world.state.submission as QueuedTaxSubmission, trigger: "scheduled" }, new AbortController().signal, world.deps);
    expect(world.state.submission).toMatchObject({ status: "issued", document: { series: "B001", number: 124 } });
  });
  test("a send without verdict leaves the document unconfirmed and due at the delivery cadence", async () => {
    const world = createWorld({ outcome: { outcome: "unknown", stage: "deadline", providerStatusCode: null } });
    await run(world);
    expect(world.state.submission).toMatchObject({ status: "unconfirmed", lastSentAt: world.clock.now, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
    expect(world.state.lock).toEqual({ saleDocumentId: world.submission.saleDocumentId, status: "in_doubt" });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_unconfirmed", fields: expect.objectContaining({ stage: "deadline" }) }));
  });
  test("sends nothing when marking the send fails or the submission is no longer queued", async () => {
    const failing = createWorld({ markFails: true });
    expect(await run(failing)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(failing.calls).toEqual(["mark"]);
    const moved = createWorld({ stored: "unconfirmed" });
    expect(await run(moved)).toMatchObject({ success: true, data: { kind: "unchanged" } });
    expect(moved.calls.some((call) => call.startsWith("send"))).toBe(false);
    expect(moved.logs).toContainEqual(expect.objectContaining({ event: "tax_submission_send_skipped", fields: expect.objectContaining({ reason: "not_queued" }) }));
  });
  test("leaves the document unconfirmed for a lookup when the order row stays held past the lock timeout", async () => {
    const world = createWorld({ orderHeld: true });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state.submission).toMatchObject({ status: "unconfirmed" });
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(world.clock.now.getTime() + minute) });
    expect(world.calls.filter((call) => call.startsWith("send"))).toHaveLength(1);
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "error", event: "tax_submission_result_not_saved", fields: expect.objectContaining({ stage: "order_lock_timeout", outcome: "issued" }) }));
  });
  test("a failed write of the verdict defers the unconfirmed document to a lookup", async () => {
    const world = createWorld({ saveFails: true });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state.submission.status).toBe("unconfirmed");
    expect(world.calls).toContain("defer");
  });
  test("writes the verdict only for its own send", async () => {
    const world = createWorld();
    // Another actor requeued and sent the document again while this send was in flight: its send time differs.
    world.script.sendHook = () => { world.state.submission = { ...world.state.submission, lastSentAt: new Date(world.clock.now.getTime() + 1000) } as UnconfirmedTaxSubmission; };
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "unchanged" } });
    expect(world.calls).not.toContain("setLock:issued");
    expect(world.calls).not.toContain("xml");
  });
  test("logs overdue once when a document still has no verdict after 24 hours", async () => {
    const world = createWorld({ outcome: { outcome: "unknown", stage: "deadline", providerStatusCode: null }, now: new Date(t0.getTime() + 25 * hour) });
    await run(world, "scheduled");
    expect(world.state.submission).toMatchObject({ overdueLoggedAt: world.clock.now });
    const overdue = world.logs.filter((entry) => entry.event === "tax_submission_overdue");
    expect(overdue).toEqual([expect.objectContaining({ level: "error", fields: expect.objectContaining({ ...identity, status: "unconfirmed", stage: "send", reason: "deadline" }) })]);
    // The next send of the same document, still without verdict, does not log it again.
    world.state.submission = { ...(world.state.submission as UnconfirmedTaxSubmission), status: "queued" } as TaxSubmission;
    world.clock.now = new Date(world.clock.now.getTime() + hour);
    await sendTaxSubmission({ companyId: "company-1", submission: world.state.submission as QueuedTaxSubmission, trigger: "scheduled" }, new AbortController().signal, world.deps);
    expect(events(world).filter((event) => event === "tax_submission_overdue")).toHaveLength(1);
  });
  test("a lost XML leaves the document issued and rescheduled", async () => {
    const world = createWorld({ xml: "fail" });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "issued" } } });
    expect(world.state.submission.status).toBe("issued");
    expect(lockFor(world.state.submission)).toEqual({ status: "issued" });
  });
});
