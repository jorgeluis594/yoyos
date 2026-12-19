import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DocumentNumber, DocumentSeries } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { invoicingUnavailable, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type GetSalesNoteSeriesDeps = Readonly<{
  countryOf: (country: string) => Pick<InvoicingCountryRules, "salesNote"> | null;
  findDocumentSeries: (kind: "sales_note") => Promise<Result<DocumentSeries | null, PersistenceUnavailable>>;
}>;

/** The stored sales note series, or the country's default with number 1 when the company never saved one. Needs no fiscal profile. */
export async function getSalesNoteSeries(access: SellerAccess, deps: GetSalesNoteSeriesDeps): Promise<Result<Pick<DocumentSeries, "series" | "nextNumber">, InvoicingUnavailable | PersistenceUnavailable>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const stored = await deps.findDocumentSeries("sales_note");
  if (!stored.success) return stored;
  return ok(stored.data ? { series: stored.data.series, nextNumber: stored.data.nextNumber } : { series: rules.salesNote.defaultSeries, nextNumber: 1 as DocumentNumber });
}
