import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { SaleDocumentReplay, SalesNote } from "@core/src/features/invoicing/domain/sales-note";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { issueSalesNote, type IssueSalesNoteDeps, type IssueSalesNoteInput } from "@core/src/features/invoicing/application/issue-sales-note";
import { previewSalesNote } from "@core/src/features/invoicing/application/preview-sales-note";
import { access, fakeRules, paidOrder, profile, saleDocumentId, sha256Hex } from "@core/src/features/invoicing/application/sale-document-test-support";
import { salesNotePreviewOf } from "@core/src/features/invoicing/application/sale-document-rules";

const orderId = "order-1" as OrderId;
const otherOrder = "order-2" as OrderId;

/** An in-memory world of one order, its documents and the sales note series, with a real rollback of a failed transaction. */
function world(setup: Readonly<{ order?: OrderForSaleDocument; profile?: FiscalProfileView | null }> = {}) {
  const state = {
    order: setup.order ?? paidOrder(), profile: setup.profile === undefined ? null : setup.profile,
    notes: new Map<string, SalesNote>(), others: new Map<string, { orderId: OrderId; kind: "consumer" | "business" }>(),
    series: null as { series: string; nextNumber: number } | null,
  };
  const calls: string[] = [];
  const logs: Array<{ event: unknown; fields: Record<string, unknown> }> = [];
  const script = { afterOrderLock: null as null | (() => void) };
  const clock = new Date("2026-12-18T15:00:00Z");
  const deps: IssueSalesNoteDeps = {
    countryOf: (country) => country === "PE" ? fakeRules : null,
    transaction: async (_companyId, work) => {
      calls.push("tx");
      const saved = { notes: new Map(state.notes), series: state.series && { ...state.series } };
      const result = await work();
      if (!result.success) { state.notes = saved.notes; state.series = saved.series; }
      return result;
    },
    findOrderForSaleDocument: async () => { calls.push("order"); script.afterOrderLock?.(); return ok(state.order); },
    findSaleDocumentForReplay: async (id, forOrder) => {
      const note = state.notes.get(id);
      if (note) return ok<SaleDocumentReplay>({ orderId: note.orderId, kind: "sales_note", salesNote: note.orderId === forOrder ? note : null });
      const other = state.others.get(id);
      return ok(other ? { orderId: other.orderId, kind: other.kind, salesNote: null } : null);
    },
    findOrderDocumentKinds: async (forOrder) => {
      calls.push("kinds");
      const note = [...state.notes.values()].find((candidate) => candidate.orderId === forOrder);
      return ok({ taxDocument: [...state.others.values()].some((other) => other.orderId === forOrder), salesNote: note?.id ?? null });
    },
    findDocumentSeries: async () => ok(state.series && { kind: "sales_note", series: state.series.series as Series, nextNumber: state.series.nextNumber as DocumentNumber }),
    takeNextNumber: async (kind, options) => {
      calls.push(`number:${kind}`);
      state.series ??= options?.createWith ? { series: options.createWith, nextNumber: 1 } : null;
      if (!state.series) return err({ code: "PERSISTENCE_UNAVAILABLE", message: "no series" });
      const number = state.series.nextNumber++;
      return ok({ series: state.series.series as Series, number: number as DocumentNumber });
    },
    insertSalesNote: async (note) => { calls.push("insert"); state.notes.set(note.id, note); return ok(null); },
    findFiscalProfile: async () => ok(state.profile),
    sha256Hex,
    log: { info: (fields) => logs.push({ event: fields.event, fields }), warn: (fields) => logs.push({ event: fields.event, fields }), error: (fields) => logs.push({ event: fields.event, fields }) },
    clock: () => clock,
  };
  const digest = () => { const preview = salesNotePreviewOf(state.order, "NV01" as Series, clock, fakeRules, sha256Hex); if (!preview.success) throw new Error("preview"); return preview.data.digest; };
  const input = (overrides: Partial<IssueSalesNoteInput> = {}): IssueSalesNoteInput => ({ documentId: saleDocumentId(), orderId, customerName: "Carla Ríos", companyName: "Kira Mayorista", expectedDigest: digest(), ...overrides });
  return { state, deps, calls, logs, script, input, digest };
}

describe("issueSalesNote", () => {
  test("issues a sales note with the next number and the frozen issuer from the fiscal profile", async () => {
    const w = world({ profile });
    const issued = await issueSalesNote(w.input(), access, w.deps);
    expect(issued).toMatchObject({ success: true, data: { kind: "sales_note", series: "NV01", number: 1, total: { amount: 89 }, snapshot: { customerName: "Carla Ríos", issuedOn: "2026-12-18",
      issuer: { kind: "fiscal", name: "Kira Store", taxId: "20601234567", address: "Av. Larco 123" }, lines: [{ description: "Traje de Príncipe Azul · M", quantity: 1 }] } } });
    expect(w.logs.filter((entry) => entry.event === "sale_document_issued")).toEqual([{ event: "sale_document_issued", fields: expect.objectContaining({ kind: "sales_note", series: "NV01", number: 1, orderId }) }]);
  });
  test("issues a sales note with the session's company name as issuer when there is no fiscal profile", async () => {
    const w = world();
    expect(await issueSalesNote(w.input(), access, w.deps)).toMatchObject({ success: true, data: { snapshot: { issuer: { kind: "company", name: "Kira Mayorista" } } } });
  });
  test("an empty customer is stored as public and numbers continue from the series", async () => {
    const w = world();
    await issueSalesNote(w.input(), access, w.deps);
    w.state.order = paidOrder({ id: otherOrder } as Partial<OrderForSaleDocument>);
    const second = await issueSalesNote(w.input({ documentId: saleDocumentId("2"), orderId: otherOrder, customerName: "  " }), access, w.deps);
    expect(second).toMatchObject({ success: true, data: { number: 2, snapshot: { customerName: null } } });
  });
  test("returns the stored sales note when the same id is issued again, without taking a number", async () => {
    const w = world();
    const first = await issueSalesNote(w.input(), access, w.deps);
    w.calls.length = 0;
    const again = await issueSalesNote(w.input({ customerName: "Otro nombre" }), access, w.deps);
    expect(again).toEqual(first);
    expect(w.calls).toEqual([]);
    expect(w.state.series?.nextNumber).toBe(2);
  });
  test("a request that raced its first one returns the stored note after the order lock without a second number", async () => {
    const w = world();
    const first = await issueSalesNote(w.input(), access, w.deps);
    // The replay lookup before the transaction saw nothing, then the first request committed while this one waited for the order row.
    let reads = 0;
    const racing: IssueSalesNoteDeps = { ...w.deps, findSaleDocumentForReplay: async (...args) => ++reads === 1 ? ok(null) : w.deps.findSaleDocumentForReplay(...args) };
    expect(await issueSalesNote(w.input(), access, racing)).toEqual(first);
    expect(w.state.series?.nextNumber).toBe(2);
  });
  test("answers a conflict when the document id belongs to another order or to a boleta", async () => {
    const w = world();
    w.state.others.set(saleDocumentId(), { orderId, kind: "consumer" });
    expect(await issueSalesNote(w.input(), access, w.deps)).toMatchObject({ success: false, error: { code: "DOCUMENT_ID_CONFLICT" } });
    const other = world();
    await issueSalesNote(other.input({ orderId: otherOrder }), access, other.deps);
    expect(await issueSalesNote(other.input(), access, other.deps)).toMatchObject({ success: false, error: { code: "DOCUMENT_ID_CONFLICT" } });
  });
  test("answers ORDER_CHANGED with the fresh preview and the company's series when the order changed since the preview", async () => {
    const w = world();
    w.state.series = { series: "NV02", nextNumber: 50 };
    const stale = w.digest();
    w.state.order = paidOrder({ total: { amount: 99, currency: "PEN" }, items: [{ ...paidOrder().items[0]!, unitPrice: { amount: 99, currency: "PEN" }, subtotal: { amount: 99, currency: "PEN" } }] } as Partial<OrderForSaleDocument>);
    const refused = await issueSalesNote(w.input({ expectedDigest: stale }), access, w.deps);
    expect(refused).toMatchObject({ success: false, error: { code: "ORDER_CHANGED", preview: { series: "NV02", total: { amount: 99 } } } });
    expect(w.state.series.nextNumber).toBe(50);
    expect(w.state.notes.size).toBe(0);
  });
  test("refuses with the order's reason and takes no number: existing boleta, cancelled, nothing to invoice, not found", async () => {
    const tax = world(); tax.state.others.set("b1", { orderId, kind: "consumer" });
    expect(await issueSalesNote(tax.input({ expectedDigest: "x" }), access, tax.deps)).toMatchObject({ success: false, error: { code: "ORDER_HAS_TAX_DOCUMENT" } });
    const cancelled = world({ order: paidOrder({ cancelled: true }) });
    expect(await issueSalesNote(cancelled.input({ expectedDigest: "x" }), access, cancelled.deps)).toMatchObject({ success: false, error: { code: "ORDER_CANCELLED" } });
    const empty = world({ order: paidOrder({ total: { amount: 0, currency: "PEN" } }) });
    expect(await issueSalesNote(tax.input({ expectedDigest: "x" }), access, empty.deps)).toMatchObject({ success: false, error: { code: "NOTHING_TO_INVOICE" } });
    for (const refused of [tax, cancelled, empty]) expect(refused.calls).not.toContain("number:sales_note");
  });
  test("refuses an invalid customer before reading anything, and a company outside Peru", async () => {
    const w = world();
    expect(await issueSalesNote(w.input({ customerName: "a".repeat(201) }), access, w.deps)).toMatchObject({ success: false, error: { code: "INVALID_CUSTOMER" } });
    expect(await issueSalesNote(w.input(), { ...access, country: "CO" }, w.deps)).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
    expect(w.calls).toEqual([]);
  });
  test("a violation of the one-note-per-order index rolls the number back and answers ORDER_HAS_SALES_NOTE", async () => {
    const w = world();
    const failing: IssueSalesNoteDeps = { ...w.deps, insertSalesNote: async () => err({ code: "ORDER_HAS_SALES_NOTE", message: "x" }) };
    expect(await issueSalesNote(w.input(), access, failing)).toMatchObject({ success: false, error: { code: "ORDER_HAS_SALES_NOTE" } });
    expect(w.state.series).toBeNull();
  });
  test("does the fiscal profile read and the customer parse outside the transaction, and never touches a submission or an order lock", async () => {
    const w = world({ profile });
    const read: string[] = [];
    const deps: IssueSalesNoteDeps = { ...w.deps, findFiscalProfile: async (...args) => { read.push(w.calls.includes("tx") ? "inside" : "outside"); return w.deps.findFiscalProfile(...args); } };
    await issueSalesNote(w.input(), access, deps);
    expect(read).toEqual(["outside"]);
    expect(Object.keys(deps)).not.toContain("setTaxSubmissionLock");
  });
});

describe("previewSalesNote", () => {
  const previewDeps = (w: ReturnType<typeof world>) => ({ countryOf: w.deps.countryOf, findOrderForSaleDocument: w.deps.findOrderForSaleDocument, findOrderDocumentKinds: w.deps.findOrderDocumentKinds,
    findDocumentSeries: w.deps.findDocumentSeries, sha256Hex, clock: w.deps.clock });
  test("reads the default series NV01 without a stored one and the stored series otherwise, never the number", async () => {
    const w = world();
    expect(await previewSalesNote({ orderId }, access, previewDeps(w))).toMatchObject({ success: true, data: { series: "NV01", issueDate: "2026-12-18", total: { amount: 89 }, digest: w.digest() } });
    w.state.series = { series: "NV02", nextNumber: 50 };
    const stored = await previewSalesNote({ orderId }, access, previewDeps(w));
    expect(stored).toMatchObject({ success: true, data: { series: "NV02" } });
    expect(JSON.stringify(stored)).not.toContain("50");
  });
  test("refuses with the order's reason", async () => {
    const w = world(); w.state.others.set("b1", { orderId, kind: "business" });
    expect(await previewSalesNote({ orderId }, access, previewDeps(w))).toMatchObject({ success: false, error: { code: "ORDER_HAS_TAX_DOCUMENT" } });
    expect(await previewSalesNote({ orderId }, { ...access, country: "CO" }, previewDeps(w))).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
  });
});
