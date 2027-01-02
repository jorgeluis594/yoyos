import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { noteFulfillment, type NoteFulfillmentDependencies } from "@core/src/features/orders/application/note-fulfillment";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";

const orderId = "order-1" as OrderId;
const input = { companyId: "company-1" as CompanyId, orderId, attended: true };

/** The request of one order, as the repository keeps it. */
function world(options: Readonly<{ inStore?: boolean; since?: Date | null }> = {}) {
  let state: string | null = null;
  const publishDocumentDue = vi.fn(async () => ok(undefined));
  const deps: NoteFulfillmentDependencies = {
    findAutomaticIssueSince: async () => ok(options.since === undefined ? new Date("2026-12-01T00:00:00Z") : options.since),
    isInStore: async () => ok(options.inStore ?? false),
    insertDocumentRequest: async (request) => { if (state !== null) return ok(false); state = request.state; return ok(true); },
    markDocumentRequestDue: async (request) => { if (state !== "waiting") return ok(false); state = request.state; return ok(true); },
    publishDocumentDue, afterCommit: (observe) => observe(), log: { info: vi.fn(), warn: vi.fn() }, clock: () => new Date(),
  };
  return { deps, state: () => state, publishDocumentDue };
}
const delivered = { ...input, deliveredNow: true, completedNow: false };
const paid = { ...input, deliveredNow: false, completedNow: true };

describe("noteFulfillment", () => {
  test("a request is due when the order is delivered and paid, whichever comes last", async () => {
    const paidFirst = world();
    await noteFulfillment({ ...input, deliveredNow: true, completedNow: true }, paidFirst.deps);
    expect(paidFirst.state()).toBe("due");
    expect(paidFirst.publishDocumentDue).toHaveBeenCalledTimes(1);

    const paidLast = world();
    await noteFulfillment(delivered, paidLast.deps);
    expect(paidLast.state()).toBe("waiting");
    expect(paidLast.publishDocumentDue).not.toHaveBeenCalled();
    await noteFulfillment(paid, paidLast.deps);
    expect(paidLast.state()).toBe("due");
    expect(paidLast.publishDocumentDue).toHaveBeenCalledWith({ companyId: "company-1", orderId });
  });

  test("an in-store sale leaves no request", async () => {
    const store = world({ inStore: true });
    await noteFulfillment({ ...input, deliveredNow: true, completedNow: true }, store.deps);
    expect(store.state()).toBeNull();
  });

  test("with the setting off nothing is written on delivery, and the payment of a waiting order skips it", async () => {
    const off = world({ since: null });
    await noteFulfillment(delivered, off.deps);
    expect(off.state()).toBeNull();

    const waiting = world();
    await noteFulfillment(delivered, waiting.deps);
    await noteFulfillment(paid, { ...waiting.deps, findAutomaticIssueSince: async () => ok(null) });
    expect(waiting.state()).toBe("skipped");
    expect(waiting.publishDocumentDue).not.toHaveBeenCalled();
  });

  test("a payment of an order without a request writes nothing", async () => {
    const none = world();
    await noteFulfillment(paid, none.deps);
    expect(none.state()).toBeNull();
    expect(none.publishDocumentDue).not.toHaveBeenCalled();
  });
});
