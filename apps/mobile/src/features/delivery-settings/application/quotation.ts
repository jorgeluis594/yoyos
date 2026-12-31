import type { QuotedAgencyContract } from "@shared/contracts/quotations";
import type { Locations } from "@shared/locations";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { OfferedDispatch } from "@shared/dispatch-days";
import type { TransportError } from "@mobile/shared/application/transport-error";

/** How near the district the listed agencies are. */
export type AgencyLevel = "district" | "province" | "department";

export type DeliveryPayment = "prepaid" | "at_destination";
export type DeliveryExtraFee = Readonly<{ name: string; amount: Money; payment: DeliveryPayment }>;
type RateFields = Readonly<{ id: string; optionId: string; name: string; zoneName: string; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; zoneId?: string;
  /** Null when the option has no dispatch days. */
  dispatch?: OfferedDispatch | null }>;
export type QuotedAgency = QuotedAgencyContract;
export type QuotedRate = (RateFields & Readonly<{ method: "home" }>) | (RateFields & Readonly<{ method: "agency"; agencies: readonly QuotedAgency[]; level?: AgencyLevel }>);
export type DeliveryQuotation = Readonly<{ id: string; districtCode: string; rates: readonly QuotedRate[]; freeDeliveries?: readonly FreeDeliveryTerms[];
  /** The current days of the saved option that was asked for, also when it is turned off. */
  savedDispatch?: OfferedDispatch | null }>;
export type QuotationError = Readonly<{
  code: TransportError["code"] | "INVALID_INPUT" | "INVALID_DESTINATION" | "INVALID_DISTRICT"
    | "UNSUPPORTED_COUNTRY" | "INVALID_DELIVERY_SETTINGS" | "INVALID_DELIVERY_RATE" | "PAYLOAD_TOO_LARGE";
  message: string;
  field?: "destination" | "address" | "instructions";
  districtCode?: string;
}>;
export type CreateDeliveryQuotation = (locations: Locations, districtCode: string, savedOptionId?: string) => Promise<Result<DeliveryQuotation, QuotationError>>;
