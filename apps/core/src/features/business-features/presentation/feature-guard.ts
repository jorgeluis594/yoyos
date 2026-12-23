import type { NextFunction, Request, Response } from "express";
import { apiError, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";

/** After `requireApiCompany`: refuses the routes of a feature the business does not have switched on. */
export function requireApiFeature(feature: FeatureKey) {
  return (_request: Request, response: Response<unknown, PrivateLocals>, next: NextFunction) =>
    response.locals.auth.features.includes(feature) ? next() : apiError(response, 403, "FEATURE_OFF", "Feature is off");
}
