import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { saleDocumentDigest } from "@core/src/features/invoicing/domain/sale-document-digest";
import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { ProviderRecord, TaxSubmission, TaxAuthorityAnswer } from "@core/src/features/invoicing/domain/tax-submission";
import type { SaleDocumentId, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxSubmissionWithDocument } from "@core/src/features/invoicing/application/sale-document-store";
import type { IssueSaleDocumentDeps, IssueSaleDocumentError } from "@core/src/features/invoicing/application/issue-sale-document";
import { createHash } from "node:crypto";

export const money = (amount: number) => ({ amount, currency: "PEN" as const });
/** A small stand-in for a country's rules: an 18 % tax included in the total, a buyer limit of 700 and no format checks. */
export const fakeRules: InvoicingCountryRules = {
  currency: "PEN",
  splitTaxIncluded: (totalCents) => { const baseCents = (200n * totalCents + 118n) / 236n; return { baseCents, taxCents: totalCents - baseCents }; },
  parseTaxBuyer: (kind, total, input) => {
    const fields = typeof input === "object" && input !== null ? input as Record<string, unknown> : {};
    const name = typeof fields.name === "string" ? fields.name.trim() : "";
    if (kind === "business") return ok({ kind: "business", taxId: String(fields.taxId ?? "") as never, legalName: String(fields.legalName ?? ""), address: null });
    if (name) return ok({ kind: "person", document: { type: "national_id", number: String(fields.documentNumber ?? "") }, name });
    return total.amount > 700 ? err({ code: "INVALID_BUYER", message: "Invalid buyer data", issues: [{ field: "name", rule: "buyer_required" }] }) : ok({ kind: "anonymous" });
  },
  buyerRequiredAbove: { amount: 700, currency: "PEN" },
  parseSeries: (_kind, value) => ok(value as Series),
  salesNote: { defaultSeries: "NV01" as Series, parseSeries: (value) => value.startsWith("B") || value.startsWith("F") || value.length !== 4 ? err({ code: "INVALID_SERIES", message: "Invalid series" }) : ok(value as Series) },
  maxDocumentNumber: 99_999_999 as DocumentNumber,
  parseFiscalProfile: () => err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues: [] }),
  issueDateOf: (now) => now.toISOString().slice(0, 10),
};
export const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");
export const access = { companyId: "company-1", userId: "user-1", country: "PE" };

export const provider: ProviderRecord = { filename: "20601234567-03-B001-124", hash: "abc=", qr: "qr-data", amountInWords: "OCHENTA Y NUEVE CON 00/100 SOLES",
  files: { pdf: "https://files.test/b001-124.pdf", xml: "https://files.test/b001-124.xml", cdr: null } };
export const registered: TaxAuthorityAnswer = { kind: "pending", code: "01", description: "REGISTRADO" };
export const issuedOutcome: SendOutcome = { outcome: "issued", provider, taxAuthority: registered, providerDurationMs: 40 };

export const profile: FiscalProfileView = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: "Kira Store", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, connected: true,
} as unknown as FiscalProfileView;

export const paidOrder = (overrides: Partial<OrderForSaleDocument> = {}): OrderForSaleDocument => ({
  id: "order-1", number: 1042, cancelled: false, delivery: { method: "store" }, deliveryCharge: money(0), total: money(89), taxSubmissionLock: null, billing: null,
  items: [{ id: "i1", variantId: "v1", productName: "Traje de Príncipe Azul", variantAttributes: { Talla: "M" }, sku: "TP-M", quantity: 1, unitPrice: money(89), subtotal: money(89), stockDeductedQuantity: 0 }],
  ...overrides,
} as unknown as OrderForSaleDocument);

export type World = ReturnType<typeof createWorld>;

/** An in-memory issue world: the order, the series counters, the submissions and the order lock, with real rollback on a failed transaction. */
export function createWorld(setup: Readonly<{ order?: OrderForSaleDocument; profile?: FiscalProfileView | null }> = {}) {
  const state = {
    order: setup.order ?? paidOrder(),
    profile: setup.profile === undefined ? profile : setup.profile,
    submissions: new Map<string, TaxSubmissionWithDocument>(),
    next: { consumer: 124, business: 1 } as Record<string, number>,
  };
  const clock = { now: new Date("2026-12-01T15:00:00Z") };
  const calls: string[] = [];
  const logs: Array<{ level: string; event: unknown; fields: Record<string, unknown> }> = [];
  const log: InvoicingLog = {
    info: (fields) => logs.push({ level: "info", event: fields.event, fields }),
    warn: (fields) => logs.push({ level: "warn", event: fields.event, fields }),
    error: (fields) => logs.push({ level: "error", event: fields.event, fields }),
  };
  const script = {
    insertFailure: null as null | "DOCUMENT_ID_CONFLICT" | "ORDER_HAS_TAX_DOCUMENT",
    /** Runs inside the transaction, right after the order row is read: a test stores a submission here to play a request that committed first. */
    afterOrderLock: null as null | (() => void),
    publishFailure: false,
  };
  const published: Array<{ companyId: string; saleDocumentId: string }> = [];
  const snapshot = () => structuredClone({ order: state.order, submissions: [...state.submissions], next: state.next });
  const restore = (saved: ReturnType<typeof snapshot>) => { state.order = saved.order; state.submissions = new Map(saved.submissions); state.next = saved.next; };

  const deps: IssueSaleDocumentDeps = {
    countryOf: (country) => country === "PE" ? fakeRules : null,
    transaction: async (_companyId, work) => {
      calls.push("tx:issue");
      const saved = snapshot();
      const result = await work();
      if (!result.success) restore(saved);
      return result as Result<never, IssueSaleDocumentError>;
    },
    findOrderForSaleDocument: async () => { calls.push("findOrder"); script.afterOrderLock?.(); return ok(state.order); },
    findOrderTaxDocumentId: async (orderId) => ok([...state.submissions.values()].find(({ submission }) => submission.document.orderId === orderId)?.submission.saleDocumentId ?? null),
    setTaxSubmissionLock: async (_id, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.order = { ...state.order, taxSubmissionLock: lock }; return ok(null); },
    findFiscalProfile: async () => { calls.push("findProfile"); return ok(state.profile); },
    findTaxSubmission: async (id) => ok(state.submissions.get(id) ?? null),
    takeNextNumber: async (kind) => {
      const number = state.next[kind] as number; state.next[kind] = number + 1;
      return ok({ series: (kind === "consumer" ? "B001" : "F001") as Series, number: number as DocumentNumber });
    },
    insertQueuedTaxSubmission: async (submission, document) => {
      if (script.insertFailure) return err({ code: script.insertFailure, message: script.insertFailure });
      state.submissions.set(submission.saleDocumentId, { submission, document }); return ok(null);
    },
    publishTaxSubmissionQueued: async (payload) => {
      calls.push("publish");
      published.push(payload);
      return script.publishFailure ? err({ code: "EVENT_BUS_UNAVAILABLE", message: "down" }) : ok(null);
    },
    sha256Hex,
    log,
    clock: () => clock.now,
  };
  return { state, published, clock, calls, logs, script, deps, advance: (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); } };
}

/** The digest the seller would have seen for the world's order. */
export function digestOf(order: OrderForSaleDocument, kind: "consumer" | "business" = "consumer"): string {
  const built = buildSaleDocumentLines(order, fakeRules);
  if (!built.success) throw new Error("cannot build");
  return saleDocumentDigest(kind, built.data.lines, built.data.totals, sha256Hex);
}

export const saleDocumentId = (suffix = "1") => `00000000-0000-4000-8000-00000000000${suffix}` as SaleDocumentId;
export type StoredTaxSubmission = TaxSubmission;
