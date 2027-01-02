import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { compare, type Money } from "@shared/money";
import type { DeliveryDistrict, DistrictCode } from "@shared/locations";
import type { DispatchDate } from "@shared/dispatch-date";
import { offeredDispatchDays, type OfferedDispatch } from "@shared/dispatch-days";
import type { Result } from "@shared/result";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryExtraFee, DeliveryOptionId, DeliveryPayment, DeliveryZoneId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { CourierId } from "@core/src/features/delivery-settings/domain/delivery-settings";
import { applicableDeliveryOptions, type DeliveryConfiguration, type DeliveryRateId, type DeliverySettingsVersion, type QuotationId, type RateWithQuotation } from "@core/src/features/delivery-settings/domain/quotation";

/** `asQuoted`: the rate keeps the price, extra fee and way of paying it was quoted with; the option and agency must still be offered. */
export type ResolveSelectedRateInput = Readonly<{ asQuoted?: boolean }> & (
  | Readonly<{ companyId: CompanyId; rateId: DeliveryRateId; method: "home"; districtCode: DistrictCode }>
  | Readonly<{ companyId: CompanyId; rateId: DeliveryRateId; method: "agency"; districtCode: DistrictCode; agencyId: DeliveryAgencyId }>);
type ResolvedRateBase = Readonly<{
  quotationId: QuotationId; rateId: DeliveryRateId; optionId: DeliveryOptionId; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null;
  settingsVersion: DeliverySettingsVersion;
  /** The names of the quoted district, frozen on the order. */
  destination: DeliveryDistrict;
  /** The zone of the option as configured now. */
  zoneId: DeliveryZoneId;
  /** The option's days offered now with the transit time quoted; null when the option has no dispatch days. */
  dispatch: OfferedDispatch | null;
}>;
export type ResolvedDeliveryRate =
  | ResolvedRateBase & Readonly<{ method: "home" }>
  | ResolvedRateBase & Readonly<{
      method: "agency";
      courier: Readonly<{ id: CourierId; name: string }>;
      agency: Readonly<{ id: DeliveryAgencyId; name: string; address: string; location: DeliveryDistrict }>;
    }>;
export type SelectedRateError = Readonly<{ code: "RATE_UNAVAILABLE"; message: string }>
  | Readonly<{ code: "TOTAL_CHANGED"; message: string; currentPrice: Money }>;

// The name is the seller's label as quoted; what the buyer agreed to is the amount and how it is paid.
function sameFeeTerms(quoted: DeliveryExtraFee | null, current: DeliveryExtraFee | null): boolean {
  if (!quoted || !current) return quoted === current;
  return quoted.amount.currency === current.amount.currency && quoted.amount.amount === current.amount.amount && quoted.payment === current.payment;
}

/** The refusal for a rate whose option no longer charges what was quoted; null when it does. */
function changedTerms(rate: RateWithQuotation["rate"], option: Readonly<Pick<RateWithQuotation["rate"], "price" | "deliveryPayment" | "extraFee">>,
  unavailable: () => Result<never, SelectedRateError>): Result<never, SelectedRateError> | null {
  if (rate.deliveryPayment !== option.deliveryPayment) return unavailable();
  if (!sameFeeTerms(rate.extraFee, option.extraFee)) return unavailable();
  // A price that appears or disappears is a new quote; only two different prices are a changed total.
  if ((rate.price === null) !== (option.price === null)) return unavailable();
  if (rate.price !== null && option.price !== null) {
    const price = compare(rate.price)(option.price);
    if (!price.success) return unavailable();
    if (price.data !== 0)
      return err({ code: "TOTAL_CHANGED", message: "Delivery price changed", currentPrice: { ...option.price } });
  }
  return null;
}

export function validateSelectedDeliveryRate(input: ResolveSelectedRateInput, value: RateWithQuotation | null,
  configuration: DeliveryConfiguration, today: DispatchDate): Result<ResolvedDeliveryRate, SelectedRateError> {
  const unavailable = () => err<SelectedRateError>({ code: "RATE_UNAVAILABLE", message: "Selected delivery rate is unavailable" });
  if (!value) return unavailable();
  const { quotation, rate } = value;
  if (rate.id !== input.rateId || rate.companyId !== input.companyId || quotation.companyId !== input.companyId ||
    rate.quotationId !== quotation.id || rate.method !== input.method || rate.districtCode !== input.districtCode ||
    quotation.destination.districtCode !== input.districtCode || quotation.destination.country !== configuration.locations?.country || (rate.price !== null && rate.price.currency !== configuration.currency))
    return unavailable();
  const destination = configuration.locations.deliveryDistrict(input.districtCode);
  if (!destination) return unavailable();
  const applicable = applicableDeliveryOptions(configuration, input.districtCode).find(entry => entry.option.id === rate.optionId && entry.option.method === input.method);
  if (!applicable || (applicable.option.price !== null && applicable.option.price.currency !== configuration.currency)) return unavailable();
  // The agency is checked before the price: a vanished agency is unavailable even when the price also changed.
  const eligible = "agencies" in applicable && input.method === "agency" ? applicable.agencies.find(value => value.agency.id === input.agencyId) : undefined;
  if (input.method === "agency" && !eligible) return unavailable();
  const changed = input.asQuoted ? null : changedTerms(rate, applicable.option, unavailable);
  if (changed) return changed;
  const plan = applicable.option.dispatch;
  // A rate quoted before the option had days takes its current transit time.
  const dispatch = plan && offeredDispatchDays({ ...plan, transitDays: rate.transitDays ?? plan.transitDays }, today);
  const base = { dispatch, destination, quotationId: quotation.id, rateId: rate.id, optionId: rate.optionId, price: rate.price === null ? null : { ...rate.price }, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee, settingsVersion: rate.settingsVersion, zoneId: applicable.option.zoneId };
  if (!eligible) return ok({ ...base, method: "home" });
  const { agency, courier } = eligible;
  const location = configuration.locations.deliveryDistrict(agency.districtCode);
  if (!location) return unavailable();
  return ok({ ...base, method: "agency", courier: { id: courier.id, name: courier.name },
    agency: { id: agency.id, name: agency.name, address: agency.address, location } });
}
