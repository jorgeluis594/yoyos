import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { Receipt, ReceiptId, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { CheckReceiptError, CheckSummary, ClaimedReceipt } from "@core/src/features/invoicing/application/check-receipt";
import { runDueReceiptChecks, type RunDueReceiptChecksDependencies } from "@core/src/features/invoicing/application/run-due-receipt-checks";

type Script = Readonly<{
  /** Due receipts per company, claimed in order. */
  due: Record<string, number>;
  checkMs?: number;
  results?: (companyId: string, index: number) => Result<CheckSummary, CheckReceiptError>;
  failClaimFor?: string;
  /** The first receipt of every company is queued: the run publishes its event again. */
  queuedFirst?: boolean;
  republishFails?: boolean;
  passSequence?: number;
  budget?: Partial<RunDueReceiptChecksDependencies["budget"]>;
}>;

function world(script: Script) {
  const clock = { ms: 0 };
  const due = new Map(Object.entries(script.due));
  const checked: string[] = [];
  const sent: string[] = [];
  const released: string[] = [];
  const claims: string[] = [];
  const signals: AbortSignal[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  let listed: string[] = [];
  const receiptOf = (companyId: string, index: number) => ({ id: `${companyId}-${index}` as ReceiptId, companyId, orderId: "o" as OrderId, series: "B001" as Series, number: index as ReceiptNumber, status: script.queuedFirst && index === 0 ? "queued" : "unconfirmed" }) as unknown as ClaimedReceipt;
  const deps: RunDueReceiptChecksDependencies = {
    listCompaniesWithDueChecks: async () => { listed = Object.keys(script.due).filter((id) => (due.get(id) ?? 0) > 0).sort(); return ok(listed as never); },
    claimNextDueReceipt: async (companyId) => {
      claims.push(companyId);
      if (script.failClaimFor === companyId) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
      const left = due.get(companyId) ?? 0;
      if (left === 0) return ok(null);
      due.set(companyId, left - 1);
      return ok(receiptOf(companyId, script.due[companyId]! - left));
    },
    checkClaimed: async (companyId, receipt, signal) => {
      checked.push(`${companyId}`); signals.push(signal);
      clock.ms += script.checkMs ?? 100;
      return script.results ? script.results(companyId, checked.length - 1) : ok({ receipt: receipt as Receipt, kind: "resolved" });
    },
    republishClaimed: async (_companyId, receipt) => {
      sent.push(receipt.id); clock.ms += script.checkMs ?? 100;
      return script.republishFails ? err({ code: "EVENT_BUS_UNAVAILABLE", message: "down" }) : ok(null);
    },
    passSequence: () => script.passSequence ?? 0,
    budget: { startCutoffMs: 45_000, hardEndMs: 52_000, perCompanyPerRound: 5, ...script.budget },
    signalAfter: (ms) => AbortSignal.timeout(Math.max(1, ms)),
    log: { info: (f) => logs.push({ level: "info", event: f.event, fields: f }), warn: (f) => logs.push({ level: "warn", event: f.event, fields: f }), error: (f) => logs.push({ level: "error", event: f.event, fields: f }) },
    clock: () => new Date(clock.ms),
  };
  return { deps, checked, sent, released, claims, signals, logs, clock };
}
const run = (w: ReturnType<typeof world>, signal = new AbortController().signal) => runDueReceiptChecks(signal, w.deps);
const data = <T,>(result: Result<T, { code: string; message: string }>): T => { if (!result.success) throw new Error("expected success"); return result.data; };

describe("runDueReceiptChecks", () => {
  test("publishes the event again for claimed queued receipts, never sends them, and checks the rest", async () => {
    const w = world({ due: { a: 3 }, queuedFirst: true });
    const output = data(await run(w));
    expect(w.sent).toEqual(["a-0"]);
    expect(w.checked).toHaveLength(2);
    expect(output).toMatchObject({ checked: 3, sent: 1, resolved: 2, inconclusive: 0 });
  });
  test("logs a failed republication and keeps checking the rest", async () => {
    const w = world({ due: { a: 3 }, queuedFirst: true, republishFails: true });
    const output = data(await run(w));
    expect(w.checked).toHaveLength(2);
    expect(output).toMatchObject({ sent: 1, inconclusive: 1 });
    expect(w.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_delivery_not_published" }));
  });
  test("stops starting checks at the run budget and reports budgetExhausted", async () => {
    const w = world({ due: { a: 20 }, checkMs: 9_000 });
    const output = data(await run(w));
    expect(w.checked).toHaveLength(5);
    expect(output).toMatchObject({ checked: 5, budgetExhausted: true, companies: 1 });
    expect(w.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_checks_run", fields: expect.objectContaining({ budgetExhausted: true }) }));
  });
  test("caps every check's deadline so the run ends by the hard end", async () => {
    const w = world({ due: { a: 3 }, checkMs: 40_000, budget: { startCutoffMs: 45_000, hardEndMs: 52_000 } });
    await run(w);
    expect(w.checked).toHaveLength(2);
    expect(w.signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });
  test("stops when the job signal aborts", async () => {
    const controller = new AbortController();
    const w = world({ due: { a: 10 }, results: () => { controller.abort(); return ok({ receipt: {} as Receipt, kind: "resolved" }); } });
    const output = data(await run(w, controller.signal));
    expect(w.checked).toHaveLength(1);
    expect(output.budgetExhausted).toBe(true);
  });
  test("rotates the company that goes first on every run", async () => {
    const first = world({ due: { a: 1, b: 1, c: 1 }, passSequence: 0 });
    const second = world({ due: { a: 1, b: 1, c: 1 }, passSequence: 1 });
    await run(first); await run(second);
    expect(first.checked).toEqual(["a", "b", "c"]);
    expect(second.checked).toEqual(["b", "c", "a"]);
  });
  test("a company whose receipts are checked last in one run goes first in a later run", async () => {
    const last = world({ due: { a: 1, b: 1 }, passSequence: 0 });
    const next = world({ due: { a: 1, b: 1 }, passSequence: 1 });
    await run(last); await run(next);
    expect(last.checked.at(-1)).toBe("b");
    expect(next.checked[0]).toBe("b");
  });
  test("gives each company at most 5 checks per round and the unused budget to the others", async () => {
    const w = world({ due: { a: 12, b: 2 } });
    const output = data(await run(w));
    expect(w.checked.slice(0, 5)).toEqual(["a", "a", "a", "a", "a"]);
    expect(w.checked.slice(5, 7)).toEqual(["b", "b"]);
    expect(w.checked).toHaveLength(14);
    expect(output).toMatchObject({ checked: 14, resolved: 14 });
  });
  test("a company with no due receipt left is not claimed again in later rounds", async () => {
    const w = world({ due: { a: 7, b: 2 } });
    await run(w);
    expect(w.claims.filter((id) => id === "b")).toHaveLength(3);
  });
  test("a failing company does not stop the checks of the others", async () => {
    const w = world({ due: { a: 2, b: 2 }, failClaimFor: "a" });
    const output = data(await run(w));
    expect(w.checked).toEqual(["b", "b"]);
    expect(output.failedCompanies).toBe(1);
  });
  test("counts inconclusive, deferred and unchanged checks", async () => {
    const outcomes: Array<Result<CheckSummary, CheckReceiptError>> = [
      err({ code: "CHECK_INCONCLUSIVE", message: "x" }), ok({ receipt: {} as Receipt, kind: "deferred" }), ok({ receipt: {} as Receipt, kind: "updated" }), err({ code: "NOTHING_TO_CHECK", message: "x" }),
    ];
    const w = world({ due: { a: 4 }, results: (_company, index) => outcomes[index]! });
    expect(data(await run(w))).toMatchObject({ checked: 4, inconclusive: 1, deferredLocked: 1, resolved: 0 });
  });
  test("a failed company listing fails the run", async () => {
    const w = world({ due: { a: 1 } });
    const result = await runDueReceiptChecks(new AbortController().signal, { ...w.deps, listCompaniesWithDueChecks: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) });
    expect(result.success).toBe(false);
  });
});
