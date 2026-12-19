import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TaxDocumentKind, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { InvalidSeries } from "@core/src/features/invoicing/domain/invoicing-country-rules";

/** The tax authority's series start with B for the boleta (consumer) and F for the factura (business). */
const seriesPrefix: Readonly<Record<TaxDocumentKind, string>> = { consumer: "B", business: "F" };

/** The series format: the kind's letter followed by three letters or digits. */
export function parseSeries(kind: TaxDocumentKind, value: string): Result<Series, InvalidSeries> {
  return new RegExp(`^${seriesPrefix[kind]}[A-Z0-9]{3}$`).test(value) ? ok(value as Series) : err({ code: "INVALID_SERIES", message: "Invalid series" });
}

/** The number has at most 8 digits. */
export const maxDocumentNumber = 99_999_999 as DocumentNumber;

/** The sales note series: four letters or digits, never starting with B or F, which the tax authority reserves for the boleta and the factura. */
export function parseSalesNoteSeries(value: string): Result<Series, InvalidSeries> {
  return /^[AC-EG-Z0-9][A-Z0-9]{3}$/.test(value) ? ok(value as Series) : err({ code: "INVALID_SERIES", message: "Invalid series" });
}

export const defaultSalesNoteSeries = "NV01" as Series;
