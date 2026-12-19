import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { readOrderSaleDocuments, readSaleDocumentCard, type ReadSaleDocumentCardDeps, type SaleDocumentCardRow, type SalesNoteCardRow } from "@core/src/features/invoicing/application/read-order-sale-documents";
import { access, money, paidOrder, fakeRules, profile } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

const now = new Date("2026-12-01T15:00:00Z");
const row = (status: SaleDocumentCardRow["status"]): SaleDocumentCardRow => ({ id: "r1" as SaleDocumentId, kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber, status,
  requestedAt: now, issuedAt: status === "issued" ? new Date() : null, totals: { taxable: money(75.42), tax: money(13.58), total: money(89) }, taxAuthority: null, nextCheckAt: status === "queued" || status === "unconfirmed" ? new Date(now.getTime() + 300_000) : null,
  rejection: status === "rejected" ? { reason: "provider_rejected", providerMessage: null, afterIssue: false } : null, buyer: { kind: "anonymous" } });
const note: SalesNoteCardRow = { id: "n1" as SaleDocumentId, series: "NV01" as Series, number: 15 as DocumentNumber };
function setup(latest: SaleDocumentCardRow | null, order = paidOrder(), hasProfile = true, salesNote: SalesNoteCardRow | null = null) {
  const calls: string[] = [];
  const deps: ReadSaleDocumentCardDeps = {
    countryOf: (country) => country === "PE" ? fakeRules : null,
    findOrderDocumentsCard: async () => { calls.push("card"); return ok({ taxDocument: latest, salesNote }); },
    findFiscalProfile: async () => { calls.push("profile"); return ok(hasProfile ? profile : null); },
    findOrderForSaleDocument: async () => { calls.push("order"); return ok(order); },
    overdueAfterMs: 24 * 3_600_000, clock: () => now,
  };
  return { deps, calls };
}
const orderId = "order-1" as OrderId;

describe("order tax document card", () => {
  test("a company outside Peru gets an unavailable card and reads nothing", async () => {
    const { deps, calls } = setup(null);
    expect(await readOrderSaleDocuments({ order: paidOrder() }, { ...access, country: "CO" }, deps)).toEqual({ success: true, data: { kind: "unavailable" } });
    expect(calls).toEqual([]);
  });
  test("an order without documents and without a profile is open with an incomplete profile", async () => {
    expect(await readOrderSaleDocuments({ order: paidOrder() }, access, setup(null, paidOrder(), false).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: false, salesNote: null, blocking: null } });
  });
  test("an order without delivery or unpaid is not blocked, a cancelled one and one without amount are", async () => {
    expect(await readOrderSaleDocuments({ order: paidOrder({ delivery: null }) }, access, setup(null).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: true, salesNote: null, blocking: null } });
    expect(await readOrderSaleDocuments({ order: paidOrder({ cancelled: true }) }, access, setup(null).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: true, salesNote: null, blocking: "cancelled" } });
    expect(await readOrderSaleDocuments({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) }, access, setup(null).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: true, salesNote: null, blocking: "nothing_to_invoice" } });
  });
  test("the loader reads the card from the order it already has, without reading the order again", async () => {
    const { deps, calls } = setup(null);
    await readOrderSaleDocuments({ order: paidOrder() }, access, deps);
    expect(calls).not.toContain("order");
  });
  test("the refresh of an existing document runs one query: no order, no profile", async () => {
    const { deps, calls } = setup(row("unconfirmed"));
    expect(await readSaleDocumentCard({ orderId }, access, deps)).toMatchObject({ success: true, data: { kind: "tax_document", overdue: false } });
    expect(calls).toEqual(["card"]);
  });
  test("a rejected document is the order's card too: any document blocks issuing, so the order is not read", async () => {
    const { deps, calls } = setup(row("rejected"));
    expect(await readSaleDocumentCard({ orderId }, access, deps)).toMatchObject({ success: true, data: { kind: "tax_document", taxDocument: { status: "rejected" }, overdue: false } });
    expect(calls).toEqual(["card"]);
  });
  test("a queued or unconfirmed document requested 24 hours ago is overdue, an issued one never", async () => {
    const old = (status: SaleDocumentCardRow["status"]): SaleDocumentCardRow => ({ ...row(status), requestedAt: new Date(now.getTime() - 24 * 3_600_000) });
    for (const status of ["queued", "unconfirmed"] as const) {
      expect(await readSaleDocumentCard({ orderId }, access, setup(old(status)).deps)).toMatchObject({ success: true, data: { kind: "tax_document", overdue: true } });
    }
    expect(await readSaleDocumentCard({ orderId }, access, setup({ ...old("queued"), requestedAt: new Date(now.getTime() - 24 * 3_600_000 + 1) }).deps)).toMatchObject({ data: { overdue: false } });
    expect(await readSaleDocumentCard({ orderId }, access, setup(old("issued")).deps)).toMatchObject({ data: { overdue: false } });
  });
  test("a queued document Yoyos stopped sending shows the notice at once, a young unconfirmed one does not", async () => {
    const givenUp: SaleDocumentCardRow = { ...row("queued"), nextCheckAt: null };
    expect(await readSaleDocumentCard({ orderId }, access, setup(givenUp).deps)).toMatchObject({ success: true, data: { kind: "tax_document", overdue: true } });
    expect(await readSaleDocumentCard({ orderId }, access, setup(row("unconfirmed")).deps)).toMatchObject({ data: { overdue: false } });
  });
  test("reads a card with a boleta and a sales note as the tax document with its sales note", async () => {
    const { deps, calls } = setup(row("issued"), paidOrder(), true, note);
    expect(await readSaleDocumentCard({ orderId }, access, deps)).toMatchObject({ success: true, data: { kind: "tax_document", taxDocument: { series: "B001" }, salesNote: note } });
    expect(calls).toEqual(["card"]);
  });
  test("reads a card with only a sales note as open with the sales note, blocked when the order is cancelled", async () => {
    expect(await readSaleDocumentCard({ orderId }, access, setup(null, paidOrder(), true, note).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: true, salesNote: note, blocking: null } });
    expect(await readSaleDocumentCard({ orderId }, access, setup(null, paidOrder({ cancelled: true }), false, note).deps)).toEqual({ success: true, data: { kind: "open", profileComplete: false, salesNote: note, blocking: "cancelled" } });
  });
});
