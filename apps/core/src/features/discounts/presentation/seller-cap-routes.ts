import express, { type Response } from "express";
import { countryCurrencies, type Country } from "@shared/country";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { discounts, type DiscountAccess } from "@core/src/features/discounts/composition";
import type { DiscountError } from "@core/src/features/discounts/domain/discount";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { sellerCapSchema } from "@core/src/features/discounts/presentation/seller-cap-schemas";

export const sellerCapRoutes = express.Router();
sellerCapRoutes.use(requireApiPermission("discounts.manage"));

type Locals = Response<unknown, PrivateLocals>;

const invalidRequest = (response: Locals) => apiError(response, 400, "INVALID_INPUT", "Invalid seller cap");

function refusal(response: Locals, code: DiscountError["code"]) {
  switch (code) {
    case "INVALID_DISCOUNT": return invalidRequest(response);
    case "DISCOUNT_CHANGED": return apiError(response, 409, "DISCOUNT_CHANGED", "The cap changed since it was read");
    default: return apiError(response, 503, "SERVICE_UNAVAILABLE", "Seller cap unavailable");
  }
}

const send = (response: Locals, cap: SellerCap) => response.json(sellerCapSchema.parse(cap));

sellerCapRoutes.get("/seller-cap", async (_request, response: Locals) => {
  const result = await discounts.readSellerCap();
  return result.success ? send(response, result.data) : refusal(response, result.error.code);
});

sellerCapRoutes.put("/seller-cap", async (request, response: Locals) => {
  const input = sellerCapSchema.safeParse(request.body);
  if (!input.success) return invalidRequest(response);
  const { company, user } = response.locals.auth;
  const access = { companyId: company.id, userId: user.id, currency: countryCurrencies[company.country as Country] } as DiscountAccess;
  const result = await discounts.saveSellerCap(input.data, access);
  return result.success ? send(response, result.data) : refusal(response, result.error.code);
});
