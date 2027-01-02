import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import { defaultCadence, lockFor, startTaxSubmission, type IssuedTaxSubmission, type QueuedTaxSubmission, type UnconfirmedTaxSubmission, type TaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { type SaleDocumentId, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";
import { checkTaxSubmission, type CheckTaxSubmissionDeps, type CheckTaxSubmissionInput } from "@core/src/features/invoicing/application/check-tax-submission";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";
import type { LookupOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { access, money, provider, registered } from "@core/src/features/invoicing/application/sale-document-test-support";

const t0 = new Date("2026-12-01T15:00:00Z");
const minute = 60_000;
const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
const saleDocumentId = "00000000-0000-4000-8000-000000000001" as SaleDocumentId;
const base = { saleDocumentId, companyId: "company-1" as never, amountsCheck: null, nextCheckAt: null, lastSentAt: t0, overdueLoggedAt: null, failureReason: null,
  document: { id: saleDocumentId, orderId: "order-1" as OrderId, kind: "consumer" as const, series: "B001" as Series, number: 125 as DocumentNumber, requestedAt: t0, totals, pdfSource: "own" as const } };
const queued = (overrides: Partial<QueuedTaxSubmission> = {}): QueuedTaxSubmission => ({ ...(startTaxSubmission(base, t0).submission as QueuedTaxSubmission), ...overrides });
const unconfirmedAt = (now: Date): UnconfirmedTaxSubmission => ({ ...queued(), status: "unconfirmed", lastSentAt: t0, unconfirmedAt: now, nextCheckAt: now });
const issuedTaxSubmission = (overrides: Partial<IssuedTaxSubmission> = {}): IssuedTaxSubmission =>
  ({ ...base, status: "issued", issuedAt: t0, provider, taxAuthority: registered, xmlStoredAt: null, nextCheckAt: new Date(t0.getTime() + 10 * minute), ...overrides });
const found = (kind: "pending" | "accepted" | "voided" | "rejected" | "unknown", description = "ESTADO"): LookupOutcome => ({ outcome: "found", provider, taxAuthority:
  kind === "rejected" ? { kind, description }
    : kind === "unknown" ? { kind, code: "77", fallback: { kind: "pending", code: "19", description } }
      : { kind: "answer", answer: { kind, code: "C", description } } });

const lockOf = (submission: TaxSubmission): TaxSubmissionLock | null => { const lock = lockFor(submission); return lock ? { saleDocumentId: submission.saleDocumentId, status: lock.status } : null; };

type Setup = Readonly<{ submission: TaxSubmission; now?: Date; lock?: TaxSubmissionLock | null; claimedElsewhere?: boolean; lookup?: LookupOutcome; xml?: "ok" | "fail"; seller?: "free" | "holds" }>;

function createWorld(setup: Setup) {
  const clock = { now: setup.now ?? new Date(t0.getTime() + 11 * minute) };
  const state = { submission: setup.submission as TaxSubmission, lock: setup.lock === undefined ? lockOf(setup.submission) : setup.lock, claimed: false, claimedAtXml: null as boolean | null, nextCheckAt: setup.submission.nextCheckAt as Date | null };
  const calls: string[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  const script = { lookup: setup.lookup ?? ({ outcome: "unknown", stage: "deadline", providerStatusCode: null } as LookupOutcome), xml: setup.xml ?? "ok", seller: setup.seller ?? "free", lookupHook: null as null | (() => void) };
  const record = (level: string) => (fields: Readonly<Record<string, unknown>>) => { logs.push({ level, event: fields.event, fields: { ...fields } }); };
  const deps: CheckTaxSubmissionDeps = {
    countryOf: (country) => country === "PE" ? ({} as never) : null,
    transaction: async <T,>(_companyId: string, trigger: "manual" | "scheduled", work: () => Promise<Result<T, PersistenceUnavailable>>) => { calls.push(`tx:${trigger}`); return work(); },
    claimTaxSubmission: async (saleDocumentId, orderId, _now, leaseUntil) => {
      calls.push("claim");
      if (saleDocumentId !== state.submission.saleDocumentId || orderId !== state.submission.document.orderId) return ok(null);
      if (setup.claimedElsewhere) return ok("claimed_elsewhere" as const);
      state.claimed = true; void leaseUntil;
      return ok(state.submission);
    },
    findTaxSubmission: async () => ok({ submission: state.submission, document: {} as never }),
    lockOrderTaxSubmissionLock: async (_orderId, options) => {
      calls.push(`lockOrder:${options.skipLocked ? "skip" : "wait"}`);
      return script.seller === "holds" && options.skipLocked ? ok("skipped" as const) : ok(state.lock);
    },
    setTaxSubmissionLock: async (_orderId, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.lock = lock; return ok(null); },
    saveCheckResult: async ({ submission, expected }, options) => {
      calls.push(`save:${submission.status}`);
      if (!expected.includes(state.submission.status)) return ok(false);
      state.submission = submission; state.claimed = options?.keepClaim === true; state.nextCheckAt = submission.nextCheckAt; return ok(true);
    },
    noteVerdict: async () => undefined,
    deferCheck: async (_id, next) => { calls.push("defer"); state.claimed = false; state.nextCheckAt = next; return ok(null); },
    releaseClaim: async () => { calls.push("release"); state.claimed = false; return ok(null); },
    lookupTaxSubmission: async () => { calls.push("lookup"); script.lookupHook?.(); return script.lookup; },
    storeTaxSubmissionXml: async (submission) => {
      calls.push("xml"); state.claimedAtXml = state.claimed;
      if (script.xml === "fail") return err({ code: "XML_FETCH_FAILED" as const, message: "down" });
      const stored: IssuedTaxSubmission = { ...submission, xmlStoredAt: clock.now, amountsCheck: "matches", nextCheckAt: null };
      state.submission = stored; state.nextCheckAt = null; return ok(stored);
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

const manual = (world: World): CheckTaxSubmissionInput => ({ trigger: "manual", access, saleDocumentId: world.state.submission.saleDocumentId, orderId: world.state.submission.document.orderId });
const scheduled = (submission: TaxSubmission): CheckTaxSubmissionInput => ({ trigger: "scheduled", companyId: "company-1", submission });
const run = (world: World, input: CheckTaxSubmissionInput = manual(world)) => checkTaxSubmission(input, new AbortController().signal, world.deps);
const code = (result: Result<unknown, { code: string; message: string }>) => result.success ? "ok" : result.error.code;
const events = (world: World) => world.logs.map((entry) => entry.event);

describe("checkTaxSubmission", () => {
  test("a check of a given-up send releases the claim and never schedules it again", async () => {
    for (const trigger of ["manual", "scheduled"] as const) {
      const world = createWorld({ submission: queued({ nextCheckAt: null }) });
      expect(code(await run(world, trigger === "manual" ? manual(world) : scheduled(world.state.submission)))).toBe("NOTHING_TO_CHECK");
      expect(world.calls).not.toContain("defer");
      expect(world.calls).not.toContain("lookup");
      expect(world.state).toMatchObject({ claimed: false, nextCheckAt: null });
    }
  });

  test("manual check of a queued submission answers nothing to check and keeps it due at the delivery cadence", async () => {
    const world = createWorld({ submission: queued(), now: new Date(t0.getTime() + 20_000) });
    expect(code(await run(world))).toBe("NOTHING_TO_CHECK");
    expect(world.calls).not.toContain("lookup");
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(t0.getTime() + 20_000 + 5 * minute) });
  });
  test("a claimed queued submission is deferred to its next due time without a lookup", async () => {
    const submission = queued();
    const world = createWorld({ submission, now: new Date(t0.getTime() + 61_000) });
    expect(code(await run(world, scheduled(submission)))).toBe("NOTHING_TO_CHECK");
    expect(world.calls).not.toContain("lookup");
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(t0.getTime() + 61_000 + 5 * minute) });
  });
  test("a recheck that finds an accepted document voided logs it without the order id", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ taxAuthority: { kind: "accepted", code: "05", description: "ACEPTADO" }, xmlStoredAt: t0, nextCheckAt: null }), lookup: found("voided") });
    expect(await run(world, { ...manual(world), recheckAccepted: true } as CheckTaxSubmissionInput)).toMatchObject({ success: true });
    expect(world.logs.find((entry) => entry.event === "tax_submission_voided")?.fields)
      .toEqual({ event: "tax_submission_voided", companyId: "company-1", saleDocumentId, kind: "consumer", series: "B001", number: 125, trigger: "manual" });
  });

  test("an unconfirmed submission found by the provider becomes issued", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending", "REGISTRADO") });
    const result = await run(world);
    expect(result).toMatchObject({ success: true, data: { kind: "resolved", submission: { status: "issued" } } });
    expect(world.state.lock).toEqual({ saleDocumentId: base.saleDocumentId, status: "issued" });
    expect(world.calls).toEqual(expect.arrayContaining(["lockOrder:wait", "save:issued", "setLock:issued"]));
    expect(events(world)).toContain("tax_submission_issued");
  });
  test("an unconfirmed submission found rejected by the tax authority becomes rejected and releases the order", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("rejected", "RECHAZADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "rejected", reason: "tax_authority_rejected", providerMessage: "RECHAZADO" } } });
    expect(world.state.lock).toBeNull();
    expect(world.calls).toContain("setLock:null");
    expect(events(world)).toContain("tax_submission_rejected");
  });
  test("an unknown state issues an unconfirmed submission as pending with the fallback answer and logs the code", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("unknown", "RARO") });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "issued", taxAuthority: { kind: "pending", code: "19", description: "RARO" } } } });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_tax_authority_unknown_state", fields: expect.objectContaining({ taxAuthorityCode: "77" }) }));
  });
  test("an unknown state leaves an issued submission's answer unchanged", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: t0 }), lookup: found("unknown") });
    expect(await run(world)).toMatchObject({ success: false, error: { code: "CHECK_INCONCLUSIVE" } });
    expect(world.state.submission).toMatchObject({ status: "issued", taxAuthority: registered });
  });
  test("keeps an unconfirmed submission on a not found sooner than 10 minutes after its last send", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 9 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission).toMatchObject({ status: "unconfirmed" });
    expect(world.state.lock).toEqual({ saleDocumentId: base.saleDocumentId, status: "in_doubt" });
  });
  test("requeues an unconfirmed submission on an identifiable not found 10 minutes after its last send", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 11 * minute) });
    expect(await run(world)).toMatchObject({ success: true, data: { kind: "resolved", submission: { status: "queued", document: { series: "B001", number: 125 }, lastSentAt: t0, nextCheckAt: world.clock.now } } });
    // The order stays frozen: the document is still to be sent, and nothing was rejected.
    expect(world.state.lock).toEqual({ saleDocumentId: base.saleDocumentId, status: "in_doubt" });
    expect(world.calls).not.toContain("lockOrder:wait");
    expect(events(world)).toContain("tax_submission_requeued");
  });
  test("the not found grace starts at the last send, not at the request", async () => {
    const submission = { ...unconfirmedAt(new Date(t0.getTime() + 20 * minute)), lastSentAt: new Date(t0.getTime() + 20 * minute) };
    const world = createWorld({ submission, lookup: { outcome: "not_found" }, now: new Date(t0.getTime() + 25 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission.status).toBe("unconfirmed");
  });
  test("an issued submission the provider does not show is inconclusive, never requeued", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: t0 }), lookup: { outcome: "not_found" } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission.status).toBe("issued");
  });
  test("logs overdue once when an unconfirmed submission still has no verdict after 24 hours", async () => {
    const submission = unconfirmedAt(new Date(t0.getTime() + 5 * minute));
    const world = createWorld({ submission, now: new Date(t0.getTime() + 24 * 60 * minute) });
    await run(world, scheduled(submission));
    expect(world.state.submission).toMatchObject({ overdueLoggedAt: world.clock.now });
    expect(world.logs.filter((entry) => entry.event === "tax_submission_overdue")).toEqual([expect.objectContaining({ level: "error", fields: expect.objectContaining({ stage: "lookup", status: "unconfirmed" }) })]);
    world.clock.now = new Date(world.clock.now.getTime() + 60 * minute);
    await run(world, scheduled(world.state.submission));
    expect(world.logs.filter((entry) => entry.event === "tax_submission_overdue")).toHaveLength(1);
    expect(world.state.submission.overdueLoggedAt).toEqual(new Date(t0.getTime() + 24 * 60 * minute));
  });
  test("a not-found answer that cannot be identified never rejects the submission", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "unreadable_body", providerStatusCode: 200 }, now: new Date(t0.getTime() + 2 * 60 * minute) });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission.status).toBe("unconfirmed");
  });
  test("an unreachable provider answers CHECK_INCONCLUSIVE and keeps the state", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "deadline", providerStatusCode: null } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state).toMatchObject({ submission: { status: "unconfirmed", nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) }, claimed: false, lock: { saleDocumentId: base.saleDocumentId, status: "in_doubt" } });
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_check_inconclusive", fields: expect.objectContaining({ trigger: "manual", stage: "deadline" }) }));
  });
  test("scheduled inconclusive checks log at info until the last one", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)) });
    await run(world, scheduled(world.state.submission));
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "tax_submission_check_inconclusive" }));
  });
  test("after 24 hours of inconclusive checks the lookups continue hourly with no end", async () => {
    const submission = { ...unconfirmedAt(new Date(t0.getTime() + 23 * 60 * minute + 30 * minute)) };
    const world = createWorld({ submission, now: new Date(t0.getTime() + 24 * 60 * minute) });
    expect(code(await run(world, scheduled(submission)))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission.nextCheckAt).toEqual(new Date(t0.getTime() + 25 * 60 * minute));
    expect(events(world)).not.toContain("tax_submission_checks_stopped");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "info", event: "tax_submission_check_inconclusive" }));
  });
  test("keeps looking up after a number mismatch instead of stopping", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: { outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.state.submission).toMatchObject({ status: "unconfirmed", nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
    expect(events(world)).not.toContain("tax_submission_checks_stopped");
  });
  test("Comprobar ahora on a submission another check holds answers CHECK_IN_PROGRESS without calling the provider", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), claimedElsewhere: true });
    expect(code(await run(world))).toBe("CHECK_IN_PROGRESS");
    expect(world.calls).not.toContain("lookup");
  });
  test("a submission of another order or company is not found", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)) });
    expect(code(await run(world, { ...manual(world), orderId: "other" as OrderId } as CheckTaxSubmissionInput))).toBe("SALE_DOCUMENT_NOT_FOUND");
    expect(code(await run(world, { ...manual(world), access: { ...access, country: "CO" } } as CheckTaxSubmissionInput))).toBe("INVOICING_UNAVAILABLE");
  });
  test("a scheduled check skips an order a seller holds and retries a minute later", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending"), seller: "holds" });
    const result = await run(world, scheduled(world.state.submission));
    expect(result).toMatchObject({ success: true, data: { kind: "deferred" } });
    expect(world.state).toMatchObject({ submission: { status: "unconfirmed" }, nextCheckAt: new Date(world.clock.now.getTime() + minute), claimed: false });
    expect(world.calls).toContain("lockOrder:skip");
    expect(world.calls).not.toContain("save:issued");
    expect(events(world)).toContain("tax_submission_check_deferred");
  });
  test("records the tax authority acceptance on an issued submission and stops checking once the XML is stored", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: new Date(t0.getTime() + 5000), amountsCheck: "matches" }), lookup: found("accepted", "ACEPTADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { taxAuthority: { kind: "accepted" }, nextCheckAt: null } } });
    expect(world.state.submission).toMatchObject({ taxAuthority: { kind: "accepted" }, nextCheckAt: null });
  });
  test("a tax authority check that keeps the order lock does not lock the order", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: t0 }), lookup: found("accepted", "ACEPTADO") });
    await run(world, scheduled(world.state.submission));
    expect(world.calls.filter((call) => call.startsWith("lockOrder") || call.startsWith("setLock"))).toEqual([]);
  });
  test("an issued submission that the tax authority rejects becomes rejected and releases the order", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: t0 }), lookup: found("rejected", "RECHAZADO POR SUNAT") });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "rejected", reason: "tax_authority_rejected", providerMessage: "RECHAZADO POR SUNAT" } } });
    expect(world.state.lock).toBeNull();
  });
  test("a submission voided by the tax authority stays issued and stops its checks", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ xmlStoredAt: t0 }), lookup: found("voided", "ANULADO") });
    await run(world);
    expect(world.state.submission).toMatchObject({ status: "issued", taxAuthority: { kind: "voided" }, nextCheckAt: null });
  });
  test("an issued submission without XML stores it on the next check", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ taxAuthority: { kind: "accepted", code: "05", description: "OK" } }) });
    expect(await run(world, scheduled(world.state.submission))).toMatchObject({ success: true, data: { submission: { xmlStoredAt: world.clock.now } } });
    expect(world.calls).not.toContain("lookup");
    expect(world.state.claimed).toBe(false);
  });
  test("an XML that still cannot be fetched is rescheduled and releases the claim", async () => {
    const world = createWorld({ submission: issuedTaxSubmission({ taxAuthority: { kind: "accepted", code: "05", description: "OK" } }), xml: "fail" });
    expect(await run(world, scheduled(world.state.submission))).toMatchObject({ success: true });
    expect(world.state).toMatchObject({ claimed: false, nextCheckAt: new Date(world.clock.now.getTime() + 5 * minute) });
  });
  test("an issued submission whose XML was never fetched logs the stop with xmlStored false after 3 days", async () => {
    const submission = issuedTaxSubmission({ taxAuthority: { kind: "accepted", code: "05", description: "OK" }, nextCheckAt: new Date(t0.getTime() + 71 * 60 * minute) });
    const world = createWorld({ submission, xml: "fail", now: new Date(t0.getTime() + 72 * 60 * minute) });
    await run(world, scheduled(submission));
    expect(world.state.submission.nextCheckAt).toBeNull();
    expect(world.logs).toContainEqual(expect.objectContaining({ event: "tax_submission_checks_stopped", fields: expect.objectContaining({ xmlStored: false, status: "issued" }) }));
  });
  test("a submission resolved from unconfirmed to issued gets its XML in the same check", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending", "REGISTRADO") });
    expect(await run(world)).toMatchObject({ success: true, data: { submission: { status: "issued", xmlStoredAt: world.clock.now } } });
    expect(world.calls.indexOf("xml")).toBeGreaterThan(world.calls.indexOf("save:issued"));
  });
  test("a concurrent issue answer that already resolved the submission makes the check return it unchanged", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    const claimed = world.state.submission;
    world.script.lookupHook = () => { world.state.submission = issuedTaxSubmission({ xmlStoredAt: t0, taxAuthority: { kind: "accepted", code: "05", description: "OK" } }); };
    const result = await run(world, scheduled(claimed));
    expect(result).toMatchObject({ success: true, data: { kind: "unchanged", submission: { status: "issued" } } });
    expect(world.calls).not.toContain("xml");
  });
  test("a failed result save is a persistence error and keeps the claim until its lease ends", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.deps = { ...world.deps, saveCheckResult: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } as never;
    const result = await checkTaxSubmission(manual(world), new AbortController().signal, world.deps);
    expect(code(result)).toBe("PERSISTENCE_UNAVAILABLE");
    expect(events(world)).toContain("tax_submission_result_not_saved");
    expect(world.calls).not.toContain("release");
    expect(world.calls).not.toContain("defer");
    expect(world.state.claimed).toBe(true);
  });
  test("a scheduled check whose result is not saved keeps its claim", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.deps = { ...world.deps, transaction: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "lock timeout" }) } as never;
    const result = await checkTaxSubmission(scheduled(world.state.submission), new AbortController().signal, world.deps);
    expect(code(result)).toBe("PERSISTENCE_UNAVAILABLE");
    expect(world.calls).not.toContain("release");
    expect(world.calls.filter((call) => call === "lookup")).toHaveLength(1);
  });
  test("a lookup that leaves the submission issued without XML keeps the claim until the XML step ends", async () => {
    const world = createWorld({ submission: unconfirmedAt(new Date(t0.getTime() + 5 * minute)), lookup: found("pending") });
    world.state.claimed = true;
    await run(world);
    expect(world.state.claimedAtXml).toBe(true);
    expect(world.calls.slice(world.calls.indexOf("save:issued"))).toEqual(expect.arrayContaining(["save:issued", "xml", "release"]));
    expect(world.calls.indexOf("xml")).toBeLessThan(world.calls.indexOf("release"));
    expect(world.state.claimed).toBe(false);
  });
  test("a found answer with another number on an issued submission without XML is rescheduled without fetching the XML", async () => {
    const world = createWorld({ submission: issuedTaxSubmission(), lookup: { outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 } });
    expect(code(await run(world))).toBe("CHECK_INCONCLUSIVE");
    expect(world.calls).not.toContain("xml");
    expect(world.state.claimed).toBe(false);
    expect(world.state.submission.nextCheckAt).not.toBeNull();
    expect(events(world)).not.toContain("tax_submission_checks_stopped");
    expect(world.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_check_inconclusive" }));
  });
  test("a rejected submission needs no check", async () => {
    const world = createWorld({ submission: { ...unconfirmedAt(t0), status: "rejected", rejectedAt: t0, reason: "provider_rejected", providerMessage: null, provider: null, nextCheckAt: null } as unknown as TaxSubmission });
    expect(code(await run(world))).toBe("NOTHING_TO_CHECK");
    expect(world.state.claimed).toBe(false);
  });
});
