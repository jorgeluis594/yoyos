import { err, map } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getFiscalProfile } from "@core/src/features/invoicing/application/get-fiscal-profile";
import { saveFiscalProfile, type SaveFiscalProfileDeps, type SaveFiscalProfileInput } from "@core/src/features/invoicing/application/save-fiscal-profile";
import { getSalesNoteSeries } from "@core/src/features/invoicing/application/get-sales-note-series";
import { saveSalesNoteSeries, type SaveSalesNoteSeriesDeps, type SaveSalesNoteSeriesInput } from "@core/src/features/invoicing/application/save-sales-note-series";
import { findDocumentSeries, findLastNumber, lockDocumentSeries, updateDocumentSeries } from "@core/src/features/invoicing/infrastructure/document-series-repository";
import { invoicingUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";
import { findFiscalProfile, findLastUsedNumber, lockFiscalProfile, saveFiscalProfile as persistFiscalProfile } from "@core/src/features/invoicing/infrastructure/fiscal-profile-repository";
import { findProviderSetup, recordSetupStep } from "@core/src/features/invoicing/infrastructure/provider-setup-repository";
import { createFactproOnboarding } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/factpro-onboarding";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { DrawSaleDocumentPdf, DrawSalesNotePdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import { drawSaleDocumentPdf as drawPeruSaleDocumentPdf } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/draw-sale-document-pdf";
import { drawSalesNotePdf as drawPeruSalesNotePdf } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/draw-sales-note-pdf";
import { salesNotePdfContent, saleDocumentPdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-content";
import type { PrintableContent } from "@core/src/features/invoicing/application/read-printable-document";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import { invoicingEnabled, invoicingEnv } from "@core/src/features/invoicing/infrastructure/invoicing-env";
import { openToken, sealToken, type PlainToken } from "@core/src/shared/infrastructure/token-seal";
import type { ProviderToken } from "@core/src/features/invoicing/domain/fiscal-profile";

/** The only place that picks the country: `null` makes every invoicing operation answer INVOICING_UNAVAILABLE. It is also where the INVOICING_ENABLED switch is checked: with it off, every company is «unavailable». */
export function invoicingCountryOf(country: string, enabled: boolean = invoicingEnabled): InvoicingCountryRules | null {
  return enabled && country === "PE" ? peruRules : null;
}

/** The printed document of the company's country: the same country switch as the rules, so a country never has rules without its PDF. */
export const saleDocumentPdfDrawerOf = (country: string, enabled: boolean = invoicingEnabled): DrawSaleDocumentPdf | null => enabled && country === "PE" ? drawPeruSaleDocumentPdf : null;

/** The printed nota de venta of the company's country, selected by the same switch. */
export const salesNotePdfDrawerOf = (country: string, enabled: boolean = invoicingEnabled): DrawSalesNotePdf | null => enabled && country === "PE" ? drawPeruSalesNotePdf : null;

/** What the printed documents of the company's country say, for a drawing other than the A4; selected by the same switch. */
export const printableContentOf = (country: string, enabled: boolean = invoicingEnabled): PrintableContent | null =>
  enabled && country === "PE" ? { taxDocument: saleDocumentPdfContent, salesNote: salesNotePdfContent } : null;

/** The company's profile, validated with the rules of the company's country (the use cases pass the ones `invoicingCountryOf` selected). */
export const findCompanyFiscalProfile = (companyId: string, rules: InvoicingCountryRules) => findFiscalProfile(companyId, rules.parseFiscalProfile);

type Misconfigured = Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
const misconfigured = (): Result<never, Misconfigured> => err({ code: "INVOICING_MISCONFIGURED", message: "Electronic invoicing is not configured" });

/** The save's transaction. Failures outside the repository's own catch (no connection, pool or transaction timeout, failed commit) are the same unavailable answer. */
const fiscalProfileTransaction: SaveFiscalProfileDeps["transaction"] = async (companyId, work) => {
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 })); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "fiscal_profile_save_failed", operation: "transaction", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "fiscal_profile_save_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the fiscal profile" });
  }
};

/** Creates the business at the provider with the platform's account token. Without the provider's address every step answers unavailable, the same as a missing account token. */
const onboarding = createFactproOnboarding({
  baseUrl: invoicingEnv.factproApiUrl ?? "http://127.0.0.1:9", accountToken: invoicingEnv.factproApiUrl ? invoicingEnv.factproAccountToken : null, timeoutMs: invoicingEnv.limits.onboardingTimeoutMs,
  seal: (token) => invoicingEnv.tokenKey ? sealToken(token as string as PlainToken, invoicingEnv.tokenKey) : err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The token key is not configured" }),
  open: (sealed) => invoicingEnv.tokenKey ? map(openToken(sealed, invoicingEnv.tokenKey), (opened) => opened as string as ProviderToken) : err({ code: "TOKEN_KEY_MISSING", message: "The token key is not configured" }),
  log,
});

/** The sales note series save's transaction: the same unavailable answer for a failure outside the repository's own catch. */
const salesNoteSeriesTransaction: SaveSalesNoteSeriesDeps["transaction"] = async (companyId, work) => {
  try { return await withTenantIsolation(companyId, () => withinTransaction(work, { lockTimeoutMs: 2000, statementTimeoutMs: 3000 })); }
  catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "sale_document_store_failed", kind: "sales_note", operation: "transaction_save_series", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "sale_document_store_failed");
    return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to save the sales note series" });
  }
};

const saveSeriesDeps: SaveSalesNoteSeriesDeps = {
  countryOf: invoicingCountryOf, transaction: salesNoteSeriesTransaction, lockDocumentSeries, findLastNumber, updateDocumentSeries, log,
};

const saveDeps: SaveFiscalProfileDeps = {
  countryOf: invoicingCountryOf,
  transaction: fiscalProfileTransaction,
  lockFiscalProfile,
  findLastUsedNumber,
  saveFiscalProfile: persistFiscalProfile,
  findProviderSetup,
  recordSetupStep,
  onboarding,
  now: () => new Date(),
};

export const invoicing = {
  /** The sales note series, or the country's default. Needs no fiscal profile and no provider key. */
  getSalesNoteSeries: async (access: SellerAccess) => getSalesNoteSeries(access, { countryOf: invoicingCountryOf, findDocumentSeries }),
  saveSalesNoteSeries: async (access: SellerAccess, input: SaveSalesNoteSeriesInput) => saveSalesNoteSeries(access, input, saveSeriesDeps),
  getFiscalProfile: async (access: SellerAccess) => !invoicingCountryOf(access.country) ? err(invoicingUnavailable()) : invoicingEnv.tokenKey
    ? getFiscalProfile(access, { countryOf: invoicingCountryOf, findFiscalProfile: findCompanyFiscalProfile }) : misconfigured(),
  saveFiscalProfile: async (access: SellerAccess, input: SaveFiscalProfileInput) => {
    if (!invoicingCountryOf(access.country)) return err(invoicingUnavailable());
    if (!invoicingEnv.tokenKey) return misconfigured();
    const startedAt = performance.now();
    const saved = await saveFiscalProfile(access, input, saveDeps);
    if (saved.success) log.info({ event: "fiscal_profile_saved", companyId: access.companyId, userId: access.userId,
      durationMs: Math.round(performance.now() - startedAt) }, "fiscal_profile_saved");
    else if (!saved.success && saved.error.code === "PROVIDER_SETUP_FAILED") log.warn({ event: "fiscal_profile_setup_incomplete", companyId: access.companyId, userId: access.userId,
      reason: saved.error.reason }, "fiscal_profile_setup_incomplete");
    return saved;
  },
};

