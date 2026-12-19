import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { buyerRequiredAbove, parseTaxBuyer } from "@core/src/features/invoicing/infrastructure/countries/peru/buyer";
import { parseFiscalProfile } from "@core/src/features/invoicing/infrastructure/countries/peru/fiscal-profile";
import { issueDateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/issue-date";
import { defaultSalesNoteSeries, maxDocumentNumber, parseSalesNoteSeries, parseSeries } from "@core/src/features/invoicing/infrastructure/countries/peru/series";
import { splitTaxIncluded } from "@core/src/features/invoicing/infrastructure/countries/peru/tax";

/** What the Peru module declares for the general invoicing rules: soles, IGV, boleta and factura. */
export const peruRules: InvoicingCountryRules = {
  currency: "PEN", splitTaxIncluded, parseTaxBuyer, buyerRequiredAbove, parseSeries, salesNote: { defaultSeries: defaultSalesNoteSeries, parseSeries: parseSalesNoteSeries }, maxDocumentNumber, parseFiscalProfile, issueDateOf,
};
