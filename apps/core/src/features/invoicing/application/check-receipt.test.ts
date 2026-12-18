import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import {
  defaultCadence, lockFor, startReceipt, type IssuedReceipt, type QueuedReceipt, type UnconfirmedReceipt, type Receipt, type ReceiptId, type ReceiptNumber, type Series,
} from "@core/src/features/invoicing/domain/receipt";
import { checkReceipt, type CheckReceiptDeps, type CheckReceiptInput } from "@core/src/features/invoicing/application/check-receipt";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { access, money, provider, registered } from "@core/src/features/invoicing/application/receipt-test-support";

const t0 = new Date("2026-12-01T15:00:00Z");
const minute = 60_000;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const base = { id: "00000000-0000-4000-8000-000000000001" as ReceiptId, companyId: "company-1" as never, orderId: "order-1" as OrderId, receiptKind: "consumer" as const,
  series: "B001" as Series, number: 125 as ReceiptNumber, requestedAt: t0, totals, amountsCheck: null, nextCheckAt: null, lastSentAt: t0, overdueLoggedAt: null, pdfSource: "own" as const };
const queued = (overrides: Partial<QueuedReceipt> = {}): QueuedReceipt => ({ ...(startReceipt(base, t0).receipt as QueuedReceipt), ...overrides });
const unconfirmedAt = (now: Date): UnconfirmedReceipt => ({ ...queued(), status: "unconfirmed", lastSentAt: t0, unconfirmedAt: now, nextCheckAt: now });
const issuedReceipt = (overrides: Partial<IssuedReceipt> = {}): IssuedReceipt =>
  ({ ...base, status: "issued", issuedAt: t0, provider, taxAuthority: registered, xmlStoredAt: null, nextCheckAt: new Date(t0.getTime() + 10 * minute), ...overrides });
const found = (kind: "pending" | "accepted" | "voided" | "rejected" | "unknown", description = "ESTADO"): LookupOutcome => ({ outcome: "found", provider, taxAuthority:
  kind === "rejected" ? { kind, description }
    : kind === "unknown" ? { kind, code: "77", fallback: { kind: "pending", code: "19", description } }
      : { kind: "answer", answer: { kind, code: "C", description } } });

const lockOf = (receipt: Receipt): ReceiptLock | null => { const lock = lockFor(receipt); return lock ? { receiptId: receipt.id, status: lock.status } : null; };

type Setup = Readonly<{ receipt: Receipt; now?: Date; lock?: ReceiptLock | null; claimedElsewhere?: boolean; lookup?: LookupOutcome; xml?: "ok" | "fail"; seller?: "free" | "holds" }>;

function createWorld(setup: Setup) {
  const clock = { now: setup.now ?? new Date(t0.getTime() + 11 * minute) };
  const state = { receipt: setup.receipt as Receipt, lock: setup.lock === undefined ? lockOf(setup.receipt) : setup.lock, claimed: false, claimedAtXml: null as boolean | null, nextCheckAt: setup.receipt.nextCheckAt as Date | null };
  const calls: string[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  const script = { lookup: setup.lookup ?? ({ outcome: "unknown", stage: "deadline", providerStatusCode: null } as LookupOutcome), xml: setup.xml ?? "ok", seller: setup.seller ?? "free", lookupHook: null as null | (() => void) };
  const record = (level: string) => (fields: Readonly<Record<string, unknown>>) => { logs.push({ level, event: fields.event, fields: { ...fields } }); };
  const deps: CheckReceiptDeps = {
    countryOf: (country) => country === "PE" ? ({} as never) : null,
    transaction: async <T,>(_companyId: string, trigger: "manual" | "scheduled", work: () => Promise<Result<T, PersistenceUnavailable>>) => { calls.push(`tx:${trigger}`); return work(); },
    claimReceipt: async (receiptId, orderId, _now, leaseUntil) => {
      calls.push("claim");
      if (receiptId !== state.receipt.id || orderId !== state.receipt.orderId) return ok(null);
      if (setup.claimedElsewhere) return ok("claimed_elsewhere" as const);
      state.claimed = true; void leaseUntil;
      return ok(state.receipt);
    },
    findReceipt: async () => ok({ receipt: state.receipt, document: {} as never }),
    lockOrderReceiptLock: async (_orderId, options) => {
      calls.push(`lockOrder:${options.skipLocked ? "skip" : "wait"}`);
      return script.seller === "holds" && options.skipLocked ? ok("skipped" as const) : ok(state.lock);
    },
    setReceiptLock: async (_orderId, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.lock = lock; return ok(null); },
    saveCheckResult: async ({ receipt, expected }, options) => {
      calls.push(`save:${receipt.status}`);
      if (!expected.includes(state.receipt.status)) return ok(false);
      state.receipt = receipt; state.claimed = options?.keepClaim === true; state.nextCheckAt = receipt.nextCheckAt; return ok(true);
    },
    deferCheck: async (_id, next) => { calls.push("defer"); state.claimed = false; state.nextCheckAt = next; return ok(null); },
    releaseClaim: async () => { calls.push("release"); state.claimed = false; return ok(null); },
    lookupReceipt: async () => { calls.push("lookup"); script.lookupHook?.(); return script.lookup; },
    storeReceiptXml: async (receipt) => {
      calls.push("xml"); state.claimedAtXml = state.claimed;
      if (script.xml === "fail") return err({ code: "XML_FETCH_FAILED" as const, message: "down" });
      const stored: IssuedReceipt = { ...receipt, xmlStoredAt: clock.now, amountsCheck: "matches", nextCheckAt: null };
      state.receipt = stored; state.nextCheckAt = null; return ok(stored);
    },
    signalAfter: () => new AbortController().signal,
    limits: { claimLeaseMs: 120_000, lookupTimeoutMs: 10_000, xmlFetchTimeoutMs: 5_000, notFoundGraceMs: 600_000, lockedDeferMs: minute, overdueAfterMs: 24 * 60 * minute },
    cadence: defaultCadence,
    log: { info: record("info"), warn: record("warn"), error: record("error") },
    clock: () => clock.now,
  };
  return { state, calls, logs, script, deps, clock };
}
type World = ReturnType<typeof createWorld>;

const manual = (world: World): CheckReceiptInput => ({ trigger: "manual", access, receiptId: world.state.receipt.id, orderId: world.state.receipt.orderId });
const scheduled = (receipt: Receipt): CheckReceiptInput => ({ trigger: "scheduled", companyId: "company-1", receipt });
const run = (world: World, input: CheckReceiptInput = manual(world)) => checkReceipt(input, new AbortController().signal, world.deps);
const code = (result: Result<unknown, { code: string; message: string }>) => result.success ? "ok" : result.error.code;
const events = (world: World) => world.logs.map((entry) => entry.event);

describe("checkReceipt", () => {
  test("manual check of a queued receipt answers nothing to check and keeps it due at the delivery cadence", async () => {
    const world = createWorld({ receipt: queued(), now: new Date(t0.getTime() + 20_000) });
    expect(code(await run(world))).toBe("NOTHING_TO_CHECK");
    expect(world.calls).not.toContain("lookup");
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(t0.getTime() + 20_000 + 5 * minute) });
  });
  test("a claimed queued receipt is deferred to its next due time without a lookup", async () => {
    const receipt = queued();
    const world = createWorld({ receipt, now: new Date(t0.getTime() + 61_000) });
    expect(code(await run(world, scheduled(receipt)))).toBe("NOTHING_TO_CHECK");
    expect(world.calls).not.toContain("lookup");
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(t0.getTime() + 61_000 + 5 * minute) });
  });
  test("an unconfirmed receipt found by the provider becomes issued", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending", "REGISTRADO") });
    const result = await run(world);
    expect(result).toMatchObject({ success: true, data: { kind: "resolved", receipt: { status: "issued" } } });
    expect(world.state.lock).toEqual({ receiptId: base.id, status: "issued" });
    expect(world.calls).toEqual(expect.arrayContaining(["lockOrder:wait", "save:issued", "setLock:issued"]));
    expect(events(world)).toContain("electronic_receipt_issued");
  });
  test("an unconfirmed receipt found rejected by the tax authority becomes rejected and releases the order", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("rejected", "RECHAZADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "rejected", reason: "tax_authority_rejected", providerMessage: "RECHAZADO" } } });
    expect(world.state.lock).toBeNull();
    expect(world.calls).toContain("setLock:null");
    expect(events(world)).toContain("electronic_receipt_rejected");
  });
  test("an unknown state issues an unconfirmed receipt as pending with the fallback answer and logs the code", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("unknown", "RARO") });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "issued", taxAuthority: { kind: "pending", code: "19", description: "RARO" } } } });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_tax_authority_unknown_state", fields: expect.objectContaining({ taxAuthorityCode: "77" }) }));
  });
  test("an unknown state leaves an issued receipt's answer unchanged", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: t0 }), lookup: found("unknown") });
    expect(await run(world)).toMatchObject({ success: false, error: { code: "CHECK_INCONCLUSIVE" } });
    expect(world.state.receipt).toMatchObject({ status: "issued", taxAuthority: registered });
  });
  test("keeps an unconfirmed receipt on a not found sooner than 10 minutes after its last send", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 9 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt).toMatchObject({ status: "unconfirmed" });
    expect(world.state.lock).toEqual({ receiptId: base.id, status: "in_doubt" });
  });
  test("requeues an unconfirmed receipt on an identifiable not found 10 minutes after its last send", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 11 * minute) });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", receipt: { status: "queued", series: "B001", number: 125, lastSentAt: t0, nextCheckAt: world.clock.now } } });
    // The order stays frozen: the document is still to be sent, and nothing was rejected.
    expect(world.state.lock).toEqual({ receiptId: base.id, status: "in_doubt" });
    expect(world.calls).not.toContain("lockOrder:wait");
    expect(events(world)).toContain("electronic_receipt_requeued");
  });
  test("the not found grace starts at the last send, not at the request", async () => {
    const receipt = { ...unconfirmedAt(new Date(t0.getTime() + 20 * minute)), lastSentAt: new Date(t0.getTime() + 20 * minute) };
    const world = createWorld({ receipt, lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 25 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt.status).toBe("unconfirmed");
  });
  test("an issued receipt the provider does not show is inconclusive, never requeued", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: t0 }), lookup: { outcome: "not_found" } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt.status).toBe("issued");
  });
  test("logs overdue once when an unconfirmed receipt still has no verdict after 24 hours", async () => {
    const receipt = unconfirmedAt(new Date(t0.getTime() + 5 * minute));
    const world = createWorld({ receipt, now: new Date(t0.getTime() + 24 * 60 * minute) });
    await run(world, scheduled(receipt));
    expect(world.state.receipt).toMatchObject({ overdueLoggedAt: world.clock.now });
    expect(world.logs.filter((entry) => entry.event === "electronic_receipt_overdue")).toEqual([expect.objectContaining({ level: "error", fields: expect.objectContaining({ stage: "lookup", status: "unconfirmed" }) })]);
    world.clock.now = new Date(world.clock.now.getTime() + 60 * minute);
    await run(world, scheduled(world.state.receipt));
    expect(world.logs.filter((entry) => entry.event === "electronic_receipt_overdue")).toHaveLength(1);
    expect(world.state.receipt.overdueLoggedAt).toEqual(new Date(t0.getTime() + 24 * 60 * minute));
  });
  test("a not-found answer that cannot be identified never rejects the receipt", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "unreadable_body", providerStatusCode: 200 }, now: new Date(t0.getTime() + 2 * 60 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt.status).toBe("unconfirmed");
  });
  test("an unreachable provider answers CHECK_INCONCLUSIVE and keeps the state", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "deadline", providerStatusCode: null } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state).toMatchObject({ receipt: { status: "unconfirmed", nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) }, claimed: false, lock: { receiptId: base.id, status: "in_doubt" } });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_check_inconclusive", fields: expect.objectContaining({ trigger: "manual", stage: "deadline" }) }));
  });
  test("scheduled inconclusive checks log at info until the last one", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)) });
    await run(world, scheduled(world.state.receipt));
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "electronic_receipt_check_inconclusive" }));
  });
  test("after 24 hours of inconclusive checks the lookups continue hourly with no end", async () => {
    const receipt = { ...unconfirmedAt(new Date(t0.getTime() + 23 * 60 * minute + 30 * minute)) };
    const world = createWorld({ receipt, now: new Date(t0.getTime() + 24 * 60 * minute) });
    expect(code(await run(world, scheduled(receipt)))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt.nextCheckAt).toEqual(new Date(t0.getTime() + 25 * 60 * minute));
    expect(events(world)).not.toContain("electronic_receipt_checks_stopped");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "electronic_receipt_check_inconclusive" }));
  });
  test("keeps looking up after a number mismatch instead of stopping", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.receipt).toMatchObject({ status: "unconfirmed", nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
    expect(events(world)).not.toContain("electronic_receipt_checks_stopped");
  });
  test("Comprobar ahora on a receipt another check holds answers CHECK_IN_PROGRESS without calling the provider", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), claimedElsewhere: true });
    expect(code(await run(world))).toBe("CHECK_IN_PROGRESS");
    expect(world.calls).not.toContain("lookup");
  });
  test("a receipt of another order or company is not found", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)) });
    expect(code(await run(world, { ...manual(world), orderId: "other" as OrderId } as CheckReceiptInput))).toBe("RECEIPT_NOT_FOUND");
    expect(code(await run(world, { ...manual(world), access: { ...access, country: "CO" } } as CheckReceiptInput))).toBe("INVOICING_UNAVAILABLE");
  });
  test("a scheduled check skips an order a seller holds and retries a minute later", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending"), seller: "holds" });
    const result = await run(world, scheduled(world.state.receipt));
    expect(result).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state).toMatchObject({ receipt: { status: "unconfirmed" }, nextCheckAt: new Date(world.clock.now.getTime() + minute), claimed: false });
    expect(world.calls).toContain("lockOrder:skip");
    expect(world.calls).not.toContain("save:issued");
    expect(events(world)).toContain("electronic_receipt_check_deferred");
  });
  test("records the tax authority acceptance on an issued receipt and stops checking once the XML is stored", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: new Date(t0.getTime() + 5000), amountsCheck: "matches" }), lookup: found("accepted", "ACEPTADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { taxAuthority: { kind: "accepted" }, nextCheckAt: null } } });
    expect(world.state.receipt).toMatchObject({ taxAuthority: { kind: "accepted" }, nextCheckAt: null });
  });
  test("a tax authority check that keeps the order lock does not lock the order", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: t0 }), lookup: found("accepted", "ACEPTADO") });
    await run(world, scheduled(world.state.receipt));
    expect(world.calls.filter((call) => call.startsWith("lockOrder") || call.startsWith("setLock"))).toEqual([]);
  });
  test("an issued receipt that the tax authority rejects becomes rejected and releases the order", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: t0 }), lookup: found("rejected", "RECHAZADO POR SUNAT") });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "rejected", reason: "tax_authority_rejected", providerMessage: "RECHAZADO POR SUNAT" } } });
    expect(world.state.lock).toBeNull();
  });
  test("a receipt voided by the tax authority stays issued and stops its checks", async () => {
    const world = createWorld({ receipt: issuedReceipt({ xmlStoredAt: t0 }), lookup: found("voided", "ANULADO") });
    await run(world);
    expect(world.state.receipt).toMatchObject({ status: "issued", taxAuthority: { kind: "voided" }, nextCheckAt: null });
  });
  test("an issued receipt without XML stores it on the next check", async () => {
    const world = createWorld({ receipt: issuedReceipt({ taxAuthority: { kind: "accepted", code: "05", description: "OK" } }) });
    expect(await run(world, scheduled(world.state.receipt))).toMatchObject({ success: true, data: { receipt: { xmlStoredAt: world.clock.now } } });
    expect(world.calls).not.toContain("lookup");
    expect(world.state.claimed).toBe(false);
  });
  test("an XML that still cannot be fetched is rescheduled and releases the claim", async () => {
    const world = createWorld({ receipt: issuedReceipt({ taxAuthority: { kind: "accepted", code: "05", description: "OK" } }), xml: "fail" });
    expect(await run(world, scheduled(world.state.receipt))).toMatchObject({ success: true });
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
  });
  test("an issued receipt whose XML was never fetched logs the stop with xmlStored false after 3 days", async () => {
    const receipt = issuedReceipt({ taxAuthority: { kind: "accepted", code: "05", description: "OK" }, nextCheckAt: new Date(t0.getTime() + 71 * 60 * minute) });
    const world = createWorld({ receipt, xml: "fail", now: new Date(t0.getTime() + 72 * 60 * minute) });
    await run(world, scheduled(receipt));
    expect(world.state.receipt.nextCheckAt).toBeNull();
    expect(world.logs).toContainEqual(expect.objectContaining({ event: "electronic_receipt_checks_stopped", fields: expect.objectContaining({ xmlStored: false, status: "issued" }) }));
  });
  test("a receipt resolved from unconfirmed to issued gets its XML in the same check", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending", "REGISTRADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { receipt: { status: "issued", xmlStoredAt: world.clock.now } } });
    expect(world.calls.indexOf("xml")).toBeGreaterThan(world.calls.indexOf("save:issued"));
  });
  test("a concurrent issue answer that already resolved the receipt makes the check return it unchanged", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    const claimed = world.state.receipt;
    world.script.lookupHook = () => { world.state.receipt = issuedReceipt({ xmlStoredAt: t0, taxAuthority: { kind: "accepted", code: "05", description: "OK" } }); };
    const result = await run(world, scheduled(claimed));
    expect(result).toMatchObject({ success: true, data: { kind: "unchanged", receipt: { status: "issued" } } });
    expect(world.calls).not.toContain("xml");
  });
  test("a failed result save is a persistence error and keeps the claim until its lease ends", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.deps = { ...world.deps, saveCheckResult: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } as never;
    const result = await checkReceipt(manual(world), new AbortController().signal, world.deps);
    expect(code(result)).toBe("PERSISTENCE_UNAVAILABLE");
    expect(events(world)).toContain("electronic_receipt_result_not_saved");
    expect(world.calls).not.toContain("release");
    expect(world.calls).not.toContain("defer");
    expect(world.state.claimed).toBe(true);
  });
  test("a scheduled check whose result is not saved keeps its claim", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.deps = { ...world.deps, transaction: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "lock timeout" }) } as never;
    const result = await checkReceipt(scheduled(world.state.receipt), new AbortController().signal, world.deps);
    expect(code(result)).toBe("PERSISTENCE_UNAVAILABLE");
    expect(world.calls).not.toContain("release");
    expect(world.calls.filter((call) => call === "lookup")).toHaveLength(1);
  });
  test("a lookup that leaves the receipt issued without XML keeps the claim until the XML step ends", async () => {
    const world = createWorld({ receipt: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.state.claimed = true;
    await run(world);
    expect(world.state.claimedAtXml).toBe(true);
    expect(world.calls.slice(world.calls.indexOf("save:issued"))).toEqual(expect.arrayContaining(["save:issued", "xml", "release"]));
    expect(world.calls.indexOf("xml")).toBeLessThan(world.calls.indexOf("release"));
    expect(world.state.claimed).toBe(false);
  });
  test("a found answer with another number on an issued receipt without XML is rescheduled without fetching the XML", async () => {
    const world = createWorld({ receipt: issuedReceipt(), lookup: { outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.calls).not.toContain("xml");
    expect(world.state.claimed).toBe(false);
    expect(world.state.receipt.nextCheckAt).not.toBeNull();
    expect(events(world)).not.toContain("electronic_receipt_checks_stopped");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_check_inconclusive" }));
  });
  test("a rejected receipt needs no check", async () => {
    const world = createWorld({ receipt: { ...unconfirmedAt(t0), status: "rejected", rejectedAt: t0, reason: "provider_rejected", providerMessage: null, provider: null, nextCheckAt: null } as unknown as Receipt });
    expect(code(await run(world))).toBe("NOTHING_TO_CHECK");
    expect(world.state.claimed).toBe(false);
  });
});
