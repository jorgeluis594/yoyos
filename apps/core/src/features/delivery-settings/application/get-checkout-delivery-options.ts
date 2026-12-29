import type { Country } from "@shared/country";
import type { CompanyId } from "@shared/identity";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import type { Result } from "@shared/result";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import type { DeliverySettings } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { checkoutCoverage, type CoverageConfiguration } from "@core/src/features/delivery-settings/domain/quotation";

export type GetCheckoutDeliveryOptionsInput = Readonly<{ companyId: CompanyId }>;
/** `country` is whose places the coverage names; null when the store's country has no catalog. */
export type CheckoutDeliveryOptionsView = Readonly<{ settings: DeliverySettings; coverage: DeliveryCoverage; country: Country | null }>;
export type GetCheckoutDeliveryOptionsDependencies = Readonly<{
  readCoverageForShare: (companyId: CompanyId) => Promise<Result<CoverageConfiguration, QuotationStorageError>>;
}>;

export async function getCheckoutDeliveryOptions(input: GetCheckoutDeliveryOptionsInput, deps: GetCheckoutDeliveryOptionsDependencies)
  : Promise<Result<CheckoutDeliveryOptionsView, QuotationStorageError>> {
  const loaded = await deps.readCoverageForShare(input.companyId);
  return loaded.success ? { success: true, data: { settings: loaded.data.settings, coverage: checkoutCoverage(loaded.data), country: loaded.data.locations?.country ?? null } } : loaded;
}
