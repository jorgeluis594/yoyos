import { describe, expect, test } from "vitest";
import { issueReceipt, type IssueReceiptInput } from "@core/src/features/invoicing/application/issue-receipt";
import { access, createWorld, profile, digestOf, paidOrder, receiptId, type World } from "@core/src/features/invoicing/application/receipt-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";

const inputOf = (world: World, overrides: Partial<IssueReceiptInput> = {}): IssueReceiptInput =>
  ({ receiptId: receiptId(), orderId: "order-1" as OrderId, receiptKind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" },
    expectedDigest: digestOf(world.state.order), ...overrides });
const issue = (world: World, overrides: Partial<IssueReceiptInput> = {}, country = "PE") => issueReceipt(inputOf(world, overrides), { ...access, country }, world.deps);
const stored = (world: World, id = receiptId()) => world.state.receipts.get(id);
const code = (result: { success: boolean; error?: { code: string } }) => result.success ? "ok" : result.error?.code;

describe("issueReceipt", () => {
  test("stores the document queued with its number and answers without calling the provider", async () => {
    const world = createWorld();
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "queued", series: "B001", number: 124, requestedAt: world.clock.now, nextCheckAt: world.clock.now, lastSentAt: null,
      overdueLoggedAt: null, pdfSource: "own", totals: { taxable: { amount: 75.42 }, tax: { amount: 13.58 }, total: { amount: 89 } } } } });
    expect(stored(world)?.receipt.status).toBe("queued");
    expect(world.state.order.receiptLock).toEqual({ receiptId: receiptId(), status: "in_doubt" });
    expect(world.state.next.consumer).toBe(125);
    expect(world.calls.filter((call) => call === "tx:issue")).toHaveLength(1);
    expect(world.logs.map((entry) => entry.event)).toContain("electronic_receipt_created");
  });
  test("publishes receipt created after commit and still succeeds when publishing fails", async () => {
    const world = createWorld();
    expect(code(await issue(world))).toBe("ok");
    expect(world.published).toEqual([{ companyId: "company-1", receiptId: receiptId() }]);
    expect(world.calls.indexOf("publish")).toBeGreaterThan(world.calls.indexOf("setLock:in_doubt"));
    const failing = createWorld();
    failing.script.publishFailure = true;
    expect(code(await issue(failing))).toBe("ok");
    expect(stored(failing)?.receipt).toMatchObject({ status: "queued", nextCheckAt: failing.clock.now });
    expect(failing.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "electronic_receipt_delivery_not_published", fields: expect.objectContaining({ errorCode: "EVENT_BUS_UNAVAILABLE" }) }));
  });
  test("a refused or replayed issue publishes nothing", async () => {
    const refused = createWorld({ order: paidOrder({ cancelled: true }) });
    expect(code(await issue(refused))).toBe("ORDER_CANCELLED");
    expect(refused.published).toEqual([]);
    const world = createWorld();
    await issue(world);
    await issue(world);
    expect(world.published).toHaveLength(1);
  });
  test("freezes the issuer's trade name and fiscal address in the document", async () => {
    const world = createWorld();
    await issue(world);
    expect(stored(world)?.document.issuer).toEqual({ taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "Kira Store", address: "Av. Larco 123", establishmentCode: "0000" });
  });
  test("freezes a missing trade name as null", async () => {
    const world = createWorld({ profile: { ...profile, issuer: { ...profile.issuer, tradeName: null } } });
    await issue(world);
    expect(stored(world)?.document.issuer).toMatchObject({ tradeName: null, address: "Av. Larco 123" });
  });
  test("a receipt id that exists in another company answers RECEIPT_ID_CONFLICT", async () => {
    const world = createWorld();
    world.script.insertFailure = "RECEIPT_ID_CONFLICT";
    expect(code(await issue(world))).toBe("RECEIPT_ID_CONFLICT");
    expect(world.state.next.consumer).toBe(124);
  });
  test("a receipt id that belongs to another order of the company answers RECEIPT_ID_CONFLICT", async () => {
    const world = createWorld();
    await issue(world);
    expect(code(await issue(world, { orderId: "order-2" as OrderId }))).toBe("RECEIPT_ID_CONFLICT");
  });
  test("a replay with the same receipt id returns the stored document in its current status", async () => {
    const world = createWorld();
    await issue(world);
    const row = stored(world)!;
    world.state.receipts.set(row.receipt.id, { ...row, receipt: { ...row.receipt, status: "unconfirmed", unconfirmedAt: world.clock.now } as typeof row.receipt });
    const again = await issue(world);
    expect(again).toMatchObject({ success: true, data: { receipt: { status: "unconfirmed", number: 124 } } });
    expect(world.state.next.consumer).toBe(125);
    expect(world.calls.filter((call) => call === "tx:issue")).toHaveLength(1);
  });
  test("a replay racing its first request returns the stored document and takes no number", async () => {
    const first = createWorld();
    await issue(first);
    const committed = stored(first)!;
    const world = createWorld();
    // The first request commits while this one waits for the order row: its receipt is there once the lock is taken.
    world.script.afterOrderLock = () => { world.script.afterOrderLock = null; world.state.receipts.set(committed.receipt.id, committed); };
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "queued", number: 124 } } });
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.receipts.size).toBe(1);
  });
  test("refuses another receipt id while the order has a document", async () => {
    const world = createWorld();
    await issue(world);
    expect(code(await issue(world, { receiptId: receiptId("2") }))).toBe("ORDER_HAS_RECEIPT");
    expect(world.state.next.consumer).toBe(125);
    expect(world.state.receipts.size).toBe(1);
  });
  test("refuses an order that already has a rejected receipt", async () => {
    const world = createWorld();
    await issue(world);
    const row = stored(world)!;
    world.state.receipts.set(row.receipt.id, { ...row, receipt: { ...row.receipt, status: "rejected", rejectedAt: world.clock.now, issuedAt: null, reason: "provider_rejected", providerMessage: null, provider: null } as typeof row.receipt });
    world.state.order = { ...world.state.order, receiptLock: null };
    expect(code(await issue(world, { receiptId: receiptId("2") }))).toBe("ORDER_HAS_RECEIPT");
    expect(world.state.next.consumer).toBe(125);
  });
  test("refuses a cancelled order without taking a number", async () => {
    const world = createWorld({ order: paidOrder({ cancelled: true }) });
    expect(code(await issue(world))).toBe("ORDER_CANCELLED");
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.order.receiptLock).toBeNull();
  });
  test("answers order changed with the fresh preview when the digest differs", async () => {
    const world = createWorld();
    const result = await issue(world, { expectedDigest: "stale" });
    expect(result).toMatchObject({ success: false, error: { code: "ORDER_CHANGED", preview: { digest: digestOf(world.state.order), totals: { total: { amount: 89 } } } } });
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.next.consumer).toBe(124);
  });
  test("issues for an order without delivery and one with payments pending", async () => {
    for (const change of [{ delivery: null }, { paymentStatus: "pending" }]) {
      const world = createWorld({ order: paidOrder(change as never) });
      expect((await issue(world)).success).toBe(true);
    }
  });
  test("refuses when the company has no fiscal profile and calls nothing", async () => {
    const world = createWorld({ profile: null });
    expect(code(await issue(world))).toBe("PROFILE_INCOMPLETE");
    expect(world.calls).not.toContain("tx:issue");
  });
  test("a not connected business takes no number", async () => {
    const world = createWorld({ profile: { ...profile, connected: false } });
    expect(code(await issue(world))).toBe("TOKEN_REFUSED");
    expect(world.calls).not.toContain("tx:issue");
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.order.receiptLock).toBeNull();
    expect(world.logs.find((entry) => entry.event === "electronic_receipt_not_connected")?.fields).toMatchObject({ companyId: access.companyId, orderId: "order-1", receiptKind: "consumer" });
    expect(world.logs.some((entry) => entry.level === "error")).toBe(false);
  });
  test("a replayed receipt id still returns the stored document when the profile is not connected", async () => {
    const world = createWorld();
    await issue(world);
    world.state.profile = { ...profile, connected: false };
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "queued", number: 124 } } });
  });
  test("refuses an order the rules do not allow, and a boleta above S/ 700.00 without a buyer", async () => {
    const empty = createWorld({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) });
    expect(code(await issueReceipt(inputOf(createWorld()), access, empty.deps))).toBe("NOTHING_TO_INVOICE");
    const big = createWorld({ order: paidOrder({ total: { amount: 700.01, currency: "PEN" }, items: [{ ...paidOrder().items[0]!, unitPrice: { amount: 700.01, currency: "PEN" }, subtotal: { amount: 700.01, currency: "PEN" } }] }) });
    expect(code(await issue(big, { expectedDigest: digestOf(big.state.order) }))).toBe("INVALID_BUYER");
    expect(big.state.next.consumer).toBe(124);
  });
  test("answers INVOICING_UNAVAILABLE for a company outside Peru", async () => {
    const world = createWorld();
    expect(code(await issue(world, {}, "CO"))).toBe("INVOICING_UNAVAILABLE");
    expect(world.calls).toEqual([]);
  });
});
