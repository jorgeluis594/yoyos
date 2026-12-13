import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ReceiptKind, ReceiptNumber, Series } from "@core/src/features/invoicing/domain/receipt";
import type { InvalidSeries } from "@core/src/features/invoicing/domain/receipt-rules";

/** The tax authority's series start with B for the boleta (consumer) and F for the factura (business). */
const seriesPrefix: Readonly<Record<ReceiptKind, string>> = { consumer: "B", business: "F" };

/** The series format: the kind's letter followed by three letters or digits. */
export function parseSeries(kind: ReceiptKind, value: string): Result<Series, InvalidSeries> {
  return new RegExp(`^${seriesPrefix[kind]}[A-Z0-9]{3}$`).test(value) ? ok(value as Series) : err({ code: "INVALID_SERIES", message: "Invalid series" });
}

/** The number has at most 8 digits. */
export const maxReceiptNumber = 99_999_999 as ReceiptNumber;
