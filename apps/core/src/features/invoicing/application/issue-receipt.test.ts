import { describe, expect, test } from "vitest";
import { issueReceipt, type IssueReceiptInput } from "@core/src/features/invoicing/application/issue-receipt";
import type { SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import { access, createWorld, profile, digestOf, issuedOutcome, paidOrder, receiptId, type World } from "@core/src/features/invoicing/application/receipt-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";

const inputOf = (world: World, overrides: Partial<IssueReceiptInput> = {}): IssueReceiptInput =>
  ({ receiptId: receiptId(), orderId: "order-1" as OrderId, receiptKind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" },
    expectedDigest: digestOf(world.state.order), ...overrides });
const issue = (world: World, overrides: Partial<IssueReceiptInput> = {}, country = "PE") => issueReceipt(inputOf(world, overrides), { ...access, country }, world.deps);
const stored = (world: World, id = receiptId()) => world.state.receipts.get(id);
const code = (result: { success: boolean; error?: { code: string } }) => result.success ? "ok" : result.error?.code;

describe("issueReceipt", () => {
  test("issues a boleta and stores series, number, base, IGV, total, hash, QR, file links, the provider's answer and the XML", async () => {
    const world = createWorld();
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "issued", series: "B001", number: 124, xmlStoredAt: world.clock.now, amountsCheck: "matches",
      totals: { taxable: { amount: 75.42 }, tax: { amount: 13.58 }, total: { amount: 89 } },
      provider: { hash: "abc=", qr: "qr-data", files: { pdf: "https://files.test/b001-124.pdf", xml: "https://files.test/b001-124.xml" } }, taxAuthority: { code: "01" } } } });
    expect(world.state.order.receiptLock).toEqual({ receiptId: receiptId(), status: "issued" });
    expect(world.calls).toEqual(expect.arrayContaining(["tx:issue", "send", "tx:outcome", "xml"]));
    expect(world.logs.map((entry) => entry.event)).toContain("electronic_receipt_issued");
  });
  test("an XML that cannot be fetched after issuing keeps the receipt issued and schedules a check in 5 minutes", async () => {
    const world = createWorld();
    world.script.xml = "fail";
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "issued", xmlStoredAt: null, nextCheckAt: new Date(world.clock.now.getTime() + 5 * 60_000) } } });
  });
  test("leaves the XML to the check when the send used up the request budget", async () => {
    const world = createWorld();
    world.script.send = async () => { world.advance(27_500); return issuedOutcome; };
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "issued", xmlStoredAt: null } } });
    expect(world.calls).not.toContain("xml");
  });
  test("a slow Tx1 shortens the send deadline so the answer stays within 28 seconds", async () => {
    const fast = createWorld();
    await issue(fast);
    expect(fast.script.signalMs[0]).toBe(22_000);
    const slow = createWorld();
    slow.script.txMs.issue = 10_000;
    await issue(slow);
    expect(slow.script.signalMs[0]).toBe(14_000);
    expect(slow.script.signalMs[0]! + 10_000 + 4_000).toBeLessThanOrEqual(28_000);
  });
  test("records the attempt as pending with its number before calling the provider", async () => {
    const world = createWorld();
    let seen: unknown;
    world.script.send = async () => { seen = { receipt: stored(world)?.receipt.status, number: stored(world)?.receipt.number, lock: world.state.order.receiptLock?.status }; return issuedOutcome; };
    await issue(world);
    expect(seen).toEqual({ receipt: "pending", number: 124, lock: "in_doubt" });
  });
  test("keeps the issuer's RUC, razón social and establishment code it was issued with", async () => {
    const world = createWorld();
    await issue(world);
    expect(stored(world)?.document.issuer).toEqual({ taxId: "20601234567", legalName: "Kira Store SAC", establishmentCode: "0000" });
  });
  test("a receipt id that exists in another company answers RECEIPT_ID_CONFLICT", async () => {
    const world = createWorld();
    world.script.insertFailure = "RECEIPT_ID_CONFLICT";
    expect(code(await issue(world))).toBe("RECEIPT_ID_CONFLICT");
    expect(world.calls).not.toContain("send");
    expect(world.state.next.consumer).toBe(124);
  });
  test("a receipt id that belongs to another order of the company answers RECEIPT_ID_CONFLICT", async () => {
    const world = createWorld();
    await issue(world);
    expect(code(await issue(world, { orderId: "order-2" as OrderId }))).toBe("RECEIPT_ID_CONFLICT");
  });
  test("a Tx2 that cannot take the order lock within 2 seconds leaves the receipt pending for recovery", async () => {
    const world = createWorld();
    world.script.send = async () => { world.script.fail.add("lockOrder"); return issuedOutcome; };
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "pending", number: 124 } } });
    expect(stored(world)?.receipt.status).toBe("pending");
    expect(world.state.order.receiptLock?.status).toBe("in_doubt");
    expect(world.logs.map((entry) => entry.event)).toContain("electronic_receipt_result_not_saved");
    expect(world.calls).not.toContain("xml");
  });
  test("returns the stored attempt when the same receipt id is sent again", async () => {
    const world = createWorld();
    await issue(world);
    const again = await issue(world);
    expect(again).toMatchObject({ success: true, data: { receipt: { status: "issued", number: 124 } } });
    expect(world.calls.filter((call) => call === "send")).toHaveLength(1);
  });
  test("refuses another receipt id while the order has a live receipt", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "unknown", stage: "deadline", providerStatusCode: null });
    await issue(world);
    expect(code(await issue(world, { receiptId: receiptId("2") }))).toBe("RECEIPT_ALREADY_LIVE");
    expect(world.calls.filter((call) => call === "send")).toHaveLength(1);
  });
  test("refuses with ORDER_CHANGED and the fresh preview when the digest differs", async () => {
    const world = createWorld();
    const result = await issue(world, { expectedDigest: "stale" });
    expect(result).toMatchObject({ success: false, error: { code: "ORDER_CHANGED", preview: { digest: digestOf(world.state.order), totals: { total: { amount: 89 } } } } });
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.next.consumer).toBe(124);
  });
  test("issues for an order without delivery, a cancelled one and one with payments pending", async () => {
    for (const change of [{ delivery: null }, { cancelled: true }, { delivery: null, cancelled: true }]) {
      const world = createWorld({ order: paidOrder(change) });
      const result = await issue(world);
      expect(result.success).toBe(true);
      expect(world.calls).toContain("send");
    }
  });
  test("refuses when the company has no fiscal profile and calls nothing", async () => {
    const world = createWorld({ profile: null });
    expect(code(await issue(world))).toBe("PROFILE_INCOMPLETE");
    expect(world.calls).not.toContain("tx:issue");
    expect(world.calls).not.toContain("send");
  });
  test("a profile not connected at the provider answers TOKEN_REFUSED and takes no number", async () => {
    const world = createWorld({ profile: { ...profile, connected: false } });
    expect(code(await issue(world))).toBe("TOKEN_REFUSED");
    expect(world.calls).not.toContain("tx:issue");
    expect(world.calls).not.toContain("send");
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.order.receiptLock).toBeNull();
    expect(world.logs.find((entry) => entry.event === "electronic_receipt_not_connected")?.fields).toMatchObject({ companyId: access.companyId, orderId: "order-1", receiptKind: "consumer" });
    expect(world.logs.some((entry) => entry.level === "error")).toBe(false);
  });
  test("a replayed receipt id still returns the stored attempt when the profile is not connected", async () => {
    const world = createWorld();
    await issue(world);
    world.state.profile = { ...profile, connected: false };
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "issued", number: 124 } } });
    expect(world.calls.filter((call) => call === "send")).toHaveLength(1);
  });
  test("refuses an order the rules do not allow, and a boleta above S/ 700.00 without a buyer", async () => {
    const empty = createWorld({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) });
    expect(code(await issueReceipt(inputOf(createWorld()), access, empty.deps))).toBe("NOTHING_TO_INVOICE");
    const big = createWorld({ order: paidOrder({ total: { amount: 700.01, currency: "PEN" }, items: [{ ...paidOrder().items[0]!, unitPrice: { amount: 700.01, currency: "PEN" }, subtotal: { amount: 700.01, currency: "PEN" } }] }) });
    expect(code(await issue(big, { expectedDigest: digestOf(big.state.order) }))).toBe("INVALID_BUYER");
    expect(big.calls).not.toContain("send");
  });
  test("a refused token deletes the attempt and gives the number back", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "token_refused", probe: "status_code" });
    expect(code(await issue(world))).toBe("TOKEN_REFUSED");
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.order.receiptLock).toBeNull();
    expect(world.logs.find((entry) => entry.event === "electronic_receipt_token_refused")?.fields).toMatchObject({ numberReturned: true, probe: "status_code" });
  });
  test("a failure before reaching the provider deletes the attempt and gives the number back", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "not_reached", stage: "connection" });
    expect(code(await issue(world))).toBe("PROVIDER_UNREACHABLE");
    expect(world.state.receipts.size).toBe(0);
    expect(world.state.next.consumer).toBe(124);
    expect(world.state.order.receiptLock).toBeNull();
  });
  test("keeps the gap when another issue took the next number before the token was refused", async () => {
    const world = createWorld();
    world.script.send = async () => { world.state.next.consumer = 126; return { outcome: "token_refused", probe: "account_check" }; };
    expect(code(await issue(world))).toBe("TOKEN_REFUSED");
    expect(world.state.next.consumer).toBe(126);
    expect(world.logs.find((entry) => entry.event === "electronic_receipt_token_refused")?.fields).toMatchObject({ numberReturned: false });
  });
  test("a deadline after sending leaves the receipt unconfirmed and the order locked", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "unknown", stage: "deadline", providerStatusCode: null });
    const result = await issue(world);
    expect(result).toMatchObject({ success: true, data: { receipt: { status: "unconfirmed", number: 124, nextCheckAt: new Date(world.clock.now.getTime() + 5 * 60_000) } } });
    expect(world.state.order.receiptLock?.status).toBe("in_doubt");
    expect(world.calls).not.toContain("xml");
  });
  test("an answer with another number leaves the receipt unconfirmed with its checks stopped", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "unknown", stage: "number_mismatch", providerStatusCode: 200 });
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "unconfirmed", nextCheckAt: null } } });
  });
  test("a rejection by the provider stores the verbatim message and releases the order", async () => {
    const world = createWorld();
    const rejection: SendOutcome = { outcome: "rejected", reason: "provider_rejected", providerMessage: "El RUC del cliente no existe", provider: null, providerStatusCode: 200 };
    world.script.send = async () => rejection;
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "rejected", reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" } } });
    expect(world.state.order.receiptLock).toBeNull();
  });
  test("a duplicated number is rejected with its own reason", async () => {
    const world = createWorld();
    world.script.send = async () => ({ outcome: "rejected", reason: "duplicate_number", providerMessage: "duplicado", provider: null, providerStatusCode: 200 });
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "rejected", reason: "duplicate_number" } } });
  });
  test("a failed result save leaves the receipt pending for recovery", async () => {
    const world = createWorld();
    world.script.send = async () => { world.script.fail.add("save"); return issuedOutcome; };
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "pending" } } });
    expect(stored(world)?.receipt.status).toBe("pending");
  });
  test("a late Tx2 still records a definitive answer after the recovery check made the receipt unconfirmed", async () => {
    const world = createWorld();
    world.script.send = async () => {
      const row = stored(world)!;
      world.state.receipts.set(row.receipt.id, { ...row, receipt: { ...row.receipt, status: "unconfirmed", unconfirmedAt: world.clock.now } as typeof row.receipt });
      return issuedOutcome;
    };
    expect(await issue(world)).toMatchObject({ success: true, data: { receipt: { status: "issued" } } });
  });
  test("answers INVOICING_UNAVAILABLE for a company outside Peru", async () => {
    const world = createWorld();
    expect(code(await issue(world, {}, "CO"))).toBe("INVOICING_UNAVAILABLE");
    expect(world.calls).toEqual([]);
  });
});
