import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import { buyerRequiredAbove, parseReceiptBuyer } from "@core/src/features/invoicing/infrastructure/countries/peru/buyer";
import { parseFiscalProfile } from "@core/src/features/invoicing/infrastructure/countries/peru/fiscal-profile";
import { issueDateOf } from "@core/src/features/invoicing/infrastructure/countries/peru/issue-date";
import { maxReceiptNumber, parseSeries } from "@core/src/features/invoicing/infrastructure/countries/peru/series";
import { splitTaxIncluded } from "@core/src/features/invoicing/infrastructure/countries/peru/tax";

/** What the Peru module declares for the general invoicing rules: soles, IGV, boleta and factura. */
export const peruRules: InvoicingCountryRules = {
  currency: "PEN", splitTaxIncluded, parseReceiptBuyer, buyerRequiredAbove, parseSeries, maxReceiptNumber, parseFiscalProfile, issueDateOf,
};
