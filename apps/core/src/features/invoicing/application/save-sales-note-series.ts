import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parseDocumentNumber, type DocumentNumber, type DocumentSeries, type SaleDocumentKind, type Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import { invoicingUnavailable, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** What the seller typed: the series code and the next number, as texts. */
export type SaveSalesNoteSeriesInput = Readonly<{ series: string; nextNumber: string }>;
export type SalesNoteSeriesIssue = Readonly<{ field: "series" | "nextNumber"; rule: "required" | "format" | "not_above_last"; lastUsed?: number }>;
export type InvalidSalesNoteSeries = Readonly<{ code: "INVALID_SALES_NOTE_SERIES"; message: string; issues: readonly SalesNoteSeriesIssue[] }>;
export type SaveSalesNoteSeriesError = InvoicingUnavailable | PersistenceUnavailable | InvalidSalesNoteSeries;

export type SaveSalesNoteSeriesDeps = Readonly<{
  countryOf: (country: string) => Pick<InvoicingCountryRules, "salesNote" | "maxDocumentNumber"> | null;
  transaction: <T>(companyId: string, work: () => Promise<Result<T, SaveSalesNoteSeriesError>>) => Promise<Result<T, SaveSalesNoteSeriesError>>;
  /** Creates the company's row with the default series when it has none, then locks it `FOR UPDATE`. */
  lockDocumentSeries: (kind: SaleDocumentKind, options?: Readonly<{ createWith?: Series }>) => Promise<Result<DocumentSeries, PersistenceUnavailable>>;
  /** The highest number of any document of that kind issued with the series. */
  findLastNumber: (kind: SaleDocumentKind, series: Series) => Promise<Result<DocumentNumber | null, PersistenceUnavailable>>;
  updateDocumentSeries: (change: Readonly<{ kind: SaleDocumentKind; series: Series; nextNumber: DocumentNumber }>) => Promise<Result<null, PersistenceUnavailable>>;
  log: InvoicingLog;
}>;

const invalid = (issues: readonly SalesNoteSeriesIssue[]): Result<never, InvalidSalesNoteSeries> => err({ code: "INVALID_SALES_NOTE_SERIES", message: "Invalid sales note series", issues });

/** Checks the typed texts with the country's rules, before any transaction: nothing is written when a field is wrong. */
function parseInput(input: SaveSalesNoteSeriesInput, rules: Pick<InvoicingCountryRules, "salesNote" | "maxDocumentNumber">): Result<Readonly<{ series: Series; nextNumber: DocumentNumber }>, InvalidSalesNoteSeries> {
  const issues: SalesNoteSeriesIssue[] = [];
  const typedSeries = input.series.trim().toUpperCase();
  const typedNumber = input.nextNumber.trim();
  const series = typedSeries === "" ? null : rules.salesNote.parseSeries(typedSeries);
  if (!series) issues.push({ field: "series", rule: "required" });
  else if (!series.success) issues.push({ field: "series", rule: "format" });
  const number = typedNumber === "" ? null : /^[0-9]{1,16}$/.test(typedNumber) ? parseDocumentNumber(Number(typedNumber)) : null;
  if (typedNumber === "") issues.push({ field: "nextNumber", rule: "required" });
  else if (!number?.success || number.data > rules.maxDocumentNumber) issues.push({ field: "nextNumber", rule: "format" });
  if (issues.length > 0 || !series?.success || !number?.success) return invalid(issues);
  return ok({ series: series.data, nextNumber: number.data });
}

export async function saveSalesNoteSeries(access: SellerAccess, input: SaveSalesNoteSeriesInput, deps: SaveSalesNoteSeriesDeps): Promise<Result<Pick<DocumentSeries, "series" | "nextNumber">, SaveSalesNoteSeriesError>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const parsed = parseInput(input, rules);
  if (!parsed.success) return parsed;
  const { series, nextNumber } = parsed.data;
  const saved = await deps.transaction(access.companyId, async (): Promise<Result<null, SaveSalesNoteSeriesError>> => {
    // The lock is held only for the lazy insert, the last-number read and the update.
    const locked = await deps.lockDocumentSeries("sales_note", { createWith: rules.salesNote.defaultSeries });
    if (!locked.success) return locked;
    const last = await deps.findLastNumber("sales_note", series);
    if (!last.success) return last;
    if (last.data !== null && nextNumber <= last.data) return invalid([{ field: "nextNumber", rule: "not_above_last", lastUsed: last.data }]);
    return deps.updateDocumentSeries({ kind: "sales_note", series, nextNumber });
  });
  if (!saved.success) return saved;
  deps.log.info({ event: "sales_note_series_saved", companyId: access.companyId, userId: access.userId, series, nextNumber }, "sales_note_series_saved");
  return ok({ series, nextNumber });
}
