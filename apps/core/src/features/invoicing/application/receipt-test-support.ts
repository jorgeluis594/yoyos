import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderForReceipt, ReceiptLock } from "@core/src/features/orders/domain/order-state-machine";
import { parseReceiptBuyer, anonymousBoletaLimit } from "@core/src/features/invoicing/domain/peru/buyer";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import { buildReceiptLines } from "@core/src/features/invoicing/domain/peru/igv";
import { canIssue } from "@core/src/features/invoicing/domain/peru/issue-rules";
import { receiptDigest } from "@core/src/features/invoicing/domain/peru/digest";
import { issueDateOf } from "@core/src/features/invoicing/domain/peru/issue-date";
import {
  defaultCadence, type IssuedReceipt, type ProviderRecord, type Receipt, type ReceiptDocument, type ReceiptId, type ReceiptNumber, type Series, type SunatAnswer,
} from "@core/src/features/invoicing/domain/receipt";
import type { InvoicingLog, SendOutcome } from "@core/src/features/invoicing/application/provider-outcomes";
import type { ReceiptCountryRules } from "@core/src/features/invoicing/application/receipt-rules";
import type { ReceiptWithDocument } from "@core/src/features/invoicing/application/receipt-store";
import type { IssueReceiptDeps, IssueReceiptError } from "@core/src/features/invoicing/application/issue-receipt";
import { createHash } from "node:crypto";

export const money = (amount: number) => ({ amount, currency: "PEN" as const });
export const peruRules: ReceiptCountryRules = { canIssue, buildReceiptLines, parseReceiptBuyer, issueDateOf, receiptDigest, buyerRequiredAbove: anonymousBoletaLimit };
export const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");
export const access = { companyId: "company-1", userId: "user-1", country: "PE" };

export const provider: ProviderRecord = { filename: "20601234567-03-B001-124", hash: "abc=", qr: "qr-data", amountInWords: "OCHENTA Y NUEVE CON 00/100 SOLES",
  files: { pdf: "https://files.test/b001-124.pdf", xml: "https://files.test/b001-124.xml", cdr: null } };
export const registered: SunatAnswer = { kind: "pending", code: "01", description: "REGISTRADO" };
export const issuedOutcome: SendOutcome = { outcome: "issued", provider, sunat: registered, providerDurationMs: 40 };

export const profile: FiscalProfileView = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { boleta: { series: "B001", nextNumber: 124 }, factura: { series: "F001", nextNumber: 1 } }, tokenSaved: true,
} as unknown as FiscalProfileView;

export const paidOrder = (overrides: Partial<OrderForReceipt> = {}): OrderForReceipt => ({
  id: "order-1", number: 1042, cancelled: false, delivery: { method: "store" }, deliveryCharge: money(0), total: money(89), receiptLock: null, paymentStatus: "paid",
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
    next: { boleta: 124, factura: 1 } as Record<string, number>,
    deleted: [] as string[],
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
    send: (async () => issuedOutcome) as (document: ReceiptDocument, signal: AbortSignal) => Promise<SendOutcome>,
    xml: "ok" as "ok" | "fail",
    signalMs: [] as number[],
    txMs: { issue: 0, outcome: 0 },
    fail: new Set<string>(),
    insertFailure: null as null | "RECEIPT_ID_CONFLICT" | "RECEIPT_ALREADY_LIVE",
    foreignReceipt: new Set<string>(),
  };
  const unavailable = (what: string) => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: what });
  const snapshot = () => structuredClone({ order: state.order, receipts: [...state.receipts], next: state.next });
  const restore = (saved: ReturnType<typeof snapshot>) => { state.order = saved.order; state.receipts = new Map(saved.receipts); state.next = saved.next; };

  const deps: IssueReceiptDeps = {
    countryOf: (country) => country === "PE" ? peruRules : null,
    transaction: async (_companyId, work, stage) => {
      calls.push(`tx:${stage}`);
      const saved = snapshot();
      clock.now = new Date(clock.now.getTime() + script.txMs[stage]);
      const result = await work();
      if (!result.success) restore(saved);
      return result as Result<never, IssueReceiptError>;
    },
    findOrderForReceipt: async () => { calls.push("findOrder"); return ok(state.order); },
    lockOrderReceiptLock: async () => { calls.push("lockOrder"); return script.fail.has("lockOrder") ? unavailable("lock") : ok(state.order.receiptLock as ReceiptLock | null); },
    setReceiptLock: async (_id, lock) => { calls.push(`setLock:${lock?.status ?? "null"}`); state.order = { ...state.order, receiptLock: lock }; return ok(null); },
    findFiscalProfile: async () => { calls.push("findProfile"); return ok(state.profile); },
    findReceipt: async (id) => ok(state.receipts.get(id) ?? null),
    takeNextNumber: async (documentType) => {
      const number = state.next[documentType] as number; state.next[documentType] = number + 1;
      return ok({ series: (documentType === "boleta" ? "B001" : "F001") as Series, number: number as ReceiptNumber });
    },
    returnNumber: async (documentType, _series, number) => {
      if (state.next[documentType] !== number + 1) return ok(false);
      state.next[documentType] = number; return ok(true);
    },
    insertPendingReceipt: async (receipt, document) => {
      if (script.insertFailure) return err({ code: script.insertFailure, message: script.insertFailure });
      state.receipts.set(receipt.id, { receipt, document }); return ok(null);
    },
    saveReceiptOutcome: async ({ receipt, expected }) => {
      calls.push(`save:${receipt.status}`);
      if (script.fail.has("save")) return unavailable("save");
      const current = state.receipts.get(receipt.id);
      if (!current || !expected.includes(current.receipt.status)) return ok(false);
      state.receipts.set(receipt.id, { ...current, receipt }); return ok(true);
    },
    deleteReceipt: async (id) => { calls.push("delete"); state.receipts.delete(id); state.deleted.push(id); return ok(null); },
    sendReceipt: async (_company, document, signal) => { calls.push("send"); return script.send(document, signal); },
    storeReceiptXml: async (receipt: IssuedReceipt) => {
      calls.push("xml");
      if (script.xml === "fail") return err({ code: "XML_FETCH_FAILED" as const, message: "unreachable" });
      const stored = { ...receipt, xmlStoredAt: clock.now, amountsCheck: "matches" as const, nextCheckAt: null };
      const row = state.receipts.get(receipt.id);
      if (row) state.receipts.set(receipt.id, { ...row, receipt: stored });
      return ok(stored);
    },
    signalAfter: (ms) => { script.signalMs.push(ms); return new AbortController().signal; },
    sha256Hex,
    limits: { sendTimeoutMs: 22_000, requestBudgetMs: 28_000, tx2ReserveMs: 4_000, xmlFetchTimeoutMs: 5_000 },
    cadence: defaultCadence,
    log,
    clock: () => clock.now,
  };
  return { state, clock, calls, logs, script, deps, advance: (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); } };
}

/** The digest the seller would have seen for the world's order. */
export function digestOf(order: OrderForReceipt, documentType: "boleta" | "factura" = "boleta"): string {
  const built = peruRules.buildReceiptLines(order);
  if (!built.success) throw new Error("cannot build");
  return peruRules.receiptDigest(documentType, built.data.lines, built.data.totals, sha256Hex);
}

export const receiptId = (suffix = "1") => `00000000-0000-4000-8000-00000000000${suffix}` as ReceiptId;
export type StoredReceipt = Receipt;
