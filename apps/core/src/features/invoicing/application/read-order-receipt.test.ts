import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { readOrderReceipt, readReceiptCard, type ReadReceiptCardDeps, type ReceiptCardRow } from "@core/src/features/invoicing/application/read-order-receipt";
import { access, money, paidOrder, fakeRules, profile } from "@core/src/features/invoicing/application/receipt-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ReceiptId, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";

const row = (status: ReceiptCardRow["status"]): ReceiptCardRow => ({ id: "r1" as ReceiptId, receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, status,
  requestedAt: new Date(), issuedAt: status === "issued" ? new Date() : null, totals: { taxable: money(75.42), tax: money(13.58), total: money(89) }, taxAuthority: null, nextCheckAt: null,
  rejection: status === "rejected" ? { reason: "provider_rejected", providerMessage: null } : null, buyer: { kind: "anonymous" } });
function setup(latest: ReceiptCardRow | null, order = paidOrder(), hasProfile = true) {
  const calls: string[] = [];
  const deps: ReadReceiptCardDeps = {
    countryOf: (country) => country === "PE" ? fakeRules : null,
    findLatestReceiptCard: async () => { calls.push("card"); return ok(latest); },
    findFiscalProfile: async () => { calls.push("profile"); return ok(hasProfile ? profile : null); },
    findOrderForReceipt: async () => { calls.push("order"); return ok(order); },
  };
  return { deps, calls };
}
const orderId = "order-1" as OrderId;

describe("order receipt card", () => {
  test("a company outside Peru gets an unavailable card and reads nothing", async () => {
    const { deps, calls } = setup(null);
    expect(await readOrderReceipt({ order: paidOrder() }, { ...access, country: "CO" }, deps)).toEqual({ success: true, data: { kind: "unavailable" } });
    expect(calls).toEqual([]);
  });
  test("an order without attempts and without a profile asks to configure invoicing", async () => {
    expect(await readOrderReceipt({ order: paidOrder() }, access, setup(null, paidOrder(), false).deps)).toEqual({ success: true, data: { kind: "no_profile" } });
  });
  test("an order without delivery or cancelled or unpaid is not blocked, and one without amount is", async () => {
    expect(await readOrderReceipt({ order: paidOrder({ delivery: null, cancelled: true }) }, access, setup(null).deps)).toEqual({ success: true, data: { kind: "none", blocking: null } });
    expect(await readOrderReceipt({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) }, access, setup(null).deps)).toEqual({ success: true, data: { kind: "none", blocking: "nothing_to_invoice" } });
  });
  test("the loader reads the card from the order it already has, without reading the order again", async () => {
    const { deps, calls } = setup(null);
    await readOrderReceipt({ order: paidOrder() }, access, deps);
    expect(calls).not.toContain("order");
  });
  test("the refresh of a live receipt runs one query: no order, no profile", async () => {
    const { deps, calls } = setup(row("unconfirmed"));
    expect(await readReceiptCard({ orderId }, access, deps)).toMatchObject({ success: true, data: { kind: "attempt", blocking: null } });
    expect(calls).toEqual(["card"]);
  });
  test("a rejected attempt reads the order to know whether it can be issued again", async () => {
    const { deps, calls } = setup(row("rejected"));
    expect(await readReceiptCard({ orderId }, access, deps)).toMatchObject({ success: true, data: { kind: "attempt", receipt: { status: "rejected" }, blocking: null } });
    expect(calls).toEqual(["card", "order"]);
  });
});
