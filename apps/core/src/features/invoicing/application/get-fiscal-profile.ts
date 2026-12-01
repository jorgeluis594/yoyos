import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/peru/fiscal-profile";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type GetFiscalProfileDeps = Readonly<{
  countryOf: (country: string) => unknown;
  findFiscalProfile: (companyId: string) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
}>;

/** `null` means the profile was never configured. The view never carries the token. */
export async function getFiscalProfile(access: SellerAccess, deps: GetFiscalProfileDeps): Promise<Result<FiscalProfileView | null, InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData>> {
  if (!deps.countryOf(access.country)) return err(invoicingUnavailable());
  return deps.findFiscalProfile(access.companyId);
}
