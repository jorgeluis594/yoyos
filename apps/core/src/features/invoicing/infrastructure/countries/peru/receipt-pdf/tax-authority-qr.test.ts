import { describe, expect, test } from "vitest";
import { taxAuthorityQrContent } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/tax-authority-qr";
import { sampleDocument } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/receipt-pdf-fixtures";

describe("taxAuthorityQrContent", () => {
  test("builds the QR content from the document and the hash", () => {
    expect(taxAuthorityQrContent(sampleDocument(), "abc=")).toBe("20601234567|03|B001|124|13.58|89.00|2026-12-18|1|45678912|abc=|");
  });
});
