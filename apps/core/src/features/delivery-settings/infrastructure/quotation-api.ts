import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePeruDistrictCode } from "@shared/peru-geography";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";
import { buyerQuotationResponseSchema, createQuotationRequestSchema, quotationApiErrorSchema, quotationResponseSchema, type BuyerQuotationResponse, type QuotationResponse } from "@shared/contracts/quotations";

export type QuotationRequestError = Readonly<{
  code: "INVALID_INPUT" | "INVALID_DISTRICT" | "INVALID_DESTINATION" | "UNSUPPORTED_COUNTRY" | "INVALID_DELIVERY_SETTINGS" | "INVALID_DELIVERY_RATE"
    | "CHECKOUT_UNAVAILABLE" | "ORDER_CANCELLED" | "SERVICE_UNAVAILABLE" | "INTERNAL_ERROR" | "REQUEST_FAILED" | "INVALID_RESPONSE" | "CANCELLED";
  message: string;
}>;
const errorStatuses = { INVALID_INPUT: 400, INVALID_DISTRICT: 422, INVALID_DESTINATION: 422, UNSUPPORTED_COUNTRY: 422,
  INVALID_DELIVERY_SETTINGS: 422, INVALID_DELIVERY_RATE: 422, CHECKOUT_UNAVAILABLE: 404, ORDER_CANCELLED: 422,
  SERVICE_UNAVAILABLE: 503, INTERNAL_ERROR: 500 } as const;

type QuotationInput = Readonly<{ districtCode: string; orderId?: string; trigger?: "picked" | "automatic" }>;
type QuotationBody = Readonly<{ destination: Readonly<{ districtCode: string }>; rates: readonly Readonly<{ id: string; price: Readonly<{ currency: string }> | null }>[] }>;

/** The seller's quotation: the rates with their price and zone, and the active free deliveries. */
export const requestDeliveryQuotation = (input: Omit<QuotationInput, "orderId">, signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  requestQuotation<QuotationResponse>(input, quotationResponseSchema, signal, fetcher, { [orderDiscountsHeader]: "1" });

/** The buyer's quotation of an order: each rate also carries the order total core computes for it. */
export const requestBuyerDeliveryQuotation = (input: QuotationInput & Readonly<{ orderId: string }>, signal?: AbortSignal, fetcher: typeof fetch = fetch) =>
  requestQuotation<BuyerQuotationResponse>(input, buyerQuotationResponseSchema, signal, fetcher);

async function requestQuotation<T extends QuotationBody>(input: QuotationInput, schema: Readonly<{ safeParse: (value: unknown) => { success: true; data: T } | { success: false } }>,
  signal?: AbortSignal, fetcher: typeof fetch = fetch, headers: Readonly<Record<string, string>> = {}): Promise<Result<T, QuotationRequestError>> {
  const district = parsePeruDistrictCode(input.districtCode);
  if (!district.success) return district;
  const request = createQuotationRequestSchema.safeParse({ ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
    destination: { country: "PE", districtCode: district.data }, ...(input.trigger === undefined ? {} : { trigger: input.trigger }) });
  if (!request.success) return err({ code: "INVALID_INPUT", message: "Invalid quotation request" });
  const cancelled = () => err<QuotationRequestError>({ code: "CANCELLED", message: "Quotation request cancelled" });
  if (signal?.aborted) return cancelled();
  try {
    const response = await fetcher("/api/quotations", { method: "POST", headers: { "content-type": "application/json", ...headers },
      credentials: "same-origin", cache: "no-store", body: JSON.stringify(request.data), signal });
    if (signal?.aborted) return cancelled();
    let body: unknown;
    try { body = await response.json(); }
    catch { return signal?.aborted ? cancelled() : err({ code: "INVALID_RESPONSE", message: "Invalid quotation response" }); }
    if (signal?.aborted) return cancelled();
    if (response.status !== 201) {
      const failure = quotationApiErrorSchema.safeParse(body);
      return failure.success && errorStatuses[failure.data.code] === response.status
        ? err({ code: failure.data.code, message: "Unable to load delivery options" })
        : err({ code: "INVALID_RESPONSE", message: "Invalid quotation response" });
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success || parsed.data.destination.districtCode !== district.data ||
      parsed.data.rates.some(rate => rate.price !== null && rate.price.currency !== "PEN") || new Set(parsed.data.rates.map(rate => rate.id)).size !== parsed.data.rates.length)
      return err({ code: "INVALID_RESPONSE", message: "Invalid quotation response" });
    return ok(parsed.data);
  } catch {
    return signal?.aborted ? cancelled() : err({ code: "REQUEST_FAILED", message: "Unable to load delivery options" });
  }
}
