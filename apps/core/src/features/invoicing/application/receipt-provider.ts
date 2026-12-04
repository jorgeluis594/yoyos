import type { Result } from "@shared/result";
import type { ReceiptDocument, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { FileUnavailable, LookupOutcome, ProviderFileOptions, ReadableFile, SendOutcome, XmlFetchFailed } from "@core/src/features/invoicing/application/provider-outcomes";

/**
 * What the use cases need from the electronic-receipt provider (the provider). Every adapter (API v2, API v3) implements it:
 * none of the four operations throws, and the clear token never leaves the adapter. Outcomes are in `provider-outcomes.ts`.
 */
export type ReceiptProvider = Readonly<{
  /** Registers the document. Every answer, including a deadline or a refused token, is a `SendOutcome`. */
  send: (companyId: string, document: ReceiptDocument, signal: AbortSignal) => Promise<SendOutcome>;
  /** Asks the provider for a document by its own series and number: the only way an attempt in doubt is resolved. */
  lookup: (companyId: string, receipt: Readonly<{ series: Series; number: ReceiptNumber }>, signal: AbortSignal) => Promise<LookupOutcome>;
  /** Streams a stored provider link: the first byte within `firstByteMs`, then no pause longer than `idleMs`. */
  openFile: (companyId: string, link: string, options: ProviderFileOptions) => Promise<Result<ReadableFile, FileUnavailable>>;
  /** The signed XML's bytes, read up to the size limit plus one byte. */
  fetchXml: (companyId: string, link: string, signal: AbortSignal) => Promise<Result<Uint8Array, XmlFetchFailed>>;
}>;
