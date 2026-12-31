import { err } from "@shared/functional";
import { salesCalendarDay } from "@shared/orders-date";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { DistrictCode, DistrictError } from "@shared/locations";
import type { QuotationStorageError } from "@core/src/features/delivery-settings/application/create-quotation";
import type { DeliveryConfiguration, DeliveryRateId, RateWithQuotation } from "@core/src/features/delivery-settings/domain/quotation";
import { validateSelectedDeliveryRate, type ResolvedDeliveryRate, type ResolveSelectedRateInput, type SelectedRateError } from "@core/src/features/delivery-settings/domain/selected-delivery-rate";
import { checkDeliveryCountry } from "@core/src/features/delivery-settings/domain/quotation";

export type ResolveRateError = SelectedRateError | QuotationStorageError | DistrictError;
export type ResolveSelectedRateDependencies = Readonly<{
  readConfigurationForShare: (companyId: CompanyId, districtCode: DistrictCode) => Promise<Result<DeliveryConfiguration, QuotationStorageError>>;
  findRateWithQuotation: (companyId: CompanyId, rateId: DeliveryRateId) => Promise<Result<RateWithQuotation | null, QuotationStorageError>>;
  clock: () => Date;
}>;

// The caller keeps the configuration lock through the order's atomic write.
export async function resolveSelectedDeliveryRate(input: ResolveSelectedRateInput, deps: ResolveSelectedRateDependencies): Promise<Result<ResolvedDeliveryRate, ResolveRateError>> {
  const loaded = await deps.readConfigurationForShare(input.companyId, input.districtCode);
  if (!loaded.success) return loaded;
  const configuration = loaded.data;
  const supported = checkDeliveryCountry(configuration);
  if (!supported.success) return err({ code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" });
  const district = supported.data.parseDistrictCode(input.districtCode);
  if (!district.success) return district;
  const found = await deps.findRateWithQuotation(input.companyId, input.rateId);
  return found.success ? validateSelectedDeliveryRate(input, found.data, configuration, salesCalendarDay(deps.clock())) : found;
}
