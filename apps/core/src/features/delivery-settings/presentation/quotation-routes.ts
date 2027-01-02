import express, { type Response } from "express";
import { buyerQuotationResponseSchema, createQuotationRequestSchema, quotationApiErrorSchema, quotationResponseSchema, type CreateQuotationRequest } from "@shared/contracts/quotations";
import { orders } from "@core/src/features/orders";
import { subtract, type Money } from "@shared/money";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { Locations } from "@shared/locations";
import { readsDiscounts } from "@core/src/shared/presentation/reads-discounts";
import { readsDispatch } from "@core/src/shared/presentation/reads-dispatch";
import { quotationMetrics } from "@core/src/features/delivery-settings/domain/quotation-metrics";
import type { QuotedDeliveryRate } from "@core/src/features/delivery-settings/domain/quotation";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import type { BrandHostLocals } from "@core/src/shared/infrastructure/brand-host-locals";
import { apiError, loadApiAccess, requireApiCompany, type AuthenticatedLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { bindCompanyToRequest, bindRequestOperation, log } from "@core/src/shared/infrastructure/logger";

/** `withZone` is the seller's quotation read by a client that shows discounts; `withDispatch`, a client that reads dispatch days. */
function toRateContract(quoted: QuotedDeliveryRate, locations: Locations, { withZone, withDispatch }: Readonly<{ withZone: boolean; withDispatch: boolean }>) {
  const { rate, name, zoneName, zoneId } = quoted;
  const common = { id: rate.id, optionId: rate.optionId, name, zoneName, price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee,
    ...withZone ? { zoneId } : {}, ...withDispatch ? { dispatch: quoted.dispatch } : {} };
  return "agencies" in quoted
    ? { ...common, method: "agency", ...withDispatch ? { level: quoted.level } : {}, agencies: quoted.agencies.map(({ agency, courier }) => ({ id: agency.id, name: agency.name, address: agency.address,
      location: locations.deliveryDistrict(agency.districtCode), courier: { id: courier.id, name: courier.name } })) }
    : { ...common, method: "home" };
}

export const quotationRoutes = express.Router();
quotationRoutes.use((_request, response, next) => { response.set("Cache-Control", "no-store"); next(); });
quotationRoutes.post("/", (request, response, next) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const parsed = createQuotationRequestSchema.safeParse(request.body);
  if (!parsed.success) return apiError(response, 400, "INVALID_INPUT", "Invalid quotation request");
  response.locals.quotationInput = parsed.data;
  return next();
}, async (request, response: Response<unknown, AuthenticatedLocals & { quotationInput: CreateQuotationRequest; quotationCompanyId: string; quotationOrigin: "buyer" | "seller"; quotationProducts?: Money; quotationSavings?: Money; quotationKept?: FreeDeliveryTerms }>, next) => {
  const input = response.locals.quotationInput as CreateQuotationRequest;
  // Order-link authorization takes precedence over any seller session.
  // The buyer's quotation is served on the brand host of the order's company; the seller's, on the app host only.
  const hostCompanyId = (response.locals as BrandHostLocals).brandHostCompanyId;
  if ((input.orderId !== undefined) !== (hostCompanyId !== undefined)) return apiError(response, 404, "CHECKOUT_UNAVAILABLE", "Checkout unavailable");
  if (input.orderId !== undefined && hostCompanyId !== undefined) {
    bindCompanyToRequest(hostCompanyId);
    const access = await orders.resolveBuyerAccess(input.orderId, hostCompanyId);
    if (!access.success) return access.error.code === "PERSISTENCE_UNAVAILABLE"
      ? apiError(response, 503, "SERVICE_UNAVAILABLE", "Checkout unavailable")
      : apiError(response, 404, "CHECKOUT_UNAVAILABLE", "Checkout unavailable");
    const checkout = await orders.getCheckoutView({ companyId: access.data.companyId, orderId: access.data.orderId });
    if (!checkout.success) return checkout.error.code === "PERSISTENCE_UNAVAILABLE"
      ? apiError(response, 503, "SERVICE_UNAVAILABLE", "Checkout unavailable")
      : apiError(response, checkout.error.code === "CHECKOUT_UNAVAILABLE" ? 404 : 500,
        checkout.error.code === "CHECKOUT_UNAVAILABLE" ? "CHECKOUT_UNAVAILABLE" : "INTERNAL_ERROR", "Checkout unavailable");
    if (checkout.data.state.kind === "cancelled") return apiError(response, 422, "ORDER_CANCELLED", "Order cancelled");
    response.locals.quotationCompanyId = access.data.companyId;
    response.locals.quotationOrigin = "buyer";
    // The rates are quoted over the products after the order discount.
    const products = checkout.data.discountAmount ? subtract(checkout.data.discountAmount)(checkout.data.itemsTotal) : ok(checkout.data.itemsTotal);
    if (!products.success) return apiError(response, 500, "INTERNAL_ERROR", "Checkout unavailable");
    response.locals.quotationProducts = products.data;
    response.locals.quotationSavings = checkout.data.savings?.beforeDelivery ?? { amount: 0, currency: products.data.currency };
    response.locals.quotationKept = checkout.data.freeDelivery;
    return withTenantIsolation(access.data.companyId, next);
  }
  return loadApiAccess(request, response, () => requireApiCompany(request, response, () => {
    const access = response.locals.auth;
    if (access.status !== "ready") return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    response.locals.quotationCompanyId = access.company.id;
    response.locals.quotationOrigin = "seller";
    next();
  }));
}, async (request, response) => {
  bindRequestOperation({ operation: "create_quotation" });
  const input = response.locals.quotationInput as CreateQuotationRequest;
  const companyId = response.locals.quotationCompanyId as string;
  const buyer = response.locals.quotationOrigin === "buyer";
  const result = await deliverySettings.createQuotation({ companyId, country: input.destination.country, districtCode: input.destination.districtCode,
    address: input.destination.address ?? null, instructions: input.destination.instructions ?? null,
    // The saved delivery of an order is the seller's to ask about.
    savedOptionId: buyer ? undefined : input.savedOptionId });
  if (!result.success) {
    const error = result.error;
    const status = error.code === "SERVICE_UNAVAILABLE" ? 503 : error.code === "INTERNAL_ERROR" ? 500 : error.code === "INVALID_INPUT" ? 400 : 422;
    return response.status(status).json(quotationApiErrorSchema.parse({ code: error.code, error: "Unable to create quotation",
      ...("field" in error ? { field: error.field } : {}), ...("districtCode" in error ? { districtCode: error.districtCode } : {}) }));
  }
  const quotation = { id: result.data.quotation.id, destination: result.data.quotation.destination, createdAt: result.data.quotation.createdAt.toISOString() };
  const withDispatch = readsDispatch(request);
  const sellerReadsDiscounts = !buyer && readsDiscounts(request);
  const rates = result.data.rates.map((quoted) => toRateContract(quoted, result.data.locations, { withZone: sellerReadsDiscounts, withDispatch }));
  const products = response.locals.quotationProducts;
  const savings = response.locals.quotationSavings;
  // A checkout page opened before the deploy parses the rates strictly: only one that asks gets their savings.
  const withSavings = buyer && readsDiscounts(request);
  // The buyer's totals are computed with the active free deliveries; the seller's screen receives them to estimate.
  const offers = buyer || sellerReadsDiscounts ? await orders.activeFreeDeliveries(companyId as CompanyId) : null;
  if (offers && !offers.success) return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
  // The buyer's quotation carries what core would charge and total for each rate; the seller's does not.
  const buyerRates = buyer && products && savings && offers ? result.data.rates.map(({ rate, zoneId }, index) => {
    const preview = orders.previewOrderTotal({ products, savings, kept: response.locals.quotationKept, offers: offers.data },
      { price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee, zoneId });
    return preview.success ? { ...rates[index], orderTotal: preview.data.total, deliveryCharge: preview.data.deliveryCharge,
      ...withSavings && preview.data.savings.amount > 0 ? { savings: preview.data.savings } : {} } : null;
  }) : null;
  const output = buyerRates ? buyerQuotationResponseSchema.safeParse({ ...quotation, rates: buyerRates })
    : quotationResponseSchema.safeParse({ ...quotation, rates, ...offers ? { freeDeliveries: offers.data } : {},
      ...withDispatch ? { savedOption: result.data.savedOption } : {} });
  if (!output.success) {
    log.error({ event: "quotation_response_invalid", companyId }, "Invalid quotation response");
    return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
  if (response.locals.quotationOrigin === "buyer") {
    const homeRateCount = result.data.rates.filter(({ rate }) => rate.method === "home").length;
    log.info({ event: "buyer_quotation_created", quotationId: output.data.id, trigger: input.trigger ?? "picked", homeRateCount,
      agencyRateCount: result.data.rates.length - homeRateCount,
      atDestinationRateCount: result.data.rates.filter(({ rate }) => rate.deliveryPayment === "at_destination").length,
      ...quotationMetrics(result.data.rates) },
    "Buyer quotation created");
  }
  return response.status(201).json(output.data);
});
