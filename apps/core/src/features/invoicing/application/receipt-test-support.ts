import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { receiptDigest } from "@core/src/features/invoicing/domain/receipt-digest";
import { buildReceiptLines } from "@core/src/features/invoicing/domain/receipt-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import type { ProviderRecord, Receipt, ReceiptId, ReceiptNumber, Series, TaxAuthorityAnswer } from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import type { IssueReceiptDeps, IssueReceiptError } from "@core/src/features/invoicing/application/issue-receipt";
import { createHash } from "node:crypto";

export const money = (amount: number) => ({ amount, currency: "PEN" as const });
/** A small stand-in for a country's rules: an 18 % tax included in the total, a buyer limit of 700 and no format checks. */
export const fakeRules: InvoicingCountryRules = {
  currency: "PEN",
  splitTaxIncluded: (totalCents) => { const baseCents = (200n * totalCents + 118n) / 236n; return { baseCents, taxCents: totalCents - baseCents }; },
  parseReceiptBuyer: (kind, total, input) => {
    const fields = typeof input === "object" && input !== null ? input as Record<string, unknown> : {};
    const name = typeof fields.name === "string" ? fields.name.trim() : "";
    if (kind === "business") return ok({ kind: "business", taxId: String(fields.taxId ?? "") as never, legalName: String(fields.legalName ?? ""), address: null });
    if (name) return ok({ kind: "person", document: { type: "national_id", number: String(fields.documentNumber ?? "") }, name });
    return total.amount > 700 ? err({ code: "INVALID_BUYER", message: "Invalid buyer data", issues: [{ field: "name", rule: "buyer_required" }] }) : ok({ kind: "anonymous" });
  },
  buyerRequiredAbove: { amount: 700, currency: "PEN" },
  parseSeries: (_kind, value) => ok(value as Series),
  maxReceiptNumber: 99_999_999 as ReceiptNumber,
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

export const paidOrder = (overrides: Partial<OrderForReceipt> = {}): OrderForReceipt => ({
  id: "order-1", number: 1042, cancelled: false, delivery: { method: "store" }, deliveryCharge: money(0), total: money(89), receiptLock: null, billing: null,
  items: [{ id: "i1", variantId: "v1", productName: "Traje de Príncipe Azul", variantAttributes: { Talla: "M" }, sku: "TP-M", quantity: 1, unitPrice: money(89), subtotal: money(89), stockDeductedQuantity: 0 }],
  ...overrides,
} as unknown as OrderForReceipt);

export type World = ReturnType<typeof createWorld>;

/** An in-memory issue world: the order, the series counters, the receipts and the order lock, with real rollback on a failed transaction. */
export function createWorld(setup: Readonly<{ order?: OrderForReceipt; profile?: FiscalProfileView | null }> = {}) {
  const state = {
    order: setup.order ?? paidOrder(),
    profile: setup.profile === undefined ? profile : setup.profile,
    receipts: new Map<string, ReceiptWithDocument>(),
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
    insertFailure: null as null | "RECEIPT_ID_CONFLICT" | "ORDER_HAS_RECEIPT",
    /** Runs inside the transaction, right after the order row is read: a test stores a receipt here to play a request that committed first. */
    afterOrderLock: null as null | (() => void),
    publishFailure: false,
  };
  const published: Array<{ companyId: string; receiptId: string }> = [];
  const snapshot = () => structuredClone({ order: state.order, receipts: [...state.receipts], next: state.next });
  const restore = (saved: ReturnType<typeof snapshot>) => { state.order = saved.order; state.receipts = new Map(saved.receipts); state.next = saved.next; };

  const deps: IssueReceiptDeps = {
    countryOf: (country) => country === "PE" ? fakeRules : null,
    transaction: async (_companyId, work) => {
      calls.push("tx:issue");
      const saved = snapshot();
      const result = await work();
      if (!result.success) restore(saved);
      return result as Result<never, IssueReceiptError>;
    },
    findOrderForReceipt: async () => { calls.push("findOrder"); script.afterOrderLock?.(); return ok(state.order); },
    findOrderReceiptId: async (orderId) => ok([...state.receipts.values()].find(({ receipt }) => receipt.orderId === orderId)?.receipt.id ?? null),
    setReceiptLock: async (_id, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.order = { ...state.order, receiptLock: lock }; return ok(null); },
    findFiscalProfile: async () => { calls.push("findProfile"); return ok(state.profile); },
    findReceipt: async (id) => ok(state.receipts.get(id) ?? null),
    takeNextNumber: async (receiptKind) => {
      const number = state.next[receiptKind] as number; state.next[receiptKind] = number + 1;
      return ok({ series: (receiptKind === "consumer" ? "B001" : "F001") as Series, number: number as ReceiptNumber });
    },
    insertQueuedReceipt: async (receipt, document) => {
      if (script.insertFailure) return err({ code: script.insertFailure, message: script.insertFailure });
      state.receipts.set(receipt.id, { receipt, document }); return ok(null);
    },
    publishReceiptCreated: async (payload) => {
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
export function digestOf(order: OrderForReceipt, receiptKind: "consumer" | "business" = "consumer"): string {
  const built = buildReceiptLines(order, fakeRules);
  if (!built.success) throw new Error("cannot build");
  return receiptDigest(receiptKind, built.data.lines, built.data.totals, sha256Hex);
}

export const receiptId = (suffix = "1") => `00000000-0000-4000-8000-00000000000${suffix}` as ReceiptId;
export type StoredReceipt = Receipt;
