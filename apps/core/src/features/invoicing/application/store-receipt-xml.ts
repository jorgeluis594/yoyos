import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { reconcileAmounts } from "@core/src/features/invoicing/domain/peru/igv";
import { recordXmlStored, type Cadence, type IssuedReceipt } from "@core/src/features/invoicing/domain/receipt";
import { checkSignedXml, type SignedXmlRead, type XmlInvalid } from "@core/src/features/invoicing/domain/signed-xml";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { PersistenceUnavailable } from "@core/src/features/invoicing/application/seller-access";

export type XmlFetchFailed = Readonly<{ code: "XML_FETCH_FAILED"; message: string; providerStatusCode?: number }>;
export type XmlUnavailable = XmlFetchFailed | XmlInvalid | PersistenceUnavailable;
/** Why the step runs: issue, issue with the budget spent, a check, or a download. */
export type XmlTrigger = "issue" | "issue_budget_spent" | "check" | "download";

export type StoreReceiptXmlDeps = Readonly<{
  /** The bytes of the stored `provider.files.xml` link, read up to the limit. */
  fetchXml: (companyId: string, link: string, signal: AbortSignal) => Promise<Result<Uint8Array, XmlFetchFailed>>;
  readSignedXml: (bytes: Uint8Array) => Result<SignedXmlRead, XmlInvalid>;
  findIssuerTaxId: (companyId: string) => Promise<Result<string | null, PersistenceUnavailable>>;
  /** Inserts the copy once and, only when it was inserted, records `receipt`'s new totals, amounts check and `xmlStoredAt`, and its `nextCheckAt` only while the stored receipt is still issued with the same SUNAT answer. */
  saveReceiptXml: (stored: Readonly<{ receipt: IssuedReceipt; xml: string; sha256: string; byteSize: number; fetchedAt: Date }>) => Promise<Result<null, PersistenceUnavailable>>;
  sha256Hex: (text: string) => string;
  cadence: Cadence;
  log: InvoicingLog;
  clock: () => Date;
}>;

/** Fetches the receipt's signed XML, proves it is its own, reconciles the amounts with the signed document and stores it once. The receipt's state never changes on failure. */
export async function storeReceiptXml(receipt: IssuedReceipt, trigger: XmlTrigger, signal: AbortSignal, deps: StoreReceiptXmlDeps): Promise<Result<IssuedReceipt, XmlUnavailable>> {
  const failed = (error: XmlUnavailable, byteSize: number | null = null): Result<never, XmlUnavailable> => {
    deps.log.warn({ event: "electronic_receipt_xml_not_stored", companyId: receipt.companyId, receiptId: receipt.id, trigger, errorCode: error.code,
      providerStatusCode: "providerStatusCode" in error ? error.providerStatusCode ?? null : null, byteSize }, "electronic_receipt_xml_not_stored");
    return err(error);
  };
  const link = receipt.provider.files.xml;
  if (!link) return failed({ code: "XML_FETCH_FAILED", message: "Factpro gave no XML link" });
  const fetched = await deps.fetchXml(receipt.companyId, link, signal);
  if (!fetched.success) return failed(fetched.error);
  const read = deps.readSignedXml(fetched.data);
  if (!read.success) return failed(read.error, fetched.data.byteLength);
  const checked = checkSignedXml(read.data, receipt);
  if (!checked.success) return failed(checked.error, read.data.byteSize);
  const { check, totals } = reconcileAmounts(receipt.totals, read.data.amounts);
  const now = deps.clock();
  const recorded = recordXmlStored(receipt, { totals, amountsCheck: check }, now, deps.cadence);
  if (!recorded.success || recorded.data.receipt.status !== "issued") return failed({ code: "XML_INVALID", message: "The receipt cannot take an XML" }, read.data.byteSize);
  const issued = recorded.data.receipt;
  const saved = await deps.saveReceiptXml({ receipt: issued, xml: checked.data, sha256: deps.sha256Hex(checked.data), byteSize: read.data.byteSize, fetchedAt: now });
  if (!saved.success) return failed(saved.error, read.data.byteSize);
  const base = { companyId: receipt.companyId, receiptId: receipt.id, series: receipt.series, number: receipt.number };
  if (check === "tax_adjusted") deps.log.warn({ event: "electronic_receipt_tax_differs", ...base, lines: null }, "electronic_receipt_tax_differs");
  if (check === "total_differs") deps.log.error({ event: "electronic_receipt_total_differs", ...base }, "electronic_receipt_total_differs");
  const issuerTaxId = await deps.findIssuerTaxId(receipt.companyId);
  if (issuerTaxId.success && issuerTaxId.data !== null && issuerTaxId.data !== read.data.issuerTaxId) {
    deps.log.warn({ event: "electronic_receipt_issuer_differs", companyId: receipt.companyId, receiptId: receipt.id }, "electronic_receipt_issuer_differs");
  }
  return ok(issued);
}
