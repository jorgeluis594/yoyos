import { describe, expect, test } from "vitest";
import { readSignedXml } from "@core/src/features/invoicing/infrastructure/countries/peru/signed-xml-reader";

/** A trimmed SUNAT UBL 2.1 invoice: document-level totals and a line with its own amounts that must be ignored. */
const ubl = (overrides: Readonly<{ taxable?: string; tax?: string; payable?: string; ruc?: string; id?: string }> = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${overrides.id ?? "B001-124"}</cbc:ID>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="6">${overrides.ruc ?? "20601234567"}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="PEN">${overrides.tax ?? "13.58"}</cbc:TaxAmount>
    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">${overrides.taxable ?? "75.42"}</cbc:TaxableAmount><cbc:TaxAmount currencyID="PEN">${overrides.tax ?? "13.58"}</cbc:TaxAmount>
      <cac:TaxCategory><cac:TaxScheme><cbc:ID>1000</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="PEN">75.42</cbc:LineExtensionAmount><cbc:PayableAmount currencyID="PEN">${overrides.payable ?? "89.00"}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:LineExtensionAmount currencyID="PEN">1.00</cbc:LineExtensionAmount>
    <cac:TaxTotal><cbc:TaxAmount currencyID="PEN">0.18</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="PEN">1.00</cbc:TaxableAmount></cac:TaxSubtotal></cac:TaxTotal></cac:InvoiceLine>
</Invoice>`;
const bytes = (text: string) => new TextEncoder().encode(text);

describe("signed XML reader", () => {
  test("reads document-level taxable, IGV and payable amounts and ignores line totals", () => {
    const read = readSignedXml(bytes(ubl()));
    expect(read).toMatchObject({ success: true, data: { documentId: "B001-124", amounts: { taxable: { amount: 75.42 }, tax: { amount: 13.58 }, payable: { amount: 89 } } } });
    if (read.success) expect(read.data.xml).toContain("<cbc:ID>B001-124</cbc:ID>");
  });
  test("reads the issuer RUC", () => {
    expect(readSignedXml(bytes(ubl({ ruc: "20999999999" })))).toMatchObject({ success: true, data: { issuerTaxId: "20999999999" } });
  });
  test("refuses a body that is not a UBL document or lacks its amounts", () => {
    for (const body of ["", "<html><body>502</body></html>", "not xml at all", ubl().replace(/<cbc:PayableAmount[^<]*<\/cbc:PayableAmount>/, "")]) {
      expect(readSignedXml(bytes(body))).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
    }
  });
  test("refuses a signed XML encoded in ISO-8859-1", () => {
    const latin1 = Uint8Array.from(Buffer.from(ubl().replace("Invoice-2\"", "Invoice-2\"").replace("<cbc:ID>B001-124</cbc:ID>", "<cbc:ID>B001-124</cbc:ID><cbc:Note>niño</cbc:Note>"), "latin1"));
    expect(readSignedXml(latin1)).toMatchObject({ success: false, error: { code: "XML_INVALID" } });
  });
});
