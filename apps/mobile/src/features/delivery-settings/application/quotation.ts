import type { QuotedAgencyContract } from "@shared/contracts/quotations";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { TransportError } from "@mobile/shared/application/transport-error";

export type DeliveryPayment = "prepaid" | "at_destination";
export type DeliveryExtraFee = Readonly<{ name: string; amount: Money; payment: DeliveryPayment }>;
type RateFields = Readonly<{ id: string; name: string; zoneName: string; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; zoneId?: string }>;
export type QuotedAgency = QuotedAgencyContract;
export type QuotedRate = (RateFields & Readonly<{ method: "home" }>) | (RateFields & Readonly<{ method: "agency"; agencies: readonly QuotedAgency[] }>);
export type DeliveryQuotation = Readonly<{ id: string; districtCode: string; rates: readonly QuotedRate[]; freeDeliveries?: readonly FreeDeliveryTerms[] }>;
export type QuotationError = Readonly<{
  code: TransportError["code"] | "INVALID_INPUT" | "INVALID_DESTINATION" | "INVALID_DISTRICT"
    | "UNSUPPORTED_COUNTRY" | "INVALID_DELIVERY_SETTINGS" | "INVALID_DELIVERY_RATE" | "PAYLOAD_TOO_LARGE";
  message: string;
  field?: "destination" | "address" | "instructions";
  districtCode?: string;
}>;
export type CreateDeliveryQuotation = (districtCode: string) => Promise<Result<DeliveryQuotation, QuotationError>>;
