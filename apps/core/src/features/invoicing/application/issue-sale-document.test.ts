import { describe, expect, test } from "vitest";
import { issueSaleDocument, type IssueSaleDocumentInput } from "@core/src/features/invoicing/application/issue-sale-document";
import { access, createWorld, profile, digestOf, paidOrder, saleDocumentId, type World } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";

const inputOf = (world: World, overrides: Partial<IssueSaleDocumentInput> = {}): IssueSaleDocumentInput =>
  ({ saleDocumentId: saleDocumentId(), orderId: "order-1" as OrderId, kind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" },
    expectedDigest: digestOf(world.state.order), ...overrides });
const issue = (world: World, overrides: Partial<IssueSaleDocumentInput> = {}, country = "PE") => issueSaleDocument(inputOf(world, overrides), { ...access, country }, world.deps);
const stored = (world: World, id = saleDocumentId()) => world.state.submissions.get(id);
const code = (result: { success: boolean; error?: { code: string } }) => result.success ? "ok" : result.error?.code;

describe("issueSaleDocument", () => {
  test("stores the document queued with its number and answers without calling the provider", async () => {
    const world = createWorld();
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { submission: { status: "queued", nextCheckAt: world.clock.now, lastSentAt: null, overdueLoggedAt: null,
      document: { series: "B001", number: 124, requestedAt: world.clock.now, pdfSource: "own", totals: { taxable: { amount: 75.42 }, tax: { amount: 13.58 }, total: { amount: 89 } } } } } });
    expect(stored(world)?.submission.status).toBe("queued");
    expect(world.state.order.taxSubmissionLock).toEqual({ saleDocumentId: saleDocumentId(), status: "in_doubt" });
    expect(world.state.next.consumer).toBe(125);
    expect(world.calls.filter((call) => call === "tx:issue")).toHaveLength(1);
    expect(world.logs).toContainEqual(expect.objectContaining({ event: "sale_document_issued", fields: expect.objectContaining({ orderId: expect.anything(), saleDocumentId: saleDocumentId(), kind: "consumer", series: expect.anything(), number: expect.anything(), durationMs: expect.any(Number) }) }));
    expect(world.logs.map((entry) => entry.event)).not.toContain("tax_submission_queued");
  });
  test("publishes submission created after commit and still succeeds when publishing fails", async () => {
    const world = createWorld();
    expect(code(await issue(world))).toBe("ok");
    expect(world.published).toEqual([{ companyId: "company-1", saleDocumentId: saleDocumentId() }]);
    expect(world.calls.indexOf("publish")).toBeGreaterThan(world.calls.indexOf("setLock:in_doubt"));
    const failing = createWorld();
    failing.script.publishFailure = true;
    expect(code(await issue(failing))).toBe("ok");
    expect(stored(failing)?.submission).toMatchObject({ status: "queued", nextCheckAt: failing.clock.now });
    expect(failing.logs).toContainEqual(expect.objectContaining({ level: "warn", event: "tax_submission_delivery_not_published", fields: expect.objectContaining({ errorCode: "EVENT_BUS_UNAVAILABLE" }) }));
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
  test("a submission id that exists in another company answers DOCUMENT_ID_CONFLICT", async () => {
    const world = createWorld();
    world.script.insertFailure = "DOCUMENT_ID_CONFLICT";
    expect(code(await issue(world))).toBe("DOCUMENT_ID_CONFLICT");
    expect(world.state.next.consumer).toBe(124);
  });
  test("a submission id that belongs to another order of the company answers DOCUMENT_ID_CONFLICT", async () => {
    const world = createWorld();
    await issue(world);
    expect(code(await issue(world, { orderId: "order-2" as OrderId }))).toBe("DOCUMENT_ID_CONFLICT");
  });
  test("a replay with the same submission id returns the stored document in its current status", async () => {
    const world = createWorld();
    await issue(world);
    const row = stored(world)!;
    world.state.submissions.set(row.submission.saleDocumentId, { ...row, submission: { ...row.submission, status: "unconfirmed", unconfirmedAt: world.clock.now } as typeof row.submission });
    const again = await issue(world);
    expect(again).toMatchObject({ success: true, data: { submission: { status: "unconfirmed", document: { number: 124 } } } });
    expect(world.state.next.consumer).toBe(125);
    expect(world.calls.filter((call) => call === "tx:issue")).toHaveLength(1);
  });
  test("a replay racing its first request returns the stored document and takes no number", async () => {
    const first = createWorld();
    await issue(first);
    const committed = stored(first)!;
    const world = createWorld();
    // The first request commits while this one waits for the order row: its submission is there once the lock is taken.
    world.script.afterOrderLock = () => { world.script.afterOrderLock = null; world.state.submissions.set(committed.submission.saleDocumentId, committed); };
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { submission: { status: "queued", document: { number: 124 } } } });
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.submissions.size).toBe(1);
  });
  test("refuses another submission id while the order has a document", async () => {
    const world = createWorld();
    await issue(world);
    expect(code(await issue(world, { saleDocumentId: saleDocumentId("2") }))).toBe("ORDER_HAS_TAX_DOCUMENT");
    expect(world.state.next.consumer).toBe(125);
    expect(world.state.submissions.size).toBe(1);
  });
  test("refuses an order that already has a rejected submission", async () => {
    const world = createWorld();
    await issue(world);
    const row = stored(world)!;
    world.state.submissions.set(row.submission.saleDocumentId, { ...row, submission: { ...row.submission, status: "rejected", rejectedAt: world.clock.now, issuedAt: null, reason: "provider_rejected", providerMessage: null, provider: null } as typeof row.submission });
    world.state.order = { ...world.state.order, taxSubmissionLock: null };
    expect(code(await issue(world, { saleDocumentId: saleDocumentId("2") }))).toBe("ORDER_HAS_TAX_DOCUMENT");
    expect(world.state.next.consumer).toBe(125);
  });
  test("refuses a cancelled order without taking a number", async () => {
    const world = createWorld({ order: paidOrder({ cancelled: true }) });
    expect(code(await issue(world))).toBe("ORDER_CANCELLED");
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.submissions.size).toBe(0);
    expect(world.state.order.taxSubmissionLock).toBeNull();
  });
  test("answers order changed with the fresh preview when the digest differs", async () => {
    const world = createWorld();
    const result = await issue(world, { expectedDigest: "stale" });
    expect(result).toMatchObject({ success: false, error: { code: "ORDER_CHANGED", preview: { digest: digestOf(world.state.order), totals: { total: { amount: 89 } } } } });
    expect(world.state.submissions.size).toBe(0);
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
    expect(world.state.submissions.size).toBe(0);
    expect(world.state.order.taxSubmissionLock).toBeNull();
    expect(world.logs.find((entry) => entry.event === "tax_submission_not_connected")?.fields).toMatchObject({ companyId: access.companyId, orderId: "order-1", kind: "consumer" });
    expect(world.logs.some((entry) => entry.level === "error")).toBe(false);
  });
  test("a replayed submission id still returns the stored document when the profile is not connected", async () => {
    const world = createWorld();
    await issue(world);
    world.state.profile = { ...profile, connected: false };
    expect(await issue(world)).toMatchObject({ success: true, data: { submission: { status: "queued", document: { number: 124 } } } });
  });
  test("refuses an order the rules do not allow, and a boleta above S/ 700.00 without a buyer", async () => {
    const empty = createWorld({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) });
    expect(code(await issueSaleDocument(inputOf(createWorld()), access, empty.deps))).toBe("NOTHING_TO_INVOICE");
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
