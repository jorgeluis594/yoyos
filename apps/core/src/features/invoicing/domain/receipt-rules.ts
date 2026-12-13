import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { InvalidFiscalProfile, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { ReceiptBuyer, ReceiptKind, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";

export type BuyerIssue = Readonly<{ field: "documentType" | "documentNumber" | "name" | "taxId" | "legalName" | "address"; rule: "required" | "format" | "incomplete" | "buyer_required" }>;
export type BuyerError = Readonly<{ code: "INVALID_BUYER"; message: string; issues: readonly BuyerIssue[] }>;
export type InvalidSeries = Readonly<{ code: "INVALID_SERIES"; message: string }>;

/** What varies by country. The one serving is chosen in `composition.ts`; its module lives in `infrastructure/countries/<country>/`. */
export type InvoicingCountryRules = Readonly<{
  /** The only currency receipts are issued in. */
  currency: Currency;
  /** Splits a total that includes the tax into its base and its tax, so they always add up. */
  splitTaxIncluded: (totalCents: bigint) => Readonly<{ baseCents: bigint; taxCents: bigint }>;
  /** `input` is the typed texts of the buyer form; `total` decides whether the buyer is required. */
  parseReceiptBuyer: (kind: ReceiptKind, total: Money, input: unknown) => Result<ReceiptBuyer, BuyerError>;
  /** A consumer receipt above this total requires the buyer. */
  buyerRequiredAbove: Money;
  parseSeries: (kind: ReceiptKind, value: string) => Result<Series, InvalidSeries>;
  /** The highest receipt number the country's documents carry. */
  maxReceiptNumber: ReceiptNumber;
  parseFiscalProfile: (input: unknown) => Result<ValidFiscalProfile, InvalidFiscalProfile>;
  /** The document's issue date, `YYYY-MM-DD` in the country's time zone. */
  issueDateOf: (now: Date) => string;
}>;
