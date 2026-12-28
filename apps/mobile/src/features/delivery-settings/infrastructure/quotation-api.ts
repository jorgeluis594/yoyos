import { createQuotationRequestSchema, quotationApiErrorSchema, quotationResponseSchema } from "@shared/contracts/quotations";
import { z } from "zod";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";
import { deliveryDispatchHeader, type OfferedDispatchContract } from "@shared/contracts/delivery-dispatch";
import type { OfferedDispatch } from "@shared/dispatch-days";
import { err, ok } from "@shared/functional";
import { getDistrict, locationCountry, locationCurrency } from "@shared/locations";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { CreateDeliveryQuotation, QuotationError, QuotedRate } from "@mobile/features/delivery-settings/application/quotation";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
const statusByCode = { INVALID_INPUT: 400, UNSUPPORTED_MEDIA_TYPE: 415, PAYLOAD_TOO_LARGE: 413, INVALID_DESTINATION: 422, INVALID_DISTRICT: 422,
  UNSUPPORTED_COUNTRY: 422, INVALID_DELIVERY_SETTINGS: 422, INVALID_DELIVERY_RATE: 422,
  SERVICE_UNAVAILABLE: 503, INTERNAL_ERROR: 500, CHECKOUT_UNAVAILABLE: 404, ORDER_CANCELLED: 422 };
const errorSchema = quotationApiErrorSchema.or(z.strictObject({ code: z.enum(["UNSUPPORTED_MEDIA_TYPE", "PAYLOAD_TOO_LARGE"]), error: z.string() }));

const offered = (value: OfferedDispatchContract | null) => value as OfferedDispatch | null;

export function createQuotationApi(request: Request): CreateDeliveryQuotation {
  return async (districtCode, savedOptionId) => {
    const input = createQuotationRequestSchema.safeParse({ ...(savedOptionId ? { savedOptionId } : {}), destination: { country: locationCountry, districtCode } });
    if (!input.success || !getDistrict(districtCode)) return err({ code: "INVALID_INPUT", message: "Select a valid district" });
    const result = await request("/api/quotations", { method: "POST", headers: { "content-type": "application/json", [orderDiscountsHeader]: "1", [deliveryDispatchHeader]: "1" }, body: JSON.stringify(input.data) });
    if (result.success) {
      const parsed = quotationResponseSchema.safeParse(result.data);
      if (!parsed.success || parsed.data.destination.districtCode !== districtCode ||
        new Set(parsed.data.rates.map(rate => rate.id)).size !== parsed.data.rates.length ||
        parsed.data.rates.some(rate => rate.price !== null && rate.price.currency !== locationCurrency))
        return err({ code: "INVALID_RESPONSE", message: "Invalid delivery quotation response" });
      return ok({ id: parsed.data.id, districtCode: parsed.data.destination.districtCode,
        rates: parsed.data.rates.map((rate): QuotedRate => {
          const { id, optionId, name, zoneName, price, deliveryPayment, extraFee, zoneId, dispatch } = rate;
          const fields = { id, optionId, name, zoneName, price, deliveryPayment, extraFee, ...(zoneId ? { zoneId } : {}), ...(dispatch !== undefined ? { dispatch: offered(dispatch) } : {}) };
          return rate.method === "agency" ? { ...fields, method: "agency", agencies: rate.agencies, ...(rate.level ? { level: rate.level } : {}) } : { ...fields, method: "home" };
        }), ...(parsed.data.freeDeliveries ? { freeDeliveries: parsed.data.freeDeliveries } : {}),
        ...(parsed.data.savedOption ? { savedDispatch: offered(parsed.data.savedOption.dispatch) } : {}) });
    }
    const error = result.error;
    if (!error.http || ["UNAUTHENTICATED", "COMPANY_REQUIRED", "RATE_LIMITED"].includes(error.code))
      return err({ code: error.code, message: error.message });
    const parsed = errorSchema.safeParse(error.http.body);
    // Seller quotations never use the public checkout access branch.
    if (!parsed.success || statusByCode[parsed.data.code] !== error.http.status ||
      parsed.data.code === "CHECKOUT_UNAVAILABLE" || parsed.data.code === "ORDER_CANCELLED")
      return err({ code: "INVALID_RESPONSE", message: "Unexpected quotation error" });
    const { code, error: message, ...details } = parsed.data;
    return err<QuotationError>({ code: code === "INTERNAL_ERROR" ? "SERVER_ERROR" : code, message, ...details });
  };
}
