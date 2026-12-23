import { err, ok } from "@shared/functional";
import type { Currency, Money } from "@shared/money";
import type { Result } from "@shared/result";

export type SaleDocumentId = string & { readonly __brand: "SaleDocumentId" };
/** The two kinds of document that go to the tax authority: «consumer» goes to a person (the buyer may stay anonymous below the country's limit), «business» to a business with a tax id. A country module maps them to its own documents. */
export type TaxDocumentKind = "consumer" | "business";
export const taxDocumentKinds: readonly TaxDocumentKind[] = ["consumer", "business"];
/** Every document an order can get. Only `consumer` and `business` go to the tax authority; `sales_note` is Yoyos's own document and has no tax split. */
export type SaleDocumentKind = TaxDocumentKind | "sales_note";
export const isTaxDocument = (kind: SaleDocumentKind): kind is TaxDocumentKind => kind !== "sales_note";
export type Series = string & { readonly __brand: "Series" };
export type DocumentNumber = number & { readonly __brand: "DocumentNumber" };
/** The series and next number of one kind of document in one company: where every document of that kind takes its number. */
export type DocumentSeries = Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>;
export type TaxId = string & { readonly __brand: "TaxId" };
export type EstablishmentCode = string & { readonly __brand: "EstablishmentCode" };
export type DistrictCode = string & { readonly __brand: "DistrictCode" };
/** The identity document of a person: the same values orders use for a delivery recipient. */
export type BuyerDocumentType = "national_id" | "foreign_id" | "passport";
export const buyerDocumentTypes: readonly BuyerDocumentType[] = ["national_id", "foreign_id", "passport"];

/** The domain only knows a document number is a positive integer; the country's rules bound it. */
export function parseDocumentNumber(value: number): Result<DocumentNumber, { code: "INVALID_NUMBER"; message: string }> {
  return Number.isSafeInteger(value) && value >= 1 ? ok(value as DocumentNumber) : err({ code: "INVALID_NUMBER", message: "Invalid document number" });
}

export type TaxBuyer =
  | Readonly<{ kind: "anonymous" }>
  | Readonly<{ kind: "person"; document: Readonly<{ type: BuyerDocumentType; number: string }>; name: string }>
  | Readonly<{ kind: "business"; taxId: TaxId; legalName: string; address: string | null }>;

/** What discounts took off a whole line, absent when nothing did: `total = unitPrice × quantity − productDiscount − orderDiscountShare`, with `unitPrice` the regular one. */
export type LineReductions = Readonly<{ productDiscount?: Money; orderDiscountShare?: Money }>;
/** `total`, `base` and `tax` are what is charged; `unitPrice` is the price before discounts. */
export type SaleDocumentLine = Readonly<{ description: string; unit: "product" | "service"; quantity: number; unitPrice: Money; total: Money; base: Money; tax: Money; code: string | null }> & LineReductions;

/** The price charged per unit, to the 10 decimals the provider and the tax authority take: times the quantity it gives the line's total to the cent. */
export const netUnitPriceOf = (line: Pick<SaleDocumentLine, "total" | "quantity">): number => Number((line.total.amount / line.quantity).toFixed(10));
/** The amount a printed line shows: after the product discount and before the order discount, which has its own row. */
export const lineAmountOf = (line: Pick<SaleDocumentLine, "total" | "orderDiscountShare">): number =>
  (Math.round(line.total.amount * 100) + Math.round((line.orderDiscountShare?.amount ?? 0) * 100)) / 100;
/** The order discount the printed lines carry: their shares added. 0 without one. */
export const orderDiscountOf = (lines: readonly Pick<SaleDocumentLine, "orderDiscountShare">[]): number =>
  lines.reduce((sum, line) => sum + Math.round((line.orderDiscountShare?.amount ?? 0) * 100), 0) / 100;
export type TaxTotals = Readonly<{ taxable: Money; tax: Money; total: Money }>;

/** The frozen snapshot of what is sent. The issuer is what the document was issued with; later profile changes do not alter it. */
export type TaxSnapshot = Readonly<{
  kind: TaxDocumentKind; series: Series; number: DocumentNumber; issuedOn: string;
  issuer: Readonly<{ taxId: TaxId; legalName: string; tradeName: string | null; address: string; establishmentCode: EstablishmentCode }>;
  buyer: TaxBuyer; lines: readonly SaleDocumentLine[]; totals: TaxTotals; currency: Currency; payment: "cash";
}>;

/** Which PDF prints: drawn by Yoyos, or the provider's link (documents issued before this change). */
export type PdfSource = "own" | "provider";
export const pdfSources: readonly PdfSource[] = ["own", "provider"];

/** documentIdOf("B001", 124) = "B001-124": the id the provider answers in data.numero and the XML carries in cbc:ID. */
export function documentIdOf(series: Series, number: DocumentNumber): string {
  return `${series}-${number}`;
}
