import { describe, expect, test } from "vitest";
import { taxAuthorityQrContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/tax-authority-qr";
import { sampleDocument } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-fixtures";

describe("taxAuthorityQrContent", () => {
  test("builds the QR content from the document and the hash", () => {
    const document = sampleDocument();
    expect(taxAuthorityQrContent(document, document.totals, "abc=")).toBe("20601234567|03|B001|124|13.58|89.00|2026-12-18|1|45678912|abc=|");
  });
  test("builds the QR from the totals printed, not the document's when the XML adjusted them", () => {
    const document = sampleDocument();
    const adjusted = { taxable: { amount: 75.41, currency: "PEN" as const }, tax: { amount: 13.59, currency: "PEN" as const }, total: document.totals.total };
    expect(taxAuthorityQrContent(document, adjusted, "abc=")).toContain("|13.59|89.00|");
  });
});
